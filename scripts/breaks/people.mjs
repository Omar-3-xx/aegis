// The lists of people (1.39.0, the ease-of-use audit of 19 December 2026, fix 07): a list offers only the people whose role may hold
// the step, each under their department, and the rule holds without the screen. Each fix is broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const S = ["tests/screens.test.ts", "GEN-06 RL-06"];
const D = ["tests/deviation.test.ts", "DV-01 anybody reports a deviation"];
const R = ["tests/release.test.ts", "RL-06 the QA Manager"];
const B = [
  ["A deviation is never given to somebody outside Quality", "src/lib/quality-record.ts", "  if (!mayOwn(kind, next)) throw new AegisError(", "  if (false) throw new AegisError(", D],
  ["Only Quality follows a deviation, from its opening to its end", "src/lib/quality-record.ts", `export const QUALITY_OWNS: readonly Kind[] = ["deviation", "nonconformance", "release"];`, `export const QUALITY_OWNS: readonly Kind[] = ["nonconformance", "release"];`, D],
  ["A QA delegate is a person of Quality", "src/lib/release-work.ts", "  if (!isQuality(person)) throw new AegisError(`${person.name} is not in Quality. A QA delegate", "  if (false) throw new AegisError(`${person.name} is not in Quality. A QA delegate", R],
  ["Name a delegate offers only Quality", "app/(app)/navigator/release/delegates/page.tsx", "const choices = deputyPeople(store).filter(", "const choices = (await import(\"@/ui/quality-forms\")).people(store).filter(", S],
  ["Give it to another owner offers only Quality for a deviation", "src/ui/quality-forms.tsx", "options={(mayOwnAny(r) ? people(store) : qualityPeople(store)).filter(", "options={people(store).filter(", S],
  ["Each person is shown under their department", "src/ui/quality-forms.tsx", `group: u.department ?? "No department" });`, "});"],
  ["The departments come in the order of their names, those with none last", "src/ui/quality-forms.tsx", "export const people = (store: Db): Option[] => workers(store).sort(byDepartment).map(asOption);", "export const people = (store: Db): Option[] => workers(store).map(asOption);", S],
  ["A list with groups shows them", "src/ui/issue-forms.tsx", "  if (!options.some((o) => o.group)) return <>{options.map(choice)}</>;", "  return <>{options.map(choice)}</>;", S],
];
let bad = 0;
for (const [name, file, from, to, [test, filter] = S] of B) {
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
