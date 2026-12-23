import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { runEffectiveSwitch } from "../src/lib/effect-day.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendicesOf, attachDraftFile, cancelDocument, canSeeIssue, codeWithVersion, correctChangeSummary, correctTitle, createDocument, distribution, dueForReview, getDocument, getIssue,
  formsOf, issuesOf, myDocuments, openRevision, overdueReviews, plainTitle, printStamp, proposeCode, recordApproval, recordPeriodicReview, recordReview, register,
  reviewsOf, searchEffective, sendForReview,
} from "../src/lib/documents.ts";
import { addDepartment } from "../src/lib/settings.ts";
import { openDb } from "../src/lib/store/db.ts";
import { SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { approve, auditActions, beforeSchema5, documentInReview, effectiveDocument, lastAudit, lastAuditOf, makeWorld, storePdf, TODAY } from "./helpers.ts";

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

  it("DC-02 a report is coded R, and an appendix is numbered after the document it belongs to", async () => {
    const w = await makeWorld();
    const make = (type: "SOP" | "Manual" | "Report" | "Appendix" | "Form", title: string, department = "QA", parentCode?: string) =>
      createDocument(w.db, w.controller, { type, department, parentCode, title, processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" }).document;
    expect(proposeCode(w.db, "Report", "QA").code).toBe("QAR001");
    expect(make("Report", "Gap Analysis Report").code).toBe("QAR001");
    expect(make("Report", "QMS Implementation Plan").code).toBe("QAR002");
    const manual = make("Manual", "Quality Manual");
    expect(manual.code).toBe("QAM001");
    const a1 = make("Appendix", "Organisation Structure", "HR", manual.code);
    expect(a1).toMatchObject({ code: "QAM001-A1", department: "QA", parent_id: manual.id, seq: 1 });
    // A form of the same parent is numbered apart from its appendices.
    expect(make("Form", "Manual change request", "QA", manual.code).code).toBe("QAM001-F01");
    expect(make("Appendix", "Roles and Responsibilities", "QA", manual.code).code).toBe("QAM001-A2");
    expect(appendicesOf(w.db, manual.id).map((d) => d.code)).toEqual(["QAM001-A1", "QAM001-A2"]);
    expect(formsOf(w.db, manual.id).map((d) => d.code)).toEqual(["QAM001-F01"]);
    expect(codeWithVersion({ code: "QAM001-A1", type: "Appendix" }, 2)).toBe("QAM001-A1");
    // An appendix needs a manual, SOP or policy; a report or another appendix cannot carry one, and neither can a form.
    expect(() => proposeCode(w.db, "Appendix", "QA")).toThrow(/appendix needs its parent/);
    expect(() => proposeCode(w.db, "Appendix", "QA", "QAR001")).toThrow(/appendix needs its parent/);
    expect(() => proposeCode(w.db, "Appendix", "QA", "QAM001-A1")).toThrow(/appendix needs its parent/);
    expect(() => proposeCode(w.db, "Form", "QA", "QAR001")).toThrow(/form needs its parent/);
    expect(() => w.db.prepare("INSERT INTO documents (code, title, type, department, seq, process_owner, retention_class, created_at) VALUES ('QAX001', 't', 'Letter', 'QA', 1, 'x', 'standard', 'x')").run()).toThrow(/CHECK/);
  });

  it("DC-02 DC-03 RT-02 a store made before reports and appendices is rebuilt with every document, reference and lock kept", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aegis-v3-"));
    try {
      const path = join(dir, "aegis.db");
      const v3 = beforeSchema5(SCHEMA).replace("'SOP', 'Form', 'Policy', 'Manual', 'Report', 'Appendix'", "'SOP', 'Form', 'Policy', 'Manual'");
      expect(v3).not.toContain("'Report'");
      const old = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(path);
      old.exec(v3);
      old.exec("PRAGMA user_version = 3");
      old.prepare("INSERT OR IGNORE INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', 'x')").run();
      old.prepare("INSERT INTO users (id, hr_id, name, status, created_at) VALUES (7, 'Q-1', 'Author', 'active', 'x')").run();
      old.prepare("INSERT INTO documents (id, code, title, type, department, seq, process_owner, retention_class, created_at) VALUES (4, 'QAS001', 'SOPs', 'SOP', 'QA', 1, 'QA', 'standard', 'a')").run();
      old.prepare("INSERT INTO documents (id, code, title, type, department, parent_id, seq, process_owner, retention_class, created_at) VALUES (9, 'QAS001-F01', 'Request', 'Form', 'QA', 4, 1, 'QA', 'standard', 'b')").run();
      old.prepare("INSERT INTO issues (id, document_id, issue_no, status, author_id, change_summary, created_at) VALUES (3, 9, 1, 'draft', 7, 'New.', 'c')").run();
      expect(() => old.prepare("INSERT INTO documents (code, title, type, department, seq, process_owner, retention_class, created_at) VALUES ('QAR001', 't', 'Report', 'QA', 1, 'x', 'standard', 'x')").run()).toThrow(/CHECK/);
      const before = old.prepare("SELECT * FROM documents ORDER BY id").all();
      old.close();

      const db = openDb(path);
      expect((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
      expect(db.prepare("SELECT * FROM documents ORDER BY id").all()).toEqual(before);
      expect(db.prepare("SELECT document_id FROM issues WHERE id = 3").get()).toEqual({ document_id: 9 });
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
      expect(() => db.prepare("DELETE FROM documents WHERE id = 9").run()).toThrow(/never deleted/);
      expect(() => db.prepare("UPDATE documents SET code = 'QAS009' WHERE id = 4").run()).toThrow(/never changes/);
      expect(() => db.prepare("INSERT INTO issues (document_id, issue_no, status, author_id, change_summary, created_at) VALUES (999, 1, 'draft', 7, 'x', 'x')").run()).toThrow(/FOREIGN KEY/);
      db.prepare("INSERT INTO documents (code, title, type, department, seq, process_owner, retention_class, created_at) VALUES ('QAR001', 'Gap Analysis Report', 'Report', 'QA', 1, 'QA', 'standard', 'd')").run();
      expect((db.prepare("SELECT id FROM documents WHERE code = 'QAR001'").get() as { id: number }).id).toBe(10);
      db.close();
    } finally {
      // On Windows a store left open by a failed update cannot be removed; that must not hide the failure itself.
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* left in the temp folder */ }
    }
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
    expect(() => sendForReview(w.db, w.controller, issue.id, [w.author.id], TODAY)).toThrow(/wrote QAS001 and cannot review it/);
    expect(() => sendForReview(w.db, w.controller, issue.id, [w.rep.id], TODAY)).toThrow(/Reviewer role/);
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id, w.controller.id], TODAY);
    const reviews = reviewsOf(w.db, issue.id);
    expect(reviews.map((r) => r.due_on)).toEqual(["2026-12-21", "2026-12-21"]);
    expect(overdueReviews(w.db, "2026-12-21")).toHaveLength(0);
    expect(overdueReviews(w.db, "2026-12-22").map((r) => r.reviewer_name).sort()).toEqual([w.controller.name, w.reviewer.name].sort());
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
    recordReview(w.db, w.reviewer, reviewsOf(w.db, rev.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, rev.id));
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
    expect(() => recordPeriodicReview(w.db, w.controller, issue.id, "Still correct.", "2029-11-20")).toThrow(/role does not allow/);
    recordPeriodicReview(w.db, w.approver, issue.id, "Still correct and in use.", "2029-11-20");
    expect(getIssue(w.db, issue.id)).toMatchObject({ last_reviewed_on: "2029-11-20", next_review_date: "2032-11-20" });
    // DC-48: no change is said of an issue once. At the review after it, QAS001 asks for a new issue.
    expect(() => recordPeriodicReview(w.db, w.approver, issue.id, "Still correct.", "2032-11-01")).toThrow(/reviewed with no change on 20 Nov 2029.*new issue/);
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

describe("Change summary", () => {
  it("DC-20 Document Control or the author corrects the change summary of an open issue, with a reason, and the old wording stays in the audit trail", async () => {
    const w = await makeWorld();
    const { document, issue } = documentInReview(w, { title: "Management of SOPs" });
    const old = getIssue(w.db, issue.id)!.change_summary;
    expect(() => correctChangeSummary(w.db, w.reviewer, issue.id, "First issue", "Matches Quality's original")).toThrow(/Only Document Control or the author/);
    expect(() => correctChangeSummary(w.db, w.author, issue.id, "First issue", "")).toThrow(/reason/);
    expect(() => correctChangeSummary(w.db, w.author, issue.id, "   ", "Matches Quality's original")).toThrow(/Write what this issue changes/);
    expect(() => correctChangeSummary(w.db, w.author, issue.id, old, "Matches Quality's original")).toThrow(/already says that/);
    expect(getIssue(w.db, issue.id)!.change_summary).toBe(old);

    correctChangeSummary(w.db, w.author, issue.id, "  First   issue ", "Matches Quality's original");
    expect(getIssue(w.db, issue.id)!.change_summary).toBe("First issue");
    const row = lastAuditOf(w.db, "Change summary corrected");
    expect(row).toMatchObject({ action: "Change summary corrected", entity_ref: document.code, actor_name: w.author.name, reason: "Matches Quality's original" });
    expect(JSON.parse(row.before_json as string)).toEqual({ changeSummary: old });
    expect(JSON.parse(row.after_json as string)).toEqual({ changeSummary: "First issue" });

    correctChangeSummary(w.db, w.controller, issue.id, "First issue of the SOP", "Document Control wording");
    expect(getIssue(w.db, issue.id)!.change_summary).toBe("First issue of the SOP");
    expect(auditActions(w.db).filter((a) => a === "Change summary corrected")).toHaveLength(2);
  });

  it("DC-20 once the issue is approved its change summary is fixed, in the code and in the schema", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    approve(w, issue.id);
    expect(() => correctChangeSummary(w.db, w.controller, issue.id, "First issue", "Matches Quality's original")).toThrow(/approved issue is locked/);
    expect(() => w.db.prepare("UPDATE issues SET change_summary = 'First issue' WHERE id = ?").run(issue.id)).toThrow(/approved issue is locked/);
  });
});

describe("Title", () => {
  it("DC-22 Document Control or the author corrects the title of a document never approved, with a reason, and the old title stays in the audit trail", async () => {
    const w = await makeWorld();
    const { document, issue } = documentInReview(w, { title: "Managment of SOPs" });
    expect(() => correctTitle(w.db, w.reviewer, issue.id, "Management of SOPs", "Spelling")).toThrow(/Only Document Control or the author/);
    expect(() => correctTitle(w.db, w.author, issue.id, "Management of SOPs", "")).toThrow(/reason/);
    expect(() => correctTitle(w.db, w.author, issue.id, " x ", "Spelling")).toThrow(/give the document's title/);
    expect(() => correctTitle(w.db, w.author, issue.id, "Managment of SOPs", "Spelling")).toThrow(/already says that/);
    expect(getDocument(w.db, document.code)!.title).toBe("Managment of SOPs");

    correctTitle(w.db, w.author, issue.id, "  Management   of SOPs ", "Spelling of the first word");
    expect(getDocument(w.db, document.code)!.title).toBe("Management of SOPs");
    const row = lastAuditOf(w.db, "Title corrected");
    expect(row).toMatchObject({ action: "Title corrected", entity_ref: document.code, actor_name: w.author.name, reason: "Spelling of the first word" });
    expect(JSON.parse(row.before_json as string)).toEqual({ title: "Managment of SOPs" });
    expect(JSON.parse(row.after_json as string)).toEqual({ title: "Management of SOPs" });

    correctTitle(w.db, w.controller, issue.id, "Management of Standard Operating Procedures", "Full words, as Quality asked");
    expect(getDocument(w.db, document.code)!.title).toBe("Management of Standard Operating Procedures");
    expect(auditActions(w.db).filter((a) => a === "Title corrected")).toHaveLength(2);
  });

  it("DC-01 DC-22 a title pasted from a Word list keeps its words only: the list's bullet, number and tab are left out", async () => {
    const w = await makeWorld();
    const make = (title: string, type: "SOP" | "Form" = "SOP", parentCode?: string) =>
      createDocument(w.db, w.controller, { type, department: "QA", parentCode, title, processOwner: "Quality Assurance", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01 request 2026-006" });
    // Quality's first SOP, 19 December 2026: its first form was saved as "•<tab>Risk Study Register".
    const sop = make("Deviation Handling").document;
    expect(make("•\tRisk Study Register", "Form", sop.code).document.title).toBe("Risk Study Register");
    expect(getDocument(w.db, `${sop.code}-F01`)!.title).toBe("Risk Study Register");
    expect(lastAudit(w.db).summary).toContain(`${sop.code}-F01 Risk Study Register created`);
    // Word's own bullets arrive as private characters; a second level is "o", a numbered list "1." or "a)", each with its tab.
    for (const [pasted, kept] of [
      ["\uF0B7\tDeviation log", "Deviation log"], ["  \t•  ◦ Root cause record", "Root cause record"], ["o\tImpact assessment", "Impact assessment"],
      ["1.\tScope of the work", "Scope of the work"], ["a)\tTrend review", "Trend review"], ["iv.\tClosure form", "Closure form"], ["- Effectiveness check", "Effectiveness check"],
      ["Risk\tStudy\u00A0Register\r\n", "Risk Study Register"], ["\u200BCAPA\u00A0plan", "CAPA plan"],
    ]) expect(plainTitle(pasted)).toBe(kept);
    // Words that only look like a list stay as they are.
    for (const title of ["2026 Annual Quality Plan", "e-Signature policy", "o-Ring cleaning", "A. Ahmed's training record", "1.5 Litre bottle filling"]) expect(plainTitle(title)).toBe(title);
    expect(() => make("•\t")).toThrow(/give the document's title/);
    expect(() => make("x".repeat(201))).toThrow(/longer than 200 characters/);

    // A title saved before, with its bullet, is corrected to its words, and the same words with a bullet already say that.
    const { document, issue } = documentInReview(w, { title: "Risk Study Register (old)" });
    w.db.prepare("UPDATE documents SET title = ? WHERE id = ?").run("•\tRisk Study Register", document.id);
    correctTitle(w.db, w.author, issue.id, "Risk Study Register", "The bullet came from Word");
    expect(getDocument(w.db, document.code)!.title).toBe("Risk Study Register");
    expect(JSON.parse(lastAuditOf(w.db, "Title corrected").before_json as string)).toEqual({ title: "•\tRisk Study Register" });
    expect(() => correctTitle(w.db, w.author, issue.id, "•\tRisk Study Register", "Again")).toThrow(/already says that/);
  });

  it("DC-22 once an issue is approved the title is fixed, also while a later issue is open", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    approve(w, issue.id);
    expect(() => correctTitle(w.db, w.controller, issue.id, "Another title", "Clearer wording")).toThrow(/Draft or In Review/);

    const effective = await makeWorld();
    const { document } = effectiveDocument(effective);
    const revision = openRevision(effective.db, effective.controller, document.code, effective.author.id, "Clearer steps.");
    expect(() => correctTitle(effective.db, effective.controller, revision.id, "Another title", "Clearer wording")).toThrow(/approved issue, so its title is on a signed paper/);
    expect(getDocument(effective.db, document.code)!.title).toBe(document.title);
  });
});
