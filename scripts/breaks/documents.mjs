// Codes of documents still in preparation, named only to those who may open them (1.22.0), the title of a document
// never approved (DC-22, 1.29.0), and Quality's brief of 19 December 2026 (1.34.0): a Word file read safely (DC-23), a
// draft deleted (DC-24), a form written in AEGIS (DC-25) and the request date typed by hand; then what the screen check
// of Quality's own QAS001 and F1 found (a form title's full stop, the form paper's boxes, lines and rule); and (1.35.0) any
// document read into the template with Claude and checked against its file (DC-26); each broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const B = [
  ["Folders report names only what the person may open", "src/lib/reports.ts", "          .filter((r) => opensDocument(db, u, r.id)).map", "          .map", "tests/navigator.test.ts", "still in preparation"],
  ["An issue in progress opens only for those who may see it", "src/lib/documents.ts", "  if (open && canSeeIssue(user, open, isReviewerOf(db, user.id, open.id))) return true;", "  if (open) return true;", "tests/navigator.test.ts", "still in preparation"],
  ["An Effective document is named to everyone", "src/lib/documents.ts", "  if (effectiveIssue(db, documentId)) return true;", "  if (false) return true;", "tests/navigator.test.ts", "still in preparation"],
  ["A title is corrected only by Document Control or the author", "src/lib/documents.ts", '  if (!(can(actor, "manageDocuments") || actor.id === issue.author_id)) throw new AegisError("Only Document Control or the author can correct the title.");', "", "tests/documents.test.ts", "DC-22 Document Control or the author"],
  ["A title correction needs a reason", "src/lib/documents.ts", "  const why = requireReason(reason);\n  changing(db, actorOf(actor), issueId, \"Its title was corrected\"", "  const why = reason;\n  changing(db, actorOf(actor), issueId, \"Its title was corrected\"", "tests/documents.test.ts", "DC-22 Document Control or the author"],
  ["A title correction keeps the old title", "src/lib/documents.ts", "before: { title: doc.title }, after: { title: wording }", "after: { title: wording }", "tests/documents.test.ts", "DC-22 Document Control or the author"],
  ["The title of an approved document is fixed while a later issue is open", "src/lib/documents.ts", '  if (issuesOf(db, doc.id).some((i) => !["draft", "in_review", "cancelled"].includes(i.status))) {', "  if (false) {", "tests/documents.test.ts", "DC-22 once an issue is approved"],
  ["A draft is deleted only by its author, Document Control or the Quality Approver", "src/lib/documents.ts", '  return can(user, "manageDocuments") || can(user, "approveQuality") || open.author_id === user.id;', "  return true;", "tests/sop-brief.test.ts", "DC-24 its author deletes"],
  ["Deleting a draft needs a reason", "src/lib/documents.ts", "export function deleteDraft(db: Db, user: User, code: string, reason: string): DocumentRow[] {\n  const why = requireReason(reason);", "export function deleteDraft(db: Db, user: User, code: string, reason: string): DocumentRow[] {\n  const why = reason;", "tests/sop-brief.test.ts", "DC-24 its author deletes"],
  ["A document approved once is never deleted", "src/lib/documents.ts", "  if (!neverApproved(db, doc.id)) throw new AegisError(`${doc.code} has been approved,", "  if (false) throw new AegisError(`${doc.code} has been approved,", "tests/sop-brief.test.ts", "DC-24 DC-14 an approved document"],
  ["A deleted draft leaves the master list", "src/lib/documents.ts", "  const rows = register(db).filter((r) => deleted || !r.deleted);", "  const rows = register(db);", "tests/sop-brief.test.ts", "DC-24 its author deletes"],
  ["A Word part is stopped at its limit", "src/lib/word.ts", "inflateRawSync(raw, max ? { maxOutputLength: max } : {})", "inflateRawSync(raw)", "tests/sop-brief.test.ts", "DC-23 a file that is not a Word file"],
  ["A damaged Word file is refused in plain words", "src/lib/sop-import.ts", "    if (error instanceof AegisError) throw error;\n    throw new AegisError(\"That Word file is damaged.", "    throw error;\n    throw new AegisError(\"That Word file is damaged.", "tests/sop-brief.test.ts", "DC-23 a file that is not a Word file"],
  ["A form in AEGIS goes only once its text is complete", "src/lib/pack.ts", '  if (source === "text") return missingParts(latestSopText(db, issue.id)!.text, writtenKind(doc.type));', '  if (source === "text") return [];', "tests/sop-brief.test.ts", "DC-25 DC-21 a form written in AEGIS is ready"],
  ["A form changed after its paper stops the approval", "src/lib/review-round.ts", "  for (const p of reviewedTogether(db, issueId)) {\n    if (!paperSaysIt(db, p)) throw", "  for (const p of reviewedTogether(db, issueId).slice(0, 1)) {\n    if (!paperSaysIt(db, p)) throw", "tests/sop-brief.test.ts", "DC-25 DC-21 DC-31 a form's text changed"],
  ["The request date is never a later day", "src/lib/pack.ts", "  if (!day || day > today) throw", "  if (!day) throw", "tests/sop-brief.test.ts", "DC-21 the date is typed day first"],
  ["A form title read from Word loses its closing full stop", "src/lib/sop-import.ts", '    .map((f) => ({ ...f, title: f.title.replace(/[\\s.;,:]+$/, "") }))', "    .map((f) => f)", "tests/sop-brief.test.ts", "DC-23 every section is found"],
  ["A choice on a form gets one box per label", "src/paper/paper.ts", "    else if (!marks.length) marks.push({ label: \"\", box: true });", "    else if (!marks.length || marks[marks.length - 1].box) marks.push({ label: \"\", box: true });", "tests/sop-brief.test.ts", "DC-25 a form read from Word prints as the form"],
  ["A line of dots on a form prints as lines to write on", "src/paper/paper.ts", "  } else if (form && WRITE_SPACE.test(line)", "  } else if (false && WRITE_SPACE.test(line)", "tests/sop-brief.test.ts", "DC-25 a form read from Word prints as the form"],
  ["A line of ===== on a form prints as a rule", "src/paper/paper.ts", "      if (form && SEPARATOR.test(line)) {", "      if (false && SEPARATOR.test(line)) {", "tests/sop-brief.test.ts", "DC-25 a form read from Word prints as the form"],
  ["A form's title is printed once", "src/paper/paper.ts", "b.push(...(sole ? [] : [section(i + 1, part.title)])", "b.push(...(false ? [] : [section(i + 1, part.title)])", "tests/sop-brief.test.ts", "DC-25 a form read from Word prints as the form"],
  ["An older Office file is refused in plain words","src/lib/sop-reader.ts","  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) throw new AegisError(OLD_OFFICE);\n","","tests/sop-reader.test.ts","DC-26 a file is known"],
  ["An iPhone photo (HEIC) is refused in plain words","src/lib/sop-reader.ts","  if (ascii(bytes, 4, 8) === \"ftyp\" && /^(heic|heix|hevc|mif1|msf1|heim|heis)$/.test(ascii(bytes, 8, 12))) throw new AegisError(HEIC);\n","","tests/sop-reader.test.ts","DC-26 a file is known"],
  ["A zip that is no Office file is refused","src/lib/sop-reader.ts","    if (names.includes(\"ppt/presentation.xml\")) return { kind: \"pptx\" };\n    throw new AegisError(UNKNOWN);","    if (names.includes(\"ppt/presentation.xml\")) return { kind: \"pptx\" };\n    return { kind: \"docx\" };","tests/sop-reader.test.ts","DC-26 a file is known"],
  ["A Word table reaches Claude as rows, never one cell a line","src/lib/sop-import.ts","      out.push(...tableLines(b));","      out.push(...tableLines(b).flatMap((l) => l.split(\"|\").map((c) => c.trim()).filter(Boolean)));","tests/sop-reader.test.ts","DC-26 a Word file not in the template"],
  ["An empty Excel column is left out","src/lib/sop-reader.ts","(u ? g[i] ?? \"\" : null)","(g[i] ?? \"\")","tests/sop-reader.test.ts","DC-26 an Excel file"],
  ["Slides are read in their own order","src/lib/sop-reader.ts","[...p.keys()].sort((a, b) => Number(/(\\d+)\\.xml$/.exec(a)![1]) - Number(/(\\d+)\\.xml$/.exec(b)![1]))","[...p.keys()].sort()","tests/sop-reader.test.ts","DC-26 a PowerPoint file"],
  ["Nothing that runs in a web page is read","src/lib/sop-reader.ts","for (const tag of [\"script\", \"style\", \"head\", \"template\", \"noscript\", \"svg\"])","for (const tag of [\"style\", \"head\", \"template\", \"noscript\", \"svg\"])","tests/sop-reader.test.ts","DC-26 a CSV file and a web page"],
  ["A PDF with no words is read as a scan","src/lib/sop-reader.ts","words: readable ? found : \"\"","words: found","tests/sop-reader.test.ts","DC-26 a PDF goes to Claude whole"],
  ["Claude is told never to rephrase","src/lib/sop-reader.ts","Never summarise, shorten, rephrase, correct, complete or translate anything, and add nothing of your own. ","","tests/sop-reader.test.ts","DC-26 Claude is asked to copy"],
  ["A line not word for word in the file is listed","src/lib/sop-reader.ts","if (w.length >= 8 && !whole.includes(` ${w} `)) notWord.push","if (false) notWord.push","tests/sop-reader.test.ts","DC-26 what Claude wrote is compared"],
  ["A figure not in the file is listed","src/lib/sop-reader.ts","if (!figures.has(f)) notFigure.push","if (false) notFigure.push","tests/sop-reader.test.ts","DC-26 what Claude wrote is compared"],
  ["A web address not in the file is listed, never refused","src/lib/sop-reader.ts","if (!links.has(l)) notLink.push","if (false) notLink.push","tests/sop-reader.test.ts","DC-26 what Claude wrote is compared"],
  ["A scan says in one line that it cannot be compared","src/lib/sop-reader.ts","  if (!source.words) {\n    return [","  if (false) {\n    return [","tests/sop-reader.test.ts","DC-26 a scan or a photograph cannot be compared"],
  ["A form keeps only how it is filled in and its parts","src/lib/sop-reader.ts","    kind === \"Form\" ? { purpose: answer.purpose, appendices: answer.appendices }\n","    false ? { purpose: answer.purpose, appendices: answer.appendices }\n","tests/sop-reader.test.ts","DC-26 a form keeps only"],
  ["A file that is not a document is refused","src/lib/sop-reader.ts","  if (answer.is_document === false) throw","  if (false) throw","tests/sop-reader.test.ts","DC-26 a form keeps only"],
  ["With no key, reading says so plainly","src/lib/sop-reader.ts","  if (!key) throw new AegisError(said.key);","  if (false) throw new AegisError(said.key);","tests/sop-reader.test.ts","DC-26 with no key on the server"],
  ["One reading at a time for each person","src/lib/sop-reader.ts","  if (asking.has(userId)) throw","  if (false) throw","tests/sop-reader.test.ts","DC-26 one reading at a time"],
  ["Twenty readings an hour","src/lib/sop-reader.ts","  if (recent.length >= PER_HOUR) throw","  if (false) throw","tests/sop-reader.test.ts","DC-26 one reading at a time"],
  ["The audit trail names Claude when Claude placed the text","src/lib/sop-text.ts","(from.with ? `, read from the file ${from.file} and placed in the template by Claude, then checked by its author`","(false ? `, read from the file ${from.file} and placed in the template by Claude, then checked by its author`","tests/sop-reader.test.ts","DC-26 the save of a text Claude placed"],
  ["Only Claude is recorded as Claude","src/lib/sop-text.ts","...(source.with === \"Claude\" ? { with: \"Claude\" as const } : {})","...(source.with ? { with: source.with } : {})","tests/sop-reader.test.ts","DC-26 the save of a text Claude placed"],
  ["Numbering and bullets are not differences","src/lib/sop-reader.ts","    .replace(/^\\s*(\\d{1,2}(\\.\\d{1,2})*[.)]|[-•*]|☐)\\s+/gm, \" \")\n","","tests/sop-reader.test.ts","DC-26 the comparison reads words only"],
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
