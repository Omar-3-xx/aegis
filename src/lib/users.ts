import { createHash, randomBytes } from "node:crypto";
import { AegisError, audit, recordEvent, requireReason, SYSTEM, type Actor } from "./audit.ts";
import { checkPasswordRules, hashPassword, needsRehash, verifyPassword } from "./auth/password.ts";
import { matchStep, newSecret } from "./auth/totp.ts";
import { PV_ROLES } from "./store/report-schema.ts";
import { ROLES } from "./store/schema.ts";
import { tx, type Db } from "./store/db.ts";
import { alertAdmins, notice } from "./notices.ts";
import { nowIso, showTime } from "./time.ts";

/**
 * People, roles and sign-in (AC-01 to AC-11). One personal account per employee, keyed by the Phoenix HR id
 * (SL-06). Roles are granted by a System Administrator with a reason; segregation of duties is enforced here
 * and again by triggers in the schema (AC-08).
 */
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  system_admin: "System Administrator",
  document_controller: "Document Controller",
  quality_approver: "Quality Approver",
  reviewer: "Reviewer",
  employee: "Employee",
  inspector: "Inspector (read only)",
  qppv: "QPPV",
  qppv_deputy: "Deputy QPPV",
};

/**
 * Roles whose new password is confirmed with a second factor (AC-04). Since 14 December 2026 (owner's decision) the
 * code is asked when a password is set with a set-up code (a first password, or a forgotten one), never at sign-in.
 */
export const PRIVILEGED: Role[] = ["system_admin", "document_controller", "quality_approver"];

export const LOCK_AFTER = 5;
export const IDLE_MINUTES = 15;
/** AC-06: the longest a session lasts, however active it is (owner's decision, 18 December 2026). */
export const MAX_SESSION_HOURS = 12;
const SETUP_HOURS = 72;

export type User = {
  id: number;
  hr_id: string;
  name: string;
  email: string | null;
  job_title: string;
  department: string | null;
  manager_hr_id: string | null;
  status: "active" | "disabled";
  joined_on: string | null;
  left_on: string | null;
  must_change_password: number;
  has_password: number;
  has_second_factor: number;
  locked: number;
  failed_attempts: number;
  last_sign_in_at: string | null;
  roles: Role[];
};

const USER_COLUMNS = `id, hr_id, name, email, job_title, department, manager_hr_id, status, joined_on, left_on,
  must_change_password, password_hash IS NOT NULL AS has_password, totp_secret IS NOT NULL AS has_second_factor,
  locked, failed_attempts, last_sign_in_at`;

/** Every role row an account holds, whether or not it is in force. */
function heldRoles(db: Db, userId: number): Role[] {
  return (db.prepare("SELECT role FROM user_roles WHERE user_id = ? ORDER BY role").all(userId) as { role: Role }[]).map((r) => r.role);
}

/** True for the builder of AEGIS while the builder rule is on (AC-08). */
export function isBuilder(hrId: string): boolean {
  const builder = builderHrId();
  return !!builder && hrId.trim().toLowerCase() === builder.toLowerCase();
}

/** Only Inspector and Employee count for the builder (AC-08), even a role held from before the rule was switched on. */
const BUILDER_ROLES: Role[] = ["inspector", "employee"];

function withRoles(db: Db, row: Omit<User, "roles"> | undefined): User | null {
  if (!row) return null;
  const held = heldRoles(db, row.id);
  const roles = isBuilder(row.hr_id) ? held.filter((r) => BUILDER_ROLES.includes(r)) : held;
  return { ...row, roles };
}

export function getUser(db: Db, id: number): User | null {
  return withRoles(db, db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id) as Omit<User, "roles"> | undefined);
}

export function userByHrId(db: Db, hrId: string): User | null {
  return withRoles(db, db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE hr_id = ?`).get(hrId.trim()) as Omit<User, "roles"> | undefined);
}

export function listUsers(db: Db): User[] {
  const rows = db.prepare(`SELECT ${USER_COLUMNS} FROM users ORDER BY status, name`).all() as Omit<User, "roles">[];
  return rows.map((r) => withRoles(db, r) as User);
}

export function actorOf(user: Pick<User, "id" | "name">): Actor & { id: number } {
  return { id: user.id, name: user.name };
}

export function has(user: Pick<User, "roles" | "status"> | null, ...roles: Role[]): boolean {
  return !!user && user.status === "active" && roles.some((r) => user.roles.includes(r));
}

/**
 * Who may do what. The Inspector is read-only everywhere (CM-02).
 *
 * AC-07 (owner, 21 December 2026): a System Administrator holds every right except approving. It writes and runs
 * documents, training, the Issue Manager and the overdue lists as Document Control does. It never approves, reviews the
 * audit trail or changes Quality's settings (AC-08), and printed copies stay with Document Control, whose role the
 * database itself asks of the person who issues, prints or hands one out (src/lib/store/copy-schema.ts).
 */
export const CAN = {
  manageDocuments: ["document_controller", "system_admin"] as Role[],
  /** PC-01 to PC-10: printed copies. Only Document Control: the database refuses any other role (copy-schema.ts). */
  manageCopies: ["document_controller"] as Role[],
  /** PC-05, PC-10: copies taken back, lost or destroyed, and scanned. Quality only, as the database asks. */
  takeBackCopies: ["document_controller", "quality_approver"] as Role[],
  approveQuality: ["quality_approver"] as Role[],
  /**
   * The roles that read every document: its Effective and Obsolete issues, its history and its signed originals. The
   * Inspector is one of them, for internal audits and EDA inspections (CM-02).
   */
  readAllIssues: ["document_controller", "quality_approver", "inspector", "system_admin"] as Role[],
  /** DC-09, CM-02: the roles that also read an issue in Draft, In Review or Approved, or one cancelled. Never the Inspector. */
  readOpenIssues: ["document_controller", "quality_approver", "system_admin"] as Role[],
  manageTraining: ["document_controller", "quality_approver", "system_admin"] as Role[],
  seeOverdue: ["document_controller", "quality_approver", "inspector", "system_admin"] as Role[],
  /** TR-08, TR-18, CM-02: everybody's training record and certificates. Any other person: their own, and their team's. */
  readTraining: ["document_controller", "quality_approver", "inspector", "system_admin"] as Role[],
  /** IM-01 to IM-11: Quality runs the Issue Manager; the same roles that read the audit trail read every issue. */
  manageIssues: ["document_controller", "quality_approver", "system_admin"] as Role[],
  readEveryIssue: ["document_controller", "quality_approver", "inspector", "system_admin"] as Role[],
  manageUsers: ["system_admin"] as Role[],
  readAudit: ["quality_approver", "document_controller", "inspector", "system_admin"] as Role[],
  reviewAudit: ["quality_approver"] as Role[],
  manageSettings: ["quality_approver"] as Role[],
  runOperations: ["system_admin"] as Role[],
  readCompliance: ["quality_approver", "document_controller", "inspector", "system_admin"] as Role[],
  /** DC-18: the export right. Word copies are uncontrolled, so only the roles that already read every issue hold it. */
  exportCopies: ["quality_approver", "document_controller", "inspector", "system_admin"] as Role[],
  /** RP-06: whether something is a safety case. Pharmacovigilance alone, as the database asks (report-schema.ts). */
  answerSafety: [...PV_ROLES] as Role[],
};

/** RP-06: the QPPV and the deputy. Only they say whether something is a safety case. */
export const isPv = (user: Pick<User, "roles" | "status"> | null): boolean => has(user, ...CAN.answerSafety);

/** GEN-16: who may read AEGIS in Arabic: everyone but Quality, Pharmacovigilance, the administrators and the Inspector. */
export const hasArabic = (user: Pick<User, "roles" | "status">): boolean => !has(user, "system_admin", "document_controller", "quality_approver", "inspector", ...PV_ROLES);

export function can(user: User | null, what: keyof typeof CAN): boolean {
  return has(user, ...CAN[what]);
}

export function assertCan(user: User | null, what: keyof typeof CAN): asserts user is User {
  if (!can(user, what)) throw new AegisError("Your role does not allow this.");
}

export type NewPerson = {
  hrId: string;
  name: string;
  email?: string | null;
  jobTitle: string;
  department?: string | null;
  managerHrId?: string | null;
  joinedOn?: string | null;
};

/** AC-02: an account comes from the staff link, or from a System Administrator with a recorded reason. */
export function createUser(db: Db, actor: Actor, person: NewPerson, reason: string, at = nowIso()): User {
  const why = actor === SYSTEM ? reason : requireReason(reason);
  const hrId = person.hrId.trim();
  const name = person.name.trim();
  if (!hrId || !name) throw new AegisError("An account needs the person's HR id and full name.");
  if (db.prepare("SELECT 1 FROM users WHERE hr_id = ?").get(hrId)) throw new AegisError("This person already has an account. Accounts are never shared or duplicated.");
  const email = person.email?.trim() || null;
  if (email && db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) throw new AegisError("That e-mail address already belongs to another account.");
  const id = tx(db, () => {
    const result = db.prepare(
      `INSERT INTO users (hr_id, name, email, job_title, department, manager_hr_id, status, joined_on, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run(hrId, name, email, person.jobTitle.trim(), person.department?.trim() || null, person.managerHrId?.trim() || null, person.joinedOn ?? null, at);
    const id = Number(result.lastInsertRowid);
    db.prepare("INSERT INTO user_roles (user_id, role, granted_at) VALUES (?, 'employee', ?)").run(id, at);
    audit(db, actor, {
      action: "Account created", entity: "user", ref: name, summary: `Account created for ${name} (${person.jobTitle}).`,
      after: { name, jobTitle: person.jobTitle, department: person.department ?? null, roles: ["employee"] }, reason: why,
    }, at);
    return id;
  });
  return getUser(db, id) as User;
}

/**
 * AC-02: a System Administrator corrects a person's job title, with a recorded reason. The staff link keeps the job
 * title of a person it reads from Phoenix, so this is for a person added by hand, such as an external consultant.
 */
export function changeJobTitle(db: Db, admin: User, userId: number, jobTitle: string, reason: string, at = nowIso()) {
  assertCan(admin, "manageUsers");
  const why = requireReason(reason);
  const target = getUser(db, userId);
  if (!target) throw new AegisError("Unknown person.");
  const title = jobTitle.trim();
  if (!title) throw new AegisError("A job title cannot be empty.");
  if (title === target.job_title) return;
  tx(db, () => {
    db.prepare("UPDATE users SET job_title = ? WHERE id = ?").run(title, userId);
    audit(db, actorOf(admin), {
      action: "Job title changed", entity: "user", ref: target.name, summary: `Job title of ${target.name} changed to ${title}.`,
      before: { jobTitle: target.job_title }, after: { jobTitle: title }, reason: why,
    }, at);
  });
}

/**
 * AC-02, AC-13: a System Administrator sets the line manager of a person added by hand, such as an external
 * consultant, with a recorded reason. The line manager confirms the person's access in each access review. A person in
 * the Phoenix staff list keeps the line manager Phoenix holds.
 */
/** Whether the Phoenix staff link reads this person, and so sets their job title and line manager. */
export const inStaffList = (db: Db, hrId: string): boolean => !!db.prepare("SELECT 1 FROM staff_snapshot WHERE hr_key = ?").get(hrId.toLowerCase());

export function changeLineManager(db: Db, admin: User, userId: number, managerHrId: string, reason: string, at = nowIso()) {
  assertCan(admin, "manageUsers");
  const why = requireReason(reason);
  const target = getUser(db, userId);
  if (!target) throw new AegisError("Unknown person.");
  if (inStaffList(db, target.hr_id)) {
    throw new AegisError(`${target.name} is in the Phoenix staff list, which sets their line manager.`);
  }
  const hr = managerHrId.trim();
  const manager = hr ? userByHrId(db, hr) : null;
  if (hr && (!manager || manager.status !== "active")) throw new AegisError("Choose an active person as the line manager.");
  if (manager && manager.id === target.id) throw new AegisError("Nobody is their own line manager.");
  const next = manager?.hr_id ?? null;
  if (next === target.manager_hr_id) return;
  const was = target.manager_hr_id ? userByHrId(db, target.manager_hr_id)?.name ?? target.manager_hr_id : null;
  tx(db, () => {
    db.prepare("UPDATE users SET manager_hr_id = ? WHERE id = ?").run(next, userId);
    audit(db, actorOf(admin), {
      action: "Line manager changed", entity: "user", ref: target.name,
      summary: manager ? `${manager.name} is now the line manager of ${target.name}.` : `${target.name} has no line manager in AEGIS now.`,
      before: { manager: was }, after: { manager: manager?.name ?? null }, reason: why,
    }, at);
  });
}

/**
 * AC-09: the System Administrators who can act: active and not locked. A locked one does not count toward the two;
 * neither does the builder of AEGIS (AC-08).
 */
function adminCount(db: Db, exceptUserId?: number): number {
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM user_roles r JOIN users u ON u.id = r.user_id
     WHERE r.role = 'system_admin' AND u.status = 'active' AND u.locked = 0 AND u.id IS NOT ? AND lower(u.hr_id) IS NOT lower(?)`,
  ).get(exceptUserId ?? null, builderHrId()) as { n: number };
  return row.n;
}

/** AC-09, AC-10: true when disabling this person would leave fewer than two System Administrators who can act. */
export function wouldLeaveTooFewAdmins(db: Db, userId: number): boolean {
  const target = getUser(db, userId);
  return !!target && target.status === "active" && target.roles.includes("system_admin") && adminCount(db, userId) < 2;
}

export function builderHrId(): string | null {
  return process.env.AEGIS_BUILDER_HR_ID?.trim() || null;
}

/**
 * AC-08 and AC-09: a role is granted only by an administrator, with a reason, within segregation of duties. Nobody
 * gives a role to themselves: another System Administrator gives it.
 *
 * AC-04, AC-17: the first role that controls documents, approves or administers AEGIS ends a password that was chosen without
 * an authenticator, and every session of it. The person sets a new one with a set-up code and an authenticator.
 */
export function grantRole(db: Db, admin: User, userId: number, role: Role, reason: string) {
  assertCan(admin, "manageUsers");
  const why = requireReason(reason);
  const target = getUser(db, userId);
  if (!target) throw new AegisError("Unknown person.");
  if (target.id === admin.id) throw new AegisError("Nobody gives a role to themselves. Another System Administrator gives it, with the reason.");
  if (target.status !== "active") throw new AegisError("Roles can only be given to an active account.");
  const held = heldRoles(db, userId);
  if (held.includes(role)) return;
  if (role === "quality_approver" && target.roles.includes("system_admin")) throw new AegisError("A System Administrator cannot also be a Quality Approver.");
  if (role === "system_admin" && target.roles.includes("quality_approver")) throw new AegisError("A Quality Approver cannot also be a System Administrator.");
  if (isBuilder(target.hr_id) && !BUILDER_ROLES.includes(role)) {
    throw new AegisError("The builder of AEGIS holds no role in the live system other than Inspector.");
  }
  const at = nowIso();
  const first = PRIVILEGED.includes(role) && !target.roles.some((r) => PRIVILEGED.includes(r));
  tx(db, () => {
    db.prepare("INSERT INTO user_roles (user_id, role, granted_at) VALUES (?, ?, ?)").run(userId, role, at);
    if (first) {
      db.prepare("UPDATE users SET password_hash = NULL WHERE id = ?").run(userId);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
      spendPasses(db, userId, at);
    }
    audit(db, actorOf(admin), {
      action: "Role granted", entity: "user", ref: target.name,
      summary: `${ROLE_LABELS[role]} given to ${target.name}.${first && target.has_password ? " Their password was ended: they set a new one with a set-up code and an authenticator." : ""}`,
      before: { roles: held }, after: { roles: [...held, role] }, reason: why,
    }, at);
  });
}

export function revokeRole(db: Db, admin: User, userId: number, role: Role, reason: string) {
  assertCan(admin, "manageUsers");
  const why = requireReason(reason);
  const target = getUser(db, userId);
  // A role the builder rule keeps out of force can still be removed by hand.
  const held = target ? heldRoles(db, userId) : [];
  if (!target || !held.includes(role)) return;
  if (role === "system_admin" && !isBuilder(target.hr_id) && adminCount(db, userId) < 2) {
    throw new AegisError("AEGIS must keep at least two System Administrators. Give the role to someone else first.");
  }
  const at = nowIso();
  tx(db, () => {
    db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = ?").run(userId, role);
    audit(db, actorOf(admin), {
      action: "Role removed", entity: "user", ref: target.name, summary: `${ROLE_LABELS[role]} removed from ${target.name}.`,
      before: { roles: held }, after: { roles: held.filter((r) => r !== role) }, reason: why,
    }, at);
  });
}

export function systemAdminCount(db: Db): number {
  return adminCount(db);
}

/**
 * AC-10: a leaver's account is disabled; their records stay, attributed to them. Every role but Employee (which every
 * account holds) is removed with it, each removal recorded, so an account turned on again gets each role back only
 * from a System Administrator, with a reason (AC-09).
 *
 * The staff link (SYSTEM) is not held to the two System Administrators here: it checks first, and holds a System
 * Administrator's account for a decision instead of disabling it (staff-link.ts, AC-09).
 */
export function disableUser(db: Db, actor: Actor, userId: number, leftOn: string | null, reason: string, at = nowIso()) {
  const target = getUser(db, userId);
  if (!target || target.status === "disabled") return;
  if (target.roles.includes("system_admin") && actor !== SYSTEM && adminCount(db, userId) < 2) {
    throw new AegisError("AEGIS must keep at least two System Administrators. Give the role to someone else first.");
  }
  tx(db, () => {
    db.prepare("UPDATE users SET status = 'disabled', left_on = ? WHERE id = ?").run(leftOn, userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    audit(db, actor, {
      action: "Account disabled", entity: "user", ref: target.name, summary: `Account of ${target.name} disabled${leftOn ? ` (left ${leftOn})` : ""}.`,
      before: { status: "active" }, after: { status: "disabled", leftOn }, reason,
    }, at);
    let held = heldRoles(db, userId);
    for (const role of held.filter((r) => r !== "employee")) {
      db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = ?").run(userId, role);
      const after = held.filter((r) => r !== role);
      audit(db, actor, {
        action: "Role removed", entity: "user", ref: target.name, summary: `${ROLE_LABELS[role]} removed from ${target.name} with the account.`,
        before: { roles: held }, after: { roles: after }, reason,
      }, at);
      held = after;
    }
  });
}

/** AC-09, AC-10: an account turned on again holds Employee only; every other role is given again, with its reason. */
export function enableUser(db: Db, admin: User, userId: number, reason: string) {
  assertCan(admin, "manageUsers");
  const why = requireReason(reason);
  const target = getUser(db, userId);
  if (!target || target.status === "active") return;
  const at = nowIso();
  tx(db, () => {
    db.prepare("UPDATE users SET status = 'active', left_on = NULL WHERE id = ?").run(userId);
    audit(db, actorOf(admin), { action: "Account enabled", entity: "user", ref: target.name, summary: `Account of ${target.name} enabled again.`, before: { status: "disabled" }, after: { status: "active" }, reason: why }, at);
  });
}

/** AC-17: every way in from Phoenix that is still open for this person is closed. A password that was set, or a role, ends them all. */
export function spendPasses(db: Db, userId: number, at: string) {
  db.prepare("UPDATE phoenix_entries SET used_at = ? WHERE user_id = ? AND used_at IS NULL").run(at, userId);
}

/**
 * AC-04: a person whose authenticator is lost sets up a new one. Another System Administrator ends the old one, with a
 * reason; the password and any waiting set-up code end with it, so the next set-up code asks for a new password and a
 * new authenticator together. That code is issued by somebody else (resetBy), and the person, Quality and the other System
 * Administrators are told at once.
 */
export function resetSecondFactor(db: Db, admin: User, userId: number, reason: string) {
  assertCan(admin, "manageUsers");
  const why = requireReason(reason);
  const target = getUser(db, userId);
  if (!target || target.status !== "active") throw new AegisError("An authenticator is ended only for an active account.");
  if (target.id === admin.id) throw new AegisError("Another System Administrator ends your authenticator.");
  if (!target.has_second_factor) throw new AegisError(`${target.name} has no authenticator set up.`);
  const at = nowIso();
  tx(db, () => {
    db.prepare("UPDATE users SET totp_secret = NULL, totp_last_step = NULL, password_hash = NULL WHERE id = ?").run(userId);
    db.prepare("DELETE FROM setup_codes WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    spendPasses(db, userId, at);
    audit(db, actorOf(admin), {
      action: "Second factor ended", entity: "user", ref: target.name, reason: why,
      summary: `The authenticator and the password of ${target.name} were ended: they set both again with a new set-up code.`,
      after: { userId },
    }, at);
    db.prepare("INSERT INTO outbox (to_user_id, subject, body, created_at) VALUES (?, ?, ?, ?)").run(
      userId, "Your AEGIS authenticator was ended",
      `${admin.name} ended your AEGIS authenticator and password on ${showTime(at)}. You set both again with a set-up code handed to you in person. If you did not ask for this, tell Quality at once.`, at,
    );
    const others = db.prepare(
      "SELECT DISTINCT u.id FROM users u JOIN user_roles r ON r.user_id = u.id WHERE r.role IN ('system_admin', 'quality_approver', 'document_controller') AND u.status = 'active' AND u.id NOT IN (?, ?)",
    ).all(userId, admin.id) as { id: number }[];
    for (const o of others) notice(db, o.id, `The authenticator of ${target.name} was ended`, `${admin.name} ended the AEGIS authenticator and password of ${target.name} on ${showTime(at)}. Reason: ${why} Another System Administrator gives ${target.name} the set-up code in person. If that looks wrong to you, ask ${target.name} at once.`, at);
  });
}

/** AC-04: who ended this person's authenticator, until the person has set a password again. */
function resetBy(db: Db, userId: number): number | null {
  const row = db.prepare(
    `SELECT a.actor_id FROM audit_events a WHERE a.action = 'Second factor ended' AND a.entity = 'user' AND json_extract(a.after_json, '$.userId') = ?
       AND NOT EXISTS (SELECT 1 FROM audit_events p WHERE p.seq > a.seq AND p.action = 'Password set' AND p.actor_id = ?) ORDER BY a.seq DESC LIMIT 1`,
  ).get(userId, userId) as { actor_id: number | null } | undefined;
  return row?.actor_id ?? null;
}

/**
 * AC-04: a new authenticator takes two System Administrators: one ends the old one, another issues the set-up code. Only a System Administrator whose own is ended may get it from them, when no other can sign in to issue it.
 */
function assertNotAlone(db: Db, admin: User, target: User) {
  if (resetBy(db, target.id) !== admin.id) return;
  const another = db.prepare(
    "SELECT 1 FROM users u JOIN user_roles r ON r.user_id = u.id WHERE r.role = 'system_admin' AND u.status = 'active' AND u.password_hash IS NOT NULL AND u.id NOT IN (?, ?)",
  ).get(admin.id, target.id);
  if (another || !target.roles.includes("system_admin")) throw new AegisError(`You ended the authenticator of ${target.name}, so another System Administrator issues their set-up code.`);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * A set-up code lets a person choose their own password the first time, or after a reset. It is shown once to
 * the administrator to hand over in person; only its hash is kept, and it expires after 72 hours. No password
 * is ever shown, printed or sent (AC-03).
 */
export function issueSetupCode(db: Db, admin: User, userId: number, now = Date.now()): string {
  assertCan(admin, "manageUsers");
  const target = getUser(db, userId);
  if (!target || target.status !== "active") throw new AegisError("Set-up codes are only for active accounts.");
  assertNotAlone(db, admin, target);
  const code = randomBytes(9).toString("base64url").toUpperCase().replace(/[^A-Z0-9]/g, "7").slice(0, 12);
  tx(db, () => {
    db.prepare("INSERT INTO setup_codes (user_id, code_hash, expires_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at")
      .run(userId, hashToken(code), now + SETUP_HOURS * 3_600_000);
    // A code handed over in person starts the count of wrong codes and passwords again (AC-05).
    db.prepare("UPDATE users SET failed_attempts = 0 WHERE id = ?").run(userId);
    audit(db, actorOf(admin), { action: "Set-up code issued", entity: "user", ref: target.name, summary: `A set-up code was issued to ${target.name}.` }, nowIso(now));
  });
  return code.match(/.{1,4}/g)!.join("-");
}

/**
 * AC-03, for the nightly run: a set-up code that expired before it was used is recorded once and every System
 * Administrator is told, so a person who never managed to set their password is not left stuck unnoticed. A new code
 * that also expires unused is reported again. Returns how many were reported.
 */
export function reportExpiredSetupCodes(db: Db, now = Date.now()): number {
  const expired = db.prepare(
    "SELECT s.user_id, s.expires_at FROM setup_codes s JOIN users u ON u.id = s.user_id WHERE s.expires_at < ? AND u.status = 'active' ORDER BY s.expires_at",
  ).all(now) as { user_id: number; expires_at: number }[];
  let reported = 0;
  for (const code of expired) {
    const user = getUser(db, code.user_id);
    if (!user) continue;
    const expiredAt = new Date(code.expires_at).toISOString();
    const after = { expiredAt };
    const already = db.prepare("SELECT 1 FROM audit_events WHERE action = 'Set-up code expired unused' AND entity_ref = ? AND after_json = ?").get(user.name, JSON.stringify(after));
    if (already) continue;
    const state = user.has_password
      ? `${user.name} still has their old password, but has not set the new one.`
      : `${user.name} has never set a password, so they cannot sign in to AEGIS.`;
    tx(db, () => {
      audit(db, SYSTEM, { action: "Set-up code expired unused", entity: "user", ref: user.name, summary: `The set-up code of ${user.name} expired on ${showTime(expiredAt)} without being used.`, after }, nowIso(now));
      alertAdmins(db, `A set-up code expired unused: ${user.name}`, `The set-up code of ${user.name} (${user.job_title}) expired on ${showTime(expiredAt)} without being used. ${state} When you can hand one over in person, give a new code on their page under People.`);
    });
    reported += 1;
  }
  return reported;
}

/** What a privileged person proves, beside the set-up code, before their new password is kept (AC-04). */
export type SecondFactorNeed = "none" | "enter" | "enrol";

export function secondFactorNeed(user: Pick<User, "roles" | "has_second_factor">): SecondFactorNeed {
  if (!user.roles.some((r) => PRIVILEGED.includes(r))) return "none";
  return user.has_second_factor ? "enter" : "enrol";
}

const SETUP_REFUSAL = "That HR id and set-up code do not match, or the code has expired.";

/**
 * AC-03: every refused set-up code is recorded, with why, so an administrator can see where a person got stuck.
 * The person is still told only that the HR id and code do not match: the record says more than the screen.
 */
function refuseSetupCode(db: Db, hrId: string, user: User | null, why: string, now: number): never {
  const ref = user ? user.name : hrId.trim().slice(0, 60) || "(blank)";
  const summary = user ? `Set-up code refused for ${user.name}: ${why}` : `Set-up code refused: ${why}`;
  recordEvent(db, SYSTEM, { action: "Set-up code refused", entity: user ? "user" : "security", ref, summary }, nowIso(now));
  throw new AegisError(SETUP_REFUSAL);
}

/**
 * AC-03, AC-05: a wrong set-up code for a known account counts with the wrong passwords. The fifth in a row locks the
 * account, and a locked account takes no code at all, so guessing ends there. The code itself is kept: once a System
 * Administrator (or, for a System Administrator, the host) unlocks the account, the person uses the same code, so
 * someone who knows only an HR id cannot leave the first administrator with no way in. It still expires as before.
 * The person is told only that the HR id and code do not match.
 */
function refuseWrongSetupCode(db: Db, hrId: string, user: User, now: number): never {
  const failures = user.failed_attempts + 1;
  const lock = failures >= LOCK_AFTER;
  const at = nowIso(now);
  tx(db, () => {
    db.prepare("UPDATE users SET failed_attempts = ?, locked = ? WHERE id = ?").run(failures, lock ? 1 : user.locked, user.id);
    if (lock) audit(db, SYSTEM, { action: "Account locked", entity: "user", ref: user.name, summary: `The account of ${user.name} was locked after ${LOCK_AFTER} wrong codes or passwords in a row. Its set-up code works again once the account is unlocked.` }, at);
  });
  refuseSetupCode(db, hrId, user, "the code is not the latest one issued (a new code replaces the one before it).", now);
}

function setupCodeHolder(db: Db, hrId: string, code: string, now: number): { user: User; codeHash: string } {
  const user = userByHrId(db, hrId.trim());
  if (!user) refuseSetupCode(db, hrId, null, "no account has this HR id.", now);
  if (user.status !== "active") refuseSetupCode(db, hrId, user, "the account is disabled.", now);
  if (user.locked) refuseSetupCode(db, hrId, user, "the account is locked.", now);
  const row = db.prepare("SELECT code_hash, expires_at FROM setup_codes WHERE user_id = ?").get(user.id) as { code_hash: string; expires_at: number } | undefined;
  if (!row) refuseSetupCode(db, hrId, user, "no set-up code is waiting (it was already used, or withdrawn).", now);
  if (row.expires_at < now) refuseSetupCode(db, hrId, user, "the code had expired.", now);
  const codeHash = hashToken(code.replace(/[\s-]/g, "").toUpperCase());
  if (row.code_hash !== codeHash) refuseWrongSetupCode(db, hrId, user, now);
  return { user, codeHash };
}

/**
 * The first half of setting a password: the HR id and set-up code are checked, the code is not spent, and the
 * second factor the person must give with their new password is named (AC-03, AC-04).
 */
export function checkSetupCode(db: Db, hrId: string, code: string, now = Date.now()): { user: User; secondFactor: SecondFactorNeed } {
  const { user } = setupCodeHolder(db, hrId, code, now);
  return { user, secondFactor: secondFactorNeed(user) };
}

/**
 * A wrong or reused authenticator code while setting a password counts with the wrong passwords. The fifth in a
 * row locks the account and withdraws the set-up code, so only a System Administrator can open it again (AC-05).
 */
function refuseSecondFactor(db: Db, user: User, now: number): never {
  const failures = user.failed_attempts + 1;
  const lock = failures >= LOCK_AFTER;
  tx(db, () => {
    db.prepare("UPDATE users SET failed_attempts = ?, locked = ? WHERE id = ?").run(failures, lock ? 1 : user.locked, user.id);
    audit(db, SYSTEM, { action: "Failed second factor", entity: "user", ref: user.name, summary: `Wrong or reused authenticator code for ${user.name} while setting a password (${failures} in a row).` }, nowIso(now));
    if (lock) {
      db.prepare("DELETE FROM setup_codes WHERE user_id = ?").run(user.id);
      audit(db, SYSTEM, { action: "Account locked", entity: "user", ref: user.name, summary: `The account of ${user.name} was locked and its set-up code withdrawn after ${LOCK_AFTER} wrong authenticator codes.` }, nowIso(now));
    }
  });
  throw new AegisError(lock
    ? "This account is now locked and the set-up code no longer works. Ask a System Administrator to unlock it and give you a new code."
    : "That authenticator code is not right, or it was already used. Wait for the next code.");
}

/**
 * AC-03, AC-04: a person chooses a password with the one-time set-up code an administrator gave them. A
 * Document Controller, Quality Approver or System Administrator also gives a code from their authenticator
 * application, checked before anything is written: from the application already set up, or, the first time,
 * from the new key (`secondFactor.secret`) the screen showed them, which is then kept.
 */
export async function setPasswordWithCode(
  db: Db, hrId: string, code: string, password: string, now = Date.now(), secondFactor?: { code: string; secret?: string },
): Promise<User> {
  checkPasswordRules(password);
  const { user, codeHash } = setupCodeHolder(db, hrId, code, now);
  const need = secondFactorNeed(user);
  let step: number | null = null;
  if (need === "enter") {
    const row = db.prepare("SELECT totp_secret, totp_last_step FROM users WHERE id = ?").get(user.id) as { totp_secret: string; totp_last_step: number | null };
    step = secondFactor?.code ? matchStep(row.totp_secret, secondFactor.code, now) : null;
    if (step === null || (row.totp_last_step !== null && step <= row.totp_last_step)) refuseSecondFactor(db, user, now);
  } else if (need === "enrol") {
    step = secondFactor?.code && secondFactor.secret ? matchStep(secondFactor.secret, secondFactor.code, now) : null;
    if (step === null) refuseSecondFactor(db, user, now);
  }
  const hash = await hashPassword(password);
  tx(db, () => {
    // Checked again inside the write: two requests carrying one set-up code or one authenticator code cannot both pass.
    if (!db.prepare("SELECT 1 FROM setup_codes WHERE user_id = ? AND code_hash = ?").get(user.id, codeHash)) throw new AegisError(SETUP_REFUSAL);
    // AC-04: and so is what the person's roles ask for, as they are now.
    if (secondFactorNeed(getUser(db, user.id)!) !== need) throw new AegisError("Your roles were changed while you set your password, so nothing was saved. Enter your set-up code again.");
    if (need === "enrol") {
      db.prepare("UPDATE users SET totp_secret = ?, totp_last_step = ? WHERE id = ?").run(secondFactor!.secret!, step, user.id);
      audit(db, actorOf(user), { action: "Second factor set up", entity: "user", ref: user.name, summary: `${user.name} set up an authenticator application.` }, nowIso(now));
    } else if (need === "enter") {
      const claimed = db.prepare("UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)").run(step, user.id, step);
      if (claimed.changes !== 1) throw new AegisError("That authenticator code was already used. Wait for the next code.");
    }
    db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, failed_attempts = 0, locked = 0 WHERE id = ?").run(hash, user.id);
    db.prepare("DELETE FROM setup_codes WHERE user_id = ?").run(user.id);
    // C4: whoever was signed in as this person is signed out, and the person is told whose code set the password.
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    spendPasses(db, user.id, nowIso(now));
    const issued = codeIssuer(db, user);
    const how = need === "none" ? "with a set-up code" : "with a set-up code and an authenticator code";
    const from = issued ? ` issued by ${issued.by} on ${showTime(issued.at)}` : "";
    audit(db, actorOf(user), {
      action: "Password set", entity: "user", ref: user.name, summary: `${user.name} chose a password ${how}${from}.`,
      after: issued ? { codeIssuedBy: issued.by, codeIssuedAt: issued.at } : undefined,
    }, nowIso(now));
    db.prepare("INSERT INTO outbox (to_user_id, subject, body, created_at) VALUES (?, ?, ?, ?)").run(
      user.id, "Your AEGIS password was set",
      `Your AEGIS password was set on ${showTime(nowIso(now))} with a set-up code${from}. Every other session of yours was ended. If you did not set it yourself, tell Quality at once.`,
      nowIso(now),
    );
  });
  return getUser(db, user.id) as User;
}

/** Who issued the set-up code a person used, read from the audit trail (C4). */
function codeIssuer(db: Db, user: User): { by: string; at: string } | null {
  const row = db.prepare(
    "SELECT actor_name, at FROM audit_events WHERE action = 'Set-up code issued' AND entity = 'user' AND entity_ref = ? ORDER BY seq DESC LIMIT 1",
  ).get(user.name) as { actor_name: string; at: string } | undefined;
  return row ? { by: row.actor_name, at: row.at } : null;
}

/** C4: what Quality checks at every review of the audit trail: who was given a way in, and who used it. */
export const ACCESS_ACTIONS = [
  "Set-up code issued", "Password set", "Password changed", "Second factor set up", "Second factor ended", "Role granted", "Role removed", "Account locked", "Account unlocked",
  "Account enabled", "Account created",
] as const;

export function accessEvents(db: Db, sinceIso: string, limit = 200) {
  return db.prepare(
    `SELECT seq, at, actor_name, action, entity_ref, summary, reason FROM audit_events
     WHERE entity = 'user' AND at >= ? AND action IN (${ACCESS_ACTIONS.map(() => "?").join(", ")}) ORDER BY seq DESC LIMIT ?`,
  ).all(sinceIso, ...ACCESS_ACTIONS, limit) as { seq: number; at: string; actor_name: string; action: string; entity_ref: string; summary: string; reason: string | null }[];
}

export type SignInResult =
  | { ok: false; message: string }
  | { ok: true; user: User };

const GENERIC_REFUSAL = "That HR id or password is not right.";

/** AC-05: five failures in a row, at sign-in or at a signature, lock the account until an administrator unlocks it. */
export async function signIn(db: Db, login: string, password: string, now = Date.now()): Promise<SignInResult> {
  const key = login.trim();
  const row = db.prepare("SELECT id, password_hash FROM users WHERE hr_id = ? OR email = ?").get(key, key) as
    | { id: number; password_hash: string | null }
    | undefined;
  const good = await verifyPassword(password, row?.password_hash ?? null);
  const at = nowIso(now);
  const user = row ? getUser(db, row.id) : null;
  if (!user) {
    recordEvent(db, SYSTEM, { action: "Failed sign-in", entity: "security", ref: key.slice(0, 60) || "(blank)", summary: "Sign-in refused: unknown account." }, at);
    return { ok: false, message: GENERIC_REFUSAL };
  }
  // NF-05, AC-05: only the right password learns that the account is disabled or locked. Every refusal is recorded.
  if (user.status !== "active") {
    recordEvent(db, SYSTEM, { action: "Failed sign-in", entity: "user", ref: user.name, summary: `Sign-in refused: the account of ${user.name} is disabled${good ? "" : " (and the password was wrong)"}.` }, at);
    return { ok: false, message: good ? "This account is disabled." : GENERIC_REFUSAL };
  }
  if (user.locked) {
    recordEvent(db, SYSTEM, { action: "Failed sign-in", entity: "user", ref: user.name, summary: `Sign-in refused: the account of ${user.name} is locked${good ? "" : " (and the password was wrong)"}.` }, at);
    return { ok: false, message: good ? "This account is locked. Ask a System Administrator to unlock it." : GENERIC_REFUSAL };
  }
  if (!user.has_password) {
    // Nothing can be guessed here, so nothing is counted: anybody could otherwise lock people out before their first password.
    recordEvent(db, SYSTEM, { action: "Failed sign-in", entity: "user", ref: user.name, summary: `Sign-in refused: ${user.name} has not set a password yet.` }, at);
    return { ok: false, message: GENERIC_REFUSAL };
  }
  if (!good) {
    const failures = user.failed_attempts + 1;
    const lock = failures >= LOCK_AFTER ? 1 : 0;
    tx(db, () => {
      db.prepare("UPDATE users SET failed_attempts = ?, locked = ? WHERE id = ?").run(failures, lock, user.id);
      audit(db, SYSTEM, { action: "Failed sign-in", entity: "user", ref: user.name, summary: `Wrong password for ${user.name} (${failures} in a row).` }, at);
      if (lock) audit(db, SYSTEM, { action: "Account locked", entity: "user", ref: user.name, summary: `The account of ${user.name} was locked after ${LOCK_AFTER} failed sign-ins.` }, at);
    });
    return { ok: false, message: lock ? "This account is now locked. Ask a System Administrator to unlock it." : GENERIC_REFUSAL };
  }
  // AC-03: a hash made with an older, lower cost is made again with today's, in the same step as the sign-in. If that
  // fails (a password shorter than today's rule, or the server short of memory), the person still signs in with the
  // right password, the old hash stays, and the failure is recorded: it is tried again at the next sign-in.
  const stored = row!.password_hash;
  let renewed: { from: string; to: string } | undefined;
  if (needsRehash(stored)) {
    try {
      renewed = { from: stored!, to: await hashPassword(password) };
    } catch (error) {
      const why = error instanceof AegisError ? error.message : "the server could not make it.";
      recordEvent(db, SYSTEM, { action: "Password hash not renewed", entity: "security", ref: user.name, summary: `The stored password hash of ${user.name} was kept as it was at sign-in: ${why}` }, at);
    }
  }
  // AC-04: sign-in asks for the password only, every role alike; the authenticator code is asked when a password is set.
  completeSignIn(db, user, now, renewed);
  return { ok: true, user };
}

/**
 * AC-03, GEN-06: when a person last signed in, newest first, from the audit trail. The newest is usually the session in
 * use, so the ones before it are what tell a person that somebody else used the account.
 */
export function signInsOf(db: Db, userId: number, count = 3): string[] {
  return (db.prepare("SELECT at FROM audit_events WHERE action = 'Signed in' AND actor_id = ? ORDER BY seq DESC LIMIT ?").all(userId, count) as { at: string }[]).map((r) => r.at);
}

export function completeSignIn(db: Db, user: User, now = Date.now(), renewed?: { from: string; to: string }) {
  const at = nowIso(now);
  tx(db, () => {
    db.prepare("UPDATE users SET failed_attempts = 0, last_sign_in_at = ? WHERE id = ?").run(at, user.id);
    audit(db, actorOf(user), { action: "Signed in", entity: "security", ref: user.name, summary: `${user.name} signed in.` }, at);
    // Only the hash that was checked is replaced: a password changed meanwhile is never overwritten.
    if (renewed && db.prepare("UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?").run(renewed.to, user.id, renewed.from).changes === 1) {
      audit(db, actorOf(user), { action: "Password hash renewed", entity: "security", ref: user.name, summary: `The stored password hash of ${user.name} was made again with today's stronger setting at sign-in.` }, at);
    }
  });
}

export function startEnrolment(): string {
  return newSecret();
}

export function unlockUser(db: Db, admin: User, userId: number, reason: string) {
  assertCan(admin, "manageUsers");
  const why = requireReason(reason);
  const target = getUser(db, userId);
  if (!target) return;
  tx(db, () => {
    db.prepare("UPDATE users SET locked = 0, failed_attempts = 0 WHERE id = ?").run(userId);
    audit(db, actorOf(admin), { action: "Account unlocked", entity: "user", ref: target.name, summary: `The account of ${target.name} was unlocked.`, reason: why });
  });
}

/**
 * C6, AC-05: when no System Administrator can sign in, the one who runs the host unlocks a System Administrator's
 * account from its command line (`scripts/unlock-account.ts`), with a reason. Every other account is unlocked by a
 * System Administrator on the People screen.
 */
export function unlockOnHost(db: Db, hrId: string, reason: string, at = nowIso()): User {
  const why = requireReason(reason);
  const target = userByHrId(db, hrId);
  if (!target) throw new AegisError("No account has this HR id.");
  if (!target.roles.includes("system_admin")) throw new AegisError(`${target.name} is not a System Administrator: a System Administrator unlocks the account on the People screen.`);
  if (!target.locked) throw new AegisError(`The account of ${target.name} is not locked.`);
  tx(db, () => {
    db.prepare("UPDATE users SET locked = 0, failed_attempts = 0 WHERE id = ?").run(target.id);
    audit(db, SYSTEM, { action: "Account unlocked", entity: "user", ref: target.name, summary: `The account of ${target.name} was unlocked from the command line on the host.`, reason: why }, at);
  });
  return getUser(db, target.id) as User;
}

/**
 * A signature: the person enters their own password again at the moment of signing (TR-06, AC-12). A wrong password
 * counts with wrong passwords at sign-in (C6): the fifth in a row locks the account and ends its sessions.
 */
export async function confirmIdentity(db: Db, user: User, password: string, now = Date.now(), purpose = "a signature"): Promise<boolean> {
  const row = db.prepare("SELECT password_hash, locked FROM users WHERE id = ?").get(user.id) as { password_hash: string | null; locked: number };
  if (row.locked) return false;
  if (await verifyPassword(password, row.password_hash)) return true;
  const at = nowIso(now);
  tx(db, () => {
    db.prepare("UPDATE users SET failed_attempts = failed_attempts + 1 WHERE id = ?").run(user.id);
    const { failed_attempts: failures, locked } = db.prepare("SELECT failed_attempts, locked FROM users WHERE id = ?").get(user.id) as { failed_attempts: number; locked: number };
    audit(db, SYSTEM, { action: "Wrong password at signing", entity: "user", ref: user.name, summary: `Wrong password for ${user.name} at ${purpose} (${failures} in a row).` }, at);
    if (!locked && failures >= LOCK_AFTER) {
      db.prepare("UPDATE users SET locked = 1 WHERE id = ?").run(user.id);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
      audit(db, SYSTEM, { action: "Account locked", entity: "user", ref: user.name, summary: `The account of ${user.name} was locked and signed out after ${LOCK_AFTER} wrong passwords in a row.` }, at);
    }
  });
  return false;
}

/**
 * AC-03: a person changes their own password. The present password is asked first and a wrong one counts with the
 * wrong passwords (AC-05); the new one follows the same rules as every password. Every other session of the person
 * ends, the one they changed it from (`keepToken`) excepted, and they are told on their home screen.
 */
export async function changeOwnPassword(db: Db, user: User, current: string, next: string, keepToken?: string, now = Date.now()): Promise<void> {
  checkPasswordRules(next);
  if (next === current) throw new AegisError("The new password is the same as the present one. Choose another.");
  const { password_hash: checked } = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(user.id) as { password_hash: string | null };
  if (!(await confirmIdentity(db, user, current, now, "the change of their own password"))) {
    const { locked } = db.prepare("SELECT locked FROM users WHERE id = ?").get(user.id) as { locked: number };
    throw new AegisError(locked
      ? "This account is locked. Ask a System Administrator to unlock it."
      : "Your present password is not right. Nothing was changed.");
  }
  const hash = await hashPassword(next);
  const at = nowIso(now);
  tx(db, () => {
    // AC-04: only the password that was checked is replaced: one ended meanwhile, with a role given or an authenticator ended, stays ended.
    const changed = db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, failed_attempts = 0 WHERE id = ? AND status = 'active' AND locked = 0 AND password_hash = ?").run(hash, user.id, checked);
    if (changed.changes !== 1) throw new AegisError("This account cannot change its password now. Ask a System Administrator.");
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?").run(user.id, keepToken ? hashToken(keepToken) : null);
    spendPasses(db, user.id, at);
    audit(db, actorOf(user), { action: "Password changed", entity: "user", ref: user.name, summary: `${user.name} changed their own password. Every other session of theirs was ended.` }, at);
    db.prepare("INSERT INTO outbox (to_user_id, subject, body, created_at) VALUES (?, ?, ?, ?)").run(
      user.id, "Your AEGIS password was changed",
      `Your AEGIS password was changed on ${showTime(at)}. Every other session of yours was ended. If you did not change it yourself, tell Quality at once.`,
      at,
    );
  });
}

// Sessions (AC-06): a random token in an HttpOnly cookie; only its hash is stored; idle for 15 minutes ends it, and
// none lasts longer than 12 hours, however active it is.
export function createSession(db: Db, userId: number, stage: "password" | "full", now = Date.now()): string {
  const token = randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions (token_hash, user_id, stage, created_at, last_seen) VALUES (?, ?, ?, ?, ?)").run(hashToken(token), userId, stage, now, now);
  return token;
}

export function upgradeSession(db: Db, token: string) {
  db.prepare("UPDATE sessions SET stage = 'full' WHERE token_hash = ?").run(hashToken(token));
}

export function sessionUser(db: Db, token: string, now = Date.now(), stage: "password" | "full" = "full"): User | null {
  const row = db.prepare("SELECT user_id, stage, created_at, last_seen FROM sessions WHERE token_hash = ?").get(hashToken(token)) as
    | { user_id: number; stage: string; created_at: number; last_seen: number }
    | undefined;
  if (!row) return null;
  if (now - row.last_seen > IDLE_MINUTES * 60_000 || now - row.created_at > MAX_SESSION_HOURS * 3_600_000) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
    return null;
  }
  if (row.stage !== stage) return null;
  db.prepare("UPDATE sessions SET last_seen = ? WHERE token_hash = ?").run(now, hashToken(token));
  const user = getUser(db, row.user_id);
  return user && user.status === "active" ? user : null;
}

export function endSession(db: Db, token: string) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
}

/** AC-11: the user access report, for the periodic access review. */
export function accessReport(db: Db) {
  return listUsers(db).map((u) => ({ name: u.name, jobTitle: u.job_title, department: u.department, status: u.status, roles: u.roles.map((r) => ROLE_LABELS[r]), lastSignIn: u.last_sign_in_at }));
}

/**
 * The first System Administrator, at installation. Allowed only while AEGIS has no active System Administrator at
 * all, so it works on an empty store and also after the staff link has already created everyone's account (the
 * nightly run reads the staff list as soon as its token is set). An existing account is given the role; otherwise
 * the account is made. The builder of AEGIS is refused (AC-08), as everywhere else.
 */
export function bootstrapAdmin(db: Db, person: NewPerson): User {
  // A locked System Administrator still blocks this: they are unlocked on the host (C6), never replaced from it.
  const anyAdmin = db.prepare(
    "SELECT 1 FROM user_roles r JOIN users u ON u.id = r.user_id WHERE r.role = 'system_admin' AND u.status = 'active' AND lower(u.hr_id) IS NOT lower(?)",
  ).get(builderHrId());
  if (anyAdmin) throw new AegisError("AEGIS already has a System Administrator; roles are given on the People screen.");
  if (isBuilder(person.hrId)) {
    throw new AegisError("The builder of AEGIS holds no role in the live system other than Inspector.");
  }
  return tx(db, () => {
    const existing = userByHrId(db, person.hrId);
    if (existing && existing.status !== "active") throw new AegisError("Roles can only be given to an active account.");
    const user = existing ?? createUser(db, SYSTEM, person, "First System Administrator, created at installation.");
    db.prepare("INSERT INTO user_roles (user_id, role, granted_at) VALUES (?, 'system_admin', ?)").run(user.id, nowIso());
    audit(db, SYSTEM, {
      action: "Role granted", entity: "user", ref: user.name, summary: `System Administrator given to ${user.name} at installation.`,
      before: existing ? { roles: existing.roles } : undefined, after: { roles: [...(existing?.roles ?? ["employee"]), "system_admin"] },
    });
    return getUser(db, user.id) as User;
  });
}
