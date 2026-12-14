// Puts the committed main of this folder on the host, then waits until the site says it runs that version.
// Refuses unless the folder is clean, on main, and linked to the AEGIS project on the host, never to another project.
//
// Run:  node scripts/deploy.mjs https://<the site's address>

import { execFileSync } from "node:child_process";

const PROJECT = "aegis";
const site = process.argv[2]?.replace(/\/$/, "");
if (!site) throw new Error("Give the site's address: node scripts/deploy.mjs https://...");

const run = (command, args) => execFileSync(command, args, { encoding: "utf8", shell: process.platform === "win32" }).trim();

if (run("git", ["status", "--porcelain"])) throw new Error("Commit everything first: only a committed version is deployed.");
if (run("git", ["branch", "--show-current"]) !== "main") throw new Error("Deploy from main only.");
const status = JSON.parse(run("railway", ["status", "--json"]));
if (status.name !== PROJECT) throw new Error(`This folder is linked to "${status.name}", not ${PROJECT}. Nothing was deployed.`);

const revision = run("git", ["rev-parse", "--short=12", "HEAD"]);
run("railway", ["variables", "--set", `AEGIS_REVISION=${revision}`, "--skip-deploys"]);
console.log(`Uploading ${revision} ...`);
run("railway", ["up", "--detach"]);

const deadline = Date.now() + 15 * 60 * 1000;
while (Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  const health = await fetch(`${site}/api/healthz`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
  if (health?.revision === revision && health.ok) {
    console.log(`Live: ${revision}, store ${health.store}, newest backup ${health.lastBackup ?? "none yet"}.`);
    process.exit(0);
  }
}
console.error(`The site did not report ${revision} within 15 minutes. Read the build log: railway logs --build`);
process.exit(1);
