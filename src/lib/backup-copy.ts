import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AegisError, audit, SYSTEM, verifyChainAgainst } from "./audit.ts";
import { backup, backupsDir, listBackups, type Manifest } from "./backup.ts";
import { filesDir, sha256 } from "./files.ts";
import { alertAdmins } from "./notices.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso, showTime } from "./time.ts";
import { showCompleted, trainingOf } from "./training.ts";
import { actorOf, assertCan, can, ROLE_LABELS, type User } from "./users.ts";
import { countOf } from "./words.ts";
import { unzip, zip, type ZipEntry } from "./zip.ts";

/**
 * BR-06: a backup copy taken from the Backup screen, one ZIP file the person saves to Google Drive, to a folder on
 * their computer or to an external disk.
 *
 * - A System Administrator copies the whole system: a fresh backup (BR-01, BR-02) with its manifest and every
 *   stored file, the same shape as the backups on the host, so the restore test and the restore drill read it.
 *   Backups are reachable only by the System Administrators (BR-05), so no other role can take this copy.
 * - Everyone else copies their own record only: their account, roles, training record, the files attached to
 *   their training, what they did in AEGIS and the notices addressed to them. Never anyone else's record.
 *
 * Every copy is recorded in the audit trail with where it was going. BR-01's weekly copy away from the host is
 * taken by `scripts/backup-out.ts` (the laptop copy in docs/operations.md), recorded once its checksums are checked,
 * and the nightly run alerts the System Administrators when a week passes without one.
 */
export const DESTINATIONS = {
  drive: "Google Drive",
  device: "a folder on this computer",
  external: "an external disk",
  download: "the browser's downloads",
} as const;
export type Destination = keyof typeof DESTINATIONS;

export function isDestination(value: string | null | undefined): value is Destination {
  return !!value && Object.hasOwn(DESTINATIONS, value);
}

export type BackupCopy = { scope: "system" | "own"; fileName: string; bytes: Buffer; summary: string };

/** BR-01: a copy away from the host is due at least weekly; past this, the System Administrators are alerted. */
export const OFF_HOST_DAYS = 7;

function cairoStamp(now: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}${get("minute")}`;
}

function csv(head: string[], rows: unknown[][]): Buffer {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  return Buffer.from(`﻿${[head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`, "utf8");
}

function text(lines: string[]): Buffer {
  return Buffer.from(`${lines.join("\r\n")}\r\n`, "utf8");
}

/** A file name that is safe on Windows, macOS and phones. */
function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().slice(0, 120) || "file";
}

/** The whole-system archive of one backup on the host: its database copy, its manifest and every file it lists. */
export function archiveOfBackup(dataDir: string, manifest: Manifest, now = Date.now()): Buffer {
  const root = backupsDir(dataDir);
  const dir = join(root, "snapshots", manifest.name);
  const dbBytes = readFileSync(join(dir, "aegis.db"));
  if (sha256(dbBytes) !== manifest.dbSha256) throw new AegisError(`Backup ${manifest.name} no longer matches its checksum, so it was not copied. Take a new backup.`);
  const entries: ZipEntry[] = [
    { name: "README.txt", bytes: text([
      `AEGIS, the Sato Quality Management System: backup ${manifest.name}`,
      `Taken ${showTime(manifest.createdAt)}, AEGIS ${manifest.version}, store schema ${manifest.schema}.`,
      `${countOf(Object.values(manifest.counts).reduce((a, b) => a + b, 0), "record")} in ${countOf(Object.keys(manifest.counts).length, "table")}, ${countOf(manifest.files.length, "stored file")}.`,
      "",
      "What is inside",
      "  aegis.db       the database, a consistent copy",
      "  manifest.json  the record count of every table, the audit-trail chain head, and a checksum for the database and every file",
      "  files/         every stored file, named by its SHA-256 checksum",
      "",
      "This copy holds every person's record and their sign-in details. Keep it where only the System Administrators can reach it.",
      "To restore it, follow the restore drill in the computerised-systems SOP: put aegis.db and files/ into an empty data folder, then run the restore test.",
    ]) },
    { name: "manifest.json", bytes: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") },
    { name: "aegis.db", bytes: dbBytes },
  ];
  for (const f of manifest.files) {
    const path = join(root, "files", f.sha256);
    if (!existsSync(path)) throw new AegisError(`A file of backup ${manifest.name} is missing from the backup store, so it was not copied. Run the restore test on the System screen.`);
    const bytes = readFileSync(path);
    if (sha256(bytes) !== f.sha256) throw new AegisError(`A file of backup ${manifest.name} no longer matches its checksum, so it was not copied. Run the restore test on the System screen.`);
    entries.push({ name: `files/${f.sha256}`, bytes });
  }
  return zip(entries, new Date(now));
}

/** Checks a whole-system archive against its own manifest: the database and every file. Returns the manifest. */
export function checkSystemArchive(archive: Uint8Array): Manifest {
  const entries = new Map(unzip(archive).map((e) => [e.name, e.bytes]));
  const manifestBytes = entries.get("manifest.json");
  const dbBytes = entries.get("aegis.db");
  if (!manifestBytes || !dbBytes) throw new AegisError("This is not an AEGIS whole-system backup: the database or its manifest is missing.");
  const manifest = JSON.parse(Buffer.from(manifestBytes).toString("utf8")) as Manifest;
  if (sha256(dbBytes) !== manifest.dbSha256) throw new AegisError("The database in this copy does not match its checksum.");
  for (const f of manifest.files) {
    const bytes = entries.get(`files/${f.sha256}`);
    if (!bytes || sha256(bytes) !== f.sha256) throw new AegisError(`File ${f.sha256.slice(0, 12)} in this copy is missing or changed.`);
  }
  return manifest;
}

function recordCopy(db: Db, user: User, scope: "system" | "own", ref: string, summary: string, after: Record<string, unknown>, now: number) {
  tx(db, () => {
    audit(db, actorOf(user), { action: "Backup copy taken", entity: "backup", ref, summary, after: { scope, ...after } }, nowIso(now));
  });
}

/** BR-06, BR-05: a System Administrator's copy of the whole system, from a backup taken now. */
export function systemCopy(db: Db, dataDir: string, user: User | null, to: Destination, now = Date.now()): BackupCopy {
  assertCan(user, "runOperations");
  const manifest = backup(db, dataDir, now);
  const bytes = archiveOfBackup(dataDir, manifest, now);
  const records = Object.values(manifest.counts).reduce((a, b) => a + b, 0);
  const summary = `${user.name} took a copy of the whole system to ${DESTINATIONS[to]}: backup ${manifest.name}, ${countOf(records, "record")} and ${countOf(manifest.files.length, "file")}.`;
  recordCopy(db, user, "system", manifest.name, summary, { to, backup: manifest.name, records, files: manifest.files.length, sha256: sha256(bytes) }, now);
  return { scope: "system", fileName: `AEGIS whole system ${cairoStamp(now)}.zip`, bytes, summary };
}

type FileRow = { sha256: string; name: string; size: number; mime: string };

/** BR-06: a person's copy of their own record. It never holds anything about anyone else. */
export function ownCopy(db: Db, dataDir: string, user: User | null, to: Destination, now = Date.now()): BackupCopy {
  if (!user || user.status !== "active") throw new AegisError("Please sign in again.");
  const manager = user.manager_hr_id
    ? (db.prepare("SELECT name FROM users WHERE hr_id = ? COLLATE NOCASE").get(user.manager_hr_id) as { name: string } | undefined)?.name ?? null
    : null;
  const department = user.department
    ? (db.prepare("SELECT name FROM departments WHERE code = ?").get(user.department) as { name: string } | undefined)?.name ?? user.department
    : null;
  const training = trainingOf(db, user.id);
  const docs = new Map(
    (db.prepare("SELECT d.id, d.code FROM documents d WHERE d.id IN (SELECT document_id FROM training WHERE user_id = ?)").all(user.id) as { id: number; code: string }[]).map((d) => [d.id, d.code]),
  );
  const issues = new Map(
    (db.prepare("SELECT i.id, i.issue_no FROM issues i WHERE i.id IN (SELECT issue_id FROM training WHERE user_id = ?)").all(user.id) as { id: number; issue_no: number }[]).map((i) => [i.id, i.issue_no]),
  );
  const actions = db.prepare("SELECT seq, at, action, entity, entity_ref, summary, reason FROM audit_events WHERE actor_id = ? ORDER BY seq").all(user.id) as {
    seq: number; at: string; action: string; entity: string; entity_ref: string; summary: string; reason: string | null;
  }[];
  const notices = db.prepare("SELECT created_at, subject, body FROM outbox WHERE to_user_id = ? ORDER BY id").all(user.id) as { created_at: string; subject: string; body: string }[];

  const fileRows: (FileRow & { trainingId: number })[] = [];
  for (const t of training) {
    if (!t.file_sha256) continue;
    const f = db.prepare("SELECT sha256, name, size, mime FROM files WHERE sha256 = ?").get(t.file_sha256) as FileRow | undefined;
    if (f) fileRows.push({ ...f, trainingId: t.id });
  }

  const account = {
    hrId: user.hr_id, name: user.name, email: user.email, jobTitle: user.job_title, department, manager,
    status: user.status, joinedOn: user.joined_on, leftOn: user.left_on, roles: user.roles.map((r) => ROLE_LABELS[r]),
    lastSignIn: user.last_sign_in_at ? showTime(user.last_sign_in_at) : null,
  };
  const entries: ZipEntry[] = [
    { name: "README.txt", bytes: text([
      `AEGIS, the Sato Quality Management System: the own record of ${user.name} (${user.hr_id})`,
      `Taken ${showTime(nowIso(now))}. Times are Cairo time.`,
      "",
      "What is inside",
      "  my-account.json          your account: name, job title, department, manager, roles",
      `  my-training-record.csv   your training record, ${countOf(training.length, "line")} (opens in Excel)`,
      `  my-actions.csv           what you did in AEGIS, ${countOf(actions.length, "audit record")}`,
      `  my-notices.csv           the notices AEGIS prepared for you, ${countOf(notices.length, "notice")}`,
      `  files/                   the files attached to your training, ${countOf(fileRows.length, "file")}`,
      "",
      "This is a copy for your own keeping. The record in AEGIS stays the official one.",
    ]) },
    { name: "my-account.json", bytes: Buffer.from(JSON.stringify(account, null, 2), "utf8") },
    {
      name: "my-training-record.csv",
      bytes: csv(
        ["Training", "Document", "Issue", "Kind", "Assigned (Cairo time)", "Due", "Status", "Completed (Cairo time)", "Statement", "Score", "Passed", "Attached file"],
        training.map((t) => [
          t.title, t.document_id ? docs.get(t.document_id) ?? "" : "", t.issue_id ? issues.get(t.issue_id) ?? "" : "", t.kind,
          showTime(t.assigned_at), t.due_on, t.status, showCompleted(t), t.statement, t.score, t.passed === null ? "" : t.passed ? "Yes" : "No",
          fileRows.find((f) => f.trainingId === t.id)?.name ?? "",
        ]),
      ),
    },
    { name: "my-actions.csv", bytes: csv(["Record", "Time (Cairo time)", "Action", "Record type", "Record", "What happened", "Reason"], actions.map((a) => [a.seq, showTime(a.at), a.action, a.entity, a.entity_ref, a.summary, a.reason])) },
    { name: "my-notices.csv", bytes: csv(["Prepared (Cairo time)", "Subject", "Notice"], notices.map((n) => [showTime(n.created_at), n.subject, n.body])) },
  ];
  const store = filesDir(dataDir);
  let missing = 0;
  for (const f of fileRows) {
    const path = join(store, f.sha256);
    if (!existsSync(path)) { missing += 1; continue; }
    entries.push({ name: `files/${f.trainingId} ${safeName(f.name)}`, bytes: readFileSync(path) });
  }
  if (missing) alertAdmins(db, "A stored file is missing", `${countOf(missing, "file")} attached to the training of ${user.name} could not be read from the file store while they took a copy of their record.`);

  const bytes = zip(entries, new Date(now));
  const summary = `${user.name} took a copy of their own record to ${DESTINATIONS[to]}: ${countOf(training.length, "training line")} and ${countOf(fileRows.length - missing, "file")}.`;
  recordCopy(db, user, "own", user.hr_id, summary, { to, training: training.length, files: fileRows.length - missing, sha256: sha256(bytes) }, now);
  return { scope: "own", fileName: `AEGIS my record ${safeName(user.hr_id)} ${cairoStamp(now)}.zip`, bytes, summary };
}

/** BR-06: the copy the Backup screen hands this person: the whole system for a System Administrator, else their own. */
export function backupCopyFor(db: Db, dataDir: string, user: User | null, to: Destination, now = Date.now()): BackupCopy {
  return can(user, "runOperations") ? systemCopy(db, dataDir, user, to, now) : ownCopy(db, dataDir, user, to, now);
}

/** The copies this person took (a System Administrator sees every copy of the whole system, and the copies away from the host). */
export function copiesTaken(db: Db, user: User, limit = 10) {
  const rows = can(user, "runOperations")
    ? db.prepare("SELECT at, actor_name, action, summary FROM audit_events WHERE entity = 'backup' AND (action = 'Backup copied away from the host' OR (action = 'Backup copy taken' AND after_json LIKE '%\"scope\":\"system\"%')) ORDER BY seq DESC LIMIT ?").all(limit)
    : db.prepare("SELECT at, actor_name, action, summary FROM audit_events WHERE entity = 'backup' AND action = 'Backup copy taken' AND actor_id = ? ORDER BY seq DESC LIMIT ?").all(user.id, limit);
  return rows as { at: string; actor_name: string; action: string; summary: string }[];
}

/** The newest backup on the host, or a new one when the newest is older than maxAgeHours. */
export function latestBackup(db: Db, dataDir: string, maxAgeHours = 26, now = Date.now()): Manifest {
  const newest = listBackups(dataDir)[0];
  if (newest && now - Date.parse(newest.createdAt) <= maxAgeHours * 3_600_000) return newest;
  return backup(db, dataDir, now);
}

/**
 * BR-01: records that a backup reached a place away from the host and that its copy there was checked against
 * the manifest (the checksum is of the whole archive as it arrived).
 */
export function recordOffHostCopy(db: Db, backupName: string, archiveSha256: string, where: string, now = Date.now()) {
  if (!listBackupNames(db).has(backupName)) throw new AegisError(`There is no backup named ${backupName}.`);
  if (!/^[0-9a-f]{64}$/.test(archiveSha256)) throw new AegisError("The copy's checksum is not a SHA-256 checksum.");
  const place = where.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200) || "a place away from the host";
  return tx(db, () => audit(db, SYSTEM, {
    action: "Backup copied away from the host", entity: "backup", ref: backupName,
    summary: `Backup ${backupName} was copied away from the host to ${place}, and the copy was checked against its manifest.`,
    after: { where: place, sha256: archiveSha256 },
  }, nowIso(now)));
}

/**
 * B3 of the audit of 18 December 2026: the chain on the host against the head of the newest copy the laptop keeps.
 * Someone holding the database file could change records and recompute the chain after them; the copy away from the
 * host still holds the head as it was, so the rebuilt chain no longer reaches it. Run by the laptop before each fetch.
 */
export function checkOffHostAnchor(db: Db, seq: number, hash: string, where: string, now = Date.now()): { ok: boolean; message: string } {
  if (!Number.isInteger(seq) || seq < 1 || !/^[0-9a-f]{64}$/.test(hash)) throw new AegisError("The chain head of the copy is not a record number and a SHA-256 hash.");
  const place = where.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200) || "a place away from the host";
  const chain = verifyChainAgainst(db, [{ seq, hash, from: `the copy kept on ${place}` }]);
  const at = nowIso(now);
  return tx(db, () => {
    if (!chain.ok) {
      audit(db, SYSTEM, {
        action: "Audit chain differs from the copy away from the host", entity: "audit", ref: `record ${seq}`,
        summary: `The audit chain on the host does not reach record ${seq} of the copy kept on ${place}: ${chain.problem}`, after: { seq, hash, where: place },
      }, at);
      alertAdmins(db, "The audit chain differs from the copy away from the host", `${chain.problem} Tell Quality now: the copies away from the host hold the record as it was.`);
      return { ok: false, message: chain.problem };
    }
    audit(db, SYSTEM, {
      action: "Audit chain checked against the copy away from the host", entity: "audit", ref: `record ${seq}`,
      summary: `The audit chain on the host still reaches record ${seq} of the copy kept on ${place}.`, after: { seq, hash, where: place },
    }, at);
    return { ok: true, message: `The chain on the host reaches record ${seq} of the copy kept on ${place}.` };
  });
}

function listBackupNames(db: Db): Set<string> {
  return new Set((db.prepare("SELECT entity_ref FROM audit_events WHERE entity = 'backup' AND action LIKE 'Backup taken%'").all() as { entity_ref: string }[]).map((r) => r.entity_ref));
}

export function lastOffHostCopy(db: Db): string | null {
  return (db.prepare("SELECT at FROM audit_events WHERE action = 'Backup copied away from the host' ORDER BY seq DESC LIMIT 1").get() as { at: string } | undefined)?.at ?? null;
}

/** BR-01, for the nightly run: alerts the System Administrators once a day while no copy has left the host for a week. */
export function checkOffHostCopy(db: Db, now = Date.now()): string {
  const last = lastOffHostCopy(db);
  if (last && now - Date.parse(last) <= OFF_HOST_DAYS * 86_400_000) return `last copy away from the host ${showTime(last)}`;
  const body = last
    ? `The last backup copied away from the host was on ${showTime(last)}, more than ${OFF_HOST_DAYS} days ago. Check that the laptop copy is running (docs/operations.md, "The copy away from the host").`
    : `No backup has been copied away from the host yet. Set up the laptop copy (docs/operations.md, "The copy away from the host").`;
  alertAdmins(db, "No backup copy away from the host this week", body);
  return last ? `overdue: last ${showTime(last)}` : "overdue: never";
}
