// BR-03: restores the latest backup (or the one named) into a temporary folder, checks it and records the result.
import { restoreTest } from "../src/lib/backup.ts";
import { dataDir, getDb } from "../src/lib/store/db.ts";

const r = restoreTest(getDb(), dataDir(), process.argv[2]);
console.log(`Restore test of ${r.backupName}: ${r.passed ? "PASSED" : "FAILED"}. ${r.detail}`);
if (!r.passed) process.exitCode = 1;
