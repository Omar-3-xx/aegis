import { createHash } from "node:crypto";
import { inside } from "./arabic.ts";
import { AegisError, audit } from "./audit.ts";
import { harmWord } from "./harm-words.ts";
import { mayWrite } from "./issue-manager.ts";
import { lines, oneOf, words } from "./issue-setup.ts";
import { getRecord, isEnded, isQuality, seenRecord, tell, type QaRecord } from "./quality-record.ts";
import { askSafety, questionOnReport, type Question } from "./safety.ts";
import { tx, type Db } from "./store/db.ts";
import type { Harm, Level, Way } from "./store/report-schema.ts";
import { addDays, cairoDay, isDay, nowIso, showTime } from "./time.ts";
import { actorOf, can, isPv, type User } from "./users.ts";

/**
 * RP-01 to RP-07: the one door. Whoever sees or hears something reports it in their own words, in Arabic or in English, by
 * four short questions, and never has to know what kind of problem it is. The report keeps its number and its words for good.
 * Quality sorts it (report-sort.ts), and Pharmacovigilance is asked in the same moment when somebody may have been hurt
 * (safety.ts).
 */
export const HARM_SAID: Record<Harm, { en: string; ar: string }> = {
  no: { en: "Nobody was unwell or hurt", ar: "لم يتعب أحد ولم يُصب بضرر" },
  yes: { en: "Somebody was unwell or hurt", ar: "تعب أحد أو أصابه ضرر" },
  unsure: { en: "Not sure whether anybody was unwell or hurt", ar: "غير متأكد إن كان أحد قد تعب" },
};
/** What is known of harm now, and that it was first answered otherwise when an addition told of it. */
export const harmSaid = (p: Pick<Report, "harm" | "harmed">): { en: string; ar: string } =>
  p.harmed === p.harm ? HARM_SAID[p.harm] : { en: `${HARM_SAID.yes.en}, as an addition tells. The first answer was ${p.harm === "no" ? "no" : "not sure"}`, ar: `${HARM_SAID.yes.ar}، كما ورد في إضافة. وكانت الإجابة الأولى: ${p.harm === "no" ? "لا" : "لا أعرف"}` };
/** The same person sending the same words within this many days is asked whether it happened again. */
export const SAME_DAYS = 30;

export type Photo = { sha256: string };
export type Report = {
  /** What was answered when it was sent, which never changes, and what is known now: harm that an addition tells of is harm. */
  harm: Harm; harmed: Harm;
  id: number; number: string; words: string; harm_word: string; who: string; phone: string; product: string; batch: string; no_product: 0 | 1; happened_on: string; place: string; photo_sha256: string | null;
  by_id: number; by: string; job: string; department: string | null; by_active: 0 | 1; sent_at: string;
};
export type ReportNote = { id: number; no: number; words: string; harm: 0 | 1; photo_sha256: string | null; by_id: number; by: string; at: string };
export type Sort = { id: number; no: number; way: Way; record_id: number | null; joined_id: number | null; joined: string | null; level: Level | null; words: string; by_id: number; by: string; at: string; record: string | null; state: QaRecord["state"] | null };

const SELECT = `SELECT p.id, p.number, p.words, p.harm, CASE WHEN EXISTS (SELECT 1 FROM report_notes n WHERE n.report_id = p.id AND n.harm = 1) THEN 'yes' ELSE p.harm END AS harmed, p.harm_word, p.who, p.phone, p.product, p.batch, p.no_product, p.happened_on, p.place, p.photo_sha256, p.by_id, u.name AS by, u.job_title AS job, u.department, u.status = 'active' AS by_active, p.sent_at
  FROM reports p JOIN users u ON u.id = p.by_id`;
export const reportById = (db: Db, id: number) => (db.prepare(`${SELECT} WHERE p.id = ?`).get(id) as Report | undefined) ?? null;
export const reportByNumber = (db: Db, number: string) => (db.prepare(`${SELECT} WHERE p.number = ?`).get(number.trim().toUpperCase()) as Report | undefined) ?? null;
export const notesOf = (db: Db, id: number) => db.prepare(
  "SELECT n.id, n.no, n.words, n.harm, n.photo_sha256, n.by_id, u.name AS by, n.at FROM report_notes n JOIN users u ON u.id = n.by_id WHERE n.report_id = ? ORDER BY n.no",
).all(id) as ReportNote[];
export const sortsOf = (db: Db, id: number) => db.prepare(
  `SELECT s.id, s.no, s.way, s.record_id, s.joined_id, j.number AS joined, s.level, s.words, s.by_id, u.name AS by, s.at, r.number AS record, r.state
   FROM report_sorts s JOIN users u ON u.id = s.by_id LEFT JOIN reports j ON j.id = s.joined_id LEFT JOIN qa_records r ON r.id = s.record_id WHERE s.report_id = ? ORDER BY s.no`,
).all(id) as Sort[];

/** A record that was withdrawn or cancelled answered nothing, so its report waits again. */
const GONE = "('withdrawn', 'cancelled')";
/**
 * The one rule of which reports wait for Quality: never sorted; or its record was withdrawn or cancelled; or somebody has added
 * to it since it was answered, since it was kept with another, or since its record ended. Its table is `p`.
 */
export const WAITS = `NOT EXISTS (SELECT 1 FROM report_sorts s LEFT JOIN qa_records r ON r.id = s.record_id WHERE s.report_id = p.id AND s.no = (SELECT MAX(x.no) FROM report_sorts x WHERE x.report_id = p.id)
  AND (s.record_id IS NULL OR r.state NOT IN ${GONE}) AND NOT EXISTS (SELECT 1 FROM report_notes n WHERE n.report_id = p.id AND n.at > CASE WHEN s.record_id IS NULL THEN s.at ELSE r.closed_at END))`;
export const waitingReports = (db: Db) => db.prepare(`${SELECT} WHERE ${WAITS} ORDER BY harmed = 'no', p.sent_at, p.id`).all() as Report[];
export const reportsBy = (db: Db, userId: number) => db.prepare(`${SELECT} WHERE p.by_id = ? ORDER BY p.id DESC`).all(userId) as Report[];
export const isWaiting = (db: Db, id: number) => !!db.prepare(`SELECT 1 FROM reports p WHERE p.id = ? AND ${WAITS}`).get(id);

/** How a report stands: its last sorting while it holds, the record it became, and the report it is kept with. */
export type Standing = { report: Report; waiting: boolean; sort: Sort | null; record: QaRecord | null; with: Report | null };
export function standingOf(db: Db, report: Report): Standing {
  const sort = sortsOf(db, report.id).at(-1) ?? null;
  if (!sort || isWaiting(db, report.id)) return { report, waiting: true, sort, record: null, with: null };
  const other = sort.joined_id ? reportById(db, sort.joined_id) : null;
  // One that is kept with an earlier report goes the way of that one, however it is sorted.
  if (other) return { ...standingOf(db, other), report, sort, with: other };
  return { report, waiting: false, sort, record: sort.record_id ? getRecord(db, sort.record_id) : null, with: null };
}

export const REPORT_VIEWS = { waiting: "To sort", looking: "Being looked into", ended: "Ended", all: "All" } as const;
export type ReportView = keyof typeof REPORT_VIEWS;
/** Every report, the newest first, for whoever reads them all: by its number, its words, a product, a batch or who sent it. */
export function allReports(db: Db, f: { view: ReportView; q?: string }): Standing[] {
  const like = `%${(f.q ?? "").trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = db.prepare(`${SELECT} WHERE ${["p.number", "p.words", "p.product", "p.batch", "u.name"].map((c) => `${c} LIKE ? ESCAPE '\\'`).join(" OR ")} ORDER BY p.id DESC`).all(like, like, like, like, like) as Report[];
  const ended = (s: Standing) => ["finished", "answered"].includes(stateOf(s));
  return rows.map((p) => standingOf(db, p)).filter((s) => f.view === "all" || (f.view === "waiting" ? s.waiting : f.view === "ended" ? ended(s) : !s.waiting && !ended(s)));
}

/** Everything the person wrote, the first words and what was added under them, as a record keeps it. */
export function wordsOf(db: Db, p: Pick<Report, "id" | "number" | "words">, max = 5000, until = ""): string {
  const all = [p.words, ...notesOf(db, p.id).filter((n) => !until || n.at <= until).map((n) => `Added by ${n.by}, ${showTime(n.at)}: ${n.words}`)].join("\n\n");
  const rest = `\n\nThe rest is on ${p.number}.`;
  return all.length > max ? all.slice(0, max - rest.length) + rest : all;
}
/** Who was hurt, as a complaint says it, with the report that has it. */
export const whoSaid = (p: Pick<Report, "who" | "number">): string => (p.who ? `${p.who} (${p.number})` : `As ${p.number} says.`);

/**
 * RP-02: the words of a report, who was hurt and whom to call stay on it and on its record. The audit trail, which more people
 * read and which is kept for longer, says where they stand. What Quality wrote itself is there in full.
 */
export function saidThere(db: Db, recordId: number): (text: string) => string {
  const from = db.prepare("SELECT report_id AS id, at FROM report_sorts WHERE record_id = ?").get(recordId) as { id: number; at: string } | undefined;
  if (!from) return (text) => text;
  const p = reportById(db, from.id) as Report;
  // A stock report keeps fewer of the words than the others.
  const theirs = new Set([wordsOf(db, p, 5000, from.at), wordsOf(db, p, 4000, from.at), p.phone, whoSaid(p)].filter(Boolean));
  return (text) => (theirs.has(text) ? `As ${p.number} says.` : text);
}

/** A short title out of their own words: the first line, to the end of a word. */
export function titleOf(p: Pick<Report, "words">): string {
  const line = p.words.split("\n")[0].replace(/\s+/g, " ").trim();
  if (line.length <= 100) return line;
  const cut = line.slice(0, 100);
  return `${cut.slice(0, Math.max(40, cut.lastIndexOf(" ")))}…`;
}

/** Its number and that title, on one line: Arabic words beside a number keep their own order. */
export function lineOf(p: Pick<Report, "number" | "words">): string {
  const title = titleOf(p);
  return `${p.number} ${/[\u0600-\u06ff]/.test(title) ? inside(title) : title}`;
}

// ── Who reads it (RP-02) ──

/** Its reporter, Quality and the Inspector, Pharmacovigilance when it was asked, and whoever reads the record it became. */
export function seenReport(db: Db, user: User, number: string): Report | null {
  const p = reportByNumber(db, number);
  if (!p || user.status !== "active") return null;
  if (p.by_id === user.id || can(user, "readEveryIssue") || (isPv(user) && questionOnReport(db, p.id))) return p;
  const r = standingOf(db, p).record;
  return r && seenRecord(db, user, r.kind, r.id) ? p : null;
}
export function reportFor(db: Db, user: User, number: string): Report {
  const p = seenReport(db, user, number);
  if (!p) throw new AegisError("That report is not in your list.");
  return p;
}
/** Who reads the contact of the person and who was hurt: whoever wrote it, Quality, the Inspector, Pharmacovigilance, and whoever follows the complaint it became: they answer that person. */
export function readsContact(db: Db, user: User, p: Report): boolean {
  if (p.by_id === user.id || can(user, "readEveryIssue") || isPv(user)) return true;
  const { record } = standingOf(db, p);
  return record?.kind === "complaint" && record.owner_id === user.id;
}
/** Whoever reported it adds to it, and Quality does. */
export const mayAdd = (user: User, p: Pick<Report, "by_id">): boolean => mayWrite(user) && (p.by_id === user.id || isQuality(user));

/** A photo opens only for a person who sees the report. */
export function photoOf(db: Db, user: User, sha: string): { sha256: string; number: string } | null {
  const row = db.prepare("SELECT p.number FROM reports p WHERE p.photo_sha256 = ? OR p.id IN (SELECT n.report_id FROM report_notes n WHERE n.photo_sha256 = ?) ORDER BY p.id").all(sha, sha) as { number: string }[];
  const p = row.map((r) => seenReport(db, user, r.number)).find(Boolean);
  return p ? { sha256: sha, number: p.number } : null;
}

// ── Sending one (RP-01, RP-02, RP-03) ──

export type SendInput = {
  /** The page it was sent from, by the browser's own name for it. */
  draft: string; words: string; harm: string;
  /** They were asked about the word, and the answer is still no. */
  sure: boolean;
  /** They were shown their earlier report, and it happened again. */
  again: boolean;
  who: string; phone: string; product: string; batch: string; noProduct: boolean; happenedOn: string; place: string; photo: Photo | null;
};
export type Sent = { kind: "sent"; number: string } | { kind: "ask"; word: string } | { kind: "same"; number: string };

export function nextReportNumber(db: Db, today: string): string {
  const start = `RPT-${today.slice(0, 4)}-`;
  const { n } = db.prepare("SELECT COALESCE(MAX(CAST(substr(number, ?) AS INTEGER)), 0) + 1 AS n FROM reports WHERE number LIKE ?").get(start.length + 1, `${start}%`) as { n: number };
  return `${start}${String(n).padStart(3, "0")}`;
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const optional = (v: string, what: string, max: number) => (v.trim() ? words(v, what, 1, max) : "");

export function sendReport(db: Db, user: User, input: SendInput, now = nowIso()): Sent {
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  if (!/^[\w-]{8,64}$/.test(input.draft)) throw new AegisError("Please open this page again, then send it.");
  const said = lines(input.words, "what you saw or heard", 5, 4000);
  const harm = oneOf(input.harm, HARM_SAID, "whether anybody was unwell or hurt");
  const word = harm === "no" ? harmWord(said) : "";
  if (word && !input.sure) return { kind: "ask", word };
  const product = input.noProduct ? "" : optional(input.product, "the product", 200);
  const batch = input.noProduct ? "" : optional(input.batch, "the batch number", 120);
  if (harm === "no" && !input.noProduct && !product) throw new AegisError("Please name the product, or say that it is not about a product.");
  const today = cairoDay(now);
  const day = input.happenedOn.trim() || today;
  if (!isDay(day)) throw new AegisError("Please give the day it happened.");
  if (day > today) throw new AegisError("The day it happened has not come yet.");
  const place = optional(input.place, "the place", 200);
  const who = harm === "no" ? "" : optional(input.who, "who it was, without a name", 300);
  const phone = harm === "no" ? "" : optional(input.phone, "the number to call", 60);
  // The same page with the same answers is the same report, sent twice on a poor line. One answer that changed makes it another: harm that is told the second time is never lost.
  const draft = createHash("sha256").update(JSON.stringify([user.id, input.draft, said, harm, who, phone, product, batch, input.noProduct, day, place, input.photo?.sha256 ?? ""])).digest("hex");
  const was = db.prepare("SELECT number FROM reports WHERE draft = ?").get(draft) as { number: string } | undefined;
  if (was) return { kind: "sent", number: was.number };
  const same = input.again ? undefined : reportsBy(db, user.id).find((p) => p.sent_at >= `${addDays(today, -SAME_DAYS)}T` && plain(p.words) === plain(said) && !(p.harm === "no" && harm !== "no"));
  if (same) return { kind: "same", number: same.number };
  const number = tx(db, () => {
    const no = nextReportNumber(db, today);
    const id = Number(db.prepare(
      `INSERT INTO reports (number, draft, words, harm, harm_word, who, phone, product, batch, no_product, happened_on, place, photo_sha256, by_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(no, draft, said, harm, word, who, phone, product, batch, input.noProduct ? 1 : 0, day, place, input.photo?.sha256 ?? null, user.id, now).lastInsertRowid);
    // What was said, who was hurt and whom to call stay on the report. The audit trail is read by more people, and is kept for longer.
    audit(db, actorOf(user), {
      action: "Report sent", entity: "report", ref: no, summary: `${user.name} sent ${no}. ${HARM_SAID[harm].en}.`,
      after: { harm: HARM_SAID[harm].en, ...(word ? { askedAbout: "A word of harm; the answer stayed no" } : {}), ...(product ? { product } : {}), ...(batch ? { batch } : {}), happened: day, ...(input.photo ? { photo: input.photo.sha256 } : {}) },
    }, now);
    if (harm !== "no") askSafety(db, { report: id }, no, "report", now);
    return no;
  });
  return { kind: "sent", number };
}

// ── What they remembered later (RP-03) ──

export type NoteInput = { words: string; harm: boolean; sure: boolean; photo: Photo | null };

/** Added under the report, which stays as it was. When it tells of harm, Pharmacovigilance is asked, or asked again. */
export function addToReport(db: Db, user: User, number: string, input: NoteInput, now = nowIso()): { kind: "added" } | { kind: "ask"; word: string } {
  const p = reportFor(db, user, number);
  if (!mayAdd(user, p)) throw new AegisError("Whoever sent the report adds to it, and Quality does.");
  const said = lines(input.words, "what you want to add", 2, 4000);
  const notes = notesOf(db, p.id);
  const last = notes.at(-1);
  // A phone that sends twice on a poor line adds it once.
  if (last && last.by_id === user.id && last.words === said && !!last.harm === input.harm && last.photo_sha256 === (input.photo?.sha256 ?? null) && Date.parse(now) - Date.parse(last.at) < 10 * 60_000) return { kind: "added" };
  if (!input.harm && !input.sure && harmWord(said)) return { kind: "ask", word: harmWord(said) };
  const { record } = standingOf(db, p);
  tx(db, () => {
    const no = notes.length + 1;
    db.prepare("INSERT INTO report_notes (report_id, no, words, harm, photo_sha256, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(p.id, no, said, input.harm ? 1 : 0, input.photo?.sha256 ?? null, user.id, now);
    audit(db, actorOf(user), {
      action: "Added to a report", entity: "report", ref: p.number, summary: `${user.name} added to ${p.number}.${input.harm ? " It tells that somebody was unwell or hurt." : ""}`,
      after: { addition: no, harm: input.harm ? HARM_SAID.yes.en : "Nothing new on harm", ...(input.photo ? { photo: input.photo.sha256 } : {}) },
    }, now);
    const asked = input.harm && askSafety(db, { report: p.id }, p.number, "note", now);
    if (record && !isEnded(record)) tell(db, actorOf(user), record.id, `${user.name} added to ${p.number}`, `${input.harm ? "Somebody was unwell or hurt. " : ""}${asked || input.harm ? "Pharmacovigilance is asked. " : ""}What they wrote is on the report.`, {}, now);
  });
  return { kind: "added" };
}

// ── What the person who reported it reads (RP-07) ──

export type ReportState = "waiting" | "looking" | "finished" | "answered";
/** How it stands, in the word every screen says. */
export function stateOf(s: Standing): ReportState {
  if (s.waiting) return "waiting";
  if (s.record) return isEnded(s.record) ? "finished" : "looking";
  return "answered";
}
export const STATE_SAID: Record<ReportState, { en: string; ar: string }> = {
  waiting: { en: "Quality is reading it", ar: "الجودة تقرؤه" },
  looking: { en: "Somebody is looking into it", ar: "جارٍ بحثه" },
  finished: { en: "Finished", ar: "انتهى" },
  answered: { en: "Answered", ar: "تم الرد" },
};

/** The question to Pharmacovigilance on this report, when there is one. */
export const safetyOf = (db: Db, p: Pick<Report, "id">): Question | null => questionOnReport(db, p.id);
