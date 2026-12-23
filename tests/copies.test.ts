import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pdfLib from "pdf-lib";
import { extractText } from "unpdf";
import { describe, expect, it } from "vitest";
import { AegisError, verifyChain } from "../src/lib/audit.ts";
import { collectBy, copiesOfIssue, copyTasks, destroyedRows, distributionOf, eventsOf, getCopy, inView, needsReviewStamp, placesBefore, seesCopy, verdict, whyNotIssue, type CopyRow } from "../src/lib/copies.ts";
import { stampCopies } from "../src/lib/copy-stamp.ts";
import { addToPile, copyIdFromScan, PILE_MAX, pileFrom, pileOf, scanLine, scansCopies } from "../src/lib/copy-scan.ts";
import { destroyCopies, handCopy, issueCopy, issueSamePlaces, loseCopy, printOpen, receiveCopy, recordCopyPrint, recordCopyPrints, returnCopies, stampReviewed, voidCopy } from "../src/lib/copy-work.ts";
import { attachDraftFile, cancelDocument, openRevision, recordPeriodicReview, recordReview, reviewsOf, sendForReview } from "../src/lib/documents.ts";
import { runReport } from "../src/lib/reports.ts";
import { setParam } from "../src/lib/settings.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addDays, addHours } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { grantRole, revokeRole, type User } from "../src/lib/users.ts";
import { approve, auditActions, beforeSchema13, documentInReview, effectiveDocument, givePassword, lastAudit, makeWorld, PASSWORD, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo, the day the first issue takes effect. */
const T0 = "2026-12-14T08:00:00.000Z";
const day = (n: number) => addDays(TODAY, n);
const at = (n: number) => addHours(T0, 24 * n);

const give = (w: World, issueId: number, place: string, holder: User, when = T0) => issueCopy(w.db, w.controller, issueId, { department: "QA", place, holderId: holder.id }, when);
const read = (w: World, c: Pick<CopyRow, "id">) => getCopy(w.db, c.id)!;
const leaves = (w: World, u: User) => w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(u.id);
/** A copy that is printed and signed for. */
async function inUse(w: World, issueId: number, place: string, holder: User, when = T0) {
  const c = give(w, issueId, place, holder, when);
  recordCopyPrint(w.db, w.controller, c.id, "", when);
  return receiveCopy(w.db, w.fresh(holder), c.id, PASSWORD, when);
}
/** The world most tests need: one SOP in use, and passwords for the people who keep its copies. */
async function ready() {
  const w = await makeWorld();
  const { document, issue } = effectiveDocument(w);
  for (const u of [w.rep, w.dm, w.controller]) await givePassword(w, u);
  return { w, document, issue };
}
/** The next issue takes the place of the one in use on that day. */
function newIssue(w: World, code: string, on = TODAY) {
  const next = openRevision(w.db, w.controller, code, w.author.id, "Adds a step.");
  attachDraftFile(w.db, w.controller, next.id, storePdf(w, `${code} next ${Math.random()}`));
  sendForReview(w.db, w.controller, next.id, [w.reviewer.id], on);
  recordReview(w.db, w.reviewer, reviewsOf(w.db, next.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, next.id));
  return approve(w, next.id, on, addDays(on, -1), on);
}
const tasks = (w: World, u: User, today = TODAY) => copyTasks(w.db, w.fresh(u), today).map((t) => `${t.key.split(":")[0]} ${t.detail}`);

describe("PC-01 a numbered copy", () => {
  it("PC-01 each copy of the issue in use takes the next number, with its place and its person, and the audit trail has it", async () => {
    const { w, document, issue } = await ready();
    const [a, b] = [give(w, issue.id, "Quality office, shelf 2", w.rep), give(w, issue.id, "Stores", w.dm)];
    expect([a, b].map((c) => [c.copy_no, c.place, c.holder, c.stand])).toEqual([[1, "Quality office, shelf 2", "Ahmed Samir", "to_print"], [2, "Stores", "Laila Mansour", "to_print"]]);
    expect(lastAudit(w.db)).toMatchObject({ action: "Controlled copy given a number", entity_ref: document.code, at: T0, summary: "Copy 02 of QAS001 issue 01 was given to Laila Mansour, Quality Assurance, Stores." });
    voidCopy(w.db, w.controller, b.id, "Typed by mistake.", T0);
    expect(give(w, issue.id, "Stores", w.dm).copy_no).toBe(3);
  });

  it("PC-01 only Document Control gives one, and only of the issue in use", async () => {
    const { w, document, issue } = await ready();
    for (const u of [w.approver, w.reviewer, w.rep, w.inspector, w.admin]) {
      expect(() => issueCopy(w.db, u, issue.id, { department: "QA", place: "Stores", holderId: w.rep.id }, T0), u.name).toThrow(/role does not allow/);
    }
    const draft = documentInReview(w, { title: "Second procedure" });
    const coming = documentInReview(w, { title: "Third procedure" });
    approve(w, coming.issue.id, day(10), TODAY);
    for (const id of [draft.issue.id, coming.issue.id, 9999]) expect(() => give(w, id, "Stores", w.rep)).toThrow(/only of the issue in use/);
    newIssue(w, document.code);
    expect(() => give(w, issue.id, "Stores", w.rep)).toThrow(/only of the issue in use/);
    expect(whyNotIssue(w.db, null)).toMatch(/issue in use/);
    const raw = w.db.prepare("INSERT INTO pc_copies (issue_id, copy_no, department, place, holder_id, state, issued_at, issued_by) VALUES (?, 1, 'QA', 'Stores', ?, 'issued', ?, ?)");
    expect(() => raw.run(issue.id, w.rep.id, T0, w.controller.id)).toThrow(/only of the Effective issue/);
  });

  it("PC-01 one place keeps one copy of an issue, and the place, the department and the person are checked", async () => {
    const { w, issue } = await ready();
    give(w, issue.id, "Stores", w.rep);
    expect(() => give(w, issue.id, " stores ", w.dm)).toThrow(/Copy 01 of QAS001 issue 01 is already kept there.*stores 2/);
    for (const place of ["", "x", "y".repeat(61)]) expect(() => give(w, issue.id, place, w.dm)).toThrow(/where the copy is kept/);
    expect(() => give(w, issue.id, "مكتب الجودة", w.dm)).toThrow(/in English/);
    expect(() => issueCopy(w.db, w.controller, issue.id, { department: "ZZ", place: "Office", holderId: w.rep.id }, T0)).toThrow(/choose the department/);
    expect(() => issueCopy(w.db, w.controller, issue.id, { department: "QA", place: "Office", holderId: 9999 }, T0)).toThrow(/active account/);
    leaves(w, w.rep2);
    expect(() => give(w, issue.id, "Office", w.rep2)).toThrow(/active account/);
    expect(copiesOfIssue(w.db, issue.id)).toHaveLength(1);
  });

  it("PC-01 a new issue goes to every place that kept the old one, except where it was no longer needed or the person left", async () => {
    const { w, document, issue } = await ready();
    const stores = await inUse(w, issue.id, "Stores", w.rep);
    const desk = await inUse(w, issue.id, "Safety desk", w.dm);
    const office = await inUse(w, issue.id, "Office", w.dm);
    const lost = await inUse(w, issue.id, "Van", w.dm);
    const mistake = give(w, issue.id, "Nowhere", w.dm);
    voidCopy(w.db, w.controller, mistake.id, "Typed by mistake.", T0);
    loseCopy(w.db, w.controller, lost.id, TODAY, "Not in the van.", T0);
    returnCopies(w.db, w.controller, [office.id], day(1), "The office closed.", at(1));
    expect(placesBefore(w.db, issue.id)).toEqual([]);
    const next = newIssue(w, document.code, day(7));
    expect(placesBefore(w.db, next.id).map((c) => c.place)).toEqual(["Stores", "Safety desk", "Van"]);
    expect(tasks(w, w.controller, day(7))).toContain("pc-new Give the new issue to the 3 places that kept a printed copy of the old one");
    expect(() => issueSamePlaces(w.db, w.approver, next.id, at(7))).toThrow(/role does not allow/);
    leaves(w, w.rep);
    const { given, left } = issueSamePlaces(w.db, w.controller, next.id, at(7));
    expect(given.map((c) => [c.copy_no, c.place, c.holder, c.replaces_id])).toEqual([[1, "Safety desk", "Laila Mansour", desk.id], [2, "Van", "Laila Mansour", lost.id]]);
    expect(left.map((c) => c.id)).toEqual([stores.id]);
    expect(give(w, next.id, "Stores", w.dm, at(7)).replaces_id).toBe(stores.id);
    expect(() => issueSamePlaces(w.db, w.controller, next.id, at(7))).toThrow(/already has its copy/);
    expect(() => issueSamePlaces(w.db, w.approver, next.id, at(7))).toThrow(/role does not allow/);
  });

  it("PC-01 a copy that was set aside leaves the old one to the copy given next, and one copy is replaced once", async () => {
    const { w, document, issue } = await ready();
    const old = await inUse(w, issue.id, "Stores", w.dm);
    const next = newIssue(w, document.code);
    const mistake = give(w, next.id, "Stores", w.rep);
    expect(mistake.replaces_id).toBe(old.id);
    const raw = w.db.prepare("INSERT INTO pc_copies (issue_id, copy_no, department, place, holder_id, replaces_id, state, issued_at, issued_by) VALUES (?, 2, 'QA', 'Van', ?, ?, 'issued', ?, ?)");
    expect(() => raw.run(next.id, w.rep.id, old.id, T0, w.controller.id)).toThrow(/UNIQUE/);
    voidCopy(w.db, w.controller, mistake.id, "The wrong person.", T0);
    const right = give(w, next.id, "Stores", w.dm);
    expect(right).toMatchObject({ copy_no: 2, replaces_id: old.id });
    expect(copiesOfIssue(w.db, next.id).filter((c) => c.state !== "void").map((c) => c.id)).toEqual([right.id]);
    recordCopyPrint(w.db, w.controller, right.id, "", T0);
    loseCopy(w.db, w.approver, right.id, TODAY, "Not found in the store.", T0);
    expect(give(w, next.id, "Stores", w.dm).replaces_id).toBe(right.id);
  });

  it("PC-01 only the places of the issue just before are offered, not every place that ever kept a copy", async () => {
    const { w, document, issue } = await ready();
    for (const place of ["Stores", "Office"]) give(w, issue.id, place, w.rep);
    const second = newIssue(w, document.code, day(7));
    give(w, second.id, "Office", w.dm, at(7));
    const third = newIssue(w, document.code, day(14));
    expect(placesBefore(w.db, third.id).map((c) => [c.issue_no, c.place, c.holder])).toEqual([[2, "Office", "Laila Mansour"]]);
  });

  it("PC-01 the database keeps the number, the issue and the place of a copy, and deletes none", async () => {
    const { w, issue } = await ready();
    const c = give(w, issue.id, "Stores", w.rep);
    for (const set of ["id = 99", "issue_id = issue_id + 1", "issued_by = issued_by + 1", "copy_no = 7", "place = 'Office'", "department = 'HR'", "issued_at = 'x'", "replaces_id = 1"]) expect(() => w.db.prepare(`UPDATE pc_copies SET ${set} WHERE id = ?`).run(c.id), set).toThrow(/never change/);
    expect(() => w.db.prepare("DELETE FROM pc_copies").run()).toThrow(/never deleted/);
    expect(() => w.db.prepare("DELETE FROM pc_events").run()).toThrow(/never deleted/);
    expect(() => w.db.prepare("UPDATE pc_events SET note = 'x'").run()).toThrow(/never rewritten/);
    const raw = w.db.prepare("INSERT INTO pc_copies (issue_id, copy_no, department, place, holder_id, state, issued_at, issued_by) VALUES (?, ?, 'QA', 'Office', ?, 'issued', ?, ?)");
    expect(() => raw.run(issue.id, 5, w.rep.id, T0, w.controller.id)).toThrow(/next copy number/);
    expect(() => raw.run(issue.id, 2, w.rep.id, T0, w.approver.id)).toThrow(/Document Control gives/);
  });
});

describe("PC-02 the stamped paper", () => {
  it("PC-02 each print is recorded, another one needs a reason, and a copy that is signed for is not printed again", async () => {
    const { w, issue } = await ready();
    const c = give(w, issue.id, "Stores", w.rep);
    expect(tasks(w, w.controller)).toEqual(["pc-print Print 1 numbered copy"]);
    expect(() => recordCopyPrint(w.db, w.approver, c.id, "", T0)).toThrow(/role does not allow/);
    expect(recordCopyPrint(w.db, w.controller, c.id, "", T0)).toMatchObject({ prints: 1, stand: "to_sign" });
    expect(() => recordCopyPrint(w.db, w.controller, c.id, "", T0)).toThrow(/reason/i);
    expect(recordCopyPrint(w.db, w.controller, c.id, "The printer jammed.", T0).prints).toBe(2);
    expect(eventsOf(w.db, c.id).map((e) => [e.kind, e.note])).toEqual([["issued", ""], ["printed", ""], ["printed", "The printer jammed."]]);
    expect(lastAudit(w.db)).toMatchObject({ action: "Controlled copy printed", reason: "The printer jammed." });
    await receiveCopy(w.db, w.fresh(w.rep), c.id, PASSWORD, T0);
    expect(() => recordCopyPrint(w.db, w.controller, c.id, "One more.", T0)).toThrow(/signed for, so it is not printed again/);
    expect(() => w.db.prepare("UPDATE pc_copies SET prints = 3 WHERE id = ?").run(c.id)).toThrow(/only before it is received/);
  });

  it("PC-02 several copies print as one paper, or none does, and an old issue never prints", async () => {
    const { w, document, issue } = await ready();
    const list = ["Stores", "Office", "Van"].map((p) => give(w, issue.id, p, w.rep));
    recordCopyPrint(w.db, w.controller, list[2].id, "", T0);
    expect(() => recordCopyPrints(w.db, w.controller, list.map((c) => c.id), T0)).toThrow(/reason/i);
    expect(list.map((c) => read(w, c).prints)).toEqual([0, 0, 1]);
    expect(recordCopyPrints(w.db, w.controller, [list[0].id, list[1].id], T0).map((c) => c.prints)).toEqual([1, 1]);
    newIssue(w, document.code);
    expect(() => recordCopyPrint(w.db, w.controller, list[0].id, "Once more.", T0)).toThrow(/no longer given out/);
    expect(() => w.db.prepare("UPDATE pc_copies SET prints = prints + 1 WHERE id = ?").run(list[0].id)).toThrow(/while its issue is Effective/);
  });

  it("PC-02 the paper opens only for the person who recorded the print, for ten minutes, while it may be printed", async () => {
    const { w, document, issue } = await ready();
    const c = give(w, issue.id, "Stores", w.rep);
    const minutes = (n: number) => addHours(T0, n / 60);
    expect(printOpen(w.db, w.controller, c.id, T0)).toBeNull();
    recordCopyPrint(w.db, w.controller, c.id, "", T0);
    expect(printOpen(w.db, w.controller, c.id, minutes(9))?.copy.id).toBe(c.id);
    expect(printOpen(w.db, w.controller, c.id, minutes(10))).toBeNull();
    for (const u of [w.approver, w.rep, w.admin]) expect(printOpen(w.db, u, c.id, minutes(1)), u.name).toBeNull();
    grantRole(w.db, w.admin, w.reviewer.id, "document_controller", "A second controller.");
    w.db.prepare("UPDATE users SET password_hash = 'set again with an authenticator' WHERE id = ?").run(w.reviewer.id);
    expect(printOpen(w.db, w.fresh(w.reviewer), c.id, minutes(1))).toBeNull();
    // A person who is no longer Document Control does not open the paper they printed a minute ago.
    const d = give(w, issue.id, "Office", w.rep);
    recordCopyPrint(w.db, w.fresh(w.reviewer), d.id, "", T0);
    expect(printOpen(w.db, w.fresh(w.reviewer), d.id, minutes(1))?.copy.id).toBe(d.id);
    revokeRole(w.db, w.admin, w.reviewer.id, "document_controller", "One controller is enough.");
    expect(printOpen(w.db, w.fresh(w.reviewer), d.id, minutes(1))).toBeNull();
    newIssue(w, document.code);
    expect(printOpen(w.db, w.controller, c.id, minutes(1))).toBeNull();
  });

  it("PC-02 the blue stamp, the number and the person are on the front of every page, with the words of the issue still there", async () => {
    const { w, issue } = await ready();
    const doc = await pdfLib.PDFDocument.create();
    const font = await doc.embedFont(pdfLib.StandardFonts.Helvetica);
    doc.addPage([595, 842]).drawText("First page of the procedure", { x: 60, y: 700, size: 12, font });
    const turned = doc.addPage([595, 842]);
    turned.drawText("A page that lies on its side", { x: 60, y: 400, size: 12, font });
    turned.setRotation(pdfLib.degrees(90));
    doc.addPage([842, 595]);
    const copies = [give(w, issue.id, "Stores, shelf 2", w.rep), give(w, issue.id, "Office", w.dm)];
    const reviewed = { ...copies[1], last_reviewed_on: TODAY };
    const out = await stampCopies(await doc.save(), [copies[0], reviewed].map((copy, i) => ({ copy, print: i + 1, by: "Mona Adel", at: T0, link: `https://aegis.test/c/${copy.id}` })));
    const sizes = (await pdfLib.PDFDocument.load(out)).getPages().map((p) => [p.getWidth(), p.getHeight(), p.getRotation().angle]);
    expect(sizes.slice(0, 3)).toEqual([[595, 842, 0], [842, 595, 0], [842, 595, 0]]);
    const { text } = await extractText(new Uint8Array(out), { mergePages: false });
    const pages = text.map((t) => t.replace(/\s+/g, " "));
    expect(pages).toHaveLength(6);
    for (const [i, page] of pages.entries()) {
      const second = i >= 3;
      expect(page).toContain("CONTROLLED COPY");
      expect(page).toContain(`COPY No. 0${second ? 2 : 1}`);
      expect(page).toContain("QAS001 issue 01 Preparation and control of SOPs");
      expect(page).toContain(second ? "Quality Assurance, Office. Kept by Laila Mansour" : "Quality Assurance, Stores, shelf 2. Kept by Ahmed Samir");
      expect(page).toContain("Printed by Mona Adel on 14 Dec 2026, 10:00");
      expect(page).toContain(`print ${second ? 2 : 1}`);
      expect(page).toContain(`Page ${(i % 3) + 1} of 3`);
      expect(page.includes("REVIEWED on 14 Dec 2026, no change")).toBe(second);
    }
    expect([pages[0], pages[3]].every((p) => p.includes("First page of the procedure"))).toBe(true);
    expect(pages[1]).toContain("A page that lies on its side");
    const broken = stampCopies(new TextEncoder().encode("not a pdf"), [{ copy: copies[0], print: 1, by: "Mona Adel", at: T0, link: "x" }]);
    await expect(broken).rejects.toThrow(/cannot be read.*Nothing was recorded/);
  });
});

describe("PC-03 signing for a copy", () => {
  it("PC-03 the person who keeps it signs with their own password, and a wrong one is recorded", async () => {
    const { w, issue } = await ready();
    const c = give(w, issue.id, "Stores", w.rep);
    const sign = (u: User, password = PASSWORD) => receiveCopy(w.db, w.fresh(u), c.id, password, T0);
    await expect(sign(w.rep)).rejects.toThrow(/has not printed this copy yet/);
    recordCopyPrint(w.db, w.controller, c.id, "", T0);
    for (const u of [w.controller, w.dm]) await expect(sign(u)).rejects.toThrow(/Only the person who keeps the copy/);
    await expect(sign(w.rep, "not the password")).rejects.toThrow(/not right. Nothing was signed/);
    expect([read(w, c).state, lastAudit(w.db).action]).toEqual(["issued", "Signature refused"]);
    expect(tasks(w, w.rep)).toEqual(["pc-sign Sign that you have printed copy 01, issue 01"]);
    expect(tasks(w, w.controller)).toEqual(["pc-wait 1 printed copy to be signed for by Ahmed Samir"]);
    expect((await sign(w.rep)).stand).toBe("in_use");
    expect(lastAudit(w.db)).toMatchObject({ action: "Controlled copy received (signature)", summary: 'Ahmed Samir signed: "I received copy 01 of QAS001 issue 01."' });
    await expect(sign(w.rep)).rejects.toThrow(/stands as In use, so it is not signed for/);
    expect([tasks(w, w.rep), tasks(w, w.controller)]).toEqual([[], []]);
  });

  it("PC-03 a copy given to another person while its keeper signs is not signed for, and the keeper is told so plainly", async () => {
    const { w, issue } = await ready();
    const c = give(w, issue.id, "Stores", w.rep);
    recordCopyPrint(w.db, w.controller, c.id, "", T0);
    // The password is checked while Document Control passes the copy on.
    const signing = receiveCopy(w.db, w.fresh(w.rep), c.id, PASSWORD, T0);
    handCopy(w.db, w.controller, c.id, w.dm.id, "Ahmed Samir moved to the office.", T0);
    const refused = await signing.then(() => null, (e: unknown) => e);
    expect(refused).toBeInstanceOf(AegisError);
    expect((refused as Error).message).toBe("Only the person who keeps the copy signs for it. Nothing was signed.");
    expect(read(w, c)).toMatchObject({ holder: "Laila Mansour", state: "issued" });
    expect(eventsOf(w.db, c.id).map((e) => e.kind)).not.toContain("received");
    expect((await receiveCopy(w.db, w.fresh(w.dm), c.id, PASSWORD, T0)).stand).toBe("in_use");
  });

  it("PC-03 the database takes no signature but the keeper's, and none for paper that was never printed or is old", async () => {
    const { w, document, issue } = await ready();
    const [never, old] = [give(w, issue.id, "Stores", w.rep), give(w, issue.id, "Office", w.rep)];
    recordCopyPrint(w.db, w.controller, old.id, "", T0);
    const sign = w.db.prepare("INSERT INTO pc_events (copy_id, kind, on_day, at, by_id, holder_id) VALUES (?, 'received', ?, ?, ?, ?)");
    expect(() => sign.run(old.id, TODAY, T0, w.controller.id, w.rep.id)).toThrow(/Only the person who holds/);
    const state = (id: number) => () => w.db.prepare("UPDATE pc_copies SET state = 'received' WHERE id = ?").run(id);
    expect(state(never.id)).toThrow(/cannot move that way/);
    newIssue(w, document.code);
    expect(state(old.id)).toThrow(/cannot move that way/);
    await expect(receiveCopy(w.db, w.fresh(w.rep), old.id, PASSWORD, T0)).rejects.toThrow(/no longer in use. Hand the copy back/);
  });
});

describe("PC-04 a copy of an old issue", () => {
  it("PC-04 the day a new issue starts, every copy of the old one is to be collected, and its scan says so", async () => {
    const { w, document, issue } = await ready();
    const c = await inUse(w, issue.id, "Stores", w.rep);
    const never = give(w, issue.id, "Office", w.dm);
    expect(verdict(read(w, c))).toEqual({ good: true, says: "This is a copy of the issue in use." });
    newIssue(w, document.code);
    expect([read(w, c).stand, read(w, never).stand]).toEqual(["to_collect", "to_void"]);
    expect(verdict(read(w, c))).toMatchObject({ good: false, says: expect.stringContaining("old issue. Do not work from it") });
    expect(tasks(w, w.rep)).toEqual(["pc-back Hand printed copy 01, issue 01, back to Document Control. Do not work from it"]);
    for (const u of [w.dm, w.rep2, w.inspector, w.admin]) expect(tasks(w, u), u.name).toEqual([]);
    expect(tasks(w, w.approver)).toContain("pc-collect Collect 1 printed copy of the old issue from Ahmed Samir");
    expect(tasks(w, w.controller)).toContain("pc-void 1 copy was never printed. Set its number aside");
  });

  it("PC-04 it is back within the working days Quality sets, then it is late in To Do and in the report", async () => {
    const { w, document, issue } = await ready();
    const c = await inUse(w, issue.id, "Stores", w.rep);
    newIssue(w, document.code);
    expect(collectBy(w.db, read(w, c))).toBe("2026-12-21");
    for (const u of [w.rep, w.controller]) {
      const mine = (today: string) => todoFor(w.db, w.fresh(u), today).find((t) => /^pc-(back|collect)/.test(t.key))!;
      expect([mine("2026-12-21"), mine("2026-12-22")].map((t) => [t.module, t.due, t.urgent]), u.name).toEqual([["Documents", "2026-12-21", false], ["Documents", "2026-12-21", true]]);
    }
    const late = (today: string) => runReport(w.db, w.controller, "printed-copies", "", today)!.rows.map((r) => r.late);
    expect([late("2026-12-21"), late("2026-12-22")]).toEqual([[false], [true]]);
    setParam(w.db, w.approver, "P-09", "2", "Copies come back faster.");
    expect(collectBy(w.db, read(w, c))).toBe("2026-12-16");
  });

  it("PC-04 a document that is withdrawn calls its copies back too", async () => {
    const { w, document, issue } = await ready();
    const c = await inUse(w, issue.id, "Stores", w.rep);
    cancelDocument(w.db, w.approver, document.code, "R-9", "No longer needed.", TODAY);
    expect(read(w, c).stand).toBe("to_collect");
    expect(() => give(w, issue.id, "Office", w.rep)).toThrow(/only of the issue in use/);
  });
});

describe("PC-05 back and destroyed", () => {
  it("PC-05 Quality takes copies back, never their own, and destroys only what came back", async () => {
    const { w, document, issue } = await ready();
    const theirs = await inUse(w, issue.id, "Stores", w.rep);
    const own = await inUse(w, issue.id, "Quality office", w.controller);
    newIssue(w, document.code);
    const back = (u: User, ids: number[], on = day(1), note = "") => returnCopies(w.db, u, ids, on, note, at(2));
    for (const u of [w.rep, w.reviewer, w.inspector, w.admin]) expect(() => back(u, [theirs.id]), u.name).toThrow(/role does not allow/);
    expect(() => back(w.controller, [theirs.id, own.id])).toThrow(/You keep copy 02.*Another person in Quality/);
    expect(read(w, theirs).state).toBe("received");
    for (const on of [day(-1), day(3), "soon"]) expect(() => back(w.controller, [theirs.id], on)).toThrow(/Please give the day it was handed back/);
    expect(() => back(w.controller, [])).toThrow(/tick at least one/);
    expect(() => destroyCopies(w.db, w.controller, [theirs.id], day(1), "Shredded", at(2))).toThrow(/Only a copy that was handed back/);
    expect(back(w.controller, [theirs.id, theirs.id])).toBe(1);
    expect(back(w.approver, [own.id])).toBe(1);
    expect(tasks(w, w.approver)).toContain("pc-destroy Destroy 2 printed copies that came back, and record it");
    const destroy = (u: User, ids: number[], on = day(2), how = "Shredded") => destroyCopies(w.db, u, ids, on, how, at(2));
    expect(() => destroy(w.rep, [theirs.id])).toThrow(/role does not allow/);
    expect(() => destroy(w.controller, [theirs.id], day(0))).toThrow(/the day it came back/);
    expect(() => destroy(w.controller, [theirs.id], day(2), "x")).toThrow(/how they were destroyed/);
    expect(destroy(w.controller, [theirs.id, own.id])).toBe(2);
    expect([theirs, own].map((c) => read(w, c).stand)).toEqual(["destroyed", "destroyed"]);
    expect(() => back(w.approver, [own.id])).toThrow(/stands as Destroyed/);
    const line = (no: string) => ["Preparation and control of SOPs", "QAS001", "01", no, "SOP", "14 Dec 2026", "16 Dec 2026", "Shredded", "Mona Adel"];
    expect(destroyedRows(w.db, { from: "", to: "" }).map((r) => r.cells)).toEqual([line("01"), line("02")]);
    expect([destroyedRows(w.db, { from: day(3), to: "" }), destroyedRows(w.db, { from: "", to: day(1) })]).toEqual([[], []]);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("PC-05 a copy of the issue in use comes back only with a reason", async () => {
    const { w, issue } = await ready();
    const c = await inUse(w, issue.id, "Stores", w.rep);
    expect(() => returnCopies(w.db, w.approver, [c.id], TODAY, "", T0)).toThrow(/reason/i);
    returnCopies(w.db, w.approver, [c.id], TODAY, "The store closed.", T0);
    expect(lastAudit(w.db)).toMatchObject({ action: "Controlled copy handed back", reason: "The store closed." });
    expect(verdict(read(w, c)).good).toBe(false);
  });

  it("PC-05 the database refuses a copy taken back by its keeper, or destroyed by anyone outside Quality", async () => {
    const { w, issue } = await ready();
    const c = await inUse(w, issue.id, "Quality office", w.controller);
    const write = (kind: string, by: User) => () => w.db.prepare("INSERT INTO pc_events (copy_id, kind, on_day, at, by_id, holder_id, note) VALUES (?, ?, ?, ?, ?, ?, 'Some note')").run(c.id, kind, TODAY, T0, by.id, w.controller.id);
    expect(write("returned", w.controller)).toThrow(/no one takes back their own/);
    for (const kind of ["returned", "lost", "destroyed"]) expect(write(kind, w.rep), kind).toThrow(/Quality records this/);
    for (const kind of ["issued", "printed", "handed", "reviewed", "void"]) expect(write(kind, w.approver), kind).toThrow(/Quality records this/);
    for (const state of ["destroyed", "void"]) expect(() => w.db.prepare("UPDATE pc_copies SET state = ? WHERE id = ?").run(state, c.id), state).toThrow(/cannot move that way/);
  });
});

describe("PC-06 lost, or never printed", () => {
  it("PC-06 a lost copy says why, the Quality Approver is told, and it can still come back", async () => {
    const { w, issue } = await ready();
    const c = await inUse(w, issue.id, "Stores", w.rep);
    const lose = (u: User, why = "Not in the store since the move.") => loseCopy(w.db, u, c.id, day(1), why, at(1));
    for (const u of [w.rep, w.inspector]) expect(() => lose(u), u.name).toThrow(/role does not allow/);
    expect(() => lose(w.controller, "")).toThrow(/reason/i);
    expect(lose(w.controller).stand).toBe("lost");
    expect(verdict(read(w, c))).toMatchObject({ good: false, says: expect.stringContaining("reported lost") });
    const told = (u: User, today = day(1)) => tasks(w, u, today).filter((t) => t.startsWith("pc-lost"));
    expect(told(w.approver)).toEqual(["pc-lost Printed copy 01, issue 01, kept by Ahmed Samir, is lost. Not in the store since the move."]);
    expect([told(w.controller), told(w.rep), told(w.approver, day(15)).length, told(w.approver, day(16)).length]).toEqual([[], [], 1, 0]);
    expect(() => lose(w.controller)).toThrow(/not reported lost/);
    expect(() => returnCopies(w.db, w.controller, [c.id], day(1), "", at(1))).toThrow(/reason/i);
    returnCopies(w.db, w.controller, [c.id], day(1), "Found behind the shelf.", at(1));
    expect([read(w, c).stand, told(w.approver)]).toEqual(["returned", []]);
  });

  it("PC-06 only a copy that was never printed is set aside, and its number is not given again", async () => {
    const { w, issue } = await ready();
    const [a, b] = [give(w, issue.id, "Stores", w.rep), give(w, issue.id, "Office", w.rep)];
    recordCopyPrint(w.db, w.controller, b.id, "", T0);
    expect(() => voidCopy(w.db, w.controller, b.id, "Not needed.", T0)).toThrow(/never printed is set aside/);
    expect(() => voidCopy(w.db, w.approver, a.id, "Not needed.", T0)).toThrow(/role does not allow/);
    expect(() => voidCopy(w.db, w.controller, a.id, "", T0)).toThrow(/reason/i);
    expect(voidCopy(w.db, w.controller, a.id, "Not needed.", T0).stand).toBe("void");
    expect(give(w, issue.id, "Stores", w.rep)).toMatchObject({ copy_no: 3, replaces_id: null });
    expect(() => returnCopies(w.db, w.approver, [a.id], TODAY, "Some note.", T0)).toThrow(/stands as Not used/);
    expect(() => loseCopy(w.db, w.approver, give(w, issue.id, "Van", w.rep).id, TODAY, "Some note.", T0)).toThrow(/stands as To print/);
  });
});

describe("PC-07 another person keeps it", () => {
  it("PC-07 the copy passes to another person with a reason, and they sign for it again", async () => {
    const { w, document, issue } = await ready();
    const c = await inUse(w, issue.id, "Stores", w.rep);
    const hand = (u: User, to: User, why = "Ahmed moved to another team.") => handCopy(w.db, u, c.id, to.id, why, at(1));
    expect(() => hand(w.approver, w.dm)).toThrow(/role does not allow/);
    expect(() => hand(w.controller, w.rep)).toThrow(/already keeps this copy/);
    expect(() => hand(w.controller, w.dm, "")).toThrow(/reason/i);
    expect(hand(w.controller, w.dm)).toMatchObject({ holder: "Laila Mansour", stand: "to_sign", copy_no: 1 });
    expect([tasks(w, w.rep), tasks(w, w.dm)]).toEqual([[], ["pc-sign Sign that you have printed copy 01, issue 01"]]);
    expect(distributionOf(w.db, issue.id)[0].received).toBeNull();
    await receiveCopy(w.db, w.fresh(w.dm), c.id, PASSWORD, at(1));
    expect(distributionOf(w.db, issue.id)[0].received).toMatchObject({ by: "Laila Mansour", on_day: day(1) });
    expect(eventsOf(w.db, c.id).map((e) => [e.kind, e.holder])).toEqual([["issued", "Ahmed Samir"], ["printed", "Ahmed Samir"], ["received", "Ahmed Samir"], ["handed", "Laila Mansour"], ["received", "Laila Mansour"]]);
    expect(() => w.db.prepare("UPDATE pc_copies SET holder_id = ? WHERE id = ?").run(w.rep.id, c.id)).toThrow(/signed for again/);
    newIssue(w, document.code, day(1));
    expect(() => hand(w.controller, w.rep)).toThrow(/stands as To collect/);
  });

  it("PC-07 when the person who keeps a copy leaves, Document Control is asked to give it to another", async () => {
    const { w, issue } = await ready();
    await inUse(w, issue.id, "Stores", w.rep);
    recordCopyPrint(w.db, w.controller, give(w, issue.id, "Office", w.rep).id, "", T0);
    leaves(w, w.rep);
    expect(tasks(w, w.controller)).toEqual(["pc-left Ahmed Samir left and kept 2 printed copies. Give them to another person"]);
    expect(tasks(w, w.approver)).toEqual([]);
  });
});

describe("PC-08 reviewed with no change", () => {
  it("PC-08 the copies in use are stamped Reviewed, and a paper printed after the review carries it already", async () => {
    const { w, issue } = await ready();
    const c = await inUse(w, issue.id, "Stores", w.rep);
    const waiting = give(w, issue.id, "Office", w.dm);
    expect(needsReviewStamp(read(w, c))).toBe(false);
    recordPeriodicReview(w.db, w.approver, issue.id, "Still correct.", day(2));
    expect([c, waiting].map((x) => needsReviewStamp(read(w, x)))).toEqual([true, false]);
    expect(tasks(w, w.controller, day(2))).toContain("pc-stamp Reviewed with no change. Stamp 1 printed copy");
    const stamp = (u: User, on = day(3)) => stampReviewed(w.db, u, [c.id], on, at(4));
    expect(() => stamp(w.approver)).toThrow(/role does not allow/);
    for (const on of [day(1), day(5)]) expect(() => stamp(w.controller, on)).toThrow(/the day of the review/);
    expect(stamp(w.controller)).toBe(1);
    expect(read(w, c)).toMatchObject({ reviewed_on: day(2), stand: "in_use" });
    expect(() => stamp(w.controller)).toThrow(/needs no Reviewed stamp/);
    recordCopyPrint(w.db, w.controller, waiting.id, "", at(4));
    expect(needsReviewStamp(read(w, waiting))).toBe(false);
    // DC-48: at its next review it is issued again, so no paper is ever stamped Reviewed twice.
    expect(() => recordPeriodicReview(w.db, w.approver, issue.id, "Still correct.", day(9))).toThrow(/asks for a new issue/);
    expect([c, waiting].map((x) => needsReviewStamp(read(w, x)))).toEqual([false, false]);
  });
});

describe("PC-09 the register and its forms", () => {
  it("PC-09 Quality, the Inspector and System Admin see every copy, and a person only the ones they keep", async () => {
    const { w, issue } = await ready();
    const [a, b] = [give(w, issue.id, "Stores", w.rep), give(w, issue.id, "Office", w.dm)];
    const sees = (u: User) => [a, b].map((c) => seesCopy(u, c));
    for (const u of [w.controller, w.approver, w.inspector, w.admin]) expect(sees(u), u.name).toEqual([true, true]);
    expect([sees(w.rep), sees(w.dm), sees(w.rep2)]).toEqual([[true, false], [false, true], [false, false]]);
    for (const id of ["printed-copies", "copies-destroyed"]) expect([runReport(w.db, w.rep, id), runReport(w.db, w.inspector, id) === null], id).toEqual([null, false]);
  });

  it("PC-09 F02 says who got each copy, when they signed, and when the old one came back", async () => {
    const { w, document, issue } = await ready();
    const old = await inUse(w, issue.id, "Stores", w.rep);
    const next = newIssue(w, document.code, day(1));
    issueSamePlaces(w.db, w.controller, next.id, at(1));
    const [line] = distributionOf(w.db, next.id);
    expect([line.copy.copy_no, line.received, line.old?.id, line.collected]).toEqual([1, null, old.id, null]);
    recordCopyPrint(w.db, w.controller, line.copy.id, "", at(1));
    await receiveCopy(w.db, w.fresh(w.rep), line.copy.id, PASSWORD, at(1));
    returnCopies(w.db, w.controller, [old.id], day(2), "", at(2));
    expect(distributionOf(w.db, next.id)).toMatchObject([{ received: { by: "Ahmed Samir", on_day: day(1) }, collected: { by: "Mona Adel", on_day: day(2) } }]);
    voidCopy(w.db, w.controller, give(w, next.id, "Office", w.dm, at(2)).id, "Not needed.", at(2));
    expect(distributionOf(w.db, next.id)).toHaveLength(1);
  });

  it("PC-09 each copy is in one view of the register, and the report says where each stands", async () => {
    const { w, document, issue } = await ready();
    const [a, b, c] = [await inUse(w, issue.id, "Stores", w.rep), await inUse(w, issue.id, "Office", w.dm), await inUse(w, issue.id, "Van", w.dm)];
    returnCopies(w.db, w.controller, [b.id], TODAY, "The office closed.", T0);
    loseCopy(w.db, w.controller, c.id, TODAY, "Not in the van.", T0);
    const next = newIssue(w, document.code);
    const d = give(w, next.id, "Stores", w.rep);
    const views = [a, b, c, d].map((x) => (["out", "collect", "destroy", "ended"] as const).filter((v) => inView(read(w, x), v)));
    expect(views).toEqual([["collect"], ["destroy"], ["ended"], ["out"]]);
    expect(runReport(w.db, w.controller, "printed-copies", "", TODAY)!.rows.map((r) => [2, 3, 5, 8, 10].map((n) => r.cells[n]))).toEqual([
      ["02", "01", "Stores", "", "To print"], ["01", "01", "Stores", "14 Dec 2026", "To collect"], ["01", "02", "Office", "14 Dec 2026", "Handed back"], ["01", "03", "Van", "14 Dec 2026", "Lost"],
    ]);
    expect(runReport(w.db, w.controller, "printed-copies", "HR", TODAY)!.rows).toEqual([]);
  });

  it("PC-09 a refused step leaves nothing behind: no line in the history and none in the audit trail", async () => {
    const { w, issue } = await ready();
    const c = give(w, issue.id, "Stores", w.rep);
    const was = [auditActions(w.db).length, eventsOf(w.db, c.id).length];
    expect(() => returnCopies(w.db, w.approver, [c.id], TODAY, "Some note.", T0)).toThrow();
    expect(() => stampReviewed(w.db, w.controller, [c.id], TODAY, T0)).toThrow();
    expect(() => handCopy(w.db, w.controller, c.id, 9999, "Some note.", T0)).toThrow();
    expect([auditActions(w.db).length, eventsOf(w.db, c.id).length]).toEqual(was);
  });
});

describe("PC-10 scanning the papers", () => {
  it("PC-10 a scan reads the code in the blue stamp and refuses anything else, a copy AEGIS has not got, or a paper scanned twice", async () => {
    const { w, issue } = await ready();
    const c = give(w, issue.id, "Stores", w.rep);
    for (const s of [`https://aegis.example/c/${c.id}`, ` http://localhost:3200/c/${c.id}/ \n`, `/c/${c.id}`, `HTTPS://AEGIS.EXAMPLE/C/${c.id}`]) expect(copyIdFromScan(s), s).toBe(c.id);
    for (const s of ["", `${c.id}`, "https://aegis.example/c/0", `https://aegis.example/files/${c.id}`, `https://aegis.example/c/${c.id}?x=1`, `https://aegis.example/c/${c.id}/more`, `https://aegis.example/x/c/${c.id}`, "QAS001 copy 01"]) {
      expect(copyIdFromScan(s), s).toBeNull();
    }
    expect(addToPile(w.db, [], `https://aegis.example/c/${c.id}`)).toEqual([c.id]);
    expect(() => addToPile(w.db, [c.id], `https://aegis.example/c/${c.id}`)).toThrow("Copy 01, issue 01 of QAS001 is in the pile already.");
    expect(() => addToPile(w.db, [], "https://aegis.example/c/999999")).toThrow(/No printed copy in AEGIS has that code/);
    expect(() => addToPile(w.db, [], "hello")).toThrow(/not the code of a printed copy/);
    const full = Array.from({ length: PILE_MAX }, (_, i) => 100000 + i);
    expect(() => addToPile(w.db, full, `/c/${c.id}`)).toThrow(/at most 200 papers/);
    expect(pileFrom(`${c.id},${c.id},x,-1,0,5`)).toEqual([c.id, 5]);
    expect(pileFrom(undefined)).toEqual([]);
    expect(pileFrom(`${full.join(",")},7`)).toHaveLength(PILE_MAX);
  });

  it("PC-10 each paper says whether it may be recorded, by the rules of handing back and destroying, and only Quality scans", async () => {
    const { w, document, issue } = await ready();
    const old = await inUse(w, issue.id, "Stores", w.rep);
    const own = await inUse(w, issue.id, "Quality office", w.controller);
    const lost = await inUse(w, issue.id, "Lab", w.dm);
    loseCopy(w.db, w.approver, lost.id, TODAY, "Not on its shelf.", T0);
    const never = give(w, issue.id, "Archive", w.dm);
    const next = newIssue(w, document.code);
    const now = await inUse(w, next.id, "Stores", w.rep);
    const say = (c: CopyRow, mode: "back" | "destroy", u = w.controller) => {
      const l = scanLine(read(w, c), w.fresh(u), mode);
      return [l.ready, l.reason, l.says];
    };
    expect(say(old, "back")).toEqual([true, false, "A copy of an old issue. It comes back."]);
    expect(say(own, "back")).toEqual([false, false, "You keep this copy. Another person in Quality records that you handed it back."]);
    expect(say(own, "back", w.approver)).toEqual([true, false, "A copy of an old issue. It comes back."]);
    expect(say(lost, "back")).toEqual([true, true, "It was reported lost. Say where it was found."]);
    expect(say(now, "back")).toEqual([true, true, "Still the issue in use. It comes back only with a reason."]);
    expect(say(never, "back")).toEqual([false, false, "Never printed, so it is not handed back."]);
    expect(say(old, "destroy")).toEqual([false, false, "To collect. Only a copy that was handed back is destroyed: record that it is back first."]);
    for (const u of [w.rep, w.reviewer, w.inspector, w.admin]) {
      expect(scansCopies(w.fresh(u)), u.name).toBe(false);
      expect(() => pileOf(w.db, w.fresh(u), [old.id], "back"), u.name).toThrow(/role does not allow/);
    }
    for (const u of [w.controller, w.approver]) expect(scansCopies(w.fresh(u)), u.name).toBe(true);
  });

  it("PC-10 the pile is recorded at once by the rules of PC-05, or none of it, and the copies missing from it are listed", async () => {
    const { w, document, issue } = await ready();
    const a = await inUse(w, issue.id, "Stores", w.rep);
    const b = await inUse(w, issue.id, "Lab", w.dm);
    const c = give(w, issue.id, "Archive", w.reviewer);
    recordCopyPrint(w.db, w.controller, c.id, "", T0);
    const next = newIssue(w, document.code);
    const now = await inUse(w, next.id, "Stores", w.rep);
    const pile = (ids: number[], mode: "back" | "destroy") => {
      const p = pileOf(w.db, w.fresh(w.controller), ids, mode);
      return { ready: p.lines.map((l) => l.ready), out: p.out.map((x) => x.id) };
    };
    expect(pile([a.id, b.id], "back")).toEqual({ ready: [true, true], out: [c.id] });
    // A copy of the issue in use needs a reason: with none, nothing in the pile is recorded.
    expect(() => returnCopies(w.db, w.controller, [a.id, now.id], day(1), "", at(2))).toThrow(/reason/i);
    expect([a, now].map((x) => read(w, x).state)).toEqual(["received", "received"]);
    expect(returnCopies(w.db, w.controller, [a.id, b.id], day(1), "", at(2))).toBe(2);
    expect(pile([a.id, b.id], "back")).toEqual({ ready: [false, false], out: [c.id] });
    expect(scanLine(read(w, a), w.fresh(w.controller), "back").says).toBe("It is handed back already. Destroy it next.");
    expect(pile([a.id], "destroy")).toEqual({ ready: [true], out: [b.id] });
    expect(destroyCopies(w.db, w.controller, [a.id], day(2), "Shredded", at(2))).toBe(1);
    expect(pile([a.id], "destroy")).toEqual({ ready: [false], out: [b.id] });
    expect(scanLine(read(w, a), w.fresh(w.controller), "destroy").says).toBe("It is destroyed already.");
    // A copy the pile names that AEGIS has not got is left out, never guessed at.
    expect(pile([999999, b.id], "destroy")).toEqual({ ready: [true], out: [] });
    expect(verifyChain(w.db).ok).toBe(true);
  });
});

describe("printed copies in an older store", () => {
  it("PC-01 RT-02 a store of schema 12 gains printed copies and keeps every record", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema12-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema13(SCHEMA));
    old.exec("PRAGMA user_version = 12");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES ('T-01', 'Mona Adel', 'Quality', 'active', ?)").run(TODAY);
    const rows = (d: typeof old) => ["departments", "users"].map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
    const was = rows(old);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number)).toContain(13);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(rows(db)).toEqual(was);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    db.close();
  });
});
