import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { describe, expect, it } from "vitest";
import { comparable, compareIssues, writtenParas } from "../src/lib/compare.ts";
import { compareParas, diff, readsAs, saidOnce, wordPieces } from "../src/lib/lines.ts";
import { createDocument, getIssue, openRevision, recordReview, reviewsOf, sendForReview } from "../src/lib/documents.ts";
import { filesDir } from "../src/lib/files.ts";
import { makeSopPdf, saveSopText, type SopText } from "../src/lib/sop-text.ts";
import { sopPaperHtml } from "../src/paper/paper.ts";
import { approve, effectiveDocument, makeWorld, pdfBytes, TODAY, type World } from "./helpers.ts";

const FIRST: SopText = {
  purpose: "To keep the sample fridge between 2 and 8 degrees.", scope: "Every sample fridge in the offices.", definitions: [], abbreviations: [{ term: "QA", meaning: "Quality Assurance" }],
  responsibilities: [{ role: "Office manager", duties: "Reads the fridge every morning." }],
  procedure: [{ heading: "Reading the fridge", text: "Read the thermometer at 9 every morning.\nWrite the reading in the log." }],
  references: ["QAS001"], appendices: [],
};
const SECOND: SopText = {
  ...FIRST,
  responsibilities: [{ role: "Office manager", duties: "Reads the fridge every morning and every evening." }],
  procedure: [{ heading: "Reading the fridge", text: "Read the thermometer at 9 every morning and at 5 every evening.\nTell Quality the same day of any reading above 8 degrees." }],
  references: [],
};

const print = async (html: string) => pdfBytes(`paper ${html.length} ${Math.random()}`);

/** QAS001 issue 01 written in AEGIS and Effective, and issue 02 being written with SECOND. */
async function twoIssues(w: World) {
  const { document, issue } = createDocument(w.db, w.controller, {
    type: "SOP", department: "QA", title: "Sample fridge temperature", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01 request 2026-009",
  });
  saveSopText(w.db, w.author, issue.id, FIRST);
  await makeSopPdf(w.db, w.controller, issue.id, w.dataDir, (f, t, at) => sopPaperHtml(f, t, at), print, [w.reviewer.id]);
  sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
  recordReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
  approve(w, issue.id);
  const second = openRevision(w.db, w.controller, document.code, w.author.id, "Evening reading added.");
  saveSopText(w.db, w.author, second.id, SECOND);
  return { code: document.code, documentId: document.id, first: getIssue(w.db, issue.id)!, second };
}

describe("comparing two issues", () => {
  it("DC-28 the shortest edit keeps what stays, and a changed paragraph is shown word by word", () => {
    expect(diff(["a", "b", "c"], ["a", "c", "d"]).map((o) => `${o.op} ${o.a ?? o.b}`)).toEqual(["same a", "del b", "same c", "ins d"]);
    expect(diff([], ["x"]).map((o) => o.op)).toEqual(["ins"]);
    expect(diff(["x"], []).map((o) => o.op)).toEqual(["del"]);
    expect(wordPieces("Read it at 9 every morning.", "Read it at 9 every morning and evening.")).toEqual([
      { kind: "same", text: "Read it at 9 every " },
      { kind: "del", text: "morning." },
      { kind: "ins", text: "morning and evening." },
    ]);
    const p = (text: string, heading = false) => ({ text, heading });
    const rows = compareParas(
      [p("Purpose", true), p("Keep it cold."), p("Old line that goes away entirely.")],
      [p("Purpose", true), p("Keep it very cold."), p("A wholly new sentence about the log.")],
    );
    expect(rows.map((r) => r.kind)).toEqual(["same", "changed", "removed", "added"]);
    // A heading is never paired with a paragraph.
    expect(compareParas([p("Scope", true)], [p("Scope")]).map((r) => r.kind)).toEqual(["removed", "added"]);
  });

  it("DC-28 a column put in a table is told once, and never as a change in each of its rows", () => {
    const p = (text: string) => ({ text, heading: false });
    const was = ["| No | Copy | Taken by |", "| 1 | | |", "| 2 | | |", "| 3 | A | |", "After the table."].map(p);
    const now = ["| No | Copy | Taken by and date | Signature |", "| 1 | | | |", "| 2 | | | |", "| 3 | A | | |", "After the table."].map(p);
    const rows = compareParas(was, now);
    // Every row is known by its words, so the one whose words changed is told word by word, with no bars between empty cells.
    expect(rows.map((r) => (r.kind === "changed" ? (r.cells ?? r.pieces.map((x) => `${x.kind} ${x.text}`)) : r.kind))).toEqual([["same No | Copy | Taken by", "ins  and date | Signature"], [3, 4], [3, 4], [3, 4], "same"]);
    expect(saidOnce(rows).map((r) => (r.kind === "changed" ? [r.to.text, !!r.table] : r.kind))).toEqual([["| No | Copy | Taken by and date | Signature |", false], ["| 1 | | | |", true], "same"]);
    expect(readsAs("| 1 | | | A |")).toBe("1 | A");
    expect(readsAs("1 | A")).toBe("1 | A");
    // Another table that got a column too is another change.
    const two = saidOnce(compareParas([...was, ...was], [...now, ...now]));
    expect(two.filter((r) => r.kind === "changed" && r.table)).toHaveLength(2);
  });

  it("DC-28 words moved to another cell are told, in the rows of a new column too", () => {
    const p = (text: string) => ({ text, heading: false });
    const moved = saidOnce(compareParas([p("| 1 | A | |"), p("| 2 | B | |")], [p("| 1 | A | |"), p("| 2 | | B |")]));
    expect(moved.map((r) => (r.kind === "changed" ? r.cells : r.kind))).toEqual(["same", [3, 3]]);
    // One column more, and in the last row the word stands where the new column is.
    const both = saidOnce(compareParas([p("| 1 | A |"), p("| 2 | B |"), p("| 3 | C |")], [p("| 1 | A | |"), p("| 2 | B | |"), p("| 3 | | C |")]));
    expect(both.map((r) => r.kind === "changed" && [r.to.text, !!r.table])).toEqual([["| 1 | A | |", true], ["| 3 | | C |", false]]);
  });

  it("DC-28 the count of what changed says one for a column put in a table", async () => {
    const w = await makeWorld();
    const { code, second } = await twoIssues(w);
    const table = (t: string): SopText => ({ ...SECOND, appendices: [{ title: "Log", text: t }] });
    saveSopText(w.db, w.author, second.id, table("| Day | Reading |\n| 1 | |\n| 2 | |\n| 3 | |"));
    const before = await compareIssues(w.db, filesDir(w.dataDir), w.controller, code, 1, 2);
    await makeSopPdf(w.db, w.controller, second.id, w.dataDir, (f, t, at) => sopPaperHtml(f, t, at), print, [w.reviewer.id]);
    sendForReview(w.db, w.controller, second.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, second.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, second.id));
    approve(w, second.id);
    const third = openRevision(w.db, w.controller, code, w.author.id, "One column more.");
    saveSopText(w.db, w.author, third.id, table("| Day | Reading | |\n| 1 | | |\n| 2 | | |\n| 3 | | |"));
    expect(before.counts.added).toBe(5);
    const c = await compareIssues(w.db, filesDir(w.dataDir), w.controller, code, 2, 3);
    expect(c.rows.filter((r) => r.kind === "changed")).toHaveLength(4);
    expect([c.counts, c.laidOut]).toEqual([{ changed: 1, added: 0, removed: 0 }, false]);
  });

  it("DC-28 two issues written in AEGIS are compared section by section, from the text the signed paper was made from", async () => {
    const w = await makeWorld();
    const { code, first, second } = await twoIssues(w);
    expect(first.status).toBe("effective");
    expect(writtenParas(FIRST).filter((x) => x.heading).map((x) => x.text)).toEqual(["Purpose", "Scope", "Abbreviations", "Responsibilities", "Procedure", "Reading the fridge", "References"]);
    const c = await compareIssues(w.db, filesDir(w.dataDir), w.controller, code, 1, 2);
    expect([c.from.id, c.to.id]).toEqual([first.id, second.id]);
    expect([c.fromText.from, c.toText.from]).toEqual(["written", "written"]);
    expect(c.counts).toEqual({ changed: 2, added: 1, removed: 2 });
    const changed = c.rows.filter((r) => r.kind === "changed");
    expect(changed.map((r) => r.kind === "changed" && r.pieces.filter((x) => x.kind === "ins").map((x) => x.text.trim()))).toEqual([
      ["morning and every evening."],
      ["morning and at 5 every evening."],
    ]);
    expect(c.rows.filter((r) => r.kind === "removed").map((r) => r.kind === "removed" && r.para.text)).toEqual(["Write the reading in the log.", "References", "QAS001"]);
    expect(c.rows.filter((r) => r.kind === "added").map((r) => r.kind === "added" && r.para.text)).toEqual(["Tell Quality the same day of any reading above 8 degrees."]);
    // The other way round, what was put in is what was taken out.
    const back = await compareIssues(w.db, filesDir(w.dataDir), w.controller, code, 2, 1);
    expect(back.counts).toEqual({ changed: 2, added: 2, removed: 1 });
    await expect(compareIssues(w.db, filesDir(w.dataDir), w.controller, code, 2, 2)).rejects.toThrow("Choose two different issues to compare.");
  });

  it("DC-28 DC-09 an issue the person may not read is never offered or compared", async () => {
    const w = await makeWorld();
    const { code, documentId } = await twoIssues(w);
    // A representative reads the issue in use only; the draft of issue 02 is not theirs to see.
    expect(comparable(w.db, w.rep, documentId).map((i) => i.issue_no)).toEqual([1]);
    await expect(compareIssues(w.db, filesDir(w.dataDir), w.rep, code, 1, 2)).rejects.toThrow("You may compare only issues you may read.");
    // Its author and Quality may.
    expect(comparable(w.db, w.author, documentId).map((i) => i.issue_no)).toEqual([2, 1]);
    expect(comparable(w.db, w.controller, documentId).map((i) => i.issue_no)).toEqual([2, 1]);
  });

  it("DC-28 an issue that is only a scan says it has no words to compare", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    const next = openRevision(w.db, w.controller, document.code, w.author.id, "New issue.");
    const c = await compareIssues(w.db, filesDir(w.dataDir), w.controller, document.code, 1, next.issue_no);
    expect(c.fromText).toEqual({ from: null, why: "Issue 01 is a scan, with no words to compare." });
    expect(c.toText).toEqual({ from: null, why: "Issue 02 has no text or file yet." });
    expect(c.rows).toEqual([]);
  });
});
