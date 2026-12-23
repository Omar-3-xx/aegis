import { AegisError, audit } from "./audit.ts";
import { draftedAfter, draftedSaid } from "./claude-draft.ts";
import { complaintOf, type COMPLAINERS, type SAFETY } from "./complaint.ts";
import { acknowledge } from "./complaint-path.ts";
import { openComplaint, writePvStep } from "./complaint-work.ts";
import { holdBatch, openDeviation } from "./deviation-work.ts";
import { lines, oneOf, words, worker } from "./issue-setup.ts";
import { openReport } from "./nonconformance-work.ts";
import { getRecord, isEnded, isQuality, keepEvidence, recordHref, tell, type FromReport, type Kind, type QaRecord } from "./quality-record.ts";
import { isWaiting, notesOf, reportById, reportByNumber, reportFor, standingOf, whoSaid, wordsOf, type Report } from "./report.ts";
import { answersOf, answerSaid, askSafety, questionOnReport, stepsOf, waits } from "./safety.ts";
import { tx, type Db } from "./store/db.ts";
import { RECORD_WAYS, type Level, type Way } from "./store/report-schema.ts";
import { addMonths, cairoDay, nowIso, showDate, showTime } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";

/**
 * RP-04: Quality sorts a report with three answers: what it is, how serious, and who follows it. AEGIS then opens the
 * record itself, with what the person said already in it, so nobody types it a second time. What the record needs and the
 * report does not say is asked on the same page; what nobody asked the person is written as not said, never guessed.
 */
export const WAY_SAID: Record<Way, { name: string; means: string }> = {
  complaint: { name: "A complaint", means: "Somebody outside Sato is not satisfied with a product." },
  deviation: { name: "A deviation", means: "We did not follow our own rule." },
  nonconformance: { name: "Bad stock", means: "A pack or a delivery we hold fails a requirement." },
  answer: { name: "None of these", means: "Answer it, and it ends there." },
  joined: { name: "The same as an earlier report", means: "It is kept with that one, and goes its way." },
};
export const LEVEL_SAID: Record<Level, { name: string; means: string }> = {
  minor: { name: "Minor", means: "No risk to a patient." },
  major: { name: "Major", means: "It could reach a patient." },
  critical: { name: "Critical", means: "It can harm. Pharmacovigilance is asked at once." },
};
/** The class a level leads to, in the words of each log. The Quality Approver decides it, and may give another. */
export const CLASS_OF: Record<Level, { complaint: "low" | "moderate" | "critical"; deviation: "minor" | "major" | "critical" }> = {
  minor: { complaint: "low", deviation: "minor" }, major: { complaint: "moderate", deviation: "major" }, critical: { complaint: "critical", deviation: "critical" },
};
/** How far back an earlier report is offered as the same one. */
export const NEAR_MONTHS = 12;
const NOT_SAID = "Not said in the report.";

const OUTSIDE = /pharmac|patient|customer|doctor|hospital|clinic|complain|صيدل|مريض|عميل|زبون|دكتور|طبيب|مستشفى|عياد|شكوى|اشتك/iu;
/** What it looks like, with why. Quality decides. */
export function suggested(p: Pick<Report, "harmed" | "words" | "product">): { way: (typeof RECORD_WAYS)[number]; why: string } {
  if (p.harmed !== "no") return { way: "complaint", why: "somebody may have been hurt" };
  if (OUTSIDE.test(p.words)) return { way: "complaint", why: "it came from somebody outside Sato" };
  return p.product ? { way: "nonconformance", why: "it is about a product in our hands" } : { way: "deviation", why: "it is not about a product" };
}

// ── What stands near it ──

/** A report that others may be kept with: it is not kept with another one itself. */
const mayTake = (db: Db, id: number) => standingOf(db, reportById(db, id) as Report).sort?.way !== "joined";
/** Whether Pharmacovigilance still has to answer about it: until then it does not end with an answer to whoever reported it. */
const pvWaits = (db: Db, p: Pick<Report, "id">): boolean => {
  const q = questionOnReport(db, p.id);
  return !!q && waits(q);
};
/**
 * Why a report cannot be kept with an earlier one; null when it can. It goes the way of that one, so nothing is kept with one
 * that has ended, and harm is never kept where it could end as if nobody was hurt.
 */
export function notWith(db: Db, p: Pick<Report, "id" | "number" | "harmed">, other: Report): string | null {
  const s = standingOf(db, other);
  const own = `Sort ${p.number} on its own.`;
  if (s.sort?.way === "joined") return `${other.number} is itself kept with an earlier report. Choose that one.`;
  if (s.record && isEnded(s.record)) return `${s.record.number}, which ${other.number} became, has ended. ${own}`;
  if (p.harmed !== "no" && !questionOnReport(db, other.id)) return `${p.number} tells of harm, and Pharmacovigilance was never asked about ${other.number}. ${own}`;
  if (p.harmed !== "no" && s.record?.kind === "complaint" && complaintOf(db, s.record.id).safety === "none") return `${p.number} tells of harm, and ${s.record.number} says that nobody was harmed. Correct that first, or sort ${p.number} on its own.`;
  if (!s.waiting && !s.record && pvWaits(db, p)) return `${other.number} was answered, and Pharmacovigilance has not answered about ${p.number} yet. ${own}`;
  return null;
}
/** The reports that are kept with this one, and go its way. */
export const keptWith = (db: Db, id: number): Report[] => (db.prepare(
  "SELECT s.report_id AS id FROM report_sorts s WHERE s.joined_id = ? AND s.no = (SELECT MAX(x.no) FROM report_sorts x WHERE x.report_id = s.report_id) ORDER BY s.report_id",
).all(id) as { id: number }[]).map((r) => reportById(db, r.id) as Report);
/** The one Pharmacovigilance still has to answer about, before this report and those kept with it end with an answer. */
export const pvAwaited = (db: Db, p: Report): Report | undefined => [p, ...keptWith(db, p.id)].find((r) => pvWaits(db, r));
/** The one that says somebody was hurt: this report, or one that is kept with it. */
export const hurtIn = (db: Db, p: Report): Report | undefined => [p, ...keptWith(db, p.id)].find((r) => r.harmed === "yes");

/** Earlier reports on the same product or batch, the nearest first. */
export function reportsNear(db: Db, p: Report, today = cairoDay()): Report[] {
  if (!p.product && !p.batch) return [];
  const ids = db.prepare(
    `SELECT id FROM reports WHERE id < ? AND sent_at >= ? AND ((product <> '' AND product = ? COLLATE NOCASE) OR (batch <> '' AND batch = ? COLLATE NOCASE)) ORDER BY batch <> '' AND batch = ? COLLATE NOCASE DESC, id DESC LIMIT 20`,
  ).all(p.id, addMonths(today, -NEAR_MONTHS), p.product, p.batch, p.batch) as { id: number }[];
  return ids.filter((r) => mayTake(db, r.id)).slice(0, 6).map((r) => reportById(db, r.id) as Report);
}

/** The records that name the same batch, and the open CAPAs that name its product. */
export function recordsNear(db: Db, p: Pick<Report, "product" | "batch">): { number: string; title: string; href: string; open: boolean; kind: Kind }[] {
  const like = `%${p.product.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = db.prepare(
    `SELECT r.id, r.kind, r.number, r.title, r.state FROM qa_records r WHERE r.state <> 'withdrawn' AND r.state <> 'cancelled' AND (
       (? <> '' AND (EXISTS (SELECT 1 FROM cp_complaints x WHERE x.record_id = r.id AND x.batch = ? COLLATE NOCASE) OR EXISTS (SELECT 1 FROM nc_lines x WHERE x.record_id = r.id AND x.batch = ? COLLATE NOCASE)
         OR EXISTS (SELECT 1 FROM dv_batches x WHERE x.record_id = r.id AND x.batch = ? COLLATE NOCASE) OR EXISTS (SELECT 1 FROM rc_batches x WHERE x.record_id = r.id AND x.batch = ? COLLATE NOCASE)))
       OR (? <> '' AND r.kind = 'capa' AND r.state NOT IN ('closed', 'rejected') AND (r.title LIKE ? ESCAPE '\\' OR r.touches LIKE ? ESCAPE '\\' OR r.details LIKE ? ESCAPE '\\')))
     ORDER BY r.id DESC LIMIT 6`,
  ).all(p.batch, p.batch, p.batch, p.batch, p.batch, p.product, like, like, like) as Pick<QaRecord, "id" | "kind" | "number" | "title" | "state">[];
  return rows.map((r) => ({ number: r.number, title: r.title, href: recordHref(r), open: !isEnded(r), kind: r.kind }));
}

// ── Sorting it ──

export type SortInput = {
  way: string; level: string;
  /** How serious, in one line; or the answer the person reads; or why it is the same as an earlier one. */
  words: string;
  joined: string;
  /** How many additions were on the page it was sorted from. */
  seen: number;
  title: string; ownerId: number; product: string; batch: string;
  /** A complaint: who complains, whether there is a sample, and what kind of harm. */
  fromKind: string; sample: string; safety: string;
  /** A deviation, and stock: what it departs from. */
  against: string; department: string; registered: string; type: string; hold: string; holdNote: string; lasted: string; highest: string; lowest: string; condition: string;
  /** Stock: where it was found and put, and how much of it. */
  stage: string; placed: string; quantity: string; unit: string;
  /** The model, when the title is Claude's and nobody changed it (GEN-12). */
  drafted?: string | null;
};

/** What the harm of a report means on a complaint, before Quality reads it. A person who said yes is never sorted as no harm. */
export const safetyFrom = (p: Pick<Report, "harmed">): keyof typeof SAFETY | "" => (p.harmed === "yes" ? "harm" : p.harmed === "no" ? "none" : "");
export const complainerFrom = (text: string): keyof typeof COMPLAINERS | "" => (/pharmac|صيدل/iu.test(text) ? "pharmacy" : /doctor|دكتور|طبيب/iu.test(text) ? "doctor" : /hospital|مستشفى/iu.test(text) ? "hospital" : /patient|مريض/iu.test(text) ? "patient" : "");

export function sortReport(db: Db, user: User, number: string, input: SortInput, now = nowIso()): { record: QaRecord | null } {
  assertCan(user, "manageIssues");
  const p = reportFor(db, user, number);
  if (!isWaiting(db, p.id)) throw new AegisError(`${p.number} is already sorted.`);
  // What is added while they read it is read first: it may be the harm.
  if (notesOf(db, p.id).length > input.seen) throw new AegisError(`Somebody added to ${p.number} while you were reading it. It is on this page now. Read it, then sort it.`);
  const way = oneOf(input.way, WAY_SAID, "what it is") as Way;
  return tx(db, () => {
    const no = ((db.prepare("SELECT MAX(no) AS n FROM report_sorts WHERE report_id = ?").get(p.id) as { n: number | null }).n ?? 0) + 1;
    const keep = (s: { record?: number; joined?: number; level?: Level; words: string }) =>
      db.prepare("INSERT INTO report_sorts (report_id, no, way, record_id, joined_id, level, words, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(p.id, no, way, s.record ?? null, s.joined ?? null, s.level ?? null, s.words, user.id, now);
    const said = (summary: string, after: Record<string, unknown>) => audit(db, actorOf(user), { action: "Report sorted", entity: "report", ref: p.number, summary: `${p.number}: ${summary}`, after }, now);

    if (way === "answer") {
      const open = pvAwaited(db, p);
      if (open) throw new AegisError(`Pharmacovigilance has not answered about ${open.number}${open.id === p.id ? "" : ", which is kept with it,"} yet, so it does not end with an answer. Open its complaint now, or answer it after them.`);
      const answer = lines(input.words, "the answer they read", 5, 2000);
      keep({ words: answer });
      said(`answered by ${user.name}. The answer is on the report.`, { way: WAY_SAID.answer.name });
      return { record: null };
    }
    if (way === "joined") {
      const other = reportByNumber(db, input.joined);
      if (!other || other.id === p.id) throw new AegisError("Please choose the earlier report it is the same as.");
      if (other.id > p.id) throw new AegisError(`${other.number} came later. Keep that one with ${p.number}.`);
      const why = notWith(db, p, other);
      if (why) throw new AegisError(why);
      if (keptWith(db, p.id).length) throw new AegisError(`Other reports are kept with ${p.number}, so it is sorted on its own.`);
      keep({ joined: other.id, words: input.words.trim() ? lines(input.words, "why it is the same", 5, 1000) : `The same as ${other.number}.` });
      said(`kept with ${other.number}.`, { way: WAY_SAID.joined.name, with: other.number });
      const { record } = standingOf(db, other);
      if (record && !isEnded(record)) sayKept(db, user, record.id, p, now);
      return { record };
    }

    const level = oneOf(input.level, LEVEL_SAID, "how serious it is") as Level;
    const why = lines(input.words, "why, in one line. An inspector asks", 5, 1000);
    const id = openIt(db, user, p, way, level, input, now);
    const record = getRecord(db, id) as QaRecord;
    keep({ record: id, level, words: why });
    said(`${record.number}, followed by ${record.owner}. ${LEVEL_SAID[level].name}: ${why}`, { way: WAY_SAID[way].name, record: record.number, owner: record.owner, level: LEVEL_SAID[level].name });
    tell(db, actorOf(user), id, `Sorted from ${p.number}`, `${p.by} reported it, ${showTime(p.sent_at)}. ${LEVEL_SAID[level].name}: ${why}`, { after: { report: p.number, level: LEVEL_SAID[level].name } }, now);
    if (input.drafted) tell(db, actorOf(user), id, "Title suggested by Claude", draftedSaid(input.drafted, user, "the title"), { after: draftedAfter(input.drafted) }, now);
    keepPhotos(db, user, id, p, now);
    for (const r of keptWith(db, p.id)) sayKept(db, user, id, r, now);
    if (level === "critical" || (way === "complaint" && input.safety !== "none")) askSafety(db, { report: p.id }, p.number, "sorting", now);
    if (way === "complaint") {
      carryPv(db, user, id, p, now);
      acknowledge(db, p, id, now);
    }
    return { record: getRecord(db, id) as QaRecord };
  });
}

function openIt(db: Db, user: User, p: Report, way: (typeof RECORD_WAYS)[number], level: Level, input: SortInput, now: string): number {
  const from: FromReport = { by: { id: p.by_id, name: p.by }, at: p.sent_at, number: p.number };
  const base = { title: words(input.title, "a title", 3, 200), ownRef: p.number, issueId: null, number: "" };
  const owner = worker(db, input.ownerId, "who follows it to its end");
  if (way !== "complaint" && !isQuality(owner)) throw new AegisError(`${owner.name} is not in Quality. A deviation and stock are followed by a person of Quality.`);
  if (way === "complaint") {
    const hurt = input.safety === "none" && hurtIn(db, p);
    if (hurt) throw new AegisError(`${hurt.id === p.id ? "The report" : `${hurt.number}, which is kept with it,`} says somebody was unwell or hurt, so the complaint says what kind of harm.`);
    return openComplaint(db, user, {
      ...base, ownerId: owner.id, details: wordsOf(db, p), channel: "report", fromKind: input.fromKind, fromName: "", fromContact: p.phone, product: input.product, strength: "", batch: input.batch, expiry: "", maker: "",
      found: [showDate(p.happened_on), p.place].filter(Boolean).join(", "), safety: input.safety, safetyDetail: input.safety === "none" ? "" : whoSaid(p), sample: input.sample, urgent: level === "critical", receivedAt: "", receiverId: p.by_id, passedAt: "",
    }, now, from);
  }
  if (way === "deviation") {
    const batches = input.batch.trim() ? [{ product: input.product, batch: input.batch, quantity: "", expiry: "" }] : [];
    const id = openDeviation(db, user, {
      ...base, ownerId: owner.id, planned: false, details: wordsOf(db, p), department: input.department, origin: "internal", type: input.type, foundAt: "", happenedOn: p.happened_on, finder: p.by, against: input.against, immediate: NOT_SAID,
      registered: input.registered, maker: "", extRef: "", lasted: input.lasted, highest: input.highest, lowest: input.lowest, condition: input.condition, reason: "", startsAt: "", lasts: "", controls: "", batches,
    }, now, from);
    if (input.hold && batches.length) {
      const b = db.prepare("SELECT id FROM dv_batches WHERE record_id = ?").get(id) as { id: number };
      holdBatch(db, user, id, b.id, { hold: input.hold, note: input.holdNote }, now);
    }
    return id;
  }
  return openReport(db, user, {
    ...base, ownerId: owner.id, stage: input.stage, product: input.product, strength: "", maker: "", failed: wordsOf(db, p, 4000), against: input.against, placed: input.placed, releaseNumber: "", links: "", foundAt: "",
    stock: [{ batch: input.batch, quantity: input.quantity, unit: input.unit, expiry: "" }],
  }, now, from);
}

/** A record says which other reports are kept with it, and has their photos. */
function sayKept(db: Db, user: User, recordId: number, p: Report, now: string) {
  const entry = tell(db, actorOf(user), recordId, `${p.number} is kept with it`, `${p.by} reported the same, ${showTime(p.sent_at)}.`, { after: { report: p.number } }, now);
  keepPhotos(db, user, recordId, p, now, entry);
}

/** The photos of the report are evidence of the record, by the same fingerprint: the file is kept once. */
function keepPhotos(db: Db, user: User, recordId: number, p: Report, now: string, entry?: number) {
  const photos = [p.photo_sha256, ...notesOf(db, p.id).map((n) => n.photo_sha256)].filter((s): s is string => !!s);
  if (!photos.length) return;
  const at = entry ?? tell(db, actorOf(user), recordId, photos.length > 1 ? "The photos of the report" : "The photo of the report", `From ${p.number}, taken by ${p.by}.`, { after: { photos } }, now);
  [...new Set(photos)].forEach((sha256, n) => keepEvidence(db, user, recordId, null, { title: `${p.number}, photo ${n + 1}`, sha256, url: null, documentId: null }, at, now));
}

/** What Pharmacovigilance did before the report was sorted is on its complaint from the first moment. */
function carryPv(db: Db, user: User, recordId: number, p: Report, now: string) {
  const q = questionOnReport(db, p.id);
  if (!q) return;
  const told = stepsOf(db, q.id)[0];
  if (told) writePvStep(db, user, recordId, "pv_told", told.at, told.kind === "opened" ? `${told.by} opened it in AEGIS.` : `${told.who} was called.`, now);
  const a = answersOf(db, q.id).at(-1);
  // What Quality wrote for them on an earlier complaint of this report stands too, as long as it answers all the harm that was told.
  if (q.by_hand && !waits(q)) writePvStep(db, user, recordId, "pv_answer", q.by_hand, `Written by Quality on an earlier complaint. ${q.by_hand_detail}`, now, q.by_hand_said ?? "");
  else if (a) writePvStep(db, user, recordId, "pv_answer", a.at, `${a.by}: ${answerSaid(a)}.${a.case_no ? ` Its number is ${a.case_no}.` : ""}${a.reason ? ` ${a.reason}` : ""}`, now);
}

/** The level a record was sorted at, with the line written for it: its class form starts from them. */
export function levelOf(db: Db, recordId: number): { level: Level; words: string; report: string } | null {
  return (db.prepare("SELECT s.level, s.words, p.number AS report FROM report_sorts s JOIN reports p ON p.id = s.report_id WHERE s.record_id = ?").get(recordId) as { level: Level; words: string; report: string } | undefined) ?? null;
}
/** Every report this record answers: the one it was sorted from, and those kept with it. */
export function reportsOfRecord(db: Db, recordId: number): Report[] {
  const first = db.prepare("SELECT report_id AS id FROM report_sorts WHERE record_id = ?").get(recordId) as { id: number } | undefined;
  if (!first) return [];
  return [reportById(db, first.id) as Report, ...keptWith(db, first.id)];
}

