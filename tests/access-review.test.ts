import { afterEach, describe, expect, it } from "vitest";
import {
  accessReview, canSeeReview, closeAccessReview, CONFIRM_WORKING_DAYS, confirmAccess, confirmersNow, linesOf, nextReviewDue, recordChangeDone, recordReviewPrint,
  startAccessReview, visibleLines, waitingOn, whyNotClose, type AccessLine,
} from "../src/lib/access-review.ts";
import { lockedNow } from "../src/lib/seals.ts";
import { setParam } from "../src/lib/settings.ts";
import { addMonths, addWorkingDays } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { actorOf, changeLineManager, createUser, disableUser, getUser, grantRole } from "../src/lib/users.ts";
import { auditActions, givePassword, lastAudit, makeWorld, TODAY, type World } from "./helpers.ts";

afterEach(() => {
  delete process.env.AEGIS_BUILDER_HR_ID;
});

/** A second Quality Approver, so that each of the two confirms the other's access. */
function secondApprover(w: World) {
  const u = createUser(w.db, actorOf(w.admin), { hrId: "T-11", name: "Nour Hassan", jobTitle: "QA Specialist", managerHrId: null, joinedOn: "2025-01-05" }, "Account for the test suite.");
  grantRole(w.db, w.admin, u.id, "quality_approver", "Role for the test suite.");
  return getUser(w.db, u.id)!;
}

const line = (lines: AccessLine[], name: string) => lines.find((l) => l.name === name)!;
const allRight = (lines: AccessLine[]) => lines.map((l) => ({ lineId: l.id, answer: "right", change: "" }));

/** Every confirmation of a review given, each person's by whoever it waits on, with one change asked for Ahmed Samir. */
function confirmEveryone(w: World, reviewId: number, approver2: ReturnType<typeof secondApprover>, hana = false) {
  const dm = waitingOn(w.db, w.dm, reviewId);
  confirmAccess(w.db, w.dm, reviewId, dm.map((l) => (l.name === "Ahmed Samir" ? { lineId: l.id, answer: "change", change: "Remove Reviewer: he no longer reviews drafts." } : { lineId: l.id, answer: "right", change: "" })));
  confirmAccess(w.db, w.approver, reviewId, waitingOn(w.db, w.approver, reviewId).map((l) => (hana && l.name === "Hana Mostafa" ? { lineId: l.id, answer: "change", change: "Remove System Administrator: one is enough for the trial." } : { lineId: l.id, answer: "right", change: "" })));
  confirmAccess(w.db, approver2, reviewId, allRight(waitingOn(w.db, approver2, reviewId)));
}

describe("the access review", () => {
  it("AC-13 a System Administrator starts the review, which keeps every active account as it stands that day, with the line manager who confirms it", async () => {
    const w = await makeWorld();
    grantRole(w.db, w.admin, w.rep.id, "reviewer", "Reviews drafts for the sales team.");
    disableUser(w.db, actorOf(w.admin), w.inspector.id, null, "Left the company.");
    createUser(w.db, actorOf(w.admin), { hrId: "T-12", name: "Omar Fawzy", jobTitle: "Auditor", managerHrId: "T-10", joinedOn: "2025-01-05" }, "Account for the test suite.");
    expect(() => startAccessReview(w.db, w.approver, TODAY)).toThrow(/role does not allow/);
    const r = startAccessReview(w.db, w.admin, TODAY);
    expect(r).toMatchObject({ number: "AR-2026-01", started_on: TODAY, starter: "Hana Mostafa", due_on: addWorkingDays(TODAY, 10), closed_at: null });
    expect(CONFIRM_WORKING_DAYS).toBe(10);
    const lines = linesOf(w.db, r.id);
    // Every active account, and only those: the Inspector who left is not in it.
    expect(lines.map((l) => l.name).sort()).toEqual(["Ahmed Samir", "Dina Lotfy", "Hana Mostafa", "Laila Mansour", "Mona Adel", "Omar Fawzy", "Rania Fathy", "Salma Hegazy", "Tarek Selim", "Youssef Kamal"]);
    expect(line(lines, "Ahmed Samir")).toMatchObject({ job_title: "Medical Representative", roles: "Employee, Reviewer", confirmer: "Laila Mansour" });
    // With no line manager in AEGIS, Quality confirms.
    expect(line(lines, "Mona Adel")).toMatchObject({ roles: "Document Controller, Employee", confirmer_id: null });
    // Nor when their line manager has left: the Inspector's account is disabled, so Quality confirms Omar Fawzy.
    expect(line(lines, "Omar Fawzy")).toMatchObject({ confirmer_id: null });
    expect(lastAudit(w.db)).toMatchObject({ action: "Access review started", entity_ref: "AR-2026-01" });
    // What it kept stays as it was that day, whatever changes after.
    grantRole(w.db, w.admin, w.rep2.id, "reviewer", "Reviews drafts too.");
    expect(line(linesOf(w.db, r.id), "Rania Fathy").roles).toBe("Employee");
    expect(() => startAccessReview(w.db, w.admin2, TODAY)).toThrow(/AR-2026-01 is still open/);
  });

  it("AC-13 the next review falls due P-10 months after the last one started, and is in the System Administrators' To Do", async () => {
    const w = await makeWorld();
    expect(nextReviewDue(w.db, TODAY)).toBe(TODAY);
    const start = (u: typeof w.admin) => todoFor(w.db, u, TODAY).filter((i) => i.module === "Access");
    expect(start(w.admin).map((i) => [i.title, i.due])).toEqual([["The access review", TODAY]]);
    expect(start(w.approver)).toEqual([]);
    const r = startAccessReview(w.db, w.admin, TODAY);
    expect(start(w.admin).map((i) => i.detail)).toEqual([]);
    expect(start(w.dm).map((i) => [i.title, i.detail, i.due, i.href])).toEqual([["AR-2026-01 The access review", "Confirm the access of 2 people", r.due_on, `/people/access-review/${r.id}`]]);
    const approver2 = secondApprover(w);
    confirmEveryone(w, r.id, approver2);
    recordChangeDone(w.db, w.admin, line(linesOf(w.db, r.id), "Ahmed Samir").id, "Reviewer removed on his page.");
    closeAccessReview(w.db, w.approver, r.id, "Every account confirmed; one role removed.");
    expect(nextReviewDue(w.db, TODAY)).toBe(addMonths(TODAY, 6));
    expect(start(w.admin)).toEqual([]);
    setParam(w.db, w.approver, "P-10", "3", "Quarterly reviews from next year.");
    expect(nextReviewDue(w.db, TODAY)).toBe(addMonths(TODAY, 3));
    expect(() => setParam(w.db, w.approver, "P-10", "13", "Once a year and a month.")).toThrow(/from 1 to 12/);
  });

  it("AC-13 what the review kept is never changed, a review and its lines are never deleted, and only one is open at a time", async () => {
    const w = await makeWorld();
    const r = startAccessReview(w.db, w.admin, TODAY);
    const ahmed = line(linesOf(w.db, r.id), "Ahmed Samir");
    expect(() => w.db.prepare("UPDATE ar_lines SET roles = 'Quality Approver' WHERE id = ?").run(ahmed.id)).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE ar_lines SET confirmer_id = ? WHERE id = ?").run(w.approver.id, ahmed.id)).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE ar_reviews SET started_on = '2026-06-01' WHERE id = ?").run(r.id)).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM ar_lines WHERE id = ?").run(ahmed.id)).toThrow(/never deleted/);
    expect(() => w.db.prepare("DELETE FROM ar_reviews WHERE id = ?").run(r.id)).toThrow(/never deleted/);
    expect(() => w.db.prepare("INSERT INTO ar_reviews (number, started_on, started_by, started_at, due_on) VALUES ('AR-2026-02', ?, ?, ?, ?)").run(TODAY, w.admin.id, TODAY, TODAY)).toThrow(/UNIQUE/);
  });

  it("AC-14 each line manager confirms their own staff, Quality the people with no line manager in AEGIS, and nobody their own access", async () => {
    const w = await makeWorld();
    const approver2 = secondApprover(w);
    const r = startAccessReview(w.db, w.admin, TODAY);
    expect(waitingOn(w.db, w.dm, r.id).map((l) => l.name)).toEqual(["Ahmed Samir", "Rania Fathy"]);
    expect(waitingOn(w.db, w.rep, r.id)).toEqual([]);
    // Each Quality Approver confirms the others with no line manager, never themselves; a System Administrator confirms nobody.
    expect(waitingOn(w.db, w.approver, r.id).map((l) => l.name)).not.toContain("Youssef Kamal");
    expect(waitingOn(w.db, w.approver, r.id).map((l) => l.name)).toContain("Nour Hassan");
    expect(waitingOn(w.db, approver2, r.id).map((l) => l.name)).toContain("Youssef Kamal");
    expect(waitingOn(w.db, w.admin, r.id)).toEqual([]);
    expect(() => confirmAccess(w.db, w.rep, r.id, [])).toThrow(/Nobody in AR-2026-01 waits for you/);
    const dm = waitingOn(w.db, w.dm, r.id);
    // The database refuses a confirmation of a line manager's staff by anyone else, Quality included.
    expect(() => w.db.prepare("UPDATE ar_lines SET answer = 'right', answered_by = ?, answered_at = ? WHERE id = ?").run(w.approver.id, TODAY, dm[0].id)).toThrow(/Only the line manager named/);
    // Every person waiting is answered at once, and only those.
    expect(() => confirmAccess(w.db, w.dm, r.id, allRight(dm.slice(0, 1)))).toThrow(/Rania Fathy/);
    const other = line(linesOf(w.db, r.id), "Mona Adel");
    expect(() => confirmAccess(w.db, w.dm, r.id, [...allRight(dm), { lineId: other.id, answer: "right", change: "" }])).toThrow(/only the people the review gives you/);
    confirmAccess(w.db, w.dm, r.id, allRight(dm));
    expect(lastAudit(w.db)).toMatchObject({ action: "Access confirmed", entity_ref: "AR-2026-01" });
    expect(line(linesOf(w.db, r.id), "Ahmed Samir")).toMatchObject({ answer: "right", answerer: "Laila Mansour" });
    expect(waitingOn(w.db, w.dm, r.id)).toEqual([]);
    // The database refuses a confirmation by anyone but the one named, and one's own.
    const tarek = line(linesOf(w.db, r.id), "Tarek Selim");
    expect(() => w.db.prepare("UPDATE ar_lines SET answer = 'right', answered_by = ?, answered_at = ? WHERE id = ?").run(w.dm.id, TODAY, tarek.id)).toThrow(/Only the line manager named/);
    const youssef = line(linesOf(w.db, r.id), "Youssef Kamal");
    expect(() => w.db.prepare("UPDATE ar_lines SET answer = 'right', answered_by = ?, answered_at = ? WHERE id = ?").run(w.approver.id, TODAY, youssef.id)).toThrow(/CHECK/);
  });

  it("GEN-14 AC-14 the people with no line manager stand before one Quality Approver, and before the other when only that one is left", async () => {
    const w = await makeWorld();
    const approver2 = secondApprover(w);
    const r = startAccessReview(w.db, w.admin, TODAY);
    const line = (u: typeof w.approver) => todoFor(w.db, w.fresh(u), TODAY).filter((i) => i.key === `access-quality:${r.id}`).map((i) => [i.group, i.with?.name]);
    expect([line(w.approver), line(approver2), line(w.dm)]).toEqual([[["incoming", undefined]], [["outgoing", "Youssef Kamal"]], []]);
    confirmAccess(w.db, w.approver, r.id, allRight(waitingOn(w.db, w.approver, r.id)));
    // Nobody confirms their own access: Youssef Kamal's own line is the other approver's.
    expect(waitingOn(w.db, approver2, r.id).map((l) => l.name)).toEqual(["Youssef Kamal"]);
    expect([line(w.approver), line(approver2)]).toEqual([[], [["incoming", undefined]]]);
  });

  it("AC-14 a change asked says what must change, and a confirmation is never changed", async () => {
    const w = await makeWorld();
    const r = startAccessReview(w.db, w.admin, TODAY);
    const dm = waitingOn(w.db, w.dm, r.id);
    expect(() => confirmAccess(w.db, w.dm, r.id, dm.map((l) => ({ lineId: l.id, answer: "change", change: " " })))).toThrow(/what must change in the access of Ahmed Samir/);
    expect(() => confirmAccess(w.db, w.dm, r.id, dm.map((l) => ({ lineId: l.id, answer: "", change: "" })))).toThrow(/whether the access of Ahmed Samir is right/);
    confirmAccess(w.db, w.dm, r.id, dm.map((l) => ({ lineId: l.id, answer: l.name === "Ahmed Samir" ? "change" : "right", change: l.name === "Ahmed Samir" ? "Give him Reviewer for the sales SOPs." : "" })));
    const ahmed = line(linesOf(w.db, r.id), "Ahmed Samir");
    expect(ahmed).toMatchObject({ answer: "change", change_asked: "Give him Reviewer for the sales SOPs." });
    expect(() => w.db.prepare("UPDATE ar_lines SET answer = 'right', change_asked = NULL WHERE id = ?").run(ahmed.id)).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE ar_lines SET change_asked = 'Nothing.' WHERE id = ?").run(ahmed.id)).toThrow(/never changed/);
  });

  it("AC-15 a System Administrator records what was done for each change, and a Quality Approver who is not a System Administrator signs the review closed only when nothing is left", async () => {
    const w = await makeWorld();
    const approver2 = secondApprover(w);
    const r = startAccessReview(w.db, w.admin, TODAY);
    expect(() => closeAccessReview(w.db, w.approver, r.id, "All done.")).toThrow(/cannot close yet\. Laila Mansour has 2 people still to confirm/);
    expect(() => w.db.prepare("UPDATE ar_reviews SET closed_at = ?, closed_by = ?, conclusion = 'Closed by hand.' WHERE id = ?").run(TODAY, w.approver.id, r.id)).toThrow(/closes only when every person is confirmed/);
    confirmEveryone(w, r.id, approver2, true);
    expect(whyNotClose(w.db, r.id)).toEqual(["2 changes asked still wait for a System Administrator."]);
    expect(todoFor(w.db, w.admin2, TODAY).filter((i) => i.module === "Access").map((i) => i.detail)).toEqual(["Make the 2 changes asked, and record what was done"]);
    // A System Administrator never records what was done about their own access: another one does.
    const hana = line(linesOf(w.db, r.id), "Hana Mostafa");
    expect(todoFor(w.db, w.admin, TODAY).filter((i) => i.module === "Access").map((i) => i.detail)).toEqual(["Make the 1 change asked, and record what was done"]);
    expect(() => recordChangeDone(w.db, w.admin, hana.id, "Kept: the only other administrator is on leave.")).toThrow(/Another System Administrator records what was done about your own access/);
    recordChangeDone(w.db, w.admin2, hana.id, "Kept until Tarek Selim is back; asked again at the next review.");
    const ahmed = line(linesOf(w.db, r.id), "Ahmed Samir");
    expect(() => recordChangeDone(w.db, w.approver, ahmed.id, "Reviewer removed.")).toThrow(/role does not allow/);
    expect(() => recordChangeDone(w.db, w.admin, ahmed.id, "")).toThrow(/what was done/);
    expect(() => recordChangeDone(w.db, w.admin, line(linesOf(w.db, r.id), "Rania Fathy").id, "Nothing to do.")).toThrow(/No change was asked for Rania Fathy/);
    recordChangeDone(w.db, w.admin, ahmed.id, "Reviewer removed on his page, 14/12/2026.");
    expect(lastAudit(w.db)).toMatchObject({ action: "Access change recorded" });
    expect(() => w.db.prepare("UPDATE ar_lines SET done_note = 'Something else.' WHERE id = ?").run(ahmed.id)).toThrow(/never changed/);
    expect(todoFor(w.db, w.approver, TODAY).filter((i) => i.module === "Access").map((i) => i.detail)).toEqual(["Everyone is confirmed: sign it closed"]);
    expect(() => closeAccessReview(w.db, w.admin, r.id, "All done.")).toThrow("A Quality Approver who is not a System Administrator signs an access review closed.");
    expect(() => w.db.prepare("UPDATE ar_reviews SET closed_at = ?, closed_by = ?, conclusion = 'Closed by hand.' WHERE id = ?").run(TODAY, w.admin.id, r.id)).toThrow(/Only a Quality Approver/);
    closeAccessReview(w.db, w.approver, r.id, "Every account confirmed; one role removed.");
    expect(accessReview(w.db, r.id)).toMatchObject({ closer: "Youssef Kamal", conclusion: "Every account confirmed; one role removed." });
    expect(auditActions(w.db).at(-1)).toBe("Access review closed");
    // A closed review never changes, and the nightly seals cover it.
    expect(() => w.db.prepare("UPDATE ar_reviews SET conclusion = 'Rewritten.' WHERE id = ?").run(r.id)).toThrow(/closed review never changes/);
    expect(lockedNow(w.db).filter((s) => s.tbl.startsWith("ar_")).length).toBe(1 + linesOf(w.db, r.id).length);
  });

  it("AC-15 a line manager sees only their own staff in a review, the whole review is read by those who read the audit trail, and a print is recorded", async () => {
    const w = await makeWorld();
    const r = startAccessReview(w.db, w.admin, TODAY);
    expect(canSeeReview(w.db, w.rep, r.id)).toBe(false);
    expect(visibleLines(w.db, w.dm, r.id).map((l) => l.name)).toEqual(["Ahmed Samir", "Rania Fathy"]);
    expect(visibleLines(w.db, w.inspector, r.id)).toHaveLength(linesOf(w.db, r.id).length);
    expect(() => recordReviewPrint(w.db, w.rep, r.id)).toThrow(/Unknown access review/);
    recordReviewPrint(w.db, w.dm, r.id);
    expect(lastAudit(w.db)).toMatchObject({ action: "Access review printed", entity_ref: "AR-2026-01" });
  });
  it("AC-02 AC-13 a System Administrator sets the line manager of a person added by hand, with a reason, and that manager confirms them; a person in the staff list keeps Phoenix's", async () => {
    const w = await makeWorld();
    const nour = secondApprover(w);
    expect(() => changeLineManager(w.db, w.approver, nour.id, "T-07", "Laila engaged the consultant.")).toThrow(/role does not allow/);
    expect(() => changeLineManager(w.db, w.admin, nour.id, "T-07", "")).toThrow(/reason/);
    expect(() => changeLineManager(w.db, w.admin, nour.id, "T-11", "Her own manager.")).toThrow(/Nobody is their own line manager/);
    disableUser(w.db, actorOf(w.admin), w.inspector.id, null, "Left the company.");
    expect(() => changeLineManager(w.db, w.admin, nour.id, "T-10", "The auditor engaged her.")).toThrow(/active person/);
    changeLineManager(w.db, w.admin, nour.id, "T-07", "Laila engaged the consultant.");
    expect(lastAudit(w.db)).toMatchObject({ action: "Line manager changed", summary: "Laila Mansour is now the line manager of Nour Hassan.", reason: "Laila engaged the consultant." });
    expect(getUser(w.db, nour.id)!.manager_hr_id).toBe("T-07");
    // A person the Phoenix staff list reads keeps the line manager Phoenix holds.
    w.db.prepare("INSERT INTO staff_snapshot (hr_key, record) VALUES (?, ?)").run("t-08", "{}");
    expect(() => changeLineManager(w.db, w.admin, w.rep.id, "T-04", "Moved to Quality.")).toThrow(/is in the Phoenix staff list/);
    // The review gives the person to the line manager set here.
    const r = startAccessReview(w.db, w.admin, TODAY);
    expect(line(linesOf(w.db, r.id), "Nour Hassan")).toMatchObject({ confirmer: "Laila Mansour" });
    expect(waitingOn(w.db, w.dm, r.id).map((l) => l.name)).toEqual(["Ahmed Samir", "Nour Hassan", "Rania Fathy"]);
  });
  it("AC-13 before a review starts, AEGIS shows who would confirm whom, and who cannot sign yet because they have no password", async () => {
    const w = await makeWorld();
    w.db.exec("UPDATE users SET password_hash = NULL"); // as in a new company: nobody has set a password yet
    expect(confirmersNow(w.db)).toEqual([
      { name: "Laila Mansour", staff: 2, canSign: false },
      { name: "Quality", staff: 8, canSign: false },
    ]);
    // Home, which reads the same To Do, tells a System Administrator how many can sign before the review is started.
    const start = (u = w.admin) => todoFor(w.db, w.fresh(u), TODAY).find((i) => i.key.startsWith("access-start:"))?.detail;
    expect(start()).toBe("None of the 2 confirmers can sign yet. Start it once they have set a password");
    expect(start(w.rep)).toBeUndefined();
    await givePassword(w, w.dm);
    expect(start()).toBe("1 of 2 confirmers can sign today. Start it once the last one has set a password");
    await givePassword(w, w.approver);
    expect(confirmersNow(w.db)).toEqual([
      { name: "Laila Mansour", staff: 2, canSign: true },
      { name: "Quality", staff: 8, canSign: true },
    ]);
    expect(start()).toBe("Start it: each line manager then confirms their staff's access");
  });
});
