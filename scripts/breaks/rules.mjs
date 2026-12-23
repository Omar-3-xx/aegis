// Breaks each fix of helper "rules" on purpose, runs the one test that guards it, restores the file, and checks it FAILED.
// Run from a copy of the worktree (never the Windows files): node breaks-rules.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = "tests/locked-rules.test.ts";
const D = "src/lib/store/deviation-schema.ts";
const S = "src/lib/store/schema.ts", R = "src/lib/store/release-schema.ts", C = "src/lib/store/recall-schema.ts", W = "src/lib/nonconformance-work.ts";
const B = [
  ["TR-10 superseded training locked", S, "WHEN OLD.status = 'superseded'", "WHEN 0", "superseded training record is never set to done"],
  ["RL-02 receipt_by covered", R, `WHEN OLD.receipt_at IS NOT NULL AND (\${moved("receipt", "receipt_at", "receipt_by")})`, `WHEN OLD.receipt_at IS NOT NULL AND (\${moved("receipt", "receipt_at")})`, "who checked it and when never change"],
  ["RL-02 receipt lock back to its old form", R, `BEFORE UPDATE ON br_releases\nWHEN OLD.receipt_at IS NOT NULL AND (\${moved("receipt", "receipt_at", "receipt_by")})`, "BEFORE UPDATE OF receipt ON br_releases\nWHEN OLD.receipt_at IS NOT NULL AND NEW.receipt IS NOT OLD.receipt", "who checked it and when never change"],
  ["RC-04 team lock gone", C, "WHEN OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL OR NEW.id IS NOT OLD.id OR NEW.record_id IS NOT OLD.record_id OR NEW.part IS NOT OLD.part\n  OR NEW.user_id IS NOT OLD.user_id OR NEW.added_at IS NOT OLD.added_at", "WHEN 0", "a member leaves once"],
  ["RC-04 leaves once", C, "WHEN OLD.removed_at IS NOT NULL OR ", "WHEN ", "a member leaves once"],
  ["RC-04 stays in the team unless leaving", C, "OR NEW.removed_at IS NULL OR NEW.id", "OR NEW.id", "a member leaves once"],
  ["RC-04 id", C, "OR NEW.id IS NOT OLD.id ", "", "a member leaves once"],
  ["RC-04 record_id", C, "OLD.id OR NEW.record_id IS NOT OLD.record_id ", "OLD.id ", "a member leaves once"],
  ["RC-04 part", C, "OR NEW.part IS NOT OLD.part\n", "\n", "a member leaves once"],
  ["RC-04 user_id", C, "OR NEW.user_id IS NOT OLD.user_id ", "", "a member leaves once"],
  ["RC-04 added_at", C, " OR NEW.added_at IS NOT OLD.added_at", "", "a member leaves once"],
  ["RC-04 the team of a non-conformance report", C, "OR NEW.user_id IS NOT OLD.user_id ", "", "team of a non-conformance report"],
  ["RL-10 lines locked in the store", R, "WHEN (SELECT assessed_at FROM nc_reports WHERE record_id = OLD.record_id) IS NOT NULL", "WHEN 0", "never corrected, through the screen or in the store"],
  ["RL-10 lines locked by saveStock", W, "if (was && line.report.assessed_at) throw", "if (false) throw", "never corrected, through the screen or in the store"],
  ["DV-08 extension from every class, not the last", D, "CASE WHEN EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = ${record} AND c.class <> 'minor') THEN '+30 days' ELSE '+15 days' END", "CASE ${lastClass(record, \"class\")} WHEN 'minor' THEN '+15 days' ELSE '+30 days' END", "keeps its 30 days"],
  // Since schema 20 rebuilds every deviation rule, the new extension rule reaches an old store through 19 and through 20: the break takes it out of both.
  ["19 and 20 migrations replace the extension rule", S, `\${replaceTriggers(DEVIATION_RULES, ["dv_extensions_before_due"])}\n`, "", "store of schema 18", [
    [D, "export const DEVIATIONS_FOUND_IN_CAIRO = `${dropAll(DEVIATION_RULES)}", "export const DEVIATIONS_FOUND_IN_CAIRO = `${dropAll(DEVIATION_RULES).replace(\"DROP TRIGGER IF EXISTS dv_extensions_before_due;\", \"\")}"],
    [D, "${BY_LEAD}\n${DEVIATION_RULES}\n${HAND_RULES}`;", "${BY_LEAD}\n${DEVIATION_RULES.replace(/CREATE TRIGGER dv_extensions_before_due[\\s\\S]*?END;/, \"\")}\n${HAND_RULES}`;"],
  ]],
  ["19 migration adds the training lock", S, "DROP TRIGGER IF EXISTS training_superseded_locked;\n${TRAINING_SUPERSEDED_LOCKED}\n", "", "store of schema 18"],
  ["19 migration replaces the receipt lock", S, `"br_releases_receipt_locked", `, "", "store of schema 18"],
  ["19 migration adds the lines lock", S, `, "nc_lines_assessed_locked"]`, "]", "store of schema 18"],
  ["19 migration adds the team lock", S, `\${replaceTriggers(RECALL_RULES, ["rc_team_locked"])}\n`, "", "store of schema 18"],
];
let bad = 0;
// An entry may carry more places to break at once, [file, from, to] each, for a protection that now holds in more than one.
for (const [name, file, from, to, filter, more = []] of B) {
  const changes = [[file, from, to], ...more];
  const kept = new Map();
  let found = true;
  for (const [f, a, b] of changes) {
    if (!kept.has(f)) kept.set(f, readFileSync(f, "utf8"));
    const text = readFileSync(f, "utf8").replace(/\r\n/g, "\n");
    if (text.split(a).length !== 2) { found = false; break; }
    writeFileSync(f, text.replace(a, () => b));
  }
  if (!found) { for (const [f, was] of kept) writeFileSync(f, was); console.log(`?? ${name}: not found once`); bad++; continue; }
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", T, "-t", filter], { encoding: "utf8" });
  for (const [f, was] of kept) writeFileSync(f, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
