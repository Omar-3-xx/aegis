import type { ChildProcess } from "node:child_process";
import { AGAIN_FROM, nightNext, readNight, writeNight } from "../lib/night-state.ts";
import { recordNightAgain, tellNightStopped } from "../lib/night-record.ts";
import type { Db } from "../lib/store/db.ts";
import { cairoMinute, nowIso } from "../lib/time.ts";

/** A run that goes on this long is stuck, not slow: a night takes minutes. It is stopped, and counts as one that never finished. */
export const STUCK_AFTER_MINUTES = 180;

type Run = Pick<ChildProcess, "on" | "kill">;

/**
 * BR-07: the clock of the nightly run. Each tick reads how far the night went (night-state.ts) and starts it, starts it once
 * more when it never finished, or tells the administrators that it stopped twice. The run is a process of its own, so a
 * crash in it never takes the site down.
 */
export function nightClock(dataDir: string, start: () => Run, store: () => Db, log: Pick<Console, "log" | "error"> = console) {
  let run: Run | null = null;
  let since = 0;
  const said = (work: () => void) => {
    try {
      work();
    } catch (error) {
      log.error("The nightly run's record could not be written:", error);
    }
  };
  return function tick(now = Date.now()) {
    if (run) {
      if (now - since > STUCK_AFTER_MINUTES * 60_000) run.kill("SIGKILL");
      return;
    }
    const [day, time] = cairoMinute(nowIso(now)).split("T");
    const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const state = readNight(dataDir);
    const next = nightNext({ day, minutes }, state);
    if (!next) return;
    if (next === "tell") {
      said(() => tellNightStopped(store(), state!));
      writeNight(dataDir, { ...state!, told: true });
      return;
    }
    if (next === "again") said(() => recordNightAgain(store(), state!));
    writeNight(dataDir, { day, attempt: next === "again" ? state!.attempt + 1 : 1, startedAt: nowIso(now), step: "", finishedAt: null, failed: [], told: false });
    since = now;
    run = start();
    run.on("exit", (code) => {
      run = null;
      const done = readNight(dataDir)?.finishedAt;
      log.log(`Nightly run for ${day} ${done ? `finished with code ${code}` : `stopped with code ${code} before its end; it is started once more from ${AGAIN_FROM / 60}:00 Cairo time`}.`);
    });
    run.on("error", (error) => {
      run = null;
      log.error("Nightly run could not start:", error);
    });
  };
}
