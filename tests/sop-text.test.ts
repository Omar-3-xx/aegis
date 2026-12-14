import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { createDocument, getIssue, openRevision } from "../src/lib/documents.ts";
import { filesDir, readFile } from "../src/lib/files.ts";
import {
  latestSopText, makeSopPdf, missingParts, normaliseSopText, saveSopText, sopFacts, sopTextHash, sopTextVersions, startingText, type SopText,
} from "../src/lib/sop-text.ts";
import { esc, prose, sopPaperHtml } from "../src/paper/paper.ts";
import { findChrome, printPdf } from "../src/paper/print.ts";
import { approve, auditActions, documentInReview, lastAudit, makeWorld, pdfBytes, type World } from "./helpers.ts";

const FULL: SopText = {
  purpose: "This SOP sets out how a change is controlled.",
  scope: "It applies to every department.\n- controlled documents\n- computerised systems",
  definitions: [{ term: "Change owner", meaning: "The person who raises the change." }],
  abbreviations: [{ term: "QA", meaning: "Quality Assurance" }],
  responsibilities: [{ role: "Quality Assurance", duties: "- Classifies the change\n- Closes the change" }],
  procedure: [
    { heading: "Raising a change", text: "1. Fill in the form.\n2. Send it to Quality Assurance." },
    { heading: "Closing the change", text: "Quality Assurance closes the change once every action is done." },
  ],
  references: ["QAS001 Preparation and control of SOPs"],
  appendices: [{ title: "Examples", text: "- New supplier: major" }],
};

function draftSop(w: World, title = "Handling of change control") {
  return createDocument(w.db, w.controller, {
    type: "SOP", department: "QA", title, processOwner: "Quality Assurance", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01 request 2026-014",
  });
}

const fakePrint = async (html: string) => pdfBytes(`paper ${html.length} ${Math.random()}`);
const paperOf = (f: Parameters<typeof sopPaperHtml>[0], t: SopText, savedAt: string) => sopPaperHtml(f, t, savedAt);

describe("SOP writing", () => {
  it("DC-19 the author or Document Control writes the SOP; every save is kept and audited with its fingerprint", async () => {
    const w = await makeWorld();
    const { document, issue } = draftSop(w);
    expect(() => saveSopText(w.db, w.reviewer, issue.id, FULL)).toThrow(/Only Document Control or the author/);
    const first = saveSopText(w.db, w.author, issue.id, { ...FULL, procedure: [] });
    expect(first).toMatchObject({ saved: true, missing: ["Procedure"] });
    expect(lastAudit(w.db)).toMatchObject({ action: "SOP text saved", entity_ref: document.code, actor_name: w.author.name });
    expect(JSON.parse(lastAudit(w.db).after_json as string)).toMatchObject({ text: first.sha256, stillToWrite: ["Procedure"] });

    // The same text again records nothing; a change is a new version, and the old one stays.
    expect(saveSopText(w.db, w.author, issue.id, { ...FULL, procedure: [] }).saved).toBe(false);
    const second = saveSopText(w.db, w.controller, issue.id, FULL);
    expect(second).toMatchObject({ saved: true, missing: [] });
    expect(sopTextVersions(w.db, issue.id)).toBe(2);
    expect(latestSopText(w.db, issue.id)).toMatchObject({ sha256: second.sha256, saved_by: w.controller.name, text: FULL });
    expect(second.sha256).toBe(sopTextHash(FULL));
    expect(auditActions(w.db).filter((a) => a === "SOP text saved")).toHaveLength(2);
  });

  it("DC-19 a saved text is never changed or deleted, and nothing is saved once the issue is approved", async () => {
    const w = await makeWorld();
    const { document, issue } = documentInReview(w, { title: "Handling of change control" });
    saveSopText(w.db, w.author, issue.id, FULL);
    expect(() => w.db.prepare("UPDATE sop_texts SET content = '{}'").run()).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM sop_texts").run()).toThrow(/never deleted/);
    approve(w, issue.id);
    expect(getIssue(w.db, issue.id)!.status).toBe("effective");
    expect(() => saveSopText(w.db, w.author, issue.id, { ...FULL, purpose: "Changed after approval." })).toThrow(/approved issue is locked/);
    // The schema refuses it too, for someone writing to the file directly.
    expect(() => w.db.prepare("INSERT INTO sop_texts (issue_id, content, content_sha256, saved_by, saved_at) VALUES (?, '{}', 'x', ?, 'x')").run(issue.id, w.author.id)).toThrow(/approved issue is locked/);

    // A revision starts from the text of the issue before it.
    const rev = openRevision(w.db, w.controller, document.code, w.author.id, "Closure needs QA's signature.");
    expect(startingText(w.db, rev)).toEqual({ text: FULL, from: "previous" });
  });

  it("DC-19 only an SOP is written in AEGIS", async () => {
    const w = await makeWorld();
    const { document } = draftSop(w);
    const form = createDocument(w.db, w.controller, { type: "Form", department: "QA", parentCode: document.code, title: "Change request form", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    expect(() => saveSopText(w.db, w.author, form.issue.id, FULL)).toThrow(/Only an SOP/);
  });

  it("DC-19 the screen's text is checked and tidied: empty rows dropped, sizes bounded, every part named when missing", () => {
    const t = normaliseSopText({
      purpose: "  Why\r\n", scope: "Where", definitions: [{ term: "", meaning: "" }, { term: "A", meaning: "B" }], references: [{ text: "One" }, { text: " " }, "Two"],
      procedure: [{ heading: "Step", text: "" }], responsibilities: [{ role: "QA", duties: "Everything" }], extra: "ignored",
    });
    expect(t).toEqual({ ...normaliseSopText({}), purpose: "Why", scope: "Where", definitions: [{ term: "A", meaning: "B" }], references: ["One", "Two"], procedure: [{ heading: "Step", text: "" }], responsibilities: [{ role: "QA", duties: "Everything" }] });
    expect(missingParts(t)).toEqual(["a step heading or its text in Procedure"]);
    expect(missingParts(normaliseSopText({}))).toEqual(["Purpose", "Scope", "Responsibilities", "Procedure"]);
    expect(() => normaliseSopText({ purpose: "x".repeat(20_001) })).toThrow(/longer than/);
    expect(() => normaliseSopText({ procedure: "not a list" })).toThrow(/must be a list/);
    expect(() => normaliseSopText({ purpose: 5 })).toThrow(/must be text/);
  });

  it("DC-19 AEGIS fills in the control details: code, issue, department, signatories, forms and change history", async () => {
    const w = await makeWorld();
    const { document, issue } = documentInReview(w, { title: "Handling of change control" });
    createDocument(w.db, w.controller, { type: "Form", department: "QA", parentCode: document.code, title: "Change request form", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    const f = sopFacts(w.db, issue.id, "2026-12-14");
    expect(f).toMatchObject({
      code: document.code, title: "Handling of change control", issueNo: "01", statusLabel: "Draft for review", department: "Quality Assurance",
      author: { name: w.author.name, title: w.author.job_title }, approverShort: w.approver.name, printedOn: "14 Dec 2026",
      forms: [{ code: `${document.code}-F01/V01`, title: "Change request form" }],
    });
    expect(f.signatories).toEqual([
      { step: "Prepared by", name: w.author.name, title: w.author.job_title },
      { step: "Reviewed by", name: w.reviewer.name, title: w.reviewer.job_title },
      { step: "Approved by", name: w.approver.name, title: w.approver.job_title },
    ]);
    expect(f.history).toEqual([{ issue: "01", date: expect.stringMatching(/^In Review, \d{2} \w{3} \d{4}$/), change: "New document." }]);
  });

  it("DC-19 the paper escapes every value the author wrote and carries every section of the template", async () => {
    const w = await makeWorld();
    const { issue } = draftSop(w, "Change <b>control</b>");
    const hostile: SopText = { ...FULL, purpose: `<script>alert("x")</script> & more`, procedure: [{ heading: "<img src=x onerror=alert(1)>", text: "Plain" }] };
    const html = sopPaperHtml(sopFacts(w.db, issue.id), hostile, "14 Dec 2026, 14:40 Cairo time");
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>control</b>");
    expect(html).toContain(esc(`<script>alert("x")</script> & more`));
    for (const name of ["Purpose", "Scope", "Definitions", "Abbreviations", "Responsibilities", "Forms", "Procedure", "References", "Appendices", "Signatures", "Change history"]) {
      expect(html, name).toContain(name);
    }
    expect(html).not.toMatch(/(?:src|href)="https?:/); // the page needs nothing from outside
    expect(prose("Intro\n- one\n- two\n\n1. first\n2. second")).toEqual([
      '<p class="pp">Intro</p>', '<ul class="sq"><li>one</li></ul>', '<ul class="sq"><li>two</li></ul>',
      '<div class="np"><span class="n">1</span><span>first</span></div>', '<div class="np"><span class="n">2</span><span>second</span></div>',
    ]);
    // A long step number ("7.15.10") widens the number column for every step of its text, so it never touches its words.
    expect(prose("7.15.9. ninth\n- a point\n7.15.10. tenth")).toEqual([
      '<div class="np w"><span class="n">7.15.9</span><span>ninth</span></div>', '<ul class="sq"><li>a point</li></ul>',
      '<div class="np w"><span class="n">7.15.10</span><span>tenth</span></div>',
    ]);
    expect(prose("7.2.9. ninth\n7.2.10. tenth")[1]).toBe('<div class="np"><span class="n">7.2.10</span><span>tenth</span></div>');
  });

  it("DC-19 the paper is made only from a complete saved text; its PDF becomes the draft and records the text's fingerprint", async () => {
    const w = await makeWorld();
    const { document, issue } = draftSop(w);
    await expect(makeSopPdf(w.db, w.author, issue.id, w.dataDir, paperOf, fakePrint)).rejects.toThrow(/Save the SOP's text first/);
    saveSopText(w.db, w.author, issue.id, { ...FULL, scope: "" });
    await expect(makeSopPdf(w.db, w.author, issue.id, w.dataDir, paperOf, fakePrint)).rejects.toThrow(/please write: Scope/);
    const { sha256: text } = saveSopText(w.db, w.author, issue.id, FULL);
    const made = await makeSopPdf(w.db, w.author, issue.id, w.dataDir, paperOf, fakePrint);
    expect(made.text).toBe(text);
    expect(getIssue(w.db, issue.id)!.file_sha256).toBe(made.sha256);
    expect(readFile(filesDir(w.dataDir), made.sha256).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(auditActions(w.db).slice(-2)).toEqual(["Draft file attached", "SOP paper made"]);
    expect(lastAudit(w.db)).toMatchObject({ entity_ref: document.code, actor_name: w.author.name });
    expect(JSON.parse(lastAudit(w.db).after_json as string)).toEqual({ text, file: made.sha256 });
  });

  it.runIf(!!findChrome())("DC-19 the server prints the paper to a real PDF with the template's pages", async () => {
    const w = await makeWorld();
    const { issue } = draftSop(w);
    saveSopText(w.db, w.author, issue.id, FULL);
    const made = await makeSopPdf(w.db, w.author, issue.id, w.dataDir, paperOf, printPdf);
    const bytes = readFile(filesDir(w.dataDir), made.sha256);
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const pages = (await PDFDocument.load(bytes)).getPageCount();
    expect(pages).toBeGreaterThanOrEqual(4); // the cover, the control page and the sections
  }, 60_000);

  it("DC-19 the host installs the browser that prints the paper", () => {
    const docker = readFileSync(join(process.cwd(), "Dockerfile"), "utf8");
    expect(docker).toMatch(/apt-get install[^\n]*chromium/);
    expect(docker).toContain("AEGIS_CHROME=/usr/bin/chromium");
  });
});
