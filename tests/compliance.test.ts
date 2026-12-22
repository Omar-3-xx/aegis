import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { register } from "../instrumentation.ts";
import { complianceMatrix, evidenceProblems, REQUIREMENT_ID, type EvidenceRun, type Requirement, type Results } from "../src/lib/compliance.ts";
import { getParam, setParam } from "../src/lib/settings.ts";
import { prepareStore } from "../src/lib/setup.ts";
import { openDb, type Db } from "../src/lib/store/db.ts";
import { APP_VERSION, changeRefProblems, FROZEN_AT, laterThan, recordRelease, releases, RELEASES } from "../src/lib/version.ts";
import { auditActions, makeWorld } from "./helpers.ts";

const root = process.cwd();
const testNames = readdirSync(join(root, "tests"))
  .filter((f) => f.endsWith(".test.ts"))
  .flatMap((f) => [...readFileSync(join(root, "tests", f), "utf8").matchAll(/\bit\("([^"]+)"/g)].map((m) => m[1]));

describe("the start of the server", () => {
  const shared = globalThis as { __aegisDb?: Db; __aegisPrepared?: boolean };
  const stopped = () => {
    delete shared.__aegisDb;
    delete shared.__aegisPrepared;
  };
  // Every file of the suite runs in one process: a test that opened a screen before this one leaves a server started.
  beforeEach(stopped);
  afterEach(() => {
    stopped();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("CM-03 the server records its release as it starts, before anyone visits, and once", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("AEGIS_NIGHTLY", "");
    const db = (shared.__aegisDb = openDb(":memory:"));
    expect(releases(db)).toEqual([]);
    const from = new Date().toISOString();
    await register();
    expect(releases(db)).toEqual([expect.objectContaining({ version: APP_VERSION })]);
    const row = db.prepare("SELECT at FROM audit_events WHERE action = 'Release installed'").get() as { at: string };
    expect(row.at >= from && row.at <= new Date().toISOString()).toBe(true);
    delete shared.__aegisPrepared; // the server starts again
    await register();
    expect(auditActions(db).filter((a) => a === "Release installed")).toHaveLength(1);
  });

  it("CM-03 a store that cannot be prepared does not stop the start, and the next try records the release", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("AEGIS_NIGHTLY", "");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = (shared.__aegisDb = openDb(":memory:"));
    db.exec("ALTER TABLE releases RENAME TO releases_away");
    await register();
    expect(log).toHaveBeenCalledTimes(1);
    expect(shared.__aegisPrepared).toBeUndefined();
    db.exec("ALTER TABLE releases_away RENAME TO releases");
    await register();
    expect(releases(db).map((r) => r.version)).toEqual([APP_VERSION]);
  });
});

describe("compliance matrix", () => {
  it("CM-01 every requirement of the URS is traced to the function that meets it", () => {
    const m = complianceMatrix(root);
    expect(m.document).toBe("AEGIS-URS-001");
    expect(m.rows).toHaveLength(246);
    for (const row of m.rows) {
      expect(row.meets, row.id).not.toBe("Not traced");
      expect(["test", "inspection", "procedure"], row.id).toContain(row.method);
    }
  });

  it("CM-01 every requirement verified by test has at least one automated test named for it", () => {
    const tested = new Set(testNames.flatMap((n) => n.match(REQUIREMENT_ID) ?? []));
    const missing = complianceMatrix(root).rows.filter((r) => r.method === "test" && !tested.has(r.id)).map((r) => r.id);
    expect(missing).toEqual([]);
  });

  it("CM-01 a requirement of a new module, with a prefix release 1 did not use, is matched to the tests named for it", () => {
    const dir = mkdtempSync(join(tmpdir(), "aegis-cm-"));
    mkdirSync(join(dir, "validation"));
    const write = (name: string, value: unknown) => writeFileSync(join(dir, "validation", name), JSON.stringify(value));
    write("urs.json", { document: "AEGIS-URS-001", issue: "02", requirements: [{ id: "CA-01", group: "CAPA", text: "A CAPA is opened from a deviation.", source: "QAS007", criticality: "High", depth: "Full", risks: [] }] });
    write("traceability.json", { reviewedOn: "2026-12-15", reviewedBy: "Quality", items: { "CA-01": { method: "test", meets: "capa.ts" } } });
    write("results.json", { testResults: [{ name: "/x/tests/capa.test.ts", assertionResults: [{ fullName: "capa CA-01 a CAPA is opened from a deviation", title: "CA-01 a CAPA is opened from a deviation", status: "passed" }] }] });
    const [row] = complianceMatrix(dir).rows;
    expect(row).toMatchObject({ id: "CA-01", result: "Passed" });
    expect(row.tests).toHaveLength(1);
  });

  it("CM-01 a test counts for a requirement only by its own name, never by the heading of its group", () => {
    const dir = mkdtempSync(join(tmpdir(), "aegis-cm-"));
    mkdirSync(join(dir, "validation"));
    const write = (name: string, value: unknown) => writeFileSync(join(dir, "validation", name), JSON.stringify(value));
    write("urs.json", { document: "AEGIS-URS-001", issue: "02", requirements: [{ id: "CA-01", group: "CAPA", text: "A CAPA is opened from a deviation.", source: "QAS007", criticality: "High", depth: "Full", risks: [] }] });
    write("traceability.json", { reviewedOn: "2026-12-15", reviewedBy: "Quality", items: { "CA-01": { method: "test", meets: "capa.ts" } } });
    write("results.json", { testResults: [{ name: "/x/tests/capa.test.ts", assertionResults: [
      { fullName: "CA-01 opening a CAPA CA-02 its owner is named", title: "CA-02 its owner is named", status: "passed" },
      { fullName: "CA-01 opening a CAPA CA-01 it is opened from a deviation", title: "CA-01 it is opened from a deviation", status: "passed" },
    ] }] });
    const [row] = complianceMatrix(dir).rows;
    expect(row.tests.map((t) => t.name)).toEqual(["CA-01 opening a CAPA CA-01 it is opened from a deviation"]);
  });

  describe("CM-01 the saved test evidence", () => {
    const report = (tests: [string, string][], aegis?: EvidenceRun): Results & { testResults: NonNullable<Results["testResults"]> } => ({
      success: tests.every(([, s]) => s === "passed"),
      ...(aegis ? { aegis } : {}),
      testResults: [{ name: "/home/runner/work/aegis/tests/capa.test.ts", assertionResults: tests.map(([fullName, status]) => ({ fullName, title: fullName, status })) }],
    });
    const run: EvidenceRun = { release: "1.20.0", commit: "abc1234def5678", uncommitted: false, code: "f1" };
    const ran = report([["CA-01 one", "passed"], ["CA-02 two", "passed"]]);
    const now = { release: "1.20.0", code: "f1", freeze: false };

    it("CM-01 results of the running release, listing exactly the tests that run, all passed, are accepted", () => {
      expect(evidenceProblems(report([["CA-01 one", "passed"], ["CA-02 two", "passed"]], run), ran, now)).toEqual([]);
      // Run on Windows, checked on Linux: the same tests.
      const windows = { ...report([["CA-01 one", "passed"], ["CA-02 two", "passed"]], run) };
      windows.testResults[0].name = "F:\\AEGIS\\tests\\capa.test.ts";
      expect(evidenceProblems(windows, ran, now)).toEqual([]);
    });

    it("CM-01 results that do not name their release, or are of another release, are refused", () => {
      expect(evidenceProblems(report([["CA-01 one", "passed"], ["CA-02 two", "passed"]]), ran, now)).toEqual([expect.stringMatching(/do not name the release/)]);
      expect(evidenceProblems(report([["CA-01 one", "passed"], ["CA-02 two", "passed"]], { ...run, release: "1.16.0" }), ran, now)).toEqual(["The saved results are of release 1.16.0; the running release is 1.20.0."]);
      expect(evidenceProblems(null, ran, now)).toEqual([expect.stringMatching(/no saved results/)]);
    });

    it("CM-01 results missing a test that runs, or listing a test that no longer runs, are refused", () => {
      expect(evidenceProblems(report([["CA-01 one", "passed"]], run), ran, now)).toEqual([expect.stringMatching(/^1 test\(s\) that run are missing from the saved results: tests\/capa.test.ts › CA-02 two/)]);
      expect(evidenceProblems(report([["CA-01 one", "passed"], ["CA-02 two", "passed"], ["CA-03 three", "passed"]], run), ran, now)).toEqual([expect.stringMatching(/^1 test\(s\) in the saved results no longer run: .*CA-03 three/)]);
    });

    it("CM-01 results holding a failed or skipped test are refused", () => {
      expect(evidenceProblems(report([["CA-01 one", "passed"], ["CA-02 two", "failed"]], run), ran, now)).toEqual([expect.stringMatching(/^The saved results hold 1 test\(s\) that did not pass: .*CA-02 two/)]);
      expect(evidenceProblems(report([["CA-01 one", "passed"], ["CA-02 two", "skipped"]], run), ran, now)).toEqual([expect.stringMatching(/did not pass/)]);
    });

    it("CM-01 at the freeze the results must be run on exactly the frozen code, with nothing uncommitted", () => {
      const saved = report([["CA-01 one", "passed"], ["CA-02 two", "passed"]], run);
      expect(evidenceProblems(saved, ran, { ...now, freeze: true })).toEqual([]);
      expect(evidenceProblems(saved, ran, { ...now, code: "f2" })).toEqual([]); // before the freeze, a later commit of the same release is allowed
      expect(evidenceProblems(saved, ran, { ...now, code: "f2", freeze: true })).toEqual([expect.stringMatching(/exactly this code: they were run on commit abc1234def56/)]);
      expect(evidenceProblems(report([["CA-01 one", "passed"], ["CA-02 two", "passed"]], { ...run, uncommitted: true }), ran, { ...now, freeze: true })).toEqual([expect.stringMatching(/nothing uncommitted/)]);
    });
  });

  it("CM-01 every requirement is tied to a risk of the risk assessment, or says in writing why it has none", () => {
    const urs = JSON.parse(readFileSync(join(root, "validation", "urs.json"), "utf8")) as { requirements: Requirement[] };
    const loose = urs.requirements.filter((r) => !r.risks.length && !(r.riskNote ?? "").trim()).map((r) => r.id);
    expect(loose).toEqual([]);
    // A reason stands only where there is no risk, and a risk is named the way the risk assessment names it.
    expect(urs.requirements.filter((r) => r.risks.length && r.riskNote).map((r) => r.id)).toEqual([]);
    expect(urs.requirements.flatMap((r) => r.risks).filter((k) => !/^R-\d{2,3}$/.test(k))).toEqual([]);
    expect(urs.requirements.filter((r) => r.riskNote).length).toBe(14);
  });

  it("CM-01 the risk assessment's test depth is carried for every requirement", () => {
    const m = complianceMatrix(root);
    const count = (d: string) => m.rows.filter((r) => r.depth === d).length;
    expect([count("Full"), count("Scripted"), count("Verified")]).toEqual([189, 51, 6]);
  });

  it("CM-03 the version shown is the released version, and each release is listed with its change control reference", async () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
    const w = await makeWorld();
    prepareStore(w.db); // a second start records nothing twice
    expect(releases(w.db)).toEqual([expect.objectContaining({ version: APP_VERSION, change_ref: expect.any(String) })]);
    expect(auditActions(w.db).filter((a) => a === "Release installed")).toHaveLength(1);
  });

  it("NF-03 CM-03 after the freeze, every release names its approved change request", () => {
    expect(changeRefProblems(RELEASES, FROZEN_AT)).toEqual([]);
    expect(laterThan("1.10.0", "1.9.0")).toBe(true);
    expect(laterThan("1.9.0", "1.10.0")).toBe(false);
    expect(laterThan("1.21.0", "1.21.0")).toBe(false);
    expect(laterThan("2.0.0", "1.21.3")).toBe(true);
    const list = [
      { version: "1.23.0", changeRef: "CC-2027-004" },
      { version: "1.22.1", changeRef: "None yet: built before validation (AEGIS-VP-001)" },
      { version: "1.22.0", changeRef: "CC-27-1" },
      { version: "1.21.0", changeRef: "None yet: built before validation (AEGIS-VP-001)" },
      { version: "1.20.0", changeRef: "None yet: built before validation (AEGIS-VP-001)" },
    ];
    // Before the freeze nothing is asked; the frozen release itself and those before it keep what they said.
    expect(changeRefProblems(list, null)).toEqual([]);
    expect(changeRefProblems(list, "1.23.0")).toEqual([]);
    expect(changeRefProblems(list, "1.21.0")).toEqual([
      'AEGIS 1.22.1 came after the freeze at 1.21.0 and names no approved change request (CC-YYYY-NNN): "None yet: built before validation (AEGIS-VP-001)".',
      'AEGIS 1.22.0 came after the freeze at 1.21.0 and names no approved change request (CC-YYYY-NNN): "CC-27-1".',
    ]);
    expect(changeRefProblems(list, "1.19.9")).toEqual([`The frozen release 1.19.9 is not in the list of releases.`]);
  });

  it("CM-03 a deploy that carries several releases lists every one of them, oldest first, and nothing twice", async () => {
    const w = await makeWorld();
    const oldest = RELEASES.at(-1)!;
    const between = RELEASES.slice(1, -1).map((r) => r.version);
    expect(between.length).toBeGreaterThan(0);
    // A store whose last start was on the first release, now started on the newest.
    w.db.prepare("DELETE FROM releases").run();
    w.db.prepare("INSERT INTO releases (version, released_on, change_ref, notes) VALUES (?, ?, ?, ?)").run(oldest.version, oldest.releasedOn, oldest.changeRef, oldest.notes);
    const before = auditActions(w.db).filter((a) => a === "Release installed").length;
    recordRelease(w.db);
    recordRelease(w.db); // a second start records nothing twice
    expect(releases(w.db).map((r) => r.version).sort()).toEqual(RELEASES.map((r) => r.version).sort());
    const summaries = (w.db.prepare("SELECT summary FROM audit_events WHERE action = 'Release installed' ORDER BY seq").all() as { summary: string }[]).slice(before).map((r) => r.summary);
    expect(summaries).toHaveLength(RELEASES.length - 1);
    expect(summaries[0]).toContain(`AEGIS ${between.at(-1)} installed, together with a later release`);
    expect(summaries.at(-1)).toContain(`AEGIS ${APP_VERSION} installed (change control`);
  });

  it("CM-03 a gap below the newest release the store lists is filled too", async () => {
    const w = await makeWorld();
    // Live on 14 December 2026: 1.0.0 and 1.2.0 listed, 1.1.0 skipped by a deploy that carried two releases.
    const keep = [RELEASES.at(-1)!, RELEASES[2]];
    const gap = RELEASES.slice(3, -1).map((r) => r.version);
    expect(gap.length).toBeGreaterThan(0);
    w.db.prepare("DELETE FROM releases").run();
    for (const r of keep) w.db.prepare("INSERT INTO releases (version, released_on, change_ref, notes) VALUES (?, ?, ?, ?)").run(r.version, r.releasedOn, r.changeRef, r.notes);
    recordRelease(w.db);
    expect(releases(w.db).map((r) => r.version).sort()).toEqual(RELEASES.map((r) => r.version).sort());
    const before = (w.db.prepare("SELECT COUNT(*) AS n FROM audit_events").get() as { n: number }).n;
    recordRelease(w.db); // a second start records nothing
    expect((w.db.prepare("SELECT COUNT(*) AS n FROM audit_events").get() as { n: number }).n).toBe(before);
  });

  it("NF-02 parameters are changed only by Quality, within their limits, with a reason, and recorded", async () => {
    const w = await makeWorld();
    expect(() => setParam(w.db, w.admin, "P-01", "7", "SOP of SOPs issue 05.")).toThrow(/role does not allow/);
    expect(() => setParam(w.db, w.approver, "P-01", "7", "")).toThrow(/reason/);
    expect(() => setParam(w.db, w.approver, "P-01", "0", "SOP of SOPs issue 05.")).toThrow(/whole number from 1 to 30/);
    expect(() => setParam(w.db, w.approver, "P-06", "7-1", "QAS002 issue 03.")).toThrow(/MM-DD/);
    setParam(w.db, w.approver, "P-01", "7", "SOP of SOPs issue 05.");
    expect(getParam(w.db, "P-01")).toBe(7);
    const row = w.db.prepare("SELECT summary, reason FROM audit_events WHERE action = 'Parameter changed'").get();
    expect(row).toEqual({ summary: "P-01 Review comments due changed from 5 to 7.", reason: "SOP of SOPs issue 05." });
  });
});
