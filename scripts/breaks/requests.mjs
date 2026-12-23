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
  ["2 the Inspector asks", SR, "  if (!mayWrite(user)) throw new AegisError(\"The Inspector role reads only.\");\n  if (!mayAsk", "  if (!mayAsk", T, "DC-44 a representative asks"],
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
  ["42 the document does not say that it has one more reason", SR, "action: \"Reason added\", entity: \"document\"", "action: \"Noted\", entity: \"document\"", T, "DC-47 it opens"],
  ["43 a signed issue takes another reason", SR, "if (!open || open.status === \"draft\") return null;", "if (!open || open.status !== \"in_review\") return null;", T, "DC-47 an issue that is signed"],
  // DC-48, the review
  ["44 the owner is asked too early", RT, "    if (ownerUntil) {", "    if (true) {", T, "DC-48 the owner of the work"],
  ["45 somebody else answers for the owner", SR, "if (ownerOf(db, doc)?.id !== user.id) throw", "if (false) throw", T, "DC-48 the owner of the work"],
  ["46 the owner answers twice", SR, "if (periodicAnswer(db, issue)) throw", "if (false) throw", T, "DC-48 the owner of the work"],
  ["47 the approver does not hear when the owner is silent", SR, "export const OWNER_DAYS = 30;", "export const OWNER_DAYS = 0;", T, "DC-48 the owner of the work"],
  ["48 the approver does not read what the owner said", RT, "said ? `${said.by_name} says", "false ? `${said!.by_name} says", T, "DC-48 the owner of the work"],
  ["49 the review is asked for though its new issue was asked for", RT, "    if (request) continue;\n", "", T, "DC-48 an owner who says"],
  ["50 the new issue is asked for twice", SR, "requestOfReview(db, issueId);\n  if (waiting) throw", "requestOfReview(db, issueId);\n  if (false) throw", T, "DC-48 an owner who says"],
  ["51 what the owner said is changed", SC, "${kept(\"periodic_answers\", \"What the owner of a document said at its review\")}\n", "", T, "DC-48 an owner who says"],
  ["52 an answer is kept for another review", SC, "OR NEW.review_on IS NOT (SELECT next_review_date FROM issues WHERE id = NEW.issue_id)", "", T, "DC-48 an owner who says"],
  ["53 no change is said twice", DO, "if (once) throw", "if (false) throw", T, "DC-48 no change is said once"],
  ["54 an owner is guessed", SR, "?? named[0] ?? head();", "?? named[0] ?? head() ?? able[0];", T, "DC-48 the owner is the person"],
  ["55 whoever only reads owns a review", SR, "const able = users.filter((u) => mayWrite(u));", "const able = users;", T, "DC-48 the owner is the person"],
  // DC-49, the end
  ["56 a form another SOP names ends with nobody asked", DO, "if (others.length) throw", "if (false) throw", T, "DC-49 its forms end"],
  ["57 F01 is read inside F011", DO, "}(?!\\\\d)`, \"i\"); // QAM001-A1", "}`, \"i\"); // QAM001-A1", T, "DC-49 its forms end"],
  ["58 a form is kept for another form", DO, "home.id === doc.id || needsParent(home.type) || !effectiveIssue", "home.id === doc.id || !effectiveIssue", T, "DC-49 its forms end"],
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
  ["71 somebody in their first weeks holds it up", RL, "left = open.filter((r) => !isNew(r));", "left = open;", T, "CA-10 AEGIS brings the proof"],
  ["72 the night does not bring it", NI, "`${proveActions(db, today)} ready to be looked at,", "`0 ready to be looked at,", T, "CA-10 AEGIS brings the proof"],
  ["73 whoever wrote the SOP verifies the action", QR, "  if (passed) notItsWriter(db, user, a.id);\n", "", T, "CA-10 AEGIS brings the proof"],
  ["74 the database takes that too", SC, "AND i.author_id = NEW.verified_by)", "AND 0)", T, "CA-10 the database takes no proof"],
  ["75 another issue is taken as the proof", SC, "FROM sop_requests q JOIN issues i ON i.id = q.issue_id WHERE q.action_id = NEW.action_id AND i.id = NEW.proof_issue_id", "FROM issues i WHERE i.id = NEW.proof_issue_id", T, "CA-10 the database takes no proof"],
  ["76 a draft is taken as the proof", SC, "AND i.id = NEW.proof_issue_id AND i.status = 'effective')", "AND i.id = NEW.proof_issue_id)", T, "CA-10 the database takes no proof"],
  ["77 the request stays when its action is withdrawn", QR, "    dropRequestsOf(db, user, [a.id], why);\n", "", T, "CA-10 an action that is withdrawn"],
  ["78 the request goes and its action stays", SR, "if (r.source === \"action\" && r.action_status !== \"withdrawn\") throw", "if (false) throw", T, "CA-10 an action that is withdrawn"],
  ["79 an action added later never asks for its SOP", AL, "    requestsFromActions(db, user, recordId, today, !signedHere(db));\n    return id;", "    return id;", T, "CA-10 an action that is withdrawn"],
  // CA-11, did it work
  ["80 what happened before its last action counts as after it", CC, "after: within(addDays(lastDone!, 1), today)", "after: within(capa.found_on, today)", T, "CA-11 the problem is counted"],
  ["81 another kind of cause is counted with it", CC, "its.filter((x) => x.says === same.says)", "its.filter((x) => x.says)", T, "CA-11 the problem is counted"],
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
  // What the review of this step found
  ["107 a record with no cause yet is left out in silence", CC, "open: its.filter((x) => !x.says && !x.closed_at)", "open: its.filter(() => false)", T, "CA-11 one whose cause"],
  ["108 the journal does not say that the count may rise", CC, "last action. ${openSaid(c)}`.trim();", "last action.`;", T, "CA-11 one whose cause"],
  ["109 a planned deviation is counted among the others", CC, "WHERE x.planned = 0 AND q.department", "WHERE q.department", T, "CA-11 one whose cause"],
  ["110 a complaint with no class yet is left out in silence", CC, "lacking: \"No class yet\", says: last.defect,\n      sql: \"SELECT q.number, q.closed_at,", "lacking: \"No class yet\", says: last.defect,\n      sql: \"SELECT q.number, 'yes' AS closed_at,", T, "CA-11 complaints are counted"],
  ["111 another defect is counted with it", CC, "WHERE k.record_id = q.id ORDER BY k.no DESC LIMIT 1) AS says FROM cp_complaints x JOIN qa_records q ON q.id = x.record_id WHERE x.product = ?\", args: [c.product]", "WHERE k.record_id = q.id ORDER BY k.no DESC LIMIT 1) AS says FROM cp_complaints x JOIN qa_records q ON q.id = x.record_id WHERE x.product <> ?\", args: [\"\"]", T, "CA-11 complaints are counted"],
  ["112 a form stays for a document that is not in use", DO, "|| !effectiveIssue(db, home.id)) throw", ") throw", T, "DC-49 a form stays only"],
  ["113 the database takes that too", SC, " OR NOT EXISTS (SELECT 1 FROM issues i WHERE i.document_id = NEW.for_id AND i.status = 'effective')", "", T, "DC-49 a form stays only"],
  ["114 a form that was kept is forgotten when its new home ends", DO, "  return [...formsAndAppendicesOf(db, doc.id), ...kept];", "  return kept.length ? formsAndAppendicesOf(db, doc.id) : formsAndAppendicesOf(db, doc.id);", T, "DC-49 a form stays only"],
  ["115 it says the first home of a form, not the last", DO, "WHERE k.form_id = ? ORDER BY k.id DESC LIMIT 1", "WHERE k.form_id = ? ORDER BY k.id LIMIT 1", T, "DC-49 a form stays only"],
  ["116 a code written with another hyphen is missed", DO, "form.code.replaceAll(\"-\", \"\\\\s?[-\\u2010-\\u2015\\u2212]\\\\s?\")", "form.code", T, "DC-49 a code is found"],
  ["117 a document nobody could read is not named", DO, "!r.written?.trim() && !r.printed?.trim()", "false", T, "DC-49 a code is found"],
  ["118 the cancellation does not keep which ones", DO, "...(d.id === doc.id && unread.length ? { notRead: unread } : {})", "", T, "DC-49 a code is found"],
  ["119 what waited to change a cancelled document waits for ever", SR, "if (isWaiting(x) && gone.includes(x.code!)) endRequest(", "if (false) endRequest(", T, "DC-49 what still waited"],
  ["120 whoever asked is not told that it was withdrawn", RT, "if (state === \"withdrawn\" && r.withdrawn_by !== user.id", "if (false && r.withdrawn_by !== user.id", T, "DC-49 what still waited"],
  ["121 whoever asked is not told that its draft ended", RT, "    if (end) news(", "    if (false) news(", T, "DC-49 what still waited"],
  ["122 a second reason stays out of the change history", SR, "if (lined) db.prepare(\"UPDATE issues SET change_summary", "if (false) db.prepare(\"UPDATE issues SET change_summary", T, "DC-47 a second reason goes"],
  ["123 a line longer than its place is written", SR, "const lined = !open || longer.length <= 500;", "const lined = true;", T, "DC-47 a second reason goes"],
  ["124 the author never hears of a second reason", RT, "if (state === \"begun\" && r.author_id === user.id && addedLater(r)", "if (false && r.author_id === user.id && addedLater(r)", T, "DC-47 a second reason goes"],
  ["125 the first reason is news to its author", SR, "!!r.issue_opened_at && r.issue_opened_at < r.started_at;", "!!r.issue_opened_at;", T, "DC-47 a second reason goes"],
  ["126 a reason is added under the eyes of the reviewers", SR, "if (!open || open.status === \"draft\") return null;", "if (!open || open.status !== \"approved\") return null;", T, "DC-47 nothing is added"],
  ["127 Document Control is told to start what it cannot", RT, "if (controller && held) out.push(", "if (false && held) out.push(", T, "DC-47 nothing is added"],
  ["128 no change is signed over an owner who has time", SR, "if (ownerUntil) throw", "if (false) throw", T, "DC-48 no change is not signed"],
  ["129 no change is signed beside the request", SR, "if (request) throw", "if (false) throw", T, "DC-48 no change is not signed"],
  ["130 an owner answers before the review is near", SR, "if (!dueForReview(db, today).some((d) => d.issue_id === issue.id)) throw", "if (false) throw", T, "DC-48 no change is not signed"],
  ["154 an owner answers after the new issue was asked for", SR, "requestOfReview(db, issue.id);\n  if (waiting) throw", "requestOfReview(db, issue.id);\n  if (false) throw", T, "DC-48 no change is not signed"],
  ["131 the proof does not say who is still new", AL, "      sop.joining ? `${countOf(", "      false ? `${countOf(", T, "CA-10 the proof says"],
  ["132 an action whose SOP ended waits for ever", RL, "if (sop && !sop.over && sop.status !== \"effective\") throw", "if (sop && sop.status !== \"effective\") throw", T, "CA-10 an action whose SOP"],
  ["133 its owner is not given it back", RT, "if (!sop || sop.over) return null;", "if (!sop) return null;", T, "CA-10 an action whose SOP"],
  ["134 the CAPA does not say that its SOP ended", SR, "    const gone = deleteDraft(db, user, code, reason);\n    releaseActions(db, actorOf(user));", "    const gone = deleteDraft(db, user, code, reason);", T, "CA-10 an action whose SOP"],
  ["135 it is said again every night", SR, "AND l.ended_at IS NULL AND (q.withdrawn_at", "AND (q.withdrawn_at", T, "CA-10 an action whose SOP"],
  ["136 the day it ended is changed", SC, "OLD.proof_at IS NOT NULL OR OLD.ended_at IS NOT NULL", "OLD.proof_at IS NOT NULL", T, "CA-10 an action whose SOP"],
  ["137 a plan is approved on an SOP that ended", SR, "if (doc && !effectiveIssue(db, doc.id)) throw", "if (false) throw", T, "CA-10 an SOP cancelled before"],
  ["138 the night does not give an action back", NI, "${releaseActions(db)} to report by hand", "0 to report by hand", T, "CA-10 an SOP cancelled before"],
  ["139 a request nobody signed for counts as agreed", AL, "requestsFromActions(db, user, recordId, today, !signedHere(db));", "requestsFromActions(db, user, recordId, today);", T, "CA-10 AC-12 once decisions"],
  ["140 a request that was refused holds its action up", RL, "over: q.decision === \"no\" ?", "over: false ?", T, "CA-10 AC-12 once decisions"],
  ["141 To Do gives the verification to whoever wrote the SOP", TD, "a.owner_id !== user.id && writer !== user.id) add(", "a.owner_id !== user.id) add(", T, "CA-10 AEGIS brings the proof"],
  ["142 a minor check is put off by two quarters", CA, "let quarter = quarterEnd(addDays(from, 1));", "let quarter = quarterEnd(addDays(quarterEnd(addDays(from, 1)), 1));", T, "CA-11 it is put off"],
  ["143 a minor check is put off to a day that has passed", CA, "while (quarter <= today)", "while (false)", T, "CA-11 it is put off"],
  ["144 whoever only reads withdraws a request", SR, "  if (!mayWrite(user)) throw new AegisError(\"The Inspector role reads only.\");\n  if (r.asked_by", "  if (r.asked_by", T, "DC-44 what was asked for"],
  ["145 the page lets Document Control decide what is signed in AEGIS", RQ, "r.kind !== \"cancel\" && !signedHere(store)", "r.kind !== \"cancel\"", G, "DC-45 once decisions"],
  ["146 the page starts what is under review", RQ, ") : held && controller ? (", ") : false && held ? (", G, "DC-47 while the issue"],
  ["147 the paper names the next issue, not the one that was opened", PP, "const issue = r.issue_no ?? (doc", "const issue = (doc", G, "DC-44 its paper names"],
  ["148 the paper of a cancellation says issue 01", PP, "i.status === \"effective\" || i.status === \"obsolete\"", "i.status === \"effective\"", G, "DC-44 its paper names"],
  ["149 a draft is offered as the new home of a form", DF, "options={[...others.filter(inUse).map(", "options={[...others.map(", G, "DC-49 before the decision"],
  ["150 the approver is not told what could not be read", DF, "{unread.length ? (", "{false ? (", G, "DC-49 before the decision"],
  ["151 the number of a CAPA is read by whoever may not open it", SR, "if (!number || seenRecord(db, user, r.record_kind!, r.record_id!)) return number;", "return number;", G, "DC-47 AC-07 the number"],
  ["152 the page lets the writer verify", "src/ui/quality-forms.tsx", "a.owner_id !== user.id && sopOfAction(store, a.id, today)?.author_id !== user.id)", "a.owner_id !== user.id)", G, "CA-10 whoever wrote the SOP"],
  ["153 a record somebody may not open is named beside the count", "src/ui/problem-counts.tsx", "filter((x) => x.r && seenRecord(store, user, x.r.kind, x.r.id))", "filter((x) => x.r)", G, "CA-11 what has no cause yet"],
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
