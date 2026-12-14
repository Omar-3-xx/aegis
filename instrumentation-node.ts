/**
 * The nightly run on the host (operations.md, "Every night"): every 15 minutes it asks whether today's run is due
 * (after 00:30 Cairo time, and not yet run today) and, if so, runs `scripts/daily.ts` as its own process, the same
 * script an administrator can run by hand. The day of the last run is kept in <data>/nightly-last-day.txt, so a
 * restart never runs it twice. Each step's result is in the audit trail; a failed step alerts the administrators.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const dataFolder = process.env.AEGIS_DATA_DIR ?? resolve(process.cwd(), ".data");
const marker = resolve(dataFolder, "nightly-last-day.txt");
let running = false;

function cairoNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

function tick() {
  if (running) return;
  const now = cairoNow();
  if (now.minutes < 30) return;
  const last = existsSync(marker) ? readFileSync(marker, "utf8").trim() : "";
  if (last === now.day) return;
  running = true;
  writeFileSync(marker, now.day);
  const child = spawn(process.execPath, ["scripts/daily.ts"], { cwd: process.cwd(), env: process.env, stdio: "inherit" });
  child.on("exit", (code) => {
    running = false;
    console.log(`Nightly run for ${now.day} finished with code ${code}.`);
  });
  child.on("error", (error) => {
    running = false;
    console.error("Nightly run could not start:", error);
  });
}

setTimeout(tick, 2 * 60 * 1000).unref();
setInterval(tick, 15 * 60 * 1000).unref();
