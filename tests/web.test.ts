import { describe, expect, it } from "vitest";
import config, { securityHeaders } from "../next.config.ts";
import { filesDir, storeFile } from "../src/lib/files.ts";
import { DOCX_MIME } from "../src/lib/word.ts";
import { makeWorld } from "./helpers.ts";

const header = (headers: { key: string; value: string }[], key: string) => headers.find((h) => h.key === key)?.value;

describe("the web address and the files it accepts", () => {
  it("NF-01 in production the browser is told to use HTTPS only, for two years", async () => {
    const live = securityHeaders(true);
    expect(header(live, "Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
    expect(header(securityHeaders(true, true), "Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
    // The development server runs over plain HTTP on this computer, so it never sends it.
    expect(header(securityHeaders(false), "Strict-Transport-Security")).toBeUndefined();

    const was = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      const rules = await config.headers!();
      for (const rule of rules) expect(header(rule.headers, "Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = was;
    }
  });

  it("NF-05 DC-07 a file is stored only when its own first bytes match what it claims to be", async () => {
    const w = await makeWorld();
    const dir = filesDir(w.dataDir);
    const words = new TextEncoder().encode("<script>alert(1)</script>");
    expect(() => storeFile(w.db, dir, "scan.png", "image/png", words)).toThrow("That file is not a PNG image.");
    expect(() => storeFile(w.db, dir, "scan.jpg", "image/jpeg", words)).toThrow("That file is not a JPEG image.");
    expect(() => storeFile(w.db, dir, "sop.docx", DOCX_MIME, words)).toThrow("That file is not a Word (.docx) file.");
    expect(() => storeFile(w.db, dir, "scan.pdf", "application/pdf", words)).toThrow("That file is not a PDF.");
    // Half a PNG signature is not a PNG either.
    expect(() => storeFile(w.db, dir, "scan.png", "image/png", new Uint8Array([137, 80, 78, 71]))).toThrow("That file is not a PNG image.");
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM files").get()).toEqual({ n: 0 });

    const png = storeFile(w.db, dir, "scan.png", "image/png", new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]));
    const jpeg = storeFile(w.db, dir, "scan.jpg", "image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]));
    const docx = storeFile(w.db, dir, "sop.docx", DOCX_MIME, new Uint8Array([0x50, 0x4b, 0x03, 0x04, 20, 0]));
    expect(new Set([png, jpeg, docx]).size).toBe(3);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM files").get()).toEqual({ n: 3 });
  });
});
