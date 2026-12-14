import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backup, backupsDir, countRecords, listBackups, restoreTest, restoreTests } from "../src/lib/backup.ts";
import { verifyChain } from "../src/lib/audit.ts";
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
});
