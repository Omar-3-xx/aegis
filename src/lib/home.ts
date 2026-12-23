import { countAr, dateIn, daysAr, weekdayIn, type Lang } from "./arabic.ts";
import { issueName, listIssues } from "./issue-manager.ts";
import { canRaise } from "./issue-workflow.ts";
import { passingOf } from "./not-mine.ts";
import { openDesk } from "./one-owner.ts";
import { onTheirWay, STAGE_LABELS, whereItStands, type Stage } from "./pack.ts";
import { isQuality, listRecords, recordHref, stateName, type Kind } from "./quality-record.ts";
import { reportsBy, STATE_SAID, standingOf, stateOf, titleOf, waitingReports } from "./report.ts";
import { readsSafety, waitingQuestions } from "./safety.ts";
import { LOGS } from "./screens.ts";
import type { Db } from "./store/db.ts";
import { addDays, cairoDay, daysBetween } from "./time.ts";
import { todoFor, type TodoItem } from "./todo.ts";
import { can, type User } from "./users.ts";
import { countOf } from "./words.ts";

export type Start = { href: string; name: string; about: string; ar?: { name: string; about: string } };

/**
 * GEN-06, RP-01: what a person may start. Whatever went wrong is reported behind one door, "Report it", and nobody has to know
 * what kind of problem it is; what is to be done differently is asked for before it happens. What Quality opens itself is on
 * Records, and a new document on Documents. A button is offered only when it leads somewhere.
 */
export function startsFor(user: User): { documents: Start[]; report: Start[]; ask: Start[]; quality: Start[] } {
  const works = canRaise(user);
  return {
    documents: can(user, "manageDocuments") ? [{ href: "/documents/new", name: "Write a new SOP", about: "Or a form, a policy or a manual" }] : [],
    report: works ? [{ href: "/report", name: "Report it", about: "Say what happened. Quality does the rest", ar: { name: "إبلاغ", about: "اكتب ما حدث، والجودة تتولى الباقي" } }] : [],
    ask: works
      ? [
          { href: "/navigator/change-control/new", name: "Propose a change", about: "Something should be done differently from now on", ar: { name: "اقتراح تغيير", about: "شيء يجب أن يتم بطريقة مختلفة من الآن" } },
          { href: "/navigator/deviations/new?planned=1", name: "Ask to do it differently once", about: "For a set time or a set batch, before it starts", ar: { name: "طلب استثناء مؤقت", about: "لمدة محددة أو تشغيلة محددة، قبل البدء" } },
          { href: "/documents/ask", name: "Ask for an SOP", about: "A new one, or a change to one you work by", ar: { name: "طلب SOP", about: "إجراء جديد، أو تعديل في إجراء تعمل به" } },
        ]
      : [],
    quality: isQuality(user)
      ? [
          { href: "/navigator/capa/new", name: "Open a CAPA", about: "Find the cause and correct it" },
          { href: "/navigator/recall/new", name: "Start a recall", about: "Take a batch back from the market" },
          { href: "/navigator/release/new", name: "Receive a batch", about: "Into quarantine, until Quality releases it" },
        ]
      : [],
  };
}

/**
 * GEN-06: the logs of Quality on its one page, each with what is open in it. Before them, for whoever reads them, what people
 * reported and still waits, and the questions to Pharmacovigilance. The Issue Manager is not one of them: every kind of
 * record Quality follows has a log of its own (IM-03).
 */
export function qualityLists(db: Db, user: User): { href: string; name: string; n: number }[] {
  const kinds: Record<string, Kind> = {
    Complaints: "complaint", Deviations: "deviation", CAPA: "capa", Changes: "change", Recalls: "recall", Audits: "audit", "Batch releases": "release", "Non-conformance": "nonconformance",
  };
  return [
    ...(can(user, "readEveryIssue") ? [{ href: "/reports", name: "What people reported", n: waitingReports(db).length }] : []),
    ...(readsSafety(user) ? [{ href: "/safety", name: "Safety questions", n: waitingQuestions(db).length }] : []),
    ...LOGS.map((l) => ({ href: l.href, name: l.label, n: listRecords(db, user, kinds[l.label]).length })),
  ];
}

/** RP-07: what became of what this person reported: who has its next step now, for as long as it is open and a month after. `who` is empty while only Quality as a whole has it. */
export type Reported = { key: string; number: string; title: string; href: string; on: string; open: boolean; state: string; who: string; ended: string | null };
const MONTH = 30;
const REPORTED: Kind[] = ["complaint", "nonconformance", "deviation", "change"];

export function reportedBy(db: Db, user: User, today = cairoDay(), list: TodoItem[] = todoFor(db, user, today)): Reported[] {
  /** Whoever has the next step, when this person's own list says it: they follow it, and it waits for them or for another. */
  const with_ = (number: string) => {
    const about = list.filter((i) => i.on?.[1] === number);
    if (about.some((i) => i.group === "incoming")) return user.name;
    const next = about.filter((i) => i.group === "outgoing").sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"))[0];
    return next ? next.with?.name ?? /^With (.+?): /.exec(next.detail)?.[1] : undefined;
  };
  const keep = (ended: string | null) => ended === null || ended >= addDays(today, -MONTH);
  // A report they sent is one line, by its own number: the record it became is Quality's, not another one of theirs.
  const reports = reportsBy(db, user.id).map((p) => {
    const s = standingOf(db, p);
    const state = stateOf(s);
    const ended = state === "finished" ? s.record!.closed_on : state === "answered" ? cairoDay(s.sort!.at) : null;
    return { key: `p${p.id}`, number: p.number, title: titleOf(p), href: `/report/${p.number}`, on: cairoDay(p.sent_at), open: !ended, state: STATE_SAID[state].en, who: with_(p.number) ?? s.record?.owner ?? "", ended };
  }).filter((p) => keep(p.ended));
  const became = new Set((db.prepare("SELECT s.record_id AS id FROM report_sorts s JOIN reports p ON p.id = s.report_id WHERE p.by_id = ? AND s.record_id IS NOT NULL").all(user.id) as { id: number }[]).map((r) => r.id));
  const records = REPORTED.flatMap((kind) => listRecords(db, user, kind, { view: "all" })).filter((r) => r.opened_by === user.id && !became.has(r.id) && keep(r.closed_on))
    .map((r) => ({ key: `r${r.id}`, number: r.number, title: r.title, href: recordHref(r), on: r.opened_on, open: !r.closed_at, state: stateName(r), who: with_(r.number) ?? r.owner, ended: r.closed_on }));
  const issues = listIssues(db, user, { view: "all" }, today).filter((i) => i.raised_by === user.id).map((i) => {
    const ended = i.closed_at ? cairoDay(i.closed_at) : null;
    return { key: `i${i.id}`, number: issueName(i), title: i.subject, href: `/navigator/issues/${i.id}`, on: cairoDay(i.raised_at), open: !ended, state: i.status, who: i.handler, ended };
  }).filter((i) => keep(i.ended));
  return [...reports, ...records, ...issues].sort((a, b) => Number(b.open) - Number(a.open) || b.on.localeCompare(a.on) || a.key.localeCompare(b.key));
}

/** The five stations of an SOP, and the one each stage stands at. */
export const STATIONS = ["Written", "Reviewed", "Signed", "Read", "In use"] as const;
const AT: Record<Stage, number> = { write: 0, send: 0, reviewing: 1, comments: 1, sign: 2, approved: 3 };

export type OnTheRoad = { code: string; title: string; at: number; says: string; who: string; late: boolean };
/** DC-32: every document on its way, for whoever moves them on: at which station it stands, and with whom. */
export function onTheRoad(db: Db, user: User, today = cairoDay()): OnTheRoad[] {
  if (!can(user, "manageDocuments")) return [];
  return onTheirWay(db, user).map((m) => {
    const w = whereItStands(db, m.issue, today);
    return { code: m.doc.code, title: m.doc.title, at: AT[m.stage], says: STAGE_LABELS[m.stage], who: w.who, late: w.late };
  }).sort((a, b) => Number(b.late) - Number(a.late) || a.code.localeCompare(b.code));
}

/**
 * GEN-06, GEN-14: Home is the whole job on one screen: the first thing to do, then the others, one line for each. It reads
 * the same list as the To Do (NV-05), so the two can never disagree, and gives each item the one word that says what its
 * button does.
 */
export type Task = TodoItem & {
  verb: string;
  /** GEN-15: someone else could have it, so "Not mine" is offered. */
  passable: boolean;
};
export type HomeLists = {
  /** What this person can do now: harm to a patient, then a recall, then the late and the soonest. */
  now: Task[];
  /** What others have, that this person waits for or could do. */
  waiting: TodoItem[];
  /** What AEGIS tells them, until they clear it. */
  news: TodoItem[];
  /** Their own reminders of a later day. */
  later: TodoItem[];
};

const VERBS: Record<string, string> = {
  "req-decide": "Read and decide", "req-start": "Start it", "periodic-owner": "Answer", periodic: "Decide",
  review: "Review", draft: "Write", send: "Send", comments: "Answer", settle: "Decide", replace: "Choose", unlock: "Unlock", back: "Give it", effect: "Decide", signature: "Confirm", paper: "Make it", "held-day": "Record it", "test-failed": "Arrange it", approve: "Sign and scan", feedback: "Answer", held: "Decide",
  "test-write": "Write", "test-approve": "Read and sign", "qa-verify": "Verify", "qa-assess": "Assess", "qa-time": "Decide", "cp-review": "Review", "au-review": "Review", "au-summary": "Write", "au-word": "Confirm", "br-review": "Review", "br-hold": "Decide", "dv-review": "Review",
  "report-sort": "Sort it", safety: "Read and answer", "safety-call": "Call them", "safety-ceo": "Confirm", "safety-case": "Write it", "safety-nobody": "See the roles",
  "pc-sign": "Sign for it", "pc-print": "Print", "pc-new": "Print", "pc-collect": "Collect", "pc-destroy": "Record it", "pc-stamp": "Stamp",
};

/** What the button of an item says. A step with no word of its own is opened. */
export function verbOf(item: Pick<TodoItem, "key" | "detail">): string {
  const kind = item.key.split(":")[0];
  // The test is asked about first: "Read it, then take its test" starts with Read, but its button opens the test.
  if (kind === "training") return /^Go on/.test(item.detail) ? "Go on with the test" : /test$/.test(item.detail) ? "Take the test" : /^Read/.test(item.detail) ? "Read and sign" : /^Test passed/.test(item.detail) ? "Sign" : "Open";
  return VERBS[kind] ?? "Open";
}

export function homeFor(db: Db, user: User, today = cairoDay()): HomeLists {
  const all = todoFor(db, user, today);
  const desk = openDesk(db);
  const soonest = (a: TodoItem, b: TodoItem) => a.first - b.first || Number(b.urgent) - Number(a.urgent) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.since.localeCompare(b.since);
  const due = (i: TodoItem) => i.due !== null && i.due <= today;
  return {
    now: all.filter((i) => i.group === "incoming" || (i.group === "reminders" && due(i))).sort(soonest).map((i) => ({ ...i, verb: verbOf(i), passable: !!passingOf(db, user, i, desk) })),
    waiting: all.filter((i) => i.group === "outgoing").sort(soonest),
    news: all.filter((i) => i.group === "notifications").sort((a, b) => b.since.localeCompare(a.since)),
    later: all.filter((i) => i.group === "reminders" && !due(i)).sort(soonest),
  };
}

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
/** "Three things to do." and "أمامك 3 أشياء.": the second half of the headline of Home. */
export function howMany(lang: Lang, n: number): string {
  if (lang === "ar") return n ? `أمامك ${countAr(n, "شيء واحد", "شيئان", "أشياء", "شيئًا")}.` : "لا شيء مطلوب منك الآن.";
  return n ? `${n < NUMBERS.length ? countOf(n, "thing").replace(/^\d/, (d) => NUMBERS[Number(d)]) : countOf(n, "thing")} to do.` : "Nothing waits for you.";
}

/** When a piece of work is due, in words; null when nothing says. */
export function dueWords(lang: Lang, item: Pick<TodoItem, "due" | "urgent">, today: string): { says: string; late: boolean } | null {
  const ar = lang === "ar";
  if (!item.due) return item.urgent ? { says: ar ? "الآن" : "Now", late: true } : null;
  const left = daysBetween(today, item.due);
  if (left < 0) return { says: ar ? `متأخر ${daysAr(-left)}` : `${countOf(-left, "day")} late`, late: true };
  if (left === 0) return { says: ar ? "آخر موعد اليوم" : "Due today", late: false };
  if (left === 1) return { says: ar ? "آخر موعد غدًا" : "Due tomorrow", late: false };
  return { says: left < 7 ? (ar ? `قبل ${weekdayIn(lang, item.due)}` : `By ${weekdayIn(lang, item.due)}`) : ar ? `قبل ${dateIn(lang, item.due)}` : `By ${dateIn(lang, item.due)}`, late: false };
}

/** The name a person is greeted by: a title keeps the name after it. */
export const greetedAs = (name: string): string => name.trim().split(/\s+/).slice(0, /^(dr|prof|eng)\.?$/i.test(name.trim().split(/\s+/)[0]) ? 2 : 1).join(" ");
