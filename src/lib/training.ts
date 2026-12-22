import { AegisError, audit, recordEvent, requireReason, SYSTEM, type Actor } from "./audit.ts";
import { getParam, num } from "./settings.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, cairoDay, fromCairo, isDay, nowIso, showDate, showTime } from "./time.ts";
import { giveCertificate } from "./training-attempts.ts";
import { needFor, requirePassed } from "./training-tests.ts";
import { actorOf, assertCan, confirmIdentity, getUser, has, listUsers, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * Training (TR-01 to TR-11), following QAS002: the matrix of job title x document, assignments on approval, for
 * joiners, for movers and on the annual refresher date, the level 1 "read and understood" signature, the
 * individual record and the overdue list. A training record is never deleted or changed once complete (TR-10).
 */
export type TrainingRow = {
  id: number;
  user_id: number;
  document_id: number | null;
  issue_id: number | null;
  kind: "issue" | "induction" | "joiner" | "mover" | "refresher" | "external" | "correction" | "plan";
  title: string;
  assigned_at: string;
  due_on: string;
  status: "open" | "done" | "superseded";
  done_at: string | null;
  statement: string | null;
  score: number | null;
  passed: number | null;
  file_sha256: string | null;
  corrects_id: number | null;
  reason: string | null;
  /** The Annual Training Plan item this assignment comes from (kind "plan" only; TR-12). */
  plan_item_id: number | null;
};

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * GEN-03 and TR-11: a completion is either a moment or a day. A read confirmation (the row carries its issue) is
 * signed by the person at a moment, and a correction is written at a moment. Everything else is completed by
 * Quality from the day it was held: induction, training outside AEGIS and a session of the plan. Those are the only
 * five ways a training row is completed, so the row itself says which one it is, with no guess from the stored time.
 */
export function completedOnDay(row: Pick<TrainingRow, "issue_id" | "kind">): boolean {
  return !row.issue_id && row.kind !== "correction";
}

/**
 * The instant stored for a day held: the first minute of that day in Cairo, or the first that exists on the night
 * Egypt's clock moves forward at midnight. Older rows hold midnight UTC, which is also on the same Cairo day.
 */
export function heldOnAt(day: string): string {
  return fromCairo(`${day}T00:00`) ?? fromCairo(`${day}T01:00`)!;
}

/** When the training was completed, as people read it: the day it was held, or the moment it was signed. */
export function showCompleted(row: Pick<TrainingRow, "done_at" | "issue_id" | "kind">): string {
  if (!row.done_at) return "";
  return completedOnDay(row) ? showDate(cairoDay(row.done_at)) : showTime(row.done_at);
}

type EffectiveDoc = { document_id: number; issue_id: number; code: string; type: string; title: string; issue_no: number };

function effectiveDocsFor(db: Db, jobTitle: string): EffectiveDoc[] {
  return db.prepare(
    `SELECT d.id AS document_id, i.id AS issue_id, d.code, d.type, d.title, i.issue_no FROM matrix m
     JOIN documents d ON d.id = m.document_id JOIN issues i ON i.document_id = d.id AND i.status = 'effective'
     WHERE m.job_title = ? AND d.cancelled = 0 ORDER BY d.code`,
  ).all(jobTitle) as EffectiveDoc[];
}

function docLabel(code: string, type: string, issueNo: number, title: string): string {
  return `${type === "Form" ? `${code}/V${pad2(issueNo)}` : code} issue ${pad2(issueNo)}: ${title}`;
}

function hasOpenOrDone(db: Db, userId: number, issueId: number): boolean {
  return !!db.prepare("SELECT 1 FROM training WHERE user_id = ? AND issue_id = ? AND status IN ('open','done')").get(userId, issueId);
}

function assign(db: Db, userId: number, kind: TrainingRow["kind"], title: string, due: string, docId: number | null, issueId: number | null, at: string) {
  db.prepare(
    `INSERT INTO training (user_id, document_id, issue_id, kind, title, assigned_at, due_on, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`,
  ).run(userId, docId, issueId, kind, title, at, due);
}

// ── The matrix (TR-01) ──

export function matrix(db: Db): { job_title: string; document_id: number; code: string; title: string }[] {
  return db.prepare(
    `SELECT m.job_title, m.document_id, d.code, d.title FROM matrix m JOIN documents d ON d.id = m.document_id ORDER BY m.job_title, d.code`,
  ).all() as { job_title: string; document_id: number; code: string; title: string }[];
}

export function jobTitles(db: Db): string[] {
  const rows = db.prepare(
    `SELECT job_title FROM users WHERE status = 'active' AND job_title <> '' UNION SELECT job_title FROM matrix ORDER BY 1`,
  ).all() as { job_title: string }[];
  return rows.map((r) => r.job_title);
}

/** The value of the job-title list that asks for a title it does not hold. */
export const NEW_TITLE = "new";
/** The job title a person chose from the list, or wrote because it is not listed: one way only, never both (GEN-06). */
export function chosenTitle(choice: string, written: string): string {
  if (choice === NEW_TITLE) {
    if (!written.trim()) throw new AegisError("Write the new job title.");
    return written.trim();
  }
  if (!choice.trim()) throw new AegisError("Choose the job title, or choose A job title not listed and write it.");
  return choice;
}
/** Adds a document to a job title. Active people with that title are assigned it at once if it is Effective. */
export function addToMatrix(db: Db, quality: User, jobTitle: string, documentId: number, reason: string, today = cairoDay()) {
  assertCan(quality, "manageTraining");
  const why = requireReason(reason);
  const title = jobTitle.trim();
  if (!title) throw new AegisError("Please give the job title.");
  const doc = db.prepare("SELECT id, code, title, type, cancelled FROM documents WHERE id = ?").get(documentId) as { id: number; code: string; title: string; type: string; cancelled: number } | undefined;
  if (!doc || doc.cancelled) throw new AegisError("Unknown or cancelled document.");
  if (db.prepare("SELECT 1 FROM matrix WHERE job_title = ? AND document_id = ?").get(title, documentId)) return;
  const at = nowIso();
  tx(db, () => {
    db.prepare("INSERT INTO matrix (job_title, document_id, added_at) VALUES (?, ?, ?)").run(title, documentId, at);
    audit(db, actorOf(quality), { action: "Training matrix changed", entity: "matrix", ref: title, summary: `${doc.code} added to the training matrix for ${title}.`, after: { jobTitle: title, document: doc.code, change: "added" }, reason: why }, at);
    const issue = db.prepare("SELECT id, issue_no FROM issues WHERE document_id = ? AND status = 'effective'").get(documentId) as { id: number; issue_no: number } | undefined;
    if (issue) {
      const due = addDays(today, num(db, "P-05"));
      const people = db.prepare("SELECT id FROM users WHERE status = 'active' AND job_title = ? COLLATE NOCASE").all(title) as { id: number }[];
      for (const p of people) if (!hasOpenOrDone(db, p.id, issue.id)) assign(db, p.id, "issue", docLabel(doc.code, doc.type, issue.issue_no, doc.title), due, doc.id, issue.id, at);
    }
  });
}

export function removeFromMatrix(db: Db, quality: User, jobTitle: string, documentId: number, reason: string) {
  assertCan(quality, "manageTraining");
  const why = requireReason(reason);
  const doc = db.prepare("SELECT code FROM documents WHERE id = ?").get(documentId) as { code: string } | undefined;
  if (!doc) return;
  tx(db, () => {
    const done = db.prepare("DELETE FROM matrix WHERE job_title = ? AND document_id = ?").run(jobTitle, documentId);
    if (done.changes) audit(db, actorOf(quality), { action: "Training matrix changed", entity: "matrix", ref: jobTitle, summary: `${doc.code} removed from the training matrix for ${jobTitle}.`, before: { jobTitle, document: doc.code }, after: { change: "removed" }, reason: why });
  });
}

/**
 * TR-01, GEN-06: the matrix as a grid, job titles by documents, saved at once with one reason for every change (the
 * ease-of-use audit of 19 December 2026 found a reason box on every row). `shown` is what the grid offered; `ticked`
 * holds "document id, tab, job title" for each box ticked in it. Only the boxes that differ from the matrix change, each
 * recorded with the reason, and all of them or none.
 */
export const cellKey = (documentId: number, jobTitle: string) => `${documentId}\t${jobTitle}`;
export function changeMatrix(
  db: Db, quality: User, shown: { titles: string[]; documents: number[] }, ticked: Set<string>, reason: string, today = cairoDay(),
): { added: string[]; removed: string[] } {
  assertCan(quality, "manageTraining");
  const have = new Set(matrix(db).map((r) => cellKey(r.document_id, r.job_title)));
  const add: [string, number][] = [];
  const remove: [string, number][] = [];
  for (const title of shown.titles)
    for (const documentId of shown.documents) {
      const key = cellKey(documentId, title);
      if (ticked.has(key) && !have.has(key)) add.push([title, documentId]);
      if (!ticked.has(key) && have.has(key)) remove.push([title, documentId]);
    }
  if (!add.length && !remove.length) return { added: [], removed: [] };
  requireReason(reason);
  tx(db, () => {
    for (const [title, documentId] of add) addToMatrix(db, quality, title, documentId, reason, today);
    for (const [title, documentId] of remove) removeFromMatrix(db, quality, title, documentId, reason);
  });
  const code = (id: number) => (db.prepare("SELECT code FROM documents WHERE id = ?").get(id) as { code: string } | undefined)?.code ?? String(id);
  const named = (list: [string, number][]) => list.map(([title, documentId]) => `${code(documentId)} for ${title}`);
  return { added: named(add), removed: named(remove) };
}

/** The documents the grid shows: every one the matrix names, and every Effective one, by code. */
export function matrixDocuments(db: Db): { id: number; code: string; title: string }[] {
  return db.prepare(
    `SELECT d.id, d.code, d.title FROM documents d WHERE d.cancelled = 0 AND (EXISTS (SELECT 1 FROM matrix m WHERE m.document_id = d.id)
     OR EXISTS (SELECT 1 FROM issues i WHERE i.document_id = d.id AND i.status = 'effective')) ORDER BY d.code`,
  ).all() as { id: number; code: string; title: string }[];
}

/** Job titles with no documents, and documents with no job title, for Quality's review of the matrix (RA-001, R-13). */
export function matrixGaps(db: Db) {
  const titles = (db.prepare(
    `SELECT DISTINCT u.job_title FROM users u WHERE u.status = 'active' AND u.job_title <> '' AND NOT EXISTS (SELECT 1 FROM matrix m WHERE m.job_title = u.job_title) ORDER BY 1`,
  ).all() as { job_title: string }[]).map((r) => r.job_title);
  const documents = db.prepare(
    `SELECT d.code, d.title FROM documents d WHERE d.cancelled = 0 AND EXISTS (SELECT 1 FROM issues i WHERE i.document_id = d.id AND i.status = 'effective')
     AND NOT EXISTS (SELECT 1 FROM matrix m WHERE m.document_id = d.id) ORDER BY d.code`,
  ).all() as { code: string; title: string }[];
  return { titles, documents };
}

// ── Assignments ──

/**
 * TR-02: when an issue is approved, everyone whose job title needs it is assigned it, due before it takes effect. Asked
 * again on the day it takes effect (DC-34), it adds only those who took such a job in between.
 */
export function assignForIssue(db: Db, issueId: number, due: string) {
  const row = db.prepare(
    `SELECT d.id AS document_id, d.code, d.type, d.title, i.issue_no FROM issues i JOIN documents d ON d.id = i.document_id WHERE i.id = ?`,
  ).get(issueId) as { document_id: number; code: string; type: string; title: string; issue_no: number };
  const people = (db.prepare(
    `SELECT DISTINCT u.id FROM users u JOIN matrix m ON m.job_title = u.job_title WHERE u.status = 'active' AND m.document_id = ?`,
  ).all(row.document_id) as { id: number }[]).filter((p) => !hasOpenOrDone(db, p.id, issueId));
  const at = nowIso();
  tx(db, () => {
    for (const p of people) assign(db, p.id, "issue", docLabel(row.code, row.type, row.issue_no, row.title), due, row.document_id, issueId, at);
    if (people.length) audit(db, SYSTEM, { action: "Training assigned", entity: "document", ref: row.code, summary: `${docLabel(row.code, row.type, row.issue_no, row.title)} assigned to ${countOf(people.length, "person", "people")}, due ${due}.` }, at);
  });
}

/** When an issue becomes Obsolete, unfinished training on it is superseded by the new issue's. */
export function supersedeOpenTraining(db: Db, issueId: number) {
  db.prepare("UPDATE training SET status = 'superseded' WHERE issue_id = ? AND status = 'open'").run(issueId);
}

/** TR-03: a joiner gets induction within the first month (P-05) and every document their job title needs. */
export function onJoiner(db: Db, userId: number, today = cairoDay()) {
  const user = getUser(db, userId)!;
  const joined = user.joined_on && isDay(user.joined_on) ? user.joined_on : today;
  const due = addDays(joined, num(db, "P-05"));
  const at = nowIso();
  const stillNew = due >= today;
  tx(db, () => {
    if (stillNew) assign(db, user.id, "induction", "Induction, including pharmacovigilance awareness", due, null, null, at);
    const docs = effectiveDocsFor(db, user.job_title);
    const docDue = stillNew ? due : addDays(today, num(db, "P-05"));
    for (const d of docs) if (!hasOpenOrDone(db, user.id, d.issue_id)) assign(db, user.id, "joiner", docLabel(d.code, d.type, d.issue_no, d.title), docDue, d.document_id, d.issue_id, at);
    audit(db, SYSTEM, { action: "Training assigned", entity: "user", ref: user.name, summary: `${user.name} joined: ${stillNew ? "induction and " : ""}${countOf(docs.length, "document")} assigned.` }, at);
  });
}

/** TR-04: a mover gets every document the new title needs that they have not confirmed at its current issue. */
export function onMover(db: Db, userId: number, today = cairoDay()) {
  const user = getUser(db, userId)!;
  const due = addDays(today, num(db, "P-05"));
  const at = nowIso();
  let count = 0;
  tx(db, () => {
    for (const d of effectiveDocsFor(db, user.job_title)) {
      if (hasOpenOrDone(db, user.id, d.issue_id)) continue;
      assign(db, user.id, "mover", docLabel(d.code, d.type, d.issue_no, d.title), due, d.document_id, d.issue_id, at);
      count += 1;
    }
    audit(db, SYSTEM, { action: "Training assigned", entity: "user", ref: user.name, summary: `${user.name} moved to ${user.job_title}: ${countOf(count, "document")} assigned.` }, at);
  });
}

/** TR-05: on the refresher date (P-06) everyone is assigned every document in their matrix, once a year. */
export function runRefresher(db: Db, today = cairoDay()): number {
  const mmdd = String(getParam(db, "P-06"));
  if (today.slice(5) !== mmdd) return 0;
  const key = `refresher_${today.slice(0, 4)}`;
  if (db.prepare("SELECT 1 FROM settings WHERE key = ?").get(key)) return 0;
  const due = addDays(today, num(db, "P-05"));
  const at = nowIso();
  let count = 0;
  tx(db, () => {
    for (const user of listUsers(db).filter((u) => u.status === "active")) {
      for (const d of effectiveDocsFor(db, user.job_title)) {
        if (db.prepare("SELECT 1 FROM training WHERE user_id = ? AND issue_id = ? AND status = 'open'").get(user.id, d.issue_id)) continue;
        assign(db, user.id, "refresher", `Annual refresher: ${docLabel(d.code, d.type, d.issue_no, d.title)}`, due, d.document_id, d.issue_id, at);
        count += 1;
      }
    }
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(key, at);
    audit(db, SYSTEM, { action: "Annual refresher assigned", entity: "training", ref: today.slice(0, 4), summary: `Annual refresher: ${countOf(count, "item")} assigned, due ${due}.` }, at);
  });
  return count;
}

// ── Completing training ──

export function getTraining(db: Db, id: number): TrainingRow | null {
  return (db.prepare("SELECT * FROM training WHERE id = ?").get(id) as TrainingRow | undefined) ?? null;
}

/**
 * TR-06, the level 1 signature: the employee confirms "I have read and understood <code> issue <n>" by entering
 * their own password again. The record carries the name, the time, the document, the issue and the meaning.
 */
export async function confirmRead(db: Db, user: User, trainingId: number, password: string, now = Date.now()): Promise<TrainingRow> {
  const row = getTraining(db, trainingId);
  if (!row || row.user_id !== user.id) throw new AegisError("This training is not yours.");
  if (row.status !== "open") throw new AegisError("This training is already closed.");
  if (!row.issue_id) throw new AegisError("This item is completed by Quality, not by a read confirmation.");
  const knows = requirePassed(db, row);
  if (row.passed === 0) throw new AegisError("The assessment was not passed. Please speak to Quality.");
  if (!(await confirmIdentity(db, user, password))) {
    recordEvent(db, { id: user.id, name: user.name }, { action: "Signature refused", entity: "user", ref: user.name, summary: `${user.name} entered a wrong password when confirming a read.` }, nowIso(now));
    throw new AegisError("That password is not right. Nothing was signed.");
  }
  const issue = db.prepare("SELECT i.issue_no, i.status, d.code, d.type FROM issues i JOIN documents d ON d.id = i.document_id WHERE i.id = ?").get(row.issue_id) as { issue_no: number; status: string; code: string; type: string };
  if (issue.status !== "effective" && issue.status !== "approved") throw new AegisError("This issue is no longer current.");
  const code = issue.type === "Form" ? `${issue.code}/V${pad2(issue.issue_no)}` : issue.code;
  const statement = `I have read and understood ${code} issue ${pad2(issue.issue_no)}.${knows}`;
  const at = nowIso(now);
  tx(db, () => {
    db.prepare("UPDATE training SET status = 'done', done_at = ?, statement = ? WHERE id = ? AND status = 'open'").run(at, statement, trainingId);
    audit(db, actorOf(user), {
      action: "Read and understood (signature)", entity: "training", ref: code,
      summary: `${user.name} signed: "${statement}" Meaning: confirmation of reading and understanding (level 1 electronic acknowledgement).`,
      after: { statement, signedBy: user.name, at },
    }, at);
    giveCertificate(db, trainingId, cairoDay(at), at);
  });
  return getTraining(db, trainingId)!;
}

/** TR-07: Quality records an assessment score against the pass mark (P-07). */
export function recordAssessment(db: Db, quality: User, trainingId: number, score: number) {
  assertCan(quality, "manageTraining");
  const row = getTraining(db, trainingId);
  if (!row || row.status !== "open") throw new AegisError("Assessments are recorded on open training only.");
  // TR-07, TR-11: no one marks their own assessment.
  if (row.user_id === quality.id) throw new AegisError("This is your own assessment. Another person in Quality records its score.");
  if (needFor(db, row).state !== "none") throw new AegisError("This training has a test in AEGIS, which marks it. No score is entered by hand.");
  if (!Number.isInteger(score) || score < 0 || score > 100) throw new AegisError("A score is a whole number from 0 to 100.");
  const passMark = num(db, "P-07");
  const passed = score >= passMark ? 1 : 0;
  const person = getUser(db, row.user_id)!;
  tx(db, () => {
    db.prepare("UPDATE training SET score = ?, passed = ? WHERE id = ?").run(score, passed, trainingId);
    audit(db, actorOf(quality), { action: "Assessment recorded", entity: "training", ref: person.name, summary: `${person.name} scored ${score}% on ${row.title} (pass mark ${passMark}%): ${passed ? "passed" : "not passed"}.`, before: { score: row.score }, after: { score, passed: !!passed } });
  });
}

/** Induction and training held outside AEGIS are completed by Quality, with the date and an optional scan (TR-11). */
export function completeByQuality(db: Db, quality: User, trainingId: number, heldOn: string, fileHash: string | null, note: string) {
  assertCan(quality, "manageTraining");
  const row = getTraining(db, trainingId);
  if (!row || row.status !== "open") throw new AegisError("Only open training can be completed.");
  if (row.issue_id) throw new AegisError("Document training is completed by the person's own read confirmation.");
  // TR-11: no one records their own training as complete.
  if (row.user_id === quality.id) throw new AegisError("This is your own training. Another person in Quality records that you completed it.");
  requirePassed(db, row);
  if (!isDay(heldOn)) throw new AegisError("Please give the date it was held.");
  const person = getUser(db, row.user_id)!;
  const at = nowIso();
  tx(db, () => {
    db.prepare("UPDATE training SET status = 'done', done_at = ?, statement = ?, file_sha256 = ? WHERE id = ?").run(heldOnAt(heldOn), note.trim() || `Held on ${heldOn}.`, fileHash, trainingId);
    audit(db, actorOf(quality), { action: "Training completed", entity: "training", ref: person.name, summary: `${row.title} recorded as completed by ${person.name} on ${heldOn}.`, after: { heldOn, file: fileHash, note: note.trim() || null } }, at);
    giveCertificate(db, trainingId, heldOn, at);
  });
}

export function attachExternal(db: Db, quality: User, userId: number, title: string, heldOn: string, fileHash: string | null) {
  assertCan(quality, "manageTraining");
  const person = getUser(db, userId);
  if (!person) throw new AegisError("Unknown person.");
  // TR-11: no one adds training to their own record.
  if (person.id === quality.id) throw new AegisError("This is your own training record. Another person in Quality adds the training you had outside AEGIS.");
  if (title.trim().length < 3) throw new AegisError("Please describe the training.");
  if (!isDay(heldOn)) throw new AegisError("Please give the date it was held.");
  const at = nowIso();
  tx(db, () => {
    db.prepare(
      `INSERT INTO training (user_id, kind, title, assigned_at, due_on, status, done_at, statement, file_sha256) VALUES (?, 'external', ?, ?, ?, 'done', ?, ?, ?)`,
    ).run(userId, title.trim(), at, heldOn, heldOnAt(heldOn), `Held outside AEGIS on ${heldOn}.`, fileHash);
    audit(db, actorOf(quality), { action: "External training recorded", entity: "training", ref: person.name, summary: `${title.trim()} on ${heldOn} added to the record of ${person.name}.`, after: { file: fileHash } }, at);
  });
}

/** TR-10: a wrong entry is corrected by a new entry with a reason. The original stays visible. */
export function correctEntry(db: Db, quality: User, trainingId: number, correction: string, reason: string) {
  assertCan(quality, "manageTraining");
  const why = requireReason(reason);
  const row = getTraining(db, trainingId);
  if (!row) throw new AegisError("Unknown training record.");
  // TR-10, TR-11: no one corrects their own training record.
  if (row.user_id === quality.id) throw new AegisError("This is your own training record. Another person in Quality corrects it.");
  if (correction.trim().length < 3) throw new AegisError("Please write the correction.");
  const person = getUser(db, row.user_id)!;
  const at = nowIso();
  tx(db, () => {
    db.prepare(
      `INSERT INTO training (user_id, document_id, issue_id, kind, title, assigned_at, due_on, status, done_at, statement, corrects_id, reason)
       VALUES (?, ?, NULL, 'correction', ?, ?, ?, 'done', ?, ?, ?, ?)`,
    ).run(row.user_id, row.document_id, `Correction to: ${row.title}`, at, cairoDay(), at, correction.trim(), row.id, why);
    audit(db, actorOf(quality), { action: "Training record corrected", entity: "training", ref: person.name, summary: `Correction added to "${row.title}" for ${person.name}.`, before: { statement: row.statement }, after: { correction: correction.trim() }, reason: why }, at);
  });
}

// ── Reading ──

export function trainingOf(db: Db, userId: number): TrainingRow[] {
  return db.prepare("SELECT * FROM training WHERE user_id = ? ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, due_on, id").all(userId) as TrainingRow[];
}

export type OverdueRow = { id: number; title: string; due_on: string; name: string; hr_id: string; job_title: string; manager_hr_id: string | null; manager_name: string | null };

/** TR-09: overdue training, for Quality and for each line manager. */
export function overdue(db: Db, today = cairoDay(), managerHrId?: string): OverdueRow[] {
  return db.prepare(
    `SELECT t.id, t.title, t.due_on, u.name, u.hr_id, u.job_title, u.manager_hr_id, m.name AS manager_name FROM training t
     JOIN users u ON u.id = t.user_id LEFT JOIN users m ON m.hr_id = u.manager_hr_id
     WHERE t.status = 'open' AND t.due_on < ? AND u.status = 'active' ${managerHrId ? "AND u.manager_hr_id = ? COLLATE NOCASE" : ""}
     ORDER BY t.due_on, u.name`,
  ).all(...(managerHrId ? [today, managerHrId] : [today])) as OverdueRow[];
}

/**
 * TR-09: one notice per manager per day, prepared in the outbox. Nothing is sent: sending is switched on only by
 * Quality's decision.
 */
export function prepareOverdueNotices(db: Db, today = cairoDay()): number {
  const rows = overdue(db, today).filter((r) => r.manager_hr_id);
  const byManager = new Map<string, OverdueRow[]>();
  for (const r of rows) byManager.set(r.manager_hr_id!.toLowerCase(), [...(byManager.get(r.manager_hr_id!.toLowerCase()) ?? []), r]);
  let made = 0;
  const at = nowIso();
  tx(db, () => {
    for (const [hr, items] of byManager) {
      const manager = db.prepare("SELECT id, name FROM users WHERE hr_id = ? COLLATE NOCASE AND status = 'active'").get(hr) as { id: number; name: string } | undefined;
      if (!manager) continue;
      const subject = `Overdue SOP training in your team, ${today}`;
      if (db.prepare("SELECT 1 FROM outbox WHERE to_user_id = ? AND subject = ?").get(manager.id, subject)) continue;
      const body = items.map((i) => `${i.name}: ${i.title}, due ${i.due_on}`).join("\n");
      db.prepare("INSERT INTO outbox (to_user_id, subject, body, created_at) VALUES (?, ?, ?, ?)").run(manager.id, subject, body, at);
      made += 1;
    }
    if (made) audit(db, SYSTEM, { action: "Overdue notices prepared", entity: "training", ref: today, summary: `${made} overdue notices prepared for line managers (not sent).` }, at);
  });
  return made;
}

export function outbox(db: Db) {
  return db.prepare(
    `SELECT o.id, o.subject, o.body, o.created_at, o.sent_at, u.name AS to_name FROM outbox o JOIN users u ON u.id = o.to_user_id ORDER BY o.id DESC LIMIT 200`,
  ).all() as { id: number; subject: string; body: string; created_at: string; sent_at: string | null; to_name: string }[];
}

export function isManagerOfAnyone(db: Db, user: User): boolean {
  return !!db.prepare("SELECT 1 FROM users WHERE manager_hr_id = ? COLLATE NOCASE AND status = 'active'").get(user.hr_id);
}

export function canSeeRecordOf(db: Db, viewer: User, person: User): boolean {
  if (viewer.id === person.id) return true;
  if (has(viewer, "document_controller", "quality_approver", "inspector")) return true;
  return !!person.manager_hr_id && person.manager_hr_id.toLowerCase() === viewer.hr_id.toLowerCase();
}

export function actorForQuality(user: User): Actor {
  return actorOf(user);
}
