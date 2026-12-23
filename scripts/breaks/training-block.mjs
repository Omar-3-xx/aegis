import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// TR-20, training out of date blocks a signature: each part is broken on purpose, its test is run, the file is
// restored, and the test must FAIL.
const BL = "src/lib/training-block.ts", SG = "src/lib/signature.ts", UI = "src/ui/sign-field.tsx", CP = "app/(app)/navigator/capa/[number]/page.tsx";
const T1 = "tests/signature.test.ts", T2 = "tests/screens.test.ts", F = "TR-20";
const B = [
  ["1 the signature no longer refuses overdue training", SG, "if (late.length) throw new AegisError(", "if (false) throw new AegisError(", T1, F],
  ["2 training on its due day counts as overdue", BL, "t.due_on < ?", "t.due_on <= ?", T1, F],
  ["3 completed training still blocks", BL, "t.status = 'open' AND", "t.status IN ('open', 'done') AND", T1, F],
  ["4 the CAPA steps are checked against another SOP", BL, 'capa: ["QAS007"],', 'capa: ["QAS008"],', T1, F],
  ["5 overdue training on any SOP blocks every step", BL, "AND d.code IN (${codes", "AND d.code NOT IN (${codes", T1, F],
  ["6 the sign field no longer names the overdue training", UI, "{late.length ? <p", "{false ? <p", T1, F],
  ["7 the CAPA page does not pass the overdue training", CP, "const lateSop = lateTraining(store, user.id, \"capa\");", "const lateSop = lateTraining(store, user.id, \"none\");", T2, F],
  ["8 the month is signed while the training on a log's SOP is overdue", BL, 'month: ["QAS006", "QAS009",', 'month: ["QAS006",', T1, F],
  ["9 the page of the month does not say so", "src/ui/month-page.tsx", "<SignField late={lateTraining(store, user.id, \"month\")} />", "<SignField />", "tests/month-screens.test.ts", F],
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
