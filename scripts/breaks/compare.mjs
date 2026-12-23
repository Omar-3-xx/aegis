import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// DC-28, two issues compared: each part is broken on purpose, its test is run, the file is restored, and the test
// must FAIL.
const CM = "src/lib/compare.ts", PG = "app/(app)/documents/[code]/compare/page.tsx";
const T1 = "tests/compare.test.ts", T2 = "tests/screens.test.ts", F = "DC-28";
const B = [
  ["1 unlike paragraphs are paired as changed", "src/lib/lines.ts", "likeness(dels[j].text, ins[j].text) < 0.4) break;", "likeness(dels[j].text, ins[j].text) < 0) break;", T1, F],
  ["2 a heading is paired with a paragraph", "src/lib/lines.ts", "if (dels[j].heading !== ins[j].heading || likeness(", "if (likeness(", T1, F],
  ["3 an issue the person may not read is offered", CM, 'i.status !== "cancelled" && canSeeIssue(user, i, isReviewerOf(db, user.id, i.id))', 'i.status !== "cancelled"', T1, F],
  ["4 the words of a changed paragraph are not joined", "src/lib/lines.ts", "if (last && last.kind === kind) last.text += text;", "if (false) last.text += text;", T1, F],
  ["5 a section heading counts as a paragraph taken out", CM, 'removed: rows.filter((r) => r.kind === "removed" && !r.para.heading).length,', 'removed: rows.filter((r) => r.kind === "removed").length,', T1, F],
  ["6 the same issue is compared with itself", CM, "if (from.id === to.id) throw", "if (false) throw", T1, F],
  ["7 the screen shows the whole text unasked", PG, 'const all = asked.all === "1";', "const all = true;", T2, F],
  ["8 the screen does not say where each text was read from", PG, "{label(c.from.issue_no)} is read from {fromWords(c.fromText)},", "{label(c.from.issue_no)} is shown,", T2, F],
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
