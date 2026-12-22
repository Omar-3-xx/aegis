import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { attachEffectiveCopy, createDocument, getIssue, openRevision, recordReview, reviewsOf, sendForReview } from "../src/lib/documents.ts";
import { filesDir, readFile, storeFile } from "../src/lib/files.ts";
import {
  latestSopText, makeEffectiveCopy, makeSopPdf, missingParts, needsEffectiveCopy, normaliseSopText, saveSopText, sopFacts, sopTextHash, sopTextVersions, startingText,
  type SopFacts, type SopText,
} from "../src/lib/sop-text.ts";
import { openDb } from "../src/lib/store/db.ts";
import { SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { nextNumber, tableFromPaste } from "../src/lib/sop-format.ts";
import { esc, prose, sopPaperHtml } from "../src/paper/paper.ts";
import { findChrome, printPdf } from "../src/paper/print.ts";
import { approve, auditActions, beforeSchema6, documentInReview, effectiveDocument, lastAudit, makeWorld, pdfBytes, storePdf, TODAY, type World } from "./helpers.ts";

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
    const { document, issue } = await approvedSopWrittenInAegis(w);
    expect(() => w.db.prepare("UPDATE sop_texts SET content = '{}'").run()).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM sop_texts").run()).toThrow(/never deleted/);
    expect(issue.status).toBe("effective");
    expect(() => saveSopText(w.db, w.author, issue.id, { ...FULL, purpose: "Changed after approval." })).toThrow(/approved issue is locked/);
    // The schema refuses it too, for someone writing to the file directly.
    expect(() => w.db.prepare("INSERT INTO sop_texts (issue_id, content, content_sha256, saved_by, saved_at) VALUES (?, '{}', 'x', ?, 'x')").run(issue.id, w.author.id)).toThrow(/approved issue is locked/);

    // A revision starts from the text of the issue before it.
    const rev = openRevision(w.db, w.controller, document.code, w.author.id, "Closure needs QA's signature.");
    expect(startingText(w.db, rev)).toEqual({ text: FULL, from: "previous" });
  });

  it("DC-19 DC-25 DC-27 an SOP, a form, and a policy, manual or report in its own sections are all written in AEGIS", async () => {
    const w = await makeWorld();
    const { document } = draftSop(w);
    const form = createDocument(w.db, w.controller, { type: "Form", department: "QA", parentCode: document.code, title: "Change request form", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    const part = { ...normaliseSopText({}), appendices: [{ title: "Request", text: "Requested by: ________\n| Item | Yes | No |\n| Impact assessed | | |" }] };
    expect(saveSopText(w.db, w.author, form.issue.id, part)).toMatchObject({ saved: true, missing: [] });
    expect(JSON.parse(lastAudit(w.db).after_json as string)).toMatchObject({ formParts: 1, stillToWrite: [] });
    const policy = createDocument(w.db, w.controller, { type: "Policy", department: "QA", title: "Quality policy", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    // DC-27: a policy keeps its own sections; Purpose, Scope and Responsibilities are an SOP's, never asked of it.
    const own = { ...normaliseSopText({}), procedure: [{ heading: "Our commitment", text: "Sato makes medicines that are safe." }] };
    expect(saveSopText(w.db, w.author, policy.issue.id, own)).toMatchObject({ saved: true, missing: [] });
    expect(JSON.parse(lastAudit(w.db).after_json as string)).toMatchObject({ sections: 1, stillToWrite: [] });
    expect(missingParts(normaliseSopText({}), "Document")).toEqual(["its sections"]);
    expect(missingParts({ ...own, procedure: [{ heading: "Our commitment", text: "" }] }, "Document")).toEqual(["a section's heading or its text"]);
    expect(missingParts({ ...own, appendices: [{ title: "Signatures", text: "" }] }, "Document")).toEqual(["an appendix title or its text"]);
  });

  it("DC-27 a policy's paper names its own type and prints its own sections in order, escaped, with no SOP section", async () => {
    const w = await makeWorld();
    const policy = createDocument(w.db, w.controller, { type: "Policy", department: "QA", title: "Quality policy", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    const t: SopText = {
      ...normaliseSopText({}),
      purpose: "Sato Pharma commits to quality.",
      procedure: [{ heading: "Our <commitment>", text: "1. Safe medicines.\n2. Trained people." }, { heading: "Review", text: "This policy is reviewed every year." }],
      references: ["ICH Q10"],
      appendices: [{ title: "Signatures", text: "Signed by the managing director." }],
    };
    saveSopText(w.db, w.author, policy.issue.id, t);
    const html = sopPaperHtml(sopFacts(w.db, policy.issue.id), t, TODAY);
    const heads = [...html.matchAll(/<h2 class="s" data-sec="(\d+)" data-name="([^"]*)"/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(heads).toEqual(["00 Document control", "01 Introduction", "02 Our &lt;commitment&gt;", "03 Review", "04 References", "05 Appendices", "06 Change history"]);
    expect(html).toContain("AEGIS · Policy");
    expect(html).toContain("This page carries the policy's control details");
    expect(html).not.toContain("Standard Operating Procedure");
    expect(html).not.toMatch(/data-name="(Purpose|Scope|Responsibilities|Procedure)"/);
    expect(html).not.toContain("<commitment>");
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
    expect(f.history).toEqual([{ issue: "01", date: expect.stringMatching(/^In Review, \d{2} \w{3} \d{4}$/), change: "First issue." }]);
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
    // QAS001's own template keeps the change history at the end, after the Appendices (Quality, 19 December 2026).
    expect(html.indexOf('data-name="Appendices"')).toBeLessThan(html.indexOf('data-sec="10" data-name="Change history"'));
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

  it("DC-19 the paper prints a table the author wrote, escaped, with its first row as the heading", () => {
    const blocks = prose("Check the batch:\n| Item | Limit |\n| --- | --- |\n| pH | 6.5 <b>to</b> 7.5 |\n| Colour\n- then sign");
    expect(blocks[0]).toBe('<p class="pp">Check the batch:</p>');
    expect(blocks[1]).toBe(
      '<table class="t wt"><colgroup><col><col></colgroup><thead><tr class="tech"><th>Item</th><th>Limit</th></tr></thead>' +
        "<tbody><tr><td>pH</td><td>6.5 &lt;b&gt;to&lt;/b&gt; 7.5</td></tr><tr><td>Colour</td><td></td></tr></tbody></table>",
    );
    expect(blocks[2]).toBe('<ul class="sq"><li>then sign</li></ul>');
    // A table copied from Word or Excel arrives with tabs between its cells; it becomes table rows, a line with no tab stays.
    expect(tableFromPaste("Item\tLimit\r\npH\t6.5 | 7.5\r\nNote")).toBe("| Item | Limit |\n| pH | 6.5 / 7.5 |\nNote");
    expect(tableFromPaste("No tab here")).toBeNull();
    // The numbered-step button follows the last number above the cursor.
    expect(nextNumber("")).toBe("1");
    expect(nextNumber("Intro\n1. first\n2. second\nmore")).toBe("3");
    expect(nextNumber("7.2. one\n- a point")).toBe("7.3");
  });

  it("DC-19 the paper prints Abbreviations before Definitions, as Quality asked on 19 December 2026", async () => {
    const w = await makeWorld();
    const { issue } = draftSop(w);
    const html = sopPaperHtml(sopFacts(w.db, issue.id), FULL, "19 Dec 2026, 14:40 Cairo time");
    const at = (name: string) => html.indexOf(`data-name="${name}"`);
    expect(at("Scope")).toBeLessThan(at("Abbreviations"));
    expect(at("Abbreviations")).toBeLessThan(at("Definitions"));
    expect(at("Definitions")).toBeLessThan(at("Responsibilities"));
    expect(html.indexOf('data-sec="03" data-name="Abbreviations"')).toBeGreaterThan(0);
    // The contents list on the control page follows the same order.
    const toc = html.slice(html.indexOf('<nav class="toc">'));
    expect(toc.indexOf("Abbreviations")).toBeLessThan(toc.indexOf("Definitions"));
  });

  it("DC-19 the paper is made only from a complete saved text; its PDF becomes the draft and records the text's fingerprint", async () => {
    const w = await makeWorld();
    const { document, issue } = draftSop(w);
    await expect(makeSopPdf(w.db, w.author, issue.id, w.dataDir, paperOf, fakePrint)).rejects.toThrow(/Save the text of QAS\d{3} first/);
    saveSopText(w.db, w.author, issue.id, { ...FULL, scope: "" });
    await expect(makeSopPdf(w.db, w.author, issue.id, w.dataDir, paperOf, fakePrint)).rejects.toThrow(/please write: Scope/);
    const { sha256: text } = saveSopText(w.db, w.author, issue.id, FULL);
    const made = await makeSopPdf(w.db, w.author, issue.id, w.dataDir, paperOf, fakePrint);
    expect(made.text).toBe(text);
    expect(getIssue(w.db, issue.id)!.file_sha256).toBe(made.sha256);
    expect(readFile(filesDir(w.dataDir), made.sha256).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(auditActions(w.db).slice(-2)).toEqual(["Draft file attached", "SOP paper made"]);
    expect(lastAudit(w.db)).toMatchObject({ entity_ref: document.code, actor_name: w.author.name });
    expect(JSON.parse(lastAudit(w.db).after_json as string)).toEqual({ text, file: made.sha256, says: expect.stringMatching(/^[0-9a-f]{64}$/), reviewers: [] });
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

/** An SOP written in AEGIS, its paper made, reviewed and approved: Effective on TODAY, signed four days before. */
async function approvedSopWrittenInAegis(w: World) {
  const { document, issue } = draftSop(w);
  const { sha256: text } = saveSopText(w.db, w.author, issue.id, FULL);
  const { sha256: draft } = await makeSopPdf(w.db, w.author, issue.id, w.dataDir, paperOf, fakePrint, [w.reviewer.id]);
  sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
  recordReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
  return { document, issue: approve(w, issue.id), text, draft };
}

describe("the Effective copy", () => {
  it("DC-19 DC-07 once approved, the paper is made again from the approved text as the Effective copy; the signed draft stays as it was", async () => {
    const w = await makeWorld();
    const { document, issue, text, draft } = await approvedSopWrittenInAegis(w);
    expect(issue.status).toBe("effective");
    expect(needsEffectiveCopy(w.db, issue)).toBe(true);
    await expect(makeEffectiveCopy(w.db, w.author, issue.id, w.dataDir, paperOf, fakePrint)).rejects.toThrow(/Only Document Control/);

    let seen: { facts?: SopFacts; text?: SopText } = {};
    const capture = (f: SopFacts, t: SopText, savedAt: string) => {
      seen = { facts: f, text: t };
      return sopPaperHtml(f, t, savedAt);
    };
    const copy = await makeEffectiveCopy(w.db, w.controller, issue.id, w.dataDir, capture, fakePrint);
    expect(seen.facts).toMatchObject({
      status: "effective", statusLabel: "Effective", copy: "effective", issueDate: "10 Dec 2026", effective: "14 Dec 2026", approverShort: w.approver.name,
    });
    expect(seen.text).toEqual(FULL);
    const after = getIssue(w.db, issue.id)!;
    expect(after).toMatchObject({ file_sha256: draft, effective_sha256: copy.sha256 });
    expect(copy.sha256).not.toBe(draft);
    expect(readFile(filesDir(w.dataDir), copy.sha256).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(lastAudit(w.db)).toMatchObject({ action: "Effective copy made", entity_ref: document.code, actor_name: w.controller.name });
    expect(JSON.parse(lastAudit(w.db).after_json as string)).toEqual({ text, approvedFile: draft, file: copy.sha256 });

    // Made once, then fixed: never made again, replaced or removed, and the signed draft is untouched.
    expect(needsEffectiveCopy(w.db, after)).toBe(false);
    await expect(makeEffectiveCopy(w.db, w.controller, issue.id, w.dataDir, paperOf, fakePrint)).rejects.toThrow(/already has its Effective copy/);
    expect(() => w.db.prepare("UPDATE issues SET effective_sha256 = ? WHERE id = ?").run(draft, issue.id)).toThrow(/approved issue is locked/);
    expect(() => w.db.prepare("UPDATE issues SET effective_sha256 = NULL WHERE id = ?").run(issue.id)).toThrow(/approved issue is locked/);
    expect(() => w.db.prepare("UPDATE issues SET file_sha256 = ? WHERE id = ?").run(copy.sha256, issue.id)).toThrow(/approved issue is locked/);
  });

  it("DC-19 the Effective copy says Effective on its cover and control page; the draft says draft, not for use", async () => {
    const w = await makeWorld();
    const { issue } = await approvedSopWrittenInAegis(w);
    const facts = sopFacts(w.db, issue.id);
    const draftHtml = sopPaperHtml({ ...facts, statusLabel: "Draft for review", copy: "draft" }, FULL, "10 Dec 2026, 12:00 Cairo time");
    const copyHtml = sopPaperHtml({ ...facts, status: "effective", statusLabel: "Effective", copy: "effective" }, FULL, "10 Dec 2026, 12:00 Cairo time");
    expect(draftHtml).toContain('<span class="tag tech">Draft for review</span>');
    expect(draftHtml).toContain("draft, not for use");
    expect(copyHtml).toContain('<span class="tag tech">Effective</span>');
    expect(copyHtml).toContain('<span class="v">Effective</span>');
    expect(copyHtml).toContain("<b>Effective copy</b> of issue 01");
    expect(copyHtml).not.toContain("draft, not for use");
    expect(copyHtml).not.toMatch(/>Draft/);
  });

  it("DC-19 a draft never carries an Effective copy, and an approved file AEGIS did not make is not made again", async () => {
    const w = await makeWorld();
    const { issue } = draftSop(w);
    expect(() => w.db.prepare("UPDATE issues SET effective_sha256 = ? WHERE id = ?").run(storePdf(w, "a stray copy"), issue.id)).toThrow(/only once the issue is approved/);
    await expect(makeEffectiveCopy(w.db, w.controller, issue.id, w.dataDir, paperOf, fakePrint)).rejects.toThrow(/only once the issue is approved/);
    const { issue: uploaded } = effectiveDocument(w, { title: "An SOP attached as a PDF" });
    expect(needsEffectiveCopy(w.db, uploaded)).toBe(false);
    await expect(makeEffectiveCopy(w.db, w.controller, uploaded.id, w.dataDir, paperOf, fakePrint)).rejects.toThrow(/was not made in AEGIS/);
    expect(getIssue(w.db, uploaded.id)!.effective_sha256).toBeNull();
  });

  it("DC-19 DC-07 an uploaded paper gets its Effective copy from Document Control, once: a PDF, after approval, never the draft or the scan", async () => {
    const w = await makeWorld();
    const { document, issue: inReview } = documentInReview(w, { title: "An SOP attached as a PDF" });
    const early = storePdf(w, "printed Effective too early");
    expect(() => attachEffectiveCopy(w.db, w.controller, inReview.id, early)).toThrow(/only once the issue is approved/);
    const issue = approve(w, inReview.id);
    const copy = storePdf(w, `${document.code} Effective copy`);
    expect(() => attachEffectiveCopy(w.db, w.author, issue.id, copy)).toThrow(/Only Document Control/);
    expect(() => attachEffectiveCopy(w.db, w.controller, issue.id, issue.file_sha256!)).toThrow(/approved draft itself/);
    expect(() => attachEffectiveCopy(w.db, w.controller, issue.id, issue.scan_sha256!)).toThrow(/scan of the signed original/);
    const picture = storeFile(w.db, filesDir(w.dataDir), "cover.png", "image/png", new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(() => attachEffectiveCopy(w.db, w.controller, issue.id, picture)).toThrow(/must be a PDF/);
    expect(getIssue(w.db, issue.id)!.effective_sha256).toBeNull();

    attachEffectiveCopy(w.db, w.controller, issue.id, copy);
    expect(getIssue(w.db, issue.id)).toMatchObject({ file_sha256: issue.file_sha256, scan_sha256: issue.scan_sha256, effective_sha256: copy });
    expect(lastAudit(w.db)).toMatchObject({ action: "Effective copy attached", entity_ref: document.code, actor_name: w.controller.name });
    expect(JSON.parse(lastAudit(w.db).after_json as string)).toEqual({ approvedFile: issue.file_sha256, file: copy });
    expect(() => attachEffectiveCopy(w.db, w.controller, issue.id, storePdf(w, "a second copy"))).toThrow(/already has its Effective copy/);
    expect(() => w.db.prepare("UPDATE issues SET effective_sha256 = ? WHERE id = ?").run(early, issue.id)).toThrow(/approved issue is locked/);
  });

  it("DC-19 RT-02 a store made before the Effective copy is brought up to date with the column, the lock and the rule, and keeps its records", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aegis-v5-"));
    try {
      const path = join(dir, "aegis.db");
      const old = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(path);
      old.exec(beforeSchema6(SCHEMA));
      old.exec("PRAGMA user_version = 5");
      old.prepare("INSERT OR IGNORE INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', 'x')").run();
      old.prepare("INSERT INTO users (id, hr_id, name, status, created_at) VALUES (7, 'Q-1', 'Author', 'active', 'x')").run();
      old.prepare("INSERT INTO documents (id, code, title, type, department, seq, process_owner, retention_class, created_at) VALUES (4, 'QAS001', 'SOPs', 'SOP', 'QA', 1, 'QA', 'standard', 'a')").run();
      old.prepare("INSERT INTO issues (id, document_id, issue_no, status, author_id, change_summary, created_at) VALUES (3, 4, 1, 'effective', 7, 'New.', 'c')").run();
      const before = old.prepare("SELECT * FROM issues ORDER BY id").all();
      old.close();

      const db = openDb(path);
      expect((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
      expect(db.prepare("SELECT * FROM issues ORDER BY id").all()).toEqual(before.map((r) => ({ ...(r as object), effective_sha256: null })));
      const lock = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'issues_locked_after_approval'").get() as { sql: string };
      expect(lock.sql).toContain("OLD.effective_sha256 IS NOT NULL AND NEW.effective_sha256 IS NOT OLD.effective_sha256");
      expect(lock.sql).toContain("OLD.word_sha256 IS NOT NULL");
      expect(lock.sql).toContain("NEW.file_sha256 IS NOT OLD.file_sha256");
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'issues_effective_copy_after_approval'").get()).toEqual({ name: "issues_effective_copy_after_approval" });
      expect(() => db.prepare("UPDATE issues SET change_summary = 'x' WHERE id = 3").run()).toThrow(/approved issue is locked/);
      db.close();
      const again = openDb(path); // a second start changes nothing
      expect((again.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
      again.close();
    } finally {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* left in the temp folder */ }
    }
  });
});
