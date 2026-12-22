import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changedSince } from "../src/lib/compare.ts";
import {
  attachDraftFile, cancelDocument, correctChangeSummary, correctTitle, getIssue, isReviewerOf, latestRound, openIssue, openRevision, recordApproval, reviewsOf, sendForReview, type Approval,
} from "../src/lib/documents.ts";
import { beforeTheDay, confirmSignature, decideEffect, runEffectiveSwitch, signatureToConfirm, unsigned } from "../src/lib/effect-day.ts";
import { filesDir } from "../src/lib/files.ts";
import { nightSteps } from "../src/lib/night.ts";
import {
  addForm, canSendBack, createWithForms, recordPackApproval, recordPackReview, requestSigned, sendBack, sendPack, stageOf, whereItStands,
} from "../src/lib/pack.ts";
import { runReport } from "../src/lib/reports.ts";
import {
  answerBefore, answeredBefore, canSettle, decisionsOf, papersToMake, replaceReviewer, replyBefore, reviewersFor, settleComments, silentReviews, suggestedReviewers, whatIsReadTogether,
} from "../src/lib/review-round.ts";
import { makeEffectiveCopy, makeMissingCopies, makeSopPdf, saveSopText, type SopText } from "../src/lib/sop-text.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { cairoDay } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { addToMatrix, confirmRead, trainingOf } from "../src/lib/training.ts";
import { actorOf, createUser, disableUser, getUser, grantRole, type Role, type User } from "../src/lib/users.ts";
import { sopPaperHtml } from "../src/paper/paper.ts";
import { approve, auditActions, beforeSchema24, effectiveDocument, givePassword, lastAudit, makeWorld, NOBODYS_JOB, PASSWORD, pdfBytes, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

/**
 * Step 2 of the approved design (22 December 2026): what was reviewed is what is approved, a silent reviewer is replaced,
 * comments come back to the author by themselves, and nobody works to an SOP they were never trained on by accident.
 * TODAY is Monday 14 December 2026; five working days on is Monday 21 December.
 */
const DUE = "2026-12-21";
const clock = (day: string, time = "10:00") => vi.setSystemTime(new Date(`${day}T${time}:00.000+02:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(TODAY);
});
afterEach(() => vi.useRealTimers());

const FULL: SopText = {
  purpose: "To keep the samples cold.", scope: "Every sample fridge.", definitions: [], abbreviations: [],
  responsibilities: [{ role: "QA Specialist", duties: "- Reads the fridge" }], procedure: [{ heading: "Read the fridge", text: "1. Read the fridge every morning.\n2. Write the reading in the log." }], references: [], appendices: [],
};
const CHANGED: SopText = { ...FULL, procedure: [{ heading: "Read the fridge", text: "1. Read the fridge every morning and every evening.\n2. Write the reading in the log." }] };

const print = async (html: string) => pdfBytes(`paper ${html.length} ${Math.random()}`);
const paper = (w: World, issueId: number, reviewers?: number[], by: User = w.controller) => makeSopPdf(w.db, by, issueId, w.dataDir, (f, t, at) => sopPaperHtml(f, t, at), print, reviewers);
const papersNow = async (w: World, issueId: number) => {
  for (const p of papersToMake(w.db, issueId)) await paper(w, p.issue.id);
};

/** An SOP written in AEGIS with one form as a PDF, sent to these reviewers. */
async function underReview(w: World, reviewers: User[] = [w.reviewer, w.controller], text: SopText = FULL) {
  const made = createWithForms(w.db, w.controller, {
    type: "SOP", department: "QA", title: "Cold storage of samples", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY),
  }, ["Fridge log"]);
  const form = openIssue(w.db, made.forms[0].id)!;
  saveSopText(w.db, w.author, made.issue.id, text);
  attachDraftFile(w.db, w.author, form.id, storePdf(w, "fridge log"));
  const ids = reviewers.map((r) => r.id);
  await paper(w, made.issue.id, ids);
  sendPack(w.db, w.controller, made.issue.id, ids, cairoDay());
  return { document: made.document, form: made.forms[0], id: made.issue.id, formId: form.id };
}
/** The reviewer answers on the document as it is now. */
const says = (w: World, issueId: number, by: User, comments = "") =>
  recordPackReview(w.db, by, latestRound(w.db, issueId).find((r) => r.reviewer_id === by.id)!.id, comments ? "comments" : "no_comments", comments, whatIsReadTogether(w.db, issueId));
const approval = (w: World, more: Partial<Approval> = {}): Approval => ({ approverId: w.approver.id, approvedOn: cairoDay(), effectiveDate: cairoDay(), scanHash: storePdf(w, `signed ${Math.random()}`), jobTitles: [NOBODYS_JOB], ...more });
const person = (w: World, hrId: string, name: string, jobTitle: string, roles: Role[] = [], joinedOn = "2025-01-05"): User => {
  const u = createUser(w.db, actorOf(w.admin), { hrId, name, jobTitle, managerHrId: null, joinedOn }, "Account for the test suite.");
  for (const r of roles) grantRole(w.db, w.admin, u.id, r, "Role for the test suite.");
  if (roles.length) w.db.prepare("UPDATE users SET password_hash = 'set before the test' WHERE id = ?").run(u.id);
  return getUser(w.db, u.id)!;
};
const work = (w: World, u: User, today = cairoDay()) => todoFor(w.db, u, today).filter((t) => t.module === "Documents").map((t) => [t.key.split(":")[0], t.group, t.detail]);
const status = (w: World, id: number) => getIssue(w.db, id)!.status;

describe("what was reviewed is what is approved (DC-31)", () => {
  const changes: [string, (w: World, r: Awaited<ReturnType<typeof underReview>>) => unknown, string][] = [
    ["its text", (w, r) => saveSopText(w.db, w.author, r.id, CHANGED), "Its text was changed"],
    ["its title", (w, r) => correctTitle(w.db, w.controller, r.id, "Cold storage of medical samples", "The title names the samples."), "Its title was corrected"],
    ["its line in the change history", (w, r) => correctChangeSummary(w.db, w.controller, r.id, "First issue, for the two sample fridges.", "The line says what it is."), "Its line in the change history was corrected"],
    ["its PDF", (w, r) => attachDraftFile(w.db, w.author, r.id, storePdf(w, "typed outside AEGIS")), "Its PDF was replaced"],
    ["the PDF of its form", (w, r) => attachDraftFile(w.db, w.author, r.formId, storePdf(w, "another log")), "Its PDF was replaced"],
    ["the title of its form", (w, r) => correctTitle(w.db, w.controller, r.formId, "Log of the sample fridge", "The title names the fridge."), "Its title was corrected"],
    ["the forms it has", (w, r) => cancelDocument(w.db, w.approver, r.form.code, "QAS001-F01 of today", "The log is not needed."), "was cancelled"],
  ];
  it.each(changes)("DC-31 a change to %s after a reviewer answered ends that answer and asks the same people again", async (_, change, why) => {
    const w = await makeWorld();
    const r = await underReview(w);
    says(w, r.id, w.reviewer);
    clock("2026-12-16");
    change(w, r);
    const rows = reviewsOf(w.db, r.id);
    // The answer given stays as it was, marked as no longer counting; the one never given moves to the new round.
    expect(rows.filter((x) => x.round === 1).map((x) => [x.reviewer_name, x.outcome, x.ended])).toEqual([["Mona Adel", null, "carried"], ["Salma Hegazy", "no_comments", "cancelled"]]);
    expect(rows.find((x) => x.ended === "cancelled")!.ended_why).toContain(why);
    // Who had answered gets the full time again; who had not keeps the day they were given.
    expect(latestRound(w.db, r.id).map((x) => [x.reviewer_name, x.round, x.due_on, x.outcome])).toEqual([["Mona Adel", 2, DUE, null], ["Salma Hegazy", 2, "2026-12-23", null]]);
    expect(auditActions(w.db)).toContain("Review asked again");
    // One answer covers the pack, so it is ended on the form as well.
    if (status(w, r.formId) === "in_review") expect(latestRound(w.db, r.formId).map((x) => [x.reviewer_name, x.round])).toEqual([["Mona Adel", 2], ["Salma Hegazy", 2]]);
    expect(work(w, w.reviewer)).toEqual([["review", "incoming", "Changed since you answered. Read what changed and answer again"]]);
    expect(() => recordPackApproval(w.db, w.controller, r.id, approval(w))).toThrow(/Every reviewer must record their review first/);
  });

  it("DC-31 the same text saved again, or its paper made again, is no change; and before anyone answered nobody is asked again", async () => {
    const w = await makeWorld();
    const r = await underReview(w);
    saveSopText(w.db, w.author, r.id, CHANGED);
    expect(reviewsOf(w.db, r.id).map((x) => x.round)).toEqual([1, 1]);
    await papersNow(w, r.id);
    says(w, r.id, w.reviewer);
    expect(saveSopText(w.db, w.author, r.id, CHANGED).saved).toBe(false);
    await paper(w, r.id);
    expect(latestRound(w.db, r.id).map((x) => [x.round, x.outcome])).toEqual([[1, null], [1, "no_comments"]]);
    says(w, r.id, w.controller);
    recordPackApproval(w.db, w.controller, r.id, approval(w));
    expect([status(w, r.id), status(w, r.formId)]).toEqual(["effective", "effective"]);
  });

  it("DC-31 an answer is on what the reviewer opened: a page left open over a change records nothing", async () => {
    const w = await makeWorld();
    const r = await underReview(w);
    const [mine] = latestRound(w.db, r.id).filter((x) => x.reviewer_id === w.reviewer.id);
    const opened = whatIsReadTogether(w.db, r.id);
    saveSopText(w.db, w.author, r.id, CHANGED);
    await papersNow(w, r.id);
    expect(() => recordPackReview(w.db, w.reviewer, mine.id, "no_comments", "", opened)).toThrow(/was changed after you opened it, so your answer was not recorded/);
    expect(latestRound(w.db, r.id).every((x) => !x.responded_at)).toBe(true);
    says(w, r.id, w.reviewer);
    expect(JSON.parse(lastAudit(w.db).after_json as string).read).toMatch(/^[0-9a-f]{64}$/);
  });

  it("DC-31 nobody answers or signs while the paper says what the document said before, and its author is told to make it", async () => {
    const w = await makeWorld();
    const r = await underReview(w);
    correctTitle(w.db, w.controller, r.id, "Cold storage of medical samples", "The title names the samples.");
    expect(papersToMake(w.db, r.id).map((p) => p.doc.code)).toEqual([r.document.code]);
    expect(() => says(w, r.id, w.reviewer)).toThrow(/Its paper is made again first/);
    // Either of them may make it: its author has it, and Document Control reads who has it (GEN-14).
    const asked = `The paper of ${r.document.code} is to be made again, then its reviewers can answer`;
    expect(work(w, w.author)).toContainEqual(["paper", "incoming", asked]);
    expect(work(w, w.controller)).toContainEqual(["paper", "outgoing", `With Dina Lotfy: ${asked}`]);
    await papersNow(w, r.id);
    says(w, r.id, w.reviewer);
    expect(work(w, w.author).some(([k]) => k === "paper")).toBe(false);
  });

  it("DC-31 an answer recorded before AEGIS kept what it was given on does not carry an approval: it is opened and sent again", async () => {
    const w = await makeWorld();
    const r = await underReview(w);
    const { sql } = w.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'reviews_answered_locked'").get() as { sql: string };
    for (const u of [w.reviewer, w.controller]) says(w, r.id, u);
    w.db.exec("DROP TRIGGER reviews_answered_locked; UPDATE reviews SET read_sha256 = NULL");
    w.db.exec(sql);
    expect(answeredBefore(w.db, r.id)).toHaveLength(4);
    expect(() => recordPackApproval(w.db, w.controller, r.id, approval(w))).toThrow(/answered on QAS001 as it was before/);
    expect(work(w, w.controller)).toEqual([["review-again", "incoming", "It changed after its review. Open it and send it again"]]);
    expect(work(w, w.author)).toEqual([["await-again", "outgoing", "With Mona Adel, to send it again: it changed after its review"]]);
    expect([status(w, r.id), status(w, r.formId)]).toEqual(["in_review", "in_review"]);
  });

  it("DC-31 AC-08 whoever reviewed it does not approve it, and the database refuses what the screen refuses", async () => {
    const w = await makeWorld();
    const second = person(w, "T-11", "Nadia Fouad", "Quality Lead", ["quality_approver"]);
    const r = await underReview(w, [w.reviewer, second]);
    const force = (approver: User) => () => w.db.prepare("UPDATE issues SET status = 'approved', approver_id = ?, approved_on = ?, scan_sha256 = file_sha256, effective_date = ? WHERE id = ?").run(approver.id, TODAY, TODAY, r.id);
    expect(force(w.approver)).toThrow(/once every reviewer has answered on it/);
    for (const u of [w.reviewer, second]) says(w, r.id, u);
    expect(() => recordPackApproval(w.db, w.controller, r.id, approval(w, { approverId: second.id }))).toThrow(/Nadia Fouad reviewed QAS001, and whoever reviews it does not approve it/);
    expect(force(second)).toThrow(/by someone who did not review it/);
    // Changed after the answers: the database refuses it too, whoever asks.
    saveSopText(w.db, w.author, r.id, CHANGED);
    expect(force(w.approver)).toThrow(/once every reviewer has answered on it/);
    await papersNow(w, r.id);
    for (const u of [w.reviewer, second]) says(w, r.id, u);
    recordPackApproval(w.db, w.controller, r.id, approval(w));
    expect(status(w, r.id)).toBe("effective");
  });

  it("DC-31 one refused document of the pack refuses the pack: nothing is approved by halves", async () => {
    const w = await makeWorld();
    const r = await underReview(w, [w.reviewer]);
    says(w, r.id, w.reviewer);
    w.db.exec("DROP TRIGGER reviews_answered_locked");
    w.db.prepare("UPDATE reviews SET read_sha256 = ? WHERE issue_id = ?").run("0".repeat(64), r.formId);
    const before = auditActions(w.db).length;
    expect(() => recordPackApproval(w.db, w.controller, r.id, approval(w))).toThrow(new RegExp(`answered on ${r.form.code} as it was before`));
    expect([status(w, r.id), status(w, r.formId), auditActions(w.db).length]).toEqual(["in_review", "in_review", before]);
  });

  it("DC-31 the paper that is signed names everyone who reviewed it: an answer from someone it does not name refuses the approval", async () => {
    const w = await makeWorld();
    const second = person(w, "T-11", "Nadia Fouad", "Quality Lead", ["quality_approver"]);
    const r = await underReview(w, [w.reviewer]);
    says(w, r.id, w.reviewer);
    // The screens cannot leave this behind: a new reviewer answers only once the paper names them. Written by hand here.
    w.db.prepare(`INSERT INTO reviews (issue_id, round, reviewer_id, assigned_at, due_on, responded_at, outcome, comments, read_sha256)
      SELECT issue_id, round, ?, assigned_at, due_on, responded_at, outcome, comments, read_sha256 FROM reviews WHERE issue_id = ?`).run(second.id, r.id);
    expect(() => recordPackApproval(w.db, w.controller, r.id, approval(w))).toThrow(/was changed after its paper was made\. Make its paper again, then print and sign that one/);
    expect(status(w, r.id)).toBe("in_review");
  });

  it("DC-31 the record of why an answer ended is kept: never changed, never deleted, and an answer is never passed over in silence", async () => {
    const w = await makeWorld();
    const r = await underReview(w);
    says(w, r.id, w.reviewer);
    saveSopText(w.db, w.author, r.id, CHANGED);
    expect(() => w.db.exec("UPDATE review_ends SET why = 'another reason'")).toThrow(/never changed/);
    expect(() => w.db.exec("DELETE FROM review_ends")).toThrow(/never deleted/);
    await papersNow(w, r.id);
    says(w, r.id, w.reviewer);
    const answered = latestRound(w.db, r.id).find((x) => x.responded_at)!, waiting = latestRound(w.db, r.id).find((x) => !x.responded_at)!;
    const end = (id: number, kind: string) => () => w.db.prepare("INSERT INTO review_ends (review_id, kind, ended_by, ended_at, why) VALUES (?, ?, NULL, ?, 'By hand.')").run(id, kind, `${TODAY}T08:00:00.000Z`);
    expect(end(answered.id, "replaced")).toThrow(/Only an answered review is cancelled/);
    expect(end(waiting.id, "cancelled")).toThrow(/Only an answered review is cancelled/);
    const old = reviewsOf(w.db, r.id).find((x) => x.ended === "carried")!;
    expect(() => w.db.prepare("UPDATE reviews SET outcome = 'no_comments', responded_at = ? WHERE id = ?").run(`${TODAY}T08:00:00.000Z`, old.id)).toThrow(/has ended and takes no answer/);
  });

  it("DC-31 a store of schema 23 gains the rules and is then the same as a new one", () => {
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(":memory:");
    old.exec(beforeSchema24(SCHEMA));
    for (let v = 24; v <= SCHEMA_VERSION; v += 1) old.exec(MIGRATIONS[v]);
    expect(shapeOf(old)).toEqual(shapeOf(openDb(":memory:")));
  });
});

describe("a reviewer who is asked again sees what changed (DC-31, DC-33)", () => {
  it("DC-31 the words that changed, the title that changed and nothing else; a form that did not change is left out", async () => {
    const w = await makeWorld();
    const r = await underReview(w);
    says(w, r.id, w.reviewer);
    clock(TODAY, "11:00");
    saveSopText(w.db, w.author, r.id, CHANGED);
    correctTitle(w.db, w.controller, r.id, "Cold storage of medical samples", "The title names the samples.");
    await papersNow(w, r.id);
    const before = answerBefore(w.db, r.id, w.reviewer.id)!;
    expect(before).toMatchObject({ round: 1, outcome: "no_comments", ended: "cancelled" });
    const since = await changedSince(w.db, filesDir(w.dataDir), r.id, before);
    expect(since.map((s) => [s.doc.code, s.why])).toEqual([[r.document.code, null]]);
    expect(since[0].also).toEqual(["Its title was “Cold storage of samples”. It is “Cold storage of medical samples” now."]);
    const changed = since[0].rows.filter((x) => x.kind !== "same");
    expect(changed).toHaveLength(1);
    expect(changed[0].kind === "changed" && changed[0].pieces.filter((x) => x.kind === "ins").map((x) => x.text.trim())).toEqual(["morning and every evening."]);
    // Whoever had not answered has nothing to compare: they read it as it is.
    expect(answerBefore(w.db, r.id, w.controller.id)).toBeNull();
  });

  it("DC-31 a PDF of its form that was replaced is named, and says when its words cannot be compared", async () => {
    const w = await makeWorld();
    const r = await underReview(w, [w.reviewer]);
    says(w, r.id, w.reviewer);
    attachDraftFile(w.db, w.author, r.formId, storePdf(w, "another log"));
    const since = await changedSince(w.db, filesDir(w.dataDir), r.id, answerBefore(w.db, r.id, w.reviewer.id)!);
    expect(since).toMatchObject([{ doc: { code: r.form.code }, rows: [], why: "Its PDF was replaced, and a PDF with no words in it cannot be compared. Read it again." }]);
  });
});

describe("a reviewer who does not answer (DC-32)", () => {
  it("DC-32 only someone who can answer is asked: a password, the role, not its author, not the only one who can approve it", async () => {
    const w = await makeWorld();
    const waiting = person(w, "T-12", "Karim Adel", "QA Officer", ["reviewer"]);
    w.db.prepare("UPDATE users SET password_hash = NULL WHERE id = ?").run(waiting.id);
    const r = await underReview(w, [w.reviewer]);
    const { able, not } = reviewersFor(w.db, r.id);
    expect(able.map((p) => p.name)).toEqual(["Mona Adel", "Salma Hegazy"]);
    expect(not.map((n) => `${n.person.name} ${n.why}.`)).toEqual([
      "Dina Lotfy wrote QAS001 and cannot review it.",
      "Karim Adel has not set a password yet, so cannot sign in to answer.",
      "Youssef Kamal is the only one who can approve it, and whoever reviews it does not approve it.",
    ]);
    // Refused when it is sent, not only left off the list.
    const { issue } = createWithForms(w.db, w.controller, { type: "SOP", department: "QA", title: "Another SOP", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY) });
    attachDraftFile(w.db, w.author, issue.id, storePdf(w, "another"));
    expect(() => sendPack(w.db, w.controller, issue.id, [waiting.id], TODAY)).toThrow(/Karim Adel has not set a password yet/);
    expect(() => sendForReview(w.db, w.controller, issue.id, [w.approver.id], TODAY)).toThrow(/Youssef Kamal is the only one who can approve it/);
    expect(() => sendForReview(w.db, w.controller, issue.id, [w.rep.id], TODAY)).toThrow(/does not hold the Reviewer role/);
    // With a second Quality Approver, one of the two may review it.
    person(w, "T-11", "Nadia Fouad", "Quality Lead", ["quality_approver"]);
    expect(reviewersFor(w.db, r.id).able.map((p) => p.name)).toContain("Youssef Kamal");
  });

  it("DC-32 AEGIS suggests one from Quality and the head of the work; for the next issue, those who reviewed the last", async () => {
    const w = await makeWorld();
    const names = (id: number) => suggestedReviewers(w.db, id).map((x) => getUser(w.db, x)!.name);
    const make = (processOwner: string) => createWithForms(w.db, w.controller, { type: "SOP", department: "QA", title: `SOP of ${processOwner}`, processOwner, retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY) }).issue.id;
    expect(names(make("Pharmacovigilance Officer"))).toEqual(["Mona Adel", "Salma Hegazy"]);
    expect(names(make("Nobody AEGIS knows"))).toEqual(["Mona Adel"]);
    const r = await underReview(w, [w.reviewer]);
    expect(names(r.id)).toEqual(["Salma Hegazy"]);
  });

  it("DC-32 a reviewer is replaced once the day has passed, or at once when they cannot sign in; it stays in review and the other answers stand", async () => {
    const w = await makeWorld();
    const third = person(w, "T-13", "Heba Sami", "QA Officer", ["reviewer"]);
    const r = await underReview(w);
    says(w, r.id, w.controller);
    const late = latestRound(w.db, r.id).find((x) => x.reviewer_id === w.reviewer.id)!;
    clock(DUE);
    expect(silentReviews(w.db)).toEqual([]);
    expect(() => replaceReviewer(w.db, w.controller, late.id, third.id)).toThrow("Salma Hegazy still has until 21 Dec 2026 to answer.");
    clock("2026-12-22");
    expect(silentReviews(w.db).map((s) => [s.code, s.why])).toEqual([[r.document.code, "Salma Hegazy has not answered by 21 Dec 2026."]]);
    expect(work(w, w.controller)).toContainEqual(["replace", "incoming", "Salma Hegazy has not answered by 21 Dec 2026. Name another reviewer"]);
    expect(() => replaceReviewer(w.db, w.author, late.id, third.id)).toThrow(/role/);
    expect(() => replaceReviewer(w.db, w.controller, late.id, w.author.id)).toThrow(/Dina Lotfy wrote QAS001/);
    expect(() => replaceReviewer(w.db, w.controller, late.id, w.controller.id)).toThrow(/already a reviewer/);
    replaceReviewer(w.db, w.controller, late.id, third.id);
    for (const id of [r.id, r.formId]) {
      expect(status(w, id)).toBe("in_review");
      expect(latestRound(w.db, id).map((x) => [x.reviewer_name, x.outcome, x.due_on])).toEqual([["Heba Sami", null, "2026-12-29"], ["Mona Adel", "no_comments", DUE]]);
    }
    expect(reviewsOf(w.db, r.id).find((x) => x.id === late.id)).toMatchObject({ ended: "replaced", outcome: null });
    expect(auditActions(w.db).slice(-2)).toEqual(["Reviewer replaced", "Reviewer replaced"]);
    // The one who was replaced is asked nothing more, and no longer opens the draft as its reviewer.
    expect([work(w, w.reviewer), isReviewerOf(w.db, w.reviewer.id, r.id), work(w, third).length]).toEqual([[], false, 1]);
    expect(() => recordPackReview(w.db, w.reviewer, late.id, "no_comments", "", whatIsReadTogether(w.db, r.id))).toThrow(/This review ended/);
    // The paper names who reviews it, so it is made again with the new name.
    expect(papersToMake(w.db, r.id).map((p) => p.doc.code)).toEqual([r.document.code]);
    await papersNow(w, r.id);
    says(w, r.id, third);
    recordPackApproval(w.db, w.controller, r.id, approval(w));
    expect(status(w, r.id)).toBe("effective");
  });

  it("DC-32 someone who left, or whose password was taken away, is replaced the same day", async () => {
    const w = await makeWorld();
    const r = await underReview(w, [w.reviewer]);
    expect(silentReviews(w.db)).toEqual([]);
    disableUser(w.db, actorOf(w.admin), w.reviewer.id, TODAY, "Left the company.");
    expect(silentReviews(w.db).map((s) => s.why)).toEqual(["Salma Hegazy no longer has an active account."]);
    replaceReviewer(w.db, w.controller, latestRound(w.db, r.id)[0].id, w.controller.id);
    expect(latestRound(w.db, r.id).map((x) => x.reviewer_name)).toEqual(["Mona Adel"]);
  });

  it("DC-32 a week past its day the Quality Approver sees it too, and the report says who it waits for and since when", async () => {
    const w = await makeWorld();
    const r = await underReview(w);
    const row = () => runReport(w.db, w.controller, "in-progress")!.rows.map((x) => ({ late: x.late, cells: x.cells.slice(5, 7) }));
    expect(row()).toEqual([
      { late: false, cells: ["Mona Adel, Salma Hegazy", "14 Dec 2026"] },
      { late: false, cells: ["QAS001, which it goes with", "14 Dec 2026"] },
    ]);
    says(w, r.id, w.controller);
    clock("2026-12-28");
    expect(work(w, w.approver)).toEqual([]);
    clock("2026-12-29");
    expect(work(w, w.approver)).toEqual([["silent", "outgoing", "Salma Hegazy has not answered by 21 Dec 2026. With Mona Adel, to name another reviewer"]]);
    expect(row()[0]).toEqual({ late: true, cells: ["Salma Hegazy", "14 Dec 2026"] });
  });
});

describe("comments come back to the author by themselves (DC-33)", () => {
  it("DC-33 with the last answer it goes back to its author or on to its signature, with nobody's action", async () => {
    const w = await makeWorld();
    const r = await underReview(w);
    expect(says(w, r.id, w.reviewer, "Say who reads the fridge on a holiday.").status).toBe("in_review");
    expect(says(w, r.id, w.controller).status).toBe("draft");
    expect([status(w, r.id), status(w, r.formId)]).toEqual(["draft", "draft"]);
    expect(lastAudit(w.db)).toMatchObject({ action: "Returned to Draft", actor_id: null, reason: "Changes asked for by Salma Hegazy." });
    expect(work(w, w.author)).toEqual([["comments", "incoming", "Salma Hegazy asked for changes. Make them or answer, then send it back"]]);
    expect(work(w, w.controller)).toEqual([["await-reply", "outgoing", "With Dina Lotfy, to answer the comments of Salma Hegazy"]]);
    expect(whereItStands(w.db, getIssue(w.db, r.id)!)).toMatchObject({ who: "Dina Lotfy, to answer the comments" });
    const other = await underReview(w);
    for (const u of [w.reviewer, w.controller]) says(w, other.id, u);
    expect(stageOf(w.db, getIssue(w.db, other.id)!)).toBe("sign");
  });

  it("DC-33 its author answers in writing and sends it back to the same reviewers, who read the answer", async () => {
    const w = await makeWorld();
    const r = await underReview(w);
    says(w, r.id, w.reviewer, "Say who reads the fridge on a holiday.");
    expect(canSendBack(w.db, w.author, r.id)).toBe(false);
    says(w, r.id, w.controller);
    saveSopText(w.db, w.author, r.id, CHANGED);
    expect([w.author, w.controller, w.reviewer, w.rep, w.approver].map((u) => canSendBack(w.db, u, r.id))).toEqual([true, true, false, false, false]);
    expect(() => sendBack(w.db, w.reviewer, r.id, "I did as you asked.")).toThrow(/Only its author or Document Control/);
    expect(() => sendBack(w.db, w.author, r.id, " ok ")).toThrow(/Write what you did about the comments/);
    await paper(w, r.id, latestRound(w.db, r.id).map((x) => x.reviewer_id), w.author);
    clock("2026-12-15");
    sendBack(w.db, w.author, r.id, "The on-call pharmacist reads it. Added to step 1.");
    expect(latestRound(w.db, r.id).map((x) => [x.reviewer_name, x.round, x.due_on])).toEqual([["Mona Adel", 2, "2026-12-22"], ["Salma Hegazy", 2, "2026-12-22"]]);
    expect(latestRound(w.db, r.formId).map((x) => x.round)).toEqual([2, 2]);
    expect(replyBefore(w.db, r.id, 2)).toMatchObject({ decider: "Dina Lotfy", round: 1, reason: "The on-call pharmacist reads it. Added to step 1." });
    expect(answerBefore(w.db, r.id, w.reviewer.id)).toMatchObject({ comments: "Say who reads the fridge on a holiday." });
    expect(auditActions(w.db)).toContain("Comments answered");
    expect(() => w.db.exec("UPDATE issue_decisions SET reason = 'something else'")).toThrow(/never changed/);
    expect(() => w.db.exec("DELETE FROM issue_decisions")).toThrow(/never deleted/);
  });

  it("DC-33 an author does not send back a pack in which somebody else wrote a form", async () => {
    const w = await makeWorld();
    const r = await underReview(w, [w.reviewer]);
    w.db.prepare("UPDATE issues SET author_id = ? WHERE id = ?").run(w.dm.id, r.formId);
    says(w, r.id, w.reviewer, "Say who reads the fridge.");
    expect([canSendBack(w.db, w.author, r.id), canSendBack(w.db, w.controller, r.id)]).toEqual([false, true]);
  });

  it("DC-33 after two rounds of comments the Quality Approver may decide, with a reason; never after one, never on a changed text", async () => {
    const w = await makeWorld();
    const r = await underReview(w, [w.reviewer]);
    const round = async (comment: string) => {
      says(w, r.id, w.reviewer, comment);
      return canSettle(w.db, w.approver, r.id);
    };
    const back = async (reply: string) => {
      await paper(w, r.id, [w.reviewer.id]);
      sendBack(w.db, w.author, r.id, reply);
    };
    expect(await round("Read it at night too.")).toBe(false);
    expect(() => settleComments(w.db, w.approver, r.id, "Twice a day is enough.")).toThrow(/after two rounds/);
    await back("Twice a day is enough for these samples.");
    expect(await round("I still ask for the night.")).toBe(true);
    expect(work(w, w.approver)).toEqual([["settle", "incoming", "Two rounds of comments. Decide, or leave it with its author"]]);
    expect([w.author, w.controller, w.reviewer].map((u) => canSettle(w.db, u, r.id))).toEqual([false, false, false]);
    expect(() => settleComments(w.db, w.controller, r.id, "Twice a day is enough.")).toThrow(/role/);
    expect(() => settleComments(w.db, w.approver, r.id, " ")).toThrow(/reason/);
    saveSopText(w.db, w.author, r.id, CHANGED);
    expect(canSettle(w.db, w.approver, r.id)).toBe(false);
    saveSopText(w.db, w.author, r.id, FULL);
    settleComments(w.db, w.approver, r.id, "The samples are stable for two days at 15 degrees.");
    expect([status(w, r.id), status(w, r.formId), stageOf(w.db, getIssue(w.db, r.id)!)]).toEqual(["in_review", "in_review", "sign"]);
    expect(decisionsOf(w.db, r.id).map((d) => [d.kind, d.round, d.decider])).toEqual([["reply", 1, "Dina Lotfy"], ["settled", 2, "Youssef Kamal"]]);
    recordPackApproval(w.db, w.controller, r.id, approval(w));
    expect(status(w, r.id)).toBe("effective");
  });

  it("DC-33 comments nobody settled do not carry an approval", async () => {
    const w = await makeWorld();
    const r = await underReview(w, [w.reviewer]);
    says(w, r.id, w.reviewer, "Read it at night too.");
    w.db.prepare("UPDATE issues SET status = 'in_review' WHERE id IN (?, ?)").run(r.id, r.formId); // as a release before 1.67.0 left it
    expect(stageOf(w.db, getIssue(w.db, r.id)!)).toBe("comments");
    expect(() => recordPackApproval(w.db, w.controller, r.id, approval(w))).toThrow(/Salma Hegazy asked for changes in QAS001/);
  });
});

/** An SOP reviewed and approved in the paper way on TODAY, for the two representatives, who set their passwords first. */
async function forTheField(w: World, effectiveDate: string, more: Partial<Approval> = {}) {
  await givePassword(w, w.rep);
  await givePassword(w, w.rep2);
  const r = await underReview(w, [w.reviewer]);
  says(w, r.id, w.reviewer);
  recordPackApproval(w.db, w.controller, r.id, approval(w, { effectiveDate, jobTitles: ["Medical Representative"], ...more }));
  return r;
}
const sign = async (w: World, u: User) => {
  for (const t of trainingOf(w.db, u.id).filter((x) => x.status === "open")) await confirmRead(w.db, u, t.id, PASSWORD);
};

describe("an approved SOP is for somebody (DC-34)", () => {
  it("DC-34 TR-02 the approval names who needs it, and they are given it at once; a form or a report needs nobody", async () => {
    const w = await makeWorld();
    const r = await underReview(w, [w.reviewer]);
    says(w, r.id, w.reviewer);
    expect(() => recordPackApproval(w.db, w.controller, r.id, approval(w, { jobTitles: [] }))).toThrow(/Choose at least one job title that needs QAS001/);
    expect(status(w, r.id)).toBe("in_review");
    recordPackApproval(w.db, w.controller, r.id, approval(w, { effectiveDate: "2026-12-28", jobTitles: ["Medical Representative", " medical representative ", "District Manager"] }));
    expect(w.db.prepare("SELECT job_title FROM matrix WHERE document_id = ? ORDER BY job_title").all(r.document.id)).toEqual([{ job_title: "District Manager" }, { job_title: "Medical Representative" }]);
    for (const u of [w.rep, w.rep2, w.dm]) expect(trainingOf(w.db, u.id).map((t) => [t.document_id, t.due_on])).toEqual([[r.document.id, "2026-12-27"]]);
    // The next issue is for the same people; nothing is asked twice.
    const report = effectiveDocument(w, { type: "Report", title: "The year in deviations" });
    expect(report.issue.status).toBe("effective");
  });

  it("DC-34 whoever takes the job between the approval and the day is given it on the day", async () => {
    const w = await makeWorld();
    await forTheField(w, "2026-12-15");
    for (const u of [w.rep, w.rep2]) await sign(w, u);
    clock("2026-12-15");
    const late = person(w, "T-14", "Mostafa Ali", "Medical Representative", [], "2026-12-15");
    expect(trainingOf(w.db, late.id)).toEqual([]);
    runEffectiveSwitch(w.db);
    expect(trainingOf(w.db, late.id).map((t) => [t.status, t.due_on])).toEqual([["open", "2027-01-14"]]);
    expect(trainingOf(w.db, w.rep.id).filter((t) => t.status === "open")).toEqual([]);
  });

  it("DC-34 AC-08 a scan its own author recorded waits for the person who signed to say the signature is theirs", async () => {
    const w = await makeWorld();
    const made = createWithForms(w.db, w.controller, { type: "SOP", department: "QA", title: "Written by Document Control", processOwner: "Quality Manager", retention: "standard", authorId: w.controller.id, requestRef: requestSigned(TODAY, TODAY) });
    const id = made.issue.id;
    attachDraftFile(w.db, w.controller, id, storePdf(w, "its draft"));
    sendForReview(w.db, w.controller, id, [w.reviewer.id], TODAY);
    says(w, id, w.reviewer);
    recordApproval(w.db, w.controller, id, approval(w), TODAY);
    expect([status(w, id), signatureToConfirm(w.db, id)]).toEqual(["approved", true]);
    expect(work(w, w.approver)).toEqual([["signature", "incoming", "Its author recorded your signed original. Confirm that the signature is yours"]]);
    expect(work(w, w.controller)).toContainEqual(["await-effect", "outgoing", "With the person who signed it, to confirm the signature"]);
    const other = person(w, "T-11", "Nadia Fouad", "Quality Lead", ["quality_approver"]);
    expect(() => confirmSignature(w.db, other, id)).toThrow(/Only Youssef Kamal, who signed the original/);
    expect(() => confirmSignature(w.db, w.controller, id)).toThrow(/role/);
    // The day passes without a word: it does not take effect, and AEGIS writes that it waited.
    clock("2026-12-16");
    runEffectiveSwitch(w.db);
    expect(decisionsOf(w.db, id).map((d) => [d.kind, d.decider, d.reason])).toEqual([["held", null, "Its date came and its signature is not confirmed yet."]]);
    confirmSignature(w.db, w.approver, id);
    expect(getIssue(w.db, id)).toMatchObject({ status: "effective", effective_date: "2026-12-16", next_review_date: "2029-12-16" });
    expect(() => w.db.prepare("INSERT INTO issue_decisions (issue_id, kind, decided_by, decided_at) VALUES (?, 'signature', ?, ?)").run(id, w.controller.id, TODAY)).toThrow(/author of an issue does not decide/);
  });
});

describe("nobody works to an SOP they were never trained on by accident (DC-35)", () => {
  it("DC-35 two working days before, the Quality Approver is asked; with no word it waits, and the issue in use stays in use", async () => {
    const w = await makeWorld();
    const r = await forTheField(w, "2026-12-15");
    for (const u of [w.rep, w.rep2]) await sign(w, u);
    clock("2026-12-15");
    runEffectiveSwitch(w.db);
    expect(status(w, r.id)).toBe("effective");
    // Issue 02, signed on 16 December for Monday 28 December. Two working days before is Thursday 24 December.
    clock("2026-12-16");
    const next = openRevision(w.db, w.controller, r.document.code, w.author.id, "Reads the fridge twice a day.");
    attachDraftFile(w.db, w.author, next.id, storePdf(w, "issue 02"));
    sendForReview(w.db, w.controller, next.id, [w.reviewer.id]);
    says(w, next.id, w.reviewer);
    recordPackApproval(w.db, w.controller, next.id, approval(w, { effectiveDate: "2026-12-28", jobTitles: [] }));
    clock("2026-12-23");
    expect([work(w, w.approver), beforeTheDay(w.db)]).toEqual([[], []]);
    clock("2026-12-24");
    expect(work(w, w.approver)).toEqual([["effect", "incoming", "2 people have not signed that they read it. Let it take effect, or wait for them"]]);
    await sign(w, w.rep);
    // On the day itself it does not change over, and it is not yet late.
    clock("2026-12-28");
    expect([runEffectiveSwitch(w.db), status(w, next.id), decisionsOf(w.db, next.id)]).toEqual([0, "approved", []]);
    clock("2026-12-29");
    runEffectiveSwitch(w.db);
    runEffectiveSwitch(w.db);
    expect([status(w, r.id), status(w, next.id)]).toEqual(["effective", "approved"]);
    expect(decisionsOf(w.db, next.id).map((d) => [d.kind, d.reason, JSON.parse(d.details)])).toEqual([["held", "Its date came and 1 person has still to sign.", { planned: "2026-12-28", unsigned: ["Rania Fathy"] }]]);
    expect(whereItStands(w.db, getIssue(w.db, next.id)!)).toMatchObject({ who: "1 person to sign, or the Quality Approver's word", late: true });
    // The last person signs, and it takes effect by itself. The day it did is the day on the record.
    await sign(w, w.rep2);
    clock("2026-12-30");
    expect(runEffectiveSwitch(w.db)).toBe(1);
    expect(getIssue(w.db, next.id)).toMatchObject({ status: "effective", effective_date: "2026-12-30", next_review_date: "2029-12-30" });
    expect(getIssue(w.db, r.id)).toMatchObject({ status: "obsolete", obsolete_on: "2026-12-30" });
    expect(w.db.prepare("SELECT summary FROM audit_events WHERE action = 'Made Effective' ORDER BY seq DESC LIMIT 1").get()).toEqual({ summary: "QAS001 issue 02 became Effective on 2026-12-30. It was planned for 2026-12-28 and waited." });
  });

  it("DC-35 the Quality Approver lets it take effect with a written reason, and the names are kept; the SOP and its form go together", async () => {
    const w = await makeWorld();
    const r = await forTheField(w, TODAY);
    expect([status(w, r.id), status(w, r.formId)]).toEqual(["approved", "approved"]);
    expect(unsigned(w.db, r.formId).map((p) => [p.name, p.codes])).toEqual([["Ahmed Samir", r.document.code], ["Rania Fathy", r.document.code]]);
    expect(() => decideEffect(w.db, w.approver, r.id, "go", "")).toThrow(/reason/);
    expect(() => decideEffect(w.db, w.controller, r.id, "go", "They read it on paper.")).toThrow(/role/);
    decideEffect(w.db, w.approver, r.id, "wait", "");
    expect([status(w, r.id), work(w, w.approver)[0]]).toEqual(["approved", ["await-effect", "outgoing", "2 people have not signed that they read it. It waits for them"]]);
    // One step for both, the form first: when the form cannot take effect, its SOP does not either.
    w.db.exec(`CREATE TEMP TRIGGER form_stops BEFORE UPDATE OF status ON main.issues WHEN NEW.id = ${r.formId} AND NEW.status = 'effective' BEGIN SELECT RAISE(ABORT, 'the form stopped'); END`);
    expect(() => decideEffect(w.db, w.approver, r.id, "go", "Both are on leave and read it before their next visit.")).toThrow(/the form stopped/);
    expect([status(w, r.id), status(w, r.formId)]).toEqual(["approved", "approved"]);
    w.db.exec("DROP TRIGGER form_stops");
    expect(runEffectiveSwitch(w.db)).toBe(2);
    expect([status(w, r.id), status(w, r.formId), getIssue(w.db, r.id)!.effective_date]).toEqual(["effective", "effective", TODAY]);
    for (const id of [r.id, r.formId]) expect(decisionsOf(w.db, id).map((d) => [d.kind, JSON.parse(d.details).unsigned])).toEqual([["wait", ["Ahmed Samir", "Rania Fathy"]], ["go", ["Ahmed Samir", "Rania Fathy"]]]);
    expect(auditActions(w.db)).toContain("Takes effect before everyone has signed");
    // Their training stays theirs to do: letting it take effect signs nothing for them.
    expect(trainingOf(w.db, w.rep.id).map((t) => t.status)).toEqual(["open"]);
  });

  it("DC-35 its author never decides it, and a joiner inside the first weeks stops nobody", async () => {
    const w = await makeWorld();
    const second = person(w, "T-11", "Nadia Fouad", "Quality Lead", ["quality_approver"]);
    const { issue } = createWithForms(w.db, w.controller, { type: "SOP", department: "QA", title: "Written by a Quality Approver", processOwner: "Quality Manager", retention: "standard", authorId: second.id, requestRef: requestSigned(TODAY, TODAY) });
    attachDraftFile(w.db, w.controller, issue.id, storePdf(w, "its draft"));
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    says(w, issue.id, w.reviewer);
    const joiner = person(w, "T-15", "Omnia Reda", "Storekeeper", [], "2026-12-01");
    const settled = person(w, "T-16", "Sami Lotfy", "Storekeeper", [], "2026-01-05");
    recordApproval(w.db, w.controller, issue.id, approval(w, { jobTitles: ["Storekeeper"] }), TODAY);
    expect(trainingOf(w.db, joiner.id)).toHaveLength(1);
    expect(unsigned(w.db, issue.id).map((p) => p.name)).toEqual([settled.name]);
    // Thirty days after joining (P-05) they are counted like everyone.
    expect(unsigned(w.db, issue.id, "2026-12-31").map((p) => p.name)).toEqual(["Sami Lotfy"]);
    expect(unsigned(w.db, issue.id, "2027-01-01").map((p) => p.name)).toEqual(["Omnia Reda", "Sami Lotfy"]);
    expect(() => decideEffect(w.db, second, issue.id, "go", "They know it already.")).toThrow(/You wrote QAS001, so another Quality Approver decides this/);
    expect(work(w, second)[0]).toEqual(["await-effect", "outgoing", "1 person has not signed that they read it. It waits for them, or for the Quality Approver's word"]);
    await givePassword(w, settled);
    await sign(w, settled);
    expect(runEffectiveSwitch(w.db)).toBe(1);
  });

  it("DC-35 DC-07 the date moves only on an issue AEGIS held, only forward and only as it takes effect; its copy is then made again", async () => {
    const w = await makeWorld();
    const r = await forTheField(w, "2026-12-15");
    await makeEffectiveCopy(w.db, w.controller, r.id, w.dataDir, (f, t, at) => sopPaperHtml(f, t, at), print);
    const move = (day: string, to = "effective") => () => w.db.prepare("UPDATE issues SET status = ?, effective_date = ? WHERE id = ?").run(to, day, r.id);
    clock("2026-12-20");
    expect(move("2026-12-20")).toThrow(/An approved issue is locked/);
    runEffectiveSwitch(w.db);
    expect(decisionsOf(w.db, r.id).map((d) => d.kind)).toEqual(["held"]);
    expect(move("2026-12-14")).toThrow(/An approved issue is locked/);
    expect(move("2026-12-20", "approved")).toThrow(/An approved issue is locked/);
    const old = getIssue(w.db, r.id)!.effective_sha256;
    expect(old).toMatch(/^[0-9a-f]{64}$/);
    for (const u of [w.rep, w.rep2]) await sign(w, u);
    runEffectiveSwitch(w.db);
    expect(getIssue(w.db, r.id)).toMatchObject({ status: "effective", effective_date: "2026-12-20", effective_sha256: null });
    // The night makes the copy with the day it really took effect.
    expect(nightSteps(w.db, w.dataDir, "2026-12-20").map((s) => s.name).slice(0, 2)).toEqual(["Effective-date switch", "Effective copies"]);
    const html = (f: Parameters<typeof sopPaperHtml>[0], t: SopText, at: string) => sopPaperHtml(f, t, at);
    const code = r.document.code;
    await expect(makeMissingCopies(w.db, w.dataDir, html, async () => { throw new Error("the printer did not start"); })).rejects.toThrow(`0 made; not made: ${code}: the printer did not start`);
    expect(await makeMissingCopies(w.db, w.dataDir, html, print)).toBe(1);
    expect(lastAudit(w.db)).toMatchObject({ action: "Effective copy made", actor_name: "AEGIS (automatic)", entity_ref: code });
    expect(await makeMissingCopies(w.db, w.dataDir, html, print)).toBe(0);
    expect(getIssue(w.db, r.id)!.effective_sha256).not.toBe(old);
    expect(() => w.db.prepare("UPDATE issues SET effective_date = '2026-12-21' WHERE id = ?").run(r.id)).toThrow(/An approved issue is locked/);
  });

  it("DC-35 DC-08 with everyone signed, or nobody given it, it changes over on its day exactly as before", async () => {
    const w = await makeWorld();
    const { issue } = effectiveDocument(w);
    expect(decisionsOf(w.db, issue.id)).toEqual([]);
    const other = await underReview(w, [w.reviewer]);
    says(w, other.id, w.reviewer);
    approve(w, other.id, "2026-12-16", TODAY);
    expect(runEffectiveSwitch(w.db, "2026-12-15")).toBe(0);
    expect(runEffectiveSwitch(w.db, "2026-12-16")).toBe(1);
    expect(getIssue(w.db, other.id)!.effective_date).toBe("2026-12-16");
    addToMatrix(w.db, w.approver, "Medical Representative", other.document.id, "They store samples.", TODAY);
    expect(() => addForm(w.db, w.controller, other.id, "A late form")).toThrow();
  });
});
