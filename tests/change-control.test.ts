import { describe, expect, it } from "vitest";
import { AegisError, verifyChain } from "../src/lib/audit.ts";
import {
  approveEmergency, AREAS, askAssessment, ASKED_FOR, assess, assessmentsOf, changeMissing, changeOf, classifyChange, closeChange, confirmReady, decideChange, editChange, listChanges, proposeChange, readyMissing, reclassify,
  recordAuthority, recordCeoTold, reviewChange, saveRisk, screenChange, submitChange, takeEffect, withdrawChange, type Area, type Asked, type ChangeInput, type DecisionInput,
} from "../src/lib/change-control.ts";
import { openCapa } from "../src/lib/capa.ts";
import { actionsOfRecord, changeOwner, getRecord, journalOfRecord, reportAction, saveAction, seenRecord, verifyAction, withdrawAction, type ActionInput } from "../src/lib/quality-record.ts";
import { reportsFor, runReport } from "../src/lib/reports.ts";
import { addDays, addMonths } from "../src/lib/time.ts";
import { allWorkOf, todoFor } from "../src/lib/todo.ts";
import { actorOf, disableUser, grantRole, type User } from "../src/lib/users.ts";
import { makeWorld, storePdf, TODAY, type World } from "./helpers.ts";

const WHY = "Asked for by Quality.";

const request = (w: World, over: Partial<ChangeInput> = {}): ChangeInput => ({
  title: "Delivery notes checked on a tablet", details: "The store keeper ticks each line on a tablet.", touches: "The delivery note, WHS003", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
  type: "process", todayIs: "Each line is ticked on paper.", reason: "Paper notes are lost.", external: false, wantedOn: "", number: "", ...over,
});
const propose = (w: World, over: Partial<ChangeInput> = {}, by: User = w.rep, today = TODAY) => proposeChange(w.db, by, request(w, over), today);

const askedOf = (w: World, areas: Area[], who: User = w.author): Asked => Object.fromEntries(areas.map((a) => [a, who.id]));
const yes = (over: Partial<DecisionInput> = {}): DecisionInput => ({ decision: "approve", reason: "The benefit is clear and the risk is low.", conditions: "", takesEffect: "From 4 January 2027", authority: "none", ...over });
const before = (w: World, over: Partial<ActionInput> = {}): ActionInput => ({ kind: "before", area: "documents", text: "Issue WHS003 with the tablet step", proof: "The Effective copy", changeRef: "", ownerId: w.rep2.id, dueOn: addDays(TODAY, 14), ...over });

/** A change classified and asked of Dina Lotfy, for the areas of its type and any others. */
function classified(w: World, cls: "major" | "minor" = "minor", over: Partial<ChangeInput> = {}, more: Area[] = []) {
  const id = propose(w, over);
  screenChange(w.db, w.controller, id, "", "", TODAY);
  classifyChange(w.db, w.approver, id, { class: cls, reason: "By what it can do to a patient.", asked: askedOf(w, [...ASKED_FOR[changeOf(w.db, id).type], ...more]) }, TODAY);
  return id;
}
function answer(w: World, id: number, effects: Area[] = []) {
  for (const a of assessmentsOf(w.db, id)) assess(w.db, w.author, a.id, { effect: effects.includes(a.area) ? "yes" : "no", answer: effects.includes(a.area) ? "The procedure has to say it." : "Nothing here is changed." }, TODAY);
}
/** Approved, with one action before it and one after it. */
function approved(w: World, cls: "major" | "minor" = "minor", over: Partial<ChangeInput> = {}) {
  const id = classified(w, cls, over);
  answer(w, id, ["documents"]);
  const a = saveAction(w.db, w.dm, "change", id, null, before(w));
  const b = saveAction(w.db, w.dm, "change", id, null, before(w, { kind: "after", text: "Read the first ten notes", proof: "The ten notes", dueOn: addDays(TODAY, 40) }));
  if (cls === "major") saveRisk(w.db, w.dm, id, "A wrong tick: the line is read twice.");
  submitChange(w.db, w.dm, id, TODAY);
  decideChange(w.db, w.approver, id, yes(), TODAY);
  return { id, a, b };
}
function done(w: World, actionId: number, by: User, today = TODAY) {
  reportAction(w.db, by, actionId, { report: "Issued and read by the team.", document: { title: "Effective copy", sha256: storePdf(w, `copy ${Math.random()}`) } }, today);
  verifyAction(w.db, w.controller, actionId, true, "", today);
}
function inEffect(w: World, cls: "major" | "minor" = "minor", over: Partial<ChangeInput> = {}) {
  const all = approved(w, cls, over);
  done(w, all.a, w.rep2);
  if (cls === "major") recordCeoTold(w.db, w.controller, all.id, TODAY, TODAY);
  confirmReady(w.db, w.controller, all.id, "WHS003 is Effective and read.", TODAY);
  takeEffect(w.db, w.dm, all.id, { on: TODAY, firstBatch: "Delivery note 1180" }, TODAY);
  return all;
}
const state = (w: World, id: number) => getRecord(w.db, id)!.state;

describe("CC-01 proposing a change", () => {
  it("CC-01 anyone proposes one; it takes the next number of the year and goes to Quality to be screened", async () => {
    const w = await makeWorld();
    const id = propose(w);
    expect(getRecord(w.db, id)).toMatchObject({ number: "CC-2026-001", state: "screen", owner: "Laila Mansour", opener: "Ahmed Samir" });
    expect(changeOf(w.db, id)).toMatchObject({ type: "process", today_is: "Each line is ticked on paper.", reason: "Paper notes are lost.", class: null });
    expect(journalOfRecord(w.db, id)[0]).toMatchObject({ comment: "Change proposed", by_name: "Ahmed Samir", state: "To be screened" });
    expect(getRecord(w.db, propose(w))!.number).toBe("CC-2026-002");
    expect(() => propose(w, {}, w.inspector)).toThrow(/reads only/);
    expect(() => propose(w, { todayIs: "" })).toThrow(/what is done today/);
    expect(() => propose(w, { wantedOn: "soon" })).toThrow(/the day it is wanted/);
    expect(() => propose(w, { external: true })).toThrow(/carries their own reference/);
    expect(getRecord(w.db, propose(w, { external: true, ownRef: "MCR 44" }))!.own_ref).toBe("MCR 44");
    expect(() => propose(w, { number: "CC-2026-050" })).toThrow(/Only Quality/);
    expect(getRecord(w.db, propose(w, { number: "CC-2026-050" }, w.controller))!.number).toBe("CC-2026-050");
    expect(getRecord(w.db, propose(w))!.number).toBe("CC-2026-004");
    expect(() => w.db.prepare("DELETE FROM cc_changes WHERE record_id = ?").run(id)).toThrow(/never deleted/);
    expect(verifyChain(w.db).ok).toBe(true);
  });
});

describe("CC-02 screening", () => {
  it("CC-02 Quality says whether it is a change; one that is not is ended with where it belongs, and keeps its number", async () => {
    const w = await makeWorld();
    const id = propose(w);
    expect(() => screenChange(w.db, w.dm, id, "", "", TODAY)).toThrow(/role does not allow/);
    expect(() => screenChange(w.db, w.controller, id, "same", "", TODAY)).toThrow(/reason/);
    screenChange(w.db, w.controller, id, "same", "The same shelf from the same supplier.", TODAY);
    expect(getRecord(w.db, id)).toMatchObject({ number: "CC-2026-001", state: "rejected", conclusion: "A like-for-like replacement: the maintenance or stock records. The same shelf from the same supplier." });
    expect(() => screenChange(w.db, w.controller, id, "", "", TODAY)).toThrow(/never changed/);
    const other = propose(w);
    screenChange(w.db, w.controller, other, "", "", TODAY);
    expect(state(w, other)).toBe("classify");
  });

  it("CC-02 the request is corrected with a reason until it is sent for approval, and whoever had assessed it is asked again", async () => {
    const w = await makeWorld();
    const id = classified(w);
    answer(w, id);
    expect(() => editChange(w.db, w.rep, id, request(w), WHY, TODAY)).toThrow(/Only its owner/);
    editChange(w.db, w.dm, id, request(w, { details: "The store keeper scans each box." }), "Scanning is safer than ticking.", TODAY);
    expect(assessmentsOf(w.db, id).every((a) => a.answered_on === null)).toBe(true);
    expect(assessmentsOf(w.db, id, true)).toHaveLength(6);
    expect(journalOfRecord(w.db, id)[0].detail).toContain("Asked again: Dina Lotfy.");
    const { id: fixed } = approved(w);
    expect(() => editChange(w.db, w.dm, fixed, request(w), WHY, TODAY)).toThrow(/cannot be done now/);
    expect(() => w.db.prepare("UPDATE qa_records SET details = 'Something else.' WHERE id = ?").run(fixed)).toThrow(/never rewritten/);
    expect(() => w.db.prepare("UPDATE cc_changes SET reason = 'Something else.' WHERE record_id = ?").run(fixed)).toThrow(/never rewritten/);
  });
});

describe("CC-03 the class", () => {
  it("CC-03 a Quality Approver who does not own it classifies it, and names who assesses each part its type always needs", async () => {
    const w = await makeWorld();
    const id = propose(w);
    screenChange(w.db, w.controller, id, "", "", TODAY);
    const input = { class: "minor", reason: "No patient is touched.", asked: askedOf(w, ["quality", "documents", "training"]) };
    expect(() => classifyChange(w.db, w.controller, id, input, TODAY)).toThrow(/role does not allow/);
    expect(() => classifyChange(w.db, w.approver, id, { ...input, asked: askedOf(w, ["quality"]) }, TODAY)).toThrow(/always assesses: Documents; Training/);
    classifyChange(w.db, w.approver, id, input, TODAY);
    expect(changeOf(w.db, id)).toMatchObject({ class: "minor", classifier: "Youssef Kamal" });
    expect(assessmentsOf(w.db, id).map((a) => [a.area, a.assessor])).toEqual([["quality", "Dina Lotfy"], ["documents", "Dina Lotfy"], ["training", "Dina Lotfy"]]);
    const own = propose(w, { ownerId: w.approver.id });
    screenChange(w.db, w.controller, own, "", "", TODAY);
    expect(() => classifyChange(w.db, w.approver, own, input, TODAY)).toThrow(/You own CC-2026-002/);
    expect(Object.keys(AREAS)).toHaveLength(9);
  });

  it("CC-03 an effect on quality, the registration, safety, a manufacturer, the store or a validated system makes it major", async () => {
    const w = await makeWorld();
    const id = classified(w);
    answer(w, id, ["quality"]);
    saveAction(w.db, w.dm, "change", id, null, before(w, { area: "quality" }));
    expect(changeMissing(w.db, id)).toEqual(["The class Major, because of an effect found: Product quality and the patient"]);
    expect(() => reclassify(w.db, w.controller, id, "major", WHY)).toThrow(/role does not allow/);
    expect(() => reclassify(w.db, w.approver, id, "minor", WHY)).toThrow(/Nothing was changed/);
    reclassify(w.db, w.approver, id, "major", "The assessment found an effect.");
    expect(changeMissing(w.db, id)).toEqual(["The risk assessment of a major change"]);
    expect(() => saveRisk(w.db, w.rep, id, "There is no risk at all.")).toThrow(/writes the risk assessment/);
    saveRisk(w.db, w.dm, id, "A wrong tick: the line is read twice.");
    expect(changeMissing(w.db, id)).toEqual([]);
  });
});

describe("CC-04 the impact assessment", () => {
  it("CC-04 each person asked answers for themselves, an answer is never rewritten, and asking again keeps the first one", async () => {
    const w = await makeWorld();
    const id = classified(w);
    const [first] = assessmentsOf(w.db, id);
    expect(() => assess(w.db, w.dm, first.id, { effect: "no", answer: "Nothing is changed." }, TODAY)).toThrow(/Dina Lotfy was asked/);
    expect(() => assess(w.db, w.author, first.id, { effect: "", answer: "Nothing is changed." }, TODAY)).toThrow(/has an effect here/);
    expect(() => assess(w.db, w.author, first.id, { effect: "no", answer: "No" }, TODAY)).toThrow(/why it does nothing/);
    assess(w.db, w.author, first.id, { effect: "no", answer: "Nothing is changed." }, TODAY);
    expect(() => assess(w.db, w.author, first.id, { effect: "yes", answer: "Something is changed." }, TODAY)).toThrow(/already written/);
    expect(() => w.db.prepare("UPDATE cc_areas SET effect = 1 WHERE id = ?").run(first.id)).toThrow(/never rewritten/);
    askAssessment(w.db, w.controller, id, "quality", w.reviewer.id, "She knows the store.", TODAY);
    expect(() => askAssessment(w.db, w.controller, id, "quality", w.reviewer.id, WHY, TODAY)).toThrow(/Salma Hegazy was already asked/);
    expect(assessmentsOf(w.db, id)[0]).toMatchObject({ assessor: "Salma Hegazy", answered_on: null });
    expect(assessmentsOf(w.db, id, true).filter((a) => a.area === "quality").map((a) => [a.assessor, a.replaced, a.answer])).toEqual([["Dina Lotfy", 1, "Nothing is changed."], ["Salma Hegazy", 0, ""]]);
    askAssessment(w.db, w.controller, id, "stock", w.rep2.id, "Old notes are in the store.", TODAY);
    expect(assessmentsOf(w.db, id)).toHaveLength(4);
  });

  it("CC-04 it is sent for approval only when every answer is in and every effect found has an action", async () => {
    const w = await makeWorld();
    const id = classified(w);
    expect(() => submitChange(w.db, w.dm, id, TODAY)).toThrow(/Dina Lotfy's assessment: Product quality/);
    answer(w, id, ["documents"]);
    expect(changeMissing(w.db, id)).toEqual(["An action for an effect found: Documents"]);
    saveAction(w.db, w.dm, "change", id, null, before(w));
    expect(() => submitChange(w.db, w.rep, id, TODAY)).toThrow(/Only its owner/);
    submitChange(w.db, w.dm, id, TODAY);
    expect(state(w, id)).toBe("approval");
  });
});

describe("CC-05 the approval", () => {
  it("CC-05 a Quality Approver who neither owns nor proposed it decides, and the database refuses anyone else", async () => {
    const w = await makeWorld();
    const id = propose(w, {}, w.approver);
    screenChange(w.db, w.controller, id, "", "", TODAY);
    const force = w.db.prepare("UPDATE cc_changes SET decided_on = ?, decided_by = ? WHERE record_id = ?");
    expect(() => force.run(TODAY, w.approver.id, id)).toThrow(/after every assessment/);
    classifyChange(w.db, w.approver, id, { class: "minor", reason: "No patient is touched.", asked: askedOf(w, ASKED_FOR.process) }, TODAY);
    expect(() => force.run(TODAY, w.approver.id, id)).toThrow(/after every assessment/);
    answer(w, id);
    submitChange(w.db, w.dm, id, TODAY);
    expect(() => force.run(TODAY, w.controller.id, id)).toThrow(/Quality Approver who does not own it/);
    expect(() => decideChange(w.db, w.approver, id, yes(), TODAY)).toThrow(/You proposed CC-2026-001/);
    grantRole(w.db, w.admin, w.reviewer.id, "quality_approver", WHY);
    const second = w.fresh(w.reviewer);
    expect(() => decideChange(w.db, second, id, yes({ decision: "conditions" }), TODAY)).toThrow(/the conditions/);
    decideChange(w.db, second, id, yes({ decision: "conditions", conditions: "Keep the paper for one month." }), TODAY);
    expect(changeOf(w.db, id)).toMatchObject({ decider: "Salma Hegazy", conditions: "Keep the paper for one month.", takes_effect: "From 4 January 2027" });
    expect(state(w, id)).toBe("doing");
    expect(() => w.db.prepare("UPDATE cc_changes SET conditions = '' WHERE record_id = ?").run(id)).toThrow(/never rewritten/);
  });

  it("CC-05 one that has lost something since it was sent is not approved", async () => {
    const w = await makeWorld();
    const id = classified(w);
    answer(w, id, ["documents"]);
    saveAction(w.db, w.dm, "change", id, null, before(w));
    submitChange(w.db, w.dm, id, TODAY);
    disableUser(w.db, actorOf(w.admin), w.rep2.id, null, "The person left the company.");
    expect(() => decideChange(w.db, w.approver, id, yes(), TODAY)).toThrow(/still needs: Another owner for C1: Rania Fathy has left/);
    expect(state(w, id)).toBe("approval");
  });

  it("CC-05 one that touches a registered detail goes to the Authority, and one that is sent back or refused says why", async () => {
    const w = await makeWorld();
    const id = classified(w, "major", {}, ["registration"]);
    answer(w, id, ["registration"]);
    saveAction(w.db, w.dm, "change", id, null, before(w, { area: "registration", text: "File the variation" }));
    saveRisk(w.db, w.dm, id, "The leaflet may be wrong.");
    submitChange(w.db, w.dm, id, TODAY);
    expect(() => decideChange(w.db, w.approver, id, yes(), TODAY)).toThrow(/the Authority approves it or is told first/);
    expect(() => decideChange(w.db, w.approver, id, yes({ decision: "return", reason: "" }), TODAY)).toThrow(/reason/);
    decideChange(w.db, w.approver, id, yes({ decision: "return", reason: "Name the variation type." }), TODAY);
    expect(state(w, id)).toBe("assess");
    submitChange(w.db, w.dm, id, TODAY);
    decideChange(w.db, w.approver, id, yes({ decision: "reject", reason: "The risk is larger than the gain." }), TODAY);
    expect(getRecord(w.db, id)).toMatchObject({ state: "rejected", conclusion: "The risk is larger than the gain." });
    expect(actionsOfRecord(w.db, id).map((a) => a.status)).toEqual(["withdrawn"]);
  });
});

describe("CC-06 making the change", () => {
  it("CC-06 it is made only after Quality confirms that everything due before it is done", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w, "major");
    const go = { on: TODAY, firstBatch: "Delivery note 1180" };
    expect(readyMissing(w.db, id)).toEqual(["C1, Rania Fathy: Issue WHS003 with the tablet step", "The Chief Executive Officer, told of a major change before it is made"]);
    expect(() => confirmReady(w.db, w.controller, id, "All is checked.", TODAY)).toThrow(/not ready: C1/);
    expect(() => takeEffect(w.db, w.dm, id, go, TODAY)).toThrow(/before it is approved and ready/);
    expect(() => takeEffect(w.db, w.dm, id, go, TODAY)).toThrow(AegisError);
    expect(() => w.db.prepare("UPDATE cc_changes SET ready_on = ?, ready_by = ? WHERE record_id = ?").run(TODAY, w.controller.id, id)).toThrow(/not ready yet/);
    expect(() => w.db.prepare("UPDATE cc_changes SET in_effect_on = ? WHERE record_id = ?").run(TODAY, id)).toThrow(/before it is approved and ready/);
    done(w, a, w.rep2);
    expect(() => recordCeoTold(w.db, w.controller, id, addDays(TODAY, 1), TODAY)).toThrow(/the day the Chief Executive Officer was told/);
    expect(() => takeEffect(w.db, w.rep, id, go, TODAY)).toThrow(/records when it took effect/);
    recordCeoTold(w.db, w.controller, id, TODAY, TODAY);
    expect(() => confirmReady(w.db, w.dm, id, "All is checked.", TODAY)).toThrow(/role does not allow/);
    confirmReady(w.db, w.controller, id, "WHS003 is Effective and read.", TODAY);
    expect(() => takeEffect(w.db, w.dm, id, { ...go, on: addDays(TODAY, -1) }, TODAY)).toThrow(/from 14 Dec 2026 to today/);
    takeEffect(w.db, w.dm, id, go, TODAY);
    expect(state(w, id)).toBe("effect");
    expect(changeOf(w.db, id)).toMatchObject({ in_effect_on: TODAY, first_batch: "Delivery note 1180", review_on: "2027-03-14" });
    expect(() => w.db.prepare("UPDATE cc_changes SET in_effect_on = '2026-12-20' WHERE record_id = ?").run(id)).toThrow(/never rewritten/);
  });

  it("CC-06 where the Authority has to approve it or be told, its reference comes before the change", async () => {
    const w = await makeWorld();
    const id = classified(w);
    answer(w, id);
    submitChange(w.db, w.dm, id, TODAY);
    decideChange(w.db, w.approver, id, yes({ authority: "approval" }), TODAY);
    expect(readyMissing(w.db, id)).toEqual(["The Authority's approval"]);
    expect(() => confirmReady(w.db, w.controller, id, "All is checked.", TODAY)).toThrow(/The Authority's approval/);
    expect(() => recordAuthority(w.db, w.dm, id, "EDA 5512", addDays(TODAY, 1), TODAY)).toThrow(/the day of the Authority's answer/);
    expect(() => recordAuthority(w.db, w.rep, id, "EDA 5512", TODAY, TODAY)).toThrow(/records the Authority's answer/);
    expect(() => recordCeoTold(w.db, w.controller, id, TODAY, TODAY)).toThrow(/told of major changes/);
    recordAuthority(w.db, w.dm, id, "EDA 5512", TODAY, TODAY);
    confirmReady(w.db, w.controller, id, "The approval is held.", TODAY);
    expect(state(w, id)).toBe("ready");
    const { id: none } = approved(w);
    expect(() => recordAuthority(w.db, w.dm, none, "EDA 5512", TODAY, TODAY)).toThrow(/needs nothing from the Authority/);
  });

  it("CC-06 after the approval only a Quality Approver adds or withdraws an action, with a reason", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    expect(() => saveAction(w.db, w.dm, "change", id, null, before(w), WHY)).toThrow(/only a Quality Approver/);
    saveAction(w.db, w.approver, "change", id, null, before(w, { text: "Charge the tablets" }), WHY);
    expect(() => withdrawAction(w.db, w.dm, a, WHY, TODAY)).toThrow(/only a Quality Approver/);
    withdrawAction(w.db, w.approver, a, "WHS003 already says it.", TODAY);
    expect(readyMissing(w.db, id)).toEqual(["C3, Rania Fathy: Charge the tablets"]);
  });
});

describe("CC-07 an emergency", () => {
  it("CC-07 a Quality Approver approves it before it is made, never instead of the Authority, and its papers follow in five working days", async () => {
    const w = await makeWorld();
    const id = propose(w);
    const why = "Patients in Alexandria have no stock.";
    expect(() => takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Batch 2611" }, TODAY)).toThrow(/before it is approved/);
    expect(() => approveEmergency(w.db, w.controller, id, why, true, TODAY)).toThrow(/role does not allow/);
    expect(() => approveEmergency(w.db, w.approver, id, why, false, TODAY)).toThrow(/never skips the Authority/);
    expect(() => w.db.prepare("UPDATE cc_changes SET emergency_on = ?, emergency_by = ?, emergency_reason = 'At once.' WHERE record_id = ?").run(TODAY, w.controller.id, id)).toThrow(/Quality Approver/);
    approveEmergency(w.db, w.approver, id, why, true, TODAY);
    takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Batch 2611" }, TODAY);
    expect(state(w, id)).toBe("screen");
    expect(listChanges(w.db, w.controller, { view: "all" }, TODAY)[0].next).toMatchObject({ who: "Quality", due: "2026-12-21" });
    expect(() => withdrawChange(w.db, w.dm, id, WHY, TODAY)).toThrow(/already in effect/);
    screenChange(w.db, w.controller, id, "", "", TODAY);
    classifyChange(w.db, w.approver, id, { class: "major", reason: "Stock for patients is touched.", asked: askedOf(w, ASKED_FOR.process) }, TODAY);
    answer(w, id);
    saveRisk(w.db, w.dm, id, "The cold chain is watched by hand.");
    submitChange(w.db, w.dm, id, TODAY);
    expect(() => decideChange(w.db, w.approver, id, yes({ decision: "reject" }), TODAY)).toThrow(/already in effect, as an emergency/);
    decideChange(w.db, w.approver, id, yes(), TODAY);
    expect(state(w, id)).toBe("effect");
    expect(changeOf(w.db, id).review_on).toBe("2027-03-14");
  });

  it("CC-07 nobody approves an emergency that they proposed, and it is approved once", async () => {
    const w = await makeWorld();
    const why = "Patients in Alexandria have no stock.";
    const own = propose(w, {}, w.approver);
    expect(() => approveEmergency(w.db, w.approver, own, why, true, TODAY)).toThrow(/You proposed CC-2026-001/);
    const id = propose(w);
    approveEmergency(w.db, w.approver, id, why, true, TODAY);
    expect(() => approveEmergency(w.db, w.approver, id, why, true, TODAY)).toThrow(/already approved as an emergency/);
    takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Batch 2611" }, TODAY);
    expect(() => takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Batch 2612" }, TODAY)).toThrow(/already in effect/);
  });

  it("CC-07 an emergency made before the Chief Executive Officer was told is not closed until that is recorded", async () => {
    const w = await makeWorld();
    const id = propose(w);
    approveEmergency(w.db, w.approver, id, "Patients in Alexandria have no stock.", true, TODAY);
    takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Batch 2611" }, TODAY);
    screenChange(w.db, w.controller, id, "", "", TODAY);
    classifyChange(w.db, w.approver, id, { class: "major", reason: "Stock for patients is touched.", asked: askedOf(w, ASKED_FOR.process) }, TODAY);
    answer(w, id);
    saveRisk(w.db, w.dm, id, "The cold chain is watched by hand.");
    submitChange(w.db, w.dm, id, TODAY);
    decideChange(w.db, w.approver, id, yes(), TODAY);
    const later = addMonths(TODAY, 3);
    reviewChange(w.db, w.controller, id, { worked: "yes", review: "Every patient had the product.", followUp: "" }, later);
    expect(() => closeChange(w.db, w.approver, id, "It works as planned.", later)).toThrow(/Still missing: The Chief Executive Officer/);
    recordCeoTold(w.db, w.controller, id, TODAY, later);
    closeChange(w.db, w.approver, id, "It works as planned.", later);
    expect(state(w, id)).toBe("closed");
  });

  it("CC-07 one Quality screens out after it was made cannot be ended as if nothing was changed", async () => {
    const w = await makeWorld();
    const id = propose(w);
    approveEmergency(w.db, w.approver, id, "Patients have no stock.", true, TODAY);
    takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Batch 2611" }, TODAY);
    expect(() => screenChange(w.db, w.controller, id, "same", "It is the same part.", TODAY)).toThrow(/already in effect/);
  });
});

describe("CC-08 the review and the closing", () => {
  it("CC-08 a major change is reviewed after three months, by someone in Quality who does not own it, once its actions are done", async () => {
    const w = await makeWorld();
    const { id, b } = inEffect(w, "major");
    const good = { worked: "yes", review: "No note was lost in three months.", followUp: "" };
    const later = addMonths(TODAY, 3);
    expect(() => reviewChange(w.db, w.controller, id, good, later)).toThrow(/Its actions come first: C2/);
    done(w, b, w.rep2);
    expect(() => reviewChange(w.db, w.dm, id, good, later)).toThrow(/role does not allow/);
    expect(() => reviewChange(w.db, w.controller, id, good, addDays(later, -1))).toThrow(/not before 14 Mar 2027/);
    reviewChange(w.db, w.controller, id, good, later);
    expect(() => closeChange(w.db, w.controller, id, "It works as planned.", later)).toThrow(/role does not allow/);
    closeChange(w.db, w.approver, id, "It works as planned.", later);
    expect(getRecord(w.db, id)).toMatchObject({ state: "closed", closer: "Youssef Kamal", conclusion: "It works as planned." });
    for (const sql of ["UPDATE qa_records SET state = 'effect' WHERE id = ?", "UPDATE cc_changes SET review = 'x' WHERE record_id = ?", "UPDATE cc_areas SET replaced = 1 WHERE record_id = ?"]) {
      expect(() => w.db.prepare(sql).run(id), sql).toThrow(/closed record is never changed/);
    }
  });

  it("CC-08 the owner of a change never reviews it, and a change in effect takes only actions to do after it", async () => {
    const w = await makeWorld();
    const { id, b } = inEffect(w);
    changeOwner(w.db, w.controller, "change", id, w.controller.id, "Laila moved to another area.");
    expect(() => saveAction(w.db, w.approver, "change", id, null, before(w), WHY)).toThrow(/already in effect, so a new action is one to do after it/);
    done(w, b, w.rep2);
    expect(() => reviewChange(w.db, w.controller, id, { worked: "yes", review: "No note was lost.", followUp: "" }, TODAY)).toThrow(/You own this change/);
    expect(() => reviewChange(w.db, w.approver, id, { worked: "", review: "No note was lost.", followUp: "" }, TODAY)).toThrow(/did what it was meant to do/);
  });

  it("CC-08 one that did not work names the deviation or the CAPA it opened, and none closes before its review", async () => {
    const w = await makeWorld();
    const { id, b } = inEffect(w);
    done(w, b, w.rep2);
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'All is well.' WHERE id = ?").run(TODAY, TODAY, w.approver.id, id)).toThrow(/only after the review/);
    const bad = { worked: "no", review: "Two notes were lost.", followUp: "" };
    expect(() => reviewChange(w.db, w.controller, id, bad, TODAY)).toThrow(/opens a deviation or a CAPA/);
    expect(() => reviewChange(w.db, w.controller, id, { ...bad, followUp: "CAPA-2026-001" }, TODAY)).toThrow(/not in the CAPA Log/);
    openCapa(w.db, w.controller, { title: "Delivery notes lost", details: "Two notes were lost in one week.", touches: "", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "change", sourceRef: "CC-2026-001", foundOn: TODAY, priority: "minor", priorityReason: "The stock was right.", number: "", psmfNote: false, different: false }, TODAY);
    reviewChange(w.db, w.controller, id, { ...bad, followUp: "capa-2026-001" }, TODAY);
    expect(changeOf(w.db, id)).toMatchObject({ worked: 0, follow_up: "CAPA-2026-001" });
    closeChange(w.db, w.approver, id, "The CAPA goes on.", TODAY);
    expect(state(w, id)).toBe("closed");
  });

  it("CC-08 a CAPA action done through a change is reported only once that change has taken effect", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    const capa = openCapa(w.db, w.controller, { title: "Delivery notes lost", details: "Two notes were lost in one week.", touches: "", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "trend", sourceRef: "Quarter 4", foundOn: TODAY, priority: "minor", priorityReason: "The stock was right.", number: "", psmfNote: false, different: false }, TODAY);
    expect(() => saveAction(w.db, w.dm, "capa", capa, null, { kind: "corrective", text: "Check notes on a tablet", proof: "The change in effect", changeRef: "CC-2026-044", ownerId: w.rep.id, dueOn: TODAY })).toThrow(/not in the Change Log/);
    const act = saveAction(w.db, w.dm, "capa", capa, null, { kind: "corrective", text: "Check notes on a tablet", proof: "The change in effect", changeRef: "cc-2026-001", ownerId: w.rep.id, dueOn: TODAY });
    w.db.prepare("UPDATE qa_actions SET status = 'open' WHERE id = ?").run(act);
    const report = () => reportAction(w.db, w.rep, act, { report: "The tablets are in use.", document: { title: "Photo", sha256: storePdf(w, "photo") } }, TODAY);
    expect(report).toThrow(/CC-2026-001, which has not taken effect/);
    done(w, a, w.rep2);
    confirmReady(w.db, w.controller, id, "WHS003 is Effective and read.", TODAY);
    takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Delivery note 1180" }, TODAY);
    report();
    expect(actionsOfRecord(w.db, capa)[0].status).toBe("reported");
  });

  it("CC-08 a request is withdrawn with a reason until the change is made, and stays in the log", async () => {
    const w = await makeWorld();
    const { id } = approved(w);
    expect(() => withdrawChange(w.db, w.author, id, WHY, TODAY)).toThrow(/Only the person who proposed it/);
    withdrawChange(w.db, w.rep, id, "The tablets cost too much.", TODAY);
    expect(listChanges(w.db, w.controller, { view: "closed" }, TODAY).map((r) => [r.number, r.state])).toEqual([["CC-2026-001", "withdrawn"]]);
    expect(actionsOfRecord(w.db, id).every((a) => a.status === "withdrawn")).toBe(true);
  });
});

describe("CC-02 to CC-08 each step at its own stage, by its own role", () => {
  it("CC-05 no step of a change is done before its stage or after it", async () => {
    const w = await makeWorld();
    const cls = { class: "minor", reason: "No patient is touched.", asked: askedOf(w, ASKED_FOR.process) };
    const steps = (id: number): Record<string, () => unknown> => ({
      edit: () => editChange(w.db, w.dm, id, request(w), WHY, TODAY), screen: () => screenChange(w.db, w.controller, id, "", "", TODAY), classify: () => classifyChange(w.db, w.approver, id, cls, TODAY), reclassify: () => reclassify(w.db, w.approver, id, "major", WHY),
      ask: () => askAssessment(w.db, w.controller, id, "stock", w.rep2.id, WHY, TODAY), assess: () => assess(w.db, w.author, assessmentsOf(w.db, id)[0].id, { effect: "no", answer: "Nothing here is changed." }, TODAY), risk: () => saveRisk(w.db, w.dm, id, "The line is read twice."),
      action: () => saveAction(w.db, w.approver, "change", id, null, before(w), WHY), send: () => submitChange(w.db, w.dm, id, TODAY), decide: () => decideChange(w.db, w.approver, id, yes(), TODAY), emergency: () => approveEmergency(w.db, w.approver, id, "Patients have no stock.", true, TODAY),
      ready: () => confirmReady(w.db, w.controller, id, "All is checked.", TODAY), review: () => reviewChange(w.db, w.controller, id, { worked: "yes", review: "No note was lost.", followUp: "" }, TODAY), close: () => closeChange(w.db, w.approver, id, "It works as planned.", TODAY),
    });
    const refused = (id: number, names: string[]) => { for (const n of names) expect(steps(id)[n], `${n} at ${state(w, id)}`).toThrow(/cannot be done now/); };
    const id = propose(w);
    refused(id, ["classify", "reclassify", "ask", "risk", "action", "send", "decide", "ready", "review", "close"]);
    screenChange(w.db, w.controller, id, "", "", TODAY);
    refused(id, ["screen", "reclassify", "ask", "risk", "action", "send", "decide", "ready", "review", "close"]);
    classifyChange(w.db, w.approver, id, cls, TODAY);
    refused(id, ["screen", "classify", "decide", "ready", "review", "close"]);
    answer(w, id);
    submitChange(w.db, w.dm, id, TODAY);
    refused(id, ["edit", "screen", "classify", "ask", "assess", "risk", "action", "send", "ready", "review", "close"]);
    decideChange(w.db, w.approver, id, yes(), TODAY);
    const early = ["edit", "screen", "classify", "reclassify", "ask", "assess", "risk", "send", "decide", "emergency"];
    refused(id, [...early, "review", "close"]);
    confirmReady(w.db, w.controller, id, "Nothing was due before it.", TODAY);
    refused(id, [...early, "action", "ready", "review", "close"]);
    takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Delivery note 1180" }, TODAY);
    refused(id, [...early, "ready", "close"]);
    steps(id).review();
    refused(id, [...early, "action", "ready", "review"]);
  });

  it("CC-05 the steps of Quality are refused to the owner of the change, and an approver never decides their own", async () => {
    const w = await makeWorld();
    const id = classified(w, "major");
    expect(() => askAssessment(w.db, w.dm, id, "stock", w.rep2.id, WHY, TODAY)).toThrow(/role does not allow/);
    expect(() => recordCeoTold(w.db, w.dm, id, TODAY, TODAY)).toThrow(/role does not allow/);
    changeOwner(w.db, w.controller, "change", id, w.approver.id, "Laila moved to another area.");
    expect(() => reclassify(w.db, w.approver, id, "minor", WHY)).toThrow(/You own CC-2026-001/);
    expect(() => approveEmergency(w.db, w.approver, id, "Patients have no stock.", true, TODAY)).toThrow(/You own CC-2026-001/);
    answer(w, id);
    saveRisk(w.db, w.approver, id, "The line is read twice.");
    submitChange(w.db, w.approver, id, TODAY);
    expect(() => decideChange(w.db, w.approver, id, yes(), TODAY)).toThrow(/You own CC-2026-001/);
  });
});

describe("CC-09 the Change Log", () => {
  it("CC-09 a change is seen by the people it involves and by the roles that read every issue", async () => {
    const w = await makeWorld();
    const { id } = approved(w);
    const sees = (u: User) => listChanges(w.db, u, { view: "all" }, TODAY).length;
    for (const u of [w.controller, w.approver, w.admin, w.inspector, w.dm, w.rep, w.rep2, w.author]) expect(sees(u), u.name).toBe(1);
    expect(sees(w.reviewer)).toBe(0);
    expect(seenRecord(w.db, w.reviewer, "change", id)).toBeNull();
  });

  it("CC-09 each step waits in the To Do list of the person it waits for, with its own due date", async () => {
    const w = await makeWorld();
    // Everyone who may take the step; that it stands before one of them alone is GEN-14.
    const mine = (u: User, today = TODAY) => allWorkOf(w.db, w.fresh(u), today).filter((t) => t.module === "Changes" && t.group === "incoming").map((t) => [t.detail, t.due]);
    const id = propose(w);
    expect([mine(w.controller), mine(w.rep)]).toEqual([[["Say whether it is a change", "2026-12-16"]], []]);
    screenChange(w.db, w.controller, id, "", "", TODAY);
    expect(mine(w.approver)).toEqual([["Classify it, and choose who assesses it", "2026-12-21"]]);
    classifyChange(w.db, w.approver, id, { class: "minor", reason: "No patient is touched.", asked: askedOf(w, ASKED_FOR.process) }, TODAY);
    expect(mine(w.author)).toEqual([["Assess it: Product quality and the patient; Documents; Training", "2026-12-28"]]);
    answer(w, id);
    expect([mine(w.author), mine(w.dm)]).toEqual([[], [["Plan its actions and send it for approval", "2026-12-28"]]]);
    submitChange(w.db, w.dm, id, TODAY);
    expect(mine(w.approver)).toEqual([["Approve it, or send it back", null]]);
    decideChange(w.db, w.approver, id, yes(), TODAY);
    expect(mine(w.controller)).toEqual([["Confirm that it is ready", null]]);
    confirmReady(w.db, w.controller, id, "Nothing was due before it.", TODAY);
    expect(mine(w.dm)).toEqual([["Make the change, and record the day", null]]);
    takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Delivery note 1180" }, TODAY);
    expect(mine(w.controller)).toEqual([["Review its effect", TODAY]]);
    reviewChange(w.db, w.controller, id, { worked: "yes", review: "No note was lost.", followUp: "" }, TODAY);
    expect(mine(w.approver)).toEqual([["Read it and close it", addDays(TODAY, 30)]]);
    closeChange(w.db, w.approver, id, "It works as planned.", TODAY);
    expect([w.controller, w.approver, w.dm, w.author].flatMap((u) => mine(u))).toEqual([]);
    expect(todoFor(w.db, w.rep, TODAY).filter((t) => t.module === "Changes").map((t) => [t.group, t.detail])).toEqual([["notifications", "Closed by Youssef Kamal. It works as planned."]]);
  });

  it("CC-09 the Change Log and its figures print, and only the roles that read every issue run them", async () => {
    const w = await makeWorld();
    inEffect(w, "major");
    expect(reportsFor(w.db, w.controller).map((r) => r.id)).toEqual(expect.arrayContaining(["change-log", "change-figures"]));
    expect(reportsFor(w.db, w.rep).map((r) => r.id)).not.toContain("change-log");
    expect(runReport(w.db, w.controller, "change-log", "", TODAY)!.rows.map((r) => r.cells)).toEqual([
      ["CC-2026-001", "Delivery notes checked on a tablet", "How work is done", "Major", "Laila Mansour", "14 Dec 2026", "In effect", "14 Dec 2026", "Rania Fathy: C2: Read the first ten notes, due 23 Jan 2027"],
    ]);
    const figures = Object.fromEntries(runReport(w.db, w.controller, "change-figures", "", TODAY)!.rows.map((r) => [r.cells[0], r.cells[1]]));
    expect(figures).toMatchObject({ Proposed: "1", Major: "1", "Classified within 5 working days": "1 of 1", "Approved as an emergency": "0", "In effect": "1" });
  });
});
