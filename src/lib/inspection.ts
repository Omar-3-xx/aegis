import { AegisError, audit, recordEvent } from "./audit.ts";
import { pad } from "./documents.ts";
import { makesFiles, readsFiles, type Dossier } from "./dossier.ts";
import { fileInfo } from "./files.ts";
import { lines } from "./issue-setup.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, nowIso } from "./time.ts";
import { actorOf, has, listUsers, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * IN-03, IN-04: the paper Quality makes of what the records show (dossier.ts), kept as it was made, and whom it is given to:
 * the people who hold the Inspector role at that moment, and nobody who is given the role after them. Nothing is ever given
 * by itself.
 */

/** Beside what the records show, which paper went into the file and which could not, and why. */
export type Kept = Dossier & { papers: { name: string; pages: number; page: number | null; why: string }[] };
export type InspectionFile = {
  id: number; number: string; about: "document" | "person"; document_id: number | null; issue_id: number | null; user_id: number | null; title: string; holds: Kept; missing: number; pages: number; sha256: string;
  made_by: number; maker: string; made_at: string;
  /** Whom it was given to, by whom and when, until it is taken back. */
  given: { by: string; at: string; to: number[] } | null;
};
const FILES = `SELECT f.*, u.name AS maker, w.word, w.to_ids, w.at AS word_at, g.name AS word_by FROM inspection_files f JOIN users u ON u.id = f.made_by
  LEFT JOIN inspection_words w ON w.id = (SELECT MAX(x.id) FROM inspection_words x WHERE x.file_id = f.id) LEFT JOIN users g ON g.id = w.by_id`;
const asFile = (row: unknown): InspectionFile => {
  const { word, word_at, word_by, to_ids, holds, ...f } = row as Omit<InspectionFile, "holds" | "given"> & { holds: string; word: string | null; word_at: string; word_by: string; to_ids: string };
  return { ...f, holds: JSON.parse(holds) as Kept, given: word === "given" ? { by: word_by, at: word_at, to: JSON.parse(to_ids) as number[] } : null };
};
/** Quality sees every file; an Inspector only what they were given themselves, and nobody else any. */
export const filesFor = (db: Db, user: User): InspectionFile[] => (readsFiles(user) ? (db.prepare(`${FILES} ORDER BY f.id DESC`).all().map(asFile)).filter((f) => makesFiles(user) || !!f.given?.to.includes(user.id)) : []);
export const fileFor = (db: Db, user: User, number: string): InspectionFile | null => filesFor(db, user).find((f) => f.number === number) ?? null;

export function nextFileNumber(db: Db, today: string): string {
  const year = today.slice(0, 4);
  const { n } = db.prepare("SELECT COALESCE(MAX(CAST(substr(number, 9) AS INTEGER)), 0) AS n FROM inspection_files WHERE number LIKE ?").get(`IF-${year}-%`) as { n: number };
  return `IF-${year}-${pad(n + 1, 3)}`;
}

/** Keeps the file as it was made: the paper itself is in the store already, by its fingerprint. */
export function keepFile(db: Db, user: User, number: string, holds: Kept, paper: { sha256: string; pages: number }, now = nowIso()): InspectionFile {
  if (!makesFiles(user)) throw new AegisError("Quality makes an inspection file.");
  if (!fileInfo(db, paper.sha256)) throw new AegisError("The paper of this file is not kept.");
  tx(db, () => {
    if (number !== nextFileNumber(db, cairoDay(now))) throw new AegisError("Another file was made at the same moment. Please press the button again.");
    db.prepare(
      "INSERT INTO inspection_files (number, about, document_id, issue_id, user_id, title, holds, missing, pages, sha256, made_by, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(number, holds.about, holds.about === "document" ? holds.id : null, holds.issue, holds.about === "person" ? holds.id : null, holds.title, JSON.stringify(holds), holds.missing.length, paper.pages, paper.sha256, user.id, now);
    audit(db, actorOf(user), {
      action: "Inspection file made", entity: "inspection file", ref: number,
      summary: `${user.name} made ${number} on ${holds.title}: ${countOf(paper.pages, "page")}, ${countOf(holds.papers.filter((p) => p.page !== null).length, "paper")} in it. ${holds.missing.length ? `It says that ${countOf(holds.missing.length, "thing is", "things are")} missing.` : "Nothing is missing in it."}`,
      after: { about: holds.title, pages: paper.pages, sha256: paper.sha256, missing: holds.missing, parts: holds.parts.map((p) => `${p.title}: ${p.says}`) },
    }, now);
  });
  return fileFor(db, user, number)!;
}

/** Whoever can be given a file: an active person with the Inspector role. */
export const inspectors = (db: Db): User[] => listUsers(db).filter((u) => has(u, "inspector"));

/** IN-04: gives a file to whoever holds the Inspector role now, or takes it back with a reason. Somebody given the role later has it only once it is given again. */
export function giveFile(db: Db, user: User, number: string, give: boolean, reason = "", now = nowIso()) {
  if (!makesFiles(user)) throw new AegisError("Quality decides whether the Inspector is given a file.");
  const file = fileFor(db, user, number);
  if (!file) throw new AegisError("There is no inspection file of that number.");
  const to = inspectors(db);
  if (give && !to.length) throw new AegisError("Nobody holds the Inspector role now. Give them the role first, then the file.");
  if (give && to.every((u) => file.given?.to.includes(u.id))) throw new AegisError("The Inspector has it already.");
  if (!give && !file.given) throw new AegisError("The Inspector does not have it.");
  const why = give ? "" : lines(reason, "why it is taken back", 5, 500);
  tx(db, () => {
    db.prepare("INSERT INTO inspection_words (file_id, word, to_ids, reason, by_id, at) VALUES (?, ?, ?, ?, ?, ?)").run(file.id, give ? "given" : "taken_back", JSON.stringify(give ? to.map((u) => u.id) : []), why, user.id, now);
    audit(db, actorOf(user), {
      action: give ? "Inspection file given to the Inspector" : "Inspection file taken back", entity: "inspection file", ref: number,
      summary: give ? `${user.name} gave ${number} on ${file.title} to the Inspector (${to.map((u) => u.name).join(", ")}).` : `${user.name} took ${number} on ${file.title} back from the Inspector: ${why}`, reason: why || null,
    }, now);
  });
}

/** The paper itself, for whoever may read it. Every opening is recorded. */
export function openFile(db: Db, user: User, number: string, now = nowIso()): { sha256: string; name: string } | null {
  const file = fileFor(db, user, number);
  if (!file) return null;
  recordEvent(db, actorOf(user), { action: "Inspection file opened", entity: "inspection file", ref: number, summary: `${user.name} opened ${number} on ${file.title}.` }, now);
  return { sha256: file.sha256, name: `${number} ${file.title}` };
}
