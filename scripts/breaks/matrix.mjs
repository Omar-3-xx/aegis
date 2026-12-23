// The training matrix as one grid (1.42.0, the ease-of-use audit of 19 December 2026, fix 10): job titles by documents, every
// change saved at once with one reason, and a job title chosen or written one way only. Each fix is broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const SCREEN = ["tests/screens.test.ts", "training matrix is one grid"];
const LIB = ["tests/training.test.ts", "the matrix is saved as a grid"];
const P = "app/(app)/training/matrix/page.tsx";
const T = "src/lib/training.ts";
const B = [
  ["The matrix is shown as a grid", SCREEN, P, `<div className="matrix-grid">`, `<div className="gone">`],
  ["A box is ticked where the matrix names the job title", SCREEN, P, `defaultChecked={has.has(cellKey(d.id, t))}`, `defaultChecked={false}`],
  ["No row has a reason box of its own", SCREEN, P, "aria-label={`${d.code} for ${t}`} />", "aria-label={`${d.code} for ${t}`} /><input name=\"reason\" />"],
  ["Who only reads it sees a mark", SCREEN, P, "aria-label={`${t} reads ${d.code}`}", `aria-label="Needed"`],
  ["Who only reads it has nothing to tick", SCREEN, P, `                  {edit ? (\n                    <input type="checkbox"`, `                  {true ? (\n                    <input type="checkbox"`],
  ["A job title not listed is chosen first", SCREEN, P, `<option value={NEW_TITLE}>A job title not listed</option>`, ""],
  ["The new job title shows only when it is chosen", SCREEN, "app/globals.css", `,\nform:has(select[name="jobTitle"] option:not([value="new"]):checked) .if-new-title {`, " {"],
  ["The grid touches only the job titles it showed", LIB, T, `  for (const title of shown.titles)\n`, `  for (const title of new Set([...shown.titles, ...matrix(db).map((r) => r.job_title)]))\n`],
  ["Nothing changed asks for no reason", LIB, T, `  if (!add.length && !remove.length) return { added: [], removed: [] };\n`, ""],
  ["A cleared box removes the job title", LIB, T, `      if (!ticked.has(key) && have.has(key)) remove.push([title, documentId]);\n`, ""],
  ["A job title must be chosen or written", LIB, T, `  if (!choice.trim()) throw new AegisError(`, `  if (false) throw new AegisError(`],
];
let bad = 0;
for (const [name, [S, F], file, from, to] of B) {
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
