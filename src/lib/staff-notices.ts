import { audit, SYSTEM } from "./audit.ts";
import { copiesHeldBy } from "./copies.ts";
import { notice, STAFF_CHANGES } from "./notices.ts";
import type { Change, FeedPerson } from "./staff-link.ts";
import type { Db } from "./store/db.ts";
import { showDate } from "./time.ts";
import { todoFor } from "./todo.ts";
import { has, listUsers, ROLE_LABELS, userByHrId, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * SL-07: who is told of a joiner, a mover and a leaver. An inspection found that Pharmacovigilance was not told by Human
 * Resources, so the person who heads each of the two departments is told of every one, and the line manager, the old and the
 * new, of their own. One notice for each read of the list, however many changes are in it.
 */
export const TOLD_OF_STAFF = [
  { department: "Human Resources", office: "Human Resources" },
  { department: "QPPV", office: "Pharmacovigilance" },
] as const;

/** Whoever heads a department: its people whose line manager is not one of it. */
export function headsOf(users: User[], department: string): User[] {
  const its = users.filter((u) => u.status === "active" && u.department?.trim().toLowerCase() === department.toLowerCase());
  const ids = new Set(its.map((u) => u.hr_id.toLowerCase()));
  return its.filter((u) => !u.manager_hr_id || !ids.has(u.manager_hr_id.toLowerCase()));
}

/** What a leaving day written in Phoenix, moved or taken back says. The change of the account itself comes on the day. */
export type Leaving = { kind: "leaving"; person: FeedPerson; staying: boolean };
export function leavingOf(before: ReadonlyMap<string, FeedPerson>, employees: FeedPerson[], today: string): Leaving[] {
  return employees.flatMap((p): Leaving[] => {
    const old = before.get(p.hrId.toLowerCase());
    if (!old || p.status !== "active" || old.leavingDate === p.leavingDate) return [];
    if (p.leavingDate !== null) return p.leavingDate > today ? [{ kind: "leaving", person: p, staying: false }] : [];
    // Taken back before the day came. After it, the person is a returner, whom an administrator decides about.
    return old.status === "active" && old.leavingDate! > today ? [{ kind: "leaving", person: p, staying: true }] : [];
  });
}

/** What a person still has in AEGIS, read before their account is closed. */
export type StillHas = { copies: number; work: number };
export const stillHas = (db: Db, user: User, today: string): StillHas => ({
  copies: copiesHeldBy(db, user.id).length,
  work: todoFor(db, user, today).filter((i) => i.group === "incoming" && !i.key.startsWith("training:")).length,
});
const has_ = (h: StillHas) => `${h.copies ? ` Printed copies to hand back: ${h.copies}.` : ""}${h.work ? ` Work still open in AEGIS: ${h.work}.` : ""}`;

/** One change, as it was carried out. */
export type Done = {
  change: Extract<Change, { kind: "joiner" | "mover" | "leaver" }> | Leaving;
  /** How many trainings a joiner or a mover was given, and how many of the old job were taken off. */
  given?: number;
  dropped?: number;
  has?: StillHas;
};

function linesOf(db: Db, d: Done): { managers: (string | null)[]; name: string; says: string; toManager: string; toAdmins?: string } {
  const c = d.change;
  const named = (hr: string | null) => (hr ? userByHrId(db, hr)?.name ?? "not in AEGIS" : "none");
  if (c.kind === "joiner") {
    const says = `${c.person.fullName} joined as ${c.person.jobTitle || "a new employee"}. Training given: ${d.given ?? 0}.`;
    return { managers: [c.person.managerHrId], name: c.person.fullName, says, toManager: says };
  }
  if (c.kind === "mover") {
    const [was, now] = [c.before, c.person];
    const moved = [
      was.jobTitle.toLowerCase() !== now.jobTitle.toLowerCase() ? `Job: ${was.jobTitle || "none"} to ${now.jobTitle || "none"}.` : "",
      (was.department ?? "") !== (now.department ?? "") ? `Department: ${was.department ?? "none"} to ${now.department ?? "none"}.` : "",
      (was.managerHrId ?? "").toLowerCase() !== (now.managerHrId ?? "").toLowerCase() ? `Line manager: ${named(was.managerHrId)} to ${named(now.managerHrId)}.` : "",
      d.given ? `Training given: ${d.given}.` : "",
      d.dropped ? `Training of the old job taken off: ${d.dropped}.` : "",
    ].filter(Boolean).join(" ");
    const says = `${now.fullName} moved. ${moved}`;
    const roles = userByHrId(db, now.hrId)?.roles.filter((r) => r !== "employee").map((r) => ROLE_LABELS[r]).join(", ");
    return { managers: [was.managerHrId, now.managerHrId], name: now.fullName, says, toManager: says, toAdmins: roles ? `${now.fullName} moved and keeps these roles in AEGIS: ${roles}. Check whether the new job still needs them.` : undefined };
  }
  if (c.kind === "leaving") {
    const says = c.staying ? `${c.person.fullName} is staying: the leaving day was taken back.` : `${c.person.fullName} leaves on ${showDate(c.person.leavingDate)}.`;
    return { managers: [c.person.managerHrId], name: c.person.fullName, says, toManager: c.staying ? says : `${says}${d.has ? has_(d.has) : ""}` };
  }
  const says = `${c.name} has left${c.leftOn ? `, on ${showDate(c.leftOn)}` : ""}. The account is closed.`;
  return { managers: [userByHrId(db, c.hrId)?.manager_hr_id ?? null], name: c.name, says, toManager: `${says}${d.has ? has_(d.has) : ""}` };
}

/** SL-07: tells them, inside the same transaction as the changes. Returns how many people were told. */
export function tellOfStaff(db: Db, done: Done[], today: string, at: string): number {
  if (!done.length) return 0;
  const users = listUsers(db);
  const active = new Map(users.filter((u) => u.status === "active").map((u) => [u.hr_id.toLowerCase(), u]));
  const letters = new Map<number, { user: User; lines: string[] }>();
  const say = (user: User | undefined, about: string, line: string) => {
    if (!user || user.name === about) return; // nobody is told of their own move or leaving here
    if (!letters.has(user.id)) letters.set(user.id, { user, lines: [] });
    const { lines } = letters.get(user.id)!;
    if (!lines.includes(line)) lines.push(line);
  };
  const offices = TOLD_OF_STAFF.map((o) => ({ ...o, heads: headsOf(users, o.department) }));
  const admins = [...active.values()].filter((u) => has(u, "system_admin"));
  for (const l of done.map((d) => linesOf(db, d))) {
    const managers = l.managers.flatMap((hr) => active.get(hr?.toLowerCase() ?? "") ?? []);
    for (const m of managers) say(m, l.name, l.toManager);
    for (const o of offices) for (const h of o.heads) if (!managers.some((m) => m.id === h.id)) say(h, l.name, l.says);
    if (l.toAdmins) for (const a of admins) say(a, l.name, l.toAdmins);
  }
  // An office with nobody in it is itself told, to those who can put it right: an unheard change is the fault this rule is for.
  const unheard = offices.filter((o) => !o.heads.length).map((o) => o.office);
  if (unheard.length) for (const a of admins) say(a, "", `Nobody of ${unheard.join(" or ")} could be told: AEGIS has no active person in that department.`);
  for (const { user, lines } of letters.values()) notice(db, user.id, `${STAFF_CHANGES}, ${today}`, lines.join("\n"), at);
  audit(db, SYSTEM, {
    action: "Staff changes told", entity: "staff-link", ref: today,
    summary: `${countOf(done.length, "staff change")} told to ${[...letters.values()].map((l) => l.user.name).join(", ") || "nobody"}.${unheard.length ? ` Nobody of ${unheard.join(" or ")} could be told.` : ""}`,
  }, at);
  return letters.size;
}
