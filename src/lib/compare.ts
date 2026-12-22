import { AegisError } from "./audit.ts";
import { canSeeIssue, getDocument, isReviewerOf, issuesOf, pad, type DocumentRow, type IssueRow } from "./documents.ts";
import { readFile, sha256 } from "./files.ts";
import { wordAsText } from "./sop-import.ts";
import { pdfWords } from "./sop-reader.ts";
import { draftSource } from "./pack.ts";
import { reviewedTogether, type Reviewed } from "./review-round.ts";
import { headingNo } from "./rich.ts";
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

/**
 * One paragraph of an issue; a heading is a section's name. `no` is the number of the line: it is shown, never compared,
 * because a step put in moves the number of every step under it, and none of those lines changed (DC-37).
 */
export type Para = { text: string; heading: boolean; no?: string };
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
  for (const a of t.appendices) {
    if (a.title) out.push({ text: a.title, heading: true });
    lines(a.text);
  }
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

// ── The comparison ──

type Op<T> = { op: "same" | "del" | "ins"; a?: T; b?: T };

/** The shortest edit from a to b (Myers, 1986): what stays, what goes and what comes, in order. */
export function diff<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean = (x, y) => x === y): Op<T>[] {
  const n = a.length, m = b.length, max = n + m;
  const v = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];
  let found = false;
  for (let d = 0; d <= max && !found; d += 1) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1)) ? v.get(k + 1)! : v.get(k - 1)! + 1;
      let y = x - k;
      while (x < n && y < m && eq(a[x], b[y])) (x += 1, y += 1);
      v.set(k, x);
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  // Walk back from the end through the saved fronts.
  const ops: Op<T>[] = [];
  let x = n, y = m;
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const front = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && (front.get(k - 1) ?? -1) < (front.get(k + 1) ?? -1)) ? k + 1 : k - 1;
    const prevX = front.get(prevK) ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) ops.push({ op: "same", a: a[(x -= 1)], b: b[(y -= 1)] });
    if (d > 0) {
      if (x === prevX) ops.push({ op: "ins", b: b[(y -= 1)] });
      else ops.push({ op: "del", a: a[(x -= 1)] });
    }
  }
  return ops.reverse();
}

/** A piece of a changed paragraph: words kept, taken out or put in. */
export type Piece = { kind: "same" | "del" | "ins"; text: string };
/** One row of the comparison. A changed paragraph carries its words; an added or removed one only its text. */
export type Row =
  | { kind: "same"; para: Para }
  | { kind: "added"; para: Para }
  | { kind: "removed"; para: Para }
  | { kind: "changed"; from: Para; to: Para; pieces: Piece[] };

const words = (s: string) => s.split(/(\s+)/).filter(Boolean);

/** The words of two versions of one paragraph, joined where they agree. */
export function wordPieces(from: string, to: string): Piece[] {
  const out: Piece[] = [];
  for (const o of diff(words(from), words(to))) {
    const kind = o.op, text = (o.op === "ins" ? o.b : o.a)!;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  }
  return out;
}

/** How alike two paragraphs are, 0 to 1, by the words they share. */
function likeness(a: string, b: string): number {
  const x = words(a).filter((w) => w.trim()), y = words(b).filter((w) => w.trim());
  if (!x.length || !y.length) return 0;
  const same = diff(x, y).filter((o) => o.op === "same").length;
  return (2 * same) / (x.length + y.length);
}

/** Paragraph by paragraph; a paragraph taken out where a like one comes in is shown as changed, word by word. */
export function compareParas(a: Para[], b: Para[]): Row[] {
  const ops = diff(a, b, (x, y) => x.text === y.text && x.heading === y.heading);
  const rows: Row[] = [];
  for (let i = 0; i < ops.length; ) {
    if (ops[i].op === "same") {
      rows.push({ kind: "same", para: ops[i].b! });
      i += 1;
      continue;
    }
    const dels: Para[] = [], ins: Para[] = [];
    while (i < ops.length && ops[i].op !== "same") (ops[i].op === "del" ? dels.push(ops[i].a!) : ins.push(ops[i].b!), (i += 1));
    // Paired in order while they are alike; the rest is removed or added.
    let j = 0;
    for (; j < Math.min(dels.length, ins.length); j += 1) {
      if (dels[j].heading !== ins[j].heading || likeness(dels[j].text, ins[j].text) < 0.4) break;
      rows.push({ kind: "changed", from: dels[j], to: ins[j], pieces: wordPieces(dels[j].text, ins[j].text) });
    }
    for (const p of dels.slice(j)) rows.push({ kind: "removed", para: p });
    for (const p of ins.slice(j)) rows.push({ kind: "added", para: p });
  }
  return rows;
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
    changed: rows.filter((r) => r.kind === "changed" && !r.to.heading).length,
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
