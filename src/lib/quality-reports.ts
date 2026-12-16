import { CAPA_PRIORITIES, CATEGORIES, listCapas, plansOf, SOURCES, type CapaLine } from "./capa.ts";
import { CHANGE_TYPES, CLASSES, EMERGENCY_DAYS, listChanges, type ChangeLine } from "./change-control.ts";
import type { Period } from "./issue-reports.ts";
import { ACTION_STATES, actionName, extensionsOf, recordHref, STATES, type Next } from "./quality-record.ts";
import type { Db } from "./store/db.ts";
import { addDays, addWorkingDays, showDate } from "./time.ts";
import type { User } from "./users.ts";

/**
 * CA-08 and CC-09: the two logs and the figures QAS007 and QAS008 ask for every quarter. Each is read from the records
 * when it is run. The days a report covers are the days the CAPA was opened, or the change proposed.
 */
type Row = { cells: string[]; href?: string; late?: boolean };

const within = <T extends { opened_on: string }>(rows: T[], p: Period) => rows.filter((r) => (!p.from || r.opened_on >= p.from) && (!p.to || r.opened_on <= p.to)).reverse();
const capas = (db: Db, user: User, p: Period, today: string) => within(listCapas(db, user, { view: "all" }, today), p);
const changes = (db: Db, user: User, p: Period, today: string) => within(listChanges(db, user, { view: "all" }, today), p);
const nextText = (n: Next | null) => (n ? `${n.who}: ${n.what}${n.due ? `, due ${showDate(n.due)}` : ""}` : "");
const of = (n: number, all: number) => (all ? `${n} of ${all}` : "None yet");

export const CAPA_COLUMNS = ["CAPA", "Problem", "Source", "Priority", "Owner", "Stage", "Next step"];
export function capaRows(db: Db, user: User, p: Period, today: string): Row[] {
  return capas(db, user, p, today).map((r) => ({
    href: recordHref(r), late: !!r.next?.late || r.overdue.length > 0,
    cells: [r.number, r.title, `${SOURCES[r.source]}, ${r.source_ref}`, CAPA_PRIORITIES[r.priority], r.owner, STATES[r.state], nextText(r.next)],
  }));
}

export const CAPA_ACTION_COLUMNS = ["Action", "What is done", "Owner", "Status", "Due", "Reported", "More time"];
export function capaActionRows(db: Db, user: User, p: Period, today: string): Row[] {
  return capas(db, user, p, today).flatMap((r) => r.actions.filter((a) => a.status !== "draft").map((a) => {
    const late = a.status === "open" && a.due_on < today;
    return { href: recordHref(r, "actions"), late, cells: [actionName(r, a), a.text, a.owner, late ? "Overdue" : ACTION_STATES[a.status], showDate(a.due_on), showDate(a.reported_on), a.granted ? `${a.granted}, first due ${showDate(a.first_due_on)}` : ""] };
  }));
}

/** The figures of a set of CAPAs, the same for the company, a department and a kind of cause. */
function capaCounts(rows: CapaLine[], today: string) {
  const actions = rows.flatMap((r) => r.actions).filter((a) => a.status !== "draft" && a.status !== "withdrawn");
  const verified = actions.filter((a) => a.status === "verified");
  return {
    opened: rows.length, closed: rows.filter((r) => r.state === "closed").length, open: rows.filter((r) => !r.closed_on).length,
    verified: verified.length, onTime: verified.filter((a) => (a.reported_on as string) <= a.due_on).length, overdue: actions.filter((a) => a.status === "open" && a.due_on < today).length,
  };
}

export const FIGURE_COLUMNS = ["Figure", "Value", "What it counts"];
export function capaFigures(db: Db, user: User, p: Period, today: string): Row[] {
  const rows = capas(db, user, p, today);
  const n = capaCounts(rows, today);
  const first = rows.flatMap((r) => plansOf(db, r.id).filter((x) => x.rev === 1 && x.checked_on));
  const extensions = rows.flatMap((r) => extensionsOf(db, r.id));
  const out: Row[] = [
    ["Opened", String(n.opened), "CAPAs opened in these days"],
    ["Closed", String(n.closed), "Of those, closed after a check that showed they worked"],
    ["Still open", String(n.open), "Of those, not closed and not cancelled"],
    ["Actions done on time", of(n.onTime, n.verified), "Verified actions reported on or before their due date"],
    ["Actions overdue", String(n.overdue), "Open actions past their due date today"],
    ["Extensions", String(extensions.filter((e) => e.granted === 1).length), `Granted. ${extensions.length} asked for`],
    ["Effective at the first check", of(first.filter((x) => x.effective === 1).length, first.length), "Plans whose first check showed that they worked"],
  ].map((cells) => ({ cells }));
  const group = (title: string, names: [string, CapaLine[]][]) => {
    for (const [name, list] of names) {
      if (!list.length) continue;
      const c = capaCounts(list, today);
      out.push({ cells: [`${title}: ${name}`, String(c.opened), `${c.closed} closed. Actions on time: ${of(c.onTime, c.verified).toLowerCase()}. Overdue: ${c.overdue}`] });
    }
  };
  group("Department", [...new Set(rows.map((r) => r.department_name))].sort().map((d) => [d, rows.filter((r) => r.department_name === d)]));
  group("Cause", Object.entries(CATEGORIES).map(([k, name]) => [name, rows.filter((r) => r.plan.category === k)]));
  return out;
}

export const CHANGE_COLUMNS = ["Change", "Title", "Type", "Class", "Owner", "Proposed", "Stage", "In effect", "Next step"];
export function changeRows(db: Db, user: User, p: Period, today: string): Row[] {
  return changes(db, user, p, today).map((r) => ({
    href: recordHref(r), late: !!r.next?.late || r.overdue.length > 0,
    cells: [r.number, r.title, CHANGE_TYPES[r.change.type], r.change.class ? CLASSES[r.change.class] : "Not yet", r.owner, showDate(r.opened_on), STATES[r.state], showDate(r.change.in_effect_on), nextText(r.next)],
  }));
}

export function changeFigures(db: Db, user: User, p: Period, today: string): Row[] {
  const rows = changes(db, user, p, today);
  const count = (test: (r: ChangeLine) => unknown) => rows.filter(test).length;
  const classed = rows.filter((r) => r.change.classified_on);
  const emergencies = rows.filter((r) => r.change.emergency_on);
  const reviewed = rows.filter((r) => r.change.reviewed_on);
  const actions = rows.flatMap((r) => r.actions).filter((a) => a.status === "verified");
  const closed = rows.filter((r) => r.state === "closed");
  const lastAction = (r: ChangeLine) => [...r.actions.map((a) => a.reported_on ?? ""), r.change.reviewed_on as string].sort().at(-1) as string;
  return [
    ["Proposed", String(rows.length), "Changes proposed in these days"],
    ["Major", String(count((r) => r.change.class === "major")), "Of those, classified major"],
    ["Minor", String(count((r) => r.change.class === "minor")), "Of those, classified minor"],
    ["Not accepted or withdrawn", String(count((r) => r.state === "rejected" || r.state === "withdrawn")), "Ended before they were made"],
    ["In effect", String(count((r) => r.change.in_effect_on)), "Made, whether or not they are closed yet"],
    ["Classified within 5 working days", of(classed.filter((r) => (r.change.classified_on as string) <= addWorkingDays(r.opened_on, 5)).length, classed.length), "From the day each was proposed"],
    ["Approved as an emergency", String(emergencies.length), `${of(emergencies.filter((r) => r.change.decided_on && r.change.decided_on <= addWorkingDays(r.change.emergency_on as string, EMERGENCY_DAYS)).length, emergencies.length)} with every paper within ${EMERGENCY_DAYS} working days`],
    ["Actions done on time", of(actions.filter((a) => (a.reported_on as string) <= a.due_on).length, actions.length), "Verified actions reported on or before their due date"],
    ["Did what they were meant to", of(reviewed.filter((r) => r.change.worked === 1).length, reviewed.length), "Changes whose review showed that they worked"],
    ["Closed within 30 days", of(closed.filter((r) => (r.closed_on as string) <= addDays(lastAction(r), 30)).length, closed.length), "From the last action or the review, whichever came later"],
  ].map((cells) => ({ cells }));
}
