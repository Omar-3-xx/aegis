import { AegisError, audit, SYSTEM, type Actor } from "./audit.ts";
import {
  attachDraftFile, codeWithVersion, formsOf, getDocumentById, getIssue, issuesOf, latestRound, pad, STATUS_LABELS,
  type DocumentRow, type IssueRow, type IssueStatus,
} from "./documents.ts";
import { filesDir, readFile, sha256, storeFile } from "./files.ts";
import { changing, says } from "./review-round.ts";
import { asRich, docOf, EMPTY_SOP_TEXT, plainOf, picturesIn, readRich, RichError, toFinish, type Rich, type RichKind } from "./rich.ts";
import { departments } from "./settings.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, nowIso, showDate } from "./time.ts";
import { actorOf, can, getUser, listUsers, ROLE_LABELS, type User } from "./users.ts";

/**
 * DC-19: an SOP is written in AEGIS. The author fills in the sections of the approved SOP template (QAS001,
 * Appendix II); AEGIS fills in everything it already knows (the code, the issue, the department, who prepares,
 * reviews and approves it, the forms and the change history) and lays it out as the controlled paper. The paper is
 * printed to the PDF that is reviewed, signed in wet ink and read. The only thing written by hand is the signature.
 *
 * Every save is kept (sop_texts is append-only) and recorded in the audit trail with the text's fingerprint; the
 * PDF made from it records the same fingerprint, so a signed paper traces back to the exact text it came from.
 *
 * DC-25: a form of an SOP is written in AEGIS the same way (Quality, 19 December 2026), instead of being scanned and
 * uploaded. Its parts (each a heading and its lines, tables and blanks to fill in) are `appendices`; the rest stays empty.
 * Its paper is the form itself. Since DC-43 it is written on the same pages as an SOP; one saved in the boxes of before has how
 * it is filled in as `purpose`.
 */
export type Pair = { term: string; meaning: string };
export type Duty = { role: string; duties: string };
export type Step = { heading: string; text: string };
export type Appendix = { title: string; text: string };

export type SopText = {
  purpose: string;
  scope: string;
  definitions: Pair[];
  abbreviations: Pair[];
  responsibilities: Duty[];
  procedure: Step[];
  references: string[];
  appendices: Appendix[];
  /**
   * DC-36: the text as it is written on its pages, when it was. The eight parts above are then AEGIS's own reading of it,
   * made with it and kept with it, so the search, the checks and the comparison read the same words as the paper.
   */
  rich?: Rich;
};

/**
 * The sections of the template, in the order the paper prints them (QAS001, Appendix II; Abbreviations before
 * Definitions, and the change history at the end, Quality, 19 December 2026). AEGIS fills in Forms and Change history.
 */
export { EMPTY_SOP_TEXT, SOP_SECTIONS } from "./rich.ts";

const MAX_FIELD = 20_000;
const MAX_ROWS = 200;
const MAX_TOTAL = 400_000;

function clean(value: unknown, field: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new AegisError(`${field} must be text.`);
  // Line ends become \n; control characters other than the line end and the tab are dropped.
  const text = value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/[ \t]+$/gm, "").trim();
  if (text.length > MAX_FIELD) throw new AegisError(`${field} is longer than ${MAX_FIELD.toLocaleString("en")} characters.`);
  return text;
}

function rows<T>(value: unknown, field: string, map: (row: Record<string, unknown>, i: number) => T, keep: (row: T) => boolean): T[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new AegisError(`${field} must be a list.`);
  if (value.length > MAX_ROWS) throw new AegisError(`${field} has more than ${MAX_ROWS} rows.`);
  return value.map((row, i) => map((row && typeof row === "object" ? row : {}) as Record<string, unknown>, i)).filter(keep);
}

/** Checks and tidies what the screen sends. Empty rows are dropped; nothing else is changed. */
export function normaliseSopText(input: unknown): SopText {
  const v = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (v.rich) return onPages(v.rich);
  const pair = (name: string) => (r: Record<string, unknown>, i: number): Pair => ({ term: clean(r.term, `${name}, row ${i + 1}`), meaning: clean(r.meaning, `${name}, row ${i + 1}`) });
  const text: SopText = {
    purpose: clean(v.purpose, "Purpose"),
    scope: clean(v.scope, "Scope"),
    definitions: rows(v.definitions, "Definitions", pair("Definitions"), (r) => !!(r.term || r.meaning)),
    abbreviations: rows(v.abbreviations, "Abbreviations", pair("Abbreviations"), (r) => !!(r.term || r.meaning)),
    responsibilities: rows(v.responsibilities, "Responsibilities", (r, i) => ({ role: clean(r.role, `Responsibilities, row ${i + 1}`), duties: clean(r.duties, `Responsibilities, row ${i + 1}`) }), (r) => !!(r.role || r.duties)),
    procedure: rows(v.procedure, "Procedure", (r, i) => ({ heading: clean(r.heading, `Procedure, step ${i + 1}`), text: clean(r.text, `Procedure, step ${i + 1}`) }), (r) => !!(r.heading || r.text)),
    references: [],
    appendices: rows(v.appendices, "Appendices", (r, i) => ({ title: clean(r.title, `Appendices, row ${i + 1}`), text: clean(r.text, `Appendices, row ${i + 1}`) }), (r) => !!(r.title || r.text)),
  };
  // References arrive as plain strings (the stored text) or as { text } rows (the screen).
  if (v.references !== undefined && v.references !== null) {
    if (!Array.isArray(v.references)) throw new AegisError("References must be a list.");
    if (v.references.length > MAX_ROWS) throw new AegisError(`References has more than ${MAX_ROWS} rows.`);
    text.references = (v.references as unknown[])
      .map((r, i) => clean(typeof r === "string" ? r : r && typeof r === "object" ? (r as { text?: unknown }).text : "", `References, row ${i + 1}`))
      .filter(Boolean);
  }
  if (JSON.stringify(text).length > MAX_TOTAL) throw new AegisError("The SOP is too long to keep as one text. Move long material into an appendix form.");
  return text;
}

/** DC-36: a text written on its pages, checked against the shape of its template; its plain parts are read from it here. */
function onPages(rich: unknown): SopText {
  const said = (rich as Rich).attrs?.kind, kind: RichKind = said === "Document" || said === "Form" ? said : "SOP";
  try {
    const doc = readRich(rich, kind);
    return { ...plainOf(doc), rich: asRich(doc) };
  } catch (error) {
    if (error instanceof RichError) throw new AegisError(error.message);
    throw error;
  }
}

/** A text as the store holds it. One written on its pages is given back exactly as it was kept, never read again. */
export function storedText(content: string): SopText {
  const { pages, ...v } = JSON.parse(content) as SopText & { pages?: Rich };
  return pages ? { ...v, rich: pages } : v.rich ? v : normaliseSopText(v);
}
/**
 * The other way: a text as the store keeps it. The pages of a form stand under a name of their own, because a release before
 * DC-43 does not know them: after going back to one, it opens the form by its plain parts, with every word.
 */
const toStore = ({ rich, ...text }: SopText): string => JSON.stringify(rich?.attrs?.kind === "Form" ? { ...text, pages: rich } : rich ? { ...text, rich } : text);

/**
 * What AEGIS writes: an SOP in Quality's template, a form of an SOP (DC-25), and since DC-27 any other document (a
 * policy, a manual, a report or an appendix) as its own sections, in its own words and order. Each may still be
 * attached as a PDF instead.
 */
export type WrittenKind = "SOP" | "Form" | "Document";
const WRITTEN = new Set(["SOP", "Form", "Policy", "Manual", "Report", "Appendix"]);
export const isWritten = (type: string): boolean => WRITTEN.has(type);
export const writtenKind = (type: string): WrittenKind => (type === "SOP" ? "SOP" : type === "Form" ? "Form" : "Document");
/** The document's name in a sentence: "SOP", "form", "policy", "manual", "report", "appendix". */
export const typeWord = (type: string): string => (type === "SOP" ? "SOP" : type.toLowerCase());

/** What still has to be written before the paper can be printed for review. */
export function missingParts(text: SopText, kind: WrittenKind = "SOP"): string[] {
  const doc = docOf(text);
  if (doc) return [...new Set(toFinish(doc).filter((x) => x.blocks).map((x) => x.what))];
  if (kind === "Document") {
    if (!text.procedure.length) return ["its sections"];
    const missing = text.procedure.some((s) => !s.heading || !s.text) ? ["a section's heading or its text"] : [];
    if (text.appendices.some((a) => !a.title || !a.text)) missing.push("an appendix title or its text");
    return missing;
  }
  if (kind === "Form") {
    if (!text.appendices.length) return ["the form itself"];
    return text.appendices.some((a) => !a.title || !a.text) ? ["a part's heading or its lines in the form"] : [];
  }
  const missing: string[] = [];
  if (!text.purpose) missing.push("Purpose");
  if (!text.scope) missing.push("Scope");
  if (!text.responsibilities.length) missing.push("Responsibilities");
  else if (text.responsibilities.some((r) => !r.role || !r.duties)) missing.push("a role or its duties in Responsibilities");
  if (!text.procedure.length) missing.push("Procedure");
  else if (text.procedure.some((s) => !s.heading || !s.text)) missing.push("a step heading or its text in Procedure");
  if (text.definitions.some((d) => !d.term || !d.meaning)) missing.push("a term or its meaning in Definitions");
  if (text.abbreviations.some((d) => !d.term || !d.meaning)) missing.push("an abbreviation or its meaning in Abbreviations");
  if (text.appendices.some((a) => !a.title || !a.text)) missing.push("an appendix title or its text");
  return missing;
}

/** The fingerprint of a text: the same text always gives the same fingerprint. */
export function sopTextHash(text: SopText): string {
  return sha256(new TextEncoder().encode(JSON.stringify(text)));
}

export type SavedSopText = { id: number; issue_id: number; text: SopText; sha256: string; saved_by: string; saved_at: string };

export function latestSopText(db: Db, issueId: number): SavedSopText | null {
  const row = db.prepare(
    `SELECT s.id, s.issue_id, s.content, s.content_sha256, s.saved_at, u.name AS saved_by FROM sop_texts s JOIN users u ON u.id = s.saved_by
     WHERE s.issue_id = ? ORDER BY s.id DESC LIMIT 1`,
  ).get(issueId) as { id: number; issue_id: number; content: string; content_sha256: string; saved_at: string; saved_by: string } | undefined;
  if (!row) return null;
  return { id: row.id, issue_id: row.issue_id, text: storedText(row.content), sha256: row.content_sha256, saved_by: row.saved_by, saved_at: row.saved_at };
}

export function sopTextVersions(db: Db, issueId: number): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM sop_texts WHERE issue_id = ?").get(issueId) as { n: number }).n;
}

export type TextVersion = { no: number; sha256: string; saved_by: string; saved_at: string };
/** Every saved version of an issue's text, the first one first. */
export function textVersions(db: Db, issueId: number): TextVersion[] {
  const rows = db.prepare(
    "SELECT s.content_sha256 AS sha256, s.saved_at, u.name AS saved_by FROM sop_texts s JOIN users u ON u.id = s.saved_by WHERE s.issue_id = ? ORDER BY s.id",
  ).all(issueId) as Omit<TextVersion, "no">[];
  return rows.map((r, i) => ({ no: i + 1, ...r }));
}
export function textVersion(db: Db, issueId: number, no: number): SopText | null {
  const row = db.prepare("SELECT content FROM sop_texts WHERE issue_id = ? ORDER BY id LIMIT 1 OFFSET ?").get(issueId, Math.max(0, no - 1)) as { content: string } | undefined;
  return row ? storedText(row.content) : null;
}

/**
 * The text an issue starts from: its own latest save, else the text of the issue before it (a revision starts from
 * the current SOP), else the empty template.
 */
export function startingText(db: Db, issue: IssueRow): { text: SopText; from: "saved" | "previous" | "template" } {
  const own = latestSopText(db, issue.id);
  if (own) return { text: own.text, from: "saved" };
  const before = issuesOf(db, issue.document_id).filter((i) => i.issue_no < issue.issue_no && i.status !== "cancelled");
  for (const b of before) {
    const prev = latestSopText(db, b.id);
    if (prev) return { text: prev.text, from: "previous" };
  }
  return { text: structuredClone(EMPTY_SOP_TEXT), from: "template" };
}

export function needWritable(db: Db, user: User, issueId: number): { issue: IssueRow; doc: DocumentRow } {
  const issue = getIssue(db, issueId);
  if (!issue) throw new AegisError("Unknown issue.");
  const doc = getDocumentById(db, issue.document_id)!;
  if (!isWritten(doc.type)) throw new AegisError("This kind of document is attached as a PDF.");
  if (!(can(user, "manageDocuments") || user.id === issue.author_id)) throw new AegisError(`Only Document Control or the author can write this ${typeWord(doc.type)}.`);
  if (issue.status !== "draft" && issue.status !== "in_review") throw new AegisError("An approved issue is locked. Any correction needs a new issue.");
  return { issue, doc };
}

/** May this person write this issue's text? The same test the save runs, for the screens. */
export function canWriteSop(db: Db, user: User, issueId: number): boolean {
  try {
    needWritable(db, user, issueId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where a text came from, named in the record of the save that keeps it: the file it was read from (`with` says Claude
 * placed it in the template, DC-26, else AEGIS read it itself), or an earlier version brought back (DC-36).
 */
export type FileSource = { file: string; sha256: string; with?: "Claude" };
export type TextSource = FileSource | { version: number };

/**
 * Saves the SOP's (or the form's) text as a new version. Saving the same text again records nothing. A text read
 * from a Word file names the file and its fingerprint in the record of its save.
 */
export function saveSopText(db: Db, user: User, issueId: number, input: unknown, source?: TextSource): { saved: boolean; sha256: string; missing: string[] } {
  const { issue, doc } = needWritable(db, user, issueId);
  const text = normaliseSopText(input);
  const rich = docOf(text);
  if (rich) {
    if (rich.attrs.kind !== writtenKind(doc.type)) throw new AegisError(`This text is not a text of ${doc.code}. Load the page again.`);
    const known = picturesOf(db, doc.id);
    if (picturesIn(rich).some((sha) => !known.has(sha))) throw new AegisError("A picture in the text did not reach AEGIS. Take it out and put it in again.");
  }
  const hash = sopTextHash(text);
  const latest = latestSopText(db, issueId);
  const missing = missingParts(text, writtenKind(doc.type));
  if (latest?.sha256 === hash) return { saved: false, sha256: hash, missing };
  const back = source && "version" in source ? textVersions(db, issueId).find((v) => v.no === source.version) : undefined;
  const from = source && "file" in source && /^[0-9a-f]{64}$/.test(source.sha256) ? { file: String(source.file).slice(0, 200), sha256: source.sha256, ...(source.with === "Claude" ? { with: "Claude" as const } : {}) } : null;
  const at = nowIso();
  // DC-31: a text changed under review ends the answers given on the one before it.
  changing(db, actorOf(user), issueId, "Its text was changed", () => {
    db.prepare("INSERT INTO sop_texts (issue_id, content, content_sha256, saved_by, saved_at) VALUES (?, ?, ?, ?, ?)").run(issueId, toStore(text), hash, user.id, at);
    audit(db, actorOf(user), {
      action: "SOP text saved", entity: "document", ref: doc.code,
      summary: `Text of ${doc.code} issue ${pad(issue.issue_no, 2)} saved (version ${sopTextVersions(db, issueId)}, ${STATUS_LABELS[issue.status]})${from ? (from.with ? `, read from the file ${from.file} and placed in the template by Claude, then checked by its author` : `, read from the Word file ${from.file}`) : back ? `, brought back from version ${back.no}, saved ${showDate(cairoDay(back.saved_at))} by ${back.saved_by}` : ""}.`,
      before: latest ? { text: latest.sha256 } : null,
      after: { text: hash, ...(doc.type === "Form" ? { formParts: text.appendices.length } : writtenKind(doc.type) === "Document" ? { sections: text.procedure.length } : { procedureSteps: text.procedure.length }), stillToWrite: missing, ...(from ? { readFromWord: from } : {}), ...(back ? { broughtBack: { version: back.no, text: back.sha256 } } : {}) },
    }, at);
  });
  return { saved: true, sha256: hash, missing };
}

/** Turns a text into its paper's HTML. `picture` gives the bytes of a picture of the text as a data address. */
export type MakePaper = (facts: SopFacts, text: SopText, savedAt: string, picture: (sha: string) => string) => string;

/** The pictures kept for one document, each by its fingerprint (DC-36). */
export const picturesOf = (db: Db, documentId: number): Map<string, string> =>
  new Map((db.prepare("SELECT sha256, mime FROM sop_pictures WHERE document_id = ?").all(documentId) as { sha256: string; mime: string }[]).map((p) => [p.sha256, p.mime]));

/** A picture's bytes for the paper of its document, checked against its fingerprint. One that cannot be read stops the paper. */
export function pictureReader(db: Db, documentId: number, dataDir: string): (sha: string) => string {
  const known = picturesOf(db, documentId);
  return (sha) => {
    const mime = known.get(sha);
    if (!mime) throw new AegisError("A picture of this text is not in AEGIS, so its paper cannot be made.");
    return `data:${mime};base64,${Buffer.from(readFile(filesDir(dataDir), sha)).toString("base64")}`;
  };
}

export type Signatory = { step: "Prepared by" | "Reviewed by" | "Approved by"; name: string; title: string };

/** Everything the paper prints that AEGIS already knows. Names are read from the accounts, never typed. */
export type SopFacts = {
  /** An SOP, or a form of an SOP (DC-25): the paper is laid out for what it is. */
  kind: WrittenKind;
  /** The document's own type (SOP, Form, Policy, Manual, Report, Appendix), printed on its paper. */
  type: string;
  /** The SOP a form belongs to. */
  parent: { code: string; title: string; type: string } | null;
  code: string;
  title: string;
  issueNo: string;
  status: IssueStatus;
  statusLabel: string;
  /** Which paper this is: the draft that is reviewed and signed, or the Effective copy made from the approved text. */
  copy: "draft" | "effective";
  department: string;
  processOwner: string;
  author: { name: string; title: string };
  signatories: Signatory[];
  approverShort: string;
  forms: { code: string; title: string }[];
  history: { issue: string; date: string; change: string }[];
  issueDate: string;
  effective: string;
  nextReview: string;
  printedOn: string;
};

/**
 * The forms an SOP names on its paper, each by its code, version and title. The signature on the SOP covers them, so a form
 * going with it is named in the version that goes with it, never in the one still in use (DC-21, DC-31).
 */
export function formsListed(db: Db, { doc, issue }: { doc: DocumentRow; issue: IssueRow }): { code: string; title: string }[] {
  const onItsWay = (s: IssueStatus) => s === "draft" || s === "in_review" || s === "approved";
  return formsOf(db, doc.id).filter((f) => !f.cancelled).map((f) => {
    const issues = issuesOf(db, f.id);
    const open = issues.find((i) => onItsWay(i.status));
    const together = open && onItsWay(issue.status) && (open.status === "draft" || open.status === issue.status) ? open : null;
    const named = together ?? issues.find((i) => i.status === "effective") ?? open;
    return { code: named ? codeWithVersion(f, named.issue_no) : f.code, title: f.title };
  });
}

/**
 * `forReviewBy` prints the paper as it stands once it is sent: in review, with the reviewers Document Control is
 * naming now, so the paper is made once, with their names already on it.
 */
export function sopFacts(db: Db, issueId: number, today = cairoDay(), forReviewBy?: number[]): SopFacts {
  const stored = getIssue(db, issueId);
  if (!stored) throw new AegisError("Unknown issue.");
  const issue: IssueRow = forReviewBy ? { ...stored, status: "in_review" } : stored;
  const doc = getDocumentById(db, issue.document_id)!;
  const author = getUser(db, issue.author_id)!;
  const department = departments(db).find((d) => d.code === doc.department)?.name ?? doc.department;
  const people = listUsers(db);
  const reviewerIds = forReviewBy ?? latestRound(db, issueId).map((r) => r.reviewer_id);
  const reviewers = reviewerIds.map((id) => people.find((p) => p.id === id)!).filter(Boolean);
  // The approver: the one who signed, once recorded; before that, the Quality Approver who can sign it, if there is
  // exactly one (never the author, never a System Administrator). With more than one, the line names the role.
  const signer = issue.approver_id ? people.find((p) => p.id === issue.approver_id) : null;
  const candidates = people.filter((p) => p.status === "active" && p.roles.includes("quality_approver") && !p.roles.includes("system_admin") && p.id !== issue.author_id);
  const approver = signer ?? (candidates.length === 1 ? candidates[0] : null);
  const signatories: Signatory[] = [
    { step: "Prepared by", name: author.name, title: author.job_title },
    ...(reviewers.length
      ? reviewers.map((r) => ({ step: "Reviewed by" as const, name: r.name, title: r.job_title }))
      : [{ step: "Reviewed by" as const, name: "", title: "Named by Document Control when sent for review" }]),
    approver ? { step: "Approved by", name: approver.name, title: approver.job_title || ROLE_LABELS.quality_approver } : { step: "Approved by", name: "", title: ROLE_LABELS.quality_approver },
  ];
  const forms = formsListed(db, { doc, issue });
  const history = issuesOf(db, doc.id)
    .filter((i) => i.status !== "cancelled" && i.issue_no <= issue.issue_no)
    .sort((a, b) => a.issue_no - b.issue_no)
    .map((i) => ({
      issue: pad(i.issue_no, 2),
      date: i.issue_date ? showDate(i.issue_date) : `${STATUS_LABELS[i.id === issue.id ? issue.status : i.status]}, ${showDate(cairoDay(i.created_at))}`,
      change: i.change_summary,
    }));
  const parent = doc.parent_id ? getDocumentById(db, doc.parent_id) : null;
  return {
    kind: writtenKind(doc.type),
    type: doc.type,
    parent: parent ? { code: parent.code, title: parent.title, type: parent.type } : null,
    code: codeWithVersion(doc, issue.issue_no),
    title: doc.title,
    issueNo: pad(issue.issue_no, 2),
    status: issue.status,
    statusLabel: issue.status === "draft" ? "Draft" : issue.status === "in_review" ? "Draft for review" : STATUS_LABELS[issue.status],
    copy: "draft",
    department,
    processOwner: doc.process_owner,
    author: { name: author.name, title: author.job_title },
    signatories,
    approverShort: approver?.name ?? ROLE_LABELS.quality_approver,
    forms,
    history,
    issueDate: issue.issue_date ? showDate(issue.issue_date) : "On approval",
    effective: issue.effective_date ? showDate(issue.effective_date) : "Set at approval",
    nextReview: issue.next_review_date ? showDate(issue.next_review_date) : "Set at approval",
    printedOn: showDate(today),
  };
}

/**
 * Makes the paper's PDF from the latest saved text and attaches it as the issue's draft file, the file that is
 * reviewed, signed and read. `print` turns the paper's HTML into PDF bytes (Chrome on the server; a stand-in in tests).
 */
export async function makeSopPdf(
  db: Db, user: User, issueId: number, dataDir: string, paper: MakePaper, print: (html: string) => Promise<Uint8Array>,
  forReviewBy?: number[],
): Promise<{ sha256: string; text: string }> {
  const { issue, doc } = needWritable(db, user, issueId);
  const saved = latestSopText(db, issueId);
  if (!saved) throw new AegisError(`Save the text of ${doc.code} first.`);
  const missing = missingParts(saved.text, writtenKind(doc.type));
  if (missing.length) throw new AegisError(`Before the paper of ${doc.code} is made, please write: ${missing.join("; ")}.`);
  const bytes = await print(paper(sopFacts(db, issueId, cairoDay(), forReviewBy), saved.text, saved.saved_at, pictureReader(db, doc.id, dataDir)));
  const hash = storeFile(db, filesDir(dataDir), `${doc.code} issue ${pad(issue.issue_no, 2)}.pdf`, "application/pdf", bytes);
  // The words, the title and the line in the change history this paper prints: read now, before it is attached.
  const printed = says(db, "text", saved.sha256, { doc, issue });
  attachDraftFile(db, user, issueId, hash, () => audit(db, actorOf(user), {
    action: "SOP paper made", entity: "document", ref: doc.code,
    summary: `The paper of ${doc.code} issue ${pad(issue.issue_no, 2)} was made from its saved text and attached as the draft PDF.`,
    after: { text: saved.sha256, file: hash, says: printed, reviewers: forReviewBy ?? latestRound(db, issueId).map((r) => r.reviewer_id) },
  }));
  return { sha256: hash, text: saved.sha256 };
}

/**
 * What AEGIS wrote down when it made this issue's file: the text it was made from and, since release 1.67.0, what the paper
 * says as a whole (`says`, whatIsRead in review-round.ts) and the reviewers it names. None for an uploaded draft.
 */
export type PaperRecord = { text: string; says?: string; reviewers?: number[] };

export function paperRecord(db: Db, issue: IssueRow): PaperRecord | null {
  if (!issue.file_sha256) return null;
  const doc = getDocumentById(db, issue.document_id);
  if (!doc || !isWritten(doc.type)) return null;
  const made = db.prepare(
    "SELECT after_json FROM audit_events WHERE action = 'SOP paper made' AND entity_ref = ? AND after_json IS NOT NULL ORDER BY seq DESC",
  ).all(doc.code) as { after_json: string }[];
  const record = made.map((r) => JSON.parse(r.after_json) as Partial<PaperRecord> & { file?: string }).find((a) => a.file === issue.file_sha256);
  return record?.text ? { text: record.text, says: record.says, reviewers: record.reviewers } : null;
}

/**
 * The saved text an approved issue's file was made from, when AEGIS made that file (the "SOP paper made" record
 * whose file is the issue's file). An uploaded draft has none: AEGIS cannot make a paper again from it.
 */
export function approvedPaperText(db: Db, issue: IssueRow): SavedSopText | null {
  const record = paperRecord(db, issue);
  if (!record) return null;
  const row = db.prepare(
    `SELECT s.id, s.issue_id, s.content, s.content_sha256, s.saved_at, u.name AS saved_by FROM sop_texts s JOIN users u ON u.id = s.saved_by
     WHERE s.issue_id = ? AND s.content_sha256 = ? ORDER BY s.id DESC LIMIT 1`,
  ).get(issue.id, record.text) as { id: number; issue_id: number; content: string; content_sha256: string; saved_at: string; saved_by: string } | undefined;
  if (!row) return null;
  return { id: row.id, issue_id: row.issue_id, text: storedText(row.content), sha256: row.content_sha256, saved_by: row.saved_by, saved_at: row.saved_at };
}

/** Can Document Control make this issue's Effective copy now? Approved or Effective, made in AEGIS, no copy yet. */
export function needsEffectiveCopy(db: Db, issue: IssueRow): boolean {
  return (issue.status === "approved" || issue.status === "effective") && !issue.effective_sha256 && !!approvedPaperText(db, issue);
}

/**
 * DC-19: the Effective copy. The paper that was reviewed and signed in ink is the draft, and it says so; once the
 * issue is approved it stays locked as it was signed. AEGIS then makes the paper again from the SAME approved text,
 * with the approval filled in (status Effective, issue and effective dates, next review, the approver's name), and
 * keeps it beside the draft as the copy people open. The draft, the signed scan and the text are never changed.
 */
export async function makeEffectiveCopy(
  db: Db, user: User, issueId: number, dataDir: string, paper: MakePaper, print: (html: string) => Promise<Uint8Array>,
): Promise<{ sha256: string }> {
  if (!can(user, "manageDocuments")) throw new AegisError("Only Document Control makes the Effective copy.");
  return copyFrom(db, actorOf(user), issueId, dataDir, paper, print);
}

/**
 * DC-19, DC-35: the Effective copies still to make, made by AEGIS in the night: of an issue that took effect after its
 * planned day, whose copy said the old one, and of one whose copy could not be made when it was approved.
 */
export async function makeMissingCopies(
  db: Db, dataDir: string, paper: MakePaper, print: (html: string) => Promise<Uint8Array>,
): Promise<number> {
  const rows = db.prepare("SELECT * FROM issues WHERE status = 'effective' AND effective_sha256 IS NULL ORDER BY id").all() as IssueRow[];
  const due = rows.filter((i) => needsEffectiveCopy(db, i));
  const failed: string[] = [];
  for (const i of due) {
    try {
      await copyFrom(db, SYSTEM, i.id, dataDir, paper, print);
    } catch (error) {
      // One paper that does not print never keeps the others from being made.
      failed.push(`${getDocumentById(db, i.document_id)!.code}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failed.length) throw new Error(`${due.length - failed.length} made; not made: ${failed.join("; ")}`);
  return due.length;
}

async function copyFrom(
  db: Db, by: Actor, issueId: number, dataDir: string, paper: MakePaper, print: (html: string) => Promise<Uint8Array>,
): Promise<{ sha256: string }> {
  const issue = getIssue(db, issueId);
  if (!issue) throw new AegisError("Unknown issue.");
  const doc = getDocumentById(db, issue.document_id)!;
  if (issue.status !== "approved" && issue.status !== "effective") throw new AegisError("The Effective copy is made only once the issue is approved.");
  if (issue.effective_sha256) throw new AegisError("This issue already has its Effective copy.");
  const source = approvedPaperText(db, issue);
  if (!source) throw new AegisError("This issue's approved file was not made in AEGIS from its text, so AEGIS cannot make it again. The approved file stays the copy people open.");
  const facts: SopFacts = { ...sopFacts(db, issueId), status: "effective", statusLabel: "Effective", copy: "effective" };
  const bytes = await print(paper(facts, source.text, source.saved_at, pictureReader(db, doc.id, dataDir)));
  const hash = storeFile(db, filesDir(dataDir), `${doc.code} issue ${pad(issue.issue_no, 2)} Effective copy.pdf`, "application/pdf", bytes);
  tx(db, () => {
    if (getIssue(db, issueId)!.effective_sha256) throw new AegisError("This issue already has its Effective copy.");
    db.prepare("UPDATE issues SET effective_sha256 = ? WHERE id = ?").run(hash, issueId);
    audit(db, by, {
      action: "Effective copy made", entity: "document", ref: doc.code,
      summary: `The Effective copy of ${doc.code} issue ${pad(issue.issue_no, 2)} was made from its approved text; it is the copy people open. The approved draft and the signed original are unchanged.`,
      after: { text: source.sha256, approvedFile: issue.file_sha256, file: hash },
    });
  });
  return { sha256: hash };
}
