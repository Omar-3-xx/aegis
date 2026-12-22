import type { Db } from "./store/db.ts";
import type { MessageStep } from "./store/message-schema.ts";
import { nowIso } from "./time.ts";

/** How the notices begin that the message of the morning names (MS-01). The words of the notice are the notice's own. */
export const LATE_IN_TEAM = "Overdue SOP training in your team";
export const LATE_A_WEEK = "Training a week late";
export const STAFF_CHANGES = "Staff changes";

/** MS-02, TR-09: what a person was already told of a piece of work. Each step of it is said once. */
export const wasTold = (db: Db, userId: number, item: string, step: MessageStep): boolean => !!db.prepare("SELECT 1 FROM message_steps WHERE user_id = ? AND item = ? AND step = ?").get(userId, item, step);
export function told(db: Db, userId: number, item: string, step: MessageStep, at: string) {
  db.prepare("INSERT INTO message_steps (user_id, item, step, at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, item, step) DO UPDATE SET at = excluded.at").run(userId, item, step, at);
}

/** One notice on a person's Home. */
export function notice(db: Db, userId: number, subject: string, body: string, at = nowIso()) {
  db.prepare("INSERT INTO outbox (to_user_id, subject, body, created_at) VALUES (?, ?, ?, ?)").run(userId, subject, body, at);
}

/**
 * Notices AEGIS prepares for people. They wait in the outbox and are shown on the person's home screen. Nothing
 * is e-mailed in release 1: sending is switched on only by Quality's decision (TR-09).
 */
export function alertAdmins(db: Db, subject: string, body: string, exceptHrId?: string) {
  const admins = db.prepare(
    "SELECT u.id FROM users u JOIN user_roles r ON r.user_id = u.id WHERE r.role = 'system_admin' AND u.status = 'active' AND lower(u.hr_id) IS NOT lower(?)",
  ).all(exceptHrId ?? null) as { id: number }[];
  const at = nowIso();
  for (const a of admins) db.prepare("INSERT INTO outbox (to_user_id, subject, body, created_at) VALUES (?, ?, ?, ?)").run(a.id, subject, body, at);
}

/**
 * AT-08: a record, a file or the audit chain was changed outside AEGIS. The System Administrators, who put it right, and
 * the Quality Approvers, who investigate it, are told in the same moment, so no one has to pass it on. The nightly checks
 * find it again and tell it again every night until it is put right.
 */
export function alertTamper(db: Db, subject: string, body: string) {
  const people = db.prepare(
    "SELECT DISTINCT u.id FROM users u JOIN user_roles r ON r.user_id = u.id WHERE r.role IN ('system_admin', 'quality_approver') AND u.status = 'active'",
  ).all() as { id: number }[];
  const at = nowIso();
  for (const p of people) db.prepare("INSERT INTO outbox (to_user_id, subject, body, created_at) VALUES (?, ?, ?, ?)").run(p.id, subject, `${body} The System Administrators and the Quality Approvers are told together: the first put it right, the second investigate it.`, at);
}

export function noticesFor(db: Db, userId: number, limit = 20) {
  return db.prepare("SELECT id, subject, body, created_at FROM outbox WHERE to_user_id = ? ORDER BY id DESC LIMIT ?").all(userId, limit) as {
    id: number; subject: string; body: string; created_at: string;
  }[];
}
