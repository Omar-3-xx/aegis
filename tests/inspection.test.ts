import pdfLib from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchAudit } from "../src/lib/audit.ts";
import { openRevision } from "../src/lib/documents.ts";
import { filesDir, readFile, storeFile } from "../src/lib/files.ts";
import { dossierOf, fileChoices, makesFiles, readsFiles, type Dossier } from "../src/lib/dossier.ts";
import { fileFor, filesFor, giveFile, inspectors, keepFile, nextFileNumber, openFile, type Kept } from "../src/lib/inspection.ts";
import { filePdf, makeFile } from "../src/lib/inspection-paper.ts";
import { issueCopy, recordCopyPrint } from "../src/lib/copy-work.ts";
import { ask, decideRequest, startRequest, startWith, getRequest } from "../src/lib/sop-requests.ts";
import { addDays, nowIso } from "../src/lib/time.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { revokeRole, type User } from "../src/lib/users.ts";
import { filePaper, partMark } from "../src/paper/file-paper.ts";
import { returnPath } from "../src/server/sign-in-first.ts";
import { effectiveDocument, makeWorld, storePdf, stripProtection, TODAY, type World } from "./helpers.ts";

const { PDFDocument, StandardFonts, degrees } = pdfLib;
const clock = (day: string, time = "10:00") => vi.setSystemTime(new Date(`${day}T${time}:00.000+02:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(TODAY);
});
afterEach(() => vi.useRealTimers());

const part = (d: Dossier, key: string) => d.parts.find((p) => p.key === key)!;
const shows = (w: World, about: Parameters<typeof dossierOf>[2], u: User = w.controller) => dossierOf(w.db, w.fresh(u), about)!;
/** Somebody read and signed this issue, or was asked to. */
const training = (w: World, u: User, issueId: number | null, due: string, done: string | null, over: { kind?: string; title?: string; document?: number } = {}) => w.db.prepare(
  "INSERT INTO training (user_id, document_id, issue_id, kind, title, assigned_at, due_on, status, done_at, statement) VALUES (?, ?, ?, ?, ?, '2026-12-01T08:00:00.000Z', ?, ?, ?, ?)",
).run(u.id, over.document ?? null, issueId, over.kind ?? "issue", over.title ?? "The document", due, done ? "done" : "open", done, done ? "I have read and understood it." : null);
/** What Chrome does with the paper, for a test: one page for the contents, and one for each part, with its mark on it. */
const printer = () => {
  const drawn: string[] = [];
  return {
    drawn,
    print: async (html: string) => {
      drawn.push(html);
      const out = await PDFDocument.create(), font = await out.embedFont(StandardFonts.Helvetica);
      out.addPage([595, 842]).drawText("What is in this file", { x: 50, y: 700, font, size: 12 });
      for (const m of html.matchAll(/<p class="k">(Part \d+ of \d+)<\/p>/g)) out.addPage([595, 842]).drawText(m[1].toUpperCase(), { x: 50, y: 700, font, size: 12 });
      return out.save();
    },
  };
};
const realPdf = async (pages: number, turn = 0) => {
  const out = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const p = out.addPage([400, 600]);
    p.drawText(`Page ${i + 1}`, { x: 40, y: 500, size: 20 });
    p.setRotation(degrees(turn));
  }
  return out.save();
};

describe("IN-01 the file of a document", () => {
  it("IN-01 the whole journey of what is in use, each part in a sentence, with where the same is read", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    training(w, w.rep, issue.id, TODAY, "2026-12-13T08:00:00.000Z");
    training(w, w.rep2, issue.id, TODAY, `${TODAY}T07:00:00.000Z`);
    training(w, w.dm, issue.id, addDays(TODAY, 3), null);
    const copy = issueCopy(w.db, w.controller, issue.id, { department: "QA", place: "Store desk", holderId: w.rep.id });
    recordCopyPrint(w.db, w.controller, copy.id, "");
    const d = shows(w, { document: document.id });
    expect(d).toMatchObject({ about: "document", id: document.id, issue: issue.id, title: `${document.code} Cleaning of the store` });
    expect(d.parts.map((p) => p.key)).toEqual(["asked", "reviewed", "signed", "in-use", "read", "test", "copies", "earlier", "trail"]);
    expect(part(d, "asked").says).toContain("The request is written as: QAS001-F01 request 2026-001");
    expect(part(d, "reviewed").says).toMatch(/^1 person: Salma Hegazy on 14 Dec 2026\. No comments$/);
    expect(part(d, "signed").says).toMatch(/^Signed by Youssef Kamal on /);
    expect(part(d, "in-use").says).toContain("Issue 01, since 14 Dec 2026. Before its first day 1 of the 3 people asked by then had read and signed it");
    expect(part(d, "read").says).toBe("2 of 3 people read and signed it, each with the day and the hour");
    expect(part(d, "read").rows.map((r) => [r[0], r[2].slice(0, 7)])).toEqual([["Ahmed Samir", "13 Dec "], ["Rania Fathy", "14 Dec "], ["Laila Mansour", "Not yet"]]);
    expect(part(d, "copies").says).toMatch(/^1 numbered copy: 1 /);
    expect(part(d, "earlier").says).toBe("None. This is the first");
    expect(part(d, "trail").rows.length).toBeGreaterThan(4);
    expect(part(d, "trail").rows.length).toBe((w.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE entity_ref = ?").get(document.code) as { n: number }).n);
    // IN-02: what is missing is said, by its name.
    expect(d.missing).toEqual(["The scan of its signed request", "The signature of 1 person asked to read it: Laila Mansour", "The signature of Ahmed Samir for copy 01"]);
  });

  it("IN-01 what was asked for in AEGIS is named with who asked, who agreed and its signed form", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    const r = ask(w.db, w.controller, { kind: "change", title: "", code: document.code, why: "The store has a second room.", who: [], soon: "normal", none: false, shown: [] });
    const scan = storePdf(w, "signed request");
    decideRequest(w.db, w.approver, r.id, { yes: true, reason: "", paper: { signedOn: TODAY, scan } });
    const s = startWith(w.db, w.controller, getRequest(w.db, r.id)!);
    startRequest(w.db, w.controller, r.id, { title: s.title, department: s.department, owner: s.owner, retention: s.retention, authorId: w.author.id, forms: [], line: s.line, paper: null });
    // CM-02: the issue being written is no part of the file.
    expect(shows(w, { document: document.id }).issue).toBe((w.db.prepare("SELECT id FROM issues WHERE document_id = ? AND status = 'effective'").get(document.id) as { id: number }).id);
    expect(JSON.stringify(shows(w, { document: document.id }).parts.filter((p) => p.key !== "trail"))).not.toContain("second room");
    stripProtection(w.db, "sop_requests");
    w.db.prepare("UPDATE sop_requests SET issue_id = (SELECT id FROM issues WHERE document_id = ? AND status = 'effective')").run(document.id);
    const asked = part(shows(w, { document: document.id }), "asked");
    expect(asked.says).toBe(`${r.number}, asked by Mona Adel on 14 Dec 2026 and agreed by Youssef Kamal on 14 Dec 2026`);
    expect(asked).toMatchObject({ href: `/documents/requests/${r.number}`, missing: [], papers: [{ sha256: scan }] });
  });

  it("IN-02 no scan, no reader and no earlier original: each is said, and none is left out", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    stripProtection(w.db, "issues");
    stripProtection(w.db, "reviews");
    w.db.prepare("UPDATE issues SET scan_sha256 = NULL WHERE id = ?").run(issue.id);
    w.db.prepare("DELETE FROM reviews").run();
    w.db.prepare("UPDATE issues SET issue_no = 3 WHERE id = ?").run(issue.id);
    const d = shows(w, { document: document.id });
    expect(d.missing).toEqual(["The request, form QAS001-F01", "Who reviewed it", "The scan of the signed paper", "Anybody who was asked to read it", "The issues before 03"]);
    expect(part(d, "signed").papers).toEqual([]);
  });

  it("IN-01 a document no longer in use shows its last issue and the day it ended; one never in use has no file", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    w.db.prepare("UPDATE issues SET status = 'obsolete', obsolete_on = ? WHERE id = ?").run(addDays(TODAY, 1), issue.id);
    expect(part(shows(w, { document: document.id }), "in-use")).toMatchObject({ title: "Was in use", says: expect.stringContaining("from 14 Dec 2026 to 15 Dec 2026") });
    openRevision(w.db, w.controller, effectiveDocument(w, { title: "Storage" }).document.code, w.author.id, "A second shelf was added.");
    const draft = w.db.prepare("INSERT INTO documents (code, title, type, department, parent_id, seq, process_owner, retention_class, cancelled, created_at) SELECT 'QAS900', 'Never in use', type, department, NULL, 900, process_owner, retention_class, 0, created_at FROM documents WHERE id = ?").run(document.id);
    expect(dossierOf(w.db, w.controller, { document: Number(draft.lastInsertRowid) })).toBeNull();
    expect(fileChoices(w.db, w.controller).documents.map((c) => c.label)).toEqual([`${document.code} Cleaning of the store`, expect.stringContaining("Storage")]);
  });
});

describe("IN-01 the file of a person", () => {
  it("IN-01 when they joined, what they read and passed, and what their job title asks for and nobody gave them", async () => {
    const w = await makeWorld();
    const read = effectiveDocument(w, { title: "Cleaning of the store" }), never = effectiveDocument(w, { title: "Storage" });
    training(w, w.rep, null, "2026-12-01", "2026-11-28T08:00:00.000Z", { kind: "induction", title: "Induction" });
    training(w, w.rep, read.issue.id, TODAY, `${TODAY}T07:00:00.000Z`, { title: "Cleaning of the store" });
    training(w, w.rep, null, addDays(TODAY, -3), null, { kind: "refresher", title: "Yearly refresher" });
    stripProtection(w.db, "matrix");
    for (const x of [read, never]) w.db.prepare("INSERT INTO matrix (job_title, document_id, added_at) VALUES ('Medical Representative', ?, 'x')").run(x.document.id);
    const d = shows(w, { person: w.rep.id });
    expect(d).toMatchObject({ about: "person", title: "Ahmed Samir", under: "Medical Representative" });
    expect(d.parts.map((p) => p.key)).toEqual(["joined", "induction", "read", "certificates", "outside", "trail"]);
    expect(part(d, "joined").says).toBe("05 Jan 2025");
    expect(part(d, "induction").says).toMatch(/^Finished: 28 Nov 2026/);
    expect(part(d, "read").says).toBe("1 of 2, each with the day and the hour");
    expect(d.missing).toEqual([`Yearly refresher, which was due on ${"11 Dec 2026"}`, `${never.document.code} Storage, which their job title asks for`]);
    // Nobody's HR id is written in it.
    expect(JSON.stringify({ ...d, parts: d.parts.map((p) => ({ ...p, href: null })) })).not.toContain("T-08");
  });

  it("IN-02 no joining day, no induction and a job title nobody chose a document for", async () => {
    const w = await makeWorld();
    w.db.prepare("UPDATE users SET joined_on = NULL WHERE id = ?").run(w.dm.id);
    expect(shows(w, { person: w.dm.id }).missing).toEqual(["The day they joined", "The induction", "Any document chosen for their job title"]);
    training(w, w.dm, null, "2026-12-20", null, { kind: "induction", title: "Induction" });
    expect(shows(w, { person: w.dm.id }).missing).toContain("The induction, which was due on 20 Dec 2026");
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    addToMatrix(w.db, w.controller, "District Manager", document.id, "They lead the store.", TODAY);
    expect(shows(w, { person: w.dm.id }).missing).not.toContain("Any document chosen for their job title");
  });

  it("IN-01 CM-02 Quality and the Inspector read it; nobody else, and nobody chooses themselves", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    expect([w.controller, w.approver, w.inspector, w.admin].map((u) => readsFiles(w.fresh(u)))).toEqual([true, true, true, true]);
    expect([w.rep, w.dm, w.reviewer].map((u) => dossierOf(w.db, w.fresh(u), { document: document.id }))).toEqual([null, null, null]);
    expect([w.controller, w.approver, w.admin, w.inspector, w.rep].map((u) => makesFiles(w.fresh(u)))).toEqual([true, true, true, false, false]);
    expect(fileChoices(w.db, w.rep)).toEqual({ documents: [], people: [] });
    const names = fileChoices(w.db, w.fresh(w.inspector)).people.map((p) => p.label);
    expect(names).toContain("Ahmed Samir, Medical Representative");
    expect(names.some((n) => n.startsWith("Sherif Nabil"))).toBe(false);
  });
});

describe("IN-03 the paper", () => {
  it("IN-03 the contents page names the page of every part and every scan, and the scans stand behind it, each once", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    const store = async (name: string, bytes: Uint8Array) => storeFile(w.db, filesDir(w.dataDir), name, "application/pdf", bytes);
    stripProtection(w.db, "issues");
    w.db.prepare("UPDATE issues SET scan_sha256 = ?, file_sha256 = ? WHERE id = ?").run(await store("signed.pdf", await realPdf(3)), await store("paper.pdf", await realPdf(2, 90)), issue.id);
    const { drawn, print } = printer();
    const f = await makeFile(w.db, w.dataDir, w.fresh(w.controller), { document: document.id }, filePaper, print, partMark);
    // One page of contents, nine parts, three pages of the original and two of the paper.
    expect(f).toMatchObject({ number: "IF-2026-001", about: "document", document_id: document.id, issue_id: issue.id, pages: 15, maker: "Mona Adel", given: null });
    expect(f.holds.papers).toEqual([
      { name: `${document.code}, the signed original`, pages: 3, page: 11, why: "" }, { name: `${document.code} Cleaning of the store`, pages: 2, page: 14, why: "" },
    ]);
    const kept = await PDFDocument.load(readFile(filesDir(w.dataDir), f.sha256));
    expect(kept.getPageCount()).toBe(15);
    expect(kept.getTitle()).toBe(`IF-2026-001 ${document.code} Cleaning of the store`);
    // The first drawing finds the pages, and the second one writes them.
    expect(drawn).toHaveLength(2);
    const pages = (html: string) => [...html.matchAll(/<td class="p">(\d*)<\/td>/g)].map((m) => m[1]);
    expect(pages(drawn[0])).toEqual(Array(11).fill(""));
    expect(pages(drawn[1])).toEqual(["2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "14"]);
    expect(drawn[1]).toContain("The scan of its signed request");
    const event = searchAudit(w.db, { action: "Inspection file made" })[0];
    expect(event.summary).toContain("Mona Adel made IF-2026-001");
    expect(event.summary).toContain("15 pages, 2 papers in it. It says that");
    expect(JSON.parse(event.after_json!)).toMatchObject({ sha256: f.sha256, pages: 15, missing: f.holds.missing });
    expect((await makeFile(w.db, w.dataDir, w.fresh(w.controller), { person: w.rep.id }, filePaper, printer().print, partMark)).number).toBe("IF-2026-002");
    clock("2027-01-04");
    expect(nextFileNumber(w.db, "2027-01-04")).toBe("IF-2027-001");
  });

  it("IN-03 a paper that cannot be put in is named with the reason, never left out in silence", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    const d = shows(w, { document: document.id });
    const lost = "a".repeat(64);
    const word = storeFile(w.db, filesDir(w.dataDir), "x.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", new Uint8Array([0x50, 0x4b, 3, 4, 1]));
    const broken: Dossier = { ...d, parts: d.parts.map((p, i) => (i ? { ...p, papers: [] } : { ...p, papers: [{ name: "Lost", sha256: lost }, { name: "Word", sha256: word }, { name: "Broken", sha256: storePdf(w, "not a real pdf") }, { name: "Lost, once more", sha256: lost }] })) };
    const { drawn, print } = printer();
    const made = await filePdf(w.db, w.dataDir, broken, { number: "IF-2026-001", by: "Mona Adel", at: nowIso() }, filePaper, print, partMark);
    expect(made.pages).toBe(10);
    expect(made.holds.papers.map((p) => [p.name, p.page, p.why])).toEqual([
      ["Lost", null, "It is not in the store"], ["Word", null, "Not a paper that can be printed here. It opens in AEGIS"], ["Broken", null, "Its PDF is locked or cannot be read. It opens in AEGIS"],
    ]);
    expect(drawn[1]).toContain("It is not in the store");
  });

  it("IN-03 what AEGIS writes in it is written as words, never as part of the page, and a file whose pages cannot be counted is not made", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    const d = shows(w, { document: document.id });
    const html = filePaper({ ...d, title: "A <b>bold</b> name", missing: ["<script>x</script>"] }, { number: "IF-2026-001", by: "<i>", at: nowIso() }, { parts: d.parts.map(() => null), papers: [] });
    expect(html).not.toMatch(/<b>bold|<script>x|by <i>/);
    const blank = async () => (await PDFDocument.create().then((x) => (x.addPage(), x))).save();
    await expect(makeFile(w.db, w.dataDir, w.fresh(w.controller), { document: document.id }, filePaper, blank, partMark)).rejects.toThrow(/could not be counted/);
    expect(filesFor(w.db, w.fresh(w.controller))).toEqual([]);
    const none = printer();
    await expect(makeFile(w.db, w.dataDir, w.fresh(w.inspector), { document: document.id }, filePaper, none.print, partMark)).rejects.toThrow(/Quality makes/);
    expect(none.drawn).toEqual([]);
    await expect(makeFile(w.db, w.dataDir, w.fresh(w.controller), { document: 9999 }, filePaper, printer().print, partMark)).rejects.toThrow(/Choose a document/);
  });
});

describe("IN-04 whom it is given to", () => {
  const kept = (w: World, about: Parameters<typeof dossierOf>[2]) => {
    const d = shows(w, about);
    return keepFile(w.db, w.fresh(w.controller), nextFileNumber(w.db, TODAY), { ...d, papers: [] } as Kept, { sha256: storePdf(w, `file ${Math.random()}`), pages: 1 });
  };
  it("IN-04 the Inspector has a file only once Quality gives it, and no longer when it is taken back with a reason", async () => {
    const w = await makeWorld();
    const f = kept(w, { person: w.rep.id });
    const inspector = w.fresh(w.inspector);
    expect(inspectors(w.db).map((u) => u.name)).toEqual(["Sherif Nabil"]);
    expect([filesFor(w.db, inspector), fileFor(w.db, inspector, f.number), openFile(w.db, inspector, f.number)]).toEqual([[], null, null]);
    expect(() => giveFile(w.db, inspector, f.number, true)).toThrow(/Quality decides/);
    expect(() => giveFile(w.db, w.fresh(w.controller), f.number, false, "By mistake")).toThrow(/does not have it/);
    giveFile(w.db, w.fresh(w.approver), f.number, true);
    expect(filesFor(w.db, inspector).map((x) => [x.number, x.given!.by])).toEqual([["IF-2026-001", "Youssef Kamal"]]);
    expect(searchAudit(w.db, { action: "Inspection file given to the Inspector" })[0].summary).toContain("(Sherif Nabil)");
    expect(openFile(w.db, inspector, f.number)).toMatchObject({ sha256: f.sha256 });
    expect(searchAudit(w.db, { action: "Inspection file opened" })[0].actor_name).toBe("Sherif Nabil");
    expect(() => giveFile(w.db, w.fresh(w.controller), f.number, true)).toThrow(/has it already/);
    expect(() => giveFile(w.db, w.fresh(w.controller), f.number, false, "no")).toThrow(/why it is taken back/);
    giveFile(w.db, w.fresh(w.controller), f.number, false, "It is of another person.");
    expect(openFile(w.db, inspector, f.number)).toBeNull();
    expect(openFile(w.db, w.fresh(w.rep), f.number)).toBeNull();
    giveFile(w.db, w.fresh(w.controller), f.number, true);
    revokeRole(w.db, w.admin, w.inspector.id, "inspector", "The visit is over.");
    expect(filesFor(w.db, w.fresh(w.inspector))).toEqual([]);
  });

  it("IN-03 IN-04 the store keeps every file as it was made, and only Quality makes or gives one", async () => {
    const w = await makeWorld();
    const f = kept(w, { person: w.rep.id });
    giveFile(w.db, w.fresh(w.controller), f.number, true);
    for (const sql of ["UPDATE inspection_files SET title = 'Another'", "UPDATE inspection_words SET word = 'given'"]) expect(() => w.db.exec(sql)).toThrow(/never changed/);
    for (const sql of ["DELETE FROM inspection_words", "DELETE FROM inspection_files"]) expect(() => w.db.exec(sql)).toThrow(/never deleted/);
    expect(() => keepFile(w.db, w.fresh(w.inspector), "IF-2026-002", f.holds, { sha256: f.sha256, pages: 1 })).toThrow(/^Quality makes/);
    const copy = (by: number) => w.db.prepare("INSERT INTO inspection_files (number, about, user_id, title, holds, missing, pages, sha256, made_by, made_at) SELECT 'IF-2026-050', about, user_id, title, holds, missing, pages, sha256, ?, made_at FROM inspection_files").run(by);
    expect(() => copy(w.inspector.id)).toThrow(/Only Quality makes/);
    expect(() => w.db.prepare("INSERT INTO inspection_words (file_id, word, by_id, at) VALUES (?, 'given', ?, 'x')").run(f.id, w.rep.id)).toThrow(/Only Quality gives/);
    expect(() => keepFile(w.db, w.fresh(w.controller), "IF-2026-001", f.holds, { sha256: f.sha256, pages: 1 })).toThrow(/same moment/);
    expect(() => keepFile(w.db, w.fresh(w.controller), "IF-2026-002", f.holds, { sha256: "b".repeat(64), pages: 1 })).toThrow(/not kept/);
  });

  it("IN-04 after sign-in a link to a file leads back to it, and to nothing else", () => {
    expect(returnPath("/files/inspection/IF-2026-001")).toBe("/files/inspection/IF-2026-001");
    expect([returnPath("/files/inspection/IF-2026-1"), returnPath("/files/inspection/../../x")]).toEqual([null, null]);
  });
});
