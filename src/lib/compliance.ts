import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * CM-01: the compliance matrix. Each requirement of AEGIS-URS-001 (validation/urs.json), the function that meets
 * it and how it is verified (validation/traceability.json), and the latest automated result for every test
 * whose name starts with the requirement's id (validation/results.json, written by `npm run test:evidence`).
 */
export type Requirement = { id: string; group: string; text: string; source: string; criticality: "High" | "Medium" | "Low"; depth: "Full" | "Scripted" | "Verified"; risks: string[] };
export type Trace = { method: "test" | "inspection" | "procedure"; meets: string; evidence?: string };
export type TestResult = { name: string; file: string; status: "passed" | "failed" | "skipped" };
export type MatrixRow = Requirement & Trace & { tests: TestResult[]; result: "Passed" | "Failed" | "Not run" | "By inspection" | "By procedure" };

/** A requirement id: its group's prefix of two to four capital letters, then two digits. A new module may bring a
 * new prefix (CA-01 for CAPA); an id that is not in the URS matches nothing in the matrix. */
export const REQUIREMENT_ID = /\b[A-Z]{2,4}-\d{2}\b/g;

type Results = { startTime?: number; testResults?: { name: string; assertionResults: { fullName: string; title: string; status: string }[] }[] };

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
    const short = file.name.replace(/\\/g, "/").replace(/^.*\/tests\//, "tests/");
    for (const a of file.assertionResults) {
      const status = a.status === "passed" ? "passed" : a.status === "failed" ? "failed" : "skipped";
      for (const id of new Set(a.fullName.match(REQUIREMENT_ID) ?? [])) {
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
