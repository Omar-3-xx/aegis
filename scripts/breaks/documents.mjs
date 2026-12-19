// Codes of documents still in preparation, named only to those who may open them (1.22.0), the title of a document
// never approved (DC-22, 1.29.0), and Quality's brief of 19 December 2026 (1.34.0): a Word file read safely (DC-23), a
// draft deleted (DC-24), a form written in AEGIS (DC-25) and the request date typed by hand; then what the screen check
// of Quality's own QAS001 and F1 found (a form title's full stop, the form paper's boxes, lines and rule), each broken
// on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const B = [
  ["Folders report names only what the person may open", "src/lib/reports.ts", "          .filter((r) => opensDocument(db, u, r.id)).map", "          .map", "tests/navigator.test.ts", "still in preparation"],
  ["An issue in progress opens only for those who may see it", "src/lib/documents.ts", "  if (open && canSeeIssue(user, open, isReviewerOf(db, user.id, open.id))) return true;", "  if (open) return true;", "tests/navigator.test.ts", "still in preparation"],
  ["An Effective document is named to everyone", "src/lib/documents.ts", "  if (effectiveIssue(db, documentId)) return true;", "  if (false) return true;", "tests/navigator.test.ts", "still in preparation"],
  ["A title is corrected only by Document Control or the author", "src/lib/documents.ts", '  if (!(can(actor, "manageDocuments") || actor.id === issue.author_id)) throw new AegisError("Only Document Control or the author can correct the title.");', "", "tests/documents.test.ts", "DC-22 Document Control or the author"],
  ["A title correction needs a reason", "src/lib/documents.ts", "  const why = requireReason(reason);\n  tx(db, () => {\n    db.prepare(\"UPDATE documents SET title", "  const why = reason;\n  tx(db, () => {\n    db.prepare(\"UPDATE documents SET title", "tests/documents.test.ts", "DC-22 Document Control or the author"],
  ["A title correction keeps the old title", "src/lib/documents.ts", "before: { title: doc.title }, after: { title: wording }", "after: { title: wording }", "tests/documents.test.ts", "DC-22 Document Control or the author"],
  ["The title of an approved document is fixed while a later issue is open", "src/lib/documents.ts", '  if (issuesOf(db, doc.id).some((i) => !["draft", "in_review", "cancelled"].includes(i.status))) {', "  if (false) {", "tests/documents.test.ts", "DC-22 once an issue is approved"],
  ["A draft is deleted only by its author, Document Control or the Quality Approver", "src/lib/documents.ts", '  return can(user, "manageDocuments") || can(user, "approveQuality") || open.author_id === user.id;', "  return true;", "tests/sop-brief.test.ts", "DC-24 its author deletes"],
  ["Deleting a draft needs a reason", "src/lib/documents.ts", "export function deleteDraft(db: Db, user: User, code: string, reason: string): DocumentRow[] {\n  const why = requireReason(reason);", "export function deleteDraft(db: Db, user: User, code: string, reason: string): DocumentRow[] {\n  const why = reason;", "tests/sop-brief.test.ts", "DC-24 its author deletes"],
  ["A document approved once is never deleted", "src/lib/documents.ts", "  if (!neverApproved(db, doc.id)) throw new AegisError(`${doc.code} has been approved,", "  if (false) throw new AegisError(`${doc.code} has been approved,", "tests/sop-brief.test.ts", "DC-24 DC-14 an approved document"],
  ["A deleted draft leaves the master list", "src/lib/documents.ts", "  const rows = register(db).filter((r) => deleted || !r.deleted);", "  const rows = register(db);", "tests/sop-brief.test.ts", "DC-24 its author deletes"],
  ["A Word part is stopped at its limit", "src/lib/word.ts", "inflateRawSync(raw, max ? { maxOutputLength: max } : {})", "inflateRawSync(raw)", "tests/sop-brief.test.ts", "DC-23 a file that is not a Word file"],
  ["A damaged Word file is refused in plain words", "src/lib/sop-import.ts", "    if (error instanceof AegisError) throw error;\n    throw new AegisError(\"That Word file is damaged.", "    throw error;\n    throw new AegisError(\"That Word file is damaged.", "tests/sop-brief.test.ts", "DC-23 a file that is not a Word file"],
  ["A form in AEGIS goes only once its text is complete", "src/lib/pack.ts", '  if (source === "text") return missingParts(latestSopText(db, issue.id)!.text, isWritten(doc.type) ? doc.type : "SOP");', '  if (source === "text") return [];', "tests/sop-brief.test.ts", "DC-25 DC-21 a form written in AEGIS is ready"],
  ["A form changed after its paper stops the approval", "src/lib/pack.ts", "  for (const p of [{ doc, issue: getIssue(db, issueId)! }, ...items]) {", "  for (const p of [{ doc, issue: getIssue(db, issueId)! }]) {", "tests/sop-brief.test.ts", "DC-25 DC-21 a form's text changed"],
  ["The request date is never a later day", "src/lib/pack.ts", "  if (!day || day > today) throw", "  if (!day) throw", "tests/sop-brief.test.ts", "DC-21 the date is typed day first"],
  ["A form title read from Word loses its closing full stop", "src/lib/sop-import.ts", '    .map((f) => ({ ...f, title: f.title.replace(/[\\s.;,:]+$/, "") }))', "    .map((f) => f)", "tests/sop-brief.test.ts", "DC-23 every section is found"],
  ["A choice on a form gets one box per label", "src/paper/paper.ts", "    else if (!marks.length) marks.push({ label: \"\", box: true });", "    else if (!marks.length || marks[marks.length - 1].box) marks.push({ label: \"\", box: true });", "tests/sop-brief.test.ts", "DC-25 a form read from Word prints as the form"],
  ["A line of dots on a form prints as lines to write on", "src/paper/paper.ts", "  } else if (form && WRITE_SPACE.test(line)", "  } else if (false && WRITE_SPACE.test(line)", "tests/sop-brief.test.ts", "DC-25 a form read from Word prints as the form"],
  ["A line of ===== on a form prints as a rule", "src/paper/paper.ts", "      if (form && SEPARATOR.test(line)) {", "      if (false && SEPARATOR.test(line)) {", "tests/sop-brief.test.ts", "DC-25 a form read from Word prints as the form"],
  ["A form's title is printed once", "src/paper/paper.ts", "b.push(...(sole ? [] : [section(i + 1, part.title)])", "b.push(...(false ? [] : [section(i + 1, part.title)])", "tests/sop-brief.test.ts", "DC-25 a form read from Word prints as the form"],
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
  const failed = /\d+ failed/.test(out);
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
