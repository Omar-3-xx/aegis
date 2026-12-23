import { forQuality, linesOf, nextReviewDue, openAccessReview } from "./access-review.ts";
import { isMine as auditMine, listAudits, monthName, reviewOf as auditReview, STEPS as AUDIT_STEPS, stepOpen, TYPES as AUDIT_TYPES, type AuditLine, type StepKind } from "./audit-record.ts";
import { listCapas } from "./capa.ts";
import { listChanges } from "./change-control.ts";
import { DEFECTS, dutyWith as complaintWith, isMine as complaintMine, listComplaints, reviewOf as complaintReview, type ComplaintLine } from "./complaint.ts";
import { CAUSES, dutyWith as dvWith, isMine as dvMine, listDeviations, trendOf, type Cause, type DvLine } from "./deviation.ts";
import { dueForReview, getDocument, getIssue } from "./documents.ts";
import { issueName, listIssues } from "./issue-manager.ts";
import { actionsOf } from "./issue-workflow.ts";
import { monthAfter, monthOf } from "./month-days.ts";
import { canNow, dutyWith as ncWith, isMine as ncMine, listReports, monthOfReports, repeatsOf as ncRepeats, type NcLine } from "./nonconformance.ts";
import { openDesk, type Hands } from "./one-owner.ts";
import { everyoneOnTheWay, whereItStands } from "./pack.ts";
import { APPROVER, isEnded, KIND, recordHref, stateName, type QaRecord } from "./quality-record.ts";
import type { Duty } from "./quality-steps.ts";
import { dutyWith as recallWith, isMine as recallMine, lastMock, listRecalls, TYPES as RECALL_TYPES, type RecallLine } from "./recall.ts";
import { dutyWith as releaseWith, isMine as releaseMine, listReleases, monthOfReleases } from "./release.ts";
import { allQuestions, ANSWERS, answerSaid, ceoToTell, pvPeople, waitingQuestions, waits, waitsSince, wantsNumber, whoHasIt, type Question } from "./safety.ts";
import { reviewStands } from "./sop-requests.ts";
import type { Db } from "./store/db.ts";
import { addDays, cairoDay, daysBetween, momentOf, nowIso, showDate } from "./time.ts";
import { allWorkOf } from "./todo.ts";
import { overdue } from "./training.ts";
import { trainingOfMonth, type Tally } from "./training-compliance.ts";
import { can, listUsers, type Role, type User } from "./users.ts";
import { countOf, namesOf } from "./words.ts";

/**
 * MN-01, MN-02: what the page of a month says: harm and recalls first, what is late and with whom, what came back, what waits
 * for a decision, what was closed and what comes next. Every line is read from the records, by the rule its own log is read
 * with, and every figure keeps the list it was counted from. Nobody writes in it.
 */

/** One line of a list a figure was counted from. */
export type MonthLine = { what: string; about: string; who: string; days: number | null; href: string };
/** Harm to a patient, or a recall: what it is, how far it has come, whether anything of it is late, and the day it ended when it is over. */
export type Danger = MonthLine & { late: boolean; ended: string | null };
export type CameBack = { what: string; times: number; numbers: string[]; about: string; href: string };
export type Ahead = { what: string; on: string; href: string };
/** What each of the four monthly reviews keeps with it (DV-12, CP-08, AU-10, RL-12). */
export type LogFigures = {
  complaints: ReturnType<typeof complaintReview>;
  deviations: ReturnType<typeof trendOf>;
  audits: ReturnType<typeof auditReview>;
  releases: ReturnType<typeof monthOfReleases>;
  nonconformance: ReturnType<typeof monthOfReports>;
};
export type MonthFigures = {
  month: string; readOn: string;
  danger: Danger[]; late: MonthLine[]; open: MonthLine[]; closed: MonthLine[]; cameBack: CameBack[]; decisions: MonthLine[]; ahead: Ahead[];
  /** How many people may decide. With none, nothing that waits can be decided, and the page says so. */
  deciders: number;
  training: Tally & { rows: { who: string; what: string; due: string; done: string | null }[] };
  logs: LogFigures;
};
/** What each figure at the top of the page opens. */
export const MONTH_LISTS = ["open", "late", "closed", "training"] as const;
export type MonthList = (typeof MONTH_LISTS)[number];

/** AEGIS reads what everybody of a role would read, to count it. It is no person: nothing is ever shown to it or written in its name. */
const readsAs = (role: Role) => ({ id: 0, hr_id: "", name: "AEGIS", email: null, job_title: "", department: null, manager_hr_id: null, status: "active", roles: [role] }) as unknown as User;
const EVERY = readsAs("quality_approver");
const NOBODY = `Nobody yet. It needs a ${APPROVER} who has no other part in it`;

type Line = QaRecord & { duties?: Duty[]; overdue: { no: number; text: string; due_on: string; owner_id: number }[]; next: { what: string; who: string; whoId: number | null; due: string | null; late: boolean } | null };
/** One late step of a record: what, with whom, and since when. */
type Step = { what: string; who: string; due: string };

/** Who has each thing at this moment, by the same rule as the lists of the people themselves (GEN-14). */
function whoReader(db: Db) {
  const desk = openDesk(db), people = new Map(listUsers(db).map((u) => [u.id, u]));
  const nameOf = (id: number): string => {
    const u = people.get(id);
    return !u ? "" : u.status === "active" ? u.name : `${u.name}, who left`;
  };
  const owner = (key: string, h: Hands) => desk.whose(key, h).owner;
  return {
    nameOf, owner,
    /** The Quality Approver who has a step only one of them can take: never whoever may not take it. */
    approver: (key: string, h: Omit<Hands, "right">): string => {
      const u = owner(key, { right: "approveQuality", ...h });
      return !u ? NOBODY : can(u, "approveQuality") ? `${u.name}, ${APPROVER}` : u.name;
    },
    /** The people a step waits for by name, or the office it waits for. */
    named: ({ who, ids }: { who: string; ids: number[] }): string => (ids.length ? ids.map(nameOf).join(", ") : who),
  };
}
type Who = ReturnType<typeof whoReader>;

export function figuresOf(db: Db, month: string, now = nowIso()): MonthFigures {
  const today = cairoDay(now), who = whoReader(db);
  const every = { view: "all" } as const;
  const complaints = listComplaints(db, EVERY, every, now), deviations = listDeviations(db, EVERY, every, now), audits = listAudits(db, EVERY, every, now);
  const releases = listReleases(db, EVERY, every, now), reports = listReports(db, EVERY, every, now), recalls = listRecalls(db, EVERY, every, now);
  const capas = listCapas(db, EVERY, every, today), changes = listChanges(db, EVERY, every, today);
  const all: Line[] = [...complaints, ...deviations, ...capas, ...changes, ...recalls, ...audits, ...releases, ...reports];
  const delegates = (db.prepare("SELECT user_id FROM br_delegates WHERE ended_at IS NULL").all() as { user_id: number }[]).map((r) => r.user_id);

  /**
   * A record whose steps have a limit: what is late on it, and with whom. A step nobody can take yet is not somebody's
   * lateness: what it waits for is.
   */
  const byDuty = <D extends Duty, L extends QaRecord & { duties: D[]; next: Line["next"] }>(key: string, rows: L[], of: {
    mine: (u: User, r: L, d: D) => boolean; with: (r: L, d: D) => { who: string; ids: number[] }; signs?: (d: D) => boolean; ready?: (r: L, d: D) => boolean;
  }): MonthLine[] => rows.filter((r) => !isEnded(r)).flatMap((r) => {
    const late = r.duties.filter((d) => !d.done && d.late), ready = late.filter((d) => of.ready?.(r, d) ?? true);
    const steps = ready.map((d): Step => {
      const signs = of.signs?.(d) ?? d.part === "approver", held = of.with(r, d);
      return { what: d.what, who: signs ? who.approver(`${key}:${r.id}:${d.key}`, { people: held.ids, when: (u) => of.mine(u, r, d) }) : who.named(held), due: cairoDay(d.due!) };
    });
    if (late.length && !ready.length && r.next) steps.push({ what: r.next.what, who: r.next.whoId ? who.nameOf(r.next.whoId) : r.next.who, due: late.map((d) => cairoDay(d.due!)).sort()[0] });
    return lateLine(r, steps, today);
  });
  /** A CAPA or a change: its overdue actions, and its own next step. */
  const byAction = (rows: Line[]) => rows.filter((r) => !isEnded(r)).flatMap((r) => lateLine(r, [
    ...r.overdue.map((a): Step => ({ what: `C${a.no}: ${a.text}`, who: who.nameOf(a.owner_id), due: a.due_on })),
    ...(r.next?.late && !r.overdue.some((a) => r.next!.what.startsWith(`C${a.no}: `))
      ? [{ what: r.next.what, who: r.next.who === APPROVER ? who.approver(`qa:${r.id}`, { when: (u) => u.id !== r.owner_id, on: [r.kind, r.number] }) : r.next.whoId ? who.nameOf(r.next.whoId) : r.next.who, due: r.next.due! }] : []),
  ], today));

  const missed = audits.filter((a) => dayMissed(a, today));
  const signs = (d: { role?: string | null }) => d.role === "approver";
  const counted: MonthLine[] = [
    ...byDuty("cp", complaints, { mine: complaintMine, with: complaintWith }), ...byDuty("dv", deviations, { mine: dvMine, with: dvWith }), ...byAction(capas), ...byAction(changes),
    ...byDuty("rc", recalls, { mine: recallMine, with: recallWith }),
    ...byDuty("au", audits.filter((a) => !missed.includes(a)), { mine: auditMine, with: (_, d) => ({ who: d.who, ids: d.role ? [] : d.ids }), signs, ready: (r, d) => d.key !== "plan" && (!Object.hasOwn(AUDIT_STEPS, d.key.split(":")[0]) || stepOpen(r, d.key.split(":")[0] as StepKind)) }),
    ...byDuty("br", releases, { mine: (u, r, d) => releaseMine(u, { ...r, delegates }, d), with: (r, d) => (d.part === "approver" ? { ...releaseWith(r, d), ids: delegates } : releaseWith(r, d)) }),
    ...byDuty("nc", reports, { mine: ncMine, with: ncWith, ready: canNow }),
    ...documentsLate(db, today, who), ...safetyLate(db, now, who), ...issuesLate(db, today, who), ...accessLate(db, today), ...trainingLate(db, today),
  ];
  const late = [...counted, ...listsLate(db, today, who, new Set([...counted, ...missed.map(named)].map((l) => place(l.href))))].sort((a, b) => b.days! - a.days! || a.what.localeCompare(b.what));
  const open = all.filter((r) => !isEnded(r) && !(r.kind === "audit" && notBegun(r as AuditLine)));

  return {
    month, readOn: today, danger: dangerOf(db, { complaints, deviations, recalls, reports }, month, today),
    // An audit whose day passed and was not held is the first line of all.
    late: [...missed.map((a): MonthLine => ({ ...named(a), about: `Its day, ${showDate(a.audit.starts_on)}, passed and it was not held`, who: who.nameOf(a.owner_id), days: daysBetween(a.audit.starts_on!, today) })), ...late],
    open: open.map((r) => ({ ...named(r), about: stateName(r), who: who.nameOf(r.owner_id), days: daysBetween(r.opened_on, today) })),
    closed: all.filter((r) => r.closed_on && monthOf(r.closed_on) === month).map((r) => ({ ...named(r), about: `${stateName(r)} on ${showDate(r.closed_on)}`, who: r.closer ?? r.owner, days: null })),
    cameBack: cameBack(db, { complaints, deviations, reports }, month), decisions: decisionsWaiting(db, today, who), deciders: listUsers(db).filter((u) => can(u, "approveQuality")).length,
    ahead: aheadOf(db, audits, monthAfter(month), today), training: trainingOfMonth(db, month, today),
    logs: {
      complaints: complaintReview(complaints), deviations: trendOf(deviations, `${month}-01`, `${month}-31`, today), audits: auditReview(db, audits, today), releases: monthOfReleases(releases, month), nonconformance: monthOfReports(reports, month),
    },
  };
}
const named = (r: QaRecord): Pick<MonthLine, "what" | "href"> => ({ what: `${r.number} ${r.title}`, href: recordHref(r) });
/** The page a line leads to, whatever part of it. */
const place = (href: string) => href.split(/[?#]/)[0].replace(/\/sort$/, "");
function lateLine(r: QaRecord, steps: Step[], today: string): MonthLine[] {
  if (!steps.length) return [];
  const [first, ...more] = [...steps].sort((a, b) => a.due.localeCompare(b.due));
  return [{ ...named(r), about: `${first.what}${more.length ? `, and ${countOf(more.length, "more step")}` : ""}`, who: [...new Set(steps.map((s) => s.who))].join("; "), days: daysBetween(first.due, today) }];
}

// ── What is late ──

const dayMissed = (a: AuditLine, today: string) => !isEnded(a) && a.state !== "planned" && !a.step("opening") && !!a.audit.starts_on && a.audit.starts_on < today;
/** An audit of the plan that is still to come is no open matter: it is with what comes next, and with what is late once a day of it passed. */
const notBegun = (a: AuditLine) => !a.step("opening") && !a.duties.some((d) => !d.done && d.late);

function documentsLate(db: Db, today: string, who: Who): MonthLine[] {
  const onTheWay = everyoneOnTheWay(db).flatMap(({ doc, issue }): MonthLine[] => {
    const w = whereItStands(db, issue, today);
    return w.late && w.due ? [{ what: `${doc.code} ${doc.title}`, about: issue.status === "approved" ? "Its day came, and it is not in use yet" : "Its review", who: w.who, days: daysBetween(w.due, today), href: `/documents/${doc.code}` }] : [];
  });
  const again = dueForReview(db, today, -1).flatMap((r): MonthLine[] => {
    const doc = getDocument(db, r.code)!, { request } = reviewStands(db, doc, getIssue(db, r.issue_id)!, today);
    return request ? [] : [{ what: `${r.code} ${r.title}`, about: "Its periodic review", who: who.approver(`periodic:${r.issue_id}`, { on: ["document", r.code] }), days: daysBetween(r.next_review_date, today), href: `/documents/${r.code}` }];
  });
  return [...onTheWay, ...again];
}

/** RP-05: a question about harm is answered on its own day, and the Chief Executive Officer is told of a serious case on the day of the answer. */
function safetyLate(db: Db, now: string, who: Who): MonthLine[] {
  const today = cairoDay(now), people = pvPeople(db);
  const asked = waitingQuestions(db).filter((q) => cairoDay(waitsSince(q)) < today).map((q): MonthLine => ({
    what: `${q.ref} Is this a safety case?`, about: q.opened_at ? "It was opened, and still needs its answer" : "Nobody of Pharmacovigilance has opened it", who: whoHasIt(q, people, now).map((u) => u.name).join(", ") || "Nobody of Pharmacovigilance can sign in",
    days: daysBetween(cairoDay(waitsSince(q)), today), href: `/safety/${q.id}`,
  }));
  const untold = casesOf(db).filter((q) => ceoToTell(db, q) && cairoDay(answeredAt(q)) < today).map((q): MonthLine => ({
    what: `${q.ref} A safety case, and serious`, about: "The Chief Executive Officer is not told yet", who: who.approver(`safety-ceo:${q.id}`, { on: ["safety", q.ref] }), days: daysBetween(cairoDay(answeredAt(q)), today), href: `/safety/${q.id}`,
  }));
  return [...asked, ...untold];
}

function issuesLate(db: Db, today: string, who: Who): MonthLine[] {
  return listIssues(db, EVERY, { view: "late" }, today).map((i): MonthLine => {
    const steps = actionsOf(db, i.id).filter((a) => a.status === "issued" && a.due_on && a.due_on < today).map((a): Step => ({ what: a.title, who: who.nameOf(a.owner_id), due: a.due_on! }));
    if (!steps.length) steps.push({ what: "Its target day passed", who: who.nameOf(i.handler_id), due: i.target_on });
    const [first, ...more] = steps.sort((a, b) => a.due.localeCompare(b.due));
    return { what: `${issueName(i)} ${i.subject}`, about: `${first.what}${more.length ? `, and ${countOf(more.length, "more action")}` : ""}`, who: [...new Set(steps.map((s) => s.who))].join("; "), days: daysBetween(first.due, today), href: `/navigator/issues/${i.id}` };
  });
}

function accessLate(db: Db, today: string): MonthLine[] {
  const r = openAccessReview(db);
  if (!r || r.due_on >= today) return [];
  const left = linesOf(db, r.id).filter((l) => !l.answer);
  return [{
    what: `${r.number} The access review`, about: left.length ? `The access of ${countOf(left.length, "person", "people")} is not confirmed yet` : "Everyone is confirmed, and it is not closed yet",
    who: some([...new Set(left.map((l) => (forQuality(l) ? "Quality" : (l.confirmer as string))))]) || "Quality", days: daysBetween(r.due_on, today), href: `/people/access-review/${r.id}`,
  }];
}
/** The first five names, and how many more. */
const some = (names: string[]) => (names.length > 6 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : namesOf(names));

/** Every late training is one line: whose it is stands in the list of overdue training, and here the first of them. */
function trainingLate(db: Db, today: string): MonthLine[] {
  const rows = overdue(db, today), names = [...new Set(rows.map((r) => r.name))];
  return rows.length ? [{ what: `The training of ${countOf(names.length, "person", "people")}`, about: `${countOf(rows.length, "training")} past ${rows.length === 1 ? "its" : "their"} day. The oldest is ${rows[0].title}`, who: some(names), days: daysBetween(rows[0].due_on, today), href: "/training" }] : [];
}

/** What else is past its day in the lists of Quality: reports not sorted, requests, feedback, the mock recall, the plan of the audits and its summary, the access review. */
function listsLate(db: Db, today: string, who: Who, told: Set<string>): MonthLine[] {
  const seen = new Set<string>();
  // Each role by itself: nobody who holds two of them is given all that each one is.
  return (["quality_approver", "document_controller", "system_admin"] as const).flatMap((role) => allWorkOf(db, readsAs(role), today, momentOf(today)))
    .filter((i) => i.group === "incoming" && !!i.due && i.due < today && !!i.hands && i.module !== "Training" && i.module !== "Month" && !told.has(place(i.href)) && !seen.has(i.key) && !!seen.add(i.key))
    .map((i): MonthLine => ({ what: i.title, about: i.detail, who: who.owner(i.key, i.hands!)?.name ?? NOBODY, days: daysBetween(i.due!, today), href: i.href }));
}

// ── Harm and recalls ──

const saidCase = (q: Question) => (q.by_hand ? q.by_hand_said !== ANSWERS.no : q.safety_case === 1);
const answeredAt = (q: Question) => (q.by_hand ?? q.answered_at) as string;
/** The questions Pharmacovigilance answered with "a safety case". */
const casesOf = (db: Db) => allQuestions(db).filter((q) => !waits(q) && saidCase(q));

/**
 * What may hurt a patient, or did since the month began: a recall, a question Pharmacovigilance has not answered or answered
 * with a safety case, what was classed critical, and stock that may be falsified. The same event is told once, by the first of these.
 */
function dangerOf(db: Db, of: { complaints: ComplaintLine[]; deviations: DvLine[]; recalls: RecallLine[]; reports: NcLine[] }, month: string, today: string): Danger[] {
  type Event = Danger & { number: string; refs: string[] };
  const from = `${month}-01`;
  const since = (r: QaRecord) => !isEnded(r) || (r.state === "closed" && r.closed_on! >= from);
  const said = (...parts: (string | false)[]) => parts.filter(Boolean).join(". ");
  const event = (r: Line & { duties: Duty[] }, about: string, refs: string[] = []): Event => ({
    ...named(r), number: r.number, refs: [r.number, ...refs], who: r.next?.who ?? r.owner, days: isEnded(r) ? null : daysBetween(r.opened_on, today), late: !isEnded(r) && r.duties.some((d) => !d.done && d.late), ended: isEnded(r) ? r.closed_on : null,
    about: said(about, !!r.next && !isEnded(r) && `Next: ${r.next.what}${r.next.due ? `, by ${showDate(r.next.due)}` : ""}`),
  });
  const packs = (r: RecallLine) => {
    const sum = (k: "sent" | "recovered" | "held" | "used" | "unknown") => r.balance.reduce((n, b) => n + b[k], 0), n = (x: number) => x.toLocaleString("en");
    const [sent, held, used, unknown] = [sum("sent"), sum("held"), sum("used"), sum("unknown")];
    if (!sent) return "How many packs went out is not written yet";
    const rest = [held ? `${n(held)} are held by customers` : "", used ? `${n(used)} were used` : "", unknown ? `${n(unknown)} are not found yet` : ""].filter(Boolean);
    return `${n(sum("recovered"))} of ${n(sent)} packs are back${rest.length ? `. ${namesOf(rest)}` : ""}`;
  };
  const inText = (text: string) => text.toUpperCase().match(/\b[A-Z]{2,4}-\d{4}-\d{3,}\b/g) ?? [];
  const ASKED = "Pharmacovigilance has not answered it yet";
  const question = (q: Question, about: string, more: Pick<Event, "days" | "late" | "ended">): Event => ({
    what: `${q.ref} ${about === ASKED ? "Is this a safety case?" : "It is a safety case"}`, number: q.ref, refs: [q.ref, ...(q.complaint ? [q.complaint] : [])], about, who: "Pharmacovigilance", href: `/safety/${q.id}`, ...more,
  });
  const events: Event[] = [
    ...of.recalls.filter((r) => r.recall.type !== "mock" && since(r)).map((r) => event(r, r.decision?.recall ? said("A recall", packs(r)) : r.recall.type === "voluntary" ? "A recall is being considered, and is not decided" : said(RECALL_TYPES[r.recall.type], packs(r)), inText(r.recall.source_ref))),
    ...waitingQuestions(db).map((q) => question(q, ASKED, { days: daysBetween(cairoDay(waitsSince(q)), today), late: cairoDay(waitsSince(q)) < today, ended: null })),
    ...casesOf(db).filter((q) => ceoToTell(db, q) || wantsNumber(q) || cairoDay(answeredAt(q)) >= from).map((q) => question(q, said(q.by_hand ? (q.by_hand_said ?? "") : answerSaid(q), ceoToTell(db, q) && "The Chief Executive Officer is not told yet"), {
      days: null, late: ceoToTell(db, q) && cairoDay(answeredAt(q)) < today, ended: ceoToTell(db, q) || wantsNumber(q) ? null : cairoDay(answeredAt(q)),
    })),
    ...of.complaints.filter((r) => r.class?.class === "critical" && since(r)).map((r) => event(r, "A critical complaint")),
    ...of.deviations.filter((r) => r.class?.class === "critical" && since(r)).map((r) => event(r, "A critical deviation")),
    ...of.reports.filter((r) => r.report.stage === "falsified" && since(r)).map((r) => event(r, "Stock that may be falsified")),
  ];
  const told: Event[][] = [];
  for (const e of events) {
    const same = told.filter((g) => g.some((x) => x.refs.some((ref) => e.refs.includes(ref))));
    if (!same.length) told.push([e]);
    else {
      // It ties what stood apart until now: they are one event as well.
      const first = same[0];
      for (const g of same.slice(1)) first.push(...told.splice(told.indexOf(g), 1)[0]);
      first.push(e);
    }
  }
  return told.map((g): Danger => {
    const { what, about, who, days, href, number } = g[0];
    const others = [...new Set(g.map((x) => x.number))].filter((n) => n !== number), running = g.filter((x) => !x.ended);
    return { what, about: others.length ? `${about}. The same event: ${namesOf(others)}` : about, who, days, href, late: g.some((x) => x.late), ended: running.length ? null : g.map((x) => x.ended!).sort().at(-1)! };
  });
}

// ── What came back, what waits for a decision, and what comes next ──

/** The same thing more than once within twelve months, as each log says it, told once: what is common to them, and every CAPA of any of them. */
function cameBack(db: Db, of: { complaints: ComplaintLine[]; deviations: DvLine[]; reports: NcLine[] }, month: string): CameBack[] {
  const seen = (r: QaRecord) => r.state !== "withdrawn" && r.state !== "rejected" && (!isEnded(r) || monthOf(r.opened_on) === month || monthOf(r.closed_on ?? "") === month);
  type Log = QaRecord & { capas: string[]; step: (kind: "covered") => { ref: string } | undefined };
  const out: CameBack[] = [];
  const add = <L extends Log>(rows: L[], earlier: (r: L) => string[], common: (r: L) => string) => {
    const told = new Set<string>(), by = new Map(rows.map((r) => [r.number, r]));
    for (const r of rows.filter(seen).sort((a, b) => b.id - a.id)) {
      const before = earlier(r);
      if (!before.length || told.has(r.number)) continue;
      const numbers = [...before, r.number];
      numbers.forEach((n) => told.add(n));
      const group = numbers.map((n) => by.get(n)).filter((x): x is L => !!x);
      const opened = group.flatMap((x) => x.capas.map((c) => `${c} was opened for ${x.number}`)), covers = group.flatMap((x) => (x.step("covered") ? [`${x.step("covered")!.ref} covers ${x.number}`] : []));
      out.push({ what: common(r), href: recordHref(r), times: numbers.length, numbers, about: [...opened, ...covers].join(". ") || "No CAPA was opened for any of them" });
    }
  };
  add(of.complaints, (r) => r.repeats, (r) => `${DEFECTS[r.class!.defect].label}: ${r.complaint.product}`);
  // DV-14: where a Quality Approver answered that it does not repeat an earlier one, it did not come back.
  const unlike = (r: DvLine, n: string) => r.repeatAnswers.filter((a) => a.earlier.includes(n)).at(-1)?.same === 0;
  add(of.deviations, (r) => r.repeats.filter((n) => !unlike(r, n)), (r) => `A deviation in ${r.department_name} caused by ${CAUSES[r.dev.investigation.category as Cause].toLowerCase()}`);
  add(of.reports, (r) => ncRepeats(db, r), (r) => `Stock of ${r.report.maker} that was not right`);
  return out.sort((a, b) => b.times - a.times || a.what.localeCompare(b.what));
}

/** Telling somebody, and the last day at the Authority, are no decisions; the page itself is none either. */
const NO_DECISION = /^(month-|safety-|to-authority:)/;
/** What waits for the word of a Quality Approver, wherever it is in AEGIS, with whoever has it: also when nobody can give it. */
function decisionsWaiting(db: Db, today: string, who: Who): MonthLine[] {
  return allWorkOf(db, EVERY, today, momentOf(today)).filter((i) => i.group === "incoming" && i.hands?.right === "approveQuality" && !NO_DECISION.test(i.key))
    // Its last day, and no count of days: a list knows since when the record is there, not since when it waits for this word.
    .map((i): MonthLine => ({ what: i.title, about: `${i.detail}${i.due ? `, by ${showDate(i.due)}` : ""}`, who: who.owner(i.key, i.hands!)?.name ?? NOBODY, days: null, href: i.href }));
}

/** What is planned for the month after, and what falls due in it. */
function aheadOf(db: Db, audits: AuditLine[], month: string, today: string): Ahead[] {
  const inMonth = (day: string | null | undefined): day is string => !!day && monthOf(day) === month;
  const mock = lastMock(db);
  // Before the first one, no day is known for it: that it was never held is with the System Administrators.
  const access = db.prepare("SELECT 1 FROM ar_reviews LIMIT 1").get() && !openAccessReview(db) ? nextReviewDue(db, today) : null;
  return [
    ...audits.filter((a) => !isEnded(a) && !a.step("opening") && (inMonth(a.audit.starts_on) || (!a.audit.starts_on && a.audit.plan_year && a.audit.month && `${a.audit.plan_year}-${String(a.audit.month).padStart(2, "0")}` === month)))
      .map((a) => ({ what: `${AUDIT_TYPES[a.audit.type]}: ${a.audit.area}`, on: a.audit.starts_on ? showDate(a.audit.starts_on) : monthName(a.audit.month!), href: recordHref(a) })),
    ...dueForReview(db, addDays(`${monthAfter(month)}-01`, -1), 0).filter((d) => inMonth(d.next_review_date)).map((d) => ({ what: `${d.code} ${d.title} is reviewed again`, on: showDate(d.next_review_date), href: `/documents/${d.code}` })),
    ...(inMonth(access) ? [{ what: "The access review", on: showDate(access), href: "/people/access-review" }] : []),
    ...(mock && inMonth(mock.due) ? [{ what: "The yearly mock recall", on: showDate(mock.due), href: KIND.recall.path }] : []),
  ];
}
