import { afterEach, describe, expect, it } from "vitest";
import { noticeDue } from "../src/lib/audit-record.ts";
import { addHoliday, holidaysOf, removeHoliday, yearToWrite } from "../src/lib/holidays.ts";
import { sendForReview, reviewsOf, createDocument, attachDraftFile } from "../src/lib/documents.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { openDb } from "../src/lib/store/db.ts";
import { addAuthorityDays, addWorkingDays, isWorkingDay, sameWorkingDay, useHolidays, workingDaysBefore } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { beforeSchema23, lastAudit, makeWorld, shapeOf, storePdf, TODAY } from "./helpers.ts";

// The calendar is one for the whole process, as it is on the host, so each test takes its own holidays off again.
afterEach(() => useHolidays([]));

/** Coptic Christmas of 2027, a Thursday, and the Sunday after it. */
const CHRISTMAS = "2027-01-07";

describe("the official holidays (GEN-13)", () => {
  it("GEN-13 a deadline in working days skips the holidays written before it was given", async () => {
    const w = await makeWorld();
    expect(addWorkingDays("2027-01-05", 3)).toBe("2027-01-10");
    addHoliday(w.db, w.admin, { from: CHRISTMAS, to: "", name: "Coptic Christmas" }, TODAY);
    expect(isWorkingDay(CHRISTMAS)).toBe(false);
    expect(addWorkingDays("2027-01-05", 3)).toBe("2027-01-11");
    expect(sameWorkingDay(CHRISTMAS)).toBe("2027-01-10");
    expect(lastAudit(w.db)).toMatchObject({ action: "Official holiday added", actor_name: w.admin.name });
    // A review sent on 5 January is due after it too, not only the bare count.
    const { issue } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Control of SOPs", processOwner: "Quality Assurance", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01 request 2026-001" });
    attachDraftFile(w.db, w.controller, issue.id, storePdf(w, "draft"));
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], "2027-01-05");
    expect(reviewsOf(w.db, issue.id)[0].due_on).toBe(addWorkingDays("2027-01-05", 5));
    expect(reviewsOf(w.db, issue.id)[0].due_on).toBe("2027-01-13");
  });

  it("GEN-13 writing a holiday, or taking one off, never moves a deadline already given", async () => {
    const w = await makeWorld();
    const given = "2027-01-04";
    const was = addWorkingDays(given, 5);
    // Written on 5 January: what was given on the 4th, and on the 5th itself, keeps its day; what is given on the 6th skips it.
    addHoliday(w.db, w.admin, { from: CHRISTMAS, to: "", name: "Coptic Christmas" }, "2027-01-05");
    expect([addWorkingDays(given, 5), addWorkingDays("2027-01-05", 5), addWorkingDays("2027-01-06", 5)]).toEqual([was, "2027-01-12", "2027-01-14"]);
    removeHoliday(w.db, w.admin, holidaysOf(w.db, 2027)[0].id, "The Cabinet moved it.", "2027-01-06");
    expect(addWorkingDays("2027-01-06", 5)).toBe("2027-01-14");
    expect(addWorkingDays("2027-01-10", 1)).toBe("2027-01-11");
    expect(lastAudit(w.db)).toMatchObject({ action: "Official holiday taken off", reason: "The Cabinet moved it." });
  });

  it("GEN-13 AU-05 the notice of an audit counts back over the holidays known on the day it was planned", async () => {
    const w = await makeWorld();
    addHoliday(w.db, w.admin, { from: CHRISTMAS, to: "", name: "Coptic Christmas" }, TODAY);
    const audit = { type: "planned", starts_on: "2027-01-12", month: null, plan_year: null } as const;
    expect(noticeDue({ audit, opened_on: "2026-12-01" })).toBe("2026-12-29");
    expect(noticeDue({ audit, opened_on: "2026-12-20" })).toBe("2026-12-28");
    expect(workingDaysBefore("2027-01-12", 10, "2026-12-20")).toBe("2026-12-28");
  });

  it("GEN-13 a deadline at the Authority never waits for a holiday", async () => {
    const w = await makeWorld();
    addHoliday(w.db, w.admin, { from: CHRISTMAS, to: "", name: "Coptic Christmas" }, TODAY);
    expect(addAuthorityDays("2027-01-05", 3)).toBe("2027-01-10");
  });

  it("GEN-13 a holiday of several days is written once, and one of its days can be taken off", async () => {
    const w = await makeWorld();
    expect(addHoliday(w.db, w.admin, { from: "2027-03-09", to: "2027-03-12", name: "Eid al-Fitr" }, TODAY)).toBe(4);
    const last = holidaysOf(w.db, 2027).at(-1)!;
    removeHoliday(w.db, w.admin, last.id, "It ends a day earlier.", "2027-01-01");
    expect(holidaysOf(w.db, 2027).map((h) => [h.day, !!h.removed_on])).toEqual([["2027-03-09", false], ["2027-03-10", false], ["2027-03-11", false], ["2027-03-12", true]]);
    // The day may be written again, and only then.
    expect(() => addHoliday(w.db, w.admin, { from: "2027-03-10", to: "", name: "Eid al-Fitr" }, "2027-01-02")).toThrow(/already on the list as Eid al-Fitr/);
    addHoliday(w.db, w.admin, { from: "2027-03-12", to: "", name: "Eid al-Fitr" }, "2027-01-02");
  });

  it("GEN-13 a holiday is written before it comes, by a System Administrator, with its name", async () => {
    const w = await makeWorld();
    const write = (from: string, to = "", name = "Coptic Christmas") => () => addHoliday(w.db, w.admin, { from, to, name }, TODAY);
    expect(write(TODAY)).toThrow(/before it comes/);
    expect(write("2027-01-07", "2027-01-06")).toThrow(/before its first/);
    expect(write("2027-01-07", "2027-01-20")).toThrow(/10 days at most/);
    expect(write("07/01/2027")).toThrow(/Please give the day/);
    expect(write(CHRISTMAS, "", " ")).toThrow(/name/);
    for (const u of [w.controller, w.dm, w.rep, w.inspector]) expect(() => addHoliday(w.db, u, { from: CHRISTMAS, to: "", name: "Coptic Christmas" }, TODAY)).toThrow();
    write(CHRISTMAS)();
    const { id } = holidaysOf(w.db, 2027)[0];
    expect(() => removeHoliday(w.db, w.admin, id, "", TODAY)).toThrow(/reason/i);
    expect(() => removeHoliday(w.db, w.controller, id, "The Cabinet moved it.", TODAY)).toThrow();
    expect(() => removeHoliday(w.db, w.admin, id, "The Cabinet moved it.", CHRISTMAS)).toThrow(/stays on the list/);
  });

  it("GEN-13 the database itself keeps the list: nothing is changed, deleted or written late", async () => {
    const w = await makeWorld();
    addHoliday(w.db, w.admin, { from: CHRISTMAS, to: "", name: "Coptic Christmas" }, TODAY);
    expect(() => w.db.exec("DELETE FROM holidays")).toThrow(/never deleted/);
    expect(() => w.db.exec("UPDATE holidays SET day = '2027-01-08'")).toThrow(/never changed/);
    expect(() => w.db.prepare("INSERT INTO holidays (day, name, added_on, added_by, added_at) VALUES (?, 'Coptic Christmas', ?, ?, ?)").run("2026-12-01", TODAY, w.admin.id, `${TODAY}T08:00:00.000Z`)).toThrow(/CHECK/);
    expect(() => w.db.prepare("INSERT INTO holidays (day, name, added_on, added_by, added_at) VALUES (?, 'Coptic Christmas', ?, ?, ?)").run(CHRISTMAS, TODAY, w.admin.id, `${TODAY}T08:00:00.000Z`)).toThrow(/UNIQUE/);
  });

  it("GEN-13 from 1 December the list of the next year is a System Administrator's work, until it is written", async () => {
    const w = await makeWorld();
    const asked = (u = w.admin, today = TODAY) => todoFor(w.db, u, today).filter((t) => t.key.startsWith("holidays:")).map((t) => [t.title, t.due]);
    expect(asked()).toEqual([["Official holidays of 2027", "2026-12-31"]]);
    for (const u of [w.controller, w.approver, w.rep]) expect(asked(u)).toEqual([]);
    expect(yearToWrite(w.db, "2027-02-01")).toMatchObject({ year: 2027, due: "2027-01-01" });
    addHoliday(w.db, w.admin, { from: CHRISTMAS, to: "", name: "Coptic Christmas" }, TODAY);
    expect(asked()).toEqual([]);
    expect(yearToWrite(w.db, "2027-02-01")).toBeNull();
    // Asked for from 1 December, never earlier: until the year is close, the list of the next one is not announced.
    expect(yearToWrite(w.db, "2027-11-30")).toBeNull();
    expect(yearToWrite(w.db, "2027-12-01")).toMatchObject({ year: 2028 });
  });

  it("GEN-13 a store of schema 22 gets the list, empty, and is then the same as a new one", () => {
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(":memory:");
    old.exec(beforeSchema23(SCHEMA));
    for (let v = 23; v <= SCHEMA_VERSION; v += 1) old.exec(MIGRATIONS[v]);
    expect(Object.keys(MIGRATIONS).map(Number).at(-1)).toBe(SCHEMA_VERSION);
    expect(shapeOf(old)).toEqual(shapeOf(openDb(":memory:")));
    expect(old.prepare("SELECT COUNT(*) AS n FROM holidays").get()).toEqual({ n: 0 });
  });
});
