// Puts the committed main of this folder on the host, then waits until the site says it runs that version.
// Refuses unless the folder is clean, on main, and linked to the AEGIS project on the host, never to another project.
//
// BR-08: before anything is uploaded the host takes a backup, the backup is brought here, and the update is rehearsed on
// it (scripts/rehearse.ts). An update that would change or lose one row is never uploaded.
//
// Run:  node scripts/deploy.mjs https://<the site's address>
//         [--lists-change "<why>"]   the update means to change what people have on Home
//         [--rehearse-only]          the backup and the rehearsal, and nothing is uploaded
//         [--back <commit>]          going back: puts an earlier commit of main on the host, after the same backup and rehearsal
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const PROJECT = "aegis";
const args = process.argv.slice(2);
const site = args[0]?.replace(/\/$/, "");
if (!site?.startsWith("http")) throw new Error("Give the site's address: node scripts/deploy.mjs https://...");
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const back = option("--back");
const why = option("--lists-change");

const run = (command, list, more = {}) => execFileSync(command, list, { encoding: "utf8", shell: process.platform === "win32" && command === "railway", maxBuffer: 1024 ** 3, ...more }).trim();

if (run("git", ["status", "--porcelain"])) throw new Error("Commit everything first: only a committed version is deployed.");
if (run("git", ["branch", "--show-current"]) !== "main") throw new Error("Deploy from main only.");
const status = JSON.parse(run("railway", ["status", "--json"]));
if (status.name !== PROJECT) throw new Error(`This folder is linked to "${status.name}", not ${PROJECT}. Nothing was deployed.`);

const target = run("git", ["rev-parse", "--short=12", back ?? "HEAD"]);
if (back && spawnSync("git", ["merge-base", "--is-ancestor", target, "HEAD"]).status !== 0) throw new Error(`${back} is not an earlier commit of main.`);
const live = await fetch(`${site}/api/healthz`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
if (!live?.revision && !back) throw new Error(`${site} does not say which commit it runs. Look at it first; to go back, name the commit with --back.`);
console.log(`The site runs ${live?.revision ?? "nothing that answers"}; ${back ? "going back to" : "updating to"} ${target}.`);

// Everything of the rehearsal is in one temporary folder, deleted at the end: it holds a copy of the record. One left by
// a run that was stopped is deleted first.
for (const left of readdirSync(tmpdir()).filter((f) => /^aegis-(deploy|rehearsal)-/.test(f))) rmSync(join(tmpdir(), left), { recursive: true, force: true });
const work = mkdtempSync(join(tmpdir(), "aegis-deploy-"));
const codeOf = (revision) => {
  const folder = join(work, revision);
  mkdirSync(folder);
  const tar = join(work, `${revision}.tar`);
  run("git", ["archive", "--format=tar", "-o", tar, revision]);
  // The archive is named from inside its folder: a tar that reads "F:" as a computer's name would look for it on the network.
  run("tar", ["-xf", join("..", `${revision}.tar`)], { cwd: folder });
  return folder;
};
const host = (command) => {
  const git = "C:/Program Files/Git/usr/bin/ssh.exe";
  const ssh = process.platform === "win32" && existsSync(git) ? git : "ssh";
  return run(ssh, ["-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "ConnectTimeout=30", "-i", process.env.AEGIS_HOST_KEY ?? join(homedir(), ".ssh", "railway_phoenix_ed25519"),
    process.env.AEGIS_HOST ?? "a8b13d44-be3e-4b1d-bb21-95f11130f897@ssh.railway.com", "bash -s"], { input: `cd /app && ${command}`, stdio: ["pipe", "pipe", "inherit"] });
};

try {
  console.log("Backup on the host ...");
  console.log(`  ${host("node scripts/backup.ts").split("\n").at(-1)}`);
  const zip = join(work, "live.zip");
  writeFileSync(zip, Buffer.from(host("node scripts/backup-out.ts | base64 -w0"), "base64"));

  console.log("Rehearsal on that backup ...");
  // Going back is rehearsed with the code it goes back to: that code must open today's store and lose nothing.
  const code = back ? codeOf(target) : process.cwd();
  const against = live?.revision && live.revision !== target ? ["--today-code", codeOf(live.revision)] : [];
  const rehearsal = spawnSync(process.execPath, ["scripts/rehearse.ts", zip, "--with", code, ...against, ...(why || back ? ["--lists-change", why ?? "an earlier release shows the To Do as it did then"] : [])], { stdio: "inherit" });
  if (rehearsal.status !== 0) throw new Error("The rehearsal did not pass. Nothing was uploaded, and the site runs what it ran.");
  if (args.includes("--rehearse-only")) {
    console.log("Rehearsed only: nothing was uploaded.");
  } else {
    run("railway", ["variables", "--set", `AEGIS_REVISION=${target}`, "--skip-deploys"]);
    console.log(`Uploading ${target} ...`);
    run("railway", back ? ["up", "--detach", "--path-as-root", code] : ["up", "--detach"]);
    const deadline = Date.now() + 15 * 60 * 1000;
    let health = null;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      health = await fetch(`${site}/api/healthz`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      if (health?.revision === target && health.ok) break;
    }
    if (health?.revision !== target || !health.ok) throw new Error(`The site did not report ${target} within 15 minutes. Read the build log: railway logs --build. A build that fails leaves the running version in place.`);
    console.log(`Live: ${target}, store ${health.store}, newest backup ${health.lastBackup ?? "none yet"}.`);
    if (live?.revision && live.revision !== target) console.log(`The way back: node scripts/deploy.mjs ${site} --back ${live.revision}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
