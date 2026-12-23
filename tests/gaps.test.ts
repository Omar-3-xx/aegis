import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchAudit } from "../src/lib/audit.ts";
import { cancelDocument } from "../src/lib/documents.ts";
import { GAP_ORDER, gapsOf, intendedGaps, lastLook, lookForGaps, mendsGap, missingNow, openGaps, readsGaps, sayOfGap, type GapKind } from "../src/lib/gaps.ts";
import { homeFor } from "../src/lib/home.ts";
import { chooseWho, EVERYONE, prepareMorning } from "../src/lib/messages.ts";
import { nightSteps } from "../src/lib/night.ts";
import { passing } from "../src/lib/not-mine.ts";
import { addDays, cairoDay } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { grantRole, type User } from "../src/lib/users.ts";
import { approve, documentInReview, effectiveDocument, makeWorld, NOBODYS_JOB, TODAY, wrongHands, type World } from "./helpers.ts";

const clock = (day: string, time = "10:00") => vi.setSystemTime(new Date(`${day}T${time}:00.000+02:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(TODAY);
});
afterEach(() => vi.useRealTimers());

/** TODAY is a Monday; the Sunday after it. */
const SUNDAY = "2026-12-20";
const said = (w: World, kind: GapKind) => missingNow(w.db).filter((g) => g.kind === kind).map((g) => g.says);
const gaps = (w: World, u: User) => todoFor(w.db, w.fresh(u), cairoDay()).filter((i) => i.key.startsWith("gaps:"));

describe("GP-01 what is looked for", () => {
  it("GP-01 a document in use that no job title is given, and a job title that is asked to read nothing", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    const form = documentInReview(w, { type: "Form", parentCode: document.code, title: "Cleaning log" });
    approve(w, form.issue.id);
    // The archivist is a title nobody holds, and the document is given to it.
    expect(said(w, "sops")).toEqual([]);
    w.db.prepare("DELETE FROM matrix").run();
    // A form is read with its SOP: only the SOP is asked about.
    expect(said(w, "sops")).toEqual([`${document.code} Cleaning of the store`]);
    expect(said(w, "titles")).toContain("Medical Representative");
    expect(said(w, "titles")).not.toContain(NOBODYS_JOB);
    addToMatrix(w.db, w.controller, "Medical Representative", document.id, "They clean the store.", TODAY);
    expect(said(w, "sops")).toEqual([]);
    expect(said(w, "titles")).not.toContain("Medical Representative");
  });

  it("GP-01 whoever holds a role and cannot sign in, once whatever they hold, and never an employee or the Inspector", async () => {
    const w = await makeWorld();
    w.db.prepare("UPDATE users SET password_hash = NULL WHERE id IN (?, ?)").run(w.reviewer.id, w.controller.id);
    grantRole(w.db, w.admin, w.controller.id, "reviewer", "They review as well.");
    const all = missingNow(w.db).filter((g) => g.kind === "passwords");
    expect(all.find((g) => g.ref === String(w.reviewer.id))!.says).toBe("Salma Hegazy, Reviewer");
    expect(all.filter((g) => g.ref === String(w.controller.id)).map((g) => g.says)).toEqual(["Mona Adel, Document Controller, Reviewer"]);
    expect(all.some((g) => g.says.includes("Ahmed Samir") || g.says.includes("Sherif Nabil"))).toBe(false);
  });

  it("GP-01 a role one person holds, and one nobody holds; the QPPV has the deputy", async () => {
    const w = await makeWorld();
    expect(said(w, "roles")).toEqual(["QPPV: nobody", "Deputy QPPV: nobody", "Document Controller: only Mona Adel", "Quality Approver: only Youssef Kamal"]);
    grantRole(w.db, w.admin, w.reviewer.id, "qppv", "They are the QPPV.");
    grantRole(w.db, w.admin, w.dm.id, "document_controller", "They stand in.");
    expect(said(w, "roles")).toEqual(["Deputy QPPV: nobody", "Quality Approver: only Youssef Kamal"]);
  });

  it("GP-01 a form in use whose SOP is not", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    const form = documentInReview(w, { type: "Form", parentCode: document.code, title: "Cleaning log" });
    approve(w, form.issue.id);
    expect(said(w, "forms")).toEqual([]);
    // Its SOP is cancelled, and it stays in use for another one (DC-49).
    const home = effectiveDocument(w, { title: "Storage" });
    cancelDocument(w.db, w.approver, document.code, "QAS001-F01 request 9", "It is part of another SOP now.", TODAY, { [form.document.code]: home.document.code });
    expect(said(w, "forms")).toEqual([]);
    w.db.prepare("UPDATE issues SET status = 'obsolete', obsolete_on = ? WHERE document_id = ?").run(TODAY, home.document.id);
    expect(said(w, "forms")).toEqual([`${form.document.code} Cleaning log. ${home.document.code} is not in use`]);
  });
});

describe("GP-01 GP-02 when, and with whom", () => {
  it("GP-01 it looks on Sunday, or when seven days passed without a look, and never twice in one day", async () => {
    const w = await makeWorld();
    expect(lastLook(w.db)).toBeNull();
    // The first night looks, whatever its day is.
    expect(lookForGaps(w.db)).toMatchObject({ looked: true, mended: 0 });
    const first = openGaps(w.db).length;
    expect(first).toBeGreaterThan(5);
    expect(lookForGaps(w.db)).toMatchObject({ looked: false, found: 0 });
    clock(addDays(TODAY, 2));
    expect(lookForGaps(w.db).looked).toBe(false);
    clock(SUNDAY);
    const night = nightSteps(w.db, w.dataDir, SUNDAY).find((s) => s.name === "What is missing")!;
    expect(await night.work()).toBe("0 mended, 0 found");
    expect(lastLook(w.db)).toBe(SUNDAY);
    expect(lookForGaps(w.db).looked).toBe(false);
    clock(addDays(SUNDAY, 6));
    expect(lookForGaps(w.db).looked).toBe(false);
    // The night of that Sunday did not run: the next one looks.
    clock(addDays(SUNDAY, 8));
    expect(lookForGaps(w.db).looked).toBe(true);
    expect(openGaps(w.db)).toHaveLength(first);
  });

  it("GP-02 what is mended leaves the list at once, and the next night writes its day; what comes back later is found again", async () => {
    const w = await makeWorld();
    lookForGaps(w.db);
    const alone = () => openGaps(w.db).some((g) => g.kind === "roles" && g.ref === "document_controller");
    expect(alone()).toBe(true);
    grantRole(w.db, w.admin, w.dm.id, "document_controller", "They stand in.");
    expect(alone()).toBe(false);
    clock(addDays(TODAY, 1));
    expect(lookForGaps(w.db)).toMatchObject({ looked: false, mended: 1 });
    expect(gapsOf(w.db, "mended")).toMatchObject([{ kind: "roles", ref: "document_controller", says: "Document Controller: only Mona Adel" }]);
    expect(cairoDay(gapsOf(w.db, "mended")[0].mended_at!)).toBe(addDays(TODAY, 1));
    expect(searchAudit(w.db, { action: "What was missing is mended" })[0].summary).toContain("Document Controller: only Mona Adel");
    w.db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = 'document_controller'").run(w.dm.id);
    clock(SUNDAY);
    expect(lookForGaps(w.db).found).toBe(1);
    expect(alone()).toBe(true);
    for (const sql of ["UPDATE gaps_found SET says = 'x'", "DELETE FROM gaps_found", "UPDATE gaps_found SET mended_at = '2030-01-01T00:00:00.000Z' WHERE mended_at IS NOT NULL"]) expect(() => w.db.exec(sql)).toThrow(/never/);
  });

  it("GP-01 each kind is one line, with one person who can mend it, and no message is sent about it", async () => {
    const w = await makeWorld();
    lookForGaps(w.db);
    const titles = openGaps(w.db).filter((g) => g.kind === "titles").length;
    const mine = gaps(w, w.controller);
    expect(mine.find((i) => i.key === "gaps:titles")).toMatchObject({ title: "Job titles with no training", detail: `${titles} job titles have no training. Whoever holds one is asked to read nothing`, href: "/gaps#titles", due: null });
    expect(new Set(mine.map((i) => i.key)).size).toBe(mine.length);
    // Passwords and roles are the administrators' to mend, and one of the two has the line.
    const roles = [w.admin, w.admin2].map((u) => gaps(w, u).find((i) => i.key === "gaps:roles")!.group);
    expect(roles.sort()).toEqual(["incoming", "outgoing"]);
    expect([w.rep, w.inspector, w.dm, w.reviewer].flatMap((u) => gaps(w, u))).toEqual([]);
    expect(wrongHands(w.db, TODAY)).toEqual([]);
    expect(homeFor(w.db, w.fresh(w.admin)).now.find((t) => t.key === "gaps:roles")?.verb).toBe("See them");
    expect(passing(w.db, w.fresh(w.admin), "gaps:roles")?.people.map((u) => u.name)).toEqual(["Tarek Selim"]);
    chooseWho(w.db, w.fresh(w.admin), [EVERYONE]);
    await prepareMorning(w.db);
    const told = w.db.prepare("SELECT COUNT(*) AS n FROM message_steps WHERE item LIKE 'gaps:%'").get() as { n: number };
    expect(told.n).toBe(0);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE user_id = ?").get(w.admin2.id)).toEqual({ n: 0 });
  });
});

describe("GP-03 it is intended", () => {
  it("GP-03 whoever can mend it says so with a reason, it never comes back, and it can be looked for again", async () => {
    const w = await makeWorld();
    lookForGaps(w.db);
    const g = openGaps(w.db).find((x) => x.ref === "document_controller")!;
    expect(() => sayOfGap(w.db, w.controller, g.id, true, "One person is enough.")).toThrow(/can mend it/);
    expect(() => sayOfGap(w.db, w.admin, g.id, true, "ok")).toThrow(/why it is intended/);
    sayOfGap(w.db, w.admin, g.id, true, "One person is enough for now.");
    expect(openGaps(w.db).some((x) => x.ref === "document_controller")).toBe(false);
    expect(gapsOf(w.db, "open").find((x) => x.id === g.id)!.intended).toMatchObject({ by: "Hana Mostafa", reason: "One person is enough for now." });
    expect(() => sayOfGap(w.db, w.admin, g.id, true, "Said twice.")).toThrow(/already/);
    // Mended, and missing again: the word on it still holds.
    grantRole(w.db, w.admin, w.dm.id, "document_controller", "They stand in.");
    clock(addDays(TODAY, 1));
    lookForGaps(w.db);
    w.db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = 'document_controller'").run(w.dm.id);
    clock(SUNDAY);
    expect(lookForGaps(w.db).found).toBe(1);
    expect(openGaps(w.db).some((x) => x.ref === "document_controller")).toBe(false);
    const again = gapsOf(w.db, "open").find((x) => x.ref === "document_controller")!;
    sayOfGap(w.db, w.admin, again.id, false, "Somebody is hired for it.");
    expect(openGaps(w.db).some((x) => x.ref === "document_controller")).toBe(true);
    expect(() => sayOfGap(w.db, w.admin, again.id, false, "Said twice.")).toThrow(/Nobody says/);
    expect(() => w.db.exec("UPDATE gap_words SET reason = 'Something else'")).toThrow(/never changed/);
    expect(() => w.db.prepare("INSERT INTO gap_words (gap_id, word, reason, by_id, at) VALUES (?, 'intended', 'Because of it', ?, 'x')").run(g.id, w.rep.id)).toThrow(/Only Quality/);
  });

  it("GP-01 GP-03 a role nobody holds is another gap than one with nobody to stand in: no word on the second hides it, and it is found the same night", async () => {
    const w = await makeWorld();
    lookForGaps(w.db);
    const g = openGaps(w.db).find((x) => x.ref === "quality_approver")!;
    sayOfGap(w.db, w.admin, g.id, true, "One person is enough while AEGIS is on trial.");
    expect(intendedGaps(w.db).map((x) => x.says)).toEqual(["Quality Approver: only Youssef Kamal"]);
    w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(w.approver.id);
    // A Tuesday night, which does not look for the rest.
    clock(addDays(TODAY, 1), "00:30");
    // Their job title has nobody any more, so that line is mended.
    expect(lookForGaps(w.db)).toEqual({ looked: false, found: 1, mended: 1 });
    expect(openGaps(w.db).map((x) => x.says)).toContain("Quality Approver: nobody");
    expect(searchAudit(w.db, { action: "A role nobody holds was found" })[0].summary).toContain("Quality Approver: nobody");
    // What was said of the one person who held it is no longer so, and is not shown as if it were.
    expect(intendedGaps(w.db)).toEqual([]);
    expect(lookForGaps(w.db)).toEqual({ looked: false, found: 0, mended: 0 });
    // They are back: the first gap stands as before, with its word, and the other is mended.
    w.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(w.approver.id);
    clock(addDays(TODAY, 2), "00:30");
    expect(lookForGaps(w.db)).toEqual({ looked: false, found: 0, mended: 1 });
    expect(intendedGaps(w.db).map((x) => x.id)).toEqual([g.id]);
  });

  it("GP-01 a job title whose only document was cancelled is asked to read nothing", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    addToMatrix(w.db, w.controller, "Medical Representative", document.id, "They clean the store.", TODAY);
    expect(said(w, "titles")).not.toContain("Medical Representative");
    cancelDocument(w.db, w.approver, document.code, "QAS001-F01 request 9", "The store was closed for good.", TODAY);
    expect(said(w, "titles")).toContain("Medical Representative");
  });

  it("GP-02 the store never writes one gap, or one word on it, over another", async () => {
    const w = await makeWorld();
    lookForGaps(w.db);
    const g = openGaps(w.db).find((x) => x.ref === "quality_approver")!;
    sayOfGap(w.db, w.admin, g.id, true, "One person is enough while AEGIS is on trial.");
    expect(() => w.db.prepare("INSERT OR REPLACE INTO gaps_found (id, kind, ref, says, found_at) SELECT id, kind, ref, 'Nothing', found_at FROM gaps_found WHERE id = ?").run(g.id)).toThrow(/never written over/);
    expect(() => w.db.prepare("INSERT OR REPLACE INTO gaps_found (kind, ref, says, found_at) SELECT kind, ref, 'Nothing', found_at FROM gaps_found WHERE id = ?").run(g.id)).toThrow(/never written over/);
    expect(() => w.db.prepare("INSERT OR REPLACE INTO gap_words (id, gap_id, word, reason, by_id, at) SELECT id, gap_id, word, 'Another reason', by_id, at FROM gap_words").run()).toThrow(/never written over/);
  });

  it("GP-01 each kind is mended by the right that mends it, and Quality alone reads the page", async () => {
    const w = await makeWorld();
    const may = (u: User) => GAP_ORDER.filter((k) => mendsGap(w.fresh(u), k));
    expect(may(w.controller)).toEqual(["sops", "titles", "forms"]);
    expect(may(w.approver)).toEqual(["sops", "titles"]);
    expect(may(w.admin)).toEqual(["sops", "titles", "passwords", "roles", "forms"]);
    expect(may(w.inspector)).toEqual([]);
    expect([w.controller, w.approver, w.admin, w.inspector, w.rep].map((u) => readsGaps(w.fresh(u)))).toEqual([true, true, true, false, false]);
  });
});
