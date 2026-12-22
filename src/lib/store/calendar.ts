import type { Db } from "./db.ts";
import { useHolidays, type Holiday } from "../time.ts";

/** GEN-13: gives the working calendar (src/lib/time.ts) the holidays of this store: when it is opened, and after each change. */
export function loadHolidays(db: Db) {
  useHolidays(db.prepare("SELECT day, added_on, removed_on FROM holidays ORDER BY id").all() as Holiday[]);
}
