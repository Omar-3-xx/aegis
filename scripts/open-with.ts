// For scripts/rehearse.ts: opens a copy of the store with the code of a folder, as that release would on the host, and
// writes what it found as JSON: every active person's To Do, and what is wrong with the audit chain (null when nothing is).
// The folder may be any release since 1.4.0, so only functions all of them have are used.
//
// Run:  node scripts/open-with.ts <folder> <store> <JSON to write> <chain head record> <chain head hash>
import { existsSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Lists, Opened } from "../src/lib/rehearsal.ts";

const [folder, store, out, seq, hash] = process.argv.slice(2);
const has = (file: string) => existsSync(join(folder, "src", "lib", file));
const from = (file: string) => import(pathToFileURL(join(folder, "src", "lib", file)).href);
// A release taken out of git has no packages beside it: those are found in the folder this script stands in.
registerHooks({
  resolve(name, context, next) {
    try {
      return next(name, context);
    } catch (error) {
      if (/^(\.|\/|node:|file:)/.test(name)) throw error;
      return next(name, { ...context, parentURL: import.meta.url });
    }
  },
});
const { openDb } = await from("store/db.ts");
const { prepareStore } = await from("setup.ts");
const { verifyChain } = await from("audit.ts");
const { todoFor } = await from("todo.ts");
const { listUsers } = await from("users.ts");

const db = openDb(store);
prepareStore(db);
if (has("store/calendar.ts")) (await from("store/calendar.ts")).loadHolidays(db);
const lists: Lists = {};
for (const user of listUsers(db) as { id: string; status: string }[]) {
  if (user.status !== "active") continue;
  // Notices are left out: they only tell, and each release writes its own.
  const work = (todoFor(db, user) as { key: string; group: string; due: string | null }[]).filter((t) => t.group !== "notifications");
  lists[user.id] = Object.fromEntries(work.map((t) => [t.key, { due: t.due, mine: t.group === "incoming" }]));
}
const chain = verifyChain(db) as { ok: boolean; problem?: string };
const head = Number(seq) ? (db.prepare("SELECT hash FROM audit_events WHERE seq = ?").get(Number(seq)) as { hash: string } | undefined) : { hash };
const found: Opened = { lists, chain: chain.ok ? (head?.hash === hash ? null : `record ${seq} is not the one the backup recorded`) : (chain.problem ?? "it does not verify") };
db.close();
writeFileSync(out, JSON.stringify(found));
