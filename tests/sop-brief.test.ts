import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { describe, expect, it } from "vitest";
import {
  canDeleteDraft, createDocument, deleteDraft, getDocument, getIssue, issuesOf, latestRound, openIssue, proposeCode, register, registerFor, wasDeleted,
} from "../src/lib/documents.ts";
import { sha256 } from "../src/lib/files.ts";
import { journalOf } from "../src/lib/journal.ts";
import {
  assertReady, createWithForms, draftSource, onTheirWay, packOf, recordPackApproval, recordPackReview, requestSigned, sendPack, stageOf, stillToDo, writtenForms,
} from "../src/lib/pack.ts";
import { formFromWord } from "../src/lib/form-import.ts";
import { saysNothing, sopFromWord, sopInTemplate, wordFileName } from "../src/lib/sop-import.ts";
import { latestSopText, makeSopPdf, missingParts, normaliseSopText, saveSopText, sopFacts, type SopText } from "../src/lib/sop-text.ts";
import { cairoDay, typedDay, typedOf } from "../src/lib/time.ts";
import { zipRead, zipWrite } from "../src/lib/word.ts";
import { sopPaperHtml } from "../src/paper/paper.ts";
import { auditActions, effectiveDocument, documentInReview, lastAudit, makeWorld, pdfBytes, storePdf, TODAY, type World, NOBODYS_JOB } from "./helpers.ts";

// ── A Word file built here, part by part, the way Word writes one ──

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
type P = { style?: string; num?: [numId: number, level: number]; bold?: boolean };
const p = (text: string, o: P = {}) =>
  `<w:p><w:pPr>${o.style ? `<w:pStyle w:val="${o.style}"/>` : ""}${o.num ? `<w:numPr><w:ilvl w:val="${o.num[1]}"/><w:numId w:val="${o.num[0]}"/></w:numPr>` : ""}</w:pPr>` +
  `<w:r>${o.bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const h1 = (text: string) => p(text, { style: "Heading1" });
const h2 = (text: string) => p(text, { style: "Heading2" });
const numbered = (text: string) => p(text, { num: [1, 0] });
const bullet = (text: string) => p(text, { num: [2, 0] });
const tbl = (rows: string[][]) => `<w:tbl>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc><w:p><w:r><w:t>${c}</w:t></w:r></w:p></w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;
const STYLES = `<w:styles ${NS}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>`;
const NUMBERING =
  `<w:numbering ${NS}><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>` +
  `<w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>` +
  `<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num></w:numbering>`;

function docx(body: string): Buffer {
  return zipWrite([
    { name: "[Content_Types].xml", data: Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: "word/document.xml", data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}</w:body></w:document>`) },
    { name: "word/styles.xml", data: Buffer.from(STYLES) },
    { name: "word/numbering.xml", data: Buffer.from(NUMBERING) },
  ]);
}

/** An SOP as Quality writes one in Word: a header table, the nine sections, and the change history at the end. */
const SOP_DOCX = docx(
  [
    h1("QAS901 Handling of change control"),
    tbl([["Code", "QAS901"], ["Issue", "01"]]),
    h1("1. Purpose:"),
    p("This SOP sets out how a change &amp; its record are controlled."),
    h1("2. Scope"),
    p("It applies to every department."),
    bullet("controlled documents"),
    h1("3. Abbreviations"),
    tbl([["Abbreviation", "Meaning"], ["QA", "Quality Assurance"]]),
    h1("4. Definitions"),
    tbl([["Term", "Definition"], ["Change owner", "The person who raises the change."]]),
    h1("5. Responsibilities"),
    h2("Quality Assurance"),
    bullet("Classifies the change"),
    h1("6. Forms"),
    tbl([["Form code", "Form title"], ["QAS901-F01", "Change request form."]]),
    h1("7. Procedure"),
    h2("Raising a change"),
    numbered("Fill in the form."),
    numbered("Send it to Quality Assurance."),
    h2("Closing the change"),
    p("Quality Assurance closes the change &lt;b&gt;once&lt;/b&gt; every action is done."),
    h1("8. References"),
    p("QAS001 Preparation and control of SOPs"),
    h1("9. Appendices"),
    p("Appendix I: Examples", { bold: true }),
    p("New supplier: major"),
    h1("Change History:"),
    tbl([["Issue No.", "Issue Date", "List of Changes"], ["01", "01/01/2026", "First issue written in Word"]]),
  ].join(""),
);

const FORM_DOCX = docx([h1("Change request form"), p("Requested by: ________"), tbl([["Item", "Yes", "No"], ["Impact assessed", "", ""]])].join(""));

const FULL: SopText = {
  purpose: "To assess every supplier before it is used.", scope: "Every supplier.", definitions: [], abbreviations: [],
  responsibilities: [{ role: "QA Specialist", duties: "- Sends the form" }], procedure: [{ heading: "Assess", text: "1. Send the form." }], references: [], appendices: [],
};
const FORM: SopText = { ...normaliseSopText({}), purpose: "Fill in one form for each change.", appendices: [{ title: "The request", text: "Requested by: ________\n| Item | Yes | No |\n| Impact assessed | | |" }] };

const papers: string[] = [];
const print = async (html: string) => {
  papers.push(html);
  return pdfBytes(`paper ${html.length} ${Math.random()}`);
};
const paper = (f: Parameters<typeof sopPaperHtml>[0], t: SopText, at: string) => sopPaperHtml(f, t, at);

function sopWithForm(w: World, forms = ["Change request form"]) {
  return createWithForms(w.db, w.controller, {
    type: "SOP", department: "QA", title: "Handling of change control", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY),
  }, forms);
}

describe("an SOP read from a Word file (DC-23)", () => {
  it("DC-23 every section is found by its heading, with its tables, roles, numbered steps and forms; what AEGIS fills in is left out", () => {
    const read = sopFromWord(SOP_DOCX, "QAS901 Change control.docx");
    expect(read.found).toEqual(["Purpose", "Scope", "Abbreviations", "Definitions", "Responsibilities", "Forms", "Procedure", "References", "Appendices", "Change history"]);
    expect(read.notFound).toEqual([]);
    expect(read.file).toEqual({ file: "QAS901 Change control.docx", sha256: sha256(SOP_DOCX) });
    const t = read.text;
    expect(t.purpose).toBe("This SOP sets out how a change & its record are controlled.");
    expect(t.scope).toBe("It applies to every department.\n- controlled documents");
    expect(t.abbreviations).toEqual([{ term: "QA", meaning: "Quality Assurance" }]);
    expect(t.definitions).toEqual([{ term: "Change owner", meaning: "The person who raises the change." }]);
    expect(t.responsibilities).toEqual([{ role: "Quality Assurance", duties: "- Classifies the change" }]);
    expect(t.procedure.map((s) => s.heading)).toEqual(["Raising a change", "Closing the change"]);
    // Word's own numbering becomes the step's numbering in AEGIS: 7.1.1, 7.1.2.
    expect(t.procedure[0].text).toMatch(/^7\.1\.1\.? Fill in the form\.\n7\.1\.2\.? Send it to Quality Assurance\.$/);
    expect(t.references).toEqual(["QAS001 Preparation and control of SOPs"]);
    expect(t.appendices).toEqual([{ title: "Examples", text: "New supplier: major" }]);
    // The forms are listed for Document Control to add, each with its own code; they are not typed into the text.
    // A title is a name: Word's closing full stop is left behind, as in Quality's QAS001 ("SOPs Master List.").
    expect(read.forms).toEqual([{ code: "QAS901-F01", title: "Change request form" }]);
    // The header table and the change history are AEGIS's own: neither is read into the text.
    expect(JSON.stringify(t)).not.toMatch(/First issue written in Word|QAS901 Handling/);
    expect(missingParts(t)).toEqual([]);
  });

  it("DC-23 what Word held as words stays words: markup typed in the file is printed, never run", async () => {
    const read = sopFromWord(SOP_DOCX, "x.docx");
    expect(read.text.procedure[1].text).toBe("Quality Assurance closes the change <b>once</b> every action is done.");
    const w = await makeWorld();
    const { issue } = sopWithForm(w, []);
    const html = sopPaperHtml(sopFacts(w.db, issue.id), read.text, "19 Dec 2026, 20:00 Cairo time");
    expect(html).not.toContain("<b>once</b>");
    expect(html).toContain("&lt;b&gt;once&lt;/b&gt;");
  });

  it("DC-23 DC-43 a form read from Word becomes one part, its lines and its table kept, its title printed once at its head", () => {
    const read = formFromWord(FORM_DOCX, "F01.docx", "Change request form");
    expect(read.text.appendices).toHaveLength(1);
    expect(read.text.appendices[0].title).toBe("");
    expect(read.text.appendices[0].text).toMatch(/^Requested by: ______$/m);
    expect(read.text.appendices[0].text).toContain("| Item | Yes | No |");
    expect(read.text.appendices[0].text).toContain("| Impact assessed |");
    expect(missingParts(read.text, "Form")).toEqual([]);
  });

  it("DC-23 a sign of Word's picture fonts is read as the sign it prints, and one that is not known is marked and told", () => {
    const sop = (scope: string) => sopFromWord(docx([h1("1. Purpose"), p("To keep the samples cold."), h1("2. Scope"), `<w:p>${scope}</w:p>`, h1("3. Procedure"), h2("3.1 Reading"), p("Read the fridge.")].join("")), "signs.docx");
    const t = (s: string) => `<w:r><w:t xml:space="preserve">${s}</w:t></w:r>`, sym = (font: string, char: string) => `<w:r><w:sym w:font="${font}" w:char="${char}"/></w:r>`;
    const read = sop(t("Samples kept at ") + sym("Symbol", "F0A3") + t(" 8 ") + sym("Symbol", "F0B0") + t("C, 5 ") + '<w:r><w:rPr><w:rFonts w:ascii="Symbol"/></w:rPr><w:t>m</w:t></w:r>' + t("g each."));
    expect([read.text.scope, read.checks]).toEqual(["Samples kept at ≤ 8 °C, 5 µg each.", undefined]);
    const odd = sop(t("Samples ") + sym("Wingdings", "F04A") + t(" only.") + '<w:r><w:footnoteReference w:id="1"/></w:r>');
    expect(odd.text.scope).toBe("Samples [?] only.");
    expect(odd.checks).toEqual([expect.stringMatching(/^A sign of a picture font could not be read/), expect.stringMatching(/^The file has a footnote/)]);
  });

  it("DC-23 a file that is not a Word file, or is damaged, crafted or too large, is refused in plain words", () => {
    expect(() => sopFromWord(pdfBytes("a PDF"), "a.docx")).toThrow(/not a Word \(\.docx\) file/);
    expect(() => sopFromWord(zipWrite([{ name: "notes.txt", data: Buffer.from("hello") }]), "a.docx")).toThrow(/not a Word \(\.docx\) file/);
    expect(() => sopFromWord(docx(p("Dear colleague, please find the SOP attached.")), "letter.docx")).toThrow(/found none of the SOP's section headings/);
    expect(() => formFromWord(docx(""), "empty.docx", "Form")).toThrow(/no text AEGIS can read/);
    // A directory that points past the end of the file.
    const bent = Buffer.from(SOP_DOCX);
    bent.writeUInt32LE(0x7fffffff, bent.length - 22 + 16);
    expect(() => sopFromWord(bent, "bent.docx")).toThrow(/damaged/);
    // A part that unpacks to more than the limit is stopped before it fills the memory.
    const bomb = zipWrite([{ name: "word/document.xml", data: Buffer.alloc(200_000, 32) }]);
    expect(() => zipRead(bomb, { maxBytes: 10_000 })).toThrow(/too large/);
    expect(zipRead(bomb, { only: (n) => n === "word/styles.xml", maxBytes: 10_000 })).toEqual([]);
    // Nor do many parts that are each small enough.
    const many = zipWrite(["header1", "header2", "header3"].map((n) => ({ name: `word/${n}.xml`, data: Buffer.alloc(8_000, 32) })));
    expect(() => zipRead(many, { maxBytes: 10_000 })).toThrow(/too large/);
    expect(zipRead(many, { maxBytes: 30_000 })).toHaveLength(3);
    expect(() => sopFromWord(new Uint8Array(15 * 1024 * 1024 + 1), "big.docx")).toThrow(/larger than 15 MB/);
    expect(wordFileName("C:\\Users\\someone\\QAS001\u0007.docx")).toBe("QAS001.docx");
  });

  it("DC-23 DC-26 a Word file laid out another way is not taken for Quality's template: an unknown heading at the sections' level sends it to Claude", () => {
    // Another company's layout: four of its headings are names AEGIS knows, three are not, all numbered in one list.
    const sec = (text: string) => p(text, { num: [1, 0] });
    const other = docx([
      sec("Objective:"), p("To back up every electronic record."),
      sec("Field of Application"), p("Every computer that holds GMP data."),
      sec("Glossary:"), tbl([["Term", "Definition"], ["Backup", "A copy kept elsewhere."]]),
      sec("Who Does What"), tbl([["Role", "Responsibilities"], ["IT Specialist", "Runs the backup."]]),
      sec("Method of Work"), p("Preparation", { num: [1, 1] }), p("Close every file first."),
      sec("Related Documents:"), p("QAS003 Data Integrity"),
      sec("Attachments:"), p("N/A"),
    ].join(""));
    // Read by AEGIS, the unknown headings vanish into the section before them: the method of work inside the Glossary.
    const exact = sopFromWord(other, "Backup procedure.docx");
    expect(exact.found).toEqual(["Purpose", "Definitions", "References", "Appendices"]);
    expect(JSON.stringify(exact.text.definitions)).toMatch(/Close every file first/);
    // So the file is not in Quality's template: Claude places it, every part where it belongs.
    expect(sopInTemplate(other, "Backup procedure.docx")).toBeNull();
    // Quality's own template is still read by AEGIS itself, word for word, as before.
    expect(sopInTemplate(SOP_DOCX, "QAS901.docx")).toEqual(sopFromWord(SOP_DOCX, "QAS901.docx"));
    // A file with no heading of the template, or fewer than three, is Claude's too; a file that is not Word is never AEGIS's.
    expect(sopInTemplate(docx(p("Dear colleague, please find the SOP attached.")), "letter.docx")).toBeNull();
    expect(sopInTemplate(docx([h1("Purpose"), p("To test."), h1("Scope"), p("All.")].join("")), "two.docx")).toBeNull();
    expect(sopInTemplate(pdfBytes("a PDF"), "a.docx")).toBeNull();
  });

  it("DC-23 Quality's \"Appendices List\" heading and \"N/A\" lines are never read as forms, rows, references or appendices", () => {
    // Quality's template as in QAS003 and QAS004: sections numbered in one list, "N/A" under the empty ones.
    const sec = (text: string) => p(text, { num: [1, 0] });
    const quality = docx([
      sec("Purpose:"), p("To back up every electronic record."),
      sec("Scope"), p("Every computer that holds GMP data."),
      sec("Definitions:"), tbl([["Term", "Definition"], ["N/A", ""]]),
      sec("Abbreviations:"), tbl([["Abbreviation", "Full Term / Meaning"], ["IT", "Information Technology"]]),
      sec("Responsibilities"), tbl([["Role", "Responsibilities"], ["IT Specialist", "Runs the backup."]]),
      sec("Forms List:"), tbl([["Code", "Title"], ["QAS004-F01/V01", "Data Backup logbook"]]),
      sec("Appendices List:"), p("N/A"),
      sec("Procedure"), p("Preparation", { num: [1, 1] }), p("Close every file first."),
      sec("References:"), p("N/A."),
      sec("Appendices:"), p("N/A"),
      sec("Change History:"), tbl([["Issue No.", "Issue Date", "List of Changes"], ["01", "26/11/2026", "First issue"]]),
    ].join(""));
    const read = sopInTemplate(quality, "QAS004 Backup SOP.docx");
    expect(read).not.toBeNull();
    expect(read!.forms).toEqual([{ code: "QAS004-F01/V01", title: "Data Backup logbook" }]);
    expect(read!.text.definitions).toEqual([]);
    expect(read!.text.abbreviations).toEqual([{ term: "IT", meaning: "Information Technology" }]);
    expect(read!.text.references).toEqual([]);
    expect(read!.text.appendices).toEqual([]);
    expect(read!.text.procedure).toEqual([{ heading: "Preparation", text: "Close every file first." }]);
    expect(JSON.stringify(read!.text)).not.toMatch(/N\/A|Appendices List/);
    // Only a whole "N/A" says nothing: a line that mentions it is kept as written.
    expect(saysNothing("N/A")).toBe(true);
    expect(saysNothing(" n/a. ")).toBe(true);
    expect(saysNothing("Not applicable")).toBe(true);
    expect(saysNothing("—")).toBe(true);
    expect(saysNothing("N/A for sites without a laboratory")).toBe(false);
    expect(saysNothing("NAFDAC")).toBe(false);
  });

  it("DC-23 the save that keeps a text read from Word names the file and its fingerprint in the audit trail", async () => {
    const w = await makeWorld();
    const { document, issue } = sopWithForm(w, []);
    const read = sopFromWord(SOP_DOCX, "QAS901.docx");
    saveSopText(w.db, w.author, issue.id, read.text, read.file);
    expect(lastAudit(w.db)).toMatchObject({ action: "SOP text saved", entity_ref: document.code });
    expect(lastAudit(w.db).summary).toContain("read from the Word file QAS901.docx");
    expect(JSON.parse(lastAudit(w.db).after_json as string)).toMatchObject({ readFromWord: { file: "QAS901.docx", sha256: sha256(SOP_DOCX) } });
    // A fingerprint that is not one is not recorded as one.
    saveSopText(w.db, w.author, issue.id, { ...read.text, purpose: "Changed." }, { file: "x.docx", sha256: "not a fingerprint" });
    expect(JSON.parse(lastAudit(w.db).after_json as string).readFromWord).toBeUndefined();
  });
});

describe("a draft deleted (DC-24)", () => {
  it("DC-24 its author deletes a draft never approved, with its forms; the record stays, the lists forget it, the code is never given again", async () => {
    const w = await makeWorld();
    const { document, issue, forms } = sopWithForm(w);
    saveSopText(w.db, w.author, issue.id, FULL);
    expect(canDeleteDraft(w.db, w.author, document)).toBe(true);
    expect(canDeleteDraft(w.db, w.controller, document)).toBe(true);
    expect(canDeleteDraft(w.db, w.approver, document)).toBe(true);
    expect(canDeleteDraft(w.db, w.reviewer, document)).toBe(false);
    expect(() => deleteDraft(w.db, w.reviewer, document.code, "Written twice by mistake.")).toThrow(/Only its author, Document Control or the Quality Approver/);
    expect(() => deleteDraft(w.db, w.author, document.code, " ")).toThrow(/reason/);

    const gone = deleteDraft(w.db, w.author, document.code, "Written twice by mistake.");
    expect(gone.map((d) => d.code)).toEqual([document.code, forms[0].code]);
    expect(auditActions(w.db).slice(-2)).toEqual(["Draft deleted", "Draft deleted"]);
    expect(lastAudit(w.db)).toMatchObject({ entity_ref: forms[0].code, actor_name: w.author.name, reason: "Written twice by mistake." });
    for (const d of gone) {
      const now = getDocument(w.db, d.code)!;
      expect(now.cancelled).toBe(1);
      expect(wasDeleted(w.db, now)).toBe(true);
      expect(issuesOf(w.db, now.id).map((i) => i.status)).toEqual(["cancelled"]);
    }
    expect(journalOf(w.db, document.code)[0]).toMatchObject({ comment: "Draft deleted", status: "Deleted" });
    // Nothing GxP is erased: what was written is still there.
    expect(latestSopText(w.db, issue.id)!.text).toEqual(FULL);
    // It leaves the master list and every To Do, unless Document Control asks for the deleted drafts.
    expect(registerFor(w.db, w.controller).map((r) => r.code)).not.toContain(document.code);
    expect(registerFor(w.db, w.controller, { deleted: true }).filter((r) => r.deleted).map((r) => r.code)).toEqual([document.code, forms[0].code]);
    expect(register(w.db).find((r) => r.code === document.code)).toMatchObject({ deleted: 1 });
    expect(onTheirWay(w.db, w.author)).toEqual([]);
    // Its code is retired: the next SOP gets the next number.
    expect(proposeCode(w.db, "SOP", "QA").code).not.toBe(document.code);
    expect(() => deleteDraft(w.db, w.author, document.code, "Again, by mistake.")).toThrow(/already deleted or cancelled/);
  });

  it("DC-24 DC-14 an approved document is cancelled, never deleted; a draft under review is opened for changes first", async () => {
    const w = await makeWorld();
    const live = effectiveDocument(w);
    expect(canDeleteDraft(w.db, w.approver, live.document)).toBe(false);
    expect(() => deleteDraft(w.db, w.approver, live.document.code, "Not needed any more.")).toThrow(/has been approved, so it is no longer a draft/);

    const inReview = documentInReview(w, { title: "Handling of complaints" });
    expect(canDeleteDraft(w.db, w.author, inReview.document)).toBe(false);
    expect(() => deleteDraft(w.db, w.author, inReview.document.code, "Not needed any more.")).toThrow(/is under review\. Open it for changes again first/);
    expect(getIssue(w.db, inReview.issue.id)!.status).toBe("in_review");

    // A form whose SOP is out for review is reviewed with it, so it is not deleted on its own.
    const { document, issue, forms } = sopWithForm(w);
    saveSopText(w.db, w.author, issue.id, FULL);
    saveSopText(w.db, w.author, openIssue(w.db, forms[0].id)!.id, FORM);
    await makeSopPdf(w.db, w.controller, issue.id, w.dataDir, paper, print, [w.reviewer.id]);
    for (const f of writtenForms(w.db, issue.id)) await makeSopPdf(w.db, w.controller, f.issue.id, w.dataDir, paper, print, [w.reviewer.id]);
    sendPack(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    expect(canDeleteDraft(w.db, w.author, getDocument(w.db, forms[0].code)!)).toBe(false);
    expect(() => deleteDraft(w.db, w.author, forms[0].code, "Not needed any more.")).toThrow(/under review\. Open its SOP for changes again first/);
    expect(getDocument(w.db, document.code)!.cancelled).toBe(0);
  });
});

describe("a form written in AEGIS (DC-25)", () => {
  it("DC-25 DC-21 a form written in AEGIS is ready once its text is complete, and its paper is made with the SOP's when the pack is sent", async () => {
    const w = await makeWorld();
    const { document, issue, forms } = sopWithForm(w);
    const formIssue = openIssue(w.db, forms[0].id)!;
    saveSopText(w.db, w.author, issue.id, FULL);
    expect(stillToDo(w.db, issue.id).forms.map((f) => f.doc.code)).toEqual([forms[0].code]);
    expect(() => assertReady(w.db, w.controller, issue.id, [w.reviewer.id])).toThrow(new RegExp(`Write ${forms[0].code} Change request form in AEGIS, or attach its PDF, first`));

    // Half written: still to do, and the page says what is missing.
    expect(saveSopText(w.db, w.author, formIssue.id, { ...FORM, appendices: [{ title: "The request", text: "" }] }).missing).toEqual(["a part's heading or its lines in the form"]);
    expect(stillToDo(w.db, issue.id).forms).toHaveLength(1);
    expect(missingParts(normaliseSopText({}), "Form")).toEqual(["the form itself"]);

    saveSopText(w.db, w.author, formIssue.id, FORM);
    expect(stillToDo(w.db, issue.id)).toMatchObject({ text: [], forms: [] });
    expect(stageOf(w.db, getIssue(w.db, issue.id)!)).toBe("send");
    expect(writtenForms(w.db, issue.id).map((f) => f.doc.code)).toEqual([forms[0].code]);

    // Sending: the SOP's paper and the form's, each with the reviewers on it, then the pack goes.
    papers.length = 0;
    await makeSopPdf(w.db, w.controller, issue.id, w.dataDir, paper, print, [w.reviewer.id]);
    for (const f of writtenForms(w.db, issue.id)) await makeSopPdf(w.db, w.controller, f.issue.id, w.dataDir, paper, print, [w.reviewer.id]);
    sendPack(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    expect(getIssue(w.db, formIssue.id)).toMatchObject({ status: "in_review" });
    expect(getIssue(w.db, formIssue.id)!.file_sha256).toBeTruthy();
    expect(draftSource(w.db, getIssue(w.db, formIssue.id)!)).toBe("text");
    expect(packOf(w.db, document.id).map((p) => p.issue.status)).toEqual(["in_review"]);

    // The form's paper is the form: no cover and no signature page (it is signed on its SOP's), its head names it a Form of its SOP.
    const formPaper = papers[1];
    expect(formPaper).toContain('class="form-paper"');
    expect(formPaper).toContain(`Form of <b>${document.code}</b> Handling of change control`);
    expect(formPaper).toContain("<b class=\"tech\">Form</b>");
    expect(formPaper).not.toContain('data-name="Signatures"');
    expect(formPaper).not.toContain('class="cover');
    expect(formPaper).toContain("How to fill it in");
    expect(formPaper).toContain("The request");
    expect(formPaper).toContain("<th>Item</th>");
    expect(papers[0]).toContain("Standard Operating Procedure");
  });

  it("DC-25 DC-21 DC-31 a form's text changed after its paper was made stops the approval, as for the SOP", async () => {
    const w = await makeWorld();
    const { issue, forms } = sopWithForm(w);
    const formIssue = openIssue(w.db, forms[0].id)!;
    saveSopText(w.db, w.author, issue.id, FULL);
    saveSopText(w.db, w.author, formIssue.id, FORM);
    await makeSopPdf(w.db, w.controller, issue.id, w.dataDir, paper, print, [w.reviewer.id]);
    await makeSopPdf(w.db, w.controller, formIssue.id, w.dataDir, paper, print, [w.reviewer.id]);
    sendPack(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    const review = w.db.prepare("SELECT id FROM reviews WHERE issue_id = ?").get(issue.id) as { id: number };
    recordPackReview(w.db, w.reviewer, review.id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    // The form is corrected while under review, but its paper is not made again.
    saveSopText(w.db, w.author, formIssue.id, { ...FORM, purpose: "Fill in two forms for each change." });
    const approval = { approverId: w.approver.id, approvedOn: cairoDay(), effectiveDate: cairoDay(), scanHash: storePdf(w, `signed ${Math.random()}`), jobTitles: [NOBODYS_JOB] };
    // One answer covers the pack, so a change in the form ends it on the SOP as well (DC-31).
    expect(() => recordPackApproval(w.db, w.controller, issue.id, approval)).toThrow(/Every reviewer must record/);
    const answerAgain = () => recordPackReview(w.db, w.reviewer, latestRound(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    expect(answerAgain).toThrow(new RegExp(`${forms[0].code} was changed after its paper was made`));
    await makeSopPdf(w.db, w.controller, formIssue.id, w.dataDir, paper, print);
    answerAgain();
    expect(() => recordPackApproval(w.db, w.controller, issue.id, approval)).not.toThrow();
  });

  it("DC-25 the facts of a form's paper name the form and its SOP", async () => {
    const w = await makeWorld();
    const { document, forms } = sopWithForm(w);
    const f = sopFacts(w.db, openIssue(w.db, forms[0].id)!.id);
    expect(f).toMatchObject({ kind: "Form", parent: { code: document.code, title: "Handling of change control" }, code: `${forms[0].code}/V01`, title: "Change request form" });
    expect(sopFacts(w.db, openIssue(w.db, document.id)!.id)).toMatchObject({ kind: "SOP", parent: null });
  });

  it("DC-25 a form read from Word prints as the form: one box per choice, a rule for =====, ruled lines for dots, its title once", async () => {
    const w = await makeWorld();
    const { forms } = sopWithForm(w);
    // As Quality's F1 reads from Word: a row of choices with Word's spacer cells, a line of dots, a separator.
    const text = [
      "Request type:",
      "| Creation |  |  | Modification |  |  |  | Cancellation |  |",
      "Justification of request",
      ".".repeat(1146),
      "=".repeat(77),
      "| Approved |  |  | Rejected |  |",
      "Checked by Quality Assurance:",
      "| Item | Yes | No |",
      "| Impact assessed | | |",
    ].join("\n");
    const html = sopPaperHtml(sopFacts(w.db, openIssue(w.db, forms[0].id)!.id), { ...normaliseSopText({}), appendices: [{ title: "Change request form", text }] }, "19 Dec 2026, 21:00 Cairo time");
    const flow = html.slice(html.indexOf('<div id="flow">'));
    // Each label gets one box, however many empty cells Word put after it.
    expect(flow).toContain('<div class="fx"><span class="fc">Creation<i class="bx"></i></span><span class="fc">Modification<i class="bx"></i></span><span class="fc">Cancellation<i class="bx"></i></span></div>');
    expect(flow).toContain('<span class="fc">Approved<i class="bx"></i></span><span class="fc">Rejected<i class="bx"></i></span>');
    // Word gave the 1,146 dots seven lines on its page; the paper gives seven ruled lines, and no dots.
    expect(flow.match(/<div class="wl"><\/div>/g)).toHaveLength(7);
    expect(flow).not.toContain("....");
    expect(flow).toContain('<hr class="fsep">');
    expect(flow).not.toContain("=====");
    // A table of more than one row stays a table to fill in.
    expect(flow).toContain("<th>Item</th>");
    // The one part is named as the form: the title is printed once, at the head, not again as section 01.
    expect(flow).not.toContain('data-sec="01"');
    expect(flow).toContain('data-name="Form"');
  });
});

describe("the date of the QAS001-F01 request", () => {
  it("DC-21 the date is typed day first, today filled in; a later day or a day that does not exist is refused", () => {
    expect(typedOf("2026-12-19")).toBe("19/12/2026");
    expect(typedOf("19/12/2026")).toBe("");
    expect(typedDay("19/12/2026")).toBe("2026-12-19");
    expect(typedDay("9.1.2026")).toBe("2026-01-09");
    expect(typedDay("31/02/2026")).toBe("");
    expect(typedDay("12/19/2026")).toBe("");
    expect(typedDay("yesterday")).toBe("");
    expect(requestSigned(typedOf("2026-12-19"), "2026-12-19")).toBe("QAS001-F01 signed 19 Dec 2026");
    expect(() => requestSigned("20/12/2026", "2026-12-19")).toThrow(/never a later day/);
    expect(() => requestSigned("31/02/2026", "2026-12-19")).toThrow(/day first/);
    expect(() => requestSigned("", "2026-12-19")).toThrow(/day first/);
  });

  it("DC-21 the request date and its document are created together", async () => {
    const w = await makeWorld();
    const made = createDocument(w.db, w.controller, {
      type: "SOP", department: "QA", title: "Handling of change control", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: requestSigned("14/12/2026", TODAY),
    });
    expect(lastAudit(w.db).summary).toBeTruthy();
    expect(JSON.stringify(w.db.prepare("SELECT * FROM audit_events WHERE entity_ref = ?").all(made.document.code))).toContain("QAS001-F01 signed 14 Dec 2026");
  });
});
