import { can, type User } from "./users.ts";

export type ModuleLink = { href: string; label: string };

/** Each person sees the screens their role opens. Every screen checks the role again on the server (AC-07). */
export function screensFor(user: User): ModuleLink[] {
  const links = [
    { href: "/", label: "Home" },
    { href: "/navigator", label: "Navigator" },
    { href: "/documents", label: "Documents" },
    { href: "/training", label: "Training" },
  ];
  if (can(user, "manageUsers") || can(user, "readAudit")) links.push({ href: "/people", label: "People" });
  if (can(user, "readAudit")) links.push({ href: "/audit", label: "Audit trail" });
  if (can(user, "runOperations")) links.push({ href: "/staff-link", label: "Staff link" });
  if (can(user, "readCompliance")) links.push({ href: "/compliance", label: "Compliance" });
  if (can(user, "readCompliance") || can(user, "manageSettings")) links.push({ href: "/system", label: "System" });
  links.push({ href: "/backup", label: "Backup" }); // BR-06: everyone backs up; the server decides what the copy holds
  return links;
}
