// The access review (1.53.0, AC-13 to AC-15): each rule of the review is broken on purpose, and the test that guards it
// must fail. The database rules are broken as well as the code, since either alone would let a wrong record in. The
// "not a System Administrator" half of who confirms for Quality is not broken here: AC-08 already refuses a System
// Administrator who is also a Quality Approver, in the code and in the database, so no store can hold one.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const A = ["tests/access-review.test.ts", "AC-1"];
const S = ["tests/signature.test.ts", "AC-14 AC-15"];
const V = ["tests/screens.test.ts", "AC-13 AC-14 AC-15"];
const L = "src/lib/access-review.ts";
const DB = "src/lib/store/access-review-schema.ts";
const B = [
  ["Only active accounts are kept in the review", L, `const people = listUsers(db).filter((u) => u.status === "active");\n  if (!people.length) throw`, "const people = listUsers(db);\n  if (!people.length) throw", A],
  ["A person's line manager confirms them, Quality when the manager is not active", L, `return manager && manager.status === "active" && manager.id !== p.id ? manager : null;`, "return manager;", A],
  ["The line managers have 10 working days", L, "export const CONFIRM_WORKING_DAYS = 10;", "export const CONFIRM_WORKING_DAYS = 5;", A],
  ["The next review falls due P-10 months after the last one", L, `return last ? addMonths(last.started_on, num(db, "P-10")) : today;`, "return today;", A],
  ["Only one review is open at a time", L, "  if (open) throw new AegisError(`${open.number} is still open. Close it before starting the next.`);\n", "", A],
  ["The database keeps one review open at a time", DB, "CREATE UNIQUE INDEX ar_reviews_one_open ON ar_reviews(closed_at IS NULL) WHERE closed_at IS NULL;", "", A],
  ["What the review kept is never changed", DB, `WHEN \${moved("review_id", "user_id", "name", "job_title", "department", "roles", "last_sign_in_at", "confirmer_id")}\n  OR`, "WHEN", A],
  ["A review is never deleted", DB, "BEGIN SELECT RAISE(ABORT, 'An access review is never deleted.'); END;", "BEGIN SELECT 1; END;", A],
  ["Nobody confirms their own access", L, "!l.answer && l.user_id !== user.id && (", "!l.answer && (", A],
  ["The database lets only the named confirmer, or Quality, confirm", DB, "WHEN NEW.answered_by IS NOT NULL AND NEW.answered_by IS NOT OLD.confirmer_id", "WHEN 0 AND NEW.answered_by IS NOT NULL AND NEW.answered_by IS NOT OLD.confirmer_id", A],
  ["A confirmation is never changed", DB, "BEGIN SELECT RAISE(ABORT, 'A confirmation in an access review is never changed.'); END;", "BEGIN SELECT 1; END;", A],
  ["A change asked says what must change", L, `const change = a.answer === "change" ? words(a.change, \`what must change in the access of \${l.name}\`) : null;`, `const change = a.answer === "change" ? a.change || "-" : null;`, A],
  ["A confirmation is signed with the person's own password", L, "  sign(\"access review\", r.number, `confirmation of the access of ${countOf(mine.length, \"person\", \"people\")} in ${r.number}`);\n", "", S],
  ["The close is signed with the person's own password", L, "  sign(\"access review\", r.number, `closure of ${r.number}`);\n", "", S],
  ["Another System Administrator records what was done about one's own access", L, `  if (line.user_id === user.id) throw new AegisError("Another System Administrator records what was done about your own access.");\n`, "", A],
  ["A review closes only when nothing is left", L, "  if (left.length) throw new AegisError(`${r.number} cannot close yet. ${left.join(\" \")}`);\n", "", A],
  ["The database closes a review only when nothing is left", DB, "BEGIN SELECT RAISE(ABORT, 'An access review closes only when every person is confirmed and every change asked is answered.'); END;", "BEGIN SELECT 1; END;", A],
  ["Only a Quality Approver who is not a System Administrator closes it", L, `  if (!confirmsForQuality(user)) throw new AegisError("A Quality Approver who is not a System Administrator signs an access review closed.");\n`, "", A],
  ["A line manager sees only their own staff", L, "  if (readsEveryLine(user)) return all;", "  return all;", A],
  ["The review page shows a line manager only their own staff", "app/(app)/people/access-review/[id]/page.tsx", "  const lines = visibleLines(store, user, id);", "  const lines = (await import(\"@/lib/access-review\")).linesOf(store, id);", V],
  ["People leads to the access reviews", "app/(app)/people/page.tsx", `<Link className="btn" href="/people/access-review">`, `<Link className="btn" href="/people">`, V],
  ["A line manager is set only with a reason", "src/lib/users.ts", "  const why = requireReason(reason);\n  const target = getUser(db, userId);\n  if (!target) throw new AegisError(\"Unknown person.\");\n  if (inStaffList", "  const why = reason;\n  const target = getUser(db, userId);\n  if (!target) throw new AegisError(\"Unknown person.\");\n  if (inStaffList", A],
  ["A person in the staff list keeps the line manager Phoenix holds", "src/lib/users.ts", "  if (inStaffList(db, target.hr_id)) {", "  if (false) {", A],
  ["The line manager is an active person", "src/lib/users.ts", "  if (hr && (!manager || manager.status !== \"active\")) throw", "  if (hr && !manager) throw", A],
  ["Nobody is their own line manager", "src/lib/users.ts", "  if (manager && manager.id === target.id) throw new AegisError(\"Nobody is their own line manager.\");\n", "", A],
  ["The person page offers the line manager only for a person added by hand", "app/(app)/people/[id]/page.tsx", "{inStaffList(store, person.hr_id) ? null : (", "{false ? null : (", V],
  ["Home counts who cannot sign before the review starts", L, 'if (!rest) return "Start it:', 'if (true) return "Start it:', A],
  ["Home says when only one confirmer is left without a password", L, 'rest === 1 ? "the last one has"', 'rest === 99 ? "the last one has"', A],
  ["Home shows the count on the start of the review", "src/lib/todo.ts", "detail: startDetail(db),", 'detail: "Start it: each line manager then confirms their staff\'s access",', V],
];
let bad = 0;
for (const [name, file, from, to, [test, filter] = A] of B) {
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
