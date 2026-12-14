import { describe, expect, it } from "vitest";
import { attachDraftFile, openRevision, sendForReview } from "../src/lib/documents.ts";
import {
  addToMatrix, attachExternal, completeByQuality, confirmRead, correctEntry, matrixGaps, onMover, outbox, overdue,
  prepareOverdueNotices, recordAssessment, removeFromMatrix, runRefresher, trainingOf,
} from "../src/lib/training.ts";
import { getUser } from "../src/lib/users.ts";
import { approve, auditActions, documentInReview, effectiveDocument, givePassword, makeWorld, PASSWORD, storePdf, TODAY, type World } from "./helpers.ts";

function pvSop(w: World) {
  const doc = effectiveDocument(w, { department: "PV", title: "Handling of adverse event reports", retention: "pv_document" });
  addToMatrix(w.db, w.approver, "Medical Representative", doc.document.id, "Every rep reports adverse events.", TODAY);
  return doc;
}

describe("training", () => {
  it("TR-01 Quality keeps the matrix; every change has a reason and is recorded", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    expect(() => addToMatrix(w.db, w.rep, "Medical Representative", document.id, "Trying.")).toThrow(/role does not allow/);
    expect(() => addToMatrix(w.db, w.approver, "Medical Representative", document.id, "")).toThrow(/reason/);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Reps follow this SOP.");
    expect(matrixGaps(w.db).titles).not.toContain("Medical Representative");
    expect(matrixGaps(w.db).titles).toContain("District Manager");
    removeFromMatrix(w.db, w.approver, "Medical Representative", document.id, "Moved to the managers' list.");
    expect(matrixGaps(w.db).documents.map((d) => d.code)).toEqual(["QAS001"]);
    expect(auditActions(w.db).filter((a) => a === "Training matrix changed")).toHaveLength(2);
  });

  it("TR-02 on approval everyone whose job needs the document is assigned it, due before it takes effect", async () => {
    const w = await makeWorld();
    const { document } = pvSop(w);
    const rev = openRevision(w.db, w.controller, document.code, w.author.id, "New reporting form.");
    attachDraftFile(w.db, w.controller, rev.id, storePdf(w, "pv 2"));
    sendForReview(w.db, w.controller, rev.id, [w.reviewer.id], TODAY);
    w.db.prepare("UPDATE reviews SET responded_at = 'x', outcome = 'no_comments' WHERE issue_id = ?").run(rev.id);
    approve(w, rev.id, "2026-12-24", TODAY);
    const items = w.db.prepare("SELECT u.name, t.due_on, t.kind FROM training t JOIN users u ON u.id = t.user_id WHERE t.issue_id = ? ORDER BY u.name").all(rev.id);
    expect(items).toEqual([
      { name: "Ahmed Samir", due_on: "2026-12-23", kind: "issue" },
      { name: "Rania Fathy", due_on: "2026-12-23", kind: "issue" },
    ]);
  });

  it("TR-04 a mover is assigned every document of the new title not yet confirmed at its current issue", async () => {
    const w = await makeWorld();
    const { document, issue } = pvSop(w);
    addToMatrix(w.db, w.approver, "District Manager", document.id, "Managers follow this SOP too.");
    const qa = effectiveDocument(w, { title: "Field coaching" });
    addToMatrix(w.db, w.approver, "District Manager", qa.document.id, "Managers coach.");
    w.db.prepare("UPDATE users SET job_title = 'District Manager' WHERE id = ?").run(w.rep.id);
    onMover(w.db, w.rep.id, TODAY);
    const open = trainingOf(w.db, w.rep.id).filter((t) => t.status === "open");
    expect(open.map((t) => t.issue_id).sort()).toEqual([issue.id, qa.issue.id].sort()); // the PV SOP once, not twice
    expect(open.find((t) => t.issue_id === qa.issue.id)).toMatchObject({ kind: "mover", due_on: "2027-01-13" });
  });

  it("TR-05 the refresher is assigned on its date, once a year", async () => {
    const w = await makeWorld();
    pvSop(w);
    expect(runRefresher(w.db, "2027-06-30")).toBe(0);
    expect(runRefresher(w.db, "2027-07-01")).toBe(0); // both reps still have the item open
    w.db.prepare("UPDATE training SET status = 'done', done_at = 'x', statement = 'x' WHERE status = 'open'").run();
    expect(runRefresher(w.db, "2027-07-01")).toBe(0); // already run this year
    expect(runRefresher(w.db, "2028-07-01")).toBe(2);
    expect(trainingOf(w.db, w.rep.id).find((t) => t.kind === "refresher")!.title).toMatch(/^Annual refresher: PVS001 issue 01/);
  });

  it("TR-06 read and understood is signed by entering the password again, with its meaning", async () => {
    const w = await makeWorld();
    pvSop(w);
    await givePassword(w, w.rep);
    const item = trainingOf(w.db, w.rep.id)[0];
    await expect(confirmRead(w.db, w.rep, item.id, "not my password at all")).rejects.toThrow(/Nothing was signed/);
    expect(trainingOf(w.db, w.rep.id)[0].status).toBe("open");
    await expect(confirmRead(w.db, getUser(w.db, w.rep2.id)!, item.id, PASSWORD)).rejects.toThrow(/not yours/);
    const done = await confirmRead(w.db, w.rep, item.id, PASSWORD, Date.parse("2026-12-14T09:30:00Z"));
    expect(done).toMatchObject({ status: "done", done_at: "2026-12-14T09:30:00.000Z", statement: "I have read and understood PVS001 issue 01." });
    const signature = w.db.prepare("SELECT actor_name, summary FROM audit_events WHERE action = 'Read and understood (signature)'").get() as { actor_name: string; summary: string };
    expect(signature.actor_name).toBe("Ahmed Samir");
    expect(signature.summary).toMatch(/Meaning: confirmation of reading and understanding/);
    await expect(confirmRead(w.db, w.rep, item.id, PASSWORD)).rejects.toThrow(/already closed/);
  });

  it("TR-07 an assessment is scored against the pass mark", async () => {
    const w = await makeWorld();
    pvSop(w);
    await givePassword(w, w.rep);
    const [a] = trainingOf(w.db, w.rep.id);
    const [b] = trainingOf(w.db, w.rep2.id);
    recordAssessment(w.db, w.approver, a.id, 85);
    recordAssessment(w.db, w.approver, b.id, 79);
    expect(trainingOf(w.db, w.rep.id)[0]).toMatchObject({ score: 85, passed: 1 });
    expect(trainingOf(w.db, w.rep2.id)[0]).toMatchObject({ score: 79, passed: 0 });
    expect(() => recordAssessment(w.db, w.approver, a.id, 101)).toThrow(/0 to 100/);
    await givePassword(w, w.rep2);
    await expect(confirmRead(w.db, getUser(w.db, w.rep2.id)!, b.id, PASSWORD)).rejects.toThrow(/not passed/);
  });

  it("TR-08 the individual record lists every item with its document, issue, date and status", async () => {
    const w = await makeWorld();
    pvSop(w);
    await givePassword(w, w.rep);
    const [item] = trainingOf(w.db, w.rep.id);
    await confirmRead(w.db, w.rep, item.id, PASSWORD);
    attachExternal(w.db, w.approver, w.rep.id, "Pharmacovigilance awareness, classroom", "2026-11-02", null);
    const record = trainingOf(w.db, w.rep.id);
    expect(record.map((r) => [r.kind, r.status, r.due_on])).toEqual([["external", "done", "2026-11-02"], ["issue", "done", "2027-01-13"]]);
    expect(record.every((r) => r.title && r.due_on)).toBe(true);
    expect(record.find((r) => r.kind === "issue")!.title).toBe("PVS001 issue 01: Handling of adverse event reports");
  });

  it("TR-09 overdue training is listed for Quality and each manager; notices are prepared and never sent", async () => {
    const w = await makeWorld();
    pvSop(w);
    expect(overdue(w.db, "2027-01-13")).toHaveLength(0);
    expect(overdue(w.db, "2027-01-15").map((r) => r.name)).toEqual(["Ahmed Samir", "Rania Fathy"]);
    expect(overdue(w.db, "2027-01-15", "t-07")).toHaveLength(2);
    expect(overdue(w.db, "2027-01-15", "T-04")).toHaveLength(0);
    expect(prepareOverdueNotices(w.db, "2027-01-15")).toBe(1);
    expect(prepareOverdueNotices(w.db, "2027-01-15")).toBe(0); // one a day
    const [notice] = outbox(w.db);
    expect(notice).toMatchObject({ to_name: "Laila Mansour", sent_at: null });
    expect(notice.body).toContain("Ahmed Samir");
  });

  it("TR-10 a training record is never deleted or changed once complete; a correction is a new entry", async () => {
    const w = await makeWorld();
    pvSop(w);
    await givePassword(w, w.rep);
    const [item] = trainingOf(w.db, w.rep.id);
    await confirmRead(w.db, w.rep, item.id, PASSWORD);
    expect(() => w.db.prepare("DELETE FROM training WHERE id = ?").run(item.id)).toThrow(/never deleted/);
    expect(() => w.db.prepare("UPDATE training SET done_at = '2026-01-01' WHERE id = ?").run(item.id)).toThrow(/never changed/);
    expect(() => correctEntry(w.db, w.approver, item.id, "Read in the classroom session.", "")).toThrow(/reason/);
    correctEntry(w.db, w.approver, item.id, "Read during the classroom session of 14 December.", "The rep asked for the session to be noted.");
    const record = trainingOf(w.db, w.rep.id);
    expect(record.find((r) => r.id === item.id)!.statement).toBe("I have read and understood PVS001 issue 01.");
    expect(record.find((r) => r.kind === "correction")).toMatchObject({ corrects_id: item.id, reason: "The rep asked for the session to be noted." });
  });

  it("TR-11 training held outside AEGIS is attached with its date and scan", async () => {
    const w = await makeWorld();
    const scan = storePdf(w, "attendance sheet");
    expect(() => attachExternal(w.db, w.rep, w.rep.id, "Classroom", "2026-11-02", scan)).toThrow(/role does not allow/);
    attachExternal(w.db, w.approver, w.rep.id, "Pharmacovigilance awareness, classroom", "2026-11-02", scan);
    expect(trainingOf(w.db, w.rep.id)[0]).toMatchObject({ kind: "external", status: "done", file_sha256: scan, done_at: "2026-11-02T00:00:00.000Z" });
    const induction = w.db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (?, 'induction', 'Induction', 'x', '2026-12-30', 'open')").run(w.rep.id);
    completeByQuality(w.db, w.approver, Number(induction.lastInsertRowid), "2026-12-10", scan, "Induction day held by HR and PV.");
    expect(trainingOf(w.db, w.rep.id).find((t) => t.kind === "induction")).toMatchObject({ status: "done", statement: "Induction day held by HR and PV." });
  });

  it("TR-02 approval assigns no one when the matrix does not name the document", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    approve(w, issue.id);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM training").get()).toEqual({ n: 0 });
  });
});
