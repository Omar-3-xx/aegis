import { AegisError, audit, requireReason } from "./audit.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, isDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";

/**
 * NV-10: a short message everyone sees above the Navigator between two dates. It is a record: never changed, only
 * withdrawn with a reason.
 */
export type Broadcast = { id: number; message: string; show_from: string; show_to: string; set_by_name: string; set_at: string; withdrawn_at: string | null };

const SELECT = "SELECT b.id, b.message, b.show_from, b.show_to, u.name AS set_by_name, b.set_at, b.withdrawn_at FROM broadcasts b JOIN users u ON u.id = b.set_by";

export function currentBroadcasts(db: Db, today = cairoDay()): Broadcast[] {
  return db.prepare(`${SELECT} WHERE b.withdrawn_at IS NULL AND b.show_from <= ? AND b.show_to >= ? ORDER BY b.id DESC`).all(today, today) as Broadcast[];
}

export function allBroadcasts(db: Db): Broadcast[] {
  return db.prepare(`${SELECT} ORDER BY b.id DESC LIMIT 100`).all() as Broadcast[];
}

export function setBroadcast(db: Db, user: User, message: string, from: string, to: string, today = cairoDay()): number {
  assertCan(user, "broadcast");
  const text = message.trim();
  if (text.length < 3) throw new AegisError("Please write the message.");
  if (text.length > 300) throw new AegisError("A broadcast is at most 300 characters.");
  if (!isDay(from) || !isDay(to)) throw new AegisError("Please give the first and the last day to show it.");
  if (to < from) throw new AegisError("The last day is before the first day.");
  if (to < today) throw new AegisError("The last day has already passed.");
  return tx(db, () => {
    const at = nowIso();
    const id = Number(db.prepare("INSERT INTO broadcasts (message, show_from, show_to, set_by, set_at) VALUES (?, ?, ?, ?, ?)").run(text, from, to, user.id, at).lastInsertRowid);
    audit(db, actorOf(user), { action: "Broadcast set", entity: "broadcast", ref: `Broadcast ${id}`, summary: `${user.name} set a broadcast for everyone, shown ${showDate(from)} to ${showDate(to)}.`, after: { message: text, from, to } }, at);
    return id;
  });
}

export function withdrawBroadcast(db: Db, user: User, id: number, reason: string) {
  assertCan(user, "broadcast");
  const why = requireReason(reason);
  const row = db.prepare("SELECT message, withdrawn_at FROM broadcasts WHERE id = ?").get(id) as { message: string; withdrawn_at: string | null } | undefined;
  if (!row || row.withdrawn_at) throw new AegisError("That broadcast is not being shown.");
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE broadcasts SET withdrawn_at = ? WHERE id = ?").run(at, id);
    audit(db, actorOf(user), { action: "Broadcast withdrawn", entity: "broadcast", ref: `Broadcast ${id}`, summary: `${user.name} withdrew a broadcast.`, before: { message: row.message }, reason: why }, at);
  });
}
