import { AegisError } from "./audit.ts";
import { canSeeIssue, getDocument, isReviewerOf, issuesOf, pad, type DocumentRow, type IssueRow } from "./documents.ts";
import { readFile, sha256 } from "./files.ts";
import { wordAsText } from "./sop-import.ts";
import { pdfWords } from "./sop-reader.ts";
import { draftSource } from "./pack.ts";
import { compareParas, saidOnce, type Para, type Row } from "./lines.ts";
import { reviewedTogether, type Reviewed } from "./review-round.ts";
import { headingNo, partNo } from "./rich.ts";
import { NUMBERED } from "./sop-format.ts";
import { approvedPaperText, latestSopText, storedText, type SopText } from "./sop-text.ts";
import type { Db } from "./store/db.ts";
import type { User } from "./users.ts";

/**
 * DC-28: two issues of one document compared, so a reviewer, an approver or a reader sees what changed, word by word
 * (from the comparison with AmpleLogic's document product, 20 December 2026). Each issue is read from the best text it
 * has: the text written in AEGIS (for an approved issue, the very text its signed paper was made from), else its Word
 * file, else the words of its PDF. A scan has no words to compare, and says so. Nothing is changed or kept.
 */

export type TextFrom = "written" | "word" | "pdf";
export const FROM_LABEL: Record<TextFrom, string> = {
  written: "the text written in AEGIS",
  word: "its Word file",
  pdf: "the words of its PDF",
};

/** `layout` is the fingerprint of how the text is laid out, for a text written on its pages. */
export type IssueText = { from: TextFrom; paras: Para[]; layout?: string } | { from: null; why: string };

/** The sections of a text written in AEGIS, in the order its paper prints them, as paragraphs. */
export function writtenParas(t: SopText): Para[] {
  const out: Para[] = [];
  const head = (name: string) => out.push({ text: name, heading: true });
  const lines = (s: string) => {
    for (const l of s.split("\n").map((x) => x.trim()).filter(Boolean)) {
      const no = NUMBERED.exec(l)?.[1], text = no ? l.replace(NUMBERED, "") : l;
      out.push({ text: text || l, heading: false, ...(no && text ? { no } : {}) });
    }
  };
  if (t.purpose) (head("Purpose"), lines(t.purpose));
  if (t.scope) (head("Scope"), lines(t.scope));
  if (t.abbreviations.length) (head("Abbreviations"), t.abbreviations.forEach((p) => lines(`${p.term}: ${p.meaning}`)));
  if (t.definitions.length) (head("Definitions"), t.definitions.forEach((p) => lines(`${p.term}: ${p.meaning}`)));
  if (t.responsibilities.length) (head("Responsibilities"), t.responsibilities.forEach((r) => lines(`${r.role}: ${r.duties}`)));
  if (t.procedure.length) {
    head("Procedure");
    t.procedure.forEach((s, i) => {
      if (s.heading) out.push({ text: s.heading, heading: true, no: headingNo(t, i) });
      lines(s.text);
    });
  }
  if (t.references.length) (head("References"), t.references.forEach(lines));
  t.appendices.forEach((a, i) => {
    const no = partNo(t, i);
    if (a.title) out.push({ text: a.title, heading: true, ...(no ? { no } : {}) });
    lines(a.text);
  });
  return out;
}

const plainParas = (s: string): Para[] => s.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).map((text) => ({ text, heading: false }));

/** The words of one issue, from the best text it has. */
export async function issueText(db: Db, dir: string, issue: IssueRow): Promise<IssueText> {
  const written = issue.status === "draft" || issue.status === "in_review" ? latestSopText(db, issue.id) : (approvedPaperText(db, issue) ?? latestSopText(db, issue.id));
  if (written) return { from: "written", paras: writtenParas(written.text), ...(written.text.rich ? { layout: sha256(new TextEncoder().encode(JSON.stringify(written.text.rich))) } : {}) };
  if (issue.word_sha256) {
    try {
      return { from: "word", paras: plainParas(wordAsText(readFile(dir, issue.word_sha256))) };
    } catch {
      // A Word file AEGIS cannot read falls through to the PDF.
    }
  }
  const pdf = issue.effective_sha256 ?? issue.file_sha256;
  if (pdf) {
    const words = (await pdfWords(readFile(dir, pdf))).trim();
    if ((words.match(/[\p{L}\p{N}]/gu) ?? []).length >= 40) return { from: "pdf", paras: plainParas(words) };
    return { from: null, why: `Issue ${pad(issue.issue_no, 2)} is a scan, with no words to compare.` };
  }
  return { from: null, why: `Issue ${pad(issue.issue_no, 2)} has no text or file yet.` };
}

export type Comparison = {
  doc: DocumentRow;
  from: IssueRow;
  to: IssueRow;
  fromText: IssueText;
  toText: IssueText;
  rows: Row[];
  counts: { changed: number; added: number; removed: number };
  /** Every word is the same, and only how it is laid out changed: a column, bold words, the size of a picture. */
  laidOut: boolean;
};

/** The issues of a document this person may compare: those they may see, with a text or a file, newest first. */
export function comparable(db: Db, user: User, documentId: number): IssueRow[] {
  return issuesOf(db, documentId).filter((i) => i.status !== "cancelled" && canSeeIssue(user, i, isReviewerOf(db, user.id, i.id)));
}

/** DC-28: two issues of a document compared for this person, who must be allowed to see both (DC-09). */
export async function compareIssues(db: Db, dir: string, user: User, code: string, fromNo: number, toNo: number): Promise<Comparison> {
  const doc = getDocument(db, code);
  if (!doc) throw new AegisError("No document has that code.");
  const seen = comparable(db, user, doc.id);
  const from = seen.find((i) => i.issue_no === fromNo), to = seen.find((i) => i.issue_no === toNo);
  if (!from || !to) throw new AegisError("You may compare only issues you may read.");
  if (from.id === to.id) throw new AegisError("Choose two different issues to compare.");
  const [fromText, toText] = [await issueText(db, dir, from), await issueText(db, dir, to)];
  const rows = fromText.from && toText.from ? compareParas(fromText.paras, toText.paras) : [];
  const counts = {
    changed: saidOnce(rows).filter((r) => r.kind === "changed" && !r.to.heading).length,
    added: rows.filter((r) => r.kind === "added" && !r.para.heading).length,
    removed: rows.filter((r) => r.kind === "removed" && !r.para.heading).length,
  };
  const laidOut = !!fromText.from && !!toText.from && !!fromText.layout && !!toText.layout && fromText.layout !== toText.layout && rows.every((r) => r.kind === "same");
  return { doc, from, to, fromText, toText, rows, counts, laidOut };
}

/** What changed in one document since a reviewer answered: its rows, what else changed in it, or why the words cannot be compared. */
export type Since = { doc: DocumentRow; rows: Row[]; also: string[]; why: string | null };

/**
 * DC-31, DC-33: what changed in the documents reviewed together since this answer was given, for the reviewer who is asked
 * again. The audit trail says what stood when the answer was recorded, so nothing is guessed from a clock. A document
 * with no change is left out.
 */
export async function changedSince(db: Db, dir: string, issueId: number, answer: { reviewer_id: number; responded_at: string | null }): Promise<Since[]> {
  const items = reviewedTogether(db, issueId);
  const { seq } = (db.prepare("SELECT MAX(seq) AS seq FROM audit_events WHERE action = 'Review recorded' AND entity_ref = ? AND actor_id = ? AND at = ?").get(items[0].doc.code, answer.reviewer_id, answer.responded_at) ?? {}) as { seq: number | null };
  if (!seq) return [];
  const out: Since[] = [];
  for (const p of items) {
    const then = readThen(db, p, seq);
    const now = draftSource(db, p.issue) === "text" ? { text: latestSopText(db, p.issue.id)!.sha256 } : { file: p.issue.file_sha256 };
    const also = wordingSince(db, p, seq);
    if (!then) {
      out.push({ doc: p.doc, rows: [], also: ["It is new: it was not there when you answered."], why: null });
      continue;
    }
    if (("text" in then && "text" in now && then.text === now.text) || ("file" in then && "file" in now && then.file === now.file)) {
      if (also.length) out.push({ doc: p.doc, rows: [], also, why: null });
      continue;
    }
    const [a, b] = [await parasOf(db, dir, p.issue, then), await parasOf(db, dir, p.issue, now)];
    const all = a && b ? compareParas(a, b) : [];
    if (all.length && "text" in then && "text" in now && all.every((r) => r.kind === "same")) also.push("Every word is the same. How it is laid out changed: a table, bold words or the size of a picture.");
    out.push({ doc: p.doc, rows: all.filter((r) => r.kind !== "same" || r.para.heading), also, why: a && b ? null : "Its PDF was replaced, and a PDF with no words in it cannot be compared. Read it again." });
  }
  return out;
}

type Read = { text: string } | { file: string | null };

/** What a document said at this point of the audit trail: the text it was printed from, or its uploaded PDF. */
function readThen(db: Db, { doc, issue }: Reviewed, seq: number): Read | null {
  const last = (action: string) => {
    const row = db.prepare("SELECT seq, after_json FROM audit_events WHERE action = ? AND entity_ref = ? AND seq < ? ORDER BY seq DESC LIMIT 1").get(action, doc.code, seq) as { seq: number; after_json: string } | undefined;
    return row ? { seq: row.seq, ...(JSON.parse(row.after_json) as { text?: string; file?: string }) } : null;
  };
  const file = last("Draft file attached");
  if (!file) return null;
  const made = last("SOP paper made");
  return made?.file === file.file && made?.text && db.prepare("SELECT 1 FROM sop_texts WHERE issue_id = ? AND content_sha256 = ?").get(issue.id, made.text) ? { text: made.text } : { file: file.file ?? null };
}

function wordingSince(db: Db, { doc, issue }: Reviewed, seq: number): string[] {
  const first = (action: string) => {
    const row = db.prepare("SELECT before_json FROM audit_events WHERE action = ? AND entity_ref = ? AND seq > ? ORDER BY seq LIMIT 1").get(action, doc.code, seq) as { before_json: string } | undefined;
    return row ? (JSON.parse(row.before_json) as { title?: string; changeSummary?: string }) : {};
  };
  const { title } = first("Title corrected"), { changeSummary } = first("Change summary corrected");
  return [
    ...(title && title !== doc.title ? [`Its title was \u201c${title}\u201d. It is \u201c${doc.title}\u201d now.`] : []),
    ...(changeSummary && changeSummary !== issue.change_summary ? [`Its line in the change history was \u201c${changeSummary}\u201d. It is \u201c${issue.change_summary}\u201d now.`] : []),
  ];
}

async function parasOf(db: Db, dir: string, issue: IssueRow, read: Read): Promise<Para[] | null> {
  if ("text" in read) {
    const row = db.prepare("SELECT content FROM sop_texts WHERE issue_id = ? AND content_sha256 = ? LIMIT 1").get(issue.id, read.text) as { content: string };
    return writtenParas(storedText(row.content));
  }
  if (!read.file) return null;
  const words = (await pdfWords(readFile(dir, read.file))).trim();
  return (words.match(/[\p{L}\p{N}]/gu) ?? []).length >= 40 ? plainParas(words) : null;
}
