import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { attachDraftFile, openRevision, reviewsOf, recordReview, sendForReview } from "../src/lib/documents.ts";
import { num, setParam } from "../src/lib/settings.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addDays, cairoDay } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { addToMatrix, completeByQuality, confirmRead, getTraining, outbox, recordAssessment, runRefresher, trainingOf } from "../src/lib/training.ts";
import {
  attemptsOf, CERT_WARN_DAYS, certificateState, expiringCertificates, getCertificate, validUntil, listCertificates, markAttempt, markedPaper, paperOf, placesToRead, recordRetraining, retrainedLately, retrainingAfter, startAttempt,
  testFigures, turnOf, waitingRetraining, withdrawCertificate, type Attempt,
} from "../src/lib/training-attempts.ts";
import {
  approveTest, getTest, issuesMissingTest, mayReadAnswers, needFor, questionsOf, removeQuestion, returnTest, saveQuestion, sendTest, stopTest, writeTest, type QuestionInput,
} from "../src/lib/training-tests.ts";
import { actorOf, disableUser, grantRole, type User } from "../src/lib/users.ts";
import type { Db } from "../src/lib/store/db.ts";
import { approve, auditActions, beforeSchema10, effectiveDocument, givePassword, lastAudit, makeWorld, PASSWORD, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

// TR-22: the certificate page is rendered as the person who opens it, with the store and the person given here.
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as unknown as User }));
vi.mock("../src/server/context.ts", async (original) => ({ ...(await original<typeof import("../src/server/context.ts")>()), db: () => signedIn.store, requireUser: async () => signedIn.user }));
// Home's "What is this?" (GEN-12) asks the browser's router, which a page rendered here has not got.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "aegis_lang" ? { value: "en" } : undefined) }), headers: async () => new Headers() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));

const question = (n: number, patch: Partial<QuestionInput> = {}): QuestionInput => ({
  text: `Question number ${n}?`, place: `Section ${n}`, many: false, answers: [{ text: `Right ${n}`, right: true }, { text: `Wrong ${n}a`, right: false }, { text: `Wrong ${n}b`, right: false }], ...patch,
});

/** The PV SOP, read by every Medical Representative, so that both reps have it open. */
function pvSop(w: World) {
  const made = effectiveDocument(w, { department: "PV", title: "Handling of adverse event reports", retention: "pv_document" });
  addToMatrix(w.db, w.approver, "Medical Representative", made.document.id, "Every rep reports adverse events.", TODAY);
  return made;
}

/** A draft by the document controller, with this many questions. */
function draft(w: World, issueId: number | null, count = 5): number {
  const test = writeTest(w.db, w.controller, issueId);
  for (let n = questionsOf(w.db, test).length + 1; n <= count; n++) saveQuestion(w.db, w.controller, test, null, question(n));
  return test;
}

async function inUse(w: World, issueId: number | null, count = 5, ask = count): Promise<number> {
  const test = draft(w, issueId, count);
  sendTest(w.db, w.controller, test, ask, "The text of the test.");
  await approveTest(w.db, w.fresh(w.approver), test, PASSWORD);
  return test;
}

/** The world most tests need: the SOP with its five-question test in use, and passwords for those who sign. */
async function tested(count = 5, ask = count) {
  const w = await makeWorld();
  const { document, issue } = pvSop(w);
  for (const u of [w.approver, w.rep, w.rep2]) await givePassword(w, u);
  const test = await inUse(w, issue.id, count, ask);
  const item = (u: User) => trainingOf(w.db, u.id).find((t) => t.status === "open")!;
  return { w, document, issue, test, item };
}

/** Ticks for an attempt: the first `wrong` questions answered wrongly, the rest rightly, as the person would on screen. */
function ticks(w: World, attempt: Attempt, wrong: number): Map<number, number[]> {
  const all = new Map(questionsOf(w.db, attempt.test_id).map((q) => [q.id, q]));
  return new Map(attempt.paper.map((p, i) => {
    const places = p.order.flatMap((a, n) => (all.get(p.q)!.answers[a].right === i >= wrong ? [n] : []));
    return [p.q, i >= wrong ? places : places.slice(0, 1)];
  }));
}
function sit(w: World, user: User, trainingId: number, wrong: number): Attempt {
  const attempt = startAttempt(w.db, user, trainingId);
  return markAttempt(w.db, user, attempt.id, ticks(w, attempt, wrong));
}
const retrain = { givenOn: cairoDay(), trainer: "Salma Hegazy", covered: "Section 1 read together.", raisedOn: "" };

describe("TR-14 writing and approving a test", () => {
  it("TR-14 Quality writes it for one issue; nobody else can", async () => {
    const w = await makeWorld();
    const { issue } = pvSop(w);
    for (const u of [w.rep, w.dm, w.reviewer, w.inspector]) expect(() => writeTest(w.db, u, issue.id)).toThrow(/role does not allow/);
    const test = writeTest(w.db, w.controller, issue.id);
    expect(getTest(w.db, test)).toMatchObject({ code: "PVS001", issue_no: 1, version: 1, status: "draft", writer: "Mona Adel" });
    expect(() => writeTest(w.db, w.approver, issue.id)).toThrow(/already being written/);
    expect(() => saveQuestion(w.db, w.rep, test, null, question(1))).toThrow(/role does not allow/);
    expect(lastAudit(w.db)).toMatchObject({ action: "Training test started", actor_name: "Mona Adel" });
  });

  it("TR-14 a question has its words, its place, two to six answers, and a right one among wrong ones", async () => {
    const w = await makeWorld();
    const test = writeTest(w.db, w.controller, pvSop(w).issue.id);
    const save = (patch: Partial<QuestionInput>) => () => saveQuestion(w.db, w.controller, test, null, question(1, patch));
    const a = (text: string, right = false) => ({ text, right });
    expect(save({ text: " " })).toThrow(/write the question/);
    expect(save({ place: "" })).toThrow(/where the answer is/);
    expect(save({ answers: [a("Only one", true)] })).toThrow(/2 to 6 answers/);
    expect(save({ answers: "abcdefg".split("").map((t, i) => a(t, !i)) })).toThrow(/2 to 6 answers/);
    expect(save({ answers: [a("Yes", true), a("yes")] })).toThrow(/same thing/);
    expect(save({ answers: [a("Yes"), a("No")] })).toThrow(/mark the right answer/);
    expect(save({ answers: [a("Yes", true), a("No", true), a("Maybe")] })).toThrow(/Only one answer can be right/);
    expect(save({ many: true, answers: [a("Yes", true), a("No", true)] })).toThrow(/must be wrong/);
    expect(save({ answers: [a("Yes", true), a("No"), a("", true)] })).toThrow(/no words/);
    expect(questionsOf(w.db, test)).toHaveLength(0);
    save({})();
    expect(save({ text: "QUESTION NUMBER 1?" })).toThrow(/already in the test/);
  });

  it("TR-14 it goes for approval with five questions or more, and is locked from then on", async () => {
    const w = await makeWorld();
    const test = draft(w, pvSop(w).issue.id, 4);
    expect(() => sendTest(w.db, w.controller, test, 4, "")).toThrow(/at least 5 questions. This one has 4/);
    const fifth = saveQuestion(w.db, w.controller, test, null, question(5));
    removeQuestion(w.db, w.controller, fifth);
    expect(() => sendTest(w.db, w.controller, test, 5, "")).toThrow(/at least 5/);
    const last = saveQuestion(w.db, w.controller, test, null, question(5));
    saveQuestion(w.db, w.controller, test, null, question(6));
    expect(() => sendTest(w.db, w.controller, test, 7, "")).toThrow(/between 5 and 6/);
    sendTest(w.db, w.controller, test, 5, "");
    expect(() => saveQuestion(w.db, w.controller, test, last, question(5, { place: "Section 9" }))).toThrow(/Return it first/);
    expect(() => w.db.prepare("UPDATE tt_questions SET place = 'x' WHERE id = ?").run(last)).toThrow(/only while the test is a draft/);
    expect(() => returnTest(w.db, w.approver, test, "")).toThrow(/reason/);
    returnTest(w.db, w.approver, test, "Question 5 is not clear.");
    expect(getTest(w.db, test)).toMatchObject({ status: "draft", returned_note: "Question 5 is not clear." });
    saveQuestion(w.db, w.controller, test, last, question(5, { place: "Section 9" }));
  });

  it("TR-14 a Quality Approver who wrote none of it signs with the password", async () => {
    const w = await makeWorld();
    const { issue } = pvSop(w);
    await givePassword(w, w.approver);
    const test = draft(w, issue.id);
    sendTest(w.db, w.controller, test, 5, "");
    await expect(approveTest(w.db, w.controller, test, PASSWORD)).rejects.toThrow(/role does not allow/);
    await expect(approveTest(w.db, w.fresh(w.approver), test, "not my password")).rejects.toThrow(/Nothing was signed/);
    expect(getTest(w.db, test)!.status).toBe("ready");
    expect(lastAudit(w.db).action).toBe("Signature refused");
    const signed = await approveTest(w.db, w.fresh(w.approver), test, PASSWORD);
    expect(signed).toMatchObject({ status: "approved", approver: "Youssef Kamal", statement: "I have read every question and its right answer, and I approve the test of PVS001 issue 01, version 1." });
    expect(lastAudit(w.db).summary).toMatch(/Meaning: approval of the test/);
    expect(() => w.db.prepare("UPDATE tt_tests SET statement = 'x' WHERE id = ?").run(test)).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM tt_tests WHERE id = ?").run(test)).toThrow(/never deleted/);
  });

  it("TR-14 whoever wrote even one question cannot approve it, in the app or in the store", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    const test = draft(w, pvSop(w).issue.id, 4);
    saveQuestion(w.db, w.fresh(w.approver), test, null, question(5));
    sendTest(w.db, w.controller, test, 5, "");
    await expect(approveTest(w.db, w.fresh(w.approver), test, PASSWORD)).rejects.toThrow(/wrote none of it/);
    expect(() => w.db.prepare("UPDATE tt_tests SET status = 'approved', approved_by = ?, approved_at = 'x' WHERE id = ?").run(w.approver.id, test)).toThrow(/did not write it/);
  });

  it("TR-14 a change is a new version that starts from the last, says what changed, and replaces it", async () => {
    const { w, issue, test } = await tested();
    expect(() => saveQuestion(w.db, w.controller, test, null, question(9))).toThrow(/Write its next version/);
    const next = writeTest(w.db, w.controller, issue.id);
    expect(questionsOf(w.db, next).map((q) => q.text)).toEqual(questionsOf(w.db, test).map((q) => q.text));
    expect(() => sendTest(w.db, w.controller, next, 5, "")).toThrow(/what changed/);
    sendTest(w.db, w.controller, next, 5, "Question 2 reworded.");
    expect(getTest(w.db, test)!.status).toBe("approved"); // in use until the new one is signed
    await approveTest(w.db, w.fresh(w.approver), next, PASSWORD);
    expect(getTest(w.db, next)).toMatchObject({ status: "approved", version: 2 });
    expect(getTest(w.db, test)).toMatchObject({ status: "retired", retired_reason: "Replaced by version 2." });
  });
});

describe("TR-15 a test before the signature", () => {
  it("TR-15 a document with a test is signed only after it is passed; one without is signed as before", async () => {
    const { w, item } = await tested();
    const mine = item(w.rep);
    await expect(confirmRead(w.db, w.fresh(w.rep), mine.id, PASSWORD)).rejects.toThrow(/test comes first/);
    expect(() => recordAssessment(w.db, w.approver, mine.id, 100)).toThrow(/No score is entered by hand/);
    sit(w, w.rep, mine.id, 0);
    const done = await confirmRead(w.db, w.fresh(w.rep), mine.id, PASSWORD);
    expect(done).toMatchObject({ status: "done", score: 100, statement: "I have read and understood PVS001 issue 01." });
    const plain = effectiveDocument(w, { title: "Field coaching" });
    addToMatrix(w.db, w.approver, "Medical Representative", plain.document.id, "Reps follow it.", TODAY);
    const other = trainingOf(w.db, w.rep.id).find((t) => t.issue_id === plain.issue.id)!;
    expect(needFor(w.db, other)).toEqual({ state: "none" });
    expect(await confirmRead(w.db, w.fresh(w.rep), other.id, PASSWORD)).toMatchObject({ status: "done" });
  });

  it("TR-15 once an issue has a test, a later issue waits for its own", async () => {
    const { w, document, test } = await tested();
    const rev = openRevision(w.db, w.controller, document.code, w.author.id, "New reporting form.");
    attachDraftFile(w.db, w.controller, rev.id, storePdf(w, "pv 2"));
    sendForReview(w.db, w.controller, rev.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, rev.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, rev.id));
    const early = draft(w, rev.id);
    sendTest(w.db, w.controller, early, 5, "For issue 02.");
    await expect(approveTest(w.db, w.fresh(w.approver), early, PASSWORD)).rejects.toThrow(/issue is approved first/);
    approve(w, rev.id, "2026-12-24", TODAY);
    expect(issuesMissingTest(w.db)).toMatchObject([{ code: "PVS001", issue_no: 2, waiting: 2 }]);
    const mine = trainingOf(w.db, w.rep.id).find((t) => t.issue_id === rev.id)!;
    expect(needFor(w.db, mine).state).toBe("missing");
    await expect(confirmRead(w.db, w.fresh(w.rep), mine.id, PASSWORD)).rejects.toThrow(/still writing the test/);
    expect(todoFor(w.db, w.fresh(w.controller), TODAY).map((t) => t.key)).toContain(`test-missing:${rev.id}`);
    await approveTest(w.db, w.fresh(w.approver), early, PASSWORD);
    expect(issuesMissingTest(w.db)).toHaveLength(0);
    expect(needFor(w.db, mine).state).toBe("test");
    expect(getTest(w.db, test)!.status).toBe("approved"); // issue 01 stays in force until the 24th
  });

  it("TR-15 the writer and the approver of a test sign without it, and the statement says so", async () => {
    const { w, document } = await tested();
    await givePassword(w, w.controller);
    addToMatrix(w.db, w.approver, "QA Specialist", document.id, "Quality follows it.", TODAY);
    addToMatrix(w.db, w.approver, "Quality Manager", document.id, "Quality follows it.", TODAY);
    const open = (u: User) => trainingOf(w.db, u.id).find((t) => t.status === "open")!;
    expect(() => startAttempt(w.db, w.controller, open(w.controller).id)).toThrow(/know the answers/);
    const wrote = await confirmRead(w.db, w.fresh(w.controller), open(w.controller).id, PASSWORD);
    const approved = await confirmRead(w.db, w.fresh(w.approver), open(w.approver).id, PASSWORD);
    expect(wrote.statement).toMatch(/I wrote its test, so I was not tested with it\.$/);
    expect(approved.statement).toMatch(/I approved its test, so I was not tested with it\.$/);
    expect(listCertificates(w.db, w.fresh(w.approver))).toHaveLength(0);
  });

  it("TR-15 only a Quality Approver takes a test off a document, with a reason; then it is signed without one", async () => {
    const { w, test, item } = await tested();
    expect(() => stopTest(w.db, w.controller, test, "Not needed any more.")).toThrow(/role does not allow/);
    expect(() => stopTest(w.db, w.approver, test, "")).toThrow(/reason/);
    stopTest(w.db, w.approver, test, "The document is for information only.");
    expect(needFor(w.db, item(w.rep))).toEqual({ state: "none" });
    expect(await confirmRead(w.db, w.fresh(w.rep), item(w.rep).id, PASSWORD)).toMatchObject({ status: "done" });
  });

  it("TR-15 the induction test is passed before Quality records the induction", async () => {
    const w = await makeWorld();
    for (const u of [w.approver, w.rep]) await givePassword(w, u);
    await inUse(w, null);
    w.db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (?, 'induction', 'Induction, including pharmacovigilance awareness', ?, ?, 'open')").run(w.rep.id, `${TODAY}T08:00:00.000Z`, "2027-01-13");
    const item = trainingOf(w.db, w.rep.id).find((t) => t.kind === "induction" && t.status === "open")!;
    expect(() => completeByQuality(w.db, w.approver, item.id, TODAY, null, "")).toThrow(/test comes first/);
    sit(w, w.rep, item.id, 0);
    completeByQuality(w.db, w.approver, item.id, TODAY, null, "");
    // Held two days before its test was passed: the certificate carries the later day.
    expect(listCertificates(w.db, w.rep)).toMatchObject([{ code: "", issue_no: null, completed_on: cairoDay() }]);
  });
});

describe("TR-16 taking and marking a test", () => {
  it("TR-16 each person gets their own draw and order, and comes back to the same paper", async () => {
    const { w, item } = await tested(12, 6);
    const first = startAttempt(w.db, w.rep, item(w.rep).id);
    expect(first.paper).toHaveLength(6);
    expect(new Set(first.paper.map((p) => p.q)).size).toBe(6);
    expect(startAttempt(w.db, w.rep, item(w.rep).id)).toEqual(first);
    const papers = new Set([JSON.stringify(first.paper)]);
    papers.add(JSON.stringify(startAttempt(w.db, w.rep2, item(w.rep2).id).paper));
    expect(papers.size).toBe(2);
    expect(() => startAttempt(w.db, w.rep2, item(w.rep).id)).toThrow(/not yours/);
    expect(() => markAttempt(w.db, w.rep2, first.id, new Map())).toThrow(/not yours/);
  });

  it("TR-16 the paper shown never says which answers are right", async () => {
    const { w, item, test } = await tested();
    const paper = paperOf(w.db, startAttempt(w.db, w.rep, item(w.rep).id));
    for (const q of paper) expect(Object.keys(q).sort()).toEqual(["answers", "id", "many", "place", "text"]);
    expect(JSON.stringify(paper)).not.toMatch(/"right"/);
    expect(mayReadAnswers(w.db, w.rep, getTest(w.db, test)!)).toBe(false);
    expect(mayReadAnswers(w.db, w.fresh(w.controller), getTest(w.db, test)!)).toBe(true);
  });

  it("TR-16 someone in Quality who still has the test ahead of them does not see its answers", async () => {
    const { w, document, test } = await tested();
    grantRole(w.db, w.admin, w.author.id, "document_controller", "Covers for Mona.");
    const dina = w.fresh(w.author);
    expect(mayReadAnswers(w.db, dina, getTest(w.db, test)!)).toBe(true);
    addToMatrix(w.db, w.approver, "HR Specialist", document.id, "HR follows it.", TODAY);
    expect(mayReadAnswers(w.db, dina, getTest(w.db, test)!)).toBe(false);
    sit(w, dina, trainingOf(w.db, dina.id).find((t) => t.status === "open")!.id, 0);
    expect(mayReadAnswers(w.db, dina, getTest(w.db, test)!)).toBe(true);
  });

  it("TR-16 AEGIS marks it against the pass mark of the day; the score is cut, never rounded up", async () => {
    const { w, item } = await tested(6);
    expect(num(w.db, "P-07")).toBe(80);
    const a = sit(w, w.rep, item(w.rep).id, 1);
    expect(a).toMatchObject({ asked: 6, right_count: 5, score: 83, pass_mark: 80, passed: 1 });
    setParam(w.db, w.approver, "P-07", "84", "Raised for the test of the pass mark.");
    const b = sit(w, w.rep2, item(w.rep2).id, 1);
    expect(b).toMatchObject({ score: 83, pass_mark: 84, passed: 0 });
    expect(attemptsOf(w.db, a.training_id)[0].passed).toBe(1); // what was passed stays passed
  });

  it("TR-16 a question with several right answers needs all of them and no other", async () => {
    const w = await makeWorld();
    const { issue } = pvSop(w);
    for (const u of [w.approver, w.rep]) await givePassword(w, u);
    const test = draft(w, issue.id, 4);
    const id = saveQuestion(w.db, w.controller, test, null, question(5, { many: true, answers: [{ text: "A", right: true }, { text: "B", right: true }, { text: "C", right: false }] }));
    sendTest(w.db, w.controller, test, 5, "");
    await approveTest(w.db, w.fresh(w.approver), test, PASSWORD);
    const attempt = startAttempt(w.db, w.rep, trainingOf(w.db, w.rep.id)[0].id);
    const p = attempt.paper.find((x) => x.q === id)!;
    const one = ticks(w, attempt, 0).set(id, [p.order.indexOf(0)]);
    const marked = markAttempt(w.db, w.rep, attempt.id, one);
    expect(marked.right_count).toBe(4);
    expect(markedPaper(w.db, marked).find((m) => m.id === id)).toMatchObject({ right: false, chosen: ["A"], correct: ["A", "B"] });
  });

  it("TR-16 an unanswered question stops the marking, and a marked attempt is never changed", async () => {
    const { w, item } = await tested();
    const attempt = startAttempt(w.db, w.rep, item(w.rep).id);
    const given = ticks(w, attempt, 0);
    given.delete(attempt.paper[2].q);
    expect(() => markAttempt(w.db, w.rep, attempt.id, given)).toThrow(/answer question 3. Nothing was marked/);
    expect(() => markAttempt(w.db, w.rep, attempt.id, ticks(w, attempt, 0).set(attempt.paper[0].q, [0, 1]))).toThrow(/takes one answer/);
    expect(attemptsOf(w.db, attempt.training_id)[0].marked_at).toBeNull();
    markAttempt(w.db, w.rep, attempt.id, ticks(w, attempt, 3));
    expect(() => markAttempt(w.db, w.rep, attempt.id, ticks(w, attempt, 0))).toThrow(/already marked/);
    expect(() => w.db.prepare("UPDATE tt_attempts SET right_count = 5, score = 100, passed = 1 WHERE id = ?").run(attempt.id)).toThrow(/never changed/);
  });

  it("TR-16 the store refuses a mark that does not follow from the answers", async () => {
    const { w, item } = await tested();
    const attempt = startAttempt(w.db, w.rep, item(w.rep).id);
    const write = w.db.prepare("UPDATE tt_attempts SET marked_at = 'x', given = '[]', right_count = ?, score = ?, pass_mark = 80, passed = ? WHERE id = ?");
    expect(() => write.run(2, 100, 1, attempt.id)).toThrow(/follows from its answers/);
    expect(() => write.run(2, 40, 1, attempt.id)).toThrow(/follows from its answers/);
  });
});

describe("TR-17 after a fail", () => {
  it("TR-17 the person sees the places to read again, and the next attempt waits for the retraining", async () => {
    const { w, item } = await tested();
    const mine = item(w.rep);
    const failed = sit(w, w.rep, mine.id, 2);
    expect(failed).toMatchObject({ score: 60, passed: 0 });
    const wrong = failed.paper.slice(0, 2).map((p) => questionsOf(w.db, failed.test_id).find((q) => q.id === p.q)!.place);
    expect(placesToRead(w.db, failed)).toEqual(wrong);
    expect(turnOf(w.db, getTraining(w.db, mine.id)!).turn).toBe("retraining");
    expect(() => startAttempt(w.db, w.rep, mine.id)).toThrow(/retraining first/);
    await expect(confirmRead(w.db, w.fresh(w.rep), mine.id, PASSWORD)).rejects.toThrow(/not passed/);
    expect(() => w.db.prepare("INSERT INTO tt_attempts (training_id, test_id, user_id, no, paper, started_at, asked) VALUES (?, ?, ?, 2, '[]', 'x', 5)").run(mine.id, failed.test_id, w.rep.id)).toThrow(/once the retraining/);
    expect(waitingRetraining(w.db)).toMatchObject([{ name: "Ahmed Samir", no: 1, score: 60 }]);
    expect(todoFor(w.db, w.fresh(w.controller), TODAY).map((t) => t.key)).toContain(`test-failed:${failed.id}`);
    expect(todoFor(w.db, w.rep, TODAY).find((t) => t.key === `training:${mine.id}`)).toMatchObject({ group: "outgoing" });

    expect(() => recordRetraining(w.db, w.rep2, failed.id, retrain)).toThrow(/role does not allow/);
    expect(() => recordRetraining(w.db, w.controller, failed.id, { ...retrain, trainer: "" })).toThrow(/who gave/);
    expect(() => recordRetraining(w.db, w.controller, failed.id, { ...retrain, covered: "" })).toThrow(/what it covered/);
    expect(() => recordRetraining(w.db, w.controller, failed.id, { ...retrain, givenOn: "2026-01-01" })).toThrow(/day of the retraining/);
    // Its form is gone once recorded, so Quality is told what is open now, by name, until that attempt is taken.
    expect(recordRetraining(w.db, w.controller, failed.id, retrain)).toEqual({ name: "Ahmed Samir", next: 2 });
    expect(retrainedLately(w.db)).toMatchObject([{ name: "Ahmed Samir", next: 2, trainer: "Salma Hegazy" }]);
    expect(retrainingAfter(w.db, failed.id)).toMatchObject({ trainer: "Salma Hegazy", recorder: "Mona Adel", raised_on: null });
    expect(() => recordRetraining(w.db, w.controller, failed.id, retrain)).toThrow(/already on record/);
    expect(sit(w, w.rep, mine.id, 0)).toMatchObject({ no: 2, passed: 1 });
    expect(retrainedLately(w.db)).toEqual([]);
    expect(attemptsOf(w.db, mine.id).map((a) => a.passed)).toEqual([0, 1]);
  });

  it("TR-17 after a second fail the manager has a notice, and the day it was raised is asked for", async () => {
    const { w, item } = await tested();
    const mine = item(w.rep);
    // Each person was also told when their password was set (AC-03); only the notices about the test count here.
    const notices = () => outbox(w.db).filter((o) => o.subject !== "Your AEGIS password was set");
    const first = sit(w, w.rep, mine.id, 5);
    expect(notices()).toHaveLength(0);
    recordRetraining(w.db, w.controller, first.id, retrain);
    const second = sit(w, w.rep, mine.id, 5);
    expect(notices()).toMatchObject([{ to_name: "Laila Mansour", sent_at: null, subject: "Training test not passed: Ahmed Samir" }]);
    expect(() => recordRetraining(w.db, w.controller, second.id, retrain)).toThrow(/raised to HR/);
    expect(() => w.db.prepare("INSERT INTO tt_retraining (attempt_id, given_on, trainer, covered, recorded_by, recorded_at) VALUES (?, 'x', 'Someone', 'Something', ?, 'x')").run(second.id, w.controller.id)).toThrow(/first raised to HR/);
    recordRetraining(w.db, w.controller, second.id, { ...retrain, raisedOn: cairoDay() });
    expect(sit(w, w.rep, mine.id, 0)).toMatchObject({ no: 3, passed: 1 });
  });

  it("TR-17 the database itself refuses an attempt made twice, and retraining for a test that was not failed", async () => {
    const { w, item } = await tested();
    const mine = item(w.rep);
    const again = (no: number, testId: number) => () =>
      w.db.prepare("INSERT INTO tt_attempts (training_id, test_id, user_id, no, paper, started_at, asked) VALUES (?, ?, ?, ?, '[]', 'x', 5)").run(mine.id, testId, w.rep.id, no);
    const retrained = (attemptId: number) => () =>
      w.db.prepare("INSERT INTO tt_retraining (attempt_id, given_on, trainer, covered, recorded_by, recorded_at) VALUES (?, 'x', 'Someone', 'Something', ?, 'x')").run(attemptId, w.controller.id);
    const open = startAttempt(w.db, w.rep, mine.id);
    for (const no of [1, 2]) expect(again(no, open.test_id)).toThrow(/next attempt opens once/);
    expect(retrained(open.id)).toThrow(/after a fail/);
    expect(markAttempt(w.db, w.rep, open.id, ticks(w, open, 0))).toMatchObject({ passed: 1 });
    for (const no of [1, 2]) expect(again(no, open.test_id)).toThrow(/next attempt opens once/);
    expect(retrained(open.id)).toThrow(/after a fail/);
  });

  it("TR-17 nobody records their own retraining", async () => {
    const { w, document } = await tested();
    grantRole(w.db, w.admin, w.author.id, "document_controller", "Covers for Mona.");
    addToMatrix(w.db, w.approver, "HR Specialist", document.id, "HR follows it.", TODAY);
    const dina = w.fresh(w.author);
    const failed = sit(w, dina, trainingOf(w.db, dina.id).find((t) => t.status === "open")!.id, 5);
    expect(() => recordRetraining(w.db, dina, failed.id, retrain)).toThrow(/Someone else in Quality/);
  });
});

describe("TR-18 certificates", () => {
  async function certified() {
    const made = await tested();
    const { w, item } = made;
    const mine = item(w.rep);
    sit(w, w.rep, mine.id, 1);
    expect(listCertificates(w.db, w.rep)).toHaveLength(0); // passed, not yet signed
    await confirmRead(w.db, w.fresh(w.rep), mine.id, PASSWORD);
    return { ...made, mine };
  }

  it("TR-18 a passed and signed training gives one numbered certificate with what was true that day", async () => {
    const { w, item } = await certified();
    const year = cairoDay().slice(0, 4);
    const [c] = listCertificates(w.db, w.rep);
    expect(c).toMatchObject({ number: `TC-${year}-0001`, name: "Ahmed Samir", job_title: "Medical Representative", code: "PVS001", issue_no: 1, score: 80, pass_mark: 80, test_version: 1, test_approver: "Youssef Kamal", completed_on: cairoDay() });
    w.db.prepare("UPDATE users SET job_title = 'District Manager' WHERE id = ?").run(w.rep.id);
    expect(getCertificate(w.db, w.approver, c.number)!.job_title).toBe("Medical Representative");
    sit(w, w.rep2, item(w.rep2).id, 0);
    await confirmRead(w.db, w.fresh(w.rep2), item(w.rep2).id, PASSWORD);
    expect(listCertificates(w.db, w.approver).map((x) => x.number)).toEqual([`TC-${year}-0002`, `TC-${year}-0001`]);
    expect(auditActions(w.db).filter((a) => a === "Training certificate issued")).toHaveLength(2);
  });

  it("TR-18 it is seen by its owner, the manager, Quality and the Inspector, and by nobody else", async () => {
    const { w } = await certified();
    const [{ number }] = listCertificates(w.db, w.rep);
    // A System Administrator holds Quality's rights but approving (AC-07), so reads it as Quality does.
    for (const u of [w.rep, w.dm, w.controller, w.approver, w.inspector, w.admin]) {
      expect(getCertificate(w.db, u, number), u.name).not.toBeNull();
      expect(listCertificates(w.db, u), u.name).toHaveLength(1);
    }
    for (const u of [w.rep2, w.reviewer]) {
      expect(getCertificate(w.db, u, number), u.name).toBeNull();
      expect(listCertificates(w.db, u), u.name).toHaveLength(0);
    }
    expect(listCertificates(w.db, w.approver, "ahmed")).toHaveLength(1);
    expect(listCertificates(w.db, w.approver, "%")).toHaveLength(0);
  });

  it("TR-18 it is never changed or deleted; a Quality Approver withdraws it with a reason", async () => {
    const { w } = await certified();
    const [{ number }] = listCertificates(w.db, w.rep);
    expect(() => w.db.prepare("UPDATE tt_certificates SET score = 100").run()).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM tt_certificates").run()).toThrow(/never deleted/);
    expect(() => withdrawCertificate(w.db, w.controller, number, "Wrong person.")).toThrow(/role does not allow/);
    expect(() => withdrawCertificate(w.db, w.approver, number, "")).toThrow(/reason/);
    withdrawCertificate(w.db, w.approver, number, "Someone else answered the test.");
    const c = getCertificate(w.db, w.rep, number)!;
    expect(c).toMatchObject({ withdrawn_reason: "Someone else answered the test.", withdrawer: "Youssef Kamal", score: 80 });
    expect(certificateState(c)).toBe("withdrawn");
    expect(() => withdrawCertificate(w.db, w.approver, number, "Once more, please.")).toThrow(/already withdrawn/);
  });

  it("TR-18 the store writes none without a passed test on completed training", async () => {
    const { w, item } = await tested();
    const mine = item(w.rep).id;
    const failed = sit(w, w.rep, mine, 5);
    const write = () => w.db.prepare(
      `INSERT INTO tt_certificates (number, training_id, attempt_id, user_id, name, job_title, department, code, issue_no, title, score, pass_mark, test_version, test_approver, completed_on, issued_at)
       VALUES ('TC-2026-9999', ?, ?, ?, 'x', 'x', 'x', 'x', 1, 'x', 0, 80, 1, 'x', 'x', 'x')`).run(failed.training_id, failed.id, w.rep.id);
    expect(write).toThrow(/only from a passed test/);
    recordRetraining(w.db, w.controller, failed.id, retrain);
    sit(w, w.rep, mine, 0);
    await confirmRead(w.db, w.fresh(w.rep), mine, PASSWORD);
    expect(write).toThrow(/only from a passed test/); // the training is complete now, but this attempt was not passed
  });

  it("TR-18 it says when the document has a newer issue", () => {
    expect(certificateState({ withdrawn_at: null, issue_status: "effective" })).toBe("valid");
    expect(certificateState({ withdrawn_at: null, issue_status: null })).toBe("valid"); // the induction
    expect(certificateState({ withdrawn_at: null, issue_status: "obsolete" })).toBe("earlier");
  });
});

describe("TR-22 certificates expire", () => {
  it("TR-22 a certificate of a document is valid until its annual refresher falls due, then expired; the induction does not expire", async () => {
    const w = await makeWorld();
    const days = num(w.db, "P-05");
    // The first refresher date (P-06, 1 July) after the day it was completed, with the days given to do it (P-05).
    expect(validUntil(w.db, { code: "PVS001", completed_on: "2026-12-20" })).toBe(addDays("2027-07-01", days));
    expect(validUntil(w.db, { code: "PVS001", completed_on: "2027-06-30" })).toBe(addDays("2027-07-01", days));
    expect(validUntil(w.db, { code: "PVS001", completed_on: "2027-07-01" })).toBe(addDays("2028-07-01", days));
    expect(validUntil(w.db, { code: "", completed_on: "2026-12-20" })).toBeNull();
    // It follows the refresher date Quality sets.
    setParam(w.db, w.approver, "P-06", "03-15", "The refresher moves to March.");
    expect(validUntil(w.db, { code: "PVS001", completed_on: "2026-12-20" })).toBe(addDays("2027-03-15", days));

    const until = "2027-07-31";
    const c = { withdrawn_at: null, issue_status: "effective", valid_until: until };
    expect(certificateState(c, until)).toBe("valid");
    expect(certificateState(c, addDays(until, 1))).toBe("expired");
    expect(certificateState({ ...c, valid_until: null }, "2099-01-01")).toBe("valid"); // the induction
    // A withdrawn certificate, or one of an earlier issue, says so before it says expired.
    expect(certificateState({ ...c, withdrawn_at: "2027-01-01T00:00:00.000Z" }, "2099-01-01")).toBe("withdrawn");
    expect(certificateState({ ...c, issue_status: "obsolete" }, "2099-01-01")).toBe("earlier");
  });

  it("TR-22 the certificate and the list show the day it is valid until, and an expired one says so", async () => {
    const { w, item } = await tested();
    const mine = item(w.rep);
    sit(w, w.rep, mine.id, 1);
    await confirmRead(w.db, w.fresh(w.rep), mine.id, PASSWORD);
    const [c] = listCertificates(w.db, w.rep);
    expect(c.valid_until).toBe(validUntil(w.db, c));
    expect(getCertificate(w.db, w.approver, c.number)!.valid_until).toBe(c.valid_until);
    const { showDate } = await import("../src/lib/time.ts");
    const { default: Certificate } = await import("../app/(app)/training/certificate/[number]/page.tsx");
    const { default: Certificates } = await import("../app/(app)/training/certificates/page.tsx");
    const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const open = async (page: (p: never) => Promise<unknown>, props: unknown) => {
      signedIn.store = w.db;
      signedIn.user = w.fresh(w.approver);
      return words(renderToStaticMarkup((await page(props as never)) as Parameters<typeof renderToStaticMarkup>[0]));
    };
    const cert = () => open(Certificate, { params: Promise.resolve({ number: c.number }) });
    const list = () => open(Certificates, { searchParams: Promise.resolve({}) });
    expect(await cert()).toContain(`Valid until ${showDate(c.valid_until)}`);
    expect(await cert()).not.toContain("Expired");
    expect(await list()).toContain(showDate(c.valid_until));
    expect(await list()).toContain("Valid");
    expect(await list()).not.toContain("Expires soon");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(`${addDays(c.valid_until!, -CERT_WARN_DAYS)}T10:00:00.000Z`));
      expect(await list()).toContain("Expires soon");
      vi.setSystemTime(new Date(`${addDays(c.valid_until!, 1)}T10:00:00.000Z`));
      expect(await list()).not.toContain("Expires soon");
      expect(await cert()).toContain(`Expired on ${showDate(c.valid_until)}. Its annual refresher was due then, and passing it gives a new certificate.`);
      expect(await list()).toContain("Expired");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("TR-22 Home tells of a certificate that expires", () => {
  it("TR-22 the person is told 30 days before and after; their line manager and Quality see it on Home; a newer certificate, a withdrawal or leaving ends it", async () => {
    const { w, item } = await tested();
    const first = item(w.rep);
    sit(w, w.rep, first.id, 0);
    await confirmRead(w.db, w.fresh(w.rep), first.id, PASSWORD);
    const [c] = listCertificates(w.db, w.rep);
    const until = c.valid_until!;
    const { showDate } = await import("../src/lib/time.ts");
    const notices = (day: string) => todoFor(w.db, w.fresh(w.rep), day).filter((i) => i.key.startsWith("cert-"));
    expect(notices(addDays(until, -CERT_WARN_DAYS - 1))).toEqual([]);
    expect(notices(addDays(until, -CERT_WARN_DAYS)).map((i) => i.key)).toEqual([`cert-soon:${c.number}`]);
    expect(notices(until)[0]).toMatchObject({ key: `cert-soon:${c.number}`, group: "notifications", urgent: false, href: `/training/certificate/${c.number}`, detail: `Your certificate expires on ${showDate(until)}. Passing the yearly refresher gives a new one` });
    const day = addDays(until, 1);
    expect(notices(day)[0]).toMatchObject({ key: `cert-expired:${c.number}`, urgent: true, detail: `Your certificate expired on ${showDate(until)}. Passing the yearly refresher gives a new one` });

    // Who else hears of it: the line manager and Quality, never a colleague; nobody is told of their own twice.
    const seen = (u: User, on = day) => expiringCertificates(w.db, w.fresh(u), on).filter((x) => x.user_id !== u.id).map((x) => [x.number, x.expired]);
    expect(seen(w.dm)).toEqual([[c.number, true]]);
    expect(seen(w.approver)).toEqual([[c.number, true]]);
    expect(seen(w.dm, addDays(until, -CERT_WARN_DAYS))).toEqual([[c.number, false]]);
    expect(seen(w.dm, addDays(until, -CERT_WARN_DAYS - 1))).toEqual([]);
    expect(seen(w.rep2)).toEqual([]);
    expect(todoFor(w.db, w.fresh(w.dm), day).filter((i) => i.key.startsWith("cert-"))).toEqual([]);

    // Home of the line manager lists it under its own heading.
    const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const { default: Home } = await import("../app/(app)/page.tsx");
    const home = async (u: User) => {
      signedIn.store = w.db;
      signedIn.user = w.fresh(u);
      return words(renderToStaticMarkup((await Home({ searchParams: Promise.resolve({}) })) as Parameters<typeof renderToStaticMarkup>[0]));
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(`${day}T10:00:00.000Z`));
      const dm = await home(w.dm);
      expect(dm).toContain("Certificates that expire in your team (1)");
      expect(dm).toContain(`Ahmed Samir`);
      expect(dm).toContain(`Expired ${showDate(until)}`);
      expect(await home(w.approver)).toContain("Certificates that expire, everyone (1)");
      expect(await home(w.rep2)).not.toContain("Certificates that expire");
    } finally {
      vi.useRealTimers();
    }

    // The yearly refresher gives a newer certificate of the same document: only the newer one is told of.
    runRefresher(w.db, `${until.slice(0, 4)}-07-01`);
    const again = item(w.rep);
    sit(w, w.rep, again.id, 0);
    await confirmRead(w.db, w.fresh(w.rep), again.id, PASSWORD);
    const newer = listCertificates(w.db, w.rep)[0];
    expect(newer.number).not.toBe(c.number);
    expect(expiringCertificates(w.db, w.fresh(w.dm), day).map((x) => x.number)).toEqual([newer.number]);
    // A withdrawn certificate is not told of, nor one of a person who has left.
    withdrawCertificate(w.db, w.fresh(w.approver), newer.number, "Signed in error.");
    expect(seen(w.dm).map((x) => x[0])).toEqual([c.number]);
    disableUser(w.db, actorOf(w.admin), w.rep.id, day, "Left the company.");
    expect(seen(w.dm)).toEqual([]);
    expect(seen(w.approver)).toEqual([]);
  });
});

describe("TR-19 how a test does", () => {
  it("TR-19 the first-time passes, who is not through yet, and the questions people miss, worst first", async () => {
    const { w, test, item } = await tested();
    expect(testFigures(w.db, test)).toMatchObject({ people: 0, firstPct: null, notYet: 0 });
    sit(w, w.rep, item(w.rep).id, 0);
    const failed = sit(w, w.rep2, item(w.rep2).id, 2);
    const f = testFigures(w.db, test);
    expect(f).toMatchObject({ people: 2, firstTime: 1, firstPct: 50, notYet: 1 });
    const missed = failed.paper.slice(0, 2).map((p) => p.q).sort();
    expect(f.questions.slice(0, 2).map((q) => q.id).sort()).toEqual(missed);
    expect(f.questions.map((q) => q.pct)).toEqual([50, 50, 100, 100, 100]);
    recordRetraining(w.db, w.controller, failed.id, retrain);
    sit(w, w.rep2, item(w.rep2).id, 0);
    expect(testFigures(w.db, test)).toMatchObject({ people: 2, firstTime: 1, firstPct: 50, notYet: 0 });
  });
});

describe("training tests in an older store", () => {
  it("TR-14 RT-02 a store of schema 9 gains the tests and keeps every record", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema9-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema10(SCHEMA));
    old.exec("PRAGMA user_version = 9");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number)).toContain(10);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.prepare("SELECT code FROM departments").all()).toEqual([{ code: "QA" }]);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    db.close();
  });
});
