import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// From the cause to the SOP to the training (DC-44 to DC-49, CA-10, CA-11, CC-12, CC-13): each part is broken on purpose, its test
// is run, the file is restored, and the test must FAIL.
const SR = "src/lib/sop-requests.ts", SC = "src/lib/store/request-schema.ts", AL = "src/lib/action-links.ts", RL = "src/lib/request-links.ts", RT = "src/lib/requests-todo.ts", NT = "src/lib/near-titles.ts";
const DO = "src/lib/documents.ts", QR = "src/lib/quality-record.ts", TD = "src/lib/todo.ts", CA = "src/lib/capa.ts", CC = "src/lib/capa-count.ts", CH = "src/lib/change-control.ts", CN = "src/lib/change-names.ts", NI = "src/lib/night.ts";
const RQ = "app/(app)/documents/requests/[number]/page.tsx", PP = "app/(app)/documents/requests/[number]/paper/page.tsx", SF = "app/files/request/[number]/route.ts";
const CP = "app/(app)/navigator/change-control/[number]/page.tsx", AP = "app/(app)/navigator/audits/[number]/page.tsx", PR = "src/ui/periodic-review.tsx", DF = "src/ui/request-forms.tsx";
const T = "tests/requests.test.ts", G = "tests/request-pages.test.ts", R = "tests/record-page.test.ts", S = "tests/sign-in.test.ts";
const B = [
  // DC-44, asking
  ["1 anybody asks for a new SOP", SR, "return kind === \"change\" || isQuality(user) || isManagerOfAnyone(db, user);", "return true;", T, "DC-44 a representative asks"],
  ["2 the Inspector asks", SR, "  if (!mayWrite(user)) throw new AegisError(\"The Inspector role reads only.\");\n", "", T, "DC-44 a representative asks"],
  ["3 it is sent with nobody who will work by it", SR, "if (!who.length) throw", "if (false) throw", T, "DC-44 nothing is sent half"],
  ["4 a new one is sent with no reason", SR, "const why = lines(input.why, \"what goes wrong today without it\", 5, 2000);", "const why = input.why;", T, "DC-44 nothing is sent half"],
  ["5 a document still being written is changed by a request", SR, "if (!effectiveIssue(db, doc.id)) throw new AegisError(`${doc.code} is not in use yet.", "if (false) throw new AegisError(`${doc.code} is not in use yet.", T, "DC-44 nothing is sent half"],
  ["6 the end of one document is asked for twice", SR, "if (kind === \"cancel\" && where(", "if (false && where(", T, "DC-44 nothing is sent half"],
  ["7 the documents near a title are not answered", SR, "if (unread.length) throw", "if (false) throw", T, "DC-44 the documents near"],
  ["8 the answer holds for a document the person was never shown", SR, "!input.none || !input.shown.includes(d.code)", "!input.none", T, "DC-44 the documents near"],
  ["9 two people ask for the same SOP", SR, "if (same) throw new AegisError(`${same.asker}", "if (false) throw new AegisError(`${same.asker}", T, "DC-44 the documents near"],
  ["10 a word every title has makes two documents near", NT, ".filter((w) => !COMMON.has(w))", "", T, "DC-44 the documents near"],
  ["11 the numbers go on from one year to the next", SR, "const start = `REQ-${today.slice(0, 4)}-`;", "const start = \"REQ-2026-\";", T, "DC-44 whoever leads people"],
  ["12 its day counts the days off", SR, "asker.id, at, addWorkingDays(today, num(db, \"P-01\"))", "asker.id, at, addDays(today, num(db, \"P-01\"))", T, "DC-44 whoever leads people"],
  ["13 what was asked for is rewritten", SC, "\"department\", \"why\", \"who\"", "\"department\", \"who\"", T, "DC-44 what was asked for"],
  ["14 a request is deleted", SC, "CREATE TRIGGER sop_requests_no_delete BEFORE DELETE ON sop_requests BEGIN SELECT RAISE(ABORT, 'A request is never deleted.'); END;\n", "", T, "DC-44 what was asked for"],
  ["15 it is withdrawn with no reason", SR, "const why = requireReason(reason);\n  tx(db, () => endRequest(", "const why = reason || \"No reason given\";\n  tx(db, () => endRequest(", T, "DC-44 what was asked for"],
  ["16 it is withdrawn while it is being written", SR, "if (!isWaiting(r)) throw", "if (false) throw", T, "DC-44 what was asked for"],
  ["17 the database takes that back too", SC, "WHEN NEW.withdrawn_at IS NOT NULL AND (OLD.started_at IS NOT NULL OR OLD.decision IS 'no')", "WHEN 0", T, "DC-44 what was asked for"],
  ["18 everybody reads what was asked for", SR, "if (r.asked_by === user.id || r.author_id", "if (true || r.asked_by === user.id || r.author_id", T, "DC-44 AC-07 a request"],
  ["19 the Inspector hears of what is still on its way", SR, "return can(user, \"readAllIssues\") && [\"done\", \"refused\"].includes(stateOf(r));", "return can(user, \"readAllIssues\");", T, "DC-44 AC-07 a request"],
  // DC-45, deciding
  ["20 it is decided without its signed form", SR, "const paper = here ? null : checkPaper(db, r, input.paper, today);", "const paper = here ? null : input.paper;", T, "DC-45 a Quality Approver decides"],
  ["21 a day before it was asked for, or still to come, is taken", SR, "!isDay(paper.signedOn) || paper.signedOn > today || paper.signedOn < cairoDay(r.asked_at)", "!isDay(paper.signedOn)", T, "DC-45 a Quality Approver decides"],
  ["22 a no has no reason", SR, "lines(input.reason, \"why it is not needed, for whoever asked\", 5, 2000)", "input.reason || \"No reason\"", T, "DC-45 a Quality Approver decides"],
  ["23 it is decided twice", SR, "if (stateOf(r) !== \"asked\") throw", "if (false) throw", T, "DC-45 a Quality Approver decides"],
  ["24 whoever asked never reads why not", RT, "if (state === \"refused\") news(", "if (false) news(", T, "DC-45 a Quality Approver decides"],
  ["25 Document Control decides in its own name", SR, "if (!approver || !decides(approver)) throw", "if (!approver) throw", T, "DC-45 Document Control records"],
  ["26 one scan stands for two requests", SR, "if (other) throw", "if (false) throw", T, "DC-45 Document Control records"],
  ["27 a System Administrator decides", SR, "has(user, \"quality_approver\") && !has(user, \"system_admin\")", "has(user, \"quality_approver\")", T, "DC-45 Document Control records"],
  ["28 the database takes the decision of anybody", SC, "(NOT ${approver(\"NEW.decided_by\")} OR (NEW.scan_sha256 IS NULL AND ${ON_PAPER}))\nBEGIN SELECT RAISE(ABORT, 'A request is decided", "(NEW.scan_sha256 IS NULL AND ${ON_PAPER})\nBEGIN SELECT RAISE(ABORT, 'A request is decided", T, "DC-45 the database refuses"],
  ["29 the database takes a decision with no form", SC, "(NOT ${approver(\"NEW.decided_by\")} OR (NEW.scan_sha256 IS NULL AND ${ON_PAPER}))\nBEGIN SELECT RAISE(ABORT, 'A request is decided", "(NOT ${approver(\"NEW.decided_by\")})\nBEGIN SELECT RAISE(ABORT, 'A request is decided", T, "DC-45 the database refuses"],
  ["30 a decision is changed afterwards", SC, "WHEN (OLD.decision IS NOT NULL AND (NEW.decision", "WHEN (0 AND (NEW.decision", T, "DC-45 the database refuses"],
  ["31 the signed form is changed afterwards", SC, "OR (OLD.scan_sha256 IS NOT NULL AND (NEW.scan_sha256", "OR (0 AND (NEW.scan_sha256", T, "DC-45 the database refuses"],
  ["32 the database takes one scan for two requests", SC, "CREATE UNIQUE INDEX sop_requests_scan_once ON sop_requests(scan_sha256);\n", "", T, "DC-45 the database refuses"],
  ["33 somebody records a decision that is signed in AEGIS", SR, "own ? user : !here && r.kind", "own ? user : r.kind", T, "DC-45 AC-12 once Quality"],
  // DC-46, starting
  ["34 it is started before anybody agreed", SR, "if (stateOf(r) !== \"agreed\") throw", "if (false) throw", T, "DC-46 Document Control starts"],
  ["35 the database takes that too", SC, "(NEW.decision IS NOT 'yes' OR NEW.withdrawn_at IS NOT NULL OR", "(NEW.withdrawn_at IS NOT NULL OR", T, "DC-46 Document Control starts"],
  ["36 its department is asked again", SR, "department: departmentOf(db, user), why, who:", "department: null, why, who:", T, "DC-46 Document Control starts"],
  ["37 the document does not name its request", SR, "requestRef: requestRef(now), changeSummary", "requestRef: \"QAS001-F01\", changeSummary", T, "DC-46 Document Control starts"],
  ["38 people who left are ticked for its training", SR, "u.status === \"active\" && u.job_title.trim()", "u.job_title.trim()", T, "DC-46 the job titles"],
  ["39 whoever decides is put forward to write", SR, "!!u && mayWrite(u) && !decides(u)", "!!u && mayWrite(u)", T, "DC-46 whoever decides"],
  ["40 a draft nobody writes is never said", TD, "const quiet = mine && !ready &&", "const quiet = false && !ready &&", T, "DC-46 whoever decides"],
  // DC-47, a change
  ["41 a second issue is opened beside the first", SR, "? open ?? openRevision(", "? openRevision(", T, "DC-47 it opens"],
  ["42 the document does not say that it has one more reason", SR, "if (open) audit(db", "if (false) audit(db", T, "DC-47 it opens"],
  ["43 a signed issue takes another reason", SR, "if (open?.status === \"approved\") throw", "if (false) throw", T, "DC-47 an issue that is signed"],
  // DC-48, the review
  ["44 the owner is asked too early", RT, "    if (ownerUntil) {", "    if (true) {", T, "DC-48 the owner of the work"],
  ["45 somebody else answers for the owner", SR, "if (ownerOf(db, doc)?.id !== user.id) throw", "if (false) throw", T, "DC-48 the owner of the work"],
  ["46 the owner answers twice", SR, "if (periodicAnswer(db, issue)) throw", "if (false) throw", T, "DC-48 the owner of the work"],
  ["47 the approver does not hear when the owner is silent", SR, "export const OWNER_DAYS = 30;", "export const OWNER_DAYS = 0;", T, "DC-48 the owner of the work"],
  ["48 the approver does not read what the owner said", RT, "said ? `${said.by_name} says", "false ? `${said!.by_name} says", T, "DC-48 the owner of the work"],
  ["49 the review is asked for though its new issue was asked for", RT, "    if (request) continue;\n", "", T, "DC-48 an owner who says"],
  ["50 the new issue is asked for twice", SR, "if (waiting) throw", "if (false) throw", T, "DC-48 an owner who says"],
  ["51 what the owner said is changed", SC, "${kept(\"periodic_answers\", \"What the owner of a document said at its review\")}\n", "", T, "DC-48 an owner who says"],
  ["52 an answer is kept for another review", SC, "OR NEW.review_on IS NOT (SELECT next_review_date FROM issues WHERE id = NEW.issue_id)", "", T, "DC-48 an owner who says"],
  ["53 no change is said twice", DO, "if (once) throw", "if (false) throw", T, "DC-48 no change is said once"],
  ["54 an owner is guessed", SR, "?? named[0] ?? head();", "?? named[0] ?? head() ?? able[0];", T, "DC-48 the owner is the person"],
  ["55 whoever only reads owns a review", SR, "const able = users.filter((u) => mayWrite(u));", "const able = users;", T, "DC-48 the owner is the person"],
  // DC-49, the end
  ["56 a form another SOP names ends with nobody asked", DO, "if (others.length) throw", "if (false) throw", T, "DC-49 its forms end"],
  ["57 F01 is read inside F011", DO, "`${form.code}(?!\\\\d)`", "`${form.code}`", T, "DC-49 its forms end"],
  ["58 a form is kept for another form", DO, "home.id === doc.id || needsParent(home.type)) throw", "home.id === doc.id) throw", T, "DC-49 its forms end"],
  ["59 its forms stay in use without it", DO, "const gone = [doc, ...own.filter((f) => !stays.has(f.id))];", "const gone = [doc];", T, "DC-49 its forms end"],
  ["60 half of a refused cancellation is kept", SR, "  return tx(db, () => {\n    const at = nowIso();\n    db.prepare(\"UPDATE sop_requests SET decision", "  return ((_d, f) => f())(db, () => {\n    const at = nowIso();\n    db.prepare(\"UPDATE sop_requests SET decision", T, "DC-49 its forms end"],
  ["61 the training on its forms stays open", DO, "          supersedeOpenTraining(db, issue.id);\n        } else if (issue.status === \"approved\") {", "        } else if (issue.status === \"approved\") {", T, "DC-49 the training still open"],
  ["62 which SOP a form was kept for is deleted", SC, "${kept(\"forms_kept\", \"Which SOP a form was kept for\")}\n", "", T, "DC-49 its forms end"],
  // CA-10, an action through an SOP
  ["63 an action names a document that is not in use", AL, "if (code && (!doc || doc.cancelled || needsParent(doc.type) || !effectiveIssue(db, doc.id))) throw", "if (false) throw", T, "CA-10 it names a document"],
  ["64 its request is made before the plan is approved", SR, "AND a.status = 'open' AND (l.document_id", "AND a.status IN ('open', 'draft') AND (l.document_id", T, "CA-10 it names a document"],
  ["65 it is started without its signed form", SR, "const paper = wantsPaper(db, r) ? checkPaper(db, r, input.paper, today) : null;", "const paper = wantsPaper(db, r) ? input.paper : null;", T, "CA-10 it names a document"],
  ["66 the record does not say that its SOP was opened", SR, "if (record && !record.closed_at) tell(", "if (false) tell(", T, "CA-10 it names a document"],
  ["67 the SOP of an approved action is changed", SC, "WHERE id = OLD.action_id) <> 'draft')\nBEGIN", "WHERE id = OLD.action_id) = 'none')\nBEGIN", T, "CA-10 it names a document"],
  ["68 its owner reports it before the SOP is in use", QR, "  sopInUse(db, a.id);\n", "", T, "CA-10 AEGIS brings the proof"],
  ["69 its owner is asked for what AEGIS brings", TD, "const waits = a.owner_id === user.id ? throughSop(db, a.id, today) : null;", "const waits = null;", T, "CA-10 AEGIS brings the proof"],
  ["70 the proof comes while somebody still has to sign", AL, "if (sop.left || !sop.signed) continue;", "if (!sop.signed) continue;", T, "CA-10 AEGIS brings the proof"],
  ["71 somebody in their first weeks holds it up", RL, "r.status === \"open\" && !(r.joined_on &&", "r.status === \"open\" && !(false && r.joined_on &&", T, "CA-10 AEGIS brings the proof"],
  ["72 the night does not bring it", NI, "work: () => `${proveActions(db, today)} ready to be looked at`", "work: () => \"0 ready to be looked at\"", T, "CA-10 AEGIS brings the proof"],
  ["73 whoever wrote the SOP verifies the action", QR, "  if (passed) notItsWriter(db, user, a.id);\n", "", T, "CA-10 AEGIS brings the proof"],
  ["74 the database takes that too", SC, "AND i.author_id = NEW.verified_by)", "AND 0)", T, "CA-10 the database takes no proof"],
  ["75 another issue is taken as the proof", SC, "FROM sop_requests q JOIN issues i ON i.id = q.issue_id WHERE q.action_id = NEW.action_id AND i.id = NEW.proof_issue_id", "FROM issues i WHERE i.id = NEW.proof_issue_id", T, "CA-10 the database takes no proof"],
  ["76 a draft is taken as the proof", SC, "AND i.id = NEW.proof_issue_id AND i.status = 'effective')", "AND i.id = NEW.proof_issue_id)", T, "CA-10 the database takes no proof"],
  ["77 the request stays when its action is withdrawn", QR, "    dropRequestsOf(db, user, [a.id], why);\n", "", T, "CA-10 an action that is withdrawn"],
  ["78 the request goes and its action stays", SR, "if (r.source === \"action\" && r.action_status !== \"withdrawn\") throw", "if (false) throw", T, "CA-10 an action that is withdrawn"],
  ["79 an action added later never asks for its SOP", AL, "    requestsFromActions(db, user, recordId, today);\n    return id;", "    return id;", T, "CA-10 an action that is withdrawn"],
  // CA-11, did it work
  ["80 what happened before its last action counts as after it", CC, "after: within(addDays(lastDone!, 1), today)", "after: within(capa.found_on, today)", T, "CA-11 the problem is counted"],
  ["81 another kind of cause is counted with it", CC, "WHERE q.department = ? AND json_extract(x.investigation, '$.category') = ?", "WHERE q.department = ? AND (json_extract(x.investigation, '$.category') = ? OR 1 = 1)", T, "CA-11 the problem is counted"],
  ["82 the count is not kept with the check", CA, "if (count) keepCount(", "if (false) keepCount(", T, "CA-11 the problem is counted"],
  ["83 a count is changed afterwards", SC, "${kept(\"capa_counts\", \"How often a problem happened before and after its CAPA\")}\n", "", T, "CA-11 the problem is counted"],
  ["84 the check is put off twice", CA, "if (once) throw new AegisError(`It was already put off", "if (false) throw new AegisError(`It was already put off", T, "CA-11 too little work"],
  ["85 the database takes that too", SC, "  OR EXISTS (SELECT 1 FROM capa_waits WHERE record_id = NEW.record_id AND rev = NEW.rev)\n", "", T, "CA-11 too little work"],
  ["86 it is put off with no reason", CA, "const why = requireReason(reason);\n  const from = p.check_on", "const why = reason || \"No reason given\";\n  const from = p.check_on", T, "CA-11 too little work"],
  ["87 somebody else puts it off", CA, "  if (no) throw new AegisError(no);\n  const c = capaOf(db, id), p = plansOf", "  const c = capaOf(db, id), p = plansOf", T, "CA-11 too little work"],
  // CC-12, CC-13, a change
  ["88 a document only is sent with no document", CH, "if (route === \"document\" && !about?.code.trim() && !about?.title.trim()) throw", "if (false) throw", T, "CC-12 one that is"],
  ["89 the document it names is not in use", SR, "if (code && (!doc || doc.cancelled || !effectiveIssue(db, doc.id))) throw new AegisError(\"Choose the document in use", "if (false) throw new AegisError(\"Choose the document in use", T, "CC-12 one that is"],
  ["90 it goes on in the name of whoever sorted it", SR, "const asker = getUser(db, change.opened_by)!;", "const asker = user;", T, "CC-12 one that is"],
  ["91 people who do not work by the SOP are counted", CN, "u.status === \"active\" && jobs.has(u.job_title.toLowerCase())", "u.status === \"active\"", T, "CC-13 AEGIS puts"],
  ["92 the owner of the SOP it names is not put forward", CN, "  for (const s of touched) put(\"documents\", s.owner,", "  for (const s of [] as SopTouched[]) put(\"documents\", s.owner,", T, "CC-13 AEGIS puts"],
  // The pages
  ["93 a request opens for anybody", RQ, "if (!r || !seesRequest(store, user, r)) notFound();", "if (!r) notFound();", G, "DC-45 AC-07 its page"],
  ["94 its form opens for anybody", PP, "if (!r || !seesRequest(store, user, r)) notFound();", "if (!r) notFound();", G, "DC-45 AC-07 its page"],
  ["95 its scan opens for anybody", SF, "r?.scan_sha256 && seesRequest(db(), user, r) ?", "r?.scan_sha256 ?", G, "DC-45 AC-07 its page"],
  ["96 its scan opens with nobody signed in", SF, "  if (!user) return signInFirst(request);\n", "  if (!user) return new Response(\"\", { status: 401 });\n", S, "AC-06 a file"],
  ["106 the link of a scan is lost at sign-in", "src/server/sign-in-first.ts", "  /^\\/files\\/request\\/REQ-\\d{4}-\\d{3,6}$/,\n", "", S, "AC-06 a file"],
  ["97 whoever decides is thanked for asking", RQ, "const thanks = mine && !decidesIt &&", "const thanks = mine &&", G, "DC-44 DC-45 whoever asked"],
  ["98 a person is told that they read their own reason", DF, "means: r.asked_by === user.id ? said.no :", "means: false ? said.no :", G, "DC-44 DC-45 whoever asked"],
  ["99 the new SOP is not named to whoever asked", RQ, "[say(\"A new SOP\", \"تعليمة جديدة\"), <bdi key=\"w\">{r.title}</bdi>]", "[say(\"A new SOP\", \"تعليمة جديدة\"), \"\"]", G, "DC-44 a new one is read"],
  ["100 Document Control is told to open an issue that is open", RQ, "!doc ? \"Start it\" : onItsWay ?", "!doc ? \"Start it\" : false ?", G, "DC-46 DC-47 Document Control finds"],
  ["101 a cancellation says twice that it is done", RQ, "...(r.decided_at && !(r.kind === \"cancel\" && r.started_at) ?", "...(r.decided_at ?", G, "DC-49 one that ends"],
  ["102 the owner does not read their own answer", PR, "if (said?.by_id !== user.id) return null;", "return null;", G, "DC-48 the owner of the work"],
  ["103 somebody else reads it as theirs", PR, "if (said?.by_id !== user.id) return null;", "if (!said) return null;", G, "DC-48 the owner of the work"],
  ["104 the request of a change leaves its page", CP, "(w) => inOne ? \"impact\" : w.tab)", "(w) => w.tab)", G, "CC-12 CC-13 whoever classifies"],
  ["105 one finding in the middle hides the others", AP, "(w) => short(w.key) ? null : w.tab)", "(w) => w.tab)", R, "AU-14 AU-15 the notice"],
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
