import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordEvent, SYSTEM, verifyChain } from "../src/lib/audit.ts";
import { backup, listBackups } from "../src/lib/backup.ts";
import { archiveOfBackup, checkOffHostAnchor } from "../src/lib/backup-copy.ts";
import { nightNext, readNight, writeNight, type NightState } from "../src/lib/night-state.ts";
import { checkChain, nightSteps, runNight } from "../src/lib/night.ts";
import { lastNight } from "../src/lib/night-record.ts";
import { changesBetween, listsBetween, readStore } from "../src/lib/rehearsal.ts";
import { runSealCheck } from "../src/lib/seals.ts";
import { checkFileStore } from "../src/lib/store-health.ts";
import { nightClock, STUCK_AFTER_MINUTES } from "../src/server/night-clock.ts";
import { todoFor } from "../src/lib/todo.ts";
import { actorOf, disableUser, signIn, unlockUser, type User } from "../src/lib/users.ts";
import { effectiveDocument, givePassword, makeWorld, stripProtection, TODAY, type World } from "./helpers.ts";

const quiet = { log: () => undefined, error: () => undefined };
const folder = () => mkdtempSync(join(tmpdir(), "aegis-night-"));
const told = (w: World, u: User, subject: string) => (w.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE to_user_id = ? AND subject = ?").get(u.id, subject) as { n: number }).n;
const actions = (w: World, action: string) => (w.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = ?").get(action) as { n: number }).n;

/** A process that a test ends by hand, in place of the nightly run. */
class Run extends EventEmitter {
  killed = false;
  kill() {
    this.killed = true;
    this.emit("exit", null);
    return true;
  }
}
/** The instant of an hour in Cairo on TODAY, in winter: two hours ahead of UTC. */
const cairo = (time: string, day = TODAY) => Date.parse(`${day}T${time}:00.000+02:00`);

describe("the nightly run ends, or somebody knows (BR-07)", () => {
  it("BR-07 a run that stops in the middle is started once more before the working day, and then the administrators are told", async () => {
    const w = await makeWorld();
    const dir = folder();
    const runs: Run[] = [];
    const tick = nightClock(dir, () => (runs.push(new Run()), runs.at(-1)!) as never, () => w.db, quiet);
    tick(cairo("00:15"));
    expect(runs).toHaveLength(0);
    tick(cairo("00:45"));
    expect(runs).toHaveLength(1);
    expect(readNight(dir)).toMatchObject({ day: TODAY, attempt: 1, finishedAt: null });
    // It reaches the backup and is cut off there. Nothing starts it at once: the second start is at 05:00.
    writeNight(dir, { ...readNight(dir)!, step: "Backup" });
    runs[0].emit("exit", 1);
    tick(cairo("01:00"));
    expect(runs).toHaveLength(1);
    tick(cairo("05:00"));
    expect(runs).toHaveLength(2);
    expect(readNight(dir)).toMatchObject({ attempt: 2, step: "" });
    expect(actions(w, "Nightly run started again")).toBe(1);
    // The second stops too. The administrators are told once, and it is not tried a third time.
    writeNight(dir, { ...readNight(dir)!, step: "Stored files" });
    runs[1].emit("exit", null);
    tick(cairo("05:15"));
    tick(cairo("05:30"));
    expect(runs).toHaveLength(2);
    expect([told(w, w.admin, "The nightly run did not finish"), told(w, w.admin2, "The nightly run did not finish"), told(w, w.controller, "The nightly run did not finish")]).toEqual([1, 1, 0]);
    expect(lastNight(w.db)).toMatchObject({ ok: false });
    expect(lastNight(w.db)!.summary).toContain('at "Stored files"');
    // The next night runs as usual.
    tick(cairo("00:45", "2026-12-15"));
    expect(runs).toHaveLength(3);
  });

  it("BR-07 a night that finished is never run again, after a restart or by the release before this one", async () => {
    const w = await makeWorld();
    const dir = folder();
    await runNight(w.db, dir, TODAY, [{ name: "Backup", work: () => "done" }], quiet);
    const start = vi.fn();
    nightClock(dir, start, () => w.db, quiet)(cairo("06:00"));
    expect(start).not.toHaveBeenCalled();
    expect(readFileSync(join(dir, "nightly-last-day.txt"), "utf8")).toBe(TODAY);
    // The mark of the release before this one is read too: an update in the afternoon does not run the night twice.
    const older = folder();
    writeFileSync(join(older, "nightly-last-day.txt"), TODAY);
    nightClock(older, start, () => w.db, quiet)(cairo("15:00"));
    expect(start).not.toHaveBeenCalled();
    expect(nightNext({ day: "2026-12-15", minutes: 45 }, readNight(older))).toBe("run");
  });

  it("BR-07 a run that hangs is stopped, and counts as one that never finished", async () => {
    const w = await makeWorld();
    const dir = folder();
    const run = new Run();
    const tick = nightClock(dir, () => run as never, () => w.db, quiet);
    tick(cairo("00:45"));
    tick(cairo("00:45") + (STUCK_AFTER_MINUTES - 1) * 60_000);
    expect(run.killed).toBe(false);
    tick(cairo("00:45") + (STUCK_AFTER_MINUTES + 1) * 60_000);
    expect(run.killed).toBe(true);
    expect(nightNext({ day: TODAY, minutes: 300 }, readNight(dir))).toBe("again");
  });

  it("BR-07 a cut file says nothing, so the night runs", () => {
    const dir = folder();
    writeFileSync(join(dir, "nightly.json"), '{"day": "2026-12-');
    expect(nightNext({ day: TODAY, minutes: 45 }, readNight(dir))).toBe("run");
  });

  it("BR-07 the run writes that it finished as its last act, with the steps that failed and were skipped", async () => {
    const w = await makeWorld();
    const dir = folder();
    const during: (NightState | null)[] = [];
    const failed = await runNight(w.db, dir, TODAY, [
      { name: "Staff link", work: () => { throw new Error("no answer"); } },
      { name: "Backup", work: () => (during.push(readNight(dir)), "done") },
    ], quiet);
    expect(failed).toEqual(["Staff link"]);
    expect(during[0]).toMatchObject({ step: "Backup", finishedAt: null, failed: ["Staff link"] });
    expect(readNight(dir)).toMatchObject({ day: TODAY, failed: ["Staff link"], finishedAt: expect.any(String) });
    expect(told(w, w.admin, "Nightly step failed: Staff link")).toBe(1);
    expect(lastNight(w.db)).toMatchObject({ ok: false, summary: expect.stringContaining("1 step of 2 failed (Staff link)") });
    await runNight(w.db, dir, "2026-12-15", [{ name: "Backup", work: () => "done" }], quiet);
    expect(lastNight(w.db)).toMatchObject({ ok: true, summary: expect.stringContaining("all 1 steps passed") });
  });

  it("BR-07 the whole night, run twice over the same store, does nothing twice", async () => {
    const w = await makeWorld();
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    effectiveDocument(w);
    // How much room the computer that runs this test has is its own matter; tests/backup.test.ts asks about the disk.
    const steps = nightSteps(w.db, w.dataDir, TODAY).filter((s) => s.name !== "Disk space");
    const night = () => runNight(w.db, w.dataDir, TODAY, steps, quiet);
    const failed = await night();
    // A bare test store has no staff list to read; every other step passes.
    expect(failed.filter((f) => f !== "Staff link")).toEqual([]);
    const work = () => [
      w.db.prepare("SELECT status, COUNT(*) AS n FROM issues GROUP BY status").all(), w.db.prepare("SELECT COUNT(*) AS n FROM training").get(),
      // The first night's own restore test was written after its seals, so the second night seals that one.
      w.db.prepare("SELECT COUNT(*) AS n FROM record_seals WHERE tbl <> 'restore_tests'").get(),
      [w.admin, w.controller, w.approver, w.rep].map((u) => todoFor(w.db, u, TODAY).filter((t) => t.group !== "notifications").map((t) => [t.key, t.due])),
    ];
    const after = work();
    expect((await night()).filter((f) => f !== "Staff link")).toEqual([]);
    expect(work()).toEqual(after);
    expect(listBackups(w.dataDir)).toHaveLength(2);
    expect(verifyChain(w.db).ok).toBe(true);
    vi.unstubAllEnvs();
  });
});

describe("a locked account is somebody's work (AC-16)", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }).setSystemTime(new Date(`${TODAY}T08:00:00.000Z`)));
  afterEach(() => vi.useRealTimers());
  const lock = async (w: World, u: User) => {
    for (let i = 0; i < 5; i += 1) await signIn(w.db, u.hr_id, "a wrong password").catch(() => undefined);
  };
  const unlocks = (w: World, u: User) => todoFor(w.db, w.fresh(u), TODAY).filter((t) => t.module === "Access" && /Unlock|cannot sign in/.test(t.title)).map((t) => [t.group, t.title, t.urgent]);

  it("AC-16 every System Administrator has it to unlock, and the line manager knows why the person cannot sign in", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    await lock(w, w.rep);
    expect(w.fresh(w.rep).locked).toBeTruthy();
    // It is in the list of both of them: one has it, and the other reads who does (GEN-14).
    const both = [w.admin, w.admin2].map((u) => unlocks(w, u));
    expect(both.flat().map((u) => u.slice(1))).toEqual([["Unlock the account of Ahmed Samir", true], ["Unlock the account of Ahmed Samir", true]]);
    expect(both.flat().map(([group]) => group).sort()).toEqual(["incoming", "outgoing"]);
    expect(unlocks(w, w.dm)).toEqual([["notifications", "Ahmed Samir cannot sign in", false]]);
    for (const u of [w.controller, w.approver, w.rep2, w.inspector]) expect(unlocks(w, u)).toEqual([]);
    unlockUser(w.db, w.admin, w.rep.id, "They typed it on a new telephone.");
    for (const u of [w.admin, w.dm]) expect(unlocks(w, u)).toEqual([]);
  });

  it("AC-16 a locked account that is no longer active is nobody's work", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    await lock(w, w.rep);
    disableUser(w.db, actorOf(w.admin), w.rep.id, null, "The person left the company.");
    expect(unlocks(w, w.admin)).toEqual([]);
  });
});

describe("a change made outside AEGIS is told to both sides at once (AT-08)", () => {
  const both = (w: World, subject: string) => [w.admin, w.admin2, w.approver, w.controller, w.rep].map((u) => told(w, u, subject));

  it("AT-08 a changed locked record, a changed file, a broken chain and a chain that left the copy behind", async () => {
    const w = await makeWorld();
    const { issue } = effectiveDocument(w);
    runSealCheck(w.db);
    const kept = backup(w.db, w.dataDir).chainHead!;
    // The database file is opened by hand: its rules are dropped, a signed issue and the trail are changed.
    stripProtection(w.db);
    w.db.prepare("UPDATE issues SET change_summary = 'Something else' WHERE id = ?").run(issue.id);
    expect(() => runSealCheck(w.db)).toThrow();
    expect(both(w, "A locked record was changed outside AEGIS")).toEqual([1, 1, 1, 0, 0]);
    const file = (w.db.prepare("SELECT sha256 FROM files LIMIT 1").get() as { sha256: string }).sha256;
    writeFileSync(join(w.dataDir, "files", file), "not the same bytes");
    expect(() => checkFileStore(w.db, w.dataDir)).toThrow();
    expect(both(w, "A stored file was changed or is missing")).toEqual([1, 1, 1, 0, 0]);
    w.db.prepare("UPDATE audit_events SET summary = 'Nothing happened' WHERE seq = 3").run();
    expect(() => checkChain(w.db, w.dataDir)).toThrow(/broken at 3/);
    expect(both(w, "The audit trail chain is broken")).toEqual([1, 1, 1, 0, 0]);
    expect(checkOffHostAnchor(w.db, kept.seq, kept.hash, "the laptop").ok).toBe(false);
    expect(both(w, "The audit chain differs from the copy away from the host")).toEqual([1, 1, 1, 0, 0]);
  });
});

describe("an update is rehearsed on a copy first (BR-08)", () => {
  const root = resolve(import.meta.dirname, "..");
  const rehearse = (args: string[]) => {
    try {
      return { ok: true, said: execFileSync(process.execPath, ["--no-warnings", "scripts/rehearse.ts", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (error) {
      const e = error as { stdout: string; stderr: string };
      return { ok: false, said: `${e.stdout}${e.stderr}` };
    }
  };
  async function copy() {
    const w = await makeWorld();
    effectiveDocument(w);
    const zip = join(w.dataDir, "copy.zip");
    writeFileSync(zip, archiveOfBackup(w.dataDir, backup(w.db, w.dataDir)));
    return { w, zip };
  }

  it("BR-08 the code of an update opens a copy: every row is compared, the chain is read, and nobody's To Do moves", async () => {
    const { zip } = await copy();
    // The release that runs today is taken out of git into a folder of its own, with no packages beside it.
    const today = folder();
    for (const part of ["src", "package.json"]) cpSync(join(root, part), join(today, part), { recursive: true });
    const r = rehearse([zip, "--today-code", today]);
    expect(r.said).toMatch(/none changed and none gone; the audit chain is intact; the To Do of 10 people is the same/);
    expect(r.ok).toBe(true);
  }, 60_000);

  it("BR-08 a changed row, a row that went and a table that went are each found, and a new one is not a change", async () => {
    const w = await makeWorld();
    const file = join(folder(), "store.db");
    w.db.exec(`VACUUM INTO '${file.replace(/\\/g, "/")}'`);
    const before = readStore(file);
    const same = structuredClone(before);
    expect(changesBetween(before, same)).toEqual([]);
    same.users.rows.push({ ...same.users.rows[0], id: 999 });
    same.users.columns.push("nickname");
    expect(changesBetween(before, same)).toEqual([]);
    const after = structuredClone(before);
    after.users.rows[0].name = "Somebody else";
    after.departments.rows.pop();
    delete after.matrix;
    expect(changesBetween(before, after)).toEqual([`table departments: 1 of ${before.departments.rows.length} rows changed or gone`, "table matrix is gone, with 0 rows", "table users: 1 of 10 rows changed or gone"]);
  });

  it("BR-08 work that leaves a To Do, comes to it or changes its day is said, and stops the update unless it is meant", () => {
    const mine = (due: string) => ({ due, mine: true }), others = (due: string) => ({ due, mine: false });
    const was = { "1": { "review:4": mine("2026-12-21"), "training:7": mine("2026-12-20") }, "2": { "review:5": mine("2026-12-21"), "training:7": others("2026-12-20") } };
    expect(listsBetween(was, structuredClone(was))).toEqual([]);
    expect(listsBetween(was, { "1": { "review:4": mine("2026-12-22"), "holidays:2027": mine("2026-12-31") }, "2": { "review:5": mine("2026-12-21"), "training:7": mine("2026-12-20"), "holidays:2027": mine("2026-12-31") } })).toEqual([
      "review:4 was due 2026-12-21 and is now due 2026-12-22", "training:7 is no longer on a list", "holidays:2027 is new on a list, for 2 people", "training:7 is now theirs to do",
    ]);
  });

  it("BR-08 GEN-14 work that changes hands is said, and work no one has to do any more is said first", () => {
    const line = (mine: boolean) => ({ "send:9": { due: null, mine } });
    expect(listsBetween({ "1": line(true), "2": line(true) }, { "1": line(true), "2": line(false) })).toEqual(["send:9 is now with another person"]);
    expect(listsBetween({ "1": line(true), "2": line(true) }, { "1": line(false), "2": line(false) })).toEqual(["send:9 IS BEFORE NOBODY", "send:9 is now with another person, for 2 people"]);
  });

  it("BR-08 a copy whose trail was changed never passes", async () => {
    const { w } = await copy();
    stripProtection(w.db);
    w.db.prepare("UPDATE audit_events SET summary = 'Nothing happened' WHERE seq = 3").run();
    recordEvent(w.db, SYSTEM, { action: "Test", entity: "operations", ref: "x", summary: "One more record." });
    const zip = join(w.dataDir, "changed.zip");
    writeFileSync(zip, archiveOfBackup(w.dataDir, backup(w.db, w.dataDir, Date.now() + 60_000)));
    const r = rehearse([zip]);
    expect([r.ok, /REHEARSAL FAILED/.test(r.said), /the audit chain is broken/.test(r.said)]).toEqual([false, true, true]);
  }, 60_000);
});
