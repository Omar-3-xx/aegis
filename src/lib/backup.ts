import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { AegisError, audit, SYSTEM, verifyChain } from "./audit.ts";
import { filesDir, sha256 } from "./files.ts";
import { alertAdmins } from "./notices.ts";
import { openDb, RECORD_TABLES, tx, type Db } from "./store/db.ts";
import { SCHEMA_VERSION } from "./store/schema.ts";
import { nowIso } from "./time.ts";
import { APP_VERSION } from "./version.ts";
import { countOf } from "./words.ts";
import { unzip } from "./zip.ts";

/**
 * Backup and restore (BR-01 to BR-03). Each night AEGIS writes a consistent copy of the database (VACUUM INTO)
 * and a manifest with the number of records in every table, the audit chain head and a checksum for every
 * stored file. Stored files are copied once into a backup file store, addressed by their checksum like the live
 * one. The weekly restore test restores the latest backup into a separate temporary folder, checks the chain,
 * every file and every count, and records the result inside AEGIS as evidence. The same checks run on a copy kept
 * away from the host (restoreTestOfCopy, BR-04), so the copy that would be used if the host were lost is proven too.
 * The nightly check of every live file and of the free disk space is in store-health.ts.
 *
 * Every backup file is made read-only once written (BR-05). The hosting platform's own disk backups and the
 * weekly copy kept away from it (BR-01) are set up at hosting and described in docs/operations.md.
 */
export type Manifest = {
  name: string;
  createdAt: string;
  version: string;
  schema: number;
  counts: Record<string, number>;
  chainHead: { seq: number; hash: string } | null;
  files: { sha256: string; size: number }[];
  dbSha256: string;
};

export function backupsDir(dataDir: string): string {
  return process.env.AEGIS_BACKUP_DIR ?? join(dataDir, "backups");
}

export function countRecords(db: Db): Record<string, number> {
  const out: Record<string, number> = {};
  for (const table of RECORD_TABLES) out[table] = (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return out;
}

function chainHead(db: Db): { seq: number; hash: string } | null {
  return (db.prepare("SELECT seq, hash FROM audit_events ORDER BY seq DESC LIMIT 1").get() as { seq: number; hash: string } | undefined) ?? null;
}

function readOnly(path: string) {
  try {
    chmodSync(path, 0o444);
  } catch {
    // Some file systems keep no permissions; the backup is still written.
  }
}

function stampOf(iso: string): string {
  return iso.replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

/** BR-01 and BR-02: one backup with its manifest. */
export function backup(db: Db, dataDir: string, now = Date.now()): Manifest {
  const root = backupsDir(dataDir);
  const createdAt = nowIso(now);
  let name = `aegis-${stampOf(createdAt)}`;
  for (let n = 2; existsSync(join(root, "snapshots", name)); n += 1) name = `aegis-${stampOf(createdAt)}-${n}`;
  const dir = join(root, "snapshots", name);
  const store = join(root, "files");
  mkdirSync(dir, { recursive: true });
  mkdirSync(store, { recursive: true });
  const dbPath = join(dir, "aegis.db");
  db.exec(`VACUUM INTO '${dbPath.replace(/'/g, "''")}'`);

  const sqlite = process.getBuiltinModule("node:sqlite");
  // C4: the authenticator secrets stay on the host, never in a backup or a copy of one. A store restored from a backup
  // asks each Document Controller, Quality Approver and System Administrator to set up the authenticator again, the
  // next time they set a password.
  const scrub = new sqlite.DatabaseSync(dbPath);
  try {
    scrub.exec("UPDATE users SET totp_secret = NULL, totp_last_step = NULL WHERE totp_secret IS NOT NULL; VACUUM;");
  } finally {
    scrub.close();
  }
  const copy = new sqlite.DatabaseSync(dbPath, { readOnly: true });
  let counts: Record<string, number>;
  let head: Manifest["chainHead"];
  let fileRows: { sha256: string; size: number }[];
  try {
    counts = countRecords(copy);
    head = chainHead(copy);
    fileRows = copy.prepare("SELECT sha256, size FROM files ORDER BY sha256").all() as { sha256: string; size: number }[];
  } finally {
    copy.close();
  }

  const live = filesDir(dataDir);
  const problems: string[] = [];
  for (const f of fileRows) {
    const target = join(store, f.sha256);
    if (existsSync(target)) continue;
    const source = join(live, f.sha256);
    if (!existsSync(source)) { problems.push(`file ${f.sha256.slice(0, 12)} is missing from the live store`); continue; }
    const bytes = readFileSync(source);
    if (sha256(bytes) !== f.sha256) { problems.push(`file ${f.sha256.slice(0, 12)} no longer matches its checksum in the live store`); continue; }
    copyFileSync(source, target);
    readOnly(target);
  }

  const manifest: Manifest = {
    name, createdAt, version: APP_VERSION, schema: SCHEMA_VERSION, counts, chainHead: head, files: fileRows,
    dbSha256: sha256(readFileSync(dbPath)),
  };
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  readOnly(dbPath);
  readOnly(manifestPath);

  const records = Object.values(counts).reduce((a, b) => a + b, 0);
  tx(db, () => {
    audit(db, SYSTEM, {
      action: problems.length ? "Backup taken with problems" : "Backup taken", entity: "backup", ref: name,
      summary: `Backup ${name}: ${countOf(records, "record")} in ${countOf(RECORD_TABLES.length, "table")} and ${countOf(fileRows.length, "file")}.${problems.length ? ` Problems: ${problems.join("; ")}.` : ""}`,
      after: { counts, chainHead: head, files: fileRows.length },
    }, nowIso(now));
    if (problems.length) alertAdmins(db, "The nightly backup found a problem", problems.join("\n"));
  });
  return manifest;
}

/** B2: the chain head of every backup kept on the host, for the nightly check of the chain. */
export function backupAnchors(dataDir: string): { seq: number; hash: string; from: string }[] {
  return listBackups(dataDir).flatMap((m) => (m.chainHead ? [{ ...m.chainHead, from: `backup ${m.name}` }] : []));
}

export function listBackups(dataDir: string): Manifest[] {
  const dir = join(backupsDir(dataDir), "snapshots");
  if (!existsSync(dir)) return [];
  const out: Manifest[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name, "manifest.json");
    if (!existsSync(path)) continue;
    try {
      out.push(JSON.parse(readFileSync(path, "utf8")) as Manifest);
    } catch {
      // A damaged manifest is reported by the restore test, not here.
    }
  }
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export type RestoreResult = { id: number; backupName: string; chainOk: boolean; filesOk: boolean; countsOk: boolean; passed: boolean; detail: string };

/** What a restore test reads: a backup kept on the host, or a whole-system copy kept away from it (BR-04). */
type RestoreSource = { manifest: Manifest; dbBytes: () => Buffer; fileBytes: (hash: string) => Buffer | null };
/** The database copy matches its checksum, and the chain, the files and the counts pass: all four, or the test fails. */
type RestoreChecks = { dbOk: boolean; chainOk: boolean; filesOk: boolean; countsOk: boolean };
const NOT_RESTORED: RestoreChecks = { dbOk: false, chainOk: false, filesOk: false, countsOk: false };

/** BR-03: restores one backup into a separate temporary folder and checks the chain, the counts and every file. */
function checkRestore(db: Db, source: RestoreSource, notes: string[]): RestoreChecks {
  const { manifest } = source;
  let chainOk = false;
  let filesOk = false;
  let countsOk = false;
  let dbOk = false;
  const work = mkdtempSync(join(tmpdir(), "aegis-restore-"));
  try {
    const target = join(work, "aegis.db");
    // The copy is a working file; the backup itself stays read-only.
    writeFileSync(target, source.dbBytes(), { mode: 0o644 });
    // A database that is not the one the manifest names fails the test, even when it opens and its own checks pass.
    dbOk = sha256(readFileSync(target)) === manifest.dbSha256;
    if (!dbOk) notes.push("The database copy does not match its checksum in the manifest.");
    const restored = openDb(target);
    try {
      const chain = verifyChain(restored, manifest.chainHead ?? undefined);
      const liveChain = manifest.chainHead ? verifyChain(db, manifest.chainHead) : verifyChain(db);
      chainOk = chain.ok && liveChain.ok;
      notes.push(chain.ok ? `Restored audit chain intact: ${countOf(chain.count, "record")}.` : `Restored audit chain broken: ${chain.problem}`);
      if (!liveChain.ok) notes.push(`The live audit chain no longer holds this backup's records: ${liveChain.problem}`);

      const counts = countRecords(restored);
      const differences = Object.keys(manifest.counts).filter((t) => counts[t] !== manifest.counts[t]);
      countsOk = differences.length === 0;
      notes.push(countsOk ? `All ${Object.keys(counts).length} table counts match the manifest.` : `Counts differ for: ${differences.join(", ")}.`);

      const rows = restored.prepare("SELECT sha256 FROM files ORDER BY sha256").all() as { sha256: string }[];
      const bad = rows.filter((r) => {
        const bytes = source.fileBytes(r.sha256);
        return !bytes || sha256(bytes) !== r.sha256;
      });
      const listed = new Set(manifest.files.map((f) => f.sha256));
      const unlisted = rows.filter((r) => !listed.has(r.sha256));
      filesOk = bad.length === 0 && unlisted.length === 0 && rows.length === manifest.files.length;
      notes.push(filesOk ? (rows.length === 1 ? "The 1 file matches its checksum." : `All ${rows.length} files match their checksums.`) : `${countOf(bad.length, "file")} missing or changed, ${unlisted.length} not in the manifest, ${countOf(rows.length, "file")} against ${manifest.files.length} listed.`);
    } finally {
      restored.close();
    }
  } catch (error) {
    notes.push(error instanceof AegisError ? error.message : "The backup could not be restored.");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return { dbOk, chainOk, filesOk, countsOk };
}

function recordRestore(db: Db, backupName: string, checks: RestoreChecks, notes: string[], failSubject: string, now: number): RestoreResult {
  const { dbOk, chainOk, filesOk, countsOk } = checks;
  const passed = dbOk && chainOk && filesOk && countsOk;
  const detail = notes.join(" ");
  const at = nowIso(now);
  return tx(db, () => {
    const r = db.prepare("INSERT INTO restore_tests (at, backup_name, chain_ok, files_ok, counts_ok, passed, detail) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(at, backupName, chainOk ? 1 : 0, filesOk ? 1 : 0, countsOk ? 1 : 0, passed ? 1 : 0, detail);
    audit(db, SYSTEM, { action: passed ? "Restore test passed" : "Restore test failed", entity: "backup", ref: backupName, summary: `Restore test of ${backupName}: ${passed ? "passed" : "FAILED"}. ${detail}` }, at);
    if (!passed) alertAdmins(db, failSubject, `${backupName}: ${detail}`);
    return { id: Number(r.lastInsertRowid), backupName, chainOk, filesOk, countsOk, passed, detail };
  });
}

/**
 * BR-03: restores a backup (the latest unless named) into a separate temporary folder and checks it: the audit
 * chain (and that the live chain still holds the backup's head), every file checksum, and every record count.
 */
export function restoreTest(db: Db, dataDir: string, name?: string, now = Date.now()): RestoreResult {
  const backups = listBackups(dataDir);
  const manifest = name ? backups.find((b) => b.name === name) : backups[0];
  const notes: string[] = [];
  const backupName = manifest?.name ?? name ?? "(none)";
  let checks = NOT_RESTORED;
  if (!manifest) {
    notes.push("No backup was found to restore.");
  } else {
    const root = backupsDir(dataDir);
    checks = checkRestore(db, {
      manifest,
      dbBytes: () => readFileSync(join(root, "snapshots", manifest.name, "aegis.db")),
      fileBytes: (hash) => {
        const path = join(root, "files", hash);
        return existsSync(path) ? readFileSync(path) : null;
      },
    }, notes);
  }
  return recordRestore(db, backupName, checks, notes, "The weekly restore test failed", now);
}

/**
 * BR-03, BR-04: the restore test of a copy kept away from the host: the ZIP the laptop keeps in F:\AEGIS Backups, or
 * a whole-system copy from the Backup screen (both are written by archiveOfBackup in backup-copy.ts: README.txt,
 * manifest.json, aegis.db and files/<sha256>). The same checks as for a backup on the host, run on the copy, and
 * recorded the same way. Run where the live store is, so the live chain is checked to still reach the copy's head.
 */
export function restoreTestOfCopy(db: Db, archivePath: string, now = Date.now()): RestoreResult {
  const notes: string[] = [];
  const file = basename(archivePath);
  let manifest: Manifest | null = null;
  let entries = new Map<string, Buffer>();
  try {
    entries = new Map(unzip(readFileSync(archivePath)).map((e) => [e.name, Buffer.from(e.bytes)]));
    const manifestBytes = entries.get("manifest.json");
    if (!manifestBytes || !entries.has("aegis.db")) notes.push(`${file} is not an AEGIS whole-system copy: the database or its manifest is missing.`);
    else manifest = JSON.parse(manifestBytes.toString("utf8")) as Manifest;
  } catch (error) {
    notes.push(`${file} could not be read as a whole-system copy${error instanceof Error ? `: ${error.message}` : "."}`);
  }
  let checks = NOT_RESTORED;
  if (manifest) {
    notes.unshift(`Copy away from the host: ${file}.`);
    checks = checkRestore(db, {
      manifest,
      dbBytes: () => entries.get("aegis.db")!,
      fileBytes: (hash) => entries.get(`files/${hash}`) ?? null,
    }, notes);
  }
  const backupName = manifest?.name ? `${manifest.name} (copy away from the host)` : `${file} (copy away from the host)`;
  return recordRestore(db, backupName, checks, notes, "The restore test of the copy away from the host failed", now);
}

export function restoreTests(db: Db, limit = 20) {
  return db.prepare("SELECT * FROM restore_tests ORDER BY id DESC LIMIT ?").all(limit) as {
    id: number; at: string; backup_name: string; chain_ok: number; files_ok: number; counts_ok: number; passed: number; detail: string;
  }[];
}
