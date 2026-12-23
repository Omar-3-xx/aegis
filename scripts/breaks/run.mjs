// The record of the protections (audit of 18 December 2026, AGENTS.md section 5): each script here breaks a fix on
// purpose, runs the test that guards it, puts the file back, and the test must FAIL. This runs every script and keeps
// what it saw in validation/protections.json, with the release and the commit it was run on.
// Run it from a clean clone of the committed code, never in a working folder: node scripts/breaks/run.mjs
// node scripts/breaks/run.mjs 3 shares the scripts between three copies of the same commit, which run at the same time.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const here = "scripts/breaks";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const before = git("status", "--porcelain");
if (before) throw new Error("Run it on a clean clone: something is uncommitted.\n" + before);
const release = JSON.parse(readFileSync("package.json", "utf8")).version;
const every = readdirSync(here).filter((f) => f.endsWith(".mjs") && f !== "run.mjs").sort();
const provenIn = (breaks) => breaks.filter((b) => b.result.startsWith("its test failed")).length;
/** What one script saw. */
function readBreaks(script, out) {
  const breaks = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^(OK  |MISS|\?\?) (.+?): (.*)$/);
    if (m) breaks.push({ protection: m[2], result: m[1] === "OK  " ? "its test failed, as it must" : m[1] === "MISS" ? "its test still passed" : "the fix was not found", tests: m[3] });
  }
  console.log(`${script}: ${provenIn(breaks)} of ${breaks.length} proven`);
  return { script: `${here}/${script}`, breaks };
}
/** A test that is only slow, because others run beside it, must never pass for one that failed: it gets longer here,
 * and one that still runs out of time is named (vitest.config.ts). */
const late = join(mkdtempSync(join(tmpdir(), "aegis-breaks-")), "out-of-time.txt");
const env = { ...process.env, AEGIS_OUT_OF_TIME: late };

/** One copy of the commit works through its scripts, one after the other. */
async function inCopy(folder, scripts) {
  git("worktree", "add", "-q", "--detach", folder, "HEAD");
  // The packages are shared; what a test tool keeps for itself is not.
  mkdirSync(join(folder, "node_modules"));
  for (const e of readdirSync("node_modules")) if (!/^\.(vite|vitest|cache|vite-temp)$/.test(e)) symlinkSync(realpathSync(join("node_modules", e)), join(folder, "node_modules", e));
  const areas = [];
  for (const script of scripts) {
    const out = await new Promise((done, fail) => {
      const p = spawn("node", [join(here, script)], { cwd: folder, env });
      let said = "";
      for (const s of [p.stdout, p.stderr]) s.setEncoding("utf8").on("data", (d) => (said += d));
      p.on("error", fail).on("close", () => done(said));
    });
    areas.push(readBreaks(script, out));
  }
  if (execFileSync("git", ["status", "--porcelain"], { cwd: folder, encoding: "utf8" }).trim()) throw new Error("A break script left a file changed. Nothing is recorded.");
  return areas;
}

const copies = Math.min(Math.max(Number(process.argv[2] ?? 1), 1), every.length);
let areas = [];
if (copies === 1) {
  for (const script of every) {
    const r = spawnSync("node", [join(here, script)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env });
    areas.push(readBreaks(script, r.stdout + r.stderr));
  }
} else {
  // The longest scripts are handed out first, each to the copy with the least to do.
  const long = (f) => (readFileSync(join(here, f), "utf8").match(/^ {2}\["/gm) ?? []).length;
  const shares = Array.from({ length: copies }, (_, i) => ({ folder: resolve("..", `breaks-${process.pid}-${i + 1}`), scripts: [], n: 0 }));
  for (const f of [...every].sort((a, b) => long(b) - long(a))) {
    const share = shares.reduce((least, s) => (s.n < least.n ? s : least));
    share.scripts.push(f);
    share.n += long(f);
  }
  try {
    areas = (await Promise.all(shares.map((s) => inCopy(s.folder, s.scripts)))).flat().sort((a, b) => (a.script < b.script ? -1 : 1));
  } finally {
    for (const s of shares) {
      rmSync(join(s.folder, "node_modules"), { recursive: true, force: true });
      spawnSync("git", ["worktree", "remove", "--force", s.folder]);
    }
  }
}
if (areas.length !== every.length) throw new Error("Not every script was run. Nothing is recorded.");
if (git("status", "--porcelain")) throw new Error("A break script left a file changed. Nothing is recorded.");
const all = areas.flatMap((a) => a.breaks);
const proven = provenIn(all);
const outOfTime = existsSync(late) ? readFileSync(late, "utf8").trim().split("\n") : [];
writeFileSync("validation/protections.json", JSON.stringify({
  document: "The protections, each broken on purpose",
  release, commit: git("rev-parse", "HEAD"), ranAt: new Date().toISOString(),
  total: all.length, proven, ...(outOfTime.length > 0 && { outOfTime }), areas,
}, null, 2) + "\n");
console.log(proven === all.length ? `every one of ${all.length} protections proven` : `${all.length - proven} of ${all.length} NOT proven`);
if (outOfTime.length > 0) console.log(`${outOfTime.length} tests ran out of time, which proves nothing; prove these again on a quiet machine:\n${outOfTime.join("\n")}`);
process.exit(proven === all.length && outOfTime.length === 0 ? 0 : 1);
