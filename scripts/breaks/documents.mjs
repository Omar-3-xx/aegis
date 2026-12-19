// Codes of documents still in preparation, named only to those who may open them (1.22.0), and the title of a document
// never approved (DC-22, 1.29.0), each broken on purpose.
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
