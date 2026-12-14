import { describe, expect, it } from "vitest";
import {
  attachDraftFile, cancelDocument, canSeeIssue, codeWithVersion, createDocument, distribution, dueForReview, getDocument, getIssue,
  issuesOf, myDocuments, openRevision, overdueReviews, printStamp, proposeCode, recordApproval, recordPeriodicReview, register,
  reviewsOf, runEffectiveSwitch, searchEffective, sendForReview,
} from "../src/lib/documents.ts";
import { addDepartment } from "../src/lib/settings.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { approve, auditActions, documentInReview, effectiveDocument, makeWorld, storePdf, TODAY } from "./helpers.ts";

describe("document control", () => {
  it("DC-01 DC-12 the register and master list carry every field", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const [row] = register(w.db);
    expect(row).toMatchObject({ code: "QAS001", title: "Preparation and control of SOPs", type: "SOP", department: "QA", process_owner: "Quality Assurance", retention_class: "standard", issue_no: 1, status: "effective", issue_date: "2026-12-10", effective_date: TODAY, next_review_date: "2029-12-14" });
  });

  it("DC-02 codes follow QAS001 and the next free number is proposed", async () => {
    const w = await makeWorld();
    expect(proposeCode(w.db, "SOP", "qa").code).toBe("QAS001");
    const { document } = effectiveDocument(w);
    expect(proposeCode(w.db, "SOP", "QA").code).toBe("QAS002");
    expect(proposeCode(w.db, "SOP", "PV").code).toBe("PVS001");
    expect(proposeCode(w.db, "Policy", "HR").code).toBe("HRP001");
    expect(proposeCode(w.db, "Form", "QA", document.code).code).toBe("QAS001-F01");
    expect(codeWithVersion({ code: "QAS001-F01", type: "Form" }, 2)).toBe("QAS001-F01/V02");
    expect(() => proposeCode(w.db, "SOP", "ZZ")).toThrow(/department/);
  });

  it("DC-03 DC-14 a code is never given again, even after the document is cancelled", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    expect(() => cancelDocument(w.db, w.controller, document.code, "QAS001-F01 request 2026-009", "Replaced by a new SOP.")).toThrow(/role does not allow/);
    expect(() => cancelDocument(w.db, w.approver, document.code, "", "Replaced by a new SOP.")).toThrow(/request/);
    cancelDocument(w.db, w.approver, document.code, "QAS001-F01 request 2026-009", "Replaced by a new SOP.");
    expect(issuesOf(w.db, document.id)[0].status).toBe("obsolete");
    const next = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "New SOP", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    expect(next.document.code).toBe("QAS002");
    expect(() => w.db.prepare("INSERT INTO documents (code, title, type, department, seq, process_owner, retention_class, created_at) VALUES ('QAS001', 't', 'SOP', 'QA', 1, 'x', 'standard', 'x')").run()).toThrow(/UNIQUE/);
    expect(() => w.db.prepare("UPDATE documents SET code = 'QAS009' WHERE id = ?").run(document.id)).toThrow(/never changes/);
    expect(() => openRevision(w.db, w.controller, document.code, w.author.id, "Trying to revive it.")).toThrow(/retired/);
  });

  it("DC-04 NF-02 Quality adds a department with a reason; no one else can", async () => {
    const w = await makeWorld();
    expect(() => addDepartment(w.db, w.controller, "WH", "Warehouse", "New warehouse SOPs.")).toThrow(/role does not allow/);
    expect(() => addDepartment(w.db, w.approver, "WH", "Warehouse", "")).toThrow(/reason/);
    expect(() => addDepartment(w.db, w.approver, "WHS", "Warehouse", "New warehouse SOPs.")).toThrow(/two letters/);
    addDepartment(w.db, w.approver, "wh", "Warehouse", "New warehouse SOPs.");
    expect(proposeCode(w.db, "SOP", "WH").code).toBe("WHS001");
    expect(() => addDepartment(w.db, w.approver, "WH", "Stores", "Duplicate code.")).toThrow(/already in use/);
  });

  it("DC-05 an issue moves only along the allowed states, even by a direct edit", async () => {
    const w = await makeWorld();
    const { issue } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Draft SOP", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    expect(() => w.db.prepare("UPDATE issues SET status = 'effective' WHERE id = ?").run(issue.id)).toThrow(/not allowed/);
    expect(() => w.db.prepare("UPDATE issues SET status = 'obsolete' WHERE id = ?").run(issue.id)).toThrow(/not allowed/);
    expect(() => sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY)).toThrow(/draft file/);
  });

  it("DC-06 reviewers are named, due after the set working days, and flagged when overdue", async () => {
    const w = await makeWorld();
    const { issue } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Draft SOP", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    attachDraftFile(w.db, w.author, issue.id, storePdf(w, "draft"));
    expect(() => sendForReview(w.db, w.controller, issue.id, [w.author.id], TODAY)).toThrow(/author/);
    expect(() => sendForReview(w.db, w.controller, issue.id, [w.rep.id], TODAY)).toThrow(/Reviewer role/);
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id, w.approver.id], TODAY);
    const reviews = reviewsOf(w.db, issue.id);
    expect(reviews.map((r) => r.due_on)).toEqual(["2026-12-21", "2026-12-21"]);
    expect(overdueReviews(w.db, "2026-12-21")).toHaveLength(0);
    expect(overdueReviews(w.db, "2026-12-22").map((r) => r.reviewer_name).sort()).toEqual(["Salma Hegazy", "Youssef Kamal"]);
  });

  it("DC-07 GEN-02 approval records the signed original, and the files are locked for ever", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    expect(() => recordApproval(w.db, w.controller, issue.id, { approverId: w.approver.id, approvedOn: "2026-12-10", scanHash: "", effectiveDate: TODAY }, TODAY)).toThrow(/scan/);
    expect(() => recordApproval(w.db, w.controller, issue.id, { approverId: w.approver.id, approvedOn: "2026-12-10", scanHash: issue.file_sha256!, effectiveDate: TODAY }, TODAY)).toThrow(/signed original/);
    expect(() => recordApproval(w.db, w.controller, issue.id, { approverId: w.approver.id, approvedOn: "2026-12-20", scanHash: storePdf(w, "s"), effectiveDate: "2026-12-21" }, TODAY)).toThrow(/future/);
    const done = approve(w, issue.id, "2026-12-20", TODAY);
    expect(done).toMatchObject({ status: "approved", approver_id: w.approver.id, approval_recorded_by: w.controller.id });
    expect(done.scan_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(() => attachDraftFile(w.db, w.controller, issue.id, storePdf(w, "other"))).toThrow(/locked/);
    expect(() => w.db.prepare("UPDATE issues SET file_sha256 = ? WHERE id = ?").run(done.scan_sha256, issue.id)).toThrow(/locked/);
    expect(() => w.db.prepare("UPDATE issues SET scan_sha256 = NULL WHERE id = ?").run(issue.id)).toThrow(/locked/);
    expect(() => w.db.prepare("UPDATE files SET size = 1").run()).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE issues SET status = 'approved', approver_id = NULL WHERE id = ?").run(issue.id)).toThrow();
  });

  it("DC-08 the effective date sits within P-02, and on that date the switch is made at once and only once", async () => {
    const w = await makeWorld();
    const first = effectiveDocument(w);
    expect(() => approve(w, documentInReview(w, { title: "Second SOP" }).issue.id, "2027-01-20", "2026-12-14")).toThrow(/within 31 days/);
    const rev = openRevision(w.db, w.controller, first.document.code, w.author.id, "Adds the review step.");
    attachDraftFile(w.db, w.controller, rev.id, storePdf(w, "issue 2"));
    sendForReview(w.db, w.controller, rev.id, [w.reviewer.id], TODAY);
    w.db.prepare("UPDATE reviews SET responded_at = 'x', outcome = 'no_comments' WHERE issue_id = ?").run(rev.id);
    approve(w, rev.id, "2026-12-20", TODAY);
    expect(getIssue(w.db, rev.id)!.status).toBe("approved");
    expect(runEffectiveSwitch(w.db, "2026-12-19")).toBe(0);
    expect(getIssue(w.db, first.issue.id)!.status).toBe("effective");
    expect(runEffectiveSwitch(w.db, "2026-12-20")).toBe(1);
    expect(getIssue(w.db, first.issue.id)).toMatchObject({ status: "obsolete", obsolete_on: "2026-12-20" });
    expect(getIssue(w.db, rev.id)!.status).toBe("effective");
    expect(runEffectiveSwitch(w.db, "2026-12-21")).toBe(0);
    expect(auditActions(w.db)).toEqual(expect.arrayContaining(["Made Obsolete", "Made Effective"]));
  });

  it("DC-08 two Effective issues of one document are impossible, even by a direct edit", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    expect(() => w.db.prepare("INSERT INTO issues (document_id, issue_no, status, author_id, change_summary, created_at) VALUES (?, 2, 'effective', ?, 'x', 'x')").run(document.id, w.author.id)).toThrow(/UNIQUE/);
  });

  it("DC-09 DC-17 employees see only the Effective issue; Obsolete stays readable by Quality and the Inspector", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    expect(canSeeIssue(w.rep, issue)).toBe(true);
    const rev = openRevision(w.db, w.controller, document.code, w.author.id, "Second issue.");
    expect(canSeeIssue(w.rep, rev)).toBe(false);
    expect(canSeeIssue(w.author, rev)).toBe(true);
    expect(canSeeIssue(w.reviewer, { ...rev, status: "in_review" }, true)).toBe(true);
    expect(canSeeIssue(w.reviewer, rev, true)).toBe(false); // a draft not yet sent
    const obsolete = { ...issue, status: "obsolete" as const };
    expect(canSeeIssue(w.rep, obsolete)).toBe(false);
    expect(canSeeIssue(w.inspector, obsolete)).toBe(true);
    expect(canSeeIssue(w.approver, obsolete)).toBe(true);
    expect(printStamp(w.inspector, document, obsolete, "2026-12-14T10:00:00.000Z")).toMatch(/^Obsolete · not for use/);
  });

  it("DC-10 each person sees what their job requires and can search every Effective document", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { department: "PV", title: "Handling of adverse event reports", retention: "pv_document" });
    effectiveDocument(w, { title: "Training" });
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Every rep reports adverse events.");
    expect(myDocuments(w.db, w.rep).map((d) => d.code)).toEqual(["PVS001"]);
    expect(myDocuments(w.db, w.dm)).toEqual([]);
    expect(searchEffective(w.db, "adverse").map((d) => d.code)).toEqual(["PVS001"]);
    expect(searchEffective(w.db, "QAS").map((d) => d.code)).toEqual(["QAS001"]);
  });

  it("DC-11 every copy carries For Information, the person, the time and the issue", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    expect(printStamp(w.rep, document, getIssue(w.db, issue.id)!, "2026-12-14T10:00:00.000Z")).toBe("For Information · QAS001 issue 01 · printed by Ahmed Samir on 14 Dec 2026, 12:00 Cairo time");
    const rev = openRevision(w.db, w.controller, document.code, w.author.id, "Second issue.");
    expect(printStamp(w.author, document, rev, "2026-12-14T10:00:00.000Z")).toMatch(/^Draft · not for use · QAS001 issue 02/);
  });

  it("DC-13 periodic review: due documents are listed and the outcome is recorded", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    expect(dueForReview(w.db, "2029-09-01")).toHaveLength(0);
    expect(dueForReview(w.db, "2029-11-01").map((d) => d.code)).toEqual(["QAS001"]);
    expect(() => recordPeriodicReview(w.db, w.controller, issue.id, "no_change", "Still correct.", "2029-11-20")).toThrow(/role does not allow/);
    recordPeriodicReview(w.db, w.approver, issue.id, "no_change", "Still correct and in use.", "2029-11-20");
    expect(getIssue(w.db, issue.id)).toMatchObject({ last_reviewed_on: "2029-11-20", next_review_date: "2032-11-20" });
    const draft = recordPeriodicReview(w.db, w.approver, issue.id, "revise", "The PV contact changed.", "2032-11-01");
    expect(draft).toMatchObject({ issue_no: 2, status: "draft" });
    expect(getDocument(w.db, document.code)!.cancelled).toBe(0);
  });

  it("DC-15 a form belongs to its parent SOP and its version follows its issue", async () => {
    const w = await makeWorld();
    const { document: sop } = effectiveDocument(w);
    expect(() => createDocument(w.db, w.controller, { type: "Form", department: "QA", title: "Loose form", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" })).toThrow(/parent SOP/);
    const form = effectiveDocument(w, { type: "Form", parentCode: sop.code, title: "Document change request" });
    expect(form.document).toMatchObject({ code: "QAS001-F01", parent_id: sop.id, department: "QA" });
    expect(codeWithVersion(form.document, form.issue.issue_no)).toBe("QAS001-F01/V01");
  });

  it("DC-16 each Effective issue shows who must read it and who has", async () => {
    const w = await makeWorld();
    const { document, issue: first } = effectiveDocument(w);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Reps follow this SOP.");
    const people = distribution(w.db, first.id);
    expect(people.map((p) => p.name)).toEqual(["Ahmed Samir", "Rania Fathy"]);
    expect(people.every((p) => p.status === "open")).toBe(true);
  });

  it("RT-01 every document carries a retention class from the EDA periods", async () => {
    const w = await makeWorld();
    expect(() => createDocument(w.db, w.controller, { type: "SOP", department: "PV", title: "PV SOP", processOwner: "PV", retention: "forever" as never, authorId: w.author.id, requestRef: "r" })).toThrow(/retention/);
    const { document } = effectiveDocument(w, { department: "PV", title: "PSMF", retention: "pv_document" });
    expect(document.retention_class).toBe("pv_document");
    expect(() => w.db.prepare("UPDATE documents SET retention_class = 'none' WHERE id = ?").run(document.id)).toThrow(/CHECK/);
  });
});
