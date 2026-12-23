import { AegisError, audit } from "./audit.ts";
import { writePvStep } from "./complaint-work.ts";
import { lines, words } from "./issue-setup.ts";
import { getRecord, isEnded, tell, type QaRecord } from "./quality-record.ts";
import { notesOf, reportById, standingOf, type Report } from "./report.ts";
import { answerSaid, isSerious, questionById, readsSafety, toCall, pvPeople, waits, writeStep, type Question } from "./safety.ts";
import { signature } from "./signature.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso, showTime } from "./time.ts";
import { actorOf, assertCan, isPv, type User } from "./users.ts";

/** Everything that changes a question to Pharmacovigilance (RP-05, RP-06). Each checks the person first, then writes the audit record with the change, and the journal of the record it stands on. */

/** The question, or a refusal: whoever may not read it is told the same as when there is none. */
function theQuestion(db: Db, user: User, id: number): Question {
  const q = questionById(db, id);
  if (!q || !readsSafety(user)) throw new AegisError("That question is not in your list.");
  return q;
}

/** The record the question stands on now: its complaint, what its report became, or the record of the earlier report it is kept with. */
function recordOfQuestion(db: Db, q: Question): QaRecord | null {
  const r = q.record_id ? getRecord(db, q.record_id) : standingOf(db, reportById(db, q.report_id as number) as Report).record;
  return r && !isEnded(r) ? r : null;
}

const record = (db: Db, user: User, q: Question, action: string, said: string, more: { before?: unknown; after?: unknown; reason?: string }, at: string) =>
  audit(db, actorOf(user), { action, entity: "safety", ref: q.ref, summary: `${q.ref}: ${said}`, ...more }, at);

/**
 * Pharmacovigilance has it before them. Written by the first of them who opened it, and again when more harm was told since;
 * never by Quality or an Inspector who reads it. Its clock does not move: that started when it was sent.
 */
export function openSafety(db: Db, user: User, id: number, now = nowIso()): boolean {
  const q = theQuestion(db, user, id);
  if (!isPv(user) || q.opened_at || !waits(q)) return false;
  tx(db, () => opened(db, user, q, now));
  return true;
}
function opened(db: Db, user: User, q: Question, now: string) {
  writeStep(db, q.id, "opened", user.id, now);
  record(db, user, q, "Safety question opened", `${user.name} of Pharmacovigilance opened it.`, { after: { openedAt: now } }, now);
  if (q.complaint_id) writePvStep(db, user, q.complaint_id, "pv_told", now, "AEGIS asked, and it was opened there.", now);
}

/** `seen` is how many additions were on the page it was answered from. */
export type AnswerInput = { answer: string; serious: string; reason: string; caseNo: string; seen: number };

/** RP-06: the QPPV or the deputy answers, and signs it. A later answer is written under the earlier one, with why. */
export function answerSafety(db: Db, user: User, id: number, input: AnswerInput, now = nowIso()) {
  const sign = signature(db, user);
  if (!isPv(user)) throw new AegisError("Only Pharmacovigilance says whether it is a safety case.");
  const q = theQuestion(db, user, id);
  // What is added while they read it is read first: the answer is signed for all that was said.
  if (q.report_id && notesOf(db, q.report_id).length > input.seen) throw new AegisError(`Somebody added to ${q.ref} while you were reading it. It is on this page now. Read it, then answer.`);
  if (input.answer !== "yes" && input.answer !== "no") throw new AegisError("Please answer: is it a safety case?");
  const yes = input.answer === "yes";
  if (yes && input.serious !== "yes" && input.serious !== "no") throw new AegisError("Please say whether it is serious.");
  const serious = yes && input.serious === "yes";
  const before = q.answer_id === null ? null : { safety_case: q.safety_case, serious: q.serious };
  const said = answerSaid({ safety_case: yes ? 1 : 0, serious: serious ? 1 : 0 });
  if (before && !waits(q) && answerSaid(before) === said) throw new AegisError("That is already the answer.");
  const reason = !yes || before ? lines(input.reason, before && yes ? "why it is answered again" : "why it is not a safety case", 5, 2000) : input.reason.trim() ? lines(input.reason, "the reason", 5, 2000) : "";
  // A case that has its number keeps it when the answer is given again.
  const caseNo = yes ? (input.caseNo.trim() ? words(input.caseNo, "its number", 2, 60) : (q.case_no ?? "")) : "";
  sign("safety", q.ref, `${said.toLowerCase()}, ${q.ref}`);
  tx(db, () => {
    if (!q.opened_at) opened(db, user, q, now);
    const { no } = db.prepare("SELECT COALESCE(MAX(no), 0) + 1 AS no FROM safety_answers WHERE question_id = ?").get(q.id) as { no: number };
    db.prepare("INSERT INTO safety_answers (question_id, no, safety_case, serious, reason, case_no, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(q.id, no, yes ? 1 : 0, serious ? 1 : 0, reason, caseNo, user.id, now);
    record(db, user, q, before ? "Pharmacovigilance answered again" : "Pharmacovigilance answered", `${said}.${reason ? ` ${reason}` : ""}`, {
      before: before ? { answer: answerSaid(before) } : undefined, after: { answer: said, ...(caseNo ? { caseNumber: caseNo } : {}) }, ...(reason ? { reason } : {}),
    }, now);
    const words_ = `${said}.${caseNo ? ` Its number is ${caseNo}.` : ""}${reason ? ` ${reason}` : ""}`;
    // A complaint that ended keeps what it said: the record its report has now is told.
    const c = q.complaint_id ? getRecord(db, q.complaint_id) : null;
    if (c && !isEnded(c)) writePvStep(db, user, c.id, "pv_answer", now, words_, now);
    else {
      const r = recordOfQuestion(db, q);
      if (r) tell(db, actorOf(user), r.id, "Pharmacovigilance answered", `${q.ref}. ${words_}`, { after: { answer: said } }, now);
    }
  });
}

/** Its number in the safety database, when it comes after the answer. Written once. */
export function saveCaseNumber(db: Db, user: User, id: number, caseNo: string, now = nowIso()) {
  if (!isPv(user)) throw new AegisError("Only Pharmacovigilance writes the number of the case.");
  const q = theQuestion(db, user, id);
  if (!q.safety_case || !q.answer_id) throw new AegisError("It is not a safety case, so it has no number.");
  if (q.case_no) throw new AegisError(`Its number is already ${q.case_no}, and stays.`);
  const no = words(caseNo, "its number", 2, 60);
  tx(db, () => {
    db.prepare("UPDATE safety_answers SET case_no = ? WHERE id = ?").run(no, q.answer_id);
    record(db, user, q, "Safety case numbered", `Its number is ${no}.`, { after: { caseNumber: no } }, now);
    const r = recordOfQuestion(db, q);
    if (r) tell(db, actorOf(user), r.id, "The safety case has its number", no, { after: { caseNumber: no } }, now);
  });
}

/** RP-05: nobody of Pharmacovigilance opened it in time, so Quality called them, and writes whom. Once for the harm that was told, and again when more is told. */
export function callPv(db: Db, user: User, id: number, who: string, now = nowIso()) {
  assertCan(user, "manageIssues");
  const q = theQuestion(db, user, id);
  if (!waits(q)) throw new AegisError("Pharmacovigilance has answered, so nobody has to be called.");
  if (q.opened_at) throw new AegisError(`${q.opener} opened it, ${showTime(q.opened_at)}, so nobody has to be called.`);
  if (!q.unheard_at) throw new AegisError(`${q.called} was already called, ${showTime(q.called_at)}.`);
  if (!toCall(q, pvPeople(db), now)) throw new AegisError("Pharmacovigilance still has time to open it.");
  const name = words(who, "whom you spoke to", 2, 120);
  tx(db, () => {
    writeStep(db, q.id, "called", user.id, now, name);
    record(db, user, q, "Pharmacovigilance called", `${user.name} called ${name}.`, { after: { called: name } }, now);
    if (q.complaint_id) writePvStep(db, user, q.complaint_id, "pv_told", now, `${name} was called.`, now);
  });
}

/** The Chief Executive Officer hears at once of what Pharmacovigilance called serious. Written once, by a Quality Approver. */
export function tellCeo(db: Db, user: User, id: number, now = nowIso()) {
  assertCan(user, "approveQuality");
  const q = theQuestion(db, user, id);
  if (!isSerious(q)) throw new AegisError("Pharmacovigilance has not called it serious.");
  if (q.ceo_at) throw new AegisError(`The Chief Executive Officer was already told, ${showTime(q.ceo_at)}.`);
  tx(db, () => {
    db.prepare("UPDATE safety_questions SET ceo_at = ?, ceo_by = ? WHERE id = ?").run(now, user.id, q.id);
    record(db, user, q, "The Chief Executive Officer was told", "It is a safety case, and serious.", { after: { toldAt: now } }, now);
    const r = recordOfQuestion(db, q);
    if (r) tell(db, actorOf(user), r.id, "The Chief Executive Officer was told of the safety case", "", {}, now);
  });
}
