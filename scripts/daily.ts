// The nightly run (once a day, after midnight Cairo time): the effective-date switch (DC-08), the staff link
// (SL-03), the annual refresher (TR-05), overdue notices (TR-09), set-up codes that expired unused (AC-03), the words of new files for
// the search (NV-06), the words of up to twenty scans read by Claude for the search (NV-11), the backup (BR-01) and the audit chain check
// (AT-03, run before the backup and reaching the head of every backup kept, B2), the seals of locked records (B4), every stored file
// against its fingerprint (BR-02, BR-03), the free space on the disk (BR-01), and the check that a backup left the host
// this week (BR-01). On Sundays, or when no restore test has run for 7 days, the restore test too (BR-03).
// Each step runs on its own: one failure is reported and the others still run. Exit code 1 if any failed.
import { readFileSync } from "node:fs";
import { SYSTEM, recordEvent, verifyChainAgainst } from "../src/lib/audit.ts";
import { backup, backupAnchors, restoreTest } from "../src/lib/backup.ts";
import { checkOffHostCopy } from "../src/lib/backup-copy.ts";
import { readFileTexts } from "../src/lib/doc-search.ts";
import { runEffectiveSwitch } from "../src/lib/documents.ts";
import { filesDir } from "../src/lib/files.ts";
import { alertAdmins } from "../src/lib/notices.ts";
import { readScans } from "../src/lib/scan-reader.ts";
import { runSealCheck } from "../src/lib/seals.ts";
import { askClaude, hasClaude } from "../src/lib/sop-reader.ts";
import { prepareStore } from "../src/lib/setup.ts";
import { syncNow } from "../src/lib/staff-link.ts";
import { checkDiskSpace, checkFileStore } from "../src/lib/store-health.ts";
import { dataDir, getDb } from "../src/lib/store/db.ts";
import { cairoDay, nowIso } from "../src/lib/time.ts";
import { prepareOverdueNotices, runRefresher } from "../src/lib/training.ts";
import { reportExpiredSetupCodes } from "../src/lib/users.ts";

const db = getDb();
prepareStore(db);
const today = cairoDay();
let failed = 0;

async function step(name: string, work: () => unknown | Promise<unknown>) {
  try {
    const result = await work();
    console.log(`${name}: ${typeof result === "string" ? result : JSON.stringify(result)}`);
  } catch (error) {
    failed += 1;
    console.error(`${name}: FAILED`, error);
    try {
      recordEvent(db, SYSTEM, { action: "Nightly step failed", entity: "operations", ref: name, summary: `The nightly step "${name}" failed and was skipped.` }, nowIso());
      alertAdmins(db, `Nightly step failed: ${name}`, "See the server log for the details. The other steps still ran.");
    } catch {
      // the log line above is the last resort
    }
  }
}

await step("Effective-date switch", () => `${runEffectiveSwitch(db, today)} issues became Effective`);
await step("Staff link", async () => (await syncNow(db, (p) => readFileSync(p, "utf8"), today)).detail);
await step("Annual refresher", () => `${runRefresher(db, today)} items assigned`);
await step("Overdue notices", () => `${prepareOverdueNotices(db, today)} notices prepared (not sent)`);
await step("Expired set-up codes", () => `${reportExpiredSetupCodes(db)} reported to the System Administrators`);
await step("Words for the search", async () => `${await readFileTexts(db, filesDir(dataDir()))} files read`);
await step("Scans for the search", () => readScans(db, filesDir(dataDir()), hasClaude() ? askClaude : null));
// Before the backup, so tonight's backup is never taken of a chain cut short since the last one.
await step("Audit chain", () => {
  const anchors = backupAnchors(dataDir());
  const chain = verifyChainAgainst(db, anchors);
  if (!chain.ok) {
    alertAdmins(db, "The audit trail chain is broken", `Record ${chain.brokenAt}: ${chain.problem}`);
    throw new Error(`broken at ${chain.brokenAt}: ${chain.problem}`);
  }
  return `intact, ${chain.count} records, reaching the head of every one of the ${anchors.length} backups kept`;
});
await step("Locked records", () => runSealCheck(db));
await step("Stored files", () => checkFileStore(db, dataDir()));
await step("Disk space", () => checkDiskSpace(db, dataDir()));
await step("Backup", () => backup(db, dataDir()).name);
await step("Copy away from the host", () => checkOffHostCopy(db));
const last = db.prepare("SELECT at FROM restore_tests ORDER BY id DESC LIMIT 1").get() as { at: string } | undefined;
const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
if (weekday === 0 || !last || Date.now() - Date.parse(last.at) > 7 * 86_400_000) {
  await step("Restore test", () => {
    const r = restoreTest(db, dataDir());
    if (!r.passed) throw new Error(r.detail);
    return `passed: ${r.detail}`;
  });
}
if (failed) process.exitCode = 1;
