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
 * the same stage. A CAPA from an audit, a trend or anywhere else has nothing AEGIS can count, and it says so. A record among
 * them whose cause or class is not written yet may be one more of them: it is named beside the count, never left out in silence.
 */
export type Span = { from: string; to: string; numbers: string[]; /** Those with no cause, or no class, yet. */ open: string[] };
export type ProblemCount = { days: number; counted: string; /** What an open one still lacks. */ lacking: string; before: Span; after: Span };

/** The records it is counted among, what each says, and what a record of the same problem says. */
type Same = { counted: string; lacking: string; sql: string; args: (string | number)[]; says: string };

function sameProblem(db: Db, capa: Pick<Capa, "source_ref">): Same | null {
  const number = /\b(DEV|CMP|NCR)-\d{4}-\d{3}\b/.exec(capa.source_ref.toUpperCase())?.[0];
  const r = number ? recordByNumber(db, number) : null;
  if (!r) return null;
  if (r.kind === "deviation") {
    const kind = deviationOf(db, r.id).investigation.category as keyof typeof CAUSES | undefined;
    if (!kind) return null;
    return {
      counted: `Deviations of ${r.department_name} whose cause is ${CAUSES[kind].toLowerCase()}`,
      lacking: "No cause yet", says: kind,
      sql: "SELECT q.number, q.closed_at, x.found_at AS at, json_extract(x.investigation, '$.category') AS says FROM dv_deviations x JOIN qa_records q ON q.id = x.record_id WHERE x.planned = 0 AND q.department = ?", args: [r.department],
    };
  }
  if (r.kind === "complaint") {
    const c = complaintOf(db, r.id), last = complaintClasses(db, r.id).at(-1);
    if (!last) return null;
    return {
      counted: `Complaints about ${c.product}: ${DEFECTS[last.defect].label.toLowerCase()}`,
      lacking: "No class yet", says: last.defect,
      sql: "SELECT q.number, q.closed_at, x.received_at AS at, (SELECT k.defect FROM cp_classes k WHERE k.record_id = q.id ORDER BY k.no DESC LIMIT 1) AS says FROM cp_complaints x JOIN qa_records q ON q.id = x.record_id WHERE x.product = ?", args: [c.product],
    };
  }
  if (r.kind === "nonconformance") {
    const n = reportOf(db, r.id);
    return {
      counted: `Non-conformance reports about ${n.product}, found ${STAGES[n.stage].toLowerCase()}`,
      lacking: "No stage yet", says: n.stage,
      sql: "SELECT q.number, q.closed_at, x.found_at AS at, x.stage AS says FROM nc_reports x JOIN qa_records q ON q.id = x.record_id WHERE x.product = ?", args: [n.product],
    };
  }
  return null;
}

/** The two counts as they stand today, or null when its source shows nothing AEGIS can count. `lastDone` is the day its last action was reported done. */
export function countProblem(db: Db, capa: Pick<Capa, "source_ref" | "found_on">, lastDone: string | null, today: string): ProblemCount | null {
  const same = lastDone && lastDone < today ? sameProblem(db, capa) : null;
  if (!same) return null;
  const days = daysBetween(lastDone!, today);
  const rows = db.prepare(`${same.sql} AND q.state NOT IN ('withdrawn', 'rejected', 'cancelled') ORDER BY at, q.id`).all(...same.args) as { number: string; at: string; says: string | null; closed_at: string | null }[];
  const within = (from: string, to: string): Span => {
    const its = rows.filter((x) => cairoDay(x.at) >= from && cairoDay(x.at) <= to);
    return { from, to, numbers: its.filter((x) => x.says === same.says).map((x) => x.number), open: its.filter((x) => !x.says && !x.closed_at).map((x) => x.number) };
  };
  return { days, counted: same.counted, lacking: same.lacking, before: within(addDays(capa.found_on, 1 - days), capa.found_on), after: within(addDays(lastDone!, 1), today) };
}

/** What was counted on the day of the check, for good. */
export function keptCount(db: Db, recordId: number, rev: number): ProblemCount | null {
  const k = db.prepare("SELECT * FROM capa_counts WHERE record_id = ? AND rev = ?").get(recordId, rev) as
    | { days: number; counted: string; lacking: string; before_from: string; before_to: string; before_numbers: string; before_open: string; after_from: string; after_to: string; after_numbers: string; after_open: string }
    | undefined;
  const span = (from: string, to: string, numbers: string, open: string): Span => ({ from, to, numbers: JSON.parse(numbers), open: JSON.parse(open) });
  return k ? { days: k.days, counted: k.counted, lacking: k.lacking, before: span(k.before_from, k.before_to, k.before_numbers, k.before_open), after: span(k.after_from, k.after_to, k.after_numbers, k.after_open) } : null;
}

export function keepCount(db: Db, recordId: number, rev: number, c: ProblemCount, at: string) {
  db.prepare("INSERT INTO capa_counts (record_id, rev, days, before_from, before_to, before_numbers, before_open, after_from, after_to, after_numbers, after_open, counted, lacking, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(recordId, rev, c.days, c.before.from, c.before.to, JSON.stringify(c.before.numbers), JSON.stringify(c.before.open), c.after.from, c.after.to, JSON.stringify(c.after.numbers), JSON.stringify(c.after.open), c.counted, c.lacking, at);
}

/** "No cause yet: 1 more before it was found, 2 more after its last action. The count may still rise." Nothing when every record says what it is. */
export function openSaid(c: ProblemCount): string {
  const [b, a] = [c.before.open.length, c.after.open.length];
  const where = [b ? `${b} more before it was found` : "", a ? `${a} more after its last action` : ""].filter(Boolean).join(", ");
  return where ? `${c.lacking}: ${where}. The count may still rise.` : "";
}
/** "5 in the 92 days before it was found, 1 in the 92 days after its last action." */
export const countSaid = (c: ProblemCount) => `${c.before.numbers.length} in the ${c.days} days before it was found, ${c.after.numbers.length} in the ${c.days} days after its last action. ${openSaid(c)}`.trim();
