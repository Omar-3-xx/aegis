import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * BR-07: how far the nightly run of a day went, kept in <data>/nightly.json beside the store and not inside it, so it can
 * be read when the store itself is what failed. Until release 1.66.0 the day was marked done as the run started, so a
 * run that stopped in the middle was never repeated and nobody was told.
 */
export type NightState = {
  day: string;
  /** 1, or 2 when the first run of the day never finished. */
  attempt: number;
  startedAt: string;
  /** The step it is on, or the last one it reached. */
  step: string;
  finishedAt: string | null;
  /** The steps that failed and were skipped, in a run that finished. */
  failed: string[];
  /** The administrators were told that both runs stopped. */
  told: boolean;
};

const file = (dataDir: string) => join(dataDir, "nightly.json");
/** The mark an earlier release kept. It is still written once a run finishes, so an older release does not run the night again. */
const oldMark = (dataDir: string) => join(dataDir, "nightly-last-day.txt");

export function readNight(dataDir: string): NightState | null {
  if (existsSync(file(dataDir))) {
    try {
      return JSON.parse(readFileSync(file(dataDir), "utf8")) as NightState;
    } catch {
      return null; // a file cut short as the host stopped: the night runs again, which is safe
    }
  }
  if (!existsSync(oldMark(dataDir))) return null;
  const day = readFileSync(oldMark(dataDir), "utf8").trim();
  return { day, attempt: 1, startedAt: "", step: "", finishedAt: `${day}T00:00:00.000Z`, failed: [], told: false };
}

export function writeNight(dataDir: string, state: NightState) {
  // Written beside it and renamed over it, so a stop in the middle leaves the last whole state.
  writeFileSync(`${file(dataDir)}.new`, JSON.stringify(state, null, 2));
  renameSync(`${file(dataDir)}.new`, file(dataDir));
  if (state.finishedAt) writeFileSync(oldMark(dataDir), state.day);
}

/** From 00:30 Cairo time the night runs; from 05:00 a run that never finished is started once more, before the working day. */
export const NIGHT_FROM = 30;
export const AGAIN_FROM = 5 * 60;
export const MOST_RUNS = 2;

/** What the clock does now: run the night, run it again, tell the administrators that it stopped twice, or nothing. */
export function nightNext(now: { day: string; minutes: number }, state: NightState | null): "run" | "again" | "tell" | null {
  if (now.minutes < NIGHT_FROM) return null;
  if (state?.day !== now.day) return "run";
  if (state.finishedAt) return null;
  if (state.attempt < MOST_RUNS) return now.minutes >= AGAIN_FROM ? "again" : null;
  return state.told ? null : "tell";
}
