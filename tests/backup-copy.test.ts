import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backupsDir, listBackups } from "../src/lib/backup.ts";
import {
  archiveOfBackup, backupCopyFor, checkOffHostCopy, checkSystemArchive, copiesTaken, isDestination, lastOffHostCopy,
  latestBackup, ownCopy, recordOffHostCopy, systemCopy,
} from "../src/lib/backup-copy.ts";
import { verifyChain } from "../src/lib/audit.ts";
import { sha256 } from "../src/lib/files.ts";
import { attachExternal } from "../src/lib/training.ts";
import { unzip, zip } from "../src/lib/zip.ts";
import { effectiveDocument, lastAudit, makeWorld, storePdf } from "./helpers.ts";

const names = (archive: Uint8Array) => unzip(archive).map((e) => e.name);
const entry = (archive: Uint8Array, name: string) => Buffer.from(unzip(archive).find((e) => e.name === name)!.bytes).toString("utf8");

describe("backup copies", () => {
  it("BR-06 the archive round-trips byte for byte, names in UTF-8, and a damaged byte is caught", () => {
    const files = [
      { name: "README.txt", bytes: Buffer.from("hello") },
      { name: "files/7 شهادة.pdf", bytes: Buffer.from("%PDF-1.4 certificate") },
      { name: "empty.txt", bytes: new Uint8Array(0) },
    ];
    const archive = zip(files);
    expect(unzip(archive).map((e) => [e.name, Buffer.from(e.bytes).toString()])).toEqual(files.map((f) => [f.name, Buffer.from(f.bytes).toString()]));
    expect(() => zip([files[0], files[0]])).toThrow(/twice/);
    const damaged = Buffer.from(archive);
    damaged[40] ^= 0xff; // inside the first entry's data
    expect(() => unzip(damaged)).toThrow();
  });

  it("BR-06 a System Administrator copies the whole system: a fresh backup, its manifest, the database and every file, all checked", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const copy = systemCopy(w.db, w.dataDir, w.admin, "drive");
    expect(copy.scope).toBe("system");
    expect(copy.fileName).toMatch(/^AEGIS whole system \d{4}-\d{2}-\d{2} \d{4}\.zip$/);
    const manifest = checkSystemArchive(copy.bytes);
    expect(manifest.name).toBe(listBackups(w.dataDir)[0].name);
    expect(manifest.files).toHaveLength(2);
    expect(names(copy.bytes)).toEqual(["README.txt", "manifest.json", "aegis.db", ...manifest.files.map((f) => `files/${f.sha256}`)]);
    const a = lastAudit(w.db);
    expect(a).toMatchObject({ action: "Backup copy taken", actor_name: w.admin.name, entity_ref: manifest.name });
    expect(a.summary).toContain("to Google Drive");
    expect(JSON.parse(a.after_json as string)).toMatchObject({ scope: "system", to: "drive", sha256: sha256(copy.bytes) });
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("BR-06 BR-05 only a System Administrator can copy the whole system; every other role gets their own record", async () => {
    const w = await makeWorld();
    for (const u of [w.controller, w.approver, w.inspector, w.reviewer, w.rep]) {
      expect(() => systemCopy(w.db, w.dataDir, u, "device")).toThrow();
      const copy = backupCopyFor(w.db, w.dataDir, u, "device");
      expect(copy.scope).toBe("own");
      expect(names(copy.bytes)).not.toContain("aegis.db");
    }
    expect(backupCopyFor(w.db, w.dataDir, w.admin2, "external").scope).toBe("system");
    expect(() => backupCopyFor(w.db, w.dataDir, null, "device")).toThrow();
  });

  it("BR-06 a person's own copy holds their account, training, files, actions and notices, and nothing about anyone else", async () => {
    const w = await makeWorld();
    const certificate = storePdf(w, "first-aid certificate of Ahmed");
    attachExternal(w.db, w.approver, w.rep.id, "First aid course", "2026-11-02", certificate);
    attachExternal(w.db, w.approver, w.rep2.id, "Fire safety course", "2026-11-03", storePdf(w, "certificate of Rania"));
    w.db.prepare("INSERT INTO outbox (to_user_id, subject, body, created_at) VALUES (?, 'For Rania only', 'x', '2026-12-14T08:00:00.000Z')").run(w.rep2.id);

    const copy = ownCopy(w.db, w.dataDir, w.rep, "external");
    const inside = names(copy.bytes);
    expect(inside).toEqual(expect.arrayContaining(["README.txt", "my-account.json", "my-training-record.csv", "my-actions.csv", "my-notices.csv"]));
    expect(inside.filter((n) => n.startsWith("files/"))).toHaveLength(1);
    expect(inside.find((n) => n.startsWith("files/"))).toMatch(/first-aid certificate of Ahmed\.pdf$/);
    const account = JSON.parse(entry(copy.bytes, "my-account.json"));
    expect(account).toMatchObject({ hrId: "T-08", name: "Ahmed Samir", manager: "Laila Mansour" });
    expect(JSON.stringify(account)).not.toMatch(/password|totp/i);
    const training = entry(copy.bytes, "my-training-record.csv");
    expect(training).toContain("First aid course");
    const everything = unzip(copy.bytes).map((e) => Buffer.from(e.bytes).toString("utf8")).join("\n");
    for (const other of ["Rania", "Fire safety course", "For Rania only", "T-09"]) expect(everything).not.toContain(other);

    const a = lastAudit(w.db);
    expect(a).toMatchObject({ action: "Backup copy taken", actor_name: "Ahmed Samir", entity_ref: "T-08" });
    expect(a.summary).toBe("Ahmed Samir took a copy of their own record to an external disk: 1 training line and 1 file.");
  });

  it("BR-06 each person's list shows their own copies; a System Administrator's shows every whole-system copy", async () => {
    const w = await makeWorld();
    ownCopy(w.db, w.dataDir, w.rep, "device");
    ownCopy(w.db, w.dataDir, w.rep2, "device");
    systemCopy(w.db, w.dataDir, w.admin, "external");
    expect(copiesTaken(w.db, w.rep).map((c) => c.actor_name)).toEqual(["Ahmed Samir"]);
    expect(copiesTaken(w.db, w.admin2).map((c) => c.actor_name)).toEqual([w.admin.name]);
    expect(isDestination("drive")).toBe(true);
    expect(isDestination("toString")).toBe(false);
    expect(isDestination("ftp")).toBe(false);
  });

  it("BR-06 a backup whose stored file changed on the host is refused, never copied as if whole", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const m = latestBackup(w.db, w.dataDir);
    const target = join(backupsDir(w.dataDir), "files", m.files[0].sha256);
    chmodSync(target, 0o644);
    writeFileSync(target, "%PDF-1.4 altered");
    expect(() => archiveOfBackup(w.dataDir, m)).toThrow(/no longer matches its checksum/);
  });

  it("BR-01 BR-06 the copy away from the host is recorded only once checked, and a week without one alerts the System Administrators", async () => {
    const w = await makeWorld();
    const day = 86_400_000;
    const t0 = Date.parse("2026-12-14T10:00:00Z");
    expect(checkOffHostCopy(w.db, t0)).toBe("overdue: never");
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE subject = 'No backup copy away from the host this week'").get()).toEqual({ n: 2 });

    const m = latestBackup(w.db, w.dataDir, 26, t0);
    expect(latestBackup(w.db, w.dataDir, 26, t0 + 3_600_000).name).toBe(m.name); // fresh enough: no second backup
    const archive = archiveOfBackup(w.dataDir, m);
    expect(checkSystemArchive(archive).name).toBe(m.name);
    expect(() => recordOffHostCopy(w.db, "aegis-19990101-000000", sha256(archive), "laptop")).toThrow(/no backup named/);
    expect(() => recordOffHostCopy(w.db, m.name, "not a checksum", "laptop")).toThrow(/SHA-256/);
    recordOffHostCopy(w.db, m.name, sha256(archive), "the laptop folder and Google Drive", t0);
    expect(lastAudit(w.db)).toMatchObject({ action: "Backup copied away from the host", actor_name: "AEGIS (automatic)", entity_ref: m.name });
    expect(lastOffHostCopy(w.db)).toBe(new Date(t0).toISOString());
    expect(checkOffHostCopy(w.db, t0 + 6 * day)).toMatch(/^last copy away from the host/);
    expect(checkOffHostCopy(w.db, t0 + 8 * day)).toMatch(/^overdue: last/);
    expect(latestBackup(w.db, w.dataDir, 26, t0 + 2 * day).name).not.toBe(m.name); // too old: a new backup is taken
  });
});
