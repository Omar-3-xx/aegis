import type { Db } from "./store/db.ts";
import { addMonths, addWorkingDays, cairoDay, MONTHS, sameWorkingDay } from "./time.ts";

/** MN-01, MN-04: how many working days a page waits for its signature before the Chief Executive Officer has it as it is. */
export const SIGN_DAYS = 5;

/** The month a day is in, and the one before or after a month: 2026-12. */
export const monthOf = (day: string): string => day.slice(0, 7);
export const monthAfter = (month: string, count = 1): string => monthOf(addMonths(`${month}-01`, count));
/** "December 2026". */
export const monthSaid = (month: string): string => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

/** The day the page of a month is made: the first working day of the month after it. */
export const madeOn = (month: string): string => sameWorkingDay(`${monthAfter(month)}-01`);
/** The last day to sign it. */
export const signBy = (month: string): string => addWorkingDays(madeOn(month), SIGN_DAYS);

/** The first month that has or will have a page: a month from before the page of the month began has none, and never will. */
function firstMonth(db: Db, today: string): string {
  const { first } = db.prepare("SELECT MIN(month) AS first FROM month_pages").get() as { first: string | null };
  const last = monthAfter(monthOf(today), -1);
  return first ?? (today < madeOn(last) ? last : monthOf(today));
}
/**
 * MN-03: by when a log of Quality is read again. It is read with the page of the month, so it is the last day to sign the page
 * of the month its last review is in, or of the month its first record came in. A log is never called late for a page that never was,
 * nor before the last day of a page that was made late.
 */
export function readAgainBy(db: Db, day: string, today = cairoDay()): string {
  const month = monthOf(day), first = firstMonth(db, today);
  const of = month < first ? first : month;
  const made = db.prepare("SELECT due_on FROM month_pages WHERE month = ?").get(of) as { due_on: string } | undefined;
  return made?.due_on ?? signBy(of);
}
