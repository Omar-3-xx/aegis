import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// Each fix of the training helper is broken on purpose, its test is run, the file is restored, and the test must FAIL.
const TR = "src/lib/training.ts", PL = "src/lib/training-plan.ts";
const T1 = "tests/training.test.ts", T2 = "tests/training-plan.test.ts";
const DAY = "GEN-03 TR-11 a day held", SELF = "TR-11 Quality never records", SESSION = "TR-11 TR-12 no one in Quality";
const B = [
  ["1 a day held is stored as midnight UTC again", TR, "return fromCairo(`${day}T00:00`) ?? fromCairo(`${day}T01:00`)!;", "return `${day}T00:00:00.000Z`;", T1, DAY],
  ["1 completeByQuality stores midnight UTC", TR, ".run(heldOnAt(heldOn), note", ".run(`${heldOn}T00:00:00.000Z`, note", T1, DAY],
  ["1 attachExternal stores midnight UTC", TR, "heldOn, heldOnAt(heldOn), `Held outside", "heldOn, `${heldOn}T00:00:00.000Z`, `Held outside", T1, DAY],
  ["1 recordHeld stores midnight UTC", PL, "const doneAt = heldOnAt(input.heldOn);", "const doneAt = `${input.heldOn}T00:00:00.000Z`;", T2, SESSION],
  ["1 every completion shown as a moment", TR, "return !row.issue_id && row.kind !== \"correction\";", "return false;", T1, DAY],
  ["1 a day read from the UTC text, not the Cairo day", TR, "showDate(cairoDay(row.done_at))", "showDate(row.done_at.slice(0, 10))", T1, DAY],
  ["1 Word copy shows the time", "src/lib/exports.ts", "TRAINING_STATUS[r.status] ?? r.status, showCompleted(r),", "TRAINING_STATUS[r.status] ?? r.status, r.done_at ? showTime(r.done_at) : \"\",", T1, DAY],
  ["1 report shows the time", "src/lib/reports.ts", "\"Replaced by a newer issue\", showCompleted(t)],", "\"Replaced by a newer issue\", t.done_at ? showTime(t.done_at) : \"\"],", T1, DAY],
  ["1 own copy shows the time", "src/lib/backup-copy.ts", "t.due_on, t.status, showCompleted(t), t.statement", "t.due_on, t.status, showTime(t.done_at), t.statement", T1, DAY],
  ["2 completeByQuality of one's own training", TR, "if (row.user_id === quality.id) throw new AegisError(\"This is your own training. ", "if (false) throw new AegisError(\"This is your own training. ", T1, SELF],
  ["2 attachExternal to one's own record", TR, "if (person.id === quality.id) throw", "if (false) throw", T1, SELF],
  ["2 recordHeld of a session one attended", PL, "if (ids.includes(quality.id)) throw", "if (false) throw", T2, SESSION],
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
