// One decision in one place (1.40.0, the ease-of-use audit of 19 December 2026, fix 08): a planned deviation is approved or refused on
// its own page, as the turn of the approver, whatever part of it was asked for (QR-01, release 1.73.0). Each fix is broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const S = "tests/screens.test.ts";
const F = "DV-04 GEN-06";
const P = "app/(app)/navigator/deviations/[number]/page.tsx";
const B = [
  ["Refuse it is beside Approve it", P, "<Send warn>Refuse it</Send>", "<Send warn>Send</Send>"],
  ["The decision is named for both halves", P, `<Section title="Approve or Refuse It">`, `<Section title="Approve It">`],
  ["The tab of a planned deviation is called Approval", P, `(t.id === "class" ? { ...t, label: "Approval" } : t)`, "t"],
  ["The approver has the decision open on the page itself", "src/ui/record-page.tsx", `{turn.body ?? <p>`, `{<p>`],
  ["The decision stands on the page once", "src/ui/record-page.tsx", `const kept = turn?.body ? parts.filter((p) => p.id !== turn.of.tab || turn.of.tab === "steps") : parts;`, `const kept = parts;`],
  ["Its owner reads who decides", P, `other("approves or refuses")`, `other("approves")`],
];
let bad = 0;
for (const [name, file, from, to] of B) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", S, "-t", F], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
