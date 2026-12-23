import { AegisError, audit, requireReason, type Actor } from "./audit.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";

/**
 * The parameters set by the SOPs in force (AEGIS-URS-001, Section 08). AEGIS applies whatever value Quality
 * enters, so a change to an SOP never needs a change to the software. Every change is audited with a reason
 * (NF-02). The defaults are the values of the current issues of QAS001 and QAS002, and, for the access review (P-10), of the
 * AEGIS computer-systems SOP drafted in Stage 1.
 */
export const PARAMETERS = {
  "P-01": { key: "review_working_days", label: "Review comments due", unit: "working days", value: 5, min: 1, max: 30 },
  "P-02": { key: "effective_max_days", label: "Effective date, at most this many days after approval", unit: "days", value: 31, min: 1, max: 60 },
  "P-03": { key: "review_interval_months", label: "Periodic review interval", unit: "months", value: 36, min: 6, max: 60 },
  "P-04": { key: "obsolete_keep_years", label: "Keeping obsolete documents", unit: "years", value: 4, min: 1, max: 50 },
  "P-05": { key: "induction_days", label: "Induction due after joining", unit: "days", value: 30, min: 1, max: 90 },
  "P-06": { key: "refresher_day", label: "Annual refresher date", unit: "MM-DD", value: "07-01" },
  "P-07": { key: "pass_mark", label: "Assessment pass mark", unit: "%", value: 80, min: 50, max: 100 },
  "P-08": { key: "staff_hold_percent", label: "Staff-link safety hold", unit: "% of active users", value: 10, min: 1, max: 100 },
  "P-09": { key: "copy_return_days", label: "Old printed copies handed back", unit: "working days", value: 5, min: 1, max: 30 },
  "P-10": { key: "access_review_months", label: "Access review interval", unit: "months", value: 6, min: 1, max: 12 },
  "P-11": { key: "request_signed_in_aegis", label: "Requests for an SOP (QAS001-F01) signed in AEGIS", unit: "1 signed here, 0 on the signed paper with its scan", value: 0, min: 0, max: 1 },
} as const;

export type ParamId = keyof typeof PARAMETERS;

export function getParam(db: Db, id: ParamId): number | string {
  const def = PARAMETERS[id];
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(def.key) as { value: string } | undefined;
  if (!row) return def.value;
  return typeof def.value === "number" ? Number(row.value) : row.value;
}

export function num(db: Db, id: ParamId): number {
  return Number(getParam(db, id));
}

/** NF-02: only Quality changes a parameter, with a reason. */
export function setParam(db: Db, quality: User, id: ParamId, raw: string, reason: string) {
  assertCan(quality, "manageSettings");
  const actor = actorOf(quality);
  const why = requireReason(reason);
  const def = PARAMETERS[id];
  let value: string;
  if (typeof def.value === "number") {
    const n = Number(raw);
    const { min, max } = def as { min: number; max: number };
    if (!Number.isInteger(n) || n < min || n > max) throw new AegisError(`${def.label} must be a whole number from ${min} to ${max}.`);
    value = String(n);
  } else {
    if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(raw)) throw new AegisError("The refresher date must be written MM-DD, for example 07-01.");
    value = raw;
  }
  const before = getParam(db, id);
  tx(db, () => {
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(def.key, value);
    audit(db, actor, { action: "Parameter changed", entity: "parameter", ref: id, summary: `${id} ${def.label} changed from ${before} to ${value}.`, before: { value: before }, after: { value }, reason: why }, nowIso());
  });
}

/** Department codes, the controlled list from QAS001 (DC-04). */
export const QAS001_DEPARTMENTS: [string, string][] = [
  ["TM", "Top Management"], ["QA", "Quality Assurance"], ["RD", "Research and Development"], ["MT", "Marketing"],
  ["HR", "Human Resources"], ["PV", "Pharmacovigilance"], ["LD", "Learning and Development"], ["PU", "Purchasing"],
  ["SA", "Sales"], ["RA", "Registration and Regulatory Affairs"], ["FN", "Finance"], ["TO", "Toll Manufacturing"],
];

export function seedDepartments(db: Db, actor: Actor) {
  const at = nowIso();
  tx(db, () => {
    for (const [code, name] of QAS001_DEPARTMENTS) {
      const done = db.prepare("INSERT OR IGNORE INTO departments (code, name, created_at) VALUES (?, ?, ?)").run(code, name, at);
      if (done.changes) audit(db, actor, { action: "Department added", entity: "department", ref: code, summary: `Department ${name} (${code}) added from QAS001.`, after: { code, name } }, at);
    }
  });
}

/** DC-04: Quality adds a department (for example Warehouse, IT or Medical) with a recorded reason. */
export function addDepartment(db: Db, quality: User, code: string, name: string, reason: string) {
  assertCan(quality, "manageSettings");
  const actor = actorOf(quality);
  const why = requireReason(reason);
  const c = code.trim().toUpperCase();
  const n = name.trim();
  if (!/^[A-Z]{2}$/.test(c)) throw new AegisError("A department code is two letters, for example WH.");
  if (n.length < 2) throw new AegisError("Please give the department's name.");
  if (db.prepare("SELECT 1 FROM departments WHERE code = ? OR name = ?").get(c, n)) throw new AegisError("That department code or name is already in use.");
  const at = nowIso();
  tx(db, () => {
    db.prepare("INSERT INTO departments (code, name, created_at) VALUES (?, ?, ?)").run(c, n, at);
    audit(db, actor, { action: "Department added", entity: "department", ref: c, summary: `Department ${n} (${c}) added.`, after: { code: c, name: n }, reason: why }, at);
  });
}

export function departments(db: Db): { code: string; name: string }[] {
  return db.prepare("SELECT code, name FROM departments ORDER BY name").all() as { code: string; name: string }[];
}
