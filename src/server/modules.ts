import { reportsFor } from "@/lib/reports";
import type { Db } from "@/lib/store/db";
import { TODO_GROUPS, TODO_LABELS, type TodoItem } from "@/lib/todo";
import { isManagerOfAnyone } from "@/lib/training";
import { can, type User } from "@/lib/users";

/**
 * The parts of AEGIS a person's role opens, for the module list, the sidebar and the menu beside each module. Leaving
 * a link out is only a courtesy: every screen checks the role again on the server (AC-07).
 */
export type ModuleLink = { href: string; label: string };
export type ModuleDef = {
  id: string;
  name: string;
  href: string;
  /** The addresses this module owns; the longest match wins. */
  paths: string[];
  /** The menu beside the screen; none means the screen takes the whole width. */
  menu: ModuleLink[];
  /** A record open in this module is shown in the menu with a cross that closes it. */
  record?: { prefix: string; under: string; label: string };
  /** Listed in the module list and under My Additional Modules. */
  listed: boolean;
};

export function modulesFor(db: Db, user: User, todo: TodoItem[]): ModuleDef[] {
  const trains = can(user, "manageTraining") || can(user, "seeOverdue");
  const all = can(user, "readAllIssues");
  const out: ModuleDef[] = [
    { id: "navigator", name: "AEGIS Navigator", href: "/navigator", paths: ["/navigator"], menu: [], listed: false },
    {
      id: "todo", name: "To Do", href: "/to-do", paths: ["/to-do"], listed: false,
      menu: [
        { href: "/to-do/reminder", label: "New Reminder" },
        { href: "/to-do", label: `All [${todo.length}]` },
        ...TODO_GROUPS.map((g) => ({ href: `/to-do?group=${g}`, label: `${TODO_LABELS[g]} [${todo.filter((t) => t.group === g).length}]` })),
      ],
    },
    { id: "reports", name: "Reports", href: "/reports", paths: ["/reports"], listed: false, menu: [{ href: "/reports", label: "All Reports" }, ...reportsFor(db, user).map((r) => ({ href: `/reports/${r.id}`, label: r.title }))] },
    {
      id: "documents", name: "Document Manager", href: "/documents", paths: ["/documents"], listed: true, record: { prefix: "/documents/", under: "/documents", label: "" },
      menu: [
        ...(can(user, "manageDocuments") ? [{ href: "/documents/new", label: "New Document" }] : []),
        { href: "/documents", label: "Documents" },
        ...(all ? [{ href: "/reports/in-progress", label: "In Progress" }, { href: "/reports/review-due", label: "Review Due" }] : []),
        { href: "/changes", label: "Changes" },
        ...(can(user, "manageDocuments") ? [{ href: "/tools/batch", label: "Batch Upload" }] : []),
      ],
    },
    {
      id: "training", name: "Training Manager", href: "/training", paths: ["/training"], listed: true, record: { prefix: "/training/record/", under: "/training", label: "Training Record" },
      menu: [
        { href: "/training", label: "My Training" },
        ...(trains ? [{ href: "/training/matrix", label: "Training Matrix" }, { href: "/training/plan", label: "Annual Plan" }] : []),
        ...(trains || isManagerOfAnyone(db, user) ? [{ href: "/training/compliance", label: "Compliance" }, { href: "/reports/overdue", label: "Overdue" }] : []),
      ],
    },
  ];
  if (can(user, "manageUsers") || can(user, "readAudit")) {
    out.push({ id: "people", name: "People Manager", href: "/people", paths: ["/people"], listed: true, menu: [{ href: "/people", label: "Accounts" }], record: { prefix: "/people/", under: "/people", label: "This Account" } });
  }
  if (can(user, "readAudit")) out.push({ id: "audit", name: "Audit Trail", href: "/audit", paths: ["/audit"], listed: true, menu: [] });
  if (can(user, "readCompliance")) out.push({ id: "compliance", name: "Compliance Matrix", href: "/compliance", paths: ["/compliance"], listed: true, menu: [] });
  if (can(user, "runOperations")) out.push({ id: "staff-link", name: "Staff Link", href: "/staff-link", paths: ["/staff-link"], listed: true, menu: [] });
  if (can(user, "readCompliance") || can(user, "manageSettings")) out.push({ id: "system", name: "System", href: "/system", paths: ["/system"], listed: true, menu: [] });
  out.push({ id: "backup", name: "Backup", href: "/backup", paths: ["/backup"], listed: true, menu: [] }); // BR-06: everyone backs up; the server decides what the copy holds
  const tools: ModuleLink[] = [];
  if (can(user, "broadcast")) tools.push({ href: "/tools/broadcasts", label: "Broadcasts" });
  if (can(user, "manageDocuments")) tools.push({ href: "/navigator/folder", label: "New Folder" }, { href: "/tools/presets", label: "Quick Links for All" }, { href: "/tools/batch", label: "Batch Upload" });
  out.push({ id: "tools", name: "Tools", href: "/tools", paths: ["/tools"], listed: false, menu: tools.length ? [{ href: "/tools", label: "All Tools" }, ...tools] : [] });
  return out;
}
