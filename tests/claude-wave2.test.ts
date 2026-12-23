import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkAuditReport, draftChecklist } from "../src/lib/audit-check.ts";
import { addFinding, confirmIndependent, openAudit, recordStep as auditStep, saveReport, savePreparation, type AuditInput, type PrepareInput } from "../src/lib/audit-work.ts";
import { addAuditor, addProcesses, areas, auditors, saveArea } from "../src/lib/audit-plan.ts";
import { auditLine, STEPS as AUDIT_STEPS } from "../src/lib/audit-record.ts";
import { AREAS, ASKED_FOR, assessmentsOf, changeOf, classifyChange, editChange, proposeChange, screenChange, type Area, type ChangeInput } from "../src/lib/change-control.ts";
import { checkChangeReach } from "../src/lib/change-check.ts";
import { draftedAfter, draftedSaid, draftJson, needClaude, withDrafted } from "../src/lib/claude-draft.ts";
import { openCapa } from "../src/lib/capa.ts";
import { classify as classifyComplaint, closeComplaint, decideComplaint, finishReport as finishComplaintReport, openComplaint, recordStep as complaintStep, reviewLog as complaintReview, saveFindings, type ComplaintInput } from "../src/lib/complaint-work.ts";
import { FINDING_KEYS, STEPS as COMPLAINT_STEPS, type StepKind as ComplaintStepKind } from "../src/lib/complaint.ts";
import { CAUSES } from "../src/lib/deviation.ts";
import { classify as classifyDeviation, openDeviation, saveInvestigation, type DeviationInput } from "../src/lib/deviation-work.ts";
import { correctChangeSummary, getIssue, openRevision, type IssueRow } from "../src/lib/documents.ts";
import { filesDir } from "../src/lib/files.ts";
import { harmWord } from "../src/lib/harm-words.ts";
import { catchUp, draftIssueConclusion } from "../src/lib/issue-draft.ts";
import { issueTypes, fieldsOf, loadStart } from "../src/lib/issue-setup.ts";
import { actionsOf, clearIssue, completeAction, raiseIssue } from "../src/lib/issue-workflow.ts";
import { editIssue, getQualityIssue, journalOfIssue, valuesOf } from "../src/lib/issue-manager.ts";
import { MASK, maskPeople } from "../src/lib/name-match.ts";
import { evidenceOf, getRecord, journalOfRecord } from "../src/lib/quality-record.ts";
import { draftConclusion, draftReply, draftRootCause } from "../src/lib/record-draft.ts";
import { decideRecall, openRecall, recordAuthorityClass, saveBatch, saveHazard } from "../src/lib/recall-work.ts";
import { HAZARD_KEYS } from "../src/lib/recall.ts";
import { joinTeam } from "../src/lib/quality-steps.ts";
import { draftReviewNote, draftYearSummary } from "../src/lib/review-draft.ts";
import { sendReport, type SendInput } from "../src/lib/report.ts";
import { sortReport } from "../src/lib/report-sort.ts";
import { readScans, scansWaiting, SCANS_A_NIGHT } from "../src/lib/scan-reader.ts";
import type { Ask } from "../src/lib/sop-reader.ts";
import { saveSopText, type SopText } from "../src/lib/sop-text.ts";
import { partsOf } from "../src/lib/sop-check.ts";
import { changesBetween, draftSummary } from "../src/lib/summary-draft.ts";
import { answerCounts, checkTest, LEAST_ANSWERED, misleading, suggestQuestions } from "../src/lib/test-draft.ts";
import { addHours, cairoMinute } from "../src/lib/time.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { getTest, questionsOf, saveQuestion, sendTest, writeTest, writersOf, type Question, type QuestionInput } from "../src/lib/training-tests.ts";
import { getUser } from "../src/lib/users.ts";
import { whatIsThis } from "../src/lib/what-is-this.ts";
import { documentInReview, effectiveDocument, lastAudit, makeWorld, storePdf, TODAY, type World } from "./helpers.ts";

/** Claude, with a fixed answer: the evidence is the same every time it is run. */
function fakeClaude(answer: unknown) {
  const asked: Parameters<Ask>[0][] = [];
  const ask: Ask = async (r) => {
    asked.push(r);
    return typeof answer === "string" ? answer : JSON.stringify(answer);
  };
  return { ask, asked };
}
const said = (asked: Parameters<Ask>[0][]) => JSON.stringify(asked.map((a) => a.content));
const MODEL = "claude-opus-5-5";

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));

/** The words AEGIS keeps of an issue's PDF for the search (NV-06), as if read from it. */
const words = (w: World, issue: IssueRow, text: string) =>
  w.db.prepare("INSERT OR REPLACE INTO file_texts (sha256, content, made_at) VALUES (?, ?, ?)").run(issue.effective_sha256 ?? issue.file_sha256, text, T0);
const trailOf = (w: World, action: string) => w.db.prepare("SELECT * FROM audit_events WHERE action = ? ORDER BY seq DESC LIMIT 1").get(action) as Record<string, unknown> | undefined;

// ── The names kept out, and GEN-10 ──

describe("GEN-10 Claude drafts, and the person writes", () => {
  it("GEN-10 every person AEGIS knows is taken out of what is sent, with e-mail addresses and telephone numbers; a first name alone stays", () => {
    const known = ["Ahmed Samir", "Youssef Kamal", "Mona Adel"];
    expect(maskPeople("Ahmed Samir found the packs; Dr Youssef decided. Call 0100 123 4567 or write to qa.team@sato.example.", known))
      .toBe(`${MASK} found the packs; ${MASK} decided. Call [a telephone number] or write to [an e-mail address].`);
    expect(maskPeople("Mona ADEL and youssef kamal read it.", known)).toBe(`${MASK} and ${MASK} read it.`);
    // A first name on its own is often a word too, and stays; text with no one in it is unchanged.
    expect(maskPeople("Mona checked the fridge at 08:30.", known)).toBe("Mona checked the fridge at 08:30.");
    expect(maskPeople("The blister foil was torn at the seal.", known)).toBe("The blister foil was torn at the seal.");
  });

  it("GEN-10 without the key nothing is drafted; a reply that is not a draft is said plainly; the record says only when Claude drafted", async () => {
    expect(() => needClaude(null)).toThrow("Drafting needs Claude's key on this server (ANTHROPIC_API_KEY). Write it yourself, as before.");
    await expect(draftJson(fakeClaude("not a draft").ask, { system: "", content: [], schema: {} })).rejects.toThrow("Claude's draft could not be read. Draft again.");
    const { ask, asked } = fakeClaude({ x: 1 });
    await draftJson(ask, { system: "s", content: [], schema: {} });
    expect(asked[0].task).toBe("draft");
    expect(draftedSaid(MODEL, { name: "Mona Adel" }, "the conclusion")).toBe(`The conclusion was drafted by Claude (${MODEL}); Mona Adel read it, edited it as needed and saved it.`);
    expect(draftedSaid(null, { name: "Mona Adel" }, "the conclusion")).toBe("");
    expect(withDrafted("Closed.", null, { name: "Mona Adel" }, "the conclusion")).toBe("Closed.");
    expect(withDrafted("Closed.", MODEL, { name: "Mona Adel" }, "the conclusion")).toBe(`Closed.\n\nThe conclusion was drafted by Claude (${MODEL}); Mona Adel read it, edited it as needed and saved it.`);
    expect(draftedAfter(null)).toEqual({});
    expect(draftedAfter(MODEL)).toEqual({ drafted_with: `Claude (${MODEL})` });
  });
});

// ── TR-23 and TR-24 ──

const PV_WORDS = "1 Purpose This SOP sets out how adverse events are reported. 7.1 Hearing of it A medical representative who hears of an adverse event writes it down. 7.2 Reporting The adverse event is reported to Pharmacovigilance within 24 hours. 7.3 Follow-up Pharmacovigilance asks the reporter for the missing facts. 7.4 Records The report is kept for the life of the product. 7.5 Training Every representative reads this SOP every year.";
const q = (text: string, place: string, right = "Pharmacovigilance", wrong = ["The District Manager", "The pharmacy"]): QuestionInput => ({ text, place, many: false, answers: [{ text: right, right: true }, ...wrong.map((x) => ({ text: x, right: false }))] });

function pvSop(w: World) {
  const made = effectiveDocument(w, { department: "PV", title: "Handling of adverse event reports", retention: "pv_document" });
  addToMatrix(w.db, w.approver, "Medical Representative", made.document.id, "Every rep reports adverse events.", TODAY);
  words(w, made.issue, PV_WORDS);
  return made;
}

describe("TR-23 the questions of a test drafted from its text", () => {
  it("TR-23 only questions that pass AEGIS's checks, whose place the text has and that the test does not ask yet are offered; nothing is added", async () => {
    const w = await makeWorld();
    const { issue } = pvSop(w);
    const test = writeTest(w.db, w.controller, issue.id);
    saveQuestion(w.db, w.controller, test, null, q("Within how long is an adverse event reported?", "7.2", "Within 24 hours", ["Within a week", "At the end of the month"]));
    const { ask, asked } = fakeClaude({
      questions: [
        q("Within how long is an adverse event reported?", "7.2", "Within 24 hours", ["Within a week", "At the end of the month"]), // the test asks it already
        q("Who receives the report of an adverse event?", "Section 7.2"),
        q("Who keeps the report for the life of the product?", "9.4"), // a place the text does not have
        { text: "Which of these is right?", place: "7.3", many: false, answers: [{ text: "A", right: false }, { text: "B", right: false }] }, // no right answer
      ],
    });
    const s = await suggestQuestions(w.db, w.controller, test, ask);
    expect(s.questions.map((x) => [x.text, x.place])).toEqual([["Who receives the report of an adverse event?", "Section 7.2"]]);
    expect(s.notes).toEqual([
      "One question of Claude's did not pass AEGIS's own checks of a question and is not shown.",
      "One question named a place the document does not have and is not shown.",
      "A test has at least 5 questions.",
    ]);
    // The text is sent, with what the test asks already; nothing is added until Quality saves it.
    expect(said(asked)).toContain("7.2 Reporting The adverse event is reported to Pharmacovigilance within 24 hours.");
    expect(said(asked)).toContain("- Within how long is an adverse event reported?");
    expect(questionsOf(w.db, test)).toHaveLength(1);
    expect(trailOf(w, "Drafted with Claude")?.summary).toMatch(/^Mona Adel asked Claude to draft questions for .+\. Nothing was saved: the draft went to Mona Adel's own form\.$/);
    // Saved, it is Quality's question: the trail says Claude drafted it, and its writer is who saved it.
    saveQuestion(w.db, w.controller, test, null, s.questions[0], MODEL);
    expect(String(lastAudit(w.db).summary)).toContain(`It was drafted by Claude (${MODEL}); Mona Adel read it, edited it as needed and saved it.`);
    expect(JSON.parse(String(lastAudit(w.db).after_json))).toMatchObject({ drafted_with: `Claude (${MODEL})` });
    expect([...new Set(writersOf(w.db, getTest(w.db, test)!))]).toEqual([w.controller.id]);
  });

  it("TR-23 only Quality drafts, only while the test is a draft, and only from words AEGIS has", async () => {
    const w = await makeWorld();
    const { issue } = pvSop(w);
    const test = writeTest(w.db, w.controller, issue.id);
    const { ask, asked } = fakeClaude({ questions: [] });
    await expect(suggestQuestions(w.db, w.rep, test, ask)).rejects.toThrow("Quality writes a test.");
    await expect(suggestQuestions(w.db, w.controller, test, null)).rejects.toThrow(/key/);
    await expect(suggestQuestions(w.db, w.controller, writeTest(w.db, w.controller, null), ask)).rejects.toThrow("The induction has no document text to draft questions from. Write them yourself.");
    w.db.prepare("UPDATE file_texts SET content = ''").run();
    await expect(suggestQuestions(w.db, w.controller, test, ask)).rejects.toThrow(/its PDF is a scan/);
    expect(asked).toHaveLength(0);
  });
});

describe("TR-24 a test checked against its text and its answers", () => {
  const Q: Question = { id: 1, test_id: 1, no: 1, text: "Who receives it?", place: "7.2", many: 0, answers: [{ text: "Pharmacovigilance", right: true }, { text: "The District Manager", right: false }, { text: "The pharmacy", right: false }] } as unknown as Question;

  it("TR-24 a question misleads when, of at least five people, more chose one wrong answer than the right one", () => {
    expect(LEAST_ANSWERED).toBe(5);
    expect(misleading(Q, { asked: 6, chose: [2, 4, 0, 0, 0, 0] })).toEqual({ answer: 1, n: 4, asked: 6 });
    expect(misleading(Q, { asked: 4, chose: [0, 4, 0, 0, 0, 0] })).toBeNull();
    expect(misleading(Q, { asked: 6, chose: [3, 3, 0, 0, 0, 0] })).toBeNull();
    expect(misleading(Q, undefined)).toBeNull();
  });

  it("TR-24 AEGIS names a place the final text does not have; Claude's points are kept only for the test's own questions; no one's name is sent", async () => {
    const w = await makeWorld();
    const { issue } = pvSop(w);
    const test = writeTest(w.db, w.controller, issue.id);
    for (const [i, place] of ["7.1", "7.2", "7.3", "7.4", "9.9"].entries()) saveQuestion(w.db, w.controller, test, null, q(`Question about part ${i + 1}?`, place));
    const { ask, asked } = fakeClaude({ points: [{ question: 2, text: "B is also right by 7.2." }, { question: 9, text: "A question the test does not have." }] });
    await expect(checkTest(w.db, w.approver, test, ask)).rejects.toThrow("A test is checked once it is sent for approval.");
    sendTest(w.db, w.controller, test, 5, "The text of the test.");
    await expect(checkTest(w.db, w.rep, test, ask)).rejects.toThrow(/Only Quality/);
    const advice = await checkTest(w.db, w.approver, test, ask);
    expect(advice.points).toEqual([
      { where: "Question 5", text: "Its answer is said to be in 9.9, which the final text does not have.", by: "AEGIS" },
      { where: "Question 2", text: "B is also right by 7.2.", by: "Claude" },
    ]);
    expect(said(asked)).not.toContain("Mona Adel");
    expect(answerCounts(w.db, test).size).toBe(0);
    // Without the key, AEGIS's own points still stand.
    expect((await checkTest(w.db, w.approver, test, null)).points).toHaveLength(1);
  });
});

// ── DC-30 ──

const TEXT = (step2: string, appendix = false, steps = 2): SopText => ({
  purpose: "This SOP sets out how a damaged delivery is handled.",
  scope: "It applies to the Store Keeper and to Quality Assurance.",
  abbreviations: [{ term: "QA", meaning: "Quality Assurance" }],
  definitions: [{ term: "Quarantine", meaning: "Stock set apart until it is decided." }],
  responsibilities: [{ role: "Quality Assurance", duties: "- Decides on the stock" }],
  procedure: [{ heading: "Receiving", text: "1. The Store Keeper sets the packs in quarantine." }, { heading: "Deciding", text: step2 }].slice(0, steps),
  references: ["QAS001 Preparation and control of SOPs"],
  appendices: appendix ? [{ title: "Checklist", text: "1. Count the packs." }] : [],
});

describe("DC-30 the change summary drafted from the differences", () => {
  it("DC-30 AEGIS lists what changed part by part, a renamed or moved step counted once", () => {
    const before = partsOf(TEXT("QA decides on the stock within two days."));
    expect(changesBetween(before, partsOf(TEXT("QA decides on the stock within five days.", true))).map((c) => [c.where, c.how])).toEqual([["7.2 Deciding", "changed"], ["Appendix I: Checklist", "added"]]);
    expect(changesBetween(before, partsOf(TEXT("", false, 1))).map((c) => [c.where, c.how])).toEqual([["7.2 Deciding", "taken out"]]);
    expect(changesBetween(before, before)).toEqual([]);
  });

  it("DC-30 the author drafts the line of a new issue, Claude compares a PDF's words itself, and the line saved says Claude drafted it", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Handling of damaged deliveries" });
    words(w, issue, "1 Purpose This SOP sets out how a damaged delivery is handled. 7.2 Deciding QA decides on the stock within two days.");
    const next = openRevision(w.db, w.controller, document.code, w.author.id, "Changes 7.2.");
    saveSopText(w.db, w.author, next.id, TEXT("QA decides on the stock within five days."));
    const { ask, asked } = fakeClaude({ line: "Changes 7.2 Deciding: QA decides within five days, not two.", left_out: [{ part: "7.2 Deciding", text: "The days to decide go from two to five." }] });
    await expect(draftSummary(w.db, w.rep, next.id, ask)).rejects.toThrow("Only Document Control or the author drafts the change summary.");
    await expect(draftSummary(w.db, w.author, issue.id, ask)).rejects.toThrow(/approved issue is locked/);
    const d = await draftSummary(w.db, w.author, next.id, ask);
    expect(d.values).toEqual({ summary: "Changes 7.2 Deciding: QA decides within five days, not two." });
    expect(d.notes[0]).toBe(`Issue ${String(next.issue_no).padStart(2, "0")} or issue ${String(issue.issue_no).padStart(2, "0")} is a PDF, not written in AEGIS, so Claude compared their words itself: check the line against both.`);
    expect(d.notes[1]).toBe("The summary as saved leaves out 7.2 Deciding: The days to decide go from two to five.");
    expect(said(asked)).toContain("within two days");
    expect(said(asked)).toContain("within five days");
    expect(getIssue(w.db, next.id)!.change_summary).toBe("Changes 7.2.");
    correctChangeSummary(w.db, w.author, next.id, d.values.summary, "The line names what changed.", MODEL);
    expect(String(lastAudit(w.db).summary)).toContain(`The new line was drafted by Claude (${MODEL}); Dina Lotfy read it, edited it as needed and saved it.`);
    // A document with no Effective issue has nothing to compare with.
    const first = documentInReview(w, { title: "Handling of returned goods" });
    await expect(draftSummary(w.db, w.author, first.issue.id, ask)).rejects.toThrow(`${first.document.code} has no Effective issue to compare with, so its line is the first issue's.`);
  });
});

// ── DV-13 ──

const T_DEV = (w: World, over: Partial<DeviationInput> = {}): DeviationInput => ({
  planned: false, title: "Store temperature above 25 °C overnight", details: "Ahmed Samir found the logger at 29 °C between 01:00 and 05:00; Rania Fathy restarted the air conditioner.", department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
  origin: "internal", type: "procedure", foundAt: typed(0), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The air conditioner was restarted.", registered: "no", maker: "", extRef: "",
  lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "",
  batches: [{ product: "Satocal", batch: "2612A", quantity: "40 packs", expiry: "11/2028" }], ...over,
});

describe("DV-13 the structure of a root-cause analysis", () => {
  it("DV-13 its lead gets the questions of a five-whys and a cause-and-effect diagram, never a cause, with no one's name sent", async () => {
    const w = await makeWorld();
    const id = openDeviation(w.db, w.rep, T_DEV(w), h(0));
    const { ask, asked } = fakeClaude({
      first_why: "Why did the store go above 25 °C overnight?",
      branches: [{ category: "equipment", questions: ["Is the air conditioner's timer log kept?", "When was it last serviced?"] }, { category: "weather", questions: ["Was it hot?"] }, { category: "people", questions: [] }],
    });
    // Not yet its lead, Rania cannot see it; Quality can, but it is classified first.
    await expect(draftRootCause(w.db, w.rep2, id, ask)).rejects.toThrow("That deviation is not in your list.");
    await expect(draftRootCause(w.db, w.controller, id, ask)).rejects.toThrow("It is classified first, so that the investigation is in proportion to its risk.");
    classifyDeviation(w.db, w.approver, id, { class: "minor", reason: "No product left the store.", impact: "None.", others: "Only this store.", falsified: false, safety: false, authority: false, leadId: w.rep2.id }, h(2));
    await expect(draftRootCause(w.db, w.rep, id, ask)).rejects.toThrow("The investigation is written by its lead, its owner, Quality, Toll Manufacturing and pharmacovigilance.");
    const d = await draftRootCause(w.db, w.rep2, id, ask);
    expect(d.values).toEqual({
      i_method: `Five whys, from: Why did the store go above 25 °C overnight?\nAsk why again of each answer, up to five times, until the answer is something a procedure, a form, a screen or training can change.\n\nCause and effect, by the categories AEGIS trends:\n- ${CAUSES.equipment}: Is the air conditioner's timer log kept? When was it last serviced?`,
    });
    expect(d.notes[0]).toMatch(/^These are questions, not findings\./);
    const sent = said(asked);
    expect(sent).not.toContain("Ahmed Samir");
    expect(sent).not.toContain("Rania Fathy");
    expect(sent).toContain(`${MASK} found the logger at 29 °C`);
    expect(trailOf(w, "Drafted with Claude")?.summary).toBe(`Rania Fathy asked Claude to draft the root-cause questions of DEV-2026-001. Nothing was saved: the draft went to Rania Fathy's own form.`);
    // Saved by the lead, the journal says Claude drafted the method.
    saveInvestigation(w.db, w.rep2, id, { method: d.values.i_method }, h(3), MODEL);
    expect(journalOfRecord(w.db, id)[0].detail).toContain(`The method was drafted by Claude (${MODEL}); Rania Fathy read it, edited it as needed and saved it.`);
    const planned = openDeviation(w.db, w.controller, T_DEV(w, { planned: true, title: "Use the second store for one week", details: "The main store is repainted.", reason: "The main store is repainted for a week.", startsAt: typed(48), lasts: "One week", controls: "The second store is mapped.", immediate: "", batches: [] }), h(1));
    await expect(draftRootCause(w.db, w.controller, planned, ask)).rejects.toThrow("A planned deviation is approved, not investigated.");
  });
});

// ── GEN-11 ──

const complaintInput = (w: World, over: Partial<ComplaintInput> = {}): ComplaintInput => ({
  title: "Tablets broken in the blister", details: "Six of the thirty tablets were in pieces, said the pharmacist.", ownRef: "", ownerId: w.dm.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000",
  product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "On opening the pack, in Giza", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: typed(0), receiverId: 0, passedAt: "", number: "", ...over,
});
const cStep = (w: World, id: number, kind: ComplaintStepKind, hours: number, over: Record<string, unknown> = {}) =>
  complaintStep(w.db, w.controller, id, { kind, at: typed(hours), ref: COMPLAINT_STEPS[kind].ref ? "Letter 118" : "", detail: COMPLAINT_STEPS[kind].asks ? "As the record says." : "", untilOn: "", document: null, ...over }, h(hours));
function decidedComplaint(w: World) {
  const id = openComplaint(w.db, w.controller, complaintInput(w), T0);
  classifyComplaint(w.db, w.approver, id, { defect: "broken", class: "moderate", reason: "Wrong dose is possible, not serious.", hold: "no", authority: "no", authorityWhy: "One pack, and its batch meets its tests.", at: typed(1) }, h(1));
  saveFindings(w.db, w.controller, id, Object.fromEntries(FINDING_KEYS.map((k) => [k, `Looked at: ${k}.`])), h(48));
  finishComplaintReport(w.db, w.controller, id, { at: typed(48), document: null }, h(48));
  decideComplaint(w.db, w.approver, id, { justified: "yes", reason: "The blister machine broke them.", stock: "none", recall: "not_needed", ceo: "", at: typed(50) }, h(50));
  return id;
}
const PERSONAL = ["El Nour Pharmacy", "0100 000 0000", "Six of the thirty tablets"];

describe("GEN-11 closings, answers and reviews drafted for the person who signs", () => {
  it("GEN-11 the conclusion of a complaint ready to close, never with the complainant, their contact or their words; the journal says Claude drafted it", async () => {
    const w = await makeWorld();
    const id = decidedComplaint(w);
    const { ask, asked } = fakeClaude({ conclusion: "The blister machine broke the tablets; a CAPA puts it right.", gaps: ["The CAPA's result is not shown yet."] });
    await expect(draftConclusion(w.db, w.approver, "complaint", id, ask)).rejects.toThrow(/not ready to close yet/);
    for (const [kind, hours] of [["ack", 51], ["history", 51], ["maker_told", 51], ["replied", 55], ["shared", 56]] as const) cStep(w, id, kind, hours);
    openCapa(w.db, w.controller, { title: "Broken tablets", details: "Found by a complaint.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "complaint", sourceRef: getRecord(w.db, id)!.number, foundOn: TODAY, priority: "major", priorityReason: "A complaint confirmed it.", number: "", psmfNote: false, different: true }, TODAY);
    // Its owner is no Quality Approver: the conclusion is drafted for the approver who closes it.
    await expect(draftConclusion(w.db, w.dm, "complaint", id, ask)).rejects.toThrow("Your role does not allow this.");
    const d = await draftConclusion(w.db, w.approver, "complaint", id, ask);
    expect(d).toEqual({ values: { conclusion: "The blister machine broke the tablets; a CAPA puts it right." }, notes: ["Before closing: The CAPA's result is not shown yet."] });
    for (const x of PERSONAL) expect(said(asked)).not.toContain(x);
    expect(said(asked)).toContain("Satocal");
    closeComplaint(w.db, w.approver, id, d.values.conclusion, h(58), MODEL);
    expect(journalOfRecord(w.db, id)[0].detail).toBe(`The blister machine broke the tablets; a CAPA puts it right.\n\nThe conclusion was drafted by Claude (${MODEL}); Youssef Kamal read it, edited it as needed and saved it.`);
    expect(JSON.parse(String(trailOf(w, "Complaint closed")!.after_json))).toMatchObject({ drafted_with: `Claude (${MODEL})` });
    await expect(draftConclusion(w.db, w.approver, "complaint", id, ask)).rejects.toThrow(/not open for closing/);
    await expect(draftConclusion(w.db, w.approver, "recall", id, ask)).rejects.toThrow("Its conclusion is written by hand.");
  });

  it("GEN-11 the answer to the complainant is drafted once it is decided, from the findings alone, and saved with the replied step", async () => {
    const w = await makeWorld();
    const id = openComplaint(w.db, w.controller, complaintInput(w), T0);
    const { ask, asked } = fakeClaude({ text: "Thank you for telling us. The tablets of the batch were examined and the blister machine was found to break them. It is being put right." });
    await expect(draftReply(w.db, w.controller, id, ask)).rejects.toThrow("The complainant is answered once it is decided.");
    const decided = decidedComplaint(w);
    const d = await draftReply(w.db, w.controller, decided, ask);
    expect(d.values).toEqual({ detail: "What it says: Thank you for telling us. The tablets of the batch were examined and the blister machine was found to break them. It is being put right." });
    for (const x of PERSONAL) expect(said(asked)).not.toContain(x);
    cStep(w, decided, "replied", 55, { detail: d.values.detail, drafted: MODEL });
    expect(journalOfRecord(w.db, decided)[0].detail).toContain(`What the answer says was drafted by Claude (${MODEL}); Mona Adel read it, edited it as needed and saved it.`);
    // Another step never says so, even if the form sent it.
    cStep(w, decided, "shared", 56, { drafted: MODEL });
    expect(journalOfRecord(w.db, decided)[0].detail).not.toContain("Claude");
  });

  it("GEN-11 the note of a monthly review is drafted from its figures, with no one's name, by who may review it", async () => {
    const w = await makeWorld();
    openComplaint(w.db, w.controller, complaintInput(w, { title: "Ahmed Samir says the tablets are broken" }), T0);
    const { ask, asked } = fakeClaude({ note: "One complaint is open, none is late." });
    await expect(draftReviewNote(w.db, w.rep, "complaint", ask, h(1))).rejects.toThrow("Quality reviews the log.");
    await expect(draftReviewNote(w.db, w.controller, "deviation", ask, h(1))).rejects.toThrow("The QA Manager reviews the Deviation Log.");
    const d = await draftReviewNote(w.db, w.controller, "complaint", ask, h(1));
    expect(d.values).toEqual({ note: "One complaint is open, none is late." });
    expect(said(asked)).not.toContain("Ahmed Samir");
    expect(said(asked)).not.toContain("El Nour Pharmacy");
    complaintReview(w.db, w.controller, d.values.note, h(2), MODEL);
    expect(String(trailOf(w, "Complaint Log reviewed")!.summary)).toContain(`The note was drafted by Claude (${MODEL}); Mona Adel read it, edited it as needed and saved it.`);
    // The yearly summary waits for an approved plan, and for the year to end.
    await expect(draftYearSummary(w.db, w.controller, 2026, ask, h(1))).rejects.toThrow("There is no approved plan of 2026 to sum up.");
  });
});

// ── CC-10 ──

const changeRequest = (w: World, over: Partial<ChangeInput> = {}): ChangeInput => ({
  title: "Delivery notes checked on a tablet", details: "Laila Mansour asked that the store keeper tick each line on a tablet.", touches: "The delivery note, WHS003", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
  type: "process", todayIs: "Each line is ticked on paper.", reason: "Paper notes are lost.", external: false, wantedOn: "", number: "", ...over,
});

describe("CC-10 what else a change could touch", () => {
  it("CC-10 AEGIS names a part its type asks for that nobody assesses; Claude's point is kept only for a part nobody was asked about", async () => {
    const w = await makeWorld();
    const id = proposeChange(w.db, w.rep, changeRequest(w), TODAY);
    screenChange(w.db, w.controller, id, "", "", TODAY);
    const asked = ASKED_FOR.process;
    const notAsked = (Object.keys(AREAS) as Area[]).filter((a) => !asked.includes(a));
    const { ask, asked: sent } = fakeClaude({ points: [{ area: asked[0], text: "Asked already." }, { area: notAsked[0], text: "It could act here." }, { area: notAsked[0], text: "Twice." }] });
    await expect(checkChangeReach(w.db, w.dm, id, ask)).rejects.toThrow(/not being assessed/);
    classifyChange(w.db, w.approver, id, { class: "minor", reason: "By what it can do to a patient.", asked: Object.fromEntries(asked.map((a) => [a, w.author.id])) }, TODAY);
    await expect(checkChangeReach(w.db, w.rep, id, ask)).rejects.toThrow("Its owner, or Quality, checks what else the change touches.");
    const advice = await checkChangeReach(w.db, w.dm, id, ask);
    expect(advice.points).toEqual([{ where: AREAS[notAsked[0]], text: "It could act here.", by: "Claude", href: expect.any(String) }]);
    expect(said(sent)).not.toContain("Laila Mansour");
    expect(said(sent)).toContain(`${MASK} asked that the store keeper`);
    // Its type corrected while it is assessed: a part the new type always asks for, that nobody assesses, is named by AEGIS.
    editChange(w.db, w.dm, id, changeRequest(w, { type: "product" }), "It changes the product's pack.", TODAY);
    const own = (await checkChangeReach(w.db, w.dm, id, null)).points;
    expect(own.map((p) => [p.where, p.by])).toEqual(ASKED_FOR.product.filter((a) => !asked.includes(a)).map((a) => [AREAS[a], "AEGIS"]));
    expect(changeOf(w.db, id).type).toBe("product");
    expect(assessmentsOf(w.db, id).map((a) => a.area).sort()).toEqual([...asked].sort());
  });
});

// ── AU-13 ──

async function programme() {
  const w = await makeWorld();
  addProcesses(w.db, w.controller, T0);
  saveArea(w.db, w.controller, null, { name: "Delta Pharma", kind: "third", department: "", pv: false }, "", T0);
  for (const u of [w.author, w.dm]) addAuditor(w.db, w.controller, { userId: u.id, name: "", firm: "", training: "QAS011 and audit technique, 2 December 2026." }, T0);
  return w;
}
const auditInput = (w: World, over: Partial<AuditInput> = {}): AuditInput => ({
  type: "for_cause", areaId: areas(w.db).find((a) => a.name === "Storage and distribution (the store)")!.id, year: 0, month: 0, followsId: 0, cause: "Two complaints about warm stock in one month.", objectives: "To see whether the store keeps its temperature.", criteria: "GSDP section 15; the store procedures.",
  leadId: auditors(w.db).find((a) => a.name === "Laila Mansour")!.id, ownerId: 0, auditeeId: w.rep2.id, contact: "", startsOn: "2026-12-16", endsOn: "", number: "", ownRef: "", issueId: null, reason: "", ...over,
});
const prepared = (w: World, id: number, over: Partial<PrepareInput> = {}): PrepareInput => {
  const a = auditLine(w.db, getRecord(w.db, id)!).audit;
  return { objectives: a.objectives, criteria: a.criteria, auditeeId: a.auditee_id ?? 0, contact: a.contact, startsOn: a.starts_on ?? "", endsOn: a.ends_on ?? "", risks: "Records written late; Rania Fathy works alone at weekends.", sampling: "Ten records of the last year.", agenda: "09:00 opening, 15:00 closing.", checklist: "", ...over };
};
const aStep = (w: World, id: number, kind: keyof typeof AUDIT_STEPS, hours: number) =>
  auditStep(w.db, w.controller, id, { kind, at: typed(hours), ref: AUDIT_STEPS[kind].ref ? "Letter 118" : "", detail: AUDIT_STEPS[kind].asks ? "As the record says." : "", findingId: 0, document: null }, h(hours));

describe("AU-13 an audit report checked, and its checklist drafted", () => {
  it("AU-13 the checklist is drafted from what the preparation says, before the audit begins, and saved with the preparation", async () => {
    const w = await programme();
    const id = openAudit(w.db, w.controller, auditInput(w), T0);
    savePreparation(w.db, w.controller, id, prepared(w, id), "", h(1));
    const { ask, asked } = fakeClaude({ questions: ["Is the store's temperature read every day? (GSDP 15.2)", "  Who reads it at weekends?  "] });
    // Its auditee sees the audit but does not prepare it; someone else does not see it at all.
    await expect(draftChecklist(w.db, w.rep2, id, ask)).rejects.toThrow("An audit is prepared by its auditors and Quality.");
    await expect(draftChecklist(w.db, w.rep, id, ask)).rejects.toThrow("That audit is not in your list.");
    const d = await draftChecklist(w.db, w.controller, id, ask);
    expect(d.values).toEqual({ checklist: "Is the store's temperature read every day? (GSDP 15.2)\nWho reads it at weekends?" });
    expect(said(asked)).not.toContain("Rania Fathy");
    expect(said(asked)).toContain("GSDP section 15");
    savePreparation(w.db, w.controller, id, prepared(w, id, { checklist: d.values.checklist }), "The checklist is written.", h(2), MODEL);
    expect(journalOfRecord(w.db, id)[0].detail).toContain(`The checklist was drafted by Claude (${MODEL}); Mona Adel read it, edited it as needed and saved it.`);
    // Saved again with the same checklist, the new entry does not say Claude drafted it.
    savePreparation(w.db, w.controller, id, prepared(w, id, { checklist: d.values.checklist, agenda: "09:30 opening, 15:00 closing." }), "The agenda moved.", h(3), MODEL);
    expect(journalOfRecord(w.db, id)[0].detail).not.toContain("Claude");
    confirmIndependent(w.db, w.dm, id, auditLine(w.db, getRecord(w.db, id)!).team[0].id, "", null, h(3));
    aStep(w, id, "notice", 4);
    aStep(w, id, "opening", 47);
    await expect(draftChecklist(w.db, w.controller, id, ask)).rejects.toThrow("It has begun, so its preparation is never rewritten.");
  });

  it("AU-13 AEGIS names a requirement cited by no number and a missing conclusion; Claude's points are kept only for the report's own findings", async () => {
    const w = await programme();
    const id = openAudit(w.db, w.controller, auditInput(w), T0);
    savePreparation(w.db, w.controller, id, prepared(w, id, { checklist: "Is each record complete?" }), "", h(1));
    confirmIndependent(w.db, w.dm, id, auditLine(w.db, getRecord(w.db, id)!).team[0].id, "", null, h(1));
    aStep(w, id, "notice", 2);
    const { ask, asked } = fakeClaude({ points: [{ finding: 1, text: "The evidence does not show a gap." }, { finding: 0, text: "The conclusion does not fit a major finding." }, { finding: 7, text: "No such finding." }] });
    await expect(checkAuditReport(w.db, w.controller, id, ask)).rejects.toThrow("The report is written once the audit has begun.");
    aStep(w, id, "opening", 47);
    await expect(checkAuditReport(w.db, w.controller, id, ask)).rejects.toThrow(/Write the findings, or the conclusion, first/);
    addFinding(w.db, w.controller, id, { grade: "major", text: "Temperatures were written late by Rania Fathy.", evidence: "Record 12 of 3 December.", requirement: "GSDP 15.2", disagreed: "", at: typed(50) }, h(50));
    addFinding(w.db, w.controller, id, { grade: "minor", text: "The store has no written cleaning plan.", evidence: "Asked on the day.", requirement: "The store procedures", disagreed: "", at: typed(50) }, h(50));
    const advice = await checkAuditReport(w.db, w.controller, id, ask);
    expect(advice.points.map((p) => [p.where, p.by, p.text])).toEqual([
      ["F02", "AEGIS", "Its requirement names no procedure, clause or law by number, so nobody can check the finding against it."],
      ["The report", "AEGIS", "The conclusion is not written yet."],
      ["F01", "Claude", "The evidence does not show a gap."],
      ["The report", "Claude", "The conclusion does not fit a major finding."],
    ]);
    expect(said(asked)).not.toContain("Rania Fathy");
    expect(trailOf(w, "Checked with Claude")?.summary).toMatch(/^Mona Adel asked Claude to check the report of AUD-/);
    saveReport(w.db, w.controller, id, { sampled: "Ten records of 2026.", outcome: "The store follows its procedures, with the gaps below." }, h(56));
    expect((await checkAuditReport(w.db, w.controller, id, null)).points.map((p) => p.where)).toEqual(["F02"]);
    // Its auditee sees the audit but does not check its report; someone else does not see it at all.
    await expect(checkAuditReport(w.db, w.rep2, id, ask)).rejects.toThrow("Its auditors, Quality and its approver check the report.");
    await expect(checkAuditReport(w.db, w.rep, id, ask)).rejects.toThrow("That audit is not in your list.");
  });
});

// ── RC-11 ──

describe("RC-11 the Authority's recall letter read into its form", () => {
  it("RC-11 the letter is kept as evidence, and the journal says when Claude filled the form from it and who checked it", async () => {
    const w = await makeWorld();
    const id = openRecall(w.db, w.controller, {
      title: "Tablets that do not dissolve", details: "Twelve-month stability: 61 per cent dissolved.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
      type: "voluntary", source: "stability", sourceRef: "Stability report 12 of 2026", foundOn: TODAY, product: "Satocal", strength: "500 mg", form: "Tablet", pack: "30 tablets", maker: "Delta Pharma", letterRef: "", letterAt: "", startedAt: "", number: "", class: "", level: "", tellHours: "", doneDays: "",
    }, T0);
    saveBatch(w.db, w.controller, id, null, { batch: "2611A", expiry: "06/2028", madeOn: "2026-06-01", made: "10000", released: "9900" }, T0);
    joinTeam(w.db, w.controller, id, "pv", w.reviewer.id, T0);
    saveHazard(w.db, w.reviewer, id, Object.fromEntries(HAZARD_KEYS.map((k) => [k, "Looked at, and written in the report."])), T0);
    decideRecall(w.db, w.approver, id, { recall: "yes", class: "II", level: "", reason: "It may not work as it should.", ceo: "Dr. Adel Fouad", at: typed(1) }, h(1));
    const sha = storePdf(w, "EDA letter 5001");
    recordAuthorityClass(w.db, w.controller, id, { class: "I", level: "", tellHours: "", doneDays: "", ref: "EDA 5001", at: typed(30), reason: "It sets class I.", document: { title: "EDA letter 5001", sha256: sha }, filledWith: MODEL }, h(30));
    expect(journalOfRecord(w.db, id)[0].detail).toContain(`Claude (${MODEL}) filled the empty boxes of the form from EDA letter 5001; Mona Adel checked them and recorded it.`);
    expect(evidenceOf(w.db, id)).toEqual([expect.objectContaining({ title: "EDA letter 5001", sha256: sha })]);
    const trail = w.db.prepare("SELECT after_json FROM audit_events WHERE action LIKE 'The Authority set%' ORDER BY seq DESC LIMIT 1").get() as { after_json: string };
    expect(JSON.parse(trail.after_json)).toMatchObject({ letter: "EDA 5001", document: "EDA letter 5001", filled_with: `Claude (${MODEL})` });
    // The screen's letter box is one the reader may fill: it is not named "reason", which it never fills.
    const page = readFileSync("app/(app)/navigator/recall/[number]/page.tsx", "utf8");
    expect(page).toContain('name="letterSays"');
    expect(readFileSync("app/(app)/navigator/recall/actions.ts", "utf8")).toContain('reason: text(form, "letterSays")');
  });
});

// ── GEN-12 ──

/** One report behind the one door, as a representative sends it. */
const REPORT = (n: number, over: Partial<SendInput> = {}): SendInput => ({
  draft: `a-draft-number-${n}`, words: "Ahmed Samir says a pharmacy found broken Satocal tablets in a blister.", harm: "no", sure: false, again: true, who: "", phone: "", product: "Satocal", batch: "2611A", noProduct: false, happenedOn: "", place: "Giza", photo: null, ...over,
});
const sent = (w: World, n: number, over: Partial<SendInput> = {}) => (sendReport(w.db, w.rep, REPORT(n, over), h(0)) as { number: string }).number;

describe("GEN-12 What is this? on the page a report is sorted on", () => {
  it("GEN-12 Claude names one of the ways a report can go, with why and a title, no name is sent, and only Quality asks", async () => {
    const w = await makeWorld();
    const number = sent(w, 1);
    const { ask, asked } = fakeClaude({ way: "complaint", why: "A pharmacy says the tablets are broken.", title: "Broken Satocal tablets in the blister", safety: false });
    expect(await whatIsThis(w.db, w.controller, number, ask)).toEqual({ way: "complaint", name: "A complaint", why: "A pharmacy says the tablets are broken.", title: "Broken Satocal tablets in the blister", safety: false });
    expect(said(asked)).toContain("broken Satocal tablets");
    expect(said(asked)).not.toContain("Ahmed Samir");
    // A way that is none of the four is dropped: Quality chooses itself.
    expect(await whatIsThis(w.db, w.controller, number, fakeClaude({ way: "recall", why: "x", title: "Smudged label", safety: true }).ask)).toEqual({ way: null, name: "", why: "", title: "Smudged label", safety: true });
    await expect(whatIsThis(w.db, w.rep, number, ask)).rejects.toThrow("Your role does not allow this.");
    await expect(whatIsThis(w.db, w.controller, number, null)).rejects.toThrow(/needs Claude's key/);
    // Harm is asked of the person by AEGIS itself, and never waits for Claude (RP-02).
    expect([harmWord("The patient was taken to hospital after the second dose."), harmWord("المريض عنده حساسية بعد الجرعة"), harmWord("The label was smudged.")]).toEqual(["hospital", "حساسية", ""]);
  });

  it("GEN-12 RP-04 a record opened with the title Claude suggested says so in its journal; one typed by hand says nothing", async () => {
    const w = await makeWorld();
    const sort = (n: number, drafted: string | null) => sortReport(w.db, w.controller, sent(w, n), {
      way: "complaint", level: "minor", words: "It does not reach the patient.", joined: "", seen: 0, title: "Broken Satocal tablets in the blister", ownerId: w.controller.id, product: "Satocal", batch: "2611A", fromKind: "pharmacy", sample: "none", safety: "none",
      against: "", department: "", registered: "", type: "", hold: "", holdNote: "", lasted: "", highest: "", lowest: "", condition: "", stage: "", placed: "", quantity: "", unit: "", drafted,
    }, h(1)).record!.id;
    expect(journalOfRecord(w.db, sort(1, MODEL)).find((e) => e.comment === "Title suggested by Claude")!.detail).toBe(`The title was drafted by Claude (${MODEL}); Mona Adel read it, edited it as needed and saved it.`);
    expect(journalOfRecord(w.db, sort(2, null)).map((e) => e.comment)).not.toContain("Title suggested by Claude");
  });
});

// ── IM-12 ──

async function quality() {
  const w = await makeWorld();
  loadStart(w.db, w.approver, w.controller.id);
  return w;
}
const typeOf = (w: World, name: string) => issueTypes(w.db, true).find((t) => t.name === name)!;
const field = (w: World, type: string, label: string) => fieldsOf(w.db, typeOf(w, type).id, true).find((f) => f.label === label)!.id;

describe("IM-12 an issue caught up, and its conclusion drafted", () => {
  it("IM-12 anyone who may read it is caught up in at most five lines, with no one's name, contact or number sent", async () => {
    const w = await quality();
    const id = raiseIssue(w.db, w.rep, {
      typeId: typeOf(w, "Quality problem").id, subject: "Sample fridge left open", details: "Ahmed Samir found it open at 08:30; call him on 0100 222 3333.", companyId: null, contactId: null, severityId: null, categoryId: null, productId: null,
      values: { [field(w, "Quality problem", "Day it was found")]: TODAY },
    }, TODAY);
    const points = Array.from({ length: 7 }, (_, i) => ({ where: i ? "What is waiting" : "Where it stands", text: `Point ${i + 1}.` }));
    const { ask, asked } = fakeClaude({ points });
    const a = await catchUp(w.db, w.controller, id, ask);
    expect(a.points).toHaveLength(5);
    expect(a.points[0]).toEqual({ where: "Where it stands", text: "Point 1.", by: "Claude" });
    for (const x of ["Ahmed Samir", "0100 222 3333", "Mona Adel"]) expect(said(asked)).not.toContain(x);
    expect((await catchUp(w.db, w.controller, id, null)).note).toMatch(/needs its key/);
  });

  it("IM-12 its conclusion is drafted once its actions are done and its questions answered, and the journal says Claude drafted it", async () => {
    const w = await quality();
    const id = raiseIssue(w.db, w.rep, {
      typeId: typeOf(w, "Quality problem").id, subject: "Sample fridge left open", details: "The fridge was found open at 08:30.", companyId: null, contactId: null, severityId: null, categoryId: null, productId: null,
      values: { [field(w, "Quality problem", "Day it was found")]: TODAY },
    }, TODAY);
    const { ask } = fakeClaude({ conclusion: "The fridge's seal was worn and is replaced; no product was affected." });
    await expect(draftIssueConclusion(w.db, w.approver, id, ask)).rejects.toThrow("Its actions are still open, so it is not cleared yet.");
    for (let n = 0; n < 20; n++) {
      const out = actionsOf(w.db, id).filter((x) => x.status === "issued");
      if (!out.length) break;
      for (const x of out) completeAction(w.db, getUser(w.db, x.owner_id)!, x.id, `Done: ${x.title}.`, null, TODAY);
    }
    await expect(draftIssueConclusion(w.db, w.approver, id, ask)).rejects.toThrow("Answer what it still asks for first.");
    const i = getQualityIssue(w.db, id)!;
    editIssue(w.db, w.controller, id, {
      subject: i.subject, details: i.details, companyId: i.company_id, contactId: i.contact_id, priority: i.priority, severityId: i.severity_id, categoryId: i.category_id, productId: i.product_id,
      values: { ...Object.fromEntries(valuesOf(w.db, i).map((v) => [v.id, v.value])), [field(w, "Quality problem", "Root cause")]: "The seal is worn.", [field(w, "Quality problem", "Is a product affected?")]: "No" },
      statusId: i.status_id, handlerId: i.handler_id, targetOn: i.target_on, followUpOn: i.follow_up_on,
    }, "The answers of the investigation.");
    await expect(draftIssueConclusion(w.db, w.controller, id, ask)).rejects.toThrow(/closed by a Quality Approver/);
    const d = await draftIssueConclusion(w.db, w.approver, id, ask);
    expect(d.values).toEqual({ conclusion: "The fridge's seal was worn and is replaced; no product was affected." });
    clearIssue(w.db, w.approver, id, d.values.conclusion, MODEL);
    expect(journalOfIssue(w.db, id)[0].detail).toContain(`The conclusion was drafted by Claude (${MODEL}); Youssef Kamal read it, edited it as needed and saved it.`);
  });
});

// ── NV-11 ──

describe("NV-11 the scans made searchable", () => {
  it("NV-11 each night Claude reads the scans' words for the search alone; each try is in the audit trail, so a scan is tried once", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    words(w, issue, "");
    const hash = issue.effective_sha256 ?? issue.file_sha256;
    expect(SCANS_A_NIGHT).toBe(20);
    expect(scansWaiting(w.db)).toEqual([{ hash, name: `${document.code} issue ${String(issue.issue_no).padStart(2, "0")}`, size: expect.any(Number) }]);
    expect(await readScans(w.db, filesDir(w.dataDir), null)).toBe("1 scans wait: Claude's key is not on this server");
    const { ask, asked } = fakeClaude({ text: "1 Purpose\n\nThis SOP sets out how SOPs are written." });
    expect(await readScans(w.db, filesDir(w.dataDir), ask)).toBe("1 scans read by Claude, 0 could not be");
    expect(asked[0].task).toBe("read");
    expect((asked[0].content[0] as { type: string }).type).toBe("document");
    expect(said(asked)).not.toContain("Youssef Kamal");
    expect((w.db.prepare("SELECT content FROM file_texts WHERE sha256 = ?").get(hash) as { content: string }).content).toContain("This SOP sets out how SOPs are written.");
    expect(trailOf(w, "Scan read by Claude")).toMatchObject({ entity: "file", entity_ref: hash });
    expect(getIssue(w.db, issue.id)).toEqual(issue);
    expect(await readScans(w.db, filesDir(w.dataDir), ask)).toBe("no scan waits");
    expect(asked).toHaveLength(1);
  });

  it("NV-11 a scan with no words Claude can read stays a scan, and is not sent again", async () => {
    const w = await makeWorld();
    const { issue } = effectiveDocument(w);
    words(w, issue, "");
    const { ask, asked } = fakeClaude({ text: "   " });
    expect(await readScans(w.db, filesDir(w.dataDir), ask)).toBe("0 scans read by Claude, 1 could not be");
    expect(trailOf(w, "Scan not read by Claude")?.summary).toMatch(/found no words in the scan of .* It stays a scan\./);
    expect(scansWaiting(w.db)).toEqual([]);
    expect(await readScans(w.db, filesDir(w.dataDir), ask)).toBe("no scan waits");
    expect(asked).toHaveLength(1);
  });
});
