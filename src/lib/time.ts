/**
 * Time in AEGIS (GEN-03): instants are stored as ISO strings in UTC and always shown in Cairo time, with the
 * zone named. Calendar dates (an effective date, a due date) are YYYY-MM-DD on the Cairo calendar. Egypt's
 * summer time is handled by the platform's time-zone data, never by a fixed offset.
 */
export const ZONE = "Africa/Cairo";
export const ZONE_LABEL = "Cairo time";

export function nowIso(now: number = Date.now()): string {
  return new Date(now).toISOString();
}

/** The Cairo calendar day of an instant, as YYYY-MM-DD. */
export function cairoDay(at: number | string = Date.now()): string {
  const t = typeof at === "string" ? Date.parse(at) : at;
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

/** An instant as people read it: "14 Dec 2026, 04:57 Cairo time". */
export function showTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: ZONE, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(Date.parse(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} ${ZONE_LABEL}`;
}

/** A calendar date as people read it: "14 Dec 2026". */
export function showDate(day: string | null | undefined): string {
  if (!day) return "";
  const [y, m, d] = day.split("-").map(Number);
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return `${String(d).padStart(2, "0")} ${month} ${y}`;
}

/** Shows every calendar date written inside a stored sentence (2026-12-17) as 17 Dec 2026. The record itself is unchanged. */
export function datesIn(text: string): string {
  return text.replace(/\b(\d{4}-\d{2}-\d{2})\b(?!T)/g, (day) => showDate(day));
}

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** A calendar day as it is typed in Egypt and on Quality's papers: 2026-12-19 is 19/12/2026. */
export function typedOf(day: string): string {
  if (!isDay(day)) return "";
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * A day typed by hand, day first (19/12/2026, 19-12-2026 or 19.12.2026; the day and month may be one digit), or
 * YYYY-MM-DD, as YYYY-MM-DD. Anything else, or a day that does not exist (31/02/2026), is "".
 */
export function typedDay(value: string): string {
  const v = value.trim();
  if (isDay(v)) return v;
  const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return "";
  const day = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return isDay(day) ? day : "";
}

export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Egypt's working week runs Sunday to Thursday: Friday and Saturday are not working days. */
export function isWorkingDay(day: string): boolean {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday !== 5 && weekday !== 6;
}

/** The date a given number of working days after a day (DC-06, P-01). */
export function addWorkingDays(day: string, count: number): string {
  let current = day;
  let left = count;
  while (left > 0) {
    current = addDays(current, 1);
    if (isWorkingDay(current)) left -= 1;
  }
  return current;
}

/** The day itself when it is a working day, or else the next working day: "the same working day" of QAS006 (DV-01). */
export const sameWorkingDay = (day: string): string => (isWorkingDay(day) ? day : addWorkingDays(day, 1));

/** The last day that still leaves a given number of working days before another day, such as the notice of an audit (AU-05). */
export function workingDaysBefore(day: string, count: number): string {
  let current = day;
  let left = count;
  while (left > 0) {
    current = addDays(current, -1);
    if (isWorkingDay(current)) left -= 1;
  }
  return current;
}

/** An instant as a form writes it, in Cairo time: 2026-12-14T04:57. */
export function cairoMinute(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(Date.parse(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** The instant of a day and a time typed in Cairo time, or null when there is no such time, as in the hour the clock skips. */
export function fromCairo(local: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(local);
  if (!m || !isDay(m[1])) return null;
  // Cairo is two or three hours ahead of UTC. In the hour the clock repeats, the earlier of the two is taken.
  return [3, 2].map((h) => nowIso(Date.parse(`${local}:00Z`) - h * 3_600_000)).find((iso) => cairoMinute(iso) === local) ?? null;
}

export const addHours = (iso: string, hours: number): string => nowIso(Date.parse(iso) + hours * 3_600_000);

/** The same time of the clock some days later, as a person counts days. */
export function addCairoDays(iso: string, days: number): string {
  const [day, time] = cairoMinute(iso).split("T");
  return fromCairo(`${addDays(day, days)}T${time}`) ?? addHours(iso, days * 24);
}

/** The last minute of a day in Cairo. */
export const endOfCairoDay = (day: string): string => fromCairo(`${day}T23:59`) ?? addHours(`${day}T20:59:00.000Z`, 0);
