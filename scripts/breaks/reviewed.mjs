import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// What was reviewed is what is approved, DC-31 to DC-35 and AC-08: each part is broken on purpose, its test is run, the
// file is restored, and the test must FAIL.
const RR = "src/lib/review-round.ts", DO = "src/lib/documents.ts", PA = "src/lib/pack.ts", ED = "src/lib/effect-day.ts", RS = "src/lib/store/review-schema.ts", TD = "src/lib/todo.ts", CO = "src/lib/compare.ts", TR = "src/lib/training.ts", RP = "src/lib/reports.ts", ST = "src/lib/sop-text.ts";
const T = "tests/reviewed.test.ts";
const B = [
  ["1 a change under review leaves the answers standing", RR, "if (open && whatIsReadTogether(db, issueId) !== before) askAgain(", "if (false) askAgain(", T, "DC-31"],
  ["2 a change to a form does not count for its SOP", RR, "reviewedTogether(db, issueId).map((p) => `${p.issue.id}:${whatIsRead(db, p)}`)", "reviewedTogether(db, issueId).slice(0, 1).map((p) => `${p.issue.id}:${whatIsRead(db, p)}`)", T, "DC-31"],
  ["3 a corrected title does not count as a change", RR, "[source, read, item.doc.title, item.issue.change_summary,", "[source, read, \"\", item.issue.change_summary,", T, "DC-31"],
  ["4 a corrected change line does not count as a change", RR, "item.doc.title, item.issue.change_summary, formsListed", "item.doc.title, \"\", formsListed", T, "DC-31"],
  ["5 an answer is taken on a page left open over a change", DO, "if (read !== whatIsReadTogether(db, issue.id)) throw", "if (false) throw", T, "DC-31"],
  ["6 a reviewer answers on an old paper", DO, "  assertPapersSayIt(db, issue.id);\n", "", T, "DC-31"],
  ["7 an approval is recorded on an old paper", RR, "if (!paperSaysIt(db, item)) throw new AegisError(`${item.doc.code} was", "if (false) throw new AegisError(`${item.doc.code} was", T, "DC-31"],
  ["8 an answer with no fingerprint carries an approval", RR, "const before = rows.filter((r) => r.read_sha256 !== whatIsRead(db, item));", "const before = rows.filter((r) => r.read_sha256 && r.read_sha256 !== whatIsRead(db, item));", T, "DC-31"],
  ["9 whoever reviewed it approves it", RR, "if (rows.some((r) => r.reviewer_id === approver.id)) throw", "if (false) throw", T, "DC-31"],
  ["10 the database approves with a review unanswered or by its reviewer", RS, "WHEN NEW.status = 'approved' AND OLD.status = 'in_review' AND (", "WHEN 0 AND NEW.status = 'approved' AND OLD.status = 'in_review' AND (", T, "DC-31"],
  ["11 the documents of a pack are asked one by one", PA, "for (const id of [issueId, ...approved.map((p) => p.issue.id)]) assertCanApprove(", "for (const id of [issueId]) assertCanApprove(", T, "DC-31"],
  ["12 the end of a review is changed", RS, "CREATE TRIGGER review_ends_no_change BEFORE UPDATE ON review_ends\nBEGIN SELECT RAISE(ABORT, 'The end of a review is never changed.'); END;\n", "", T, "DC-31"],
  ["13 the end of a review is deleted", RS, "CREATE TRIGGER review_ends_no_delete BEFORE DELETE ON review_ends\nBEGIN SELECT RAISE(ABORT, 'The end of a review is never deleted.'); END;\n", "", T, "DC-31"],
  ["14 an answer is passed over as if it was never given", RS, "WHEN (NEW.kind = 'cancelled') <> (", "WHEN 0 AND (NEW.kind = 'cancelled') <> (", T, "DC-31"],
  ["15 a review that ended takes an answer", RS, "WHEN EXISTS (SELECT 1 FROM review_ends e WHERE e.review_id = OLD.id)", "WHEN 0", T, "DC-31|DC-32"],
  ["16 the reviewer is not shown the title that changed", CO, "...(title && title !== doc.title ?", "...(false ?", T, "DC-31"],
  ["17 the reviewer is shown a form that did not change", CO, "if (also.length) out.push({ doc: p.doc, rows: [], also, why: null });", "out.push({ doc: p.doc, rows: [], also, why: null });", T, "DC-31"],
  ["18 someone with no password is asked to review", RR, "if (!person.has_password) return", "if (false) return", T, "DC-32"],
  ["19 the only approver is asked to review", RR, "if (approvers.length === 1 && approvers[0].id === person.id) return", "if (false) return", T, "DC-32"],
  ["20 the author is asked to review", RR, "if (wrote) return `wrote", "if (false) return `wrote", T, "DC-32"],
  ["21 a reviewer who still has time is replaced", RR, "return r.due_on < today ? `${p.name} has not answered by", "return r.due_on <= \"9999\" ? `${p.name} has not answered by", T, "DC-32"],
  ["22 a reviewer who left keeps the document waiting", RR, "if (p.status !== \"active\") return `${p.name} no longer has an active account.`;", "", T, "DC-32"],
  ["23 nobody is told of a silent reviewer", TD, "for (const r of silentReviews(db, today)) {", "for (const r of silentReviews(db, today).slice(0, 0)) {", T, "DC-32"],
  ["24 Quality never sees a silent reviewer", TD, "else if (addDays(r.due_on, DAYS_BEFORE_QUALITY_SEES) < today) {", "else if (false) {", T, "DC-32"],
  ["25 the report does not say who it waits for", RP, "STATUS_LABELS[r.status], r.author, who,", "STATUS_LABELS[r.status], r.author, \"\",", T, "DC-32"],
  ["26 comments stay in review until somebody notices", PA, "if (rows.every((r) => r.responded_at) && rows.some((r) => r.outcome === \"comments\")) for", "if (false) for", T, "DC-33"],
  ["27 an author sends back a form somebody else wrote", PA, ".every((i) => i.author_id === user.id);", ".some((i) => i.author_id === user.id);", T, "DC-33"],
  ["28 it is sent back with no answer in writing", PA, "if (words < 5 && (words || needsReply(db, issueId))) throw", "if (false) throw", T, "DC-33"],
  ["29 the comments are settled after one round", RR, "export const ROUNDS_BEFORE_SETTLING = 2;", "export const ROUNDS_BEFORE_SETTLING = 1;", T, "DC-33"],
  ["30 the comments are settled on a changed text", RR, "&& items.every((p) => latestRound(db, p.issue.id).every((r) => r.read_sha256 === whatIsRead(db, p)));", ";", T, "DC-33"],
  ["31 comments nobody settled carry an approval", RR, "if (rows.some((r) => r.outcome === \"comments\") && !isSettled(db, item.issue.id)) {", "if (false) {", T, "DC-33"],
  ["32 an SOP is approved for nobody", DO, "if (needsJobTitles(doc.type) && !jobTitlesOf(db, doc.id).length && !newTitles(db, doc.id, a).length) {", "if (false) {", T, "DC-34"],
  ["33 whoever takes the job in between is not given it", ED, "  assignForIssue(db, issue.id, addDays(today, num(db, \"P-05\")));", "", T, "DC-34"],
  ["34 the author's own scan needs no word from the signer", ED, "some((p) => p.issue.approval_recorded_by === p.issue.author_id &&", "some((p) => false &&", T, "AC-08"],
  ["35 anyone confirms the signature", ED, "if (items.some((p) => p.issue.approver_id !== approver.id)) throw", "if (false) throw", T, "AC-08"],
  ["36 it takes effect with people still to sign", ED, "return signature || people.length ? { people, signature } : null;", "return signature ? { people, signature } : null;", T, "DC-35"],
  ["37 nobody asks the Quality Approver before the day", ED, "const DAYS_ASKED_BEFORE = 2;", "const DAYS_ASKED_BEFORE = 0;", T, "DC-35"],
  ["38 it takes effect with no reason written", ED, "const why = choice === \"go\" ? requireReason(reason) : reason.trim();", "const why = choice === \"go\" ? reason.trim() || \"no reason\" : reason.trim();", T, "DC-35"],
  ["39 its author decides that it takes effect", ED, "if (wrote) throw", "if (false) throw", T, "DC-35"],
  ["40 a joiner in the first weeks stops everybody", ED, "addDays(r.joined_on, joining) >= today", "addDays(r.joined_on, joining) >= \"9999\"", T, "DC-35"],
  ["41 the record keeps the day first planned", ED, "const waited = wasHeld(db, issue.id) && issue.effective_date! < today;", "const waited = false;", T, "DC-35"],
  ["42 the database lets the effective date be moved", RS, "NEW.effective_date > OLD.effective_date\n    AND EXISTS (SELECT 1 FROM issue_decisions x WHERE x.issue_id = OLD.id AND x.kind = 'held'))`", "1)`", T, "DC-35"],
  ["43 the SOP takes effect and its form waits", ED, "const items = approvedTogether(db, id);\n    items.forEach", "const items = approvedTogether(db, id).slice(0, 1);\n    items.forEach", T, "DC-35"],
  ["44 a decision is changed afterwards", RS, "CREATE TRIGGER issue_decisions_no_change BEFORE UPDATE ON issue_decisions\nBEGIN SELECT RAISE(ABORT, 'A decision is never changed. Decide again instead.'); END;\n", "", T, "DC-33|DC-35"],
  ["45 the database lets the author decide", RS, "WHEN NEW.kind IN ('settled', 'signature', 'wait', 'go') AND NEW.decided_by", "WHEN 0 AND NEW.decided_by", T, "DC-35|AC-08"],
  ["46 the night makes no copy of an issue that waited", ST, "  const due = rows.filter((i) => needsEffectiveCopy(db, i));", "  const due = rows.filter(() => false);", T, "DC-35"],
  ["47 the first copy that fails stops the others silently", ST, "  if (failed.length) throw new Error(", "  if (false) throw new Error(", T, "DC-35"],
  ["48 the same person is given it twice", TR, ".filter((p) => !hasOpenOrDone(db, p.id, issueId));", ";", T, "DC-34|DC-35"],
];
// node scripts/breaks/reviewed.mjs 7,38,39 runs only those, to finish a run that was cut.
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
