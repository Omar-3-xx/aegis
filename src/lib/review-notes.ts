import { AegisError } from "./audit.ts";
import { answerBefore, isSettled, reviewedTogether, type Reviewed } from "./review-round.ts";
import { getDocumentById, getIssue, latestRound, openIssue, opensDocument, recordPrint, reviewsOf, type DocumentRow, type ReviewRow } from "./documents.ts";
import { follow, lineAt, linesIn, placeIn, wordsOf, type Line, type Span } from "./lines.ts";
import { draftSource } from "./pack.ts";
import { numbersOf, richSchema, type Numbers, type Rich } from "./rich.ts";
import { latestSopText, storedText, writtenKind } from "./sop-text.ts";
import { onItsPages } from "./sop-writing.ts";
import type { NoteAnswerKind } from "./store/note-schema.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso } from "./time.ts";
import { can, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * DC-40 to DC-43: comments on the line itself. A reviewer presses a line and writes beside it; nobody else sees the comment
 * until the review is sent, and from then on it stays as it was sent, with the words it was written on. The author answers
 * each one beside its line, and the document goes back only when every one is answered. The reviewer then reads each comment
 * with its answer and with what the line says now.
 */
export type NoteAnswer = { kind: NoteAnswerKind; words: string; by: string; at: string };
export type Note = {
  id: number; review_id: number; issue_id: number; round: number; reviewer_id: number; reviewer: string; sent_at: string | null;
  /** The saved text the line is in, and where in it. None for a comment on the document as a whole. */
  text_sha256: string | null; from_pos: number | null; to_pos: number | null;
  /** How the line is named, and the words the comment is on, as they were read. */
  place: string; said: string; comment: string; written_at: string; answer: NoteAnswer | null;
};
const MAX_COMMENT = 4000;
const MAX_NOTES = 300;

type Row = Omit<Note, "answer"> & { kind: NoteAnswerKind | null; words: string | null; answered_at: string | null; answered_by: string | null };
function read(db: Db, where: string, ...values: (number | string)[]): Note[] {
  const rows = db.prepare(
    `SELECT n.id, n.review_id, r.issue_id, r.round, r.reviewer_id, u.name AS reviewer, r.responded_at AS sent_at, n.text_sha256, n.from_pos, n.to_pos, n.place, n.said, n.comment, n.written_at,
       a.kind, a.words, a.answered_at, b.name AS answered_by
     FROM review_notes n JOIN reviews r ON r.id = n.review_id JOIN users u ON u.id = r.reviewer_id
     LEFT JOIN review_note_answers a ON a.note_id = n.id LEFT JOIN users b ON b.id = a.answered_by
     WHERE ${where} ORDER BY n.from_pos IS NOT NULL, n.from_pos, n.id`,
  ).all(...values) as Row[];
  return rows.map(({ kind, words, answered_at, answered_by, ...n }) => ({ ...n, answer: kind ? { kind, words: words!, by: answered_by!, at: answered_at! } : null }));
}

/** The comments of one review, in the order of the text; those on the whole document come first. */
export const notesOf = (db: Db, reviewId: number): Note[] => read(db, "n.review_id = ?", reviewId);
/** Every comment that was sent on an issue, by the review it belongs to. */
export function sentNotes(db: Db, issueId: number): Map<number, Note[]> {
  const out = new Map<number, Note[]>();
  for (const n of read(db, "r.issue_id = ? AND r.responded_at IS NOT NULL", issueId)) out.set(n.review_id, [...(out.get(n.review_id) ?? []), n]);
  return out;
}

// ── The text a comment stands on ──

/** The words of an issue as they are read under review: the last saved text on its pages, or null for an uploaded PDF. */
export function pagesOf(db: Db, item: Reviewed): { text: Rich; sha256: string; saved_at: string } | null {
  const saved = latestSopText(db, item.issue.id);
  return saved && draftSource(db, item.issue) === "text" ? { text: onItsPages(saved.text, writtenKind(item.doc.type), item.doc.title), sha256: saved.sha256, saved_at: saved.saved_at } : null;
}
type Read = { lines: Line[]; n: Numbers };
export function readLines(text: Rich): Read {
  const doc = richSchema.nodeFromJSON(text), n = numbersOf(doc);
  return { lines: linesIn(doc, n), n };
}
/** Every saved text the comments were written on, read once. */
function textsOf(db: Db, { doc, issue }: Reviewed): (sha: string) => Read | null {
  const known = new Map<string, Read | null>();
  return (sha) => {
    if (!known.has(sha)) {
      const row = db.prepare("SELECT content FROM sop_texts WHERE issue_id = ? AND content_sha256 = ? LIMIT 1").get(issue.id, sha) as { content: string } | undefined;
      known.set(sha, row ? readLines(onItsPages(storedText(row.content), writtenKind(doc.type), doc.title)) : null);
    }
    return known.get(sha)!;
  };
}

/**
 * Where each comment stands in this text: on its line when the line is still there, on its words when the line still has
 * them, and nowhere (null) when the line was taken out. The words written beside the comment are the witness: a place that
 * no longer says them is looked for again by the words.
 */
export function placeNotes(db: Db, item: Reviewed, notes: Note[], text: Rich): Map<number, Span | null> {
  const now = readLines(text), textOf = textsOf(db, item), out = new Map<number, Span | null>();
  for (const [sha, some] of Map.groupBy(notes.filter((n) => n.from_pos !== null), (n) => n.text_sha256!)) {
    const then = textOf(sha);
    const at = some.map((n): Span => ({ from: n.from_pos!, to: n.to_pos! }));
    const found = then ? follow(then.lines, now.lines, at) : [];
    some.forEach((n, i) => {
      const line = then && lineAt(then.lines, at[i].from, at[i].to);
      if (line && wordsOf(line, at[i], then.n) === n.said) return void out.set(n.id, found[i]);
      const same = now.lines.find((l) => l.text === n.said) ?? now.lines.find((l) => l.text.includes(n.said));
      out.set(n.id, same ? { from: same.from, to: same.to } : null);
    });
  }
  return out;
}

// ── The reviewer writes ──

/** This person's own review of the issue, while it waits for their answer. */
export const askedOf = (db: Db, issueId: number, userId: number): ReviewRow | null =>
  getIssue(db, issueId)?.status === "in_review" ? (latestRound(db, issueId).find((r) => r.reviewer_id === userId && !r.responded_at) ?? null) : null;

/** The comments this person has written on the documents reviewed together and has not sent yet. */
export function unsentNotes(db: Db, issueId: number, userId: number): Note[] {
  return reviewedTogether(db, issueId).flatMap((p) => {
    const own = askedOf(db, p.issue.id, userId);
    return own ? notesOf(db, own.id) : [];
  });
}

const words = (comment: unknown): string => {
  const text = typeof comment === "string" ? comment.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim() : "";
  if (text.length < 3) throw new AegisError("Write your comment first.");
  if (text.length > MAX_COMMENT) throw new AegisError(`A comment holds ${MAX_COMMENT.toLocaleString("en")} characters. Write the rest as a comment of its own.`);
  return text;
};

/** `text` is the fingerprint of what the reviewer has on the page. A line of a text that changed meanwhile takes no comment. */
export type NoteInput = { text?: unknown; from?: unknown; to?: unknown; comment?: unknown };

export function writeNote(db: Db, reviewer: User, issueId: number, input: NoteInput): Note {
  return tx(db, () => {
    const own = askedOf(db, issueId, reviewer.id);
    if (!own) throw new AegisError("You are not asked to review this now. Load the page again.");
    const comment = words(input.comment), at = nowIso();
    if (notesOf(db, own.id).length >= MAX_NOTES) throw new AegisError(`A review holds ${MAX_NOTES} comments. Send these first.`);
    const issue = getIssue(db, issueId)!, item = { issue, doc: getDocumentById(db, issue.document_id)! };
    const pages = pagesOf(db, item);
    let put: { from: number | null; to: number | null; place: string; said: string } = { from: null, to: null, place: "", said: "" };
    if (input.from !== undefined && input.from !== null) {
      if (!pages || pages.sha256 !== input.text) throw new AegisError(`${item.doc.code} was changed while you read it. Load the page again: your comment stays in this browser until you do.`);
      const { lines, n } = readLines(pages.text), found = Number.isInteger(input.from) && Number.isInteger(input.to) ? placeIn(lines, { from: input.from as number, to: input.to as number }) : null;
      if (!found) throw new AegisError("There is no line there. Press a line with words in it.");
      put = { from: found.from, to: found.to, place: found.line.place, said: wordsOf(found.line, found, n) };
    }
    const r = db.prepare("INSERT INTO review_notes (review_id, text_sha256, from_pos, to_pos, place, said, comment, written_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(own.id, put.from === null ? null : pages!.sha256, put.from, put.to, put.place, put.said, comment, at);
    return read(db, "n.id = ?", Number(r.lastInsertRowid))[0];
  });
}

function ownNote(db: Db, reviewer: User, noteId: number): Note {
  const note = read(db, "n.id = ?", noteId)[0];
  if (!note || note.reviewer_id !== reviewer.id) throw new AegisError("This comment is not here any more. Load the page again.");
  if (note.sent_at || askedOf(db, note.issue_id, reviewer.id)?.id !== note.review_id) throw new AegisError("This comment was sent, so it stays as it is.");
  return note;
}
export function changeNote(db: Db, reviewer: User, noteId: number, comment: unknown): Note {
  return tx(db, () => {
    const { id } = ownNote(db, reviewer, noteId);
    db.prepare("UPDATE review_notes SET comment = ?, written_at = ? WHERE id = ?").run(words(comment), nowIso(), id);
    return read(db, "n.id = ?", id)[0];
  });
}
/** A comment nobody else has seen is its writer's own: it goes with no trace. One that was sent never does. */
export function deleteNote(db: Db, reviewer: User, noteId: number): void {
  tx(db, () => void db.prepare("DELETE FROM review_notes WHERE id = ?").run(ownNote(db, reviewer, noteId).id));
}

// ── Asked, asked again, and sent ──

/**
 * Asks one person to review one issue. What they had written and not sent comes with them. What they had sent on an answer
 * that no longer counts is laid before them again, for them to send, change or delete on the document as it is now (DC-31).
 */
export function askReview(db: Db, issueId: number, round: number, reviewerId: number, at: string, due: string): number {
  const before = db.prepare("SELECT r.id, e.kind FROM reviews r LEFT JOIN review_ends e ON e.review_id = r.id WHERE r.issue_id = ? AND r.reviewer_id = ? ORDER BY r.id DESC LIMIT 1").get(issueId, reviewerId) as { id: number; kind: string | null } | undefined;
  const id = Number(db.prepare("INSERT INTO reviews (issue_id, round, reviewer_id, assigned_at, due_on) VALUES (?, ?, ?, ?, ?)").run(issueId, round, reviewerId, at, due).lastInsertRowid);
  db.prepare("UPDATE review_notes SET review_id = ? WHERE review_id IN (SELECT id FROM reviews WHERE issue_id = ? AND reviewer_id = ? AND responded_at IS NULL AND id <> ?)").run(id, issueId, reviewerId, id);
  if (before?.kind === "cancelled") {
    db.prepare("INSERT INTO review_notes (review_id, text_sha256, from_pos, to_pos, place, said, comment, written_at) SELECT ?, text_sha256, from_pos, to_pos, place, said, comment, written_at FROM review_notes WHERE review_id = ? ORDER BY id").run(id, before.id);
  }
  return id;
}

/** Just before a review is sent: a comment written on an earlier text is put on its line as the text says it now. One whose line is gone keeps the words it was on. */
export function putInPlace(db: Db, item: Reviewed, reviewId: number): Note[] {
  const pages = pagesOf(db, item), old = notesOf(db, reviewId).filter((n) => n.from_pos !== null && n.text_sha256 !== pages?.sha256);
  if (pages && old.length) {
    const at = placeNotes(db, item, old, pages.text), { lines, n } = readLines(pages.text);
    for (const note of old) {
      const now = at.get(note.id), line = now && lineAt(lines, now.from, now.to);
      if (now && line) db.prepare("UPDATE review_notes SET text_sha256 = ?, from_pos = ?, to_pos = ?, place = ?, said = ? WHERE id = ?").run(pages.sha256, now.from, now.to, line.place, wordsOf(line, now, n), note.id);
    }
  }
  return notesOf(db, reviewId);
}
/** A comment as the audit trail keeps it: where, on which words, and what was said. */
export const asRecord = (n: Note) => ({ ...(n.place ? { place: n.place, said: n.said } : { place: "the whole document" }), comment: n.comment });

// ── The author answers ──

/**
 * The comments of the last round that wait for the author, on one issue: not ended by a change (DC-31) and not settled (DC-33).
 * All of them were sent: a review nobody had answered ends when its document goes back, and its comments stay its writer's own.
 */
export function commentsOn(db: Db, issueId: number): Note[] {
  if (getIssue(db, issueId)?.status !== "draft" || isSettled(db, issueId)) return [];
  return latestRound(db, issueId).flatMap((r) => notesOf(db, r.id));
}
/** The same for the documents that travel together, with those nobody answered yet. */
export function commentsTogether(db: Db, issueId: number): { item: Reviewed; notes: Note[]; left: Note[] }[] {
  return reviewedTogether(db, issueId).map((item) => {
    const notes = commentsOn(db, item.issue.id);
    return { item, notes, left: notes.filter((n) => !n.answer) };
  });
}
/** The comments of the last round that were answered, each with its answer, as the audit trail keeps them (DC-41). */
export const answersOn = (db: Db, item: Reviewed) =>
  commentsOn(db, item.issue.id).flatMap((n) => (n.answer ? [{ document: item.doc.code, reviewer: n.reviewer, ...asRecord(n), answer: n.answer.kind, words: n.answer.words, by: n.answer.by }] : []));
/** What keeps the document from going back, in words; null when every comment is answered. */
export function leftToAnswer(db: Db, issueId: number): string | null {
  const left = commentsTogether(db, issueId).filter((x) => x.left.length);
  return left.length ? `Answer each comment on its line first: ${left.map((x) => `${countOf(x.left.length, "comment")} in ${x.item.doc.code}`).join(", ")}.` : null;
}

export function answerNote(db: Db, user: User, noteId: number, kind: unknown, said: unknown): Note {
  return tx(db, () => {
    const note = read(db, "n.id = ?", noteId)[0];
    const issue = note && getIssue(db, note.issue_id);
    if (!note || !issue || !commentsOn(db, note.issue_id).some((n) => n.id === noteId)) throw new AegisError("This comment is not waiting for an answer now. Load the page again.");
    if (!(can(user, "manageDocuments") || issue.author_id === user.id)) throw new AegisError("Only its author or Document Control answers a comment.");
    if (note.reviewer_id === user.id) throw new AegisError("You wrote this comment, so its author answers it.");
    if (kind !== "changed" && kind !== "no_change") throw new AegisError("Choose Changed, or No change.");
    const why = typeof said === "string" ? said.trim() : "";
    if (kind === "no_change" && why.length < 5) throw new AegisError("Write why it is not changed.");
    if (why.length > MAX_COMMENT) throw new AegisError(`An answer holds ${MAX_COMMENT.toLocaleString("en")} characters.`);
    db.prepare(
      `INSERT INTO review_note_answers (note_id, kind, words, answered_by, answered_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (note_id) DO UPDATE SET kind = excluded.kind, words = excluded.words, answered_by = excluded.answered_by, answered_at = excluded.answered_at`,
    ).run(noteId, kind, why, user.id, nowIso());
    return read(db, "n.id = ?", noteId)[0];
  });
}

// ── The second reading ──

/** One comment of the reviewer's last answer: what the line said then, what was answered, and what the line says now. */
export type Settled = Note & { was: string; at: Span | null; now: string | null };
/** The comments this reviewer sent last time on one issue, when they are asked again (DC-42). Those of an answer that a change ended are before them already. */
export function settledNotes(db: Db, item: Reviewed, reviewerId: number): Settled[] {
  const before = answerBefore(db, item.issue.id, reviewerId), pages = pagesOf(db, item);
  const notes = before && !before.ended ? notesOf(db, before.id) : [];
  if (!notes.length) return [];
  const at = pages ? placeNotes(db, item, notes, pages.text) : new Map<number, Span | null>(), lines = pages ? readLines(pages.text).lines : [];
  const textOf = textsOf(db, item);
  return notes.map((n) => {
    const is = at.get(n.id) ?? null, then = n.from_pos === null ? null : textOf(n.text_sha256!);
    return { ...n, was: (then && lineAt(then.lines, n.from_pos!, n.to_pos!)?.text) ?? n.said, at: is, now: is ? (lineAt(lines, is.from, is.to)?.text ?? null) : null };
  });
}

// ── The page it is read on ──

/** Where somebody goes who is not asked to review it now: to the document, or Home when it is not theirs to open any more (DC-09). Null when it never was. */
export function afterReview(db: Db, user: User, doc: DocumentRow): string | null {
  if (opensDocument(db, user, doc.id)) return `/documents/${doc.code}`;
  const open = openIssue(db, doc.id);
  return open && reviewsOf(db, open.id).some((r) => r.reviewer_id === user.id && r.responded_at) ? `/?reviewed=${encodeURIComponent(doc.code)}` : null;
}

/** DC-11: a text read on its pages is recorded once for each version of it, and not again each time the page is loaded. */
export function recordReading(db: Db, user: User, issueId: number): boolean {
  const issue = getIssue(db, issueId), doc = issue && getDocumentById(db, issue.document_id);
  if (!issue || !doc || !askedOf(db, issueId, user.id)) return false;
  const pages = pagesOf(db, { doc, issue });
  if (!pages) return false;
  const known = db.prepare("SELECT 1 FROM audit_events WHERE action = 'Document read on its page' AND entity_ref = ? AND actor_id = ? AND json_extract(after_json, '$.text') = ?").get(doc.code, user.id, pages.sha256);
  if (!known) recordPrint(db, user, doc, issue, "read", nowIso(), { text: pages.sha256 });
  return !known;
}
