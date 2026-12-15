import { AegisError, audit } from "./audit.ts";
import { seenDocument } from "./navigator.ts";
import { num } from "./settings.ts";
import { tx, type Db } from "./store/db.ts";
import { addWorkingDays, cairoDay, nowIso } from "./time.ts";
import { actorOf, assertCan, has, type User } from "./users.ts";

/**
 * NV-09: feedback on a document, from anyone who reads it to Document Control, with an answer. It is not a change
 * request: a change to a document still starts with QAS001-F01. Feedback and its answer are never changed.
 */
export type Feedback = {
  id: number; code: string; title: string; issue_no: number; from_user_id: number; from_name: string; message: string; given_at: string; due_on: string;
  answer: string | null; answered_at: string | null; answered_by_name: string | null;
};

const SELECT = `SELECT f.id, d.code, d.title, i.issue_no, f.from_user_id, u.name AS from_name, f.message, f.given_at, f.due_on, f.answer, f.answered_at, a.name AS answered_by_name
  FROM feedback f JOIN documents d ON d.id = f.document_id JOIN issues i ON i.id = f.issue_id JOIN users u ON u.id = f.from_user_id LEFT JOIN users a ON a.id = f.answered_by`;

/** The Inspector reads and never writes a record (CM-02). */
export function canGiveFeedback(user: User): boolean {
  return user.status === "active" && !has(user, "inspector");
}

export function giveFeedback(db: Db, user: User, code: string, message: string, today = cairoDay()): number {
  if (!canGiveFeedback(user)) throw new AegisError("The Inspector role reads only.");
  const doc = seenDocument(db, user, code);
  if (!doc) throw new AegisError("That document is not in your Navigator.");
  const text = message.trim();
  if (text.length < 3) throw new AegisError("Please write your feedback.");
  if (text.length > 2000) throw new AegisError("Feedback is at most 2,000 characters.");
  const due = addWorkingDays(today, num(db, "P-01"));
  return tx(db, () => {
    const at = nowIso();
    const id = Number(db.prepare("INSERT INTO feedback (document_id, issue_id, from_user_id, message, given_at, due_on) VALUES (?, ?, ?, ?, ?, ?)").run(doc.id, doc.issueId, user.id, text, at, due).lastInsertRowid);
    audit(db, actorOf(user), { action: "Feedback given", entity: "document", ref: doc.code, summary: `${user.name} gave feedback on ${doc.shownCode}.`, after: { feedback: text, answerDue: due } }, at);
    return id;
  });
}

export function answerFeedback(db: Db, controller: User, id: number, answer: string) {
  assertCan(controller, "manageDocuments");
  const row = getFeedback(db, id);
  if (!row) throw new AegisError("Unknown feedback.");
  if (row.answered_at) throw new AegisError("This feedback already has its answer.");
  const text = answer.trim();
  if (text.length < 3) throw new AegisError("Please write the answer.");
  if (text.length > 2000) throw new AegisError("An answer is at most 2,000 characters.");
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE feedback SET answer = ?, answered_by = ?, answered_at = ? WHERE id = ?").run(text, controller.id, at, id);
    audit(db, actorOf(controller), { action: "Feedback answered", entity: "document", ref: row.code, summary: `${controller.name} answered the feedback of ${row.from_name} on ${row.code}.`, after: { answer: text } }, at);
  });
}

export function getFeedback(db: Db, id: number): Feedback | null {
  return (db.prepare(`${SELECT} WHERE f.id = ?`).get(id) as Feedback | undefined) ?? null;
}

export function waitingFeedback(db: Db): Feedback[] {
  return db.prepare(`${SELECT} WHERE f.answered_at IS NULL ORDER BY f.due_on, f.id`).all() as Feedback[];
}

export function myFeedback(db: Db, userId: number): Feedback[] {
  return db.prepare(`${SELECT} WHERE f.from_user_id = ? ORDER BY f.id DESC`).all(userId) as Feedback[];
}

export function feedbackOn(db: Db, code: string): Feedback[] {
  return db.prepare(`${SELECT} WHERE d.code = ? ORDER BY f.id DESC`).all(code) as Feedback[];
}

export function allFeedback(db: Db): Feedback[] {
  return db.prepare(`${SELECT} ORDER BY f.id DESC`).all() as Feedback[];
}
