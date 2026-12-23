// Every link shown to a person opens for them, and the head of a screen holds on a tablet (1.78.1): faults found by opening
// the demonstration company screen by screen as each role. Each fix is broken on purpose, and the test beside it
// must fail.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const E = "tests/every-page.test.ts", S = "tests/screens.test.ts", CSS = "app/globals.css", USERS = "src/lib/users.ts";
const RIGHT = `readTraining: ["document_controller", "quality_approver", "inspector", "system_admin"]`;
const LESS = `readTraining: ["document_controller", "quality_approver", "inspector"]`;
const COPIES = "app/(app)/documents/[code]/copies/page.tsx", ONE = "app/(app)/documents/copies/[id]/page.tsx", NC = "app/(app)/navigator/nonconformance/page.tsx";
const STAMPS = `const quality = can(user, "takeBackCopies");`, WIDE = `const quality = can(user, "manageIssues");`;
const HEAD = "the last two of the ease-of-use audit";
const B = [
  // A System Administrator opens a person's training record
  ["1 the names in Training lead a System Administrator to nothing", USERS, RIGHT, LESS, E, "no screen breaks for Mariam Adel"],
  ["2 a System Administrator is refused a person's training record", USERS, RIGHT, LESS, "tests/access.test.ts", "a System Administrator holds every right"],
  ["3 a System Administrator is refused the Word copy of a training record", USERS, RIGHT, LESS, "tests/export.test.ts", "only the roles holding the export right"],
  ["4 the list of certificates leaves a System Administrator out", "src/lib/training-attempts.ts", `const everyone = can(viewer, "readTraining") ? 1 : 0;`, `const everyone = can(viewer, "readTraining") && !can(viewer, "manageUsers") ? 1 : 0;`, "tests/training-tests.test.ts", "TR-18 it is seen by"],
  ["5 a colleague opens anybody's training record", "src/lib/training.ts", `if (can(viewer, "readTraining")) return true;`, `return true;`, "tests/access.test.ts", "a System Administrator holds every right"],
  // Printed copies: what only Quality records is offered to Quality alone
  ["6 a System Administrator is shown the way to the scan page", COPIES, STAMPS, WIDE, E, "no screen breaks for Mariam Adel"],
  ["7 a System Administrator is offered to take copies back and to destroy them", COPIES, STAMPS, WIDE, S, "a System Administrator reads every printed copy"],
  ["8 a System Administrator is offered it on the page of one copy", ONE, STAMPS, WIDE, S, "a System Administrator reads every printed copy"],
  ["14 the copies of a document open where the document itself does not", COPIES, `if (!opensDocument(store, user, doc.id)) notFound();`, ``, E, "no screen breaks for Ahmed Lotfy"],
  ["15 the training matrix leads the Inspector to a document that is not in use yet", "app/(app)/training/matrix/page.tsx", `.filter((d) => opensDocument(store, user, d.id))`, ``, E, "no screen breaks for Ahmed Lotfy"],
  // The statement of non-conforming stock
  ["9 an employee is shown a report that does not open to them", NC, `{can(user, "readEveryIssue") ? <> <Link`, `{user ? <> <Link`, E, "no screen breaks for Salma Nabil"],
  ["10 Quality loses the way to the statement", NC, `{can(user, "readEveryIssue") ? <> <Link`, `{!user ? <> <Link`, S, "the statement of non-conforming stock is offered"],
  // The head of a screen
  ["11 a tablet held upright keeps the head of a wide screen", CSS, `@media (max-width: 900px) {\n  .bar-in {\n    padding: 0 14px;`, `@media (max-width: 720px) {\n  .bar-in {\n    padding: 0 14px;`, S, HEAD],
  ["12 the mark is squeezed into a column of letters", CSS, `  flex-shrink: 100000;\n  min-width: 170px;\n`, ``, S, HEAD],
  ["13 a long name of a person pushes the head sideways", CSS, `  overflow: hidden;\n  text-overflow: ellipsis;\n}\n.who .me:hover b {`, `}\n.who .me:hover b {`, S, HEAD],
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
