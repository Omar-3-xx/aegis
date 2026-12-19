import { readsProgramme } from "@/lib/audit-record";
import { issueNames } from "@/lib/issue-manager";
import { canRaise } from "@/lib/issue-workflow";
import { isQuality } from "@/lib/quality-record";
import { reportsFor } from "@/lib/reports";
import type { ModuleLink } from "@/lib/screens";
import type { Db } from "@/lib/store/db";
import { TODO_GROUPS, TODO_LABELS, type TodoItem } from "@/lib/todo";
import { can, type User } from "@/lib/users";

/**
 * A part of the Navigator with a menu of its own beside the screen (NV-01). The full Navigator, its strip, sidebar and
 * home, is Document Control's tool; everyone else meets each part as an AEGIS screen with its own short menu (GEN-06),
 * as the ease-of-use audit of 19 December 2026 asked: one application, not two.
 */
export type ModuleDef = {
  name: string;
  /** The addresses this part owns. */
  paths: string[];
  menu: ModuleLink[];
  /** GEN-06: a part of Quality. It stands on its own, without the Navigator's title, strip and sidebar around it. */
  alone?: boolean;
  /** What is set once and rarely touched again: shown folded, under the everyday links. */
  setUp?: ModuleLink[];
  /** The open record is shown in the menu, under this link, with a cross that closes it: a document by its code, an issue by its number, ISS-2026-001. */
  record?: { prefix: string; under: string; label?: string; close: string; names?: Record<string, string> };
};

/** IM-03: the Issue Manager is in no menu, since every kind of record Quality follows has a log of its own. Its screens still open by their address, from To Do and from a record that came from an issue. */
export const ISSUES = "/navigator/issues";
/** CA-08, CC-09, CP-09, RC-10, AU-10: the other logs of Quality stand beside it. */
export const CAPA = "/navigator/capa";
export const CHANGES = "/navigator/change-control";
export const COMPLAINTS = "/navigator/complaints";
export const RECALLS = "/navigator/recall";
export const AUDITS = "/navigator/audits";
export const RELEASES = "/navigator/release";
export const NONCONFORMANCE = "/navigator/nonconformance";
export const DEVIATIONS = "/navigator/deviations";

export function modulesFor(db: Db, user: User, todo: TodoItem[]): ModuleDef[] {
  const controller = can(user, "manageDocuments");
  /** Everyone but Document Control: the part stands alone, under the AEGIS head and menu. */
  const plain = !controller;
  const setUp = can(user, "readEveryIssue");
  const tools: ModuleLink[] = [
    ...(controller ? [{ href: "/navigator/folder", label: "New Folder" }, { href: "/navigator/tools/presets", label: "Quick Links for All" }, { href: "/navigator/tools/batch", label: "Batch Upload" }] : []),
    ...(can(user, "broadcast") ? [{ href: "/navigator/tools/broadcasts", label: "Broadcasts" }] : []),
  ];
  return [
    {
      name: "To Do", alone: plain, paths: ["/navigator/to-do"],
      menu: [
        { href: "/navigator/to-do/reminder", label: "New Reminder" },
        { href: "/navigator/to-do", label: `All (${todo.length})` },
        ...TODO_GROUPS.map((g) => ({ href: `/navigator/to-do?group=${g}`, label: `${TODO_LABELS[g]} (${todo.filter((t) => t.group === g).length})` })),
      ],
    },
    {
      name: "Documents", alone: plain,
      // Without the Navigator's home, its search, changes, help and folders are screens of Documents.
      paths: plain ? ["/navigator", "/navigator/document", "/navigator/feedback", "/navigator/search", "/navigator/changes", "/navigator/help"] : ["/navigator/document", "/navigator/feedback"],
      record: { prefix: "/navigator/document/", under: "/documents", close: plain ? "/documents" : "/navigator" },
      menu: [
        ...(controller ? [{ href: "/documents/new", label: "New Document" }] : []),
        { href: "/documents", label: "Documents" },
        ...(plain ? [{ href: "/navigator/search", label: "Search" }] : []),
        ...(can(user, "readOpenIssues") ? [{ href: "/navigator/reports/in-progress", label: "In Progress" }] : []),
        ...(can(user, "readAllIssues") ? [{ href: "/navigator/reports/review-due", label: "Review Due" }] : []),
        { href: "/navigator/changes", label: "Document Changes" },
        { href: "/documents/copies", label: "Printed Copies" },
        ...(controller ? [{ href: "/navigator/tools/batch", label: "Batch Upload" }] : []),
      ],
    },
    {
      name: "Issue Manager", alone: true, paths: [ISSUES], record: { prefix: `${ISSUES}/`, under: ISSUES, label: "Issue", close: ISSUES, names: issueNames(db, user) },
      menu: [
        ...(canRaise(user) ? [{ href: `${ISSUES}/new`, label: "New Issue" }] : []),
        { href: ISSUES, label: "Issues" },
        { href: `${ISSUES}/reports`, label: "Reports" },
      ],
      setUp: setUp ? [{ href: `${ISSUES}/contacts`, label: "Companies and Contacts" }, { href: `${ISSUES}/types`, label: "Issue Types" }, { href: `${ISSUES}/admin`, label: "Issue Admin" }, { href: `${ISSUES}/workflow`, label: "Workflow" }] : [],
    },
    {
      name: "CAPA", alone: true, paths: [CAPA], record: { prefix: `${CAPA}/`, under: CAPA, close: CAPA },
      menu: [
        ...(isQuality(user) ? [{ href: `${CAPA}/new`, label: "New CAPA" }] : []),
        { href: CAPA, label: "CAPA Log" },
        ...(setUp ? [{ href: "/navigator/reports/capa-actions", label: "Actions" }, { href: "/navigator/reports/capa-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Change Control", alone: true, paths: [CHANGES], record: { prefix: `${CHANGES}/`, under: CHANGES, close: CHANGES },
      menu: [
        ...(canRaise(user) ? [{ href: `${CHANGES}/new`, label: "Propose a Change" }] : []),
        { href: CHANGES, label: "Change Log" },
        ...(setUp ? [{ href: "/navigator/reports/change-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Complaints", alone: true, paths: [COMPLAINTS], record: { prefix: `${COMPLAINTS}/`, under: COMPLAINTS, close: COMPLAINTS },
      menu: [
        ...(canRaise(user) ? [{ href: `${COMPLAINTS}/new`, label: "New Complaint" }] : []),
        { href: COMPLAINTS, label: "Complaint Log" },
        ...(setUp ? [{ href: "/navigator/reports/complaint-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Recall", alone: true, paths: [RECALLS], record: { prefix: `${RECALLS}/`, under: RECALLS, close: RECALLS },
      menu: [
        ...(isQuality(user) ? [{ href: `${RECALLS}/new`, label: "New Recall" }] : []),
        { href: RECALLS, label: "Recall Log" },
        ...(setUp ? [{ href: `${RECALLS}/contacts`, label: "Recall Contacts" }, { href: "/navigator/reports/recall-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Internal Audit", alone: true, paths: [AUDITS], record: { prefix: `${AUDITS}/`, under: AUDITS, close: AUDITS },
      menu: [
        ...(isQuality(user) ? [{ href: `${AUDITS}/new`, label: "New Audit" }] : []),
        { href: AUDITS, label: "Audit Log" },
        ...(setUp ? [{ href: "/navigator/reports/audit-findings", label: "Findings" }] : []),
        ...(readsProgramme(user) ? [{ href: `${AUDITS}/plan`, label: "Yearly Plan" }, { href: `${AUDITS}/auditors`, label: "Auditors and Areas" }] : []),
        ...(setUp ? [{ href: "/navigator/reports/audit-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Batch Release", alone: true, paths: [RELEASES, NONCONFORMANCE], record: { prefix: `${RELEASES}/`, under: RELEASES, close: RELEASES },
      menu: [
        ...(canRaise(user) ? [{ href: `${RELEASES}/new`, label: "Receive a Batch" }] : []),
        { href: RELEASES, label: "Release Register" },
        ...(canRaise(user) ? [{ href: `${NONCONFORMANCE}/new`, label: "Report a Non-conformance" }] : []),
        { href: NONCONFORMANCE, label: "Non-conformance Register" },
        ...(isQuality(user) ? [{ href: `${RELEASES}/delegates`, label: "QA Delegates" }] : []),
        ...(setUp ? [{ href: "/navigator/reports/release-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Deviations", alone: true, paths: [DEVIATIONS], record: { prefix: `${DEVIATIONS}/`, under: DEVIATIONS, close: DEVIATIONS },
      menu: [
        ...(canRaise(user) ? [{ href: `${DEVIATIONS}/new`, label: "Report a Deviation" }, { href: `${DEVIATIONS}/new?planned=1`, label: "Ask for a Planned Deviation" }] : []),
        { href: DEVIATIONS, label: "Deviation Log" },
        ...(setUp ? [{ href: "/navigator/reports/deviation-figures", label: "Figures" }] : []),
      ],
    },
    { name: "Reports", alone: plain, paths: ["/navigator/reports"], menu: [{ href: "/navigator/reports", label: "All Reports" }, ...reportsFor(db, user).map((r) => ({ href: `/navigator/reports/${r.id}`, label: r.title }))] },
    { name: "Tools", alone: plain, paths: ["/navigator/tools", "/navigator/folder", "/navigator/link"], menu: tools.length ? [{ href: "/navigator/tools", label: "All Tools" }, ...tools] : [] },
  ];
}
