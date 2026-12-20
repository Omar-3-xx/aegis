import { signature } from "./signature.ts";
import { AegisError, audit, requireReason } from "./audit.ts";
import { draftedAfter, draftedSaid } from "./claude-draft.ts";
import { auditLine, findingName, GRADES, inTime, listed, monthName, notIndependent, reviewDue, settleAudit, type AuditLine, type Grade } from "./audit-record.ts";
import { lines, oneOf, wholeNumber, words, worker } from "./issue-setup.ts";
import { APPROVER, getRecord, isQuality, KIND, openRecordFor, QUALITY, tell, type QaRecord } from "./quality-record.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, isDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, can, type User } from "./users.ts";

/**
 * The audit programme (AU-01 to AU-03, AU-10): who may audit, what is audited and how risky it is, the plan of each year
 * with the Chief Executive Officer's signature, and the summary of the year before. An approved plan is never rewritten:
 * a change to it is a new line, with its reason.
 */
const ENTITY = "audit programme";

// ── The approved auditors (AU-01) ──

export type Auditor = { id: number; user_id: number | null; name: string; firm: string; training: string; added_at: string; active: number; removed_at: string | null; removed_reason: string | null };
export const auditors = (db: Db, withRemoved = false) => db.prepare(
  `SELECT p.id, p.user_id, p.name, p.firm, p.training, p.added_at, COALESCE(u.status = 'active', 1) AS active, p.removed_at, p.removed_reason FROM au_auditors p LEFT JOIN users u ON u.id = p.user_id
   ${withRemoved ? "" : "WHERE p.removed_at IS NULL"} ORDER BY p.removed_at IS NOT NULL, p.firm <> '', p.name, p.id`,
).all() as Auditor[];
export function auditorFor(db: Db, id: number): Auditor {
  const a = auditors(db).find((x) => x.id === id);
  if (!a || !a.active) throw new AegisError("Please choose somebody from the list of approved auditors.");
  return a;
}
const TRAINED = "how they were trained in this procedure and in auditing, and when";

/** One of ours is chosen by their account. Somebody from outside is written down with their firm. */
export function addAuditor(db: Db, user: User, input: { userId: number; name: string; firm: string; training: string }, now = nowIso()): number {
  assertCan(user, "manageIssues");
  const inside = input.userId ? worker(db, input.userId, "the auditor") : null;
  const name = inside?.name ?? words(input.name, "the name of the auditor", 3, 100);
  const firm = inside ? "" : words(input.firm, "the firm the auditor works for", 2, 200);
  const training = lines(input.training, TRAINED, 5, 1000);
  if (auditors(db).some((a) => (inside ? a.user_id === inside.id : !a.user_id && a.name.toLowerCase() === name.toLowerCase() && a.firm.toLowerCase() === firm.toLowerCase()))) throw new AegisError(`${name} is already in the list.`);
  return tx(db, () => {
    const id = Number(db.prepare("INSERT INTO au_auditors (user_id, name, firm, training, added_at, added_by) VALUES (?, ?, ?, ?, ?, ?)").run(inside?.id ?? null, name, firm, training, now, user.id).lastInsertRowid);
    audit(db, actorOf(user), { action: "Auditor approved", entity: ENTITY, ref: name, summary: `${name}${firm ? `, ${firm}` : ""}, may audit. ${training}`, after: { name, ...(firm ? { firm } : {}), training } }, now);
    return id;
  });
}

export function saveTraining(db: Db, user: User, auditorId: number, training: string, now = nowIso()) {
  assertCan(user, "manageIssues");
  const a = auditors(db).find((x) => x.id === auditorId);
  if (!a) throw new AegisError("That auditor is not in the list.");
  const text = lines(training, TRAINED, 5, 1000);
  if (text === a.training) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE au_auditors SET training = ? WHERE id = ?").run(text, a.id);
    audit(db, actorOf(user), { action: "Training of an auditor written", entity: ENTITY, ref: a.name, summary: `${a.name}: ${text}`, before: { training: a.training }, after: { training: text } }, now);
  });
}

/** The audits that are not finished and have this auditor, or this area. */
const openWith = (db: Db, sql: string, id: number) => (db.prepare(`SELECT q.number FROM qa_records q WHERE q.kind = 'audit' AND q.state NOT IN ('closed', 'withdrawn') AND q.id IN (${sql}) ORDER BY q.id`).all(id) as { number: string }[]).map((r) => r.number);

export function removeAuditor(db: Db, user: User, auditorId: number, reason: string, now = nowIso()) {
  assertCan(user, "manageIssues");
  const a = auditors(db).find((x) => x.id === auditorId);
  if (!a) throw new AegisError("That auditor is not in the list.");
  const busy = openWith(db, "SELECT record_id FROM au_team WHERE auditor_id = ? AND removed_at IS NULL", a.id);
  if (busy.length) throw new AegisError(`${a.name} is in the team of ${listed(busy)}. Give that work to somebody else first.`);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE au_auditors SET removed_at = ?, removed_reason = ? WHERE id = ?").run(now, why, a.id);
    audit(db, actorOf(user), { action: "Auditor taken off the list", entity: ENTITY, ref: a.name, summary: `${a.name} no longer audits. ${why}`, reason: why }, now);
  });
}

// ── What is audited (AU-02) ──

export const AREA_KINDS = { process: "A process of ours", third: "A third party" } as const;
export type Area = { id: number; name: string; kind: keyof typeof AREA_KINDS; department: string | null; department_name: string | null; pv: 0 | 1; retired_at: string | null; retired_reason: string | null };
export const areas = (db: Db, withRetired = false) => db.prepare(
  `SELECT x.id, x.name, x.kind, x.department, d.name AS department_name, x.pv, x.retired_at, x.retired_reason FROM au_areas x LEFT JOIN departments d ON d.code = x.department ${withRetired ? "" : "WHERE x.retired_at IS NULL"}
   ORDER BY x.retired_at IS NOT NULL, x.kind, x.id`,
).all() as Area[];
export function areaFor(db: Db, id: number): Area {
  const x = areas(db).find((a) => a.id === id);
  if (!x) throw new AegisError("Please choose what is audited.");
  return x;
}

/** The processes of the quality system, as the Quality Manual lists them (QAM001), and the department whose own work each one is. */
const PROCESSES: [name: string, department: string | null, pv?: boolean][] = [
  ["Document control", "QA"], ["Training and competence", "LD"], ["Records and data integrity", "QA"], ["Computerised systems", "QA"], ["Organisation, job descriptions and personnel files", "HR"], ["Deviations", "QA"],
  ["Corrective and preventive action (CAPA)", "QA"], ["Change control", "QA"], ["Quality risk management", "QA"], ["Contract manufacturers and suppliers", "TO"], ["Batch release to market and non-conformance", "QA"], ["Artwork and packaging material", "TO"],
  ["Product lifecycle and regulatory status", "RA"], ["Complaints", "QA"], ["Recall and rapid alert", "QA"], ["Storage and distribution (the store)", null], ["Pharmacovigilance", "PV", true], ["Internal audit and inspections", "QA"],
  ["Management review and improvement", "TM"], ["Business continuity and crisis", "TM"],
];
export const processesLeft = (db: Db) => {
  const there = new Set(areas(db, true).map((a) => a.name.toLowerCase()));
  return PROCESSES.filter(([name]) => !there.has(name.toLowerCase()));
};

const insertArea = (db: Db, user: User, a: { name: string; kind: string; department: string | null; pv: boolean }, now: string) => Number(
  db.prepare("INSERT INTO au_areas (name, kind, department, pv, added_at, added_by) VALUES (?, ?, ?, ?, ?, ?)").run(a.name, a.kind, a.department, a.pv ? 1 : 0, now, user.id).lastInsertRowid,
);
export function addProcesses(db: Db, user: User, now = nowIso()): number {
  assertCan(user, "manageIssues");
  const left = processesLeft(db);
  if (!left.length) throw new AegisError("Every process of the Quality Manual is already in the list.");
  tx(db, () => {
    for (const [name, department, pv] of left) insertArea(db, user, { name, kind: "process", department, pv: !!pv }, now);
    audit(db, actorOf(user), { action: "Processes added to what is audited", entity: ENTITY, ref: "QAM001", summary: `${left.length} processes of the Quality Manual were added.`, after: { areas: left.map(([name]) => name) } }, now);
  });
  return left.length;
}

export type AreaInput = { name: string; kind: string; department: string; pv: boolean };
export function saveArea(db: Db, user: User, areaId: number | null, input: AreaInput, reason = "", now = nowIso()): number {
  assertCan(user, "manageIssues");
  const old = areaId ? areaFor(db, areaId) : null;
  const kind = old?.kind ?? oneOf(input.kind, AREA_KINDS, "whether it is a process or a third party");
  const name = old?.name ?? words(input.name, kind === "third" ? "the name of the third party" : "the name of the process", 3, 200);
  const department = kind === "third" ? null : input.department.trim().toUpperCase() || null;
  if (department && !db.prepare("SELECT 1 FROM departments WHERE code = ?").get(department)) throw new AegisError("Please choose the department whose own work it is.");
  if (!old && areas(db).some((a) => a.name.toLowerCase() === name.toLowerCase())) throw new AegisError(`${name} is already in the list.`);
  if (old && old.department === department && !!old.pv === input.pv) throw new AegisError("Nothing was changed.");
  const why = old ? requireReason(reason) : null;
  const said = (d: string | null, pv: boolean) => ({ department: d, pharmacovigilance: pv });
  return tx(db, () => {
    const id = old?.id ?? insertArea(db, user, { name, kind, department, pv: input.pv }, now);
    if (old) db.prepare("UPDATE au_areas SET department = ?, pv = ? WHERE id = ?").run(department, input.pv ? 1 : 0, id);
    audit(db, actorOf(user), {
      action: old ? "Area of audit changed" : "Area of audit added", entity: ENTITY, ref: name, summary: `${name}: ${AREA_KINDS[kind].toLowerCase()}.${why ? ` ${why}` : ""}`, before: old ? said(old.department, !!old.pv) : undefined, after: { kind: AREA_KINDS[kind], ...said(department, input.pv) }, reason: why,
    }, now);
    return id;
  });
}

export function retireArea(db: Db, user: User, areaId: number, reason: string, now = nowIso()) {
  assertCan(user, "manageIssues");
  const a = areaFor(db, areaId);
  const busy = openWith(db, "SELECT record_id FROM au_audits WHERE area_id = ?", a.id);
  if (busy.length) throw new AegisError(`${listed(busy)} is still open for it.`);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE au_areas SET retired_at = ?, retired_reason = ? WHERE id = ?").run(now, why, a.id);
    audit(db, actorOf(user), { action: "Area of audit taken off the list", entity: ENTITY, ref: a.name, summary: `${a.name} is no longer audited. ${why}`, reason: why }, now);
  });
}

// ── The plan of a year (AU-02, AU-03) ──

export const LEVELS = { high: "High", medium: "Medium", low: "Low" } as const;
export type Level = keyof typeof LEVELS;
/** Every how many years an area of each rating is audited (QAS011, part 1). */
export const EVERY: Record<Level, number> = { high: 1, medium: 2, low: 3 };
export const EVERY_SAID: Record<Level, string> = { high: "Every year", medium: "Every two years", low: "Every three years" };

export type Plan = { id: number; year: number; strategy: string; room: string; qppv: string; written_at: string; writer: string; approved_at: string | null; approver: string | null; ceo: string; ceo_on: string | null };
const PLANS = `SELECT p.id, p.year, p.strategy, p.room, p.qppv, p.written_at, w.name AS writer, p.approved_at, a.name AS approver, p.ceo, p.ceo_on FROM au_plans p JOIN users w ON w.id = p.written_by LEFT JOIN users a ON a.id = p.approved_by`;
export const plans = (db: Db) => db.prepare(`${PLANS} ORDER BY p.year DESC`).all() as Plan[];
export const planOf = (db: Db, year: number) => (db.prepare(`${PLANS} WHERE p.year = ?`).get(year) as Plan | undefined) ?? null;
export type Rating = { area_id: number; area: string; kind: Area["kind"]; pv: 0 | 1; retired: 0 | 1; level: Level; why: string; last_on: string | null; open_findings: string; year: number };
export const ratingsOf = (db: Db, planId: number) => db.prepare(
  `SELECT g.area_id, x.name AS area, x.kind, x.pv, x.retired_at IS NOT NULL AS retired, g.level, g.why, g.last_on, g.open_findings, g.year FROM au_ratings g JOIN au_areas x ON x.id = g.area_id WHERE g.plan_id = ? ORDER BY x.kind, x.id`,
).all(planId) as Rating[];
export type PlanChange = { id: number; at: string; by: string; what: string; reason: string };
export const changesOf = (db: Db, planId: number) => db.prepare("SELECT c.id, c.at, u.name AS by, c.what, c.reason FROM au_changes c JOIN users u ON u.id = c.by_id WHERE c.plan_id = ? ORDER BY c.id").all(planId) as PlanChange[];
const lineOf = (db: Db, id: number, now: string) => auditLine(db, getRecord(db, id) as QaRecord, now);
export const auditsOfPlan = (db: Db, planId: number, now = nowIso()) => (db.prepare("SELECT record_id AS id FROM au_audits WHERE plan_id = ? ORDER BY month, record_id").all(planId) as { id: number }[]).map((r) => lineOf(db, r.id, now));

/** The last audit of an area that reached its closing meeting. A follow-up looks at some findings only, and an inspection is not ours. */
export function lastAuditOf(db: Db, areaId: number): { on: string; number: string } | null {
  const row = db.prepare(
    `SELECT e.at, q.number FROM au_events e JOIN au_audits a ON a.record_id = e.record_id JOIN qa_records q ON q.id = e.record_id
     WHERE a.area_id = ? AND a.type IN ('planned', 'for_cause') AND e.kind = 'closing' AND e.struck_at IS NULL ORDER BY e.at DESC LIMIT 1`,
  ).get(areaId) as { at: string; number: string } | undefined;
  return row ? { on: cairoDay(row.at), number: row.number } : null;
}
/** The findings of an area that are not closed yet, such as AUD-2027-01/F02, major. */
export const openFindingsOf = (db: Db, areaId: number): string => (db.prepare(
  `SELECT q.number, f.no, f.grade FROM au_findings f JOIN qa_records q ON q.id = f.record_id JOIN au_audits a ON a.record_id = f.record_id
   WHERE a.area_id = ? AND f.struck_at IS NULL AND f.closed_at IS NULL AND q.state <> 'withdrawn' ORDER BY f.id`,
).all(areaId) as { number: string; no: number; grade: Grade }[]).map((f) => `${findingName(f.number, f)}, ${GRADES[f.grade].toLowerCase()}`).join("; ");

/** The last year an area may wait until: its rating counted from its last audit, or from this plan when it was never audited. */
export function auditedBy(level: Level, planYear: number, lastOn: string | null): number {
  const latest = planYear + EVERY[level] - 1;
  return lastOn ? Math.min(latest, Math.max(planYear, Number(lastOn.slice(0, 4)) + EVERY[level])) : latest;
}

/** The plan while it can still be written. */
function writing(db: Db, user: User, year: number): Plan {
  assertCan(user, "manageIssues");
  const plan = planOf(db, year);
  if (!plan) throw new AegisError(`The plan of ${year} is not started yet.`);
  if (plan.approved_at) throw new AegisError(`The plan of ${year} is approved, so it is never rewritten. An audit is added to it or moved, with the reason.`);
  return plan;
}

export function startPlan(db: Db, user: User, year: number, now = nowIso()): number {
  assertCan(user, "manageIssues");
  const thisYear = Number(cairoDay(now).slice(0, 4));
  const y = wholeNumber(year, "The year", thisYear, thisYear + 1);
  if (planOf(db, y)) throw new AegisError(`The plan of ${y} is already started.`);
  const before = plans(db).find((p) => p.year < y);
  return tx(db, () => {
    const id = Number(db.prepare("INSERT INTO au_plans (year, strategy, room, written_at, written_by) VALUES (?, ?, ?, ?, ?)").run(y, before?.strategy ?? "", before?.room ?? "", now, user.id).lastInsertRowid);
    audit(db, actorOf(user), { action: "Yearly Audit Plan started", entity: "audit-plan", ref: String(y), summary: `The plan of ${y} was started.${before ? ` Its strategy was copied from the plan of ${before.year}.` : ""}` }, now);
    return id;
  });
}

export type PlanText = { strategy: string; room: string; qppv: string };
export function savePlanText(db: Db, user: User, year: number, input: PlanText, now = nowIso()) {
  const plan = writing(db, user, year);
  const part = (v: string, what: string) => (v.trim() ? lines(v, what, 5, 5000) : "");
  const next: PlanText = { strategy: part(input.strategy, "the three-year strategy"), room: part(input.room, "the room kept for follow-up and for-cause audits"), qppv: part(input.qppv, "what the QPPV said") };
  const before: PlanText = { strategy: plan.strategy, room: plan.room, qppv: plan.qppv };
  if (JSON.stringify(next) === JSON.stringify(before)) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE au_plans SET strategy = ?, room = ?, qppv = ? WHERE id = ?").run(next.strategy, next.room, next.qppv, plan.id);
    audit(db, actorOf(user), { action: "Yearly Audit Plan written", entity: "audit-plan", ref: String(year), summary: `The strategy of the plan of ${year} was written.`, before, after: next }, now);
  });
}

export type RatingInput = { level: string; why: string; lastOn: string; openFindings: string; year: number };
export function rateArea(db: Db, user: User, year: number, areaId: number, input: RatingInput, now = nowIso()) {
  const plan = writing(db, user, year);
  const area = areaFor(db, areaId);
  const level = oneOf(input.level, LEVELS, "its risk: high, medium or low");
  const why = lines(input.why, "why it has this risk", 5, 2000);
  const known = lastAuditOf(db, area.id);
  const lastOn = input.lastOn || null;
  if (lastOn && (!isDay(lastOn) || lastOn > cairoDay(now))) throw new AegisError("The day of its last audit has passed. Leave it empty if it was never audited.");
  if (known && (!lastOn || lastOn < known.on)) throw new AegisError(`${known.number} audited it on ${showDate(known.on)}. Its last audit cannot be before that.`);
  const open = input.openFindings.trim() ? lines(input.openFindings, "the findings still open", 2, 2000) : "";
  const by = auditedBy(level, year, lastOn);
  const next = wholeNumber(input.year, "The year it is audited next", year, year + 2);
  if (next > by) throw new AegisError(`${EVERY_SAID[level]} for a ${LEVELS[level].toLowerCase()} risk: it is audited by ${by}${lastOn ? `, because its last audit was in ${lastOn.slice(0, 4)}` : ""}.`);
  const was = ratingsOf(db, plan.id).find((g) => g.area_id === area.id);
  const said = (g: { level: Level; why: string; last_on: string | null; open_findings: string; year: number }) => ({ risk: LEVELS[g.level], why: g.why, lastAudit: g.last_on, openFindings: g.open_findings, next: g.year });
  const row = { level, why, last_on: lastOn, open_findings: open, year: next };
  if (was && JSON.stringify(said(was)) === JSON.stringify(said(row))) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    if (was) db.prepare("UPDATE au_ratings SET level = ?, why = ?, last_on = ?, open_findings = ?, year = ? WHERE plan_id = ? AND area_id = ?").run(level, why, lastOn, open, next, plan.id, area.id);
    else db.prepare("INSERT INTO au_ratings (plan_id, area_id, level, why, last_on, open_findings, year) VALUES (?, ?, ?, ?, ?, ?, ?)").run(plan.id, area.id, level, why, lastOn, open, next);
    audit(db, actorOf(user), {
      action: was ? "Risk of an area rated again" : "Risk of an area rated", entity: "audit-plan", ref: String(year), summary: `${area.name}: ${LEVELS[level].toLowerCase()} risk, audited next in ${next}. ${why}`, before: was ? said(was) : undefined, after: { area: area.name, ...said(row) },
    }, now);
  });
}

/** The areas due in the year of a plan that have no audit in it. */
export function uncovered(db: Db, plan: Pick<Plan, "id" | "year">): Rating[] {
  const there = new Set((db.prepare("SELECT a.area_id AS id FROM au_audits a JOIN qa_records q ON q.id = a.record_id WHERE a.plan_id = ? AND q.state <> 'withdrawn'").all(plan.id) as { id: number }[]).map((r) => r.id));
  return ratingsOf(db, plan.id).filter((g) => !g.retired && g.year === plan.year && !there.has(g.area_id));
}

/** What a plan still needs before it is approved. */
export function planMissing(db: Db, plan: Plan, today = cairoDay()): string[] {
  const all = areas(db);
  const rated = ratingsOf(db, plan.id);
  const unrated = all.filter((a) => !rated.some((g) => g.area_id === a.id));
  const due = uncovered(db, plan);
  const leaderless = auditsOfPlan(db, plan.id).filter((r) => r.state !== "withdrawn" && !r.lead).map((r) => r.number);
  const last = planOf(db, plan.year - 1);
  return [
    all.length ? "" : "the list of what is audited",
    unrated.length ? `the risk of ${unrated.length > 3 ? `${unrated.length} areas` : listed(unrated.map((a) => a.name))}` : "",
    due.length ? `an audit of ${listed(due.map((g) => g.area))}` : "",
    leaderless.length ? `the lead auditor of ${listed(leaderless)}` : "",
    plan.strategy.trim() ? "" : "the three-year strategy", plan.room.trim() ? "" : "the room kept for follow-up and for-cause audits",
    plan.qppv.trim() || !all.some((a) => a.pv) ? "" : "what the QPPV said of the pharmacovigilance audits",
    last?.approved_at && !summaryOf(db, last.year) && today >= `${plan.year}-01-01` ? `the summary of ${last.year}` : "",
  ].filter(Boolean);
}

/** QAS011, part 2: the QA Manager approves it and the Chief Executive Officer signs it. The signature is on paper until AEGIS is the official record. */
export function approvePlan(db: Db, user: User, year: number, input: { ceo: string; ceoOn: string }, now = nowIso()) {
  const sign = signature(db, user);
  assertCan(user, "approveQuality");
  sign("audit-plan", String(year), `approval of the Yearly Audit Plan ${year}`);
  const plan = planOf(db, year);
  if (!plan) throw new AegisError(`The plan of ${year} is not started yet.`);
  if (plan.approved_at) throw new AegisError(`The plan of ${year} is already approved.`);
  const missing = planMissing(db, plan, cairoDay(now));
  if (missing.length) throw new AegisError(`The plan still needs: ${missing.join("; ")}.`);
  const ceo = words(input.ceo, "the name of the Chief Executive Officer, who signs the plan", 3, 100);
  if (!isDay(input.ceoOn) || input.ceoOn > cairoDay(now) || input.ceoOn < cairoDay(plan.written_at)) throw new AegisError("Please give the day the Chief Executive Officer signed it, between the day it was started and today.");
  const its = auditsOfPlan(db, plan.id, now).filter((r) => r.state !== "withdrawn");
  tx(db, () => {
    db.prepare("UPDATE au_plans SET approved_at = ?, approved_by = ?, ceo = ?, ceo_on = ? WHERE id = ?").run(now, user.id, ceo, input.ceoOn, plan.id);
    audit(db, actorOf(user), {
      action: "Yearly Audit Plan approved", entity: "audit-plan", ref: String(year), summary: `${user.name} approved the plan of ${year}. ${ceo}, Chief Executive Officer, signed it on ${showDate(input.ceoOn)}. It holds ${its.length} audit${its.length === 1 ? "" : "s"}.`,
      after: { audits: its.map((r) => r.number), ceo, signed: input.ceoOn },
    }, now);
    for (const r of its) {
      tell(db, actorOf(user), r.id, `The plan of ${year} was approved`, `Signed by ${ceo}, Chief Executive Officer, on ${showDate(input.ceoOn)}.`, { state: "prepare" }, now);
      settleAudit(db, r.id, now);
    }
  });
}

/** One more line under an approved plan (AU-03). It names the audit, so the change and the audit find each other. */
export function writeChange(db: Db, user: User, planId: number, what: string, reason: string, now: string) {
  db.prepare("INSERT INTO au_changes (plan_id, at, by_id, what, reason) VALUES (?, ?, ?, ?, ?)").run(planId, now, user.id, what, reason);
}

export function monthFor(value: number | string, year: number, now: string): number {
  const month = wholeNumber(value, "The month", 1, 12);
  if (`${year}-${String(month).padStart(2, "0")}` < cairoDay(now).slice(0, 7)) throw new AegisError(`${monthName(month)} ${year} has passed. Please choose a later month.`);
  return month;
}

/** A planned audit moves to another month of its year. Once the plan is approved, a Quality Approver says so, with the reason. */
export function moveAudit(db: Db, user: User, id: number, toMonth: number | string, reason: string, now = nowIso()) {
  const r = openRecordFor(db, user, "audit", id);
  const { audit: a, step } = auditLine(db, r, now);
  if (!a.plan_id || !a.plan_year) throw new AegisError("It is not in a yearly plan.");
  const planId = a.plan_id;
  assertCan(user, a.plan_approved ? "approveQuality" : "manageIssues");
  if (step("opening")) throw new AegisError("It has begun, so it stays in its month.");
  const month = monthFor(toMonth, a.plan_year, now);
  if (month === a.month) throw new AegisError("Nothing was changed.");
  const why = a.plan_approved ? requireReason(reason) : null;
  const stays = !a.starts_on || a.starts_on.slice(0, 7) === `${a.plan_year}-${String(month).padStart(2, "0")}`;
  const said = `${monthName(a.month)} to ${monthName(month)} ${a.plan_year}`;
  tx(db, () => {
    if (why) writeChange(db, user, planId, `${r.number}, ${a.area}: moved from ${said}`, why, now);
    db.prepare("UPDATE au_audits SET month = ?, starts_on = ?, ends_on = ? WHERE record_id = ?").run(month, stays ? a.starts_on : null, stays ? a.ends_on : null, id);
    tell(db, actorOf(user), id, "Moved to another month", `From ${said}.${stays ? "" : " Its dates are to be chosen again."}${why ? ` ${why}` : ""}`, { before: { month: monthName(a.month), starts: a.starts_on }, after: { month: monthName(month), starts: stays ? a.starts_on : null }, reason: why }, now);
    settleAudit(db, id, now);
  });
}

// ── The figures and the summary of a year (AU-10) ──

export type YearFigures = {
  planned: number; done: number; notDone: string[]; withdrawn: string[]; changes: number; forCause: number; followUps: number; inspections: number;
  findings: Record<Grade, number>; closed: number; byArea: { area: string; audits: number; findings: number; open: number }[]; capas: { open: number; closed: number }; overdue: string[];
  notice: [number, number]; report: [number, number]; answers: [number, number]; feedback: number;
};
/** Every audit and inspection that carries the number of a year. */
export const auditsOfYear = (db: Db, year: number, now = nowIso()): AuditLine[] => (db.prepare("SELECT id FROM qa_records WHERE kind = 'audit' AND number LIKE ? ORDER BY number").all(`AUD-${year}-%`) as { id: number }[]).map((r) => lineOf(db, r.id, now));
export function figuresOf(db: Db, year: number, now = nowIso()): YearFigures {
  const plan = planOf(db, year);
  return countAudits(auditsOfYear(db, year, now), plan ? changesOf(db, plan.id).length : 0);
}
/** What a set of audits adds up to: those of a year, or of the days a report covers. */
export function countAudits(all: AuditLine[], changes: number): YearFigures {
  const real = all.filter((r) => r.state !== "withdrawn");
  const planned = real.filter((r) => r.audit.type === "planned");
  const found = real.flatMap((r) => r.standing);
  const capas = [...new Map(found.flatMap((f) => f.capas).map((c) => [c.number, c])).values()];
  const typed = (type: string) => real.filter((r) => r.audit.type === type).length;
  return {
    planned: planned.length, done: planned.filter((r) => r.step("approved")).length, notDone: planned.filter((r) => !r.step("approved")).map((r) => r.number), withdrawn: all.filter((r) => r.state === "withdrawn").map((r) => r.number), changes,
    forCause: typed("for_cause"), followUps: typed("follow_up"), inspections: typed("inspection"),
    findings: Object.fromEntries((Object.keys(GRADES) as Grade[]).map((g) => [g, found.filter((f) => f.grade === g).length])) as Record<Grade, number>, closed: found.filter((f) => f.closed_at).length,
    byArea: [...new Set(real.map((r) => r.audit.area))].sort().map((area) => {
      const its = real.filter((r) => r.audit.area === area);
      const findings = its.flatMap((r) => r.standing);
      return { area, audits: its.length, findings: findings.length, open: findings.filter((f) => !f.closed_at).length };
    }),
    capas: { open: capas.filter((c) => c.state !== "closed").length, closed: capas.filter((c) => c.state === "closed").length },
    overdue: real.filter((r) => r.duties.some((d) => !d.done && d.late)).map((r) => r.number),
    notice: inTime(real, (d) => d.key === "notice"), report: inTime(real, (d) => d.key === "report"), answers: inTime(real, (d) => d.key.startsWith("answer:")), feedback: real.filter((r) => r.step("feedback")).length,
  };
}

export type Summary = { year: number; text: string; figures: YearFigures; ceo: string; ceo_on: string; at: string; by: string };
export function summaryOf(db: Db, year: number): Summary | null {
  const row = db.prepare("SELECT s.year, s.text, s.figures, s.ceo, s.ceo_on, s.at, u.name AS by FROM au_summaries s JOIN users u ON u.id = s.by_id WHERE s.year = ?").get(year) as (Omit<Summary, "figures"> & { figures: string }) | undefined;
  return row ? { ...row, figures: JSON.parse(row.figures) as YearFigures } : null;
}
/** Written once the year has ended, with its figures as they stood that day. */
/** `drafted` is the model when Claude drafted the text (GEN-11). */
export function writeSummary(db: Db, user: User, year: number, input: { text: string; ceo: string; ceoOn: string }, now = nowIso(), drafted: string | null = null) {
  assertCan(user, "manageIssues");
  const today = cairoDay(now);
  if (!planOf(db, year)?.approved_at) throw new AegisError(`There is no approved plan of ${year} to sum up.`);
  if (summaryOf(db, year)) throw new AegisError(`The summary of ${year} is already written. It is never rewritten.`);
  if (today < `${year + 1}-01-01`) throw new AegisError(`${year} has not ended yet.`);
  const text = lines(input.text, "the summary: what was done against the plan, what was found, what is overdue, and how good the audits were", 20, 10_000);
  const ceo = words(input.ceo, "the name of the Chief Executive Officer, who receives it", 3, 100);
  if (!isDay(input.ceoOn) || input.ceoOn > today || input.ceoOn < `${year + 1}-01-01`) throw new AegisError("Please give the day the Chief Executive Officer received it: after the year ended, and not after today.");
  const figures = figuresOf(db, year, now);
  tx(db, () => {
    db.prepare("INSERT INTO au_summaries (year, text, figures, ceo, ceo_on, at, by_id) VALUES (?, ?, ?, ?, ?, ?, ?)").run(year, text, JSON.stringify(figures), ceo, input.ceoOn, now, user.id);
    audit(db, actorOf(user), {
      action: "Yearly summary of audits written", entity: "audit-plan", ref: String(year), summary: `The summary of ${year} was written and given to ${ceo}, Chief Executive Officer, on ${showDate(input.ceoOn)}. ${figures.done} of ${figures.planned} planned audits were done.${drafted ? ` ${draftedSaid(drafted, user, "its text")}` : ""}`, after: { text, ...figures, ...draftedAfter(drafted) },
    }, now);
  });
}

// ── What the programme waits for ──

export type ProgrammeDuty = { key: string; what: string; detail: string; due: string; who: string; href: string; mine: (user: User) => boolean };
const approves = (user: User) => can(user, "approveQuality");
/** Nothing is asked for until the first plan is started: until then, the module is not in use. */
export function programmeDuties(db: Db, today = cairoDay()): ProgrammeDuty[] {
  const all = plans(db);
  const out: ProgrammeDuty[] = [];
  const year = Number(today.slice(0, 4));
  const at = (y: number) => `${KIND.audit.path}/plan?year=${y}`;
  for (const y of [year, ...(today >= `${year}-12-01` ? [year + 1] : [])]) {
    const plan = all.find((p) => p.year === y);
    // When the first plan ever is the one of next year, this year has none to ask for.
    if (plan?.approved_at || (!plan && !all.some((p) => p.year < y))) continue;
    const ready = !!plan && !planMissing(db, plan, today).length;
    out.push({
      key: `plan:${y}`, what: `The Yearly Audit Plan of ${y}`, detail: ready ? "It is written. Approve it, with the signature of the Chief Executive Officer" : plan ? "Finish writing it" : "Start it, with the risk of each area", due: `${y}-01-31`, who: ready ? APPROVER : QUALITY, href: at(y),
      mine: ready ? approves : isQuality,
    });
  }
  const last = all.find((p) => p.year === year - 1 && p.approved_at);
  if (last && !summaryOf(db, last.year)) out.push({ key: `summary:${last.year}`, what: `The summary of the audits of ${last.year}`, detail: "Write it, and give it to the Chief Executive Officer", due: `${year}-01-31`, who: QUALITY, href: at(last.year), mine: isQuality });
  const now = all.find((p) => p.year === year && p.approved_at);
  for (const g of now ? uncovered(db, now) : []) out.push({ key: `due:${year}:${g.area_id}`, what: `An audit of ${g.area}`, detail: `It is due in ${year}, and the plan has none for it`, due: `${year}-12-31`, who: APPROVER, href: at(year), mine: approves });
  const review = reviewDue(db);
  if (review && review <= today) out.push({ key: `review:${review}`, what: "The monthly review of the Audit Finding and CAPA Log", detail: "Read what is open and what is late", due: review, who: QUALITY, href: `${KIND.audit.path}?review=1`, mine: isQuality });
  return out;
}

/** The approved auditors, and why one of them may not audit this area. */
export const choices = (db: Db, a: { area_department: string | null; auditee_id: number | null }) => auditors(db).filter((x) => x.active).map((x) => ({ ...x, stop: notIndependent(db, x.user_id, a) }));
