// The test evidence (CM-01; audit of 18 December 2026, D1 and D3).
//
//   node scripts/evidence.ts run                     `npm run test:evidence`: runs the whole suite and writes
//                                                    validation/results.json, naming the release, the commit,
//                                                    whether anything was uncommitted, and the code's fingerprint.
//   node scripts/evidence.ts check <report.json>     CI: the saved results must be of the running release, list
//                                                    exactly the tests of <report.json> (CI's own run of the
//                                                    suite on this code) and hold no failure.
//   node scripts/evidence.ts check <report.json> --freeze
//                                                    At the freeze: also run on exactly this code, nothing uncommitted.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evidenceProblems, type EvidenceRun, type Results } from "../src/lib/compliance.ts";
import { APP_VERSION } from "../src/lib/version.ts";

const root = process.cwd();
const RESULTS = "validation/results.json";
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1e8 });

/** Every file of the commit by its content, except the results themselves: the same on Windows and Linux, and the
 * same for a squash-merged copy of the same files. */
function codeFingerprint(): string {
  const files = git("ls-tree", "-r", "HEAD").split("\n").filter((line) => line && !line.endsWith(`\t${RESULTS}`));
  return createHash("sha256").update(files.join("\n")).digest("hex").slice(0, 16);
}

function thisCode(): EvidenceRun {
  const changed = git("status", "--porcelain").split("\n").filter((line) => line && !line.endsWith(RESULTS));
  return { release: APP_VERSION, commit: git("rev-parse", "HEAD").trim(), uncommitted: changed.length > 0, code: codeFingerprint() };
}

const [command, report, flag] = process.argv.slice(2);

if (command === "run") {
  const code = thisCode();
  const started = Date.now();
  const vitest = join(root, "node_modules", "vitest", "vitest.mjs");
  const run = spawnSync(process.execPath, [vitest, "run", "--reporter=default", "--reporter=json", `--outputFile=${RESULTS}`], { cwd: root, stdio: "inherit" });
  const results = JSON.parse(readFileSync(join(root, RESULTS), "utf8")) as Results;
  if (!results.startTime || results.startTime < started - 60_000) {
    console.error(`\nThe suite wrote no new results; ${RESULTS} was left as it was.`);
    process.exit(run.status || 1);
  }
  writeFileSync(join(root, RESULTS), JSON.stringify({ ...results, aegis: code }));
  console.log(`\nResults of release ${code.release}, commit ${code.commit.slice(0, 12)}${code.uncommitted ? ", WITH UNCOMMITTED CHANGES" : ""}, written to ${RESULTS}.`);
  process.exit(run.status ?? 1);
} else if (command === "check" && report) {
  const saved = existsSync(join(root, RESULTS)) ? (JSON.parse(readFileSync(join(root, RESULTS), "utf8")) as Results) : null;
  const ran = JSON.parse(readFileSync(report, "utf8")) as Results;
  const freeze = flag === "--freeze";
  const problems = evidenceProblems(saved, ran, { release: APP_VERSION, code: codeFingerprint(), freeze });
  for (const p of problems) console.error(`✗ ${p}`);
  if (problems.length) {
    console.error("\nThe saved test evidence does not match this code. Run `npm run test:evidence` on it and commit validation/results.json.");
    process.exit(1);
  }
  const run = saved!.aegis!;
  const same = run.code === codeFingerprint() && !run.uncommitted;
  console.log(`The saved results are of release ${run.release} and list exactly the ${ran.testResults?.reduce((n, f) => n + f.assertionResults.length, 0)} tests that run, all passed${same ? ", run on exactly this code." : "."}`);
  if (!same && !freeze) console.log("They were not run on exactly this code: at the freeze, run them again on the frozen commit.");
} else {
  console.error("Usage: node scripts/evidence.ts run | check <report.json> [--freeze]");
  process.exit(2);
}
