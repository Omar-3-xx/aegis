import type { Db } from "./store/db.ts";
import { cairoDay } from "./time.ts";

/**
 * NV-10: a short message everyone sees above the Navigator between two dates. It is a record: never changed and never
 * deleted (the store refuses both). From release 1.77.0 (step 11 of the approved design) no new message is set and
 * none is withdrawn here: what reaches everyone is an SOP that takes effect, which each person reads and signs. A
 * message set before that release is still shown until its last day.
 */
export type Broadcast = { id: number; message: string; show_from: string; show_to: string; set_by_name: string; set_at: string; withdrawn_at: string | null };

const SELECT = "SELECT b.id, b.message, b.show_from, b.show_to, u.name AS set_by_name, b.set_at, b.withdrawn_at FROM broadcasts b JOIN users u ON u.id = b.set_by";

export function currentBroadcasts(db: Db, today = cairoDay()): Broadcast[] {
  return db.prepare(`${SELECT} WHERE b.withdrawn_at IS NULL AND b.show_from <= ? AND b.show_to >= ? ORDER BY b.id DESC`).all(today, today) as Broadcast[];
}
