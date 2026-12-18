import type { Db } from "./store/db.ts";
import { nowIso } from "./time.ts";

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

export function noticesFor(db: Db, userId: number, limit = 20) {
  return db.prepare("SELECT id, subject, body, created_at FROM outbox WHERE to_user_id = ? ORDER BY id DESC LIMIT ?").all(userId, limit) as {
    id: number; subject: string; body: string; created_at: string;
  }[];
}
