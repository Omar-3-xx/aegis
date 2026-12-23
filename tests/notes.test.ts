import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getIssue, latestRound, openIssue, reviewsOf } from "../src/lib/documents.ts";
import { writtenParas } from "../src/lib/compare.ts";
import { follow, lineAt, lineSaying, linesIn, placeIn } from "../src/lib/lines.ts";
import { createWithForms, needsReply, recordPackReview, requestSigned, returnPack, sendBack, sendPack } from "../src/lib/pack.ts";
import {
  afterReview, answerNote, changeNote, commentsOn, deleteNote, leftToAnswer, notesOf, pagesOf, placeNotes, readLines, recordReading, sentNotes, settledNotes, unsentNotes, writeNote, type Note,
} from "../src/lib/review-notes.ts";
import { decisionsOf, papersToMake, replaceReviewer, reviewedTogether, settleComments, whatIsReadTogether } from "../src/lib/review-round.ts";
import { numbersOf, richFrom, richSchema } from "../src/lib/rich.ts";
import { makeSopPdf, saveSopText, type SopText } from "../src/lib/sop-text.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { cairoDay } from "../src/lib/time.ts";
import { actorOf, createUser, getUser, grantRole, type Role, type User } from "../src/lib/users.ts";
import { sopPaperHtml } from "../src/paper/paper.ts";
import { beforeSchema29, lastAudit, lastAuditOf, makeWorld, pdfBytes, shapeOf, TODAY, type World } from "./helpers.ts";

/**
 * Step 9 of the approved design (22 December 2026): a comment is written on the line itself, its author answers it beside
 * the line, and the second reading shows only what became of it.
 */
const clock = (day: string, time = "10:00") => vi.setSystemTime(new Date(`${day}T${time}:00.000+02:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(TODAY);
});
afterEach(() => vi.useRealTimers());

const FULL: SopText = {
  purpose: "To keep the samples cold.", scope: "Every sample fridge.", definitions: [], abbreviations: [], references: [], appendices: [],
  responsibilities: [{ role: "QA Specialist", duties: "- Reads the fridge\n- Tells the manager" }],
  procedure: [
    { heading: "Reading", text: "7.1.1. Read the fridge at 9:00.\n7.1.2. Write the reading in the log.\n| Time | Reading |\n| 9:00 | 4 C |\n7.1.3. Close the door." },
    { heading: "Telling Quality", text: "7.2.1. Tell Quality at once when it is above 8 C.\nBy phone, then in writing." },
  ],
};
const LOG: SopText = { ...FULL, purpose: "", scope: "", responsibilities: [], procedure: [], appendices: [{ title: "Reading", text: "Date\nReading" }] };
const withStep = (from: string, to: string, t: SopText = FULL): SopText => ({ ...t, procedure: t.procedure.map((s) => ({ ...s, text: s.text.replace(from, to) })) });

const print = async (html: string) => pdfBytes(`paper ${html.length} ${Math.random()}`);
const paper = (w: World, issueId: number, reviewers?: number[], by: User = w.controller) => makeSopPdf(w.db, by, issueId, w.dataDir, (f, t, at) => sopPaperHtml(f, t, at), print, reviewers);
async function papersNow(w: World, issueId: number) {
  for (const p of papersToMake(w.db, issueId)) await paper(w, p.issue.id);
}
/** An SOP and its form, both written in AEGIS, sent to these reviewers. */
async function underReview(w: World, reviewers: User[] = [w.reviewer]) {
  const made = createWithForms(w.db, w.controller, {
    type: "SOP", department: "QA", title: "Cold storage of samples", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY),
  }, ["Fridge log"]);
  const form = openIssue(w.db, made.forms[0].id)!, ids = reviewers.map((r) => r.id);
  saveSopText(w.db, w.author, made.issue.id, FULL);
  saveSopText(w.db, w.author, form.id, LOG);
  for (const id of [made.issue.id, form.id]) await paper(w, id, ids);
  sendPack(w.db, w.controller, made.issue.id, ids, cairoDay());
  return { document: made.document, form: made.forms[0], id: made.issue.id, formId: form.id };
}
const itemOf = (w: World, issueId: number) => reviewedTogether(w.db, issueId).find((p) => p.issue.id === issueId)!;
const pages = (w: World, issueId: number) => pagesOf(w.db, itemOf(w, issueId))!;
/** Where these words are on the page of this issue, as a press or a drag would say it. */
function at(w: World, issueId: number, words: string, whole = false) {
  const { text, sha256 } = pages(w, issueId), { lines } = readLines(text);
  const line = lines.find((l) => l.text.includes(words))!;
  if (whole) return { text: sha256, from: line.from + 1, to: line.from + 1 };
  const i = line.node.textBetween(0, line.node.content.size, "", " ").indexOf(words);
  return { text: sha256, from: line.from + 1 + i, to: line.from + 1 + i + words.length };
}
const note = (w: World, issueId: number, words: string, comment: string, by: User = w.reviewer, whole = false) => writeNote(w.db, by, issueId, { ...at(w, issueId, words, whole), comment });
const says = (w: World, issueId: number, by: User = w.reviewer, comments = "", outcome: "comments" | "no_comments" = "comments") =>
  recordPackReview(w.db, by, latestRound(w.db, issueId).find((r) => r.reviewer_id === by.id)!.id, outcome, comments, whatIsReadTogether(w.db, issueId));
const back = async (w: World, issueId: number, reply = "", by: User = w.author) => {
  for (const p of reviewedTogether(w.db, issueId)) await paper(w, p.issue.id, latestRound(w.db, issueId).map((r) => r.reviewer_id), by);
  return sendBack(w.db, by, issueId, reply, cairoDay());
};
const person = (w: World, hrId: string, name: string, roles: Role[]): User => {
  const u = createUser(w.db, actorOf(w.admin), { hrId, name, jobTitle: "QA Officer", managerHrId: null, joinedOn: "2025-01-05" }, "Account for the test suite.");
  for (const r of roles) grantRole(w.db, w.admin, u.id, r, "Role for the test suite.");
  w.db.prepare("UPDATE users SET password_hash = 'set before the test' WHERE id = ?").run(u.id);
  return getUser(w.db, u.id)!;
};
const on = (n: Note) => [n.place, n.said, n.comment];

describe("the lines of a text (DC-40)", () => {
  const doc = richFrom(FULL, "SOP"), lines = linesIn(doc);
  it("DC-40 every line is known by its place, as a person names it", () => {
    expect(lines.map((l) => [l.place, l.text])).toEqual([
      ["Purpose", "To keep the samples cold."], ["Scope", "Every sample fridge."],
      ["Abbreviations", "This SOP uses no abbreviations."], ["Definitions", "No terms in this SOP need a definition."],
      ...["Role", "Responsibilities", "QA Specialist", "Reads the fridge", "Tells the manager"].map((x) => ["a table in Responsibilities", x]),
      ["7.1", "Reading"], ["7.1.1", "Read the fridge at 9:00."], ["7.1.2", "Write the reading in the log."],
      ["a table in 7.1", "Time"], ["a table in 7.1", "Reading"], ["a table in 7.1", "9:00"], ["a table in 7.1", "4 C"],
      ["7.1.3", "Close the door."], ["7.2", "Telling Quality"], ["7.2.1", "Tell Quality at once when it is above 8 C."], ["under 7.2.1", "By phone, then in writing."],
      ["References", "None."], ["Appendices", "None."],
    ]);
  });

  it("DC-40 a press is on the line, a drag on its words, and a drag over two lines on the first of them", () => {
    const line = lines.find((l) => l.place === "7.1.1")!, next = lines.find((l) => l.place === "7.1.2")!;
    const start = line.from + 1;
    expect(placeIn(lines, { from: start + 3, to: start + 3 })).toMatchObject({ from: line.from, to: line.to });
    expect(placeIn(lines, { from: start + 4, to: start + 11 })).toMatchObject({ from: start + 5, to: start + 11 }); // " fridge" without its space
    expect(placeIn(lines, { from: start + 19, to: next.from + 5 })).toMatchObject({ from: start + 19, to: line.to - 1 });
    expect(placeIn(lines, { from: start, to: line.to - 1 })).toMatchObject({ from: line.from, to: line.to });
    expect(placeIn(lines, { from: doc.content.size + 5, to: doc.content.size + 9 })).toBeNull();
  });

  it("DC-40 a place is followed to its line when the text changes: a line put in above, a line changed, a line moved, a line taken out", () => {
    const spanOf = (words: string) => {
      const l = lines.find((x) => x.text.includes(words))!, i = l.node.textContent.indexOf(words);
      return { from: l.from + 1 + i, to: l.from + 1 + i + words.length };
    };
    const now = (t: SopText, words: string) => {
      const d = richFrom(t, "SOP"), after = linesIn(d), [is] = follow(lines, after, [spanOf(words)]);
      return is && [lineAt(after, is.from, is.to)!.place, d.textBetween(is.from, is.to, " ")];
    };
    expect(now(withStep("7.1.1.", "7.1.1. Wash your hands.\n7.1.2."), "9:00.")).toEqual(["7.1.2", "9:00."]);
    expect(now(withStep("at 9:00.", "every day at 9:00 sharp."), "9:00")).toEqual(["7.1.1", "9:00"]);
    // The line is still there and the words are not: the comment stays on its line.
    expect(now(withStep("at 9:00.", "every morning."), "9:00.")).toEqual(["7.1.1", "Read the fridge every morning."]);
    expect(now(withStep("7.1.3. Close the door.", ""), "door")).toBeNull();
    const moved = { ...FULL, procedure: [{ heading: "Reading", text: "7.1.1. Read the fridge at 9:00.\n7.1.2. Write the reading in the log." }, { heading: "Telling Quality", text: "7.2.1. Tell Quality at once when it is above 8 C.\n7.2.2. Close the door." }] };
    expect(now(moved, "door")).toEqual(["7.2.2", "door"]);
    // A cell written again with none of its words is still that cell; a line that moved up into the place of another is not the other.
    const cells = withStep("| 9:00 | 4 C |", "| Every morning | Five degrees |");
    expect(now(cells, "4 C")).toEqual(["a table in 7.1", "Five degrees"]);
    expect(now({ ...FULL, responsibilities: [{ ...FULL.responsibilities[0], role: "Pharmacist on duty" }] }, "QA Specialist")).toEqual(["a table in Responsibilities", "Pharmacist on duty"]);
    expect(now(withStep("\n7.1.3. Close the door.", "", withStep("Write the reading in the log.", "Close the door.")), "log")).toBeNull();
  });
});

describe("a comment on the line itself (DC-40)", () => {
  it("DC-40 a reviewer writes on a line, on words and on the whole of it; each keeps its place and the words it is on", async () => {
    const w = await makeWorld(), r = await underReview(w);
    note(w, r.id, "8 C", "The limit is 8 degrees Celsius.");
    note(w, r.id, "Read the fridge", "Who reads it on a Friday?", w.reviewer, true);
    writeNote(w.db, w.reviewer, r.id, { comment: "The title could say which samples." });
    expect(unsentNotes(w.db, r.id, w.reviewer.id).map(on)).toEqual([
      ["", "", "The title could say which samples."], ["7.1.1", "Read the fridge at 9:00.", "Who reads it on a Friday?"], ["7.2.1", "8 C", "The limit is 8 degrees Celsius."],
    ]);
    // On a form of the pack too: one review, one answer.
    note(w, r.formId, "Date", "Say the day first.", w.reviewer, true);
    expect(unsentNotes(w.db, r.id, w.reviewer.id)).toHaveLength(4);
    expect(unsentNotes(w.db, r.formId, w.reviewer.id)).toHaveLength(4);
  });

  it("DC-40 until it is sent a comment is its writer's own: they change it and delete it, nobody else sees or touches it", async () => {
    const w = await makeWorld(), r = await underReview(w, [w.reviewer, w.controller]);
    const a = note(w, r.id, "8 C", "First words."), b = note(w, r.id, "door", "Which door?");
    expect(changeNote(w.db, w.reviewer, a.id, "  Better words.  ").comment).toBe("Better words.");
    expect(() => changeNote(w.db, w.controller, a.id, "Not mine.")).toThrow(/not here any more/);
    expect(() => deleteNote(w.db, w.author, a.id)).toThrow(/not here any more/);
    expect([unsentNotes(w.db, r.id, w.controller.id), sentNotes(w.db, r.id).size]).toEqual([[], 0]);
    deleteNote(w.db, w.reviewer, b.id);
    expect(unsentNotes(w.db, r.id, w.reviewer.id).map((n) => n.id)).toEqual([a.id]);
    expect(() => changeNote(w.db, w.reviewer, a.id, " x ")).toThrow("Write your comment first.");
    expect(() => changeNote(w.db, w.reviewer, a.id, "x".repeat(4001))).toThrow(/4,000 characters/);
  });

  it("DC-40 only someone asked to review it now writes a comment, on a line of the text as it is now", async () => {
    const w = await makeWorld(), r = await underReview(w);
    const place = at(w, r.id, "8 C");
    for (const u of [w.author, w.approver, w.controller, w.rep]) expect(() => writeNote(w.db, u, r.id, { ...place, comment: "A comment." })).toThrow(/not asked to review/);
    expect(() => writeNote(w.db, w.reviewer, r.id, { ...place, from: 99_999, to: 99_999, comment: "A comment." })).toThrow(/no line there/);
    expect(() => writeNote(w.db, w.reviewer, r.id, { ...place, from: "1", to: "2", comment: "A comment." })).toThrow(/no line there/);
    saveSopText(w.db, w.author, r.id, withStep("at 9:00", "at 8:00"));
    expect(() => writeNote(w.db, w.reviewer, r.id, { ...place, comment: "A comment." })).toThrow(/was changed while you read it/);
    writeNote(w.db, w.reviewer, r.id, { ...at(w, r.id, "8 C"), comment: "On the text as it is now." });
    expect(unsentNotes(w.db, r.id, w.reviewer.id)).toHaveLength(1);
  });

  it("DC-40 the comments go with the answer, and from then on they stay as they were sent", async () => {
    const w = await makeWorld(), r = await underReview(w);
    const a = note(w, r.id, "8 C", "The limit is 8 degrees Celsius.");
    expect(() => says(w, r.id, w.reviewer, "", "no_comments")).toThrow("You wrote 1 comment. Send it, or delete it first.");
    expect(() => says(w, r.id, w.reviewer, "x")).toThrow("Please write your comments.");
    says(w, r.id);
    expect([getIssue(w.db, r.id)!.status, getIssue(w.db, r.formId)!.status]).toEqual(["draft", "draft"]);
    expect(latestRound(w.db, r.id).map((x) => [x.outcome, x.comments])).toEqual([["comments", null]]);
    const said = w.db.prepare("SELECT summary, after_json FROM audit_events WHERE action = 'Review recorded' AND entity_ref = ?").get(r.document.code) as { summary: string; after_json: string };
    expect(said.summary).toMatch(/Salma Hegazy reviewed .*: 1 comment\.$/);
    expect(JSON.parse(said.after_json).notes).toEqual([{ place: "7.2.1", said: "8 C", comment: "The limit is 8 degrees Celsius." }]);
    for (const work of [() => changeNote(w.db, w.reviewer, a.id, "Something else."), () => deleteNote(w.db, w.reviewer, a.id)]) expect(work).toThrow(/was sent, so it stays as it is/);
    expect(() => w.db.prepare("UPDATE review_notes SET comment = 'Something else.' WHERE id = ?").run(a.id)).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM review_notes WHERE id = ?").run(a.id)).toThrow(/never deleted/);
    expect(() => w.db.prepare("INSERT INTO review_notes (review_id, comment, written_at) VALUES (?, 'Added later.', ?)").run(a.review_id, `${TODAY}T09:00:00.000Z`)).toThrow(/only while its reviewer is asked/);
  });

  it("DC-40 a review with neither a comment nor words in the box is refused, and one with no comments still says so", async () => {
    const w = await makeWorld(), r = await underReview(w);
    expect(() => says(w, r.id)).toThrow("Please write your comments.");
    says(w, r.id, w.reviewer, "", "no_comments");
    expect(latestRound(w.db, r.id)[0].outcome).toBe("no_comments");
  });

  it("DC-40 a text changed before the answer loses no comment: it is put on its line as it is now, and one whose line is gone keeps the words it was on", async () => {
    const w = await makeWorld(), r = await underReview(w);
    note(w, r.id, "8 C", "The limit is 8 degrees Celsius.");
    note(w, r.id, "door", "Which door?");
    saveSopText(w.db, w.author, r.id, { ...FULL, procedure: [{ heading: "Before", text: "7.1.1. Wash your hands." }, ...withStep("7.1.3. Close the door.", "").procedure] });
    const notes = unsentNotes(w.db, r.id, w.reviewer.id), now = placeNotes(w.db, itemOf(w, r.id), notes, pages(w, r.id).text);
    expect(notes.map((n) => !!now.get(n.id))).toEqual([false, true]);
    await papersNow(w, r.id);
    says(w, r.id);
    expect(commentsOn(w.db, r.id).map((n) => [n.place, n.said])).toEqual([["7.1.3", "door"], ["7.3.1", "8 C"]]);
  });

  it("DC-40 a comment whose place does not say its words is looked for by the words", async () => {
    const w = await makeWorld(), r = await underReview(w), n = note(w, r.id, "door", "Which door?"), door = at(w, r.id, "door", true);
    w.db.prepare("UPDATE review_notes SET from_pos = 2, to_pos = 5 WHERE id = ?").run(n.id);
    const place = () => placeNotes(w.db, itemOf(w, r.id), unsentNotes(w.db, r.id, w.reviewer.id), pages(w, r.id).text).get(n.id)!;
    expect(place().from).toBe(door.from - 1);
    // Said nowhere, it stands nowhere: it is never shown on a line it was not written on.
    w.db.prepare("UPDATE review_notes SET said = 'the lift' WHERE id = ?").run(n.id);
    expect(place()).toBeNull();
  });

  it("DC-40 DC-11 the text a reviewer reads on its page is recorded once for each version of it, and only for someone asked", async () => {
    const w = await makeWorld(), r = await underReview(w);
    const reads = () => (w.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'Document read on its page' AND entity_ref = ?").get(r.document.code) as { n: number }).n;
    expect([recordReading(w.db, w.reviewer, r.id), recordReading(w.db, w.reviewer, r.id), reads()]).toEqual([true, false, 1]);
    for (const u of [w.author, w.controller]) expect(recordReading(w.db, u, r.id)).toBe(false);
    saveSopText(w.db, w.author, r.id, withStep("at 9:00", "at 8:00"));
    expect([recordReading(w.db, w.reviewer, r.id), reads()]).toEqual([true, 2]);
  });

  it("DC-40 DC-09 whoever answered goes where the document is theirs to open, and Home when it is not any more", async () => {
    const w = await makeWorld(), r = await underReview(w);
    expect(afterReview(w.db, w.reviewer, r.document)).toBe(`/documents/${r.document.code}`);
    note(w, r.id, "8 C", "The limit is 8 degrees Celsius.");
    says(w, r.id);
    expect(afterReview(w.db, w.reviewer, r.document)).toBe(`/?reviewed=${r.document.code}`);
    expect(afterReview(w.db, w.author, r.document)).toBe(`/documents/${r.document.code}`);
    // Whoever was never asked learns nothing, not even that it exists.
    expect(afterReview(w.db, w.rep, r.document)).toBeNull();
  });

  it("DC-40 DC-31 when a change ends an answer, its comments are before the reviewer again, to send, change or delete", async () => {
    const w = await makeWorld(), r = await underReview(w, [w.reviewer, w.controller]);
    note(w, r.id, "8 C", "The limit is 8 degrees Celsius.");
    says(w, r.id);
    note(w, r.id, "door", "Which door?", w.controller);
    saveSopText(w.db, w.author, r.id, withStep("at 9:00", "at 8:00"));
    // The one who had answered and the one who had not: neither writes anything again.
    expect(unsentNotes(w.db, r.id, w.reviewer.id).map(on)).toEqual([["7.2.1", "8 C", "The limit is 8 degrees Celsius."]]);
    expect(unsentNotes(w.db, r.id, w.controller.id).map(on)).toEqual([["7.1.3", "door", "Which door?"]]);
    const old = reviewsOf(w.db, r.id).find((x) => x.reviewer_id === w.reviewer.id && x.ended === "cancelled")!;
    expect(notesOf(w.db, old.id).map(on)).toEqual([["7.2.1", "8 C", "The limit is 8 degrees Celsius."]]);
    deleteNote(w.db, w.reviewer, unsentNotes(w.db, r.id, w.reviewer.id)[0].id);
    expect(notesOf(w.db, old.id)).toHaveLength(1);
  });

  it("DC-40 DC-32 a comment never passes to another person: whoever replaces a reviewer starts with none", async () => {
    const w = await makeWorld(), r = await underReview(w), other = person(w, "T-21", "Heba Sami", ["reviewer"]);
    const a = note(w, r.id, "8 C", "The limit is 8 degrees Celsius."), mine = latestRound(w.db, r.id)[0];
    clock("2026-12-22");
    replaceReviewer(w.db, w.controller, mine.id, other.id);
    expect([unsentNotes(w.db, r.id, other.id), unsentNotes(w.db, r.id, w.reviewer.id)]).toEqual([[], []]);
    expect(() => changeNote(w.db, w.reviewer, a.id, "Later words.")).toThrow(/was sent, so it stays|not here any more/);
    const theirs = latestRound(w.db, r.id)[0];
    expect(() => w.db.prepare("UPDATE review_notes SET review_id = ? WHERE id = ?").run(theirs.id, a.id)).toThrow(/never passes to another person/);
  });

  it("DC-40 DC-33 sent back to Draft before they answered, a reviewer finds their comments again when it returns", async () => {
    const w = await makeWorld(), r = await underReview(w);
    note(w, r.id, "8 C", "The limit is 8 degrees Celsius.");
    returnPack(w.db, w.controller, r.id, "The scope is not finished.");
    expect(unsentNotes(w.db, r.id, w.reviewer.id)).toEqual([]);
    expect(leftToAnswer(w.db, r.id)).toBeNull();
    for (const id of [r.id, r.formId]) await paper(w, id, [w.reviewer.id]);
    sendPack(w.db, w.controller, r.id, [w.reviewer.id], cairoDay());
    expect(unsentNotes(w.db, r.id, w.reviewer.id).map(on)).toEqual([["7.2.1", "8 C", "The limit is 8 degrees Celsius."]]);
  });
});

describe("each comment is answered on its line (DC-41)", () => {
  /** Sent back to its author with one comment on the SOP and one on its form. */
  async function returned(w: World, comments = "") {
    const r = await underReview(w), a = note(w, r.id, "8 C", "The limit is 8 degrees Celsius."), b = note(w, r.formId, "Date", "Say the day first.");
    says(w, r.id, w.reviewer, comments);
    return { ...r, a, b };
  }

  it("DC-41 its author answers each one, changed or not and why; nobody else does, and the one who wrote it least of all", async () => {
    const w = await makeWorld(), r = await returned(w);
    expect(leftToAnswer(w.db, r.id)).toBe(`Answer each comment on its line first: 1 comment in ${r.document.code}, 1 comment in ${r.form.code}.`);
    for (const u of [w.approver, w.rep]) expect(() => answerNote(w.db, u, r.a.id, "changed", "")).toThrow(/Only its author or Document Control/);
    expect(() => answerNote(w.db, w.author, r.a.id, "no_change", " ")).toThrow("Write why it is not changed.");
    expect(() => answerNote(w.db, w.author, r.a.id, "perhaps", "Words.")).toThrow(/Choose Changed, or No change/);
    expect(answerNote(w.db, w.author, r.a.id, "changed", "").answer).toMatchObject({ kind: "changed", words: "", by: "Dina Lotfy" });
    // It is open until the document goes back: the author thinks again.
    expect(answerNote(w.db, w.author, r.a.id, "no_change", "It is 8 in the guideline.").answer).toMatchObject({ kind: "no_change", words: "It is 8 in the guideline." });
    expect(answerNote(w.db, w.controller, r.b.id, "changed", "").answer!.by).toBe("Mona Adel");
    expect(leftToAnswer(w.db, r.id)).toBeNull();
  });

  it("DC-41 the author answers what was sent, once the document is back: not while another person still reads it, and never what was not sent", async () => {
    const w = await makeWorld(), other = person(w, "T-21", "Heba Sami", ["reviewer"]), r = await underReview(w, [w.reviewer, other]);
    const sent = note(w, r.id, "8 C", "The limit is 8 degrees Celsius."), kept = note(w, r.id, "door", "Which door?", other);
    says(w, r.id);
    expect(getIssue(w.db, r.id)!.status).toBe("in_review");
    expect(commentsOn(w.db, r.id)).toEqual([]);
    expect(() => answerNote(w.db, w.author, sent.id, "changed", "")).toThrow(/not waiting for an answer now/);
    returnPack(w.db, w.controller, r.id, "The scope is not finished.");
    expect(commentsOn(w.db, r.id).map((n) => n.id)).toEqual([sent.id]);
    expect(() => answerNote(w.db, w.author, kept.id, "changed", "")).toThrow(/not waiting for an answer now/);
    expect(leftToAnswer(w.db, r.id)).toMatch(/1 comment in/);
  });

  it("DC-41 AC-08 a document controller who reviewed it does not answer their own comment", async () => {
    const w = await makeWorld(), r = await underReview(w, [w.controller]), a = note(w, r.id, "8 C", "The limit is 8 degrees Celsius.", w.controller);
    says(w, r.id, w.controller);
    expect(() => answerNote(w.db, w.controller, a.id, "changed", "")).toThrow(/You wrote this comment/);
    const force = () => w.db.prepare("INSERT INTO review_note_answers (note_id, kind, words, answered_by, answered_at) VALUES (?, 'changed', '', ?, ?)").run(a.id, w.controller.id, `${TODAY}T09:00:00.000Z`);
    expect(force).toThrow(/does not answer it/);
    answerNote(w.db, w.author, a.id, "changed", "");
    expect(() => w.db.prepare("UPDATE review_note_answers SET answered_by = ? WHERE note_id = ?").run(w.controller.id, a.id)).toThrow(/does not answer it/);
  });

  it("DC-41 it does not go back while a comment is unanswered, whoever sends it, and the database refuses it too", async () => {
    const w = await makeWorld(), r = await returned(w);
    answerNote(w.db, w.author, r.a.id, "changed", "");
    await expect(back(w, r.id)).rejects.toThrow(`1 comment in ${r.form.code}`);
    expect(() => sendPack(w.db, w.controller, r.id, [w.reviewer.id], cairoDay())).toThrow(`1 comment in ${r.form.code}`);
    expect(() => w.db.prepare("UPDATE issues SET status = 'in_review' WHERE id = ?").run(r.formId)).toThrow(/is not answered yet/);
    answerNote(w.db, w.author, r.b.id, "changed", "");
    await back(w, r.id);
    expect(getIssue(w.db, r.id)!.status).toBe("in_review");
  });

  it("DC-41 sent to other reviewers, or settled, the answers are in the audit trail all the same", async () => {
    const w = await makeWorld(), r = await returned(w), other = person(w, "T-21", "Heba Sami", ["reviewer"]);
    const told = (action: string) => JSON.parse(lastAuditOf(w.db, action).after_json as string) as { round: number; answers?: { comment: string; answer: string; words: string; by: string }[] };
    answerNote(w.db, w.author, r.a.id, "no_change", "It is 8 in the guideline.");
    answerNote(w.db, w.author, r.b.id, "changed", "");
    for (const id of [r.id, r.formId]) await paper(w, id, [other.id]);
    sendPack(w.db, w.controller, r.id, [other.id], cairoDay());
    expect(lastAuditOf(w.db, "Comments answered").summary).toBe(`The comments of round 1 on ${r.document.code} were answered, and Mona Adel sent it for review again.`);
    expect(told("Comments answered")).toMatchObject({ round: 1, answers: [{ comment: "The limit is 8 degrees Celsius.", answer: "no_change", words: "It is 8 in the guideline.", by: "Dina Lotfy" }, { comment: "Say the day first.", answer: "changed" }] });
    // The second round is answered in part when the Quality Approver settles it.
    const c = note(w, r.id, "door", "Which door?", other);
    note(w, r.formId, "Reading", "In which unit?", other);
    says(w, r.id, other);
    answerNote(w.db, w.author, c.id, "no_change", "There is one door.");
    settleComments(w.db, w.approver, r.id, "The guideline writes it this way.");
    const settled = (w.db.prepare("SELECT entity_ref, after_json FROM audit_events WHERE action = 'Comments settled' ORDER BY seq").all() as { entity_ref: string; after_json: string }[]).map((x) => [x.entity_ref, JSON.parse(x.after_json).answers]);
    expect(settled).toEqual([[r.document.code, [expect.objectContaining({ comment: "Which door?", answer: "no_change", words: "There is one door.", by: "Dina Lotfy" })]], [r.form.code, undefined]]);
  });

  it("DC-41 a document sent for the first time says nothing of answers", async () => {
    const w = await makeWorld();
    await underReview(w);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'Comments answered'").get()).toEqual({ n: 0 });
  });

  it("DC-41 with every comment answered on its line no reply is asked for, and AEGIS counts the answers itself", async () => {
    const w = await makeWorld(), r = await returned(w);
    answerNote(w.db, w.author, r.a.id, "no_change", "It is 8 in the guideline.");
    answerNote(w.db, w.author, r.b.id, "changed", "");
    expect(needsReply(w.db, r.id)).toBe(false);
    await expect(back(w, r.id, "ok")).rejects.toThrow(/Write what you did/);
    await back(w, r.id);
    expect(decisionsOf(w.db, r.id).map((d) => [d.reason, JSON.parse(d.details)])).toEqual([["Each comment is answered on its line: 1 changed, 1 not changed, with the reason.", { counted: true }]]);
    const told = JSON.parse((w.db.prepare("SELECT after_json FROM audit_events WHERE action = 'Comments answered'").get() as { after_json: string }).after_json);
    expect(told.answers).toEqual([
      { document: r.document.code, reviewer: "Salma Hegazy", place: "7.2.1", said: "8 C", comment: "The limit is 8 degrees Celsius.", answer: "no_change", words: "It is 8 in the guideline.", by: "Dina Lotfy" },
      { document: r.form.code, reviewer: "Salma Hegazy", place: expect.any(String), said: "Date", comment: "Say the day first.", answer: "changed", words: "", by: "Dina Lotfy" },
    ]);
  });

  it("DC-41 a comment in the box on the whole document still asks for a reply in words", async () => {
    const w = await makeWorld(), r = await returned(w, "It reads well, but it is long.");
    for (const n of [r.a, r.b]) answerNote(w.db, w.author, n.id, "changed", "");
    expect(needsReply(w.db, r.id)).toBe(true);
    await expect(back(w, r.id)).rejects.toThrow(/Write what you did about the comments/);
    await back(w, r.id, "Shortened where it could be.");
    expect(decisionsOf(w.db, r.id)[0]).toMatchObject({ reason: "Shortened where it could be.", details: "{}" });
  });

  it("DC-41 the answers are fixed once it went back", async () => {
    const w = await makeWorld(), r = await returned(w);
    for (const n of [r.a, r.b]) answerNote(w.db, w.author, n.id, "changed", "");
    await back(w, r.id);
    expect(() => answerNote(w.db, w.author, r.a.id, "no_change", "I changed my mind.")).toThrow(/not waiting for an answer now/);
    expect(() => w.db.prepare("UPDATE review_note_answers SET words = 'Later words.' WHERE note_id = ?").run(r.a.id)).toThrow(/fixed once/);
    expect(() => w.db.prepare("DELETE FROM review_note_answers WHERE note_id = ?").run(r.a.id)).toThrow(/fixed once/);
    // Nor is a comment answered before it was sent.
    const early = note(w, r.id, "door", "Which door?");
    expect(() => answerNote(w.db, w.author, early.id, "changed", "")).toThrow(/not waiting for an answer now/);
    expect(() => w.db.prepare("INSERT INTO review_note_answers (note_id, kind, words, answered_by, answered_at) VALUES (?, 'changed', '', ?, ?)").run(early.id, w.author.id, `${TODAY}T09:00:00.000Z`)).toThrow(/only while its document is back/);
  });

  it("DC-41 DC-33 comments the Quality Approver settled are settled: nothing is left to answer, and it goes on", async () => {
    const w = await makeWorld(), r = await returned(w);
    for (const n of [r.a, r.b]) answerNote(w.db, w.author, n.id, "no_change", "It is right as it is.");
    await back(w, r.id);
    note(w, r.id, "8 C", "I still ask for degrees Celsius.");
    says(w, r.id);
    expect(leftToAnswer(w.db, r.id)).toMatch(/1 comment in/);
    settleComments(w.db, w.approver, r.id, "The guideline writes it this way.");
    expect(getIssue(w.db, r.id)!.status).toBe("in_review");
    returnPack(w.db, w.controller, r.id, "The paper is to be printed again.");
    expect([commentsOn(w.db, r.id), leftToAnswer(w.db, r.id)]).toEqual([[], null]);
    for (const id of [r.id, r.formId]) await paper(w, id, [w.reviewer.id]);
    sendPack(w.db, w.controller, r.id, [w.reviewer.id], cairoDay());
    expect(getIssue(w.db, r.id)!.status).toBe("in_review");
  });
});

describe("the second reading shows what became of each comment (DC-42)", () => {
  it("DC-42 every change that is listed leads to its line on the page, a row of a table and a duty beside its role too", () => {
    const lines = linesIn(richFrom(FULL, "SOP")), found = (text: string) => lineSaying(lines, text)?.text;
    // Only the name of a section whose first line has a number of its own is not a line.
    expect(writtenParas(FULL).map((p) => p.text).filter((t) => !found(t))).toEqual(["Procedure"]);
    expect(["QA Specialist: - Reads the fridge", "| Time | Reading |", "| 9:00 | | 4 C |", "Scope", "Reading", "Read the fridge at 9:00."].map(found)).toEqual(["QA Specialist", "Time", "9:00", "Every sample fridge.", "Reading", "Read the fridge at 9:00."]);
    expect(["Read the fridge at 10:00.", "| | |", "| 9:00 | 5 C |"].map(found)).toEqual([undefined, undefined, undefined]);
  });

  it("DC-42 each comment with its answer, the line as it was and the line as it is now", async () => {
    const w = await makeWorld(), r = await underReview(w);
    const a = note(w, r.id, "8 C", "The limit is 8 degrees Celsius."), b = note(w, r.id, "door", "Which door?"), c = note(w, r.id, "log", "Name the form.");
    says(w, r.id);
    expect(settledNotes(w.db, itemOf(w, r.id), w.reviewer.id)).toEqual([]); // not asked again yet
    saveSopText(w.db, w.author, r.id, withStep("7.1.3. Close the door.", "", withStep("8 C", "8 °C (degrees Celsius)")));
    answerNote(w.db, w.author, a.id, "changed", "");
    answerNote(w.db, w.author, b.id, "changed", "The step is taken out.");
    answerNote(w.db, w.author, c.id, "no_change", "The form is named in section 5.");
    await back(w, r.id);
    expect(settledNotes(w.db, itemOf(w, r.id), w.reviewer.id).map((n) => [n.comment, n.answer!.kind, n.answer!.words, n.now])).toEqual([
      ["Name the form.", "no_change", "The form is named in section 5.", "Write the reading in the log."],
      ["Which door?", "changed", "The step is taken out.", null],
      ["The limit is 8 degrees Celsius.", "changed", "", "Tell Quality at once when it is above 8 °C (degrees Celsius)."],
    ]);
    // Nothing of the round before is theirs to send again, and a new comment is a comment of this round.
    expect(unsentNotes(w.db, r.id, w.reviewer.id)).toEqual([]);
    expect(settledNotes(w.db, itemOf(w, r.id), w.controller.id)).toEqual([]);
  });
});

describe("the record (DC-40, DC-41)", () => {
  it("DC-40 a store of schema 28 gains the comments and is then the same as a new one", () => {
    const sqlite = process.getBuiltinModule("node:sqlite"), old = new sqlite.DatabaseSync(":memory:");
    old.exec(beforeSchema29(SCHEMA));
    for (let v = 29; v <= SCHEMA_VERSION; v += 1) old.exec(MIGRATIONS[v]);
    expect(shapeOf(old)).toEqual(shapeOf(openDb(":memory:")));
  });

  it("DC-40 a comment that was sent is not written over through a review that is still open", async () => {
    const w = await makeWorld(), other = person(w, "T-21", "Heba Sami", ["reviewer"]), r = await underReview(w, [w.reviewer, other]), a = note(w, r.id, "8 C", "The limit is 8 degrees Celsius.");
    says(w, r.id);
    const open = latestRound(w.db, r.id).find((x) => x.reviewer_id === other.id)!.id;
    expect(() => w.db.prepare("INSERT OR REPLACE INTO review_notes (id, review_id, comment, written_at) VALUES (?, ?, 'Nothing to say.', ?)").run(a.id, open, `${TODAY}T09:00:00.000Z`)).toThrow(/never written over/);
    expect(notesOf(w.db, a.review_id)[0].comment).toBe("The limit is 8 degrees Celsius.");
  });

  it("DC-41 what is sent back says so in the audit trail, and the chain holds", async () => {
    const w = await makeWorld(), r = await underReview(w), a = note(w, r.id, "8 C", "The limit is 8 degrees Celsius.");
    says(w, r.id);
    answerNote(w.db, w.author, a.id, "changed", "");
    await back(w, r.id);
    expect(lastAudit(w.db).action).toBe("Sent for review");
    expect(numbersOf(richSchema.nodeFromJSON(pages(w, r.id).text)).parts.length).toBeGreaterThan(0);
  });
});
