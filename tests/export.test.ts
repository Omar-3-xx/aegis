import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { attachWordSource, getIssue, openRevision } from "../src/lib/documents.ts";
import { issueWordCopy, listWordCopy, wordBanner } from "../src/lib/exports.ts";
import { filesDir, storeFile } from "../src/lib/files.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { DOCX_MIME, markUncontrolled, tableDocx, zipWrite } from "../src/lib/word.ts";
import { auditActions, beforeSchema5, docxPart, documentInReview, effectiveDocument, lastAudit, makeWorld, storePdf, type World } from "./helpers.ts";

const AT = "2026-12-14T10:00:00.000Z"; // 12:00 Cairo time
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const utf = (s: string) => Buffer.from(s, "utf8");

/** A Word file as Word writes an SOP: the company header, a first page with its own (missing) header, two sections. */
function sopDocx(): Buffer {
  return zipWrite([
    { name: "[Content_Types].xml", data: utf(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="x"/><Override PartName="/word/header1.xml" ContentType="y"/></Types>`) },
    { name: "_rels/.rels", data: utf(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`) },
    { name: "word/_rels/document.xml.rels", data: utf(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>`) },
    { name: "word/header1.xml", data: utf(`<?xml version="1.0"?><w:hdr ${W}><w:p><w:r><w:t>SATO PHARMA · QAS001 Management of SOPs</w:t></w:r></w:p></w:hdr>`) },
    {
      name: "word/document.xml",
      data: utf(
        `<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rId7"/><w:titlePg/></w:sectPr></w:pPr><w:r><w:t>1. Purpose</w:t></w:r></w:p>` +
          `<w:p><w:r><w:t>2. Scope</w:t></w:r></w:p><w:sectPr w:rsidR="00A1"><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
      ),
    },
  ]);
}

function storeDocx(w: World, bytes: Buffer, name = "QAS001.docx"): string {
  return storeFile(w.db, filesDir(w.dataDir), name, DOCX_MIME, bytes);
}

describe("export as PDF or Word (DC-18)", () => {
  it("DC-18 a Word copy of an issue says Uncontrolled copy and the issue on every page, and the export is recorded", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    attachWordSource(w.db, w.controller, issue.id, storeDocx(w, sopDocx()));
    const copy = issueWordCopy(w.db, filesDir(w.dataDir), w.inspector, issue.id, AT);
    const banner = "Uncontrolled copy · QAS001 issue 01 · exported by Sherif Nabil on 14 Dec 2026, 12:00 Cairo time · the controlled copy is in AEGIS";
    expect(wordBanner(w.inspector, "QAS001 issue 01", AT)).toBe(banner);
    expect(copy.name).toBe("QAS001 issue 01 uncontrolled copy.docx");

    // The company header keeps its words, with the banner as its first line.
    const header = docxPart(copy.bytes, "word/header1.xml");
    expect(header.indexOf(banner)).toBeGreaterThan(0);
    expect(header.indexOf(banner)).toBeLessThan(header.indexOf("SATO PHARMA · QAS001"));
    // The first page had no header of its own: AEGIS gives it one that holds only the banner.
    const doc = docxPart(copy.bytes, "word/document.xml");
    const sections = [...doc.matchAll(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g)].map((m) => m[0]);
    expect(sections).toHaveLength(2);
    expect(sections[0]).toMatch(/^<w:sectPr><w:headerReference w:type="first" r:id="rIdAegisUncontrolled"\/><w:headerReference w:type="default" r:id="rId7"\/>/);
    expect(sections[1]).not.toContain("headerReference"); // the second section inherits both, as in Word
    expect(docxPart(copy.bytes, "word/headerAegisUncontrolled.xml")).toContain(banner);
    expect(docxPart(copy.bytes, "word/_rels/document.xml.rels")).toContain('Target="headerAegisUncontrolled.xml"');
    expect(docxPart(copy.bytes, "[Content_Types].xml")).toContain('PartName="/word/headerAegisUncontrolled.xml"');
    expect(doc).toContain("1. Purpose");

    expect(lastAudit(w.db)).toMatchObject({
      action: "Exported as Word", entity: "document", entity_ref: document.code, actor_name: "Sherif Nabil", at: AT,
      summary: "Sherif Nabil exported QAS001 issue 01 (Effective) as an uncontrolled Word copy.",
    });
    expect(JSON.parse(String(lastAudit(w.db).after_json))).toMatchObject({ issue: 1, status: "effective" });

    // A draft's copy says so on every page.
    const rev = openRevision(w.db, w.controller, document.code, w.author.id, "Second issue.");
    attachWordSource(w.db, w.author, rev.id, storeDocx(w, sopDocx(), "QAS001 issue 02.docx"));
    expect(docxPart(issueWordCopy(w.db, filesDir(w.dataDir), w.approver, rev.id, AT).bytes, "word/header1.xml")).toContain("QAS001 issue 02 (Draft, not for use)");
  });

  it("DC-18 only the roles holding the export right take a Word copy, and only of what they can open", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    const dir = filesDir(w.dataDir);
    expect(() => issueWordCopy(w.db, dir, w.inspector, issue.id, AT)).toThrow(/no Word source/);
    attachWordSource(w.db, w.controller, issue.id, storeDocx(w, sopDocx()));
    for (const u of [w.rep, w.reviewer, w.author, w.dm]) {
      expect(() => issueWordCopy(w.db, dir, u, issue.id, AT), u.name).toThrow(/role does not allow/);
      expect(() => listWordCopy(w.db, u, { kind: "master-list" }, AT), u.name).toThrow(/role does not allow/);
    }
    for (const u of [w.inspector, w.controller, w.approver, w.admin]) expect(issueWordCopy(w.db, dir, u, issue.id, AT).bytes.length, u.name).toBeGreaterThan(0);
    // A System Administrator opens a person's training record, as Quality does (AC-07), so may take its Word copy.
    expect(listWordCopy(w.db, w.admin, { kind: "training-record", hrId: w.rep.hr_id }, AT).bytes.length).toBeGreaterThan(0);
    expect(auditActions(w.db).filter((a) => a === "Exported as Word")).toHaveLength(5);
    expect(document.code).toBe("QAS001");
  });

  it("DC-18 the Word source can be replaced before approval, added once after it, and is then fixed for ever", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    expect(() => attachWordSource(w.db, w.controller, issue.id, storePdf(w, "not word"))).toThrow(/Word \(\.docx\) file/);
    expect(() => attachWordSource(w.db, w.author, issue.id, storeDocx(w, sopDocx()))).toThrow(/Only Document Control/);
    const first = storeDocx(w, sopDocx());
    attachWordSource(w.db, w.controller, issue.id, first);
    expect(lastAudit(w.db)).toMatchObject({ action: "Word source attached", entity_ref: document.code });
    const other = storeDocx(w, tableDocx({ title: "x", lines: [], columns: [{ label: "a", width: 1 }], rows: [["b"]], banner: "b" }), "other.docx");
    expect(() => attachWordSource(w.db, w.controller, issue.id, other)).toThrow(/already has its Word source/);
    expect(() => w.db.prepare("UPDATE issues SET word_sha256 = ? WHERE id = ?").run(other, issue.id)).toThrow(/locked/);
    expect(() => w.db.prepare("UPDATE issues SET word_sha256 = NULL WHERE id = ?").run(issue.id)).toThrow(/locked/);
    expect(getIssue(w.db, issue.id)!.word_sha256).toBe(first);

    const rev = openRevision(w.db, w.controller, document.code, w.author.id, "Second issue.");
    attachWordSource(w.db, w.author, rev.id, first);
    attachWordSource(w.db, w.author, rev.id, other);
    expect(getIssue(w.db, rev.id)!.word_sha256).toBe(other);
  });

  it("DC-18 a store made before the Word source is brought up to date, with its lock, and keeps its records", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aegis-v1-"));
    try {
      const path = join(dir, "aegis.db");
      const sqlite = process.getBuiltinModule("node:sqlite");
      const old = new sqlite.DatabaseSync(path);
      const v1 = beforeSchema5(SCHEMA).replace(/\s*word_sha256 TEXT REFERENCES files\(sha256\),/, "")
        .replace(/\n-- DC-18:[^\n]*/, "")
        .replace(/\s*OR \(OLD\.word_sha256 IS NOT NULL AND NEW\.word_sha256 IS NOT OLD\.word_sha256\)/, "")
        .replace(/CREATE TABLE sop_texts[\s\S]*?CREATE TRIGGER sop_texts_open_issue_only[\s\S]*?END;/, "");
      expect(v1).not.toContain("word_sha256");
      expect(v1).not.toContain("sop_texts");
      old.exec(v1);
      old.exec("PRAGMA user_version = 1");
      old.prepare("INSERT INTO settings (key, value) VALUES ('P-01', '5')").run();
      old.close();

      expect(Object.keys(MIGRATIONS).map(Number)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33]);
      const db = openDb(path);
      expect((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
      expect((db.prepare("PRAGMA table_info(issues)").all() as { name: string }[]).map((c) => c.name)).toContain("word_sha256");
      const lock = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'issues_locked_after_approval'").get() as { sql: string };
      expect(lock.sql).toContain("OLD.word_sha256 IS NOT NULL");
      expect(lock.sql).toContain("NEW.file_sha256 IS NOT OLD.file_sha256");
      expect(db.prepare("SELECT value FROM settings WHERE key = 'P-01'").get()).toEqual({ value: "5" });
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'sop_texts_open_issue_only'").get()).toEqual({ name: "sop_texts_open_issue_only" });
      db.close();
      const again = openDb(path); // a second start changes nothing
      expect((again.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("DC-12 the master list prints on a landscape page with every column QAS001-F03 asks for, filled from the register", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const doc = docxPart(listWordCopy(w.db, w.inspector, { kind: "master-list" }, AT).bytes, "word/document.xml");
    const cells = [...doc.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]);
    for (const column of ["CODE", "TITLE", "ISSUE", "ISSUE DATE", "EFFECTIVE", "NEXT REVIEW", "PROCESS OWNER", "STATUS"]) expect(cells, column).toContain(column);
    for (const value of ["QAS001", "Preparation and control of SOPs", "01", "10 Dec 2026", "14 Dec 2026", "14 Dec 2029", "Quality Assurance", "Effective"]) expect(cells, value).toContain(value);
    expect(cells.indexOf("QAS001")).toBeLessThan(cells.indexOf("Preparation and control of SOPs"));
    expect(doc).toContain('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>');
  });

  it("AC-07 DC-12 the Inspector's Word copy of the master list names no document or issue in preparation", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    documentInReview(w, { title: "Handling of returned goods", department: "PU" });
    const text = (u: typeof w.inspector) => docxPart(listWordCopy(w.db, u, { kind: "master-list" }, AT).bytes, "word/document.xml");
    expect(text(w.controller)).toContain("Handling of returned goods");
    expect(text(w.controller)).toContain("in progress");
    expect(text(w.inspector)).not.toContain("Handling of returned goods");
    expect(text(w.inspector)).not.toContain("in progress");
    expect(text(w.inspector)).toContain("Preparation and control of SOPs");
  });

  it("DC-18 the master list, access report, a training record and the audit trail export as Word with the banner on every page", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const lists = [
      [{ kind: "master-list" }, "master list of controlled documents, 14 Dec 2026", "QAS001"],
      [{ kind: "access-report" }, "user access report, 14 Dec 2026", "Sherif Nabil"],
      [{ kind: "training-record", hrId: w.rep.hr_id }, "training record of Ahmed Samir, 14 Dec 2026", "Training record · Ahmed Samir"],
      [{ kind: "audit-trail", query: { ref: "QAS001" } }, "audit trail, 14 Dec 2026", "Draft file attached"],
    ] as const;
    for (const [list, what, shows] of lists) {
      const file = listWordCopy(w.db, w.inspector, list, AT);
      const doc = docxPart(file.bytes, "word/document.xml");
      expect(doc, what).toContain(shows);
      expect(doc, what).toMatch(/^<\?xml[^>]*\?><w:document [^>]*><w:body>[\s\S]*<w:sectPr><w:headerReference w:type="default" r:id="rIdAegisUncontrolled"\/>[\s\S]*<\/w:sectPr><\/w:body><\/w:document>$/);
      expect(docxPart(file.bytes, "word/headerAegisUncontrolled.xml"), what).toContain(`Uncontrolled copy · ${what} · exported by Sherif Nabil on 14 Dec 2026, 12:00 Cairo time`);
      expect(file.name, what).toMatch(/^AEGIS .+ 2026-12-14 uncontrolled copy\.docx$/);
      expect(lastAudit(w.db), what).toMatchObject({ action: "Exported as Word", entity: "report", entity_ref: list.kind, actor_name: "Sherif Nabil" });
    }
    // A copy of a copy: the Word file AEGIS wrote can be marked again, as any Word file can.
    const twice = markUncontrolled(listWordCopy(w.db, w.inspector, { kind: "master-list" }, AT).bytes, "second line");
    expect(docxPart(twice, "word/headerAegisUncontrolled.xml")).toMatch(/second line[\s\S]*Uncontrolled copy/);
  });
});
