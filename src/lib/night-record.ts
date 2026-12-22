import { recordEvent, SYSTEM } from "./audit.ts";
import type { NightState } from "./night-state.ts";
import { alertAdmins } from "./notices.ts";
import type { Db } from "./store/db.ts";
import { nowIso, showDate, showTime } from "./time.ts";

/** BR-07: what is said about a night that stopped, apart from the night itself (night.ts), so the clock in the server never loads its work. */
const where = (s: NightState) => (s.step ? `at "${s.step}"` : "before its first step");

/** The first run of the day never finished: said in the record as it is started again. */
export function recordNightAgain(db: Db, stopped: NightState, at = nowIso()) {
  recordEvent(db, SYSTEM, {
    action: "Nightly run started again", entity: "operations", ref: stopped.day,
    summary: `The nightly run of ${showDate(stopped.day)} stopped ${where(stopped)} and never finished. It is started once more from the beginning.`, after: { startedAt: stopped.startedAt, step: stopped.step },
  }, at);
}

/** Both runs stopped: the administrators are told before the working day, and nothing is tried again until the next night. */
export function tellNightStopped(db: Db, stopped: NightState, at = nowIso()) {
  recordEvent(db, SYSTEM, {
    action: "Nightly run did not finish", entity: "operations", ref: stopped.day,
    summary: `The nightly run of ${showDate(stopped.day)} was started twice and stopped both times, the second time ${where(stopped)}.`, after: { startedAt: stopped.startedAt, step: stopped.step, attempts: stopped.attempt },
  }, at);
  alertAdmins(db, "The nightly run did not finish", `It was started twice and stopped both times, the second time ${where(stopped)}. The steps after it did not run, tonight's backup among them unless it is named on the Backup page. Read the server log, then run it by hand (docs/operations.md, "Every night").`);
}

/** The last nightly run, for the System screen. */
export function lastNight(db: Db): { at: string; summary: string; ok: boolean } | null {
  const row = db.prepare("SELECT at, action, summary, after_json FROM audit_events WHERE entity = 'operations' AND action IN ('Nightly run finished', 'Nightly run did not finish') ORDER BY seq DESC LIMIT 1").get() as { at: string; action: string; summary: string; after_json: string } | undefined;
  if (!row) return null;
  const failed = (JSON.parse(row.after_json) as { failed?: string[] }).failed;
  return { at: row.at, summary: `${row.summary} ${showTime(row.at)}.`, ok: row.action === "Nightly run finished" && !failed?.length };
}
