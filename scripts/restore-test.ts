// BR-03: restores the latest backup (or the one named) into a temporary folder, checks it and records the result.
//
//   node scripts/restore-test.ts                      the newest backup kept on the host
//   node scripts/restore-test.ts <backup name>        that backup kept on the host
//   node scripts/restore-test.ts --from <ZIP file>    a whole-system copy kept away from the host (BR-04: the laptop's
//                                                     copy, or one from the Backup screen), with the same checks
import { restoreTest, restoreTestOfCopy } from "../src/lib/backup.ts";
import { dataDir, getDb } from "../src/lib/store/db.ts";

const args = process.argv.slice(2);
if (args[0] === "--from" && !args[1]) {
  console.error("Usage: node scripts/restore-test.ts [<backup name> | --from <ZIP file>]");
  process.exit(2);
}
const r = args[0] === "--from" ? restoreTestOfCopy(getDb(), args[1]) : restoreTest(getDb(), dataDir(), args[0]);
console.log(`Restore test of ${r.backupName}: ${r.passed ? "PASSED" : "FAILED"}. ${r.detail}`);
if (!r.passed) process.exitCode = 1;
