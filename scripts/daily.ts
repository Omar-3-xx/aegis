// The nightly run, by hand or by the host's clock (instrumentation-node.ts). What it does, step by step, is in
// src/lib/night.ts. Exit code 1 if any step failed. It is safe to run again: every step works from what the store holds.
//
// Run:  node scripts/daily.ts
import { runNight } from "../src/lib/night.ts";
import { prepareStore } from "../src/lib/setup.ts";
import { dataDir, getDb } from "../src/lib/store/db.ts";

const db = getDb();
prepareStore(db);
if ((await runNight(db, dataDir())).length) process.exitCode = 1;
