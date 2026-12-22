import { AegisError, audit, requireReason } from "./audit.ts";
import { loadHolidays } from "./store/calendar.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, cairoDay, daysBetween, isDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * GEN-13: the official holidays, written once a year by a System Administrator from the list the Cabinet announces, and
 * corrected when a holiday is moved. A holiday counts for the deadlines given after the day it is written (time.ts), so
 * a change here never moves a deadline already given. A deadline at the Authority never counts one.
 */
export type HolidayRow = { id: number; day: string; name: string; added_on: string; added_by_name: string; removed_on: string | null; removed_by_name: string | null; reason: string | null };

/** The longest holiday written in one go: the two feasts are four days at most, with a day either side. */
const LONGEST = 10;
/** From this month of the year the list of the next one is asked for (1 December). */
const ASK_FROM = "12-01";

export function holidaysOf(db: Db, year: number): HolidayRow[] {
  return db.prepare(
    `SELECT h.id, h.day, h.name, h.added_on, a.name AS added_by_name, h.removed_on, r.name AS removed_by_name, h.reason
     FROM holidays h JOIN users a ON a.id = h.added_by LEFT JOIN users r ON r.id = h.removed_by
     WHERE substr(h.day, 1, 4) = ? ORDER BY h.day, h.id`,
  ).all(String(year)) as HolidayRow[];
}

/** Writes a holiday of one day or more. Every day of it is a row of its own, so one of them can be taken off later. */
export function addHoliday(db: Db, admin: User, input: { from: string; to: string; name: string }, today = cairoDay(), at = nowIso()): number {
  assertCan(admin, "runOperations");
  const name = input.name.trim();
  const to = input.to || input.from;
  if (name.length < 3) throw new AegisError("Please give the holiday's name.");
  if (!isDay(input.from) || !isDay(to)) throw new AegisError("Please give the day of the holiday, for example 07/01/2027.");
  if (to < input.from) throw new AegisError("The last day of the holiday is before its first.");
  if (input.from <= today) throw new AegisError("A holiday is written before it comes: a deadline already given never moves.");
  const length = daysBetween(input.from, to) + 1;
  if (length > LONGEST) throw new AegisError(`Write a holiday of ${LONGEST} days at most. Check the two dates.`);
  const days = Array.from({ length }, (_, i) => addDays(input.from, i));
  const taken = db.prepare(`SELECT day, name FROM holidays WHERE removed_on IS NULL AND day IN (${days.map(() => "?").join(",")}) ORDER BY day`).get(...days) as { day: string; name: string } | undefined;
  if (taken) throw new AegisError(`${showDate(taken.day)} is already on the list as ${taken.name}.`);
  tx(db, () => {
    const put = db.prepare("INSERT INTO holidays (day, name, added_on, added_by, added_at) VALUES (?, ?, ?, ?, ?)");
    for (const day of days) put.run(day, name, today, admin.id, at);
    const when = length === 1 ? showDate(input.from) : `${showDate(input.from)} to ${showDate(to)}`;
    audit(db, actorOf(admin), {
      action: "Official holiday added", entity: "calendar", ref: input.from.slice(0, 4),
      summary: `${name}, ${when}, is an official holiday. It counts for the deadlines given after ${showDate(today)}.`, after: { name, days },
    }, at);
  });
  loadHolidays(db);
  return length;
}

/** Takes a day off the list, with the reason. The deadlines given while it stood keep their day. */
export function removeHoliday(db: Db, admin: User, id: number, reason: string, today = cairoDay(), at = nowIso()) {
  assertCan(admin, "runOperations");
  const why = requireReason(reason);
  const row = db.prepare("SELECT day, name, removed_on FROM holidays WHERE id = ?").get(id) as { day: string; name: string; removed_on: string | null } | undefined;
  if (!row || row.removed_on) throw new AegisError("That holiday is not on the list.");
  if (row.day <= today) throw new AegisError("A holiday that has come stays on the list.");
  tx(db, () => {
    db.prepare("UPDATE holidays SET removed_on = ?, removed_by = ?, removed_at = ?, reason = ? WHERE id = ?").run(today, admin.id, at, why, id);
    audit(db, actorOf(admin), {
      action: "Official holiday taken off", entity: "calendar", ref: row.day.slice(0, 4),
      summary: `${row.name}, ${showDate(row.day)}, is no longer an official holiday. The deadlines given until ${showDate(today)} keep their day.`, before: { name: row.name, day: row.day }, reason: why,
    }, at);
  });
  loadHolidays(db);
}

/** The year whose list is not written yet: this one, or from 1 December the next. Null when nothing is missing. */
export function yearToWrite(db: Db, today = cairoDay()): { year: number; since: string; due: string } | null {
  const year = Number(today.slice(0, 4));
  const none = (y: number) => !db.prepare("SELECT 1 FROM holidays WHERE removed_on IS NULL AND substr(day, 1, 4) = ? LIMIT 1").get(String(y));
  if (none(year) && today < `${year}-${ASK_FROM}`) return { year, since: `${year}-01-01`, due: `${year}-01-01` };
  if (today >= `${year}-${ASK_FROM}` && none(year + 1)) return { year: year + 1, since: `${year}-${ASK_FROM}`, due: `${year}-12-31` };
  return null;
}

export const holidaysWritten = (count: number) => `${countOf(count, "day")} written on the list of official holidays.`;
