import { AegisError, audit, recordEvent, csvCell } from "./audit.ts";
import { COPY_COLUMNS, copyRows, DESTROYED_COLUMNS, destroyedRows, seesCopies } from "./copies.ts";
import { codeWithVersion, dueForReview, opensDocument, register, registerFor, STATUS_LABELS, type DocType } from "./documents.ts";
import { allFeedback } from "./feedback.ts";
import { ACTION_COLUMNS, actionRows, ANALYSIS_COLUMNS, analysisRows, hasIssues, ISSUE_COLUMNS, issueRows, type Period } from "./issue-reports.ts";
import { AUDIT_COLUMNS, auditFigures, auditRows, CAPA_ACTION_COLUMNS, CAPA_COLUMNS, capaActionRows, capaFigures, capaRows, CHANGE_COLUMNS, changeFigures, changeRows, COMPLAINT_COLUMNS, complaintFigures, complaintRows, DEVIATION_COLUMNS, deviationFigures, deviationRows, FIGURE_COLUMNS, FINDING_COLUMNS, findingRows, NC_STOCK_COLUMNS, nonconformingStockRows, RECALL_COLUMNS, recallFigures, recallRows, RELEASE_COLUMNS, releaseFigures, releaseRows } from "./quality-reports.ts";
import { accessText, folderAccess, folderPath } from "./navigator.ts";
import { departments } from "./settings.ts";
import type { Db } from "./store/db.ts";
import { cairoDay, daysBetween, nowIso, showDate, showTime } from "./time.ts";
import { isManagerOfAnyone, overdue, showCompleted, trainingOf } from "./training.ts";
import { actorOf, can, type User } from "./users.ts";

/**
 * NV-08: the standard reports, each read from the records at the moment it is run, with the same rights as the screens
 * they come from. Every export is recorded. A report states who ran it and when, in Cairo time.
 */
export type ReportRow = { cells: string[]; href?: string; late?: boolean };
export type Report = { id: string; title: string; about: string; columns: string[]; rows: ReportRow[]; byDepartment: boolean; byPeriod: boolean };

type Definition = {
  id: string;
  title: string;
  about: string;
  columns: string[];
  byDepartment: boolean;
  /** Asked for the days it covers (IM-11). */
  byPeriod?: boolean;
  /** Listed under this part's own Reports as well. */
  module?: "Issue Manager";
  allowed: (db: Db, user: User) => boolean;
  rows: (db: Db, user: User, department: string, today: string, period: Period) => ReportRow[];
};

const two = (n: number) => String(n).padStart(2, "0");

const REPORTS: Definition[] = [
  {
    id: "register", title: "Controlled documents", about: "Every controlled document, its Effective issue and any issue in progress.",
    columns: ["Code", "Title", "Kind", "Department", "Issue", "Status", "Effective", "Next review", "Process owner", "In progress"], byDepartment: true,
    allowed: (_, u) => can(u, "readAllIssues"),
    rows: (db, u, dept) => {
      const names = new Map(departments(db).map((d) => [d.code, d.name]));
      return registerFor(db, u).filter((r) => !dept || r.department === dept).map((r) => ({
        href: `/navigator/document/${r.code}`,
        cells: [r.issue_no ? codeWithVersion(r, r.issue_no) : r.code, r.title, r.type, names.get(r.department) ?? r.department, r.issue_no ? two(r.issue_no) : "", r.status ? STATUS_LABELS[r.status] : "Not yet effective",
          showDate(r.effective_date), showDate(r.next_review_date), r.process_owner, r.open_status ? STATUS_LABELS[r.open_status] : ""],
      }));
    },
  },
  {
    id: "in-progress", title: "Issues in progress", about: "Every Draft, In Review and Approved issue, and how long it has been open.",
    columns: ["Code", "Title", "Issue", "Status", "Author", "Waiting for", "Days open"], byDepartment: true,
    allowed: (_, u) => can(u, "readOpenIssues"), // AC-07, CM-02: never the Inspector
    rows: (db, _, dept, today) => (db.prepare(
      `SELECT i.id, i.issue_no, i.status, i.created_at, i.effective_date, d.code, d.title, d.type, d.department, u.name AS author,
         (SELECT GROUP_CONCAT(v.name, ', ') FROM reviews r JOIN users v ON v.id = r.reviewer_id WHERE r.issue_id = i.id AND r.responded_at IS NULL) AS waiting
       FROM issues i JOIN documents d ON d.id = i.document_id JOIN users u ON u.id = i.author_id WHERE i.status IN ('draft', 'in_review', 'approved') ORDER BY i.created_at, i.id`,
    ).all() as { issue_no: number; status: "draft" | "in_review" | "approved"; created_at: string; effective_date: string | null; code: string; title: string; type: DocType; department: string; author: string; waiting: string | null }[])
      .filter((r) => !dept || r.department === dept)
      .map((r) => ({
        href: `/navigator/document/${r.code}`,
        cells: [codeWithVersion(r, r.issue_no), r.title, two(r.issue_no), STATUS_LABELS[r.status], r.author,
          r.status === "approved" ? `Its effective date, ${showDate(r.effective_date)}` : r.status === "in_review" ? (r.waiting ?? "Document Control, to record the approval") : "The draft, or Document Control to send it",
          String(Math.max(0, daysBetween(cairoDay(r.created_at), today)))],
      })),
  },
  {
    id: "review-due", title: "Periodic review due", about: "Effective documents whose review date is past or comes within 90 days.",
    columns: ["Code", "Title", "Issue", "Review by", "Days left"], byDepartment: true,
    allowed: (_, u) => can(u, "readAllIssues"),
    rows: (db, _, dept, today) => {
      const deptOf = new Map(register(db).map((r) => [r.code, r.department]));
      return dueForReview(db, today, 90).filter((r) => !dept || deptOf.get(r.code) === dept).map((r) => ({
        href: `/navigator/document/${r.code}`, late: r.next_review_date < today,
        cells: [codeWithVersion(r, r.issue_no), r.title, two(r.issue_no), showDate(r.next_review_date), String(daysBetween(today, r.next_review_date))],
      }));
    },
  },
  {
    id: "printed-copies", title: "Printed copies", about: "Every numbered copy given: where it is, who keeps it, when it was signed for and handed back, and where it stands.",
    columns: COPY_COLUMNS, byDepartment: true, allowed: (_, u) => seesCopies(u), rows: (db, _, dept, today) => copyRows(db, dept, today),
  },
  {
    id: "copies-destroyed", title: "Printed copies destroyed", about: "QAS001-F04: every printed copy destroyed, with its issue, the day it became obsolete, how it was destroyed and by whom.",
    columns: DESTROYED_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => seesCopies(u), rows: (db, _, __, ___, p) => destroyedRows(db, p),
  },
  {
    id: "read", title: "Read and understood", about: "For each Effective document: how many people were given it to read, and how many have signed.",
    columns: ["Code", "Title", "Given to", "Signed", "Open", "Overdue"], byDepartment: true,
    allowed: (_, u) => can(u, "seeOverdue"),
    rows: (db, _, dept, today) => (db.prepare(
      `SELECT d.code, d.title, d.type, d.department, i.issue_no, COUNT(t.id) AS given, COALESCE(SUM(t.status = 'done'), 0) AS signed, COALESCE(SUM(t.status = 'open'), 0) AS open,
         COALESCE(SUM(t.status = 'open' AND t.due_on < ?), 0) AS late
       FROM issues i JOIN documents d ON d.id = i.document_id
       LEFT JOIN training t ON t.issue_id = i.id AND t.kind NOT IN ('correction', 'external') AND t.status <> 'superseded' AND EXISTS (SELECT 1 FROM users u WHERE u.id = t.user_id AND u.status = 'active')
       WHERE i.status = 'effective' AND d.cancelled = 0 GROUP BY i.id ORDER BY d.code`,
    ).all(today) as { code: string; title: string; type: DocType; department: string; issue_no: number; given: number; signed: number; open: number; late: number }[])
      .filter((r) => !dept || r.department === dept)
      .map((r) => ({ href: `/navigator/document/${r.code}`, late: r.late > 0, cells: [codeWithVersion(r, r.issue_no), r.title, String(r.given), String(r.signed), String(r.open), String(r.late)] })),
  },
  {
    id: "overdue", title: "Overdue training", about: "Training past its due date. A manager sees their own team; Quality sees everyone.",
    columns: ["Person", "Job title", "Training", "Was due", "Days late", "Manager"], byDepartment: false,
    allowed: (db, u) => can(u, "seeOverdue") || isManagerOfAnyone(db, u),
    rows: (db, u, _, today) => overdue(db, today, can(u, "seeOverdue") ? undefined : u.hr_id).map((r) => ({
      late: true, cells: [r.name, r.job_title, r.title, showDate(r.due_on), String(daysBetween(r.due_on, today)), r.manager_name ?? ""],
    })),
  },
  {
    id: "feedback", title: "Feedback on documents", about: "Everything people told Document Control about a document, and the answers.",
    columns: ["Code", "Title", "From", "Feedback", "Given", "Answer", "Answered"], byDepartment: false,
    allowed: (_, u) => can(u, "readAllIssues"),
    rows: (db, _, __, today) => allFeedback(db).map((f) => ({
      href: `/navigator/feedback?id=${f.id}`, late: !f.answered_at && f.due_on < today,
      cells: [f.code, f.title, f.from_name, f.message, showTime(f.given_at), f.answer ?? "", f.answered_at ? showTime(f.answered_at) : "Waiting"],
    })),
  },
  {
    id: "folders", title: "Folders and who sees them", about: "Document Control's own folders, the documents linked into each, and who each is limited to.",
    columns: ["Folder", "Seen by", "Documents linked"], byDepartment: false,
    allowed: (_, u) => can(u, "readAllIssues"),
    // DC-09, AC-07: a linked document is named only to those who may open it; the Inspector never sees a draft's code.
    rows: (db, u) => (db.prepare("SELECT id FROM nav_folders WHERE removed = 0").all() as { id: number }[]).map(({ id }) => ({
      href: `/navigator?folder=own:${id}`,
      cells: [folderPath(db, id), accessText(folderAccess(db, id)),
        (db.prepare("SELECT d.id, d.code FROM nav_links l JOIN documents d ON d.id = l.document_id WHERE l.folder_id = ? AND d.cancelled = 0 ORDER BY d.code").all(id) as { id: number; code: string }[])
          .filter((r) => opensDocument(db, u, r.id)).map((r) => r.code).join(", ")],
    })).sort((a, b) => a.cells[0].localeCompare(b.cells[0])),
  },
  {
    id: "issues", title: "Issues", about: "Every issue you may see, with its handler, its dates and where it stands.",
    columns: ISSUE_COLUMNS, byDepartment: false, byPeriod: true, module: "Issue Manager", allowed: hasIssues, rows: (db, u, _, today, p) => issueRows(db, u, p, today),
  },
  {
    id: "issue-actions", title: "Issue actions", about: "Every action given in those issues: to whom, when it was due and when it ended.",
    columns: ACTION_COLUMNS, byDepartment: false, byPeriod: true, module: "Issue Manager", allowed: hasIssues, rows: (db, u, _, today, p) => actionRows(db, u, p, today),
  },
  {
    id: "issue-analysis", title: "Analysis of issues", about: "How many issues by type, severity, category, product, area and month, and how long they take to clear.",
    columns: ANALYSIS_COLUMNS, byDepartment: false, byPeriod: true, module: "Issue Manager", allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => analysisRows(db, u, p, today),
  },
  {
    id: "capa-log", title: "CAPA Log", about: "Every CAPA of the company: where it came from, its owner, where it stands and what comes next.",
    columns: CAPA_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => capaRows(db, u, p, today),
  },
  {
    id: "capa-actions", title: "CAPA actions", about: "Every approved action of those CAPAs, with its owner, its due date and any extension.",
    columns: CAPA_ACTION_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => capaActionRows(db, u, p, today),
  },
  {
    id: "capa-figures", title: "CAPA figures", about: "What QAS007 gives the Quality Manager every quarter, for the company, each department and each kind of cause.",
    columns: FIGURE_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => capaFigures(db, u, p, today),
  },
  {
    id: "change-log", title: "Change Log", about: "Every change proposed: its type and class, its owner, where it stands and when it took effect.",
    columns: CHANGE_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => changeRows(db, u, p, today),
  },
  {
    id: "change-figures", title: "Change figures", about: "How many changes were proposed, classified, made and reviewed, and how many kept to the days QAS008 gives.",
    columns: FIGURE_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => changeFigures(db, u, p, today),
  },
  {
    id: "complaint-log", title: "Complaint Log", about: "QAS009-F02: every complaint with its product and batch, its class, who was told, what was found and done, and what comes next.",
    columns: COMPLAINT_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, __, p) => complaintRows(db, u, p),
  },
  {
    id: "complaint-figures", title: "Complaint figures", about: "What QAS009 gives the Quality Manager and Pharmacovigilance every quarter: by product, manufacturer, kind, class and defect, and how the times were kept.",
    columns: FIGURE_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, __, p) => complaintFigures(db, u, p),
  },
  {
    id: "deviation-log", title: "Deviation Log", about: "QAS006-F02: every deviation in number order, with its dates, where it happened, its type and class, its batches and their decisions, its root cause, its actions and its state.",
    columns: DEVIATION_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => deviationRows(db, u, p, today),
  },
  {
    id: "deviation-figures", title: "Deviation figures", about: "What QAS006 gives the QA Manager every quarter: by department, class and root-cause category, what repeats and spreads, and how the times were kept.",
    columns: FIGURE_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => deviationFigures(db, u, p, today),
  },
  {
    id: "recall-log", title: "Recall Log", about: "Every recall, alert and mock recall: its product and batches, its class, where it stands and what comes next.",
    columns: RECALL_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, __, p) => recallRows(db, u, p),
  },
  {
    id: "recall-figures", title: "Recall figures", about: "How many recalls there were, how many kept to the hours and days of their class, and how much came back.",
    columns: FIGURE_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => recallFigures(db, u, p, today),
  },
  {
    id: "audit-log", title: "Audit Log", about: "Every audit and inspection: what was audited and when, who led it, what it found, where it stands and what comes next.",
    columns: AUDIT_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, __, p) => auditRows(db, u, p),
  },
  {
    id: "audit-findings", title: "Audit Finding and CAPA Log", about: "QAS011-F03: one line for each finding of an audit or inspection, with its grade, its CAPA, its owner, its dates and its state.",
    columns: FINDING_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, today, p) => findingRows(db, u, p, today),
  },
  {
    id: "audit-figures", title: "Audit figures", about: "What QAS011 puts in the summary of the year: audits done against the plan, findings by grade and by area, and how the times were kept.",
    columns: FIGURE_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, __, p) => auditFigures(db, u, p),
  },
  {
    id: "release-log", title: "Release Register", about: "Every batch received: its manufacturer and quantity, the decision and who signed it, when it went into saleable stock, and what comes next.",
    columns: RELEASE_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, __, p) => releaseRows(db, u, p),
  },
  {
    id: "nonconforming-stock", title: "Statement of Non-conforming Stock", about: "QAS012: one line for each batch set apart on a non-conformance report, where it is, and what is decided for it.",
    columns: NC_STOCK_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, __, p) => nonconformingStockRows(db, u, p),
  },
  {
    id: "release-figures", title: "Release figures", about: "What QAS012 puts in the month's report: batches released, rejected and held, the days from arrival to the decision, how the times were kept, and the non-conformances by source, product and manufacturer.",
    columns: FIGURE_COLUMNS, byDepartment: false, byPeriod: true, allowed: (_, u) => can(u, "readEveryIssue"), rows: (db, u, _, __, p) => releaseFigures(db, u, p),
  },
  {
    id: "my-training", title: "My training record", about: "Everything given to you to read or attend, and what you signed.",
    columns: ["Training", "Due", "Status", "Signed or held"], byDepartment: false,
    allowed: () => true,
    rows: (db, u, _, today) => trainingOf(db, u.id).map((t) => ({
      href: "/training", late: t.status === "open" && t.due_on < today,
      cells: [t.title, showDate(t.due_on), t.status === "done" ? "Done" : t.status === "open" ? (t.due_on < today ? "Overdue" : "Open") : "Replaced by a newer issue", showCompleted(t)],
    })),
  },
];

export function reportsFor(db: Db, user: User, module?: Definition["module"]): { id: string; title: string; about: string }[] {
  return REPORTS.filter((r) => (!module || r.module === module) && r.allowed(db, user)).map(({ id, title, about }) => ({ id, title, about }));
}

/** Null when there is no such report for this person: the screen then says not found, as for any address they cannot open. */
export function runReport(db: Db, user: User, id: string, department = "", today = cairoDay(), period: Period = { from: "", to: "" }): Report | null {
  const def = REPORTS.find((r) => r.id === id);
  if (!def || !def.allowed(db, user)) return null;
  return { id: def.id, title: def.title, about: def.about, columns: def.columns, byDepartment: def.byDepartment, byPeriod: !!def.byPeriod, rows: def.rows(db, user, def.byDepartment ? department : "", today, period) };
}

/** The days a report covers, in words; empty when it covers everything. */
export function periodText(p: Period): string {
  return p.from && p.to ? `${showDate(p.from)} to ${showDate(p.to)}` : p.from ? `from ${showDate(p.from)}` : p.to ? `to ${showDate(p.to)}` : "";
}

export function exportReport(db: Db, user: User, id: string, department = "", today = cairoDay(), period: Period = { from: "", to: "" }): { name: string; csv: string } {
  const report = runReport(db, user, id, department, today, period);
  if (!report) throw new AegisError("Your role does not allow this.");
  const at = nowIso();
  const days = report.byPeriod ? periodText(period) : "";
  const part = report.byDepartment && department ? ` (${department})` : days ? ` (${days})` : "";
  recordEvent(db, actorOf(user), { action: "Report exported", entity: "report", ref: report.title, summary: `${user.name} exported ${report.title}${part} as CSV, ${report.rows.length} rows.` }, at);
  const lines = [
    [`${report.title}${part}`], [`Run by ${user.name} on ${showTime(at)}`], [], report.columns, ...report.rows.map((r) => r.cells),
  ].map((cells) => cells.map(csvCell).join(","));
  return { name: `AEGIS ${report.title}${part} ${today}.csv`, csv: `﻿${lines.join("\r\n")}` };
}
