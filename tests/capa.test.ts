import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import {
  approvePlan, cancelCapa, capaOf, closeCapa, editCapa, listCapas, openCapa, planMissing, plansOf, recordCheck, returnPlan, savePlan, setPsmfNote, similarCapas, submitPlan, type CapaInput, type PlanInput,
} from "../src/lib/capa.ts";
import { loadStart } from "../src/lib/issue-setup.ts";
import { journalOfIssue } from "../src/lib/issue-manager.ts";
import { raiseIssue } from "../src/lib/issue-workflow.ts";
import { issueTypes } from "../src/lib/issue-setup.ts";
import {
  actionsOfRecord, answerExtension, askExtension, changeOwner, evidenceOf, extensionsOf, getRecord, journalOfRecord, openEvidence, passAction, quarterEnd, recordsOfIssue, reportAction, saveAction, seenRecord, verifyAction, withdrawAction, writeNote,
  type ActionInput, type RecordView,
} from "../src/lib/quality-record.ts";
import { exportReport, reportsFor, runReport } from "../src/lib/reports.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addDays, addMonths } from "../src/lib/time.ts";
import { allWorkOf, todoFor } from "../src/lib/todo.ts";
import { actorOf, disableUser, grantRole, type User } from "../src/lib/users.ts";
import { beforeSchema9, makeWorld, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

const WHY = "Asked for by Quality.";

function capa(w: World, over: Partial<CapaInput> = {}, by: User = w.controller, today = TODAY) {
  return openCapa(w.db, by, {
    title: "Cold samples stored above 8 degrees", details: "The sample fridge read 11 degrees for nine hours.", touches: "Insulin samples, batch 2611", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
    source: "internal_audit", sourceRef: "Audit report 4 of 2026", foundOn: today, priority: "major", priorityReason: "Product quality may be touched.", number: "", psmfNote: false, different: false, ...over,
  }, today);
}

const plan = (w: World, over: Partial<PlanInput> = {}): PlanInput => ({
  method: "Five whys with the team", evidence: "Temperature log, 12 December", cause: "Nobody is named to read the alarm at night.", category: "procedure", whyPossible: "", elsewhere: "no", elsewhereWhere: "", pv: false, registration: false, maker: false,
  measure: "Readings above 8 degrees in the log", effectiveWhen: "None in three months", checkerId: w.reviewer.id, ...over,
});
const action = (w: World, over: Partial<ActionInput> = {}): ActionInput => ({
  kind: "corrective", text: "Name the person on call for the alarm", proof: "The signed rota", changeRef: "", ownerId: w.rep.id, dueOn: addDays(TODAY, 20), ...over,
});

/** A CAPA whose plan is approved, with one corrective action given to Ahmed Samir. */
function approved(w: World, over: Partial<CapaInput> = {}, priority = "major") {
  const id = capa(w, over);
  savePlan(w.db, w.dm, id, plan(w));
  const a = saveAction(w.db, w.dm, "capa", id, null, action(w));
  submitPlan(w.db, w.dm, id, TODAY);
  approvePlan(w.db, w.approver, id, { priority, priorityReason: "Product quality may be touched.", consulted: "", longReason: "" }, TODAY);
  return { id, a };
}

const proof = (w: World, name = "Signed rota") => ({ title: name, sha256: storePdf(w, `${name} ${Math.random()}`) });
function finish(w: World, actionId: number, by: User, today = TODAY) {
  reportAction(w.db, by, actionId, { report: "The rota is signed and on the wall.", document: proof(w) }, today);
  verifyAction(w.db, w.controller, actionId, true, "", today);
}
const state = (w: World, id: number) => getRecord(w.db, id)!.state;

describe("CA-01 opening a CAPA", () => {
  it("CA-01 Quality opens it from its source; it takes the next number of the year and its plan is due 30 days from the day found", async () => {
    const w = await makeWorld();
    const id = capa(w, { foundOn: "2026-12-10" });
    expect(getRecord(w.db, id)).toMatchObject({ number: "CAPA-2026-001", state: "plan", owner: "Laila Mansour", opener: "Mona Adel", department_name: "Sales" });
    expect(plansOf(w.db, id)).toEqual([expect.objectContaining({ rev: 1, due_on: "2027-01-09" })]);
    expect(journalOfRecord(w.db, id).map((e) => [e.no, e.comment, e.by_name, e.state])).toEqual([[1, "CAPA opened", "Mona Adel", "Plan being written"]]);
    expect(getRecord(w.db, capa(w, { title: "Wrong leaflet in a carton", touches: "" }))!.number).toBe("CAPA-2026-002");
    expect(getRecord(w.db, capa(w, { title: "Visitor book without names", touches: "" }, w.controller, "2027-01-03"))!.number).toBe("CAPA-2027-001");
    expect(() => capa(w, { different: true }, w.rep)).toThrow(/role does not allow/);
    expect(() => capa(w, { different: true, foundOn: "2026-12-15" })).toThrow(/the day the problem was found/);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("CA-01 a deviation keeps its own number, a paper number is kept, and no number is ever used twice", async () => {
    const w = await makeWorld();
    const dev = capa(w, { source: "deviation", sourceRef: "dev-2026-004" });
    expect(getRecord(w.db, dev)!.number).toBe("DEV-2026-004");
    const paper = capa(w, { title: "Label printed without a batch", touches: "", number: "CAPA-2026-007" });
    expect(getRecord(w.db, paper)!.number).toBe("CAPA-2026-007");
    // A paper number is kept, and never pushes up the numbers AEGIS gives.
    expect(getRecord(w.db, capa(w, { title: "Visitor book without names", touches: "" }))!.number).toBe("CAPA-2026-001");
    expect(() => capa(w, { title: "Another thing entirely", touches: "", number: "CAPA-2026-007" })).toThrow(/never used twice/);
    for (const number of ["CAPA 7", "CC-2026-007"]) expect(() => capa(w, { title: "Another thing entirely", touches: "", number }), number).toThrow(/A number is written like/);
    expect(() => capa(w, { title: "Another thing entirely", touches: "", department: "XX" })).toThrow(/choose the department/);
    cancelCapa(w.db, w.approver, paper, "Opened twice by mistake.", TODAY);
    expect(() => capa(w, { title: "Another thing entirely", touches: "", number: "capa-2026-007" })).toThrow(/never used twice/);
    expect(() => w.db.prepare("UPDATE qa_records SET number = 'CAPA-2026-099' WHERE id = ?").run(dev)).toThrow(/never change/);
    expect(() => w.db.prepare("DELETE FROM qa_records WHERE id = ?").run(dev)).toThrow(/never deleted/);
  });

  it("CA-01 a paper number never pushes up the numbers AEGIS gives, and a number already taken is skipped", async () => {
    const w = await makeWorld();
    const titles = ["Label printed without a batch", "Wrong leaflet in a carton", "Visitor book without names", "Fridge log left blank", "Pallet stored on the floor"];
    const open = (i: number, number = "") => getRecord(w.db, capa(w, { title: titles[i], touches: "", number, different: true }))!.number;
    expect([open(0), open(1, "CAPA-2026-002"), open(2), open(3, "CAPA-2026-750"), open(4)]).toEqual(["CAPA-2026-001", "CAPA-2026-002", "CAPA-2026-003", "CAPA-2026-750", "CAPA-2026-004"]);
  });

  it("CA-01 a CAPA opened for an issue is named in the journal of that issue, and the issue lists it", async () => {
    const w = await makeWorld();
    loadStart(w.db, w.approver, w.controller.id);
    const type = issueTypes(w.db).find((t) => t.name === "Quality problem")!;
    const fields = Object.fromEntries((w.db.prepare("SELECT id, kind FROM im_fields WHERE type_id = ?").all(type.id) as { id: number; kind: string }[]).map((f) => [f.id, f.kind === "date" ? TODAY : ""]));
    const issue = raiseIssue(w.db, w.rep, { typeId: type.id, subject: "Sample fridge left open", details: "Found open at 08:30.", companyId: null, contactId: null, severityId: null, categoryId: null, productId: null, values: fields }, TODAY);
    const id = capa(w, { issueId: issue });
    expect(journalOfIssue(w.db, issue)[0].comment).toBe("CAPA-2026-001 opened for this issue");
    expect(recordsOfIssue(w.db, w.controller, issue).map((r) => r.id)).toEqual([id]);
    expect(recordsOfIssue(w.db, w.rep, issue)).toEqual([]);
    expect(() => capa(w, { issueId: 999, different: true })).toThrow(/not in your Issue Manager/);
  });

  it("CA-01 what it was opened for is corrected with a reason, until its plan is approved", async () => {
    const w = await makeWorld();
    const id = capa(w);
    const input = { title: "Cold samples stored too warm", details: "The fridge read 11 degrees for ten hours.", touches: "", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "trend", sourceRef: "Quarter 4", foundOn: "2026-12-01", priority: "minor", priorityReason: "The samples were thrown away.", number: "", psmfNote: false, different: false };
    expect(() => editCapa(w.db, w.controller, id, input, "no", TODAY)).toThrow(/reason/);
    editCapa(w.db, w.controller, id, input, "The log was read again.", TODAY);
    expect(getRecord(w.db, id)).toMatchObject({ title: "Cold samples stored too warm" });
    expect(plansOf(w.db, id)[0].due_on).toBe("2026-12-31");
    const other = approved(w, { different: true });
    expect(() => editCapa(w.db, w.controller, other.id, input, WHY, TODAY)).toThrow(/cannot be done now/);
    expect(() => w.db.prepare("UPDATE qa_records SET details = 'Nothing happened at all.' WHERE id = ?").run(other.id)).toThrow(/never rewritten/);
    expect(() => w.db.prepare("UPDATE ca_capas SET priority = 'minor' WHERE record_id = ?").run(other.id)).toThrow(/never rewritten/);
  });
});

describe("CA-02 the same problem twice", () => {
  it("CA-02 a CAPA that looks like one in the log is refused until the person says it is a different problem", async () => {
    const w = await makeWorld();
    const first = capa(w);
    expect(() => capa(w, { title: "Samples kept in a cold room above 8 degrees" })).toThrow(/looks like CAPA-2026-001, Cold samples stored above 8 degrees/);
    const second = capa(w, { title: "Samples kept in a cold room above 8 degrees", different: true });
    expect(journalOfRecord(w.db, second)[0].detail).toContain("a different problem from CAPA-2026-001");
    // Named by its number, it was shown to them; another number says nothing about it.
    expect(() => capa(w, { title: "Samples kept in a cold room above 8 degrees again", different: ["CAPA-2026-002"] })).toThrow(/^This looks like CAPA-2026-001, Cold samples stored above 8 degrees\. Open/);
    const third = capa(w, { title: "Samples kept in a cold room above 8 degrees again", different: ["CAPA-2026-002", "CAPA-2026-001"] });
    expect(journalOfRecord(w.db, third)[0].detail).toContain("Opened as a different problem from CAPA-2026-002, CAPA-2026-001.");
    cancelCapa(w.db, w.approver, third, "Opened twice by mistake.", TODAY);
    expect(similarCapas(w.db, { title: "Wrong leaflet in a carton", touches: "", issueId: null }, TODAY)).toEqual([]);
    cancelCapa(w.db, w.approver, first, "Opened twice by mistake.", TODAY);
    expect(similarCapas(w.db, { title: "Cold samples above 8 degrees", touches: "", issueId: null }, TODAY).map((s) => s.id)).toEqual([second]);
  });

  it("CA-02 one closed in the last year is named too, because the problem may have come back", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    finish(w, a, w.rep);
    const checked = addMonths(TODAY, 3);
    recordCheck(w.db, w.reviewer, id, { effective: true, result: "No reading above 8 degrees.", document: null }, checked);
    closeCapa(w.db, w.approver, id, "The alarm is answered every night.", checked);
    const look = (today: string) => similarCapas(w.db, { title: "Cold samples above 8 degrees", touches: "", issueId: null }, today).length;
    expect(look(addMonths(checked, 12))).toBe(1);
    expect(look(addDays(addMonths(checked, 12), 1))).toBe(0);
  });
});

describe("CA-03 the plan", () => {
  it("CA-03 a plan is sent only when it holds everything QAS007 asks for", async () => {
    const w = await makeWorld();
    const id = capa(w);
    expect(() => savePlan(w.db, w.rep, id, plan(w))).toThrow(/not in your list/);
    expect(() => submitPlan(w.db, w.dm, id, TODAY)).toThrow(/still needs/);
    savePlan(w.db, w.dm, id, plan(w, { method: "", evidence: "", category: "people", elsewhere: "yes", measure: "" }));
    saveAction(w.db, w.dm, "capa", id, null, action(w, { kind: "correction" }));
    expect(planMissing(w.db, id)).toEqual([
      "How the cause was found, such as five whys or a cause-and-effect diagram", "The evidence behind the cause", "Why the error was possible: \"human error\" alone is not a root cause", "Where else it could act",
      "A preventive action for each place it could act", "At least one corrective or preventive action. A correction alone is not a CAPA", "What will be measured to show that it worked",
    ]);
    savePlan(w.db, w.dm, id, plan(w, { category: "people", whyPossible: "The rota has no name on it.", elsewhere: "yes", elsewhereWhere: "The store in Alexandria" }));
    saveAction(w.db, w.dm, "capa", id, null, action(w, { kind: "preventive", text: "Do the same in Alexandria" }));
    expect(planMissing(w.db, id)).toEqual([]);
    submitPlan(w.db, w.dm, id, TODAY);
    expect(state(w, id)).toBe("approval");
    expect(() => savePlan(w.db, w.dm, id, plan(w))).toThrow(/cannot be done now/);
  });

  it("CA-03 the person who will check it reads the plan, and neither writes it nor sends it", async () => {
    const w = await makeWorld();
    const id = capa(w);
    savePlan(w.db, w.dm, id, plan(w, { checkerId: w.author.id }));
    saveAction(w.db, w.dm, "capa", id, null, action(w));
    expect(seenRecord(w.db, w.author, "capa", id)).not.toBeNull();
    expect(() => savePlan(w.db, w.author, id, plan(w, { cause: "Somebody else was careless." }))).toThrow(/writes the plan/);
    expect(() => submitPlan(w.db, w.author, id, TODAY)).toThrow(/sends the plan/);
    expect(plansOf(w.db, id)[0].cause).toBe("Nobody is named to read the alarm at night.");
    expect(state(w, id)).toBe("plan");
  });

  it("CA-03 a minor one needs no structured method, and nobody checks their own action", async () => {
    const w = await makeWorld();
    const id = capa(w, { priority: "minor" });
    savePlan(w.db, w.dm, id, plan(w, { method: "", evidence: "", checkerId: w.rep.id }));
    const a = saveAction(w.db, w.dm, "capa", id, null, action(w));
    expect(planMissing(w.db, id)).toEqual(["Another person to check it: Ahmed Samir does one of its actions"]);
    saveAction(w.db, w.dm, "capa", id, a, action(w, { ownerId: w.rep2.id }));
    expect(planMissing(w.db, id)).toEqual([]);
    disableUser(w.db, actorOf(w.admin), w.rep2.id, null, "The person left the company.");
    expect(planMissing(w.db, id)).toEqual(["Another owner for C1: Rania Fathy has left"]);
  });
});

describe("CA-04 the approval", () => {
  it("CA-04 a Quality Approver who does not own it approves the plan, and the database refuses anyone else", async () => {
    const w = await makeWorld();
    const id = capa(w, { ownerId: w.approver.id });
    savePlan(w.db, w.approver, id, plan(w));
    saveAction(w.db, w.approver, "capa", id, null, action(w));
    submitPlan(w.db, w.approver, id, TODAY);
    const yes = { priority: "major", priorityReason: "Product quality may be touched.", consulted: "", longReason: "" };
    expect(() => approvePlan(w.db, w.approver, id, yes, TODAY)).toThrow(/You own CAPA-2026-001/);
    expect(() => approvePlan(w.db, w.controller, id, yes, TODAY)).toThrow(/role does not allow/);
    const force = w.db.prepare("UPDATE ca_plans SET approved_on = ?, approved_by = ? WHERE record_id = ?");
    expect(() => force.run(TODAY, w.approver.id, id)).toThrow(/does not own it/);
    expect(() => force.run(TODAY, w.controller.id, id)).toThrow(/Quality Approver/);
    grantRole(w.db, w.admin, w.dm.id, "quality_approver", WHY);
    approvePlan(w.db, w.fresh(w.dm), id, yes, TODAY);
    expect(state(w, id)).toBe("doing");
    expect(actionsOfRecord(w.db, id).map((a) => a.status)).toEqual(["open"]);
  });

  it("CA-04 AC-08 whoever wrote the plan never approves it, on the screen or in the store (C1)", async () => {
    const w = await makeWorld();
    const id = capa(w);
    // Quality writes the plan for its owner, so Quality's writer is not the one who approves it.
    savePlan(w.db, w.approver, id, plan(w));
    saveAction(w.db, w.dm, "capa", id, null, action(w));
    submitPlan(w.db, w.dm, id, TODAY);
    const yes = { priority: "major", priorityReason: "Product quality may be touched.", consulted: "", longReason: "" };
    expect(() => approvePlan(w.db, w.approver, id, yes, TODAY)).toThrow(/You wrote the plan of CAPA-2026-001/);
    expect(() => w.db.prepare("UPDATE ca_plans SET approved_on = ?, approved_by = ? WHERE record_id = ?").run(TODAY, w.approver.id, id)).toThrow(/never owned the CAPA or wrote its plan/);
    grantRole(w.db, w.admin, w.reviewer.id, "quality_approver", WHY);
    approvePlan(w.db, w.fresh(w.reviewer), id, yes, TODAY);
    expect(state(w, id)).toBe("doing");
  });

  it("CA-04 AC-08 the owner of a CAPA, or whoever wrote its plan, never sends the plan back either", async () => {
    const w = await makeWorld();
    const own = capa(w, { ownerId: w.approver.id });
    savePlan(w.db, w.approver, own, plan(w));
    saveAction(w.db, w.approver, "capa", own, null, action(w));
    submitPlan(w.db, w.approver, own, TODAY);
    expect(() => returnPlan(w.db, w.approver, own, "I want to change it.")).toThrow(/You own CAPA-2026-001. Another Quality Approver sends its plan back/);
    const written = capa(w, { title: "Wrong leaflet in a carton", touches: "", different: true });
    savePlan(w.db, w.approver, written, plan(w));
    saveAction(w.db, w.dm, "capa", written, null, action(w));
    submitPlan(w.db, w.dm, written, TODAY);
    expect(() => returnPlan(w.db, w.approver, written, "I want to change it.")).toThrow(/You wrote the plan of CAPA-2026-002/);
    expect([state(w, own), state(w, written)]).toEqual(["approval", "approval"]);
    grantRole(w.db, w.admin, w.reviewer.id, "quality_approver", WHY);
    returnPlan(w.db, w.fresh(w.reviewer), written, "Ask the manufacturer first.");
    expect(state(w, written)).toBe("plan");
  });

  it("CA-04 the priority sets how long an action may take: 30, 90 or 180 days, and longer only with a written reason", async () => {
    const w = await makeWorld();
    for (const [priority, days, title] of [["critical", 30, "Label without a batch"], ["major", 90, "Visitor book empty"], ["minor", 180, "Badge printer broken"]] as const) {
      const id = capa(w, { title, touches: "", priority });
      savePlan(w.db, w.dm, id, plan(w));
      saveAction(w.db, w.dm, "capa", id, null, action(w, { dueOn: addDays(TODAY, days + 1) }));
      submitPlan(w.db, w.dm, id, TODAY);
      const input = { priority, priorityReason: "By how severe it is.", consulted: "", longReason: "" };
      expect(() => approvePlan(w.db, w.approver, id, input, TODAY)).toThrow(new RegExp(`C1: a ${priority} action is due by`));
      approvePlan(w.db, w.approver, id, { ...input, longReason: "The supplier needs it." }, TODAY);
      expect(state(w, id)).toBe("doing");
    }
  });

  it("CA-04 a plan that touches pharmacovigilance, the registration or a manufacturer names who was consulted", async () => {
    const w = await makeWorld();
    const id = capa(w);
    savePlan(w.db, w.dm, id, plan(w, { pv: true, maker: true }));
    saveAction(w.db, w.dm, "capa", id, null, action(w));
    submitPlan(w.db, w.dm, id, TODAY);
    const input = { priority: "major", priorityReason: "Safety data is touched.", consulted: "", longReason: "" };
    expect(() => approvePlan(w.db, w.approver, id, input, TODAY)).toThrow(/the QPPV and the Toll Manufacturing Manager/);
    returnPlan(w.db, w.approver, id, "Ask the manufacturer first.");
    expect(state(w, id)).toBe("plan");
    submitPlan(w.db, w.dm, id, TODAY);
    approvePlan(w.db, w.approver, id, { ...input, consulted: "The QPPV agreed on 14 December." }, TODAY);
    expect(plansOf(w.db, id)[0]).toMatchObject({ consulted: "The QPPV agreed on 14 December.", approver: "Youssef Kamal" });
  });

  it("CA-04 a priority raised at the approval asks for what the higher priority needs", async () => {
    const w = await makeWorld();
    const id = capa(w, { priority: "minor" });
    savePlan(w.db, w.dm, id, plan(w, { method: "", evidence: "" }));
    saveAction(w.db, w.dm, "capa", id, null, action(w));
    submitPlan(w.db, w.dm, id, TODAY);
    expect(() => approvePlan(w.db, w.approver, id, { priority: "critical", priorityReason: "A patient may be harmed.", consulted: "", longReason: "" }, TODAY)).toThrow(/How the cause was found/);
    expect(capaOf(w.db, id).priority).toBe("minor");
  });

  it("CA-04 an approved plan and its actions are never rewritten; only a Quality Approver adds or withdraws one, with a reason", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    expect(() => w.db.prepare("UPDATE ca_plans SET cause = 'Something else.' WHERE record_id = ?").run(id)).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE qa_actions SET text = 'Something else.' WHERE id = ?").run(a)).toThrow(/never rewritten/);
    expect(() => w.db.prepare("UPDATE qa_actions SET status = 'draft' WHERE id = ?").run(a)).toThrow(/never rewritten/);
    expect(() => saveAction(w.db, w.approver, "capa", id, a, action(w), WHY)).toThrow(/never rewritten/);
    expect(() => saveAction(w.db, w.dm, "capa", id, null, action(w), WHY)).toThrow(/only a Quality Approver/);
    expect(() => withdrawAction(w.db, w.approver, a, WHY, TODAY)).toThrow(/keeps at least one/);
    const b = saveAction(w.db, w.approver, "capa", id, null, action(w, { text: "Buy a fridge with two alarms" }), WHY);
    expect(() => withdrawAction(w.db, w.controller, a, WHY, TODAY)).toThrow(/only a Quality Approver/);
    withdrawAction(w.db, w.approver, a, "The new fridge replaces it.", TODAY);
    expect(actionsOfRecord(w.db, id).map((x) => [x.no, x.status])).toEqual([[1, "withdrawn"], [2, "open"]]);
    expect(b).not.toBe(a);
  });
});

describe("CA-05 the actions", () => {
  it("CA-05 its owner reports it done with evidence, and someone in Quality who does not own it verifies it", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    expect(() => reportAction(w.db, w.rep, a, { report: "It is done now.", document: null }, TODAY)).toThrow(/attach the evidence: The signed rota/);
    expect(() => reportAction(w.db, w.dm, a, { report: "It is done now.", document: proof(w) }, TODAY)).toThrow(/Only the owner/);
    expect(() => verifyAction(w.db, w.controller, a, true, "", TODAY)).toThrow(/not reported/);
    reportAction(w.db, w.rep, a, { report: "The rota is signed.", document: proof(w) }, TODAY);
    expect(() => verifyAction(w.db, w.dm, a, true, "", TODAY)).toThrow(/role does not allow/);
    verifyAction(w.db, w.controller, a, false, "The rota has no date on it.", TODAY);
    expect(actionsOfRecord(w.db, id)[0]).toMatchObject({ status: "open", note: "The rota has no date on it.", reported_on: null });
    reportAction(w.db, w.rep, a, { report: "Signed and dated.", document: proof(w) }, TODAY);
    verifyAction(w.db, w.controller, a, true, "Read and agreed.", TODAY);
    expect(actionsOfRecord(w.db, id)[0]).toMatchObject({ status: "verified", verifier: "Mona Adel", evidence: 2 });
    expect(() => w.db.prepare("UPDATE qa_actions SET note = 'x' WHERE id = ?").run(a)).toThrow(/never rewritten/);
  });

  it("CA-05 the database refuses an action verified without evidence, or by its own owner", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    const b = saveAction(w.db, w.approver, "capa", id, null, action(w, { ownerId: w.controller.id }), WHY);
    w.db.prepare("UPDATE qa_actions SET status = 'reported', reported_on = ? WHERE id = ?").run(TODAY, a);
    const force = w.db.prepare("UPDATE qa_actions SET status = 'verified', verified_on = ?, verified_by = ? WHERE id = ?");
    expect(() => force.run(TODAY, w.controller.id, a)).toThrow(/someone else has verified its evidence/);
    reportAction(w.db, w.controller, b, { report: "Done by Quality.", document: proof(w) }, TODAY);
    expect(() => force.run(TODAY, w.controller.id, b)).toThrow(/someone else has verified its evidence/);
    expect(() => verifyAction(w.db, w.controller, b, true, "", TODAY)).toThrow(/their own action/);
    const file = evidenceOf(w.db, id)[0];
    expect(() => w.db.prepare("UPDATE qa_documents SET title = 'x y' WHERE id = ?").run(file.id)).toThrow(/never changed/);
    expect(openEvidence(w.db, w.rep2, file.id)).toBeNull();
    expect(openEvidence(w.db, w.rep, file.id)).toMatchObject({ mime: "application/pdf" });
  });

  it("CA-05 more time is asked for before the due date, and only a Quality Approver grants it", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    const due = addDays(TODAY, 20);
    expect(() => askExtension(w.db, w.rep, a, addDays(due, 10), "The printer is broken.", addDays(due, 1))).toThrow(/this action is overdue/);
    expect(() => w.db.prepare("UPDATE qa_actions SET due_on = ? WHERE id = ?").run(addDays(due, 10), a)).toThrow(/only by an extension/);
    askExtension(w.db, w.rep, a, addDays(due, 10), "The printer is broken.", due);
    expect(() => askExtension(w.db, w.rep, a, addDays(due, 12), "The printer is broken.", due)).toThrow(/already asked/);
    expect(() => answerExtension(w.db, w.controller, a, true, WHY, false, due)).toThrow(/role does not allow/);
    answerExtension(w.db, w.approver, a, true, "The printer is being repaired.", false, due);
    expect(actionsOfRecord(w.db, id)[0]).toMatchObject({ due_on: addDays(due, 10), first_due_on: due, granted: 1, asked_id: null });
    askExtension(w.db, w.rep, a, addDays(due, 20), "The part has not come.", due);
    expect(() => answerExtension(w.db, w.approver, a, true, "The part is ordered.", false, due)).toThrow(/Tell the Chief Executive Officer first/);
    answerExtension(w.db, w.approver, a, true, "The part is ordered.", true, due);
    askExtension(w.db, w.rep, a, addDays(due, 30), "The part has not come.", due);
    answerExtension(w.db, w.approver, a, false, "Print it elsewhere.", false, due);
    expect(extensionsOf(w.db, id).map((e) => e.granted)).toEqual([1, 1, 0]);
    expect(actionsOfRecord(w.db, id)[0].due_on).toBe(addDays(due, 20));
  });

  it("CA-05 the database refuses an extension answered by the one who asked or by anyone but a Quality Approver, and never changes an answer", async () => {
    const w = await makeWorld();
    const { id } = approved(w);
    const own = saveAction(w.db, w.approver, "capa", id, null, action(w, { ownerId: w.approver.id }), WHY);
    const due = addDays(TODAY, 20);
    askExtension(w.db, w.approver, own, addDays(due, 10), "The printer is broken.", TODAY);
    const [asked] = extensionsOf(w.db, id);
    const force = w.db.prepare("UPDATE qa_extensions SET granted = 1, decided_by = ?, decided_on = ?, answer = 'Agreed.' WHERE id = ?");
    expect(() => force.run(w.approver.id, TODAY, asked.id)).toThrow(/who did not ask for it/);
    expect(() => force.run(w.controller.id, TODAY, asked.id)).toThrow(/answered by a Quality Approver/);
    grantRole(w.db, w.admin, w.reviewer.id, "quality_approver", WHY);
    answerExtension(w.db, w.fresh(w.reviewer), own, false, "Print it elsewhere.", false, TODAY);
    expect(() => force.run(w.reviewer.id, TODAY, asked.id)).toThrow(/answered extension is never changed/);
  });

  it("CA-05 an action is written only with a kind, a day and a change that exist, by whoever may write it", async () => {
    const w = await makeWorld();
    const id = capa(w);
    const write = (over: Partial<ActionInput>, by: User = w.dm) => () => saveAction(w.db, by, "capa", id, null, action(w, over));
    savePlan(w.db, w.dm, id, plan(w, { checkerId: w.author.id }));
    expect(write({}, w.author)).toThrow(/writes its actions/);
    expect(write({ kind: "before" })).toThrow(/choose the kind of action/);
    expect(write({ dueOn: "soon" })).toThrow(/the day it is due/);
    expect(write({ dueOn: addDays(TODAY, -1) })).toThrow(/cannot be due before 14 Dec 2026/);
    expect(write({ changeRef: "CC-2026-044" })).toThrow(/not in the Change Log/);
    const draft = write({ changeRef: "QAS001-F01" })();
    expect(() => withdrawAction(w.db, w.author, draft, WHY, TODAY)).toThrow(/withdraws an action/);
    expect(() => passAction(w.db, w.dm, draft, w.rep.id, WHY)).toThrow(/Nothing was changed/);
    expect(() => passAction(w.db, w.author, draft, w.rep2.id, WHY)).toThrow(/gives an action to another person/);
    expect(() => passAction(w.db, w.dm, 999, w.rep2.id, WHY)).toThrow(/That action is not in your list/);
    expect(() => changeOwner(w.db, w.controller, "capa", id, w.dm.id, WHY)).toThrow(/Nothing was changed/);
  });

  it("CA-05 what was reported, verified or withdrawn is not done twice", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    const report = { report: "The rota is signed.", document: proof(w) };
    expect(() => withdrawAction(w.db, w.approver, a, WHY, TODAY)).toThrow(/keeps at least one corrective/);
    const b = saveAction(w.db, w.approver, "capa", id, null, action(w, { text: "Train the night team" }), WHY);
    expect(() => saveAction(w.db, w.approver, "capa", id, b, action(w), WHY)).toThrow(/approved action is never rewritten/);
    withdrawAction(w.db, w.approver, b, "The rota is enough.", TODAY);
    expect(() => withdrawAction(w.db, w.approver, b, WHY, TODAY)).toThrow(/withdrawn, so it stays as it is/);
    expect(() => reportAction(w.db, w.rep, b, report, TODAY)).toThrow(/That action is withdrawn/);
    reportAction(w.db, w.rep, a, report, TODAY);
    expect(() => reportAction(w.db, w.rep, a, report, TODAY)).toThrow(/That action is reported done/);
    expect(() => passAction(w.db, w.dm, a, w.rep2.id, WHY)).toThrow(/That action is reported done/);
    expect(() => askExtension(w.db, w.rep, a, addDays(TODAY, 30), WHY, TODAY)).toThrow(/That action is reported done/);
    expect(() => writeNote(w.db, w.inspector, "capa", id, { comment: "One more thing", detail: "" })).toThrow(/reads only/);
  });

  it("CA-05 more time is asked for by the owner, to a later day, and answered by somebody else", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    const due = addDays(TODAY, 20);
    expect(() => askExtension(w.db, w.reviewer, a, addDays(due, 5), WHY, TODAY)).toThrow(/Only the owner of an action asks/);
    for (const day of ["later", due]) expect(() => askExtension(w.db, w.rep, a, day, WHY, TODAY), day).toThrow(/a day after 03 Jan 2027/);
    expect(() => answerExtension(w.db, w.approver, a, true, WHY, false, TODAY)).toThrow(/Nobody asked for more time/);
    const own = saveAction(w.db, w.approver, "capa", id, null, action(w, { ownerId: w.approver.id }), WHY);
    askExtension(w.db, w.approver, own, addDays(due, 10), "The printer is broken.", TODAY);
    expect(() => answerExtension(w.db, w.approver, own, true, WHY, false, TODAY)).toThrow(/their own request/);
  });

  it("CA-05 an entry in the journal is never changed and never deleted", async () => {
    const w = await makeWorld();
    const id = capa(w);
    expect(() => w.db.prepare("UPDATE qa_journal SET comment = 'Something else' WHERE record_id = ?").run(id)).toThrow(/journal entry is never changed/);
    expect(() => w.db.prepare("DELETE FROM qa_journal WHERE record_id = ?").run(id)).toThrow(/never deleted/);
  });

  it("CA-05 an action can be given to another person, and a CAPA to another owner, with a reason", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    passAction(w.db, w.dm, a, w.rep2.id, "Ahmed is on leave.");
    expect(actionsOfRecord(w.db, id)[0].owner).toBe("Rania Fathy");
    expect(seenRecord(w.db, w.rep, "capa", id)).toBeNull();
    changeOwner(w.db, w.controller, "capa", id, w.author.id, "Laila moved to another area.");
    expect(getRecord(w.db, id)!.owner).toBe("Dina Lotfy");
    expect(() => changeOwner(w.db, w.rep2, "capa", id, w.rep2.id, WHY)).toThrow(/Only its owner/);
  });
});

describe("CA-06 the check that it worked", () => {
  it("CA-06 a critical or major one is checked three months after its last action, by someone who did none of them", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    finish(w, a, w.rep, "2026-12-20");
    expect(state(w, id)).toBe("check");
    expect(plansOf(w.db, id)[0].check_on).toBe("2027-03-20");
    const good = { effective: true, result: "No reading above 8 degrees.", document: proof(w, "Log") };
    expect(() => recordCheck(w.db, w.reviewer, id, good, "2027-03-19")).toThrow(/on or after 20 Mar 2027/);
    expect(() => recordCheck(w.db, w.rep, id, good, "2027-03-20")).toThrow(/the person the plan names/);
    const force = w.db.prepare("UPDATE ca_plans SET checked_on = ?, checked_by = ?, effective = 1, result = 'It worked.' WHERE record_id = ?");
    expect(() => force.run(TODAY, w.rep.id, id)).toThrow(/someone who did none of them/);
    recordCheck(w.db, w.reviewer, id, good, "2027-03-20");
    expect(state(w, id)).toBe("close");
    expect(plansOf(w.db, id)[0]).toMatchObject({ effective: 1, checked_name: "Salma Hegazy" });
  });

  it("CA-06 a minor one is checked by the end of the quarter of its last action", async () => {
    expect(["2026-12-14", "2026-12-31", "2027-01-01", "2027-06-30"].map(quarterEnd)).toEqual(["2026-12-31", "2026-12-31", "2027-03-31", "2027-06-30"]);
    const w = await makeWorld();
    const { id, a } = approved(w, {}, "minor");
    finish(w, a, w.rep, "2026-12-20");
    expect(plansOf(w.db, id)[0].check_on).toBe("2026-12-31");
    recordCheck(w.db, w.controller, id, { effective: true, result: "No reading above 8 degrees.", document: null }, "2026-12-21");
    expect(state(w, id)).toBe("close");
  });

  it("CA-06 one that did not work goes back to its root cause as revision 2, under the same number", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    finish(w, a, w.rep);
    const checked = addMonths(TODAY, 3);
    recordCheck(w.db, w.reviewer, id, { effective: false, result: "Two readings above 8 degrees.", document: null }, checked);
    expect(getRecord(w.db, id)).toMatchObject({ number: "CAPA-2026-001", state: "plan" });
    expect(plansOf(w.db, id).map((p) => [p.rev, p.due_on, p.effective])).toEqual([[2, addDays(checked, 30), null], [1, addDays(TODAY, 30), 0]]);
    expect(planMissing(w.db, id)).toContain("The root cause");
    const opened = { title: "Another problem", details: "Something else was found.", touches: "", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "trend", sourceRef: "Quarter 4", foundOn: TODAY, priority: "minor", priorityReason: "Nothing was touched.", number: "", psmfNote: false, different: false };
    expect(() => editCapa(w.db, w.controller, id, opened, WHY, checked)).toThrow(/stays the same in its next revision/);
    expect(() => cancelCapa(w.db, w.approver, id, WHY, checked)).toThrow(/never cancelled/);
    expect(() => closeCapa(w.db, w.approver, id, "Good enough for now.", checked)).toThrow(/cannot be done now/);
    savePlan(w.db, w.dm, id, plan(w, { cause: "The alarm is too quiet to hear." }));
    const b = saveAction(w.db, w.dm, "capa", id, null, action(w, { text: "Fit a louder alarm", dueOn: addDays(checked, 20) }));
    expect(actionsOfRecord(w.db, id).map((x) => [x.no, x.rev, x.status])).toEqual([[1, 1, "verified"], [2, 2, "draft"]]);
    submitPlan(w.db, w.dm, id, checked);
    approvePlan(w.db, w.approver, id, { priority: "major", priorityReason: "The same as before.", consulted: "", longReason: "" }, checked);
    finish(w, b, w.rep, checked);
    expect(state(w, id)).toBe("check");
  });
});

describe("CA-07 closing it", () => {
  it("CA-07 a Quality Approver who does not own it closes it, only after its check showed that it worked, and then it is locked", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w, { psmfNote: true });
    const closing = w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'All is well now.' WHERE id = ?");
    const cancelling = w.db.prepare("UPDATE qa_records SET state = 'cancelled', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'Not needed any more.' WHERE id = ?");
    expect(() => cancelling.run(TODAY, TODAY, w.approver.id, id)).toThrow(/no action left open/);
    finish(w, a, w.rep);
    expect(() => closing.run(TODAY, TODAY, w.approver.id, id)).toThrow(/its check showed that it worked/);
    const checked = addMonths(TODAY, 3);
    recordCheck(w.db, w.reviewer, id, { effective: true, result: "No reading above 8 degrees.", document: null }, checked);
    expect(() => closeCapa(w.db, w.approver, id, "The alarm is answered.", checked)).toThrow(/still in the PSMF/);
    setPsmfNote(w.db, w.dm, id, "removed", "Removed by the QPPV, logbook entry 12.");
    expect(() => closeCapa(w.db, w.controller, id, "The alarm is answered.", checked)).toThrow(/role does not allow/);
    expect(() => closing.run(TODAY, TODAY, w.controller.id, id)).toThrow(/Quality Approver who does not own it/);
    closeCapa(w.db, w.approver, id, "The alarm is answered.", checked);
    expect(getRecord(w.db, id)).toMatchObject({ state: "closed", closer: "Youssef Kamal", closed_on: checked });
    expect(() => writeNote(w.db, w.controller, "capa", id, { comment: "One more thing", detail: "" })).toThrow(/closed, so it is never changed/);
    for (const sql of ["UPDATE qa_records SET state = 'plan' WHERE id = ?", "UPDATE ca_capas SET psmf_note = 'open' WHERE record_id = ?", "UPDATE qa_actions SET note = 'x' WHERE record_id = ?", "INSERT INTO ca_plans (record_id, rev, due_on) VALUES (?, 9, '2027-01-01')"]) {
      expect(() => w.db.prepare(sql).run(id), sql).toThrow(/closed record is never changed|approved action is never rewritten/);
    }
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("CA-07 the PSMF note stays until every action is verified", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    expect(() => setPsmfNote(w.db, w.rep, id, "open", "Major finding of the PV audit.")).toThrow(/records the PSMF note/);
    expect(() => setPsmfNote(w.db, w.controller, id, "removed", WHY)).toThrow(/Nothing was changed/);
    setPsmfNote(w.db, w.controller, id, "open", "Major finding of the PV audit.");
    expect(() => setPsmfNote(w.db, w.controller, id, "open", WHY)).toThrow(/Nothing was changed/);
    expect(() => setPsmfNote(w.db, w.controller, id, "removed", WHY)).toThrow(/until every action is done/);
    finish(w, a, w.rep);
    setPsmfNote(w.db, w.controller, id, "removed", WHY);
    expect(capaOf(w.db, id).psmf_note).toBe("removed");
  });

  it("CA-07 one opened by mistake is cancelled before its approval, with a reason, and stays in the log", async () => {
    const w = await makeWorld();
    const id = capa(w);
    expect(() => cancelCapa(w.db, w.controller, id, WHY, TODAY)).toThrow(/role does not allow/);
    cancelCapa(w.db, w.approver, id, "The same as a paper CAPA.", TODAY);
    expect(listCapas(w.db, w.controller, { view: "closed" }, TODAY).map((r) => [r.number, r.state, r.conclusion])).toEqual([["CAPA-2026-001", "cancelled", "The same as a paper CAPA."]]);
    const other = approved(w, { title: "Wrong leaflet in a carton", touches: "" });
    expect(() => cancelCapa(w.db, w.approver, other.id, WHY, TODAY)).toThrow(/cannot be done now/);
  });
});

describe("CA-04, CA-07 each step at its own stage, by its own role", () => {
  it("CA-04 no step of a CAPA is done before its stage or after it", async () => {
    const w = await makeWorld();
    const input: CapaInput = { title: "Cold samples stored too warm", details: "The fridge read 11 degrees for ten hours.", touches: "", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "trend", sourceRef: "Quarter 4", foundOn: TODAY, priority: "minor", priorityReason: "The samples were thrown away.", number: "", psmfNote: false, different: false };
    const approval = { priority: "major", priorityReason: "Product quality may be touched.", consulted: "", longReason: "" };
    const steps = (id: number): Record<string, () => unknown> => ({
      edit: () => editCapa(w.db, w.controller, id, input, WHY, TODAY), plan: () => savePlan(w.db, w.dm, id, plan(w)), action: () => saveAction(w.db, w.approver, "capa", id, null, action(w), WHY), send: () => submitPlan(w.db, w.dm, id, TODAY),
      return: () => returnPlan(w.db, w.approver, id, WHY), approve: () => approvePlan(w.db, w.approver, id, approval, TODAY), close: () => closeCapa(w.db, w.approver, id, "All is well now.", TODAY), cancel: () => cancelCapa(w.db, w.approver, id, WHY, TODAY),
    });
    const refused = (id: number, names: string[]) => { for (const n of names) expect(steps(id)[n], `${n} at ${state(w, id)}`).toThrow(/cannot be done now/); };
    const id = capa(w);
    refused(id, ["return", "approve", "close"]);
    savePlan(w.db, w.dm, id, plan(w));
    const a = saveAction(w.db, w.dm, "capa", id, null, action(w));
    submitPlan(w.db, w.dm, id, TODAY);
    refused(id, ["edit", "plan", "action", "send", "close"]);
    approvePlan(w.db, w.approver, id, approval, TODAY);
    refused(id, ["edit", "plan", "send", "return", "approve", "close", "cancel"]);
    finish(w, a, w.rep);
    refused(id, ["edit", "plan", "action", "send", "return", "approve", "close", "cancel"]);
  });

  it("CA-04 the steps of Quality are refused to the owner of the CAPA", async () => {
    const w = await makeWorld();
    const id = capa(w);
    expect(() => editCapa(w.db, w.dm, id, { title: "Cold samples", details: "Nothing much happened.", touches: "", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "trend", sourceRef: "Quarter 4", foundOn: TODAY, priority: "minor", priorityReason: "It is small.", number: "", psmfNote: false, different: false }, WHY, TODAY)).toThrow(/role does not allow/);
    savePlan(w.db, w.dm, id, plan(w));
    const a = saveAction(w.db, w.dm, "capa", id, null, action(w));
    submitPlan(w.db, w.dm, id, TODAY);
    expect(() => returnPlan(w.db, w.dm, id, WHY)).toThrow(/role does not allow/);
    expect(() => approvePlan(w.db, w.dm, id, { priority: "minor", priorityReason: "It is small.", consulted: "", longReason: "" }, TODAY)).toThrow(/role does not allow/);
    approvePlan(w.db, w.approver, id, { priority: "minor", priorityReason: "It is small.", consulted: "", longReason: "" }, TODAY);
    askExtension(w.db, w.rep, a, addDays(TODAY, 25), WHY, TODAY);
    expect(() => answerExtension(w.db, w.dm, a, true, WHY, false, TODAY)).toThrow(/role does not allow/);
    changeOwner(w.db, w.controller, "capa", id, w.approver.id, "Laila moved to another area.");
    finish(w, a, w.rep);
    recordCheck(w.db, w.reviewer, id, { effective: true, result: "No reading above 8 degrees.", document: null }, TODAY);
    expect(() => closeCapa(w.db, w.approver, id, "All is well now.", TODAY)).toThrow(/You own CAPA-2026-001/);
  });
});

describe("CA-08 the CAPA Log", () => {
  it("CA-08 a CAPA is seen by the people it involves and by the roles that read every issue, and by nobody else", async () => {
    const w = await makeWorld();
    const { id } = approved(w);
    const sees = (u: User) => listCapas(w.db, u, { view: "all" }, TODAY).map((r) => r.id);
    for (const u of [w.controller, w.approver, w.admin, w.inspector, w.dm, w.rep, w.reviewer]) expect(sees(u), u.name).toEqual([id]);
    expect(sees(w.rep2)).toEqual([]);
    expect(seenRecord(w.db, w.rep2, "capa", id)).toBeNull();
    expect(seenRecord(w.db, w.controller, "change", id)).toBeNull();
    expect(() => writeNote(w.db, w.inspector, "capa", id, { comment: "I was here", detail: "" })).toThrow(/reads only/);
  });

  it("CA-08 the log shows what comes next, from whom and by when, and what is late", async () => {
    const w = await makeWorld();
    const { id, a } = approved(w);
    const line = (today = TODAY) => listCapas(w.db, w.controller, { view: "all" }, today)[0];
    expect(line().next).toMatchObject({ what: "C1: Name the person on call for the alarm", who: "Ahmed Samir", due: addDays(TODAY, 20), late: false });
    expect(line(addDays(TODAY, 21)).overdue.map((x) => x.no)).toEqual([1]);
    const ids = (view: RecordView, u: User, today = TODAY) => listCapas(w.db, u, { view }, today).map((r) => r.id);
    expect([ids("late", w.controller), ids("late", w.controller, addDays(TODAY, 21)), ids("mine", w.rep), ids("mine", w.approver)]).toEqual([[], [id], [id], []]);
    expect(listCapas(w.db, w.controller, { q: "on call" }, TODAY)).toHaveLength(1);
    expect(listCapas(w.db, w.controller, { q: "100%" }, TODAY)).toHaveLength(0);
    reportAction(w.db, w.rep, a, { report: "The rota is signed.", document: proof(w) }, TODAY);
    expect(line().next).toMatchObject({ what: "Verify the evidence of C1", who: "Quality", due: "2026-12-21" });
  });

  it("CA-08 each step waits in the To Do list of the person it waits for, and leaves it when it is done", async () => {
    const w = await makeWorld();
    // Everyone who may take the step; that it stands before one of them alone is GEN-14.
    const mine = (u: User, today = TODAY) => allWorkOf(w.db, w.fresh(u), today).filter((t) => t.module === "CAPA" && t.group === "incoming").map((t) => [t.title, t.detail, t.due]);
    const id = capa(w);
    const title = "CAPA-2026-001 Cold samples stored above 8 degrees";
    expect(mine(w.dm)).toEqual([[title, "Find the root cause and write the plan", addDays(TODAY, 30)]]);
    savePlan(w.db, w.dm, id, plan(w));
    const a = saveAction(w.db, w.dm, "capa", id, null, action(w));
    expect(mine(w.rep)).toEqual([]);
    submitPlan(w.db, w.dm, id, TODAY);
    expect([mine(w.dm), mine(w.approver)]).toEqual([[], [[title, "Approve the plan, or return it", "2026-12-21"]]]);
    approvePlan(w.db, w.approver, id, { priority: "major", priorityReason: "Product quality may be touched.", consulted: "", longReason: "" }, TODAY);
    expect(mine(w.rep)).toEqual([[title, "C1: Name the person on call for the alarm", addDays(TODAY, 20)]]);
    askExtension(w.db, w.rep, a, addDays(TODAY, 30), "The printer is broken.", TODAY);
    expect(mine(w.approver)).toEqual([[title, "More time asked for C1, to 13 Jan 2027", addDays(TODAY, 20)]]);
    reportAction(w.db, w.rep, a, { report: "The rota is signed.", document: proof(w) }, TODAY);
    expect([mine(w.rep), mine(w.controller)]).toEqual([[], [[title, "Verify the evidence of C1", "2026-12-21"]]]);
    verifyAction(w.db, w.controller, a, true, "", TODAY);
    expect(mine(w.reviewer)).toEqual([]);
    expect(mine(w.reviewer, addMonths(TODAY, 3))).toEqual([[title, "Check that it worked", addMonths(TODAY, 3)]]);
    expect(mine(w.inspector, addMonths(TODAY, 3))).toEqual([]);
  });

  it("CA-08 an overdue critical or major action, and work left by someone who has gone, come to Quality", async () => {
    const w = await makeWorld();
    const { a } = approved(w);
    disableUser(w.db, actorOf(w.admin), w.rep.id, null, "The person left the company.");
    const items = todoFor(w.db, w.controller, addDays(TODAY, 21)).filter((t) => t.module === "CAPA");
    expect(items.map((t) => [t.key, t.urgent])).toEqual([[`qa-left:${a}`, true], [`qa-late:${a}`, true]]);
    expect(items[1].detail).toContain("Tell the Chief Executive Officer");
  });

  it("CA-08 the CAPA Log and its figures print and export, and only the roles that read every issue run them", async () => {
    const w = await makeWorld();
    const { a } = approved(w);
    finish(w, a, w.rep);
    const ids = (u: User) => reportsFor(w.db, u).map((r) => r.id);
    expect(ids(w.controller)).toEqual(expect.arrayContaining(["capa-log", "capa-actions", "capa-figures"]));
    expect(ids(w.rep)).not.toContain("capa-log");
    const run = (id: string) => runReport(w.db, w.controller, id, "", TODAY)!;
    expect(run("capa-log").rows.map((r) => r.cells)).toEqual([["CAPA-2026-001", "Cold samples stored above 8 degrees", "Internal audit, Audit report 4 of 2026", "Major", "Laila Mansour", "Waiting for its check", "Salma Hegazy: Check that it worked, due 14 Mar 2027"]]);
    expect(run("capa-actions").rows[0].cells.slice(0, 2)).toEqual(["CAPA-2026-001/C1", "Name the person on call for the alarm"]);
    expect(Object.fromEntries(run("capa-figures").rows.map((r) => [r.cells[0], r.cells[1]]))).toMatchObject({ "Opened": "1", "Still open": "1", "Actions done on time": "1 of 1", "Actions overdue": "0" });
    expect(exportReport(w.db, w.controller, "capa-log", "", TODAY).csv).toContain("CAPA-2026-001");
  });

  it("CA-08 a store of schema 8 gets CAPA and change control and keeps every record", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema8-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema9(SCHEMA));
    old.exec("PRAGMA user_version = 8");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number)).toContain(9);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.prepare("SELECT code FROM departments").all()).toEqual([{ code: "QA" }]);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    db.close();
  });
});
