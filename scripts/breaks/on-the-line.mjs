import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// Comments on the line itself, DC-40 to DC-42: each part is broken on purpose, its test is run, the file is restored, and
// the test must FAIL.
const NO = "src/lib/review-notes.ts", NS = "src/lib/store/note-schema.ts", LI = "src/lib/lines.ts", PA = "src/lib/pack.ts", DO = "src/lib/documents.ts", T = "tests/notes.test.ts", C = "tests/compare.test.ts", A = "tests/arabic.test.ts";
const B = [
  ["1 someone who is not asked writes a comment", NO, "r.reviewer_id === userId && !r.responded_at", "!r.responded_at", T, "DC-40"],
  ["2 a comment is written on a text that changed meanwhile", NO, "if (!pages || pages.sha256 !== input.text) throw", "if (!pages) throw", T, "DC-40"],
  ["3 another person changes or deletes a comment", NO, "if (!note || note.reviewer_id !== reviewer.id) throw", "if (!note) throw", T, "DC-40"],
  ["4 a comment that was sent is changed", NO, "if (note.sent_at || askedOf(db, note.issue_id, reviewer.id)?.id !== note.review_id) throw", "if (false) throw", T, "DC-40"],
  ["5 the database changes a comment that was sent", NS, "WHEN ${sent(\"OLD.review_id\")} OR NEW.id <> OLD.id\n", "WHEN NEW.id <> OLD.id\n", T, "DC-40"],
  ["6 the database deletes a comment that was sent", NS, "BEFORE DELETE ON review_notes\nWHEN ", "BEFORE DELETE ON review_notes\nWHEN 0 AND ", T, "DC-40"],
  ["7 the database adds a comment to an answer already given", NS, "BEFORE INSERT ON review_notes\nWHEN ${sent(\"NEW.review_id\")}", "BEFORE INSERT ON review_notes\nWHEN 0", T, "DC-40"],
  ["8 a comment passes to another person", NS, "\n    OR NOT EXISTS (SELECT 1 FROM reviews a JOIN reviews b ON b.issue_id = a.issue_id AND b.reviewer_id = a.reviewer_id WHERE a.id = OLD.review_id AND b.id = NEW.review_id)", "", T, "DC-40"],
  ["9 no comments is answered with comments written", DO, "if (outcome === \"no_comments\" && notes) throw", "if (false) throw", T, "DC-40"],
  ["10 a review with nothing written is taken as comments", DO, "text.length < 3 && (text || !notes)) throw", "text.length < 3 && text) throw", T, "DC-40"],
  ["11 the audit trail does not keep the comments", DO, ", ...(notes.length ? { notes: notes.map(asRecord) } : {})", "", T, "DC-40"],
  ["12 a comment stays at the place it had in an older text", NO, "if (now && line) db.prepare(\"UPDATE review_notes SET text_sha256", "if (false) db.prepare(\"UPDATE review_notes SET text_sha256", T, "DC-40"],
  ["13 the comments of an answer that a change ended are lost", NO, "if (before?.kind === \"cancelled\") {", "if (false) {", T, "DC-40"],
  ["14 comments not sent yet are lost when the document returns", NO, "AND responded_at IS NULL AND id <> ?)", "AND responded_at IS NULL AND id <> ? AND 0)", T, "DC-40"],
  ["15 a comment does not follow a line that was moved", LI, "(now.get(was) ?? moved(was) ?? again(was))", "(now.get(was) ?? again(was))", T, "DC-40"],
  ["16 a comment falls off a line whose words changed", LI, "return best < 0 ? whole :", "return best < 0 ? null :", T, "DC-40"],
  ["17 a drag over two lines is on both", LI, "const from = Math.max(at.from, line.from + 1), to = Math.min(at.to, line.to - 1);", "const from = Math.max(at.from, line.from + 1), to = at.to;", T, "DC-40"],
  ["18 anyone answers a comment", NO, "if (!(can(user, \"manageDocuments\") || issue.author_id === user.id)) throw", "if (false) throw", T, "DC-41"],
  ["19 whoever wrote a comment answers it", NO, "if (note.reviewer_id === user.id) throw", "if (false) throw", T, "DC-41"],
  ["20 the database takes the writer's own answer", NS, "BEFORE INSERT ON review_note_answers\nWHEN NEW.answered_by =", "BEFORE INSERT ON review_note_answers\nWHEN 0 AND NEW.answered_by =", T, "DC-41"],
  ["21 the database gives an answer to the writer of the comment", NS, "BEFORE UPDATE ON review_note_answers\nWHEN NEW.answered_by =", "BEFORE UPDATE ON review_note_answers\nWHEN 0 AND NEW.answered_by =", T, "DC-41"],
  ["22 not changed is answered with no reason", NO, "if (kind === \"no_change\" && why.length < 5) throw", "if (false) throw", T, "DC-41"],
  ["23 it goes back with a comment unanswered", PA, "if (unanswered) throw", "if (false) throw", T, "DC-41"],
  ["24 the database sends it back with a comment unanswered", NS, "WHEN OLD.status = 'draft' AND NEW.status = 'in_review' AND EXISTS (", "WHEN 0 AND OLD.status = 'draft' AND NEW.status = 'in_review' AND EXISTS (", T, "DC-41"],
  ["25 the author is shown a comment that was not sent", "src/lib/documents.ts", "if (!r.responded_at) endReview(db, r.id, \"returned\", by, why, at);", "", T, "DC-41"],
  ["26 an answer is changed after it went back", NO, "if (getIssue(db, issueId)?.status !== \"draft\" || isSettled(db, issueId)) return [];", "if (isSettled(db, issueId)) return [];", T, "DC-41"],
  ["27 the database changes an answer after it went back", NS, "WHEN NEW.note_id <> OLD.note_id OR NOT ${answerable(\"OLD.note_id\")}", "WHEN NEW.note_id <> OLD.note_id", T, "DC-41"],
  ["28 the database deletes an answer after it went back", NS, "BEFORE DELETE ON review_note_answers\nWHEN ", "BEFORE DELETE ON review_note_answers\nWHEN 0 AND ", T, "DC-41"],
  ["29 the database answers a comment nobody sent", NS, "BEFORE INSERT ON review_note_answers\nWHEN NOT ${answerable(\"NEW.note_id\")}", "BEFORE INSERT ON review_note_answers\nWHEN 0", T, "DC-41"],
  ["30 a reply is asked for when every comment is answered", PA, "return boxes || !commentsTogether(db, issueId).some((x) => x.notes.length);", "return true;", T, "DC-41"],
  ["31 a comment on the whole of it goes back with no reply", PA, "return boxes || !commentsTogether(db, issueId).some((x) => x.notes.length);", "return !commentsTogether(db, issueId).some((x) => x.notes.length);", T, "DC-41"],
  ["32 the answers are not in the audit trail", PA, ", ...(answered.length ? { answers: answered } : {})", "", T, "DC-41"],
  ["33 comments the Quality Approver settled are asked again", NO, "?.status !== \"draft\" || isSettled(db, issueId)) return [];", "?.status !== \"draft\") return [];", T, "DC-41"],
  ["34 the second reading does not say what the line says now", NO, "now: is ? (lineAt(lines, is.from, is.to)?.text ?? null) : null };", "now: null };", T, "DC-42"],
  ["35 the second reading shows a comment on a line that is gone as if it were there", NO, "out.set(n.id, same ? { from: same.from, to: same.to } : null);", "out.set(n.id, null);", T, "DC-42|DC-40"],
  ["36 a reading is recorded each time the page is loaded", NO, "if (!known) recordPrint(", "recordPrint(", T, "DC-11"],
  ["37 a reading of somebody who is not asked is recorded as a review", NO, "if (!issue || !doc || !askedOf(db, issueId, user.id)) return false;", "if (!issue || !doc) return false;", T, "DC-11"],
  ["38 a comment falls off a line that was written again where it stands", LI, "(now.get(was) ?? moved(was) ?? again(was))", "(now.get(was) ?? moved(was))", T, "DC-40"],
  ["39 a comment goes to another line that moved up into its place", LI, " && !went.some((g) => g !== l && alike(g, c) >= 0.5) ? c : undefined;", " ? c : undefined;", T, "DC-40"],
  ["40 a column put in a table is a change in each of its rows", LI, "return first ? [{ ...r, table: true }] : [];", "return [{ ...r, table: true }];", C, "DC-28"],
  ["41 a word moved to another cell is hidden behind a new column", LI, "if (a.length !== b.length || a.some(", "if (false && a.some(", C, "DC-28"],
  ["42 the rows of a table are compared with their bars", LI, "const sameWords = (a: string, b: string) => a === b || (", "const sameWords = (a: string, b: string) => a === b || (false && ", C, "DC-28"],
  ["43 the count of the changes counts each row of the table", "src/lib/compare.ts", "changed: saidOnce(rows).filter(", "changed: rows.filter(", C, "DC-28"],
  ["44 a changed row of a table is said to be nowhere on the page", LI, "return said === want;", "return false;", T, "DC-42"],
  ["45 a reviewer who reads Arabic is told in English where the document stands", "src/ui/next-step.tsx", "if (lang === \"ar\" && !controller && !mine && ", "if (false && ", A, "GEN-16 DC-40"],
  ["46 the changes are named in English to a reviewer who reads Arabic", "src/ui/changes.tsx", "{say(en, ar)}", "{en}", A, "GEN-16 DC-40"],
  ["47 what changed beside the lines has no Arabic", "src/lib/arabic.ts", "\"It is new: it was not there when you answered.\": ", "\"It is new.\": ", A, "GEN-16 DC-42"],
  ["48 a review that was given back sends Quality to the reviewer's own page", "src/lib/todo.ts", "work.href.replace(/\\/review$/, \"\")", "work.href", "tests/one-owner.test.ts", "GEN-15"],
  ["49 sent to other reviewers, the answers never reach the audit trail", PA, "    if (answers.length) {", "    if (false) {", T, "DC-41"],
  ["50 settled, the answers given never reach the audit trail", "src/lib/review-round.ts", "...(answers.length ? { answers } : {}) }", "}", T, "DC-41"],
  ["51 a document sent for the first time says its comments were answered", PA, "    if (answers.length) {", "    if (true) {", T, "DC-41"],
  ["52 a comment that was sent is written over through another review", NS, "WHEN EXISTS (SELECT 1 FROM review_notes WHERE id = NEW.id)", "WHEN 0", T, "DC-40"],
];
// node scripts/breaks/on-the-line.mjs 7,38 runs only those, to finish a run that was cut.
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
