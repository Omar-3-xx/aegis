// The last two of the ease-of-use audit of 19 December 2026 (1.47.0): a Quality log opens under the AEGIS head with
// its menu in plain words, and on a phone the head of a screen is one short band. Each fix is broken on purpose, and
// the test beside it must fail.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = ["tests/screens.test.ts", "the last two of the ease-of-use audit"];
const CSS = "app/globals.css";
const B = [
  ["A Quality log opens under the AEGIS head", "src/ui/quality-list.tsx", `      <PageHead eyebrow={\`Quality · \${title}\`}`, `      <PageHead eyebrow={\`\${title}\`}`],
  ["The head says what the log holds", "src/ui/quality-list.tsx", `<>Every {HEADS[kind]}, <em>and who acts next.</em></>`, `<>{title}</>`],
  ["A new complaint is asked for in plain words", "src/server/modules.ts", `reports("New complaint", `, `reports("New Complaint", `],
  ["A deviation is reported in plain words", "src/server/modules.ts", `reports("Report a deviation", `, `reports("Report a Deviation", `],
  ["A reminder is asked for in plain words", "src/server/modules.ts", `label: say("New reminder", `, `label: say("New Reminder", `],
  ["On a phone the head is one short line", CSS, `    min-height: 52px;\n`, ``],
  ["On a phone the line under AEGIS is left out", CSS, `  .brand-sub,\n  .bar .nav,\n  .who .rep,`, `  .bar .nav,\n  .who .rep,`],
  ["On a phone the places stand under the thumb", CSS, `  .thumbbar {\n    display: flex;\n    position: fixed;`, `  .thumbbar {\n    display: flex;\n    position: static;`],
  ["On a phone a copy's name may take two lines", CSS, `  .id {\n    white-space: normal;\n  }\n}`, `  .id {\n    white-space: nowrap;\n  }\n}`],
  ["A copy's name breaks only between the copy and its issue", "src/ui/copy-parts.tsx", "<span className=\"nobr\">", "<span>"],
  ["On a phone a finger can hit each place", CSS, `    min-height: 56px;\n`, `    min-height: 30px;\n`],
];
let bad = 0;
for (const [name, file, from, to] of B) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", T[0], "-t", T[1]], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
