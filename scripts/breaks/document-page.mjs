// One page for a document (1.37.0, the ease-of-use audit of 19 December 2026): the Navigator's preview and its record
// lead to the document's own page, which reads the document, says who sees it, and records a read as a read.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const S = "tests/screens.test.ts";
const ONE = "NV-03 DC-08 DC-11 a document has one page";
const PAGE = "app/(app)/documents/[code]/page.tsx";
const VIEW = "DC-22 DC-24 a draft's page";
const B = [
  ["The Navigator's preview leads to the document's page, read there", "app/(app)/navigator/page.tsx", `if (typeof doc === "string" && doc.trim()) redirect(`, `if (false) redirect(`, S, ONE],
  ["The Navigator's record of a document leads to its page", "app/(app)/navigator/document/[code]/page.tsx", "redirect(`/documents/${", "redirect(`/navigator?doc=${", S, ONE],
  ["The document is read on its own page when asked", PAGE, `const reading = !!readable && (await searchParams)?.read === "1";`, "const reading = false;", S, ONE],
  ["The page offers to read the document there", PAGE, "{readable ? (\n            <Link className=\"btn\" href={`/documents/${doc.code}?read=1#read`}>", "{false ? (\n            <Link className=\"btn\" href={`/documents/${doc.code}?read=1#read`}>", S, ONE],
  ["A document is added to Favourites from its page", PAGE, "{inNavigator ? <FavouriteButton", "{false ? <FavouriteButton", S, ONE],
  ["The page says who sees the document", PAGE, `[say("The Effective issue", "الإصدار الساري"), doc.cancelled ?`, `[say("The issue", "الإصدار"), doc.cancelled ?`, S, ONE],
  ["The job titles and folders are shown to Quality only", PAGE, "...(readAll\n                ? ([\n                    [\"Job titles that need it\"", "...(true\n                ? ([\n                    [\"Job titles that need it\"", S, ONE],
  ["A file shown inside its page is opened as a read", "src/lib/openings.ts", `asked.get("view") === "page" ? "read" : "file"`, `false ? "read" : "file"`, S, ONE],
  ["A saved copy is never recorded as a read", "src/lib/openings.ts", `asked.get("download") !== "1" && `, "", S, ONE],
  ["A read is recorded as a read, never a print", "src/lib/documents.ts", `what === "read" ? "Document read on its page" : `, "", S, ONE],
  ["A read stays out of the journal of changes", "src/lib/journal.ts", `"Document read on its page", `, "", S, ONE],
  ["A report row leads to the document's page", "src/lib/reports.ts", "return registerFor(db, u).filter((r) => !dept || r.department === dept).map((r) => ({\n        href: `/documents/${r.code}`,", "return registerFor(db, u).filter((r) => !dept || r.department === dept).map((r) => ({\n        href: `/navigator/document/${r.code}`,", S, ONE],
  // 1.78.0: what can still be done to a draft stands in plain view, for the same people as before.
  ["Correcting the title is not inside a section to open first", PAGE, `          {retitle}\n`, `          <details>{retitle}</details>\n`, S, VIEW],
  ["Deleting the draft is not inside a section to open first", PAGE, `          {deletion}\n`, `          <details>{deletion}</details>\n`, S, VIEW],
  ["The title is offered only to Document Control and the author", PAGE, `&& (controller || open.author_id === user.id) && neverApproved ? (`, `&& neverApproved ? (`, S, VIEW],
  ["The title is not offered once the document was approved", PAGE, `&& (controller || open.author_id === user.id) && neverApproved ? (`, `&& (controller || open.author_id === user.id) ? (`, S, VIEW],
  ["Deleting is not offered while the draft is under review", "src/lib/documents.ts", `if (!open || open.status !== "draft" || underReview(db, doc)) return false;`, `if (!open) return false;`, S, VIEW],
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
