import { randomInt } from "node:crypto";
import { AegisError, audit, requireReason, SYSTEM } from "./audit.ts";
import { getParam, num } from "./settings.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, cairoDay, isDay, nowIso, showDate } from "./time.ts";
import { canSeeRecordOf, getTraining, type TrainingRow } from "./training.ts";
import { getTest, needFor, questionsOf, subjectName, testName, type Question, type Test } from "./training-tests.ts";
import { actorOf, assertCan, getUser, has, type User } from "./users.ts";

/**
 * Taking a training test (TR-16), what follows a fail (TR-17), certificates (TR-18) and how a test does (TR-19).
 * AEGIS draws the questions and marks the answers; the right ones never reach the browser. After a fail the next attempt
 * waits for its retraining, and after a second fail for the day it was raised to HR and the department manager.
 */
export type Attempt = {
  id: number; training_id: number; test_id: number; user_id: number; no: number; paper: { q: number; order: number[] }[]; started_at: string; marked_at: string | null;
  given: { q: number; chosen: number[] }[] | null; asked: number; right_count: number | null; score: number | null; pass_mark: number | null; passed: number | null;
};
export type Retraining = { id: number; attempt_id: number; given_on: string; trainer: string; covered: string; raised_on: string | null; recorder: string; recorded_at: string };

type AttemptRow = Omit<Attempt, "paper" | "given"> & { paper: string; given: string | null };
const readAttempt = (r: AttemptRow): Attempt => ({ ...r, paper: JSON.parse(r.paper) as Attempt["paper"], given: r.given ? (JSON.parse(r.given) as Attempt["given"]) : null });

export function getAttempt(db: Db, id: number): Attempt | null {
  const row = db.prepare("SELECT * FROM tt_attempts WHERE id = ?").get(id) as AttemptRow | undefined;
  return row ? readAttempt(row) : null;
}

export function attemptsOf(db: Db, trainingId: number): Attempt[] {
  return (db.prepare("SELECT * FROM tt_attempts WHERE training_id = ? ORDER BY no").all(trainingId) as AttemptRow[]).map(readAttempt);
}

export function retrainingAfter(db: Db, attemptId: number): Retraining | null {
  return (db.prepare("SELECT r.*, u.name AS recorder FROM tt_retraining r JOIN users u ON u.id = r.recorded_by WHERE r.attempt_id = ?").get(attemptId) as Retraining | undefined) ?? null;
}

// ── Taking a test (TR-16) ──

/** A fair shuffle: every order is as likely as any other. */
function shuffled<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export type Turn = "take" | "resume" | "passed" | "retraining";

/** Where a person is with the test of one training item. */
export function turnOf(db: Db, row: Pick<TrainingRow, "id" | "passed">): { turn: Turn; last: Attempt | null } {
  const last = attemptsOf(db, row.id).at(-1) ?? null;
  if (row.passed === 1) return { turn: "passed", last };
  if (last && !last.marked_at) return { turn: "resume", last };
  if (last && !retrainingAfter(db, last.id)) return { turn: "retraining", last };
  return { turn: "take", last };
}

/** Starts an attempt, or comes back to the one already started: the same questions in the same order. */
export function startAttempt(db: Db, user: User, trainingId: number): Attempt {
  const row = getTraining(db, trainingId);
  if (!row || row.user_id !== user.id) throw new AegisError("This training is not yours.");
  if (row.status !== "open") throw new AegisError("This training is already closed.");
  const { turn, last } = turnOf(db, row);
  if (turn === "resume") return last!;
  if (turn === "passed") throw new AegisError("You have passed this test. Sign the training to complete it.");
  if (turn === "retraining") throw new AegisError("Quality arranges retraining first. The test opens again once it is on record.");
  const need = needFor(db, row);
  if (need.state !== "test") throw new AegisError(need.state === "knows" ? "You know the answers of this test, so you do not take it." : "There is no test to take here.");
  const paper = shuffled(questionsOf(db, need.test.id)).slice(0, need.test.ask).map((q) => ({ q: q.id, order: shuffled(q.answers.map((_, i) => i)) }));
  const at = nowIso();
  const no = (last?.no ?? 0) + 1;
  return tx(db, () => {
    const id = Number(db.prepare("INSERT INTO tt_attempts (training_id, test_id, user_id, no, paper, started_at, asked) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(trainingId, need.test.id, user.id, no, JSON.stringify(paper), at, paper.length).lastInsertRowid);
    audit(db, actorOf(user), { action: "Training test opened", entity: "training", ref: user.name, summary: `${user.name} opened ${testName(need.test)}, attempt ${no}.` }, at);
    return getAttempt(db, id)!;
  });
}

export type Asked = { id: number; text: string; many: boolean; place: string; answers: string[] };

/** The paper as the person sees it. It never says which answers are right: that stays on the server. */
export function paperOf(db: Db, attempt: Attempt): Asked[] {
  const all = new Map(questionsOf(db, attempt.test_id).map((q) => [q.id, q]));
  return attempt.paper.map((p) => {
    const q = all.get(p.q)!;
    return { id: q.id, text: q.text, many: !!q.many, place: q.place, answers: p.order.map((i) => q.answers[i].text) };
  });
}

function isRight(q: Question, chosen: number[]): boolean {
  const right = q.answers.flatMap((a, i) => (a.right ? [i] : []));
  return right.length === chosen.length && right.every((i) => chosen.includes(i));
}

/** Marks an attempt. `chosen` holds, for each question, the places of the ticked answers as they were shown. */
export function markAttempt(db: Db, user: User, attemptId: number, chosen: Map<number, number[]>): Attempt {
  const attempt = getAttempt(db, attemptId);
  if (!attempt || attempt.user_id !== user.id) throw new AegisError("This test is not yours.");
  if (attempt.marked_at) throw new AegisError("This attempt is already marked.");
  const row = getTraining(db, attempt.training_id)!;
  if (row.status !== "open") throw new AegisError("This training is already closed. A newer issue may have replaced it.");
  const all = new Map(questionsOf(db, attempt.test_id).map((q) => [q.id, q]));
  const empty: number[] = [];
  const given = attempt.paper.map((p, i) => {
    const ticked = [...new Set(chosen.get(p.q) ?? [])].filter((n) => Number.isInteger(n) && n >= 0 && n < p.order.length);
    if (!ticked.length) empty.push(i + 1);
    if (ticked.length > 1 && !all.get(p.q)!.many) throw new AegisError(`Question ${i + 1} takes one answer. Nothing was marked.`);
    return { q: p.q, chosen: ticked.map((n) => p.order[n]).sort((a, b) => a - b) };
  });
  if (empty.length) throw new AegisError(`Please answer question ${empty.join(", ")}. Nothing was marked.`);
  const right = given.filter((g) => isRight(all.get(g.q)!, g.chosen)).length;
  const score = Math.floor((right * 100) / attempt.asked);
  const passMark = num(db, "P-07");
  const passed = score >= passMark;
  const test = getTest(db, attempt.test_id)!;
  const at = nowIso();
  return tx(db, () => {
    db.prepare("UPDATE tt_attempts SET marked_at = ?, given = ?, right_count = ?, score = ?, pass_mark = ?, passed = ? WHERE id = ?").run(at, JSON.stringify(given), right, score, passMark, passed ? 1 : 0, attemptId);
    db.prepare("UPDATE training SET score = ?, passed = ? WHERE id = ?").run(score, passed ? 1 : 0, row.id);
    audit(db, actorOf(user), {
      action: passed ? "Training test passed" : "Training test not passed", entity: "training", ref: user.name,
      summary: `${user.name} answered ${right} of ${attempt.asked} right (${score}%, pass mark ${passMark}%) in ${testName(test)}, attempt ${attempt.no}: ${passed ? "passed" : "not passed"}.`,
      before: { score: row.score }, after: { attempt: attempt.no, right, asked: attempt.asked, score, passMark, passed },
    }, at);
    if (!passed && attempt.no >= 2) tellManager(db, user, test, attempt.no, at);
    return getAttempt(db, attemptId)!;
  });
}

/** TR-17: after a second fail the department manager has a notice in AEGIS. Nothing is sent by e-mail. */
function tellManager(db: Db, user: User, test: Test, no: number, at: string) {
  const manager = db.prepare("SELECT id, name FROM users WHERE hr_id = ? COLLATE NOCASE AND status = 'active'").get(user.manager_hr_id ?? "") as { id: number; name: string } | undefined;
  if (!manager) return;
  db.prepare("INSERT INTO outbox (to_user_id, subject, body, created_at) VALUES (?, ?, ?, ?)").run(
    manager.id, `Training test not passed: ${user.name}`,
    `${user.name} has not passed the test of ${subjectName(test)} after ${no} attempts, so this work is not done alone yet. Quality arranges the retraining with you and HR.`, at,
  );
  audit(db, SYSTEM, { action: "Manager told of a failed test", entity: "training", ref: user.name, summary: `A notice for ${manager.name} was prepared in AEGIS: ${user.name} has not passed ${testName(test)}, after ${no} attempts.` }, at);
}

export type Marked = Asked & { right: boolean; chosen: string[]; correct: string[] };

/** Each question of a marked attempt, with what was answered. Screens show the right answers only to Quality, or after a pass. */
export function markedPaper(db: Db, attempt: Attempt): Marked[] {
  const all = new Map(questionsOf(db, attempt.test_id).map((q) => [q.id, q]));
  return paperOf(db, attempt).map((a) => {
    const q = all.get(a.id)!;
    const chosen = attempt.given?.find((g) => g.q === a.id)?.chosen ?? [];
    return { ...a, right: isRight(q, chosen), chosen: chosen.map((i) => q.answers[i].text), correct: q.answers.filter((x) => x.right).map((x) => x.text) };
  });
}

/** The places in the document to read again: those of the questions answered wrongly, each once. */
export function placesToRead(db: Db, attempt: Attempt): string[] {
  return [...new Set(markedPaper(db, attempt).filter((m) => !m.right).map((m) => m.place))];
}

// ── After a fail (TR-17) ──

export type RetrainingInput = { givenOn: string; trainer: string; covered: string; raisedOn: string };

/** Quality records the retraining after a fail. After a second fail it also records the day HR and the manager were told. */
export function recordRetraining(db: Db, quality: User, attemptId: number, input: RetrainingInput, today = cairoDay()): { name: string; next: number } {
  assertCan(quality, "manageTraining");
  const attempt = getAttempt(db, attemptId);
  if (!attempt || attempt.passed !== 0) throw new AegisError("Retraining is recorded after a test that was not passed.");
  if (attempt.user_id === quality.id) throw new AegisError("Someone else in Quality records your own retraining.");
  if (retrainingAfter(db, attemptId)) throw new AegisError("The retraining after this attempt is already on record.");
  const row = getTraining(db, attempt.training_id)!;
  if (row.status !== "open") throw new AegisError("This training is already closed.");
  const trainer = input.trainer.trim().slice(0, 120);
  const covered = input.covered.trim().slice(0, 1000);
  if (trainer.length < 3) throw new AegisError("Please name who gave the retraining.");
  if (covered.length < 5) throw new AegisError("Please say what it covered.");
  const failedOn = cairoDay(attempt.marked_at!);
  const inTime = (day: string) => isDay(day) && day >= failedOn && day <= today;
  if (!inTime(input.givenOn)) throw new AegisError(`Please give the day of the retraining, from ${showDate(failedOn)} (the day of the test) to today.`);
  const second = attempt.no >= 2;
  if (second && !inTime(input.raisedOn)) throw new AegisError("This test was not passed twice. Please give the day it was raised to HR and the department manager.");
  const person = getUser(db, attempt.user_id)!;
  const at = nowIso();
  tx(db, () => {
    db.prepare("INSERT INTO tt_retraining (attempt_id, given_on, trainer, covered, raised_on, recorded_by, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(attemptId, input.givenOn, trainer, covered, second ? input.raisedOn : null, quality.id, at);
    audit(db, actorOf(quality), {
      action: "Retraining recorded", entity: "training", ref: person.name,
      summary: `${trainer} retrained ${person.name} on ${input.givenOn} after attempt ${attempt.no} of the test on ${row.title}${second ? `. It was raised to HR and the department manager on ${input.raisedOn}` : ""}. The next attempt is open.`,
      after: { attempt: attempt.no, givenOn: input.givenOn, trainer, covered, raisedOn: second ? input.raisedOn : null },
    }, at);
  });
  return { name: person.name, next: attempt.no + 1 };
}

/**
 * GEN-06: retraining recorded in the last day whose next attempt is not taken yet. Its form is gone once it is recorded,
 * so the tests page says what was done and what is open now (the ease-of-use audit of 19 December 2026).
 */
export type RetrainedRow = { attempt_id: number; name: string; hr_id: string; title: string; next: number; given_on: string; trainer: string };
export function retrainedLately(db: Db, now = Date.now()): RetrainedRow[] {
  return db.prepare(
    `SELECT a.id AS attempt_id, u.name, u.hr_id, t.title, a.no + 1 AS next, r.given_on, r.trainer FROM tt_retraining r JOIN tt_attempts a ON a.id = r.attempt_id
     JOIN training t ON t.id = a.training_id JOIN users u ON u.id = a.user_id
     WHERE r.recorded_at >= ? AND t.status = 'open' AND NOT EXISTS (SELECT 1 FROM tt_attempts b WHERE b.training_id = a.training_id AND b.no > a.no) ORDER BY r.recorded_at DESC`,
  ).all(nowIso(now - 24 * 3600 * 1000)) as RetrainedRow[];
}

export type FailedRow = { attempt_id: number; training_id: number; no: number; marked_at: string; score: number; name: string; hr_id: string; user_id: number; title: string; due_on: string };

/** Tests not passed whose retraining is still to be recorded. */
export function waitingRetraining(db: Db): FailedRow[] {
  return db.prepare(
    `SELECT a.id AS attempt_id, a.training_id, a.no, a.marked_at, a.score, u.name, u.hr_id, u.id AS user_id, t.title, t.due_on FROM tt_attempts a JOIN training t ON t.id = a.training_id JOIN users u ON u.id = a.user_id
     WHERE a.passed = 0 AND t.status = 'open' AND t.passed = 0 AND u.status = 'active' AND NOT EXISTS (SELECT 1 FROM tt_retraining r WHERE r.attempt_id = a.id)
       AND NOT EXISTS (SELECT 1 FROM tt_attempts b WHERE b.training_id = a.training_id AND b.no > a.no) ORDER BY a.marked_at`,
  ).all() as FailedRow[];
}

/** GEN-14: a test passed on a training Quality completes by its day (the induction). The person has done their part: Quality records the day. */
export function waitingForDay(db: Db): FailedRow[] {
  return db.prepare(
    `SELECT a.id AS attempt_id, a.training_id, a.no, a.marked_at, a.score, u.name, u.hr_id, u.id AS user_id, t.title, t.due_on FROM tt_attempts a JOIN training t ON t.id = a.training_id JOIN users u ON u.id = a.user_id
     WHERE a.passed = 1 AND t.status = 'open' AND t.passed = 1 AND t.issue_id IS NULL AND u.status = 'active' ORDER BY a.marked_at, a.id`,
  ).all() as FailedRow[];
}

// ── Certificates (TR-18) ──

export type Certificate = {
  id: number; number: string; training_id: number; attempt_id: number; user_id: number; hr_id: string; name: string; job_title: string; department: string; code: string; issue_no: number | null; title: string; type: string | null;
  score: number; pass_mark: number; test_version: number; test_approver: string; completed_on: string; issued_at: string; withdrawn_at: string | null; withdrawn_reason: string | null; withdrawer: string | null; issue_status: string | null; person_status: string;
  /** TR-22: the day it stops being valid, worked out each time; none for the induction, which is held once. */
  valid_until: string | null;
};
const CERTIFICATE = `SELECT c.*, u.hr_id, u.status AS person_status, w.name AS withdrawer, i.status AS issue_status, d.type FROM tt_certificates c JOIN users u ON u.id = c.user_id JOIN training t ON t.id = c.training_id
  LEFT JOIN issues i ON i.id = t.issue_id LEFT JOIN documents d ON d.id = i.document_id LEFT JOIN users w ON w.id = c.withdrawn_by`;

/** Writes the certificate of training just completed, if its test was passed in AEGIS. Called inside the transaction that completes it. */
export function giveCertificate(db: Db, trainingId: number, completedOn: string, at: string): string | null {
  const attempt = attemptsOf(db, trainingId).find((a) => a.passed === 1);
  if (!attempt) return null;
  const test = getTest(db, attempt.test_id)!;
  const person = getUser(db, attempt.user_id)!;
  const passedOn = cairoDay(attempt.marked_at!);
  const day = completedOn > passedOn ? completedOn : passedOn;
  const year = day.slice(0, 4);
  const { n } = db.prepare("SELECT COALESCE(MAX(CAST(substr(number, 9) AS INTEGER)), 0) + 1 AS n FROM tt_certificates WHERE number LIKE ?").get(`TC-${year}-%`) as { n: number };
  const number = `TC-${year}-${String(n).padStart(4, "0")}`;
  db.prepare(
    `INSERT INTO tt_certificates (number, training_id, attempt_id, user_id, name, job_title, department, code, issue_no, title, score, pass_mark, test_version, test_approver, completed_on, issued_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(number, trainingId, attempt.id, person.id, person.name, person.job_title, person.department ?? "", test.code ?? "", test.issue_no, test.title, attempt.score, attempt.pass_mark, test.version, test.approver, day, at);
  audit(db, SYSTEM, {
    action: "Training certificate issued", entity: "certificate", ref: number, summary: `Certificate ${number} was issued to ${person.name} for ${subjectName(test)}. Test passed with ${attempt.score}%.`,
    after: { number, name: person.name, subject: subjectName(test), score: attempt.score, passMark: attempt.pass_mark, completedOn: day },
  }, at);
  return number;
}

/**
 * TR-22: a certificate of a document is valid until its annual refresher falls due (QAS002): the first refresher date
 * (P-06) after the day it was completed, with the days given to do the training (P-05). The refresher assigns the
 * document again on that date, and passing it gives a new certificate. The induction, held once, does not expire.
 */
export function validUntil(db: Db, c: Pick<Certificate, "code" | "completed_on">): string | null {
  if (!c.code) return null;
  const mmdd = String(getParam(db, "P-06"));
  let refresher = `${c.completed_on.slice(0, 4)}-${mmdd}`;
  if (refresher <= c.completed_on) refresher = `${Number(c.completed_on.slice(0, 4)) + 1}-${mmdd}`;
  return addDays(refresher, num(db, "P-05"));
}
const withValidity = (db: Db, c: Omit<Certificate, "valid_until">): Certificate => ({ ...c, valid_until: validUntil(db, c) });

export function getCertificate(db: Db, viewer: User, number: string): Certificate | null {
  const c = db.prepare(`${CERTIFICATE} WHERE c.number = ?`).get(number) as Omit<Certificate, "valid_until"> | undefined;
  return c && canSeeRecordOf(db, viewer, getUser(db, c.user_id)!) ? withValidity(db, c) : null;
}

/** The certificates a person may see: their own, their team's, or everyone's for Quality and the Inspector. */
export function listCertificates(db: Db, viewer: User, q = ""): Certificate[] {
  const like = `%${q.trim().replace(/[%_\\]/g, "\\$&")}%`;
  const everyone = has(viewer, "document_controller", "quality_approver", "inspector") ? 1 : 0;
  return db.prepare(
    `${CERTIFICATE} WHERE (? = 1 OR u.id = ? OR u.manager_hr_id = ? COLLATE NOCASE)
       AND (c.number LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.code LIKE ? ESCAPE '\\' OR c.title LIKE ? ESCAPE '\\') ORDER BY c.id DESC`,
  ).all(everyone, viewer.id, viewer.hr_id, like, like, like, like).map((c) => withValidity(db, c as Omit<Certificate, "valid_until">));
}

/** Every certificate of one person, the newest first. Whoever asks has read already whose record they may open. */
export const certificatesOf = (db: Db, userId: number): Certificate[] =>
  db.prepare(`${CERTIFICATE} WHERE c.user_id = ? ORDER BY c.id DESC`).all(userId).map((c) => withValidity(db, c as Omit<Certificate, "valid_until">));

export function certificateOf(db: Db, trainingId: number): string | null {
  return (db.prepare("SELECT number FROM tt_certificates WHERE training_id = ?").get(trainingId) as { number: string } | undefined)?.number ?? null;
}

/** What a certificate is worth today: Quality may have withdrawn it, the document may have a newer issue, or its annual refresher may be past due (TR-22). */
export function certificateState(c: Pick<Certificate, "withdrawn_at" | "issue_status"> & { valid_until?: string | null }, today = cairoDay()): "valid" | "earlier" | "expired" | "withdrawn" {
  if (c.withdrawn_at) return "withdrawn";
  if (c.issue_status === "obsolete") return "earlier";
  return c.valid_until && c.valid_until < today ? "expired" : "valid";
}
/** TR-22: Home tells of a certificate this many days before it expires. */
export const CERT_WARN_DAYS = 30;
export type Expiring = Certificate & { expired: boolean };

/**
 * TR-22: the certificates a viewer hears of on Home, from those they may see (their own, their staff's, or everyone's for
 * Quality and the Inspector): each person's latest certificate of each document, not withdrawn, not of an earlier issue,
 * of a person still active, that has expired or expires within CERT_WARN_DAYS. A newer certificate of the same document,
 * from the refresher, takes its place, so the old one is no longer told of.
 */
export function expiringCertificates(db: Db, viewer: User, today = cairoDay()): Expiring[] {
  const limit = addDays(today, CERT_WARN_DAYS);
  const seen = new Set<string>();
  const out: Expiring[] = [];
  for (const c of listCertificates(db, viewer)) {
    if (!c.code || c.withdrawn_at) continue;
    const key = `${c.user_id}:${c.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (c.person_status !== "active" || c.issue_status === "obsolete" || !c.valid_until || c.valid_until > limit) continue;
    out.push({ ...c, expired: c.valid_until < today });
  }
  return out.sort((a, b) => a.valid_until!.localeCompare(b.valid_until!) || a.name.localeCompare(b.name));
}

export const CERTIFICATE_STATE = { valid: "Valid", earlier: "Earlier issue", expired: "Expired", withdrawn: "Withdrawn" } as const;

export function withdrawCertificate(db: Db, approver: User, number: string, reason: string) {
  assertCan(approver, "approveQuality");
  const c = getCertificate(db, approver, number);
  if (!c) throw new AegisError("Unknown certificate.");
  if (c.withdrawn_at) throw new AegisError("This certificate is already withdrawn.");
  if (c.user_id === approver.id) throw new AegisError("Another Quality Approver decides about your own certificate.");
  const why = requireReason(reason);
  const at = nowIso();
  tx(db, () => {
    db.prepare("UPDATE tt_certificates SET withdrawn_at = ?, withdrawn_by = ?, withdrawn_reason = ? WHERE id = ?").run(at, approver.id, why, c.id);
    audit(db, actorOf(approver), { action: "Training certificate withdrawn", entity: "certificate", ref: c.number, summary: `Certificate ${c.number} of ${c.name} was withdrawn. It stays on record, marked as withdrawn.`, before: { withdrawn: false }, after: { withdrawn: true }, reason: why }, at);
  });
}

// ── How a test does (TR-19) ──

export type TestFigures = { people: number; firstTime: number; firstPct: number | null; notYet: number; questions: { id: number; text: string; place: string; asked: number; right: number; pct: number | null }[] };

/** Every attempt at one version of a test, newest first, with who made it. */
export function attemptsOfTest(db: Db, testId: number): (Attempt & { name: string; hr_id: string })[] {
  const rows = db.prepare("SELECT a.*, u.name, u.hr_id FROM tt_attempts a JOIN users u ON u.id = a.user_id WHERE a.test_id = ? ORDER BY a.id DESC").all(testId) as (AttemptRow & { name: string; hr_id: string })[];
  return rows.map((r) => ({ ...readAttempt(r), name: r.name, hr_id: r.hr_id }));
}

/** How many passed the first time, and the questions people miss: they say whether the training and the test are clear. */
export function testFigures(db: Db, testId: number): TestFigures {
  const marked = (db.prepare("SELECT * FROM tt_attempts WHERE test_id = ? AND marked_at IS NOT NULL").all(testId) as AttemptRow[]).map(readAttempt);
  const first = marked.filter((a) => a.no === 1);
  const firstTime = first.filter((a) => a.passed).length;
  const passed = new Set(marked.filter((a) => a.passed).map((a) => a.training_id));
  const results = marked.flatMap((a) => markedPaper(db, a));
  const questions = questionsOf(db, testId).map((q) => {
    const of = results.filter((r) => r.id === q.id);
    const right = of.filter((r) => r.right).length;
    return { id: q.id, text: q.text, place: q.place, asked: of.length, right, pct: of.length ? Math.floor((right * 100) / of.length) : null };
  });
  return {
    people: new Set(marked.map((a) => a.user_id)).size, firstTime, firstPct: first.length ? Math.floor((firstTime * 100) / first.length) : null,
    notYet: new Set(marked.map((a) => a.training_id).filter((id) => !passed.has(id))).size,
    questions: questions.sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101)),
  };
}
