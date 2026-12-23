// The short report forms (1.38.0, the ease-of-use audit of 19 December 2026): a new deviation, non-conformance report or complaint asks
// first for what it needs, folds the rest under the names it holds, shows a box for one answer only with that answer, and
// adds its batches one at a time. Each fix is broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const S = "tests/screens.test.ts";
const F = "GEN-06 DV-01 RL-09 CP-01";
const B = [
  ["What a record can be saved without is folded", "src/ui/issue-forms.tsx", `<details className="panel" open={open}>`, `<details className="panel" open>`],
  ["A fold names what it holds", "src/ui/issue-forms.tsx", `{holds ? <span className="muted"`, `{false ? <span className="muted"`],
  ["The next batch is asked for one at a time", "src/ui/issue-forms.tsx", `<details className="add-row">`, `<div className="add-row">`],
  ["Each answer on a registered detail reads on its own", "src/ui/deviation-parts.tsx", `label: "No, it touches no registered detail"`, `label: "No"`],
  ["The excursion's readings come with an excursion", "src/ui/deviation-parts.tsx", `<div className="if-excursion">`, `<div>`],
  ["The supplier's name and reference come with a supplier", "src/ui/deviation-parts.tsx", `<div className="row if-outside">`, `<div className="row">`],
  ["A deviation has one fold, not two of the same name", "src/ui/deviation-parts.tsx", `          <Long name="immediate"`, `          <Optional><Short name="lasted2" label="x" /></Optional>\n          <Long name="immediate"`],
  ["A new non-conformance report folds what it can be saved without", "src/ui/release-parts.tsx", `<Optional open={!!(n?.strength ||`, `<Optional open={true || !!(n?.strength ||`],
  // Every row shown at once, as before: the same rows, without the folds.
  ["A new non-conformance report adds its batches one at a time", "app/(app)/navigator/nonconformance/new/page.tsx", `import { MoreRows } from "@/ui/issue-forms";`, `const MoreRows = ({ rows }: { rows: import("react").ReactNode[]; add: string }) => <>{rows}</>;`],
  ["What happened to the person comes with a yes", "src/ui/complaint-parts.tsx", `<div className="if-harm">`, `<div>`],
  ["A new complaint folds what it can be saved without", "src/ui/complaint-parts.tsx", `<Optional open={!!now} holds=`, `<Optional open holds=`],
  ["The complaint's fold names who received it", "src/ui/complaint-parts.tsx", '${asks === "all" ? ", who received it" : ""}', ""],
  ["The style sheet hides the harm box until a yes", "app/globals.css", `form:has(select[name="safety"] option:is([value=""], [value="none"]):checked) .if-harm,`, `form .if-harm-never,`],
  ["The style sheet hides an added batch's link once it is open", "app/globals.css", "details.add-row[open] > summary {\n  display: none;", "details.add-row[open] > summary {\n  display: block;"],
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
