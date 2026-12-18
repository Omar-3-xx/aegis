import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * CM-01: the compliance matrix. Each requirement of AEGIS-URS-001 (validation/urs.json), the function that meets
 * it and how it is verified (validation/traceability.json), and the latest automated result for every test
 * whose own name carries the requirement's id (validation/results.json, written by `npm run test:evidence`).
 * The heading of a group of tests credits nothing: a test proves only what its own name says (audit of 18 December
 * 2026, D2). The saved results name the release and the code they were run on (D1), and `evidenceProblems` holds
 * them to the tests that actually run (D3).
 */
export type Requirement = { id: string; group: string; text: string; source: string; criticality: "High" | "Medium" | "Low"; depth: "Full" | "Scripted" | "Verified"; risks: string[];
  /** Why a requirement is tied to no risk of AEGIS-RA-001, when it is not. */
  riskNote?: string };
export type Trace = { method: "test" | "inspection" | "procedure"; meets: string; evidence?: string };
export type TestResult = { name: string; file: string; status: "passed" | "failed" | "skipped" };
export type MatrixRow = Requirement & Trace & { tests: TestResult[]; result: "Passed" | "Failed" | "Not run" | "By inspection" | "By procedure" };

/** A requirement id: its group's prefix of two to four capital letters, then two digits. A new module may bring a
 * new prefix (CA-01 for CAPA); an id that is not in the URS matches nothing in the matrix. */
export const REQUIREMENT_ID = /\b[A-Z]{2,4}-\d{2}\b/g;

/** What `npm run test:evidence` writes beside vitest's own report: the release, the commit, whether anything was
 * uncommitted, and a fingerprint of every file of the commit except the results themselves. */
export type EvidenceRun = { release: string; commit: string; uncommitted: boolean; code: string };
export type Results = {
  startTime?: number;
  success?: boolean;
  aegis?: EvidenceRun;
  testResults?: { name: string; assertionResults: { fullName: string; title: string; status: string }[] }[];
};

const shortFile = (name: string) => name.replace(/\\/g, "/").replace(/^.*\/tests\//, "tests/");

/** Every test of a report as one line, its file under tests/ and its full name, the same on Windows and Linux. */
export function testKeys(results: Results): Map<string, string> {
  const keys = new Map<string, string>();
  for (const file of results.testResults ?? []) {
    for (const a of file.assertionResults) keys.set(`${shortFile(file.name)} › ${a.fullName}`, a.status);
  }
  return keys;
}

/**
 * D1 and D3: why the saved results are not the evidence for this code. `ran` is the report of a run of the whole
 * suite on this code (CI's); `code` is this code's fingerprint. The saved results must be of the running release,
 * list exactly the tests that run, and hold no failure. At the freeze they must also have been run on exactly this
 * code, with nothing uncommitted.
 */
export function evidenceProblems(saved: Results | null, ran: Results, now: { release: string; code: string; freeze: boolean }): string[] {
  if (!saved) return ["There are no saved results: run `npm run test:evidence`."];
  const problems: string[] = [];
  const run = saved.aegis;
  if (!run) problems.push("The saved results do not name the release and the code they were run on: run `npm run test:evidence`.");
  else if (run.release !== now.release) problems.push(`The saved results are of release ${run.release}; the running release is ${now.release}.`);
  const savedKeys = testKeys(saved);
  const ranKeys = testKeys(ran);
  const failed = [...savedKeys].filter(([, status]) => status !== "passed").map(([key]) => key);
  if (failed.length || saved.success === false) problems.push(`The saved results hold ${failed.length} test(s) that did not pass: ${failed.slice(0, 10).join("; ")}.`);
  const missing = [...ranKeys.keys()].filter((key) => !savedKeys.has(key));
  if (missing.length) problems.push(`${missing.length} test(s) that run are missing from the saved results: ${missing.slice(0, 10).join("; ")}.`);
  const gone = [...savedKeys.keys()].filter((key) => !ranKeys.has(key));
  if (gone.length) problems.push(`${gone.length} test(s) in the saved results no longer run: ${gone.slice(0, 10).join("; ")}.`);
  if (now.freeze && run) {
    if (run.uncommitted) problems.push("At the freeze the results must be run on a commit with nothing uncommitted.");
    if (run.code !== now.code) problems.push(`At the freeze the results must be run on exactly this code: they were run on commit ${run.commit.slice(0, 12)}, whose files differ.`);
  }
  return problems;
}

function readJson<T>(path: string): T | null {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
}

export function complianceMatrix(root = process.cwd()) {
  const urs = readJson<{ document: string; issue: string; requirements: Requirement[] }>(join(root, "validation", "urs.json"));
  const trace = readJson<{ reviewedOn: string; reviewedBy: string; items: Record<string, Trace> }>(join(root, "validation", "traceability.json"));
  const results = readJson<Results>(join(root, "validation", "results.json"));
  if (!urs || !trace) throw new Error("The validation files are missing.");

  const byId = new Map<string, TestResult[]>();
  for (const file of results?.testResults ?? []) {
    const short = shortFile(file.name);
    for (const a of file.assertionResults) {
      const status = a.status === "passed" ? "passed" : a.status === "failed" ? "failed" : "skipped";
      // The test's own name only: the heading of its group proves nothing (D2).
      for (const id of new Set(a.title.match(REQUIREMENT_ID) ?? [])) {
        byId.set(id, [...(byId.get(id) ?? []), { name: a.fullName, file: short, status }]);
      }
    }
  }

  const rows: MatrixRow[] = urs.requirements.map((r) => {
    const t = trace.items[r.id] ?? { method: "test" as const, meets: "Not traced" };
    const tests = byId.get(r.id) ?? [];
    let result: MatrixRow["result"];
    if (tests.some((x) => x.status === "failed")) result = "Failed";
    else if (tests.some((x) => x.status === "passed")) result = "Passed";
    else if (t.method === "inspection") result = "By inspection";
    else if (t.method === "procedure") result = "By procedure";
    else result = "Not run";
    return { ...r, ...t, tests, result };
  });

  return {
    document: urs.document,
    issue: urs.issue,
    reviewedOn: trace.reviewedOn,
    reviewedBy: trace.reviewedBy,
    lastRun: results?.startTime ? new Date(results.startTime).toISOString() : null,
    run: results?.aegis ?? null,
    rows,
    totals: {
      requirements: rows.length,
      passed: rows.filter((r) => r.result === "Passed").length,
      failed: rows.filter((r) => r.result === "Failed").length,
      notRun: rows.filter((r) => r.result === "Not run").length,
      other: rows.filter((r) => r.result === "By inspection" || r.result === "By procedure").length,
      tests: [...byId.values()].reduce((n, list) => n + list.length, 0),
    },
  };
}
