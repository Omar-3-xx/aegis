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
  ["A new complaint is asked for in plain words", "src/server/modules.ts", `label: "New complaint"`, `label: "New Complaint"`],
  ["A deviation is reported in plain words", "src/server/modules.ts", `label: "Report a deviation"`, `label: "Report a Deviation"`],
  ["A reminder is asked for in plain words", "src/server/modules.ts", `label: "New reminder"`, `label: "New Reminder"`],
  ["On a phone the head is a grid of two short lines", CSS, `    grid-template-areas: "brand out" "me pw";\n`, ``],
  ["On a phone the line under AEGIS is left out", CSS, `  .brand-sub {\n    display: none;\n  }\n  .who {\n    display: contents;`, `  .brand-sub {\n    display: block;\n  }\n  .who {\n    display: contents;`],
  ["On a phone the role is left out", CSS, `  .who > span br,\n  .who .roles {\n    display: none;`, `  .who > span br,\n  .who .roles {\n    display: inline;`],
  ["On a phone a copy's name may take two lines", CSS, `  .id {\n    white-space: normal;\n  }\n}`, `  .id {\n    white-space: nowrap;\n  }\n}`],
  ["A copy's name breaks only between the copy and its issue", "src/ui/copy-parts.tsx", "<span className=\"nobr\">", "<span>"],
  ["On a phone the menu stays on one line", CSS, `  .nav-in {\n    flex-wrap: nowrap;\n    padding: 0 4px;`, `  .nav-in {\n    flex-wrap: wrap;\n    padding: 0 4px;`],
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
  const failed = /\d+ failed/.test(out);
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
