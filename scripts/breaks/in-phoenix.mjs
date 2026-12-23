import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// Messages inside Phoenix (MS-01 to MS-05), the way from Phoenix to a password (AC-17), who is told of staff changes (SL-07),
// and late training (TR-04, TR-09, TR-25): each part is broken on purpose, its test is run, the file is restored, and the
// test must FAIL.
const ME = "src/lib/messages.ts", PE = "src/lib/phoenix-entry.ts", LT = "src/lib/late-training.ts", SN = "src/lib/staff-notices.ts", MS = "src/lib/store/message-schema.ts", PH = "src/server/phoenix.ts";
const M = "tests/messages.test.ts", F = "tests/from-phoenix.test.ts", T = "tests/training.test.ts", S = "tests/staff-link.test.ts", A = "tests/arabic.test.ts", U = "src/lib/users.ts", X = "tests/access.test.ts";
const B = [
  // The way from Phoenix to a password
  ["1 a ticket nobody signed is taken", PE, "if (!verify(null, Buffer.from(PREFIX + payload), key, Buffer.from(signature, \"base64url\"))) return null;", "void verify; void signature;", F, "AC-17 only a ticket Phoenix signed"],
  ["2 a ticket signed for something else is taken", PE, "Buffer.from(PREFIX + payload)", "Buffer.from(payload)", F, "AC-17 only a ticket Phoenix signed"],
  ["3 a ticket for another system is taken", PE, "!t || t.aud !== \"aegis\" ||", "!t ||", F, "AC-17 only a ticket Phoenix signed"],
  ["4 an old ticket is taken", PE, " || t.exp + CLOCK_SECONDS < seconds", "", F, "AC-17 only a ticket Phoenix signed"],
  ["5 a ticket good for an hour is taken", PE, "t.exp - t.iat > TICKET_SECONDS || ", "", F, "AC-17 only a ticket Phoenix signed"],
  ["6 a ticket opens the way twice", PE, "if (done.changes !== 1) return false;", "", F, "AC-17 a ticket opens the way once"],
  ["7 a pass that was used still opens the page", PE, "if (!entry || entry.used_at || ", "if (!entry || ", F, "AC-17 a ticket opens the way once"],
  ["8 a pass has no end", PE, " || entry.ends_at < now", "", F, "AC-17 a ticket opens the way once"],
  ["9 whoever approves comes in with no authenticator", ME, "if (has(user, ...PRIVILEGED)) return", "if (false) return", F, "AC-17 AC-04 whoever approves"],
  ["10 whoever AEGIS was closed to after the ticket still comes in", PE, "return user && !whyNotFromPhoenix(db, user, goesTo(db)) ? { user, entry }", "return user ? { user, entry }", F, "AC-17 MS-04 not someone"],
  ["11 a locked account is opened from Phoenix", ME, "return user.locked ? \"Your account is locked", "return false ? \"Your account is locked", F, "AC-17 MS-04 not someone"],
  ["12 someone AEGIS is not open to comes in", ME, "if (!reaches(user, to)) return \"AEGIS is not open", "if (false) return \"AEGIS is not open", F, "AC-17 MS-04 not someone"],
  ["13 whoever left comes in", ME, "if (user.status !== \"active\") return false;", "", F, "AC-17 MS-04 not someone"],
  ["14 an older session goes on after a new password", PE, "    db.prepare(\"DELETE FROM sessions WHERE user_id = ?\").run(user.id);\n", "", F, "AC-17 a forgotten password"],
  ["15 a code still waiting is a second way in", PE, "    db.prepare(\"DELETE FROM setup_codes WHERE user_id = ?\").run(user.id);\n", "", F, "AC-17 a forgotten password"],
  ["16 the line manager is not told of a password", PE, "    if (told) notice(db, told.id, subject, body, at);\n    else", "    if (!told)", F, "AC-17 the person and their line manager"],
  ["17 with no line manager nobody is told", PE, "    else alertAdmins(db, subject,", "    else if (first && !first) alertAdmins(db, subject,", F, "AC-17 with no line manager here"],
  ["18 the same refusal fills the audit trail", PE, "  if (!db.prepare(\"SELECT 1 FROM audit_events", "  if (true || !db.prepare(\"SELECT 1 FROM audit_events", F, "AC-17 only a ticket Phoenix signed"],
  ["19 the ticket itself is kept", PE, "sha256(t.jti), user.id, sha256(pass)", "t.jti, user.id, sha256(pass)", F, "AC-17 AC-03 an employee who confirmed"],
  ["20 the pass can be read by a script", "src/server/context.ts", "{ ...cookieBase(), path: PHOENIX_PATH, maxAge: PASS_MINUTES * 60 }", "{ ...cookieBase(), httpOnly: false, path: PHOENIX_PATH, maxAge: PASS_MINUTES * 60 }", F, "AC-17 the ticket is spent by the page"],
  ["21 the page of the password opens with no pass", "app/set-up/phoenix/password/page.tsx", "  if (!holder) redirect(PHOENIX_PATH);", "  if (!pass) redirect(PHOENIX_PATH);", F, "AC-17 with no pass"],
  ["22 sign-in sends people to an address that is not safe", PH, "return url.protocol === \"https:\" || url.hostname === \"localhost\" ? url.href : null;", "return url.href;", F, "AC-17 sign-in sends"],
  // The messages
  ["23 whoever asks reads the messages", PH, "&& timingSafeEqual(digest(given), digest(own))", "", M, "MS-01 AC-06 only Phoenix reads"],
  ["24 a short token is enough", PH, "own.length >= 32 && ", "", M, "MS-01 AC-06 only Phoenix reads"],
  ["25 the same thing is told every morning", ME, "      if (!fresh.length && !soon.length && !newsNow.length && !others.length) return 0;\n", "      if (!now_.length && !newsNow.length && !others.length) return 0;\n", M, "MS-02 a person is told once"],
  ["26 what is due in three days is not told again", ME, "const soon = now_.filter((i) => i.due && ", "const soon = now_.filter((i) => false && i.due && ", M, "MS-02 a person is told once"],
  ["27 a message comes at night", ME, "if (inTheDay(now) && isWorkingDay(today)", "if (isWorkingDay(today)", M, "MS-02 GEN-13 nothing is told"],
  ["28 a message comes on a holiday", ME, "if (inTheDay(now) && isWorkingDay(today) && ", "if (inTheDay(now) && ", M, "MS-02 GEN-13 nothing is told"],
  ["29 late work of another is told to nobody who can give it away", ME, "      if (other) late.set(", "      if (false) late.set(", M, "MS-02 GEN-14 work that is late"],
  ["30 old news is told as new", ME, " && cairoDay(i.since) >= from)", ")", M, "MS-02 what AEGIS told a person"],
  ["31 harm to a patient waits for the morning", ME, "if (moved || (minutesOf(now) >= MORNING && link.looked_on !== today) || safetyMoved(db, nowIso(now))) done.now", "if (minutesOf(now) >= MORNING && link.looked_on !== today) done.now", M, "MS-03 harm to a patient"],
  ["32 harm is told again every day", ME, " && !wasTold(db, u.id, x.item, x.step)", "", M, "MS-03 harm to a patient"],
  ["33 the morning says again what was told at once", ME, "          told(db, u.id, nameOf(i), \"new\", at);\n", "", M, "MS-03 harm to a patient"],
  ["34 a recall waits for the morning", ME, "if (i.first !== 2 && i.tells", "if (i.first === 0 && i.tells", M, "MS-03 a recall is told at once"],
  ["35 the last day at the Authority passes in silence", ME, "if (i.authority && i.due && ", "if (false && i.due && ", M, "MS-03 the last day"],
  ["36 people are told before anybody chose them", ME, "  if (goesTo(db).length) {\n", "  if (true) {\n", M, "MS-04 nobody is told"],
  ["37 anyone chooses whom the messages go to", ME, "  assertCan(admin, \"runOperations\");\n", "", M, "MS-04 nobody is told"],
  ["38 the choice leaves no trace", ME, "    audit(db, actorOf(admin), { action: \"Messages in Phoenix\"", "    if (!before) audit(db, actorOf(admin), { action: \"Messages in Phoenix\"", M, "MS-04 nobody is told"],
  ["39 whoever left is still told", ME, "  const users = active(db);\n", "  const users = listUsers(db);\n", M, "MS-04 a person who left"],
  ["40 nobody hears that Phoenix stopped reading", ME, "    tellQuiet(db, now);\n", "", M, "MS-05"],
  ["41 a message opens for someone else", ME, "if (!m || m.user_id !== user.id) return null;", "if (!m) return null;", M, "MS-01 a message leads to"],
  ["42 what was told can be changed", MS, "WHEN ${columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(\" OR \")} OR ${once", "WHEN ${once", M, "MS-01 a message leads to"],
  ["43 a message may lead outside AEGIS", MS, " CHECK (substr(href, 1, 1) = '/' AND substr(href, 2, 1) NOT IN ('/', '\\\\'))", "", M, "MS-01 a message leads to"],
  ["44 a person signed in is asked to sign in again", "app/m/[id]/route.ts", "  if (new URL(request.url).searchParams.has(\"here\")) redirect(", "  if (request.url) redirect(", M, "MS-01 AC-06 opened from Phoenix"],
  ["45 one look that fails stops the clock", "src/server/message-clock.ts", "      looking = false;\n", "", M, "MS-01 the clock looks once"],
  // Staff changes
  ["46 Pharmacovigilance is not told of a joiner", SN, "  { department: \"QPPV\", office: \"Pharmacovigilance\" },\n", "", S, "SL-07 the heads"],
  ["47 anyone of Human Resources is told as its head", "src/lib/heads.ts", "return top.length === 1 ? top[0] : leads.length === 1 ? leads[0] : null;", "return working.at(-1) ?? null;", S, "SL-07 the heads"],
  ["48 the old line manager is not told of a move", SN, "managers: [was.managerHrId, now.managerHrId]", "managers: [now.managerHrId]", S, "SL-07 a mover"],
  ["49 a role kept after a move is told to nobody", SN, "    if (l.toAdmins) for (const a of admins) say(a, l.hrId, l.toAdmins);\n", "", S, "SL-07 a mover"],
  ["50 a leaving day is told only once it has come", SN, "return p.leavingDate > today ? [{ kind: \"leaving\", person: p, staying: false }] : [];", "return [];", S, "SL-07 a leaving day"],
  ["51 the copies a leaver holds are not named", SN, "copies: copiesHeldBy(db, user.id).length", "copies: 0", S, "SL-07 a leaving day"],
  ["52 an office with nobody in it is passed over in silence", SN, "  if (unheard.length) for", "  if (false) for", S, "SL-07 when an office"],
  // Late training, a move and a leave
  ["53 the manager is told of the same late training every night", LT, "if (hasManager && !wasTold(db, manager.id, item, \"late\"))", "if (hasManager)", T, "TR-09 overdue training"],
  ["54 Quality is never told of training a week late", LT, "if (quality) say(quality.id, \"week\", r);", "void quality;", T, "TR-09 a week late"],
  ["55 a person moves their own training", LT, "user.id !== person.id && ", "", T, "TR-25 nobody moves"],
  ["56 anyone says that a person is on leave", LT, "if (!person || !mayGiveLeave(by, person)) throw", "if (!person) throw", T, "TR-25 nobody moves"],
  ["57 a leave has no longest day", LT, "  if (backOn > addDays(today, LONGEST_LEAVE)) throw", "  if (false) throw", T, "TR-25 nobody moves"],
  ["58 the first day a training was due is lost", LT, "      db.prepare(\"INSERT INTO training_leaves (training_id, by_id, was_due, back_on, at) VALUES (?, ?, ?, ?, ?)\").run(r.id, by.id, r.due_on, backOn, at);\n", "", T, "TR-25 the line manager says"],
  ["59 open training of the old job stays after a move", "src/lib/training.ts", "    for (const t of old) db.prepare(\"UPDATE training SET status = 'superseded', reason = ? WHERE id = ? AND status = 'open'\").run(`They moved to ${user.job_title}`, t.id);\n", "", T, "TR-04"],
  ["60 a line manager reads their team's news in English", "src/lib/arabic.ts", "  return each.some(Boolean) ? each.map(", "  return !each.length ? each.map(", A, "GEN-16 SL-07"],
  ["61 AEGIS names its news in English to whoever reads Arabic", "src/ui/told.tsx", "item.group === \"notifications\" ? told(lang, item.title)", "false ? null", A, "GEN-16 SL-07"],
  ["62 a passkey is taken for the password of Phoenix", PE, "|| t.by !== \"password\")", "|| !t.by)", F, "AC-17 only a ticket Phoenix signed"],
  ["63 what Phoenix never took counts as told", ME, "\n       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.user_id = s.user_id AND m.made_at = s.at AND m.handed_at IS NULL AND m.opened_at IS NULL)", "", M, "MS-02 what Phoenix never took"],
  ["64 the message of an older morning is given with the new one", ME, "return newest.get(u.id) === m.id && reaches(u, to);", "return reaches(u, to);", M, "MS-02 what Phoenix never took"],
  ["65 what is due inside a long holiday is told after it", ME, "[addDays(today, SOON_DAYS), addWorkingDays(today, 1)].sort()[1]", "addDays(today, SOON_DAYS)", M, "MS-02 GEN-13 what is due inside"],
  ["66 a day that moved is not told again", ME, "const onDay = (i: Pick<TodoItem, \"key\" | \"due\">) => `${i.key}@${i.due ?? \"\"}`;", "const onDay = (i: Pick<TodoItem, \"key\" | \"due\">) => i.key;", M, "MS-02 a person is told once"],
  ["67 a step that protects nobody rings at night", ME, " && i.tells !== \"wait\"", "", M, "MS-03 of a critical complaint"],
  ["68 the statement of the day rings at midnight", ME, " && (morning || i.tells !== \"day\")", "", M, "MS-03 the statement"],
  ["69 the statement is told on its first day only", ME, "(i.tells === \"day\" ? onDay(i) : i.key)", "(i.key)", M, "MS-03 the statement"],
  ["70 a last day that passed is told to nobody", ME, "i.due <= today && morning", "i.due === today && morning", M, "MS-03 a last day that passed"],
  ["71 nobody hears of an urgent message that was not opened", ME, "    if (often) tellUnopened(db, now);\n", "", M, "MS-03 MS-05 an urgent message"],
  ["72 somebody is called for work that is done", ME, "      if (!waits) return;\n", "", M, "MS-03 MS-05 an urgent message"],
  ["73 the administrators are called at night", ME, "  if (!inTheDay(now)) return;\n", "", M, "MS-03 MS-05 an urgent message"],
  ["74 work done while Phoenix was down is told when it is back", ME, "      return stillWaits(db, u, work, now);\n", "      return true;\n", M, "MS-03 what was urgent while"],
  ["75 what was urgent while Phoenix was down is lost after two days", ME, " OR (handed_at IS NULL AND kind <> 'daily')", "", M, "MS-03 what was urgent while"],
  ["76 one list that cannot be read stops everyone's", ME, "      failed.push(u);\n", "      throw error;\n", M, "MS-05 a list that cannot"],
  ["77 nobody hears whose list could not be read", ME, "if (!failed.length || ", "if (failed.length >= 0 || ", M, "MS-05 a list that cannot"],
  ["78 AEGIS does not say when it last looked", ME, "  if (often) db.prepare(\"UPDATE phoenix_link SET looked_at", "  if (false) db.prepare(\"UPDATE phoenix_link SET looked_at", M, "MS-05 AEGIS says when"],
  ["79 a morning that runs again says twice that Phoenix is silent", ME, "if (quiet_on === today || ", "if (", M, "MS-05 the administrators are told once"],
  ["80 news of a silence of a week is lost", ME, "return last >= near ? near : last <= far ? far : last;", "return near;", M, "MS-02 what AEGIS told a person"],
  ["81 whoever took the password hides the news of it by opening it", ME, " OR kind IN ('password', 'team')", "", F, "AC-17 the person and their line manager"],
  ["82 the Inspector and the QA delegate come in from Phoenix", ME, "if (has(user, \"inspector\") || isPv(user) || isDelegate(db, user.id)) return", "if (false) return", F, "AC-17 AC-04 whoever approves"],
  ["83 an older way in stays open after a password", U, "  db.prepare(\"UPDATE phoenix_entries SET used_at = ? WHERE user_id = ? AND used_at IS NULL\").run(at, userId);\n", "", F, "AC-17 a password that was set"],
  ["84 a new approver keeps the password chosen with no authenticator", U, "    if (first) {\n", "    if (false) {\n", X, "AC-04 AC-17 the first role"],
  ["85 anybody locks out a person who has no password yet", U, "  if (!user.has_password) {\n    // Nothing can be guessed", "  if (false) {\n    // Nothing can be guessed", X, "AC-05 an account whose"],
  ["86 a delegate whose role was taken away still decides batches", "src/lib/release-work.ts", "if (isDelegate(db, user.id) && mayDeputise(user)) return { delegate: true };", "if (isDelegate(db, user.id)) return { delegate: true };", "tests/release.test.ts", "RL-06 the QA Manager names"],
  ["87 whoever was signed in on that browser stays signed in", "src/server/auth-actions.ts", "    jar.delete(SESSION_COOKIE);\n", "", F, "AC-17 the ticket is spent by the page"],
  ["88 a head who left makes heads of their team", "src/lib/heads.ts", "const its = users.filter((u) => u.department?.trim()", "const its = users.filter((u) => u.status === \"active\" && u.department?.trim()", S, "SL-07 a head who left"],
  ["89 with two heads one is guessed", "src/lib/heads.ts", ": leads.length === 1 ? leads[0] : null;", ": leads[0] ?? top[0] ?? null;", S, "SL-07 a head who left"],
  ["90 the last day at the Authority rings before nine", ME, "i.due <= today && morning) out", "i.due <= today) out", M, "MS-03 the last day"],
  ["92 Quality is told in Arabic to go back to Phoenix", "src/server/auth-actions.ts", "ar: arabicOf(message) ?? arabicOf(ENDED)!", "ar: arabicOf(ENDED)!", F, "AC-17 the ticket is spent"],
  ["91 what is late is called the nearest day", ME, "day_!.late ? (ar", "false ? (ar", M, "MS-01 it says how many"],
];
// node scripts/breaks/in-phoenix.mjs 7,28 runs only those, to finish a run that was cut.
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
