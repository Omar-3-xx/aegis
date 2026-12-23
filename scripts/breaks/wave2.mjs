// Wave 2 of "AEGIS - Where Claude can help" (1.62.0, the owner's "Build wave 2" of 20 December 2026): Claude drafts
// words for a person to check (GEN-10), and the names kept out of what is sent; the questions of a test (TR-23) and the
// test checked (TR-24); the change summary (DC-30); the root-cause structure (DV-13); the closings, the answer to the
// complainant and the reviews (GEN-11); what else a change touches (CC-10); the audit report and its checklist (AU-13);
// the Authority's letter (RC-11); What is this? (GEN-12); an issue caught up (IM-12); and the scans made searchable
// (NV-11), each broken on purpose. `node scripts/breaks/wave2.mjs --dry` only checks that every place is found once.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = "tests/claude-wave2.test.ts";
const CD = "src/lib/claude-draft.ts", NM = "src/lib/name-match.ts", TD = "src/lib/test-draft.ts", TT = "src/lib/training-tests.ts", SD = "src/lib/summary-draft.ts", DOC = "src/lib/documents.ts";
const RD = "src/lib/record-draft.ts", DW = "src/lib/deviation-work.ts", CW = "src/lib/complaint-work.ts", RV = "src/lib/review-draft.ts", CH = "src/lib/change-check.ts", AC = "src/lib/audit-check.ts", AW = "src/lib/audit-work.ts";
const RW = "src/lib/recall-work.ts", RP = "app/(app)/navigator/recall/[number]/page.tsx", WI = "src/lib/what-is-this.ts", HW = "src/lib/harm-words.ts", QR = "src/lib/quality-record.ts", ID = "src/lib/issue-draft.ts", IW = "src/lib/issue-workflow.ts", SR = "src/lib/scan-reader.ts";
const B = [
  // GEN-10: drafting, and the names kept out
  ["A draft is asked as a draft", CD, "    return JSON.parse(await ask({ ...request, task: \"draft\" })) as T;", "    return JSON.parse(await ask({ ...request })) as T;", T, "GEN-10 without the key"],
  ["A reply that is not a draft is said plainly", CD, "    if (error instanceof SyntaxError) throw new AegisError(\"Claude's draft could not be read. Draft again.\");", "", T, "GEN-10 without the key"],
  ["Without the key nothing is drafted", CD, "  if (!ask) throw new AegisError(\"Drafting needs Claude's key", "  if (false) throw new AegisError(\"Drafting needs Claude's key", T, "GEN-10 without the key"],
  ["The words kept say Claude drafted them, with the model", CD, "export const withDrafted = (detail: string, model: string | null, user: Pick<User, \"name\">, what: string) => (model ?", "export const withDrafted = (detail: string, model: string | null, user: Pick<User, \"name\">, what: string) => (false ?", T, "GEN-10 without the key"],
  ["The audit trail keeps the model", CD, "export const draftedAfter = (model: string | null) => (model ?", "export const draftedAfter = (model: string | null) => (false ?", T, "GEN-10 without the key"],
  ["A person's name is taken out", NM, "    out += text.slice(from, a) + MASK;", "    out += text.slice(from, b);", T, "GEN-10 every person"],
  ["A title and a first name are taken out", NM, "    let best = titled ? first : -1;", "    let best = -1;", T, "GEN-10 every person"],
  ["E-mail addresses and telephone numbers are taken out", NM, ".replace(EMAIL, \"[an e-mail address]\").replace(PHONE, \"[a telephone number]\")", "", T, "GEN-10 every person"],
  ["A first name alone stays", NM, "      if (last > first && last > best) best = last;", "      if (last >= first && last > best) best = last;", T, "GEN-10 every person"],
  // TR-23
  ["A drafted question passes AEGIS's own checks", TD, "      q = checkedQuestion({", "      q = ({", T, "TR-23 only questions"],
  ["A question whose place the text does not have is dropped", TD, "    if (placeIn(q.place, words) === false) {\n      nowhere += 1;", "    if (false) {\n      nowhere += 1;", T, "TR-23 only questions"],
  ["A question the test asks already is not offered", TD, "    if (seen.has(key)) continue;", "", T, "TR-23 only questions"],
  ["Only Quality drafts the questions", TD, "  if (!can(user, \"manageTraining\")) throw new AegisError(\"Quality writes a test.\");", "", T, "TR-23 only Quality"],
  ["A saved question says Claude drafted it", TT, "${drafted ? ` ${draftedSaid(drafted, quality, \"it\")}` : \"\"}", "", T, "TR-23 only questions"],
  // TR-24
  ["A question misleads only when a wrong answer drew more than the right one", TD, "if (!a.right && c.chose[i] > right && ", "if (!a.right && c.chose[i] >= right && ", T, "TR-24 a question misleads"],
  ["At least five people answered it", TD, "  if (!c || c.asked < LEAST_ANSWERED) return null;", "  if (!c) return null;", T, "TR-24 a question misleads"],
  ["A place the final text does not have is named", TD, "    if (placeIn(q.place, words) === false) own.push(aegis(", "    if (false) own.push(aegis(", T, "TR-24 AEGIS names"],
  ["A point about a question the test does not have is dropped", TD, " && n >= 1 && n <= questions.length) points.push(", ") points.push(", T, "TR-24 AEGIS names"],
  ["Only Quality who may read its answers checks it", TD, "  if (!(can(user, \"manageTraining\") || can(user, \"approveQuality\")) || !mayReadAnswers(db, user, test)) throw", "  if (false) throw", T, "TR-24 AEGIS names"],
  ["A draft test is not checked", TD, "  if (test.status !== \"ready\" && test.status !== \"approved\") throw", "  if (false) throw", T, "TR-24 AEGIS names"],
  // DC-30
  ["A changed part is listed", SD, "    else if (!same(was.text, p.text)) out.push(", "    else if (false) out.push(", T, "DC-30 AEGIS lists"],
  ["A part taken out is listed", SD, "  for (const p of before) if (!seen.has(keyOf(p))) out.push(", "  for (const p of before) if (false) out.push(", T, "DC-30 AEGIS lists"],
  ["Only Document Control or the author drafts it", SD, "  if (!(can(user, \"manageDocuments\") || user.id === issue.author_id)) throw", "  if (false) throw", T, "DC-30 the author drafts"],
  ["An approved issue is locked", SD, "  if (issue.status !== \"draft\" && issue.status !== \"in_review\") throw new AegisError(\"An approved issue is locked.", "  if (false) throw new AegisError(\"An approved issue is locked.", T, "DC-30 the author drafts"],
  ["The screen says when Claude compared a PDF's words itself", SD, " is a PDF, not written in AEGIS, so Claude compared their words itself: check the line against both.", ".", T, "DC-30 the author drafts"],
  ["A first issue has nothing to compare with", SD, "  if (!current) throw new AegisError(", "  if (false) throw new AegisError(", T, "DC-30 the author drafts"],
  ["The corrected line says Claude drafted it", DOC, "corrected.${drafted ? ` ${draftedSaid(drafted, actor, \"the new line\")}` : \"\"}", "corrected.", T, "DC-30 the author drafts"],
  // DV-13
  ["No one's name is sent with what happened", RD, "    `What happened: ${mask(r.details)}`,\n    `Kind: ${TYPES[d.type]}`,", "    `What happened: ${r.details}`,\n    `Kind: ${TYPES[d.type]}`,", T, "DV-13 its lead"],
  ["Only its lead, its owner and Quality draft it", RD, "  if (!mayInvestigate(user, line)) throw new AegisError(\"The investigation is written by its lead", "  if (false) throw new AegisError(\"The investigation is written by its lead", T, "DV-13 its lead"],
  ["It is classified first", RD, "  if (!line.class) throw new AegisError(\"It is classified first", "  if (false) throw new AegisError(\"It is classified first", T, "DV-13 its lead"],
  ["A planned deviation is not investigated", RD, "  if (line.dev.planned) throw new AegisError(\"A planned deviation is approved, not investigated.\");", "", T, "DV-13 its lead"],
  ["A category that is not one of the six is dropped", RD, "    .filter((b) => b?.category && b.category in CAUSES)", "    .filter((b) => b?.category)", T, "DV-13 its lead"],
  ["The saved method says Claude drafted it", DW, "next.method ? drafted : null, user, \"the method\")", "null, user, \"the method\")", T, "DV-13 its lead"],
  // GEN-11: the conclusion, the answer, the reviews
  ["A complaint's own words are never sent", RD, "Title: ${mask(r.title)}`,\n      line.class ?", "Title: ${mask(r.title)}`, r.details,\n      line.class ?", T, "GEN-11 the conclusion of a complaint"],
  ["Ready to close as its closing screen judges it", RD, "    return !!line.decision && !closeMissing(line).length;", "    return !!line.decision;", T, "GEN-11 the conclusion of a complaint"],
  ["Only an approver who does not own it drafts the conclusion", RD, "  approverOf(user, r, \"closes it\");\n  if (!readyToClose", "  if (!readyToClose", T, "GEN-11 the conclusion of a complaint"],
  ["A closed record is not drafted", RD, "  if (!mayWrite(user) || isEnded(r)) throw", "  if (!mayWrite(user)) throw", T, "GEN-11 the conclusion of a complaint"],
  ["A record whose conclusion is written by hand is not drafted", RD, "  if (!closes) throw new AegisError(\"Its conclusion is written by hand.\");", "  if (!closes) throw new AegisError(\"Its conclusion is written by hand.\".slice(0, 3));", T, "GEN-11 the conclusion of a complaint"],
  ["The closing says Claude drafted it", CW, "\"Complaint closed\", withDrafted(text, drafted, user, \"the conclusion\")", "\"Complaint closed\", text", T, "GEN-11 the conclusion of a complaint"],
  ["The answer is drafted once it is decided", RD, "  if (!line.decision) throw new AegisError(\"The complainant is answered once it is decided.\");", "", T, "GEN-11 the answer to the complainant"],
  ["The complainant's name is never sent with the answer", RD, "    `The complaint, in short: ${mask(r.title)}`,", "    `The complaint, in short: ${mask(r.title)} ${c.from_name} ${c.from_contact} ${r.details}`,", T, "GEN-11 the answer to the complainant"],
  ["Only the replied step says Claude drafted it", CW, "    const drafted = kind === \"replied\" && detail ? input.drafted ?? null : null;", "    const drafted = input.drafted ?? null;", T, "GEN-11 the answer to the complainant"],
  ["Only Quality drafts a log's note", RV, "  if (!can(user, \"manageIssues\")) throw new AegisError(\"Quality reviews the log.\");", "", T, "GEN-11 the note of a monthly review"],
  ["Only the QA Manager drafts the Deviation Log's note", RV, "    if (!can(user, \"approveQuality\")) throw new AegisError(\"The QA Manager reviews the Deviation Log.\");", "", T, "GEN-11 the note of a monthly review"],
  ["The review says Claude drafted the note", CW, "${drafted ? ` ${draftedSaid(drafted, user, \"the note\")}` : \"\"}", "", T, "GEN-11 the note of a monthly review"],
  ["The yearly summary waits for an approved plan", RV, "  if (!planOf(db, year)?.approved_at) throw new AegisError(`There is no approved plan of ${year} to sum up.`);", "", T, "GEN-11 the note of a monthly review"],
  // CC-10
  ["A part already asked about is dropped", CH, ".filter((x) => x?.area && notAsked.includes(x.area as Area) && ", ".filter((x) => x?.area && ", T, "CC-10 AEGIS names"],
  ["A part named twice counts once", CH, " && !seen.has(x.area) && seen.add(x.area))", ")", T, "CC-10 AEGIS names"],
  ["No one's name is sent with the change", CH, "      `The change: ${mask(r.details)}`,", "      `The change: ${r.details}`,", T, "CC-10 AEGIS names"],
  ["Only its owner or Quality checks it", CH, "  if (!(runs(user, r) || isQuality(user))) throw", "  if (false) throw", T, "CC-10 AEGIS names"],
  ["Only while it is assessed", CH, "  if (r.state !== \"assess\") throw", "  if (false) throw", T, "CC-10 AEGIS names"],
  ["A part its type asks for that nobody assesses is named", CH, "ASKED_FOR[c.type].filter((a) => !askedAreas.has(a)).map(", "ASKED_FOR[c.type].filter(() => false).map(", T, "CC-10 AEGIS names"],
  // AU-13
  ["A requirement cited by no number is named", AC, "    if (f.grade !== \"recommendation\" && !/\\d/.test(f.requirement)) own.push(", "    if (false) own.push(", T, "AU-13 AEGIS names"],
  ["A missing conclusion is named", AC, "  if (!a.outcome.trim()) own.push(aegis(\"The report\"", "  if (false) own.push(aegis(\"The report\"", T, "AU-13 AEGIS names"],
  ["A finding Claude names that the report does not have is dropped", AC, "        if (f) points.push(fromClaude(shortName(f), said, href));", "        points.push(fromClaude(f ? shortName(f) : `F${no}`, said, href));", T, "AU-13 AEGIS names"],
  ["No one's name is sent with the findings", AC, "${m(f.text)}", "${f.text}", T, "AU-13 AEGIS names"],
  ["The report is checked once the audit has begun", AC, "  if (!r.step(\"opening\")) throw new AegisError(\"The report is written once the audit has begun.\");", "", T, "AU-13 AEGIS names"],
  ["Its auditors, Quality and its approver check it", AC, "  if (isEnded(r) || !(mayFind(db, user, r) || mayApprove(user, r) || isQuality(user))) throw", "  if (isEnded(r)) throw", T, "AU-13 AEGIS names"],
  ["The checklist is drafted only before the audit begins", AC, "  if (r.step(\"opening\")) throw new AegisError(\"It has begun, so its preparation is never rewritten.\");", "", T, "AU-13 the checklist"],
  ["No one's name is sent with the risks", AC, "    a.risks ? `The risks of the area: ${m(a.risks)}` : \"\",", "    a.risks ? `The risks of the area: ${a.risks}` : \"\",", T, "AU-13 the checklist"],
  ["Only its auditors and Quality draft the checklist", AC, "  if (isEnded(r) || !mayAudit(user, r)) throw", "  if (isEnded(r)) throw", T, "AU-13 the checklist"],
  ["The preparation says Claude drafted the checklist only when it changed", AW, "    const listDrafted = next.checklist && next.checklist !== a.checklist ? drafted : null;", "    const listDrafted = drafted;", T, "AU-13 the checklist"],
  // RC-11
  ["The Authority's letter is kept as evidence", RW, "    if (doc) keepEvidence(db, user, id, null, doc, entry, now);\n    settle(db, id, now);\n  });", "    settle(db, id, now);\n  });", T, "RC-11 the letter"],
  ["The journal says Claude filled the form from the letter, and who checked it", RW, "    const said = filled ? ` Claude (${filled}) filled", "    const said = false ? ` Claude (${filled}) filled", T, "RC-11 the letter"],
  ["The letter box is one the reader may fill", RP, "name=\"letterSays\"", "name=\"reason\"", T, "RC-11 the letter"],
  // GEN-12
  ["A way Claude names that is none of the four is dropped", WI, "const way = WAYS.includes(answer.way as Guess) ? (answer.way as Guess) : null;", "const way = (answer.way as Guess) ?? null;", T, "GEN-12 Claude names"],
  ["Only Quality asks what a report looks like", WI, "  assertCan(user, \"manageIssues\");\n", "", T, "GEN-12 Claude names"],
  ["No one's name is sent with what happened", WI, "${maskPeople(text, knownNames(db))}", "${text}", T, "GEN-12 Claude names"],
  ["What Claude may not know is not guessed without its key", WI, "  const a = needClaude(ask);", "  const a = ask as Ask;", T, "GEN-12 Claude names"],
  ["Harm is known in Arabic too", HW, "|حساسية", "", T, "GEN-12 Claude names"],
  ["A title Claude suggested is said in the journal", "src/lib/report-sort.ts", "    if (input.drafted) tell(db, actorOf(user), id, \"Title suggested by Claude\"", "    if (false) tell(db, actorOf(user), id, \"Title suggested by Claude\"", T, "GEN-12 RP-04 a record opened"],
  // IM-12
  ["At most five lines", ID, ".slice(0, 5).map((p) => fromClaude(", ".map((p) => fromClaude(", T, "IM-12 anyone"],
  ["No one's name, contact or number is sent with the issue", ID, "  const m = (t: string | null | undefined) => maskPeople(String(t ?? \"\"), names)", "  const m = (t: string | null | undefined) => String(t ?? \"\")", T, "IM-12 anyone"],
  ["Its conclusion waits for its actions", ID, "  if (actionsOf(db, id).some((a) => a.status === \"waiting\" || a.status === \"issued\")) throw", "  if (false) throw", T, "IM-12 its conclusion"],
  ["Its conclusion waits for its answers", ID, "  if (missingToClear(db, i).length) throw", "  if (false) throw", T, "IM-12 its conclusion"],
  ["Only who may clear it drafts the conclusion", ID, "  const no = whyNotClose(user, i);\n  if (no) throw new AegisError(no);", "", T, "IM-12 its conclusion"],
  ["The clearing says Claude drafted it", IW, "{ detail: withDrafted(conclusion, drafted, by, \"the conclusion\") }", "{ detail: conclusion }", T, "IM-12 its conclusion"],
  // NV-11
  ["A scan is tried once", SR, "AND NOT EXISTS (SELECT 1 FROM audit_events e", "AND 1 = 1 OR NOT EXISTS (SELECT 1 FROM audit_events e", T, "NV-11 a scan with no words"],
  ["A scan with no words stays a scan", SR, "      if (!words) {", "      if (false) {", T, "NV-11 a scan with no words"],
  ["Without the key the scans wait", SR, "  if (!ask) return `${waiting.length} scans wait: Claude's key is not on this server`;", "  if (!ask) return \"no scan waits\";", T, "NV-11 each night"],
  ["The words read are kept for the search", SR, "      db.prepare(\"UPDATE file_texts SET content = ?, made_at = ? WHERE sha256 = ?\").run(words, nowIso(), s.hash);", "", T, "NV-11 each night"],
  ["A scan is read as a file", SR, "        task: \"read\",", "        task: \"check\",", T, "NV-11 each night"],
];
const dry = process.argv.includes("--dry");
let bad = 0;
for (const [name, file, from, to, test, filter] of B) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  if (dry) continue;
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", test, "-t", filter], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(dry ? (bad ? `${bad} not found once` : `all ${B.length} places found once`) : bad ? `${bad} not proven` : `every fix proven (${B.length})`);
