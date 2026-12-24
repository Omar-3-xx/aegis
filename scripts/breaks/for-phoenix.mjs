// What Human Resources reads of AEGIS in Phoenix (1.79.0, SL-08 and SL-09): what a leaver still has, and the days of audits
// and training. Each part is broken on purpose, its test is run, the file is restored, and the test must FAIL.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const FP = "src/lib/for-phoenix.ts", CO = "src/lib/copies.ts", RT = "app/api/phoenix/hr/route.ts", T = "tests/for-phoenix.test.ts";
const COPIES = "SL-08 a leaver's printed copies", NAME = "SL-08 what stands in their name", REVIEW = "SL-08 a review that waits", AUDIT = "SL-09 an audit is given", PLAN = "SL-09 a day of the approved", ONLY = "SL-08 SL-01 it is given";
const B = [
  // Who is a leaver, and what they keep
  ["1 somebody who stays is in the list", FP, `.filter((u) => u.status !== "active" || going.has(u.hr_id.toLowerCase()))`, "", COPIES],
  ["2 somebody whose day is written is not in it before that day", FP, ` || going.has(u.hr_id.toLowerCase())`, "", COPIES],
  ["3 somebody whose account is closed is not in it", FP, `u.status !== "active" || going`, `u.status === "active" && going`, COPIES],
  ["4 a leaver with nothing is left out", FP, `  work: workInNameOf(db, u.id),\n}));`, `  work: workInNameOf(db, u.id),\n})).filter((l) => l.copies.length + l.work.length > 0);`, COPIES],
  ["5 a copy handed back is still theirs", CO, `AND c.prints > 0 AND c.state IN ('issued', 'received')", userId)`, `AND c.prints > 0", userId)`, COPIES],
  ["6 where a copy is kept is left out", FP, "place: c.place", `place: ""`, COPIES],
  // The work in their name
  ["7 the work is read from their To Do, which is empty once they left", FP, "  work: workInNameOf(db, u.id),", `  work: (db.prepare("SELECT status FROM users WHERE id = ?").get(u.id) as { status: string }).status === "active" ? workInNameOf(db, u.id) : [],`, NAME],
  ["8 a closed record waits for a new owner", FP, ".filter((r) => !isEnded(r)).map((r): HeldWork", ".map((r): HeldWork", NAME],
  ["9 an action that was done waits for a new owner", FP, "a.owner_id = ? AND a.status = 'open'", "a.owner_id = ?", NAME],
  ["10 an action of theirs on somebody else's record is not seen", FP, "return [...records, ...actions, ", "return [...records, ", NAME],
  ["11 a review that was given still waits, and one passed on too", FP, '${waits("r")} AND', "", REVIEW],
  ["12 a review passed on still stands in the name of whoever had it", FP, '${waits("r")}', "r.responded_at IS NULL", REVIEW],
  ["13 a review is nobody's", FP, ", ...writing, ...reviews]", ", ...writing]", REVIEW],
  ["14 a draft in review is not its writer's", FP, "i.status IN ('draft', 'in_review')", "i.status = 'draft'", REVIEW],
  // The days
  ["15 an audit is given before its notice", FP, "a.type = 'inspection' OR EXISTS", "1 OR EXISTS", AUDIT],
  ["16 an audit that was withdrawn is given", FP, " AND r.state NOT IN ('withdrawn', 'cancelled')", "", AUDIT],
  ["17 whoever is audited is not named", FP, "[a.auditee_id, ...auditTeam(db, id)", "[...auditTeam(db, id)", AUDIT],
  ["18 whoever audits is not named", FP, "[a.auditee_id, ...auditTeam(db, id).map((t) => t.user_id)]", "[a.auditee_id]", AUDIT],
  ["19 somebody who left is needed by an audit", FP, "WHERE id = ? AND status = 'active'", "WHERE id = ?", AUDIT],
  ["20 an audit of last year is still given", FP, "WHERE COALESCE(a.ends_on, a.starts_on) >= ?", "WHERE ? <> ''", AUDIT],
  ["21 only the first day of an audit is given", FP, "to: a.ends_on ?? a.starts_on!", "to: a.starts_on!", AUDIT],
  ["22 why an audit is held is said", FP, `a.type === "inspection" ? TYPES.inspection : "Audit"`, "TYPES[a.type as keyof typeof TYPES]", AUDIT],
  ["23 a day of a plan nobody approved is given", FP, "p.status <> 'draft' AND ", "", PLAN],
  ["24 a training that was cancelled is given", FP, "i.cancelled = 0 AND ", "", PLAN],
  ["25 a training held on another day is given on the planned one", FP, "COALESCE(i.held_on, i.planned_on) AS day", "i.planned_on AS day", PLAN],
  // Whom it is given to, and what it says
  ["26 anybody may ask", RT, `if (!isPhoenix(request.headers.get("authorization")))`, "if (!isPhoenix(request.headers.get(\"authorization\")) && false)", ONLY],
  ["27 the answer is kept on its way", RT, `"Cache-Control": "no-store"`, `"Cache-Control": "public, max-age=600"`, ONLY],
  ["28 what a record is about is in the answer", FP, "SELECT kind, number, state FROM qa_records", "SELECT kind, number || ' ' || title AS number, state FROM qa_records", ONLY],
  ["29 giving the answer writes in AEGIS", FP, "=> ({ at: nowIso(now), ", `=> ({ at: String(db.prepare("UPDATE users SET job_title = job_title").run().changes), `, ONLY],
];
const only = (process.argv[2] ?? "").split(",").filter(Boolean);
let bad = 0;
for (const [name, file, from, to, filter] of B.filter(([n]) => !only.length || only.includes(n.split(" ")[0]))) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", T, "-t", filter], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
