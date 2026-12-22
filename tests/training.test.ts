import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { describe, expect, it } from "vitest";
import { ownCopy } from "../src/lib/backup-copy.ts";
import { attachDraftFile, openRevision, recordReview, reviewsOf, sendForReview } from "../src/lib/documents.ts";
import { listWordCopy } from "../src/lib/exports.ts";
import { runReport } from "../src/lib/reports.ts";
import { leavesOf, LONGEST_LEAVE, mayBeOnLeave, onLeave, prepareOverdueNotices } from "../src/lib/late-training.ts";
import { addDays, cairoDay } from "../src/lib/time.ts";
import {
  addToMatrix, attachExternal, cellKey, changeMatrix, chosenTitle, completeByQuality, confirmRead, correctEntry, heldOnAt, matrix, matrixDocuments, matrixGaps, onMover, outbox, overdue,
  recordAssessment, removeFromMatrix, runRefresher, showCompleted, trainingOf,
} from "../src/lib/training.ts";
import { getUser } from "../src/lib/users.ts";
import { unzip } from "../src/lib/zip.ts";
import { approve, auditActions, documentInReview, docxPart, effectiveDocument, givePassword, lastAudit, makeWorld, NOBODYS_JOB, PASSWORD, storePdf, TODAY, type World } from "./helpers.ts";

function pvSop(w: World) {
  const doc = effectiveDocument(w, { department: "PV", title: "Handling of adverse event reports", retention: "pv_document" });
  addToMatrix(w.db, w.approver, "Medical Representative", doc.document.id, "Every rep reports adverse events.", TODAY);
  return doc;
}

describe("training", () => {
  it("TR-01 Quality keeps the matrix; every change has a reason and is recorded", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    removeFromMatrix(w.db, w.approver, NOBODYS_JOB, document.id, "The approval named it, and nobody holds it.");
    const already = auditActions(w.db).filter((a) => a === "Training matrix changed").length;
    expect(() => addToMatrix(w.db, w.rep, "Medical Representative", document.id, "Trying.")).toThrow(/role does not allow/);
    expect(() => addToMatrix(w.db, w.approver, "Medical Representative", document.id, "")).toThrow(/reason/);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Reps follow this SOP.");
    expect(matrixGaps(w.db).titles).not.toContain("Medical Representative");
    expect(matrixGaps(w.db).titles).toContain("District Manager");
    removeFromMatrix(w.db, w.approver, "Medical Representative", document.id, "Moved to the managers' list.");
    expect(matrixGaps(w.db).documents.map((d) => d.code)).toEqual(["QAS001"]);
    expect(auditActions(w.db).filter((a) => a === "Training matrix changed")).toHaveLength(already + 2);
  });

  it("TR-01 GEN-06 the matrix is saved as a grid: every changed box at once, with one reason, all or none", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    removeFromMatrix(w.db, w.approver, NOBODYS_JOB, document.id, "The approval named it, and nobody holds it.");
    addToMatrix(w.db, w.approver, "District Manager", document.id, "Managers follow this SOP.");
    const shown = { titles: ["Medical Representative", "District Manager"], documents: matrixDocuments(w.db).map((d) => d.id) };
    expect(shown.documents).toEqual([document.id]);
    const cells = () => matrix(w.db).map((r) => `${r.job_title}: ${r.code}`);
    // Nothing ticked differently: nothing changes, and no reason is asked.
    expect(changeMatrix(w.db, w.approver, shown, new Set([cellKey(document.id, "District Manager")]), "")).toEqual({ added: [], removed: [] });
    // A change needs its reason, and the role to keep the matrix.
    const swap = new Set([cellKey(document.id, "Medical Representative")]);
    expect(() => changeMatrix(w.db, w.approver, shown, swap, "")).toThrow(/reason/);
    expect(() => changeMatrix(w.db, w.rep, shown, swap, "Trying.")).toThrow(/role does not allow/);
    expect(cells()).toEqual(["District Manager: QAS001"]);
    // One save adds the rep and takes the manager off, each recorded with the same reason; the reps are assigned it.
    expect(changeMatrix(w.db, w.approver, shown, swap, "The reps now hold the stock.")).toEqual({ added: ["QAS001 for Medical Representative"], removed: ["QAS001 for District Manager"] });
    expect(cells()).toEqual(["Medical Representative: QAS001"]);
    const changes = w.db.prepare("SELECT reason FROM audit_events WHERE action = 'Training matrix changed' ORDER BY seq DESC LIMIT 2").all() as { reason: string }[];
    expect(changes.map((c) => c.reason)).toEqual(["The reps now hold the stock.", "The reps now hold the stock."]);
    expect(trainingOf(w.db, w.rep.id).map((t) => t.title).join()).toContain("QAS001");
    // A job title the grid did not show is never touched by it.
    addToMatrix(w.db, w.approver, "Store Keeper", document.id, "The store follows it.");
    changeMatrix(w.db, w.approver, shown, new Set(), "Nobody shown reads it now.");
    expect(cells()).toEqual(["Store Keeper: QAS001"]);
    // A job title is chosen from the list or written, one way only.
    expect(chosenTitle("District Manager", "")).toBe("District Manager");
    expect(chosenTitle("new", "  Store Keeper ")).toBe("Store Keeper");
    expect(() => chosenTitle("new", "")).toThrow(/Write the new job title/);
    expect(() => chosenTitle("", "")).toThrow(/Choose the job title/);
  });

  it("TR-02 on approval everyone whose job needs the document is assigned it, due before it takes effect", async () => {
    const w = await makeWorld();
    const { document } = pvSop(w);
    const rev = openRevision(w.db, w.controller, document.code, w.author.id, "New reporting form.");
    attachDraftFile(w.db, w.controller, rev.id, storePdf(w, "pv 2"));
    sendForReview(w.db, w.controller, rev.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, rev.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, rev.id));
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

  it("TR-04 what only the old title asked for is taken off when it is still open, and what was signed stays", async () => {
    const w = await makeWorld();
    const { issue } = pvSop(w);
    const old = effectiveDocument(w, { title: "Sampling in the field" });
    addToMatrix(w.db, w.approver, "Medical Representative", old.document.id, "Reps hand out samples.", TODAY);
    await givePassword(w, w.rep);
    const signed = trainingOf(w.db, w.rep.id).find((t) => t.issue_id === issue.id)!;
    await confirmRead(w.db, w.fresh(w.rep), signed.id, PASSWORD);
    w.db.prepare("UPDATE users SET job_title = 'District Manager' WHERE id = ?").run(w.rep.id);
    expect(onMover(w.db, w.rep.id, TODAY)).toEqual({ given: 0, dropped: 1 });
    expect(trainingOf(w.db, w.rep.id).map((t) => [t.issue_id, t.status])).toEqual(expect.arrayContaining([[issue.id, "done"], [old.issue.id, "superseded"]]));
    // Nobody hears that it is late, and the colleague who stayed still has it to read.
    expect(overdue(w.db, "2027-01-20").map((r) => r.name)).toEqual(["Rania Fathy", "Rania Fathy"]);
    expect(lastAudit(w.db)).toMatchObject({ summary: "Ahmed Samir moved to District Manager: 0 documents assigned, and 1 open training item of the old job taken off.", before_json: expect.stringContaining("Sampling in the field") });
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
    expect(prepareOverdueNotices(w.db, "2027-01-15")).toBe(0);
    expect(prepareOverdueNotices(w.db, "2027-01-16")).toBe(0); // told once, not every night
    const [notice] = outbox(w.db);
    expect(notice).toMatchObject({ to_name: "Laila Mansour", sent_at: null });
    expect(notice.body).toContain("Ahmed Samir");
  });

  it("TR-09 a week late, Quality is told too, once; and at once when the person has no line manager here", async () => {
    const w = await makeWorld();
    const { document } = pvSop(w);
    prepareOverdueNotices(w.db, "2027-01-15");
    expect(prepareOverdueNotices(w.db, "2027-01-19")).toBe(0);
    expect(prepareOverdueNotices(w.db, "2027-01-20")).toBe(1);
    const [weekLate] = outbox(w.db);
    expect(weekLate).toMatchObject({ to_name: "Mona Adel", subject: "Training a week late, 2027-01-20" });
    expect(weekLate.body.split("\n").map((l) => l.split(":")[0])).toEqual(["Ahmed Samir", "Rania Fathy"]);
    for (const day of ["2027-01-21", "2027-02-20", "2027-06-20"]) expect(prepareOverdueNotices(w.db, day), day).toBe(0);
    // Laila has no line manager in AEGIS: nobody would hear of it, so Quality is told on the first day.
    addToMatrix(w.db, w.approver, "District Manager", document.id, "Managers coach it.", TODAY);
    expect(prepareOverdueNotices(w.db, "2027-01-15")).toBe(1);
    expect(outbox(w.db)[0]).toMatchObject({ to_name: "Mona Adel", body: expect.stringContaining("Laila Mansour: ") });
    expect(outbox(w.db)[0].body).not.toContain("Ahmed Samir");
  });

  it("TR-25 the line manager says when a person on leave is back; what was due before is due that day, and the first day stays", async () => {
    const w = await makeWorld();
    pvSop(w);
    const other = effectiveDocument(w, { title: "Field coaching" });
    addToMatrix(w.db, w.approver, "Medical Representative", other.document.id, "Every rep is coached.", "2027-01-20");
    expect(mayBeOnLeave(w.db, w.dm).map((u) => u.name)).toEqual(["Ahmed Samir", "Rania Fathy"]);
    expect(onLeave(w.db, w.dm, w.rep.id, "2027-02-01", "2027-01-10")).toMatchObject({ person: { name: "Ahmed Samir" }, moved: 1 });
    const mine = trainingOf(w.db, w.rep.id);
    expect(mine.map((t) => t.due_on).sort()).toEqual(["2027-02-01", "2027-02-19"]);
    const moved = mine.find((t) => t.due_on === "2027-02-01")!;
    expect(leavesOf(w.db, moved.id)).toMatchObject([{ was_due: "2027-01-13", back_on: "2027-02-01", by_name: "Laila Mansour" }]);
    // Nobody is told of a delay that was agreed, and somebody is when the new day passes too.
    prepareOverdueNotices(w.db, "2027-01-15");
    expect(outbox(w.db)[0].body).not.toContain("Ahmed Samir");
    prepareOverdueNotices(w.db, "2027-02-02");
    expect(outbox(w.db).find((n) => n.to_name === "Laila Mansour")!.body).toContain("Ahmed Samir: PVS001 issue 01: Handling of adverse event reports, due 2027-02-01");
    expect(w.db.prepare("SELECT summary, actor_name, reason FROM audit_events WHERE action = 'Training moved for a leave'").get()).toEqual({
      summary: "Ahmed Samir is on leave until 01 Feb 2027: 1 training item due before that day is due on it.", actor_name: "Laila Mansour", reason: "On leave.",
    });
    expect(() => w.db.exec("UPDATE training_leaves SET was_due = '2027-01-01'")).toThrow(/never changed/);
    expect(() => w.db.exec("DELETE FROM training_leaves")).toThrow(/never deleted/);
  });

  it("TR-25 nobody moves their own training, another team's, what is signed, or a day too far", async () => {
    const w = await makeWorld();
    pvSop(w);
    for (const u of [w.rep, w.rep2, w.author, w.reviewer]) expect(() => onLeave(w.db, u, w.rep.id, "2027-02-01", TODAY), u.name).toThrow(/line manager, or Quality/);
    expect(mayBeOnLeave(w.db, w.rep)).toEqual([]);
    for (const u of [w.dm, w.controller]) expect(() => onLeave(w.db, u, u.id, "2027-02-01", TODAY), u.name).toThrow(/line manager, or Quality/);
    for (const day of ["", "2027-02-31", TODAY, "2026-12-01"]) expect(() => onLeave(w.db, w.dm, w.rep.id, day, TODAY), day).toThrow(/after today/);
    expect(() => onLeave(w.db, w.dm, w.rep.id, addDays(TODAY, LONGEST_LEAVE + 1), TODAY)).toThrow(/at most 120 days/);
    // Back before anything is due: nothing changes, and nothing is written.
    expect(() => onLeave(w.db, w.dm, w.rep.id, "2026-12-20", TODAY)).toThrow(/nothing was changed/);
    await givePassword(w, w.rep);
    await confirmRead(w.db, w.fresh(w.rep), trainingOf(w.db, w.rep.id)[0].id, PASSWORD);
    expect(() => onLeave(w.db, w.dm, w.rep.id, "2027-02-01", TODAY)).toThrow(/nothing was changed/);
    // Quality may, for anyone but themselves.
    expect(onLeave(w.db, w.controller, w.rep2.id, "2027-02-01", TODAY).moved).toBe(1);
    expect(auditActions(w.db).filter((a) => a === "Training moved for a leave")).toHaveLength(1);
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
    expect(trainingOf(w.db, w.rep.id)[0]).toMatchObject({ kind: "external", status: "done", file_sha256: scan, done_at: "2026-11-01T22:00:00.000Z" });
    const induction = w.db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (?, 'induction', 'Induction', 'x', '2026-12-30', 'open')").run(w.rep.id);
    completeByQuality(w.db, w.approver, Number(induction.lastInsertRowid), "2026-12-10", scan, "Induction day held by HR and PV.");
    expect(trainingOf(w.db, w.rep.id).find((t) => t.kind === "induction")).toMatchObject({ status: "done", statement: "Induction day held by HR and PV." });
  });

  it("TR-07 TR-10 TR-11 Quality never records, marks or corrects their own training: another person in Quality does", async () => {
    const w = await makeWorld();
    const induction = Number(w.db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (?, 'induction', 'Induction', ?, '2026-12-30', 'open')").run(w.approver.id, `${TODAY}T08:00:00.000Z`).lastInsertRowid);
    expect(() => completeByQuality(w.db, w.approver, induction, "2026-12-10", null, "")).toThrow("This is your own training. Another person in Quality records that you completed it.");
    expect(() => attachExternal(w.db, w.approver, w.approver.id, "Lead auditor course", "2026-11-02", null)).toThrow("This is your own training record. Another person in Quality adds the training you had outside AEGIS.");
    expect(trainingOf(w.db, w.approver.id)).toMatchObject([{ kind: "induction", status: "open" }]);
    completeByQuality(w.db, w.controller, induction, "2026-12-10", null, "");
    attachExternal(w.db, w.controller, w.approver.id, "Lead auditor course", "2026-11-02", null);
    expect(trainingOf(w.db, w.approver.id).map((t) => [t.kind, t.status])).toEqual([["external", "done"], ["induction", "done"]]);
    // Nor marks their own assessment, nor corrects their own record.
    const course = Number(w.db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (?, 'induction', 'GMP basics', ?, '2026-12-30', 'open')").run(w.approver.id, `${TODAY}T08:00:00.000Z`).lastInsertRowid);
    expect(() => recordAssessment(w.db, w.approver, course, 90)).toThrow("This is your own assessment. Another person in Quality records its score.");
    expect(() => correctEntry(w.db, w.approver, induction, "Held in the training room.", "Asked for by Quality.")).toThrow("This is your own training record. Another person in Quality corrects it.");
    expect(trainingOf(w.db, w.approver.id).filter((t) => t.kind === "correction" || t.score !== null)).toEqual([]);
    recordAssessment(w.db, w.controller, course, 90);
    correctEntry(w.db, w.controller, induction, "Held in the training room.", "Asked for by Quality.");
    expect(trainingOf(w.db, w.approver.id).filter((t) => t.kind === "correction" || t.score !== null)).toHaveLength(2);
  });

  it("GEN-03 TR-11 a day held is stored as that day in Cairo and shown as a date; a signature keeps its moment", async () => {
    const w = await makeWorld();
    pvSop(w);
    await givePassword(w, w.rep);
    const [read] = trainingOf(w.db, w.rep.id);
    await confirmRead(w.db, w.rep, read.id, PASSWORD, Date.parse("2026-12-14T09:30:00Z"));
    attachExternal(w.db, w.approver, w.rep.id, "Pharmacovigilance awareness, classroom", "2026-11-02", null);
    attachExternal(w.db, w.approver, w.rep.id, "First aid, summer course", "2026-07-15", null);
    const induction = Number(w.db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (?, 'induction', 'Induction', ?, '2026-12-30', 'open')").run(w.rep.id, `${TODAY}T08:00:00.000Z`).lastInsertRowid);
    completeByQuality(w.db, w.approver, induction, "2026-12-10", null, "");
    // An entry written before this release held midnight UTC. TR-10 locks it, so it is read as it is, never rewritten.
    w.db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status, done_at, statement) VALUES (?, 'external', 'Fire safety, older entry', '2026-10-06T09:00:00.000Z', '2026-10-05', 'done', '2026-10-05T00:00:00.000Z', 'Held.')").run(w.rep.id);
    correctEntry(w.db, w.approver, read.id, "Read during the classroom session.", "The rep asked for the session to be noted.");

    const record = trainingOf(w.db, w.rep.id);
    const row = (start: string) => record.find((r) => r.title.startsWith(start))!;
    expect(row("Pharmacovigilance").done_at).toBe("2026-11-01T22:00:00.000Z"); // midnight in Cairo, winter
    expect(row("First aid").done_at).toBe("2026-07-14T21:00:00.000Z"); // midnight in Cairo, summer time
    expect(row("Induction").done_at).toBe("2026-12-09T22:00:00.000Z");
    // The night the clock moves forward at midnight (the last Friday of April) has no 00:00: its first minute is taken.
    for (const day of ["2026-04-24", "2026-10-29", "2026-10-30", "2027-01-01"]) expect(cairoDay(heldOnAt(day))).toBe(day);
    const shown = {
      "Pharmacovigilance": "02 Nov 2026", "First aid": "15 Jul 2026", "Induction": "10 Dec 2026", "Fire safety": "05 Oct 2026",
      "PVS001": "14 Dec 2026, 11:30 Cairo time",
    };
    for (const [start, text] of Object.entries(shown)) expect(showCompleted(row(start)), start).toBe(text);
    const correction = row("Correction");
    expect(showCompleted(correction)).toMatch(/^\d{2} \w{3} \d{4}, \d{2}:\d{2} Cairo time$/);

    // The same reading on every paper that shows the record: the report, the Word copy and the person's own copy.
    const cells = runReport(w.db, w.rep, "my-training", "", TODAY)!.rows.map((r) => r.cells);
    for (const [start, text] of Object.entries(shown)) expect(cells.find((c) => c[0].startsWith(start))![3], start).toBe(text);
    const word = docxPart(listWordCopy(w.db, w.approver, { kind: "training-record", hrId: w.rep.hr_id }).bytes, "word/document.xml");
    const words = [...word.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]);
    for (const text of Object.values(shown)) expect(words, text).toContain(text);
    expect(word).not.toMatch(/(Nov|Jul|Dec) 2026, 00:00|Oct 2026, 02:00/);
    const csv = Buffer.from(unzip(ownCopy(w.db, w.dataDir, w.rep, "device").bytes).find((e) => e.name === "my-training-record.csv")!.bytes).toString("utf8").split("\r\n");
    for (const [start, text] of Object.entries(shown)) expect(csv.find((l) => l.startsWith(`"${start}`)), start).toContain(`"${text}"`);
  });

  it("TR-02 approval assigns no one when the matrix does not name the document", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    approve(w, issue.id);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM training").get()).toEqual({ n: 0 });
  });
});
