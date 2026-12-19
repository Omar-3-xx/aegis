import { can, type User } from "./users.ts";

export type ModuleLink = { href: string; label: string };

/**
 * NV-01: My Additional Modules in the Navigator: the logs of Quality, then every other screen the person may open. The
 * Issue Manager is not one of them: every kind of record Quality follows has a log of its own (IM-03).
 */
export function additionalModules(user: User): ModuleLink[] {
  return [
    { href: "/navigator/capa", label: "CAPA" },
    { href: "/navigator/change-control", label: "Change Control" },
    { href: "/navigator/complaints", label: "Complaints" },
    { href: "/navigator/recall", label: "Recall" },
    { href: "/navigator/audits", label: "Internal Audit" },
    { href: "/navigator/release", label: "Batch Release" },
    { href: "/navigator/deviations", label: "Deviations" },
    ...screensFor(user).filter((s) => s.href !== "/navigator" && s.href !== "/"),
  ];
}

/** Each person sees the screens their role opens. Every screen checks the role again on the server (AC-07). */
export function screensFor(user: User): ModuleLink[] {
  const links = [
    { href: "/", label: "Home" },
    ...(can(user, "manageDocuments") ? [{ href: "/navigator", label: "Navigator" }] : []),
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

/** A link of the main menu. It is also marked as the open one on the addresses it owns. */
export type MenuLink = ModuleLink & { owns?: string[] };

/**
 * GEN-06: the main menu is four words and More. The four are what people do most days; every other screen a person may
 * open keeps its name and its address, under More.
 */
export function menuFor(user: User): { main: MenuLink[]; more: MenuLink[] } {
  const main: MenuLink[] = [
    { href: "/", label: "Home" },
    { href: "/documents", label: "Documents" },
    { href: "/training", label: "Training" },
    { href: "/quality", label: "Quality", owns: ["/navigator/complaints", "/navigator/capa", "/navigator/change-control", "/navigator/recall", "/navigator/audits", "/navigator/release", "/navigator/nonconformance", "/navigator/deviations"] },
  ];
  const rest = screensFor(user).filter((s) => !main.some((m) => m.href === s.href));
  return { main, more: [{ href: "/how-to", label: "How to" }, ...rest.map((s) => (s.href === "/navigator" ? { ...s, label: "Document Navigator" } : s))] };
}
