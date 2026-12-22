import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backup, backupsDir, countRecords, listBackups, restoreTest, restoreTestOfCopy, restoreTests, type Manifest } from "../src/lib/backup.ts";
import { archiveOfBackup } from "../src/lib/backup-copy.ts";
import { verifyChain } from "../src/lib/audit.ts";
import { filesDir } from "../src/lib/files.ts";
import { checkDiskSpace, checkFileStore, diskSpaceOf } from "../src/lib/store-health.ts";
import { unzip, zip } from "../src/lib/zip.ts";
import { effectiveDocument, makeWorld, stripProtection } from "./helpers.ts";

describe("backup and restore", () => {
  it("BR-02 each backup carries a manifest: every table count, the chain head and a checksum for every file", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const live = countRecords(w.db);
    const m = backup(w.db, w.dataDir);
    expect(m.counts).toEqual(live);
    expect(m.files).toHaveLength(2); // the draft and the signed scan
    expect(m.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256) && f.size > 0)).toBe(true);
    expect(m.chainHead!.seq).toBe(live.audit_events);
    expect(listBackups(w.dataDir)[0].name).toBe(m.name);
    for (const f of m.files) expect(existsSync(join(backupsDir(w.dataDir), "files", f.sha256))).toBe(true);
  });

  it("BR-05 a backup's files are made read-only when written", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const m = backup(w.db, w.dataDir);
    const paths = [join(backupsDir(w.dataDir), "snapshots", m.name, "aegis.db"), join(backupsDir(w.dataDir), "snapshots", m.name, "manifest.json"), join(backupsDir(w.dataDir), "files", m.files[0].sha256)];
    for (const p of paths) expect(statSync(p).mode & 0o222).toBe(0);
  });

  it("BR-03 the restore test restores into a separate place, checks chain, files and counts, and keeps the result", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    backup(w.db, w.dataDir);
    const r = restoreTest(w.db, w.dataDir);
    expect(r).toMatchObject({ passed: true, chainOk: true, filesOk: true, countsOk: true });
    expect(restoreTests(w.db)[0]).toMatchObject({ passed: 1, backup_name: r.backupName });
    expect(() => w.db.prepare("UPDATE restore_tests SET passed = 0").run()).toThrow(/never be changed/);
    expect(() => w.db.prepare("DELETE FROM restore_tests").run()).toThrow(/never be deleted/);
  });

  it("BR-03 a changed file in the backup is caught", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const m = backup(w.db, w.dataDir);
    const target = join(backupsDir(w.dataDir), "files", m.files[0].sha256);
    chmodSync(target, 0o644);
    writeFileSync(target, "%PDF-1.4 altered");
    const r = restoreTest(w.db, w.dataDir);
    expect(r).toMatchObject({ passed: false, filesOk: false, chainOk: true, countsOk: true });
    expect(w.db.prepare("SELECT subject FROM outbox").all()).toContainEqual({ subject: "The weekly restore test failed" });
  });

  it("BR-03 a damaged database copy, and records cut from the live trail, are caught", async () => {
    const w = await makeWorld();
    const m = backup(w.db, w.dataDir);
    const dbCopy = join(backupsDir(w.dataDir), "snapshots", m.name, "aegis.db");
    chmodSync(dbCopy, 0o644);
    const bytes = readFileSync(dbCopy);
    bytes[bytes.length - 10] ^= 0xff;
    writeFileSync(dbCopy, bytes);
    expect(restoreTest(w.db, w.dataDir).detail).toMatch(/does not match its checksum/);

    const w2 = await makeWorld();
    backup(w2.db, w2.dataDir);
    stripProtection(w2.db);
    const head = verifyChain(w2.db);
    if (!head.ok) throw new Error("chain should be intact");
    w2.db.prepare("DELETE FROM audit_events WHERE seq > ?").run(head.headSeq - 3);
    const r = restoreTest(w2.db, w2.dataDir);
    expect(r).toMatchObject({ passed: false, chainOk: false });
    expect(r.detail).toMatch(/live audit chain no longer holds/);
  });

  it("BR-03 with no backup to restore, the test fails and says so", async () => {
    const w = await makeWorld();
    expect(restoreTest(w.db, w.dataDir)).toMatchObject({ passed: false, backupName: "(none)", detail: "No backup was found to restore." });
  });

  it("RT-02 nothing GxP can be deleted in release 1, even directly in the database", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    const attempts: [string, unknown][] = [
      ["DELETE FROM users WHERE id = ?", w.rep.id],
      ["DELETE FROM documents WHERE id = ?", document.id],
      ["DELETE FROM issues WHERE id = ?", issue.id],
      ["DELETE FROM reviews WHERE issue_id = ?", issue.id],
      ["DELETE FROM files WHERE sha256 = ?", issue.file_sha256],
      ["DELETE FROM audit_events WHERE seq = ?", 1],
    ];
    for (const [sql, arg] of attempts) expect(() => w.db.prepare(sql).run(arg as never)).toThrow(/never (be )?deleted/);
  });

  const subjects = (w: { db: import("../src/lib/store/db.ts").Db }) => (w.db.prepare("SELECT subject FROM outbox").all() as { subject: string }[]).map((r) => r.subject);
  const lastAction = (w: { db: import("../src/lib/store/db.ts").Db }) =>
    w.db.prepare("SELECT action, summary FROM audit_events ORDER BY seq DESC LIMIT 1").get() as { action: string; summary: string };

  it("BR-02 BR-03 every night each stored file is hashed against its recorded fingerprint, and the night is recorded", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    expect(checkFileStore(w.db, w.dataDir)).toBe("All 2 stored files match their fingerprints.");
    expect(lastAction(w)).toMatchObject({ action: "Stored files checked", summary: "All 2 stored files match their fingerprints." });
    expect(subjects(w)).not.toContain("A stored file was changed or is missing");
  });

  it("BR-02 BR-03 a stored file changed or lost after its first backup is found that night, recorded and told to every System Administrator and Quality Approver", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const m = backup(w.db, w.dataDir);
    const [changed, lost] = m.files.map((f) => join(filesDir(w.dataDir), f.sha256));
    chmodSync(changed, 0o644);
    writeFileSync(changed, "%PDF-1.4 altered in the live store");
    rmSync(lost, { force: true });
    // The backup already holds both, so it no longer looks at them: only the nightly file check can see this.
    backup(w.db, w.dataDir);
    expect(lastAction(w).action).toBe("Backup taken");

    expect(() => checkFileStore(w.db, w.dataDir)).toThrow(/2 of 2 stored files failed the check/);
    const event = lastAction(w);
    expect(event.action).toBe("Stored file changed or missing");
    expect(event.summary).toMatch(/no longer matches its fingerprint/);
    expect(event.summary).toMatch(/is missing/);
    const alerts = w.db.prepare("SELECT to_user_id, body FROM outbox WHERE subject = 'A stored file was changed or is missing'").all() as { to_user_id: number; body: string }[];
    expect(alerts.map((a) => a.to_user_id).sort()).toEqual([w.admin.id, w.admin2.id, w.approver.id].sort());
    expect(alerts[0].body).toMatch(/no longer matches its fingerprint.*is missing/);
  });

  const GB = 1024 ** 3;

  it("BR-01 every night the free space on the disk is recorded, and below 15% or 2 GB, whichever comes first, every System Administrator is warned and the night fails", async () => {
    const w = await makeWorld();
    const real = diskSpaceOf(w.dataDir);
    expect(real.total).toBeGreaterThan(0);
    expect(real.free).toBeGreaterThan(0);
    expect(real.free).toBeLessThanOrEqual(real.total);

    const warned = () => (w.db.prepare("SELECT to_user_id FROM outbox WHERE subject = 'The disk of AEGIS is nearly full'").all() as { to_user_id: number }[]).length;
    // Plenty, and exactly at either limit: no warning, the night is still recorded.
    for (const space of [{ free: 40 * GB, total: 100 * GB }, { free: 15 * GB, total: 100 * GB }, { free: 2 * GB, total: 4 * GB }]) {
      expect(checkDiskSpace(w.db, w.dataDir, space)).toMatch(/ GB free of /);
      expect(lastAction(w).action).toBe("Disk space checked");
    }
    expect(warned()).toBe(0);

    // Under 15% with far more than 2 GB left: recorded, every System Administrator told, and the night fails.
    expect(() => checkDiskSpace(w.db, w.dataDir, { free: 14.9 * GB, total: 100 * GB })).toThrow(/nearly full: 14\.9 GB free of 100\.0 GB \(14%\)/);
    expect(lastAction(w)).toMatchObject({ action: "Disk space low" });
    expect(warned()).toBe(2);
    // Under 2 GB while still far above 15%.
    expect(() => checkDiskSpace(w.db, w.dataDir, { free: 1.9 * GB, total: 10 * GB })).toThrow(/nearly full: 1\.9 GB free of 10\.0 GB \(19%\)/);
    expect(lastAction(w).action).toBe("Disk space low");
    expect(warned()).toBe(4);
  });

  /** The ZIP the laptop keeps, written exactly as scripts/backup-out.ts writes it, then the host's own backups are gone. */
  function copyAwayFromHost(w: { db: import("../src/lib/store/db.ts").Db; dataDir: string }, change?: (entries: Map<string, Buffer>, m: Manifest) => void) {
    const m = backup(w.db, w.dataDir);
    let bytes = archiveOfBackup(w.dataDir, m);
    if (change) {
      const entries = new Map(unzip(bytes).map((e) => [e.name, Buffer.from(e.bytes)]));
      change(entries, m);
      bytes = zip([...entries].map(([name, b]) => ({ name, bytes: b })));
    }
    const path = join(mkdtempSync(join(tmpdir(), "aegis-laptop-")), `AEGIS whole system 2026-12-18 (${m.name}).zip`);
    writeFileSync(path, bytes);
    rmSync(backupsDir(w.dataDir), { recursive: true, force: true });
    return { m, path };
  }

  it("BR-03 BR-04 the restore test takes the copy kept away from the host and runs the same chain, count and file checks on it", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const { m, path } = copyAwayFromHost(w);
    const r = restoreTestOfCopy(w.db, path);
    expect(r).toMatchObject({ passed: true, chainOk: true, filesOk: true, countsOk: true, backupName: `${m.name} (copy away from the host)` });
    expect(r.detail).toMatch(/^Copy away from the host: AEGIS whole system 2026-12-18 \(.+\)\.zip\. Restored audit chain intact/);
    expect(r.detail).toMatch(/All 2 files match their checksums/);
    expect(restoreTests(w.db)[0]).toMatchObject({ passed: 1, backup_name: r.backupName });
    expect(lastAction(w)).toMatchObject({ action: "Restore test passed" });
  });

  it("BR-03 BR-04 a copy away from the host with a changed or missing file, changed counts, or a head the live chain no longer reaches fails", async () => {
    const failed = "The restore test of the copy away from the host failed";
    const w = await makeWorld();
    effectiveDocument(w);
    const changedFile = copyAwayFromHost(w, (e, m) => e.set(`files/${m.files[0].sha256}`, Buffer.from("%PDF-1.4 altered on the laptop")));
    expect(restoreTestOfCopy(w.db, changedFile.path)).toMatchObject({ passed: false, filesOk: false, chainOk: true, countsOk: true });
    expect(subjects(w)).toContain(failed);

    const w2 = await makeWorld();
    effectiveDocument(w2);
    const lostFile = copyAwayFromHost(w2, (e, m) => e.delete(`files/${m.files[1].sha256}`));
    expect(restoreTestOfCopy(w2.db, lostFile.path)).toMatchObject({ passed: false, filesOk: false, chainOk: true, countsOk: true });

    const w3 = await makeWorld();
    const counts = copyAwayFromHost(w3, (e) => {
      const manifest = JSON.parse(e.get("manifest.json")!.toString("utf8")) as Manifest;
      manifest.counts.users += 1;
      e.set("manifest.json", Buffer.from(JSON.stringify(manifest)));
    });
    const c = restoreTestOfCopy(w3.db, counts.path);
    expect(c).toMatchObject({ passed: false, countsOk: false, chainOk: true, filesOk: true });
    expect(c.detail).toMatch(/Counts differ for: users/);

    const w4 = await makeWorld();
    const cut = copyAwayFromHost(w4);
    stripProtection(w4.db);
    const head = verifyChain(w4.db);
    if (!head.ok) throw new Error("chain should be intact");
    w4.db.prepare("DELETE FROM audit_events WHERE seq > ?").run(head.headSeq - 3);
    const k = restoreTestOfCopy(w4.db, cut.path);
    expect(k).toMatchObject({ passed: false, chainOk: false });
    expect(k.detail).toMatch(/live audit chain no longer holds/);

    const w5 = await makeWorld();
    const notZip = join(mkdtempSync(join(tmpdir(), "aegis-laptop-")), "copy-log.txt");
    writeFileSync(notZip, "[2026-12-18 08:00 Cairo] OK nothing new");
    expect(restoreTestOfCopy(w5.db, notZip)).toMatchObject({ passed: false, backupName: "copy-log.txt (copy away from the host)" });
    expect(restoreTests(w5.db)[0].detail).toMatch(/could not be read as a whole-system copy/);
  });

  /** Another database in place of the backup's: the same records, so it opens cleanly and passes the chain, the files and the counts. */
  function anotherDatabase(path: string) {
    const sqlite = process.getBuiltinModule("node:sqlite");
    chmodSync(path, 0o644);
    const other = new sqlite.DatabaseSync(path);
    try {
      other.exec("PRAGMA application_id = 7");
    } finally {
      other.close();
    }
  }

  it("BR-03 a backup on the host whose database was swapped for another that still opens cleanly fails", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const m = backup(w.db, w.dataDir);
    anotherDatabase(join(backupsDir(w.dataDir), "snapshots", m.name, "aegis.db"));
    const r = restoreTest(w.db, w.dataDir);
    expect(r).toMatchObject({ passed: false, chainOk: true, filesOk: true, countsOk: true });
    expect(r.detail).toMatch(/The database copy does not match its checksum in the manifest/);
    expect(restoreTests(w.db)[0]).toMatchObject({ passed: 0 });
    expect(subjects(w)).toContain("The weekly restore test failed");
  });

  it("BR-03 BR-04 a copy away from the host whose database was swapped for another that still opens cleanly fails", async () => {
    const w2 = await makeWorld();
    effectiveDocument(w2);
    const swapped = copyAwayFromHost(w2, (e) => {
      const path = join(mkdtempSync(join(tmpdir(), "aegis-swap-")), "aegis.db");
      writeFileSync(path, e.get("aegis.db")!);
      anotherDatabase(path);
      e.set("aegis.db", readFileSync(path));
    });
    const c = restoreTestOfCopy(w2.db, swapped.path);
    expect(c).toMatchObject({ passed: false, chainOk: true, filesOk: true, countsOk: true });
    expect(c.detail).toMatch(/The database copy does not match its checksum in the manifest/);
    expect(subjects(w2)).toContain("The restore test of the copy away from the host failed");
  });
});
