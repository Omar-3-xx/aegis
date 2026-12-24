import { TYPES, auditOf, auditTeam } from "./audit-record.ts";
import { copiesHeldBy, copyNo } from "./copies.ts";
import { codeWithVersion, pad, waits, type DocType } from "./documents.ts";
import { isEnded, KIND, type Kind, type State } from "./quality-record.ts";
import type { Db } from "./store/db.ts";
import { addDays, cairoDay, nowIso } from "./time.ts";
import { itemAttendance } from "./training-plan.ts";

/**
 * SL-08, SL-09: what Human Resources reads of AEGIS inside Phoenix, on two of its own screens: what a leaver still has, beside
 * the papers they sign to be cleared, and the days of audits and training, beside a request for leave. Phoenix asks when
 * somebody opens the screen; AEGIS writes nothing, here or there (SL-01), and no copy is kept in Phoenix.
 *
 * What a leaver has goes to no phone; of the days, Phoenix names the one a request for leave falls on in its notice to whoever
 * decides it. The answer says only what the desk needs: which copy to collect and from
 * where, and which record waits for a new owner, by its number. What a record is about, who was hurt and what was found
 * stay here.
 */
export type HeldCopy = { code: string; title: string; copy: string; issue: string; department: string; place: string; since: string };
export type HeldWork = { what: string; ref: string; due: string | null };
export type LeaverHolds = { hrId: string; copies: HeldCopy[]; work: HeldWork[] };
export type QualityDay = { kind: "audit" | "training"; what: string; about: string; from: string; to: string; people: string[] };

/** Days older than this are of no use to a request for leave, and the calendar looks back no further. */
const DAYS_BACK = 92;

type Leaver = { id: number; hr_id: string };

/** Whoever has left, and whoever has a leaving day written in the staff list. */
function leavers(db: Db): Leaver[] {
  const going = new Set((db.prepare("SELECT hr_key, record FROM staff_snapshot").all() as { hr_key: string; record: string }[])
    .filter((r) => (JSON.parse(r.record) as { leavingDate?: string | null }).leavingDate).map((r) => r.hr_key));
  return (db.prepare("SELECT id, hr_id, status FROM users ORDER BY hr_id").all() as (Leaver & { status: string })[]).filter((u) => u.status !== "active" || going.has(u.hr_id.toLowerCase()));
}

/**
 * What stands in this person's own name, whatever their account may still do. Their To Do is no answer: from the day they leave
 * it is empty, while the record still names them. Work that belongs to a role goes to whoever else holds it, and is not here.
 */
export function workInNameOf(db: Db, userId: number): HeldWork[] {
  const records = (db.prepare("SELECT kind, number, state FROM qa_records WHERE owner_id = ? ORDER BY number").all(userId) as { kind: Kind; number: string; state: State }[])
    .filter((r) => !isEnded(r)).map((r): HeldWork => ({ what: KIND[r.kind].one, ref: r.number, due: null }));
  // The store keeps a record open while an action of it is, so an open action needs no second question.
  const actions = (db.prepare(
    "SELECT r.number, a.due_on FROM qa_actions a JOIN qa_records r ON r.id = a.record_id WHERE a.owner_id = ? AND a.status = 'open' ORDER BY a.due_on, a.id",
  ).all(userId) as { number: string; due_on: string }[]).map((a): HeldWork => ({ what: "Action to do", ref: a.number, due: a.due_on }));
  const issues = (db.prepare("SELECT number, target_on FROM im_issues WHERE handler_id = ? AND state = 'open' ORDER BY target_on, id").all(userId) as { number: string; target_on: string }[])
    .map((i): HeldWork => ({ what: "Issue", ref: i.number, due: i.target_on }));
  const writing = (db.prepare(
    "SELECT d.code, d.type, i.issue_no FROM issues i JOIN documents d ON d.id = i.document_id WHERE i.author_id = ? AND i.status IN ('draft', 'in_review') ORDER BY d.code",
  ).all(userId) as { code: string; type: DocType; issue_no: number }[]).map((d): HeldWork => ({ what: "Document being written", ref: codeWithVersion(d, d.issue_no), due: null }));
  const reviews = (db.prepare(
    `SELECT d.code, d.type, i.issue_no, r.due_on FROM reviews r JOIN issues i ON i.id = r.issue_id JOIN documents d ON d.id = i.document_id
     WHERE r.reviewer_id = ? AND ${waits("r")} AND i.status = 'in_review' AND r.round = (SELECT MAX(x.round) FROM reviews x WHERE x.issue_id = r.issue_id) ORDER BY r.due_on, r.id`,
  ).all(userId) as { code: string; type: DocType; issue_no: number; due_on: string }[]).map((d): HeldWork => ({ what: "Document to review", ref: codeWithVersion(d, d.issue_no), due: d.due_on }));
  return [...records, ...actions, ...issues, ...writing, ...reviews];
}

/** SL-08: every leaver AEGIS knows, those who have nothing among them: Phoenix says "nothing" only of somebody who was looked at. */
export const leaversHold = (db: Db): LeaverHolds[] => leavers(db).map((u) => ({
  hrId: u.hr_id,
  copies: copiesHeldBy(db, u.id).map((c) => ({ code: codeWithVersion(c, c.issue_no), title: c.title, copy: copyNo(c), issue: pad(c.issue_no, 2), department: c.department_name, place: c.place, since: cairoDay(c.issued_at) })),
  work: workInNameOf(db, u.id),
}));

/**
 * SL-09: the days that are fixed, and whom each needs. An audit is here from its notice on (AU-04): before that, only those who
 * prepare it know the day, and Phoenix would be the one to tell the people audited. An inspection has no notice of ours.
 * Why it is held stays here: "for cause" on a request for leave would say that somebody is suspected.
 */
export function qualityDays(db: Db, today = cairoDay()): QualityDay[] {
  const from = addDays(today, -DAYS_BACK);
  const hrIdOf = (id: number) => (db.prepare("SELECT hr_id FROM users WHERE id = ? AND status = 'active'").get(id) as { hr_id: string } | undefined)?.hr_id;
  const audits = (db.prepare(
    `SELECT r.id, r.state FROM au_audits a JOIN qa_records r ON r.id = a.record_id
     WHERE COALESCE(a.ends_on, a.starts_on) >= ? AND r.state NOT IN ('withdrawn', 'cancelled')
       AND (a.type = 'inspection' OR EXISTS (SELECT 1 FROM au_events e WHERE e.record_id = r.id AND e.kind = 'notice' AND e.struck_at IS NULL)) ORDER BY a.starts_on, r.id`,
  ).all(from) as { id: number }[]).map(({ id }): QualityDay => {
    const a = auditOf(db, id);
    const people = [a.auditee_id, ...auditTeam(db, id).map((t) => t.user_id)].flatMap((u) => (u ? hrIdOf(u) ?? [] : []));
    return { kind: "audit", what: a.type === "inspection" ? TYPES.inspection : "Audit", about: a.area, from: a.starts_on!, to: a.ends_on ?? a.starts_on!, people: [...new Set(people)] };
  });
  const training = (db.prepare(
    `SELECT i.id, i.topic, COALESCE(i.held_on, i.planned_on) AS day FROM plan_items i JOIN training_plans p ON p.id = i.plan_id
     WHERE p.status <> 'draft' AND i.cancelled = 0 AND COALESCE(i.held_on, i.planned_on) >= ? ORDER BY day, i.id`,
  ).all(from) as { id: number; topic: string; day: string }[]).map((i): QualityDay => ({
    kind: "training", what: "Training", about: i.topic, from: i.day, to: i.day, people: itemAttendance(db, i.id).filter((t) => t.status !== "superseded").map((t) => t.hr_id),
  }));
  return [...audits, ...training].sort((x, y) => x.from.localeCompare(y.from));
}

export const forHumanResources = (db: Db, now = Date.now()) => ({ at: nowIso(now), leavers: leaversHold(db), days: qualityDays(db, cairoDay(now)) });
