import { audit, SYSTEM } from "./audit.ts";
import { signsIn } from "./one-owner.ts";
import type { Db } from "./store/db.ts";
import type { Because } from "./store/report-schema.ts";
import { addHours, cairoDay, fromCairo, nowIso } from "./time.ts";
import { can, getUser, isPv, type Role, type User } from "./users.ts";

/**
 * RP-05, RP-06: the one question that is put to Pharmacovigilance: is this a safety case? It is asked in the same moment
 * somebody reports that a person was unwell or hurt, before Quality has read it, and it stands until the QPPV or the deputy
 * answers it. Nobody else answers it, and nobody waits for it: Quality goes on with the report meanwhile.
 *
 * This file says who has the question now and how it stands. What changes it is in safety-work.ts.
 */

/** Nobody of Pharmacovigilance opened it for this long: Quality calls them. */
export const OPEN_HOURS = 2;
/** The deputy has it as well once the QPPV has had it for this long, and never before the end of the working day. */
export const DEPUTY_HOURS = 4;
const DAY_ENDS = "17:00";

export type Question = {
  id: number; report_id: number | null; record_id: number | null; because: Because; asked_at: string;
  /** The last harm that was told: the addition that told it, when it was not the report itself, and when. */
  harm_id: number | null; harm_at: string;
  /** Since when harm stands that nobody of theirs has opened and nobody called them about. Null when they know of all of it. */
  unheard_at: string | null;
  /** Who of them opened it, and whom Quality called, since the last harm was told. */
  opened_at: string | null; opened_by: number | null; opener: string | null; called_at: string | null; called: string | null;
  ceo_at: string | null; ceo_by: number | null; ceo_teller: string | null;
  /** What it is about, by its number: the report, or the complaint when nobody reported it here. */
  ref: string;
  /** The complaint it stands on, when there is one. */
  complaint_id: number | null; complaint: string | null; complaint_title: string | null;
  /** The last answer. */
  answer_id: number | null; safety_case: 0 | 1 | null; serious: 0 | 1 | null; case_no: string | null; answered_at: string | null; answered_by: number | null; answerer: string | null;
  /** The first harm that was added to the report after the last answer, and when. */
  again_id: number | null; again_at: string | null;
  /** Pharmacovigilance answered last outside AEGIS, and Quality wrote it on the complaint: when, which answer, and what they said. */
  by_hand: string | null; by_hand_said: string | null; by_hand_detail: string | null;
};

/** The complaint a question stands on: the one it was asked about, or the one its report became. */
const COMPLAINT = `COALESCE(q.record_id, (SELECT s.record_id FROM report_sorts s JOIN qa_records x ON x.id = s.record_id WHERE s.report_id = q.report_id AND x.kind = 'complaint' AND x.state <> 'withdrawn' ORDER BY s.no DESC LIMIT 1))`;
/** The answer Quality wrote for them on a complaint of it, while nobody of theirs could sign in: the one that came after their last. */
const BY_HAND = (what: string) => `(SELECT e.${what} FROM cp_events e WHERE (e.record_id = q.record_id OR e.record_id IN (SELECT s.record_id FROM report_sorts s WHERE s.report_id = q.report_id))
  AND e.kind = 'pv_answer' AND e.struck_at IS NULL AND e.at <> COALESCE(a.at, '') AND e.recorded_at > COALESCE(a.at, '') ORDER BY e.id DESC LIMIT 1)`;
const HARM = (what: string, after: string, first = false) => `(SELECT n.${what} FROM report_notes n WHERE n.report_id = q.report_id AND n.harm = 1 AND n.at > ${after} ORDER BY n.no${first ? "" : " DESC"} LIMIT 1)`;
const AGAIN = (what: string) => HARM(what, `COALESCE(${BY_HAND("recorded_at")}, a.at)`, true);
const HARM_AT = `COALESCE(${HARM("at", "q.asked_at")}, q.asked_at)`;
/** The last time they heard of it: they opened it, were called, or answered. */
const HEARD = `MAX(COALESCE((SELECT MAX(s.at) FROM safety_steps s WHERE s.question_id = q.id), ''), COALESCE(a.at, ''), COALESCE(${BY_HAND("recorded_at")}, ''))`;
/** The first opening, or the first call, since the last harm was told. */
const SINCE = (kind: "opened" | "called") => `(SELECT s.id FROM safety_steps s WHERE s.question_id = q.id AND s.kind = '${kind}' AND s.at >= ${HARM_AT} ORDER BY s.at, s.id LIMIT 1)`;
const SELECT = `SELECT q.*, ${HARM("id", "q.asked_at")} AS harm_id, ${HARM_AT} AS harm_at, CASE WHEN ${HEARD} = '' THEN q.asked_at ELSE ${HARM("at", HEARD, true)} END AS unheard_at,
  o.at AS opened_at, o.by_id AS opened_by, op.name AS opener, cl.at AS called_at, cl.who AS called, cw.name AS ceo_teller, COALESCE(p.number, c.number) AS ref, c.id AS complaint_id, c.number AS complaint, c.title AS complaint_title,
  a.id AS answer_id, a.safety_case, a.serious, a.case_no, a.at AS answered_at, a.by_id AS answered_by, ab.name AS answerer, ${AGAIN("id")} AS again_id, ${AGAIN("at")} AS again_at,
  ${BY_HAND("at")} AS by_hand, ${BY_HAND("ref")} AS by_hand_said, ${BY_HAND("detail")} AS by_hand_detail
  FROM safety_questions q LEFT JOIN reports p ON p.id = q.report_id LEFT JOIN qa_records c ON c.id = ${COMPLAINT}
  LEFT JOIN safety_answers a ON a.question_id = q.id AND a.no = (SELECT MAX(x.no) FROM safety_answers x WHERE x.question_id = q.id)
  LEFT JOIN safety_steps o ON o.id = ${SINCE("opened")} LEFT JOIN safety_steps cl ON cl.id = ${SINCE("called")}
  LEFT JOIN users op ON op.id = o.by_id LEFT JOIN users cw ON cw.id = q.ceo_by LEFT JOIN users ab ON ab.id = a.by_id`;

export const questionById = (db: Db, id: number) => (db.prepare(`${SELECT} WHERE q.id = ?`).get(id) as Question | undefined) ?? null;
export const questionOnReport = (db: Db, reportId: number) => (db.prepare(`${SELECT} WHERE q.report_id = ?`).get(reportId) as Question | undefined) ?? null;
/** The question a complaint waits on: its own, or the one of the report it came from. */
export const questionOnComplaint = (db: Db, recordId: number) =>
  (db.prepare(`${SELECT} WHERE q.record_id = ? OR q.report_id IN (SELECT s.report_id FROM report_sorts s WHERE s.record_id = ?) ORDER BY q.id DESC LIMIT 1`).get(recordId, recordId) as Question | undefined) ?? null;
/** The questions of the reports that are kept with the one this record came from: each is answered by itself. */
export const questionsKeptWith = (db: Db, recordId: number) => db.prepare(
  `${SELECT} WHERE q.report_id IN (SELECT j.report_id FROM report_sorts j JOIN report_sorts s ON s.report_id = j.joined_id
    WHERE s.record_id = ? AND s.no = (SELECT MAX(x.no) FROM report_sorts x WHERE x.report_id = s.report_id) AND j.no = (SELECT MAX(x.no) FROM report_sorts x WHERE x.report_id = j.report_id)) ORDER BY q.id`,
).all(recordId) as Question[];

/** Whether Pharmacovigilance still has to answer: never answered, or harm was added to the report since. */
export const waits = (q: Question): boolean => (q.answered_at === null && q.by_hand === null) || q.again_id !== null;
/** From when it waits: the clock starts when it was sent, never when somebody opened it. */
export const waitsSince = (q: Question): string => q.again_at ?? q.asked_at;

export const allQuestions = (db: Db): Question[] => db.prepare(`${SELECT} ORDER BY q.id DESC`).all() as Question[];
export const waitingQuestions = (db: Db): Question[] => allOf(db, "a.at IS NULL OR EXISTS (SELECT 1 FROM report_notes n WHERE n.report_id = q.report_id AND n.harm = 1 AND n.at > a.at)").filter(waits);
/** Answered as serious and the Chief Executive Officer not told yet; or a case with no number yet. */
export const questionsToFinish = (db: Db): Question[] => allOf(db, "a.safety_case = 1 OR EXISTS (SELECT 1 FROM cp_events e WHERE e.kind = 'pv_answer' AND e.ref <> '')").filter((q) => tellsCeo(q) || wantsNumber(q));
const allOf = (db: Db, where: string) => db.prepare(`${SELECT} WHERE ${where} ORDER BY q.id`).all() as Question[];

export type Answer = { id: number; no: number; safety_case: 0 | 1; serious: 0 | 1; reason: string; case_no: string; by_id: number; by: string; at: string };
export const answersOf = (db: Db, questionId: number) => db.prepare(
  "SELECT a.id, a.no, a.safety_case, a.serious, a.reason, a.case_no, a.by_id, u.name AS by, a.at FROM safety_answers a JOIN users u ON u.id = a.by_id WHERE a.question_id = ? ORDER BY a.no",
).all(questionId) as Answer[];
/** The three answers there are, as every screen, journal and audit record says them. */
export const ANSWERS = { serious: "A safety case, and serious", case: "A safety case, not serious", no: "Not a safety case" } as const;
export const answerSaid = (a: { safety_case: 0 | 1 | null; serious: 0 | 1 | null }): string => ANSWERS[a.safety_case ? (a.serious ? "serious" : "case") : "no"];
/** The answer that stands, whoever wrote it: serious, or not. */
export const isSerious = (q: Question): boolean => (q.by_hand ? q.by_hand_said === ANSWERS.serious : !!q.serious);
export const tellsCeo = (q: Question): boolean => isSerious(q) && !q.ceo_at;
/** Nobody told them yet, here or on the complaint it became. */
export const ceoToTell = (db: Db, q: Question): boolean => tellsCeo(q) && !(q.complaint_id !== null && !!db.prepare("SELECT 1 FROM cp_events WHERE record_id = ? AND kind = 'ceo_told' AND struck_at IS NULL").get(q.complaint_id));
export const wantsNumber = (q: Question): boolean => !q.by_hand && !!q.safety_case && !q.case_no;

/** Each time one of them opened it, and each time Quality called them, the first one first. */
export type SafetyStep = { id: number; kind: "opened" | "called"; who: string; by: string; at: string };
export const stepsOf = (db: Db, questionId: number) => db.prepare(
  "SELECT s.id, s.kind, s.who, u.name AS by, s.at FROM safety_steps s JOIN users u ON u.id = s.by_id WHERE s.question_id = ? ORDER BY s.at, s.id",
).all(questionId) as SafetyStep[];
/** Written once and never changed: `who` is whom Quality spoke to. */
export function writeStep(db: Db, questionId: number, kind: "opened" | "called", byId: number, at: string, who = "") {
  db.prepare("INSERT INTO safety_steps (question_id, kind, who, by_id, at) VALUES (?, ?, ?, ?, ?)").run(questionId, kind, who, byId, at);
}

// ── Who has it ──

export type PvPeople = { qppv: User[]; deputy: User[] };
export function pvPeople(db: Db): PvPeople {
  const of = (role: Role) => (db.prepare("SELECT r.user_id AS id FROM user_roles r JOIN users u ON u.id = r.user_id WHERE r.role = ? AND u.status = 'active' ORDER BY r.user_id").all(role) as { id: number }[]).map((r) => getUser(db, r.id)!).filter((u) => u.roles.includes(role));
  return { qppv: of("qppv"), deputy: of("qppv_deputy") };
}
const everyPv = (p: PvPeople): User[] => [...p.qppv, ...p.deputy.filter((d) => !p.qppv.some((q) => q.id === d.id))];
/** Whether anybody of Pharmacovigilance can sign in at all. */
export const pvSignsIn = (p: PvPeople): boolean => everyPv(p).some(signsIn);

/** When the deputy has it too: at five in the afternoon of that day, or four hours after it was sent, whichever comes later. */
export const deputyFrom = (since: string): string => [fromCairo(`${cairoDay(since)}T${DAY_ENDS}`)!, addHours(since, DEPUTY_HOURS)].sort()[1];

/**
 * Who has it now. The QPPV from the first minute, and the deputy as well from the hour above, or at once when the QPPV
 * cannot sign in. It never leaves the QPPV: both have it until one of them answers.
 */
export function whoHasIt(q: Question, p: PvPeople, now = nowIso()): User[] {
  return p.qppv.some(signsIn) && now < deputyFrom(waitsSince(q)) ? p.qppv : everyPv(p);
}
/** Quality calls when harm stands that nobody opened for two hours, or at once when nobody of Pharmacovigilance can sign in. */
export function toCall(q: Question, p: PvPeople, now = nowIso()): boolean {
  return waits(q) && q.unheard_at !== null && (!pvSignsIn(p) || now >= addHours(q.unheard_at, OPEN_HOURS));
}

/** The names of its two pieces of work in the lists, the question and the call: new names when more harm was told, so that it is told again. */
const named = (what: string, q: Pick<Question, "id" | "harm_id">): string => `${what}:${q.id}${q.harm_id ? `:${q.harm_id}` : ""}`;
export const questionKey = (q: Pick<Question, "id" | "harm_id">): string => named("safety", q);
export const callKey = (q: Pick<Question, "id" | "harm_id">): string => named("safety-call", q);

/** Who reads the questions: Pharmacovigilance, and the roles that read every record. */
export const readsSafety = (user: User): boolean => isPv(user) || can(user, "readEveryIssue");

// ── Asking ──

/** RP-05: asked once about a report or a complaint, inside the change that made it need asking. A complaint that came from a report is asked about there. */
export function askSafety(db: Db, about: { report: number } | { record: number }, ref: string, because: Because, at: string): boolean {
  const from = "record" in about ? (db.prepare("SELECT s.report_id, p.number FROM report_sorts s JOIN reports p ON p.id = s.report_id WHERE s.record_id = ?").get(about.record) as { report_id: number; number: string } | undefined) : undefined;
  const report = "report" in about ? about.report : (from?.report_id ?? null);
  const record = report === null && "record" in about ? about.record : null;
  if (db.prepare("SELECT 1 FROM safety_questions WHERE report_id = ? OR record_id = ?").get(report, record)) return false;
  db.prepare("INSERT INTO safety_questions (report_id, record_id, because, asked_at) VALUES (?, ?, ?, ?)").run(report, record, because, at);
  const about_ = from?.number ?? ref;
  audit(db, SYSTEM, { action: "Pharmacovigilance asked", entity: "safety", ref: about_, summary: `AEGIS asked Pharmacovigilance whether ${about_} is a safety case.`, after: { because, askedAt: at } }, at);
  return true;
}
