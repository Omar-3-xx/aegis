import { AegisError, audit } from "./audit.ts";
import {
  appendicesOf, createDocument, formsOf, getDocumentById, getIssue, needsParent, openIssue, recordApproval, recordReview, returnToDraft, reviewsOf, sendForReview,
  type Approval, type DocumentRow, type IssueRow, type NewDocument, type Retention, type ReviewRow,
} from "./documents.ts";
import { approvedPaperText, isWritten, latestSopText, missingParts } from "./sop-text.ts";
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
  return [...formsOf(db, documentId), ...appendicesOf(db, documentId)]
    .filter((doc) => !doc.cancelled)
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
  const source = draftSource(db, issue);
  if (source === "file") return [];
  if (source === "text") return missingParts(latestSopText(db, issue.id)!.text, isWritten(doc.type) ? doc.type : "SOP");
  return [doc.type === "SOP" ? "the text of the SOP" : doc.type === "Form" ? "the form (write it in AEGIS or attach its PDF)" : "its PDF"];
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
  const { doc, issue } = need(db, issueId);
  if (issue.status !== "draft") throw new AegisError("Only a Draft can be sent for review.");
  const parent = travelsWith(db, doc);
  if (parent) throw new AegisError(`${doc.code} is sent with its ${parent.type === "SOP" ? "SOP" : parent.type.toLowerCase()}. Open ${parent.code} and send them together.`);
  const left = stillToDo(db, issueId);
  if (left.text.length) throw new AegisError(`Still to write in ${doc.code}: ${left.text.join("; ")}.`);
  if (left.forms.length) throw new AegisError(`Write ${left.forms.map(nameOf).join(", ")} in AEGIS, or attach its PDF, first. A form goes for review with its SOP.`);
  if (!reviewerIds.length) throw new AegisError("Name at least one reviewer.");
  for (const item of [{ doc, issue }, ...packOf(db, doc.id)]) {
    if (reviewerIds.includes(item.issue.author_id)) throw new AegisError(`${getUser(db, item.issue.author_id)!.name} wrote ${item.doc.code} and cannot review it.`);
  }
}

/** DC-06 for the pack: the same reviewers and the same due date for every document in it. */
export function sendPack(db: Db, controller: User, issueId: number, reviewerIds: number[], today = cairoDay()): PackItem[] {
  assertReady(db, controller, issueId, reviewerIds);
  const { doc } = need(db, issueId);
  return tx(db, () => {
    sendForReview(db, controller, issueId, reviewerIds, today);
    const sent = packOf(db, doc.id).filter((p) => p.issue.status === "draft");
    for (const p of sent) sendForReview(db, controller, p.issue.id, reviewerIds, today);
    return sent;
  });
}

/** The reviewer answers once for the pack; the answer is recorded on each document they were asked to review. */
export function recordPackReview(db: Db, reviewer: User, reviewId: number, outcome: "no_comments" | "comments", comments: string) {
  tx(db, () => {
    recordReview(db, reviewer, reviewId, outcome, comments);
    const { issue_id } = db.prepare("SELECT issue_id FROM reviews WHERE id = ?").get(reviewId) as { issue_id: number };
    for (const p of packOf(db, need(db, issue_id).doc.id)) {
      if (p.issue.status !== "in_review") continue;
      const own = latestRound(db, p.issue.id).find((r) => r.reviewer_id === reviewer.id && !r.responded_at);
      if (own) recordReview(db, reviewer, own.id, outcome, comments);
    }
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
  // What was signed is the paper. If the text was changed after the paper was made, they no longer say the same thing.
  for (const p of [{ doc, issue: getIssue(db, issueId)! }, ...items]) {
    const signed = approvedPaperText(db, p.issue);
    if (signed && signed.sha256 !== latestSopText(db, p.issue.id)!.sha256) throw new AegisError(`The text of ${p.doc.code} was changed after its paper was made. Finish the text and save it, then print and sign the new paper.`);
  }
  return tx(db, () => {
    const approved = items.filter((p) => p.issue.status === "in_review");
    // The forms first: on the effective date the SOP never becomes Effective ahead of a form it names.
    for (const p of approved) recordApproval(db, controller, p.issue.id, approval, today);
    recordApproval(db, controller, issueId, approval, today);
    if (approved.length) {
      audit(db, actorOf(controller), {
        action: "Approved as one pack", entity: "document", ref: doc.code,
        summary: `${doc.code} was approved together with ${approved.map((p) => p.doc.code).join(", ")}, on one signed original.`,
        after: { documents: [doc.code, ...approved.map((p) => p.doc.code)], scan: approval.scanHash },
      });
    }
    return approved;
  });
}

export function latestRound(db: Db, issueId: number): ReviewRow[] {
  const all = reviewsOf(db, issueId);
  const round = Math.max(0, ...all.map((r) => r.round));
  return all.filter((r) => r.round === round);
}

/** The one thing an issue is waiting for. The document page shows this and nothing else by default. */
export type Stage = "write" | "send" | "reviewing" | "comments" | "sign" | "approved";
export const STAGE_NO: Record<Stage, 1 | 2 | 3 | 4> = { write: 1, send: 2, reviewing: 2, comments: 2, sign: 3, approved: 4 };

export function stageOf(db: Db, issue: IssueRow): Stage {
  if (issue.status === "approved") return "approved";
  if (issue.status === "in_review") {
    const round = latestRound(db, issue.id);
    if (round.some((r) => !r.responded_at)) return "reviewing";
    return round.some((r) => r.outcome === "comments") ? "comments" : "sign";
  }
  const left = stillToDo(db, issue.id);
  return left.text.length || left.forms.length ? "write" : "send";
}

export const STAGE_LABELS: Record<Stage, string> = {
  write: "To finish writing", send: "To send for review", reviewing: "Being reviewed", comments: "Changes asked for", sign: "To print and sign", approved: "Approved, waiting for its date",
};

/** Every document on its way that this person moves on, and what each one waits for. A form is counted with its SOP. */
export function onTheirWay(db: Db, user: User): { doc: DocumentRow; issue: IssueRow; stage: Stage }[] {
  const all = can(user, "manageDocuments");
  return (db.prepare("SELECT id, document_id FROM issues WHERE status IN ('draft', 'in_review', 'approved') ORDER BY id DESC").all() as { id: number; document_id: number }[])
    .map((r) => need(db, r.id))
    .filter((p) => (all || p.issue.author_id === user.id) && !travelsWith(db, p.doc))
    .map((p) => ({ ...p, stage: stageOf(db, p.issue) }));
}
