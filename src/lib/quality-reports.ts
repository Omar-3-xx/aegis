import { changesOf, countAudits, LEVELS, plans, ratingsOf } from "./audit-plan.ts";
import { answerDue, findingName, findingState, FINDING_STATES, GRADES, listAudits, listFindings, monthName, TYPES as AUDIT_TYPES, type AuditLine, type Grade } from "./audit-record.ts";
import { CAPA_PRIORITIES, CATEGORIES, listCapas, plansOf, SOURCES, type CapaLine } from "./capa.ts";
import { CHANGE_TYPES, CLASSES, EMERGENCY_DAYS, listChanges, type ChangeLine } from "./change-control.ts";
import { CLASSES as COMPLAINT_CLASSES, COMPLAINERS, DEFECTS, KINDS, listComplaints, RECALLING, type ComplaintLine, type StepKind } from "./complaint.ts";
import type { Period } from "./issue-reports.ts";
import { ACTION_STATES, actionName, extensionsOf, recordHref, STATES, type Next } from "./quality-record.ts";
import { CLASSES as RECALL_CLASSES, gapsOf, listRecalls, lastMock, STOP_HOURS, TYPES, type RecallLine } from "./recall.ts";
import { checkDue, contacts } from "./recall-contacts.ts";
import { DISPOSITIONS, listReports, PLACES, STAGES, type NcLine } from "./nonconformance.ts";
import { CAUSES, CLASSES as DV_CLASSES, DECISIONS as DV_DECISIONS, isOverdue, listDeviations, ORIGINS, trendOf, type Cause, type DvLine } from "./deviation.ts";
import { DECISIONS, listReleases, type ReleaseLine } from "./release.ts";
import type { Duty } from "./quality-steps.ts";
import type { Db } from "./store/db.ts";
import { addDays, addWorkingDays, cairoDay, daysBetween, showDate } from "./time.ts";
import type { User } from "./users.ts";

/**
 * CA-08, CC-09, CP-09, RC-10, AU-10 and RL-12: the logs, the figures QAS007, QAS008 and QAS009 ask for every quarter, how the recalls
 * kept to the limits of QAS010, and the findings and figures of the audits of QAS011. Each is read from the records when it is
 * run. The days a report covers are the days the CAPA or the recall was opened, the change proposed, the complaint received,
 * the audit held, the finding written, the batch received, the non-conformance found, or the deviation reported.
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

/** Of those where it was done, or its limit has passed, how many did it in time. One that waits and is late counts as missed. */
const inTimeOf = (list: { duties: Duty[] }[], key: string) => {
  const done = list.flatMap((r) => r.duties.filter((d) => d.key === key && d.due && (d.done || d.late)));
  return of(done.filter((d) => !d.late).length, done.length);
};

// ── Complaints (CP-09) ──

const complaints = (db: Db, user: User, p: Period) => listComplaints(db, user, { view: "all" }).filter((r) => {
  const on = cairoDay(r.complaint.received_at);
  return (!p.from || on >= p.from) && (!p.to || on <= p.to);
}).sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true }));

/** The columns of the Complaint Log on paper, QAS009-F02, with what comes next. */
export const COMPLAINT_COLUMNS = ["Number", "Received", "Product and batch", "Kind and class", "Notices", "Result", "Actions", "Stage", "Next step"];
export function complaintRows(db: Db, user: User, p: Period): Row[] {
  const told: [StepKind, string][] = [["authority", "The Authority"], ["maker_told", "Manufacturer"], ["pv_told", "Pharmacovigilance"], ["ceo_told", "Chief Executive Officer"]];
  const lines = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(". ");
  return complaints(db, user, p).map((r) => {
    const { complaint: c, class: k, decision: d } = r;
    return {
      href: recordHref(r), late: r.duties.some((x) => !x.done && x.late),
      cells: [
        r.number, `${showDate(cairoDay(c.received_at))}. ${COMPLAINERS[c.from_kind]}`, lines([c.product, c.strength].filter(Boolean).join(" "), c.batch && `Batch ${c.batch}`, c.expiry && `Expiry ${c.expiry}`, c.maker), k ? `${KINDS[k.kind]}. ${COMPLAINT_CLASSES[k.class]}` : "Not yet",
        told.filter(([s]) => r.step(s)).map(([s, name]) => `${name}: ${showDate(cairoDay(r.step(s)!.at))}`).join(". "), d ? lines(d.justified ? "Justified" : "Not justified", c.findings.cause) : "Not yet",
        d ? lines(r.capas.length ? r.capas.join(", ") : r.step("covered")?.ref, d.recall === "recall" ? r.recalls.join(", ") || "Recall to be opened" : d.recall === "considered" ? "Recall considered" : "No recall") : "", STATES[r.state], nextText(r.next),
      ],
    };
  });
}

/** The summary of every quarter: by product, manufacturer, kind and class, what came back, and how the times were kept (QAS009, step 8). */
export function complaintFigures(db: Db, user: User, p: Period): Row[] {
  const rows = complaints(db, user, p).filter((r) => r.state !== "withdrawn");
  const withdrawn = complaints(db, user, p).length - rows.length;
  const decided = rows.filter((r) => r.decision);
  const count = (test: (r: ComplaintLine) => unknown) => String(rows.filter(test).length);
  const out: Row[] = [
    ["Received", String(rows.length), `Complaints received in these days${withdrawn ? `. ${withdrawn} more withdrawn` : ""}`],
    ...Object.entries(COMPLAINT_CLASSES).map(([k, name]) => [name, count((r) => r.class?.class === k), "Of those, in this class"]),
    ...Object.entries(KINDS).map(([k, name]) => [name, count((r) => r.class?.kind === k), "Of those, of this kind"]),
    ["Justified", of(decided.filter((r) => r.decision?.justified).length, decided.length), "Of those decided"],
    ["Came back", count((r) => r.repeats.length), "The same defect on the same product within twelve months"],
    ["With harm or no effect", count((r) => r.complaint.safety !== "none"), "Sent to Pharmacovigilance too"],
    ["Recalled", count((r) => r.decision?.recall === "recall"), `${RECALLING.considered}: ${rows.filter((r) => r.decision?.recall === "considered").length}`],
    ["Closed", count((r) => r.state === "closed"), "Of those, closed today"],
    ["Passed on the same day", inTimeOf(rows, "passed"), "From whoever heard it to Quality"],
    ["Acknowledged in time", inTimeOf(rows, "ack"), "Within 2 working days"],
    ["Classified in time", inTimeOf(rows, "classify"), "Within 1 working day"],
    ["The Authority told in time", inTimeOf(rows, "authority"), "Critical within 2 working days, the others within 15 days"],
    ["Investigated in time", inTimeOf(rows, "report"), "Within 30 days of receipt"],
    ["Answered in time", inTimeOf(rows, "replied"), "Within 5 working days of the decision"],
  ].map((cells) => ({ cells }));
  const group = (title: string, name: (r: ComplaintLine) => string) => {
    const names = new Map<string, ComplaintLine[]>();
    for (const r of rows) {
      const n = name(r).toLowerCase();
      if (n) names.set(n, [...(names.get(n) ?? []), r]);
    }
    for (const list of [...names.values()].sort((a, b) => b.length - a.length)) {
      out.push({ cells: [`${title}: ${name(list[0])}`, String(list.length), `${Object.entries(COMPLAINT_CLASSES).map(([k, n]) => `${n}: ${list.filter((r) => r.class?.class === k).length}`).join(". ")}. Justified: ${list.filter((r) => r.decision?.justified).length}`] });
    }
  };
  group("Product", (r) => r.complaint.product);
  group("Manufacturer", (r) => r.complaint.maker);
  group("Defect", (r) => (r.class ? DEFECTS[r.class.defect].label : ""));
  return out;
}

// ── Deviations (DV-12) ──

const deviations = (db: Db, user: User, p: Period) => listDeviations(db, user, { view: "all" }).filter((r) => (!p.from || r.opened_on >= p.from) && (!p.to || r.opened_on <= p.to))
  .sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true }));

/** The columns of the Deviation Log on paper, QAS006-F02, in number order. */
export const DEVIATION_COLUMNS = ["Number", "Dates", "Department and site", "Description", "Type and class", "Batches", "Root-cause category", "Actions", "State"];
export function deviationRows(db: Db, user: User, p: Period, today: string): Row[] {
  const lines = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(". ");
  return deviations(db, user, p).map((r: DvLine) => {
    const d = r.dev;
    const category = d.investigation.category as Cause | undefined;
    const checked = r.step("checked");
    return {
      href: recordHref(r), late: r.duties.some((x) => !x.done && x.late),
      cells: [
        lines(r.number, d.ext_ref),
        lines(`Reported ${showDate(r.opened_on)}`, r.class && `classified ${showDate(cairoDay(r.class.at))}`, r.dueOn && `due ${showDate(r.dueOn)}`, r.closed_on && `closed ${showDate(r.closed_on)}`),
        d.planned ? r.department_name : lines(r.department_name, d.origin === "external" ? d.maker || ORIGINS.external : d.origin === "pv" ? ORIGINS.pv : ""),
        r.title,
        lines(d.planned ? "Planned" : "Unplanned", d.origin === "internal" ? "Internal" : d.origin === "external" ? "External" : "Pharmacovigilance", r.class ? DV_CLASSES[r.class.class] : "Not classified"),
        r.batches.map((b) => `${b.product} ${b.batch}: ${b.decision ? DV_DECISIONS[b.decision.decision].label : "not decided"}`).join(". "),
        category && CAUSES[category] ? CAUSES[category] : "",
        lines(r.capas.join(", ") || r.step("covered")?.ref, r.step("no_capa") && "No CAPA needed", r.step("corrected") && "Corrected"),
        lines(r.state === "closed" ? "Closed" : r.state === "withdrawn" ? "Not a deviation" : r.state === "rejected" ? "Not approved" : isOverdue(r, today) ? "Overdue" : "Open", checked && `checked ${showDate(cairoDay(checked.at))}`),
      ],
    };
  });
}

/** The quarter's summary of QAS006, step 13: by department, class and root-cause category, what repeats, what spreads, and how the times were kept. */
export function deviationFigures(db: Db, user: User, p: Period, today: string): Row[] {
  const all = deviations(db, user, p);
  const rows = all.filter((r) => r.state !== "withdrawn" && r.state !== "rejected");
  const t = trendOf(all, p.from || "0000-00-00", p.to || "9999-12-31", today);
  const count = (test: (r: DvLine) => unknown) => String(rows.filter(test).length);
  const sum = (test: (b: DvLine["batches"][number]) => boolean) => rows.reduce((n, r) => n + r.batches.filter(test).length, 0);
  const out: Row[] = [
    ["Reported", String(rows.length), `Deviations reported in these days${all.length > rows.length ? `. ${all.length - rows.length} more were not deviations, or not approved` : ""}`],
    ["Planned", count((r) => r.dev.planned), "Of those, asked for and approved before they started"],
    ...Object.entries(DV_CLASSES).map(([k, name]) => [name, count((r) => r.class?.class === k), "Of those, in this class"]),
    ["Batches touched", String(sum(() => true)), `Released: ${sum((b) => b.decision?.decision === "release")}. Still to decide: ${sum((b) => !b.decision || b.decision.decision === "hold")}`],
    ["Open now", String(t.open.length), t.open.join(", ") || "None"],
    ["Overdue now", String(t.overdue.length), t.overdue.join(", ") || "None"],
    ["Repeats", String(t.repeats.length), t.repeats.join(", ") || "None"],
    ["Classified in time", inTimeOf(rows, "classify"), "Within 1 working day of the report"],
    ["Investigated in time", inTimeOf(rows, "report"), "By the day it is due to close"],
    ["Closed in time", of(rows.filter((r) => r.state === "closed" && !!r.dueOn && (r.closed_on as string) <= r.dueOn).length, rows.filter((r) => r.state === "closed").length), "Minor within 15 days, major and critical within 30, or the day it was extended to"],
    ["Extended", count((r) => r.extensions.length), "Of those, given more time by a Quality Approver"],
    ...t.spread.map((s) => [`Spreads: ${CAUSES[s.cause]}`, String(s.departments.length), `In ${s.departments.join(", ")}. To be raised as a preventive action`]),
  ].map((cells) => ({ cells }));
  for (const [name, n] of Object.entries(t.byDepartment).sort((a, b) => b[1] - a[1])) {
    out.push({ cells: [`Department: ${name}`, String(n), Object.entries(DV_CLASSES).map(([k, c]) => `${c}: ${rows.filter((r) => r.department_name === name && r.class?.class === k).length}`).join(". ")] });
  }
  for (const [c, n] of Object.entries(t.byCause).sort((a, b) => b[1] - a[1])) out.push({ cells: [`Root cause: ${CAUSES[c as Cause]}`, String(n), "Of those investigated"] });
  return out;
}

// ── Recalls (RC-10) ──

const recalls = (db: Db, user: User, p: Period) => within(listRecalls(db, user, { view: "all" }), p);
const classText = (r: RecallLine) => (r.decision?.class ? RECALL_CLASSES[r.decision.class] : r.recall.type === "voluntary" && !r.decision ? "Not yet" : "None");

export const RECALL_COLUMNS = ["Recall", "Title", "Product and batches", "Type", "Class", "Coordinator", "Opened", "Stage", "Next step"];
export function recallRows(db: Db, user: User, p: Period): Row[] {
  return recalls(db, user, p).map((r) => ({
    href: recordHref(r), late: r.duties.some((d) => !d.done && d.late),
    cells: [r.number, r.title, [r.recall.product, r.batches.map((b) => b.batch).join(", ")].filter(Boolean).join(": "), TYPES[r.recall.type], classText(r), r.owner, showDate(r.opened_on), STATES[r.state], nextText(r.next)],
  }));
}

export function recallFigures(db: Db, user: User, p: Period, today: string): Row[] {
  const rows = recalls(db, user, p);
  const real = rows.filter((r) => (r.recall.type === "voluntary" || r.recall.type === "statutory") && r.start && r.state !== "cancelled");
  const mocks = rows.filter((r) => r.recall.type === "mock" && r.state !== "cancelled");
  const alerts = rows.filter((r) => r.recall.type === "falsified" && r.state !== "cancelled");
  const sum = (key: "sent" | "recovered") => real.reduce((n, r) => n + r.balance.reduce((m, b) => m + b[key], 0), 0);
  const [sent, recovered] = [sum("sent"), sum("recovered")];
  const list = contacts(db);
  const last = lastMock(db);
  return [
    ["Opened", String(rows.length), Object.entries(TYPES).map(([k, name]) => [name, rows.filter((r) => r.recall.type === k).length] as const).filter(([, n]) => n).map(([name, n]) => `${name}: ${n}`).join(". ") || "Recalls, alerts and exercises opened in these days"],
    ...Object.entries(RECALL_CLASSES).map(([k, name]) => [name, String(real.filter((r) => r.decision?.class === k).length), "Recalls of this class"]),
    ["Decided: no recall", String(rows.filter((r) => r.state === "no_recall").length), "Assessed, and the batch was not recalled"],
    [`Supply stopped within ${STOP_HOURS} hours`, inTimeOf(real, "stopped"), "Of the recalls where the store and every distributor were told, or the time has passed"],
    ["Customers told within their limit", inTimeOf([...real, ...alerts], "told"), "Of the recalls and alerts where every customer was told, or the time has passed"],
    ["Finished within their limit", inTimeOf(real, "reconciled"), "Of the recalls whose quantities were approved, or whose days have passed"],
    ["Packs recovered", sent ? `${Math.round((recovered / sent) * 100)}%` : "None yet", sent ? `${recovered.toLocaleString("en")} of ${sent.toLocaleString("en")} packs sent` : "Of the packs sent"],
    ["Every pack accounted for", of(real.filter((r) => r.step("reconciled") && !gapsOf(r).length).length, real.filter((r) => r.step("reconciled")).length), "Recalls reconciled with nothing left to explain"],
    ["Mock recall traced within 24 hours", inTimeOf(mocks, "trace"), last ? `The last was ${last.number}, on ${showDate(last.on)}. The next is due by ${showDate(last.due)}` : "No mock recall is recorded yet"],
    ["Contacts checked this year", of(list.filter((c) => checkDue(c) > today).length, list.length), "Recall contacts called in the last 12 months"],
  ].map((cells) => ({ cells }));
}

// ── Audits (AU-10) ──

/** The day an audit counts on: its first day, or the month it is planned for while it has none. */
const heldOn = ({ audit: a, opened_on }: AuditLine) => a.starts_on ?? (a.month && a.plan_year ? `${a.plan_year}-${String(a.month).padStart(2, "0")}-01` : opened_on);
const audits = (db: Db, user: User, p: Period) => listAudits(db, user, { view: "all" }).filter((r) => (!p.from || heldOn(r) >= p.from) && (!p.to || heldOn(r) <= p.to)).sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true }));
const grades = (r: AuditLine) => (Object.keys(GRADES) as Grade[]).map((g) => [GRADES[g], r.standing.filter((f) => f.grade === g).length] as const).filter(([, n]) => n).map(([name, n]) => `${name}: ${n}`).join(". ");

export const AUDIT_COLUMNS = ["Number", "Area", "Type", "Held", "Lead auditor", "Findings", "Stage", "Next step"];
export function auditRows(db: Db, user: User, p: Period): Row[] {
  return audits(db, user, p).map((r) => ({
    href: recordHref(r), late: r.duties.some((d) => !d.done && d.late),
    cells: [
      r.number, r.audit.area, AUDIT_TYPES[r.audit.type], r.audit.starts_on ? showDate(r.audit.starts_on) : r.audit.month ? `${monthName(r.audit.month)} ${r.audit.plan_year}` : "", r.lead?.name ?? (r.audit.type === "inspection" ? "The Authority" : "Not chosen yet"),
      r.step("closing") ? grades(r) || "None" : "", STATES[r.state], nextText(r.next),
    ],
  }));
}

/** The columns of the Audit Finding and CAPA Log on paper, QAS011-F03. */
export const FINDING_COLUMNS = ["Finding", "What was found", "Grade", "CAPA", "Owner", "Due", "Done", "Checked", "State"];
export function findingRows(db: Db, user: User, p: Period, today: string): Row[] {
  return listFindings(db, user).filter(({ f }) => (!p.from || cairoDay(f.found_at) >= p.from) && (!p.to || cairoDay(f.found_at) <= p.to))
    .sort((a, b) => a.r.number.localeCompare(b.r.number, "en", { numeric: true }) || a.f.no - b.f.no).map(({ r, f }) => {
      const due = answerDue(r);
      const dates = f.capas.map((c) => db.prepare("SELECT MAX(a.due_on) AS due, MAX(a.reported_on) AS done, SUM(a.status IN ('draft', 'open')) AS left, COUNT(*) AS n FROM qa_actions a JOIN qa_records q ON q.id = a.record_id WHERE q.number = ? AND a.status <> 'withdrawn'").get(c.number) as { due: string | null; done: string | null; left: number | null; n: number });
      const acts = dates.filter((d) => d.n);
      // Until its CAPA has actions, what is due is the answer.
      const by = acts.map((d) => d.due ?? "").sort().at(-1) || due;
      const done = acts.length ? (acts.every((d) => !d.left) ? acts.map((d) => d.done ?? "").sort().at(-1) || null : null) : f.answered_at && f.grade === "recommendation" ? cairoDay(f.answered_at) : null;
      return {
        href: recordHref(r, "findings"), late: !f.closed_at && !done && by !== null && by < today,
        cells: [
          findingName(r.number, f), `${r.audit.area}. ${f.text}`, GRADES[f.grade], f.capas.map((c) => c.number).join(", ") || (f.grade === "recommendation" ? "None is needed" : "Not yet"),
          f.capas[0]?.owner ?? r.audit.auditee ?? "", showDate(by), showDate(done), f.closed_at ? `${f.closed_by}, ${showDate(cairoDay(f.closed_at))}` : "", FINDING_STATES[findingState(r, f)],
        ],
      };
    });
}

/** What QAS011 puts in the summary of a year, for any days. */
export function auditFigures(db: Db, user: User, p: Period): Row[] {
  const rows = audits(db, user, p);
  const changes = plans(db).flatMap((x) => changesOf(db, x.id)).filter((c) => (!p.from || cairoDay(c.at) >= p.from) && (!p.to || cairoDay(c.at) <= p.to)).length;
  const n = countAudits(rows, changes);
  const found = Object.values(n.findings).reduce((a, b) => a + b, 0);
  const latest = plans(db).find((x) => x.approved_at);
  const rated = latest ? ratingsOf(db, latest.id) : [];
  return [
    ["Planned audits done", of(n.done, n.planned), n.notDone.length ? `Their report is approved. Not yet: ${n.notDone.join(", ")}` : "Their report is approved"],
    ["Changes to the plan", String(n.changes), n.withdrawn.length ? `Audits added, moved or taken out. Withdrawn: ${n.withdrawn.join(", ")}` : "Audits added, moved or taken out once a plan was approved"],
    ["For-cause audits", String(n.forCause), "Called for by something that went wrong"],
    ["Follow-up audits", String(n.followUps), "To check the findings of an earlier audit"],
    ["Inspections by the Authority", String(n.inspections), "Their findings are followed in the same log"],
    ...(Object.keys(GRADES) as Grade[]).map((g) => [g === "recommendation" ? "Recommendations" : `${GRADES[g]} findings`, String(n.findings[g]), "Written in these audits"]),
    ["Findings closed", of(n.closed, found), "Closed on evidence that the action was done and works"],
    ["CAPAs open", String(n.capas.open), `Opened for these findings. ${n.capas.closed} closed`],
    ["Notice sent in time", of(...n.notice), "Ten working days before the first day"],
    ["Report finished in time", of(...n.report), "Within ten working days of the closing meeting"],
    ["Findings answered in time", of(...n.answers), "Within thirty days of the report, or by the day the Authority set"],
    ["Audits with something late", String(n.overdue.length), n.overdue.join(", ") || "Nothing is past its limit today"],
    ["Auditees who gave their view", String(n.feedback), "What went well in the audit itself, and what did not"],
    ...(latest ? [["Areas by risk", String(rated.length), `In the plan of ${latest.year}. ${Object.entries(LEVELS).map(([k, name]) => `${name}: ${rated.filter((g) => g.level === k).length}`).join(". ")}`]] : []),
    ...n.byArea.map((a) => [`Area: ${a.area}`, String(a.audits), `Audits and inspections. Findings: ${a.findings}. Still open: ${a.open}`]),
  ].map((cells) => ({ cells }));
}

// ── Batch release and non-conformance (RL-12) ──

const releases = (db: Db, user: User, p: Period) => listReleases(db, user, { view: "all" }).filter((r) => {
  const on = cairoDay(r.batch.arrived_at);
  return (!p.from || on >= p.from) && (!p.to || on <= p.to);
}).sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true }));
const reports = (db: Db, user: User, p: Period) => listReports(db, user, { view: "all" }).filter((r) => {
  const on = cairoDay(r.report.found_at);
  return (!p.from || on >= p.from) && (!p.to || on <= p.to);
}).sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true }));

/** The release register: every batch received, what was decided and by whom, and where it is now. */
export const RELEASE_COLUMNS = ["Number", "Product and batch", "Manufacturer", "Arrived", "Quantity", "Decision", "Signed by", "In stock", "Stage", "Next step"];
export function releaseRows(db: Db, user: User, p: Period): Row[] {
  return releases(db, user, p).map((r) => {
    const { batch: b, decision: d } = r;
    return {
      href: recordHref(r), late: r.duties.some((x) => !x.done && x.late),
      cells: [
        r.number, [[b.product, b.strength].filter(Boolean).join(" "), `Batch ${b.batch}`, `Expiry ${b.expiry}`].join(". "), b.maker, showDate(cairoDay(b.arrived_at)), `${b.quantity.toLocaleString("en")} ${b.unit}`,
        d ? DECISIONS[d.decision] : "Not yet", d ? `${d.by}${d.delegate ? ", QA delegate" : ""}, ${showDate(cairoDay(d.at))}` : "", b.stocked_at ? `${(b.stocked_qty ?? 0).toLocaleString("en")} ${b.unit}, ${showDate(cairoDay(b.stocked_at))}` : "",
        r.hold ? "On hold" : r.setApart.length ? "Set apart" : STATES[r.state], nextText(r.next),
      ],
    };
  });
}

/** QAS012, step 8: the statement of non-conforming stock, one line for each batch set apart, with where it stands. */
export const NC_STOCK_COLUMNS = ["Report", "Product", "Batch", "Quantity", "Expiry", "Where it is", "Found", "Disposition", "Stage"];
export function nonconformingStockRows(db: Db, user: User, p: Period): Row[] {
  return reports(db, user, p).flatMap((r) => r.stock.map((l) => ({
    href: recordHref(r), late: r.duties.some((x) => !x.done && x.late),
    cells: [
      r.number, [r.report.product, r.report.strength].filter(Boolean).join(" "), l.batch, `${l.quantity.toLocaleString("en")} ${l.unit}`, l.expiry, PLACES[r.report.placed], `${showDate(cairoDay(r.report.found_at))}. ${STAGES[r.report.stage]}`,
      r.disposition ? `${DISPOSITIONS[r.disposition.disposition].label}${r.step("done") ? ", carried out" : ""}` : "Not decided", STATES[r.state],
    ],
  })));
}

/** What Quality reports on releases and non-conformance (QAS012, step 10): decisions, times, sources and what comes back. */
export function releaseFigures(db: Db, user: User, p: Period): Row[] {
  const rows = releases(db, user, p).filter((r) => r.state !== "withdrawn");
  const ncs = reports(db, user, p).filter((r) => r.state !== "withdrawn");
  const days = rows.flatMap((r) => {
    const d = r.decisions.find((x) => x.decision !== "held");
    return d ? [daysBetween(cairoDay(r.batch.arrived_at), cairoDay(d.at))] : [];
  }).sort((a, b) => a - b);
  const dayCount = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  const middle = days.length ? days[Math.floor((days.length - 1) / 2)] : null;
  const count = <T,>(list: T[], test: (r: T) => unknown) => String(list.filter(test).length);
  const out: Row[] = [
    ["Received", String(rows.length), "Batches received in these days"],
    ...(Object.keys(DECISIONS) as (keyof typeof DECISIONS)[]).map((k) => [DECISIONS[k], count(rows, (r: ReleaseLine) => r.decisions.some((d) => d.decision === k)), k === "held" ? "Held at least once" : "Of those"]),
    ["Released by the QA delegate", count(rows, (r: ReleaseLine) => r.decision?.decision === "released" && r.decision.delegate), "Each reviewed by the QA Manager"],
    ["From arrival to the decision", middle === null ? "None yet" : dayCount(middle), days.length > 1 ? `Half of the ${days.length} batches took no longer; the longest took ${dayCount(days.at(-1) ?? 0)}` : days.length ? "One batch so far" : "Calendar days, for each batch released or rejected"],
    ["Receipt checked in time", inTimeOf(rows, "receipt"), "The same day it arrived"],
    ["Checklist in time", inTimeOf(rows, "checklist"), "Within 3 working days of the complete batch file"],
    ["Decided in time", inTimeOf(rows, "decide"), "Within 2 working days of the checklist"],
    ["Non-conformance reports", String(ncs.length), "Found in these days"],
    ...(Object.keys(STAGES) as (keyof typeof STAGES)[]).map((k) => [STAGES[k], count(ncs, (r: NcLine) => r.report.stage === k), "Of those, found here"]),
    ["Disposition in time", inTimeOf(ncs, "dispose"), "Within 30 days of the report"],
    ["Closed", count(ncs, (r: NcLine) => r.state === "closed"), "Of those reports, closed today"],
  ].map((cells) => ({ cells }));
  const group = (title: string, list: { name: string; release: boolean }[]) => {
    const names = new Map<string, { name: string; n: number; released: number }>();
    for (const x of list) {
      const key = x.name.toLowerCase();
      if (!key) continue;
      const was = names.get(key) ?? { name: x.name, n: 0, released: 0 };
      names.set(key, { ...was, n: was.n + 1, released: was.released + (x.release ? 1 : 0) });
    }
    for (const g of [...names.values()].sort((a, b) => b.n - a.n)) out.push({ cells: [`${title}: ${g.name}`, String(g.n), g.released ? `${g.released} of them at release` : "Non-conformance reports"] });
  };
  group("Product", ncs.map((r) => ({ name: r.report.product, release: r.report.stage === "release" })));
  group("Manufacturer", ncs.map((r) => ({ name: r.report.maker, release: r.report.stage === "release" })));
  return out;
}
