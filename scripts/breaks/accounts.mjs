import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// Each break: [name, file, fixed text, broken text, test file, -t filter]. Run from the worktree copy on the spare.
const U = "src/lib/users.ts", S = "src/lib/staff-link.ts", P = "src/lib/auth/password.ts", D = "src/lib/documents.ts";
const A = "tests/access.test.ts", L = "tests/staff-link.test.ts", N = "tests/navigator.test.ts";
const B = [
  ["1 locked admin not counted", U, "AND u.locked = 0 AND u.id IS NOT ?", "AND u.id IS NOT ?", A, "locked System Administrator does not count"],
  ["2 disabled named only to the right password", U, 'message: good ? "This account is disabled." : GENERIC_REFUSAL', 'message: "This account is disabled."', A, "only the right password learns"],
  ["2 locked named only to the right password", U, 'message: good ? "This account is locked. Ask a System Administrator to unlock it." : GENERIC_REFUSAL', 'message: "This account is locked. Ask a System Administrator to unlock it."', A, "only the right password learns"],
  ["2 wrong password on a disabled account recorded", U, 'is disabled${good ? "" : " (and the password was wrong)"}', "is disabled", A, "only the right password learns"],
  ["3 wrong set-up codes counted and lock", U, "if (row.code_hash !== codeHash) refuseWrongSetupCode(db, hrId, user, now);", 'if (row.code_hash !== codeHash) refuseSetupCode(db, hrId, user, "wrong", now);', A, "five wrong set-up codes"],
  ["3 a locked account takes no set-up code", U, "  if (user.locked) refuseSetupCode(db, hrId, user, \"the account is locked.\", now);\n", "", A, "five wrong set-up codes"],
  ["R1 no one decides the hold on their own account", S, "if (admin.hr_id.toLowerCase() === hold.hrId.toLowerCase()) throw", "if (false) throw", L, "last two System Administrators is held"],
  ["R1 the held leaver is not alerted", S, "Waiting for your decision\".`, hold.hrId);", "Waiting for your decision\".`);", L, "last two System Administrators is held"],
  ["R2 sign-in survives a hash that cannot be made again", U, "    } catch (error) {\n      const why", "    } catch (error) {\n      throw error;\n      const why", A, "cannot be made again"],
  ["R2 at most two hashes at once", P, "if (running >= MAX_HASHES_AT_ONCE) await", "if (false) await", A, "no more than two password hashes"],
  ["3 a new code starts the count again", U, '    db.prepare("UPDATE users SET failed_attempts = 0 WHERE id = ?").run(userId);', "", A, "five wrong set-up codes"],
  ["4 longest session 12 hours", U, " || now - row.created_at > MAX_SESSION_HOURS * 3_600_000", "", A, "after 12 hours"],
  ["5 roles removed with the account", U, 'for (const role of held.filter((r) => r !== "employee")) {', "for (const role of [] as Role[]) {", A, "loses every role but Employee"],
  ["6 present password checked", U, 'if (!(await confirmIdentity(db, user, current, now, "the change of their own password"))) {', "if (false) {", A, "changes their own password"],
  ["6 other sessions ended", U, '"DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?"', '"DELETE FROM sessions WHERE 0 AND user_id = ? AND token_hash IS NOT ?"', A, "changes their own password"],
  ["6 this session kept", U, ".run(user.id, keepToken ? hashToken(keepToken) : null);", ".run(user.id, null);", A, "changes their own password"],
  ["6 recorded", U, 'action: "Password changed", entity: "user"', 'action: "Password saved", entity: "user"', A, "changes their own password"],
  ["7 admin leaver held", S, "if (wouldLeaveTooFewAdmins(db, user.id)) {", "if (false) {", L, "last two System Administrators"],
  ["7 told once while waiting", S, "if (waitingAdminHold(db, hold.hrId)) return;", "", L, "last two System Administrators"],
  ["7 release keeps the two-administrator check", S, "if (user) disableUser(db, actorOf(admin), user.id, hold.leftOn, hold.reason);", "if (user) disableUser(db, SYSTEM, user.id, hold.leftOn, hold.reason);", L, "last two System Administrators"],
  ["7 administrators alerted", S, "alertAdmins(db, `A leaver's account is waiting for you: ${hold.name}`", "void (db, `A leaver's account is waiting for you: ${hold.name}`", L, "last two System Administrators"],
  ["8 today's cost", P, "N: 2 ** 17", "N: 16384", A, "today's cost"],
  ["8 maxmem high enough", P, "{ ...options, maxmem: MAX_MEMORY }", "options", A, "today's cost"],
  ["8 older hash made again", U, "if (needsRehash(stored)) {", "if (false) {", A, "today's cost"],
  ["8 dummy hash at today's cost", P, '"scrypt$131072$8$1$AAAA', '"scrypt$16384$8$1$AAAA', A, "today's cost"],
  ["9 Inspector never reads open issues", D, 'if (can(user, "readOpenIssues")) return true;', 'if (can(user, "readAllIssues")) return true;', A, "Inspector reads Effective and Obsolete"],
  ["9 Navigator of the Inspector", D, 'if (can(user, "readOpenIssues")) return true;', 'if (can(user, "readAllIssues")) return true;', N, "Inspector's Navigator"],
  ["9 Inspector reads Obsolete", D, 'if (issue.status === "obsolete" && can(user, "readAllIssues")) return true;', "if (false) return true;", A, "Inspector reads Effective and Obsolete"],
  ["9 master list: no document in preparation", D, "return rows.filter((r) => released.has(r.id)).map((r) => ({ ...r, open_status: null }));", "return rows;", N, "name no issue in preparation"],
  ["9 master list: no issue in progress named", D, "return rows.filter((r) => released.has(r.id)).map((r) => ({ ...r, open_status: null }));", "return rows.filter((r) => released.has(r.id));", N, "name no issue in preparation"],
  ["9 issue history of the Inspector", D, "return issuesOf(db, documentId).filter((i) => canSeeIssue(user, i, isReviewerOf(db, user.id, i.id)));", "return issuesOf(db, documentId);", N, "name no issue in preparation"],
  ["9 in-progress report refused", "src/lib/reports.ts", 'allowed: (_, u) => can(u, "readOpenIssues"), // AC-07', 'allowed: (_, u) => can(u, "readAllIssues"), // AC-07', N, "name no issue in preparation"],
  ["9 register report through registerFor", "src/lib/reports.ts", "return registerFor(db, u).filter(", "return register(db).filter(", N, "name no issue in preparation"],
  ["9 coming changes hidden", "src/lib/changes.ts", 'if (r.status === "approved" && r.effective_date && open) add(', 'if (r.status === "approved" && r.effective_date && all) add(', N, "name no issue in preparation"],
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
