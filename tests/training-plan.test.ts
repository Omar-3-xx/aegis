import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/lib/store/db.ts";
import { SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addToMatrix, confirmRead, overdue, trainingOf } from "../src/lib/training.ts";
import { trainingCompliance } from "../src/lib/training-compliance.ts";
import {
  addPlanItem, approvePlan, cancelPlanItem, closePlan, createPlan, getPlan, itemAttendance, planItems, recordHeld, ROUTINE_ITEMS, updatePlanItem,
  type ItemInput,
} from "../src/lib/training-plan.ts";
import { auditActions, beforeSchema5, effectiveDocument, givePassword, makeWorld, PASSWORD, TODAY, type World } from "./helpers.ts";

const YEAR = 2026;

function item(topic: string, over: Partial<ItemInput> = {}): ItemInput {
  return { topic, target: "", trainer: "Dr. Noureldin Mostafa", method: 3, plannedMonth: "2026-11", plannedOn: "", ...over };
}

/** Sales and Quality departments, so a plan can be scoped and a group counted. */
function departments(w: World) {
  for (const u of [w.dm, w.rep, w.rep2]) w.db.prepare("UPDATE users SET department = 'Sales' WHERE id = ?").run(u.id);
  for (const u of [w.controller, w.approver, w.reviewer, w.author]) w.db.prepare("UPDATE users SET department = 'Quality' WHERE id = ?").run(u.id);
}

/** A company-wide 2026 plan with its four routine items filled in, ready to approve. */
function readyPlan(w: World) {
  departments(w);
  const plan = createPlan(w.db, w.controller, YEAR, "", TODAY);
  for (const it of planItems(w.db, plan.id)) updatePlanItem(w.db, w.controller, it.id, item(it.topic), "", TODAY);
  return plan;
}

describe("annual training plan", () => {
  it("TR-12 Quality prepares a year's plan with the four routine items of QAS002, once per year and scope", async () => {
    const w = await makeWorld();
    departments(w);
    expect(() => createPlan(w.db, w.rep, YEAR, "", TODAY)).toThrow(/role does not allow/);
    const plan = createPlan(w.db, w.controller, YEAR, "", TODAY);
    expect(plan).toMatchObject({ year: YEAR, scope: "", status: "draft", revision: 0 });
    expect(planItems(w.db, plan.id).map((i) => [i.no, i.topic])).toEqual(ROUTINE_ITEMS.map((t, n) => [n + 1, t]));
    expect(() => createPlan(w.db, w.controller, YEAR, "", TODAY)).toThrow(/already a 2026 plan for company-wide/);
    expect(createPlan(w.db, w.controller, YEAR, "Sales", TODAY)).toMatchObject({ scope: "Sales" });
    expect(() => createPlan(w.db, w.controller, YEAR, "Warehouse", TODAY)).toThrow(/No active person is in that department/);
    expect(() => createPlan(w.db, w.controller, 2030, "", TODAY)).toThrow(/last year, this year or next year/);
    expect(() => addPlanItem(w.db, w.controller, plan.id, item("Soft skills", { plannedMonth: "2027-01" }), "", TODAY)).toThrow(/a month of 2026/);
    expect(addPlanItem(w.db, w.controller, plan.id, item("Soft skills", { target: "Medical Representative" }), "", TODAY)).toMatchObject({ no: 5 });
    expect(auditActions(w.db).filter((a) => a === "Training plan prepared")).toHaveLength(2);
  });

  it("TR-12 an approver who did not prepare the plan signs it with their password, and each item is assigned to the people it covers", async () => {
    const w = await makeWorld();
    departments(w);
    const plan = createPlan(w.db, w.controller, YEAR, "", TODAY);
    await givePassword(w, w.approver);
    await expect(approvePlan(w.db, w.approver, plan.id, PASSWORD)).rejects.toThrow(/trainer, method and planned month of item 01, 02, 03, 04/);
    for (const it of planItems(w.db, plan.id)) updatePlanItem(w.db, w.controller, it.id, item(it.topic), "", TODAY);
    addPlanItem(w.db, w.controller, plan.id, item("Detailing skills", { target: "Medical Representative", plannedOn: "2026-11-18" }), "", TODAY);
    await expect(approvePlan(w.db, w.controller, plan.id, PASSWORD)).rejects.toThrow(/role does not allow/);
    await expect(approvePlan(w.db, w.approver, plan.id, "wrong password")).rejects.toThrow(/Nothing was signed/);
    expect(getPlan(w.db, plan.id)!.status).toBe("draft");
    // The schema refuses an approval by the person who prepared the plan, whatever the screen does.
    expect(() => w.db.prepare("UPDATE training_plans SET status = 'approved', approved_by = prepared_by WHERE id = ?").run(plan.id)).toThrow(/did not prepare it/);

    const { plan: approved, assigned } = await approvePlan(w.db, w.approver, plan.id, PASSWORD);
    expect(approved).toMatchObject({ status: "approved", approved_by: w.approver.id, approval_statement: "I approve the Annual Training Plan 2026, company-wide, revision 0." });
    const people = (w.db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").get() as { n: number }).n;
    expect(assigned).toBe(people * 4 + 2); // four items for everyone, the fifth for the two reps
    const rep = trainingOf(w.db, w.rep.id).filter((t) => t.kind === "plan");
    expect(rep.map((t) => [t.title, t.due_on])).toEqual([
      ["2026 plan, item 05: Detailing skills", "2026-11-18"],
      ["2026 plan, item 01: GMP and GVP refresher", "2026-11-30"],
      ["2026 plan, item 02: Data integrity · ALCOA+", "2026-11-30"],
      ["2026 plan, item 03: Good documentation practices", "2026-11-30"],
      ["2026 plan, item 04: Safety", "2026-11-30"],
    ]);
    expect(trainingOf(w.db, w.dm.id).some((t) => t.title.includes("Detailing"))).toBe(false);
    expect(auditActions(w.db)).toContain("Training plan approved (signature)");
    expect(auditActions(w.db)).toContain("Signature refused");
  });

  it("TR-12 a department plan covers only that department", async () => {
    const w = await makeWorld();
    departments(w);
    const plan = createPlan(w.db, w.controller, YEAR, "Sales", TODAY);
    for (const it of planItems(w.db, plan.id)) updatePlanItem(w.db, w.controller, it.id, item(it.topic), "", TODAY);
    await givePassword(w, w.approver);
    const { assigned } = await approvePlan(w.db, w.approver, plan.id, PASSWORD);
    expect(assigned).toBe(3 * 4);
    expect(trainingOf(w.db, w.controller.id)).toEqual([]);
  });

  it("TR-12 a held session closes each attendee's assignment; anyone absent stays open and turns overdue", async () => {
    const w = await makeWorld();
    const plan = readyPlan(w);
    await givePassword(w, w.approver);
    await approvePlan(w.db, w.approver, plan.id, PASSWORD);
    const gmp = planItems(w.db, plan.id)[0];
    const extra = w.db.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES ('T-99', 'Nadia Fouad', 'Trainee', 'active', 'x')").run();
    const input = { heldOn: "2026-11-20", attendeeIds: [w.rep.id, w.dm.id, Number(extra.lastInsertRowid)], fileHash: null, note: "Attendance sheet QAS002-F03 kept by Quality." };
    expect(() => recordHeld(w.db, w.controller, gmp.id, { ...input, heldOn: "2026-12-20" }, TODAY)).toThrow(/once it has been held/);
    expect(() => recordHeld(w.db, w.controller, gmp.id, { ...input, attendeeIds: [] }, TODAY)).toThrow(/tick who attended/);
    const result = recordHeld(w.db, w.controller, gmp.id, input, TODAY);
    const people = (w.db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").get() as { n: number }).n;
    expect(result).toEqual({ attended: 3, absent: people - 3 });

    const rep = trainingOf(w.db, w.rep.id).find((t) => t.plan_item_id === gmp.id)!;
    expect(rep).toMatchObject({ status: "done", done_at: "2026-11-19T22:00:00.000Z", statement: 'Attended "GMP and GVP refresher" on 2026-11-20, trainer Dr. Noureldin Mostafa (classroom).' });
    expect(itemAttendance(w.db, gmp.id).find((a) => a.name === "Nadia Fouad")).toMatchObject({ status: "done" }); // attended without being assigned
    const rep2 = trainingOf(w.db, w.rep2.id).find((t) => t.plan_item_id === gmp.id)!;
    expect(rep2.status).toBe("open");
    expect(overdue(w.db, TODAY).some((o) => o.id === rep2.id)).toBe(true);

    expect(() => recordHeld(w.db, w.controller, gmp.id, input, TODAY)).toThrow(/already recorded as held/);
    expect(() => w.db.prepare("UPDATE plan_items SET held_on = '2026-11-21' WHERE id = ?").run(gmp.id)).toThrow(/closed and cannot be changed/);
    expect(() => w.db.prepare("DELETE FROM plan_items WHERE id = ?").run(gmp.id)).toThrow(/never deleted/);
    expect(auditActions(w.db)).toContain("Training session recorded");
  });

  it("TR-12 a change after approval has a reason and raises the revision; the approved topic and target stay", async () => {
    const w = await makeWorld();
    const plan = readyPlan(w);
    await givePassword(w, w.approver);
    await approvePlan(w.db, w.approver, plan.id, PASSWORD);
    const [gmp, , , safety] = planItems(w.db, plan.id);
    expect(() => updatePlanItem(w.db, w.controller, gmp.id, item(gmp.topic, { plannedMonth: "2026-12" }), "", TODAY)).toThrow(/reason/);
    expect(() => updatePlanItem(w.db, w.controller, gmp.id, item("GMP basics"), "Renamed.", TODAY)).toThrow(/stay as approved/);
    updatePlanItem(w.db, w.controller, gmp.id, item(gmp.topic, { plannedMonth: "2026-12" }), "Trainer travelling in November.", TODAY);
    expect(getPlan(w.db, plan.id)).toMatchObject({ revision: 1, revised_on: TODAY });
    expect(trainingOf(w.db, w.rep.id).find((t) => t.plan_item_id === gmp.id)!.due_on).toBe("2026-12-31");

    cancelPlanItem(w.db, w.controller, safety.id, "Covered by the landlord's fire drill.", TODAY);
    expect(getPlan(w.db, plan.id)!.revision).toBe(2);
    expect(trainingOf(w.db, w.rep.id).find((t) => t.plan_item_id === safety.id)).toMatchObject({ status: "superseded", reason: "Plan item cancelled: Covered by the landlord's fire drill." });
    expect(() => recordHeld(w.db, w.controller, safety.id, { heldOn: "2026-11-02", attendeeIds: [w.rep.id], fileHash: null, note: "" }, TODAY)).toThrow(/cancelled/);

    const added = addPlanItem(w.db, w.controller, plan.id, item("Anti-bribery", { plannedMonth: "2026-12" }), "Asked for by the CEO.", TODAY);
    expect(getPlan(w.db, plan.id)!.revision).toBe(3);
    expect(trainingOf(w.db, w.rep.id).some((t) => t.plan_item_id === added.id && t.status === "open")).toBe(true);
  });

  it("TR-11 TR-12 no one in Quality records a session they attended: another person in Quality records it", async () => {
    const w = await makeWorld();
    const plan = readyPlan(w);
    await givePassword(w, w.approver);
    await approvePlan(w.db, w.approver, plan.id, PASSWORD);
    const gmp = planItems(w.db, plan.id)[0];
    const input = { heldOn: "2026-11-20", attendeeIds: [w.rep.id, w.controller.id], fileHash: null, note: "" };
    expect(() => recordHeld(w.db, w.controller, gmp.id, input, TODAY)).toThrow("You attended this session. Another person in Quality records it.");
    expect(planItems(w.db, plan.id)[0].held_on).toBeNull();
    expect(trainingOf(w.db, w.controller.id).find((t) => t.plan_item_id === gmp.id)!.status).toBe("open");
    recordHeld(w.db, w.approver, gmp.id, input, TODAY);
    expect(trainingOf(w.db, w.controller.id).find((t) => t.plan_item_id === gmp.id)).toMatchObject({ status: "done", done_at: "2026-11-19T22:00:00.000Z" });
  });

  it("TR-12 closing the year fixes the plan and its items for ever", async () => {
    const w = await makeWorld();
    const plan = readyPlan(w);
    await givePassword(w, w.approver);
    await expect(closePlan(w.db, w.approver, plan.id, PASSWORD, "Done.")).rejects.toThrow(/approved before it is closed/);
    await approvePlan(w.db, w.approver, plan.id, PASSWORD);
    recordHeld(w.db, w.controller, planItems(w.db, plan.id)[0].id, { heldOn: "2026-11-20", attendeeIds: [w.rep.id], fileHash: null, note: "" }, TODAY);
    await expect(closePlan(w.db, w.approver, plan.id, "wrong password", "Three items moved to 2027.")).rejects.toThrow(/Nothing was signed/);
    const closed = await closePlan(w.db, w.approver, plan.id, PASSWORD, "Three items moved to 2027.");
    expect(closed).toMatchObject({ status: "closed", closed_by: w.approver.id, closing_note: "Three items moved to 2027." });
    const last = w.db.prepare("SELECT summary FROM audit_events WHERE action = 'Training plan closed (signature)'").get() as { summary: string };
    expect(last.summary).toContain("1 of 4 items held, 0 cancelled, 3 not held");
    const second = planItems(w.db, plan.id)[1];
    expect(() => updatePlanItem(w.db, w.controller, second.id, item(second.topic, { plannedMonth: "2026-12" }), "Late change.", TODAY)).toThrow(/closed/);
    expect(() => w.db.prepare("UPDATE plan_items SET trainer = 'x' WHERE id = ?").run(second.id)).toThrow(/closed and cannot be changed/);
    expect(() => w.db.prepare("INSERT INTO plan_items (plan_id, no, topic) VALUES (?, 9, 'Late item')").run(plan.id)).toThrow(/closed plan takes no new items/);
    expect(() => w.db.prepare("UPDATE training_plans SET closing_note = 'x' WHERE id = ?").run(plan.id)).toThrow(/locked/);
    expect(() => w.db.prepare("UPDATE training_plans SET status = 'draft' WHERE id = ?").run(plan.id)).toThrow(/not allowed|locked/);
    expect(() => w.db.prepare("DELETE FROM training_plans WHERE id = ?").run(plan.id)).toThrow(/never deleted/);
  });

  it("TR-12 RT-02 a store made before the plan is rebuilt with every training record, reference and lock kept", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aegis-v4-"));
    try {
      const path = join(dir, "aegis.db");
      const old = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(path);
      old.exec(beforeSchema5(SCHEMA));
      old.exec("PRAGMA user_version = 4");
      old.prepare("INSERT INTO users (id, hr_id, name, status, created_at) VALUES (7, 'Q-1', 'Rep', 'active', 'x')").run();
      old.prepare("INSERT INTO training (id, user_id, kind, title, assigned_at, due_on, status) VALUES (5, 7, 'induction', 'Induction', 'a', '2026-12-01', 'open')").run();
      old.prepare("INSERT INTO training (id, user_id, kind, title, assigned_at, due_on, status, done_at, statement) VALUES (6, 7, 'external', 'GMP', 'b', '2026-11-01', 'done', 'c', 'Held.')").run();
      old.prepare("INSERT INTO training (id, user_id, kind, title, assigned_at, due_on, status, done_at, statement, corrects_id, reason) VALUES (8, 7, 'correction', 'Fix', 'd', '2026-11-02', 'done', 'e', 'Wrong date.', 6, 'Typo in date.')").run();
      expect(() => old.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (7, 'plan', 't', 'x', 'x', 'open')").run()).toThrow(/CHECK/);
      const before = old.prepare("SELECT * FROM training ORDER BY id").all();
      old.close();

      const db = openDb(path);
      expect((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
      expect(db.prepare("SELECT * FROM training ORDER BY id").all()).toEqual(before.map((r) => ({ ...(r as object), plan_item_id: null })));
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
      expect(() => db.prepare("DELETE FROM training WHERE id = 5").run()).toThrow(/never deleted/);
      expect(() => db.prepare("UPDATE training SET title = 'x' WHERE id = 6").run()).toThrow(/never changed/);
      expect(() => db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status, corrects_id) VALUES (7, 'correction', 't', 'x', 'x', 'done', 999)").run()).toThrow(/FOREIGN KEY/);
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'training_by_user'").get()).toEqual({ name: "training_by_user" });
      db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (7, 'plan', 'Safety', 'x', '2026-12-31', 'open')").run();
      expect((db.prepare("SELECT id FROM training WHERE kind = 'plan'").get() as { id: number }).id).toBe(9);
      db.close();
    } finally {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* left in the temp folder */ }
    }
  });
});

describe("training compliance", () => {
  it("TR-13 compliance is done over due for the year: training not yet due does not count, and late completion is not on time", async () => {
    const w = await makeWorld();
    departments(w);
    const doc = effectiveDocument(w, { department: "PV", title: "Handling of adverse event reports", retention: "pv_document" });
    addToMatrix(w.db, w.approver, "Medical Representative", doc.document.id, "Every rep reports adverse events.", "2026-11-01");
    const [repSop, rep2Sop] = [w.rep, w.rep2].map((u) => trainingOf(w.db, u.id).find((t) => t.document_id === doc.document.id)!);
    expect(repSop.due_on).toBe("2026-12-01");

    // Before the due date nothing counts against anyone: no percentage at all, never 0%.
    expect(trainingCompliance(w.db, { year: YEAR, today: "2026-11-15" }).overall).toEqual({ due: 0, done: 0, onTime: 0, open: 0, pct: null, onTimePct: null });

    await givePassword(w, w.rep);
    await confirmRead(w.db, w.rep, repSop.id, PASSWORD, Date.parse("2026-11-20T09:00:00Z")); // on time
    const c = trainingCompliance(w.db, { year: YEAR, today: TODAY });
    expect(c.overall).toEqual({ due: 2, done: 1, onTime: 1, open: 1, pct: 50, onTimePct: 50 });
    expect(c.byPerson.map((p) => [p.label, p.pct])).toEqual([["Rania Fathy", 0], ["Ahmed Samir", 100]]);
    expect(c.byDepartment).toEqual([{ label: "Sales", people: 2, due: 2, done: 1, onTime: 1, open: 1, pct: 50, onTimePct: 50 }]);
    expect(c.byDocument.map((d) => [d.label, d.pct])).toEqual([[doc.document.code, 50]]);
    expect(c.byKind.map((k) => k.label)).toEqual(["Documents (read and sign)"]);

    await givePassword(w, w.rep2);
    await confirmRead(w.db, w.rep2, rep2Sop.id, PASSWORD, Date.parse("2026-12-10T09:00:00Z")); // nine days late
    expect(trainingCompliance(w.db, { year: YEAR, today: TODAY }).overall).toMatchObject({ due: 2, done: 2, onTime: 1, pct: 100, onTimePct: 50 });
    expect(trainingCompliance(w.db, { year: 2025, today: TODAY }).overall.pct).toBeNull();
  });

  it("TR-13 plan sessions count, a withdrawn item does not, and a line manager sees only their team", async () => {
    const w = await makeWorld();
    const plan = readyPlan(w);
    await givePassword(w, w.approver);
    await approvePlan(w.db, w.approver, plan.id, PASSWORD);
    const [gmp, , , safety] = planItems(w.db, plan.id);
    recordHeld(w.db, w.controller, gmp.id, { heldOn: "2026-11-20", attendeeIds: [w.rep.id, w.dm.id], fileHash: null, note: "" }, TODAY);
    cancelPlanItem(w.db, w.controller, safety.id, "Covered by the landlord's fire drill.", TODAY);

    const people = (w.db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").get() as { n: number }).n;
    const all = trainingCompliance(w.db, { year: YEAR, today: TODAY });
    expect(all.overall).toMatchObject({ due: people * 3, done: 2, onTime: 2 }); // three live items each, the cancelled one gone
    expect(all.byKind.map((k) => k.label)).toEqual(["Annual Training Plan"]);

    const team = trainingCompliance(w.db, { year: YEAR, today: TODAY, managerHrId: w.dm.hr_id });
    expect(team.byPerson.map((p) => p.label).sort()).toEqual(["Ahmed Samir", "Rania Fathy"]);
    expect(team.overall).toMatchObject({ due: 6, done: 1, pct: 16.6 });
  });
});
