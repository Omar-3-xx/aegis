import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { describe, expect, it } from "vitest";
import { attachDraftFile, createDocument, getDocument, getIssue, latestRound, myReviews, openIssue, reviewsOf, sendForReview, type Approval } from "../src/lib/documents.ts";
import {
  addForm, assertReady, createWithForms, draftSource, onTheirWay, packOf, recordPackApproval, recordPackReview, requestSigned, sendPack, stageOf, stillToDo, titlesOf, travelsWith, usualRetention,
} from "../src/lib/pack.ts";
import { approvedPaperText, makeSopPdf, saveSopText, sopFacts, type SopText } from "../src/lib/sop-text.ts";
import { todoFor } from "../src/lib/todo.ts";
import { sopPaperHtml } from "../src/paper/paper.ts";
import { auditActions, lastAudit, lastAuditOf, makeWorld, pdfBytes, storePdf, TODAY, type World, NOBODYS_JOB } from "./helpers.ts";

const FULL: SopText = {
  purpose: "To assess every supplier before it is used.", scope: "Every supplier.", definitions: [], abbreviations: [],
  responsibilities: [{ role: "QA Specialist", duties: "- Sends the form" }], procedure: [{ heading: "Assess", text: "1. Send the form." }], references: [], appendices: [],
};
const papers: string[] = [];
const print = async (html: string) => {
  papers.push(html);
  return pdfBytes(`paper ${html.length} ${Math.random()}`);
};
const make = (w: World, issueId: number, reviewers?: number[]) => makeSopPdf(w.db, w.controller, issueId, w.dataDir, (f, t, at) => sopPaperHtml(f, t, at), print, reviewers);

function start(w: World, forms = ["Supplier Questionnaire", "Approved Supplier List"]) {
  return createWithForms(w.db, w.controller, {
    type: "SOP", department: "QA", title: "Supplier Qualification", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY),
  }, forms);
}
const attachForms = (w: World, documentId: number) => packOf(w.db, documentId).forEach((p) => attachDraftFile(w.db, w.author, p.issue.id, storePdf(w, p.doc.code)));
const approval = (w: World): Approval => ({ approverId: w.approver.id, approvedOn: TODAY, effectiveDate: TODAY, scanHash: storePdf(w, `signed ${Math.random()}`), jobTitles: [NOBODYS_JOB] });

async function underReview(w: World) {
  const made = start(w);
  saveSopText(w.db, w.author, made.issue.id, FULL);
  attachForms(w, made.document.id);
  await make(w, made.issue.id, [w.reviewer.id]);
  sendPack(w.db, w.controller, made.issue.id, [w.reviewer.id], TODAY);
  return made;
}

describe("an SOP and its forms as one pack", () => {
  it("DC-21 DC-02 DC-15 an SOP and its forms are created in one step, each with its own code and the SOP's details", async () => {
    const w = await makeWorld();
    const { document, forms } = start(w);
    expect(forms.map((f) => [f.code, f.title])).toEqual([[`${document.code}-F01`, "Supplier Questionnaire"], [`${document.code}-F02`, "Approved Supplier List"]]);
    for (const f of forms) expect(f).toMatchObject({ parent_id: document.id, department: "QA", process_owner: "Quality Manager", retention_class: "standard" });
    expect(auditActions(w.db).slice(-3)).toEqual(["Document created", "Document created", "Document created"]);
    // All or nothing: a title that is refused leaves no SOP behind.
    const before = auditActions(w.db).length;
    expect(() => start(w, ["ok title", "x"])).toThrow(/title/);
    expect(auditActions(w.db)).toHaveLength(before);
    expect(getDocument(w.db, "QAS002")).toBeNull();
    expect(() => createWithForms(w.db, w.rep, { type: "SOP", department: "QA", title: "Mine", processOwner: "QA", retention: "standard", authorId: w.rep.id, requestRef: "R" })).toThrow(/role/);
  });

  it("DC-21 RT-01 what AEGIS fills in: the titles one per line, the request by its date, the longest retention for pharmacovigilance", () => {
    expect(titlesOf("  Supplier  Questionnaire \n\nsupplier questionnaire\r\nList\n")).toEqual(["Supplier Questionnaire", "List"]);
    expect(requestSigned("2026-12-14", "2026-12-17")).toBe("QAS001-F01 signed 14 Dec 2026");
    // Typed by hand, day first, as Quality writes a date (19 December 2026): never picked from a calendar.
    expect(requestSigned("14/12/2026", "2026-12-17")).toBe("QAS001-F01 signed 14 Dec 2026");
    expect(requestSigned(" 4.1.2026 ", "2026-12-17")).toBe("QAS001-F01 signed 04 Jan 2026");
    expect(requestSigned("17-12-2026", "2026-12-17")).toBe("QAS001-F01 signed 17 Dec 2026");
    expect(() => requestSigned("18/12/2026", "2026-12-17")).toThrow(/never a later day/);
    expect(() => requestSigned("31/02/2026", "2026-12-17")).toThrow(/day first/);
    expect(() => requestSigned("12/2026", "2026-12-17")).toThrow(/day first/);
    expect(() => requestSigned("2026-12-18", "2026-12-17")).toThrow(/never a later day/);
    expect(() => requestSigned("", "2026-12-17")).toThrow(/date/);
    expect([usualRetention("PV"), usualRetention("QA")]).toEqual(["pv_document", "standard"]);
  });

  it("DC-21 a form is added from its title while the SOP is a Draft, by Document Control only", async () => {
    const w = await makeWorld();
    const { issue, document } = start(w, []);
    expect(() => addForm(w.db, w.author, issue.id, "Supplier Audit")).toThrow(/role/);
    const form = addForm(w.db, w.controller, issue.id, "Supplier Audit");
    expect(form).toMatchObject({ code: `${document.code}-F01`, process_owner: "Quality Manager" });
    expect(openIssue(w.db, form.id)!.author_id).toBe(w.author.id);
    expect(lastAudit(w.db).summary).toContain(`the request of ${document.code} issue 01`);
  });

  it("DC-21 the SOP says what is left, and does not leave for review before its text and every form are ready", async () => {
    const w = await makeWorld();
    const { document, issue, forms } = start(w);
    const now = () => getIssue(w.db, issue.id)!;
    expect(stageOf(w.db, now())).toBe("write");
    expect(() => assertReady(w.db, w.controller, issue.id, [w.reviewer.id])).toThrow(/Still to write/);
    saveSopText(w.db, w.author, issue.id, FULL);
    expect(stillToDo(w.db, issue.id)).toMatchObject({ text: [], forms: [{ doc: { code: forms[0].code } }, { doc: { code: forms[1].code } }] });
    expect(() => sendPack(w.db, w.controller, issue.id, [w.reviewer.id], TODAY)).toThrow(/Write QAS001-F01 Supplier Questionnaire, QAS001-F02 Approved Supplier List in AEGIS, or attach its PDF, first/);
    attachForms(w, document.id);
    expect(stageOf(w.db, now())).toBe("send");
    // A form does not go alone while its SOP is on its way, the author never reviews, and someone must.
    expect(() => assertReady(w.db, w.controller, openIssue(w.db, forms[0].id)!.id, [w.reviewer.id])).toThrow(/sent with its SOP/);
    expect(() => assertReady(w.db, w.controller, issue.id, [w.author.id])).toThrow(/cannot review it/);
    expect(() => assertReady(w.db, w.controller, issue.id, [])).toThrow(/at least one/);
    expect(() => assertReady(w.db, w.author, issue.id, [w.reviewer.id])).toThrow(/role/);
    expect(now().status).toBe("draft");
  });

  it("DC-21 DC-19 DC-06 one sending: the paper is made once with the reviewers' names on it, and every form goes with the SOP", async () => {
    const w = await makeWorld();
    const { document, issue } = await underReview(w);
    const html = papers.at(-1)!;
    expect(html).toContain(w.reviewer.name);
    expect(html).not.toContain("Named by Document Control when sent for review");
    expect(html).toContain("Draft for review");
    // The paper made before sending says exactly what one made afterwards says.
    expect(html).toBe(sopPaperHtml(sopFacts(w.db, issue.id), FULL, approvedPaperText(w.db, getIssue(w.db, issue.id)!)!.saved_at));
    expect(packOf(w.db, document.id).map((p) => p.issue.status)).toEqual(["in_review", "in_review"]);
    // The reviewer and Document Control each have one thing to do, not three.
    expect(myReviews(w.db, w.reviewer.id).map((r) => r.code)).toEqual([document.code]);
    expect(todoFor(w.db, w.controller, TODAY).filter((i) => i.module === "Documents")).toHaveLength(1);
    const way = (u: World["author"]) => onTheirWay(w.db, u).map((m) => [m.doc.code, m.stage]);
    expect([way(w.controller), way(w.author), way(w.rep)]).toEqual([[[document.code, "reviewing"]], [[document.code, "reviewing"]], []]);
    const review = reviewsOf(w.db, issue.id)[0];
    recordPackReview(w.db, w.reviewer, review.id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    expect(packOf(w.db, document.id).every((p) => reviewsOf(w.db, p.issue.id)[0].outcome === "no_comments")).toBe(true);
    expect(stageOf(w.db, getIssue(w.db, issue.id)!)).toBe("sign");
  });

  it("DC-21 DC-06 DC-33 comments bring the whole pack back to Draft by themselves, and it is sent again as a new round", async () => {
    const w = await makeWorld();
    const { document, issue } = await underReview(w);
    expect(recordPackReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "comments", "Add the licence check.", whatIsReadTogether(w.db, issue.id)).status).toBe("draft");
    expect([getIssue(w.db, issue.id)!.status, ...packOf(w.db, document.id).map((p) => p.issue.status)]).toEqual(["draft", "draft", "draft"]);
    sendPack(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    expect(reviewsOf(w.db, issue.id).map((r) => r.round)).toEqual([2, 1]);
    recordPackReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    recordPackApproval(w.db, w.controller, issue.id, { ...approval(w), effectiveDate: "2026-12-20" }, TODAY);
    expect(onTheirWay(w.db, w.controller).map((m) => [m.doc.code, m.stage])).toEqual([[document.code, "approved"]]); // one line, not three
  });

  it("DC-21 DC-07 DC-08 AC-08 one signed original approves the SOP with its forms, and all take effect together", async () => {
    const w = await makeWorld();
    const { document, issue, forms } = await underReview(w);
    expect(() => recordPackApproval(w.db, w.controller, issue.id, approval(w), TODAY)).toThrow(/Every reviewer/);
    expect(packOf(w.db, document.id).map((p) => p.issue.status)).toEqual(["in_review", "in_review"]);
    recordPackReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    expect(() => recordPackApproval(w.db, w.controller, issue.id, { ...approval(w), approverId: w.author.id }, TODAY)).toThrow(/Quality Approver/);
    const a = approval(w);
    recordPackApproval(w.db, w.controller, issue.id, a, TODAY);
    for (const id of [document.id, ...forms.map((f) => f.id)]) {
      expect(w.db.prepare("SELECT status, scan_sha256, approver_id, effective_date FROM issues WHERE document_id = ?").get(id)).toEqual({ status: "effective", scan_sha256: a.scanHash, approver_id: w.approver.id, effective_date: TODAY });
    }
    expect(lastAuditOf(w.db, "Approved as one pack")).toMatchObject({ entity_ref: document.code });
    expect(auditActions(w.db).filter((x) => x === "Approval recorded")).toHaveLength(3); // each document keeps its own record
  });

  it("DC-21 DC-07 DC-31 a form added after the review began, or a text changed after its paper was made, stops the approval", async () => {
    const w = await makeWorld();
    const { document, issue } = await underReview(w);
    recordPackReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    expect(() => addForm(w.db, w.controller, issue.id, "Late form")).toThrow(/Return it to Draft first/);
    saveSopText(w.db, w.author, issue.id, { ...FULL, scope: "Every supplier and every service." });
    // The answer was on the text before. It is asked for again, and nobody answers while the paper says the old text.
    expect(() => recordPackApproval(w.db, w.controller, issue.id, approval(w), TODAY)).toThrow(/Every reviewer must record/);
    const answerAgain = () => recordPackReview(w.db, w.reviewer, latestRound(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    expect(answerAgain).toThrow(/changed after its paper was made/);
    await make(w, issue.id);
    answerAgain();
    const late = createDocument(w.db, w.controller, { type: "Form", department: "QA", parentCode: document.code, title: "Late form", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-2" });
    expect(() => recordPackApproval(w.db, w.controller, issue.id, approval(w), TODAY)).toThrow(/added after the review began/);
    expect(travelsWith(w.db, late.document)?.code).toBe(document.code);
    expect(getIssue(w.db, issue.id)!.status).toBe("in_review");
  });

  it("DC-21 a form sent on its own before its SOP finishes on its own, and is not sent twice", async () => {
    const w = await makeWorld();
    const { document, issue, forms } = start(w, ["Supplier Questionnaire"]);
    const form = openIssue(w.db, forms[0].id)!;
    attachForms(w, document.id);
    sendForReview(w.db, w.controller, form.id, [w.reviewer.id], TODAY);
    expect(travelsWith(w.db, forms[0])).toBeNull();
    saveSopText(w.db, w.author, issue.id, FULL);
    await make(w, issue.id, [w.reviewer.id]);
    expect(sendPack(w.db, w.controller, issue.id, [w.reviewer.id], TODAY)).toHaveLength(0);
    expect(reviewsOf(w.db, form.id)).toHaveLength(1);
  });

  it("DC-19 an uploaded PDF is kept until the author writes a newer text in AEGIS", async () => {
    const w = await makeWorld();
    const { issue } = start(w, []);
    const now = () => getIssue(w.db, issue.id)!;
    expect(draftSource(w.db, now())).toBeNull();
    attachDraftFile(w.db, w.author, issue.id, storePdf(w, "from Word"));
    expect(draftSource(w.db, now())).toBe("file");
    await new Promise((r) => setTimeout(r, 5));
    saveSopText(w.db, w.author, issue.id, FULL);
    expect(draftSource(w.db, now())).toBe("text");
    await new Promise((r) => setTimeout(r, 5));
    attachDraftFile(w.db, w.author, issue.id, storePdf(w, "from Word again"));
    expect(draftSource(w.db, now())).toBe("file");
    await make(w, issue.id);
    expect(draftSource(w.db, now())).toBe("text");
  });
});
