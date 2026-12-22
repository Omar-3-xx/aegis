import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

/**
 * BR-08: what an update did to a copy of the store. An update may add a table, a column or a row; it never changes a row
 * that was there and never loses one. The rehearsal (scripts/rehearse.ts) reads the copy before and after and refuses
 * any other difference, so a mistake in an update is found on a copy and never on the record.
 */
export type Snapshot = Record<string, { columns: string[]; rows: Record<string, unknown>[] }>;

export function snapshot(db: DatabaseSync): Snapshot {
  const out: Snapshot = {};
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[];
  for (const { name } of tables) {
    const columns = (db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]).map((c) => c.name);
    out[name] = { columns, rows: db.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[] };
  }
  return out;
}

/** The snapshot of a store file, opened to read only, so looking at it never updates it. */
export function readStore(store: Uint8Array | string, path = String(store)): Snapshot {
  if (typeof store !== "string") writeFileSync(path, store);
  const sqlite = process.getBuiltinModule("node:sqlite");
  const db = new sqlite.DatabaseSync(path, { readOnly: true });
  try {
    return snapshot(db);
  } finally {
    db.close();
  }
}

const print = (row: Record<string, unknown>, columns: string[]) =>
  createHash("sha256").update(JSON.stringify(columns.map((c) => (row[c] instanceof Uint8Array ? Buffer.from(row[c] as Uint8Array).toString("hex") : typeof row[c] === "bigint" ? String(row[c]) : row[c])))).digest("hex");

/** What changed or went, one line a table; nothing when the store only gained. */
export function changesBetween(before: Snapshot, after: Snapshot): string[] {
  const problems: string[] = [];
  for (const [table, was] of Object.entries(before)) {
    const now = after[table];
    if (!now) {
      problems.push(`table ${table} is gone, with ${was.rows.length} rows`);
      continue;
    }
    const lost = was.columns.filter((c) => !now.columns.includes(c));
    if (lost.length) problems.push(`table ${table} lost ${lost.join(", ")}`);
    const shared = was.columns.filter((c) => now.columns.includes(c));
    const left = new Map<string, number>();
    for (const r of now.rows) left.set(print(r, shared), (left.get(print(r, shared)) ?? 0) + 1);
    let missing = 0;
    for (const r of was.rows) {
      const key = print(r, shared);
      const n = left.get(key) ?? 0;
      if (n) left.set(key, n - 1);
      else missing += 1;
    }
    if (missing) problems.push(`table ${table}: ${missing} of ${was.rows.length} rows changed or gone`);
  }
  return problems;
}

/** Every active person's To Do: each piece of work, the day it is due, and whether it is theirs to do or with another (GEN-14). */
export type Lists = Record<string, Record<string, { due: string | null; mine: boolean }>>;

/** What a release found in the store it opened (scripts/open-with.ts). */
export type Opened = { lists: Lists; chain: string | null };

/** The lines that went, came, changed their due date or changed hands, without naming anyone; work nobody has any more comes first. */
export function listsBetween(before: Lists, after: Lists): string[] {
  const toDo = (lists: Lists) => new Set(Object.values(lists).flatMap((l) => Object.keys(l).filter((key) => l[key].mine)));
  const still = toDo(after);
  const lost = [...toDo(before)].filter((key) => !still.has(key)).map((key) => `${key} IS BEFORE NOBODY`);
  const out = new Map<string, number>();
  const say = (line: string) => out.set(line, (out.get(line) ?? 0) + 1);
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = before[id] ?? {};
    const now = after[id] ?? {};
    for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (!(key in now)) say(`${key} is no longer on a list`);
      else if (!(key in was)) say(`${key} is new on a list`);
      else {
        if (was[key].due !== now[key].due) say(`${key} was due ${was[key].due ?? "never"} and is now due ${now[key].due ?? "never"}`);
        if (was[key].mine !== now[key].mine) say(now[key].mine ? `${key} is now theirs to do` : `${key} is now with another person`);
      }
    }
  }
  return [...lost, ...[...out].map(([line, n]) => (n === 1 ? line : `${line}, for ${n} people`))];
}
