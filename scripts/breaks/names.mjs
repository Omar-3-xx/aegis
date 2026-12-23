// Names matched in AEGIS (1.57.0, the owner's "Match names in AEGIS" of 20 December 2026, Law 151 of 2020): when a form
// is filled from its file (GEN-07), a list of people is never sent to Claude; AEGIS matches the names Claude reads to its
// own people. Each rule broken on purpose. `node scripts/breaks/names.mjs --dry` only checks every place is found once.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = "tests/form-reader.test.ts", TS = "tests/fill-from-file.test.ts";
const FR = "src/lib/form-reader.ts", NM = "src/lib/name-match.ts", SA = "src/server/fill-from-file.ts";
const SENT = "GEN-07 never sends a list of people", TICK = "GEN-07 ticks a name only", ONE = "GEN-07 fills a list of one person", KNOWN = "GEN-07 knows the names", SPELL = "GEN-07 takes the usual spellings";
const B = [
  ["The form's server gives the reader AEGIS's own names", SA, "fields, knownNames(db()), undefined, only)", "fields, [], undefined, only)", TS, "GEN-07 the form's server action"],
  ["The staff are names AEGIS knows", NM, "SELECT name FROM users UNION ", "", T, KNOWN],
  ["The contacts of issues are names AEGIS knows", NM, "UNION SELECT name FROM im_contacts ", "", T, KNOWN],
  ["The auditors are names AEGIS knows", NM, "UNION SELECT name FROM au_auditors ", "", T, KNOWN],
  ["The contacts of recalls are names AEGIS knows", NM, " UNION SELECT person FROM rc_contacts", "", T, KNOWN],
  ["A choice showing a person makes its field a field of people", FR, "  return fields.map((f) => !!f.options?.some((o) => personIn(o, known)));", "  return fields.map(() => false);", T, SENT],
  ["A field of people is asked for with no choices", FR, "      people[i] ? NAMES", "      false ? NAMES", T, SENT],
  ["A field of people is described with no choices", FR, "      if (people[i]) return `${key(i)}: ${f.label} (people:", "      if (false) return `${key(i)}: ${f.label} (people:", T, SENT],
  ["Claude is told that AEGIS matches the names itself", FR, " AEGIS matches the names to its people itself.", "", T, SENT],
  ["A person shows in a choice only by their whole name", NM, "    if (!words.length || !shown.includes(` ${words.join(\" \")} `)) continue;", "    if (!words.length) continue;", T, SENT],
  ["A name that fits more than one person is not ticked", NM, "    if (fits.length === 1) {", "    if (fits.length >= 1) {", T, TICK],
  ["A name that fits more than one person is listed", FR, "        if (m.unsure.length) notes.push(", "        if (false) notes.push(", T, TICK],
  ["A name that fits no one is listed", FR, "        if (m.notFound.length) notes.push(", "        if (false) notes.push(", T, TICK],
  ["A list of one person is filled only when one name fits one choice", FR, "      if (f.kind === \"choice\" && m.picked.length === 1 && read.length === 1) values[f.name] = m.picked[0];", "      if (f.kind === \"choice\" && m.picked.length) values[f.name] = m.picked[0];", T, ONE],
  ["A name of one word never fits a longer name", NM, "  if (short.length < 2 && long.length > 1) return false;", "", T, SPELL],
  ["The first names must be the same", NM, "  if (!same(short[0], long[0])) return false;", "", T, SPELL],
  ["The other names are matched in their order", NM, "    while (j < long.length && !same(short[i], long[j])) j++;\n    if (j >= long.length) return false;\n    j++;", "    if (!long.some((w) => same(short[i], w))) return false;", T, SPELL],
  ["The usual English spellings of one name are the same", NM, "    .replace(/[aeiouy]+(?:w[aeiouy]+)*/g, \"V\")", "", T, SPELL],
  ["Abd and El are joined to the word they belong to", NM, "    if (JOINS.has(w) && i + 1 < raw.length) {", "    if (false) {", T, SPELL],
  ["A title is left out of a name", NM, "  const raw = split(name).filter((w) => !TITLES.has(w));", "  const raw = split(name);", T, SPELL],
  ["Arabic letters written several ways are one", NM, "    .replace(/ى/g, \"ي\")", "", T, SPELL],
];
const dry = process.argv.includes("--dry");
let bad = 0;
for (const [name, file, from, to, test, filter] of B) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  if (dry) continue;
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", test, "-t", filter], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(dry ? (bad ? `${bad} not found once` : `all ${B.length} places found once`) : bad ? `${bad} not proven` : `every fix proven (${B.length})`);
