// Lists written as in Word (1.36.0, from the check of Quality's brief of 19 December 2026): Enter goes on to the
// next number or bullet, an empty item ends the list, the items after a new one are numbered on, and Numbering pressed
// on several lines numbers each, each broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const B = [
  ["Enter in a numbered line starts the next number", "src/lib/sop-format.ts", "  const added = number ? bump(number) : \"\";", "  const added = number ? number : \"\";", "tests/sop-lists.test.ts", "DC-19 Enter in a numbered line"],
  ["Enter in a bulleted line starts the next bullet", "src/lib/sop-format.ts", "  const next = `${indent}${number ? `${added}${close}` : bullet}${space}`;", "  const next = `${indent}${number ? `${added}${close}` : \"\"}${space}`;", "tests/sop-lists.test.ts", "DC-19 Enter in a bulleted line"],
  ["Enter in an empty item ends the list", "src/lib/sop-format.ts", "  if (!line.slice(mark.length).trim()) return", "  if (false) return", "tests/sop-lists.test.ts", "DC-19 Enter in an empty item"],
  ["The items after a new one are numbered on", "src/lib/sop-format.ts", "  const after = number ? numberOn(value.slice(at), added) : value.slice(at);", "  const after = value.slice(at);", "tests/sop-lists.test.ts", "DC-19 the items after a new one"],
  ["Numbering stops at the end of its list", "src/lib/sop-format.ts", "    if (!lines[i].trim()) break;", "    if (!lines[i].trim()) continue;", "tests/sop-lists.test.ts", "DC-19 the items after a new one"],
  ["Enter outside a list is an ordinary new line", "src/lib/sop-format.ts", "  if (!m || at - start < m[0].length) return null;", "  if (!m) return null;", "tests/sop-lists.test.ts", "DC-19 Enter outside a list"],
  ["Numbering on several lines numbers each", "src/lib/sop-format.ts", "      n = bump(n);\n      return mark;", "      return mark;", "tests/sop-lists.test.ts", "DC-19 Numbering pressed on several lines"],
  ["A table row is never marked", "src/lib/sop-format.ts", "      if (!line.trim() || TABLE_ROW.test(line)) return line;", "      if (!line.trim()) return line;", "tests/sop-lists.test.ts", "DC-19 Numbering pressed on several lines"],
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
