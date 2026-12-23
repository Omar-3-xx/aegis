import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// One page for each record, and the small path of what is small (DV-14, RL-13, CC-11, QR-01): each part is broken on purpose,
// its test is run, the file is restored, and the test must FAIL.
const SP = "src/lib/small-path.ts", SS = "src/lib/store/small-path-schema.ts", DV = "src/lib/deviation.ts", NC = "src/lib/nonconformance.ts", NW = "src/lib/nonconformance-work.ts", RK = "src/lib/record-knows.ts", RS = "src/lib/record-summary.ts", TD = "src/lib/todo.ts", RP = "src/ui/record-page.tsx", T = "tests/small-path.test.ts", G = "tests/record-page.test.ts";
const B = [
  ["1 a major deviation is written on the short form", SP, "if (!isSmall(line)) throw new AegisError(\"Only a minor deviation is written on one form.", "if (false) throw new AegisError(\"Only a minor deviation is written on one form.", T, "DV-14 a major"],
  ["2 a major deviation is closed in one act", SP, "if (!isSmall(line)) throw new AegisError(\"Only a minor deviation is decided and closed at once.\");", "", T, "DV-14 a major"],
  ["3 somebody outside Quality checks their own report", SP, "input.checked && isQuality(user) && stepOpen", "input.checked && stepOpen", T, "DV-14 when a person of Quality"],
  ["4 the check is written though nobody said that they checked", SP, "input.checked && isQuality(user) && stepOpen", "isQuality(user) && stepOpen", T, "DV-14 when a person of Quality"],
  ["5 half of a refused decision is kept", SP, "  return tx(db, () => {\n    if (earlier.length) answerRepeat", "  return ((_d, f) => f())(db, () => {\n    if (earlier.length) answerRepeat", T, "DV-14 whoever checked"],
  ["6 it is closed with no reason why no CAPA is needed", SP, "const why = lines(input.reason, outcome === \"none\" ?", "const why = input.reason || \"No reason given\"; void lines(\"any words\", outcome === \"none\" ?", T, "DV-14 one decision"],
  ["7 it goes back with no question", SP, "const why = requireReason(question);", "const why = question || \"No question\";", T, "DV-14 it goes back"],
  ["8 what was sent stays sent when it goes back", SP, "for (const e of [line.step(\"checked\"), line.step(\"report\")]) if (e) db", "for (const e of [line.step(\"checked\")]) if (e) db", T, "DV-14 it goes back"],
  ["9 a repeat is closed and nobody is asked", SP, "if (earlier.length && input.same !== \"yes\" && input.same !== \"no\") throw", "if (false) throw", T, "DV-14 AEGIS counts"],
  ["10 a repeat of the same cause stays minor", SP, "if (same && line.class?.class === \"minor\") {", "if (false) {", T, "DV-14 AEGIS counts"],
  ["11 another cause is said with no reason", SP, "const why = lines(reason, same ? \"what is the same in them\" : \"how the cause differs\", 5, 2000);", "const why = reason || \"No reason\";", T, "DV-14 AEGIS counts"],
  ["12 AEGIS does not look for earlier ones", DV, "repeats: dev.planned ? [] : repeatsOf(db, { ...r, dev })", "repeats: []", T, "DV-14 AEGIS counts"],
  ["13 the database takes the answer of anybody", SS, "WHEN NOT ${approver(\"NEW.by_id\")} OR NEW.by_id", "WHEN NEW.by_id", T, "DV-14 AEGIS counts"],
  ["14 the answer about a repeat is changed afterwards", SS, "${kept(\"dv_repeats\", \"Whether a deviation repeats an earlier one\")}\n", "", T, "DV-14 AEGIS counts"],
  ["15 a falsified product is decided in one act", SP, "if (!isSmallStock(line)) throw", "if (false) throw", T, "RL-13 what may be falsified"],
  ["16 half of a refused decision is kept", SP, "  tx(db, () => {\n    nc.assessReport(", "  ((_d, f) => f())(db, () => {\n    nc.assessReport(", T, "RL-13 one decision"],
  ["17 a count that is no whole number is taken", NW, "if (!/^\\d{1,9}$/.test(v)) throw", "if (false) throw", T, "RL-13 equal quantities"],
  ["18 a difference closes in silence", NC, "line.stock.every((l) => l.carried === l.quantity)", "line.stock.every((l) => l.carried !== null)", T, "RL-13 a difference"],
  ["19 the difference is not said", NC, "`Reconcile the quantities${differs(line)}`", "\"Reconcile the quantities\"", T, "RL-13 a difference"],
  ["20 a count is changed afterwards", SS, "${kept(\"nc_carried\", \"A quantity that was carried out\")}\n", "", T, "RL-13 a difference"],
  ["21 a request whose class is refused is screened all the same", SP, "  tx(db, () => {\n    if (r.state === \"screen\")", "  ((_d, f) => f())(db, () => {\n    if (r.state === \"screen\")", T, "CC-11 that it is"],
  ["22 a person reads that a record they may not open exists", RK, "AND (${tests.join(\" OR \")}) AND ${seen.sql}", "AND (${tests.join(\" OR \")}) AND (1 = 1 OR ${seen.sql})", T, "QR-01 other records"],
  ["23 the notice to the Authority leaves out the batches", RS, "      [\"Medicines and batches\", batches.map(", "      [\"\", \"\"], [\"Medicines and batches\", batches.slice(9).map(", T, "QR-01 the notice"],
  ["24 the summary leaves out how long it took", RS, "line.step(\"no_capa\")?.detail ?? \"None\") : capas],\n      took,\n    ]);\n  }\n  if (\"complaint\" in line) {", "line.step(\"no_capa\")?.detail ?? \"None\") : capas],\n    ]);\n  }\n  if (\"complaint\" in line) {", T, "QR-01 whoever closes"],
  ["25 the approver hears of the Authority's last day only when it has passed", TD, "due <= addDays(today, 1) && can(user, \"approveQuality\")", "due < today && can(user, \"approveQuality\")", T, "QR-01 a Quality Approver"],
  ["26 everybody is told of the Authority's last day", TD, "due <= addDays(today, 1) && can(user, \"approveQuality\")", "due <= addDays(today, 1)", T, "QR-01 a Quality Approver"],
  ["30 somebody reads the cause of a record they may not open", RK, "const r = named ? seenRecord(db, user, named.kind, named.id) : null;", "const r = named;", T, "QR-01 the plan of a CAPA"],
  ["31 whoever is audited reads the findings before the closing meeting", RP, "{untold ? <p className=\"muted\">{untold}</p> : <ol", "{false ? <p className=\"muted\">{untold}</p> : <ol", G, "QR-01 AU-11 whoever is audited"],
  ["27 the page asks somebody for what waits for another", RP, "duties.filter((d) => !d.done && mine(d)", "duties.filter((d) => !d.done && (true || mine(d))", G, "QR-01 DV-14 the lead"],
  ["28 the part of the turn stands on the page twice", RP, "{kept.map((p) => (", "{parts.map((p) => (", G, "QR-01 DV-14 the lead"],
  ["29 every part of the page stands open", RP, "className=\"panel part\" open={p.id === shown}", "className=\"panel part\" open", G, "QR-01 a link"],
  ["32 an approver is told that it is their turn before the investigation is finished", "app/(app)/navigator/nonconformance/[number]/page.tsx", "isMine(user, r, x) && canNow(r, x)", "isMine(user, r, x)", G, "QR-01 RL-13 nobody is told"],
  ["33 the page names the decision while the investigation is what waits", NC, "left.filter((x) => canNow(line, x)).sort(", "left.sort(", G, "QR-01 RL-13 nobody is told"],
  ["34 To Do asks for a decision that cannot be taken yet", TD, "skip: (d, due, r) => !canNow(r, d) && (!due || due > addDays(today, 1)),", "", G, "QR-01 RL-13 nobody is told"],
  ["35 the last day of the decision passes with nobody told", TD, "skip: (d, due, r) => !canNow(r, d) && (!due || due > addDays(today, 1)),", "skip: (d, _due, r) => !canNow(r, d),", G, "QR-01 RL-13 nobody is told"],
  ["36 whoever is asked does not read what it is about", RP, "{untold ? null : <WhatItIs r={r} />}", "", G, "QR-01 CP-10 a complaint asks"],
  ["37 the end of a long story cannot be reached from its start", RP, "{cut === all ? null : <p", "{true ? null : <p", G, "QR-01 a long story"],
];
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
