import { sayIn, type Lang } from "@/lib/arabic";
import { readsProgramme } from "@/lib/audit-record";
import { issueNames } from "@/lib/issue-manager";
import { canRaise } from "@/lib/issue-workflow";
import { isQuality } from "@/lib/quality-record";
import { reportsFor } from "@/lib/reports";
import { ISSUES, type ModuleLink } from "@/lib/screens";
import type { Db } from "@/lib/store/db";
import { TODO_GROUPS, TODO_LABELS, TODO_LABELS_AR, type TodoItem } from "@/lib/todo";
import { can, type User } from "@/lib/users";

/**
 * A part of AEGIS with a short menu of its own beside the screen (NV-01, GEN-06), the same for everyone who may open it:
 * one application, not two.
 */
export type ModuleDef = {
  name: string;
  /** GEN-16: the language of its menu, when its pages are in the person's own. */
  lang?: Lang;
  /** The addresses this part owns. */
  paths: string[];
  menu: ModuleLink[];
  /** What is set once and rarely touched again: shown folded, under the everyday links. */
  setUp?: ModuleLink[];
  /** The open record is shown in the menu, under this link, with a cross that closes it: a document by its code, an issue by its number, ISS-2026-001. */
  record?: { prefix: string; under: string; label?: string; close: string; names?: Record<string, string> };
};

/** CA-08, CC-09, CP-09, RC-10, AU-10: the other logs of Quality stand beside the Issue Manager. */
export const CAPA = "/navigator/capa";
export const CHANGES = "/navigator/change-control";
export const COMPLAINTS = "/navigator/complaints";
export const RECALLS = "/navigator/recall";
export const AUDITS = "/navigator/audits";
export const RELEASES = "/navigator/release";
export const NONCONFORMANCE = "/navigator/nonconformance";
export const DEVIATIONS = "/navigator/deviations";

export function modulesFor(db: Db, user: User, todo: TodoItem[], lang: Lang = "en"): ModuleDef[] {
  const say = sayIn(lang);
  const controller = can(user, "manageDocuments");
  const setUp = can(user, "readEveryIssue");
  // RP-01: Quality opens a record in its own log. Everyone else reports what happened, and never has to know the log.
  const reports = (label: string, href: string): ModuleLink[] => (isQuality(user) ? [{ href, label }] : canRaise(user) ? [{ href: "/report", label: "Report it" }] : []);
  const tools: ModuleLink[] = [
    ...(controller ? [{ href: "/navigator/folder", label: "New Folder" }, { href: "/navigator/tools/presets", label: "Quick Links for All" }, { href: "/navigator/tools/batch", label: "Batch Upload" }] : []),
    ...(can(user, "broadcast") ? [{ href: "/navigator/tools/broadcasts", label: "Broadcasts" }] : []),
  ];
  return [
    {
      name: say("To Do", "القائمة كاملة"), paths: ["/navigator/to-do"], lang,
      menu: [
        { href: "/navigator/to-do/reminder", label: say("New reminder", "تذكير جديد") },
        { href: "/navigator/to-do", label: `${say("All", "الكل")} (${todo.length})` },
        ...TODO_GROUPS.map((g) => ({ href: `/navigator/to-do?group=${g}`, label: `${say(TODO_LABELS[g], TODO_LABELS_AR[g])} (${todo.filter((t) => t.group === g).length})` })),
      ],
    },
    {
      name: "Documents",
      paths: ["/navigator", "/navigator/feedback", "/navigator/search", "/navigator/changes"],
      menu: [
        ...(controller ? [{ href: "/documents/new", label: "New Document" }] : []),
        { href: "/documents", label: "Documents" },
        { href: "/navigator", label: "By department" },
        { href: "/navigator/search", label: "Search" },
        ...(can(user, "readOpenIssues") ? [{ href: "/navigator/reports/in-progress", label: "In Progress" }] : []),
        ...(can(user, "readAllIssues") ? [{ href: "/navigator/reports/review-due", label: "Review Due" }] : []),
        { href: "/navigator/changes", label: "Document Changes" },
        { href: "/documents/copies", label: "Printed Copies" },
        ...(controller ? [{ href: "/navigator/tools/batch", label: "Batch Upload" }] : []),
      ],
    },
    {
      name: "Issue Manager", paths: [ISSUES], record: { prefix: `${ISSUES}/`, under: ISSUES, label: "Issue", close: ISSUES, names: issueNames(db, user) },
      menu: [
        ...(canRaise(user) ? [{ href: `${ISSUES}/new`, label: "New issue" }] : []),
        { href: ISSUES, label: "Issues" },
        { href: `${ISSUES}/reports`, label: "Reports" },
      ],
      setUp: setUp ? [{ href: `${ISSUES}/contacts`, label: "Companies and contacts" }, { href: `${ISSUES}/types`, label: "Issue types" }, { href: `${ISSUES}/admin`, label: "Issue admin" }, { href: `${ISSUES}/workflow`, label: "Workflow" }] : [],
    },
    {
      name: "CAPA", paths: [CAPA], record: { prefix: `${CAPA}/`, under: CAPA, close: CAPA },
      menu: [
        ...(isQuality(user) ? [{ href: `${CAPA}/new`, label: "New CAPA" }] : []),
        { href: CAPA, label: "CAPA Log" },
        ...(setUp ? [{ href: "/navigator/reports/capa-actions", label: "Actions" }, { href: "/navigator/reports/capa-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Change Control", paths: [CHANGES], record: { prefix: `${CHANGES}/`, under: CHANGES, close: CHANGES },
      menu: [
        ...(canRaise(user) ? [{ href: `${CHANGES}/new`, label: "Propose a change" }] : []),
        { href: CHANGES, label: "Change Log" },
        ...(setUp ? [{ href: "/navigator/reports/change-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Complaints", paths: [COMPLAINTS], record: { prefix: `${COMPLAINTS}/`, under: COMPLAINTS, close: COMPLAINTS },
      menu: [
        ...reports("New complaint", `${COMPLAINTS}/new`),
        { href: COMPLAINTS, label: "Complaint Log" },
        ...(setUp ? [{ href: "/navigator/reports/complaint-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Recall", paths: [RECALLS], record: { prefix: `${RECALLS}/`, under: RECALLS, close: RECALLS },
      menu: [
        ...(isQuality(user) ? [{ href: `${RECALLS}/new`, label: "New recall" }] : []),
        { href: RECALLS, label: "Recall Log" },
        ...(setUp ? [{ href: `${RECALLS}/contacts`, label: "Recall contacts" }, { href: "/navigator/reports/recall-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Internal Audit", paths: [AUDITS], record: { prefix: `${AUDITS}/`, under: AUDITS, close: AUDITS },
      menu: [
        ...(isQuality(user) ? [{ href: `${AUDITS}/new`, label: "New audit" }] : []),
        { href: AUDITS, label: "Audit Log" },
        ...(setUp ? [{ href: "/navigator/reports/audit-findings", label: "Findings" }] : []),
        ...(readsProgramme(user) ? [{ href: `${AUDITS}/plan`, label: "Yearly plan" }, { href: `${AUDITS}/auditors`, label: "Auditors and areas" }] : []),
        ...(setUp ? [{ href: "/navigator/reports/audit-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Batch Release", paths: [RELEASES, NONCONFORMANCE], record: { prefix: `${RELEASES}/`, under: RELEASES, close: RELEASES },
      menu: [
        ...(canRaise(user) ? [{ href: `${RELEASES}/new`, label: "Receive a batch" }] : []),
        { href: RELEASES, label: "Release Register" },
        ...reports("Report a non-conformance", `${NONCONFORMANCE}/new`),
        { href: NONCONFORMANCE, label: "Non-conformance Register" },
        ...(isQuality(user) ? [{ href: `${RELEASES}/delegates`, label: "QA delegates" }] : []),
        ...(setUp ? [{ href: "/navigator/reports/release-figures", label: "Figures" }] : []),
      ],
    },
    {
      name: "Deviations", paths: [DEVIATIONS], record: { prefix: `${DEVIATIONS}/`, under: DEVIATIONS, close: DEVIATIONS },
      menu: [
        ...reports("Report a deviation", `${DEVIATIONS}/new`),
        ...(canRaise(user) ? [{ href: `${DEVIATIONS}/new?planned=1`, label: "Ask for a planned deviation" }] : []),
        { href: DEVIATIONS, label: "Deviation Log" },
        ...(setUp ? [{ href: "/navigator/reports/deviation-figures", label: "Figures" }] : []),
      ],
    },
    { name: "Reports", paths: ["/navigator/reports"], menu: [{ href: "/navigator/reports", label: "All Reports" }, ...reportsFor(db, user).map((r) => ({ href: `/navigator/reports/${r.id}`, label: r.title }))] },
    { name: "Tools", paths: ["/navigator/tools", "/navigator/folder", "/navigator/link"], menu: tools.length ? [{ href: "/navigator/tools", label: "All Tools" }, ...tools] : [] },
  ];
}
