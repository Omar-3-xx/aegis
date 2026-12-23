import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { runEffectiveSwitch } from "../src/lib/effect-day.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addAuditor, addProcesses, areas as auditAreas, auditors } from "../src/lib/audit-plan.ts";
import { auditLine, findingName } from "../src/lib/audit-record.ts";
import { addFinding, answerFinding, approveReport, closeAudit, closeFinding, confirmIndependent, finishReport as finishAuditReport, openAudit, recordStep as auditStep, savePreparation, saveReport } from "../src/lib/audit-work.ts";
import { approvePlan, closeCapa, openCapa, recordCheck, savePlan, submitPlan } from "../src/lib/capa.ts";
import { assess, assessmentsOf, classifyChange, closeChange, confirmReady, decideChange, proposeChange, recordCeoTold, reviewChange, saveRisk, screenChange, submitChange, takeEffect } from "../src/lib/change-control.ts";
import { classify as classifyComplaint, closeComplaint, decideComplaint, finishReport as finishComplaintReport, logComplaint, openComplaint, recordStep as complaintStep, saveFindings } from "../src/lib/complaint-work.ts";
import { FINDING_KEYS } from "../src/lib/complaint.ts";
import { dvLine } from "../src/lib/deviation.ts";
import { classify as classifyDeviation, closeDeviation, decideBatch, finishInvestigation, holdBatch, openDeviation, recordStep as deviationStep, saveInvestigation } from "../src/lib/deviation-work.ts";
import { attachDraftFile, createDocument, recordApproval, recordReview, reviewsOf, sendForReview } from "../src/lib/documents.ts";
import { editIssue, getQualityIssue, valuesOf } from "../src/lib/issue-manager.ts";
import { fieldsOf, issueTypes, loadStart } from "../src/lib/issue-setup.ts";
import { actionsOf, clearIssue, completeAction, raiseIssue } from "../src/lib/issue-workflow.ts";
import { assessReport, closeReport, dispose, finishInvestigation as finishNc, recordStep as ncStep, saveInvestigation as investigateNc } from "../src/lib/nonconformance-work.ts";
import { INVESTIGATION_KEYS } from "../src/lib/nonconformance.ts";
import { actionsOfRecord, getRecord, reportAction, saveAction, verifyAction } from "../src/lib/quality-record.ts";
import { joinTeam } from "../src/lib/quality-steps.ts";
import { contacts, saveContact } from "../src/lib/recall-contacts.ts";
import { HAZARD_KEYS } from "../src/lib/recall.ts";
import { addCustomers, closeRecall, decideRecall, openRecall, reconcile, recordStep as recallStep, saveBatch, saveCount, saveHazard } from "../src/lib/recall-work.ts";
import { CHECK_KEYS, RECEIPT_KEYS } from "../src/lib/release.ts";
import { checkReceipt, decideRelease, finishChecklist, openRelease, recordStep as releaseStep, saveChecklist } from "../src/lib/release-work.ts";
import { addMonths, cairoDay, cairoMinute } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { addToMatrix, confirmRead, trainingOf } from "../src/lib/training.ts";
import { listUsers, type User } from "../src/lib/users.ts";
import { givePassword, makeWorld, PASSWORD, storePdf, type World, NOBODYS_JOB, wrongHands } from "./helpers.ts";

/**
 * The nine roads of AEGIS, each walked from its first step to its last by the people whose steps they are. After every
 * step the record is somebody's work: it is under Incoming on the To Do of at least one person. A record that is open and
 * on nobody's list is one that is forgotten. Once it is closed it is on nobody's. Nothing anyone may do falls off their
 * list on the way, and what several may do stands before one of them (GEN-14).
 */
const START = "2026-12-06T08:00:00.000Z"; // a Sunday, 10:00 in Cairo
const at = (days: number, hours = 0) => new Date(Date.parse(START) + days * 86_400_000 + hours * 3_600_000).toISOString();
const typed = (days: number, hours = 0) => cairoMinute(at(days, hours));
const on = (days: number) => cairoDay(at(days));

const withWhom = (w: World, name: string) =>
  listUsers(w.db).filter((u) => u.status === "active" && todoFor(w.db, u).some((t) => t.group === "incoming" && t.title.includes(name))).map((u) => u.name);

type Step = [when: string, what: string, work: () => unknown, until?: string];
/** Walks the steps in their order. Each is [when, what, the work], and the day the record waits for when its next step is not work before it; the name of the record is read after the first. */
async function walk(w: World, nameOf: () => string, steps: Step[]) {
  const forgotten: string[] = [];
  for (const [i, [when, what, work, until]] of steps.entries()) {
    vi.setSystemTime(new Date(when));
    await work();
    if (until) vi.setSystemTime(new Date(until));
    const people = withWhom(w, nameOf());
    if (i < steps.length - 1 ? !people.length : people.length) forgotten.push(i < steps.length - 1 ? `after "${what}" it is on nobody's list` : `it is closed and still with ${people.join(", ")}`);
    forgotten.push(...wrongHands(w.db).map((wrong) => `after "${what}": ${wrong}`));
  }
  expect(forgotten).toEqual([]);
}

const numberOf = (w: World, id: number) => () => getRecord(w.db, id)!.number;
const act = (w: World, kind: "capa" | "change", record: number, by: User, owner: User, due: string, more: { kind: string; area?: string }) =>
  saveAction(w.db, by, kind, record, null, { area: "", text: "Name a person for each day of the week", proof: "The signed list", changeRef: "", ownerId: owner.id, dueOn: due, ...more });

/** A CAPA from its plan to its close, begun on this day: four months, because what was done is checked three months later. */
function capaRoad(w: World, id: () => number, day: number): Step[] {
  return [
    [at(day), "its action is planned", () => act(w, "capa", id(), w.dm, w.rep, on(day + 19), { kind: "corrective" })],
    [at(day + 1), "its plan is written", () => savePlan(w.db, w.dm, id(), {
      method: "", evidence: "", cause: "The duty list names nobody for the weekend.", category: "procedure", whyPossible: "", elsewhere: "no", elsewhereWhere: "", pv: false, registration: false, maker: false, measure: "Readings missing", effectiveWhen: "None in 3 months", checkerId: w.reviewer.id,
    })],
    [at(day + 2), "its plan is sent", () => submitPlan(w.db, w.dm, id(), on(day + 2))],
    [at(day + 3), "its plan is approved", () => approvePlan(w.db, w.approver, id(), { priority: "minor", priorityReason: "No product is touched.", consulted: "", longReason: "" }, on(day + 3))],
    [at(day + 5), "the action is reported", () => reportAction(w.db, w.fresh(w.rep), actionsOfRecord(w.db, id())[0].id, { report: "The list names a person for each day.", document: { title: "The signed list", sha256: storePdf(w, "list") } }, on(day + 5))],
    [at(day + 6), "the action is verified", () => verifyAction(w.db, w.controller, actionsOfRecord(w.db, id())[0].id, true, "", on(day + 6))],
    [at(day + 109), "it is checked", () => recordCheck(w.db, w.reviewer, id(), { effective: true, result: "No reading is missing in 3 months.", document: null }, on(day + 109))],
    [at(day + 110), "it is closed", () => closeCapa(w.db, w.approver, id(), "The list works.", on(day + 110))],
  ];
}

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }).setSystemTime(new Date(START)));
afterEach(() => vi.useRealTimers());

describe("the nine roads, from the first step to the last", () => {
  it("NV-05 an SOP, from its request to the last person trained on it", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    let code = "";
    let issue = 0;
    await walk(w, () => code, [
      [at(0), "the draft is opened", () => {
        const made = createDocument(w.db, w.controller, { type: "SOP", department: "HR", title: "Leave of the field force", processOwner: "HR Manager", retention: "standard", authorId: w.dm.id, requestRef: "QAS001-F01 request 2026-001" });
        [code, issue] = [made.document.code, made.issue.id];
      }],
      [at(1), "its file is attached", () => attachDraftFile(w.db, w.controller, issue, storePdf(w, "the draft"))],
      [at(1, 1), "it is sent for review", () => sendForReview(w.db, w.controller, issue, [w.reviewer.id, w.author.id], on(1))],
      [at(2), "the first reviewer answers", () => recordReview(w.db, w.reviewer, reviewsOf(w.db, issue).find((r) => r.reviewer_id === w.reviewer.id)!.id, "no_comments", "", whatIsReadTogether(w.db, issue))],
      [at(3), "the last reviewer answers", () => recordReview(w.db, w.author, reviewsOf(w.db, issue).find((r) => r.reviewer_id === w.author.id)!.id, "no_comments", "", whatIsReadTogether(w.db, issue))],
      [at(3, 1), "its job is put in the training matrix", () => addToMatrix(w.db, w.approver, "Medical Representative", (w.db.prepare("SELECT document_id AS id FROM issues WHERE id = ?").get(issue) as { id: number }).id, "Their leave is asked for this way.", on(3))],
      [at(4), "it is approved", () => recordApproval(w.db, w.controller, issue, { approverId: w.approver.id, approvedOn: on(4), scanHash: storePdf(w, "signed"), effectiveDate: on(10), jobTitles: [NOBODYS_JOB] }, on(4))],
      [at(10), "it takes effect", () => runEffectiveSwitch(w.db, on(10))],
      [at(11), "everyone has read it", async () => {
        for (const u of [w.rep, w.rep2]) {
          if (u === w.rep2) await givePassword(w, u);
          for (const t of trainingOf(w.db, u.id).filter((x) => x.status === "open")) await confirmRead(w.db, u, t.id, PASSWORD);
        }
      }],
    ]);
  });

  it("NV-05 an issue, from its report to its clearing", async () => {
    const w = await makeWorld();
    loadStart(w.db, w.approver, w.controller.id);
    const type = issueTypes(w.db).find((t) => t.name === "Quality problem")!.id;
    const field = (label: string) => fieldsOf(w.db, type).find((f) => f.label === label)!.id;
    let id = 0;
    const next = (by: User, result: string) => completeAction(w.db, by, actionsOf(w.db, id).find((a) => a.status === "issued")!.id, result);
    await walk(w, () => "Sample fridge left open", [
      [at(0), "it is reported", () => {
        id = raiseIssue(w.db, w.rep, { typeId: type, subject: "Sample fridge left open", details: "The fridge was found open at 08:30.", companyId: null, contactId: null, severityId: null, categoryId: null, productId: null, values: { [field("Day it was found")]: on(0) } }, on(0));
      }],
      [at(0, 2), "the first action is done", () => next(w.controller, "The samples were moved and held.")],
      [at(1), "the cause is found", () => next(w.controller, "The door seal is worn.")],
      [at(2), "it is corrected", () => next(w.controller, "The seal is replaced.")],
      [at(2, 1), "the questions are answered", () => {
        const i = getQualityIssue(w.db, id)!;
        editIssue(w.db, w.controller, id, {
          subject: i.subject, details: i.details, companyId: null, contactId: null, priority: i.priority, severityId: null, categoryId: null, productId: null, statusId: i.status_id, handlerId: i.handler_id, targetOn: i.target_on, followUpOn: i.follow_up_on,
          values: { ...Object.fromEntries(valuesOf(w.db, i).map((v) => [v.id, v.value])), [field("Root cause")]: "The seal is worn.", [field("Is a product affected?")]: "No" },
        }, "The answers of the investigation.");
      }],
      [at(3), "a Quality Approver agrees", () => next(w.approver, "The cause and the action are clear.")],
      [at(3, 1), "it is cleared", () => clearIssue(w.db, w.approver, id, "One worn seal, replaced.")],
    ]);
  });

  it("NV-05 a CAPA, from its opening to the check that it worked", async () => {
    const w = await makeWorld();
    let id = 0;
    await walk(w, () => numberOf(w, id)(), [
      [at(0), "it is opened", () => {
        id = openCapa(w.db, w.controller, {
          title: "Nobody reads the log at the weekend", details: "The log shows no reading for two days.", touches: "Sample refrigerators", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "internal_audit", sourceRef: "Audit report 4 of 2026",
          foundOn: on(0), priority: "minor", priorityReason: "No product is touched.", number: "", psmfNote: false, different: false,
        }, on(0));
      }],
      ...capaRoad(w, () => id, 1),
    ]);
  });

  it("NV-05 a change, from its request to the review of its effect", async () => {
    const w = await makeWorld();
    let id = 0;
    const answer = (area: string, by: User, effect: string) => assess(w.db, by, assessmentsOf(w.db, id).find((a) => a.area === area)!.id, { effect, answer: "The journeys need a temperature record." }, on(3));
    await walk(w, () => numberOf(w, id)(), [
      [at(0), "it is asked for", () => {
        id = proposeChange(w.db, w.rep, {
          title: "One store for the samples", details: "Keep every sample in one room.", touches: "Product samples", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, number: "", external: false, wantedOn: "", type: "premises", todayIs: "Each office keeps its own.", reason: "One room is easier to control.",
        }, on(0));
      }],
      [at(1), "it is screened", () => screenChange(w.db, w.controller, id, "", "It touches the storage of samples.", on(1))],
      [at(2), "it is classified", () => classifyChange(w.db, w.approver, id, { class: "major", reason: "It changes where samples are stored.", asked: { quality: w.controller.id, store: w.dm.id } }, on(2))],
      [at(3), "Quality answers", () => answer("quality", w.controller, "yes")],
      [at(3, 1), "the store answers", () => answer("store", w.dm, "yes")],
      [at(3, 2), "its risk is assessed", () => saveRisk(w.db, w.dm, id, "The samples may be warm for an hour on the day they move.")],
      [at(4), "its action is planned", () => { for (const area of ["quality", "store"]) act(w, "change", id, w.dm, w.rep, on(12), { kind: "before", area }); }],
      [at(5), "it is sent for a decision", () => submitChange(w.db, w.dm, id, on(5))],
      [at(6), "it is approved", () => decideChange(w.db, w.approver, id, { decision: "approve", reason: "One room is safer.", conditions: "", takesEffect: "When the room is ready", authority: "none" }, on(6))],
      [at(7), "its actions are reported", () => { for (const a of actionsOfRecord(w.db, id)) reportAction(w.db, w.fresh(w.rep), a.id, { report: "The room is ready.", document: { title: "The list", sha256: storePdf(w, "room") } }, on(7)); }],
      [at(8), "its actions are verified", () => { for (const a of actionsOfRecord(w.db, id)) verifyAction(w.db, w.controller, a.id, true, "", on(8)); }],
      [at(8, 1), "the Chief Executive Officer is told", () => recordCeoTold(w.db, w.approver, id, on(8), on(8))],
      [at(9), "it is ready", () => confirmReady(w.db, w.controller, id, "The room is mapped and the people are trained.", on(9))],
      [at(10), "it takes effect", () => takeEffect(w.db, w.dm, id, { on: on(10), firstBatch: "The samples of January" }, on(10)), `${addMonths(on(10), 3)}T06:00:00.000Z`],
      [`${addMonths(on(10), 3)}T10:00:00.000Z`, "its effect is reviewed", () => reviewChange(w.db, w.controller, id, { worked: "yes", review: "Every journey has its record.", followUp: "" }, addMonths(on(10), 3))],
      [`${addMonths(on(10), 3)}T11:00:00.000Z`, "it is closed", () => closeChange(w.db, w.approver, id, "One store, and it works.", addMonths(on(10), 3))],
    ]);
  });

  it("NV-05 a complaint, from the call to the answer", async () => {
    const w = await makeWorld();
    let id = 0;
    const said = {
      title: "Broken tablets in the blister", details: "Four tablets of one blister were broken.", ownRef: "", ownerId: w.controller.id, channel: "phone", fromKind: "pharmacy", fromName: "Demonstration Pharmacy", fromContact: "000 100 0010",
      product: "Demonstration product B", strength: "250 mg", batch: "DEMO-18", expiry: "03/2028", maker: "Demonstration Pharmaceuticals", found: "On opening the pack", safety: "none", safetyDetail: "", sample: "none", urgent: false,
    };
    const did = (kind: string, when: [number, number?], more: { ref?: string; detail?: string } = {}) => () =>
      complaintStep(w.db, w.controller, id, { kind, at: typed(...when), ref: "", detail: "By telephone, and written down.", untilOn: "", document: null, ...more }, at(...when));
    await walk(w, () => numberOf(w, id)(), [
      [at(0), "it is passed to Quality", () => { id = openComplaint(w.db, w.rep, { ...said, issueId: null, number: "", receivedAt: typed(0, -1), receiverId: 0, passedAt: "" }, at(0)); }],
      [at(0, 0.5), "Quality logs it", () => logComplaint(w.db, w.controller, id, said, at(0, 0.5))],
      [at(0, 1), "it is acknowledged", did("ack", [0, 1])],
      [at(0, 2), "it is classified", () => classifyComplaint(w.db, w.approver, id, { defect: "broken", class: "moderate", reason: "A patient may take half of the dose.", hold: "no", authority: "no", authorityWhy: "No pack was used.", at: typed(0, 2) }, at(0, 2))],
      [at(0, 3), "its history is read", did("history", [0, 3])],
      [at(1), "the manufacturer is told", did("maker_told", [1])],
      [at(9), "it is investigated", () => {
        saveFindings(w.db, w.controller, id, Object.fromEntries(FINDING_KEYS.map((k) => [k, "The feeder of the blister line was set too low."])), at(9));
        finishComplaintReport(w.db, w.controller, id, { at: typed(9), document: null }, at(9));
      }],
      [at(10), "it is decided", () => decideComplaint(w.db, w.approver, id, { justified: "yes", reason: "The line log shows the fault.", stock: "none", recall: "not_needed", ceo: "", at: typed(10) }, at(10))],
      [at(11), "the customer is answered", did("replied", [11])],
      [at(11, 1), "it is shared", did("shared", [11, 1])],
      [at(11, 2), "its CAPA is opened", () => openCapa(w.db, w.controller, {
        title: "Feeder set too low", details: "Some tablets broke.", touches: "The blister line", department: "QA", site: "", ownRef: "", ownerId: w.controller.id, issueId: null, source: "complaint", sourceRef: numberOf(w, id)(), foundOn: on(9), priority: "major", priorityReason: "Broken tablets were sold.", number: "", psmfNote: false, different: false,
      }, on(11))],
      [at(12), "it is closed", () => closeComplaint(w.db, w.approver, id, "The fault was found, and the pharmacy was answered.", at(12))],
    ]);
  });

  it("NV-05 a recall, from the first word to the last pack", async () => {
    const w = await makeWorld();
    for (const [name, kind] of [["Demonstration Store", "store"], ["Nile Distribution", "distributor"]]) saveContact(w.db, w.controller, null, { name, kind, person: "Adham Sami", phone: "000 100 0001", email: "", note: "" }, "", at(0));
    let id = 0;
    const customers = () => (w.db.prepare("SELECT id FROM rc_customers WHERE record_id = ? ORDER BY id").all(id) as { id: number }[]).map((c) => c.id);
    const did = (kind: string, when: [number, number?], more: Partial<Parameters<typeof recallStep>[3]> = {}) => () =>
      recallStep(w.db, w.controller, id, { kind, customers: [], at: typed(...when), ref: "Letter 12", detail: "By telephone and by letter.", untilOn: "", document: null, ...more }, at(...when));
    await walk(w, () => numberOf(w, id)(), [
      [at(0), "it is opened", () => {
        id = openRecall(w.db, w.controller, {
          title: "Paler tablets in one batch", details: "Two pharmacies reported paler tablets.", touches: "", department: "QA", site: "", ownRef: "", issueId: null, ownerId: w.controller.id, type: "voluntary", source: "complaint", sourceRef: "Two calls", foundOn: on(0), product: "Demonstration product A", strength: "500 mg", form: "tablets", pack: "20 tablets",
          maker: "Demonstration Pharmaceuticals", letterRef: "", letterAt: "", startedAt: "", class: "", level: "", tellHours: "", doneDays: "", number: "",
        }, at(0));
      }],
      [at(0, 0.5), "its team is named", () => { for (const [part, u] of [["pv", w.reviewer], ["regulatory", w.author], ["store", w.dm], ["sales", w.rep]] as const) joinTeam(w.db, w.controller, id, part, u.id, at(0, 0.5)); }],
      [at(0, 1), "its batch is written", () => saveBatch(w.db, w.controller, id, null, { batch: "DEMO-24", expiry: "09/2028", madeOn: "", made: "1000", released: "1000" }, at(0, 1))],
      [at(0, 1.5), "its customers are listed", () => addCustomers(w.db, w.controller, id, { contacts: contacts(w.db).map((c) => c.id), name: "", kind: "" }, at(0, 1.5))],
      [at(0, 2), "the danger is weighed", () => saveHazard(w.db, w.reviewer, id, Object.fromEntries(HAZARD_KEYS.map((k) => [k, "It meets every test except the description."])), at(0, 2))],
      [at(0, 3), "it is decided", () => decideRecall(w.db, w.approver, id, { recall: "yes", class: "III", level: "", reason: "Patients can see the colour.", ceo: "The Chief Executive Officer", at: typed(0, 3) }, at(0, 3))],
      [at(0, 4), "sales are stopped", () => did("stopped", [0, 4], { customers: customers() })()],
      [at(0, 5), "every customer is told", () => did("told", [0, 5], { customers: customers() })()],
      [at(0, 6), "the first notices are sent", () => { for (const kind of ["authority", "maker_told", "pv_told", "promotion"]) did(kind, [0, 6])(); }],
      [at(3), "the packs are counted", () => { for (const [i, c] of customers().entries()) saveCount(w.db, w.controller, id, { customer: c, batch: (w.db.prepare("SELECT id FROM rc_batches WHERE record_id = ?").get(id) as { id: number }).id, sent: "500", sentOn: on(-30), recovered: i ? "400" : "500", held: "0", used: i ? "100" : "0", note: "" }, at(3)); }],
      [at(4), "the packs are reconciled", () => reconcile(w.db, w.approver, id, "", at(4))],
      [at(5), "it is investigated", did("investigation", [5])],
      [at(6), "the final report is sent", did("final", [6])],
      [at(7), "destruction is asked for", did("disposal_request", [7])],
      [at(8), "destruction is approved", did("disposal_answer", [8])],
      [at(9), "the packs are destroyed", () => did("destroyed", [9], { document: { title: "The note", sha256: storePdf(w, "destroyed") } })()],
      [at(10), "its CAPA is opened", () => openCapa(w.db, w.controller, {
        title: "The film coat of one batch", details: "The coat was too thin.", touches: "The coating line", department: "QA", site: "", ownRef: "", ownerId: w.controller.id, issueId: null, source: "recall", sourceRef: numberOf(w, id)(), foundOn: on(5), priority: "major", priorityReason: "A batch was recalled.", number: "", psmfNote: false, different: false,
      }, on(10))],
      [at(11), "it is closed", () => closeRecall(w.db, w.approver, id, "Every pack is accounted for.", at(11))],
    ]);
  });

  it("NV-05 an audit, from its preparation to its last finding", async () => {
    const w = await makeWorld();
    addProcesses(w.db, w.controller, at(-1));
    addAuditor(w.db, w.controller, { userId: w.controller.id, name: "", firm: "", training: "QAS011 and audit technique, one day." }, at(-1));
    let id = 0;
    let finding = 0;
    let capa = 0;
    const did = (kind: string, when: [number, number?], detail = "By e-mail.", by: User = w.controller) => () => auditStep(w.db, by, id, { kind, at: typed(...when), ref: "", detail, findingId: 0, document: null }, at(...when));
    // While the CAPA of its finding is open, the work is on the CAPA, and the audit waits for it.
    const now = () => numberOf(w, capa && getRecord(w.db, capa)!.state !== "closed" ? capa : id)();
    await walk(w, now, [
      [at(0), "it is opened", () => {
        id = openAudit(w.db, w.controller, {
          type: "for_cause", year: 0, month: 0, followsId: 0, cause: "Two old copies were found.", ownerId: w.controller.id, contact: "", startsOn: "", endsOn: "", number: "", ownRef: "", issueId: null, reason: "",
          areaId: auditAreas(w.db).find((a) => a.name === "Storage and distribution (the store)")!.id, objectives: "Receipt and storage.", criteria: "The store procedures.", leadId: auditors(w.db)[0].id, auditeeId: w.dm.id,
        }, at(0));
      }],
      [at(0, 1), "it is prepared", () => savePreparation(w.db, w.controller, id, {
        objectives: "Receipt and storage.", criteria: "The store procedures.", auditeeId: w.dm.id, contact: "The storekeeper", startsOn: on(3), endsOn: on(3), risks: "Records written late.", sampling: "Ten records of six months.", agenda: "09:30 Opening meeting", checklist: "Is the procedure in use the one in force?",
      }, "", at(0, 1))],
      [at(0, 2), "its auditor has no part in the work", () => confirmIndependent(w.db, w.controller, id, auditLine(w.db, getRecord(w.db, id)!).team[0].id, "", null, at(0, 2))],
      [at(1), "the auditee is told", did("notice", [1])],
      [at(3), "it opens", did("opening", [3], "The district manager and the auditor")],
      [at(3, 1), "a finding is written", () => { finding = addFinding(w.db, w.controller, id, { grade: "minor", text: "One record of ten has no hour.", evidence: "Record 4 of November.", requirement: "The store procedure, step 6", disagreed: "", at: typed(3, 1) }, at(3, 1)); }],
      [at(3, 4), "it ends", did("closing", [3, 4], "The district manager and the auditor")],
      [at(5), "its report is finished", () => {
        saveReport(w.db, w.controller, id, { sampled: "Ten records of six months.", outcome: "The store keeps its records. One is not complete." }, at(5));
        finishAuditReport(w.db, w.controller, id, { at: typed(5), ref: "", untilOn: "", document: null }, at(5));
      }],
      [at(6), "its report is approved", () => approveReport(w.db, w.approver, id, { ceo: "" }, at(6))],
      [at(6, 1), "its report is sent", did("sent", [6, 1])],
      [at(9), "the finding is answered", () => answerFinding(w.db, w.fresh(w.dm), id, finding, { cause: "The form has no place for the hour.", impact: "Every record was read again.", at: typed(9) }, "", at(9))],
      [at(9, 1), "the auditee says how it went", did("feedback", [9, 1], "The questions were clear.", w.dm)],
      [at(10), "its CAPA is opened", () => { capa = openCapa(w.db, w.controller, {
        title: "The form has no place for the hour", details: "One record of ten has no hour.", touches: "The store records", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "internal_audit", sourceRef: findingName(numberOf(w, id)(), { no: 1 }), foundOn: on(3), priority: "minor", priorityReason: "One hour is missing.", number: "", psmfNote: false, different: false,
      }, on(10)); }],
      ...capaRoad(w, () => capa, 11),
      [at(122), "the finding is closed", () => closeFinding(w.db, w.controller, id, finding, { note: "The new form, and five records on it.", document: null }, at(122))],
      [at(123), "it is closed", () => closeAudit(w.db, w.approver, id, "The finding is answered and corrected.", at(123))],
    ]);
  });

  it("NV-05 a batch, from its arrival to the decision, and the report of one that failed", async () => {
    const w = await makeWorld();
    let id = 0;
    let nc = 0;
    const did = (kind: string, when: [number, number?], by: User = w.controller) => () => releaseStep(w.db, by, id, { kind, at: typed(...when), ref: "", detail: "The registration is in force until 2029.", document: null }, at(...when));
    await walk(w, () => numberOf(w, id)(), [
      [at(0), "it arrives", () => {
        id = openRelease(w.db, w.dm, { product: "Demonstration product A", strength: "500 mg", form: "tablets", pack: "3 x 10", maker: "Demonstration Pharmaceuticals", batch: "DEMO-29", quantity: "2400", unit: "packs", madeOn: "10/2026", expiry: "10/2028", arrivedAt: typed(0, -1), deliveryRef: "DN 71", ownerId: w.controller.id, number: "", ownRef: "" }, at(0));
        joinTeam(w.db, w.controller, id, "regulatory", w.author.id, at(0));
      }],
      [at(0, 1), "its receipt is checked", () => checkReceipt(w.db, w.dm, id, { answers: Object.fromEntries(RECEIPT_KEYS.map((k) => [k, { answer: "yes", note: "" }])), at: typed(0, 1) }, at(0, 1))],
      [at(1), "its registration is checked", did("registration", [1], w.author)],
      [at(1, 1), "its file is complete", () => releaseStep(w.db, w.controller, id, { kind: "file_complete", at: typed(1, 1), ref: "", detail: "Nothing touched the batch.", document: { title: "The batch file", sha256: storePdf(w, "batch") } }, at(1, 1))],
      [at(2), "its checklist is finished", () => {
        saveChecklist(w.db, w.controller, id, Object.fromEntries(CHECK_KEYS.map((k) => [k, k === "coa" ? { answer: "no", evidence: "Page 2", note: "Dissolution is 71 per cent." } : { answer: "yes", evidence: "The batch file", note: "" }])), at(2));
        finishChecklist(w.db, w.controller, id, at(2));
      }],
      [at(3), "it is rejected", () => decideRelease(w.db, w.approver, id, { decision: "rejected", reason: "Dissolution is below its limit.", waitingFor: "", at: typed(3) }, at(3))],
    ]);
    nc = (w.db.prepare("SELECT id FROM qa_records WHERE kind = 'nonconformance'").get() as { id: number }).id;
    const step = (kind: string, when: [number, number?], by: User, document: { title: string; sha256: string } | null = null) => ncStep(w.db, by, nc, { kind, at: typed(...when), ref: "Letter 9", detail: "Labelled Not for sale, 2400 packs.", document, ...(kind === "done" ? { quantities: Object.fromEntries((w.db.prepare("SELECT id, quantity FROM nc_lines WHERE record_id = ?").all(nc) as { id: number; quantity: number }[]).map((l) => [l.id, String(l.quantity)])) } : {}) }, at(...when));
    expect(withWhom(w, numberOf(w, nc)())).not.toEqual([]);
    await walk(w, numberOf(w, nc), [
      [at(3, 1), "its report is assessed", () => assessReport(w.db, w.approver, nc, { risk: "None: it never left quarantine.", others: "None on that line.", othersHeld: "no", told: "The manufacturer." }, at(3, 1))],
      [at(3, 2), "its stock is set apart", () => step("set_apart", [3, 2], w.controller)],
      [at(4), "the manufacturer is asked", () => step("maker_asked", [4], w.controller)],
      [at(9), "it is investigated", () => {
        investigateNc(w.db, w.controller, nc, Object.fromEntries(INVESTIGATION_KEYS.map((k) => [k, "The coating was too thick."])), at(9));
        finishNc(w.db, w.controller, nc, { at: typed(9), document: null }, at(9));
      }],
      [at(9, 1), "no CAPA is needed", () => step("no_capa", [9, 1], w.approver)],
      [at(10), "its stock is decided on", () => dispose(w.db, w.approver, nc, { disposition: "return", reason: "The manufacturer takes it back.", at: typed(10) }, at(10))],
      [at(12), "it is carried out", () => step("done", [12], w.controller, { title: "The receipt", sha256: storePdf(w, "returned") })],
      [at(14), "it is closed", () => closeReport(w.db, w.approver, nc, "Returned, and the quantities agree.", at(14))],
    ]);
  });

  it("NV-05 a deviation, from its report to its close", async () => {
    const w = await makeWorld();
    let id = 0;
    const did = (kind: string, when: [number, number?], by: User) => () => deviationStep(w.db, by, id, { kind, at: typed(...when), ref: "", detail: "A new cooled bag was given the same day.", document: null }, at(...when));
    const batch = () => dvLine(w.db, getRecord(w.db, id)!).batches[0].id;
    await walk(w, () => numberOf(w, id)(), [
      [at(0), "it is reported", () => {
        id = openDeviation(w.db, w.rep, {
          number: "", ownRef: "", issueId: null, registered: "no", maker: "", extRef: "", happenedOn: "", lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "", planned: false, title: "Samples carried without their cooled bag", details: "Twelve packs were carried in a plain bag.",
          department: "SA", ownerId: w.controller.id, origin: "internal", type: "procedure", foundAt: typed(0, -1), finder: "Ahmed Samir", against: "Keeping of samples", immediate: "The packs were taken out of use.", batches: [{ product: "Demonstration product B", batch: "DEMO-21", quantity: "12 packs", expiry: "05/2028" }],
        }, at(0));
      }],
      [at(0, 1), "it is classified", () => classifyDeviation(w.db, w.approver, id, { class: "minor", reason: "Samples only.", impact: "The samples may be spoilt.", others: "Only this one's samples.", falsified: false, safety: false, authority: false, leadId: w.dm.id }, at(0, 1))],
      [at(0, 2), "its batch is held", () => holdBatch(w.db, w.fresh(w.dm), id, batch(), { hold: "held", note: "The cupboard for samples out of use" }, at(0, 2))],
      [at(3), "it is investigated", () => {
        saveInvestigation(w.db, w.fresh(w.dm), id, { cause: "The bag was broken, and no spare was kept.", category: "equipment", correction: "A new bag, and two spares." }, at(3));
        finishInvestigation(w.db, w.fresh(w.dm), id, { at: typed(3), document: null }, at(3));
      }],
      [at(3, 1), "it is corrected", () => did("corrected", [3, 1], w.fresh(w.dm))()],
      [at(4), "no CAPA is needed", did("no_capa", [4], w.approver)],
      [at(4, 1), "its batch is decided on", () => decideBatch(w.db, w.approver, id, batch(), { decision: "destroy", reason: "Its storage cannot be shown.", at: typed(4, 1) }, at(4, 1))],
      [at(5), "it is checked", did("checked", [5], w.controller)],
      [at(6), "it is closed", () => closeDeviation(w.db, w.approver, id, "The samples were destroyed, and spares are kept.", at(6))],
    ]);
  });
});
