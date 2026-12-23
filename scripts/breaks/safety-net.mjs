import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// The safety net, GEN-13, BR-07, BR-08, AC-16 and AT-08: each part is broken on purpose, its test is run, the file is
// restored, and the test must FAIL.
const TI = "src/lib/time.ts", HO = "src/lib/holidays.ts", CA = "src/lib/store/calendar-schema.ts", CP = "src/lib/complaint.ts", AR = "src/lib/audit-record.ts", TD = "src/lib/todo.ts", NS = "src/lib/night-state.ts", NC = "src/server/night-clock.ts", NR = "src/lib/night-record.ts", NI = "src/lib/night.ts", SY = "app/(app)/system/page.tsx", NO = "src/lib/notices.ts", SE = "src/lib/seals.ts", SH = "src/lib/store-health.ts", BC = "src/lib/backup-copy.ts", RE = "src/lib/rehearsal.ts", OW = "scripts/open-with.ts", RH = "scripts/rehearse.ts";
const H = "tests/holidays.test.ts", C = "tests/complaint.test.ts", N = "tests/night.test.ts", S = "tests/screens.test.ts";
const B = [
  ["1 a holiday counts as a working day", TI, "weekday !== 5 && weekday !== 6 && !holidays.has(day)", "weekday !== 5 && weekday !== 6", H, "GEN-13"],
  ["2 a holiday written the same day moves a deadline already given", TI, "h.added_on < start &&", "h.added_on <= start &&", H, "GEN-13"],
  ["3 a holiday taken off moves a deadline already given", TI, "(h.removed_on === null || start <= h.removed_on)", "h.removed_on === null", H, "GEN-13"],
  ["4 a deadline at the Authority waits for a holiday", TI, "countDays(day, count, 1, NONE)", "countDays(day, count, 1, holidaysFrom(day))", C, "GEN-13"],
  ["5 a complaint counts the Authority's days over a holiday", CP, "addAuthorityDays(cairoDay(critical.clock), DAYS.authorityCritical)", "addWorkingDays(cairoDay(critical.clock), DAYS.authorityCritical)", C, "GEN-13"],
  ["6 the notice of an audit reads the holidays of the audit's own day", AR, "workingDaysBefore(first, DAYS.notice, opened_on)", "workingDaysBefore(first, DAYS.notice, first)", H, "GEN-13"],
  ["7 anyone writes a holiday", HO, "  assertCan(admin, \"runOperations\");\n  const name", "  const name", H, "GEN-13"],
  ["8 a holiday is written on its own day", HO, "if (input.from <= today) throw", "if (input.from < \"2000\") throw", H, "GEN-13"],
  ["9 a holiday that has come is taken off", HO, "if (row.day <= today) throw", "if (false) throw", H, "GEN-13"],
  ["10 the calendar is not told of a new holiday", HO, "  loadHolidays(db);\n  return length;", "  return length;", H, "GEN-13"],
  ["11 the database lets a holiday be deleted", CA, "CREATE TRIGGER holidays_no_delete BEFORE DELETE ON holidays\nBEGIN SELECT RAISE(ABORT, 'A holiday is taken off with a reason, never deleted.'); END;", "", H, "never deleted|nothing is changed"],
  ["12 the database lets a holiday be moved", CA, "WHEN ${moved(\"day\", \"name\",", "WHEN 0 AND ${moved(\"day\", \"name\",", H, "nothing is changed"],
  ["13 the database takes one written late", CA, "  CHECK (day > added_on),\n", "", H, "nothing is changed"],
  ["14 nobody is asked for the list of the next year", TD, "if (list) add(", "if (false) add(", H, "GEN-13"],
  ["15 the list of the next year is asked for in the summer", HO, "const ASK_FROM = \"12-01\";", "const ASK_FROM = \"06-01\";", H, "GEN-13"],
  ["16 a night that stopped is not started again", NS, "if (state.attempt < MOST_RUNS) return now.minutes >= AGAIN_FROM ? \"again\" : null;", "if (state.attempt < MOST_RUNS) return null;", N, "BR-07"],
  ["17 it is started again at once, in the middle of the night", NS, "now.minutes >= AGAIN_FROM ? \"again\" : null", "\"again\"", N, "BR-07"],
  ["18 it is started a third time", NS, "export const MOST_RUNS = 2;", "export const MOST_RUNS = 3;", N, "BR-07"],
  ["19 the administrators are not told that it stopped twice", NR, "  alertAdmins(db, \"The nightly run did not finish\"", "  if (false) alertAdmins(db, \"The nightly run did not finish\"", N, "BR-07"],
  ["20 they are told of it every quarter of an hour", NC, "writeNight(dataDir, { ...state!, told: true });", "", N, "BR-07"],
  ["21 a finished night runs again after a restart", NS, "if (state.finishedAt) return null;", "", N, "BR-07"],
  ["22 the mark of the release before is not read", NS, "if (!existsSync(oldMark(dataDir))) return null;", "return null;", N, "BR-07"],
  ["23 the mark of the release before is not written", NS, "if (state.finishedAt) writeFileSync(oldMark(dataDir), state.day);", "", N, "BR-07"],
  ["24 a run that hangs is left hanging", NC, "run.kill(\"SIGKILL\");", "undefined;", N, "BR-07"],
  ["25 the run never says that it finished", NI, "writeNight(dataDir, { ...start, step: \"\", failed, finishedAt: at });", "", N, "BR-07"],
  ["26 a step that failed stops the night", NI, "      failed.push(name);\n", "      failed.push(name);\n      break;\n", N, "BR-07"],
  ["27 a file cut short stops the clock", NS, "      return null; // a file cut short", "      throw new Error(\"cut\"); // a file cut short", N, "BR-07"],
  ["28 the System screen hides a failed night", SY, "night && !night.ok ? \"bad\" : undefined", "undefined", S, "BR-07"],
  ["29 a locked account is nobody's work", TD, "  lockedToDo(db, user, add);\n", "", N, "AC-16"],
  ["30 every person is told of a locked account", TD, "if (admin) add({ key: `unlock:", "if (true) add({ key: `unlock:", N, "AC-16"],
  ["31 the line manager is not told", TD, "else if (p.manager_hr_id && p.manager_hr_id.toLowerCase() === user.hr_id.toLowerCase())", "else if (false)", N, "AC-16"],
  ["32 a locked account that was disabled stays on the list", TD, "WHERE u.locked = 1 AND u.status = 'active' AND u.id <> ?", "WHERE u.locked = 1 AND u.id <> ?", N, "AC-16"],
  ["33 only the administrators are told of a changed record", NO, "r.role IN ('system_admin', 'quality_approver')", "r.role IN ('system_admin')", N, "AT-08"],
  ["34 a changed locked record is not told", SE, "alertTamper(db, \"A locked record", "if (false) alertTamper(db, \"A locked record", N, "AT-08"],
  ["35 a changed file is not told", SH, "alertTamper(db, \"A stored file", "if (false) alertTamper(db, \"A stored file", N, "AT-08"],
  ["36 a broken chain is not told", NI, "alertTamper(db, \"The audit trail chain", "if (false) alertTamper(db, \"The audit trail chain", N, "AT-08"],
  ["37 a chain that left the laptop's copy behind is not told", BC, "alertTamper(db, \"The audit chain differs", "if (false) alertTamper(db, \"The audit chain differs", N, "AT-08"],
  ["38 the rehearsal misses a changed row", RE, "else missing += 1;", "else missing += 0;", N, "BR-08"],
  ["39 the rehearsal misses a table that went", RE, "problems.push(`table ${table} is gone, with ${was.rows.length} rows`);", "", N, "BR-08"],
  ["40 the rehearsal misses a due day that moved", RE, "if (was[key].due !== now[key].due) say(", "if (false) say(", N, "BR-08"],
  ["41 the rehearsal misses work that went", RE, "if (!(key in now)) say(", "if (false) say(", N, "BR-08"],
  ["42 the rehearsal does not read the audit chain", OW, "chain: chain.ok ? (head?.hash === hash ? null : `record ${seq} is not the one the backup recorded`) : (chain.problem ?? \"it does not verify\")", "chain: null", N, "BR-08"],
  ["43 a rehearsal that failed passes", RH, "  process.exitCode = 1;", "  process.exitCode = 0;", N, "BR-08"],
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
