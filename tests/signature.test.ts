import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeAccessReview, confirmAccess, startAccessReview, waitingOn } from "../src/lib/access-review.ts";
import { approvePlan as approveAuditPlan } from "../src/lib/audit-plan.ts";
import { approveReport, closeAudit, closeFinding } from "../src/lib/audit-work.ts";
import { backup, backupsDir } from "../src/lib/backup.ts";
import { approvePlan, closeCapa, openCapa, savePlan, submitPlan } from "../src/lib/capa.ts";
import { approveEmergency, closeChange, decideChange } from "../src/lib/change-control.ts";
import { endAudit } from "../src/lib/audit-path.ts";
import { classifyAndRead, decideWithCapa, sendFindings } from "../src/lib/complaint-path.ts";
import { closeComplaint, decideComplaint, openComplaint } from "../src/lib/complaint-work.ts";
import { FINDING_KEYS } from "../src/lib/complaint.ts";
import { decideMinor, decideStock, endChange } from "../src/lib/small-path.ts";
import { closeDeviation, decideBatch } from "../src/lib/deviation-work.ts";
import { closeReport, dispose } from "../src/lib/nonconformance-work.ts";
import { printOf, settleMonths, signMonth } from "../src/lib/month.ts";
import { figuresOf } from "../src/lib/month-figures.ts";
import { pageOf } from "../src/lib/month-pages.ts";
import { noticesFor } from "../src/lib/notices.ts";
import { getRecord, saveAction } from "../src/lib/quality-record.ts";
import { closeRecall, decideRecall } from "../src/lib/recall-work.ts";
import { decideRelease } from "../src/lib/release-work.ts";
import { signed } from "../src/lib/signature.ts";
import { lateTraining } from "../src/lib/training-block.ts";
import { addToMatrix, confirmRead, trainingOf } from "../src/lib/training.ts";
import { SignField } from "../src/ui/sign-field.tsx";
import { addDays, addHours, cairoMinute, showDate } from "../src/lib/time.ts";
import {
  accessEvents, actorOf, can, createSession, createUser, getUser, grantRole, issueSetupCode, revokeRole, sessionUser, setPasswordWithCode, signIn, systemAdminCount, unlockOnHost,
} from "../src/lib/users.ts";
import { auditActions, documentInReview, effectiveDocument, givePassword, lastAudit, makeWorld, nextHolidays, PASSWORD, TODAY, type World } from "./helpers.ts";

// This file tests the signature itself, so it takes away the stand-in that tests/setup.ts gives every other file.
vi.unmock("../src/lib/signature.ts");

afterEach(() => {
  delete process.env.AEGIS_BUILDER_HR_ID;
});

const WRONG = "not the password at all";

/** A CAPA whose plan waits for approval. */
function capaForApproval(w: World, different = false): number {
  const id = openCapa(w.db, w.controller, {
    title: "Cold samples stored above 8 degrees", details: "The sample fridge read 11 degrees for nine hours.", touches: "Insulin samples, batch 2611", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
    source: "internal_audit", sourceRef: "Audit report 4 of 2026", foundOn: TODAY, priority: "major", priorityReason: "Product quality may be touched.", number: "", psmfNote: false, different,
  }, TODAY);
  savePlan(w.db, w.dm, id, {
    method: "Five whys with the team", evidence: "Temperature log, 12 December", cause: "Nobody is named to read the alarm at night.", category: "procedure", whyPossible: "", elsewhere: "no", elsewhereWhere: "", pv: false, registration: false, maker: false,
    measure: "Readings above 8 degrees in the log", effectiveWhen: "None in three months", checkerId: w.reviewer.id,
  });
  saveAction(w.db, w.dm, "capa", id, null, { kind: "corrective", text: "Name the person on call for the alarm", proof: "The signed rota", changeRef: "", ownerId: w.rep.id, dueOn: addDays(TODAY, 20) });
  submitPlan(w.db, w.dm, id, TODAY);
  return id;
}
const APPROVAL = { priority: "major", priorityReason: "Product quality may be touched.", consulted: "", longReason: "" };
const failures = (w: World, userId: number) => (w.db.prepare("SELECT failed_attempts, locked FROM users WHERE id = ?").get(userId) as { failed_attempts: number; locked: number });

describe("electronic signatures", () => {
  it("AC-14 AC-15 a line manager's confirmation and the close of an access review are signed with the person's own password", async () => {
    const w = await makeWorld();
    const r = startAccessReview(w.db, w.admin, TODAY);
    const mine = () => waitingOn(w.db, w.dm, r.id).map((l) => ({ lineId: l.id, answer: "right", change: "" }));
    expect(() => confirmAccess(w.db, w.dm, r.id, mine())).toThrow(/This step is signed\. Enter your own password to sign it\./);
    expect(() => closeAccessReview(w.db, w.approver, r.id, "Every account confirmed.")).toThrow(/This step is signed/);
    await givePassword(w, w.dm);
    const answers = mine();
    await expect(signed(w.db, w.fresh(w.dm), WRONG, () => confirmAccess(w.db, w.fresh(w.dm), r.id, answers))).rejects.toThrow(/Nothing was signed/);
    expect(waitingOn(w.db, w.dm, r.id)).toHaveLength(2);
    await signed(w.db, w.fresh(w.dm), PASSWORD, () => confirmAccess(w.db, w.fresh(w.dm), r.id, answers));
    expect(waitingOn(w.db, w.dm, r.id)).toEqual([]);
    expect(lastAudit(w.db)).toMatchObject({ action: "Electronic signature", entity_ref: "AR-2026-01", summary: "Laila Mansour signed with their own password: confirmation of the access of 2 people in AR-2026-01." });
    // Quality confirms the rest, each signing; then the close is signed too.
    const q2 = createUser(w.db, actorOf(w.admin), { hrId: "T-11", name: "Nour Hassan", jobTitle: "QA Specialist", managerHrId: null, joinedOn: "2025-01-05" }, "Account for the test suite.");
    grantRole(w.db, w.admin, q2.id, "quality_approver", "Role for the test suite.");
    await givePassword(w, w.approver);
    await givePassword(w, w.fresh(q2));
    for (const u of [w.approver, q2]) {
      const rest = waitingOn(w.db, w.fresh(u), r.id).map((l) => ({ lineId: l.id, answer: "right", change: "" }));
      await signed(w.db, w.fresh(u), PASSWORD, () => confirmAccess(w.db, w.fresh(u), r.id, rest));
    }
    await expect(signed(w.db, w.fresh(w.approver), WRONG, () => closeAccessReview(w.db, w.fresh(w.approver), r.id, "Every account confirmed."))).rejects.toThrow(/Nothing was signed/);
    await signed(w.db, w.fresh(w.approver), PASSWORD, () => closeAccessReview(w.db, w.fresh(w.approver), r.id, "Every account confirmed."));
    expect(lastAudit(w.db)).toMatchObject({ action: "Electronic signature", entity_ref: "AR-2026-01", summary: "Youssef Kamal signed with their own password: closure of AR-2026-01." });
  });


  it("AC-12 every approval, decision and closure refuses to run unless it is signed with the person's own password", async () => {
    const w = await makeWorld();
    const u = w.approver;
    const steps: [string, () => unknown][] = [
      ["the Yearly Audit Plan", () => approveAuditPlan(w.db, u, 2026, { ceo: "", ceoOn: "" })],
      ["an audit report", () => approveReport(w.db, u, 1, { ceo: "" })],
      ["closing an audit finding", () => closeFinding(w.db, u, 1, 1, { note: "", document: null })],
      ["closing an audit", () => closeAudit(w.db, u, 1, "")],
      ["a CAPA plan", () => approvePlan(w.db, u, 1, APPROVAL, TODAY)],
      ["closing a CAPA", () => closeCapa(w.db, u, 1, "", TODAY)],
      ["a change decision", () => decideChange(w.db, u, 1, { decision: "approve", reason: "", conditions: "", takesEffect: "", authority: "none" }, TODAY)],
      ["an emergency change", () => approveEmergency(w.db, u, 1, "", true, TODAY)],
      ["closing a change", () => closeChange(w.db, u, 1, "", TODAY)],
      ["a complaint decision", () => decideComplaint(w.db, u, 1, { justified: "yes", reason: "", stock: "none", recall: "not_needed", ceo: "", at: "" })],
      ["closing a complaint", () => closeComplaint(w.db, u, 1, "")],
      ["a decision on a deviation's batch", () => decideBatch(w.db, u, 1, 1, { decision: "release", reason: "", at: "" })],
      ["closing a deviation", () => closeDeviation(w.db, u, 1, "")],
      ["the stock of a non-conformance", () => dispose(w.db, u, 1, { disposition: "destroy", reason: "", at: "" })],
      ["closing a non-conformance report", () => closeReport(w.db, u, 1, "")],
      ["a recall decision", () => decideRecall(w.db, u, 1, { recall: "yes", class: "II", level: "", reason: "", ceo: "" } as never)],
      ["closing a recall", () => closeRecall(w.db, u, 1, "")],
      ["a batch release decision", () => decideRelease(w.db, u, 1, { decision: "released", reason: "", waitingFor: "", at: "" })],
      // The short path signs what the long way signs (DV-14, RL-13, CC-11, AU-14, CP-10).
      ["a minor deviation, decided and closed", () => decideMinor(w.db, u, 1, { outcome: "none", reason: "", capa: "", capaOwnerId: 0, same: "", sameWhy: "" })],
      ["a small quantity, decided", () => decideStock(w.db, u, 1, { risk: "", cause: "", evidence: "", disposition: "destroy", reason: "", needs: "no", capa: "", capaWhy: "" })],
      ["a minor change, reviewed and closed", () => endChange(w.db, u, 1, "", TODAY)],
      ["an audit whose evidence is read at its end", () => endAudit(w.db, u, 1, { notes: {}, conclusion: "" })],
      ["a complaint and its CAPA, decided", () => decideWithCapa(w.db, u, 1, { justified: "yes", reason: "", stock: "none", recall: "not_needed", ceo: "", at: "" }, { how: "open", ownerId: 0, priority: "", capa: "" })],
      ["the page of the month", () => signMonth(w.db, u, "2026-12", { note: "", shown: "" })],
    ];
    expect(steps).toHaveLength(24);
    for (const [what, step] of steps) expect(step, what).toThrow(/This step is signed\. Enter your own password to sign it\./);
    // A signature is the signer's own: one person's password never signs another person's step.
    await givePassword(w, w.approver);
    const id = capaForApproval(w);
    await expect(signed(w.db, w.fresh(w.approver), PASSWORD, () => approvePlan(w.db, w.fresh(w.reviewer), id, APPROVAL, TODAY))).rejects.toThrow(/This step is signed/);
    expect(getRecord(w.db, id)!.state).toBe("approval");
  });

  it("CP-10 AC-12 the decision on a complaint and the opening of its CAPA stand under one signature, which says both", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    const T0 = "2026-12-14T08:00:00.000Z", h = (hours: number) => addHours(T0, hours), typed = (hours: number) => cairoMinute(h(hours));
    const id = openComplaint(w.db, w.controller, {
      title: "Tablets broken in the blister", details: "Six of the thirty tablets were in pieces.", ownRef: "", ownerId: w.dm.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000",
      product: "Satocal", strength: "", batch: "2611A", expiry: "", maker: "Delta Pharma", found: "", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: typed(0), receiverId: 0, passedAt: "", number: "",
    }, T0);
    classifyAndRead(w.db, w.approver, id, { defect: "broken", class: "moderate", reason: "A wrong dose is possible.", hold: "no", authority: "no", authorityWhy: "One pack only.", at: typed(1), history: "" }, h(1));
    sendFindings(w.db, w.controller, id, Object.fromEntries(FINDING_KEYS.map((k) => [k, "Looked at."])), { at: typed(2), document: null }, h(2));
    const decide = (how: string) => () => decideWithCapa(w.db, w.fresh(w.approver), id, { justified: "yes", reason: "The machine broke them.", stock: "none", recall: "not_needed", ceo: "", at: typed(3) }, { how, ownerId: w.dm.id, priority: "major", capa: "" }, h(3));
    const before = auditActions(w.db).length;
    // Refused for its CAPA, the decision is not signed either.
    await expect(signed(w.db, w.fresh(w.approver), PASSWORD, decide(""))).rejects.toThrow("It needs a CAPA");
    expect(auditActions(w.db)).toHaveLength(before);
    await signed(w.db, w.fresh(w.approver), PASSWORD, decide("open"));
    expect(auditActions(w.db).slice(before).filter((a) => a === "Electronic signature")).toHaveLength(1);
    expect(lastAudit(w.db)).toMatchObject({ action: "Electronic signature", entity: "complaint", entity_ref: "CMP-2026-001" });
    expect(lastAudit(w.db).summary).toBe("Youssef Kamal signed with their own password: decision on the complaint CMP-2026-001, and its CAPA.");
  });

  it("AC-12 MN-03 the page of the month is signed with the approver's own password, and a wrong one signs nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(`${TODAY}T10:00:00.000+02:00`));
      const w = await makeWorld();
      await givePassword(w, w.approver);
      nextHolidays(w);
      vi.setSystemTime(new Date("2027-01-03T10:00:00.000+02:00"));
      settleMonths(w.db);
      const sign = () => signMonth(w.db, w.fresh(w.approver), "2026-12", { note: "", shown: printOf(figuresOf(w.db, "2026-12")) });
      await expect(signed(w.db, w.fresh(w.approver), WRONG, sign)).rejects.toThrow("That password is not right. Nothing was signed.");
      expect(pageOf(w.db, "2026-12")!.signed_at).toBeNull();
      await signed(w.db, w.fresh(w.approver), PASSWORD, sign);
      expect(pageOf(w.db, "2026-12")).toMatchObject({ signer: "Youssef Kamal" });
      expect(lastAudit(w.db)).toMatchObject({ entity: "month", entity_ref: "2026-12", summary: "Youssef Kamal signed with their own password: the page of December 2026 was read, with the logs of complaints, deviations, audits and releases." });
    } finally {
      vi.useRealTimers();
    }
  });

  it("AC-12 a signed step is kept with its signature record, which names the signer, the time and the meaning; a wrong password signs nothing", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    const id = capaForApproval(w);
    const before = auditActions(w.db).length;
    await expect(signed(w.db, w.fresh(w.approver), WRONG, () => approvePlan(w.db, w.fresh(w.approver), id, APPROVAL, TODAY))).rejects.toThrow("That password is not right. Nothing was signed.");
    expect(getRecord(w.db, id)!.state).toBe("approval");
    expect(auditActions(w.db).slice(before)).toEqual(["Wrong password at signing"]);
    expect(failures(w, w.approver.id).failed_attempts).toBe(1);

    await signed(w.db, w.fresh(w.approver), PASSWORD, () => approvePlan(w.db, w.fresh(w.approver), id, APPROVAL, TODAY));
    expect(getRecord(w.db, id)!.state).not.toBe("approval");
    const sig = lastAudit(w.db);
    expect(sig).toMatchObject({ action: "Electronic signature", entity: "capa", entity_ref: "CAPA-2026-001", actor_name: "Youssef Kamal" });
    expect(sig.summary).toBe("Youssef Kamal signed with their own password: approval of the plan of CAPA-2026-001.");
    expect(JSON.parse(String(sig.after_json))).toMatchObject({ signedBy: "Youssef Kamal", meaning: "approval of the plan of CAPA-2026-001" });
    expect(failures(w, w.approver.id).failed_attempts).toBe(0);

    // A step that is not signed cannot be passed off as one: it is undone with its record.
    await expect(signed(w.db, w.fresh(w.approver), PASSWORD, () => 1)).rejects.toThrow("This step is not one that is signed.");
  });

  it("AC-05 a wrong password at a signature counts with wrong passwords at sign-in, and the fifth locks the account and signs the person out", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    const token = createSession(w.db, w.approver.id, "full");
    const id = capaForApproval(w);
    expect((await signIn(w.db, w.approver.hr_id, WRONG)).ok).toBe(false);
    for (let n = 0; n < 4; n += 1) {
      await expect(signed(w.db, w.fresh(w.approver), WRONG, () => approvePlan(w.db, w.fresh(w.approver), id, APPROVAL, TODAY))).rejects.toThrow(/Nothing was signed/);
    }
    expect(failures(w, w.approver.id)).toEqual({ failed_attempts: 5, locked: 1 });
    expect(sessionUser(w.db, token)).toBeNull();
    expect(lastAudit(w.db)).toMatchObject({ action: "Account locked", summary: "The account of Youssef Kamal was locked and signed out after 5 wrong passwords in a row." });
    // Locked, even the right password signs nothing and is not counted again.
    await expect(signed(w.db, w.fresh(w.approver), PASSWORD, () => approvePlan(w.db, w.fresh(w.approver), id, APPROVAL, TODAY))).rejects.toThrow(/Nothing was signed/);
    expect(failures(w, w.approver.id).failed_attempts).toBe(5);
    expect(await signIn(w.db, w.approver.hr_id, PASSWORD)).toMatchObject({ ok: false, message: /locked/ });
  });

  it("AC-05 a locked System Administrator is unlocked on the host, with a reason; every other account only on the People screen", async () => {
    const w = await makeWorld();
    await givePassword(w, w.admin2);
    await givePassword(w, w.rep);
    for (let n = 0; n < 5; n += 1) await signIn(w.db, w.admin2.hr_id, WRONG);
    for (let n = 0; n < 5; n += 1) await signIn(w.db, w.rep.hr_id, WRONG);
    expect(() => unlockOnHost(w.db, w.admin2.hr_id, " ")).toThrow(/reason/i);
    expect(() => unlockOnHost(w.db, w.rep.hr_id, "Locked out.")).toThrow("Ahmed Samir is not a System Administrator: a System Administrator unlocks the account on the People screen.");
    expect(() => unlockOnHost(w.db, "T-99", "Locked out.")).toThrow("No account has this HR id.");
    const opened = unlockOnHost(w.db, w.admin2.hr_id, "Both administrators were locked out by wrong passwords from outside.");
    expect(opened).toMatchObject({ locked: 0, failed_attempts: 0 });
    expect(lastAudit(w.db)).toMatchObject({ action: "Account unlocked", actor_name: "AEGIS (automatic)", reason: "Both administrators were locked out by wrong passwords from outside." });
    expect(() => unlockOnHost(w.db, w.admin2.hr_id, "Again.")).toThrow("The account of Tarek Selim is not locked.");
    expect((await signIn(w.db, w.admin2.hr_id, PASSWORD)).ok).toBe(true);
  });

  it("TR-20 nobody signs a step while their training on the SOP it is done under is overdue; the screen says so first, and training not yet due stops nothing", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    // QAS007, the CAPA SOP, comes after six other Quality SOPs.
    for (let n = 1; n <= 6; n += 1) documentInReview(w, { title: `Quality SOP ${n}` });
    const sop = effectiveDocument(w, { title: "Corrective and preventive action" });
    expect(sop.document.code).toBe("QAS007");
    addToMatrix(w.db, w.approver, "Quality Manager", sop.document.id, "The Quality Manager approves every CAPA.", TODAY);
    const [item] = trainingOf(w.db, w.approver.id).filter((t) => t.document_id === sop.document.id && t.status === "open");
    const dueDay = item.due_on;
    const onTime = Date.parse(`${dueDay}T10:00:00Z`);
    const late = Date.parse(`${addDays(dueDay, 1)}T10:00:00Z`);
    expect(lateTraining(w.db, w.approver.id, "capa", dueDay)).toEqual([]);
    expect(lateTraining(w.db, w.approver.id, "capa", addDays(dueDay, 1))).toEqual([{ title: item.title, due_on: dueDay }]);
    // Overdue training on another SOP does not stop this one, and a record without an SOP is not touched.
    expect(lateTraining(w.db, w.approver.id, "change", addDays(dueDay, 1))).toEqual([]);
    expect(lateTraining(w.db, w.approver.id, "anything else", addDays(dueDay, 1))).toEqual([]);

    // The page of the month is the review of four logs: the training on the SOP of any of them holds it, and this one does not (MN-03).
    expect(lateTraining(w.db, w.approver.id, "month", addDays(dueDay, 1))).toEqual([]);
    documentInReview(w, { title: "Quality SOP 8" });
    const complaints = documentInReview(w, { title: "Product complaints" });
    expect(complaints.document.code).toBe("QAS009");
    w.db.prepare("INSERT INTO training (user_id, document_id, issue_id, kind, title, assigned_at, due_on, status) VALUES (?, ?, ?, 'issue', 'Product complaints', ?, ?, 'open')").run(w.rep.id, complaints.document.id, complaints.issue.id, `${TODAY}T08:00:00.000Z`, dueDay);
    expect(lateTraining(w.db, w.rep.id, "month", addDays(dueDay, 1))).toEqual([{ title: "Product complaints", due_on: dueDay }]);

    // Overdue: the step refuses, and nothing of it is kept.
    const id = capaForApproval(w);
    const before = auditActions(w.db).length;
    await expect(signed(w.db, w.fresh(w.approver), PASSWORD, () => approvePlan(w.db, w.fresh(w.approver), id, APPROVAL, TODAY), late))
      .rejects.toThrow(`You cannot sign this until your overdue training is done: ${item.title}, due ${showDate(dueDay)}. Complete it under Training, then sign. Nothing was signed.`);
    expect(getRecord(w.db, id)!.state).toBe("approval");
    expect(auditActions(w.db).slice(before)).toEqual([]);

    // The record's screen names it above the password, before it is typed; with nothing overdue it shows only the password.
    const shown = renderToStaticMarkup(SignField({ late: lateTraining(w.db, w.approver.id, "capa", addDays(dueDay, 1)) }));
    expect(shown).toContain(`You cannot sign this until your overdue training is done: ${item.title}, due ${showDate(dueDay)}.`);
    expect(renderToStaticMarkup(SignField({ late: [] }))).not.toContain("overdue");

    // On its due day the training is not overdue yet, so it stops nothing.
    await signed(w.db, w.fresh(w.approver), PASSWORD, () => approvePlan(w.db, w.fresh(w.approver), id, APPROVAL, TODAY), onTime);
    expect(getRecord(w.db, id)!.state).not.toBe("approval");

    // Once the training is done, the late person signs again.
    const second = capaForApproval(w, true);
    await confirmRead(w.db, w.fresh(w.approver), item.id, PASSWORD, late);
    await signed(w.db, w.fresh(w.approver), PASSWORD, () => approvePlan(w.db, w.fresh(w.approver), second, APPROVAL, TODAY), late);
    expect(getRecord(w.db, second)!.state).not.toBe("approval");
  });
});

describe("the administrator's limits", () => {
  it("AC-09 nobody gives a role to themselves: another System Administrator gives it", async () => {
    const w = await makeWorld();
    expect(() => grantRole(w.db, w.admin, w.admin.id, "document_controller", "I need it.")).toThrow("Nobody gives a role to themselves. Another System Administrator gives it, with the reason.");
    expect(w.fresh(w.admin).roles).not.toContain("document_controller");
    grantRole(w.db, w.admin2, w.admin.id, "document_controller", "Covers Document Control during the leave of Mona Adel.");
    expect(w.fresh(w.admin).roles).toContain("document_controller");
  });

  it("AC-08 while the builder rule is on, a role the builder held from before has no effect, and can still be removed", async () => {
    const w = await makeWorld();
    grantRole(w.db, w.admin, w.reviewer.id, "document_controller", "Before the freeze.");
    grantRole(w.db, w.admin, w.reviewer.id, "inspector", "Read-only access, allowed by Quality.");
    grantRole(w.db, w.admin2, w.admin.id, "inspector", "Read-only access.");
    expect(can(w.fresh(w.reviewer), "manageDocuments")).toBe(true);
    expect(systemAdminCount(w.db)).toBe(2);
    process.env.AEGIS_BUILDER_HR_ID = w.reviewer.hr_id;
    expect(w.fresh(w.reviewer).roles).toEqual(["employee", "inspector"]);
    expect(can(w.fresh(w.reviewer), "manageDocuments")).toBe(false);
    revokeRole(w.db, w.admin, w.reviewer.id, "document_controller", "The builder steps down at the freeze.");
    expect(lastAudit(w.db)).toMatchObject({ action: "Role removed", summary: "Document Controller removed from Salma Hegazy." });
    // The builder never counts as one of the two System Administrators.
    process.env.AEGIS_BUILDER_HR_ID = w.admin.hr_id;
    expect(w.fresh(w.admin).roles).toEqual(["employee", "inspector"]);
    expect(systemAdminCount(w.db)).toBe(1);
  });

  it("AC-03 a password set with a set-up code signs out every session of the person and tells them whose code it was", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    const token = createSession(w.db, w.rep.id, "full");
    const code = issueSetupCode(w.db, w.admin2, w.rep.id);
    await setPasswordWithCode(w.db, w.rep.hr_id, code, "a different passphrase 2026");
    expect(sessionUser(w.db, token)).toBeNull();
    expect(lastAudit(w.db).summary).toMatch(/^Ahmed Samir chose a password with a set-up code issued by Tarek Selim on /);
    const [notice] = noticesFor(w.db, w.rep.id);
    expect(notice.subject).toBe("Your AEGIS password was set");
    expect(notice.body).toMatch(/with a set-up code issued by Tarek Selim on .*Every other session of yours was ended\. If you did not set it yourself, tell Quality at once\.$/);
    // Quality sees every code given and used at each review of the audit trail.
    const seen = accessEvents(w.db, "2000-01-01T00:00:00.000Z").filter((e) => e.entity_ref === "Ahmed Samir").map((e) => e.action);
    expect(seen.slice(0, 2)).toEqual(["Password set", "Set-up code issued"]);
  });

  it("AC-04 no backup holds an authenticator key: they stay on the host", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    const live = w.db.prepare("SELECT COUNT(*) AS n FROM users WHERE totp_secret IS NOT NULL").get() as { n: number };
    expect(live.n).toBeGreaterThan(0);
    const manifest = backup(w.db, w.dataDir);
    const sqlite = process.getBuiltinModule("node:sqlite");
    const copy = new sqlite.DatabaseSync(join(backupsDir(w.dataDir), "snapshots", manifest.name, "aegis.db"), { readOnly: true });
    try {
      expect(copy.prepare("SELECT COUNT(*) AS n FROM users WHERE totp_secret IS NOT NULL OR totp_last_step IS NOT NULL").get()).toEqual({ n: 0 });
      expect(copy.prepare("SELECT COUNT(*) AS n FROM users").get()).toEqual({ n: (w.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n });
    } finally {
      copy.close();
    }
    expect(getUser(w.db, w.approver.id)!.has_second_factor).toBe(1);
  });
});
