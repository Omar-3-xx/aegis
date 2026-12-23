import { signature } from "./signature.ts";
import { AegisError, requireReason } from "./audit.ts";
import { draftedAfter, withDrafted } from "./claude-draft.ts";
import { countProblem, countSaid, keepCount, type ProblemCount } from "./capa-count.ts";
import { mayWrite, readyDocument, type DocumentInput } from "./issue-manager.ts";
import { lines, oneOf, worker } from "./issue-setup.ts";
import {
  actionsOfRecord, addHand, addRecord, approverOf, checkRecord, endRecord, getRecord, inState, isQuality, keepEvidence, quarterEnd, keptNumber, listRecords, nextAction, nextIs, nextNumber, openRecordFor, recordByNumber, runs, seenRecord, setState, tell,
  tellIssue, waitsFor, withdrawAll, APPROVER, QUALITY, type Next, type QaAction, type QaRecord, type RecordFilter, type RecordInput,
} from "./quality-record.ts";
import { requestsFromActions } from "./sop-requests.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, addMonths, addWorkingDays, isDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";
import { withStop } from "./words.ts";

/**
 * CAPA (CA-01 to CA-08), as QAS007 describes it: one log for the company. A source opens a CAPA; its owner finds the
 * root cause and writes the plan; a Quality Approver sets the priority and approves it; each action is done by its one
 * owner, with evidence that Quality verifies; then a planned check shows whether the problem has stopped. It closes only
 * when it has. When it has not, the same CAPA goes back to its root cause as its next revision.
 */
export const SOURCES = {
  deviation: "Deviation", complaint: "Complaint", internal_audit: "Internal audit", supplier_audit: "Audit of a manufacturer or supplier", inspection: "Inspection by the Authority", pv: "Pharmacovigilance audit or monitoring",
  trend: "Trend", recall: "Recall or mock recall", management_review: "Management review", change: "A change that did not work", other: "Another source",
} as const;
export type Source = keyof typeof SOURCES;
export const CAPA_PRIORITIES = { critical: "Critical", major: "Major", minor: "Minor" } as const;
export type CapaPriority = keyof typeof CAPA_PRIORITIES;
/** Calendar days from the approval to the due date of every action. A longer date needs the Approver's written reason. */
export const ACTION_DAYS: Record<CapaPriority, number> = { critical: 30, major: 90, minor: 180 };
export const PLAN_DAYS = 30;
export const CATEGORIES = {
  people: "People", procedure: "Procedure", product: "Product and materials", equipment: "Equipment and systems", environment: "Environment", supplier: "Supplier",
} as const;
export type Category = keyof typeof CATEGORIES;
export const PSMF_NOTES = { none: "None needed", open: "In the PSMF", removed: "Removed from the PSMF" } as const;

export type Capa = { source: Source; source_ref: string; found_on: string; priority: CapaPriority; priority_reason: string; rev: number; psmf_note: keyof typeof PSMF_NOTES };
export type Plan = {
  rev: number; due_on: string; method: string; evidence: string; cause: string; category: Category | null; why_possible: string; elsewhere: 0 | 1 | null; elsewhere_where: string; touches_pv: number; touches_registration: number; touches_maker: number;
  measure: string; effective_when: string; checker_id: number | null; checker: string | null; submitted_on: string | null; approved_on: string | null; approver: string | null; consulted: string; long_reason: string;
  check_on: string | null; checked_on: string | null; checked_by: number | null; checked_name: string | null; effective: 0 | 1 | null; result: string | null;
};

export function capaOf(db: Db, id: number): Capa {
  return db.prepare("SELECT source, source_ref, found_on, priority, priority_reason, rev, psmf_note FROM ca_capas WHERE record_id = ?").get(id) as Capa;
}

/** Every revision of its plan, the current one first. */
export function plansOf(db: Db, id: number): Plan[] {
  return db.prepare(
    `SELECT p.*, c.name AS checker, a.name AS approver, k.name AS checked_name FROM ca_plans p LEFT JOIN users c ON c.id = p.checker_id LEFT JOIN users a ON a.id = p.approved_by LEFT JOIN users k ON k.id = p.checked_by
     WHERE p.record_id = ? ORDER BY p.rev DESC`,
  ).all(id) as Plan[];
}

// ── The same problem twice (CA-02) ──

const COMMON = new Set(["with", "from", "that", "this", "were", "been", "have", "when", "than", "their", "there", "which", "after", "before", "during", "found", "problem", "missing", "wrong", "late", "sato", "pharma", "record", "records", "report", "finding", "audit"]);
const wordsOf = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).map((w) => w.replace(/(ies|es|s)$/, "")).filter((w) => w.length > 2 && !COMMON.has(w)));

export type Similar = { id: number; number: string; title: string; state: QaRecord["state"]; closed_on: string | null };

/** CAPAs still open, or closed in the last year, that share words in their title or what they touch, or came from the same issue. */
export function similarCapas(db: Db, input: { title: string; touches: string; issueId: number | null }, today: string, notId = 0): Similar[] {
  const mine = wordsOf(`${input.title} ${input.touches}`);
  const rows = db.prepare("SELECT id, number, title, touches, issue_id, state, closed_on FROM qa_records WHERE kind = 'capa' AND id <> ? AND state <> 'cancelled' AND (closed_on IS NULL OR closed_on >= ?) ORDER BY id DESC").all(notId, addMonths(today, -12)) as (Similar & { touches: string; issue_id: number | null })[];
  return rows.filter((r) => (input.issueId && r.issue_id === input.issueId) || [...wordsOf(`${r.title} ${r.touches}`)].filter((w) => mine.has(w)).length >= 2)
    .map(({ id, number, title, state, closed_on }) => ({ id, number, title, state, closed_on }));
}

// ── Opening it (CA-01) ──

export type CapaInput = RecordInput & { source: string; sourceRef: string; foundOn: string; priority: string; priorityReason: string; number: string; psmfNote: boolean;
  /** Whether it is a different problem from those that look like it: said by hand, or the numbers of those the person was shown before they opened it. */
  different: boolean | readonly string[];
};
const DEVIATION = /^DEV-\d{4}-\d{3}$/;

function checkSource(input: CapaInput, today: string) {
  const source = oneOf(input.source, SOURCES, "where the problem was found");
  const sourceRef = lines(input.sourceRef, "the reference of its source, such as a deviation or report number", 2, 200);
  if (!isDay(input.foundOn) || input.foundOn > today) throw new AegisError("Please give the day the problem was found.");
  return { source, sourceRef, foundOn: input.foundOn, priority: oneOf(input.priority, CAPA_PRIORITIES, "its priority"), priorityReason: lines(input.priorityReason, "why it has that priority", 5, 1000) };
}

export function openCapa(db: Db, user: User, input: CapaInput, today: string): number {
  assertCan(user, "manageIssues");
  return addCapa(db, user, input, today);
}

export type Answered = { cause: string; by: { id: number; name: string }; ref: string; actions: { text: string; proof: string; owner_id: number; owner: string; due_on: string }[] };
/**
 * AU-15: the auditor accepts the answer to a finding, and it becomes a CAPA: its cause and its actions are what the head of
 * the area wrote, so nobody writes them twice. Whoever wrote the answer wrote the plan, so never approves it (AC-08, CA-04).
 * Who may accept is asked in audit-path.ts. A Quality Approver still approves the plan.
 */
export function openAnsweredCapa(db: Db, user: User, input: CapaInput, answer: Answered, today: string): number {
  return tx(db, () => {
    const id = addCapa(db, user, input, today);
    const at = nowIso();
    addHand(db, id, answer.by.id, "plan", at);
    db.prepare("UPDATE ca_plans SET cause = ? WHERE record_id = ? AND rev = 1").run(answer.cause, id);
    answer.actions.forEach((a, n) => db.prepare("INSERT INTO qa_actions (record_id, rev, no, kind, area, text, proof, change_ref, owner_id, due_on, first_due_on, status) VALUES (?, 1, ?, 'corrective', NULL, ?, ?, '', ?, ?, ?, 'draft')").run(id, n + 1, a.text, a.proof, a.owner_id, a.due_on, a.due_on));
    tell(db, actorOf(user), id, `Its cause and its actions are the answer of ${answer.by.name} to ${answer.ref}`, answer.actions.map((a, n) => `C${n + 1}: ${a.text} Owner: ${a.owner}. Due ${showDate(a.due_on)}.`).join(" "), {
      after: { cause: answer.cause, writtenBy: answer.by.name, actions: answer.actions.map((a) => ({ action: a.text, evidence: a.proof, owner: a.owner, due: a.due_on })) },
    }, at);
    return id;
  });
}

function addCapa(db: Db, user: User, input: CapaInput, today: string): number {
  const row = checkRecord(db, user, input, { details: "what the problem is", owner: "the plan owner" });
  const s = checkSource(input, today);
  const alike = similarCapas(db, { title: row.title, touches: row.touches, issueId: row.issueId }, today);
  // A person says it only of what they were shown. What they may not open is not named to them: that there is one is written for whoever approves the plan, who reads which.
  const { different } = input;
  const hidden = typeof different === "boolean" ? [] : alike.filter((a) => !seenRecord(db, user, "capa", a.id));
  const unread = different === true ? [] : alike.filter((a) => !hidden.includes(a) && !(different && different.includes(a.number)));
  const read = alike.filter((a) => !hidden.includes(a));
  if (unread.length) {
    throw new AegisError(`This looks like ${unread.slice(0, 3).map((a) => `${a.number}, ${a.title}${a.closed_on ? ` (closed ${showDate(a.closed_on)})` : ""}`).join("; ").replace(/\.$/, "")}. Open that one, or say that this is a different problem.`);
  }
  // A deviation on paper keeps its own number, so it is never written twice (QAS007, step 1). A deviation in AEGIS already
  // holds that number, so its CAPA takes the next of its own and names the deviation as its source.
  const ref = s.sourceRef.toUpperCase();
  const given = input.number.trim() || (s.source === "deviation" && DEVIATION.test(ref) && !recordByNumber(db, ref) ? ref : "");
  const number = given ? keptNumber(db, given, /^(CAPA|DEV)-\d{4}-\d{3}$/, "CAPA-2026-001 or DEV-2026-001") : nextNumber(db, "capa", today);
  const due = addDays(s.foundOn, PLAN_DAYS);
  return tx(db, () => {
    const at = nowIso();
    const id = addRecord(db, user, "capa", number, "plan", row, today, at);
    db.prepare("INSERT INTO ca_capas (record_id, source, source_ref, found_on, priority, priority_reason, psmf_note) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, s.source, s.sourceRef, s.foundOn, s.priority, s.priorityReason, input.psmfNote ? "open" : "none");
    db.prepare("INSERT INTO ca_plans (record_id, rev, due_on) VALUES (?, 1, ?)").run(id, due);
    tell(db, actorOf(user), id, "CAPA opened", `${withStop(row.title)} Its plan is due on ${showDate(due)}.${read.length ? ` Opened as a different problem from ${read.map((a) => a.number).join(", ")}.` : ""}${hidden.length ? ` It also looks like ${hidden.length === 1 ? "a CAPA" : `${hidden.length} CAPAs`} that ${user.name} may not open: whoever approves its plan reads them side by side.` : ""}`, {
      after: { title: row.title, details: row.details, touches: row.touches, department: row.department, source: SOURCES[s.source], reference: s.sourceRef, found: s.foundOn, priority: CAPA_PRIORITIES[s.priority], owner: row.owner.name, planDue: due },
    }, at);
    tellIssue(db, user, row.issueId, `${number} opened for this issue`, at);
    return id;
  });
}

/** Corrects what was written when it was opened, until its plan is sent for approval. */
export function editCapa(db: Db, user: User, id: number, input: CapaInput, reason: string, today: string) {
  assertCan(user, "manageIssues");
  const r = openRecordFor(db, user, "capa", id);
  inState(r, "plan");
  const why = requireReason(reason);
  const old = capaOf(db, id);
  if (old.rev > 1) throw new AegisError("What a CAPA was opened for stays the same in its next revision.");
  const row = checkRecord(db, user, { ...input, ownerId: r.owner_id }, { details: "what the problem is", owner: "the plan owner" }, r);
  const s = checkSource(input, today);
  tx(db, () => {
    db.prepare("UPDATE qa_records SET title = ?, details = ?, touches = ?, department = ?, site = ?, own_ref = ? WHERE id = ?").run(row.title, row.details, row.touches, row.department, row.site, row.ownRef, id);
    db.prepare("UPDATE ca_capas SET source = ?, source_ref = ?, found_on = ?, priority = ?, priority_reason = ? WHERE record_id = ?").run(s.source, s.sourceRef, s.foundOn, s.priority, s.priorityReason, id);
    db.prepare("UPDATE ca_plans SET due_on = ? WHERE record_id = ? AND rev = 1").run(addDays(s.foundOn, PLAN_DAYS), id);
    const before = { title: r.title, details: r.details, touches: r.touches, department: r.department, reference: old.source_ref, found: old.found_on, priority: CAPA_PRIORITIES[old.priority] };
    tell(db, actorOf(user), id, "CAPA corrected", why, { before, after: { title: row.title, details: row.details, touches: row.touches, department: row.department, reference: s.sourceRef, found: s.foundOn, priority: CAPA_PRIORITIES[s.priority] }, reason: why });
  });
}

// ── Its plan (CA-03) ──

export type PlanInput = {
  method: string; evidence: string; cause: string; category: string; whyPossible: string; elsewhere: "" | "yes" | "no"; elsewhereWhere: string; pv: boolean; registration: boolean; maker: boolean; measure: string; effectiveWhen: string; checkerId: number | null;
};

/** Keeps the plan as it is written so far. What is still missing is said on the screen, and refused when it is sent. */
export function savePlan(db: Db, user: User, id: number, input: PlanInput) {
  const r = openRecordFor(db, user, "capa", id);
  inState(r, "plan");
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, writes the plan.");
  const text = (v: string, what: string, max = 4000) => (v.trim() ? lines(v, what, 1, max) : "");
  const category = input.category ? oneOf(input.category, CATEGORIES, "the kind of cause") : null;
  const checker = input.checkerId ? worker(db, input.checkerId, "who checks that it worked") : null;
  const where = text(input.elsewhereWhere, "where else it could happen");
  const cause = text(input.cause, "the root cause");
  tx(db, () => {
    // AC-08, CA-04: whoever writes the plan never approves it.
    addHand(db, id, user.id, "plan", nowIso());
    const { rev } = capaOf(db, id);
    db.prepare(
      `UPDATE ca_plans SET method = ?, evidence = ?, cause = ?, category = ?, why_possible = ?, elsewhere = ?, elsewhere_where = ?, touches_pv = ?, touches_registration = ?, touches_maker = ?, measure = ?, effective_when = ?, checker_id = ?
       WHERE record_id = ? AND rev = ?`,
    ).run(
      text(input.method, "how the cause was found"), text(input.evidence, "the evidence of the cause"), cause, category, text(input.whyPossible, "why the error was possible"), input.elsewhere ? (input.elsewhere === "yes" ? 1 : 0) : null,
      where, input.pv ? 1 : 0, input.registration ? 1 : 0, input.maker ? 1 : 0, text(input.measure, "what will be measured"), text(input.effectiveWhen, "the result that counts as effective"), checker?.id ?? null, id, rev,
    );
    tell(db, actorOf(user), id, "Plan written", cause.slice(0, 300), { after: { cause, category: category ? CATEGORIES[category] : "", elsewhere: input.elsewhere, where, measure: input.measure.trim(), effective: input.effectiveWhen.trim(), checker: checker?.name ?? "" } });
  });
}

const ofRev = (db: Db, id: number, rev: number) => actionsOfRecord(db, id).filter((a) => a.rev === rev && a.status !== "withdrawn");

/** What QAS007 still asks of the plan before it can be approved. */
export function planMissing(db: Db, id: number): string[] {
  const c = capaOf(db, id);
  const p = plansOf(db, id)[0];
  const actions = ofRev(db, id, c.rev);
  const out: string[] = [];
  const need = (ok: unknown, what: string) => { if (!ok) out.push(what); };
  if (c.priority !== "minor") {
    need(p.method.trim().length >= 5, "How the cause was found, such as five whys or a cause-and-effect diagram");
    need(p.evidence.trim().length >= 5, "The evidence behind the cause");
  }
  need(p.cause.trim().length >= 5, "The root cause");
  need(p.category, "The kind of cause");
  if (p.category === "people") need(p.why_possible.trim().length >= 5, "Why the error was possible: \"human error\" alone is not a root cause");
  need(p.elsewhere !== null, "Whether the same cause could act somewhere else");
  if (p.elsewhere === 1) {
    need(p.elsewhere_where.trim().length >= 3, "Where else it could act");
    need(actions.some((a) => a.kind === "preventive"), "A preventive action for each place it could act");
  }
  need(actions.some((a) => a.kind !== "correction"), "At least one corrective or preventive action. A correction alone is not a CAPA");
  need(p.measure.trim().length >= 5, "What will be measured to show that it worked");
  need(p.effective_when.trim().length >= 3, "The result that counts as effective");
  need(p.checker_id, "Who checks that it worked");
  if (p.checker_id && actions.some((a) => a.owner_id === p.checker_id)) out.push(`Another person to check it: ${p.checker} does one of its actions`);
  for (const a of actions) if (!a.owner_active) out.push(`Another owner for C${a.no}: ${a.owner} has left`);
  return out;
}

export function submitPlan(db: Db, user: User, id: number, today: string) {
  const r = openRecordFor(db, user, "capa", id);
  inState(r, "plan");
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, sends the plan.");
  const missing = planMissing(db, id);
  if (missing.length) throw new AegisError(`The plan still needs: ${missing.join("; ")}.`);
  tx(db, () => {
    db.prepare("UPDATE ca_plans SET submitted_on = ? WHERE record_id = ? AND rev = ?").run(today, id, capaOf(db, id).rev);
    setState(db, id, "approval");
    tell(db, actorOf(user), id, "Plan sent for approval");
  });
}

/** CA-04: the plan is sent back by a Quality Approver who could approve it: never its owner, nor anyone who had a hand in it. */
export function returnPlan(db: Db, user: User, id: number, reason: string) {
  const r = openRecordFor(db, user, "capa", id);
  inState(r, "approval");
  approverOf(user, r, "sends its plan back");
  const why = requireReason(reason);
  tx(db, () => {
    setState(db, id, "plan");
    tell(db, actorOf(user), id, "Plan returned to its owner", why, { reason: why });
  });
}

export type Approval = { priority: string; priorityReason: string; consulted: string; longReason: string };

/** Who has to be consulted before the plan is approved, from what its owner said it touches. */
export function toConsult(p: Pick<Plan, "touches_pv" | "touches_registration" | "touches_maker">): string[] {
  return [p.touches_pv ? "the QPPV" : "", p.touches_registration ? "Regulatory Affairs" : "", p.touches_maker ? "the Toll Manufacturing Manager" : ""].filter(Boolean);
}

/** CA-04: the approval sets the priority, and with it how long the actions may take. */
export function approvePlan(db: Db, user: User, id: number, input: Approval, today: string) {
  const sign = signature(db, user);
  const r = openRecordFor(db, user, "capa", id);
  sign(r.kind, r.number, `approval of the plan of ${r.number}`);
  inState(r, "approval");
  approverOf(user, r, "approves its plan");
  const priority = oneOf(input.priority, CAPA_PRIORITIES, "its priority");
  const why = lines(input.priorityReason, "why it has that priority", 5, 1000);
  const c = capaOf(db, id);
  const p = plansOf(db, id)[0];
  const actions = ofRev(db, id, c.rev);
  const consult = toConsult(p);
  const consulted = input.consulted.trim();
  if (consult.length && consulted.length < 3) throw new AegisError(`Please write who was consulted, and what they said: this plan touches the work of ${consult.join(" and ")}.`);
  const limit = addDays(today, ACTION_DAYS[priority]);
  const long = actions.filter((a) => a.due_on > limit);
  const longReason = input.longReason.trim();
  if (long.length && longReason.length < 5) throw new AegisError(`${long.map((a) => `C${a.no}`).join(", ")}: a ${CAPA_PRIORITIES[priority].toLowerCase()} action is due by ${showDate(limit)}. Please write why it may take longer.`);
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE ca_capas SET priority = ?, priority_reason = ? WHERE record_id = ?").run(priority, why, id);
    // The priority may have risen, and then the plan has to hold more than it did when it was sent.
    const missing = planMissing(db, id);
    if (missing.length) throw new AegisError(`The plan still needs: ${missing.join("; ")}. Return it to its owner.`);
    db.prepare("UPDATE ca_plans SET approved_on = ?, approved_by = ?, consulted = ?, long_reason = ? WHERE record_id = ? AND rev = ?").run(today, user.id, consulted, longReason, id, c.rev);
    db.prepare("UPDATE qa_actions SET status = 'open' WHERE record_id = ? AND rev = ? AND status = 'draft'").run(id, c.rev);
    setState(db, id, "doing");
    tell(db, actorOf(user), id, "Plan approved", `${CAPA_PRIORITIES[priority]}. ${why}${consulted ? ` Consulted: ${consulted}` : ""}${longReason ? ` Longer dates: ${longReason}` : ""}`, {
      before: { priority: CAPA_PRIORITIES[c.priority] }, after: { priority: CAPA_PRIORITIES[priority], actions: actions.map((a) => `C${a.no} ${a.owner}, due ${a.due_on}`) }, reason: why,
    }, at);
    requestsFromActions(db, user, id, today);
  });
}

// ── Did it work? (CA-06) ──

/** Why this person cannot record the check now, or null when they can. */
export function whyNotCheck(db: Db, user: User, r: QaRecord, today: string): string | null {
  const c = capaOf(db, r.id);
  const p = plansOf(db, r.id)[0];
  if (r.state !== "check") return "Its actions are not all verified yet.";
  if (!mayWrite(user) || (!isQuality(user) && user.id !== p.checker_id)) return "It is checked by the person the plan names, or by Quality.";
  if (ofRev(db, r.id, c.rev).some((a) => a.owner_id === user.id)) return "You did one of its actions, so another person checks that it worked.";
  if (c.priority !== "minor" && today < (p.check_on as string)) return `It is checked on or after ${showDate(p.check_on)}, three months after its last action.`;
  return null;
}

/** CA-11: how often its problem happened before it was found and after its last action, as AEGIS counts it today. */
export function countOfCapa(db: Db, r: Pick<QaRecord, "id">, today: string): ProblemCount | null {
  const c = capaOf(db, r.id);
  return countProblem(db, c, ofRev(db, r.id, c.rev).map((a) => a.reported_on ?? "").sort().at(-1) || null, today);
}

export type CheckWait = { from_on: string; to_on: string; reason: string; by_name: string; at: string };
export const waitOf = (db: Db, id: number, rev: number): CheckWait | null =>
  (db.prepare("SELECT w.from_on, w.to_on, w.reason, u.name AS by_name, w.at FROM capa_waits w JOIN users u ON u.id = w.by_id WHERE w.record_id = ? AND w.rev = ?").get(id, rev) as CheckWait | undefined) ?? null;

/** CA-11: too little work was done since to judge it. The check is put off once, by whoever would record it, with why. */
export function putOffCheck(db: Db, user: User, id: number, reason: string, today: string): string {
  const r = openRecordFor(db, user, "capa", id);
  const no = whyNotCheck(db, user, r, today);
  if (no) throw new AegisError(no);
  const c = capaOf(db, id), p = plansOf(db, id)[0];
  const once = waitOf(db, id, c.rev);
  if (once) throw new AegisError(`It was already put off once, on ${showDate(once.from_on)}. It is checked now, on what there is.`);
  const why = requireReason(reason);
  const from = p.check_on as string, later = from > today ? from : today;
  // One quarter, however late it is put off: the next quarter's end that is still to come.
  let quarter = quarterEnd(addDays(from, 1));
  while (quarter <= today) quarter = quarterEnd(addDays(quarter, 1));
  const to = c.priority === "minor" ? quarter : addMonths(later, 3);
  tx(db, () => {
    const at = nowIso();
    db.prepare("INSERT INTO capa_waits (record_id, rev, from_on, to_on, reason, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, c.rev, from, to, why, user.id, at);
    db.prepare("UPDATE ca_plans SET check_on = ? WHERE record_id = ? AND rev = ?").run(to, id, c.rev);
    tell(db, actorOf(user), id, `Its check is put off to ${showDate(to)}`, why, { before: { check: from }, after: { check: to }, reason: why }, at);
  });
  return to;
}

export function recordCheck(db: Db, user: User, id: number, input: { effective: boolean; result: string; document: DocumentInput | null }, today: string) {
  const r = openRecordFor(db, user, "capa", id);
  const no = whyNotCheck(db, user, r, today);
  if (no) throw new AegisError(no);
  const result = lines(input.result, "what the check found, against the measure in the plan", 5, 4000);
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  const { rev } = capaOf(db, id);
  const count = countOfCapa(db, r, today);
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE ca_plans SET checked_on = ?, checked_by = ?, effective = ?, result = ? WHERE record_id = ? AND rev = ?").run(today, user.id, input.effective ? 1 : 0, result, id, rev);
    if (count) keepCount(db, id, rev, count, at);
    const counts = count ? { counted: count.counted, before: count.before.numbers, after: count.after.numbers, days: count.days, notYetKnown: [...count.before.open, ...count.after.open] } : {};
    const entry = tell(db, actorOf(user), id, input.effective ? "Checked: it worked" : "Checked: it did not work", `${result}${count ? ` AEGIS counted: ${countSaid(count)}` : ""}`, { after: { effective: input.effective, revision: rev, ...counts } }, at);
    if (doc) keepEvidence(db, user, id, null, doc, entry, at);
    if (input.effective) return setState(db, id, "close");
    const due = addDays(today, PLAN_DAYS);
    db.prepare("INSERT INTO ca_plans (record_id, rev, due_on) VALUES (?, ?, ?)").run(id, rev + 1, due);
    db.prepare("UPDATE ca_capas SET rev = ? WHERE record_id = ?").run(rev + 1, id);
    setState(db, id, "plan");
    tell(db, actorOf(user), id, `Reopened as revision ${rev + 1}`, `A new root cause and new actions, due on ${showDate(due)}. The result goes to the next management review.`, {}, at);
  });
}

// ── Closing it (CA-07) ──

/** `drafted` is the model when Claude drafted the conclusion (GEN-11). */
export function closeCapa(db: Db, user: User, id: number, conclusion: string, today: string, drafted: string | null = null) {
  const sign = signature(db, user);
  const r = openRecordFor(db, user, "capa", id);
  sign(r.kind, r.number, `closure of ${r.number}`);
  inState(r, "close");
  approverOf(user, r, "closes it");
  if (capaOf(db, id).psmf_note === "open") throw new AegisError("Its note is still in the PSMF. The QPPV removes it and records that here first.");
  const text = lines(conclusion, "its conclusion", 5, 2000);
  tx(db, () => {
    const at = nowIso();
    tell(db, actorOf(user), id, "CAPA closed", withDrafted(text, drafted, user, "the conclusion"), { state: "closed", after: { conclusion: text, ...draftedAfter(drafted) } }, at);
    endRecord(db, user, r, "closed", text, today, at);
    tellIssue(db, user, r.issue_id, `${r.number} is closed`, at);
  });
}

/** For one opened by mistake, or twice, before its plan is approved. Its number stays in the log. */
export function cancelCapa(db: Db, user: User, id: number, reason: string, today: string) {
  const r = openRecordFor(db, user, "capa", id);
  inState(r, "plan", "approval");
  approverOf(user, r, "cancels it");
  if (capaOf(db, id).rev > 1) throw new AegisError("A CAPA that did not work is never cancelled. It needs a new plan.");
  const why = requireReason(reason);
  tx(db, () => {
    const at = nowIso();
    withdrawAll(db, user, r, why);
    tell(db, actorOf(user), id, "CAPA cancelled", why, { state: "cancelled", reason: why }, at);
    endRecord(db, user, r, "cancelled", why, today, at);
  });
}

/** The note the PSMF carries for a critical or major finding of a pharmacovigilance audit (QAS007, step 10). */
export function setPsmfNote(db: Db, user: User, id: number, to: "open" | "removed", detail: string) {
  const r = openRecordFor(db, user, "capa", id);
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, records the PSMF note.");
  const c = capaOf(db, id);
  if (c.psmf_note === to || (to === "removed" && c.psmf_note !== "open")) throw new AegisError("Nothing was changed.");
  if (to === "removed" && r.state !== "check" && r.state !== "close") throw new AegisError("The note stays in the PSMF until every action is done and verified.");
  const why = requireReason(detail);
  tx(db, () => {
    db.prepare("UPDATE ca_capas SET psmf_note = ? WHERE record_id = ?").run(to, id);
    tell(db, actorOf(user), id, to === "open" ? "Note added to the PSMF" : "Note removed from the PSMF", why, { before: { psmf: PSMF_NOTES[c.psmf_note] }, after: { psmf: PSMF_NOTES[to] }, reason: why });
  });
}

// ── What comes next, and the CAPA Log ──

export function nextOfCapa(r: QaRecord, p: Plan, actions: QaAction[], today: string): Next | null {
  if (r.state === "plan") return nextIs(today, p.rev > 1 ? `Find the cause again and write revision ${p.rev}` : "Find the root cause and write the plan", r.owner, r.owner_id, p.due_on, "plan");
  if (r.state === "approval") return nextIs(today, "Approve the plan, or return it", APPROVER, null, addWorkingDays(p.submitted_on as string, 5), "plan");
  if (r.state === "doing") return nextAction(r, actions, today);
  if (r.state === "check") return nextIs(today, "Check that it worked", p.checker ?? QUALITY, p.checker_id, p.check_on, "check");
  if (r.state === "close") return nextIs(today, "Read it and close it", APPROVER, null, null, "check");
  return null;
}

export type CapaLine = QaRecord & Capa & { plan: Plan; actions: QaAction[]; next: Next | null; overdue: QaAction[] };

export function capaLine(db: Db, r: QaRecord, today: string): CapaLine {
  const plan = plansOf(db, r.id)[0];
  const actions = actionsOfRecord(db, r.id);
  return { ...r, ...capaOf(db, r.id), plan, actions, next: nextOfCapa(r, plan, actions, today), overdue: actions.filter((a) => a.status === "open" && a.due_on < today) };
}

export type CapaFilter = RecordFilter & { priority?: CapaPriority };

export function listCapas(db: Db, user: User, f: CapaFilter, today: string): CapaLine[] {
  const rows = listRecords(db, user, "capa", f).map((r) => capaLine(db, r, today));
  return rows.filter((r) => (!f.priority || r.priority === f.priority) && (f.view !== "late" || r.next?.late || r.overdue.length > 0) && (f.view !== "mine" || waitsFor(user, r)));
}
