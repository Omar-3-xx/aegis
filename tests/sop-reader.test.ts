import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { createWithForms, requestSigned } from "../src/lib/pack.ts";
import { sha256 } from "../src/lib/files.ts";
import { sopFromWord, wordAsText } from "../src/lib/sop-import.ts";
import {
  askClaude, checksFor, csvText, excelText, fileKind, htmlText, plain, readAnyDocument, readSource, slidesText, startReading, type Ask,
} from "../src/lib/sop-reader.ts";
import { normaliseSopText, saveSopText } from "../src/lib/sop-text.ts";
import { zipWrite } from "../src/lib/word.ts";
import { lastAudit, makeWorld, TODAY } from "./helpers.ts";

// ── Files built here, part by part ──

const zip = (parts: Record<string, string>) => zipWrite(Object.entries(parts).map(([name, xml]) => ({ name, data: Buffer.from(xml) })));
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const wp = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const wtbl = (rows: string[][]) => `<w:tbl>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc>${wp(c)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;
/** A Word file NOT in Quality's template: no section headings, a table of codes in the middle. */
const LOOSE_DOCX = zip({
  "[Content_Types].xml": "<Types/>",
  "word/document.xml": `<w:document ${W}><w:body>${wp("How SOPs are coded")}${wp("SOPs shall be coded according to the following structure.")}${wtbl([["Element", "Meaning", "Example"], ["QA", "Department Code", "Quality Assurance"], ["001", "Sequential Number", "First SOP"]])}${wp("Each SOP is reviewed every 3 years.")}</w:body></w:document>`,
});

const XLSX = zip({
  "[Content_Types].xml": "<Types/>",
  "xl/workbook.xml": '<workbook xmlns:r="r"><sheets><sheet name="Coding" sheetId="1" r:id="rId1"/><sheet name="Empty" sheetId="2" r:id="rId2"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
  "xl/sharedStrings.xml": "<sst><si><t>Element</t></si><si><t>Meaning</t></si><si><r><t>Department </t></r><r><t>Code</t></r></si><si><t>a | b</t></si></sst>",
  // B is left empty in every row and dropped; C1 is a number; row 2 has an inline string.
  "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1"><v>12.5</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>QA</t></is></c><c r="C2" t="s"><v>2</v></c><c r="D2" t="s"><v>3</v></c></row></sheetData></worksheet>',
  "xl/worksheets/sheet2.xml": "<worksheet><sheetData/></worksheet>",
});

const A = 'xmlns:a="a" xmlns:p="p"';
const PPTX = zip({
  "[Content_Types].xml": "<Types/>",
  "ppt/presentation.xml": "<p:presentation/>",
  "ppt/slides/slide2.xml": `<p:sld ${A}><a:p><a:r><a:t>Second slide</a:t></a:r></a:p><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Role</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Duty</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></p:sld>`,
  "ppt/slides/slide10.xml": `<p:sld ${A}><a:p><a:r><a:t>Tenth slide</a:t></a:r></a:p></p:sld>`,
  "ppt/slides/slide1.xml": `<p:sld ${A}><a:p><a:r><a:t>Document control</a:t></a:r></a:p><a:p><a:pPr><a:buChar char="•"/></a:pPr><a:r><a:t>Every SOP has an owner</a:t></a:r></a:p></p:sld>`,
});

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082", "hex");
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(16)]);
const OLE = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]);

async function pdfWith(lines: string[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  lines.forEach((l, i) => page.drawText(l, { x: 50, y: 790 - i * 16, size: 10, font }));
  return pdf.save();
}

/** Claude, as the tests need it: the answer it is given, and what it was asked kept to look at. */
function fakeClaude(answer: Record<string, unknown>) {
  const asked: { system: string; content: unknown[] }[] = [];
  const ask: Ask = async (r) => {
    asked.push(r);
    return JSON.stringify({
      is_document: true, purpose: "", scope: "", abbreviations: [], definitions: [], responsibilities: [], procedure: [], references: [], appendices: [], forms: [], left_out: [], unreadable: [],
      ...answer,
    });
  };
  return { ask, asked };
}

describe("any document is read for the template (DC-26)", () => {
  it("DC-26 a file is known by its own bytes; an older Office file, a HEIC photo and an unknown file are refused in plain words", () => {
    expect(fileKind(PNG, "photo.jpg")).toEqual({ kind: "image", media: "image/png" });
    expect(fileKind(Buffer.from("%PDF-1.7\n"), "x.bin").kind).toBe("pdf");
    expect(fileKind(LOOSE_DOCX, "x.zip").kind).toBe("docx");
    expect(fileKind(XLSX, "x").kind).toBe("xlsx");
    expect(fileKind(PPTX, "x").kind).toBe("pptx");
    expect(fileKind(Buffer.from("a,b\n1,2"), "list.csv").kind).toBe("csv");
    expect(fileKind(Buffer.from("<p>x</p>"), "page.HTM").kind).toBe("html");
    expect(fileKind(Buffer.from("plain"), "notes.md").kind).toBe("text");
    expect(() => fileKind(OLE, "old.doc")).toThrow(/older Office file \(\.doc, \.xls or \.ppt\)/);
    expect(() => fileKind(HEIC, "IMG_0001.HEIC")).toThrow(/iPhone photo \(HEIC\)/);
    expect(() => fileKind(Buffer.from([1, 0, 2, 3]), "x.txt")).toThrow(/cannot read that kind of file/);
    expect(() => fileKind(Buffer.from("text"), "x.exe")).toThrow(/cannot read that kind of file/);
    expect(() => fileKind(Buffer.alloc(0), "x.pdf")).toThrow(/empty/);
    expect(() => fileKind(zip({ "a.txt": "x" }), "x.zip")).toThrow(/cannot read that kind of file/);
  });

  it("DC-26 a Word file not in the template keeps its tables as rows and columns, never one cell a line", () => {
    expect(() => sopFromWord(LOOSE_DOCX, "loose.docx")).toThrow(/none of the SOP's section headings/);
    const t = wordAsText(LOOSE_DOCX);
    expect(t).toContain("| Element | Meaning | Example |\n| QA | Department Code | Quality Assurance |\n| 001 | Sequential Number | First SOP |");
    expect(t).not.toMatch(/^Element$/m);
  });

  it("DC-26 an Excel file is read sheet by sheet as tables, an empty column and an empty sheet left out", () => {
    expect(excelText(XLSX)).toBe("Sheet: Coding\n| Element | Meaning | 12.5 |\n| QA | Department Code | a / b |");
  });

  it("DC-26 a PowerPoint file is read slide by slide, in their own order, with bullets and tables", () => {
    expect(slidesText(PPTX)).toBe("Slide 1\nDocument control\n- Every SOP has an owner\n\nSlide 2\nSecond slide\n| Role | Duty |\n\nSlide 3\nTenth slide");
  });

  it("DC-26 what AEGIS could not read of a Word file is listed with what Claude placed", async () => {
    const { ask } = fakeClaude({ purpose: "Keep at ≤ 8 [?]" });
    const file = zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": `<w:document ${W}><w:body><w:p><w:r><w:t xml:space="preserve">Keep at </w:t></w:r><w:r><w:sym w:font="Symbol" w:char="F0A3"/></w:r><w:r><w:t xml:space="preserve"> 8 </w:t></w:r><w:r><w:sym w:font="Wingdings" w:char="F04A"/></w:r></w:p></w:body></w:document>` });
    expect((await readAnyDocument(file, "loose.docx", "SOP", ask)).checks).toEqual([expect.stringMatching(/^A sign of a picture font could not be read/)]);
  });

  it("DC-26 a CSV file and a web page keep their tables; nothing that runs is read", () => {
    expect(csvText('Term,Meaning\nQA,"Quality, Assurance"\n\n"say ""hi""",x')).toBe('| Term | Meaning |\n| QA | Quality, Assurance |\n| say "hi" | x |');
    const page = htmlText("<html><head><title>t</title><style>p{}</style></head><body><script>alert(1)</script><h1>Coding &amp; review</h1><ul><li>One</li><li>Two</li></ul><table><tr><th>Code</th><th>Meaning</th></tr><tr><td>QA</td><td>Quality</td></tr></table></body></html>");
    expect(page.startsWith("Coding & review\n")).toBe(true);
    expect(page).toContain("- One\n- Two\n");
    expect(page).toContain("| Code | Meaning |\n| QA | Quality |");
    expect(page).not.toContain("alert");
  });

  it("DC-26 a PDF goes to Claude whole, and its own words are kept to check against; a PDF with no words is a scan", async () => {
    const words = await pdfWith([
      "SOPs shall be coded according to the following structure.",
      "Each SOP is reviewed every 3 years by its process owner.",
      "The Quality Assurance department keeps the master list of all SOPs.",
      "A controlled copy is stamped and numbered before it is given out.",
      "An obsolete copy is collected and destroyed, and its destruction recorded.",
    ]);
    const pdf = await readSource(words, "QAS001.pdf");
    expect(pdf.send.type).toBe("pdf");
    expect(pdf.words).toContain("reviewed every 3 years");
    // A scan carries a page number or a scanner stamp, but no words of its own.
    const scan = await readSource(await pdfWith(["Page 1 of 1"]), "scan.pdf");
    expect(scan.send.type).toBe("pdf");
    expect(scan.words).toBe("");
  });

  it("DC-26 Claude is asked to copy, never write: tables as rows, what AEGIS prints left out, a scan read word by word", async () => {
    const { ask, asked } = fakeClaude({ purpose: "SOPs shall be coded according to the following structure." });
    await readAnyDocument(LOOSE_DOCX, "loose.docx", "SOP", ask);
    const { system, content } = asked[0];
    expect(system).toMatch(/You COPY; you never write/);
    expect(system).toMatch(/Never summarise, shorten, rephrase, correct, complete or translate/);
    expect(system).toMatch(/A table stays a table/);
    expect(system).toMatch(/table of signatures/);
    expect(system).toMatch(/\[unreadable\]/);
    expect(JSON.stringify(content)).toContain("| QA | Department Code | Quality Assurance |");
    const picture = fakeClaude({ purpose: "Read from the photo." });
    await readAnyDocument(PNG, "photo.png", "SOP", picture.ask);
    expect(picture.asked[0].content[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png" } });
    const pdf = fakeClaude({ purpose: "x" });
    await readAnyDocument(await pdfWith(["one line"]), "x.pdf", "SOP", pdf.ask);
    expect(pdf.asked[0].content[0]).toMatchObject({ type: "document", source: { media_type: "application/pdf" }, title: "x.pdf" });
  });

  it("DC-26 what Claude wrote is compared with the file: a changed line, a figure and a web address not in it are LISTED, never refused", async () => {
    const { ask } = fakeClaude({
      purpose: "SOPs shall be coded according to the following structure.",
      procedure: [
        { heading: "How SOPs are coded", text: "7.1.1. Each SOP is reviewed every 3 years.\n| Element | Meaning | Example |\n| QA | Department Code | Quality Assurance |" },
        { heading: "Review", text: "7.2.1. Each SOP is reviewed every 2 years by its owner.\n7.2.2. See https://example.test/sops." },
      ],
      forms: [{ code: "QAS001-F01", title: "Document Change Request" }],
      left_out: ["the signature table"],
    });
    const read = await readAnyDocument(LOOSE_DOCX, "loose.docx", "SOP", ask);
    expect(read.found).toEqual(["Purpose", "Procedure"]);
    expect(read.notFound).toEqual(["Scope", "Abbreviations", "Definitions", "Responsibilities", "References", "Appendices"]);
    expect(read.forms).toEqual([{ code: "QAS001-F01", title: "Document Change Request" }]);
    expect(read.file).toEqual({ file: "loose.docx", sha256: sha256(LOOSE_DOCX), with: "Claude" });
    const [word, figure, link, left] = read.checks!;
    expect(word).toBe("Not word for word in the file, so compare with it: Procedure, 7.2 Review: “Each SOP is reviewed every 2 years by its owner.”; Procedure, 7.2 Review: “See https://example.test/sops.”.");
    expect(figure).toBe("Figures not in the file: Procedure, 7.2 Review: 2.");
    expect(link).toBe("Web addresses not in the file: Procedure, 7.2 Review: https://example.test/sops.");
    expect(left).toBe("Left out, as AEGIS prints it itself or it cannot be copied: the signature table.");
    // The renumbered steps (7.1.1) and the table bars are not differences.
    expect(read.checks!.join(" ")).not.toContain("reviewed every 3 years");
    expect(read.checks!.join(" ")).not.toContain("Department Code");
  });

  it("DC-26 a scan or a photograph cannot be compared, and says so in one line; what could not be read is named", async () => {
    const { ask } = fakeClaude({ purpose: "Each SOP is reviewed every [unreadable] years.", unreadable: ["Purpose, the number of years"] });
    const read = await readAnyDocument(PNG, "photo.png", "SOP", ask);
    expect(read.checks).toEqual([
      "Could not be read, marked [unreadable] on the page: Purpose, the number of years.",
      "photo.png was read as a picture (a scan or a photograph), so AEGIS could not compare the text with the file. Read every word and every figure against the paper before you save.",
    ]);
  });

  it("DC-26 a form keeps only how it is filled in and its parts; a file that is not a document, or holds nothing, is refused in plain words", async () => {
    const form = fakeClaude({ purpose: "Fill in one form per change.", scope: "should not stay", appendices: [{ title: "The request", text: "Requested by: ________\n☐ Urgent" }], forms: [{ code: "X", title: "Y" }] });
    const read = await readAnyDocument(PNG, "form.png", "Form", form.ask);
    expect(read.text.scope).toBe("");
    expect(read.text.appendices).toEqual([{ title: "The request", text: "Requested by: ________\n☐ Urgent" }]);
    expect(read.forms).toEqual([]);
    expect(read.found).toEqual(["how to fill it in", "the form"]);
    expect(form.asked[0].system).toMatch(/This document is a FORM/);
    await expect(readAnyDocument(PNG, "cat.png", "SOP", fakeClaude({ is_document: false }).ask)).rejects.toThrow("cat.png does not look like a document. Read the document's own file.");
    await expect(readAnyDocument(PNG, "blank.png", "SOP", fakeClaude({}).ask)).rejects.toThrow(/Claude found nothing in blank\.png/);
    await expect(readAnyDocument(PNG, "x.png", "SOP", async () => "not json")).rejects.toThrow("Claude's answer could not be read. Read the file again.");
  });

  it("DC-27 a policy keeps its own sections: Claude is asked not to move it into the SOP template, and only its own parts are kept", async () => {
    const { ask, asked } = fakeClaude({
      purpose: "SOPs shall be coded according to the following structure.",
      scope: "should not stay",
      responsibilities: [{ role: "QA", duties: "should not stay" }],
      procedure: [{ heading: "How SOPs are coded", text: "Each SOP is reviewed every 3 years." }],
      references: ["ICH Q10"],
    });
    const read = await readAnyDocument(LOOSE_DOCX, "policy.docx", "Document", ask);
    expect(asked[0].system).toMatch(/NOT moved into the SOP template/);
    expect(asked[0].system).toMatch(/You COPY; you never write/);
    expect(asked[0].system).toMatch(/"Document control" or "Control page" section .* is left out WHOLE/);
    expect(read.text.scope).toBe("");
    expect(read.text.responsibilities).toEqual([]);
    expect(read.text.procedure).toEqual([{ heading: "How SOPs are coded", text: "Each SOP is reviewed every 3 years." }]);
    expect(read.found).toEqual(["Introduction", "Sections", "References"]);
    expect(read.notFound).toEqual(["Appendices"]);
    // A changed line is named by its own section, not by an SOP's Procedure number.
    const changed = await readAnyDocument(LOOSE_DOCX, "policy.docx", "Document", fakeClaude({ procedure: [{ heading: "Review", text: "Each SOP is reviewed every 2 years." }] }).ask);
    expect(changed.checks![0]).toContain("Section 1 Review: “Each SOP is reviewed every 2 years.”");
    await expect(readAnyDocument(PNG, "blank.png", "Document", fakeClaude({ scope: "only an SOP part" }).ask)).rejects.toThrow(/to put in the document's sections/);
  });

  it("DC-26 what Claude placed is tidied as AEGIS tidies a Word file: no closing colon on a heading, and \"N/A\" is never a form, a reference or an appendix", async () => {
    const claude = fakeClaude({
      purpose: "To keep data complete.",
      procedure: [{ heading: "ALCOA+ principles:", text: "1. Attributable." }, { heading: "Archiving System", text: "1. Keep the originals." }],
      references: ["N/A"],
      appendices: [{ title: "", text: "N/A" }, { title: "Stamps:", text: "| Stamp | Colour |\n| Original | Green |" }],
      forms: [{ code: "", title: "N/A" }, { code: "QAS003-F01", title: "Data review log" }],
    });
    const read = await readAnyDocument(PNG, "QAS003 page.png", "SOP", claude.ask);
    expect(read.text.procedure.map((s) => s.heading)).toEqual(["ALCOA+ principles", "Archiving System"]);
    expect(read.text.references).toEqual([]);
    expect(read.text.appendices).toEqual([{ title: "Stamps", text: "| Stamp | Colour |\n| Original | Green |" }]);
    expect(read.forms).toEqual([{ code: "QAS003-F01", title: "Data review log" }]);
    expect(read.notFound).toContain("References");
  });

  it("DC-26 with no key on the server, reading says so plainly; a Word file in the template needs none", async () => {
    const kept = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      await expect(askClaude({ system: "", content: [] })).rejects.toThrow("Reading this kind of file needs Claude, and its key is not set on this server yet (ANTHROPIC_API_KEY). A Word file in Quality's template is read without it.");
      await expect(readAnyDocument(PNG, "x.png", "SOP")).rejects.toThrow(/ANTHROPIC_API_KEY/);
    } finally {
      if (kept !== undefined) process.env.ANTHROPIC_API_KEY = kept;
    }
  });

  it("DC-26 one reading at a time for each person, and twenty an hour", () => {
    const done = startReading(9001, 0);
    expect(() => startReading(9001, 1)).toThrow("A file is still being read. Wait for it to finish.");
    expect(() => startReading(9002, 1)).not.toThrow();
    done();
    for (let i = 1; i < 20; i++) startReading(9001, i * 1000)();
    expect(() => startReading(9001, 30_000)).toThrow(/20 files read in the last hour/);
    expect(() => startReading(9001, 3_600_000 + 1)).not.toThrow();
  });

  it("DC-26 the save of a text Claude placed names the file, its fingerprint and Claude in the audit trail", async () => {
    const w = await makeWorld();
    const { issue } = createWithForms(w.db, w.controller, {
      type: "SOP", department: "QA", title: "Coding of SOPs", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY),
    }, []);
    const read = await readAnyDocument(PNG, "photo.png", "SOP", fakeClaude({ purpose: "Read from the photo." }).ask);
    saveSopText(w.db, w.author, issue.id, read.text, read.file);
    expect(lastAudit(w.db).summary).toContain("read from the file photo.png and placed in the template by Claude, then checked by its author");
    expect(JSON.parse(lastAudit(w.db).after_json as string)).toMatchObject({ readFromWord: { file: "photo.png", sha256: sha256(PNG), with: "Claude" } });
    // A source that says something else is not recorded as Claude's.
    saveSopText(w.db, w.author, issue.id, { ...read.text, purpose: "Changed." }, { file: "x.docx", sha256: sha256(PNG), with: "someone" as never });
    expect(JSON.parse(lastAudit(w.db).after_json as string).readFromWord).toEqual({ file: "x.docx", sha256: sha256(PNG) });
  });

  it("DC-26 the comparison reads words only: case, numbering, bullets, table bars and punctuation are not differences", () => {
    expect(plain("7.1.1. Each SOP — is | Reviewed!")).toBe("each sop is reviewed");
    const source = { name: "a.txt", kind: { kind: "text" as const }, words: "Each SOP is reviewed.", send: { type: "text" as const, text: "" } };
    expect(checksFor(normaliseSopText({ purpose: "- each sop IS reviewed" }), "SOP", source)).toEqual([]);
  });
});
