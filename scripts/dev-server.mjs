// Starts the AEGIS dev server with a capped heap, webpack on Windows, and never a second server on the same port.
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
// --demo: the fictional demonstration store in .demo-data, with its staff-list file. Never real data.
const demo = args.includes("--demo");
if (demo) {
  args.splice(args.indexOf("--demo"), 1);
  process.env.AEGIS_DATA_DIR = path.join(root, ".demo-data");
  process.env.AEGIS_STAFF_FEED_FILE = path.join(root, ".demo-data", "staff-feed.json");
}
const portAt = args.indexOf("--port");
const port = portAt >= 0 ? Number(args[portAt + 1]) : 3200;
if (portAt < 0) args.push("--port", String(port));
if (process.platform === "win32" && !args.includes("--webpack") && !args.includes("--turbopack")) args.push("--webpack");

const busy = await new Promise((done) => {
  const probe = net.connect({ port, host: "127.0.0.1" });
  probe.once("connect", () => { probe.end(); done(true); });
  probe.once("error", () => done(false));
});
if (busy) {
  console.error(`Port ${port} already has a server. Stop it first.`);
  process.exit(1);
}

const heap = Number(process.env.AEGIS_DEV_HEAP_MB ?? 3072);
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
if (heap > 0) env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ""} --max-old-space-size=${heap}`.trim();
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath, [nextBin, "dev", ...args], { cwd: root, env, stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
