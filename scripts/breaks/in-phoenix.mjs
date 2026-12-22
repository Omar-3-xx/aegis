import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// Messages inside Phoenix (MS-01 to MS-05), the way from Phoenix to a password (AC-17), who is told of staff changes (SL-07),
// and late training (TR-04, TR-09, TR-25): each part is broken on purpose, its test is run, the file is restored, and the
// test must FAIL.
const ME = "src/lib/messages.ts", PE = "src/lib/phoenix-entry.ts", LT = "src/lib/late-training.ts", SN = "src/lib/staff-notices.ts", MS = "src/lib/store/message-schema.ts", PH = "src/server/phoenix.ts";
const M = "tests/messages.test.ts", F = "tests/from-phoenix.test.ts", T = "tests/training.test.ts", S = "tests/staff-link.test.ts", A = "tests/arabic.test.ts";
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
  ["10 a role given after the ticket is not asked about again", PE, "user.status === \"active\" && !whyNotFromPhoenix(user, goesTo(db)) ? { user, entry }", "user.status === \"active\" ? { user, entry }", F, "AC-17 AC-04 whoever approves"],
  ["11 a locked account is opened from Phoenix", ME, "return user.locked ? \"Your account is locked", "return false ? \"Your account is locked", F, "AC-17 MS-04 not someone"],
  ["12 someone AEGIS is not open to comes in", ME, "if (!reaches(user, to)) return \"AEGIS is not open", "if (false) return \"AEGIS is not open", F, "AC-17 MS-04 not someone"],
  ["13 whoever left comes in", ME, "if (user.status !== \"active\") return false;", "", F, "AC-17 MS-04 not someone"],
  ["14 an older session goes on after a new password", PE, "    db.prepare(\"DELETE FROM sessions WHERE user_id = ?\").run(user.id);\n", "", F, "AC-17 a forgotten password"],
  ["15 a code still waiting is a second way in", PE, "    db.prepare(\"DELETE FROM setup_codes WHERE user_id = ?\").run(user.id);\n", "", F, "AC-17 a forgotten password"],
  ["16 the line manager is not told of a password", PE, "    if (told) notice(db, told.id, subject, body, at);\n    else", "    if (!told)", F, "AC-17 the person and their line manager"],
  ["17 with no line manager nobody is told", PE, "    else alertAdmins(db, subject,", "    else if (first && !first) alertAdmins(db, subject,", F, "AC-17 with no line manager here"],
  ["18 an unsigned ticket fills the audit trail", PE, "if (entity === \"user\" || !db.prepare(", "if (true || !db.prepare(", F, "AC-17 only a ticket Phoenix signed"],
  ["19 the ticket itself is kept", PE, "sha256(t.jti), user.id, sha256(pass)", "t.jti, user.id, sha256(pass)", F, "AC-17 AC-03 an employee who confirmed"],
  ["20 the pass can be read by a script", "src/server/context.ts", "{ ...cookieBase(), path: PHOENIX_PATH, maxAge: PASS_MINUTES * 60 }", "{ ...cookieBase(), httpOnly: false, path: PHOENIX_PATH, maxAge: PASS_MINUTES * 60 }", F, "AC-17 the ticket is spent by the page"],
  ["21 the page of the password opens with no pass", "app/set-up/phoenix/password/page.tsx", "  if (!holder) redirect(PHOENIX_PATH);", "  if (!pass) redirect(PHOENIX_PATH);", F, "AC-17 with no pass"],
  ["22 sign-in sends people to an address that is not safe", PH, "return url.protocol === \"https:\" || url.hostname === \"localhost\" ? url.href : null;", "return url.href;", F, "AC-17 sign-in sends"],
  // The messages
  ["23 whoever asks reads the messages", PH, "&& timingSafeEqual(digest(given), digest(own))", "", M, "MS-01 AC-06 only Phoenix reads"],
  ["24 a short token is enough", PH, "own.length >= 32 && ", "", M, "MS-01 AC-06 only Phoenix reads"],
  ["25 the same thing is told every morning", ME, "    if (!now_.some(fresh) && !soon.length && !newsNow.length && !others.length) continue;\n", "", M, "MS-02 a person is told once"],
  ["26 what is due in three days is not told again", ME, "const soon = now_.filter((i) => i.due && ", "const soon = now_.filter((i) => false && i.due && ", M, "MS-02 a person is told once"],
  ["27 a message comes at night", ME, "if (minutes >= MORNING && minutes < EVENING && isWorkingDay(today)", "if (isWorkingDay(today)", M, "MS-02 GEN-13 nothing is told"],
  ["28 a message comes on a holiday", ME, "minutes < EVENING && isWorkingDay(today)", "minutes < EVENING", M, "MS-02 GEN-13 nothing is told"],
  ["29 late work of another is told to nobody who can give it away", ME, "      if (other) late.set(", "      if (false) late.set(", M, "MS-02 GEN-14 work that is late"],
  ["30 old news is told as new", ME, " && cairoDay(i.since) >= addDays(today, -NEWS_DAYS)", "", M, "MS-02 what AEGIS told a person"],
  ["31 harm to a patient waits for the morning", ME, "if (moved || (minutes >= MORNING && link.looked_on !== today)) done.now", "if (minutes >= MORNING && link.looked_on !== today) done.now", M, "MS-03 harm to a patient"],
  ["32 harm is told again every minute", ME, "&& !wasTold(db, u.id, x.i.key, \"now\")", "", M, "MS-03 harm to a patient"],
  ["33 the morning says again what was told at once", ME, "for (const step of [\"now\", \"new\", \"soon\"] as const)", "for (const step of [\"now\"] as const)", M, "MS-03 harm to a patient"],
  ["34 a recall waits for the morning", ME, "i.first === 1 ? \"recall\"", "i.first === 9 ? \"recall\"", M, "MS-03 a recall is told at once"],
  ["35 the last day at the Authority passes in silence", ME, "morning && toAuthority(i, today) ? \"authority\"", "false && toAuthority(i, today) ? \"authority\"", M, "MS-03 the last day"],
  ["36 people are told before anybody chose them", ME, "  if (!goesTo(db).length) return done;\n", "", M, "MS-04 nobody is told"],
  ["37 anyone chooses whom the messages go to", ME, "  assertCan(admin, \"runOperations\");\n", "", M, "MS-04 nobody is told"],
  ["38 the choice leaves no trace", ME, "    audit(db, actorOf(admin), { action: \"Messages in Phoenix\"", "    if (!before) audit(db, actorOf(admin), { action: \"Messages in Phoenix\"", M, "MS-04 nobody is told"],
  ["39 whoever left is still told", ME, "    if (!u || (m.kind", "    if ((m.kind", M, "MS-04 a person who left"],
  ["40 nobody hears that Phoenix stopped reading", ME, "    tellQuiet(db, now);\n", "", M, "MS-05"],
  ["41 a message opens for someone else", ME, "if (!m || m.user_id !== user.id) return null;", "if (!m) return null;", M, "MS-01 a message leads to"],
  ["42 what was told can be changed", MS, "WHEN ${columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(\" OR \")} OR ${once.map((c) => `OLD.${c} IS NOT NULL`).join(\" OR \")}", "WHEN ${once.map((c) => `OLD.${c} IS NOT NULL`).join(\" OR \")}", M, "MS-01 a message leads to"],
  ["43 a message may lead outside AEGIS", MS, " CHECK (substr(href, 1, 1) = '/' AND substr(href, 2, 1) NOT IN ('/', '\\\\'))", "", M, "MS-01 a message leads to"],
  ["44 a person signed in is asked to sign in again", "app/m/[id]/route.ts", "  if (new URL(request.url).searchParams.has(\"here\")) redirect(", "  if (request.url) redirect(", M, "MS-01 AC-06 opened from Phoenix"],
  ["45 one look that fails stops the clock", "src/server/message-clock.ts", "      looking = false;\n", "", M, "MS-01 the clock looks once"],
  // Staff changes
  ["46 Pharmacovigilance is not told of a joiner", SN, "  { department: \"QPPV\", office: \"Pharmacovigilance\" },\n", "", S, "SL-07 the heads"],
  ["47 everyone of Human Resources is told, not its head", SN, "return its.filter((u) => !u.manager_hr_id || !ids.has(u.manager_hr_id.toLowerCase()));", "return its;", S, "SL-07 the heads"],
  ["48 the old line manager is not told of a move", SN, "managers: [was.managerHrId, now.managerHrId]", "managers: [now.managerHrId]", S, "SL-07 a mover"],
  ["49 a role kept after a move is told to nobody", SN, "    if (l.toAdmins) for (const a of admins) say(a, l.name, l.toAdmins);\n", "", S, "SL-07 a mover"],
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
  ["59 open training of the old job stays after a move", "src/lib/training.ts", "    for (const t of old) db.prepare(\"UPDATE training SET status = 'superseded' WHERE id = ? AND status = 'open'\").run(t.id);\n", "", T, "TR-04"],
  ["60 a line manager reads their team's news in English", "src/lib/arabic.ts", "  return each.some(Boolean) ? each.map(", "  return !each.length ? each.map(", A, "GEN-16 SL-07"],
  ["61 AEGIS names its news in English to whoever reads Arabic", "src/ui/told.tsx", "item.group === \"notifications\" ? told(lang, item.title)", "false ? null", A, "GEN-16 SL-07"],
  ["62 a passkey is taken for the password of Phoenix", PE, "|| t.by !== \"password\")", "|| !t.by)", F, "AC-17 only a ticket Phoenix signed"],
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
  const failed = /\d+ failed/.test(out);
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
