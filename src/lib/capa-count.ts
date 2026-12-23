import type { Capa } from "./capa.ts";
import { classesOf as complaintClasses, complaintOf, DEFECTS } from "./complaint.ts";
import { CAUSES, deviationOf } from "./deviation.ts";
import { reportOf, STAGES } from "./nonconformance.ts";
import { recordByNumber } from "./quality-record.ts";
import type { Db } from "./store/db.ts";
import { addDays, cairoDay, daysBetween } from "./time.ts";

/**
 * CA-11: did it work? AEGIS counts how often the problem of a CAPA happened, over the same number of days before it was found and
 * after its last action was done, and puts the two side by side in front of the person who checks. It says a number and names
 * the records; whether it worked is theirs to say. The problem is the one its source shows: a deviation of the same department
 * with the same kind of cause, a complaint of the same defect on the same product, or stock of the same product that failed at
 * the same stage. A CAPA from an audit, a trend or anywhere else has nothing AEGIS can count, and it says so.
 */
export type Span = { from: string; to: string; numbers: string[] };
export type ProblemCount = { days: number; counted: string; before: Span; after: Span };

type Same = { counted: string; sql: string; args: (string | number)[] };

function sameProblem(db: Db, capa: Pick<Capa, "source_ref">): Same | null {
  const number = /\b(DEV|CMP|NCR)-\d{4}-\d{3}\b/.exec(capa.source_ref.toUpperCase())?.[0];
  const r = number ? recordByNumber(db, number) : null;
  if (!r) return null;
  if (r.kind === "deviation") {
    const kind = deviationOf(db, r.id).investigation.category as keyof typeof CAUSES | undefined;
    if (!kind) return null;
    return {
      counted: `Deviations of ${r.department_name} whose cause is ${CAUSES[kind].toLowerCase()}`,
      sql: "SELECT q.number, x.found_at AS at FROM dv_deviations x JOIN qa_records q ON q.id = x.record_id WHERE q.department = ? AND json_extract(x.investigation, '$.category') = ?", args: [r.department, kind],
    };
  }
  if (r.kind === "complaint") {
    const c = complaintOf(db, r.id), last = complaintClasses(db, r.id).at(-1);
    if (!last) return null;
    return {
      counted: `Complaints about ${c.product}: ${DEFECTS[last.defect].label.toLowerCase()}`,
      sql: "SELECT q.number, x.received_at AS at FROM cp_complaints x JOIN qa_records q ON q.id = x.record_id WHERE x.product = ? AND (SELECT k.defect FROM cp_classes k WHERE k.record_id = q.id ORDER BY k.no DESC LIMIT 1) = ?",
      args: [c.product, last.defect],
    };
  }
  if (r.kind === "nonconformance") {
    const n = reportOf(db, r.id);
    return {
      counted: `Non-conformance reports about ${n.product}, found ${STAGES[n.stage].toLowerCase()}`,
      sql: "SELECT q.number, x.found_at AS at FROM nc_reports x JOIN qa_records q ON q.id = x.record_id WHERE x.product = ? AND x.stage = ?", args: [n.product, n.stage],
    };
  }
  return null;
}

/** The two counts as they stand today, or null when its source shows nothing AEGIS can count. `lastDone` is the day its last action was reported done. */
export function countProblem(db: Db, capa: Pick<Capa, "source_ref" | "found_on">, lastDone: string | null, today: string): ProblemCount | null {
  const same = lastDone && lastDone < today ? sameProblem(db, capa) : null;
  if (!same) return null;
  const days = daysBetween(lastDone!, today);
  const rows = db.prepare(`${same.sql} AND q.state NOT IN ('withdrawn', 'rejected', 'cancelled') ORDER BY at, q.id`).all(...same.args) as { number: string; at: string }[];
  const within = (from: string, to: string): Span => ({ from, to, numbers: rows.filter((x) => cairoDay(x.at) >= from && cairoDay(x.at) <= to).map((x) => x.number) });
  return { days, counted: same.counted, before: within(addDays(capa.found_on, 1 - days), capa.found_on), after: within(addDays(lastDone!, 1), today) };
}

/** What was counted on the day of the check, for good. */
export function keptCount(db: Db, recordId: number, rev: number): ProblemCount | null {
  const k = db.prepare("SELECT * FROM capa_counts WHERE record_id = ? AND rev = ?").get(recordId, rev) as
    | { days: number; counted: string; before_from: string; before_to: string; before_numbers: string; after_from: string; after_to: string; after_numbers: string }
    | undefined;
  return k ? { days: k.days, counted: k.counted, before: { from: k.before_from, to: k.before_to, numbers: JSON.parse(k.before_numbers) }, after: { from: k.after_from, to: k.after_to, numbers: JSON.parse(k.after_numbers) } } : null;
}

export function keepCount(db: Db, recordId: number, rev: number, c: ProblemCount, at: string) {
  db.prepare("INSERT INTO capa_counts (record_id, rev, days, before_from, before_to, before_numbers, after_from, after_to, after_numbers, counted, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(recordId, rev, c.days, c.before.from, c.before.to, JSON.stringify(c.before.numbers), c.after.from, c.after.to, JSON.stringify(c.after.numbers), c.counted, at);
}

/** "5 in the 92 days before it was found, 1 in the 92 days after its last action." */
export const countSaid = (c: ProblemCount) => `${c.before.numbers.length} in the ${c.days} days before it was found, ${c.after.numbers.length} in the ${c.days} days after its last action.`;
