import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { AegisError } from "../lib/audit.ts";

/**
 * DC-19: prints a paper's HTML to PDF with headless Chrome, the same engine that made the Stage 0 papers. The host
 * installs Chromium (Dockerfile); AEGIS_CHROME names another browser. The page is printed from a private
 * folder that is removed afterwards; the browser has no network to reach (the page embeds everything it needs).
 */
const CANDIDATES = [
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];

export function findChrome(): string | null {
  const named = process.env.AEGIS_CHROME?.trim();
  if (named) return existsSync(named) ? named : null;
  return CANDIDATES.find((p) => existsSync(p)) ?? null;
}

export async function printPdf(html: string): Promise<Uint8Array> {
  const chrome = findChrome();
  if (!chrome) throw new AegisError("AEGIS cannot make the PDF on this server: the browser that prints it is missing. Tell the System Administrators.");
  const dir = mkdtempSync(join(tmpdir(), "aegis-paper-"));
  try {
    const page = join(dir, "paper.html");
    const pdf = join(dir, "paper.pdf");
    writeFileSync(page, html);
    await new Promise<void>((resolve, reject) => {
      execFile(
        chrome,
        [
          "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--disable-extensions",
          "--proxy-server=127.0.0.1:9", "--proxy-bypass-list=<-loopback>",
          `--user-data-dir=${join(dir, "profile")}`, "--no-pdf-header-footer", "--virtual-time-budget=15000",
          `--print-to-pdf=${pdf}`, pathToFileURL(page).href,
        ],
        { timeout: 120_000, windowsHide: true },
        (error) => (error && !existsSync(pdf) ? reject(error) : resolve()),
      );
    });
    if (!existsSync(pdf)) throw new AegisError("The PDF could not be made. Please try again.");
    const bytes = new Uint8Array(readFileSync(pdf));
    if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") throw new AegisError("The PDF could not be made. Please try again.");
    return bytes;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
