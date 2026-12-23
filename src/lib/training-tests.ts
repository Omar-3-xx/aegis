import { AegisError, audit, recordEvent, requireReason } from "./audit.ts";
import { draftedAfter, draftedSaid } from "./claude-draft.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso } from "./time.ts";
import type { TrainingRow } from "./training.ts";
import { actorOf, assertCan, can, confirmIdentity, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * Training tests (TR-14 and TR-15), following QAS002 and its form QAS002-F05. Quality writes a test for one issue of a
 * document, or for the induction, and a Quality Approver who wrote none of it signs it. From then on the training on that
 * issue is signed only after its test is passed. Taking a test, what follows a fail, and certificates: training-attempts.ts.
 */
export const LEAST_QUESTIONS = 5;
export const INDUCTION = "Induction, including pharmacovigilance awareness";

export type TestStatus = "draft" | "ready" | "approved" | "retired";
export const TEST_STATUS: Record<TestStatus, string> = { draft: "Draft", ready: "Waiting for approval", approved: "In use", retired: "No longer used" };

export type Test = {
  id: number; document_id: number | null; issue_id: number | null; version: number; status: TestStatus; ask: number; note: string;
  written_by: number; writer: string; written_at: string; returned_note: string; approved_by: number | null; approver: string | null; approved_at: string | null; statement: string | null;
  retired_at: string | null; retired_reason: string | null; retirer: string | null;
  code: string | null; title: string; type: string | null; issue_no: number | null; issue_status: string | null;
};
export type Answer = { text: string; right: boolean };
export type Question = { id: number; test_id: number; no: number; text: string; place: string; many: number; answers: Answer[]; saved_by: number };

const pad2 = (n: number) => String(n).padStart(2, "0");
const TEST = `SELECT x.*, w.name AS writer, a.name AS approver, r.name AS retirer, d.code, COALESCE(d.title, '${INDUCTION}') AS title, d.type, i.issue_no, i.status AS issue_status
  FROM tt_tests x JOIN users w ON w.id = x.written_by LEFT JOIN users a ON a.id = x.approved_by LEFT JOIN users r ON r.id = x.retired_by
  LEFT JOIN documents d ON d.id = x.document_id LEFT JOIN issues i ON i.id = x.issue_id`;

/** "PVS001 issue 01", "QAS002-F05/V01 issue 01", or "Induction". */
export function subjectName(t: { code: string | null; type: string | null; issue_no: number | null }): string {
  if (!t.code || t.issue_no === null) return "Induction";
  return `${t.type === "Form" ? `${t.code}/V${pad2(t.issue_no)}` : t.code} issue ${pad2(t.issue_no)}`;
}
export const testName = (t: Test) => `the test of ${subjectName(t)}, version ${t.version}`;
const refOf = (t: Pick<Test, "code">) => t.code ?? "Induction";
const opening = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function getTest(db: Db, id: number): Test | null {
  return (db.prepare(`${TEST} WHERE x.id = ?`).get(id) as Test | undefined) ?? null;
}

export function listTests(db: Db): Test[] {
  return db.prepare(`${TEST} ORDER BY CASE x.status WHEN 'ready' THEN 0 WHEN 'draft' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END, d.code, x.version DESC`).all() as Test[];
}

export function questionsOf(db: Db, testId: number): Question[] {
  const rows = db.prepare("SELECT id, test_id, no, text, place, many, answers, saved_by FROM tt_questions WHERE test_id = ? AND removed = 0 ORDER BY no").all(testId) as (Omit<Question, "answers"> & { answers: string })[];
  return rows.map((r) => ({ ...r, answers: JSON.parse(r.answers) as Answer[] }));
}

// ── Writing a test (TR-14) ──

function inState(db: Db, testId: number, status: "draft" | "ready"): Test {
  const test = getTest(db, testId);
  if (!test) throw new AegisError("Unknown test.");
  if (test.status === "approved" || test.status === "retired") throw new AegisError("An approved test is never changed. Write its next version.");
  if (test.status !== status) throw new AegisError(status === "draft" ? "This test is waiting for approval. Return it first to change it." : "This test is still a draft. It is sent for approval first.");
  return test;
}

export type IssueToTest = { id: number; document_id: number; code: string; type: string; title: string; issue_no: number; status: string };

/** The issues a test can be written for: every one past its draft that is still to come or in force. */
export function issuesToTest(db: Db): IssueToTest[] {
  return db.prepare(
    `SELECT i.id, d.id AS document_id, d.code, d.type, d.title, i.issue_no, i.status FROM issues i JOIN documents d ON d.id = i.document_id
     WHERE d.cancelled = 0 AND i.status IN ('in_review', 'approved', 'effective') ORDER BY d.code, i.issue_no`,
  ).all() as IssueToTest[];
}

/** Starts the next version of a test. It begins with the questions of the version before it, if there is one. */
export function writeTest(db: Db, quality: User, issueId: number | null): number {
  assertCan(quality, "manageTraining");
  const issue = issueId === null ? null : issuesToTest(db).find((i) => i.id === issueId);
  if (issue === undefined) throw new AegisError("Please choose a document issue that is in review, approved or Effective.");
  const before = db.prepare("SELECT id, version, status, ask FROM tt_tests WHERE COALESCE(document_id, 0) = ? ORDER BY version DESC").all(issue?.document_id ?? 0) as { id: number; version: number; status: TestStatus; ask: number }[];
  if (before.some((t) => t.status === "draft" || t.status === "ready")) throw new AegisError("A version of this test is already being written.");
  const source = before.find((t) => questionsOf(db, t.id).length);
  const copied = source ? questionsOf(db, source.id) : [];
  const at = nowIso();
  return tx(db, () => {
    const id = Number(db.prepare("INSERT INTO tt_tests (document_id, issue_id, version, status, ask, written_by, written_at) VALUES (?, ?, ?, 'draft', ?, ?, ?)")
      .run(issue?.document_id ?? null, issue?.id ?? null, (before[0]?.version ?? 0) + 1, source?.ask ?? 0, quality.id, at).lastInsertRowid);
    copied.forEach((q, i) => db.prepare("INSERT INTO tt_questions (test_id, no, text, place, many, answers, saved_by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, i + 1, q.text, q.place, q.many, JSON.stringify(q.answers), quality.id));
    // TR-14: whoever wrote these questions before knows their answers in this version too.
    if (source) db.prepare("INSERT INTO tt_writers (test_id, user_id) SELECT ?, user_id FROM tt_writers WHERE test_id = ? AND user_id NOT IN (SELECT user_id FROM tt_writers WHERE test_id = ?)").run(id, source.id, id);
    const test = getTest(db, id)!;
    audit(db, actorOf(quality), {
      action: "Training test started", entity: "training test", ref: refOf(test),
      summary: `${quality.name} started ${testName(test)}${copied.length ? `, with the ${countOf(copied.length, "question")} of version ${source!.version}` : ""}.`,
    }, at);
    return id;
  });
}

export type QuestionInput = { text: string; place: string; many: boolean; answers: Answer[] };

/** AEGIS's own checks of a question: what every question must pass, typed or drafted (TR-23). */
export function checkedQuestion(input: QuestionInput): QuestionInput {
  const text = input.text.trim().slice(0, 600);
  const place = input.place.trim().slice(0, 120);
  const answers = input.answers.map((a) => ({ text: a.text.trim().slice(0, 300), right: a.right })).filter((a) => a.text || a.right);
  if (text.length < 5) throw new AegisError("Please write the question.");
  if (!place) throw new AegisError("Please say where the answer is, for example Section 4.2. Someone who misses it is sent there to read again.");
  if (answers.some((a) => !a.text)) throw new AegisError("An answer marked as right has no words.");
  if (answers.length < 2 || answers.length > 6) throw new AegisError("A question has 2 to 6 answers.");
  if (new Set(answers.map((a) => a.text.toLowerCase())).size !== answers.length) throw new AegisError("Two answers say the same thing.");
  const right = answers.filter((a) => a.right).length;
  if (!right) throw new AegisError("Please mark the right answer.");
  if (!input.many && right > 1) throw new AegisError("Only one answer can be right, unless the question says that several are.");
  if (right === answers.length) throw new AegisError("At least one answer must be wrong.");
  return { text, place, many: input.many, answers };
}

/**
 * Adds a question, or changes one while the test is a draft. One answer is right, or several when the question says so.
 * `drafted` is the model when Claude drafted the question (TR-23): whoever saves it is still its writer (writersOf).
 */
export function saveQuestion(db: Db, quality: User, testId: number, questionId: number | null, input: QuestionInput, drafted: string | null = null): number {
  assertCan(quality, "manageTraining");
  const test = inState(db, testId, "draft");
  const q = checkedQuestion(input);
  const all = questionsOf(db, testId);
  const old = questionId ? all.find((x) => x.id === questionId) : undefined;
  if (questionId && !old) throw new AegisError("Unknown question.");
  if (all.some((x) => x.id !== questionId && x.text.toLowerCase() === q.text.toLowerCase())) throw new AegisError("This question is already in the test.");
  return tx(db, () => {
    let id = old?.id ?? 0;
    if (old) db.prepare("UPDATE tt_questions SET text = ?, place = ?, many = ?, answers = ?, saved_by = ? WHERE id = ?").run(q.text, q.place, q.many ? 1 : 0, JSON.stringify(q.answers), quality.id, old.id);
    else {
      const { n } = db.prepare("SELECT COALESCE(MAX(no), 0) + 1 AS n FROM tt_questions WHERE test_id = ?").get(testId) as { n: number };
      id = Number(db.prepare("INSERT INTO tt_questions (test_id, no, text, place, many, answers, saved_by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(testId, n, q.text, q.place, q.many ? 1 : 0, JSON.stringify(q.answers), quality.id).lastInsertRowid);
    }
    audit(db, actorOf(quality), {
      action: old ? "Test question changed" : "Test question added", entity: "training test", ref: refOf(test), summary: `A question was ${old ? "changed in" : "added to"} ${testName(test)}.${drafted ? ` ${draftedSaid(drafted, quality, "it")}` : ""}`,
      before: old ? { text: old.text, place: old.place, many: !!old.many, answers: old.answers } : undefined, after: { ...q, ...draftedAfter(drafted) },
    });
    return id;
  });
}

export function removeQuestion(db: Db, quality: User, questionId: number) {
  assertCan(quality, "manageTraining");
  const row = db.prepare("SELECT test_id, text FROM tt_questions WHERE id = ? AND removed = 0").get(questionId) as { test_id: number; text: string } | undefined;
  if (!row) throw new AegisError("Unknown question.");
  const test = inState(db, row.test_id, "draft");
  tx(db, () => {
    db.prepare("UPDATE tt_questions SET removed = 1, saved_by = ? WHERE id = ?").run(quality.id, questionId);
    audit(db, actorOf(quality), { action: "Test question taken out", entity: "training test", ref: refOf(test), summary: `A question was taken out of ${testName(test)} before its approval.`, before: { text: row.text } });
  });
}

/** Sends a draft for approval. `ask` is how many questions each person gets, drawn from all of them. */
export function sendTest(db: Db, quality: User, testId: number, ask: number, note: string) {
  assertCan(quality, "manageTraining");
  const test = inState(db, testId, "draft");
  const count = questionsOf(db, testId).length;
  if (count < LEAST_QUESTIONS) throw new AegisError(`A test needs at least ${LEAST_QUESTIONS} questions. This one has ${count}.`);
  if (!Number.isInteger(ask) || ask < LEAST_QUESTIONS || ask > count) throw new AegisError(count === LEAST_QUESTIONS ? `Each person is asked all ${count} questions.` : `Each person is asked between ${LEAST_QUESTIONS} and ${count} questions.`);
  const words = note.trim().slice(0, 500);
  if (test.version > 1 && words.length < 5) throw new AegisError("Please say what changed since the version before it.");
  tx(db, () => {
    db.prepare("UPDATE tt_tests SET ask = ?, note = ? WHERE id = ?").run(ask, words, testId);
    db.prepare("UPDATE tt_tests SET status = 'ready', returned_note = '' WHERE id = ?").run(testId);
    audit(db, actorOf(quality), {
      action: "Training test sent for approval", entity: "training test", ref: refOf(test), summary: `${opening(testName(test))}, was sent for approval. Each person is asked ${ask} of its ${count} questions.`, after: { ask, questions: count, note: words },
    });
  });
}

/** Everyone who ever wrote a part of a test, or of the version it began with: they know its answers, so they neither approve it nor take it. */
export function writersOf(db: Db, test: Pick<Test, "id" | "written_by">): number[] {
  return [test.written_by, ...(db.prepare("SELECT user_id AS id FROM tt_writers WHERE test_id = ?").all(test.id) as { id: number }[]).map((r) => r.id)];
}

export function whyNotApprove(db: Db, user: User, test: Test): string | null {
  if (!can(user, "approveQuality")) return "A Quality Approver approves a test.";
  if (writersOf(db, test).includes(user.id)) return "A test is approved by someone who wrote none of it.";
  if (test.issue_id && test.issue_status !== "approved" && test.issue_status !== "effective") return "The document's issue is approved first, so that the test matches its final text.";
  return null;
}

export function returnTest(db: Db, quality: User, testId: number, reason: string) {
  assertCan(quality, "manageTraining");
  const why = requireReason(reason);
  const test = inState(db, testId, "ready");
  tx(db, () => {
    db.prepare("UPDATE tt_tests SET status = 'draft', returned_note = ? WHERE id = ?").run(why, testId);
    audit(db, actorOf(quality), { action: "Training test returned", entity: "training test", ref: refOf(test), summary: `${opening(testName(test))}, was returned to ${test.writer} to change.`, reason: why });
  });
}

/** TR-14: the approval is an electronic signature. The test is in use at once, in place of the version before it. */
export async function approveTest(db: Db, approver: User, testId: number, password: string, now = Date.now()): Promise<Test> {
  assertCan(approver, "approveQuality");
  const refusal = whyNotApprove(db, approver, inState(db, testId, "ready"));
  if (refusal) throw new AegisError(refusal);
  const signed = await confirmIdentity(db, approver, password);
  const at = nowIso(now);
  const test = inState(db, testId, "ready");
  if (!signed) {
    recordEvent(db, actorOf(approver), { action: "Signature refused", entity: "user", ref: approver.name, summary: `${approver.name} entered a wrong password when approving ${testName(test)}.` }, at);
    throw new AegisError("That password is not right. Nothing was signed.");
  }
  const statement = `I have read every question and its right answer, and I approve ${testName(test)}.`;
  return tx(db, () => {
    const old = db.prepare("SELECT id, version FROM tt_tests WHERE status = 'approved' AND COALESCE(issue_id, 0) = ?").get(test.issue_id ?? 0) as { id: number; version: number } | undefined;
    if (old) db.prepare("UPDATE tt_tests SET status = 'retired', retired_by = ?, retired_at = ?, retired_reason = ? WHERE id = ?").run(approver.id, at, `Replaced by version ${test.version}.`, old.id);
    db.prepare("UPDATE tt_tests SET status = 'approved', approved_by = ?, approved_at = ?, statement = ? WHERE id = ?").run(approver.id, at, statement, testId);
    audit(db, actorOf(approver), {
      action: "Training test approved (signature)", entity: "training test", ref: refOf(test),
      summary: `${approver.name} signed: "${statement}" Meaning: approval of the test (QAS002).${old ? ` It replaces version ${old.version}.` : ""}`,
      after: { statement, signedBy: approver.name, at, replaces: old?.version ?? null },
    }, at);
    return getTest(db, testId)!;
  });
}

/** Takes a document's test out of use, so that it is read and signed without one again; or drops a draft. */
export function stopTest(db: Db, quality: User, testId: number, reason: string) {
  const test = getTest(db, testId);
  if (!test || test.status === "retired") throw new AegisError("This test is not in use.");
  const inUse = test.status === "approved";
  assertCan(quality, inUse ? "approveQuality" : "manageTraining");
  const why = requireReason(reason);
  const at = nowIso();
  tx(db, () => {
    // Taking the test off a document takes off every issue's, so that a later issue does not wait for one either.
    const all = inUse ? (db.prepare("SELECT id FROM tt_tests WHERE status = 'approved' AND COALESCE(document_id, 0) = ?").all(test.document_id ?? 0) as { id: number }[]) : [{ id: test.id }];
    for (const t of all) db.prepare("UPDATE tt_tests SET status = 'retired', retired_by = ?, retired_at = ?, retired_reason = ? WHERE id = ?").run(quality.id, at, why, t.id);
    audit(db, actorOf(quality), {
      action: inUse ? "Training test taken out of use" : "Training test draft dropped", entity: "training test", ref: refOf(test),
      summary: inUse ? `${refOf(test)} no longer has a test. Its attempts and certificates stay on record.` : `The draft of ${testName(test)}, was dropped. It stays on record.`, reason: why,
    }, at);
  });
}

// ── What a training item needs (TR-15) ──

export type Need = { state: "none" } | { state: "missing" } | { state: "test"; test: Test } | { state: "knows"; test: Test; part: "wrote" | "approved" };

const EARLIER_TEST = `EXISTS (SELECT 1 FROM tt_tests x JOIN issues e ON e.id = x.issue_id WHERE x.status = 'approved' AND x.document_id = i.document_id AND e.issue_no < i.issue_no)`;
const NO_TEST_YET = `NOT EXISTS (SELECT 1 FROM tt_tests x WHERE x.status = 'approved' AND x.issue_id = i.id)`;

/**
 * TR-15: whether this training is signed with a test. Once an issue of a document has a test, every later issue needs
 * its own ("missing" until it has it), or Quality takes the test off the document.
 */
export function needFor(db: Db, row: Pick<TrainingRow, "user_id" | "issue_id" | "kind">): Need {
  if (!row.issue_id && row.kind !== "induction") return { state: "none" };
  const found = db.prepare("SELECT id FROM tt_tests WHERE status = 'approved' AND COALESCE(issue_id, 0) = ?").get(row.issue_id ?? 0) as { id: number } | undefined;
  if (!found) return row.issue_id && db.prepare(`SELECT 1 FROM issues i WHERE i.id = ? AND ${EARLIER_TEST}`).get(row.issue_id) ? { state: "missing" } : { state: "none" };
  const test = getTest(db, found.id)!;
  if (test.approved_by === row.user_id) return { state: "knows", test, part: "approved" };
  if (writersOf(db, test).includes(row.user_id)) return { state: "knows", test, part: "wrote" };
  return { state: "test", test };
}

/** Holds back the end of a training item until its test is passed. Returns what the statement adds for the test's writer or approver who did not take it. */
export function requirePassed(db: Db, row: TrainingRow): string {
  const need = needFor(db, row);
  if (need.state === "missing") throw new AegisError("Quality is still writing the test of this issue. This can be signed once the test is approved and passed.");
  if (need.state === "test" && row.passed !== 1) throw new AegisError(row.passed === 0 ? "The test was not passed. Quality arranges retraining, then the test opens again." : "The test comes first. Once it is passed, this can be signed.");
  return need.state === "knows" && row.passed !== 1 ? ` I ${need.part} its test, so I was not tested with it.` : "";
}

export type MissingTest = { id: number; code: string; type: string; title: string; issue_no: number; approved_on: string | null; waiting: number };

/** Approved and Effective issues that need a test because an earlier issue has one, while they have none of their own. */
export function issuesMissingTest(db: Db): MissingTest[] {
  return db.prepare(
    `SELECT i.id, d.code, d.type, d.title, i.issue_no, i.approved_on, (SELECT COUNT(*) FROM training t WHERE t.issue_id = i.id AND t.status = 'open') AS waiting
     FROM issues i JOIN documents d ON d.id = i.document_id WHERE d.cancelled = 0 AND i.status IN ('approved', 'effective') AND ${EARLIER_TEST} AND ${NO_TEST_YET} ORDER BY d.code`,
  ).all() as MissingTest[];
}

/** The right answers are hidden from anyone who still has this test ahead of them. */
export function mayReadAnswers(db: Db, user: User, test: Test): boolean {
  if (!can(user, "seeOverdue")) return false;
  if (test.status === "draft" || test.status === "ready" || test.approved_by === user.id || writersOf(db, test).includes(user.id)) return true;
  return !db.prepare("SELECT 1 FROM training WHERE user_id = ? AND status = 'open' AND COALESCE(passed, 0) = 0 AND issue_id IS ? AND (issue_id IS NOT NULL OR kind = 'induction')").get(user.id, test.issue_id);
}
