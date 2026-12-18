// The record of the protections (audit of 18 December 2026, AGENTS.md section 5): each script here breaks a fix on
// purpose, runs the test that guards it, puts the file back, and the test must FAIL. This runs every script and keeps
// what it saw in validation/protections.json, with the release and the commit it was run on.
// Run it from a clean clone of the committed code, never in a working folder: node scripts/breaks/run.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const here = "scripts/breaks";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const before = git("status", "--porcelain");
if (before) throw new Error("Run it on a clean clone: something is uncommitted.\n" + before);
const release = JSON.parse(readFileSync("package.json", "utf8")).version;
const scripts = readdirSync(here).filter((f) => f.endsWith(".mjs") && f !== "run.mjs").sort();
const areas = [];
for (const script of scripts) {
  const r = spawnSync("node", [join(here, script)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const breaks = [];
  for (const line of (r.stdout + r.stderr).split("\n")) {
    const m = line.match(/^(OK  |MISS|\?\?) (.+?): (.*)$/);
    if (m) breaks.push({ protection: m[2], result: m[1] === "OK  " ? "its test failed, as it must" : m[1] === "MISS" ? "its test still passed" : "the fix was not found", tests: m[3] });
  }
  areas.push({ script: `${here}/${script}`, breaks });
  console.log(`${script}: ${breaks.filter((b) => b.result.startsWith("its test failed")).length} of ${breaks.length} proven`);
}
if (git("status", "--porcelain")) throw new Error("A break script left a file changed. Nothing is recorded.");
const all = areas.flatMap((a) => a.breaks);
const proven = all.filter((b) => b.result.startsWith("its test failed")).length;
writeFileSync("validation/protections.json", JSON.stringify({
  document: "The protections, each broken on purpose",
  release, commit: git("rev-parse", "HEAD"), ranAt: new Date().toISOString(),
  total: all.length, proven, areas,
}, null, 2) + "\n");
console.log(proven === all.length ? `every one of ${all.length} protections proven` : `${all.length - proven} of ${all.length} NOT proven`);
process.exit(proven === all.length ? 0 : 1);
