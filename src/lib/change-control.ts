import { signature } from "./signature.ts";
import { AegisError, requireReason } from "./audit.ts";
import { mayWrite } from "./issue-manager.ts";
import { lines, oneOf, words, worker } from "./issue-setup.ts";
import {
  actionsOfRecord, addRecord, approverOf, checkRecord, endRecord, inState, isOpenAction, isQuality, keptNumber, listRecords, nextAction, nextIs, nextNumber, openRecordFor, recordByNumber, runs, setState, tell, tellIssue, waitsFor,
  withdrawAll, APPROVER, QUALITY, type Next, type QaAction, type QaRecord, type RecordFilter, type RecordInput,
} from "./quality-record.ts";
import { requestFromChange, requestsFromActions } from "./sop-requests.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, addMonths, addWorkingDays, isDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";

/**
 * Change control (CC-01 to CC-09), as QAS008 describes it: one log of every planned, permanent change. Anyone proposes
 * one; Quality screens it; a Quality Approver classifies it by risk; the people it touches say what it would do; the
 * actions are planned; it is approved before it is made; it takes effect only when everything due before it is done; and
 * its effect is reviewed before it is closed.
 */
export const CHANGE_TYPES = {
  product: "Product: formula, pack, leaflet, shelf life, site", supplier: "Manufacturer, laboratory, distributor or service provider", process: "How work is done", premises: "The store, its equipment or transport",
  system: "A computerised system", pv: "The pharmacovigilance system", organisation: "Who is responsible for GxP work",
} as const;
export type ChangeType = keyof typeof CHANGE_TYPES;
export const CLASSES = { major: "Major", minor: "Minor" } as const;
export type ChangeClass = keyof typeof CLASSES;
export const WHAT_MAJOR = "Major: it could affect product quality, the patient, a registered detail, the integrity of data, a validated or qualified state, or the law. Minor: it can affect none of these. When in doubt, it is major.";

/** The nine parts of the impact assessment (QAS008, step 4). */
export const AREAS = {
  quality: "Product quality and the patient", registration: "The registration", pv: "Pharmacovigilance and the PSMF", manufacturer: "The manufacturer and its quality agreement", store: "The store, transport and GSDP",
  systems: "Validated systems and data integrity", documents: "Documents", training: "Training", stock: "Stock already made or bought",
} as const;
export type Area = keyof typeof AREAS;
/** An effect on one of these makes a change major, whatever it was classified as (QAS008, step 3). */
export const MAJOR_AREAS: Area[] = ["quality", "registration", "pv", "manufacturer", "store", "systems"];
/** What somebody always assesses, for each type of change. */
export const ASKED_FOR: Record<ChangeType, Area[]> = {
  product: ["quality", "registration", "stock"], supplier: ["quality", "registration", "manufacturer"], process: ["quality", "documents", "training"], premises: ["quality", "store"], system: ["quality", "systems"], pv: ["quality", "pv"], organisation: ["quality", "training"],
};
/** Where a request that is not a change goes (QAS008, step 2). */
export const ROUTES = {
  deviation: "A one-time departure: a planned deviation, under QAS006", document: "A document only: the request form of QAS001", same: "A like-for-like replacement: the maintenance or stock records", other: "Not a change, for the reason given",
} as const;
export const AUTHORITY = { none: "Not needed", notice: "The Authority is told", approval: "The Authority approves it first" } as const;
export type Authority = keyof typeof AUTHORITY;

export type Change = {
  type: ChangeType; today_is: string; reason: string; external: number; wanted_on: string | null; screened_on: string | null; class: ChangeClass | null; class_reason: string; classified_on: string | null; classifier: string | null; risk: string;
  submitted_on: string | null; decided_on: string | null; decider: string | null; decision: string; conditions: string; takes_effect: string; authority: Authority; authority_ref: string; authority_on: string | null; ceo_told_on: string | null;
  ready_on: string | null; readier: string | null; ready_note: string; in_effect_on: string | null; first_batch: string; emergency_on: string | null; emergency_name: string | null; emergency_reason: string;
  review_on: string | null; reviewed_on: string | null; reviewer: string | null; worked: 0 | 1 | null; review: string; follow_up: string;
};

export function changeOf(db: Db, id: number): Change {
  return db.prepare(
    `SELECT c.*, k.name AS classifier, d.name AS decider, y.name AS readier, e.name AS emergency_name, v.name AS reviewer FROM cc_changes c LEFT JOIN users k ON k.id = c.classified_by LEFT JOIN users d ON d.id = c.decided_by
     LEFT JOIN users y ON y.id = c.ready_by LEFT JOIN users e ON e.id = c.emergency_by LEFT JOIN users v ON v.id = c.reviewed_by WHERE c.record_id = ?`,
  ).get(id) as Change;
}

export type Assessment = { id: number; area: Area; assessor_id: number; assessor: string; asked_on: string; effect: 0 | 1 | null; answer: string; answered_on: string | null; replaced: number };

export function assessmentsOf(db: Db, id: number, withReplaced = false): Assessment[] {
  const rows = db.prepare(`SELECT a.id, a.area, a.assessor_id, u.name AS assessor, a.asked_on, a.effect, a.answer, a.answered_on, a.replaced FROM cc_areas a JOIN users u ON u.id = a.assessor_id WHERE a.record_id = ? ${withReplaced ? "" : "AND a.replaced = 0"} ORDER BY a.id`).all(id) as Assessment[];
  const order = Object.keys(AREAS);
  return rows.sort((a, b) => order.indexOf(a.area) - order.indexOf(b.area) || a.id - b.id);
}

// ── Proposing it (CC-01) ──

export type ChangeInput = RecordInput & { type: string; todayIs: string; reason: string; external: boolean; wantedOn: string; number: string };

function checkChange(input: ChangeInput) {
  if (input.external && input.ownRef.trim().length < 2) throw new AegisError("A change a manufacturer or supplier proposes carries their own reference.");
  if (input.wantedOn && !isDay(input.wantedOn)) throw new AegisError("Please give the day it is wanted, or leave it empty.");
  return { type: oneOf(input.type, CHANGE_TYPES, "what kind of change it is"), todayIs: lines(input.todayIs, "what is done today", 5, 4000), reason: lines(input.reason, "why it is wanted", 5, 4000), external: input.external ? 1 : 0, wantedOn: input.wantedOn || null };
}

const LABELS = { details: "what is proposed", owner: "the change owner, the head of the department that sponsors it" };

export function proposeChange(db: Db, user: User, input: ChangeInput, today: string): number {
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  const row = checkRecord(db, user, input, LABELS);
  const c = checkChange(input);
  if (input.number.trim() && !isQuality(user)) throw new AegisError("Only Quality keeps a number from the paper log.");
  const number = input.number.trim() ? keptNumber(db, input.number, /^CC-\d{4}-\d{3}$/, "CC-2026-001") : nextNumber(db, "change", today);
  return tx(db, () => {
    const at = nowIso();
    const id = addRecord(db, user, "change", number, "screen", row, today, at);
    db.prepare("INSERT INTO cc_changes (record_id, type, today_is, reason, external, wanted_on) VALUES (?, ?, ?, ?, ?, ?)").run(id, c.type, c.todayIs, c.reason, c.external, c.wantedOn);
    tell(db, actorOf(user), id, "Change proposed", `${row.title}. Nothing is changed before it is approved.`, {
      after: { title: row.title, type: CHANGE_TYPES[c.type], today: c.todayIs, proposed: row.details, reason: c.reason, touches: row.touches, department: row.department, external: !!c.external, reference: row.ownRef, wanted: c.wantedOn, owner: row.owner.name },
    }, at);
    tellIssue(db, user, row.issueId, `${number} proposed for this issue`, at);
    return id;
  });
}

/** Corrects the request until it is sent for approval. Whoever had already assessed it is asked again: they assessed something else. */
export function editChange(db: Db, user: User, id: number, input: ChangeInput, reason: string, today: string) {
  const r = openRecordFor(db, user, "change", id);
  inState(r, "screen", "classify", "assess");
  if (!runs(user, r) && !(r.state === "screen" && r.opened_by === user.id)) throw new AegisError("Only its owner, or Quality, corrects the request.");
  const why = requireReason(reason);
  const row = checkRecord(db, user, { ...input, ownerId: r.owner_id }, LABELS, r);
  const c = checkChange(input);
  const old = changeOf(db, id);
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE qa_records SET title = ?, details = ?, touches = ?, department = ?, site = ?, own_ref = ? WHERE id = ?").run(row.title, row.details, row.touches, row.department, row.site, row.ownRef, id);
    db.prepare("UPDATE cc_changes SET type = ?, today_is = ?, reason = ?, external = ?, wanted_on = ? WHERE record_id = ?").run(c.type, c.todayIs, c.reason, c.external, c.wantedOn, id);
    const again = assessmentsOf(db, id).filter((a) => a.answered_on);
    for (const a of again) replaceAssessment(db, id, a, a.assessor_id, today);
    tell(db, actorOf(user), id, "Request corrected", `${why}${again.length ? ` Asked again: ${[...new Set(again.map((a) => a.assessor))].join(", ")}.` : ""}`, {
      before: { title: r.title, today: old.today_is, proposed: r.details, reason: old.reason, touches: r.touches }, after: { title: row.title, today: c.todayIs, proposed: row.details, reason: c.reason, touches: row.touches }, reason: why,
    }, at);
  });
}

// ── Screening and class (CC-02, CC-03) ──

/** CC-12: the document a request that is no change is about: one in use, by its code, or a new one, by its title. */
export type DocumentOnly = { code: string; title: string };

export function screenChange(db: Db, user: User, id: number, route: string, note: string, today: string, about: DocumentOnly | null = null) {
  assertCan(user, "manageIssues");
  const r = openRecordFor(db, user, "change", id);
  inState(r, "screen");
  if (route) {
    const where = ROUTES[oneOf(route, ROUTES, "where it goes")];
    const why = requireReason(note);
    const c = changeOf(db, id);
    if (c.in_effect_on) throw new AegisError("This change is already in effect, as an emergency, so its papers are completed.");
    if (route === "document" && !about?.code.trim() && !about?.title.trim()) throw new AegisError("Choose the document it changes, or give the title of the new one. AEGIS makes its request from what is written here.");
    return tx(db, () => {
      const at = nowIso();
      // CC-12: nobody writes it again. Whoever proposed the change is the one who asks for the document.
      const asked = route === "document" ? requestFromChange(db, user, { id, opened_by: r.opened_by, department: r.department, title: r.title, why: `${r.details}\n${c.reason}`.slice(0, 2000) }, about!, today) : null;
      const goes = `${where}. ${asked ? `It goes on as ${asked.number}. ` : ""}${why}`;
      tell(db, actorOf(user), id, "Not a change", goes, { state: "rejected", reason: why, ...(asked ? { after: { request: asked.number } } : {}) }, at);
      endRecord(db, user, r, "rejected", goes, today, at);
      tellIssue(db, user, r.issue_id, `${r.number} was not accepted as a change`, at);
    });
  }
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET screened_on = ? WHERE record_id = ?").run(today, id);
    setState(db, id, "classify");
    tell(db, actorOf(user), id, "Screened: it is a change", note.trim());
  });
}

export type Asked = Partial<Record<Area, number | null>>;

export function classifyChange(db: Db, user: User, id: number, input: { class: string; reason: string; asked: Asked }, today: string) {
  const r = openRecordFor(db, user, "change", id);
  inState(r, "classify");
  approverOf(user, r, "classifies it");
  const cls = oneOf(input.class, CLASSES, "its class");
  const why = lines(input.reason, "why it has that class", 5, 2000);
  const { type } = changeOf(db, id);
  const all = Object.keys(AREAS) as Area[];
  const asked = all.flatMap((area) => (input.asked[area] ? [{ area, person: worker(db, input.asked[area], `who assesses ${AREAS[area].toLowerCase()}`) }] : []));
  const missing = ASKED_FOR[type].filter((a) => !asked.some((x) => x.area === a));
  if (missing.length) throw new AegisError(`For this type of change, somebody always assesses: ${missing.map((a) => AREAS[a]).join("; ")}.`);
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET class = ?, class_reason = ?, classified_on = ?, classified_by = ? WHERE record_id = ?").run(cls, why, today, user.id, id);
    for (const a of asked) db.prepare("INSERT INTO cc_areas (record_id, area, assessor_id, asked_on) VALUES (?, ?, ?, ?)").run(id, a.area, a.person.id, today);
    setState(db, id, "assess");
    const left = all.filter((a) => !asked.some((x) => x.area === a));
    tell(db, actorOf(user), id, `Classified ${cls}`, `${why} Asked: ${asked.map((a) => `${a.person.name} for ${AREAS[a.area]}`).join("; ")}.${left.length ? ` Not touched: ${left.map((a) => AREAS[a]).join("; ")}.` : ""}`, { after: { class: CLASSES[cls], asked: asked.map((a) => `${AREAS[a.area]}: ${a.person.name}`) }, reason: why });
  });
}

/** The class follows what the assessment shows. When in doubt, the change is major. */
export function reclassify(db: Db, user: User, id: number, to: string, reason: string) {
  const r = openRecordFor(db, user, "change", id);
  inState(r, "assess", "approval");
  approverOf(user, r, "classifies it");
  const why = requireReason(reason);
  const cls = oneOf(to, CLASSES, "its class");
  const old = changeOf(db, id);
  if (cls === old.class) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET class = ?, class_reason = ? WHERE record_id = ?").run(cls, why, id);
    tell(db, actorOf(user), id, `Now classified ${cls}`, why, { before: { class: old.class }, after: { class: cls }, reason: why });
  });
}

// ── The impact assessment (CC-04) ──

function replaceAssessment(db: Db, id: number, a: Assessment, assessorId: number, today: string) {
  db.prepare("UPDATE cc_areas SET replaced = 1 WHERE id = ?").run(a.id);
  db.prepare("INSERT INTO cc_areas (record_id, area, assessor_id, asked_on) VALUES (?, ?, ?, ?)").run(id, a.area, assessorId, today);
}

/** Asks one more person, or asks again with a reason. What was answered before stays in the record. */
export function askAssessment(db: Db, user: User, id: number, area: string, assessorId: number, reason: string, today: string) {
  assertCan(user, "manageIssues");
  const r = openRecordFor(db, user, "change", id);
  inState(r, "assess");
  const which = oneOf(area, AREAS, "the part of the assessment");
  const person = worker(db, assessorId, "who assesses it");
  const old = assessmentsOf(db, id).find((a) => a.area === which);
  if (old && !old.answered_on && old.assessor_id === person.id) throw new AegisError(`${person.name} was already asked.`);
  const why = requireReason(reason);
  tx(db, () => {
    if (old) replaceAssessment(db, id, old, person.id, today);
    else db.prepare("INSERT INTO cc_areas (record_id, area, assessor_id, asked_on) VALUES (?, ?, ?, ?)").run(id, which, person.id, today);
    tell(db, actorOf(user), id, `${person.name} asked to assess it`, `${AREAS[which]}. ${why}`, { before: old ? { assessor: old.assessor } : undefined, after: { assessor: person.name }, reason: why });
  });
}

export function assess(db: Db, user: User, assessmentId: number, input: { effect: string; answer: string }, today: string) {
  const row = db.prepare("SELECT record_id FROM cc_areas WHERE id = ?").get(assessmentId) as { record_id: number } | undefined;
  const r = openRecordFor(db, user, "change", row?.record_id ?? 0);
  inState(r, "assess");
  const a = assessmentsOf(db, r.id).find((x) => x.id === assessmentId);
  if (!a || a.answered_on) throw new AegisError("That assessment is already written. Quality can ask for it again.");
  if (a.assessor_id !== user.id) throw new AegisError(`${a.assessor} was asked to assess this.`);
  if (input.effect !== "yes" && input.effect !== "no") throw new AegisError("Please say whether the change has an effect here.");
  const answer = lines(input.answer, "what the change does here, or why it does nothing", 5, 4000);
  const effect = input.effect === "yes" ? 1 : 0;
  tx(db, () => {
    db.prepare("UPDATE cc_areas SET effect = ?, answer = ?, answered_on = ? WHERE id = ?").run(effect, answer, today, a.id);
    tell(db, actorOf(user), r.id, `${AREAS[a.area]}: ${effect ? "an effect" : "no effect"}`, answer, { after: { effect: !!effect, answer } });
  });
}

export function saveRisk(db: Db, user: User, id: number, risk: string) {
  const r = openRecordFor(db, user, "change", id);
  inState(r, "assess");
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, writes the risk assessment.");
  const text = lines(risk, "the risk assessment", 5, 6000);
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET risk = ? WHERE record_id = ?").run(text, id);
    tell(db, actorOf(user), id, "Risk assessment written", text.slice(0, 300), { after: { risk: text } });
  });
}

/** What QAS008 still asks before the change can be approved. */
export function changeMissing(db: Db, id: number): string[] {
  const c = changeOf(db, id);
  const areas = assessmentsOf(db, id);
  const actions = actionsOfRecord(db, id).filter((a) => a.status !== "withdrawn");
  const out: string[] = [];
  for (const area of ASKED_FOR[c.type]) if (!areas.some((a) => a.area === area)) out.push(`Somebody asked to assess, as this type of change always needs: ${AREAS[area]}`);
  for (const a of areas.filter((x) => !x.answered_on)) out.push(`${a.assessor}'s assessment: ${AREAS[a.area]}`);
  const touched = areas.filter((a) => a.effect === 1);
  for (const a of touched) if (!actions.some((x) => x.area === a.area)) out.push(`An action for an effect found: ${AREAS[a.area]}`);
  const hard = touched.filter((a) => MAJOR_AREAS.includes(a.area));
  if (c.class === "minor" && hard.length) out.push(`The class Major, because of an effect found: ${hard.map((a) => AREAS[a.area]).join("; ")}`);
  if (c.class === "major" && c.risk.trim().length < 5) out.push("The risk assessment of a major change");
  for (const a of actions) if (!a.owner_active) out.push(`Another owner for C${a.no}: ${a.owner} has left`);
  return out;
}

// ── The decision (CC-05) ──

export function submitChange(db: Db, user: User, id: number, today: string) {
  const r = openRecordFor(db, user, "change", id);
  inState(r, "assess");
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, sends it for approval.");
  const missing = changeMissing(db, id);
  if (missing.length) throw new AegisError(`The change still needs: ${missing.join("; ")}.`);
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET submitted_on = ? WHERE record_id = ?").run(today, id);
    setState(db, id, "approval");
    tell(db, actorOf(user), id, "Change sent for approval");
  });
}

export const DECISIONS = { approve: "Approve it", conditions: "Approve it with conditions", return: "Send it back to its owner", reject: "Do not approve it" } as const;
export type DecisionInput = { decision: string; reason: string; conditions: string; takesEffect: string; authority: string };

export function decideChange(db: Db, user: User, id: number, input: DecisionInput, today: string) {
  const sign = signature(db, user);
  const r = openRecordFor(db, user, "change", id);
  sign(r.kind, r.number, `decision on the change ${r.number}`);
  inState(r, "approval");
  approverOf(user, r, "decides it");
  if (r.opened_by === user.id) throw new AegisError(`You proposed ${r.number}. Another Quality Approver decides it.`);
  const decision = oneOf(input.decision, DECISIONS, "the decision");
  const why = requireReason(input.reason);
  const c = changeOf(db, id);
  if (decision === "return") {
    return tx(db, () => {
      setState(db, id, "assess");
      tell(db, actorOf(user), id, "Change sent back to its owner", why, { reason: why });
    });
  }
  if (decision === "reject") {
    if (c.in_effect_on) throw new AegisError("This change is already in effect, as an emergency. Going back to the old way is a change of its own.");
    return tx(db, () => {
      const at = nowIso();
      withdrawAll(db, user, r, why);
      tell(db, actorOf(user), id, "Change not approved", why, { state: "rejected", reason: why }, at);
      endRecord(db, user, r, "rejected", why, today, at);
      tellIssue(db, user, r.issue_id, `${r.number} was not approved`, at);
    });
  }
  const missing = changeMissing(db, id);
  if (missing.length) throw new AegisError(`The change still needs: ${missing.join("; ")}.`);
  const conditions = decision === "conditions" ? lines(input.conditions, "the conditions", 5, 2000) : "";
  const takesEffect = words(input.takesEffect, "from when, or from which batch, it takes effect", 3, 300);
  const authority = oneOf(input.authority, AUTHORITY, "whether the Authority must approve it or be told");
  if (authority === "none" && assessmentsOf(db, id).some((a) => a.area === "registration" && a.effect === 1)) throw new AegisError("It touches a registered detail, so the Authority approves it or is told first.");
  const made = c.in_effect_on;
  tx(db, () => {
    const at = nowIso();
    const reviewOn = made && c.class === "major" ? addMonths(made, 3) : made;
    db.prepare("UPDATE cc_changes SET decided_on = ?, decided_by = ?, decision = ?, conditions = ?, takes_effect = ?, authority = ?, review_on = ? WHERE record_id = ?").run(today, user.id, why, conditions, takesEffect, authority, reviewOn, id);
    db.prepare("UPDATE qa_actions SET status = 'open' WHERE record_id = ? AND status = 'draft'").run(id);
    requestsFromActions(db, user, id, today);
    setState(db, id, made ? "effect" : "doing");
    tell(db, actorOf(user), id, conditions ? "Change approved with conditions" : "Change approved", `${why}${conditions ? ` Conditions: ${conditions}` : ""} Takes effect: ${takesEffect}. The Authority: ${AUTHORITY[authority]}.`, { after: { conditions, takesEffect, authority: AUTHORITY[authority] }, reason: why }, at);
  });
}

/** CC-07: approved before it is made, and its papers written within five working days. */
export const EMERGENCY_DAYS = 5;

export function approveEmergency(db: Db, user: User, id: number, reason: string, noAuthority: boolean, today: string) {
  const sign = signature(db, user);
  const r = openRecordFor(db, user, "change", id);
  sign(r.kind, r.number, `approval of ${r.number} as an emergency change`);
  inState(r, "screen", "classify", "assess", "approval");
  approverOf(user, r, "approves an emergency");
  if (r.opened_by === user.id) throw new AegisError(`You proposed ${r.number}. Another Quality Approver approves an emergency.`);
  if (changeOf(db, id).emergency_on) throw new AegisError("It was already approved as an emergency.");
  if (!noAuthority) throw new AegisError("An emergency never skips the Authority. Where its approval is needed, the change waits for it.");
  const why = lines(reason, "which patient, product or record has to be protected at once", 5, 2000);
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET emergency_on = ?, emergency_by = ?, emergency_reason = ? WHERE record_id = ?").run(today, user.id, why, id);
    tell(db, actorOf(user), id, "Approved as an emergency", `${why} Its request, assessment and evidence are due by ${showDate(addWorkingDays(today, EMERGENCY_DAYS))}.`, { reason: why });
  });
}

// ── Making it (CC-06) ──

export function recordAuthority(db: Db, user: User, id: number, ref: string, on: string, today: string) {
  const r = openRecordFor(db, user, "change", id);
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, records the Authority's answer.");
  const c = changeOf(db, id);
  if (!c.decided_on || c.authority === "none") throw new AegisError("This change needs nothing from the Authority.");
  const text = words(ref, "the Authority's reference", 2, 200);
  if (!isDay(on) || on > today) throw new AegisError("Please give the day of the Authority's answer, or of the notice.");
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET authority_ref = ?, authority_on = ? WHERE record_id = ?").run(text, on, id);
    tell(db, actorOf(user), id, c.authority === "approval" ? "The Authority approved it" : "The Authority was told", `${text}, ${showDate(on)}.`, { before: c.authority_on ? { reference: c.authority_ref, on: c.authority_on } : undefined, after: { reference: text, on } });
  });
}

export function recordCeoTold(db: Db, user: User, id: number, on: string, today: string) {
  assertCan(user, "manageIssues");
  openRecordFor(db, user, "change", id);
  const c = changeOf(db, id);
  if (c.class !== "major") throw new AegisError("The Chief Executive Officer is told of major changes.");
  if (!isDay(on) || on > today) throw new AegisError("Please give the day the Chief Executive Officer was told.");
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET ceo_told_on = ? WHERE record_id = ?").run(on, id);
    tell(db, actorOf(user), id, "The Chief Executive Officer was told", `${showDate(on)}.`, { before: c.ceo_told_on ? { on: c.ceo_told_on } : undefined, after: { on } });
  });
}

/** What is still to be done before the change may be made. */
export function readyMissing(db: Db, id: number): string[] {
  const c = changeOf(db, id);
  const out = actionsOfRecord(db, id).filter((a) => a.kind === "before" && isOpenAction(a)).map((a) => `C${a.no}, ${a.owner}: ${a.text}`);
  if (c.authority !== "none" && !c.authority_on) out.push(c.authority === "approval" ? "The Authority's approval" : "The notice to the Authority");
  if (c.class === "major" && !c.ceo_told_on) out.push("The Chief Executive Officer, told of a major change before it is made");
  return out;
}

export function confirmReady(db: Db, user: User, id: number, note: string, today: string) {
  assertCan(user, "manageIssues");
  const r = openRecordFor(db, user, "change", id);
  inState(r, "doing");
  const missing = readyMissing(db, id);
  if (missing.length) throw new AegisError(`The change is not ready: ${missing.join("; ")}.`);
  const text = lines(note, "what was checked: documents issued, training recorded, validation passed, agreement in writing", 5, 2000);
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET ready_on = ?, ready_by = ?, ready_note = ? WHERE record_id = ?").run(today, user.id, text, id);
    setState(db, id, "ready");
    tell(db, actorOf(user), id, "Ready: the change may be made", text);
  });
}

export function takeEffect(db: Db, user: User, id: number, input: { on: string; firstBatch: string }, today: string) {
  const r = openRecordFor(db, user, "change", id);
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, records when it took effect.");
  const c = changeOf(db, id);
  const from = c.emergency_on ?? c.ready_on;
  if (c.in_effect_on) throw new AegisError("It is already in effect.");
  if (!from) throw new AegisError("A change is never made before it is approved and ready.");
  // CC-07: the emergency approval stands until the change is decided; from that day on it is made ready like any other.
  if (c.decided_on && !c.ready_on && !(isDay(input.on) && input.on < c.decided_on)) throw new AegisError(`The change is decided, so it is made once Quality confirms that it is ready.${readyMissing(db, id).map((m) => ` Still missing: ${m}.`).join("")}`);
  if (!isDay(input.on) || input.on > today || input.on < from) throw new AegisError(`Please give the day it took effect, from ${showDate(from)} to today.`);
  const first = words(input.firstBatch, "the first batch, shipment or day under the change", 2, 200);
  const review = c.class === "major" ? addMonths(input.on, 3) : input.on;
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET in_effect_on = ?, first_batch = ?, review_on = ? WHERE record_id = ?").run(input.on, first, review, id);
    // An emergency is made while its papers are still being written: those go on from where they are.
    if (c.decided_on) setState(db, id, "effect");
    tell(db, actorOf(user), id, "The change took effect", `${showDate(input.on)}. First under it: ${first}.`, { after: { on: input.on, first } });
  });
}

// ── Reviewing and closing it (CC-08) ──

export function reviewChange(db: Db, user: User, id: number, input: { worked: string; review: string; followUp: string }, today: string) {
  assertCan(user, "manageIssues");
  const r = openRecordFor(db, user, "change", id);
  inState(r, "effect");
  if (r.owner_id === user.id) throw new AegisError("You own this change. Another person reviews its effect.");
  const c = changeOf(db, id);
  const open = actionsOfRecord(db, id).filter(isOpenAction);
  if (open.length) throw new AegisError(`Its actions come first: ${open.map((a) => `C${a.no}, ${a.owner}`).join("; ")}.`);
  if (today < (c.review_on as string)) throw new AegisError(`A major change is reviewed after three months or its first three batches, whichever comes later: not before ${showDate(c.review_on)}.`);
  if (input.worked !== "yes" && input.worked !== "no") throw new AegisError("Please say whether the change did what it was meant to do.");
  const review = lines(input.review, "what the review found", 5, 4000);
  const worked = input.worked === "yes";
  const followUp = worked ? "" : input.followUp.trim().toUpperCase();
  if (!worked) {
    if (!/^(DEV|CAPA)-\d{4}-\d{3}$/.test(followUp)) throw new AegisError("A change that did not work opens a deviation or a CAPA. Please give its number.");
    if (followUp.startsWith("CAPA") && !recordByNumber(db, followUp)) throw new AegisError(`${followUp} is not in the CAPA Log. Open it first.`);
  }
  tx(db, () => {
    db.prepare("UPDATE cc_changes SET reviewed_on = ?, reviewed_by = ?, worked = ?, review = ?, follow_up = ? WHERE record_id = ?").run(today, user.id, worked ? 1 : 0, review, followUp, id);
    setState(db, id, "close");
    tell(db, actorOf(user), id, worked ? "Reviewed: it did what it was meant to" : "Reviewed: it did not work", `${review}${worked ? "" : ` Followed by ${followUp}.`}`, { after: { worked, followUp } });
  });
}

export function closeChange(db: Db, user: User, id: number, conclusion: string, today: string) {
  const sign = signature(db, user);
  const r = openRecordFor(db, user, "change", id);
  sign(r.kind, r.number, `closure of ${r.number}`);
  inState(r, "close");
  approverOf(user, r, "closes it");
  const missing = readyMissing(db, id);
  if (missing.length) throw new AegisError(`Still missing: ${missing.join("; ")}.`);
  const text = lines(conclusion, "its conclusion", 5, 2000);
  tx(db, () => {
    const at = nowIso();
    tell(db, actorOf(user), id, "Change closed", text, { state: "closed", after: { conclusion: text } }, at);
    endRecord(db, user, r, "closed", text, today, at);
    tellIssue(db, user, r.issue_id, `${r.number} is closed`, at);
  });
}

/** A request may be withdrawn until the change is made. It stays in the log, with the reason. */
export function withdrawChange(db: Db, user: User, id: number, reason: string, today: string) {
  const r = openRecordFor(db, user, "change", id);
  if (!runs(user, r) && r.opened_by !== user.id) throw new AegisError("Only the person who proposed it, its owner or Quality withdraws it.");
  if (changeOf(db, id).in_effect_on) throw new AegisError("It is already in effect. Going back to the old way is a change of its own.");
  const why = requireReason(reason);
  tx(db, () => {
    const at = nowIso();
    withdrawAll(db, user, r, why);
    tell(db, actorOf(user), id, "Change withdrawn", why, { state: "withdrawn", reason: why }, at);
    endRecord(db, user, r, "withdrawn", why, today, at);
    tellIssue(db, user, r.issue_id, `${r.number} was withdrawn`, at);
  });
}

// ── What comes next, and the Change Log ──

export function nextOfChange(r: QaRecord, c: Change, areas: Assessment[], actions: QaAction[], today: string): Next | null {
  // An emergency has five working days for everything up to the approval; every other change has the days of its step.
  const papers = c.emergency_on ? addWorkingDays(c.emergency_on, EMERGENCY_DAYS) : null;
  if (r.state === "screen") return nextIs(today, "Say whether it is a change", QUALITY, null, papers ?? addWorkingDays(r.opened_on, 2), "request");
  if (r.state === "classify") return nextIs(today, "Classify it, and choose who assesses it", APPROVER, null, papers ?? addWorkingDays(r.opened_on, 5), "impact");
  if (r.state === "assess") {
    const due = papers ?? addWorkingDays(c.classified_on as string, 10);
    const waiting = areas.filter((a) => !a.answered_on);
    if (waiting.length) return nextIs(today, "Assess what it would do", [...new Set(waiting.map((a) => a.assessor))].join(", "), waiting[0].assessor_id, due, "impact");
    return nextIs(today, "Plan its actions and send it for approval", r.owner, r.owner_id, due, "impact");
  }
  if (r.state === "approval") return nextIs(today, "Approve it, or send it back", APPROVER, null, papers, "decision");
  if (r.state === "doing") return nextAction(r, actions.filter((a) => a.kind === "before"), today) ?? nextIs(today, "Confirm that it is ready", QUALITY, null, null, "decision");
  if (r.state === "ready") return nextIs(today, "Make the change, and record the day", r.owner, r.owner_id, null, "decision");
  if (r.state === "effect") return nextAction(r, actions, today) ?? nextIs(today, "Review its effect", QUALITY, null, c.review_on, "decision");
  if (r.state === "close") {
    const last = [...actions.map((a) => a.reported_on ?? ""), c.reviewed_on as string].sort().at(-1) as string;
    return nextIs(today, "Read it and close it", APPROVER, null, addDays(last, 30), "decision");
  }
  return null;
}

export type ChangeLine = QaRecord & { change: Change; areas: Assessment[]; actions: QaAction[]; next: Next | null; overdue: QaAction[] };

export function changeLine(db: Db, r: QaRecord, today: string): ChangeLine {
  const change = changeOf(db, r.id);
  const areas = assessmentsOf(db, r.id);
  const actions = actionsOfRecord(db, r.id);
  return { ...r, change, areas, actions, next: nextOfChange(r, change, areas, actions, today), overdue: actions.filter((a) => a.status === "open" && a.due_on < today) };
}

export const myAssessments = (user: User, r: Pick<ChangeLine, "state" | "areas">) => (r.state === "assess" ? r.areas.filter((a) => !a.answered_on && a.assessor_id === user.id) : []);

export type ChangeFilter = RecordFilter & { class?: ChangeClass };

export function listChanges(db: Db, user: User, f: ChangeFilter, today: string): ChangeLine[] {
  const rows = listRecords(db, user, "change", f).map((r) => changeLine(db, r, today));
  return rows.filter((r) => (!f.class || r.change.class === f.class) && (f.view !== "late" || r.next?.late || r.overdue.length > 0) && (f.view !== "mine" || waitsFor(user, r) || myAssessments(user, r).length > 0));
}
