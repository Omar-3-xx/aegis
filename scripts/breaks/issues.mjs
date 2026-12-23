// The Issue Manager's place in AEGIS (1.30.0, the ease-of-use audit of 19 December 2026): an issue is numbered like every
// other record, and no issue type stands for a record with a log of its own. Each fix is broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = "tests/issue-manager.test.ts";
const S = "tests/screens.test.ts";
const NUMBERED = "IM-03 an issue is numbered";
const OWN_LOG = "IM-02 a complaint, a deviation";
const SCREEN = "IM-01 IM-02 IM-03";
const B = [
  ["An issue takes the next number of its year, never one already given", "src/lib/issue-manager.ts", "  while (taken.has(n)) n += 1;\n  return `${start}", "  return `${start}", T, NUMBERED],
  ["An issue's number is its name in the audit trail", "src/lib/issue-manager.ts", `ref: issueNumber(db, id), summary`, "ref: `Issue ${id}`, summary", T, NUMBERED],
  ["An issue's number is its name on its screen and in the To Do", "src/lib/issue-manager.ts", `export const issueName = (i: Pick<QualityIssue, "number">) => i.number;`, "export const issueName = (i: Pick<QualityIssue, \"number\">) => `Issue ${(i as unknown as { id: number }).id}`;", S, SCREEN],
  ["The menu names the open issue by its number", "src/server/modules.ts", "close: ISSUES, names: issueNames(db, user) }", "close: ISSUES }", T, NUMBERED],
  ["The list of issues names each by its number", "app/(app)/navigator/issues/page.tsx", "{issueName(r)}</Link> },", "{r.id}</Link> },", S, SCREEN],
  ["An issue is found by its number", "src/lib/issue-manager.ts", "(i.number = ? COLLATE NOCASE OR i.subject LIKE", "(i.id = ? OR i.subject LIKE", T, "IM-03 the lists show"],
  ["An issue is raised with its number, by the store's own rule", "src/lib/store/issue-schema.ts", "WHEN NEW.number IS NULL OR NEW.number NOT GLOB 'ISS-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9]*'", "WHEN NEW.number IS NULL AND 0", T, NUMBERED],
  ["An issue's number never changes, by the store's own rule", "src/lib/store/issue-schema.ts", "WHEN NEW.number IS NOT OLD.number\n", "WHEN 0\n", T, NUMBERED],
  ["A store of schema 20 numbers its issues by the year in Cairo", "src/lib/store/issue-schema.ts", "SET number = 'ISS-' || strftime('%Y', raised_at, '+2 hours')", "SET number = 'ISS-' || strftime('%Y', raised_at)", T, "a store of schema 20 numbers"],
  ["No issue type is added or renamed for a record with a log of its own", "src/lib/issue-setup.ts", "  if (own && old?.name.toLowerCase() !== row.name.toLowerCase()) throw", "  if (false && own && old?.name.toLowerCase() !== row.name.toLowerCase()) throw", T, OWN_LOG],
  ["No issue type for a record with a log of its own is brought back", "src/lib/issue-setup.ts", `const own = !retired && table === "im_types" ? ownLogOf(row.name) : null;`, "const own = null;", T, OWN_LOG],
  ["No issue is raised under a type for a record with a log of its own", "src/lib/issue-workflow.ts", "  if (own) throw new AegisError(ownLogRefusal(own));\n", "", T, OWN_LOG],
  ["A type for a record with a log of its own is never offered to raise", "src/lib/issue-workflow.ts", "&& !ownLogOf(type.name) && (type.raised_by", "&& (type.raised_by", S, SCREEN],
  ["What went wrong is sent from the Issue Manager to the one door", "app/(app)/navigator/issues/new/page.tsx", `<Link href="/report">Report it</Link>`, "Report it", S, SCREEN],
  ["Issue types marks a type that has a log of its own", "app/(app)/navigator/issues/types/page.tsx", `{ownLogOf(t.name) ? <div className="small muted">Has a log`, `{false ? <div className="small muted">Has a log`, S, SCREEN],
  ["An issue of a complaint type is not offered a complaint of its own again", "app/(app)/navigator/issues/[id]/page.tsx", `{already !== "complaint" ? (`, "{true ? (", S, SCREEN],
];
let bad = 0;
for (const [name, file, from, to, test, filter] of B) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", test, "-t", filter], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
