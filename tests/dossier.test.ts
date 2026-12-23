import pdfLib from "pdf-lib";
import { extractText } from "unpdf";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audit } from "../src/lib/audit.ts";
import { issueCopy, recordCopyPrint } from "../src/lib/copy-work.ts";
import { cancelDocument } from "../src/lib/documents.ts";
import { dossierOf, fileChoices, type Dossier } from "../src/lib/dossier.ts";
import { filesDir, storeFile } from "../src/lib/files.ts";
import { giveFile, filesFor, keepFile, nextFileNumber, type Kept } from "../src/lib/inspection.ts";
import { filePdf } from "../src/lib/inspection-paper.ts";
import { drawMarks } from "../src/lib/pdf-marks.ts";
import { ask, decideRequest, EVERYONE, getRequest, startRequest, startWith } from "../src/lib/sop-requests.ts";
import { tx } from "../src/lib/store/db.ts";
import { addDays, nowIso } from "../src/lib/time.ts";
import { attachExternal, confirmRead, correctEntry, onMover, trainingOf } from "../src/lib/training.ts";
import { actorOf, createUser, getUser, grantRole, revokeRole, type User } from "../src/lib/users.ts";
import { filePaper, partMark } from "../src/paper/file-paper.ts";
import { effectiveDocument, givePassword, makeWorld, PASSWORD, storePdf, stripProtection, TODAY, type World } from "./helpers.ts";

/** IN-01 and IN-02: what the file of a document or a person says is true, and what is not there is said. */
const { PDFDocument, PDFName, PDFString, StandardFonts } = pdfLib;
const clock = (day: string, time = "10:00") => vi.setSystemTime(new Date(`${day}T${time}:00.000+02:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(TODAY);
});
afterEach(() => vi.useRealTimers());

const part = (d: Dossier, key: string) => d.parts.find((p) => p.key === key)!;
const shows = (w: World, about: Parameters<typeof dossierOf>[2], u: User = w.controller) => dossierOf(w.db, w.fresh(u), about)!;
type Row = { kind?: string; title?: string; document?: number; asked?: string; status?: string; reason?: string };
/** Somebody read and signed this issue, or was asked to. Gives back the training. */
const training = (w: World, u: User, issueId: number | null, due: string, done: string | null, over: Row = {}) => Number(w.db.prepare(
  "INSERT INTO training (user_id, document_id, issue_id, kind, title, assigned_at, due_on, status, done_at, statement, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
).run(u.id, over.document ?? null, issueId, over.kind ?? "issue", over.title ?? "The document", over.asked ?? "2026-12-01T08:00:00.000Z", due, over.status ?? (done ? "done" : "open"), done, done ? "I have read and understood it." : null, over.reason ?? null).lastInsertRowid);
const lines = (d: Dossier) => part(d, "trail").rows.map((r) => r[2]);

describe("IN-01 the audit trail of a file", () => {
  it("IN-01 the signature of a reader is in the file of the document and in their own, and so is every line on its requests", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    const other = effectiveDocument(w, { title: "Storage" });
    training(w, w.rep, issue.id, TODAY, null, { document: document.id, title: `${document.code} issue 01, Cleaning of the store` });
    await givePassword(w, w.rep);
    await confirmRead(w.db, w.fresh(w.rep), trainingOf(w.db, w.rep.id).find((t) => t.issue_id === issue.id)!.id, PASSWORD);
    const r = ask(w.db, w.controller, { kind: "change", title: "", code: document.code, why: "The store has a second room.", who: [], soon: "normal", none: false, shown: [] });
    const signed = (list: string[]) => list.filter((l) => l.startsWith("Ahmed Samir signed: \"I have read and understood")).length;
    const doc = shows(w, { document: document.id });
    expect(signed(lines(doc))).toBe(1);
    expect(lines(doc).some((l) => l.includes(r.number))).toBe(true);
    expect(signed(lines(shows(w, { document: other.document.id })))).toBe(0);
    const person = shows(w, { person: w.rep.id });
    expect(signed(lines(person))).toBe(1);
    expect(part(person, "trail").says).toMatch(/^\d+ lines? of the audit trail/);
    expect(signed(lines(shows(w, { person: w.rep2.id })))).toBe(0);
  });

  it("IN-01 a line on training is of the document only when it names that very document", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    const say = (summary: string) => tx(w.db, () => audit(w.db, actorOf(w.controller), { action: "Assessment recorded", entity: "training", ref: "Ahmed Samir", summary }));
    say(`Ahmed Samir scored 80% on ${document.code} issue 01.`);
    say(`Ahmed Samir scored 81% on ${document.code}0 issue 01.`);
    say(`Ahmed Samir scored 82% on ${document.code}-F01/V01.`);
    expect(lines(shows(w, { document: document.id })).filter((l) => l.includes("scored"))).toEqual([`Ahmed Samir scored 80% on ${document.code} issue 01.`]);
  });

  it("IN-01 IN-02 the trail of a person is theirs under every name they had, and a line under a name of two people is counted and never shown", async () => {
    const w = await makeWorld();
    attachExternal(w.db, w.controller, w.rep.id, "First aid", "2026-12-01", storePdf(w, "first aid"));
    expect(lines(shows(w, { person: w.rep.id })).some((l) => l.includes("First aid"))).toBe(true);
    // The staff list gives them another name: what was written under the old one is still theirs.
    w.db.prepare("UPDATE users SET name = 'Ahmed Samir Ali' WHERE id = ?").run(w.rep.id);
    tx(w.db, () => audit(w.db, actorOf(w.admin), { action: "Name changed from the staff list", entity: "user", ref: "Ahmed Samir Ali", summary: "Ahmed Samir is now named Ahmed Samir Ali.", before: { name: "Ahmed Samir" }, after: { name: "Ahmed Samir Ali" } }));
    const after = shows(w, { person: w.rep.id });
    expect(lines(after).some((l) => l.includes("First aid"))).toBe(true);
    expect(after.missing.some((m) => m.includes("audit trail"))).toBe(false);
    // Somebody else joins with the name they had.
    const namesake = createUser(w.db, actorOf(w.admin), { hrId: "T-30", name: "Ahmed Samir", jobTitle: "Driver", joinedOn: "2026-12-01" }, "Account for the test suite.");
    attachExternal(w.db, w.controller, namesake.id, "Driving a forklift", "2026-12-02", storePdf(w, "forklift"));
    const both = [w.rep.id, namesake.id].map((id) => shows(w, { person: id }));
    for (const d of both) {
      expect(lines(d).some((l) => /First aid|forklift/.test(l))).toBe(false);
      expect(d.missing.find((m) => m.includes("under the name Ahmed Samir, which somebody else has or had too"))).toMatch(/^\d lines of the audit trail/);
    }
    expect(JSON.stringify(both[0].parts)).not.toContain("forklift");
  });

  it("IN-01 a day inside a line is written as people read it, and a joining day is not said to come from the staff list", async () => {
    const w = await makeWorld();
    attachExternal(w.db, w.controller, w.rep.id, "First aid", "2026-12-01", storePdf(w, "first aid"));
    const d = shows(w, { person: w.rep.id });
    expect(lines(d).join(" ")).toContain("First aid on 01 Dec 2026 added");
    expect(lines(d).join(" ")).not.toContain("2026-12-01");
    expect(part(d, "joined").says).toBe("05 Jan 2025");
  });
});

describe("IN-01 IN-02 who read it", () => {
  it("IN-01 each person is counted once: a yearly reading after the first is told apart, and is missing once its day passed", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    for (const u of [w.rep, w.rep2]) {
      training(w, u, issue.id, TODAY, "2026-12-12T08:00:00.000Z", { document: document.id });
      training(w, u, issue.id, "2027-07-31", null, { document: document.id, kind: "refresher", asked: "2027-07-01T08:00:00.000Z" });
    }
    clock("2027-07-10");
    const read = part(shows(w, { document: document.id }), "read");
    expect(read.says).toBe("2 of 2 people read and signed it, each with the day and the hour. Of 2 yearly readings after that, 0 are signed");
    expect(read.missing).toEqual([]);
    expect(read.rows).toHaveLength(2);
    expect(read.rows[0][2]).toContain("To read again by 31 Jul 2027.");
    clock("2027-08-02");
    expect(part(shows(w, { document: document.id }), "read").missing).toEqual(["The yearly reading of 2 people, which is overdue: Ahmed Samir, Rania Fathy"]);
  });

  it("IN-01 the first day counts whoever was asked by then and signed before it, and nobody who came later", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    training(w, w.rep, issue.id, TODAY, "2026-12-13T20:30:00.000Z");
    training(w, w.rep2, issue.id, TODAY, `${TODAY}T20:30:00.000Z`);
    training(w, w.dm, issue.id, "2027-01-30", null, { kind: "joiner", asked: "2026-12-30T08:00:00.000Z" });
    clock("2027-01-05");
    expect(part(shows(w, { document: document.id }), "in-use").says).toContain("Before its first day 1 of the 2 people asked by then had read and signed it");
  });

  it("IN-02 whoever left, or had not read it when it was withdrawn, is named, and whoever moved to another job is told apart", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    training(w, w.rep, issue.id, TODAY, "2026-12-12T08:00:00.000Z", { document: document.id });
    training(w, w.rep2, issue.id, TODAY, null, { document: document.id });
    training(w, w.dm, issue.id, TODAY, null, { document: document.id, title: "Cleaning of the store" });
    w.db.prepare("UPDATE users SET status = 'disabled', left_on = '2026-12-14' WHERE id = ?").run(w.rep2.id);
    let read = part(shows(w, { document: document.id }), "read");
    expect(read.says).toMatch(/^1 of 3 people read and signed it/);
    expect(read.missing).toEqual(["The signature of 1 person asked to read it: Laila Mansour", "The signature of 1 person who left before reading it: Rania Fathy"]);
    expect(read.rows.find((r) => r[0] === "Rania Fathy")![2]).toBe("Not read. Left on 14 Dec 2026.");
    // Laila moves to a job that does not ask for it: no signature of hers is missing, and the row says why.
    w.db.prepare("UPDATE users SET job_title = 'Trainer' WHERE id = ?").run(w.dm.id);
    onMover(w.db, w.dm.id, TODAY);
    read = part(shows(w, { document: document.id }), "read");
    expect(read.says).toBe("1 of 2 people read and signed it, each with the day and the hour. 1 person more had not read it when it was no longer asked of them");
    expect(read.missing).toEqual(["The signature of 1 person who left before reading it: Rania Fathy"]);
    expect(read.rows.find((r) => r[0] === "Laila Mansour")![2]).toBe("Not read, and no longer asked of them. They moved to Trainer.");
  });

  it("IN-02 an issue somebody never read stays in both files after a newer one replaced it", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    training(w, w.rep, issue.id, addDays(TODAY, 3), "2026-12-15T08:00:00.000Z", { document: document.id, title: "Cleaning of the store, issue 01" });
    training(w, w.rep2, issue.id, addDays(TODAY, 3), null, { document: document.id, title: "Cleaning of the store, issue 01", status: "superseded" });
    w.db.prepare("UPDATE issues SET status = 'obsolete', obsolete_on = ? WHERE id = ?").run(addDays(TODAY, 10), issue.id);
    clock(addDays(TODAY, 12));
    expect(part(shows(w, { document: document.id }), "read")).toMatchObject({ says: expect.stringMatching(/^1 of 2 people/), missing: ["The signature of 1 person who had not read it when it was withdrawn: Rania Fathy"] });
    const theirs = part(shows(w, { person: w.rep2.id }), "read");
    expect(theirs.says).toBe("0 of 0, each with the day and the hour. 1 more was taken off before they read it");
    expect(theirs.missing).toContain("Cleaning of the store, issue 01, which was due on 17 Dec 2026 and was never read. It was withdrawn on 24 Dec 2026");
    expect(theirs.rows[0][2]).toBe("Never read. It was withdrawn on 24 Dec 2026.");
  });

  it("IN-01 a correction stands beside the very record it corrects, in both files, and is counted", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    const t = training(w, w.rep, issue.id, TODAY, "2026-12-12T08:00:00.000Z", { document: document.id });
    correctEntry(w.db, w.controller, t, "He signed for a colleague and did not read it", "Found at a visit to the store.");
    const says = /Corrected on 14 Dec 2026, 10:00.*: He signed for a colleague and did not read it\. Reason: Found at a visit to the store\.$/;
    const read = part(shows(w, { document: document.id }), "read"), theirs = shows(w, { person: w.rep.id });
    expect(read.rows[0][2]).toMatch(says);
    expect(read.says).toContain("1 record of it has a correction, which stands beside it");
    expect(part(theirs, "read").rows[0][2]).toMatch(says);
    expect(part(theirs, "read").says).toContain("1 record of it has a correction, which stands beside it");
    // A correction of the correction stands beside both.
    const again = (w.db.prepare("SELECT id FROM training WHERE corrects_id = ?").get(t) as { id: number }).id;
    correctEntry(w.db, w.controller, again, "He read it the week after", "He was asked again.");
    expect(part(shows(w, { document: document.id }), "read").rows[0][2]).toContain("Found at a visit to the store. Corrected on 14 Dec 2026, 10:00 Cairo time: He read it the week after.");
  });

  it("IN-02 a form is read with its SOP, and was asked for with it: neither is a gap of its own", async () => {
    const w = await makeWorld();
    const scan = storePdf(w, "signed request");
    const r = ask(w.db, w.controller, { kind: "new", title: "Cleaning of the store", code: "", why: "Nobody writes down when it was cleaned.", who: [EVERYONE], soon: "normal", none: true, shown: [] });
    decideRequest(w.db, w.approver, r.id, { yes: true, reason: "", paper: { signedOn: TODAY, scan } });
    const s = startWith(w.db, w.controller, getRequest(w.db, r.id)!);
    const { issue } = startRequest(w.db, w.controller, r.id, { title: s.title, department: "QA", owner: s.owner, retention: s.retention, authorId: w.author.id, forms: ["Cleaning log"], line: s.line, paper: null });
    const form = w.db.prepare("SELECT d.id, i.id AS issue_id FROM documents d JOIN issues i ON i.document_id = d.id WHERE d.parent_id = ?").get(issue.document_id) as { id: number; issue_id: number };
    stripProtection(w.db, "issues");
    for (const id of [issue.id, form.issue_id]) w.db.prepare("UPDATE issues SET status = 'effective', effective_date = ?, approved_on = ?, approver_id = ?, file_sha256 = ?, scan_sha256 = ? WHERE id = ?").run(TODAY, TODAY, w.approver.id, scan, scan, id);
    const d = shows(w, { document: form.id }), home = (w.db.prepare("SELECT code FROM documents WHERE id = ?").get(issue.document_id) as { code: string }).code;
    expect(part(d, "asked")).toMatchObject({ missing: [], papers: [{ sha256: scan }], says: expect.stringContaining(`It came with ${home}. ${r.number}, asked by Mona Adel`) });
    expect(part(d, "read")).toMatchObject({ missing: [], says: `It is read with ${home} Cleaning of the store, and who read it is in the file of ${home}` });
  });
});

describe("IN-02 what is missing is said", () => {
  it("IN-02 a request decided in AEGIS carries a password, and no scan of it is asked for", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    const r = ask(w.db, w.controller, { kind: "change", title: "", code: document.code, why: "The store has a second room.", who: [], soon: "normal", none: false, shown: [] });
    const at = nowIso();
    stripProtection(w.db, "sop_requests");
    w.db.prepare("UPDATE sop_requests SET decision = 'yes', decided_by = ?, decided_at = ?, recorded_by = ?, started_at = ?, started_by = ?, issue_id = (SELECT id FROM issues WHERE document_id = ?) WHERE id = ?").run(w.approver.id, at, w.approver.id, at, w.controller.id, document.id, r.id);
    expect(part(shows(w, { document: document.id }), "asked").missing).toEqual([`The scan of the signed request ${r.number}`]);
    tx(w.db, () => audit(w.db, actorOf(w.approver), { action: "Electronic signature", entity: "request", ref: r.number, summary: "Youssef Kamal signed with their own password." }));
    expect(part(shows(w, { document: document.id }), "asked")).toMatchObject({ missing: [], says: expect.stringContaining("agreed by Youssef Kamal on 14 Dec 2026, signed in AEGIS with their own password") });
  });

  it("IN-02 a periodic review whose day passed is missing, unless it asked for a new issue", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    w.db.prepare("UPDATE issues SET next_review_date = '2027-01-10' WHERE id = ?").run(issue.id);
    expect(part(shows(w, { document: document.id }), "in-use")).toMatchObject({ missing: [], says: expect.stringContaining("It is reviewed again by 10 Jan 2027") });
    clock("2027-01-11");
    const late = part(shows(w, { document: document.id }), "in-use");
    expect(late.missing).toEqual(["Its periodic review, which was due on 10 Jan 2027"]);
    expect(late.says).not.toContain("reviewed again by");
  });

  it("IN-02 a printed copy of a withdrawn issue that nobody handed back is said first, with who keeps it", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    const copy = issueCopy(w.db, w.controller, issue.id, { department: "QA", place: "Store desk", holderId: w.rep.id });
    recordCopyPrint(w.db, w.controller, copy.id, "");
    const now = w.db.prepare("INSERT INTO issues (document_id, issue_no, status, author_id, change_summary, created_at, effective_date, approved_on, approver_id) SELECT document_id, 2, 'draft', author_id, 'A second room.', created_at, NULL, NULL, NULL FROM issues WHERE id = ?").run(issue.id);
    w.db.prepare("UPDATE issues SET status = 'obsolete', obsolete_on = ? WHERE id = ?").run(TODAY, issue.id);
    stripProtection(w.db, "issues");
    w.db.prepare("UPDATE issues SET status = 'effective', effective_date = ?, approved_on = ?, approver_id = ? WHERE id = ?").run(TODAY, TODAY, w.approver.id, Number(now.lastInsertRowid));
    const copies = part(shows(w, { document: document.id }), "copies");
    expect(copies.says).toBe("None of this issue was printed. 1 copy of an earlier issue is still out");
    expect(copies.missing).toEqual(["Copy 01 of issue 01, which was withdrawn and not handed back. Ahmed Samir keeps it"]);
    expect(copies.rows.map((r) => [r[0], r[1], r[4], r[6]])).toEqual([["01", "01", "Ahmed Samir", "To collect"]]);
  });

  it("IN-01 a cancelled document says who cancelled it, when and why", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    cancelDocument(w.db, w.approver, document.code, "QAS001-F01 request 9", "The store was closed for good.", TODAY);
    const d = shows(w, { document: document.id });
    expect(d.under).toContain("Issue 01, cancelled on 14 Dec 2026.");
    expect(part(d, "in-use").says).toContain("It was cancelled by Youssef Kamal on 14 Dec 2026. The reason: The store was closed for good.");
  });

  it("IN-04 whoever makes files makes them of everybody but themselves, the System Administrators as well", async () => {
    const w = await makeWorld();
    for (const u of [w.admin, w.controller, w.approver]) {
      expect(fileChoices(w.db, w.fresh(u)).people.map((p) => p.id)).toContain(w.rep.id);
      expect(fileChoices(w.db, w.fresh(u)).people.map((p) => p.id)).not.toContain(u.id);
      expect(dossierOf(w.db, w.fresh(u), { person: u.id })).toBeNull();
    }
    // They make the file; the record itself stays closed to them, so no link leads there.
    expect(shows(w, { person: w.rep.id }, w.admin).parts.filter((p) => p.href?.startsWith("/training/record"))).toEqual([]);
    expect(shows(w, { person: w.rep.id }).parts.some((p) => p.href?.startsWith("/training/record"))).toBe(true);
  });
});

describe("IN-03 what is on a scan", () => {
  /** A page with a line of text, and marks laid over it: a signature with its picture, one with none, a hidden one and an empty field. */
  const marked = async (marks: ("drawn" | "bare" | "hidden" | "empty" | "link")[]) => {
    const out = await PDFDocument.create(), font = await out.embedFont(StandardFonts.Helvetica);
    const page = out.addPage([400, 600]);
    page.drawText("The paper itself", { x: 40, y: 500, size: 20, font });
    const picture = (text: string) => out.context.register(out.context.stream(`BT /F1 12 Tf 2 4 Td (${text}) Tj ET`, { Type: "XObject", Subtype: "Form", BBox: [0, 0, 100, 20], Resources: { Font: { F1: font.ref } } }));
    for (const [i, kind] of marks.entries()) {
      page.node.addAnnot(out.context.register(out.context.obj({
        Type: "Annot", Subtype: kind === "link" ? "Link" : kind === "empty" ? "Widget" : "Ink", Rect: [40, 100 + i * 60, 240, 140 + i * 60], ...(kind === "hidden" ? { F: 2 } : {}), ...(kind === "empty" ? { FT: "Tx", T: PDFString.of("box") } : {}),
        ...(kind === "drawn" || kind === "hidden" ? { AP: { N: picture(kind === "drawn" ? "SIGNED BY HAND" : "NOT SHOWN") } } : {}),
      })));
    }
    return out.save();
  };
  const print = async (html: string) => {
    const out = await PDFDocument.create(), font = await out.embedFont(StandardFonts.Helvetica);
    out.addPage([595, 842]);
    for (const m of html.matchAll(/<p class="k">(Part \d+ of \d+)<\/p>/g)) out.addPage([595, 842]).drawText(m[1].toUpperCase(), { x: 50, y: 700, font, size: 12 });
    return out.save();
  };
  const madeOf = async (w: World, bytes: Uint8Array) => {
    const { document, issue } = effectiveDocument(w, { title: "Cleaning of the store" });
    stripProtection(w.db, "issues");
    w.db.prepare("UPDATE issues SET scan_sha256 = ?, file_sha256 = NULL, effective_sha256 = NULL WHERE id = ?").run(storeFile(w.db, filesDir(w.dataDir), "signed.pdf", "application/pdf", bytes), issue.id);
    return filePdf(w.db, w.dataDir, shows(w, { document: document.id }), { number: "IF-2026-001", by: "Mona Adel", at: nowIso() }, filePaper, print, partMark);
  };

  it("IN-03 a signature drawn on a tablet, a stamp and a filled box are drawn with the page; what is hidden is not", async () => {
    const w = await makeWorld();
    const made = await madeOf(w, await marked(["drawn", "hidden", "empty", "link"]));
    const { text } = await extractText(new Uint8Array(made.bytes), { mergePages: true });
    expect(text).toContain("The paper itself");
    expect(text).toContain("SIGNED BY HAND");
    expect(text).not.toContain("NOT SHOWN");
    expect(made.holds.papers[0].why).toBe("");
    expect(part(made.holds, "signed").missing).toEqual([]);
  });

  it("IN-03 a mark keeps its place and its size on the page", async () => {
    const from = await PDFDocument.load(await marked(["drawn"])), page = from.getPages()[0];
    expect(drawMarks(page)).toBe(0);
    const { Contents } = page.node.normalizedEntries();
    const last = Contents!.lookup(Contents!.size() - 1) as unknown as { getContents: () => Uint8Array };
    const { decodePDFRawStream } = pdfLib;
    // Its box of 100 by 20 stands in the 200 by 40 it was given, at 40 and 100.
    expect(new TextDecoder().decode(decodePDFRawStream(last as never).decode())).toMatch(/^q 2\.00000 0\.00000 0\.00000 2\.00000 40\.00000 100\.00000 cm \/Mark\S* Do Q\s*$/);
    expect(page.node.Resources()!.lookup(PDFName.of("XObject"))).toBeDefined();
  });

  it("IN-02 IN-03 a mark with no picture of its own, or a scan that cannot be put in, is missing from the file, and the file never says that nothing is", async () => {
    const w = await makeWorld();
    const lost = await madeOf(w, await marked(["bare"]));
    expect(part(lost.holds, "signed").missing[0]).toMatch(/^All of \S+, the signed original: 1 mark on it, such as a signature, could not be drawn here\. The paper itself opens in AEGIS$/);
    expect(lost.holds.papers[0].page).not.toBeNull();
    const w2 = await makeWorld();
    const broken = await madeOf(w2, new TextEncoder().encode("%PDF-1.4\n% not a real paper"));
    expect(part(broken.holds, "signed").missing[0]).toMatch(/^\S+, the signed original, which is not in this file: Its PDF is locked or cannot be read\. It opens in AEGIS$/);
    expect(broken.holds.missing).toContain(part(broken.holds, "signed").missing[0]);
    expect(part(broken.holds, "signed").says).toMatch(/The scan of the signed paper is kept in AEGIS$/);
    const html = filePaper(broken.holds, { number: "IF-2026-001", by: "Mona Adel", at: nowIso() }, { parts: broken.holds.parts.map(() => 1), papers: [] });
    expect(html).not.toContain("Every part below is complete");
  });
});

describe("IN-04 whom it was given to", () => {
  it("IN-04 an Inspector who comes later reads no file given before them, until it is given again", async () => {
    const w = await makeWorld();
    const f = keepFile(w.db, w.fresh(w.controller), nextFileNumber(w.db, TODAY), { ...shows(w, { person: w.rep.id }), papers: [] } as Kept, { sha256: storePdf(w, "a file"), pages: 1 });
    revokeRole(w.db, w.admin, w.inspector.id, "inspector", "The visit is over.");
    expect(() => giveFile(w.db, w.fresh(w.controller), f.number, true)).toThrow(/Nobody holds the Inspector role now/);
    grantRole(w.db, w.admin, w.inspector.id, "inspector", "The visit goes on.");
    giveFile(w.db, w.fresh(w.controller), f.number, true);
    const next = createUser(w.db, actorOf(w.admin), { hrId: "T-31", name: "Nour Hassan", jobTitle: "Auditor" }, "Account for the test suite.");
    grantRole(w.db, w.admin, next.id, "inspector", "The next visit.");
    const sees = (id: number) => filesFor(w.db, getUser(w.db, id)!).map((x) => x.number);
    expect([sees(w.inspector.id), sees(next.id)]).toEqual([[f.number], []]);
    giveFile(w.db, w.fresh(w.controller), f.number, true);
    expect([sees(w.inspector.id), sees(next.id)]).toEqual([[f.number], [f.number]]);
    expect(() => giveFile(w.db, w.fresh(w.controller), f.number, true)).toThrow(/has it already/);
    expect(() => w.db.prepare("INSERT INTO inspection_words (file_id, word, by_id, at) VALUES (?, 'given', ?, 'x')").run(f.id, w.controller.id)).toThrow(/CHECK/);
  });
});

it("IN-03 the store never writes one file, or one word on it, over another", async () => {
  const w = await makeWorld();
  const f = keepFile(w.db, w.fresh(w.controller), nextFileNumber(w.db, TODAY), { ...shows(w, { person: w.rep.id }), papers: [] } as Kept, { sha256: storePdf(w, "a file"), pages: 1 });
  giveFile(w.db, w.fresh(w.controller), f.number, true);
  const over = (id: string) => w.db.prepare(`INSERT OR REPLACE INTO inspection_files (id, number, about, user_id, title, holds, missing, pages, sha256, made_by, made_at) SELECT ${id}, number, about, user_id, title, holds, 0, pages, sha256, made_by, made_at FROM inspection_files`).run();
  expect(() => over("id")).toThrow(/never written over/);
  expect(() => over("id + 7")).toThrow(/never written over/);
  expect(() => w.db.prepare("INSERT OR REPLACE INTO inspection_words (id, file_id, word, to_ids, by_id, at) SELECT id, file_id, word, '[1]', by_id, at FROM inspection_words").run()).toThrow(/never written over/);
});
