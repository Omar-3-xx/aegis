// Codes of documents still in preparation, named only to those who may open them (1.22.0), each broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const B = [
  ["Folders report names only what the person may open", "src/lib/reports.ts", "          .filter((r) => opensDocument(db, u, r.id)).map", "          .map", "tests/navigator.test.ts", "still in preparation"],
  ["An issue in progress opens only for those who may see it", "src/lib/documents.ts", "  if (open && canSeeIssue(user, open, isReviewerOf(db, user.id, open.id))) return true;", "  if (open) return true;", "tests/navigator.test.ts", "still in preparation"],
  ["An Effective document is named to everyone", "src/lib/documents.ts", "  if (effectiveIssue(db, documentId)) return true;", "  if (false) return true;", "tests/navigator.test.ts", "still in preparation"],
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
  const failed = /\d+ failed/.test(out);
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
