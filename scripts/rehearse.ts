// BR-08: an update rehearsed on a copy of the live store before it is put on the host. The copy is opened by the code of
// the update, exactly as the host would open it, and nothing that was there may change:
//   - every row of every table is the same before and after, and none is gone (the store may only gain);
//   - the audit chain is intact, and still reaches the head the backup recorded;
//   - every person's To Do has the same work, with the same due dates, as the release that runs today gives it.
// Everything happens in a temporary folder, deleted at the end: it holds every person's record.
//
// Run:  node scripts/rehearse.ts <whole-system ZIP>
//         [--today-code <folder>]     the release that runs today, for the comparison of the lists
//         [--with <folder>]           the code to open the copy with, instead of this folder's (going back to a release)
//         [--lists-change "<why>"]    the update means to change what people have in their To Do
// Exit code 1 if anything else differs. scripts/deploy.mjs runs it before every update and before going back.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkSystemArchive } from "../src/lib/backup-copy.ts";
import { changesBetween, listsBetween, readStore, type Lists, type Opened } from "../src/lib/rehearsal.ts";
import { countOf } from "../src/lib/words.ts";
import { unzip } from "../src/lib/zip.ts";

const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const [zipPath] = args;
if (!zipPath || zipPath.startsWith("--")) {
  console.error('Usage: node scripts/rehearse.ts <whole-system ZIP> [--today-code <folder>] [--with <folder>] [--lists-change "<why>"]');
  process.exit(2);
}
const work = mkdtempSync(join(tmpdir(), "aegis-rehearsal-"));
try {
  const zip = readFileSync(resolve(zipPath));
  const manifest = checkSystemArchive(zip);
  const bytes = unzip(zip).find((e) => e.name === "aegis.db")!.bytes;
  const before = readStore(bytes, join(work, "before.db"));

  /** Opens a copy of its own with the code of a folder, in a process of its own, and says what it found. */
  const openWith = (folder: string, name: string): Opened & { path: string } => {
    const path = join(work, `${name}.db`);
    writeFileSync(path, bytes);
    execFileSync(process.execPath, ["scripts/open-with.ts", resolve(folder), path, `${path}.json`, String(manifest.chainHead?.seq ?? 0), manifest.chainHead?.hash ?? ""], { stdio: ["ignore", "ignore", "inherit"] });
    return { ...(JSON.parse(readFileSync(`${path}.json`, "utf8")) as Opened), path };
  };
  const updated = openWith(option("--with") ?? ".", "updated");
  const problems = [...changesBetween(before, readStore(updated.path)), ...(updated.chain ? [`the audit chain is broken: ${updated.chain}`] : [])];

  const today = option("--today-code");
  const why = option("--lists-change");
  const lists = today ? listsBetween(openWith(today, "today").lists as Lists, updated.lists) : [];
  if (lists.length) console.log(`The To Do of the people differs:\n${lists.map((l) => `  ${l}`).join("\n")}`);
  if (lists.length && !why) problems.push(`the To Do differs in ${countOf(lists.length, "line")}. If the update means to change it, say why with --lists-change.`);

  const tables = Object.keys(before).length;
  const rows = Object.values(before).reduce((n, t) => n + t.rows.length, 0);
  if (problems.length) {
    console.error(`REHEARSAL FAILED on backup ${manifest.name}:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    const work = today ? `; the To Do of ${countOf(Object.keys(updated.lists).length, "person", "people")} ${lists.length ? `differs on purpose: ${why}` : "is the same"}` : "";
    console.log(`Rehearsed on backup ${manifest.name}: ${countOf(rows, "row")} in ${countOf(tables, "table")}, none changed and none gone; the audit chain is intact${work}.`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
