// The issue page's tabs in the reader's words (1.46.0, the ease-of-use audit of 19 December 2026): "Journal" as on every
// other record, and "Departments" for what the tab lists. Each fix is broken on purpose, and the test beside it must fail.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const SCREEN = ["tests/screens.test.ts", "IM-01 IM-02 IM-03"];
const AREAS = ["tests/issue-manager.test.ts", "IM-07 its departments see it"];
const P = "app/(app)/navigator/issues/[id]/page.tsx";
const B = [
  ["The journal tab is called Journal", P, `{ id: "journal", label: "Journal" },`, `{ id: "journal", label: "Journals List" },`, SCREEN],
  ["The departments tab is called Departments", P, `{ id: "areas", label: "Departments" },`, `{ id: "areas", label: "Organisational Areas" },`, SCREEN],
  ["The journal's heading is Journal", P, `title="Journal"`, `title="Journals List"`, SCREEN],
  ["The departments' heading says what they do", P, `<Section title="Departments that see it"`, `<Section title="Organisational Areas"`, SCREEN],
  ["Privacy speaks of departments", P, `<span>Open to the people of its departments</span>`, `<span>Open to the people of its Organisational Areas</span>`, SCREEN],
  ["The journal says Departments changed", "src/lib/issue-manager.ts", `"Departments changed", { detail:`, `"Organisational Areas changed", { detail:`, AREAS],
  ["The report groups by Department", "src/lib/issue-reports.ts", `grouped("Department", (i) => areas`, `grouped("Organisational Area", (i) => areas`, AREAS],
];
let bad = 0;
for (const [name, file, from, to, [test, filter]] of B) {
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
