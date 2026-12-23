import { AegisError, audit, SYSTEM } from "./audit.ts";
import {
  answer, approveOne, assertCanApprove, backToDraft, createDocument, formsAndAppendicesOf, getDocumentById, getIssue, latestRound, needsParent, openIssue, recordReview, returnToDraft,
  sendForReview, startReview, type Approval, type DocumentRow, type IssueRow, type NewDocument, type Retention,
} from "./documents.ts";
import { runEffectiveSwitch, waitsFor } from "./effect-day.ts";
import { answersOn, commentsTogether, leftToAnswer } from "./review-notes.ts";
import { decisionsOf, isSettled, reviewedTogether, whyNotReviewer, writeDecision } from "./review-round.ts";
import { approvedPaperText, latestSopText, missingParts, typeWord, writtenKind } from "./sop-text.ts";
import { unsavedWords } from "./sop-writing.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, showDate, typedDay } from "./time.ts";
import { actorOf, assertCan, can, getUser, type User } from "./users.ts";

/**
 * DC-21: an SOP and the new forms and appendices it introduces are one pack. They are created together, sent for
 * review together, reviewed once, signed once and approved on the same dates. Each document keeps its own code, its
 * own issue, its own file and its own audit records: every step below runs the single-document rule of documents.ts
 * on each one, in one transaction, so either the whole pack moves or nothing does.
 */
export type PackItem = { doc: DocumentRow; issue: IssueRow };

/** The open issues of a document's own forms and appendices. A form on its own has none. */
export function packOf(db: Db, documentId: number): PackItem[] {
  return formsAndAppendicesOf(db, documentId)
    .map((doc) => ({ doc, issue: openIssue(db, doc.id) }))
    .filter((p): p is PackItem => !!p.issue);
}

/**
 * The document a form or an appendix travels with: its parent, while the two are on their way together. A form that
 * was sent for review on its own, before its parent, finishes on its own.
 */
export function travelsWith(db: Db, doc: DocumentRow): DocumentRow | null {
  const own = openIssue(db, doc.id)?.status;
  const parent = doc.parent_id ? getDocumentById(db, doc.parent_id) : null;
  const status = parent ? openIssue(db, parent.id)?.status : undefined;
  return (own === "draft" && (status === "draft" || status === "in_review")) || (own === status && (own === "in_review" || own === "approved")) ? parent : null;
}

const nameOf = (p: PackItem) => `${p.doc.code} ${p.doc.title}`;

/** The QAS001-F01 request has no number of its own: it is known by the date it was signed. */
/**
 * The date on the signed QAS001-F01 request, typed day first (19/12/2026) as Quality writes it. The screen fills in
 * today; a request signed on another day has its date typed over it. A later day is refused.
 */
export function requestSigned(typed: string, today = cairoDay()): string {
  const day = typedDay(typed);
  if (!day || day > today) throw new AegisError("Please type the date the QAS001-F01 request was signed, day first (19/12/2026), never a later day.");
  return `QAS001-F01 signed ${showDate(day)}`;
}

/** RT-01: the retention class a new document starts with. A pharmacovigilance document is kept longest. */
export function usualRetention(department: string): Retention {
  return department === "PV" ? "pv_document" : "standard";
}

/** The titles typed one per line: tidied, the same title kept once. */
export function titlesOf(text: string): string[] {
  const seen = new Set<string>();
  return text.split(/\r?\n/).map((t) => t.replace(/\s+/g, " ").trim()).filter((t) => t && !seen.has(t.toLowerCase()) && !!seen.add(t.toLowerCase()));
}

/** Creates a document and its forms in one step. The forms take its department, owner, author, retention and request. */
export function createWithForms(db: Db, controller: User, input: NewDocument, formTitles: string[] = []): { document: DocumentRow; issue: IssueRow; forms: DocumentRow[] } {
  return tx(db, () => {
    const made = createDocument(db, controller, input);
    if (formTitles.length && (needsParent(input.type) || input.type === "Report")) throw new AegisError("Only an SOP, a policy or a manual has forms.");
    const forms = formTitles.map((title) => createDocument(db, controller, { ...input, type: "Form", parentCode: made.document.code, title, changeSummary: input.changeSummary }).document);
    return { ...made, forms };
  });
}

/** Adds a form to a document that is still a Draft: only its title is asked for, the rest comes from the document. */
export function addForm(db: Db, controller: User, issueId: number, title: string): DocumentRow {
  assertCan(controller, "manageDocuments");
  const { doc, issue } = need(db, issueId);
  if (issue.status !== "draft") throw new AegisError(`A form is added while ${doc.code} is a Draft. Return it to Draft first.`);
  return createDocument(db, controller, {
    type: "Form", department: doc.department, parentCode: doc.code, title, processOwner: doc.process_owner, retention: doc.retention_class, authorId: issue.author_id,
    requestRef: `the request of ${doc.code} issue ${String(issue.issue_no).padStart(2, "0")}`, changeSummary: "First issue.",
  }).document;
}

function need(db: Db, issueId: number): PackItem {
  const issue = getIssue(db, issueId);
  if (!issue) throw new AegisError("Unknown issue.");
  return { issue, doc: getDocumentById(db, issue.document_id)! };
}

/**
 * What an issue's draft PDF comes from: "text" when the SOP is written in AEGIS (AEGIS makes the PDF itself), "file"
 * when a PDF was uploaded after the last save, null when there is nothing yet.
 */
export function draftSource(db: Db, issue: IssueRow): "text" | "file" | null {
  const text = latestSopText(db, issue.id);
  if (!issue.file_sha256) return text ? "text" : null;
  if (!text) return "file";
  if (approvedPaperText(db, issue)) return "text";
  const doc = getDocumentById(db, issue.document_id)!;
  const attached = db.prepare("SELECT at, after_json FROM audit_events WHERE action = 'Draft file attached' AND entity_ref = ? ORDER BY seq DESC").all(doc.code) as { at: string; after_json: string }[];
  const at = attached.find((a) => (JSON.parse(a.after_json) as { file?: string }).file === issue.file_sha256)?.at ?? "";
  return text.saved_at > at ? "text" : "file";
}

/** What is still to write in one document: nothing once its PDF is attached or its text is complete. */
function leftIn(db: Db, doc: DocumentRow, issue: IssueRow): string[] {
  // DC-39: words nobody saved yet are on no paper, so they are saved (or left out) before it goes.
  const unsaved = unsavedWords(db, issue.id);
  if (unsaved) return [`the last words ${unsaved.by} wrote, which are not saved yet (open the text and press Save)`];
  const source = draftSource(db, issue);
  if (source === "file") return [];
  if (source === "text") return missingParts(latestSopText(db, issue.id)!.text, writtenKind(doc.type));
  return [doc.type === "SOP" ? "the text of the SOP" : `the ${typeWord(doc.type)} (write it in AEGIS or attach its PDF)`];
}

/**
 * The parts of the pack that still have no file or are not finished, in plain words. Empty means ready to send. A
 * form written in AEGIS (DC-25) is ready once its text is complete: its paper is made when the pack is sent.
 */
export function stillToDo(db: Db, issueId: number): { text: string[]; forms: PackItem[] } {
  const { doc, issue } = need(db, issueId);
  return { text: leftIn(db, doc, issue), forms: packOf(db, doc.id).filter((p) => p.issue.status === "draft" && leftIn(db, p.doc, p.issue).length > 0) };
}

/** The forms of a pack written in AEGIS whose paper is made when the pack is sent. */
export function writtenForms(db: Db, issueId: number): PackItem[] {
  const { doc } = need(db, issueId);
  return packOf(db, doc.id).filter((p) => p.issue.status === "draft" && draftSource(db, p.issue) === "text");
}

/** Refuses a pack that is not complete, before anything is printed or sent. */
export function assertReady(db: Db, controller: User, issueId: number, reviewerIds: number[]) {
  assertCan(controller, "manageDocuments");
  assertComplete(db, issueId, reviewerIds);
}

function assertComplete(db: Db, issueId: number, reviewerIds: number[]) {
  const { doc, issue } = need(db, issueId);
  if (issue.status !== "draft") throw new AegisError("Only a Draft can be sent for review.");
  const parent = travelsWith(db, doc);
  if (parent) throw new AegisError(`${doc.code} is sent with its ${parent.type === "SOP" ? "SOP" : parent.type.toLowerCase()}. Open ${parent.code} and send them together.`);
  const left = stillToDo(db, issueId);
  if (left.text.length) throw new AegisError(`Still to write in ${doc.code}: ${left.text.join("; ")}.`);
  // Written, and changed since: it is not the form that is missing, only the last words in it are not saved.
  const open = left.forms.filter((p) => unsavedWords(db, p.issue.id));
  if (open.length) throw new AegisError(`The last words in ${open.map(nameOf).join(", ")} are not saved yet. Open ${open.length === 1 ? "it" : "each one"} and press Save first.`);
  if (left.forms.length) throw new AegisError(`Write ${left.forms.map(nameOf).join(", ")} in AEGIS, or attach its PDF, first. A form goes for review with its SOP.`);
  // DC-41: whoever sends it, no comment goes unanswered.
  const unanswered = leftToAnswer(db, issueId);
  if (unanswered) throw new AegisError(unanswered);
  if (!reviewerIds.length) throw new AegisError("Name at least one reviewer.");
  for (const id of reviewerIds) {
    const person = getUser(db, id);
    if (!person) throw new AegisError("Choose the reviewers from the list.");
    const why = whyNotReviewer(db, issueId, person);
    if (why) throw new AegisError(`${person.name} ${why}.`);
  }
}

/** DC-06 for the pack: the same reviewers and the same due date for every document in it. */
export function sendPack(db: Db, controller: User, issueId: number, reviewerIds: number[], today = cairoDay()): PackItem[] {
  assertReady(db, controller, issueId, reviewerIds);
  const { doc } = need(db, issueId);
  return tx(db, () => {
    // DC-41: the answers to the last round are fixed from here on, whoever is asked next, so they go into the audit trail first.
    const answers = reviewedTogether(db, issueId).flatMap((p) => answersOn(db, p));
    if (answers.length) {
      const { round } = latestRound(db, issueId)[0];
      audit(db, actorOf(controller), { action: "Comments answered", entity: "document", ref: doc.code, summary: `The comments of round ${round} on ${doc.code} were answered, and ${controller.name} sent it for review again.`, after: { round, answers } });
    }
    sendForReview(db, controller, issueId, reviewerIds, today);
    const sent = packOf(db, doc.id).filter((p) => p.issue.status === "draft");
    for (const p of sent) sendForReview(db, controller, p.issue.id, reviewerIds, today);
    return sent;
  });
}

/** DC-33: the comments its last reviewers left on a Draft, and who they are. Empty when nobody asked for changes. */
export function askedFor(db: Db, issueId: number) {
  const rows = getIssue(db, issueId)?.status === "draft" ? latestRound(db, issueId) : [];
  return rows.some((r) => r.outcome === "comments") ? rows : [];
}

/** DC-33: may this person send it back to its reviewers? The author of all of it, or Document Control, once changes were asked for. */
export function canSendBack(db: Db, user: User, issueId: number): boolean {
  if (!askedFor(db, issueId).length) return false;
  const { doc, issue } = need(db, issueId);
  return can(user, "manageDocuments") || [issue, ...packOf(db, doc.id).map((p) => p.issue)].every((i) => i.author_id === user.id);
}

/** DC-33, DC-41: a comment on a line is answered on its line. A reply in words is asked for when a reviewer wrote on the whole of it in the box. */
export function needsReply(db: Db, issueId: number): boolean {
  const { doc } = need(db, issueId);
  const boxes = [issueId, ...packOf(db, doc.id).map((p) => p.issue.id)].some((id) => askedFor(db, id).some((r) => r.comments));
  return boxes || !commentsTogether(db, issueId).some((x) => x.notes.length);
}

/** What sending back asks for, before the paper is made. It returns the reviewers, who are those of the last round. */
export function assertSendsBack(db: Db, user: User, issueId: number, reply: string): number[] {
  if (!canSendBack(db, user, issueId)) throw new AegisError("Only its author or Document Control sends it back, once its reviewers asked for changes.");
  const words = reply.trim().length;
  if (words < 5 && (words || needsReply(db, issueId))) throw new AegisError("Write what you did about the comments, or why you did not.");
  const ids = askedFor(db, issueId).map((r) => r.reviewer_id);
  assertComplete(db, issueId, ids);
  return ids;
}

/**
 * DC-33: the author answers the comments in writing and sends the document back to the same reviewers, with no one's
 * help. The reply is kept with the round it answers, and each reviewer reads it beside what changed since they answered.
 * When every comment was answered on its line (DC-41) there is nothing left to reply to, and AEGIS counts the answers itself.
 */
export function sendBack(db: Db, user: User, issueId: number, reply: string, today = cairoDay()): PackItem[] {
  const ids = assertSendsBack(db, user, issueId, reply);
  const { doc } = need(db, issueId);
  const { round } = askedFor(db, issueId)[0];
  return tx(db, () => {
    const answered = reviewedTogether(db, issueId).flatMap((p) => answersOn(db, p));
    const kept = answered.filter((a) => a.answer === "no_change").length;
    const words = reply.trim() || `Each comment is answered on its line: ${[answered.length - kept ? `${answered.length - kept} changed` : "", kept ? `${kept} not changed, with the reason` : ""].filter(Boolean).join(", ")}.`;
    writeDecision(db, issueId, "reply", actorOf(user), words, reply.trim() ? {} : { counted: true }, round);
    audit(db, actorOf(user), { action: "Comments answered", entity: "document", ref: doc.code, summary: `${user.name} answered the comments of round ${round} on ${doc.code} and sent it back to its reviewers.`, after: { reply: words, round, ...(answered.length ? { answers: answered } : {}) } });
    startReview(db, user, issueId, ids, today);
    const sent = packOf(db, doc.id).filter((p) => p.issue.status === "draft");
    for (const p of sent) startReview(db, user, p.issue.id, ids, today);
    return sent;
  });
}

/**
 * The reviewer answers once for the pack; the answer is recorded on each document they were asked to review. DC-33: with
 * the last answer AEGIS moves it on by itself. With no comments it waits for its signature; with comments it goes back
 * to its author.
 */
export function recordPackReview(db: Db, reviewer: User, reviewId: number, outcome: "no_comments" | "comments", comments: string, read: string): IssueRow {
  return tx(db, () => {
    recordReview(db, reviewer, reviewId, outcome, comments, read);
    const { issue_id } = db.prepare("SELECT issue_id FROM reviews WHERE id = ?").get(reviewId) as { issue_id: number };
    const items = [need(db, issue_id), ...packOf(db, need(db, issue_id).doc.id).filter((p) => p.issue.status === "in_review")];
    for (const p of items.slice(1)) {
      const own = latestRound(db, p.issue.id).find((r) => r.reviewer_id === reviewer.id && !r.responded_at);
      if (own) answer(db, reviewer, own, outcome, comments.trim());
    }
    const rows = latestRound(db, issue_id);
    if (rows.every((r) => r.responded_at) && rows.some((r) => r.outcome === "comments")) for (const p of items) backToDraft(db, SYSTEM, p.issue.id, `Changes asked for by ${rows.filter((r) => r.outcome === "comments").map((r) => r.reviewer_name).join(", ")}.`);
    return getIssue(db, issue_id)!;
  });
}

export function returnPack(db: Db, controller: User, issueId: number, reason: string) {
  const { doc } = need(db, issueId);
  tx(db, () => {
    returnToDraft(db, controller, issueId, reason);
    for (const p of packOf(db, doc.id)) if (p.issue.status === "in_review") returnToDraft(db, controller, p.issue.id, reason);
  });
}

/**
 * DC-07 for the pack: one signed original, scanned once. The signed SOP lists its forms by code and version, so the
 * signature covers them; the scan, the signer and the dates are recorded and locked on every document of the pack.
 */
export function recordPackApproval(db: Db, controller: User, issueId: number, approval: Approval, today = cairoDay()): PackItem[] {
  const { doc } = need(db, issueId);
  const items = packOf(db, doc.id);
  const late = items.filter((p) => p.issue.status === "draft");
  if (late.length) throw new AegisError(`${late.map(nameOf).join(", ")} was added after the review began. Return ${doc.code} to Draft and send them together.`);
  const approved = items.filter((p) => p.issue.status === "in_review");
  // Every document of the pack is asked everything first (DC-31): that each reviewer answered on it as it is, and its paper says it.
  for (const id of [issueId, ...approved.map((p) => p.issue.id)]) assertCanApprove(db, controller, id, approval, today);
  const done = tx(db, () => {
    for (const p of approved) approveOne(db, controller, p.issue.id, approval, today);
    approveOne(db, controller, issueId, approval, today);
    if (approved.length) {
      audit(db, actorOf(controller), {
        action: "Approved as one pack", entity: "document", ref: doc.code,
        summary: `${doc.code} was approved together with ${approved.map((p) => p.doc.code).join(", ")}, on one signed original.`,
        after: { documents: [doc.code, ...approved.map((p) => p.doc.code)], scan: approval.scanHash },
      });
    }
    return approved;
  });
  runEffectiveSwitch(db, today);
  return done;
}

/** The one thing an issue is waiting for. The document page shows this and nothing else by default. */
export type Stage = "write" | "send" | "reviewing" | "comments" | "sign" | "approved";
export const STAGE_NO: Record<Stage, 1 | 2 | 3 | 4> = { write: 1, send: 2, reviewing: 2, comments: 2, sign: 3, approved: 4 };

export function stageOf(db: Db, issue: IssueRow): Stage {
  if (issue.status === "approved") return "approved";
  if (issue.status === "in_review") {
    const round = latestRound(db, issue.id);
    if (round.some((r) => !r.responded_at)) return "reviewing";
    return round.some((r) => r.outcome === "comments") && !isSettled(db, issue.id) ? "comments" : "sign";
  }
  const left = stillToDo(db, issue.id);
  return left.text.length || left.forms.length ? "write" : "send";
}

export const STAGE_LABELS: Record<Stage, string> = {
  write: "To finish writing", send: "To send for review", reviewing: "Being reviewed", comments: "Changes asked for", sign: "To print and sign", approved: "Approved, waiting for its date",
};

/**
 * DC-32: where a document on its way stands: who it waits for, since when, and whether that is late. No SOP stops where
 * nobody looks: the report "Issues in progress" is this, one line for each.
 */
export function whereItStands(db: Db, issue: IssueRow, today = cairoDay()): { who: string; since: string; late: boolean; /** The day it was due, when it has one. */ due?: string | null } {
  const parent = travelsWith(db, need(db, issue.id).doc);
  if (parent) return { ...whereItStands(db, openIssue(db, parent.id)!, today), who: `${parent.code}, which it goes with` };
  const stage = stageOf(db, issue);
  const rows = latestRound(db, issue.id);
  const last = (list: (string | null | undefined)[], or: string) => list.filter((x): x is string => !!x).sort().at(-1) ?? or;
  const author = getUser(db, issue.author_id)!.name;
  if (stage === "approved") return { who: waitsFor(db, issue, today), since: last(decisionsOf(db, issue.id).map((d) => d.decided_at), `${issue.approved_on}T10:00:00.000Z`), late: issue.effective_date! < today, due: issue.effective_date };
  if (stage === "reviewing") {
    const waiting = rows.filter((r) => !r.responded_at);
    return { who: waiting.map((r) => r.reviewer_name).join(", "), since: waiting.map((r) => r.assigned_at).sort()[0], late: waiting.some((r) => r.due_on < today), due: waiting.map((r) => r.due_on).sort()[0] };
  }
  const answered = last(rows.map((r) => r.responded_at), issue.created_at);
  if (stage === "sign") return { who: "Its signature: Document Control prints it and records the approval", since: last(decisionsOf(db, issue.id).filter((d) => d.kind === "settled").map((d) => d.decided_at), answered), late: false };
  if (stage === "comments") return { who: "Document Control, to open it for changes", since: answered, late: false };
  if (askedFor(db, issue.id).length) return { who: `${author}, to answer the comments`, since: answered, late: false };
  return { who: stage === "write" ? author : "Document Control, to send it for review", since: last([latestSopText(db, issue.id)?.saved_at], issue.created_at), late: false };
}

/** Every document on its way that this person moves on, and what each one waits for. A form is counted with its SOP. */
export function onTheirWay(db: Db, user: User): { doc: DocumentRow; issue: IssueRow; stage: Stage }[] {
  const all = can(user, "manageDocuments");
  return everyoneOnTheWay(db).filter((p) => all || p.issue.author_id === user.id).map((p) => ({ ...p, stage: stageOf(db, p.issue) }));
}

/** Every document on its way, whoever moves it on. */
export function everyoneOnTheWay(db: Db): PackItem[] {
  return (db.prepare("SELECT id FROM issues WHERE status IN ('draft', 'in_review', 'approved') ORDER BY id DESC").all() as { id: number }[])
    .map((r) => need(db, r.id)).filter((p) => !travelsWith(db, p.doc));
}
