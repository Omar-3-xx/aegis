import { AegisError, audit } from "./audit.ts";
import { getIssue, issueLabel, latestRound, type DocumentRow, type IssueRow } from "./documents.ts";
import { filesDir, storeFile } from "./files.ts";
import { reviewedTogether } from "./review-round.ts";
import { picturesIn, readRich, RichError, richFrom, type Rich, type RichKind } from "./rich.ts";
import { latestSopText, needWritable, picturesOf, saveSopText, startingText, textVersions, writtenKind, type SopText, type TextSource, type TextVersion } from "./sop-text.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso } from "./time.ts";
import { actorOf, getUser, type User } from "./users.ts";

/**
 * DC-36: one person writes a text at a time, in one window, and every word is kept as it is typed. The first to write a
 * Draft holds it. Anyone else who may write it reads it, with the writer's name; after ten minutes without a key pressed
 * they may take it over, and AEGIS records that they did. Saving is still the author's own act: it makes a new version of
 * the record. Under review nothing is kept on the way: a change is saved whole, on the text it was made from, and it ends
 * the answers given (DC-31).
 */
export const SILENT_MINUTES = 10;

type DraftRow = { issue_id: number; writer_id: number; tab: string | null; since: string; seen_at: string; revision: number; content: string | null; content_by: number | null; content_at: string | null };
const rowOf = (db: Db, issueId: number) => db.prepare("SELECT * FROM sop_drafts WHERE issue_id = ?").get(issueId) as DraftRow | undefined;

/** Who writes this text now, when it is not this window. */
export type Held = { name: string; since: string; seen: string; mine: boolean; silent: boolean };
/** What the server answers when the words cannot be kept, and why, in words a person reads. */
export class NotKept extends Error {
  readonly why: "held" | "moved" | "behind";
  readonly by: Held | null;
  constructor(why: "held" | "moved" | "behind", message: string, by: Held | null = null) {
    super(message);
    this.why = why;
    this.by = by;
  }
}

const TAB = /^[A-Za-z0-9-]{16,64}$/;
const checked = (tab: unknown): string => {
  if (typeof tab !== "string" || !TAB.test(tab)) throw new AegisError("The page could not be read. Load it again; what you wrote is kept in this browser.");
  return tab;
};
const silent = (row: DraftRow, now: Date) => now.getTime() - Date.parse(row.seen_at) >= SILENT_MINUTES * 60_000;

/** The other person or window that writes it now; null when nobody does, or this window does. */
function heldBy(db: Db, row: DraftRow | undefined, user: User, tab: string, now: Date): Held | null {
  if (!row || row.tab === null || row.tab === tab) return null;
  // Nothing is at stake once a silent writer has nothing unsaved: the text is free.
  if (silent(row, now) && row.content === null) return null;
  return { name: getUser(db, row.writer_id)!.name, since: row.since, seen: row.seen_at, mine: row.writer_id === user.id, silent: silent(row, now) };
}

function take(db: Db, user: User, issueId: number, tab: string, at: string) {
  db.prepare(
    `INSERT INTO sop_drafts (issue_id, writer_id, tab, since, seen_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (issue_id) DO UPDATE SET writer_id = excluded.writer_id, tab = excluded.tab, since = excluded.since, seen_at = excluded.seen_at`,
  ).run(issueId, user.id, tab, at, at);
}

/** What the writing page shows when it opens. `text` is the last words there are, saved or not. */
export type Opened = { revision: number; text: Rich; from: "unsaved" | "saved" | "previous" | "template"; base: string | null; unsaved: { by: string; at: string } | null };

/** The text as the writing page opens it, for a person who may write it. Nothing is held or written here. */
export function openText(db: Db, user: User, issueId: number): Opened {
  const { issue, doc } = needWritable(db, user, issueId);
  const kind = writtenKind(doc.type);
  if (kind === "Form") throw new AegisError("A form is written on its own page.");
  const row = issue.status === "draft" ? rowOf(db, issueId) : undefined;
  const base = latestSopText(db, issueId)?.sha256 ?? null;
  if (row?.content) return { revision: row.revision, text: JSON.parse(row.content) as Rich, from: "unsaved", base, unsaved: { by: getUser(db, row.content_by!)!.name, at: row.content_at! } };
  const start = startingText(db, issue);
  return { revision: row?.revision ?? 0, text: onItsPages(start.text, kind), from: start.from, base, unsaved: null };
}
/** A text on its pages: as it was written there, or brought onto them from the boxes of before with every word it has. */
export const onItsPages = (text: SopText, kind: RichKind): Rich => text.rich ?? (richFrom(text, kind).toJSON() as Rich);

/** What a window has on its page: the text as it was kept at `revision`, on the saved version `base`. */
export type Seen = { revision?: unknown; base?: unknown };

/**
 * This window asks to write. It holds the text when nobody else does; else it is told who, and reads it meanwhile. When what
 * it shows is not the latest there is (a page kept by the browser, a laptop that slept), the latest comes with the answer.
 */
export function hold(db: Db, user: User, issueId: number, tab: unknown, seen: Seen = {}, now = new Date()): { held: Held | null; revision: number; status: IssueRow["status"]; latest: Opened | null } {
  const own = checked(tab);
  return tx(db, () => {
    const { issue } = needWritable(db, user, issueId);
    const draft = issue.status === "draft", row = draft ? rowOf(db, issueId) : undefined, held = draft ? heldBy(db, row, user, own, now) : null;
    if (draft && !held) take(db, user, issueId, own, now.toISOString());
    const last = openText(db, user, issueId);
    return { held, revision: last.revision, status: issue.status, latest: last.revision === seen.revision && last.base === (seen.base ?? null) ? null : last };
  });
}

/** Takes the text over from another window of the same person at once, or from someone silent for ten minutes, with a record of it. */
export function takeOver(db: Db, user: User, issueId: number, tab: unknown, now = new Date()): { revision: number } {
  const own = checked(tab);
  return tx(db, () => {
    const { issue, doc } = needWritable(db, user, issueId);
    if (issue.status !== "draft") throw new NotKept("moved", movedOn(doc, issue));
    const row = rowOf(db, issueId), by = heldBy(db, row, user, own, now);
    if (by && !by.mine && !by.silent) throw new NotKept("held", `${by.name} is writing ${doc.code} now. You can take it over once nothing has been typed for ${SILENT_MINUTES} minutes.`, by);
    take(db, user, issueId, own, now.toISOString());
    if (by && !by.mine) {
      audit(db, actorOf(user), {
        action: "Writing taken over", entity: "document", ref: doc.code,
        summary: `${user.name} went on writing ${issueLabel(doc, issue)} in place of ${by.name}, who had typed nothing for ${SILENT_MINUTES} minutes or more.${row?.content ? ` What ${by.name} had written and not saved is still in the text.` : ""}`,
        before: { writer: by.name, since: by.since, lastTyped: by.seen }, after: { writer: user.name, unsavedWords: !!row?.content },
      }, now.toISOString());
    }
    return { revision: row?.revision ?? 0 };
  });
}

const behind = (doc: DocumentRow) => `${doc.code} was written in another window since this page was opened. Load the page again.`;
const movedOn = (doc: DocumentRow, issue: IssueRow) => (issue.status === "in_review" ? `${doc.code} went for review while this page was open. Load the page again.` : `${doc.code} is no longer a Draft. Load the page again.`);

/** The words of a browser, checked: the shape of the template, and only pictures AEGIS has. */
function readWords(db: Db, doc: DocumentRow, rich: unknown): Rich {
  try {
    const tree = readRich(rich, writtenKind(doc.type) as RichKind);
    const known = picturesOf(db, doc.id);
    if (picturesIn(tree).some((sha) => !known.has(sha))) throw new AegisError("A picture in the text did not reach AEGIS. Take it out and put it in again.");
    return tree.toJSON() as Rich;
  } catch (error) {
    if (error instanceof RichError) throw new AegisError(error.message);
    throw error;
  }
}

/** Keeps the words of a Draft as they are typed. Only the window that holds it writes, and only on what it last kept. */
export function keepWords(db: Db, user: User, issueId: number, input: { tab: unknown; revision: unknown; text: unknown }, now = new Date()): { revision: number } {
  const own = checked(input.tab);
  return tx(db, () => {
    const { issue, doc } = needWritable(db, user, issueId);
    if (issue.status !== "draft") throw new NotKept("moved", movedOn(doc, issue));
    const row = rowOf(db, issueId), by = heldBy(db, row, user, own, now);
    if (by) throw new NotKept("held", by.mine ? `You went on writing ${doc.code} in another window.` : `${by.name} is writing ${doc.code} now.`, by);
    if (!row || row.tab !== own) take(db, user, issueId, own, now.toISOString());
    if ((row?.revision ?? 0) !== input.revision) throw new NotKept("behind", behind(doc));
    const text = readWords(db, doc, input.text), json = JSON.stringify(text);
    const last = latestSopText(db, issueId), says = last ? JSON.stringify(onItsPages(last.text, text.attrs?.kind as RichKind)) : null;
    const at = now.toISOString(), ahead = json !== says;
    db.prepare("UPDATE sop_drafts SET revision = revision + 1, seen_at = ?, content = ?, content_by = ?, content_at = ? WHERE issue_id = ?")
      .run(at, ahead ? json : null, ahead ? user.id : null, ahead ? at : null, issueId);
    return { revision: (row?.revision ?? 0) + 1 };
  });
}

/** This window is closed: its last words are kept, then whoever comes next may write at once. */
export function leave(db: Db, user: User, issueId: number, input: { tab: unknown; revision?: unknown; text?: unknown }, now = new Date()): void {
  const own = checked(input.tab);
  try {
    if (input.text) keepWords(db, user, issueId, { tab: own, revision: input.revision, text: input.text }, now);
  } catch (error) {
    // They stay in that browser, which offers them back; the text is let go all the same.
    if (!(error instanceof NotKept || error instanceof AegisError)) throw error;
  }
  db.prepare("UPDATE sop_drafts SET tab = NULL WHERE issue_id = ? AND tab = ? AND writer_id = ?").run(issueId, own, user.id);
}

/**
 * Saves the text as a new version of the record (DC-19). A Draft is saved by the window that holds it; a text under
 * review by whoever changed it, and only while it is still the text they changed.
 */
export function saveWords(
  db: Db, user: User, issueId: number, input: { tab: unknown; revision: unknown; base: unknown; text: unknown; source?: TextSource }, now = new Date(),
): { saved: boolean; sha256: string; missing: string[]; revision: number; status: IssueRow["status"]; version: number; versions: TextVersion[] } {
  const own = checked(input.tab);
  return tx(db, () => {
    const { issue, doc } = needWritable(db, user, issueId);
    const row = rowOf(db, issueId), base = latestSopText(db, issueId)?.sha256 ?? null;
    if (issue.status === "draft") {
      const by = heldBy(db, row, user, own, now);
      if (by) throw new NotKept("held", by.mine ? `You went on writing ${doc.code} in another window.` : `${by.name} is writing ${doc.code} now.`, by);
      if ((row?.revision ?? 0) !== input.revision) throw new NotKept("behind", behind(doc));
      take(db, user, issueId, own, now.toISOString());
    }
    if ((input.base ?? null) !== base) throw new NotKept(issue.status === "draft" ? "behind" : "moved", `${doc.code} was saved by someone else since this page was opened. Load the page again: what you wrote is kept in this browser.`);
    const r = saveSopText(db, user, issueId, { rich: input.text }, input.source);
    db.prepare("UPDATE sop_drafts SET content = NULL, content_by = NULL, content_at = NULL, revision = revision + 1 WHERE issue_id = ?").run(issueId);
    const versions = textVersions(db, issueId);
    return { ...r, revision: rowOf(db, issueId)?.revision ?? 0, status: issue.status, version: versions.length, versions };
  });
}

/** The words of a Draft nobody has saved yet, and who wrote them last (DC-39). They are saved before it goes for review. */
export function unsavedWords(db: Db, issueId: number): { by: string; at: string } | null {
  const row = rowOf(db, issueId);
  return row?.content && getIssue(db, issueId)?.status === "draft" ? { by: getUser(db, row.content_by!)!.name, at: row.content_at! } : null;
}

/** Has anyone begun to write this issue's text? Words nobody saved yet count: they are there when it is opened. */
export const isBegun = (db: Db, issueId: number): boolean => !!latestSopText(db, issueId) || !!unsavedWords(db, issueId);

/** Whose answers end when this text is changed under review, and are asked again (DC-31). */
export const answersThatEnd = (db: Db, issueId: number): string[] =>
  getIssue(db, issueId)?.status === "in_review" ? [...new Set(reviewedTogether(db, issueId).flatMap((p) => latestRound(db, p.issue.id).filter((r) => r.responded_at).map((r) => r.reviewer_name)))] : [];

// ── Pictures ──

export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 12_000;

/** How wide and how tall a PNG or a JPEG is, read from its own bytes; null when it is neither, or is cut. */
export function pictureSize(b: Uint8Array): { mime: "image/png" | "image/jpeg"; width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 24 && v.getUint32(0) === 0x89504e47 && v.getUint32(12) === 0x49484452) return { mime: "image/png", width: v.getUint32(16), height: v.getUint32(20) };
  if (b.length < 4 || v.getUint16(0) !== 0xffd8) return null;
  let i = 2, turned = false;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const mark = b[i + 1];
    if (mark === 0xff) {
      i += 1;
      continue;
    }
    const size = v.getUint16(i + 2);
    // A photograph may say in its own notes that it lies on its side; the browser stands it up, so its shape is the other way round.
    if (mark === 0xe1) turned = lies(b.subarray(i + 4, i + 2 + size));
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      const height = v.getUint16(i + 5), width = v.getUint16(i + 7);
      return turned ? { mime: "image/jpeg", width: height, height: width } : { mime: "image/jpeg", width, height };
    }
    i += 2 + size;
  }
  return null;
}
/** The orientation a camera wrote (EXIF tag 0x0112): 5 to 8 lie on their side. */
function lies(b: Uint8Array): boolean {
  if (b.length < 14 || String.fromCharCode(...b.subarray(0, 4)) !== "Exif") return false;
  const v = new DataView(b.buffer, b.byteOffset + 6, b.byteLength - 6), little = v.getUint16(0) === 0x4949;
  const at = v.getUint32(4, little);
  if (at + 2 > v.byteLength) return false;
  const n = v.getUint16(at, little);
  for (let k = 0; k < n && at + 14 + k * 12 <= v.byteLength; k++) if (v.getUint16(at + 2 + k * 12, little) === 0x0112) return v.getUint16(at + 10 + k * 12, little) >= 5;
  return false;
}

/** DC-36: keeps a picture for the texts of this document, once. The text then holds its fingerprint, never its bytes. */
export function addPicture(db: Db, user: User, issueId: number, dataDir: string, bytes: Uint8Array): { sha: string; width: number; height: number } {
  const { doc } = needWritable(db, user, issueId);
  if (bytes.length > MAX_PICTURE_BYTES) throw new AegisError("This picture is larger than 8 MB. Make it smaller and put it in again.");
  const size = pictureSize(bytes);
  if (!size || !size.width || !size.height) throw new AegisError("This picture could not be read. Save it as a PNG or a JPEG and put it in again.");
  if (Math.max(size.width, size.height) > MAX_SIDE) throw new AegisError("This picture is too large to print. Make it smaller and put it in again.");
  const sha = storeFile(db, filesDir(dataDir), `${doc.code} picture${size.mime === "image/png" ? ".png" : ".jpg"}`, size.mime, bytes);
  db.prepare("INSERT OR IGNORE INTO sop_pictures (document_id, sha256, mime, width, height, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(doc.id, sha, size.mime, size.width, size.height, user.id, nowIso());
  return { sha, width: size.width, height: size.height };
}

