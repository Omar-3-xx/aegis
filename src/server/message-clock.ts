import { lookOnce } from "../lib/messages.ts";
import type { Db } from "../lib/store/db.ts";

/**
 * MS-01 to MS-03: every minute AEGIS looks whether something cannot wait, and on the morning of a working day prepares what
 * each person reads in Phoenix. One look at a time. A look that fails is tried again the next minute, and is written in the log.
 */
export function messageClock(store: () => Db, log: Pick<Console, "log" | "error"> = console) {
  let looking = false;
  return async function look(now = Date.now()) {
    if (looking) return;
    looking = true;
    try {
      const done = await lookOnce(store(), now);
      if (done.now) log.log(`Messages: ${done.now} told at once.`);
      if (done.morning) log.log(`Messages: ${done.morning} prepared for the morning.`);
    } catch (error) {
      log.error("The messages for Phoenix could not be prepared:", error);
    } finally {
      looking = false;
    }
  };
}
