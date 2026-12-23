// The record of the protections (audit of 18 December 2026, AGENTS.md section 5): each script here breaks a fix on
// purpose, runs the test that guards it, puts the file back, and the test must FAIL. This runs every script and keeps
// what it saw in validation/protections.json, with the release and the commit it was run on.
// Run it from a clean clone of the committed code, never in a working folder: node scripts/breaks/run.mjs
// node scripts/breaks/run.mjs 3 shares the scripts between three copies of the same commit, which run at the same time.
// On several machines: node scripts/breaks/run.mjs share 2 12 runs the second of twelve shares and keeps what it saw in
// breaks-share-2.json; node scripts/breaks/run.mjs join <folder> makes the record of all of them, only when they are of
// this very commit and every script is among them.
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

/** The longest scripts are handed out first, each to the share with the least to do. */
function sharesOf(n) {
  const long = (f) => (readFileSync(join(here, f), "utf8").match(/^ {2}\["/gm) ?? []).length;
  const shares = Array.from({ length: n }, () => ({ scripts: [], n: 0 }));
  for (const f of [...every].sort((a, b) => long(b) - long(a))) {
    const share = shares.reduce((least, s) => (s.n < least.n ? s : least));
    share.scripts.push(f);
    share.n += long(f);
  }
  return shares.map((s) => s.scripts);
}
const ran = (scripts) => scripts.map((script) => {
  const r = spawnSync("node", [join(here, script)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env });
  return readBreaks(script, r.stdout + r.stderr);
});
const tooLate = () => (existsSync(late) ? readFileSync(late, "utf8").trim().split("\n") : []);

const [how, one, other] = process.argv.slice(2);
if (how === "share") {
  const seen = { release, commit: git("rev-parse", "HEAD"), areas: ran(sharesOf(Number(other))[Number(one) - 1]) };
  if (git("status", "--porcelain")) throw new Error("A break script left a file changed. Nothing is recorded.");
  writeFileSync(`breaks-share-${one}.json`, JSON.stringify({ ...seen, outOfTime: tooLate() }));
  process.exit(0);
}

const copies = how === "join" ? 0 : Math.min(Math.max(Number(how ?? 1), 1), every.length);
let areas = [], outOfTime = [];
if (how === "join") {
  for (const f of readdirSync(one, { recursive: true }).map(String).filter((x) => /breaks-share-\d+\.json$/.test(x))) {
    const s = JSON.parse(readFileSync(join(one, f), "utf8"));
    if (s.commit !== git("rev-parse", "HEAD") || s.release !== release) throw new Error(`${f} is of ${s.commit.slice(0, 7)}, not of this commit. Nothing is recorded.`);
    areas.push(...s.areas);
    outOfTime.push(...s.outOfTime);
  }
  areas.sort((a, b) => (a.script < b.script ? -1 : 1));
  if (new Set(areas.map((a) => a.script)).size !== areas.length) throw new Error("A script is there twice. Nothing is recorded.");
} else if (copies === 1) {
  areas = ran(every);
} else {
  const shares = sharesOf(copies).map((scripts, i) => ({ folder: resolve("..", `breaks-${process.pid}-${i + 1}`), scripts }));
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
if (how !== "join") outOfTime = tooLate();
writeFileSync("validation/protections.json", JSON.stringify({
  document: "The protections, each broken on purpose",
  release, commit: git("rev-parse", "HEAD"), ranAt: new Date().toISOString(),
  total: all.length, proven, ...(outOfTime.length > 0 && { outOfTime }), areas,
}, null, 2) + "\n");
console.log(proven === all.length ? `every one of ${all.length} protections proven` : `${all.length - proven} of ${all.length} NOT proven`);
if (outOfTime.length > 0) console.log(`${outOfTime.length} tests ran out of time, which proves nothing; prove these again on a quiet machine:\n${outOfTime.join("\n")}`);
process.exit(proven === all.length && outOfTime.length === 0 ? 0 : 1);
