import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AegisError } from "./audit.ts";
import type { Db } from "./store/db.ts";
import { nowIso } from "./time.ts";

/**
 * Stored files are addressed by their SHA-256 fingerprint: files/<sha256>. A file is written once and never
 * overwritten or deleted (DC-07, RT-02), so a fingerprint fixed at approval always finds the same bytes.
 * The files sit on the same disk as the database, so one disk backup holds both (BR-01).
 */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED = new Map([
  ["application/pdf", ".pdf"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx"],
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
]);

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function filesDir(dataDir: string): string {
  return join(dataDir, "files");
}

export function storeFile(db: Db, dir: string, name: string, mime: string, bytes: Uint8Array): string {
  if (!bytes.length) throw new AegisError("The file is empty.");
  if (bytes.length > MAX_FILE_BYTES) throw new AegisError("The file is larger than 25 MB.");
  if (!ALLOWED.has(mime)) throw new AegisError("Only PDF, Word (.docx), PNG and JPEG files can be stored.");
  if (mime === "application/pdf" && Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") throw new AegisError("That file is not a PDF.");
  const hash = sha256(bytes);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, hash);
  if (!existsSync(path)) {
    const working = `${path}.part`;
    writeFileSync(working, bytes, { flag: "w" });
    renameSync(working, path);
  }
  db.prepare("INSERT OR IGNORE INTO files (sha256, name, size, mime, stored_at) VALUES (?, ?, ?, ?, ?)").run(
    hash, name.replace(/[\\/]/g, "_").slice(0, 200) || "file", bytes.length, mime, nowIso(),
  );
  return hash;
}

export type StoredFile = { sha256: string; name: string; size: number; mime: string };

export function fileInfo(db: Db, hash: string): StoredFile | null {
  return (db.prepare("SELECT sha256, name, size, mime FROM files WHERE sha256 = ?").get(hash) as StoredFile | undefined) ?? null;
}

/** Reads a stored file and checks it still matches its fingerprint. */
export function readFile(dir: string, hash: string): Buffer {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new AegisError("Unknown file.");
  const bytes = readFileSync(join(dir, hash));
  if (sha256(bytes) !== hash) throw new AegisError("This file no longer matches its fingerprint. Tell the System Administrators.");
  return bytes;
}
