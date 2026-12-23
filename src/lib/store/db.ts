import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { AUDIT_TABLES } from "./audit-schema.ts";
import { COMPLAINT_TABLES } from "./complaint-schema.ts";
import { ACCESS_REVIEW_TABLES } from "./access-review-schema.ts";
import { CALENDAR_TABLES } from "./calendar-schema.ts";
import { COPY_TABLES } from "./copy-schema.ts";
import { DEVIATION_TABLES } from "./deviation-schema.ts";
import { HAND_TABLES } from "./hands-schema.ts";
import { ISSUE_TABLES } from "./issue-schema.ts";
import { QUALITY_TABLES } from "./quality-schema.ts";
import { RECALL_TABLES } from "./recall-schema.ts";
import { RELEASE_TABLES } from "./release-schema.ts";
import { REVIEW_TABLES } from "./review-schema.ts";
import { loadHolidays } from "./calendar.ts";
import { SEAL_TABLES } from "./seal-schema.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "./schema.ts";
import { TEST_TABLES } from "./test-schema.ts";
import { MESSAGE_TABLES } from "./message-schema.ts";
import { NOTE_TABLES } from "./note-schema.ts";
import { SMALL_PATH_TABLES } from "./small-path-schema.ts";
import { MONTH_TABLES } from "./month-schema.ts";
import { REQUEST_TABLES } from "./request-schema.ts";
import { REPORT_TABLES } from "./report-schema.ts";
import { PASS_TABLES } from "./pass-schema.ts";
import { WRITER_TABLES } from "./writer-schema.ts";
import { WRITING_TABLES } from "./writing-schema.ts";

/**
 * The AEGIS store: one SQLite file (node's built-in driver), in WAL mode. Every domain function takes the
 * database as its first argument, so each test runs on its own throwaway database.
 *
 * The record-protecting rules are written into the schema itself as triggers (schema.ts), so they hold even
 * for someone who opens the file directly: no audit record can be changed or deleted (AT-02), nothing GxP is
 * ever deleted (RT-02), an approved issue's fingerprints are locked (DC-07) and a document keeps one
 * Effective issue at most (DC-08).
 *
 * Server code only.
 */
export type Db = DatabaseSync;

export function openDb(path: string): Db {
  const sqlite = process.getBuiltinModule("node:sqlite");
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new sqlite.DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  migrate(db);
  return db;
}

/** A new store gets the whole schema; an older one runs each missing step of MIGRATIONS, all in one transaction. */
function migrate(db: Db) {
  const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (user_version >= SCHEMA_VERSION) return;
  for (let v = user_version + 1; user_version !== 0 && v <= SCHEMA_VERSION; v++) {
    if (!MIGRATIONS[v]) throw new Error(`AEGIS store is at schema ${user_version}; this release expects ${SCHEMA_VERSION}.`);
  }
  // Foreign keys are off while the steps run, because a step may rebuild a table (SQLite's 12-step procedure: a
  // CHECK cannot be widened in place). Every reference is checked before the transaction commits.
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec("BEGIN IMMEDIATE");
  try {
    if (user_version === 0) db.exec(SCHEMA);
    else for (let v = user_version + 1; v <= SCHEMA_VERSION; v++) db.exec(MIGRATIONS[v]);
    const broken = db.prepare("PRAGMA foreign_key_check").all();
    if (broken.length) throw new Error(`The AEGIS store update would leave ${broken.length} broken reference(s). Nothing was changed.`);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

export function dataDir(): string {
  return process.env.AEGIS_DATA_DIR ?? resolve(process.cwd(), ".data");
}

const holder = globalThis as { __aegisDb?: Db };

export function getDb(): Db {
  if (!holder.__aegisDb) {
    holder.__aegisDb = openDb(process.env.AEGIS_DB_PATH ?? resolve(dataDir(), "aegis.db"));
    loadHolidays(holder.__aegisDb);
  }
  return holder.__aegisDb;
}

const depth = new WeakMap<Db, number>();

/** Runs work as one transaction; a nested call becomes a savepoint, so a failure undoes only its own part. */
export function tx<T>(db: Db, work: () => T): T {
  const level = depth.get(db) ?? 0;
  const name = `sp${level}`;
  db.exec(level === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${name}`);
  depth.set(db, level + 1);
  try {
    const result = work();
    db.exec(level === 0 ? "COMMIT" : `RELEASE ${name}`);
    return result;
  } catch (error) {
    db.exec(level === 0 ? "ROLLBACK" : `ROLLBACK TO ${name}; RELEASE ${name}`);
    throw error;
  } finally {
    depth.set(db, level);
  }
}

/** The tables a backup counts and a restore test compares (BR-02). */
export const RECORD_TABLES = [
  "departments", "users", "user_roles", "files", "documents", "issues", "reviews", "matrix", "training",
  "staff_reads", "audit_events", "audit_reviews", "restore_tests", "outbox", "settings", "releases", "sop_texts", "training_plans",
  "plan_items", "nav_folders", "nav_folder_access", "nav_links", "nav_quick_links", "nav_favourites", "saved_searches", "reminders",
  "broadcasts", "feedback", ...ISSUE_TABLES, ...QUALITY_TABLES, ...TEST_TABLES, ...RECALL_TABLES, ...COMPLAINT_TABLES, ...COPY_TABLES, ...AUDIT_TABLES, ...RELEASE_TABLES, ...DEVIATION_TABLES, ...HAND_TABLES, ...SEAL_TABLES, ...ACCESS_REVIEW_TABLES, ...CALENDAR_TABLES, ...REVIEW_TABLES, ...WRITING_TABLES, ...PASS_TABLES, ...MESSAGE_TABLES, ...REPORT_TABLES, ...NOTE_TABLES, ...SMALL_PATH_TABLES, ...WRITER_TABLES, ...REQUEST_TABLES, ...MONTH_TABLES,
] as const;
