import { existsSync, readFileSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { recordEvent, SYSTEM } from "./audit.ts";
import { filesDir, sha256 } from "./files.ts";
import { alertAdmins, alertTamper } from "./notices.ts";
import type { Db } from "./store/db.ts";
import { nowIso } from "./time.ts";
import { countOf } from "./words.ts";

/**
 * Two nightly checks of the store itself, from the audit of 18 December 2026.
 *
 * - BR-02, BR-03: every stored file against the fingerprint recorded for it in `files`. Opening a file checks it
 *   (readFile in files.ts) and the backup checks a file once, when it first copies it; without this a file changed or
 *   lost in the live store after its first backup would be found only when someone next opened it.
 * - BR-01: the free space on the disk of the data folder, so the System Administrators hear before the disk fills
 *   and the database, the files or the backups can no longer be written. A low disk fails the night (release 1.23.0):
 *   a warning alone left the nightly run reporting success while the disk filled.
 *
 * Each night's result is one audit record. A changed file alerts every System Administrator and Quality Approver, as the chain and the seals do (AT-08).
 */

const SHOWN = 20;

function listed(problems: string[]): string {
  return problems.slice(0, SHOWN).join("; ") + (problems.length > SHOWN ? `; and ${problems.length - SHOWN} more` : "");
}

/** BR-02, BR-03: hashes every stored file against its recorded fingerprint. Throws, after the record and the alert, if any differs or is gone. */
export function checkFileStore(db: Db, dataDir: string, at = nowIso()): string {
  const dir = filesDir(dataDir);
  const rows = db.prepare("SELECT sha256, name FROM files ORDER BY sha256").all() as { sha256: string; name: string }[];
  const missing: string[] = [];
  const changed: string[] = [];
  for (const f of rows) {
    const path = join(dir, f.sha256);
    const label = `"${f.name}" (${f.sha256.slice(0, 12)})`;
    if (!existsSync(path)) { missing.push(`${label} is missing`); continue; }
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch {
      missing.push(`${label} cannot be read`);
      continue;
    }
    if (sha256(bytes) !== f.sha256) changed.push(`${label} no longer matches its fingerprint`);
  }
  const problems = [...changed, ...missing];
  if (problems.length) {
    const shown = listed(problems);
    recordEvent(db, SYSTEM, {
      action: "Stored file changed or missing", entity: "operations", ref: "file store",
      summary: `${countOf(problems.length, "stored file")} of ${rows.length} failed the nightly check: ${shown}.`,
      after: { checked: rows.length, changed: changed.length, missing: missing.length },
    }, at);
    alertTamper(db, "A stored file was changed or is missing", `${shown}. Restore these files from the newest backup or the copy away from the host, and check who could reach the file store.`);
    throw new Error(`${problems.length} of ${rows.length} stored files failed the check: ${shown}`);
  }
  const summary = rows.length === 0 ? "There is no stored file yet."
    : rows.length === 1 ? "The 1 stored file matches its fingerprint."
    : `All ${rows.length} stored files match their fingerprints.`;
  recordEvent(db, SYSTEM, { action: "Stored files checked", entity: "operations", ref: "file store", summary, after: { checked: rows.length } }, at);
  return summary;
}

/** BR-01: below either of these, the System Administrators are warned and the night fails: whichever is reached first. */
export const LOW_SPACE_SHARE = 0.15;
export const LOW_SPACE_BYTES = 2 * 1024 ** 3;

export type DiskSpace = { free: number; total: number };

/** The space left to AEGIS on the disk that holds this folder. */
export function diskSpaceOf(path: string): DiskSpace {
  const s = statfsSync(path);
  return { free: Number(s.bavail) * Number(s.bsize), total: Number(s.blocks) * Number(s.bsize) };
}

function gb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * BR-01: the nightly free-space check. `space` is read from the disk unless given (the tests give it). A low disk is
 * recorded and every System Administrator is told, then it throws, so the nightly step fails and the run ends in failure,
 * as a changed file or a broken seal does. The steps after it still run: tonight's backup is still attempted.
 */
export function checkDiskSpace(db: Db, dataDir: string, space: DiskSpace = diskSpaceOf(dataDir), at = nowIso()): string {
  const { free, total } = space;
  const share = total > 0 ? free / total : 0;
  const low = share < LOW_SPACE_SHARE || free < LOW_SPACE_BYTES;
  const text = `${gb(free)} free of ${gb(total)} (${Math.floor(share * 100)}%)`;
  recordEvent(db, SYSTEM, {
    action: low ? "Disk space low" : "Disk space checked", entity: "operations", ref: "disk",
    summary: low
      ? `The disk of the data folder is nearly full: ${text}. The warning is at ${Math.round(LOW_SPACE_SHARE * 100)}% or ${gb(LOW_SPACE_BYTES)} free, whichever comes first.`
      : `The disk of the data folder has ${text}.`,
    after: { free, total },
  }, at);
  if (!low) return text;
  alertAdmins(db, "The disk of AEGIS is nearly full", `The disk of the data folder has ${text}. When it is full AEGIS can no longer save records, files or backups. Make the disk larger on the hosting platform now (docs/operations.md, "Every night").`);
  throw new Error(`the disk is nearly full: ${text}`);
}
