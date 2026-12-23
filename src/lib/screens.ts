import type { Place } from "./places.ts";
import { can, has, isPv, type User } from "./users.ts";

export type ModuleLink = { href: string; label: string };

/** IM-03: the Issue Manager is in no menu, since every kind of record Quality follows has a log of its own. Its screens still open by their address, from Home and from a record that came from an issue. */
export const ISSUES = "/navigator/issues";

/** Each person sees the screens their role opens. Every screen checks the role again on the server (AC-07). */
export function screensFor(user: User): ModuleLink[] {
  const links = [
    { href: "/", label: "Home" },
    { href: "/documents", label: "Documents" },
    { href: "/training", label: "Training" },
    { href: "/quality", label: "Records" },
  ];
  if (can(user, "manageUsers") || can(user, "readAudit")) links.push({ href: "/people", label: "People" });
  if (can(user, "readAudit")) links.push({ href: "/audit", label: "Audit trail" });
  if (can(user, "runOperations")) links.push({ href: "/staff-link", label: "Staff link" });
  if (can(user, "readCompliance")) links.push({ href: "/compliance", label: "Compliance" });
  if (can(user, "readCompliance") || can(user, "manageSettings")) links.push({ href: "/system", label: "System" });
  links.push({ href: "/backup", label: "Backup" }); // BR-06: everyone backs up; the server decides what the copy holds
  return links;
}

/** The logs of Quality, wherever they are listed. The Issue Manager is not one of them: every kind of record has a log of its own (IM-03). */
export const LOGS: ModuleLink[] = [
  { href: "/navigator/complaints", label: "Complaints" },
  { href: "/navigator/deviations", label: "Deviations" },
  { href: "/navigator/capa", label: "CAPA" },
  { href: "/navigator/change-control", label: "Changes" },
  { href: "/navigator/recall", label: "Recalls" },
  { href: "/navigator/audits", label: "Audits" },
  { href: "/navigator/release", label: "Batch releases" },
  { href: "/navigator/nonconformance", label: "Non-conformance" },
];

/** Document Control and the System Administrator run the system: only they have the place where it is run. */
export const hasAdministration = (user: User) => can(user, "manageDocuments") || can(user, "manageUsers");
/** Quality: whoever runs or signs the records and the training. */
export const isOfQuality = (user: User) => can(user, "manageIssues");

/**
 * GEN-16: AEGIS is five places, and a person has only those that are their work: everyone has Home and Documents; Quality
 * also Records and Training; whoever runs the system, who is always of Quality too (AC-07), also Administration. A screen
 * with no place of its own is opened from the place it belongs to, and Home leads to whatever waits.
 */
export function placesFor(user: User): Place[] {
  const quality = isOfQuality(user);
  const run = hasAdministration(user);
  const proof = ["/audit", "/compliance", "/system", "/people"];
  // The logs belong to Records; without that place, to the one they are opened from.
  const logs = ["/quality", "/month", "/gaps", "/inspection", "/report", "/reports", "/safety", ISSUES, "/navigator/reports", ...LOGS.map((l) => l.href)];
  return [
    { id: "home", href: "/", label: "Home", owns: ["/navigator/to-do", ...(quality ? [] : logs)] },
    { id: "documents", href: "/documents", label: "Documents", owns: ["/documents", "/navigator"] },
    ...(quality ? [{ id: "records" as const, href: "/quality", label: "Records", owns: [...logs, ...(run ? [] : proof)] }] : []),
    ...(quality ? [{ id: "training" as const, href: "/training", label: "Training", owns: ["/training"] }] : []),
    ...(run ? [{ id: "administration" as const, href: "/administration", label: "Administration", owns: ["/administration", "/navigator/tools", "/staff-link", "/backup", ...proof] }] : []),
  ];
}

export type Door = ModuleLink & { about: string };

const ABOUT: Record<string, string> = {
  "/documents": "Every document, its issues and what changed",
  "/training": "What each person has read and passed",
  "/quality": "Complaints, deviations, CAPA, changes, recalls, audits and batches",
  "/people": "Accounts, roles and access",
  "/audit": "Who did what, when and why",
  "/staff-link": "Who joined, moved and left, from Phoenix",
  "/compliance": "Each requirement, and the test that proves it",
  "/system": "The settings, the holidays and what runs at night",
  "/backup": "A copy to keep outside AEGIS",
};
const door = (l: ModuleLink): Door => ({ ...l, about: ABOUT[l.href] ?? "" });

/** MN-01, GP-01, IN-01: Quality as a whole, on the page of its records: the month, what is missing, and what proves it to an inspector. */
export const wholeOf = (user: User): Door[] => (isOfQuality(user)
  ? [
      { href: "/month", label: "The month", about: "What is dangerous, late or came back, counted this moment" },
      { href: "/inspection", label: "For an inspection", about: "Everything that proves one document or one person, on one page" },
      { href: "/gaps", label: "What is missing", about: "Job titles with no training, roles with no stand-in and the like" },
    ]
  : []);

/** Everything a person may open that has no line of its own in the bar: under Records, or in Administration for whoever runs the system. */
export function alsoHere(user: User): Door[] {
  const inBar = new Set(placesFor(user).map((p) => p.href));
  return screensFor(user).filter((s) => !inBar.has(s.href) && s.href !== "/backup").map(door).concat(broadcastDoor(user), reportsDoor(user));
}
const broadcastDoor = (user: User): Door[] => (can(user, "broadcast") ? [{ href: "/navigator/tools/broadcasts", label: "Broadcasts", about: "A short message everyone sees on Home" }] : []);
const reportsDoor = (user: User): Door[] => (can(user, "readEveryIssue") ? [{ href: "/navigator/reports", label: "Reports and figures", about: "Ready-made lists, to print or to take away" }] : []);

/** GEN-16: Administration, for whoever runs the system: everything that has no work of its own waiting on Home. */
export function administrationOf(user: User): { title: string; doors: Door[] }[] {
  const has = (href: string) => screensFor(user).filter((l) => l.href === href).map(door);
  const controller = can(user, "manageDocuments");
  return [
    { title: "People", doors: [...has("/people"), ...has("/staff-link")] },
    {
      title: "Documents",
      doors: [
        ...(can(user, "readOpenIssues") ? [{ href: "/navigator/reports/in-progress", label: "On their way", about: "Every issue being written, reviewed or signed" }] : []),
        ...(can(user, "readAllIssues") ? [{ href: "/navigator/reports/review-due", label: "To review again", about: "Documents whose review day is near" }, { href: "/documents/copies", label: "Printed copies", about: "Every numbered copy, and who keeps it" }] : []),
        ...(controller ? [{ href: "/navigator/tools/batch", label: "Batch upload", about: "Attach several draft files at once" }, { href: "/navigator/folder", label: "New folder", about: "In the document tree, for everyone or for some" }, { href: "/navigator/tools/presets", label: "Quick links for everyone", about: "The folders at the top of the tree" }] : []),
      ],
    },
    { title: "The system", doors: [...has("/system"), ...has("/backup"), ...broadcastDoor(user)] },
    { title: "The proof", doors: [...has("/audit"), ...has("/compliance"), ...reportsDoor(user)] },
  ].filter((g) => g.doors.length);
}

/** GEN-04, CM-02: the Inspector reads what was done. Nothing waits for them, so their Home is where to look. */
export const readsOnly = (user: User) => has(user, "inspector");
/** What the Inspector may read, on their Home. */
export const readingOf = (user: User): Door[] => screensFor(user).filter((l) => l.href !== "/" && l.href !== "/backup").map(door).concat(reportsDoor(user));
/** RP-06: Pharmacovigilance has one list of its own, beside their Home: every question that was put to them. */
export const safetyDoor = (user: User): Door | null => (isPv(user) ? { href: "/safety", label: "Every safety question", about: "What was asked, what was answered and by whom" } : null);
