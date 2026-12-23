import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// The short path of an audit (AU-14, AU-15): each part is broken on purpose, its test is run, the file is restored, and the
// test must FAIL.
const AP = "src/lib/audit-path.ts", AR = "src/lib/audit-record.ts", AW = "src/lib/audit-work.ts", CA = "src/lib/capa.ts", QR = "src/lib/quality-record.ts", SS = "src/lib/store/small-path-schema.ts", TD = "src/lib/todo.ts", T = "tests/audit-path.test.ts";
const B = [
  ["1 the notice goes though its auditor never said that they are independent", AP, "if (me && !input.independent) throw", "if (false) throw", T, "AU-14 the auditor says"],
  ["2 the notice asks for no papers", AP, "const papers = lines(input.papers, \"the records asked for\", 5, 3000);", "const papers = input.papers;", T, "AU-14 the auditor says"],
  ["3 the head of the area is not given the notice", AP, "    give(db, user, id, \"notice\", head, now);\n", "", T, "AU-14 the auditor says"],
  ["4 a third party is told nobody knows how", AP, "const outside = line.audit.area_kind === \"third\" || !head.length;", "const outside = !head.length;", T, "AU-14 somebody without"],
  ["5 the QPPV is not told of an audit of pharmacovigilance", AP, "if (pv.length && !line.step(\"qppv_told\")) {", "if (false) {", T, "AU-14 for pharmacovigilance the QPPV is told"],
  ["6 whoever was told of the audit reads what it finds", AR, "g.user_id === user.id && g.what !== \"notice\"", "g.user_id === user.id", T, "AU-14 for pharmacovigilance the QPPV is told"],
  ["7 the papers asked for forget the last audit", AP, "    last ? `What was done about the findings of ${last.number}` : \"\",\n", "", T, "AU-14 the list of papers"],
  ["8 half of a refused day is kept", AP, "  return tx(db, () => {\n    if (begins)", "  return ((_d, f) => f())(db, () => {\n    if (begins)", T, "AU-14 the opening"],
  ["9 a day is written after the closing meeting", AP, "if (line.step(\"closing\")) throw", "if (false) throw", T, "AU-14 the opening"],
  ["10 a day with nothing in it is written", AP, "if (!begins && !input.findings.length && !input.ended) throw", "if (false) throw", T, "AU-14 an audit of two days"],
  ["11 half of a refused report is kept", AP, "  tx(db, () => {\n    if (input.sampled", "  ((_d, f) => f())(db, () => {\n    if (input.sampled", T, "AU-14 the report is written"],
  ["12 the approval gives the report to nobody", AP, "    give(db, user, id, \"report\", to, now);\n", "", T, "AU-14 the head of the area"],
  ["13 the management responsible is forgotten", AP, "...(active(management) && !ceo.some((c) => c.id === management.id) ? [", "...(false ? [", T, "AU-14 the head of the area"],
  ["14 somebody of the office is taken for the Chief Executive Officer", "src/lib/heads.ts", "CEO.has(user.job_title.trim().toLowerCase())", "user.job_title.toLowerCase().includes(\"chief executive officer\")", T, "AU-14 the head of the area"],
  ["15 who was given the report cannot open it", QR, "      OR EXISTS (SELECT 1 FROM au_given g WHERE g.record_id = r.id AND g.user_id = ?)\n", "      OR ? = 0\n", T, "AU-14 the head of the area"],
  ["16 who was given it is deleted", SS, "CREATE TRIGGER au_given_no_delete BEFORE DELETE ON au_given BEGIN SELECT RAISE(ABORT, 'Who was given the papers of an audit is never deleted.'); END;\n", "", T, "AU-14 the head of the area"],
  ["17 the hour it was opened is changed", SS, "WHEN OLD.opened_at IS NOT NULL OR NEW.opened_at IS NULL OR", "WHEN NEW.opened_at IS NULL OR", T, "AU-14 it is written when"],
  ["18 a paper not opened yet is not in the list of its reader", TD, "for (const what of new Set(r.given.filter((g) => g.user_id === user.id && !g.opened_at)", "for (const what of new Set(r.given.filter(() => false)", T, "AU-14 it is written when"],
  ["19 the Chief Executive Officer is said to have it with no account", AR, "if (step(\"sent\") && (byHand || ceoLeft(line))) add(", "if (false) add(", T, "AU-14 whoever has no account"],
  ["20 the database gives the report before its approval", SS, "OR (NEW.what <> 'notice' AND NOT EXISTS (", "OR (0 AND NOT EXISTS (", T, "AU-14 for pharmacovigilance the QPPV has the report"],
  ["21 a finding is answered with nothing done", AP, "if (f.grade !== \"recommendation\" && !capaReady(f) && !input.offers.length) throw", "if (false) throw", T, "AU-15 the head of the area"],
  ["22 an action is due in the past", AP, "if (!isDay(o.dueOn) || o.dueOn < today) throw", "if (!isDay(o.dueOn)) throw", T, "AU-15 the head of the area"],
  ["23 Quality is asked for a CAPA that the answer opens", AR, "    if (toAccept(f)) {", "    if (false) {", T, "AU-15 the head of the area"],
  ["24 whoever answered accepts it", AP, "if (!mayCheck(db, user, line, f)) throw", "if (false) throw", T, "AU-15 the auditor accepts"],
  ["25 whoever wrote the answer may approve its plan", CA, "    addHand(db, id, answer.by.id, \"plan\", at);\n", "", T, "AU-15 the auditor accepts"],
  ["26 the actions of the answer are lost", CA, "answer.actions.forEach((a, n) => db.prepare(", "[].forEach((a, n) => db.prepare(", T, "AU-15 the auditor accepts"],
  ["27 an accepted answer is written again", AW, "if (f.accepted) throw", "if (false) throw", T, "AU-15 the auditor accepts"],
  ["28 it is sent back with no reason", AP, "const why = lines(reason, \"what is missing in it\", 5, 2000);", "const why = reason || \"Missing\";", T, "AU-15 it is sent back"],
  ["29 an answer that was sent back is still taken as answered", AP, "    db.prepare(\"UPDATE au_findings SET answered_at = NULL, answered_by = NULL WHERE id = ?\").run(f.id);\n", "", T, "AU-15 it is sent back"],
  ["30 the database takes the acceptance of who wrote it", SS, "OR f.answered_by = NEW.by_id OR a.auditee_id IS NEW.by_id))", "))", T, "AU-15 the store itself"],
  ["31 the database accepts an answer that says nothing of what is done", SS, "  OR (NEW.accepted = 1 AND NOT EXISTS (SELECT 1 FROM au_offers o WHERE o.finding_id = NEW.finding_id))\n", "", T, "AU-15 the store itself"],
  ["32 what was offered is changed afterwards", SS, "${kept(\"au_offers\", \"What was offered for a finding\")}\n", "", T, "AU-15 the store itself"],
  ["33 the QPPV is given the plans before the last answer is accepted", AP, "after.standing.every((x) => x.grade === \"recommendation\" || capaReady(x))", "true", T, "AU-15 for pharmacovigilance"],
  ["34 an audit is ended while a CAPA is open", AP, "if (!mayEnd(db, user, line)) throw", "if (false) throw", T, "AU-09 when only"],
  ["35 half of a refused end is kept", AP, "  tx(db, () => {\n    for (const f of line.standing", "  ((_d, f) => f())(db, () => {\n    for (const f of line.standing", T, "AU-09 when only"],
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
