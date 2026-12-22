/**
 * Schema 23: the official holidays of the working calendar (GEN-13). Before it, a deadline counted in working days knew
 * only the weekend, so a public holiday was counted as a day of work.
 *
 * A holiday is written before it comes and is taken off with a reason, never deleted: a deadline counted while it stood
 * keeps the day it was given (src/lib/holidays.ts), and the row says why.
 */
export const CALENDAR_TABLES = ["holidays"] as const;

const moved = (...columns: string[]) => columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ");

export const CALENDAR = `CREATE TABLE holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  name TEXT NOT NULL CHECK (length(trim(name)) >= 3),
  added_on TEXT NOT NULL,
  added_by INTEGER NOT NULL REFERENCES users(id),
  added_at TEXT NOT NULL,
  removed_on TEXT,
  removed_by INTEGER REFERENCES users(id),
  removed_at TEXT,
  reason TEXT,
  CHECK (day > added_on),
  CHECK ((removed_on IS NULL) = (removed_by IS NULL) AND (removed_on IS NULL) = (removed_at IS NULL) AND (removed_on IS NULL) = (reason IS NULL)),
  CHECK (reason IS NULL OR length(trim(reason)) >= 5)
);
CREATE UNIQUE INDEX holidays_one_a_day ON holidays(day) WHERE removed_on IS NULL;
CREATE TRIGGER holidays_no_delete BEFORE DELETE ON holidays
BEGIN SELECT RAISE(ABORT, 'A holiday is taken off with a reason, never deleted.'); END;
CREATE TRIGGER holidays_locked BEFORE UPDATE ON holidays
WHEN ${moved("day", "name", "added_on", "added_by", "added_at")} OR OLD.removed_on IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'A holiday is never changed. Take it off with a reason and write it again.'); END;`;
