import { describe, expect, it } from "vitest";
import { openComplaint } from "../src/lib/complaint-work.ts";
import { attachDraftFile, createDocument, recordReview, reviewsOf, sendForReview } from "../src/lib/documents.ts";
import { homeFor, reportedBy } from "../src/lib/home.ts";
import { notMine, passing } from "../src/lib/not-mine.ts";
import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { addDays, cairoMinute } from "../src/lib/time.ts";
import { allWorkOf, todoFor } from "../src/lib/todo.ts";
import { openDesk } from "../src/lib/one-owner.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { actorOf, disableUser, type User } from "../src/lib/users.ts";
import { effectiveDocument, givePassword, lastAuditOf, makeWorld, storePdf, TODAY, wrongHands, type World } from "./helpers.ts";

const MORNING = `${TODAY}T08:00:00.000Z`;

/** What one person has to do, and what they read of others: the kind of each line and what it says. The yearly work of running AEGIS is left out. */
const has = (w: World, u: User, day = TODAY) => todoFor(w.db, w.fresh(u), day).filter((i) => i.group === "incoming" && !["System", "Access"].includes(i.module)).map((i) => i.key.split(":")[0]);
const reads = (w: World, u: User, day = TODAY) => todoFor(w.db, w.fresh(u), day).filter((i) => i.group === "outgoing").map((i) => i.detail);
const keyOf = (w: World, u: User, kind: string, day = TODAY) => todoFor(w.db, w.fresh(u), day).find((i) => i.key.startsWith(`${kind}:`))!.key;

/** An SOP whose draft is ready: any of Document Control may send it. */
function ready(w: World) {
  const { document, issue } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Control of SOPs", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
  attachDraftFile(w.db, w.author, issue.id, storePdf(w, "draft"));
  return { document, issue };
}

/** A complaint in which somebody was harmed, just told to Quality. */
const harmed = (w: World, at = MORNING) => openComplaint(w.db, w.rep, {
  title: "Rash after the second tablet", details: "The patient stopped taking it.", ownRef: "", ownerId: 0, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000",
  product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "In Giza", safety: "harm", safetyDetail: "A rash on both arms.", sample: "none", urgent: false, receivedAt: cairoMinute(at), receiverId: 0, passedAt: "", number: "",
}, at);

describe("GEN-14 one person has each piece of work", () => {
  it("GEN-14 what several people may do stands before one of them, and the others read who has it", async () => {
    const w = await makeWorld();
    const { issue } = ready(w);
    // Three of them may send it: the controller, whose record it is, has it.
    for (const u of [w.controller, w.admin, w.admin2]) expect(allWorkOf(w.db, u, TODAY).filter((i) => i.key === `send:${issue.id}`).map((i) => i.group), u.name).toEqual(["incoming"]);
    expect([has(w, w.controller), has(w, w.admin), has(w, w.admin2)]).toEqual([["send"], [], []]);
    expect(reads(w, w.admin)).toEqual(["With Mona Adel: Draft ready to send for review"]);
    // Whoever waits for it reads the name too, never the name of an office.
    expect(reads(w, w.author)).toEqual(["With Mona Adel, to send for review"]);
    expect(wrongHands(w.db, TODAY)).toEqual([]);
    // Nobody loses a right by it: a System Administrator still sends it from its page.
    sendForReview(w.db, w.admin, issue.id, [w.reviewer.id], TODAY);
    expect(has(w, w.reviewer)).toEqual(["review"]);
  });

  it("GEN-14 work is given to someone who can sign in, and goes to another the day its owner leaves", async () => {
    const w = await makeWorld();
    ready(w);
    const sends = () => [w.controller, w.admin, w.admin2].filter((u) => has(w, u).includes("send")).map((u) => u.name);
    for (const u of [w.controller, w.admin]) w.db.prepare("UPDATE users SET password_hash = NULL WHERE id = ?").run(u.id);
    await givePassword(w, w.admin2);
    expect(sends()).toEqual(["Tarek Selim"]);
    await givePassword(w, w.controller);
    expect(sends()).toEqual(["Mona Adel"]);
    disableUser(w.db, actorOf(w.admin), w.controller.id, TODAY, "Left the company.");
    expect(sends()).toEqual(["Tarek Selim"]);
    expect(wrongHands(w.db, TODAY)).toEqual([]);
    // The same for someone who has it by name and holds no role: a handler who left hands it to Quality.
    await givePassword(w, w.rep);
    const follows = () => openDesk(w.db).whose("issue:1", { right: "manageIssues", people: [w.rep.id], first: [w.rep.id] }).owner?.name;
    expect(follows()).toBe("Ahmed Samir");
    disableUser(w.db, actorOf(w.admin), w.rep.id, TODAY, "Left the company.");
    expect(follows()).toBe("Youssef Kamal");
  });

  it("GEN-14 AC-16 work leaves a locked account for the next person, passed on or not, and is back when it is unlocked", async () => {
    const w = await makeWorld();
    ready(w);
    for (const u of [w.controller, w.admin, w.admin2]) await givePassword(w, u);
    const locked = (u: User, on: number) => w.db.prepare("UPDATE users SET locked = ? WHERE id = ?").run(on, u.id);
    const sends = () => [w.controller, w.admin, w.admin2].filter((u) => has(w, u).includes("send")).map((u) => u.name);
    expect(sends()).toEqual(["Mona Adel"]);
    locked(w.controller, 1);
    expect(sends()).toEqual(["Hana Mostafa"]);
    locked(w.controller, 0);
    expect(sends()).toEqual(["Mona Adel"]);
    notMine(w.db, w.controller, { item: keyOf(w, w.controller, "send"), reason: "", personId: w.admin2.id }, TODAY);
    expect(sends()).toEqual(["Tarek Selim"]);
    locked(w.admin2, 1);
    expect(sends()).toEqual(["Mona Adel"]);
    expect(wrongHands(w.db, TODAY)).toEqual([]);
    // When nobody can sign in, it still stands before someone.
    for (const u of [w.controller, w.admin]) locked(u, 1);
    expect(sends()).toHaveLength(1);
  });

  it("GEN-06 harm to a patient stands first on Home, before what is already late", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    addToMatrix(w.db, w.approver, "QA Specialist", document.id, "Needed for the job.", TODAY);
    // The training ran late long before the harm was told, so neither the late nor the soonest day puts the harm first.
    const day = addDays(TODAY, 90);
    const id = harmed(w, `${day}T08:00:00.000Z`);
    const [first, ...others] = homeFor(w.db, w.fresh(w.controller), day).now;
    expect([first.key.startsWith("cp:"), first.key.split(":")[1], first.first]).toEqual([true, String(id), 0]);
    expect(others.some((i) => i.key.startsWith("training:") && i.urgent)).toBe(true);
    expect(wrongHands(w.db, day)).toEqual([]);
  });
});

describe("GEN-06 what a person reported", () => {
  it("GEN-06 GEN-14 it is read with the one who has its next step, not with the one who follows it", async () => {
    const w = await makeWorld();
    const id = harmed(w);
    expect(w.db.prepare("SELECT o.name FROM qa_records r JOIN users o ON o.id = r.owner_id WHERE r.id = ?").get(id)).toEqual({ name: "Ahmed Samir" });
    expect(reportedBy(w.db, w.fresh(w.rep), TODAY).map((r) => r.who)).toEqual(["Mona Adel"]);
  });
});

describe("GEN-15 Not mine", () => {
  it("GEN-15 AT-01 shared work goes to the next person or to the one named, goes round before it comes back, and its due day stands", async () => {
    const w = await makeWorld();
    const { document } = ready(w);
    for (const u of [w.admin, w.admin2]) await givePassword(w, u);
    const key = keyOf(w, w.controller, "send");
    const p = passing(w.db, w.controller, key, TODAY)!;
    expect([p.way, p.people.map((u) => u.name)]).toEqual(["shared", ["Hana Mostafa", "Tarek Selim"]]);
    notMine(w.db, w.controller, { item: key, reason: "", personId: w.admin2.id }, TODAY);
    expect([has(w, w.controller), has(w, w.admin), has(w, w.admin2)]).toEqual([[], [], ["send"]]);
    expect(todoFor(w.db, w.admin2, TODAY).find((i) => i.key === key)).toMatchObject({ note: "From Mona Adel: This is for Tarek Selim.", due: p.item.due, since: p.item.since });
    expect(todoFor(w.db, w.controller, TODAY).find((i) => i.key === key)).toMatchObject({ detail: "With Tarek Selim: Draft ready to send for review", note: "You passed it on: This is for Tarek Selim." });
    expect(lastAuditOf(w.db, "Work passed on")).toMatchObject({ actor_name: "Mona Adel", entity: "document", entity_ref: document.code, summary: 'Mona Adel passed "QAS001 Control of SOPs" (Draft ready to send for review) on to Tarek Selim.', reason: "This is for Tarek Selim." });
    // The next one who has not said it yet comes first; the one who said it comes last.
    expect(passing(w.db, w.admin2, key, TODAY)!.people.map((u) => u.name)).toEqual(["Hana Mostafa", "Mona Adel"]);
    notMine(w.db, w.admin2, { item: key, reason: "I do not follow this one." }, TODAY);
    expect(has(w, w.admin)).toEqual(["send"]);
    expect(wrongHands(w.db, TODAY)).toEqual([]);
  });

  it("GEN-15 a person's own work goes back to whoever gave it, who sends it back, and the work itself stays open", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Needed for the job.", TODAY);
    const key = keyOf(w, w.rep, "training");
    const due = todoFor(w.db, w.rep, TODAY).find((i) => i.key === key)!.due;
    const p = passing(w.db, w.rep, key, TODAY)!;
    expect([p.way, p.people[0].name]).toEqual(["own", "Mona Adel"]);
    expect(() => notMine(w.db, w.rep, { item: key, reason: "no" }, TODAY)).toThrow(/Say in a few words/);
    notMine(w.db, w.rep, { item: key, reason: "I moved to the office last month." }, TODAY);
    expect([has(w, w.rep), reads(w, w.rep)]).toEqual([[], ["With Mona Adel: Read it and confirm"]]);
    const back = todoFor(w.db, w.controller, TODAY).find((i) => i.key.startsWith("back:"))!;
    expect(back).toMatchObject({ title: "Ahmed Samir: QAS001 issue 01: Preparation and control of SOPs", detail: "Ahmed Samir says it is not theirs. Give it to the right person, or send it back", note: "I moved to the office last month.", due, opens: "/training/matrix" });
    // Nothing in the training itself changed: it is open, and it still blocks what overdue training blocks (TR-20).
    expect(w.db.prepare("SELECT status, due_on FROM training WHERE user_id = ? AND id = ?").get(w.rep.id, Number(key.split(":")[1]))).toEqual({ status: "open", due_on: due });
    expect(wrongHands(w.db, TODAY)).toEqual([]);
    expect(passing(w.db, w.controller, back.key, TODAY)).toMatchObject({ way: "back" });
    expect(() => notMine(w.db, w.controller, { item: back.key, reason: "" }, TODAY)).toThrow("Say in a few words why it is theirs.");
    notMine(w.db, w.controller, { item: back.key, reason: "Every representative reads it." }, TODAY);
    expect([has(w, w.rep), has(w, w.controller)]).toEqual([["training"], []]);
    expect(todoFor(w.db, w.rep, TODAY).find((i) => i.key === key)!.note).toBe("Mona Adel sent it back to you: Every representative reads it.");
    expect(wrongHands(w.db, TODAY)).toEqual([]);
  });

  it("GEN-15 DC-32 a review given back is one line with whoever names another reviewer, and it comes back when that person can no longer act", async () => {
    const w = await makeWorld();
    const { issue } = ready(w);
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    const key = keyOf(w, w.reviewer, "review");
    notMine(w.db, w.reviewer, { item: key, reason: "It is about stores, not about safety." }, TODAY);
    const late = addDays(TODAY, 20);
    expect(has(w, w.controller, late)).toEqual(["back"]);
    expect(has(w, w.reviewer, late)).toEqual([]);
    expect(todoFor(w.db, w.controller, late).find((i) => i.key.startsWith("back:"))!.opens).toBe("/documents/QAS001");
    // The answer itself is never blocked by it.
    recordReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    expect(has(w, w.controller, late)).toEqual(["approve"]);
    expect(wrongHands(w.db, late)).toEqual([]);

    const again = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Second one", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-2" }).issue;
    attachDraftFile(w.db, w.author, again.id, storePdf(w, "second"));
    sendForReview(w.db, w.controller, again.id, [w.reviewer.id], TODAY);
    notMine(w.db, w.reviewer, { item: keyOf(w, w.reviewer, "review"), reason: "Not my department at all." }, TODAY);
    disableUser(w.db, actorOf(w.admin), w.controller.id, TODAY, "Left the company.");
    expect(has(w, w.reviewer)).toEqual(["review"]);
    expect(wrongHands(w.db, TODAY)).toEqual([]);
  });

  it("GEN-15 harm to a patient passed on stays with both, until one of them does it", async () => {
    const w = await makeWorld();
    const id = harmed(w);
    for (const u of [w.admin, w.admin2]) await givePassword(w, u);
    const mine = todoFor(w.db, w.controller, TODAY).find((i) => i.key.startsWith(`cp:${id}:`))!;
    notMine(w.db, w.controller, { item: mine.key, reason: "", personId: w.admin.id }, TODAY);
    for (const u of [w.controller, w.admin]) expect(todoFor(w.db, u, TODAY).filter((i) => i.key === mine.key).map((i) => i.group), u.name).toEqual(["incoming"]);
    expect(todoFor(w.db, w.controller, TODAY).find((i) => i.key === mine.key)!.note).toBe("With Hana Mostafa too, until one of you does it");
    // Passed on once more, it leaves nobody who had it.
    notMine(w.db, w.admin, { item: mine.key, reason: "", personId: w.admin2.id }, TODAY);
    for (const u of [w.controller, w.admin, w.admin2]) expect(todoFor(w.db, u, TODAY).filter((i) => i.key === mine.key).map((i) => i.group), u.name).toEqual(["incoming"]);
    expect(todoFor(w.db, w.controller, TODAY).find((i) => i.key === mine.key)!.note).toBe("With Tarek Selim too, until one of you does it");
  });

  it("GEN-15 AC-16 work is never offered to someone who cannot sign in, and never waits with them, while another can", async () => {
    const w = await makeWorld();
    const { issue } = ready(w);
    for (const u of [w.controller, w.admin, w.reviewer]) await givePassword(w, u);
    // Tarek Selim may send it, and has not set a password yet: he is not among the names, and "the next one" is never him.
    const key = keyOf(w, w.controller, "send");
    expect(passing(w.db, w.fresh(w.controller), key, TODAY)!.people.map((u) => u.name)).toEqual(["Hana Mostafa"]);
    expect(() => notMine(w.db, w.fresh(w.controller), { item: key, reason: "", personId: w.admin2.id }, TODAY)).toThrow("Tarek Selim cannot do this work. Choose one of the names shown.");
    notMine(w.db, w.fresh(w.controller), { item: key, reason: "", personId: w.admin.id }, TODAY);
    expect(passing(w.db, w.fresh(w.admin), key, TODAY)!.people.map((u) => u.name)).toEqual(["Mona Adel"]);
    // A review given back to someone whose account is locked afterwards is its reviewer's again, who gives it to another.
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    const review = keyOf(w, w.reviewer, "review");
    notMine(w.db, w.fresh(w.reviewer), { item: review, reason: "It is about stores, not about safety." }, TODAY);
    expect([has(w, w.reviewer), has(w, w.controller)]).toEqual([[], ["back"]]);
    w.db.prepare("UPDATE users SET locked = 1 WHERE id = ?").run(w.controller.id);
    expect([has(w, w.reviewer), has(w, w.controller)]).toEqual([["review"], []]);
    expect(passing(w.db, w.fresh(w.reviewer), review, TODAY)!.people.map((u) => u.name)).toEqual(["Hana Mostafa"]);
    // Late by now, it is a line for the rest of Document Control too, not hidden behind the one who cannot open it.
    expect(has(w, w.admin, addDays(TODAY, 40))).toContain("replace");
    expect(wrongHands(w.db, TODAY)).toEqual([]);
  });

  it("GEN-15 AC-07 nobody passes what is not on their own list, to someone who may not do it, or for nothing at all", async () => {
    const w = await makeWorld();
    ready(w);
    for (const u of [w.admin, w.admin2]) await givePassword(w, u);
    const key = keyOf(w, w.controller, "send");
    expect(passing(w.db, w.admin, key, TODAY)).toBeNull();
    expect(() => notMine(w.db, w.rep, { item: key, reason: "Not mine at all." }, TODAY)).toThrow("This is no longer in your list, or nobody else can do it.");
    expect(() => notMine(w.db, w.controller, { item: key, reason: "", personId: w.rep.id }, TODAY)).toThrow("Ahmed Samir cannot do this work. Choose one of the names shown.");
    expect(() => notMine(w.db, w.controller, { item: key, reason: "x" }, TODAY)).toThrow(/Say in a few words/);
    expect(() => notMine(w.db, w.controller, { item: key, reason: "x".repeat(501) }, TODAY)).toThrow(/at most 500/);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM work_passes").get()).toEqual({ n: 0 });
  });

  it("GEN-15 ST-03 what a person said is never changed and never deleted", async () => {
    const w = await makeWorld();
    ready(w);
    for (const u of [w.admin, w.admin2]) await givePassword(w, u);
    notMine(w.db, w.controller, { item: keyOf(w, w.controller, "send"), reason: "", personId: w.admin.id }, TODAY);
    expect(() => w.db.prepare("UPDATE work_passes SET reason = 'another reason'").run()).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM work_passes").run()).toThrow(/never deleted/);
  });
});
