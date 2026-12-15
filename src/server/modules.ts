import { reportsFor } from "@/lib/reports";
import type { ModuleLink } from "@/lib/screens";
import type { Db } from "@/lib/store/db";
import { TODO_GROUPS, TODO_LABELS, type TodoItem } from "@/lib/todo";
import { can, type User } from "@/lib/users";

/** A part of the Navigator with a menu of its own beside the screen (NV-01). */
export type ModuleDef = {
  name: string;
  /** The addresses this part owns. */
  paths: string[];
  menu: ModuleLink[];
  /** The open document is shown in the menu, under this link, with a cross that closes it. */
  record?: { prefix: string; under: string };
};

export function modulesFor(db: Db, user: User, todo: TodoItem[]): ModuleDef[] {
  const controller = can(user, "manageDocuments");
  const tools: ModuleLink[] = [
    ...(controller ? [{ href: "/navigator/folder", label: "New Folder" }, { href: "/navigator/tools/presets", label: "Quick Links for All" }, { href: "/navigator/tools/batch", label: "Batch Upload" }] : []),
    ...(can(user, "broadcast") ? [{ href: "/navigator/tools/broadcasts", label: "Broadcasts" }] : []),
  ];
  return [
    {
      name: "To Do", paths: ["/navigator/to-do"],
      menu: [
        { href: "/navigator/to-do/reminder", label: "New Reminder" },
        { href: "/navigator/to-do", label: `All [${todo.length}]` },
        ...TODO_GROUPS.map((g) => ({ href: `/navigator/to-do?group=${g}`, label: `${TODO_LABELS[g]} [${todo.filter((t) => t.group === g).length}]` })),
      ],
    },
    {
      name: "Documents", paths: ["/navigator/document", "/navigator/feedback"], record: { prefix: "/navigator/document/", under: "/documents" },
      menu: [
        ...(controller ? [{ href: "/documents/new", label: "New Document" }] : []),
        { href: "/documents", label: "Documents" },
        ...(can(user, "readAllIssues") ? [{ href: "/navigator/reports/in-progress", label: "In Progress" }, { href: "/navigator/reports/review-due", label: "Review Due" }] : []),
        { href: "/navigator/changes", label: "Document Changes" },
        ...(controller ? [{ href: "/navigator/tools/batch", label: "Batch Upload" }] : []),
      ],
    },
    { name: "Reports", paths: ["/navigator/reports"], menu: [{ href: "/navigator/reports", label: "All Reports" }, ...reportsFor(db, user).map((r) => ({ href: `/navigator/reports/${r.id}`, label: r.title }))] },
    { name: "Tools", paths: ["/navigator/tools", "/navigator/folder", "/navigator/link"], menu: tools.length ? [{ href: "/navigator/tools", label: "All Tools" }, ...tools] : [] },
  ];
}
