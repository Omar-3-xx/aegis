import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// The new Home, one owner of each piece of work, "Not mine", the places and the language (GEN-06, GEN-14 to GEN-16): each
// part is broken on purpose, its test is run, the file is restored, and the test must FAIL.
const OO = "src/lib/one-owner.ts", NM = "src/lib/not-mine.ts", TD = "src/lib/todo.ts", PS = "src/lib/store/pass-schema.ts", HO = "src/lib/home.ts";
const SC = "src/lib/screens.ts", PL = "src/lib/places.ts", AR = "src/lib/arabic.ts", LA = "src/server/lang.ts", LC = "src/server/lang-actions.ts", WT = "src/lib/what-is-this.ts";
const O = "tests/one-owner.test.ts", H = "tests/home.test.ts", A = "tests/arabic.test.ts", E = "tests/every-page.test.ts";
const B = [
  ["1 one line stands before everyone who may do it", TD, "    return goesTo(i, owner, pass?.by_id === user.id ? `You passed it on: ${pass.reason}` : undefined);", "    return i;", O, "GEN-14 what several people"],
  ["2 work goes to someone with no password", OO, "      signsIn(u) ? 0 : 1,\n", "", O, "GEN-14 work is given"],
  ["3 work stays with a locked account", OO, "const signsIn = (u: User) => !!u.has_password && !u.locked;", "const signsIn = (u: User) => !!u.has_password;", O, "GEN-14 AC-16"],
  ["4 work passed to a locked account waits for it", OO, "u.id === pass.to_id && (signsIn(u) || !able.some(signsIn))", "u.id === pass.to_id", O, "GEN-14 AC-16"],
  ["5 whoever left still has the work", OO, "!!u && mayWrite(u) && (named", "!!u && (named", O, "GEN-14 work is given"],
  ["6 harm to a patient waits behind what is late", HO, "a.first - b.first || ", "", O, "GEN-06 harm to a patient"],
  ["7 the late is not first on Home", HO, "Number(b.urgent) - Number(a.urgent) || (a.due ?? \"9999\").localeCompare(b.due ?? \"9999\") || ", "", H, "GEN-06 NV-05 Home leaves out"],
  ["8 work passed on does not move", OO, "owner: given || able[0] || null", "owner: able[0] || null", O, "GEN-15 AT-01"],
  ["9 whoever already said it is not theirs is asked first again", NM, "Number(said.has(a.id)) - Number(said.has(b.id))", "0", O, "GEN-15 AT-01"],
  ["10 passing work on leaves no trace", NM, "    audit(db, actorOf(user), {", "    if (words === \"-\") audit(db, actorOf(user), {", O, "GEN-15 AT-01"],
  ["11 work given back is on nobody's list", TD, "  for (const p of passedTo(db, user.id)) {", "  for (const p of passedTo(db, -1)) {", O, "GEN-15 a person's own work"],
  ["12 work given back stays with someone who can no longer act", TD, "      if (!to || !desk.takes(i.sender, to.id, user)) return i;", "      if (!to) return i;", O, "GEN-15 DC-32"],
  ["13 harm passed on leaves the first person's list", TD, "    if (i.first === 0 && desk.passedBy(i.key, user.id)) return", "    if (false) return", O, "GEN-15 harm to a patient"],
  ["14 work is passed to someone who may not do it", NM, "if (person && !p.people.some((u) => u.id === person.id)) throw", "if (false) throw", O, "GEN-15 AC-07"],
  ["15 work is given back for no reason", NM, "if (words.length < SHORTEST && !person) throw", "if (false) throw", O, "GEN-15 AC-07"],
  ["16 the database lets what was said be changed", PS, "CREATE TRIGGER work_passes_no_change BEFORE UPDATE ON work_passes\nBEGIN SELECT RAISE(ABORT, 'Who passed work on, and why, is never changed.'); END;\n", "", O, "GEN-15 ST-03"],
  ["17 the database lets what was said be deleted", PS, "\nCREATE TRIGGER work_passes_no_delete BEFORE DELETE ON work_passes\nBEGIN SELECT RAISE(ABORT, 'Who passed work on, and why, is never deleted.'); END;", "", O, "GEN-15 ST-03"],
  ["18 a report of someone else is shown as one's own", HO, "r.opened_by === user.id && !became.has(r.id) && keep(r.closed_on)", "!became.has(r.id) && keep(r.closed_on)", H, "GEN-06 a person reads what became"],
  ["19 what ended long ago stays on Home", HO, "ended === null || ended >= addDays(today, -MONTH)", "true", H, "GEN-06 a person reads what became"],
  ["20 everyone reads where each document stands", HO, "  if (!can(user, \"manageDocuments\")) return [];\n", "", H, "GEN-06 DC-32"],
  ["21 Administration is in everyone's bar", SC, "    ...(run ? [{ id: \"administration\"", "    ...(true ? [{ id: \"administration\"", H, "GEN-16 AC-07"],
  ["22 a screen that left the bar is reached from nowhere", SC, ", ...has(\"/staff-link\")", "", H, "GEN-16 NV-01 AC-07"],
  ["23 the bar marks the first place that fits, not the nearest", PL, "sort((a, b) => b.n - a.n)", "sort((a, b) => a.n - b.n)", H, "GEN-16 AC-07"],
  ["24 Quality reads its records in Arabic", "src/lib/users.ts", "!has(user, \"system_admin\", \"document_controller\", \"quality_approver\", \"inspector\", ...PV_ROLES)", "!has(user, \"system_admin\", \"inspector\", ...PV_ROLES)", A, "GEN-16"],
  ["25 the choice of English is not kept to", LA, "=== \"en\" ? \"en\" : \"ar\"", "=== \"en\" ? \"ar\" : \"ar\"", A, "GEN-16"],
  ["26 any word is kept as a language", LC, "form.get(\"lang\") === \"en\" ? \"en\" : \"ar\"", "String(form.get(\"lang\"))", A, "GEN-16 the choice is kept"],
  ["27 an employee is offered what only Quality opens", HO, "quality: isQuality(user)", "quality: works", H, "GEN-06 RP-01 AC-07 there is one door"],
  ["28 one piece of work is before two people somewhere in AEGIS", TD, "    if (!owner || owner.id === user.id ||", "    if (!owner || owner.id === user.id || i.key.startsWith(\"feedback:\") ||", E, "GEN-14"],
  ["29 an update moves work to another person and nobody is told", "src/lib/rehearsal.ts", "if (was[key].mine !== now[key].mine) say(", "if (false) say(", "tests/night.test.ts", "BR-08 GEN-14"],
  ["30 an update leaves work before nobody", "src/lib/rehearsal.ts", "filter((key) => !still.has(key))", "filter(() => false)", "tests/night.test.ts", "BR-08 GEN-14"],
  ["31 a part in the browser needs the host's own code", AR, "import { cairoDay, showDate, showTime } from \"./time.ts\";", "import { cairoDay, showDate, showTime } from \"./time.ts\";\nimport \"./users.ts\";", H, "GEN-01 what runs in the browser"],
  ["32 someone who cannot sign in is offered the work", NM, "others.filter((u) => signsIn(u) || ![user, ...others].some(signsIn))", "others", O, "GEN-15 AC-16"],
  ["33 work given back waits with someone who cannot sign in", OO, "return !!one && (signsIn(one) || ![holder, ...able].some(signsIn));", "return !!one;", O, "GEN-15 AC-16"],
  ["34 harm passed on twice leaves the first person's list", TD, "desk.passedBy(i.key, user.id)", "pass?.by_id === user.id", O, "GEN-15 harm to a patient"],
  ["35 the people with no line manager stand before every Quality Approver", TD, "alone, { hands: {", "alone, { sender: {", "tests/access-review.test.ts", "GEN-14 AC-14"],
  ["36 the Inspector's own work is not on their Home", "app/(app)/page.tsx", "{first ? <First", "{first && !reads ? <First", "tests/screens.test.ts", "CM-02 GEN-06 GEN-15"],
  ["37 an employee is asked to choose from names for work of their own", "app/(app)/not-mine/page.tsx", ") : way === \"own\" ? (", ") : way === \"own\" && !people.length ? (", "tests/screens.test.ts", "CM-02 GEN-06 GEN-15"],
  ["38 what a person reported is said to be with its owner while another has it", HO, "who: with_(r.number) ?? r.owner", "who: r.owner", O, "GEN-06 GEN-14"],
  ["39 a line is half in Arabic and half in English", AR, "${step ? `: ${step}` : \"\"}", ": ${step ?? inside(b)}", A, "GEN-16"],
  ["40 a note stands on the wrong side of its line in Arabic", "app/globals.css", "  padding-inline: 14px 0;\n  margin: 14px 0;", "  padding-inline: 0;\n  padding-left: 14px;\n  margin: 14px 0;", A, "GEN-16 what stands at the start"],
  ["41 who has the work and its day are one run of words", "app/(app)/page.tsx", "words.today) ? \" · \" : null}", "words.today) ? \" \" : null}", A, "GEN-16 GEN-14 who has"],
  ["42 a reason written in Arabic is mixed with the English around it", "src/ui/told.tsx", "if (at < 0) return said;", "if (at < 99999) return said;", "tests/screens.test.ts", "CM-02 GEN-06 GEN-15"],
];
// node scripts/breaks/new-home.mjs 7,28 runs only those, to finish a run that was cut.
const only = (process.argv[2] ?? "").split(",").filter(Boolean);
let bad = 0;
for (const [name, file, from, to, test, filter] of B.filter(([n]) => !only.length || only.includes(n.split(" ")[0]))) {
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
