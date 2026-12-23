import type { Db } from "./store/db.ts";
import { cairoDay } from "./time.ts";

/**
 * TR-13: training compliance. For a year, of the training that was due by today, the share that is done, and the
 * share done by its due date. It counts every assignment AEGIS makes (documents to read and sign, induction,
 * joiners, movers, the refresher and the Annual Training Plan's sessions) for the people active today. Training
 * not yet due does not count against anyone; a correction and training recorded from outside AEGIS are evidence,
 * not assignments, and a withdrawn (superseded) assignment is no longer due.
 *
 * A group with nothing due has no percentage: it reads "nothing due", never 0% and never 100%.
 */
export type Tally = { due: number; done: number; onTime: number; open: number; pct: number | null; onTimePct: number | null };

type Row = {
  user_id: number; name: string; hr_id: string; job_title: string; department: string | null; manager_hr_id: string | null;
  kind: string; title: string; status: "open" | "done"; due_on: string; done_at: string | null; code: string | null; doc_title: string | null;
};

const KINDS: Record<string, string> = {
  issue: "Documents (read and sign)", joiner: "Documents (read and sign)", mover: "Documents (read and sign)", refresher: "Annual refresher",
  induction: "Induction", plan: "Annual Training Plan",
};

function pct(part: number, whole: number): number | null {
  return whole ? Math.floor((part / whole) * 1000) / 10 : null;
}

function tally(rows: Row[]): Tally {
  const done = rows.filter((r) => r.status === "done");
  const onTime = done.filter((r) => r.done_at && cairoDay(r.done_at) <= r.due_on).length;
  return { due: rows.length, done: done.length, onTime, open: rows.length - done.length, pct: pct(done.length, rows.length), onTimePct: pct(onTime, rows.length) };
}

function group<K extends string>(rows: Row[], keyOf: (r: Row) => K): Map<K, Row[]> {
  const out = new Map<K, Row[]>();
  for (const r of rows) out.set(keyOf(r), [...(out.get(keyOf(r)) ?? []), r]);
  return out;
}

/** Lowest compliance first, so the gaps lead; a group with nothing due goes last. */
function worstFirst<T extends Tally & { label: string }>(list: T[]): T[] {
  return list.sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101) || b.open - a.open || a.label.localeCompare(b.label));
}

/** Every piece of training that was due by today, in one year or in one month (MN-02): what every figure of it is counted from. */
function dueRows(db: Db, period: string, today: string, managerHrId?: string): Row[] {
  return db.prepare(
    `SELECT t.user_id, u.name, u.hr_id, u.job_title, u.department, u.manager_hr_id, t.kind, t.title, t.status, t.due_on, t.done_at, d.code, d.title AS doc_title
     FROM training t JOIN users u ON u.id = t.user_id LEFT JOIN documents d ON d.id = t.document_id
     WHERE u.status = 'active' AND t.kind NOT IN ('correction', 'external') AND t.status IN ('open', 'done')
       AND substr(t.due_on, 1, ?) = ? AND (t.status = 'done' OR t.due_on < ?)
       ${managerHrId ? "AND u.manager_hr_id = ? COLLATE NOCASE" : ""} ORDER BY t.due_on, u.name, t.id`,
  ).all(...[period.length, period, today, ...(managerHrId ? [managerHrId] : [])]) as Row[];
}

/** MN-02: the training that was due in one month: the figure, and every piece it is counted from. */
export function trainingOfMonth(db: Db, month: string, today = cairoDay()): Tally & { rows: { who: string; what: string; due: string; done: string | null }[] } {
  const rows = dueRows(db, month, today);
  return { ...tally(rows), rows: rows.map((r) => ({ who: r.name, what: r.title, due: r.due_on, done: r.done_at ? cairoDay(r.done_at) : null })) };
}

export function trainingCompliance(db: Db, opts: { year: number; today?: string; managerHrId?: string }) {
  const today = opts.today ?? cairoDay();
  const rows = dueRows(db, String(opts.year), today, opts.managerHrId);

  const byPerson = worstFirst([...group(rows, (r) => String(r.user_id))].map(([, list]) => ({
    label: list[0].name, hrId: list[0].hr_id, jobTitle: list[0].job_title, department: list[0].department ?? "", ...tally(list),
  })));
  const byDepartment = worstFirst([...group(rows, (r) => r.department?.trim() || "No department")].map(([label, list]) => ({ label, people: new Set(list.map((r) => r.user_id)).size, ...tally(list) })));
  const byJobTitle = worstFirst([...group(rows, (r) => r.job_title.trim() || "No job title")].map(([label, list]) => ({ label, people: new Set(list.map((r) => r.user_id)).size, ...tally(list) })));
  const byDocument = worstFirst([...group(rows.filter((r) => r.code), (r) => r.code!)].map(([label, list]) => ({ label, title: list[0].doc_title ?? "", people: new Set(list.map((r) => r.user_id)).size, ...tally(list) })));
  const byKind = [...group(rows, (r) => KINDS[r.kind] ?? r.kind)].map(([label, list]) => ({ label, ...tally(list) }));

  return { year: opts.year, asOf: today, overall: tally(rows), people: byPerson.length, byPerson, byDepartment, byJobTitle, byDocument, byKind };
}

/** The years that have any training due, newest first, with this year always offered. */
export function complianceYears(db: Db, today = cairoDay()): number[] {
  const years = new Set((db.prepare("SELECT DISTINCT substr(due_on, 1, 4) AS y FROM training").all() as { y: string }[]).map((r) => Number(r.y)).filter(Boolean));
  years.add(Number(today.slice(0, 4)));
  return [...years].sort((a, b) => b - a);
}
