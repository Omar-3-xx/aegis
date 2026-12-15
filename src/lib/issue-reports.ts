import { issueName, listIssues, type IssueLine } from "./issue-manager.ts";
import { PRIORITIES } from "./issue-setup.ts";
import { ACTION_LABELS, actionsOf } from "./issue-workflow.ts";
import type { Db } from "./store/db.ts";
import { cairoDay, daysBetween, showDate } from "./time.ts";
import { can, type User } from "./users.ts";

/**
 * IM-11: the reports of the Issue Manager. They read the issues this person may see and no others, so a report never
 * shows what its screen would refuse. The period is the Cairo day the issue was raised, both days included.
 */
export type Period = { from: string; to: string };
type Row = { cells: string[]; href?: string; late?: boolean };

/** Quality, the Inspector and the administrators; and anyone who has an issue to look at. */
export function hasIssues(db: Db, user: User): boolean {
  return can(user, "readEveryIssue") || listIssues(db, user, { view: "all" }, cairoDay()).length > 0;
}

function within(db: Db, user: User, p: Period, today: string): IssueLine[] {
  return listIssues(db, user, { view: "all" }, today).filter((i) => {
    const day = cairoDay(i.raised_at);
    return (!p.from || day >= p.from) && (!p.to || day <= p.to);
  });
}

const closedOn = (i: IssueLine) => (i.closed_at ? cairoDay(i.closed_at) : null);
export const isLate = (i: Pick<IssueLine, "target_on" | "closed_at" | "state">, today: string) => i.state !== "cancelled" && (i.closed_at ? cairoDay(i.closed_at) : today) > i.target_on;

export const ISSUE_COLUMNS = ["Issue", "Type", "Subject", "Status", "Priority", "Severity", "Handler", "Raised", "Target", "Closed"];
export function issueRows(db: Db, user: User, p: Period, today: string): Row[] {
  return within(db, user, p, today).map((i) => ({
    href: `/navigator/issues/${i.id}`, late: isLate(i, today),
    cells: [issueName(i), i.type, i.subject, i.status, PRIORITIES[i.priority], i.severity ?? "", i.handler, showDate(cairoDay(i.raised_at)), showDate(i.target_on), showDate(closedOn(i))],
  }));
}

export const ACTION_COLUMNS = ["Issue", "Action", "Given to", "Status", "Issued", "Due", "Ended", "Days late"];
export function actionRows(db: Db, user: User, p: Period, today: string): Row[] {
  return within(db, user, p, today).flatMap((i) => actionsOf(db, i.id).filter((a) => a.status !== "waiting").map((a) => {
    const ended = a.ended_at ? cairoDay(a.ended_at) : null;
    const days = a.due_on && a.status !== "withdrawn" ? Math.max(0, daysBetween(a.due_on, ended ?? today)) : 0;
    return {
      href: `/navigator/issues/${i.id}?tab=workflow`, late: days > 0,
      cells: [issueName(i), a.title, a.owner, ACTION_LABELS[a.status], a.issued_at ? showDate(cairoDay(a.issued_at)) : "", showDate(a.due_on), showDate(ended), days ? String(days) : ""],
    };
  }));
}

export const ANALYSIS_COLUMNS = ["Grouped by", "Group", "Raised", "Open", "Cleared", "Cancelled", "Late", "Average days to clear"];
export function analysisRows(db: Db, user: User, p: Period, today: string): Row[] {
  const all = within(db, user, p, today);
  const areas = new Map<number, string[]>();
  for (const r of db.prepare("SELECT a.issue_id, d.name FROM im_areas a JOIN departments d ON d.code = a.department").all() as { issue_id: number; name: string }[]) areas.set(r.issue_id, [...(areas.get(r.issue_id) ?? []), r.name]);
  const line = (by: string, group: string, of: IssueLine[]): Row => {
    const cleared = of.filter((i) => i.state === "cleared");
    const days = cleared.map((i) => daysBetween(cairoDay(i.raised_at), closedOn(i) as string));
    const count = (s: IssueLine["state"]) => String(of.filter((i) => i.state === s).length);
    return { cells: [by, group, String(of.length), count("open"), count("cleared"), count("cancelled"), String(of.filter((i) => isLate(i, today)).length), days.length ? (days.reduce((a, b) => a + b, 0) / days.length).toFixed(1) : ""] };
  };
  const grouped = (by: string, of: (i: IssueLine) => string[]): Row[] => {
    const groups = new Map<string, IssueLine[]>();
    for (const i of all) for (const g of of(i)) groups.set(g, [...(groups.get(g) ?? []), i]);
    return [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([g, of]) => line(by, g, of));
  };
  if (!all.length) return [];
  return [
    line("All", "Every issue", all),
    ...grouped("Issue type", (i) => [i.type]),
    ...grouped("Severity", (i) => [i.severity ?? "Not set"]),
    ...grouped("Issue category", (i) => [i.category ?? "Not set"]),
    ...grouped("Product or asset", (i) => (i.product ? [i.product] : [])),
    ...grouped("Organisational Area", (i) => areas.get(i.id) ?? []),
    ...grouped("Month raised", (i) => [cairoDay(i.raised_at).slice(0, 7)]).sort((a, b) => a.cells[1].localeCompare(b.cells[1])),
  ];
}
