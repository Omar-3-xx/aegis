/**
 * The nightly run on the host (operations.md, "Every night"): every 15 minutes it asks whether today's run is due
 * (after 00:30 Cairo time, and not yet finished today) and, if so, runs `scripts/daily.ts` as its own process, the same
 * script an administrator can run by hand. How far the night went is kept in <data>/nightly.json, so a restart never
 * runs a finished night twice, and one that stopped in the middle is started once more (BR-07). Each step's result is in
 * the audit trail; a failed step alerts the administrators.
 *
 * MS-01 to MS-03: and every minute, what AEGIS tells people inside Phoenix (src/server/message-clock.ts).
 */
import { spawn } from "node:child_process";
import { dataDir, getDb } from "./src/lib/store/db.ts";
import { messageClock } from "./src/server/message-clock.ts";
import { nightClock } from "./src/server/night-clock.ts";

const tick = nightClock(dataDir(), () => spawn(process.execPath, ["scripts/daily.ts"], { cwd: process.cwd(), env: process.env, stdio: "inherit" }), getDb);

setTimeout(tick, 2 * 60 * 1000).unref();
setInterval(tick, 15 * 60 * 1000).unref();

const look = messageClock(getDb);
setTimeout(look, 60 * 1000).unref();
setInterval(look, 60 * 1000).unref();
