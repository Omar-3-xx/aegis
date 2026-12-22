import pdfLib from "pdf-lib";
import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { currentBroadcasts, setBroadcast, withdrawBroadcast } from "../src/lib/broadcasts.ts";
import { recentChanges } from "../src/lib/changes.ts";
import { parseQuery, queryString, readFileTexts, removeSearch, savedSearches, saveSearch, searchDocuments, type SearchQuery } from "../src/lib/doc-search.ts";
import { attachDraftFile, cancelDocument, createDocument, getIssue, issuesSeenBy, openRevision, opensDocument, recordApproval, recordPeriodicReview, recordReview, registerFor, reviewsOf, sendForReview } from "../src/lib/documents.ts";
import { allFeedback, answerFeedback, giveFeedback } from "../src/lib/feedback.ts";
import { filesDir, storeFile } from "../src/lib/files.ts";
import { journalOf } from "../src/lib/journal.ts";
import {
  addQuickLink, clearRecent, codesIn, createFolder, draftForFile, editFolder, favourites, findFolder, KEEP_RECENT, linkDocument, navigatorTree, noteViewed, quickLinks, recentlyViewed,
  removeFolder, removeQuickLink, setFavourite, setPreset, unlinkDocument, visibleDocuments, type TreeDocument, type TreeFolder,
} from "../src/lib/navigator.ts";
import { exportReport, reportsFor, runReport } from "../src/lib/reports.ts";
import { homeFor } from "../src/lib/home.ts";
import { screensFor } from "../src/lib/screens.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addReminder, clearItems, todoFor, waitingCount } from "../src/lib/todo.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { approve, auditActions, beforeSchema7, documentInReview, effectiveDocument, lastAudit, makeWorld, shapeOf, storePdf, TODAY, type World, NOBODYS_JOB } from "./helpers.ts";

const EVERYONE = { roles: [], jobTitles: [] };
const WHY = "Asked for by Quality.";

/** The tree as plain lines, so a test says exactly what a person sees. */
function outline(tree: TreeFolder[]): string[] {
  const doc = (d: TreeDocument, at: string): string[] => [`${at}/${d.shownCode}`, ...d.docs.flatMap((c) => doc(c, `${at}/${d.code}`))];
  const folder = (f: TreeFolder, at: string): string[] => [`${at}${f.name}`, ...f.folders.flatMap((c) => folder(c, `${at}${f.name}/`)), ...f.docs.flatMap((d) => doc(d, `${at}${f.name}`))];
  return tree.flatMap((f) => folder(f, ""));
}

async function realPdf(w: World, lines: string[]): Promise<string> {
  const pdf = await pdfLib.PDFDocument.create();
  const font = await pdf.embedFont(pdfLib.StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  lines.forEach((line, i) => page.drawText(line, { x: 40, y: 780 - i * 20, size: 11, font }));
  return storeFile(w.db, filesDir(w.dataDir), `${lines[0]}.pdf`, "application/pdf", await pdf.save());
}

/** An Effective SOP whose PDF holds real words. */
async function effectiveWithText(w: World, title: string, lines: string[], department = "QA") {
  const { document, issue } = createDocument(w.db, w.controller, { type: "SOP", department, title, processOwner: "Quality Assurance", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
  attachDraftFile(w.db, w.controller, issue.id, await realPdf(w, lines));
  sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
  recordReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
  recordApproval(w.db, w.controller, issue.id, { approverId: w.approver.id, approvedOn: "2026-12-10", scanHash: storePdf(w, `signed ${document.code}`), effectiveDate: TODAY, jobTitles: [NOBODYS_JOB] }, TODAY);
  return document;
}

const query = (over: Partial<SearchQuery>): SearchQuery => ({ ...parseQuery(new URLSearchParams()), ...over });

describe("NV-01 the folder tree", () => {
  it("NV-01 groups every document by department, then kind, then the document with its forms and appendices", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    effectiveDocument(w, { type: "Form", parentCode: document.code, title: "SOP request" });
    effectiveDocument(w, { type: "Appendix", parentCode: document.code, title: "Flow chart" });
    effectiveDocument(w, { type: "Policy", department: "HR", title: "Code of conduct" });
    expect(outline(navigatorTree(w.db, w.rep))).toEqual([
      "Human Resources", "Human Resources/Policies", "Human Resources/Policies/HRP001",
      "Quality Assurance", "Quality Assurance/SOPs", "Quality Assurance/SOPs/QAS001", "Quality Assurance/SOPs/QAS001/QAS001-F01/V01", "Quality Assurance/SOPs/QAS001/QAS001-A1",
    ]);
  });

  it("NV-01 shows a Draft only to the people who may see it, and staff only folders that hold something", async () => {
    const w = await makeWorld();
    createDocument(w.db, w.controller, { type: "SOP", department: "PV", title: "Case intake", processOwner: "PV", retention: "pv_document", authorId: w.author.id, requestRef: "R-1" });
    expect(navigatorTree(w.db, w.rep)).toEqual([]);
    expect(outline(navigatorTree(w.db, w.author))).toEqual(["Pharmacovigilance", "Pharmacovigilance/SOPs", "Pharmacovigilance/SOPs/PVS001"]);
    for (const reader of [w.controller, w.approver, w.inspector, w.admin]) expect(navigatorTree(w.db, reader)).toHaveLength(12);
    const { issue } = documentInReview(w, { department: "PV", title: "Signal detection" });
    expect(visibleDocuments(w.db, w.reviewer).map((d) => d.issueId)).toEqual([issue.id]);
  });

  it("CM-02 NV-01 the Inspector's Navigator holds Effective documents only, never a Draft or one In Review", async () => {
    const w = await makeWorld();
    createDocument(w.db, w.controller, { type: "SOP", department: "PV", title: "Case intake", processOwner: "PV", retention: "pv_document", authorId: w.author.id, requestRef: "R-1" });
    documentInReview(w, { department: "PV", title: "Signal detection" });
    effectiveDocument(w, { department: "PV", title: "Handling of adverse event reports" });
    const codes = (u: typeof w.inspector) => visibleDocuments(w.db, u).map((d) => `${d.code} ${d.status}`);
    expect(codes(w.controller)).toEqual(["PVS001 draft", "PVS002 in_review", "PVS003 effective"]);
    expect(codes(w.inspector)).toEqual(["PVS003 effective"]);
    expect(outline(navigatorTree(w.db, w.inspector)).filter((line) => line.includes("PVS"))).toEqual(["Pharmacovigilance/SOPs/PVS003"]);
  });

  it("AC-07 CM-02 the Inspector's master list, reports, changes and issue history name no issue in preparation, while a Document Controller's do", async () => {
    const w = await makeWorld();
    const first = effectiveDocument(w, { title: "An Effective SOP" });
    const rev = openRevision(w.db, w.controller, first.document.code, w.author.id, "Adds a step.");
    attachDraftFile(w.db, w.controller, rev.id, storePdf(w, "issue 2"));
    sendForReview(w.db, w.controller, rev.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, rev.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, rev.id));
    approve(w, rev.id, "2026-12-20", TODAY); // Approved, Effective from 20 December
    const draft = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "A draft SOP", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" }).document;
    const list = (u: typeof w.inspector) => registerFor(w.db, u).map((r) => `${r.code} ${r.status ?? "none"} ${r.open_status ?? "-"}`);
    expect(list(w.controller)).toEqual([`${first.document.code} effective approved`, `${draft.code} none draft`]);
    expect(list(w.inspector)).toEqual([`${first.document.code} effective -`]);
    const inProgress = (u: typeof w.inspector) => runReport(w.db, u, "in-progress", "", TODAY)?.rows.length ?? null;
    expect(inProgress(w.controller)).toBe(2);
    expect(inProgress(w.inspector)).toBeNull();
    expect(reportsFor(w.db, w.inspector).map((r) => r.id)).not.toContain("in-progress");
    const registerCells = (u: typeof w.inspector) => runReport(w.db, u, "register", "", TODAY)!.rows.map((r) => [r.cells[0], r.cells[9]]);
    expect(registerCells(w.controller)).toEqual([[first.document.code, "Approved"], [draft.code, "Draft"]]);
    expect(registerCells(w.inspector)).toEqual([[first.document.code, ""]]);
    const kinds = (u: typeof w.inspector) => recentChanges(w.db, u, 30, TODAY).map((c) => c.kind);
    expect(kinds(w.controller)).toContain("coming");
    expect(kinds(w.inspector)).not.toContain("coming");
    const history = (u: typeof w.inspector) => issuesSeenBy(w.db, u, first.document.id).map((i) => i.status);
    expect(history(w.controller)).toEqual(["approved", "effective"]);
    expect(history(w.inspector)).toEqual(["effective"]);
    expect(issuesSeenBy(w.db, w.inspector, draft.id)).toEqual([]); // the page of a document in preparation does not open
  });

  it("AC-07 DC-09 a form or an appendix still in preparation is named only to those who may open it, in the folders report too", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "An Effective SOP" });
    const draft = (type: "Form" | "Appendix", title: string) =>
      createDocument(w.db, w.controller, { type, parentCode: document.code, department: "QA", title, processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" }).document;
    const form = draft("Form", "A draft form");
    const appendix = draft("Appendix", "A draft appendix");
    const released = effectiveDocument(w, { type: "Appendix", parentCode: document.code, title: "An Effective appendix" }).document;
    for (const d of [form, appendix]) {
      for (const u of [w.controller, w.approver, w.admin, w.author]) expect(opensDocument(w.db, u, d.id)).toBe(true);
      for (const u of [w.inspector, w.rep, w.reviewer]) expect(opensDocument(w.db, u, d.id)).toBe(false);
    }
    for (const u of [w.inspector, w.rep, w.controller]) expect(opensDocument(w.db, u, released.id)).toBe(true);
    expect(opensDocument(w.db, w.rep, document.id)).toBe(true);
    const id = createFolder(w.db, w.controller, "", "Inspection room", EVERYONE, WHY);
    for (const code of [document.code, appendix.code, released.code]) linkDocument(w.db, w.controller, id, code);
    const linked = (u: World["rep"]) => runReport(w.db, u, "folders", "", TODAY)!.rows.map((r) => r.cells[2]);
    expect(linked(w.controller)).toEqual([[document.code, appendix.code, released.code].sort().join(", ")]);
    expect(linked(w.inspector)).toEqual([[document.code, released.code].sort().join(", ")]);
  });

  it("NV-01 keeps showing the Effective issue while a new one is being written, and drops a cancelled document", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    openRevision(w.db, w.controller, document.code, w.author.id, "Adds a step.");
    for (const u of [w.rep, w.controller, w.author]) expect(visibleDocuments(w.db, u)).toMatchObject([{ code: "QAS001", issueNo: 1, status: "effective" }]);
    cancelDocument(w.db, w.approver, document.code, "R-9", "No longer needed.", TODAY);
    expect(visibleDocuments(w.db, w.controller)).toEqual([]);
    expect(visibleDocuments(w.db, w.rep)).toEqual([]);
  });

  it("NV-01 never loses a form whose SOP the reader cannot open yet", async () => {
    const w = await makeWorld();
    const { document } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Control of SOPs", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    effectiveDocument(w, { type: "Form", parentCode: document.code, title: "SOP request" });
    expect(outline(navigatorTree(w.db, w.rep))).toEqual(["Quality Assurance", "Quality Assurance/SOPs", "Quality Assurance/SOPs/QAS001-F01/V01"]);
  });
});

describe("NV-02 Document Control's own folders", () => {
  it("NV-02 only Document Control adds, changes and removes folders, with a reason, and each is audited", async () => {
    const w = await makeWorld();
    for (const u of [w.rep, w.approver, w.inspector]) expect(() => createFolder(w.db, u, "dept:QA", "Daily forms", EVERYONE, WHY)).toThrow(/role does not allow/);
    expect(() => createFolder(w.db, w.controller, "dept:QA", "Daily forms", EVERYONE, "")).toThrow(/reason/);
    expect(() => createFolder(w.db, w.controller, "kind:QA:SOP", "Daily forms", EVERYONE, WHY)).toThrow(/A folder goes under/);
    expect(() => createFolder(w.db, w.controller, "dept:QA", "sops", EVERYONE, WHY)).toThrow(/already makes/);
    const id = createFolder(w.db, w.controller, "dept:QA", "Daily forms", EVERYONE, WHY);
    expect(lastAudit(w.db)).toMatchObject({ action: "Folder added", entity_ref: "Quality Assurance / Daily forms", reason: WHY });
    expect(() => createFolder(w.db, w.controller, "dept:QA", "daily FORMS", EVERYONE, WHY)).toThrow(/already a folder/);
    editFolder(w.db, w.controller, id, "Forms in daily use", { roles: ["reviewer"], jobTitles: ["Medical Representative"] }, WHY);
    expect(lastAudit(w.db)).toMatchObject({ action: "Folder changed", before_json: JSON.stringify({ name: "Daily forms", seenBy: "Everyone" }), after_json: JSON.stringify({ name: "Forms in daily use", seenBy: "Reviewer, Medical Representative" }) });
    expect(() => editFolder(w.db, w.controller, id, "Forms in daily use", { roles: ["reviewer"], jobTitles: ["Medical Representative"] }, WHY)).toThrow(/Nothing is different/);
    removeFolder(w.db, w.controller, id, "Not used any more.");
    expect(lastAudit(w.db)).toMatchObject({ action: "Folder removed", entity_ref: "Quality Assurance / Forms in daily use" });
    expect(w.db.prepare("SELECT removed FROM nav_folders WHERE id = ?").get(id)).toEqual({ removed: 1 });
    expect(() => w.db.prepare("DELETE FROM nav_folders").run()).toThrow(/never deleted/);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("NV-02 a link puts a document in a second place without copying it, and a folder with links cannot be removed", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    const id = createFolder(w.db, w.controller, "", "Inspection room", EVERYONE, WHY);
    expect(findFolder(navigatorTree(w.db, w.rep), `own:${id}`)).toBeNull();
    linkDocument(w.db, w.controller, id, "qas001");
    expect(outline(navigatorTree(w.db, w.rep))).toEqual(["Quality Assurance", "Quality Assurance/SOPs", "Quality Assurance/SOPs/QAS001", "Inspection room", "Inspection room/QAS001"]);
    expect(() => linkDocument(w.db, w.controller, id, "QAS001")).toThrow(/already in this folder/);
    expect(() => linkDocument(w.db, w.controller, id, "QAS999")).toThrow(/No document/);
    expect(() => linkDocument(w.db, w.rep, id, "QAS001")).toThrow(/role does not allow/);
    expect(() => removeFolder(w.db, w.controller, id, WHY)).toThrow(/still holds links/);
    unlinkDocument(w.db, w.controller, id, "QAS001");
    expect(lastAudit(w.db)).toMatchObject({ action: "Document link removed" });
    expect(visibleDocuments(w.db, w.rep).map((d) => d.code)).toEqual([document.code]);
    const inner = createFolder(w.db, w.controller, `own:${id}`, "Day one", EVERYONE, WHY);
    expect(() => removeFolder(w.db, w.controller, id, WHY)).toThrow(/still holds folders/);
    removeFolder(w.db, w.controller, inner, WHY);
    removeFolder(w.db, w.controller, id, WHY);
  });

  it("NV-02 a folder counts a document once, however many of its folders show it", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const pack = createFolder(w.db, w.controller, "dept:QA", "Inspection pack", EVERYONE, WHY);
    linkDocument(w.db, w.controller, pack, "QAS001");
    const tree = navigatorTree(w.db, w.rep);
    expect(findFolder(tree, "dept:QA")?.folder.folders.map((f) => [f.name, f.count])).toEqual([["SOPs", 1], ["Inspection pack", 1]]);
    expect(findFolder(tree, "dept:QA")?.folder.count).toBe(1);
  });

  it("NV-02 a limited folder is seen by the roles and job titles named, and never opens a document by itself", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    const draft = createDocument(w.db, w.controller, { type: "SOP", department: "SA", title: "Samples", processOwner: "Sales", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    const id = createFolder(w.db, w.controller, "dept:SA", "Field force", { roles: [], jobTitles: ["medical representative"] }, WHY);
    linkDocument(w.db, w.controller, id, "QAS001");
    linkDocument(w.db, w.controller, id, draft.document.code);
    const key = `own:${id}`;
    expect([...codesIn(findFolder(navigatorTree(w.db, w.rep), key)!.folder)]).toEqual(["QAS001"]);
    expect(findFolder(navigatorTree(w.db, w.dm), key)).toBeNull();
    expect([...codesIn(findFolder(navigatorTree(w.db, w.controller), key)!.folder)]).toEqual(["QAS001", "SAS001"]);
  });

  it("NV-02 a batch of draft files finds each document by the code in the file name, and refuses a doubtful one", async () => {
    const w = await makeWorld();
    const sop = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Control of SOPs", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    const form = createDocument(w.db, w.controller, { type: "Form", department: "QA", parentCode: "QAS001", title: "SOP request", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    expect(draftForFile(w.db, "QAS001 Control of SOPs.pdf")?.issueId).toBe(sop.issue.id);
    expect(draftForFile(w.db, "qas001-f01_V01.pdf")?.issueId).toBe(form.issue.id);
    expect(draftForFile(w.db, "QAS001 with QAS001-F01.pdf")).toBeNull();
    expect(draftForFile(w.db, "QAS0011.pdf")).toBeNull();
    documentInReview(w, { department: "HR", title: "Recruitment" });
    expect(draftForFile(w.db, "HRS001.pdf")).toBeNull();
  });
});

describe("NV-03 the document a person opens", () => {
  it("NV-03 opens the issue the register calls Effective, with its Effective copy where there is one", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    expect(visibleDocuments(w.db, w.rep)[0]).toMatchObject({ code: document.code, issueId: issue.id, fileHash: issue.file_sha256, statusLabel: "Effective" });
    const copy = storePdf(w, "effective copy");
    w.db.prepare("UPDATE issues SET effective_sha256 = ? WHERE id = ?").run(copy, issue.id);
    expect(visibleDocuments(w.db, w.rep)[0].fileHash).toBe(copy);
  });

  it("NV-03 the moment a new issue takes effect it is the one that opens, and the old one is gone", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    const next = openRevision(w.db, w.controller, document.code, w.author.id, "Adds a step.");
    attachDraftFile(w.db, w.controller, next.id, storePdf(w, "issue two"));
    sendForReview(w.db, w.controller, next.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, next.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, next.id));
    expect(visibleDocuments(w.db, w.rep)[0].issueId).toBe(issue.id);
    recordApproval(w.db, w.controller, next.id, { approverId: w.approver.id, approvedOn: TODAY, scanHash: storePdf(w, "signed two"), effectiveDate: TODAY, jobTitles: [NOBODYS_JOB] }, TODAY);
    expect(getIssue(w.db, issue.id)!.status).toBe("obsolete");
    for (const u of [w.rep, w.controller]) expect(visibleDocuments(w.db, u)).toMatchObject([{ issueId: next.id, issueNo: 2 }]);
  });
});

describe("NV-04 shortcuts", () => {
  it("NV-04 favourites, quick links and recently viewed are each person's own", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    setFavourite(w.db, w.rep, document.code, true);
    expect(addQuickLink(w.db, w.rep, "kind:QA:SOP")).toBe("Quality Assurance / SOPs");
    addQuickLink(w.db, w.rep, "kind:QA:SOP");
    noteViewed(w.db, w.rep, document.id);
    const tree = navigatorTree(w.db, w.rep);
    expect(favourites(w.db, w.rep).map((d) => d.code)).toEqual(["QAS001"]);
    expect(quickLinks(w.db, w.rep, tree)).toEqual([{ key: "kind:QA:SOP", name: "Quality Assurance SOPs", path: "Quality Assurance / SOPs", preset: false }]);
    expect(recentlyViewed(w.db, w.rep).map((d) => d.code)).toEqual(["QAS001"]);
    expect([favourites(w.db, w.rep2), quickLinks(w.db, w.rep2, tree), recentlyViewed(w.db, w.rep2)]).toEqual([[], [], []]);
    setFavourite(w.db, w.rep, document.code, false);
    removeQuickLink(w.db, w.rep, "kind:QA:SOP");
    clearRecent(w.db, w.rep);
    expect([favourites(w.db, w.rep), quickLinks(w.db, w.rep, tree), recentlyViewed(w.db, w.rep)]).toEqual([[], [], []]);
  });

  it("NV-04 a shortcut never opens what its owner cannot see", async () => {
    const w = await makeWorld();
    const { document } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Control of SOPs", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    expect(() => setFavourite(w.db, w.rep, document.code, true)).toThrow(/not in your Navigator/);
    expect(() => addQuickLink(w.db, w.rep, "dept:QA")).toThrow(/not in your Navigator/);
    const { document: gone } = effectiveDocument(w);
    setFavourite(w.db, w.rep, gone.code, true);
    cancelDocument(w.db, w.approver, gone.code, "R-9", "No longer needed.", TODAY);
    expect(favourites(w.db, w.rep)).toEqual([]);
  });

  it("NV-04 a quick link for everyone is set by Document Control, audited, and shown once", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    expect(() => setPreset(w.db, w.rep, "kind:QA:SOP", true)).toThrow(/role does not allow/);
    addQuickLink(w.db, w.rep, "kind:QA:SOP");
    setPreset(w.db, w.controller, "kind:QA:SOP", true);
    expect(lastAudit(w.db)).toMatchObject({ action: "Quick link set for everyone" });
    removeQuickLink(w.db, w.rep2, "kind:QA:SOP");
    for (const u of [w.rep, w.rep2]) expect(quickLinks(w.db, u, navigatorTree(w.db, u))).toMatchObject([{ key: "kind:QA:SOP", preset: true }]);
    setPreset(w.db, w.controller, "kind:QA:SOP", false);
    expect(quickLinks(w.db, w.rep2, navigatorTree(w.db, w.rep2))).toEqual([]);
  });

  it(`NV-04 keeps the last ${KEEP_RECENT} documents viewed, newest first`, async () => {
    const w = await makeWorld();
    const ids = Array.from({ length: KEEP_RECENT + 2 }, (_, i) => effectiveDocument(w, { title: `Procedure ${i + 1}` }).document.id);
    ids.forEach((id, i) => noteViewed(w.db, w.rep, id, `2026-12-14T08:${String(i).padStart(2, "0")}:00.000Z`));
    noteViewed(w.db, w.rep, ids[5], "2026-12-14T09:00:00.000Z");
    const list = recentlyViewed(w.db, w.rep);
    expect(list).toHaveLength(KEEP_RECENT);
    expect(list.slice(0, 2).map((d) => d.code)).toEqual(["QAS006", "QAS022"]);
    expect(list.some((d) => d.code === "QAS001")).toBe(false);
  });
});

describe("NV-05 To Do", () => {
  const keys = (w: World, u: World["rep"], group: string) => todoFor(w.db, u, TODAY).filter((i) => i.group === group).map((i) => i.key.split(":")[0]);

  it("NV-05 follows an issue from draft to approval: it waits with the right person at each step", async () => {
    const w = await makeWorld();
    const { issue } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Control of SOPs", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    expect([keys(w, w.author, "incoming"), keys(w, w.controller, "outgoing")]).toEqual([["draft"], ["await-draft"]]);
    attachDraftFile(w.db, w.author, issue.id, storePdf(w, "draft"));
    expect([keys(w, w.author, "outgoing"), keys(w, w.controller, "incoming")]).toEqual([["await-send"], ["send"]]);
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    expect([keys(w, w.reviewer, "incoming"), keys(w, w.author, "outgoing"), keys(w, w.controller, "outgoing")]).toEqual([["review"], ["await-review"], ["await-review"]]);
    expect(todoFor(w.db, w.reviewer, TODAY)[0]).toMatchObject({ due: "2026-12-21", urgent: false });
    expect(todoFor(w.db, w.reviewer, "2026-12-22")[0].urgent).toBe(true);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    expect([keys(w, w.reviewer, "incoming"), keys(w, w.controller, "incoming"), keys(w, w.approver, "incoming"), keys(w, w.author, "outgoing")]).toEqual([[], ["approve"], ["sign"], ["await-approval"]]);
  });

  it("NV-05 gathers training, periodic review and notices, and counts what waits now as Home counts it, never a notice", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Needed for the job.", TODAY);
    const items = todoFor(w.db, w.rep, TODAY);
    expect(items.map((i) => `${i.group}/${i.module}/${i.key.split(":")[0]}`)).toEqual(["incoming/Training/training", "notifications/Documents/effective"]);
    // The notice is news: listed, never counted, so the Navigator and Home give one number.
    expect(waitingCount(items, TODAY)).toBe(1);
    expect(waitingCount(items, TODAY)).toBe(homeFor(w.db, w.rep, TODAY).now.length);
    expect(keys(w, w.approver, "incoming")).toEqual([]);
    expect(todoFor(w.db, w.approver, "2029-12-01").some((i) => i.key.startsWith("periodic:") && i.due === "2029-12-14")).toBe(true);
  });

  it("NV-05 a person clears notifications and reminders, never work that waits for them", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Needed for the job.", TODAY);
    expect(() => addReminder(w.db, w.rep, "Ask about QAS001", "", "2026-12-13", TODAY)).toThrow(/already passed/);
    const reminder = addReminder(w.db, w.rep, "Ask about QAS001", "Before the visit.", "2026-12-20", TODAY);
    const items = todoFor(w.db, w.rep, TODAY);
    expect(waitingCount(items, TODAY)).toBe(1);
    expect(waitingCount(items, "2026-12-20")).toBe(2);
    const training = items.find((i) => i.group === "incoming")!;
    expect(() => clearItems(w.db, w.rep, [training.key], TODAY)).toThrow(/leaves the list when it is done/);
    const notice = items.find((i) => i.group === "notifications")!;
    expect(clearItems(w.db, w.rep2, [`reminder:${reminder}`], TODAY)).toBe(0);
    expect(clearItems(w.db, w.rep, [notice.key, `reminder:${reminder}`], TODAY)).toBe(2);
    expect(todoFor(w.db, w.rep, TODAY).map((i) => i.group)).toEqual(["incoming"]);
    expect(todoFor(w.db, w.rep2, TODAY).filter((i) => i.group === "notifications")).toHaveLength(1);
  });
});

describe("NV-06 the search", () => {
  it("NV-06 finds a document by its code, its title and the words inside its PDF", async () => {
    const w = await makeWorld();
    await effectiveWithText(w, "Recall of products", ["Recall", "Every batch is traced within two hours of the decision."]);
    await effectiveWithText(w, "Handling complaints", ["Complaints", "A complaint can lead to a recall."]);
    expect(await readFileTexts(w.db, filesDir(w.dataDir))).toBe(2);
    expect(await readFileTexts(w.db, filesDir(w.dataDir))).toBe(0);
    const codes = (over: Partial<SearchQuery>) => searchDocuments(w.db, w.rep, query(over)).hits.map((h) => h.code);
    expect(codes({ q: "qas002" })).toEqual(["QAS002"]);
    expect(codes({ q: "recall" })).toEqual(["QAS001", "QAS002"]);
    expect(codes({ title: "recall" })).toEqual(["QAS001"]);
    expect(codes({ content: "recall" })).toEqual(["QAS001", "QAS002"]);
    expect(codes({ content: "recall", title: "complaints" })).toEqual(["QAS002"]);
    expect(codes({ code: "QAS001", content: "complaint" })).toEqual([]);
    expect(codes({ q: "hours traced" })).toEqual(["QAS001"]);
    expect(codes({ q: "hours traced", phrase: true })).toEqual([]);
    expect(codes({ q: "traced within two", phrase: true })).toEqual(["QAS001"]);
    const hit = searchDocuments(w.db, w.rep, query({ q: "TWO hours", phrase: true })).hits[0];
    expect(hit.foundIn).toEqual(["content"]);
    expect(hit.snippet!.match).toBe("two hours");
    expect(hit.snippet!.before.endsWith("within ")).toBe(true);
  });

  it("NV-06 never shows a draft, an old issue or its text to someone who may not open it", async () => {
    const w = await makeWorld();
    const doc = await effectiveWithText(w, "Recall of products", ["Recall", "Oldword applies."]);
    const draft = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Secret draft", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    attachDraftFile(w.db, w.controller, draft.issue.id, await realPdf(w, ["Hiddenword"]));
    await readFileTexts(w.db, filesDir(w.dataDir));
    const total = (u: World["rep"], q: string) => searchDocuments(w.db, u, query({ q })).total;
    expect([total(w.rep, "hiddenword"), total(w.rep, "secret"), total(w.controller, "hiddenword"), total(w.author, "hiddenword")]).toEqual([0, 0, 1, 1]);
    const next = openRevision(w.db, w.controller, doc.code, w.author.id, "Adds a step.");
    attachDraftFile(w.db, w.controller, next.id, await realPdf(w, ["Newword applies."]));
    sendForReview(w.db, w.controller, next.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, next.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, next.id));
    recordApproval(w.db, w.controller, next.id, { approverId: w.approver.id, approvedOn: TODAY, scanHash: storePdf(w, "signed two"), effectiveDate: TODAY, jobTitles: [NOBODYS_JOB] }, TODAY);
    await readFileTexts(w.db, filesDir(w.dataDir));
    for (const u of [w.rep, w.controller]) expect([total(u, "oldword"), total(u, "newword")]).toEqual([0, 1]);
  });

  it("NV-06 says how many files it could not read, and still finds them by code and title", async () => {
    const w = await makeWorld();
    effectiveDocument(w, { title: "Scanned procedure" });
    expect(searchDocuments(w.db, w.rep, query({ q: "scanned" }))).toMatchObject({ total: 1, unread: 1, noText: 0 });
    await readFileTexts(w.db, filesDir(w.dataDir));
    expect(searchDocuments(w.db, w.rep, query({ q: "scanned" }))).toMatchObject({ total: 1, unread: 0, noText: 1 });
  });

  it("NV-06 narrows by kind, department, folder, my documents and favourites, with honest counts and pages", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Procedure one" });
    effectiveDocument(w, { type: "Form", parentCode: document.code, title: "Procedure form" });
    for (let i = 2; i <= 12; i++) effectiveDocument(w, { department: "HR", title: `Procedure ${i}` });
    const all = searchDocuments(w.db, w.rep, query({ q: "procedure" }));
    expect(all).toMatchObject({ total: 13, pages: 2, kinds: [{ value: "SOP", n: 12 }, { value: "Form", n: 1 }], departments: [{ value: "HR", n: 11 }, { value: "QA", n: 2 }] });
    expect(all.hits).toHaveLength(10);
    expect(searchDocuments(w.db, w.rep, query({ q: "procedure", page: 9 }))).toMatchObject({ page: 2, hits: [{}, {}, {}] });
    expect(searchDocuments(w.db, w.rep, query({ kinds: ["Form"] })).hits.map((h) => h.code)).toEqual(["QAS001-F01"]);
    expect(searchDocuments(w.db, w.rep, query({ folder: "kind:QA:SOP" })).hits.map((h) => h.code)).toEqual(["QAS001", "QAS001-F01"]);
    expect(searchDocuments(w.db, w.rep, query({ folder: "own:99" })).total).toBe(0);
    setFavourite(w.db, w.rep, "HRS003", true);
    expect(searchDocuments(w.db, w.rep, query({ favourites: true })).hits.map((h) => h.code)).toEqual(["HRS003"]);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Needed for the job.", TODAY);
    expect(searchDocuments(w.db, w.rep, query({ mine: true })).hits.map((h) => h.code)).toEqual(["QAS001"]);
  });

  it("NV-06 saves a search for its owner, and an address with unknown values is made safe", async () => {
    const w = await makeWorld();
    const s = parseQuery(new URLSearchParams("q=recall&title=product%20%20list&kind=SOP&kind=Nonsense&dept=qa1&sort=x&size=7&page=-3&match=phrase"));
    expect(s).toMatchObject({ q: "recall", code: "", title: "product list", content: "", kinds: ["SOP"], department: "", sort: "best", size: 10, page: 1, phrase: true });
    expect(parseQuery(new URLSearchParams(queryString(s)))).toEqual(s);
    expect(() => saveSearch(w.db, w.rep, "Empty", "")).toThrow(/nothing to save/);
    saveSearch(w.db, w.rep, "Recalls", queryString(s, { page: 4 }));
    saveSearch(w.db, w.rep, "recalls", "q=recall");
    expect(savedSearches(w.db, w.rep)).toMatchObject([{ name: "Recalls", query: "q=recall" }]);
    const { id } = savedSearches(w.db, w.rep)[0];
    removeSearch(w.db, w.rep2, id);
    expect([savedSearches(w.db, w.rep).length, savedSearches(w.db, w.rep2).length]).toEqual([1, 0]);
    removeSearch(w.db, w.rep, id);
    expect(savedSearches(w.db, w.rep)).toEqual([]);
  });

  it("NV-06 reads Arabic words however the letters are typed", async () => {
    const w = await makeWorld();
    const { issue } = effectiveDocument(w, { title: "إدارة الأدوية" });
    w.db.prepare("INSERT INTO file_texts (sha256, content, made_at) VALUES (?, ?, ?)").run(issue.file_sha256, "سياسة الجودة في الشركة", TODAY);
    for (const q of ["ادارة", "الادويه", "سياسه الجوده"]) expect(searchDocuments(w.db, w.rep, query({ q })).total).toBe(1);
  });
});

describe("NV-07 what changed", () => {
  it("NV-07 tells everyone what took effect, what was reviewed and what was withdrawn, and only Quality's roles what is coming", async () => {
    const w = await makeWorld();
    const first = effectiveDocument(w, { title: "Procedure one" });
    const second = effectiveDocument(w, { title: "Procedure two" });
    recordPeriodicReview(w.db, w.approver, first.issue.id, "no_change", "Still correct.", TODAY);
    cancelDocument(w.db, w.approver, second.document.code, "R-9", "No longer needed.", TODAY);
    const { issue } = documentInReview(w, { title: "Procedure three" });
    recordApproval(w.db, w.controller, issue.id, { approverId: w.approver.id, approvedOn: TODAY, scanHash: storePdf(w, "signed three"), effectiveDate: "2026-12-30", jobTitles: [NOBODYS_JOB] }, TODAY);
    const seen = (u: World["rep"]) => recentChanges(w.db, u, 30, TODAY).map((c) => `${c.kind} ${c.code} ${c.opens}`).sort();
    expect(seen(w.rep)).toEqual(["new_document QAS001 true", "reviewed QAS001 true", "withdrawn QAS002 false"]);
    expect(seen(w.controller)).toEqual(["coming QAS003 true", "new_document QAS001 true", "reviewed QAS001 true", "withdrawn QAS002 true"]);
    expect(recentChanges(w.db, w.rep, 7, "2027-02-01")).toEqual([]);
  });
});

describe("NV-08 reports", () => {
  it("NV-08 each person runs only the reports their role opens", async () => {
    const w = await makeWorld();
    const ids = (u: World["rep"]) => reportsFor(w.db, u).map((r) => r.id);
    expect(ids(w.rep)).toEqual(["my-training"]);
    expect(ids(w.dm)).toEqual(["overdue", "my-training"]);
    expect(ids(w.controller)).toEqual(["register", "in-progress", "review-due", "printed-copies", "copies-destroyed", "read", "overdue", "feedback", "folders", "issues", "issue-actions", "issue-analysis", "capa-log", "capa-actions", "capa-figures", "change-log", "change-figures", "complaint-log", "complaint-figures", "deviation-log", "deviation-figures", "recall-log", "recall-figures", "audit-log", "audit-findings", "audit-figures", "release-log", "nonconforming-stock", "release-figures", "my-training"]);
    expect(ids(w.admin)).toContain("read"); // AC-07: a System Administrator runs what Document Control runs
    expect(runReport(w.db, w.rep, "register")).toBeNull();
    expect(() => exportReport(w.db, w.rep, "register")).toThrow(/role does not allow/);
  });

  it("NV-08 the figures are those of the records, and an export is audited with its Cairo time", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "=Procedure" });
    effectiveDocument(w, { department: "HR", title: "Recruitment" });
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Needed for the job.", TODAY);
    expect(runReport(w.db, w.controller, "register", "QA")!.rows.map((r) => r.cells[0])).toEqual(["QAS001"]);
    expect(runReport(w.db, w.controller, "read", "", "2028-01-01")!.rows.map((r) => r.cells.slice(0, 1).concat(r.cells.slice(2)))).toEqual([["HRS001", "0", "0", "0", "0"], ["QAS001", "2", "0", "2", "2"]]);
    expect(runReport(w.db, w.dm, "overdue", "", "2028-01-01")!.rows.map((r) => r.cells[0])).toEqual(["Ahmed Samir", "Rania Fathy"]);
    expect(runReport(w.db, w.rep, "overdue", "", "2028-01-01")).toBeNull();
    const { csv, name } = exportReport(w.db, w.controller, "register", "QA", TODAY);
    expect(name).toBe("AEGIS Controlled documents (QA) 2026-12-14.csv");
    expect(csv).toContain("Cairo time");
    expect(csv).toContain(`"'=Procedure"`);
    expect(lastAudit(w.db)).toMatchObject({ action: "Report exported", entity_ref: "Controlled documents" });
  });
});

describe("NV-09 feedback", () => {
  it("NV-09 goes to Document Control, comes back answered, and neither is ever changed", async () => {
    const w = await makeWorld();
    effectiveDocument(w);
    expect(() => giveFeedback(w.db, w.inspector, "QAS001", "Step 4 is unclear.", TODAY)).toThrow(/reads only/);
    const id = giveFeedback(w.db, w.rep, "QAS001", "Step 4 is unclear.", TODAY);
    expect(lastAudit(w.db)).toMatchObject({ action: "Feedback given", actor_name: w.rep.name, entity_ref: "QAS001" });
    expect(todoFor(w.db, w.controller, TODAY).find((i) => i.key === `feedback:${id}`)).toMatchObject({ group: "incoming", due: "2026-12-21" });
    expect(todoFor(w.db, w.rep, TODAY).find((i) => i.key === `my-feedback:${id}`)!.group).toBe("outgoing");
    expect(() => answerFeedback(w.db, w.approver, id, "It will be clearer.")).toThrow(/role does not allow/);
    answerFeedback(w.db, w.controller, id, "It will be clearer in issue 02.");
    expect(() => answerFeedback(w.db, w.controller, id, "Another answer.")).toThrow(/already has its answer/);
    expect(todoFor(w.db, w.rep, TODAY).find((i) => i.key === `answer:${id}`)!.group).toBe("notifications");
    expect(todoFor(w.db, w.controller, TODAY).some((i) => i.key === `feedback:${id}`)).toBe(false);
    expect(allFeedback(w.db)).toMatchObject([{ code: "QAS001", issue_no: 1, answer: "It will be clearer in issue 02." }]);
    expect(() => w.db.prepare("UPDATE feedback SET answer = 'x'").run()).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM feedback").run()).toThrow(/never deleted/);
  });

  it("NV-09 refuses feedback on a document its writer cannot open", async () => {
    const w = await makeWorld();
    createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Draft", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    expect(() => giveFeedback(w.db, w.rep, "QAS001", "Step 4 is unclear.", TODAY)).toThrow(/not in your Navigator/);
  });
});

describe("NV-10 broadcasts", () => {
  it("NV-10 is shown to everyone between its dates, and only withdrawn, never changed", async () => {
    const w = await makeWorld();
    expect(() => setBroadcast(w.db, w.rep, "Audit on Sunday.", TODAY, TODAY, TODAY)).toThrow(/role does not allow/);
    expect(() => setBroadcast(w.db, w.controller, "Audit on Sunday.", "2026-12-20", "2026-12-15", TODAY)).toThrow(/before the first/);
    const id = setBroadcast(w.db, w.controller, "Audit on Sunday.", "2026-12-15", "2026-12-20", TODAY);
    expect([TODAY, "2026-12-15", "2026-12-20", "2026-12-21"].map((d) => currentBroadcasts(w.db, d).length)).toEqual([0, 1, 1, 0]);
    expect(() => w.db.prepare("UPDATE broadcasts SET message = 'x'").run()).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM broadcasts").run()).toThrow(/never deleted/);
    withdrawBroadcast(w.db, w.approver, id, "The audit moved.");
    expect(currentBroadcasts(w.db, "2026-12-16")).toEqual([]);
    expect(auditActions(w.db).slice(-2)).toEqual(["Broadcast set", "Broadcast withdrawn"]);
  });
});

describe("NV-01 an older store", () => {
  it("NV-01 a store of release 1.5 gains the Navigator and keeps every record it had", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema6-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema7(SCHEMA));
    old.exec("PRAGMA user_version = 6");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number)).toContain(7);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.prepare("SELECT code FROM departments").all()).toEqual([{ code: "QA" }]);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    db.close();
  });
});

describe("NV-01 its place in AEGIS", () => {
  it("NV-01 adds one tab, for Document Control only, and every other tab keeps its name, its address and its order", async () => {
    const w = await makeWorld();
    const tabs = (u: World["rep"]) => screensFor(u).map((s) => `${s.label} ${s.href}`);
    // The Navigator is Document Control's tool; for everyone else its parts are screens of AEGIS (19 December 2026).
    expect(tabs(w.rep)).toEqual(["Home /", "Documents /documents", "Training /training", "Backup /backup"]);
    expect(tabs(w.controller)).toContain("Navigator /navigator");
    expect(tabs(w.approver)).not.toContain("Navigator /navigator");
    // What Quality saw in release 1.5.5, with the one new tab taken out.
    expect(tabs(w.approver).filter((t) => t !== "Navigator /navigator")).toEqual([
      "Home /", "Documents /documents", "Training /training", "People /people", "Audit trail /audit", "Compliance /compliance", "System /system", "Backup /backup",
    ]);
  });
});

describe("NV-03 the journal", () => {
  it("NV-03 the journal is the document's own audit records, numbered, newest first, with whom each step went to", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    const other = effectiveDocument(w, { title: "Another SOP" });
    const journal = journalOf(w.db, document.code);
    const kept = (w.db.prepare("SELECT action FROM audit_events WHERE entity = 'document' AND entity_ref = ? ORDER BY seq DESC").all(document.code) as { action: string }[]).map((r) => r.action);
    expect(journal.map((e) => e.comment)).toEqual(kept);
    expect(journal.map((e) => e.no)).toEqual(kept.map((_, i) => kept.length - i));
    expect(journal.at(-1)).toMatchObject({ no: 1, comment: "Document created", status: "Draft", by: w.controller.name });
    expect(journal.find((e) => e.comment === "Sent for review")).toMatchObject({ passedTo: expect.stringContaining(w.reviewer.name), status: "In Review" });
    expect(journal[0].status).toBe("Effective");
    expect(JSON.stringify(journal)).not.toContain(other.document.code);
    const before = journal.length;
    giveFeedback(w.db, w.rep, document.code, "Step 4 is unclear.", TODAY);
    expect(journalOf(w.db, document.code)).toHaveLength(before + 1);
    expect(journalOf(w.db, document.code)[0]).toMatchObject({ comment: "Feedback given", passedTo: "Document Control" });
  });
});
