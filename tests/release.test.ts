import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { openCapa } from "../src/lib/capa.ts";
import {
  assessReport, closeReport, coverByCapa, dispose, editReport, finishInvestigation, openReport, recordStep as ncStep, saveInvestigation, saveStock, strikeStep as ncStrike, withdrawReport, type ReportInput, type StepInput as NcStepInput,
} from "../src/lib/nonconformance-work.ts";
import { INVESTIGATION_KEYS, keptUntil as ncKept, listReports, monthOfReports, ncLine, repeatsOf, STEPS as NC_STEPS, type StepKind as NcStepKind } from "../src/lib/nonconformance.ts";
import { getRecord, journalOfRecord, seenRecord } from "../src/lib/quality-record.ts";
import {
  checkReceipt, decideRelease, decidesAs, editBatch, endDelegate, finishChecklist, intoStock, liftHold, nameDelegate, openRelease, putHold, recordStep, reviewReport, saveChecklist, strikeStep, withdrawRelease, type ReleaseInput,
} from "../src/lib/release-work.ts";
import { CHECK_KEYS, delegatesOf, holdsStanding, keptUntil, lastReview, listReleases, monthOfReleases, RECEIPT_KEYS, releaseLine, stepOpen, type ReleaseLine } from "../src/lib/release.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addHours, cairoMinute, endOfCairoDay } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { getUser, grantRole, revokeRole, type User } from "../src/lib/users.ts";
import { makeWorld, storePdf, TODAY, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));

const releaseInput = (w: World, over: Partial<ReleaseInput> = {}): ReleaseInput => ({
  product: "Satocal", strength: "500 mg", form: "Film-coated tablets", pack: "3 x 10", maker: "EGPI", batch: "2612A", quantity: "1200", unit: "packs", madeOn: "11/2026", expiry: "11/2028",
  arrivedAt: typed(0), deliveryRef: "DN 4471", ownerId: w.controller.id, number: "", ownRef: "", ...over,
});
const enter = (w: World, over: Partial<ReleaseInput> = {}, by: User = w.rep, now = h(0)) => openRelease(w.db, by, releaseInput(w, over), now);
const line = (w: World, id: number, hours = 0): ReleaseLine => releaseLine(w.db, getRecord(w.db, id)!, h(hours));
const yes = () => Object.fromEntries(RECEIPT_KEYS.map((k) => [k, { answer: "yes", note: "" }]));
const received = (w: World, id: number, hours = 1, by: User = w.rep, answers = yes()) => checkReceipt(w.db, by, id, { answers, at: typed(hours) }, h(hours));
const doc = (w: World, text: string) => ({ title: text, sha256: storePdf(w, text) });
const step = (w: World, id: number, kind: string, hours: number, by: User = w.controller, over: Partial<Parameters<typeof recordStep>[3]> = {}) =>
  recordStep(w.db, by, id, { kind, at: typed(hours), ref: "", detail: "As the file shows.", document: kind === "file_complete" ? doc(w, `file ${hours}`) : null, ...over }, h(hours));
const fileComplete = (w: World, id: number, hours = 2) => {
  step(w, id, "registration", hours);
  step(w, id, "file_complete", hours);
};
const all = (answer = "yes") => Object.fromEntries(CHECK_KEYS.map((k) => [k, { answer, evidence: "CoA 2612A, page 2", note: answer === "yes" ? "" : "It does not apply to this product." }]));
const checked = (w: World, id: number, hours = 3, answers = all()) => {
  saveChecklist(w.db, w.controller, id, answers, h(hours));
  finishChecklist(w.db, w.controller, id, h(hours));
};
const decide = (w: World, id: number, decision: string, hours = 4, by: User = w.approver, over: Partial<Parameters<typeof decideRelease>[3]> = {}) =>
  decideRelease(w.db, by, id, { decision, reason: "Every check is in order.", waitingFor: decision === "held" ? "The manufacturer's stability report" : "", at: typed(hours), ...over }, h(hours));
/** A batch released, waiting for the store. */
function released(w: World) {
  const id = enter(w);
  received(w, id);
  fileComplete(w, id);
  checked(w, id);
  decide(w, id, "released");
  return id;
}

const ncInput = (w: World, over: Partial<ReportInput> = {}): ReportInput => ({
  stage: "storage", product: "Satocal", strength: "500 mg", maker: "EGPI", failed: "Twelve packs were crushed by a fallen pallet.", against: "Packaging", placed: "damaged", releaseNumber: "", links: "",
  foundAt: typed(0), title: "Crushed packs in the store", ownerId: w.controller.id, number: "", ownRef: "", issueId: null, stock: [{ batch: "2612A", quantity: "12", unit: "packs", expiry: "11/2028" }], ...over,
});
const report = (w: World, over: Partial<ReportInput> = {}, by: User = w.rep, now = h(0)) => openReport(w.db, by, ncInput(w, over), now);
const nc = (w: World, id: number, hours = 0) => ncLine(w.db, getRecord(w.db, id)!, h(hours));
const assess = (w: World, id: number, hours = 1, held = "no") => assessReport(w.db, w.approver, id, { risk: "None to patients: the packs never left the store.", others: "None: one pallet.", othersHeld: held, told: "The store and Toll Manufacturing." }, h(hours));
/** What was carried out of each batch: as much as was set apart, or so many less (RL-13). */
const counted = (w: World, id: number, less = 0) => Object.fromEntries(nc(w, id).stock.map((l) => [l.id, String(l.quantity - less)]));
const ncDo = (w: World, id: number, kind: NcStepKind, hours: number, by: User = w.controller, over: Partial<NcStepInput> = {}) =>
  ncStep(w.db, by, id, { kind, at: typed(hours), ref: NC_STEPS[kind].ref ? "EDA 77" : "", detail: "As the record says.", document: NC_STEPS[kind].evidence ? doc(w, `${kind} ${hours}`) : null, ...(kind === "done" ? { quantities: counted(w, id) } : {}), ...over }, h(hours));
const investigated = (w: World, id: number, hours = 2) => {
  saveInvestigation(w.db, w.controller, id, Object.fromEntries(INVESTIGATION_KEYS.map((k) => [k, `Found: ${k}.`])), h(hours));
  finishInvestigation(w.db, w.controller, id, { at: typed(hours), document: null }, h(hours));
};
const disposed = (w: World, id: number, disposition: string, hours = 3) => dispose(w.db, w.approver, id, { disposition, reason: "The packs cannot be sold.", at: typed(hours) }, h(hours));

describe("RL-01 into quarantine", () => {
  it("RL-01 anybody enters a delivery, it is numbered at once, and a batch is entered once", async () => {
    const w = await makeWorld();
    const id = enter(w, { number: "BR-2026-050" });
    // A paper number is kept only by Quality.
    expect(getRecord(w.db, id)).toMatchObject({ kind: "release", number: "BR-2026-001", state: "quarantine", owner: "Mona Adel", opener: "Ahmed Samir", title: "Satocal 500 mg, batch 2612A" });
    expect(() => enter(w)).toThrow(/already in the register as BR-2026-001/);
    const kept = enter(w, { batch: "2612B", number: "BR-2026-050" }, w.controller);
    expect(getRecord(w.db, kept)!.number).toBe("BR-2026-050");
    expect(() => enter(w, { batch: "2612C", number: "BR-2026-050" }, w.controller)).toThrow(/never used twice/);
    expect(() => enter(w, { batch: "2612D", ownerId: w.rep2.id })).toThrow(/not in Quality/);
    expect(() => enter(w, { batch: "2612E", expiry: "11/2026" }, w.rep, h(0))).toThrow(/never received after its expiry/);
    expect(() => enter(w, { batch: "2612F", expiry: "2028-11" })).toThrow(/as on the pack/);
    expect(() => enter(w, { batch: "2612G", arrivedAt: typed(5) })).toThrow(/has not come yet/);
    expect(() => enter(w, { batch: "2612H" }, w.inspector)).toThrow(/reads only/);
    // The store's rule stands without the screen.
    expect(() => w.db.prepare("UPDATE br_releases SET expiry = '10/2026' WHERE record_id = ?").run(id)).toThrow(/CHECK/);
  });

  it("RL-01 what the batch is is corrected with a reason until its checklist is finished, then never", async () => {
    const w = await makeWorld();
    const id = enter(w);
    editBatch(w.db, w.rep, id, { ...releaseInput(w, { quantity: "1100" }) }, "Recounted on the pallet.", h(1));
    expect(line(w, id, 1).batch.quantity).toBe(1100);
    expect(() => editBatch(w.db, w.rep2, id, releaseInput(w), "Another count.", h(1))).toThrow(/not in your list/);
    received(w, id, 1);
    fileComplete(w, id);
    checked(w, id);
    expect(() => editBatch(w.db, w.controller, id, releaseInput(w, { quantity: "1000" }), "Late recount.", h(4))).toThrow(/never rewritten/);
    expect(() => w.db.prepare("UPDATE br_releases SET quantity = 1000 WHERE record_id = ?").run(id)).toThrow(/never rewritten/);
  });

  it("RL-01 a Quality Approver withdraws a batch entered by mistake, before it is decided", async () => {
    const w = await makeWorld();
    const id = enter(w);
    expect(() => withdrawRelease(w.db, w.controller, id, "Entered twice.", h(1))).toThrow(/role does not allow/);
    withdrawRelease(w.db, w.approver, id, "Entered twice.", h(1));
    expect(getRecord(w.db, id)!.state).toBe("withdrawn");
    // Once withdrawn, the same batch may be entered again; once decided, it is never withdrawn.
    expect(getRecord(w.db, enter(w))!.number).toBe("BR-2026-002");
  });
});

describe("RL-02 RL-03 the receipt and the batch file", () => {
  it("RL-02 the store checks the receipt once, the same working day; a no is reported on a non-conformance report", async () => {
    const w = await makeWorld();
    const id = enter(w);
    expect(line(w, id).duties.find((d) => d.key === "receipt")).toMatchObject({ due: endOfCairoDay(TODAY), done: null, part: "store" });
    expect(() => received(w, id, 1, w.rep2)).toThrow(/not in your list/);
    const no = { ...yes(), packs: { answer: "no", note: "" } };
    expect(() => received(w, id, 1, w.rep, no)).toThrow(/what is wrong/);
    expect(() => received(w, id, 1, w.rep, { ...yes(), packs: { answer: "", note: "" } })).toThrow(/Please answer/);
    received(w, id, 1, w.rep, { ...yes(), packs: { answer: "no", note: "Four shrink-wraps torn." } });
    const l = line(w, id, 2);
    expect(l.receiptFailed).toEqual(["packs"]);
    expect(l.duties.find((d) => d.key === "receipt")).toMatchObject({ done: h(1), late: false });
    expect(l.duties.find((d) => d.key === "receipt_ncr")).toMatchObject({ done: null, part: "store", due: endOfCairoDay(TODAY) });
    expect(() => received(w, id, 2)).toThrow(/already checked/);
    expect(() => w.db.prepare("UPDATE br_releases SET receipt = '{}' WHERE record_id = ?").run(id)).toThrow(/never rewritten/);
    report(w, { stage: "receipt", releaseNumber: "BR-2026-001", placed: "quarantine", failed: "Four shrink-wraps torn on arrival." }, w.rep, h(3));
    expect(line(w, id, 3).duties.find((d) => d.key === "receipt_ncr")?.done).toBe(h(3));
  });

  it("RL-03 the file is complete once Regulatory Affairs confirmed the registration, with the file as evidence; until then it is chased", async () => {
    const w = await makeWorld();
    const id = enter(w);
    received(w, id);
    expect(stepOpen(line(w, id, 1), "file_complete")).toBe(false);
    expect(() => step(w, id, "file_complete", 2)).toThrow(/comes before it/);
    expect(() => step(w, id, "registration", 2, w.rep2)).toThrow(/not in your list/);
    step(w, id, "registration", 2);
    expect(() => step(w, id, "file_complete", 2, w.controller, { document: null })).toThrow(/as evidence/);
    // Past the day of arrival with no complete file, it is chased.
    expect(line(w, id, 30).duties.find((d) => d.key === "chased")).toMatchObject({ late: true, done: null });
    step(w, id, "chased", 30, w.controller, { detail: "The certificate of analysis, asked of EGPI by e-mail." });
    step(w, id, "chased", 31, w.controller, { detail: "Asked again by phone." });
    expect(line(w, id, 31).duties.find((d) => d.key === "chased")?.done).toBe(h(30));
    expect(getRecord(w.db, id)!.state).toBe("quarantine");
    step(w, id, "file_complete", 32);
    expect(line(w, id, 32).state).toBe("review");
    expect(stepOpen(line(w, id, 32), "chased")).toBe(false);
    expect(() => w.db.prepare("INSERT INTO br_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'file_complete', ?, ?, ?, 1)").run(enter(w, { batch: "B2" }), h(1), w.controller.id, h(1))).toThrow(/confirmed the registration/);
  });

  it("RL-03 a step written by mistake is struck out with a reason; once the checklist stands on the file, never", async () => {
    const w = await makeWorld();
    const id = enter(w);
    received(w, id);
    fileComplete(w, id);
    const registration = line(w, id, 2).events.find((e) => e.kind === "registration")!;
    expect(() => strikeStep(w.db, w.controller, id, registration.id, "Wrong product.", h(2))).toThrow(/stands on it/);
    const file = line(w, id, 2).events.find((e) => e.kind === "file_complete")!;
    expect(() => strikeStep(w.db, w.rep, id, file.id, "Wrong batch.", h(2))).toThrow(/Only its owner/);
    strikeStep(w.db, w.controller, id, file.id, "It was the file of batch 2612B.", h(2));
    expect(line(w, id, 2)).toMatchObject({ state: "quarantine" });
    expect(line(w, id, 2).events.find((e) => e.id === file.id)).toMatchObject({ struck_by: "Mona Adel" });
    step(w, id, "file_complete", 3);
    checked(w, id, 3);
    const again = line(w, id, 3).events.find((e) => e.kind === "file_complete" && !e.struck_at)!;
    expect(() => strikeStep(w.db, w.controller, id, again.id, "Too late.", h(4))).toThrow(/checklist stands on that step/);
    expect(() => w.db.prepare("UPDATE br_events SET struck_at = ?, struck_by = ?, struck_reason = 'Too late now.' WHERE id = ?").run(h(4), w.controller.id, again.id)).toThrow(/stays/);
    expect(() => w.db.prepare("UPDATE br_events SET detail = 'x' WHERE id = ?").run(registration.id)).toThrow(/never changed/);
  });
});

describe("RL-04 RL-05 the checklist and the decision", () => {
  it("RL-04 Quality answers the nine checks with their evidence within three working days, and then it is locked", async () => {
    const w = await makeWorld();
    const id = enter(w);
    expect(() => saveChecklist(w.db, w.controller, id, all(), h(1))).toThrow(/once the receipt is checked/);
    received(w, id);
    fileComplete(w, id);
    expect(line(w, id, 2).duties.find((d) => d.key === "checklist")).toMatchObject({ due: endOfCairoDay("2026-12-17"), part: "quality" });
    expect(() => saveChecklist(w.db, w.rep, id, all(), h(3))).toThrow(/completed by Quality/);
    expect(() => saveChecklist(w.db, w.controller, id, { coa: { answer: "yes", evidence: "", note: "" } }, h(3))).toThrow(/evidence/);
    expect(() => saveChecklist(w.db, w.controller, id, { coa: { answer: "no", evidence: "CoA", note: "" } }, h(3))).toThrow(/why "Certificate of analysis" is no/);
    expect(() => saveChecklist(w.db, w.controller, id, { authority: { answer: "na", evidence: "", note: "" } }, h(3))).toThrow(/does not apply/);
    saveChecklist(w.db, w.controller, id, { coa: { answer: "yes", evidence: "CoA 2612A", note: "" } }, h(3));
    expect(() => finishChecklist(w.db, w.controller, id, h(3))).toThrow(/Still to answer: Product and registration/);
    expect(() => w.db.prepare("UPDATE br_releases SET checked_at = ?, checked_by = ?, check_no = 1 WHERE record_id = ?").run(h(3), w.controller.id, id)).toThrow(/every line answered/);
    checked(w, id, 3);
    expect(line(w, id, 3)).toMatchObject({ state: "decide" });
    expect(line(w, id, 3).batch).toMatchObject({ check_no: 1, checked_by: "Mona Adel" });
    expect(() => saveChecklist(w.db, w.controller, id, all("na"), h(4))).toThrow(/locked/);
    expect(() => w.db.prepare("UPDATE br_releases SET checklist = '{}' WHERE record_id = ?").run(id)).toThrow(/Only a hold opens it again/);
  });

  it("RL-05 the QA Manager who did not check it decides within two working days; released only when every check is yes or not applicable", async () => {
    const w = await makeWorld();
    const id = enter(w);
    received(w, id);
    fileComplete(w, id);
    checked(w, id, 3, { ...all(), changes: { answer: "no", evidence: "Deviation DV-14", note: "Deviation DV-14 is still open." } });
    expect(line(w, id, 3).duties.find((d) => d.key === "decide")).toMatchObject({ due: endOfCairoDay("2026-12-16"), part: "approver" });
    expect(decidesAs(w.db, w.controller, line(w, id, 3))).toEqual({ stop: "A batch is decided by the QA Manager, or by the QA delegate named in writing." });
    expect(() => decide(w, id, "released", 4, w.controller)).toThrow(/QA Manager, or by the QA delegate/);
    expect(() => decide(w, id, "released")).toThrow(/no conditional release/);
    expect(() => w.db.prepare("INSERT INTO br_decisions (record_id, no, check_no, decision, reason, at, by_id, recorded_at) VALUES (?, 1, 1, 'released', 'Fine all round.', ?, ?, ?)").run(id, h(4), w.approver.id, h(4))).toThrow(/no conditional release/);
    expect(() => decide(w, id, "held", 4, w.approver, { waitingFor: "" })).toThrow(/information it waits for/);
    decide(w, id, "held", 4, w.approver, { reason: "The deviation must be closed first.", waitingFor: "The closure of deviation DV-14" });
    // A hold opens Part A again; it is completed again when what it waits for arrives.
    expect(line(w, id, 4)).toMatchObject({ state: "held" });
    expect(line(w, id, 4).batch.checked_at).toBeNull();
    expect(line(w, id, 4).duties.find((d) => d.key === "checklist")).toMatchObject({ what: "Complete the checklist again, with the closure of deviation DV-14", due: null, done: null });
    expect(() => w.db.prepare("UPDATE br_decisions SET reason = 'Changed.' WHERE record_id = ?").run(id)).toThrow(/never changed/);
    checked(w, id, 50);
    expect(line(w, id, 50)).toMatchObject({ state: "decide" });
    decide(w, id, "released", 51);
    expect(line(w, id, 51)).toMatchObject({ state: "stock" });
    expect(line(w, id, 51).decisions.map((d) => [d.no, d.check_no, d.decision])).toEqual([[1, 1, "held"], [2, 2, "released"]]);
  });

  it("RL-05 nobody decides on a batch whose receipt they checked, nor on a checklist they completed", async () => {
    const w = await makeWorld();
    const id = enter(w, {}, w.approver);
    received(w, id, 1, w.approver);
    fileComplete(w, id);
    checked(w, id);
    expect(() => decide(w, id, "released")).toThrow(/checked its receipt/);
    expect(() => w.db.prepare("INSERT INTO br_decisions (record_id, no, check_no, decision, reason, at, by_id, recorded_at) VALUES (?, 1, 1, 'rejected', 'Not right at all.', ?, ?, ?)").run(id, h(4), w.approver.id, h(4))).toThrow(/never by whoever checked its receipt/);
    // The QA Manager who completed the checklist does not decide on it either, on the screen or in the store.
    const own = enter(w, { batch: "2612C" });
    received(w, own);
    fileComplete(w, own);
    saveChecklist(w.db, w.approver, own, all(), h(3));
    finishChecklist(w.db, w.approver, own, h(3));
    expect(() => decide(w, own, "released")).toThrow(/You completed its checklist/);
    expect(() => w.db.prepare("INSERT INTO br_decisions (record_id, no, check_no, decision, reason, at, by_id, recorded_at) VALUES (?, 1, 1, 'released', 'Every check is in order.', ?, ?, ?)").run(own, h(4), w.approver.id, h(4))).toThrow(/did not complete its checklist/);
  });

  it("RL-07 a rejected batch opens its non-conformance report at once, and ends Rejected", async () => {
    const w = await makeWorld();
    const id = enter(w);
    received(w, id);
    fileComplete(w, id);
    checked(w, id, 3, { ...all(), coa: { answer: "no", evidence: "CoA 2612A", note: "Dissolution 71% against a limit of 75%." } });
    decide(w, id, "rejected", 4, w.approver, { reason: "Dissolution is out of its limit." });
    const r = getRecord(w.db, id)!;
    expect(r).toMatchObject({ state: "rejected", closed_by: w.approver.id });
    expect(r.conclusion).toMatch(/The stock is under NCR-2026-001/);
    const ncr = line(w, id, 4).reports[0];
    expect(ncr).toMatchObject({ number: "NCR-2026-001", stage: "release" });
    expect(nc(w, ncr.id, 4)).toMatchObject({ state: "assess", owner_id: w.controller.id });
    expect(nc(w, ncr.id, 4).stock).toEqual([expect.objectContaining({ batch: "2612A", quantity: 1200, unit: "packs", expiry: "11/2028" })]);
    expect(nc(w, ncr.id, 4).report).toMatchObject({ failed: "Dissolution is out of its limit.", placed: "quarantine", release: r.number });
    expect(journalOfRecord(w.db, id)[0]).toMatchObject({ comment: "Release ended: rejected", state: "Rejected" });
    expect(() => withdrawReport(w.db, w.approver, ncr.id, "Not needed.", h(5))).toThrow(/rejected batch/);
    expect(() => step(w, id, "chased", 5)).toThrow(/rejected, so it is never changed/);
  });
});

describe("RL-06 RL-07 QA delegates and saleable stock", () => {
  it("RL-06 the QA Manager names a delegate in writing; the delegate's release is reviewed by the QA Manager before it closes", async () => {
    const w = await makeWorld();
    expect(() => nameDelegate(w.db, w.controller, w.rep2.id, "Letter QA-7", h(0))).toThrow(/role does not allow/);
    expect(() => nameDelegate(w.db, w.approver, w.approver.id, "Letter QA-7", h(0))).toThrow(/Somebody else/);
    // GEN-06: a delegate signs in the QA Manager's place, so only a person of Quality is named.
    expect(() => nameDelegate(w.db, w.approver, w.rep2.id, "Letter QA-7", h(0))).toThrow(`${w.rep2.name} is not in Quality. A QA delegate is a person of Quality, trained in QAS012.`);
    nameDelegate(w.db, w.approver, w.controller.id, "Letter QA-7 of 14 December 2026: in the QA Manager's absence.", h(0));
    expect(() => nameDelegate(w.db, w.approver, w.controller.id, "Again", h(0))).toThrow(/already a QA delegate/);
    expect(delegatesOf(w.db)).toEqual([expect.objectContaining({ name: "Mona Adel", named_by: "Youssef Kamal", ended_at: null })]);
    const id = enter(w);
    received(w, id);
    fileComplete(w, id);
    checked(w, id);
    // The delegate may be the one who completed the checklist (QAS012, review point 2).
    expect(decidesAs(w.db, w.controller, line(w, id, 3))).toEqual({ delegate: true });
    decide(w, id, "released", 4, w.controller);
    expect(line(w, id, 4).decision).toMatchObject({ delegate: 1, by: "Mona Adel" });
    expect(line(w, id, 4).duties.find((d) => d.key === "manager_review")).toMatchObject({ done: null, part: "approver" });
    expect(() => step(w, id, "manager_review", 5, w.controller)).toThrow(/did not sign the release/);
    intoStock(w.db, w.rep, id, { quantity: "1200", ref: "Stock card 88", at: typed(5) }, h(5));
    expect(getRecord(w.db, id)!.state).toBe("stock");
    step(w, id, "manager_review", 6, w.approver, { detail: "Read on return: in order." });
    expect(getRecord(w.db, id)).toMatchObject({ state: "closed", closed_by: w.approver.id });
    // A role taken away since ends the right as well, whatever the letter says.
    revokeRole(w.db, w.admin, w.controller.id, "document_controller", "Moves to another job.");
    expect(decidesAs(w.db, w.fresh(w.controller), line(w, id, 3))).toEqual({ stop: "A batch is decided by the QA Manager, or by the QA delegate named in writing." });
    grantRole(w.db, w.admin, w.controller.id, "document_controller", "Stays after all.");
    endDelegate(w.db, w.approver, delegatesOf(w.db)[0].id, "The QA Manager is back.", h(7));
    const next = enter(w, { batch: "2612B" });
    received(w, next, 8);
    fileComplete(w, next, 8);
    checked(w, next, 8);
    expect(() => decide(w, next, "released", 9, w.controller)).toThrow(/QA delegate named in writing/);
    expect(() => w.db.prepare("UPDATE br_delegates SET letter = 'x'").run()).toThrow(/stays in sight/);
  });

  it("RL-07 the store moves a released batch into saleable stock, never more than arrived, and the release closes", async () => {
    const w = await makeWorld();
    const pending = enter(w, { batch: "2612Z" });
    expect(() => intoStock(w.db, w.rep, pending, { quantity: "10", ref: "", at: typed(1) }, h(1))).toThrow(/only after its release is signed/);
    expect(() => w.db.prepare("UPDATE br_releases SET stocked_at = ?, stocked_by = ?, stocked_qty = 10 WHERE record_id = ?").run(h(1), w.rep.id, pending)).toThrow(/only after its release is signed/);
    const id = released(w);
    expect(() => intoStock(w.db, w.rep, id, { quantity: "1201", ref: "", at: typed(5) }, h(5))).toThrow(/Only 1,200 packs were received/);
    expect(() => intoStock(w.db, w.rep2, id, { quantity: "10", ref: "", at: typed(5) }, h(5))).toThrow(/not in your list/);
    intoStock(w.db, w.rep, id, { quantity: "1196", ref: "Stock card 88", at: typed(5) }, h(5));
    const r = getRecord(w.db, id)!;
    expect(r).toMatchObject({ state: "closed", closed_by: w.rep.id });
    expect(r.conclusion).toMatch(/Released by Youssef Kamal on .*1,196 packs in saleable stock/);
    expect(keptUntil(line(w, id, 5))).toBe("2031-12-14");
    expect(() => w.db.prepare("UPDATE br_releases SET stocked_qty = 1 WHERE record_id = ?").run(id)).toThrow(/never/);
  });
});

describe("RL-08 holds of released stock", () => {
  it("RL-08 anybody holds released stock at once; a Quality Approver lifts it, or a non-conformance report takes it", async () => {
    const w = await makeWorld();
    const quarantined = enter(w, { batch: "Q1" });
    expect(() => putHold(w.db, w.rep, quarantined, { reason: "A doubt.", sourceRef: "" }, h(1))).toThrow(/Only a released batch/);
    const id = released(w);
    intoStock(w.db, w.rep, id, { quantity: "1200", ref: "", at: typed(5) }, h(5));
    putHold(w.db, w.rep, id, { reason: "A complaint of broken tablets from this batch.", sourceRef: "CMP-2026-004" }, h(6));
    expect(() => putHold(w.db, w.rep, id, { reason: "Again.", sourceRef: "" }, h(6))).toThrow(/already on hold/);
    // The release is closed, so the hold is put before the Quality Approvers until it is settled.
    const told = (u: User) => todoFor(w.db, u, TODAY).filter((t) => t.key.startsWith("br-hold:")).map((t) => [t.title, t.detail]);
    expect(holdsStanding(w.db).map((x) => x.number)).toEqual([getRecord(w.db, id)!.number]);
    expect(told(w.approver)).toEqual([[`${getRecord(w.db, id)!.number} Satocal 500 mg, batch 2612A`, "On hold since 14 Dec 2026: lift the hold, or report it on a non-conformance report"]]);
    expect(told(w.controller)).toEqual([]);
    expect(() => liftHold(w.db, w.controller, id, "No longer in doubt.", h(7))).toThrow(/role does not allow/);
    expect(() => w.db.prepare("UPDATE br_holds SET lifted_at = ?, lifted_by = ?, lift_reason = 'No longer in doubt.' WHERE record_id = ? AND lifted_at IS NULL").run(h(7), w.controller.id, id)).toThrow(/lifted by a Quality Approver/);
    liftHold(w.db, w.approver, id, "The complaint was not confirmed.", h(7));
    expect(line(w, id, 7).hold).toBeNull();
    expect(told(w.approver)).toEqual([]);
    putHold(w.db, w.rep, id, { reason: "A storage temperature excursion.", sourceRef: "" }, h(8));
    const ncr = report(w, { releaseNumber: getRecord(w.db, id)!.number, failed: "Stored at 31 °C for six hours." }, w.rep, h(9));
    expect(line(w, id, 9).hold).toBeNull();
    expect(holdsStanding(w.db)).toEqual([]);
    // The report took the hold, and the stock stays set apart until that report releases it (RL-08, RL-11).
    expect(line(w, id, 9).setApart).toEqual([getRecord(w.db, ncr)!.number]);
    expect(line(w, id, 9).holds.map((x) => [x.lifted_by, x.ncr])).toEqual([["Youssef Kamal", null], [null, getRecord(w.db, ncr)!.number]]);
    // The record was closed, so what happened to its stock is in the audit trail.
    expect(w.db.prepare("SELECT action FROM audit_events WHERE entity = 'release' ORDER BY seq DESC LIMIT 3").all().map((x) => (x as { action: string }).action)).toEqual(["Released stock put on hold", "Hold lifted", "Released stock put on hold"]);
    expect(() => w.db.prepare("UPDATE br_holds SET lifted_at = ?, lifted_by = ?, lift_reason = 'Fine now.' WHERE record_id = ?").run(h(10), w.approver.id, id)).toThrow(/lifted by a Quality Approver/);
    // Released but not yet in saleable stock: on hold, the store does not move it.
    const waiting = enter(w, { batch: "2612W" }, w.rep, h(10));
    received(w, waiting, 10);
    fileComplete(w, waiting, 10);
    checked(w, waiting, 10);
    decide(w, waiting, "released", 11);
    putHold(w.db, w.rep, waiting, { reason: "The maker reported a labelling error on its line.", sourceRef: "" }, h(11));
    expect(() => intoStock(w.db, w.rep, waiting, { quantity: "1200", ref: "", at: typed(12) }, h(12))).toThrow(/on hold/);
    expect(verifyChain(w.db).ok).toBe(true);
  });
});

describe("RL-09 RL-10 the non-conformance report and its assessment", () => {
  it("RL-09 whoever finds it reports it with the stock it sets apart; a falsified product is locked away", async () => {
    const w = await makeWorld();
    expect(() => report(w, { stock: [] })).toThrow(/list the stock/);
    expect(() => report(w, { stage: "falsified", placed: "quarantine" })).toThrow(/locked away/);
    expect(() => report(w, { releaseNumber: "BR-2026-999" })).toThrow(/release register/);
    expect(() => report(w, { stock: [{ batch: "A", quantity: "1", unit: "packs", expiry: "" }, { batch: "a", quantity: "2", unit: "packs", expiry: "" }] })).toThrow(/listed once/);
    const id = report(w, { number: "NCR-2026-040" });
    expect(getRecord(w.db, id)).toMatchObject({ kind: "nonconformance", number: "NCR-2026-001", state: "assess", opener: "Ahmed Samir", owner: "Mona Adel" });
    expect(nc(w, id).duties.find((d) => d.key === "set_apart")).toMatchObject({ part: "store", due: endOfCairoDay(TODAY) });
    ncDo(w, id, "set_apart", 1, w.rep);
    saveStock(w.db, w.rep, id, null, { batch: "2612B", quantity: "3", unit: "packs", expiry: "11/2028" }, "", h(1));
    const first = nc(w, id, 1).stock[0];
    expect(() => saveStock(w.db, w.rep, id, first.id, { batch: "2612A", quantity: "14", unit: "packs", expiry: "11/2028" }, "", h(1))).toThrow(/reason/);
    saveStock(w.db, w.rep, id, first.id, { batch: "2612A", quantity: "14", unit: "packs", expiry: "11/2028" }, "Recounted.", h(1));
    expect(nc(w, id, 1).stock.map((l) => [l.batch, l.quantity])).toEqual([["2612A", 14], ["2612B", 3]]);
    editReport(w.db, w.controller, id, { ...ncInput(w), title: "Crushed packs, aisle 4" }, "More precise.", h(1));
    expect(seenRecord(w.db, w.rep2, "nonconformance", id)).toBeNull();
    expect(() => w.db.prepare("DELETE FROM nc_lines").run()).toThrow(/never deleted/);
  });

  it("RL-10 a Quality Approver who does not own it assesses it; other affected stock is held at once; then what it says is fixed", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(() => assessReport(w.db, w.controller, id, { risk: "Low.", others: "None.", othersHeld: "no", told: "Store." }, h(1))).toThrow(/role does not allow/);
    assess(w, id, 1, "yes");
    expect(nc(w, id, 1)).toMatchObject({ state: "investigate" });
    expect(nc(w, id, 1).duties.find((d) => d.key === "others_held")).toMatchObject({ due: endOfCairoDay(TODAY), done: null });
    expect(() => assess(w, id, 2)).toThrow(/already assessed/);
    expect(() => editReport(w.db, w.controller, id, ncInput(w), "Too late.", h(2))).toThrow(/never rewritten/);
    expect(() => w.db.prepare("UPDATE nc_reports SET failed = 'Something else.' WHERE record_id = ?").run(id)).toThrow(/never rewritten/);
    ncDo(w, id, "others_held", 2);
    investigated(w, id, 3);
    expect(nc(w, id, 3)).toMatchObject({ state: "decide" });
    expect(() => saveInvestigation(w.db, w.controller, id, { cause: "x y" }, h(4))).toThrow(/locked/);
    expect(() => w.db.prepare("UPDATE nc_reports SET investigation = '{}' WHERE record_id = ?").run(id)).toThrow(/locked once it is finished/);
    // The Quality Approver who owns a report does not assess it, on the screen or in the store.
    const own = report(w, { ownerId: w.approver.id });
    expect(() => assess(w, own, 1)).toThrow(/You own NCR-2026-002/);
    expect(() => w.db.prepare("UPDATE nc_reports SET assessed_at = ?, assessed_by = ? WHERE record_id = ?").run(h(1), w.approver.id, own)).toThrow(/Quality Approver who does not own it/);
  });
});

describe("RL-11 RL-12 the disposition and the close", () => {
  it("RL-11 within thirty days a Quality Approver decides; a release only from quarantine or a return; destruction only through the Authority", async () => {
    const w = await makeWorld();
    const id = report(w);
    assess(w, id);
    expect(() => disposed(w, id, "destroy")).toThrow(/once its investigation is finished/);
    investigated(w, id);
    expect(nc(w, id, 2).duties.find((d) => d.key === "dispose")).toMatchObject({ due: endOfCairoDay("2027-01-13"), part: "approver" });
    expect(() => disposed(w, id, "release")).toThrow(/still under quarantine, or when it is a returned pack/);
    expect(() => w.db.prepare("INSERT INTO nc_dispositions (record_id, no, disposition, reason, at, by_id, recorded_at) VALUES (?, 1, 'release', 'The packs look fine.', ?, ?, ?)").run(id, h(3), w.approver.id, h(3))).toThrow(/released only from quarantine or a return/);
    disposed(w, id, "destroy");
    expect(nc(w, id, 3)).toMatchObject({ state: "disposal" });
    expect(nc(w, id, 3).duties.find((d) => d.key === "done")).toMatchObject({ due: endOfCairoDay("2027-12-14") });
    expect(() => saveStock(w.db, w.rep, id, null, { batch: "Z", quantity: "1", unit: "packs", expiry: "" }, "", h(3))).toThrow(/locked/);
    expect(() => ncDo(w, id, "done", 4)).toThrow(/apply for its destruction/);
    expect(() => w.db.prepare("INSERT INTO nc_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'done', ?, ?, ?, (SELECT MAX(id) FROM qa_journal))").run(id, h(4), w.rep.id, h(4))).toThrow(/destroyed only through the Authority/);
    ncDo(w, id, "applied", 4, w.rep);
    expect(() => ncDo(w, id, "done", 5, w.controller, { document: null })).toThrow(/evidence/);
    expect(() => w.db.prepare("UPDATE nc_dispositions SET reason = 'Other.'").run()).toThrow(/never changed/);
  });

  it("RL-11 a suspected falsified product only goes to the Authority: sale suspended, the Authority told, a declaration made", async () => {
    const w = await makeWorld();
    const id = report(w, { stage: "falsified", placed: "locked", failed: "The hologram is missing and the print is blurred." });
    expect(nc(w, id).duties.filter((d) => ["suspended", "authority"].includes(d.key)).map((d) => d.due)).toEqual([endOfCairoDay(TODAY), endOfCairoDay(TODAY)]);
    expect(() => withdrawReport(w.db, w.approver, id, "A mistake.", h(1))).toThrow(/falsified product goes on/);
    assess(w, id);
    investigated(w, id);
    expect(() => disposed(w, id, "destroy")).toThrow(/goes to the Authority/);
    expect(() => w.db.prepare("INSERT INTO nc_dispositions (record_id, no, disposition, reason, at, by_id, recorded_at) VALUES (?, 1, 'return', 'Send it back.', ?, ?, ?)").run(id, h(3), w.approver.id, h(3))).toThrow(/only goes to the Authority/);
    disposed(w, id, "authority");
    ncDo(w, id, "set_apart", 4, w.rep);
    ncDo(w, id, "done", 4, w.rep);
    // RL-13: the quantities are the same, so nobody reconciles them by hand.
    expect(() => ncDo(w, id, "reconciled", 5, w.approver)).toThrow(/cannot be written/);
    coverOrNot(w, id);
    expect(nc(w, id, 5).state).toBe("disposal");
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'Closed it.' WHERE id = ?").run(h(5), TODAY, w.approver.id, id)).toThrow(/CAPA is settled/);
    ncDo(w, id, "suspended", 5);
    ncDo(w, id, "authority", 5, w.controller);
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'Closed it.' WHERE id = ?").run(h(5), TODAY, w.approver.id, id)).toThrow(/CAPA is settled/);
    ncDo(w, id, "declaration", 6);
    expect(nc(w, id, 6).state).toBe("close");
    closeReport(w.db, w.approver, id, "Reported, declared and kept locked for the Authority.", h(7));
    expect(getRecord(w.db, id)!.state).toBe("closed");
  });

  it("RL-12 it closes when the disposition is carried out with evidence, reconciled, and its CAPA settled; then it is kept", async () => {
    const w = await makeWorld();
    const id = report(w, { stage: "return", placed: "returned" });
    assess(w, id);
    investigated(w, id);
    disposed(w, id, "release");
    expect(() => ncDo(w, id, "reconciled", 4, w.approver)).toThrow(/cannot be written/);
    ncDo(w, id, "set_apart", 4, w.rep);
    ncDo(w, id, "done", 4, w.rep, { quantities: counted(w, id, 1) });
    expect(() => ncDo(w, id, "reconciled", 5, w.controller)).toThrow(/Quality Approver/);
    expect(() => closeReport(w.db, w.approver, id, "Done.", h(5))).toThrow(/Still missing/);
    ncDo(w, id, "reconciled", 5, w.approver);
    expect(nc(w, id, 5).duties.find((d) => d.key === "capa")).toMatchObject({ done: null });
    const capa = openCapa(w.db, w.controller, {
      title: "Returns checked on arrival", details: "Found by a non-conformance report.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "other", sourceRef: getRecord(w.db, id)!.number, foundOn: TODAY, priority: "minor", priorityReason: "One return.", number: "", psmfNote: false, different: true,
    }, TODAY);
    expect(capa).toBeGreaterThan(0);
    expect(nc(w, id, 5).capas).toEqual(["CAPA-2026-001"]);
    expect(() => closeReport(w.db, w.controller, id, "Done.", h(6))).toThrow(/role does not allow/);
    closeReport(w.db, w.approver, id, "Released back to stock after checks; returns are now checked on arrival.", h(6));
    expect(getRecord(w.db, id)!.state).toBe("closed");
    expect(ncKept(nc(w, id, 6))).toBe("2031-12-14");
    expect(() => ncDo(w, id, "set_apart", 7)).toThrow(/closed, so it is never changed/);
  });

  it("RL-12 a CAPA already open covers it, or a Quality Approver says none is needed, with the reason", async () => {
    const w = await makeWorld();
    const id = report(w);
    assess(w, id);
    investigated(w, id);
    expect(() => coverByCapa(w.db, w.approver, id, "CAPA-2026-009", "Same cause.", h(3))).toThrow(/number of a CAPA/);
    ncDo(w, id, "no_capa", 3, w.approver, { detail: "A one-off accident: the pallet was already replaced." });
    expect(nc(w, id, 3).capaSettled).toBe(true);
    expect(() => coverByCapa(w.db, w.approver, id, "CAPA-2026-001", "Same cause.", h(3))).toThrow(/already settled/);
    const no = nc(w, id, 3).events.find((e) => e.kind === "no_capa")!;
    expect(() => ncStrike(w.db, w.controller, id, no.id, "Wrong.", h(4))).toThrow(/role does not allow/);
    ncStrike(w.db, w.approver, id, no.id, "A CAPA is needed after all.", h(4));
    expect(nc(w, id, 4).capaSettled).toBe(false);
  });

  it("RL-11 RL-12 the store itself refuses the owner's disposition, and a close before the reconciliation or the CAPA", async () => {
    const w = await makeWorld();
    grantRole(w.db, w.admin, w.controller.id, "quality_approver", "A second Quality Approver for the test suite.");
    const second = getUser(w.db, w.controller.id)!;
    const own = report(w, { ownerId: w.approver.id });
    assessReport(w.db, second, own, { risk: "None to patients.", others: "None: one pallet.", othersHeld: "no", told: "The store." }, h(1));
    saveInvestigation(w.db, second, own, Object.fromEntries(INVESTIGATION_KEYS.map((k) => [k, `Found: ${k}.`])), h(2));
    finishInvestigation(w.db, second, own, { at: typed(2), document: null }, h(2));
    expect(() => disposed(w, own, "destroy")).toThrow(/You own NCR-2026-001/);
    expect(() => w.db.prepare("INSERT INTO nc_dispositions (record_id, no, disposition, reason, at, by_id, recorded_at) VALUES (?, 1, 'destroy', 'The packs cannot be sold.', ?, ?, ?)").run(own, h(3), w.approver.id, h(3))).toThrow(/Quality Approver who does not own the report/);
    const id = report(w);
    assess(w, id);
    investigated(w, id);
    disposed(w, id, "destroy");
    ncDo(w, id, "set_apart", 4, w.rep);
    ncDo(w, id, "applied", 4, w.rep);
    ncDo(w, id, "done", 5, w.rep, { quantities: counted(w, id, 1) });
    ncDo(w, id, "no_capa", 5, w.approver, { detail: "A one-off accident: the pallet was already replaced." });
    const close = () => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'Closed it.' WHERE id = ?").run(h(6), TODAY, w.approver.id, id);
    // Carried out with evidence and its CAPA settled, but the quantities are not reconciled.
    expect(close).toThrow(/quantities reconcile/);
    ncDo(w, id, "reconciled", 6, w.approver);
    const no = nc(w, id, 6).events.find((e) => e.kind === "no_capa")!;
    ncStrike(w.db, w.approver, id, no.id, "A CAPA is needed after all.", h(6));
    // Reconciled, but its CAPA is no longer settled.
    expect(close).toThrow(/CAPA is settled/);
    ncDo(w, id, "no_capa", 7, w.approver, { detail: "Read again with the store: a one-off accident." });
    closeReport(w.db, w.approver, id, "Destroyed through the Authority and reconciled.", h(7));
    expect(getRecord(w.db, id)!.state).toBe("closed");
  });

  it("RL-12 a report made twice is withdrawn by a Quality Approver before the stock is decided", async () => {
    const w = await makeWorld();
    const id = report(w);
    withdrawReport(w.db, w.approver, id, "Reported twice: see NCR-2026-002.", h(1));
    expect(getRecord(w.db, id)!.state).toBe("withdrawn");
    const other = report(w);
    assess(w, other);
    investigated(w, other);
    disposed(w, other, "destroy");
    expect(() => withdrawReport(w.db, w.approver, other, "Not needed.", h(4))).toThrow(/decided on/);
  });

  it("RL-12 the month's report counts releases, rejections, holds, their times and the reports by source and product; its review is kept", async () => {
    const w = await makeWorld();
    const a = released(w);
    intoStock(w.db, w.rep, a, { quantity: "1200", ref: "", at: typed(5) }, h(5));
    const b = enter(w, { batch: "2612B" });
    received(w, b);
    fileComplete(w, b);
    checked(w, b, 3, { ...all(), coa: { answer: "no", evidence: "CoA", note: "Assay out of its limit." } });
    decide(w, b, "rejected");
    report(w, { maker: "EGPI", foundAt: typed(5) }, w.rep, h(6));
    const m = monthOfReleases(listReleases(w.db, w.controller, { view: "all" }, h(8)), "2026-12");
    expect(m).toMatchObject({ released: ["BR-2026-001"], rejected: ["BR-2026-002"], held: [], open: 0 });
    expect(m.times).toEqual([{ number: "BR-2026-001", days: 0 }, { number: "BR-2026-002", days: 0 }]);
    const n = monthOfReports(listReports(w.db, w.controller, { view: "all" }, h(8)), "2026-12");
    expect(n).toMatchObject({ opened: 2, byStage: { release: 1, storage: 1 }, byProduct: { Satocal: 2 } });
    const second = listReports(w.db, w.controller, { view: "all" }, h(8)).find((r) => r.report.stage === "storage")!;
    expect(repeatsOf(w.db, second)).toEqual(["NCR-2026-001"]);
    expect(() => reviewReport(w.db, w.rep, "Read.", {}, h(9))).toThrow(/role does not allow/);
    reviewReport(w.db, w.controller, "Read with the QA Manager; EGPI's rejection goes to its next audit.", n, h(9));
    expect(lastReview(w.db)).toMatchObject({ on: TODAY, by: "Mona Adel", due: "2027-01-14" });
  });

  it("RL-12 what waits on a person is in their To Do", async () => {
    const w = await makeWorld();
    const id = enter(w);
    expect(todoFor(w.db, w.rep, TODAY).some((t) => t.title.startsWith("BR-2026-001"))).toBe(true);
    received(w, id);
    fileComplete(w, id);
    checked(w, id);
    expect(todoFor(w.db, w.approver, TODAY).some((t) => t.title.startsWith("BR-2026-001"))).toBe(true);
    const ncr = report(w);
    expect(todoFor(w.db, w.approver, TODAY).some((t) => t.title.startsWith(getRecord(w.db, ncr)!.number))).toBe(true);
  });
});

describe("RL step 14 to 15", () => {
  it("RL-01 schema 15 added the release and non-conformance tables, and the store still holds them", async () => {
    const w = await makeWorld();
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(15);
    expect(MIGRATIONS[15]).toContain("CREATE TABLE br_releases");
    expect(SCHEMA).toContain("CREATE TABLE br_releases");
    const tables = (w.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND (name GLOB 'br_*' OR name GLOB 'nc_*') ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(["br_decisions", "br_delegates", "br_events", "br_holds", "br_releases", "nc_carried", "nc_dispositions", "nc_events", "nc_lines", "nc_reports"]);
  });
});

/** A falsified product needs no CAPA of its own when the investigation found nothing Sato can act on. */
function coverOrNot(w: World, id: number) {
  ncDo(w, id, "no_capa", 5, w.approver, { detail: "The product never came through Sato's supply chain." });
}

describe("RL-08 RL-11 what the audit of 18 December 2026 found", () => {
  const tried = (w: World, run: () => void): string | null => {
    w.db.exec("SAVEPOINT tried");
    try {
      run();
      return null;
    } catch (e) {
      return (e as Error).message;
    } finally {
      w.db.exec("ROLLBACK TO tried; RELEASE tried");
    }
  };
  const stockInStore = (w: World, id: number, hours: number) => w.db.prepare("UPDATE br_releases SET stocked_at = ?, stocked_by = ?, stocked_qty = 1200, stock_ref = 'Stock card 88' WHERE record_id = ?").run(h(hours), w.rep.id, id);

  it("RL-08 RL-11 stock a non-conformance report took on hold stays out of saleable stock while the report keeps it apart (A3)", async () => {
    const w = await makeWorld();
    const id = released(w);
    putHold(w.db, w.rep, id, { reason: "A storage temperature excursion.", sourceRef: "" }, h(5));
    const ncr = report(w, { releaseNumber: getRecord(w.db, id)!.number, failed: "Stored at 31 °C for six hours." }, w.rep, h(6));
    const number = getRecord(w.db, ncr)!.number;
    expect(line(w, id, 6)).toMatchObject({ hold: null, setApart: [number] });
    expect(() => intoStock(w.db, w.rep, id, { quantity: "1200", ref: "", at: typed(7) }, h(7))).toThrow(`${number} has this stock set apart`);
    expect(tried(w, () => stockInStore(w, id, 7))).toMatch(/non-conformance report has this stock set apart/);
    // Withdrawn, the report no longer keeps it out.
    withdrawReport(w.db, w.approver, ncr, "Raised on the wrong batch.", h(8));
    expect(line(w, id, 8).setApart).toEqual([]);
    intoStock(w.db, w.rep, id, { quantity: "1200", ref: "Stock card 88", at: typed(9) }, h(9));
  });

  it("RL-05 RL-11 a batch the QA Manager rejected is never released through its non-conformance report (A4)", async () => {
    const w = await makeWorld();
    const id = enter(w);
    received(w, id);
    fileComplete(w, id);
    checked(w, id, 3, { ...all(), coa: { answer: "no", evidence: "CoA 2612A", note: "Dissolution 71% against a limit of 75%." } });
    decide(w, id, "rejected", 4, w.approver, { reason: "Dissolution is out of its limit." });
    const ncr = line(w, id, 4).reports[0].id;
    assess(w, ncr, 5);
    investigated(w, ncr, 6);
    expect(() => disposed(w, ncr, "release", 7)).toThrow(/rejected BR-2026-001, so this report never releases its stock/);
    expect(tried(w, () => w.db.prepare("INSERT INTO nc_dispositions (record_id, no, disposition, reason, at, by_id, recorded_at) VALUES (?, 1, 'release', 'It is fine after all.', ?, ?, ?)").run(ncr, h(7), w.approver.id, h(7)))).toMatch(/rejected this batch, so its report never releases it/);
    disposed(w, ncr, "destroy", 7);
  });
});
