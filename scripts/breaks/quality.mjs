// Breaks each minor-finding fix of the helper "quality" on purpose and checks that its test FAILS. Run in a copy, never in the worktree.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const DV = "tests/deviation.test.ts", CA = "tests/capa.test.ts", PC = "tests/copies.test.ts";
const D = "src/lib/deviation.ts", Q = "src/lib/quality-record.ts", C = "src/lib/capa.ts", P = "src/lib/copy-work.ts";
const B = [
  ["DV-08 due date never earlier", DV, D, 'classes.every((c) => c.class === "minor")', 'classes.at(-1)!.class === "minor"', "never brings its due date forward"],
  ["DV-01 same working day", DV, D, "workingDayEnd(dev.found_at), line.opened_at", "dayEnd(dev.found_at), line.opened_at", "same working day: by the end of Sunday"],
  ["DV-02 hold before the class", DV, D, 'const holdFrom = dev.planned ? classes[0]?.at : "";', "const holdFrom = classes[0]?.at;", "held at once"],
  ["DV-02 planned: hold after approval", DV, D, 'const holdFrom = dev.planned ? classes[0]?.at : "";', 'const holdFrom = "";', "held at once"],
  ["DV-01 paper number does not push", DV, Q, "let n = 1;", "let n = Math.max(0, ...taken) + 1;", "never pushes up the numbers AEGIS gives"],
  ["CA-01 paper number does not push", CA, Q, "let n = 1;", "let n = Math.max(0, ...taken) + 1;", "a paper number never pushes up"],
  ["CA-01 taken number skipped", CA, Q, "while (taken.has(n)) n += 1;", "", "a paper number never pushes up"],
  ["CA-04 return refused to owner and plan writer", CA, C, 'approverOf(user, r, "sends its plan back");', 'assertCan(user, "approveQuality");', "never sends the plan back"],
  ["PC-03 read again inside the transaction", PC, P, 'mayReceive(c, user, " Nothing was signed.");', "", "while its keeper signs"],
  ["DV-01 found after midnight in Cairo (schema 20)", DV, "src/lib/store/deviation-schema.ts", "CHECK (happened_on <= date(found_at, '+3 hours') OR planned = 1)", "CHECK (happened_on <= substr(found_at, 1, 10) OR planned = 1)", "after midnight in Cairo"],
  ["DV-01 the step from schema 19 to 20 rebuilds Part A", DV, "src/lib/store/schema.ts", "20: DEVIATIONS_FOUND_IN_CAIRO,", '20: "",', "a store of schema 19 takes a deviation"],
];
let bad = 0;
for (const [name, T, file, from, to, filter] of B) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", T, "-t", filter], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
