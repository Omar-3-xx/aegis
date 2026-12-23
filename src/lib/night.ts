import { readFileSync } from "node:fs";
import { proveActions } from "./action-links.ts";
import { recordEvent, SYSTEM, verifyChainAgainst } from "./audit.ts";
import { backup, backupAnchors, restoreTest } from "./backup.ts";
import { checkOffHostCopy } from "./backup-copy.ts";
import { readFileTexts } from "./doc-search.ts";
import { runEffectiveSwitch } from "./effect-day.ts";
import { lookForGaps } from "./gaps.ts";
import { settleMonths } from "./month.ts";
import { filesDir } from "./files.ts";
import { readNight, writeNight, type NightState } from "./night-state.ts";
import { alertAdmins, alertTamper } from "./notices.ts";
import { readScans } from "./scan-reader.ts";
import { runSealCheck } from "./seals.ts";
import { askClaude, hasClaude } from "./sop-reader.ts";
import { syncNow } from "./staff-link.ts";
import { checkDiskSpace, checkFileStore } from "./store-health.ts";
import type { Db } from "./store/db.ts";
import { paperOf } from "../paper/paper.ts";
import { printPdf } from "../paper/print.ts";
import { releaseActions } from "./sop-requests.ts";
import { makeMissingCopies } from "./sop-text.ts";
import { cairoDay, momentOf, nowIso, showDate } from "./time.ts";
import { prepareOverdueNotices } from "./late-training.ts";
import { runRefresher } from "./training.ts";
import { reportExpiredSetupCodes } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * The nightly run (once a day, after midnight Cairo time): the effective-date switch (DC-08), the Effective copy of what it
 * put in use (DC-19), the staff link (SL-03), the
 * annual refresher (TR-05), overdue notices (TR-09), the page of the month (MN-01, MN-04), what is missing (GP-01, GP-02), set-up codes that expired unused (AC-03), the words of new files for
 * the search (NV-06), the words of up to twenty scans read by Claude for the search (NV-11), the backup (BR-01) and the
 * audit chain check (AT-03, run before the backup and reaching the head of every backup kept, B2), the seals of locked
 * records (B4), every stored file against its fingerprint (BR-02, BR-03), the free space on the disk (BR-01), and the
 * check that a backup left the host this week (BR-01). On Sundays, or when no restore test has run for 7 days, the restore
 * test too (BR-03). Each step runs on its own: one failure is reported and the others still run.
 *
 * BR-07: the run says that it finished as its last act. One that never says so is started once more from the beginning
 * (src/server/night-clock.ts): every step works from what the store holds, so doing it twice does nothing twice.
 */
export type NightStep = { name: string; work: () => unknown | Promise<unknown> };

/** AT-03: the chain, and that it still reaches the head of every backup kept. A broken chain is told to both sides. */
export function checkChain(db: Db, dataDir: string): string {
  const anchors = backupAnchors(dataDir);
  const chain = verifyChainAgainst(db, anchors);
  if (!chain.ok) {
    alertTamper(db, "The audit trail chain is broken", `Record ${chain.brokenAt}: ${chain.problem}`);
    throw new Error(`broken at ${chain.brokenAt}: ${chain.problem}`);
  }
  return `intact, ${chain.count} records, reaching the head of every one of the ${anchors.length} backups kept`;
}

export function nightSteps(db: Db, dataDir: string, today: string, now = Date.now()): NightStep[] {
  const steps: NightStep[] = [
    { name: "Effective-date switch", work: () => `${runEffectiveSwitch(db, today)} issues became Effective` },
    { name: "Effective copies", work: async () => `${await makeMissingCopies(db, dataDir, paperOf, printPdf)} made` },
    { name: "Proof of actions", work: () => `${proveActions(db, today)} ready to be looked at, ${releaseActions(db)} to report by hand` },
    { name: "Staff link", work: async () => (await syncNow(db, (p) => readFileSync(p, "utf8"), today)).detail },
    { name: "Annual refresher", work: () => `${runRefresher(db, today)} items assigned` },
    { name: "Overdue notices", work: () => `${prepareOverdueNotices(db, today)} notices prepared (not sent)` },
    { name: "Page of the month", work: () => { const m = settleMonths(db, momentOf(today)); return `${m.made.length ? `${m.made.join(", ")} made` : "none to make"}, ${m.passed.length} passed on unsigned`; } },
    { name: "What is missing", work: () => { const g = lookForGaps(db, momentOf(today)); return `${g.mended} mended${g.looked ? `, ${g.found} found` : ""}`; } },
    { name: "Expired set-up codes", work: () => `${reportExpiredSetupCodes(db)} reported to the System Administrators` },
    { name: "Words for the search", work: async () => `${await readFileTexts(db, filesDir(dataDir))} files read` },
    { name: "Scans for the search", work: () => readScans(db, filesDir(dataDir), hasClaude() ? askClaude : null) },
    // Before the backup, so tonight's backup is never taken of a chain cut short since the last one.
    { name: "Audit chain", work: () => checkChain(db, dataDir) },
    { name: "Locked records", work: () => runSealCheck(db) },
    { name: "Stored files", work: () => checkFileStore(db, dataDir) },
    { name: "Disk space", work: () => checkDiskSpace(db, dataDir) },
    { name: "Backup", work: () => backup(db, dataDir).name },
    { name: "Copy away from the host", work: () => checkOffHostCopy(db) },
  ];
  const last = db.prepare("SELECT at FROM restore_tests ORDER BY id DESC LIMIT 1").get() as { at: string } | undefined;
  const sunday = new Date(`${today}T12:00:00Z`).getUTCDay() === 0;
  if (sunday || !last || now - Date.parse(last.at) > 7 * 86_400_000) {
    steps.push({ name: "Restore test", work: () => {
      const r = restoreTest(db, dataDir);
      if (!r.passed) throw new Error(r.detail);
      return `passed: ${r.detail}`;
    } });
  }
  return steps;
}

/** Runs the night and returns the names of the steps that failed. `steps` is the real night unless a test gives its own. */
export async function runNight(db: Db, dataDir: string, today = cairoDay(), steps = nightSteps(db, dataDir, today), log: Pick<Console, "log" | "error"> = console): Promise<string[]> {
  const before = readNight(dataDir);
  // The clock has already written the start of its run; run by hand, the run writes its own.
  const start: NightState = before?.day === today && !before.finishedAt ? before : { day: today, attempt: 1, startedAt: nowIso(), step: "", finishedAt: null, failed: [], told: false };
  const failed: string[] = [];
  for (const { name, work } of steps) {
    writeNight(dataDir, { ...start, step: name, failed });
    try {
      const result = await work();
      log.log(`${name}: ${typeof result === "string" ? result : JSON.stringify(result)}`);
    } catch (error) {
      failed.push(name);
      log.error(`${name}: FAILED`, error);
      try {
        recordEvent(db, SYSTEM, { action: "Nightly step failed", entity: "operations", ref: name, summary: `The nightly step "${name}" failed and was skipped.` }, nowIso());
        alertAdmins(db, `Nightly step failed: ${name}`, "See the server log for the details. The other steps still ran.");
      } catch {
        // the log line above is the last resort
      }
    }
  }
  const at = nowIso();
  recordEvent(db, SYSTEM, {
    action: "Nightly run finished", entity: "operations", ref: today,
    summary: `The nightly run of ${showDate(today)} finished${start.attempt > 1 ? ", on its second start" : ""}: ${failed.length ? `${countOf(failed.length, "step")} of ${steps.length} failed (${failed.join(", ")})` : `all ${steps.length} steps passed`}.`,
    after: { startedAt: start.startedAt, attempt: start.attempt, steps: steps.length, failed },
  }, at);
  writeNight(dataDir, { ...start, step: "", failed, finishedAt: at });
  return failed;
}
