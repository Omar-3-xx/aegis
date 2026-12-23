import { AegisError, audit, requireReason, SYSTEM, type Actor, recordEvent } from "./audit.ts";
import { runEffectiveSwitch } from "./effect-day.ts";
import { assertPapersSayIt, assertReviewed, changing, endReview, whatIsRead, whatIsReadTogether, whyNotReviewer } from "./review-round.ts";
import { askReview, asRecord, putInPlace, unsentNotes } from "./review-notes.ts";
import type { ReviewEnd } from "./store/review-schema.ts";
import { num } from "./settings.ts";
import { tx, type Db } from "./store/db.ts";
import { DOC_TYPES } from "./store/schema.ts";
import { addDays, addMonths, addWorkingDays, cairoDay, daysBetween, isDay, nowIso, showDate, showTime } from "./time.ts";
import { addToMatrix, assignForIssue, supersedeOpenTraining } from "./training.ts";
import { actorOf, assertCan, can, getUser, has, type User } from "./users.ts";
import { DOCX_MIME } from "./word.ts";
import { countOf } from "./words.ts";
import { draftedAfter, draftedSaid } from "./claude-draft.ts";
import type { Opening } from "./openings.ts";

/**
 * Document control (DC-01 to DC-18), following QAS001: codes, the issue lifecycle of Appendix I of
 * AEGIS-URS-001, review rounds, the paper-period approval (the wet-ink original is scanned and fixed by its
 * fingerprint), the automatic effective-date switch, periodic review and cancellation.
 */
export type DocType = (typeof DOC_TYPES)[number];
export type IssueStatus = "draft" | "in_review" | "approved" | "effective" | "obsolete" | "cancelled";
export type Retention = "pv_data" | "pv_document" | "patient" | "standard";

export const STATUS_LABELS: Record<IssueStatus, string> = {
  draft: "Draft",
  in_review: "In Review",
  approved: "Approved",
  effective: "Effective",
  obsolete: "Obsolete",
  cancelled: "Cancelled",
};

/** RT-01: the retention classes, longest that applies. */
export const RETENTION_LABELS: Record<Retention, string> = {
  pv_data: "Pharmacovigilance data on a product: licence life plus at least 10 years",
  pv_document: "Pharmacovigilance document, PV SOP or PSMF: licence life plus at least 5 years",
  patient: "Patient-related document: kept for life",
  standard: "Other controlled document: the period set by the SOP of SOPs (P-04) after it becomes obsolete",
};

const CATEGORY: Record<Exclude<DocType, "Form" | "Appendix">, string> = { SOP: "S", Policy: "P", Manual: "M", Report: "R" };

/** A form belongs to an SOP; an appendix (annex) to a manual, an SOP or a policy. */
export const PARENT_TYPES: Record<"Form" | "Appendix", DocType[]> = { Form: ["SOP", "Policy", "Manual"], Appendix: ["SOP", "Policy", "Manual"] };

export function needsParent(type: DocType): type is "Form" | "Appendix" {
  return type === "Form" || type === "Appendix";
}

export type DocumentRow = {
  id: number;
  code: string;
  title: string;
  type: DocType;
  department: string;
  parent_id: number | null;
  seq: number;
  process_owner: string;
  retention_class: Retention;
  cancelled: number;
  created_at: string;
};

export type IssueRow = {
  id: number;
  document_id: number;
  issue_no: number;
  status: IssueStatus;
  author_id: number;
  change_summary: string;
  file_sha256: string | null;
  scan_sha256: string | null;
  /** DC-18: the editable Word source, from which an uncontrolled Word copy is made. Never the controlled file. */
  word_sha256: string | null;
  /** DC-19: the Effective copy of an SOP written in AEGIS, made from the approved text. The copy people open. */
  effective_sha256: string | null;
  approver_id: number | null;
  approved_on: string | null;
  approval_recorded_by: number | null;
  issue_date: string | null;
  effective_date: string | null;
  next_review_date: string | null;
  last_reviewed_on: string | null;
  obsolete_on: string | null;
  created_at: string;
};

export function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/** DC-02: the code as QAS001 writes it. A form's displayed code carries its version: QAS001-F01/V02. */
export function codeWithVersion(doc: Pick<DocumentRow, "code" | "type">, issueNo: number): string {
  return doc.type === "Form" ? `${doc.code}/V${pad(issueNo, 2)}` : doc.code;
}

export function getDocument(db: Db, code: string): DocumentRow | null {
  return (db.prepare("SELECT * FROM documents WHERE code = ?").get(code.trim().toUpperCase()) as DocumentRow | undefined) ?? null;
}

export function getDocumentById(db: Db, id: number): DocumentRow | null {
  return (db.prepare("SELECT * FROM documents WHERE id = ?").get(id) as DocumentRow | undefined) ?? null;
}

export function getIssue(db: Db, id: number): IssueRow | null {
  return (db.prepare("SELECT * FROM issues WHERE id = ?").get(id) as IssueRow | undefined) ?? null;
}

export function issuesOf(db: Db, documentId: number): IssueRow[] {
  return db.prepare("SELECT * FROM issues WHERE document_id = ? ORDER BY issue_no DESC").all(documentId) as IssueRow[];
}

export function effectiveIssue(db: Db, documentId: number): IssueRow | null {
  return (db.prepare("SELECT * FROM issues WHERE document_id = ? AND status = 'effective'").get(documentId) as IssueRow | undefined) ?? null;
}

/**
 * DC-02 and DC-03: the next free number. Every code ever given counts, cancelled ones included, so a code is
 * never given twice.
 */
export function proposeCode(db: Db, type: DocType, department: string, parentCode?: string): { code: string; seq: number; parentId: number | null } {
  if (needsParent(type)) {
    const parent = parentCode ? getDocument(db, parentCode) : null;
    if (!parent || !PARENT_TYPES[type].includes(parent.type)) {
      throw new AegisError(type === "Form" ? "A form needs its parent SOP." : "An appendix needs its parent manual, SOP or policy.");
    }
    if (parent.cancelled) throw new AegisError(`${parent.code} is cancelled, so nothing new is written under it.`);
    // Forms and appendices are numbered apart: QAM001-F01 and QAM001-A1 can both exist.
    const { n } = db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM documents WHERE parent_id = ? AND type = ?").get(parent.id, type) as { n: number };
    // DC-02: a form is F + two digits (QAS001-F01); an appendix is A + its number, as the Quality Manual writes it (QAM001-A1).
    const code = type === "Form" ? `${parent.code}-F${pad(n + 1, 2)}` : `${parent.code}-A${n + 1}`;
    return { code, seq: n + 1, parentId: parent.id };
  }
  const dept = department.trim().toUpperCase();
  if (!db.prepare("SELECT 1 FROM departments WHERE code = ?").get(dept)) throw new AegisError("Unknown department code.");
  const { n } = db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM documents WHERE department = ? AND type = ? AND parent_id IS NULL").get(dept, type) as { n: number };
  if (n + 1 > 999) throw new AegisError("This department has used every number for this kind of document.");
  return { code: `${dept}${CATEGORY[type]}${pad(n + 1, 3)}`, seq: n + 1, parentId: null };
}

export type NewDocument = {
  type: DocType;
  department: string;
  parentCode?: string;
  title: string;
  processOwner: string;
  retention: Retention;
  authorId: number;
  requestRef: string;
  changeSummary?: string;
};

/**
 * The mark a Word list puts before a line when it is copied: a bullet of any shape (Word's own Symbol and Wingdings
 * bullets arrive as private characters), or a dash, an "o", a number or a letter followed by the list's tab.
 */
const LIST_MARK = /^(?:[•‣⁃∙▪▫■□●○◦·◆◇❖➢➤►✓✔\uF06E\uF076\uF0A7\uF0A8\uF0B7\uF0D8\uF0FC]+|[-*–—>§](?=\s)|o(?=\t)|(?:\d{1,3}|[A-Za-z]|[ivxlcIVXLC]{2,6})[.)](?=\t))/u;

/**
 * DC-01, DC-22: a title is one line of words. A title pasted from a Word list loses the list's mark and tab
 * ("•<tab>Risk Study Register" is kept as "Risk Study Register"), and every tab, line break or non-breaking space in it
 * becomes one space (Quality's first forms, 19 December 2026).
 */
export function plainTitle(typed: string): string {
  let title = (typed ?? "").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").replace(/^\s+/, "");
  for (let mark = LIST_MARK.exec(title); mark; mark = LIST_MARK.exec(title)) title = title.slice(mark[0].length).replace(/^\s+/, "");
  return title.replace(/\s+/g, " ").trim();
}

export function documentTitle(typed: string): string {
  const title = plainTitle(typed);
  if (title.length < 3) throw new AegisError("Please give the document's title.");
  if (title.length > 200) throw new AegisError("The title is longer than 200 characters.");
  return title;
}

/** A new document starts as issue 01, Draft, from a request under QAS001-F01. */
export function createDocument(db: Db, controller: User, input: NewDocument): { document: DocumentRow; issue: IssueRow } {
  assertCan(controller, "manageDocuments");
  const title = documentTitle(input.title);
  if (!input.processOwner.trim()) throw new AegisError("Please name the process owner.");
  if (!input.requestRef.trim()) throw new AegisError("Please give the QAS001-F01 request reference.");
  if (!(input.retention in RETENTION_LABELS)) throw new AegisError("Please choose the retention class.");
  const author = getUser(db, input.authorId);
  if (!author || author.status !== "active") throw new AegisError("Please choose an active author.");
  return tx(db, () => {
    const parent = needsParent(input.type) && input.parentCode ? getDocument(db, input.parentCode) : null;
    const { code, seq, parentId } = proposeCode(db, input.type, parent?.department ?? input.department, input.parentCode);
    const at = nowIso();
    const dept = parent?.department ?? input.department.trim().toUpperCase();
    const result = db.prepare(
      `INSERT INTO documents (code, title, type, department, parent_id, seq, process_owner, retention_class, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(code, title, input.type, dept, parentId, seq, input.processOwner.trim(), input.retention, at);
    const documentId = Number(result.lastInsertRowid);
    const issue = db.prepare(
      `INSERT INTO issues (document_id, issue_no, status, author_id, change_summary, created_at) VALUES (?, 1, 'draft', ?, ?, ?)`,
    ).run(documentId, author.id, input.changeSummary?.trim() || "First issue.", at);
    audit(db, actorOf(controller), {
      action: "Document created", entity: "document", ref: code,
      summary: `${code} ${title} created as issue 01, Draft (request ${input.requestRef.trim()}).`,
      after: { code, title, type: input.type, department: dept, processOwner: input.processOwner.trim(), retention: input.retention, author: author.name, request: input.requestRef.trim() },
    }, at);
    return { document: getDocumentById(db, documentId)!, issue: getIssue(db, Number(issue.lastInsertRowid))! };
  });
}

/** A revision opens the next issue as a Draft. Only one issue can be open at a time. */
export function openRevision(db: Db, actor: User, code: string, authorId: number, changeSummary: string): IssueRow {
  if (!can(actor, "manageDocuments") && !can(actor, "approveQuality")) throw new AegisError("Your role does not allow this.");
  const doc = getDocument(db, code);
  if (!doc) throw new AegisError("Unknown document.");
  if (doc.cancelled) throw new AegisError("This document is cancelled. Its code is retired.");
  const summary = requireReason(changeSummary);
  const author = getUser(db, authorId);
  if (!author || author.status !== "active") throw new AegisError("Please choose an active author.");
  if (db.prepare("SELECT 1 FROM issues WHERE document_id = ? AND status IN ('draft','in_review','approved')").get(doc.id)) {
    throw new AegisError("This document already has an issue in progress.");
  }
  return tx(db, () => {
    const { n } = db.prepare("SELECT MAX(issue_no) AS n FROM issues WHERE document_id = ?").get(doc.id) as { n: number };
    const at = nowIso();
    const r = db.prepare("INSERT INTO issues (document_id, issue_no, status, author_id, change_summary, created_at) VALUES (?, ?, 'draft', ?, ?, ?)")
      .run(doc.id, n + 1, author.id, summary, at);
    audit(db, actorOf(actor), { action: "Revision opened", entity: "document", ref: code, summary: `${code} issue ${pad(n + 1, 2)} opened as Draft.`, after: { author: author.name, changes: summary }, reason: summary }, at);
    return getIssue(db, Number(r.lastInsertRowid))!;
  });
}

function needIssue(db: Db, issueId: number): { issue: IssueRow; doc: DocumentRow } {
  const issue = getIssue(db, issueId);
  if (!issue) throw new AegisError("Unknown issue.");
  return { issue, doc: getDocumentById(db, issue.document_id)! };
}

/** The document and its issue, as every record names them: QAS001 issue 02. */
export function issueLabel(doc: DocumentRow, issue: Pick<IssueRow, "issue_no">): string {
  return `${codeWithVersion(doc, issue.issue_no)} issue ${pad(issue.issue_no, 2)}`;
}

/**
 * The draft file can be replaced while the issue is Draft or In Review; never after approval (DC-07). A new PDF under
 * review ends the answers given on the old one (DC-31). `made` writes the record of a paper AEGIS made itself from the
 * saved text, in the same step, so the same words printed again are never taken for a change.
 */
export function attachDraftFile(db: Db, actor: User, issueId: number, fileHash: string, made?: () => void) {
  const { issue, doc } = needIssue(db, issueId);
  if (!(can(actor, "manageDocuments") || actor.id === issue.author_id)) throw new AegisError("Only Document Control or the author can attach the draft.");
  if (issue.status !== "draft" && issue.status !== "in_review") throw new AegisError("An approved issue is locked. Any correction needs a new issue.");
  const file = db.prepare("SELECT mime FROM files WHERE sha256 = ?").get(fileHash) as { mime: string } | undefined;
  if (!file || file.mime !== "application/pdf") throw new AegisError("The issue's file must be the PDF that will be approved and read.");
  changing(db, actorOf(actor), issueId, "Its PDF was replaced", () => {
    db.prepare("UPDATE issues SET file_sha256 = ? WHERE id = ?").run(fileHash, issueId);
    audit(db, actorOf(actor), { action: "Draft file attached", entity: "document", ref: doc.code, summary: `Draft file attached to ${issueLabel(doc, issue)}.`, before: { file: issue.file_sha256 }, after: { file: fileHash } });
    made?.();
  });
}

/**
 * DC-18: the Word source of an issue, the editable file its PDF was made from. The PDF stays the file that is
 * approved and read; the Word source only feeds the uncontrolled Word copy. Before approval Document Control or
 * the author may attach or replace it. After approval Document Control may add it once, and it is then fixed
 * like the rest of the issue (the schema refuses any later change).
 */
export function attachWordSource(db: Db, actor: User, issueId: number, fileHash: string) {
  const { issue, doc } = needIssue(db, issueId);
  const open = issue.status === "draft" || issue.status === "in_review";
  if (!(can(actor, "manageDocuments") || (open && actor.id === issue.author_id))) throw new AegisError("Only Document Control or the author can attach the Word source.");
  if (issue.status === "cancelled") throw new AegisError("A cancelled issue takes no Word source.");
  if (!open && issue.word_sha256) throw new AegisError("This issue already has its Word source, and it is fixed. Any change needs a new issue.");
  const file = db.prepare("SELECT mime FROM files WHERE sha256 = ?").get(fileHash) as { mime: string } | undefined;
  if (!file || file.mime !== DOCX_MIME) throw new AegisError("The Word source must be a Word (.docx) file.");
  tx(db, () => {
    db.prepare("UPDATE issues SET word_sha256 = ? WHERE id = ?").run(fileHash, issueId);
    audit(db, actorOf(actor), {
      action: "Word source attached", entity: "document", ref: doc.code,
      summary: `Word source attached to ${issueLabel(doc, issue)} (${STATUS_LABELS[issue.status]}).`, before: { word: issue.word_sha256 }, after: { word: fileHash },
    });
  });
}

/**
 * DC-19: the Effective copy of an uploaded paper. A paper made outside AEGIS is uploaded as the draft PDF and says
 * Draft on it, as it was reviewed and signed; AEGIS cannot make it again (an SOP written in AEGIS gets its copy
 * made by makeEffectiveCopy). Once the issue is approved, Document Control uploads the same paper printed with
 * Effective on it, once. It becomes the copy people open; the approved draft and the signed scan stay as they are.
 */
export function attachEffectiveCopy(db: Db, actor: User, issueId: number, fileHash: string) {
  const { issue, doc } = needIssue(db, issueId);
  if (!can(actor, "manageDocuments")) throw new AegisError("Only Document Control adds the Effective copy.");
  if (issue.status !== "approved" && issue.status !== "effective") throw new AegisError("The Effective copy is added only once the issue is approved.");
  if (issue.effective_sha256) throw new AegisError("This issue already has its Effective copy, and it is fixed. Any change needs a new issue.");
  if (fileHash === issue.file_sha256) throw new AegisError("That is the approved draft itself. Upload the paper printed with Effective on it.");
  if (fileHash === issue.scan_sha256) throw new AegisError("That is the scan of the signed original. Upload the paper printed with Effective on it.");
  const file = db.prepare("SELECT mime FROM files WHERE sha256 = ?").get(fileHash) as { mime: string } | undefined;
  if (!file || file.mime !== "application/pdf") throw new AegisError("The Effective copy must be a PDF.");
  tx(db, () => {
    db.prepare("UPDATE issues SET effective_sha256 = ? WHERE id = ?").run(fileHash, issueId);
    audit(db, actorOf(actor), {
      action: "Effective copy attached", entity: "document", ref: doc.code,
      summary: `The Effective copy of ${issueLabel(doc, issue)} was attached; it is the copy people open. The approved draft and the signed original are unchanged.`,
      after: { approvedFile: issue.file_sha256, file: fileHash },
    });
  });
}

/**
 * DC-20: the change summary is the issue's line in the change history ("First issue", "Adds the Warehouse codes").
 * While the issue is Draft or In Review, Document Control or the author may correct it, with a reason; the audit
 * trail keeps the old and the new wording. Once approved it is fixed with the rest of the issue (DC-07): the schema
 * refuses any change. `drafted` is the model when Claude drafted the line (DC-30).
 */
export function correctChangeSummary(db: Db, actor: User, issueId: number, summary: string, reason: string, drafted: string | null = null) {
  const { issue, doc } = needIssue(db, issueId);
  if (!(can(actor, "manageDocuments") || actor.id === issue.author_id)) throw new AegisError("Only Document Control or the author can correct the change summary.");
  if (issue.status !== "draft" && issue.status !== "in_review") throw new AegisError("An approved issue is locked. Any correction needs a new issue.");
  const wording = (summary ?? "").replace(/\s+/g, " ").trim();
  if (!wording) throw new AegisError("Write what this issue changes, for example First issue.");
  if (wording.length > 500) throw new AegisError("The change summary is longer than 500 characters.");
  if (wording === issue.change_summary) throw new AegisError("The change summary already says that.");
  const why = requireReason(reason);
  changing(db, actorOf(actor), issueId, "Its line in the change history was corrected", () => {
    db.prepare("UPDATE issues SET change_summary = ? WHERE id = ?").run(wording, issueId);
    audit(db, actorOf(actor), {
      action: "Change summary corrected", entity: "document", ref: doc.code,
      summary: `Change summary of ${issueLabel(doc, issue)} corrected.${drafted ? ` ${draftedSaid(drafted, actor, "the new line")}` : ""}`, before: { changeSummary: issue.change_summary }, after: { changeSummary: wording, ...draftedAfter(drafted) }, reason: why,
    });
  });
}

/**
 * DC-22: the title of a document that has never been approved is corrected by Document Control or the author of its
 * open issue, with a reason; the audit trail keeps the old and the new title. Once any issue of it is approved, the
 * title is on a signed paper and stays as it is.
 */
export function correctTitle(db: Db, actor: User, issueId: number, title: string, reason: string) {
  const { issue, doc } = needIssue(db, issueId);
  if (!(can(actor, "manageDocuments") || actor.id === issue.author_id)) throw new AegisError("Only Document Control or the author can correct the title.");
  if (doc.cancelled) throw new AegisError("This document is cancelled.");
  if (issue.status !== "draft" && issue.status !== "in_review") throw new AegisError("The title is corrected while the issue is Draft or In Review.");
  if (issuesOf(db, doc.id).some((i) => !["draft", "in_review", "cancelled"].includes(i.status))) {
    throw new AegisError(`${doc.code} has an approved issue, so its title is on a signed paper and stays as it is.`);
  }
  const wording = documentTitle(title);
  if (wording === doc.title) throw new AegisError("The title already says that.");
  const why = requireReason(reason);
  changing(db, actorOf(actor), issueId, "Its title was corrected", () => {
    db.prepare("UPDATE documents SET title = ? WHERE id = ?").run(wording, doc.id);
    audit(db, actorOf(actor), {
      action: "Title corrected", entity: "document", ref: doc.code,
      summary: `Title of ${doc.code} corrected to ${wording}.`, before: { title: doc.title }, after: { title: wording }, reason: why,
    });
  });
}

/** DC-06, DC-32: Document Control names the reviewers. Each must be able to answer, and none may be the author (AC-08). */
export function sendForReview(db: Db, controller: User, issueId: number, reviewerIds: number[], today = cairoDay()) {
  assertCan(controller, "manageDocuments");
  startReview(db, controller, issueId, reviewerIds, today);
}

/** Starts a round of review. Who may start one is for the caller to ask: Document Control, or the author who sends it back (DC-33). */
export function startReview(db: Db, sender: User, issueId: number, reviewerIds: number[], today = cairoDay()) {
  const { issue, doc } = needIssue(db, issueId);
  if (issue.status !== "draft") throw new AegisError("Only a Draft can be sent for review.");
  if (!issue.file_sha256) throw new AegisError("Attach the draft file first.");
  const ids = [...new Set(reviewerIds)];
  if (!ids.length) throw new AegisError("Name at least one reviewer.");
  const reviewers = ids.map((id) => getUser(db, id));
  for (const r of reviewers) {
    if (!r) throw new AegisError("Every reviewer must have an active account.");
    const no = whyNotReviewer(db, issueId, r);
    if (no) throw new AegisError(`${r.name} ${no}.`);
  }
  const due = addWorkingDays(today, num(db, "P-01"));
  tx(db, () => {
    const { n } = db.prepare("SELECT COALESCE(MAX(round), 0) AS n FROM reviews WHERE issue_id = ?").get(issueId) as { n: number };
    const at = nowIso();
    for (const r of reviewers) askReview(db, issueId, n + 1, r!.id, at, due);
    db.prepare("UPDATE issues SET status = 'in_review' WHERE id = ?").run(issueId);
    audit(db, actorOf(sender), {
      action: "Sent for review", entity: "document", ref: doc.code,
      summary: `${issueLabel(doc, issue)} sent for review to ${reviewers.map((r) => r!.name).join(", ")}, due ${due}.`,
      before: { status: "draft" }, after: { status: "in_review", reviewers: reviewers.map((r) => r!.name), due, round: n + 1 },
    }, at);
  });
}

export type ReviewRow = {
  id: number; issue_id: number; round: number; reviewer_id: number; reviewer_name: string; assigned_at: string; due_on: string; responded_at: string | null;
  outcome: "no_comments" | "comments" | null; comments: string | null;
  /** DC-31: the fingerprint of what was read when the answer was given. Empty on an answer given before release 1.67.0. */
  read_sha256: string | null;
  /** DC-31, DC-32: why it no longer counts, and when it ended; null while it stands. */
  ended: ReviewEnd | null; ended_at: string | null; ended_why: string | null;
};

/** Every review ever asked for on an issue, the last round first, with what ended it. */
export function reviewsOf(db: Db, issueId: number): ReviewRow[] {
  return db.prepare(
    `SELECT r.*, u.name AS reviewer_name, e.kind AS ended, e.ended_at, e.why AS ended_why FROM reviews r JOIN users u ON u.id = r.reviewer_id
     LEFT JOIN review_ends e ON e.review_id = r.id WHERE r.issue_id = ? ORDER BY r.round DESC, u.name`,
  ).all(issueId) as ReviewRow[];
}

/** The reviews that count now: those of the last round that have not ended (DC-31, DC-32). */
export function latestRound(db: Db, issueId: number): ReviewRow[] {
  const all = reviewsOf(db, issueId);
  const round = Math.max(0, ...all.map((r) => r.round));
  return all.filter((r) => r.round === round && !r.ended);
}

/**
 * DC-06, DC-31: the reviewer's answer on one document. `read` is the fingerprint of what the reviewer opened, carried by
 * the form they answer on: if anything was changed meanwhile, the answer is not taken and they read it again. DC-40: the
 * comments written on its lines go with the answer, so "no comments" is not an answer while there are any.
 */
export function recordReview(db: Db, reviewer: User, reviewId: number, outcome: "no_comments" | "comments", comments: string, read: string) {
  const { issue_id } = (db.prepare("SELECT issue_id FROM reviews WHERE id = ?").get(reviewId) ?? {}) as { issue_id?: number };
  const review = issue_id ? reviewsOf(db, issue_id).find((r) => r.id === reviewId) : undefined;
  if (!review) throw new AegisError("Unknown review.");
  if (review.reviewer_id !== reviewer.id) throw new AegisError("Only the named reviewer can record this review.");
  if (review.ended) throw new AegisError(`This review ended: ${review.ended_why} Open the document again to see what is asked now.`);
  if (review.responded_at) throw new AegisError("This review has already been recorded.");
  const { issue, doc } = needIssue(db, review.issue_id);
  if (issue.status !== "in_review") throw new AegisError("This issue is no longer in review.");
  const text = comments.trim();
  const notes = unsentNotes(db, issue.id, reviewer.id).length;
  if (outcome === "comments" && text.length < 3 && (text || !notes)) throw new AegisError("Please write your comments.");
  if (outcome === "no_comments" && notes) throw new AegisError(`You wrote ${countOf(notes, "comment")}. Send ${notes === 1 ? "it" : "them"}, or delete ${notes === 1 ? "it" : "them"} first.`);
  if (read !== whatIsReadTogether(db, issue.id)) throw new AegisError(`${doc.code} was changed after you opened it, so your answer was not recorded. Read it as it is now, then answer.`);
  assertPapersSayIt(db, issue.id);
  answer(db, reviewer, review, outcome, text);
}

/** Writes the answer, with the fingerprint of the document it was given on and every comment on its lines. */
export function answer(db: Db, reviewer: User, review: ReviewRow, outcome: "no_comments" | "comments", text: string) {
  const { issue, doc } = needIssue(db, review.issue_id);
  const at = nowIso();
  const read = whatIsRead(db, { doc, issue });
  tx(db, () => {
    const notes = putInPlace(db, { doc, issue }, review.id), whole = outcome === "comments" && text ? text : null;
    db.prepare("UPDATE reviews SET responded_at = ?, outcome = ?, comments = ?, read_sha256 = ? WHERE id = ?").run(at, outcome, whole, read, review.id);
    audit(db, actorOf(reviewer), {
      action: "Review recorded", entity: "document", ref: doc.code,
      summary: `${reviewer.name} reviewed ${issueLabel(doc, issue)}: ${outcome === "comments" ? (notes.length ? countOf(notes.length, "comment") : "comments") : "no comments"}.`,
      after: { outcome, comments: whole, read, ...(notes.length ? { notes: notes.map(asRecord) } : {}) },
    }, at);
  });
}

export function returnToDraft(db: Db, controller: User, issueId: number, reason: string) {
  assertCan(controller, "manageDocuments");
  backToDraft(db, actorOf(controller), issueId, requireReason(reason));
}

/** DC-33: back to Draft, by Document Control or by AEGIS itself after the last answer. A review nobody had answered ends with it. */
export function backToDraft(db: Db, by: Actor, issueId: number, why: string) {
  const { issue, doc } = needIssue(db, issueId);
  if (issue.status !== "in_review") throw new AegisError("Only an issue in review can go back to Draft.");
  const at = nowIso();
  tx(db, () => {
    for (const r of latestRound(db, issueId)) if (!r.responded_at) endReview(db, r.id, "returned", by, why, at);
    db.prepare("UPDATE issues SET status = 'draft' WHERE id = ?").run(issueId);
    audit(db, by, { action: "Returned to Draft", entity: "document", ref: doc.code, summary: `${issueLabel(doc, issue)} returned to Draft for changes.`, before: { status: "in_review" }, after: { status: "draft" }, reason: why }, at);
  });
}

export type Approval = {
  approverId: number; approvedOn: string; scanHash: string; effectiveDate: string;
  /** DC-34: the job titles this document is for, added to the training matrix with the approval. */
  jobTitles?: string[];
};

/** DC-34: an approved SOP, policy or manual is for somebody: the job titles that need it. A report, a form or an appendix need not be. */
export const needsJobTitles = (type: DocType) => type === "SOP" || type === "Policy" || type === "Manual";

export function jobTitlesOf(db: Db, documentId: number): string[] {
  return (db.prepare("SELECT job_title FROM matrix WHERE document_id = ? ORDER BY job_title").all(documentId) as { job_title: string }[]).map((r) => r.job_title);
}

/**
 * DC-07 and DC-08: during the paper period, approval is the wet-ink signature. Document Control records it:
 * the Quality Approver's name, the date, the scan of the signed original and the effective date. The draft file
 * and the scan are then fixed by their fingerprints for ever. The author never approves (AC-08), and neither does
 * anyone who reviewed it as it is now (DC-31).
 */
export function recordApproval(db: Db, controller: User, issueId: number, a: Approval, today = cairoDay()) {
  assertCanApprove(db, controller, issueId, a, today);
  approveOne(db, controller, issueId, a, today);
  runEffectiveSwitch(db, today);
}

/** Everything an approval must meet, asked before anything is written. */
export function assertCanApprove(db: Db, controller: User, issueId: number, a: Approval, today = cairoDay()) {
  assertCan(controller, "manageDocuments");
  const { issue, doc } = needIssue(db, issueId);
  if (issue.status !== "in_review") throw new AegisError("Only an issue in review can be approved.");
  const approver = getUser(db, a.approverId);
  if (!approver || !has(approver, "quality_approver")) throw new AegisError("The approver must hold the Quality Approver role.");
  if (approver.id === issue.author_id) throw new AegisError("The author of an issue cannot approve it.");
  if (approver.roles.includes("system_admin")) throw new AegisError("A System Administrator cannot approve.");
  assertReviewed(db, { doc, issue }, approver);
  if (!isDay(a.approvedOn) || a.approvedOn > today) throw new AegisError("Please give the date the original was signed (not in the future).");
  const reviewedOn = latestRound(db, issueId).flatMap((r) => (r.responded_at ? [cairoDay(r.responded_at)] : [])).filter((d) => d <= today).sort().at(-1);
  if (reviewedOn && a.approvedOn < reviewedOn) throw new AegisError(`Its last review was recorded on ${showDate(reviewedOn)}, so the original was signed on that day or later.`);
  if (!isDay(a.effectiveDate)) throw new AegisError("Please give the effective date.");
  const maxDays = num(db, "P-02");
  if (a.effectiveDate < a.approvedOn || daysBetween(a.approvedOn, a.effectiveDate) > maxDays) {
    throw new AegisError(`The effective date must be on or after the signing date and within ${countOf(maxDays, "day")} of it (P-02).`);
  }
  if (!a.scanHash) throw new AegisError("Attach the scan of the signed original.");
  if (a.scanHash === issue.file_sha256) throw new AegisError("The scan must be the signed original, not the draft file.");
  if (needsJobTitles(doc.type) && !jobTitlesOf(db, doc.id).length && !newTitles(db, doc.id, a).length) {
    throw new AegisError(`Choose at least one job title that needs ${doc.code}. Nobody is trained on it otherwise.`);
  }
}

function newTitles(db: Db, documentId: number, a: Approval): string[] {
  const have = new Set(jobTitlesOf(db, documentId).map((t) => t.toLowerCase()));
  return [...new Set((a.jobTitles ?? []).map((t) => t.trim()).filter(Boolean))].filter((t) => !have.has(t.toLowerCase()));
}

/** Writes the approval of one document. The checks are assertCanApprove's: a pack runs them on every document first. */
export function approveOne(db: Db, controller: User, issueId: number, a: Approval, today = cairoDay()) {
  const { issue, doc } = needIssue(db, issueId);
  const approver = getUser(db, a.approverId)!;
  const nextReview = addMonths(a.effectiveDate, num(db, "P-03"));
  const at = nowIso();
  tx(db, () => {
    if (needsJobTitles(doc.type)) for (const title of newTitles(db, doc.id, a)) addToMatrix(db, controller, title, doc.id, `Named with the approval of ${issueLabel(doc, issue)}.`, today);
    db.prepare(
      `UPDATE issues SET status = 'approved', approver_id = ?, approved_on = ?, scan_sha256 = ?, approval_recorded_by = ?,
       issue_date = ?, effective_date = ?, next_review_date = ? WHERE id = ?`,
    ).run(approver.id, a.approvedOn, a.scanHash, controller.id, a.approvedOn, a.effectiveDate, nextReview, issueId);
    audit(db, actorOf(controller), {
      action: "Approval recorded", entity: "document", ref: doc.code,
      summary: `${issueLabel(doc, issue)} approved by ${approver.name} on ${a.approvedOn} (signed original scanned); effective ${a.effectiveDate}.`,
      before: { status: "in_review" },
      after: { status: "approved", approver: approver.name, approvedOn: a.approvedOn, file: issue.file_sha256, scan: a.scanHash, effectiveDate: a.effectiveDate, nextReview },
    }, at);
    const due = a.effectiveDate > today ? addDays(a.effectiveDate, -1) < today ? today : addDays(a.effectiveDate, -1) : today;
    assignForIssue(db, issueId, due);
  });
}

/** DC-48: the day this issue was already found right as it is, or null. QAS001 allows that once: at the review after it, the document is issued again. */
export const reviewedOnce = (issue: Pick<IssueRow, "last_reviewed_on">): string | null => issue.last_reviewed_on;

/**
 * DC-13, DC-48: the Quality Approver records that the issue in use stays as it is. It is said of an issue once: at its next
 * review the document is issued again, with a new number and date (QAS001). A change is asked for with a request
 * (sop-requests.ts), and leaves this review open until it is answered.
 */
export function recordPeriodicReview(db: Db, approver: User, issueId: number, note: string, today = cairoDay()) {
  assertCan(approver, "approveQuality");
  const why = requireReason(note);
  const { issue, doc } = needIssue(db, issueId);
  if (issue.status !== "effective") throw new AegisError("Only the Effective issue is reviewed.");
  const once = reviewedOnce(issue);
  if (once) throw new AegisError(`${issueLabel(doc, issue)} was already reviewed with no change on ${showDate(once)}. At the second review QAS001 asks for a new issue, with a new number and date.`);
  const next = addMonths(today, num(db, "P-03"));
  tx(db, () => {
    db.prepare("UPDATE issues SET last_reviewed_on = ?, next_review_date = ? WHERE id = ?").run(today, next, issueId);
    audit(db, actorOf(approver), {
      action: "Periodic review: no change", entity: "document", ref: doc.code,
      summary: `${issueLabel(doc, issue)} reviewed on ${today} with no change; next review ${next}.`,
      before: { nextReview: issue.next_review_date }, after: { reviewedOn: today, nextReview: next }, reason: why,
    });
  });
}

export function dueForReview(db: Db, today = cairoDay(), withinDays = 60) {
  return db.prepare(
    `SELECT d.code, d.title, d.type, i.id AS issue_id, i.issue_no, i.next_review_date FROM issues i JOIN documents d ON d.id = i.document_id
     WHERE i.status = 'effective' AND i.next_review_date <= ? ORDER BY i.next_review_date`,
  ).all(addDays(today, withinDays)) as { code: string; title: string; type: DocType; issue_id: number; issue_no: number; next_review_date: string }[];
}

/** The words of every SOP, policy and manual, in use or on its way: as they were written here, or as they were read from its file. */
const WORDS_OF_SOPS = `SELECT d.id, d.code, d.title, (SELECT t.content FROM sop_texts t WHERE t.issue_id = i.id ORDER BY t.id DESC LIMIT 1) AS written, f.content AS printed, COALESCE(i.effective_sha256, i.file_sha256) AS file
     FROM documents d JOIN issues i ON i.document_id = d.id AND i.status IN ('effective', 'approved', 'in_review', 'draft')
     LEFT JOIN file_texts f ON f.sha256 = COALESCE(i.effective_sha256, i.file_sha256)
     WHERE d.cancelled = 0 AND d.parent_id IS NULL AND d.id IS NOT ?`;
type SopWords = { id: number; code: string; title: string; written: string | null; printed: string | null; file: string | null };

/** DC-49: those with a file AEGIS has not read, or a scan with no words in it: it cannot say whether they name a form. */
export function notRead(db: Db, except: number): { code: string; title: string }[] {
  const rows = (db.prepare(`${WORDS_OF_SOPS} ORDER BY d.code`).all(except) as SopWords[]).filter((r) => r.file && !r.written?.trim() && !r.printed?.trim());
  return [...new Map(rows.map((r) => [r.code, { code: r.code, title: r.title }])).values()];
}

/** DC-49: the other SOPs, policies and manuals, in use or on their way, whose words name this form or appendix. */
export function worksWith(db: Db, form: Pick<DocumentRow, "code" | "parent_id">, ending = form.parent_id): string[] {
  // A PDF may write the hyphen of a code with a sign of its own, so any of them is taken.
  const like = `%${form.code.replaceAll("-", "%")}%`;
  const rows = db.prepare(
    `${WORDS_OF_SOPS} AND (written LIKE ? OR printed LIKE ?) ORDER BY d.code`,
  ).all(ending, like, like) as SopWords[];
  const named = new RegExp(`${form.code.replaceAll("-", "\\s?[-\u2010-\u2015\u2212]\\s?")}(?!\\d)`, "i"); // QAM001-A1 is not QAM001-A10
  return [...new Set(rows.filter((r) => named.test(r.written ?? "") || named.test(r.printed ?? "")).map((r) => r.code))];
}

/** DC-49: which SOP a form stays in use for, after its own was cancelled. */
export function keptFor(db: Db, formId: number): { code: string; title: string } | null {
  return (db.prepare("SELECT d.code, d.title FROM forms_kept k JOIN documents d ON d.id = k.for_id WHERE k.form_id = ? ORDER BY k.id DESC LIMIT 1").get(formId) as { code: string; title: string } | undefined) ?? null;
}

/** The SOP, policy or manual a form or an appendix is read with: the one it was made under, or the one it stays in use for since. */
export function homeOf(db: Db, form: DocumentRow): DocumentRow | null {
  const kept = db.prepare("SELECT for_id FROM forms_kept WHERE form_id = ? ORDER BY id DESC LIMIT 1").get(form.id) as { for_id: number } | undefined;
  const id = kept?.for_id ?? form.parent_id;
  return id ? getDocumentById(db, id) : null;
}

/** DC-49: the forms that were kept when this document was cancelled, and the document each stays in use for. */
export const keptAt = (db: Db, cancelledId: number) =>
  db.prepare("SELECT f.code, d.code AS home FROM forms_kept k JOIN documents f ON f.id = k.form_id JOIN documents d ON d.id = k.for_id WHERE k.cancelled_id = ? ORDER BY f.code").all(cancelledId) as { code: string; home: string }[];

/** DC-49: what is asked about when a document is cancelled: its own forms and appendices, and those that stayed in use for it when their SOP was cancelled. */
export function endingWith(db: Db, doc: DocumentRow): DocumentRow[] {
  if (needsParent(doc.type)) return [];
  const kept = db.prepare(
    "SELECT d.* FROM documents d JOIN forms_kept k ON k.form_id = d.id WHERE d.cancelled = 0 AND k.for_id = ? AND k.id = (SELECT MAX(x.id) FROM forms_kept x WHERE x.form_id = d.id) ORDER BY d.code",
  ).all(doc.id) as DocumentRow[];
  return [...formsAndAppendicesOf(db, doc.id), ...kept];
}

/** DC-49: what becomes of each form of a cancelled SOP: "" goes with it, or the code of the SOP it stays in use for. */
export type FormsAfter = Readonly<Record<string, string>>;

/**
 * DC-14, DC-49: cancellation needs a QAS001-F01 request, a justification and Quality's approval. The open issue is
 * Cancelled, the Effective one Obsolete, and the code is retired for ever (DC-03). Its forms and appendices go with it, with
 * the training still open on them and their printed copies asked back; one that another SOP names is asked about first, and
 * stays only for a document that is in use.
 */
export function cancelDocument(db: Db, approver: User, code: string, requestRef: string, justification: string, today = cairoDay(), after: FormsAfter = {}) {
  assertCan(approver, "approveQuality");
  const why = requireReason(justification);
  if (!requestRef.trim()) throw new AegisError("Please give the QAS001-F01 request reference.");
  const doc = getDocument(db, code);
  if (!doc) throw new AegisError("Unknown document.");
  if (doc.cancelled) throw new AegisError("This document is already cancelled.");
  const own = endingWith(db, doc);
  const stays = new Map<number, DocumentRow>();
  for (const form of own) {
    const said = after[form.code]?.trim().toUpperCase();
    if (said) {
      const home = getDocument(db, said);
      if (!home || home.cancelled || home.id === doc.id || needsParent(home.type) || !effectiveIssue(db, home.id)) throw new AegisError(`Choose the SOP, policy or manual in use that ${form.code} stays in use for.`);
      if (!effectiveIssue(db, form.id)) throw new AegisError(`${form.code} is not in use yet, so it goes with ${doc.code}.`);
      stays.set(form.id, home);
    } else if (said === undefined) {
      const others = worksWith(db, form, doc.id);
      if (others.length) throw new AegisError(`${form.code} is also named in ${others.join(", ")}. Say whether it goes with ${doc.code}, or stays in use for another SOP.`);
    }
  }
  const gone = [doc, ...own.filter((f) => !stays.has(f.id))];
  const unread = own.length ? notRead(db, doc.id).map((d) => d.code) : [];
  const at = nowIso();
  // DC-31: a form cancelled while its SOP is under review changes what is reviewed: its reviewers are asked again.
  const parent = doc.parent_id ? openIssue(db, doc.parent_id) : null;
  const work = () => {
    for (const d of gone) {
      for (const issue of issuesOf(db, d.id)) {
        if (issue.status === "draft" || issue.status === "in_review") {
          db.prepare("UPDATE issues SET status = 'cancelled' WHERE id = ?").run(issue.id);
        } else if (issue.status === "effective") {
          db.prepare("UPDATE issues SET status = 'obsolete', obsolete_on = ? WHERE id = ?").run(today, issue.id);
          supersedeOpenTraining(db, issue.id);
        } else if (issue.status === "approved") {
          throw new AegisError(`${d.id === doc.id ? "An approved issue" : `An approved issue of ${d.code}`} is waiting for its effective date. Cancel after it becomes Effective.`);
        }
      }
      db.prepare("UPDATE documents SET cancelled = 1 WHERE id = ?").run(d.id);
      audit(db, actorOf(approver), {
        action: "Document cancelled", entity: "document", ref: d.code,
        summary: `${d.code} ${d.title} cancelled${d.id === doc.id ? "" : ` with ${doc.code}`} (request ${requestRef.trim()}). The code is retired.`,
        after: { cancelled: true, request: requestRef.trim(), ...(d.id === doc.id && unread.length ? { notRead: unread } : {}) }, reason: why,
      }, at);
    }
    for (const [formId, home] of stays) {
      const form = getDocumentById(db, formId)!;
      db.prepare("INSERT INTO forms_kept (form_id, cancelled_id, for_id, by_id, at) VALUES (?, ?, ?, ?, ?)").run(formId, doc.id, home.id, approver.id, at);
      audit(db, actorOf(approver), {
        action: "Form kept in use", entity: "document", ref: form.code,
        summary: `${doc.code} is cancelled. ${form.code} ${form.title} stays in use, for ${home.code} ${home.title}.`, after: { keptFor: home.code }, reason: why,
      }, at);
    }
  };
  if (parent) changing(db, actorOf(approver), parent.id, `${doc.code} was cancelled`, work);
  else tx(db, work);
  return { gone: gone.map((d) => d.code), kept: [...stays].map(([id, home]) => ({ code: getDocumentById(db, id)!.code, for: home.code })) };
}

/** A document none of whose issues was ever approved: it is still a draft as a whole (DC-22, DC-24). */
export function neverApproved(db: Db, documentId: number): boolean {
  return issuesOf(db, documentId).every((i) => i.status === "draft" || i.status === "in_review" || i.status === "cancelled");
}

/** DC-24: was this document deleted as a draft (rather than cancelled under DC-14)? */
export function wasDeleted(db: Db, doc: DocumentRow): boolean {
  return !!doc.cancelled && !!db.prepare("SELECT 1 FROM audit_events WHERE action = 'Draft deleted' AND entity_ref = ? LIMIT 1").get(doc.code);
}

/** May this person delete this draft? The same test deleteDraft runs, for the screens. */
export function canDeleteDraft(db: Db, user: User, doc: DocumentRow): boolean {
  if (doc.cancelled || !neverApproved(db, doc.id)) return false;
  const open = openIssue(db, doc.id);
  if (!open || open.status !== "draft" || underReview(db, doc)) return false;
  return can(user, "manageDocuments") || can(user, "approveQuality") || open.author_id === user.id;
}

/** A form or appendix whose SOP is out for review is being reviewed with it, so it is not deleted on its own. */
function underReview(db: Db, doc: DocumentRow): boolean {
  const parent = doc.parent_id ? getDocumentById(db, doc.parent_id) : null;
  return !!parent && openIssue(db, parent.id)?.status === "in_review";
}

/**
 * DC-24: a draft that was never approved is deleted by its author, by Document Control or by the Quality Approver,
 * with a reason (Quality, 19 December 2026). It leaves every list and every To Do; the forms and appendices it
 * introduced go with it. Nothing GxP is erased: the documents, their texts and files stay in the store, the audit
 * trail records who deleted it, when and why, and the code is never given to another document (QAS001). A document
 * that was ever approved is not a draft: it is cancelled under DC-14.
 */
export function deleteDraft(db: Db, user: User, code: string, reason: string): DocumentRow[] {
  const why = requireReason(reason);
  const doc = getDocument(db, code);
  if (!doc) throw new AegisError("Unknown document.");
  if (doc.cancelled) throw new AegisError(`${doc.code} is already deleted or cancelled.`);
  if (!neverApproved(db, doc.id)) throw new AegisError(`${doc.code} has been approved, so it is no longer a draft. The Quality Approver cancels it with a QAS001-F01 request (Cancel this document).`);
  if (openIssue(db, doc.id)?.status === "in_review" || underReview(db, doc)) {
    throw new AegisError(`${doc.code} is under review. Open ${doc.parent_id && underReview(db, doc) ? "its SOP" : "it"} for changes again first, then delete the draft.`);
  }
  if (!canDeleteDraft(db, user, doc)) throw new AegisError("Only its author, Document Control or the Quality Approver can delete this draft.");
  // The forms and appendices it introduced were never approved either: they are deleted with it.
  const children = [...formsOf(db, doc.id), ...appendicesOf(db, doc.id)].filter((c) => !c.cancelled && neverApproved(db, c.id));
  const at = nowIso();
  return tx(db, () => {
    for (const d of [doc, ...children]) {
      const ended = issuesOf(db, d.id).filter((i) => i.status === "draft" || i.status === "in_review");
      for (const issue of ended) db.prepare("UPDATE issues SET status = 'cancelled' WHERE id = ?").run(issue.id);
      db.prepare("UPDATE documents SET cancelled = 1 WHERE id = ?").run(d.id);
      audit(db, actorOf(user), {
        action: "Draft deleted", entity: "document", ref: d.code,
        summary: `The draft ${d.code} ${d.title} was deleted${d.id === doc.id ? "" : ` with ${doc.code}`}. It leaves every list; its record stays here and its code is never given again.`,
        before: { issues: ended.map((i) => ({ issue: i.issue_no, status: i.status })) }, after: { cancelled: true }, reason: why,
      }, at);
    }
    return [doc, ...children];
  });
}

export type RegisterRow = DocumentRow & {
  issue_id: number | null;
  issue_no: number | null;
  status: IssueStatus | null;
  issue_date: string | null;
  effective_date: string | null;
  next_review_date: string | null;
  open_status: IssueStatus | null;
  /** DC-24: a draft deleted before it was ever approved. It was never a controlled document. */
  deleted: number;
};

/** DC-01 and DC-12: the register and master list. Each document shows its working issue and any issue in progress. */
export function register(db: Db): RegisterRow[] {
  return db.prepare(
    `SELECT d.*, e.id AS issue_id, e.issue_no, COALESCE(e.status, CASE WHEN d.cancelled THEN 'cancelled' END) AS status,
            e.issue_date, e.effective_date, e.next_review_date,
            (SELECT o.status FROM issues o WHERE o.document_id = d.id AND o.status IN ('draft','in_review','approved')) AS open_status,
            (d.cancelled = 1 AND EXISTS (SELECT 1 FROM audit_events a WHERE a.action = 'Draft deleted' AND a.entity_ref = d.code)) AS deleted
     FROM documents d
     LEFT JOIN issues e ON e.document_id = d.id AND e.status = 'effective'
     ORDER BY d.department, d.code`,
  ).all() as RegisterRow[];
}

/**
 * DC-01, AC-07, CM-02: the register as this person may read it. Without `readOpenIssues` (the Inspector) a document
 * still in preparation, with no Effective or Obsolete issue, is left out, and no issue in progress is named.
 */
export function registerFor(db: Db, user: User, { deleted = false } = {}): RegisterRow[] {
  // DC-24: a deleted draft was never a controlled document, so the master list leaves it out unless it is asked for.
  const rows = register(db).filter((r) => deleted || !r.deleted);
  if (can(user, "readOpenIssues")) return rows;
  const released = new Set((db.prepare("SELECT DISTINCT document_id FROM issues WHERE status IN ('effective', 'obsolete')").all() as { document_id: number }[]).map((r) => r.document_id));
  return rows.filter((r) => released.has(r.id)).map((r) => ({ ...r, open_status: null }));
}

/** DC-09, AC-07: the issues of one document this person may see, newest first. */
export function issuesSeenBy(db: Db, user: User, documentId: number): IssueRow[] {
  return issuesOf(db, documentId).filter((i) => canSeeIssue(user, i, isReviewerOf(db, user.id, i.id)));
}

/**
 * DC-09, AC-07: whether this person may open a document at all, and so be shown its code: it has an Effective issue,
 * or an issue in progress they may see, or, for the roles that read every issue, any issue they may see (the
 * Inspector: Effective or Obsolete). A form or an appendix still in preparation is named only to those who may open it.
 */
export function opensDocument(db: Db, user: User, documentId: number): boolean {
  if (effectiveIssue(db, documentId)) return true;
  const open = openIssue(db, documentId);
  if (open && canSeeIssue(user, open, isReviewerOf(db, user.id, open.id))) return true;
  return can(user, "readAllIssues") && issuesSeenBy(db, user, documentId).length > 0;
}

/**
 * DC-09: who may see an issue. Everyone sees the Effective issue; other states only the roles that need them. The
 * Inspector reads Effective and Obsolete issues only, never one still in Draft, In Review or Approved (CM-02).
 */
export function canSeeIssue(user: User, issue: Pick<IssueRow, "status" | "author_id" | "id">, isReviewer = false): boolean {
  if (issue.status === "effective") return true;
  if (can(user, "readOpenIssues")) return true;
  if (issue.status === "obsolete" && can(user, "readAllIssues")) return true;
  if (issue.author_id === user.id) return true;
  return isReviewer && issue.status === "in_review";
}

export function isReviewerOf(db: Db, userId: number, issueId: number): boolean {
  // DC-32: someone replaced before they answered is no longer one of its reviewers.
  return !!db.prepare("SELECT 1 FROM reviews r WHERE r.issue_id = ? AND r.reviewer_id = ? AND NOT EXISTS (SELECT 1 FROM review_ends e WHERE e.review_id = r.id AND e.kind = 'replaced')").get(issueId, userId);
}

/** DC-11: the words printed on every copy an employee prints or downloads. */
export function printStamp(user: User, doc: DocumentRow, issue: IssueRow, at = nowIso()): string {
  const state = issue.status === "effective" ? "For Information" : `${STATUS_LABELS[issue.status]} · not for use`;
  return `${state} · ${codeWithVersion(doc, issue.issue_no)} issue ${pad(issue.issue_no, 2)} · printed by ${user.name} on ${showTime(at)}`;
}

/** DC-11: every opening is recorded; one read on the document's own page is called a read, never a print. */
export function recordPrint(db: Db, user: User, doc: DocumentRow, issue: IssueRow, what: Opening, at = nowIso(), after?: { text: string }) {
  recordEvent(db, actorOf(user), {
    action: what === "scan" ? "Signed original viewed" : what === "read" ? "Document read on its page" : "Document printed or downloaded", entity: "document", ref: doc.code,
    summary: what === "read"
      ? `${user.name} read ${issueLabel(doc, issue)} (${STATUS_LABELS[issue.status]}) on its page in AEGIS.`
      : `${user.name} opened ${issueLabel(doc, issue)} (${STATUS_LABELS[issue.status]}) for print or download.`,
    after,
  }, at);
}

/** DC-16: the working distribution record of an Effective issue. */
export function distribution(db: Db, issueId: number) {
  return db.prepare(
    `SELECT u.name, u.job_title, t.status, t.done_at, t.due_on FROM training t JOIN users u ON u.id = t.user_id
     WHERE t.issue_id = ? AND t.kind <> 'correction' ORDER BY u.name`,
  ).all(issueId) as { name: string; job_title: string; status: string; done_at: string | null; due_on: string }[];
}

/** A review still waiting for its answer: not given, and not ended (DC-31, DC-32). `review` names the row in the query. */
export const waits = (review: string) => `${review}.responded_at IS NULL AND NOT EXISTS (SELECT 1 FROM review_ends e WHERE e.review_id = ${review}.id)`;

export function overdueReviews(db: Db, today = cairoDay()) {
  return db.prepare(
    `SELECT r.id, r.due_on, u.name AS reviewer_name, d.code, i.issue_no FROM reviews r
     JOIN users u ON u.id = r.reviewer_id JOIN issues i ON i.id = r.issue_id JOIN documents d ON d.id = i.document_id
     WHERE ${waits("r")} AND i.status = 'in_review' AND r.due_on < ? ORDER BY r.due_on`,
  ).all(today) as { id: number; due_on: string; reviewer_name: string; code: string; issue_no: number }[];
}

/** DC-21: a form under review with its SOP is not listed apart: the SOP's review answers for both. */
export function myReviews(db: Db, userId: number) {
  return db.prepare(
    `SELECT r.id, r.due_on, d.code, d.title, d.type, i.id AS issue_id, i.issue_no FROM reviews r
     JOIN issues i ON i.id = r.issue_id JOIN documents d ON d.id = i.document_id
     WHERE r.reviewer_id = ? AND ${waits("r")} AND i.status = 'in_review'
       AND NOT EXISTS (SELECT 1 FROM reviews pr JOIN issues pi ON pi.id = pr.issue_id
         WHERE pi.document_id = d.parent_id AND pi.status = 'in_review' AND pr.reviewer_id = r.reviewer_id AND ${waits("pr")})
     ORDER BY r.due_on`,
  ).all(userId) as { id: number; due_on: string; code: string; title: string; type: DocType; issue_id: number; issue_no: number }[];
}

/** The issue in progress (Draft, In Review or Approved), if any. */
export function openIssue(db: Db, documentId: number): IssueRow | null {
  return (db.prepare("SELECT * FROM issues WHERE document_id = ? AND status IN ('draft','in_review','approved')").get(documentId) as IssueRow | undefined) ?? null;
}

export function formsOf(db: Db, documentId: number): DocumentRow[] {
  return db.prepare("SELECT * FROM documents WHERE parent_id = ? AND type = 'Form' ORDER BY seq").all(documentId) as DocumentRow[];
}

/** DC-02: the appendices (annexes) of a manual, SOP or policy, in their order (QAM001-A1, -A2). */
export function appendicesOf(db: Db, documentId: number): DocumentRow[] {
  return db.prepare("SELECT * FROM documents WHERE parent_id = ? AND type = 'Appendix' ORDER BY seq").all(documentId) as DocumentRow[];
}

/** What travels with a document under its own code: its forms, then its appendices, less those cancelled. */
export function formsAndAppendicesOf(db: Db, documentId: number): DocumentRow[] {
  return [...formsOf(db, documentId), ...appendicesOf(db, documentId)].filter((d) => !d.cancelled);
}

export function actorFor(user: User): Actor {
  return actorOf(user);
}

export type MyDocument = { code: string; title: string; type: DocType; issue_id: number; issue_no: number; effective_date: string; department: string };

/** DC-10: the Effective documents a person's job title requires (the training matrix, TR-01). */
export function myDocuments(db: Db, user: Pick<User, "job_title">): MyDocument[] {
  return db.prepare(
    `SELECT d.code, d.title, d.type, d.department, i.id AS issue_id, i.issue_no, i.effective_date FROM matrix m
     JOIN documents d ON d.id = m.document_id JOIN issues i ON i.document_id = d.id AND i.status = 'effective'
     WHERE m.job_title = ? AND d.cancelled = 0 ORDER BY d.code`,
  ).all(user.job_title) as MyDocument[];
}

/** DC-10: a search across every Effective document, by code or title. */
export function searchEffective(db: Db, text: string, limit = 100): MyDocument[] {
  const q = `%${text.trim()}%`;
  return db.prepare(
    `SELECT d.code, d.title, d.type, d.department, i.id AS issue_id, i.issue_no, i.effective_date FROM documents d
     JOIN issues i ON i.document_id = d.id AND i.status = 'effective'
     WHERE d.cancelled = 0 AND (d.code LIKE ? OR d.title LIKE ?) ORDER BY d.code LIMIT ?`,
  ).all(q, q, limit) as MyDocument[];
}
