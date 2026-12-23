// Breaks each fix of the "backup" helper (BR-01 to BR-04 minor findings) on purpose and checks its test FAILS.
// Run from a copy of the worktree on the spare laptop: node breaks-backup.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = "tests/backup.test.ts", S = "src/lib/store-health.ts", B = "src/lib/backup.ts";
const FILES = "after its first backup";
const NIGHT = "each stored file is hashed";
const DISK = "BR-01 every night the free space";
const COPY_OK = "BR-03 BR-04 the restore test takes";
const COPY_BAD = "BR-03 BR-04 a copy away";
const off = "(() => {})";
const X = [
  ["BR-02 changed file found", S, "if (sha256(bytes) !== f.sha256) changed.push(", "if (false) changed.push(", FILES],
  ["BR-02 missing file found", S, "if (!existsSync(path)) { missing.push(", "if (!existsSync(path)) { if (0) missing.push(", FILES],
  ["BR-02 problem recorded", S, "    recordEvent(db, SYSTEM, {\n      action: \"Stored file changed or missing\"", `    ${off}(db, SYSTEM, {\n      action: "Stored file changed or missing"`, FILES],
  ["BR-02 administrators alerted", S, "alertTamper(db, \"A stored file was changed or is missing\"", `${off}(db, "A stored file was changed or is missing"`, FILES],
  ["BR-02 the step fails", S, "throw new Error(`${problems.length} of", "if (0) throw new Error(`${problems.length} of", FILES],
  ["BR-02 clean night recorded", S, "recordEvent(db, SYSTEM, { action: \"Stored files checked\"", `${off}(db, SYSTEM, { action: "Stored files checked"`, NIGHT],
  ["BR-01 below 15% warns", S, "share < LOW_SPACE_SHARE || ", "", DISK],
  ["BR-01 below 2 GB warns", S, " || free < LOW_SPACE_BYTES", "", DISK],
  ["BR-01 exactly 15% does not warn", S, "share < LOW_SPACE_SHARE", "share <= LOW_SPACE_SHARE", DISK],
  ["BR-01 exactly 2 GB does not warn", S, "free < LOW_SPACE_BYTES", "free <= LOW_SPACE_BYTES", DISK],
  ["BR-01 the 15% limit", S, "LOW_SPACE_SHARE = 0.15", "LOW_SPACE_SHARE = 0.10", DISK],
  ["BR-01 the 2 GB limit", S, "LOW_SPACE_BYTES = 2 * 1024 ** 3", "LOW_SPACE_BYTES = 1 * 1024 ** 3", DISK],
  ["BR-01 administrators warned", S, "alertAdmins(db, \"The disk of AEGIS", `${off}(db, "The disk of AEGIS`, DISK],
  ["BR-01 night recorded", S, "  recordEvent(db, SYSTEM, {\n    action: low ?", `  ${off}(db, SYSTEM, {\n    action: low ?`, DISK],
  ["BR-01 a low disk fails the night", S, "throw new Error(`the disk is nearly full", "if (0) throw new Error(`the disk is nearly full", DISK],
  ["BR-01 real disk read", S, "free: Number(s.bavail) * Number(s.bsize)", "free: 0", DISK],
  ["BR-04 copy is restored and checked", B, "checks = checkRestore(db, {\n      manifest,\n      dbBytes: () => entries.get(\"aegis.db\")!,", "checks = { chainOk: true, filesOk: true, countsOk: true }; if (0) checkRestore(db, {\n      manifest,\n      dbBytes: () => entries.get(\"aegis.db\")!,", COPY_BAD],
  ["BR-04 files read from the copy", B, "fileBytes: (hash) => entries.get(`files/${hash}`) ?? null,", "fileBytes: () => null,", COPY_OK],
  ["BR-04 changed file in the copy", B, "return !bytes || sha256(bytes) !== r.sha256;", "return !bytes;", COPY_BAD],
  ["BR-04 missing file in the copy", B, "return !bytes || sha256(bytes) !== r.sha256;", "return !!bytes && sha256(bytes) !== r.sha256;", COPY_BAD],
  ["BR-04 counts of the copy", B, "countsOk = differences.length === 0;", "countsOk = true;", COPY_BAD],
  ["BR-04 live chain reaches the copy", B, "chainOk = chain.ok && liveChain.ok;", "chainOk = chain.ok;", COPY_BAD],
  ["BR-04 failure alerts", B, "if (!passed) alertAdmins(db, failSubject,", "if (0) alertAdmins(db, failSubject,", COPY_BAD],
  ["BR-03 swapped database fails (host and copy)", B, "const passed = dbOk && chainOk && filesOk && countsOk;", "const passed = chainOk && filesOk && countsOk;", "swapped for another"],
  ["BR-03 database checksum decides", B, "dbOk = sha256(readFileSync(target)) === manifest.dbSha256;", "dbOk = true; if (0) notes.push(\"x\");", "swapped for another"],
  ["BR-04 unreadable copy said so", B, "notes.push(`${file} could not be read", "if (0) notes.push(`${file} could not be read", COPY_BAD],
];
let bad = 0;
for (const [name, file, from, to, filter] of X) {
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
