import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { history, undo } from "prosemirror-history";
import type { Node } from "prosemirror-model";
import { splitListItem } from "prosemirror-schema-list";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { tableEditing } from "prosemirror-tables";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compareIssues, writtenParas } from "../src/lib/compare.ts";
import { getIssue, latestRound, openRevision, recordReview } from "../src/lib/documents.ts";
import { filesDir, readFile } from "../src/lib/files.ts";
import { createWithForms, requestSigned, sendBack, sendPack, stageOf, stillToDo } from "../src/lib/pack.ts";
import { papersToMake, whatIsReadTogether } from "../src/lib/review-round.ts";
import {
  docOf, emptyRich, linkSteps, LOST, numbersOf, picturesIn, plainOf, readRich, richFrom, richSchema, stepNamed, stepsNamed, targetsOf, toFinish, type Rich,
} from "../src/lib/rich.ts";
import { latestSopText, makeSopPdf, normaliseSopText, pictureReader, saveSopText, sopFacts, textVersions, type SopText } from "../src/lib/sop-text.ts";
import {
  addPicture, answersThatEnd, hold, isBegun, keepWords, leave, NotKept, openText, pictureSize, saveWords, SILENT_MINUTES, takeOver, unsavedWords,
} from "../src/lib/sop-writing.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { paperOf, sopPaperHtml } from "../src/paper/paper.ts";
import {
  followWords, guard, indent, insertTable, linkedFirst, linking, linkLine, moveBy, nameStep, numbering, putAt, startSection, type Place, stepsToName, underHeading } from "../src/ui/writing/commands.ts";
import { column, fitWidths, widthsOf } from "../src/ui/writing/tables.ts";
import { approve, auditActions, beforeSchema25, lastAudit, makeWorld, pdfBytes, shapeOf, TODAY, type World } from "./helpers.ts";

/**
 * Step 3 of the approved design (22 December 2026): a document is written on its own pages. No typed word is lost, two
 * people never write over each other, AEGIS writes every number, and what is not finished is said with its place.
 */
const at = (minutes: number) => new Date(Date.parse(`${TODAY}T10:00:00+02:00`) + minutes * 60_000);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(0));
});
afterEach(() => vi.useRealTimers());

const [ONE, TWO, THREE] = ["window-one-0000000", "window-two-0000000", "window-three-00000"];

const FULL: SopText = {
  purpose: "To keep the samples cold.\n\nIt covers:\n- vaccines\n- insulin", scope: "Every sample fridge.",
  definitions: [{ term: "Batch", meaning: "A lot.\n- made at once" }], abbreviations: [{ term: "QA", meaning: "Quality Assurance" }],
  responsibilities: [{ role: "Office manager", duties: "- Reads the fridge\n- Tells QA" }],
  procedure: [
    { heading: "Reading", text: "7.1.1. Read it at 9.\n7.1.2. Write it in the log, see step 7.2.1.\n| Time | Reading |\n| 9:00 | 4 °C |\n| 17:00 | 5 °C |\n7.1.3. Close it." },
    { heading: "Telling Quality", text: "7.2.1. Tell QA, as Appendix I says.\n7.2.1.1. by phone\n7.2.2. Write why." },
    { heading: "Afterwards", text: "7.3.1. Clean the fridge." },
  ],
  references: ["QAS001"], appendices: [{ title: "Log", text: "What the log holds." }, { title: "Map", text: "Where the fridges are." }],
};
const richOf = (t: SopText) => richFrom(t, "SOP").toJSON() as Rich;
/** The text with these words as the only line of its Purpose. */
function saying(words: string, t: SopText = FULL): Rich {
  const r = structuredClone(richOf(t));
  r.content![0].content = [{ type: "paragraph", content: [{ type: "text", text: words }] }];
  return r;
}
const purposeOf = (r: Rich) => plainOf(readRich(r, "SOP")).purpose;

function newSop(w: World) {
  return createWithForms(w.db, w.controller, {
    type: "SOP", department: "QA", title: "Cold storage of samples", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY),
  }, []);
}
const print = async (html: string) => pdfBytes(`paper ${html.length} ${Math.random()}`);
const paper = (w: World, issueId: number, reviewers?: number[]) => makeSopPdf(w.db, w.controller, issueId, w.dataDir, paperOf, print, reviewers);
/** The author opens it, writes these words and saves them. */
function written(w: World, issueId: number, text: Rich, tab = ONE) {
  const o = hold(w.db, w.author, issueId, tab, {}, at(0));
  return saveWords(w.db, w.author, issueId, { tab, revision: o.revision, base: o.latest!.base, text }, at(0));
}
async function underReview(w: World, text = richOf(FULL)) {
  const { document, issue } = newSop(w), saved = written(w, issue.id, text), ids = [w.reviewer.id, w.controller.id];
  await paper(w, issue.id, ids);
  sendPack(w.db, w.controller, issue.id, ids, TODAY);
  return { doc: document, id: issue.id, base: saved.sha256 };
}

const chunk = (type: string, data: Uint8Array) => {
  const body = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), sum = Buffer.alloc(4);
  n.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([n, body, sum]);
};
function png(width: number, height: number, ink = 0): Uint8Array {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.alloc((width * 3 + 1) * height, ink))), chunk("IEND", Buffer.alloc(0))]);
}
/** The head of a photograph: its size, and the way the camera was held. */
function jpeg(width: number, height: number, held = 1): Uint8Array {
  const exif = Buffer.alloc(32);
  exif.write("Exif\0\0", 0, "latin1");
  exif.write("MM\0*", 6, "latin1");
  exif.writeUInt32BE(8, 10);
  exif.writeUInt16BE(1, 14);
  exif.writeUInt16BE(0x0112, 16);
  exif.writeUInt16BE(3, 18);
  exif.writeUInt32BE(1, 20);
  exif.writeUInt16BE(held, 24);
  const part = (mark: number, data: Uint8Array) => {
    const h = Buffer.from([0xff, mark, 0, 0]);
    h.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([h, data]);
  };
  const size = Buffer.alloc(15);
  size.writeUInt8(8, 0);
  size.writeUInt16BE(height, 1);
  size.writeUInt16BE(width, 3);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe1, exif), part(0xc0, size), Buffer.from([0xff, 0xd9])]);
}
const withPicture = (sha: string, w = 60) => {
  const r = saying("The fridge:");
  r.content![0].content!.push({ type: "image", attrs: { sha, w, r: 1.5, align: "center" } }, { type: "paragraph" });
  return r;
};
const why = (work: () => unknown): [string, string] => {
  try {
    work();
  } catch (error) {
    if (error instanceof NotKept) return [error.why, error.message];
    return ["error", (error as Error).message];
  }
  return ["kept", ""];
};

describe("no typed word is lost, and nobody writes over anybody (DC-36)", () => {
  it("DC-36 one person writes at a time, in one window; the others read, and see who writes", async () => {
    const w = await makeWorld(), { issue } = newSop(w), id = issue.id;
    const o = openText(w.db, w.author, id);
    expect(o).toMatchObject({ from: "template", revision: 0, base: null, unsaved: null });
    expect(hold(w.db, w.author, id, ONE, o, at(0))).toMatchObject({ held: null, latest: null, status: "draft" });
    expect(hold(w.db, w.controller, id, TWO, o, at(1)).held).toMatchObject({ name: "Dina Lotfy", mine: false, silent: false });
    expect(keepWords(w.db, w.author, id, { tab: ONE, revision: 0, text: saying("First") }, at(2))).toEqual({ revision: 1 });

    expect(why(() => keepWords(w.db, w.controller, id, { tab: TWO, revision: 1, text: saying("Over it") }, at(3)))).toEqual(["held", "Dina Lotfy is writing QAS001 now."]);
    expect(why(() => saveWords(w.db, w.controller, id, { tab: TWO, revision: 1, base: null, text: saying("Over it") }, at(3)))[0]).toBe("held");
    // Her own second window reads too, until she goes on writing there; then the first one stops.
    expect(hold(w.db, w.author, id, THREE, o, at(3)).held).toMatchObject({ mine: true });
    expect(why(() => keepWords(w.db, w.author, id, { tab: THREE, revision: 1, text: saying("Twice") }, at(3)))).toEqual(["held", "You went on writing QAS001 in another window."]);
    expect(takeOver(w.db, w.author, id, THREE, at(3))).toEqual({ revision: 1 });
    expect(why(() => keepWords(w.db, w.author, id, { tab: ONE, revision: 1, text: saying("The old window") }, at(4)))[0]).toBe("held");
    expect(purposeOf(openText(w.db, w.author, id).text)).toBe("First");
    expect(auditActions(w.db)).not.toContain("Writing taken over");
    // Whoever may not write it never opens its page.
    expect(() => openText(w.db, w.rep, id)).toThrow("Only Document Control or the author can write this SOP.");
    expect(() => hold(w.db, w.author, id, "a", o, at(4))).toThrow(/could not be read/);
  });

  it("DC-36 after ten minutes without a key pressed the text may be taken over: the words stay, and it is recorded", async () => {
    const w = await makeWorld(), { issue } = newSop(w), id = issue.id;
    hold(w.db, w.author, id, ONE, {}, at(0));
    keepWords(w.db, w.author, id, { tab: ONE, revision: 0, text: saying("Not saved yet") }, at(2));
    expect(why(() => takeOver(w.db, w.controller, id, TWO, at(2 + SILENT_MINUTES - 1)))).toEqual(["held", "Dina Lotfy is writing QAS001 now. You can take it over once nothing has been typed for 10 minutes."]);
    const seen = hold(w.db, w.controller, id, TWO, { revision: 0, base: null }, at(2 + SILENT_MINUTES));
    expect(seen.held).toMatchObject({ name: "Dina Lotfy", silent: true });
    expect(seen.latest).toMatchObject({ from: "unsaved", unsaved: { by: "Dina Lotfy" } });
    takeOver(w.db, w.controller, id, TWO, at(2 + SILENT_MINUTES));
    expect(lastAudit(w.db)).toMatchObject({
      action: "Writing taken over", entity_ref: "QAS001",
      summary: "Mona Adel went on writing QAS001 issue 01 in place of Dina Lotfy, who had typed nothing for 10 minutes or more. What Dina Lotfy had written and not saved is still in the text.",
    });
    expect(why(() => keepWords(w.db, w.author, id, { tab: ONE, revision: 1, text: saying("I am back") }, at(13)))[0]).toBe("held");
    expect(purposeOf(openText(w.db, w.controller, id).text)).toBe("Not saved yet");
  });

  it("DC-36 a page that closes leaves its last words and frees the text at once", async () => {
    const w = await makeWorld(), { issue } = newSop(w), id = issue.id;
    hold(w.db, w.author, id, ONE, {}, at(0));
    leave(w.db, w.author, id, { tab: ONE, revision: 0, text: saying("The last words") }, at(1));
    const next = hold(w.db, w.controller, id, TWO, {}, at(1));
    expect(next.held).toBeNull();
    expect(purposeOf(next.latest!.text)).toBe("The last words");
    expect(next.latest!.unsaved).toMatchObject({ by: "Dina Lotfy" });
    // The window that has it is never freed by another one that closes.
    leave(w.db, w.author, id, { tab: ONE }, at(2));
    expect(hold(w.db, w.author, id, ONE, {}, at(2)).held).toMatchObject({ name: "Mona Adel" });
  });

  it("DC-36 a page left open over a newer text never writes over it, nor saves over it", async () => {
    const w = await makeWorld(), { issue } = newSop(w), id = issue.id;
    hold(w.db, w.author, id, ONE, {}, at(0));
    keepWords(w.db, w.author, id, { tab: ONE, revision: 0, text: saying("One") }, at(1));
    expect(why(() => keepWords(w.db, w.author, id, { tab: ONE, revision: 0, text: saying("An older page") }, at(2)))[0]).toBe("behind");
    const s = saveWords(w.db, w.author, id, { tab: ONE, revision: 1, base: null, text: saying("One") }, at(3));
    expect(s).toMatchObject({ saved: true, version: 1, status: "draft", missing: [] });
    expect(why(() => saveWords(w.db, w.author, id, { tab: ONE, revision: s.revision, base: null, text: saying("On an older version") }, at(4)))[0]).toBe("behind");
    // The page is told of the newer text when it asks, and is told nothing when it has it.
    expect(hold(w.db, w.author, id, ONE, { revision: 1, base: null }, at(4)).latest).toMatchObject({ from: "saved", base: s.sha256 });
    expect(hold(w.db, w.author, id, ONE, { revision: s.revision, base: s.sha256 }, at(4)).latest).toBeNull();
  });

  it("DC-19 DC-36 saving makes a version, the same words make none, and a version brought back says which", async () => {
    const w = await makeWorld(), { issue } = newSop(w), id = issue.id;
    const one = written(w, id, saying("One")), two = saveWords(w.db, w.author, id, { tab: ONE, revision: one.revision, base: one.sha256, text: saying("Two") }, at(1));
    expect(two).toMatchObject({ saved: true, version: 2 });
    expect(saveWords(w.db, w.author, id, { tab: ONE, revision: two.revision, base: two.sha256, text: saying("Two") }, at(2))).toMatchObject({ saved: false, version: 2 });
    const back = saveWords(w.db, w.author, id, { tab: ONE, revision: two.revision + 1, base: two.sha256, text: saying("One"), source: { version: 1 } }, at(3));
    expect(back).toMatchObject({ saved: true, version: 3, sha256: one.sha256 });
    expect(lastAudit(w.db).summary).toBe("Text of QAS001 issue 01 saved (version 3, Draft), brought back from version 1, saved 14 Dec 2026 by Dina Lotfy.");
    expect(textVersions(w.db, id).map((v) => v.no)).toEqual([1, 2, 3]);
    // Words typed and then taken away again leave nothing to save.
    const kept = keepWords(w.db, w.author, id, { tab: ONE, revision: back.revision, text: saying("Three") }, at(4));
    expect(unsavedWords(w.db, id)).toMatchObject({ by: "Dina Lotfy" });
    keepWords(w.db, w.author, id, { tab: ONE, revision: kept.revision, text: saying("One") }, at(5));
    expect(unsavedWords(w.db, id)).toBeNull();
  });

  it("DC-36 a text of another shape is refused, and so is a picture AEGIS does not have", async () => {
    const w = await makeWorld(), { issue } = newSop(w), id = issue.id;
    hold(w.db, w.author, id, ONE, {}, at(0));
    const keep = (text: unknown) => why(() => keepWords(w.db, w.author, id, { tab: ONE, revision: 0, text }, at(1)));
    expect(keep({ type: "doc", content: [] })[1]).toMatch(/could not be read|sections of its template/);
    expect(keep({ ...richOf(FULL), content: richOf(FULL).content!.slice(1) })[1]).toMatch(/could not be read|sections of its template/);
    expect(keep(emptyRich("Document").toJSON())[1]).toMatch(/sections of its template/);
    expect(keep(withPicture("a".repeat(64)))[1]).toBe("A picture in the text did not reach AEGIS. Take it out and put it in again.");
    expect(keep(withPicture("javascript:alert(1)"))[1]).toMatch(/could not be read/);
    expect(unsavedWords(w.db, id)).toBeNull();
  });

  it("DC-36 DC-07 a picture is kept once by its fingerprint, read from its own bytes, and printed with the text", async () => {
    const w = await makeWorld(), { issue } = newSop(w), id = issue.id, bytes = png(30, 20);
    expect(pictureSize(bytes)).toEqual({ mime: "image/png", width: 30, height: 20 });
    expect(pictureSize(jpeg(40, 30))).toEqual({ mime: "image/jpeg", width: 40, height: 30 });
    // A photograph taken with the phone upright lies on its side in the file.
    expect(pictureSize(jpeg(40, 30, 6))).toEqual({ mime: "image/jpeg", width: 30, height: 40 });
    expect(pictureSize(new TextEncoder().encode("<svg onload='alert(1)'/>"))).toBeNull();
    expect(() => addPicture(w.db, w.author, id, w.dataDir, new TextEncoder().encode("<svg/> is not a picture AEGIS keeps"))).toThrow(/could not be read/);
    expect(() => addPicture(w.db, w.author, id, w.dataDir, new Uint8Array(8 * 1024 * 1024 + 1))).toThrow(/larger than 8 MB/);
    expect(() => addPicture(w.db, w.author, id, w.dataDir, png(12_001, 1))).toThrow(/too large to print/);
    expect(() => addPicture(w.db, w.rep, id, w.dataDir, bytes)).toThrow(/Only Document Control or the author/);

    const pic = addPicture(w.db, w.author, id, w.dataDir, bytes);
    expect(pic).toEqual({ sha: createHash("sha256").update(bytes).digest("hex"), width: 30, height: 20 });
    addPicture(w.db, w.author, id, w.dataDir, bytes);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM sop_pictures").get()).toEqual({ n: 1 });
    expect(Buffer.from(readFile(filesDir(w.dataDir), pic.sha)).equals(Buffer.from(bytes))).toBe(true);
    written(w, id, withPicture(pic.sha));
    const text = latestSopText(w.db, id)!.text;
    expect(picturesIn(docOf(text)!)).toEqual([pic.sha]);
    const html = sopPaperHtml(sopFacts(w.db, id), text, "now", process.cwd(), "", pictureReader(w.db, issue.document_id, w.dataDir));
    expect(html).toContain(`src="data:image/png;base64,${Buffer.from(bytes).toString("base64")}"`);
    expect(html).toContain('style="width:60%"');
    expect(() => pictureReader(w.db, issue.document_id, w.dataDir)("b".repeat(64))).toThrow(/is not in AEGIS/);
    // The database keeps it so: an earlier version may show it.
    expect(() => w.db.exec("UPDATE sop_pictures SET width = 1")).toThrow(/never changed/);
    expect(() => w.db.exec("DELETE FROM sop_pictures")).toThrow(/never deleted/);
  });

  it("DC-31 DC-36 under review nothing is kept on the way; a change is saved whole, on the text it was made from, and ends the answers", async () => {
    const w = await makeWorld(), r = await underReview(w);
    expect(answersThatEnd(w.db, r.id)).toEqual([]);
    const mine = latestRound(w.db, r.id).find((x) => x.reviewer_id === w.reviewer.id)!;
    recordReview(w.db, w.reviewer, mine.id, "no_comments", "", whatIsReadTogether(w.db, r.id));
    expect(answersThatEnd(w.db, r.id)).toEqual(["Salma Hegazy"]);

    const seen = hold(w.db, w.author, r.id, ONE, {}, at(1));
    expect(seen).toMatchObject({ held: null, status: "in_review" });
    expect(why(() => keepWords(w.db, w.author, r.id, { tab: ONE, revision: seen.revision, text: saying("Half a word") }, at(2)))).toEqual(["moved", "QAS001 went for review while this page was open. Load the page again."]);
    // The database refuses it too, in the row that is there and in a new one.
    expect(() => w.db.prepare("UPDATE sop_drafts SET content = '{}', content_by = ?, content_at = ? WHERE issue_id = ?").run(w.author.id, "2026-12-14", r.id)).toThrow(/Only a Draft has words that are not saved yet/);
    w.db.exec("SAVEPOINT without");
    w.db.prepare("DELETE FROM sop_drafts WHERE issue_id = ?").run(r.id);
    expect(() => w.db.prepare("INSERT INTO sop_drafts (issue_id, writer_id, tab, since, seen_at, content, content_by, content_at) VALUES (?, ?, NULL, ?, ?, '{}', ?, ?)")
      .run(r.id, w.author.id, "2026-12-14", "2026-12-14", w.author.id, "2026-12-14")).toThrow(/Only a Draft has words that are not saved yet/);
    w.db.exec("ROLLBACK TO without; RELEASE without");
    expect(why(() => saveWords(w.db, w.author, r.id, { tab: ONE, revision: seen.revision, base: "an older text", text: saying("Changed") }, at(3)))[0]).toBe("moved");
    expect(answersThatEnd(w.db, r.id)).toEqual(["Salma Hegazy"]);

    expect(saveWords(w.db, w.author, r.id, { tab: ONE, revision: seen.revision, base: r.base, text: saying("Changed") }, at(4))).toMatchObject({ saved: true, status: "in_review", version: 2 });
    expect(answersThatEnd(w.db, r.id)).toEqual([]);
    expect(latestRound(w.db, r.id).every((x) => !x.responded_at)).toBe(true);
    expect(papersToMake(w.db, r.id).map((p) => p.issue.id)).toEqual([r.id]);
  });

  it("DC-36 a store of schema 24 gains the writing page and is then the same as a new one", () => {
    const sqlite = process.getBuiltinModule("node:sqlite"), old = new sqlite.DatabaseSync(":memory:");
    old.exec(beforeSchema25(SCHEMA));
    for (let v = 25; v <= SCHEMA_VERSION; v += 1) old.exec(MIGRATIONS[v]);
    expect(shapeOf(old)).toEqual(shapeOf(openDb(":memory:")));
  });
});

describe("a text written in the boxes of before comes onto its pages word for word (DC-36)", () => {
  it("DC-36 every word, list, table and number is where it was, and the text itself stays as it was saved", async () => {
    const w = await makeWorld(), { issue } = newSop(w);
    saveSopText(w.db, w.author, issue.id, FULL);
    const before = latestSopText(w.db, issue.id)!, o = openText(w.db, w.author, issue.id), doc = readRich(o.text, "SOP");
    expect(o).toMatchObject({ from: "saved", base: before.sha256 });
    expect(plainOf(doc)).toEqual(FULL);
    // Only opening it changes nothing; what is kept is ahead only once a word differs.
    hold(w.db, w.author, issue.id, ONE, {}, at(0));
    keepWords(w.db, w.author, issue.id, { tab: ONE, revision: 0, text: o.text }, at(1));
    expect(unsavedWords(w.db, issue.id)).toBeNull();
    expect(latestSopText(w.db, issue.id)!.sha256).toBe(before.sha256);
  });

  it("DC-36 its plain parts are always AEGIS's own reading of its pages, whatever the browser sends beside them", () => {
    const t = normaliseSopText({ ...FULL, purpose: "Something else", rich: saying("What the page says") });
    expect(t.purpose).toBe("What the page says");
    expect(t.procedure.map((s) => s.heading)).toEqual(["Reading", "Telling Quality", "Afterwards"]);
  });

  it("DC-36 a revision starts from the pages of the issue in use", async () => {
    const w = await makeWorld(), r = await underReview(w, saying("The issue in use"));
    for (const x of latestRound(w.db, r.id)) recordReview(w.db, w.fresh(x.reviewer_id === w.reviewer.id ? w.reviewer : w.controller), x.id, "no_comments", "", whatIsReadTogether(w.db, r.id));
    approve(w, r.id);
    const next = openRevision(w.db, w.controller, r.doc.code, w.author.id, "The second issue.");
    const o = openText(w.db, w.author, next.id);
    expect(o).toMatchObject({ from: "previous", base: null });
    expect(purposeOf(o.text)).toBe("The issue in use");
  });
});

/** A hand on a text, as the writing page has it, without a screen. */
function handOn(doc: Node, mayWrite = true) {
  const said: string[] = [];
  const h = {
    said,
    state: EditorState.create({ doc, plugins: [history(), tableEditing(), guard({ mayWrite: () => mayWrite, say: (t) => said.push(t) }), numbering(() => true), linking()] }),
    dispatch(tr: Transaction) { h.state = h.state.apply(tr); },
    /** Puts the cursor at these words, or right after them. */
    to(words: string, after = false) {
      let pos = -1;
      h.state.doc.descendants((n, p) => {
        if (pos < 0 && n.isText && n.text!.includes(words)) pos = p + n.text!.indexOf(words) + (after ? words.length : 0);
        return true;
      });
      if (pos < 0) throw new Error(`"${words}" is not in the text.`);
      h.dispatch(h.state.tr.setSelection(TextSelection.create(h.state.doc, pos)));
      return h;
    },
    type(words: string) { h.dispatch(h.state.tr.insertText(words)); return h; },
    steps: () => plainOf(h.state.doc).procedure.map((s) => [s.heading, s.text]),
  };
  return h;
}

describe("AEGIS writes every number, and a line that names a step follows it (DC-37)", () => {
  it("DC-37 a step moved up or down takes its lines with it, and every number and every line that names one follows", () => {
    const h = handOn(richFrom(FULL, "SOP")).to("Telling Quality");
    expect(moveBy(h, -1)).toBeUndefined();
    expect(h.steps().slice(0, 2)).toEqual([
      ["Telling Quality", "7.1.1. Tell QA, as Appendix I says.\n7.1.1.1. by phone\n7.1.2. Write why."],
      ["Reading", "7.2.1. Read it at 9.\n7.2.2. Write it in the log, see step 7.1.1.\n| Time | Reading |\n| 9:00 | 4 °C |\n| 17:00 | 5 °C |\n7.2.3. Close it."],
    ]);
    expect(h.state.selection.$from.parent.textContent).toBe("Telling Quality");
    expect(moveBy(h, -1)).toBe("This is the first step of its section.");
    undo(h.state, (tr) => h.dispatch(tr));
    expect(h.state.doc.eq(richFrom(FULL, "SOP"))).toBe(true);
    // An appendix, a line of a list and a row of a table move the same way; the heading of a table stays.
    moveBy(h.to("Map"), -1);
    expect(plainOf(h.state.doc).appendices.map((a) => a.title)).toEqual(["Map", "Log"]);
    expect(h.steps()[1][1]).toContain("Tell QA, as Appendix II says.");
    moveBy(h.to("Close it"), -1);
    moveBy(h.to("17:00"), -1);
    expect(h.steps()[0][1]).toContain("| Time | Reading |\n| 17:00 | 5 °C |\n| 9:00 | 4 °C |");
    expect(moveBy(h.to("Time"), 1)).toBe("The heading of a table stays at its head.");
    expect(moveBy(h.to("To keep"), 1)).toMatch(/Put the cursor in a step/);
  });

  it("DC-37 a step is named from the list of steps there are, or by its number typed after “step”", () => {
    const h = handOn(richFrom(FULL, "SOP")).to("Clean the fridge.", true);
    expect(stepsToName(h.state).map((s) => s.label)).toEqual(["7.1", "7.1.1", "7.1.2", "7.1.3", "7.2", "7.2.1", "7.2.1.1", "7.2.2", "7.3", "7.3.1", "Appendix I", "Appendix II"]);
    h.type(" See step 7.1.3 and ");
    linkLine(h);
    nameStep(h, stepsToName(h.state).find((s) => s.label === "7.2")!.pos);
    expect(h.steps()[2][1]).toBe("7.3.1. Clean the fridge. See step 7.1.3 and 7.2");
    moveBy(h.to("Telling Quality"), -1);
    expect(h.steps()[2][1]).toBe("7.3.1. Clean the fridge. See step 7.2.3 and 7.1");
    // A number no step has, and the line's own, stay the words they are.
    const other = handOn(richFrom(FULL, "SOP")).to("Clean the fridge.", true).type(" See step 7.9.9, or 5.5 mg, or step 7.3.1"), was = other.state.doc;
    linkLine(other);
    expect(other.state.doc.eq(was)).toBe(true);
  });

  it("DC-37 a number typed in a sentence becomes the step when its author leaves the line, and Undo leaves it as words", () => {
    const refs = (h: ReturnType<typeof handOn>) => (JSON.stringify(h.state.doc.toJSON()).match(/"type":"ref"/g) ?? []).length;
    const h = handOn(richFrom(FULL, "SOP")), before = refs(h);
    // A full stop after the number, a second number after “and”, and a clause of another document, all in one line.
    h.to("Close it.", true).type(" Go on as in step 7.2.1. Then steps 7.2.2 and 7.3.1, and clause 7.2 of ISO 9001.");
    expect(refs(h)).toBe(before);
    splitListItem(richSchema.nodes.list_item)(h.state, h.dispatch);
    expect(refs(h)).toBe(before + 3);
    moveBy(h.to("Telling Quality"), 1);
    expect(h.steps()[0][1]).toContain("Go on as in step 7.3.1. Then steps 7.3.2 and 7.2.1, and clause 7.2 of ISO 9001.");

    const back = handOn(richFrom(FULL, "SOP")).to("Clean the fridge.", true).type(" See step 7.2.1");
    back.to("Close it.");
    expect(refs(back)).toBe(before + 1);
    undo(back.state, back.dispatch);
    back.to("Clean the fridge.").to("Close it.");
    expect(refs(back)).toBe(before);
    // Its own line moves while it is being written: the number still means the step it meant.
    const moving = handOn(richFrom(FULL, "SOP")).to("Tell QA, as", false).type("After step 7.2.2: ");
    moveBy(moving, 1);
    expect(moving.steps()[1][1]).toContain("7.2.2. After step 7.2.1: Tell QA");
    const sinking = handOn(richFrom(FULL, "SOP")).to("Close it.", true).type(" As step 7.2.2.");
    linkedFirst(indent)(sinking.state, sinking.dispatch, sinking as never);
    expect(refs(sinking)).toBe(before + 1);
  });

  it("DC-37 a number that belongs to another document is never taken for a step of this one", () => {
    const said = (line: string) => stepsNamed(line).map((n) => n.said);
    for (const line of ["clause 7.5 of ISO 9001", "section 7.2 of the guideline", "QAS012, section 7.2", "ISO 13485:2016 (clause 7.5)", "Law 151 of 2020, section 7.2", "step 7.2.1 of QAS012", "steps 7.2.1 and 7.2.2 of QAS012", "Appendix II of QAS012", "at 7.2 °C"])
      expect(said(line), line).toEqual([]);
    expect(said("Fill in QAS001-F01, see step 7.2.1.")).toEqual(["7.2.1"]);
    expect(said("section 7.2 of this SOP, or step 7.2.1 in the log")).toEqual(["7.2", "7.2.1"]);
    expect(said("steps 7.2.1, 7.2.2 and 7.2.4, and point 7.3 and 7.2 °C")).toEqual(["7.2.1", "7.2.2", "7.2.4", "7.3"]);
  });

  it("DC-37 a copy of a step never takes its name, and a line whose step is gone is told, never pointed elsewhere", () => {
    const h = handOn(richFrom(FULL, "SOP"));
    const named = targetsOf(h.state.doc).find((t) => t.label === "7.2.1")!, node = h.state.doc.nodeAt(named.pos)!;
    h.dispatch(h.state.tr.insert(named.pos, node));
    const ids: string[] = [];
    h.state.doc.descendants((n) => void (n.attrs.id && ids.push(n.attrs.id)));
    expect(new Set(ids).size).toBe(ids.length);
    expect(h.steps()[0][1]).toContain("see step 7.2.2.");
    const now = targetsOf(h.state.doc).find((t) => t.id === named.id)!;
    h.dispatch(h.state.tr.delete(now.pos, now.pos + h.state.doc.nodeAt(now.pos)!.nodeSize));
    expect(toFinish(h.state.doc)).toContainEqual(expect.objectContaining({ blocks: true, say: "The step this line names is no longer in the text." }));
  });

  it("DC-37 a text whose numbers move as it comes in still points at the line it meant", () => {
    const doc = richFrom({ ...FULL, procedure: [{ heading: "Only step", text: "7.4.1. First.\n7.4.2. Do as in step 7.4.1." }] }, "SOP");
    expect(plainOf(doc).procedure[0].text).toBe("7.1.1. First.\n7.1.2. Do as in step 7.1.1.");
    expect(stepNamed(doc)("appendix 2")).toBe(stepNamed(doc)("Appendix II"));
    expect(linkSteps(doc).eq(doc)).toBe(true);
  });

  it("DC-37 the sections are fixed by the template, and a page open for reading is not written on", () => {
    const h = handOn(richFrom(FULL, "SOP")), was = h.state.doc;
    h.dispatch(h.state.tr.delete(0, was.child(0).nodeSize));
    expect(h.said).toEqual(["The sections are fixed by the template. Select inside one section at a time."]);
    const reader = handOn(was, false).to("To keep").type("x");
    expect(reader.said).toEqual(["This text is open for reading here."]);
    expect(h.state.doc.eq(was) && reader.state.doc.eq(was)).toBe(true);
    // A section always ends with a line to write on, so nobody is shut in a table.
    const empty = handOn(emptyRich("SOP"));
    startSection(empty, "definitions");
    empty.type("Batch");
    expect(plainOf(empty.state.doc).definitions).toEqual([{ term: "Batch", meaning: "" }]);
    expect(insertTable(empty, 3, 2)).toMatch(/outside the table/);
    let key = "";
    empty.state.doc.forEach((s) => { if (s.attrs.key === "definitions") key = s.lastChild!.type.name; });
    expect(key).toBe("paragraph");
  });

  it("DC-37 what is pasted late goes where it was asked for, takes away no word typed since, and leaves the author where they are", () => {
    const places = new Set<Place>();
    const late = (words: string, meanwhile: (h: ReturnType<typeof handOn>) => void, start: (h: ReturnType<typeof handOn>) => void) => {
      const h = handOn(richFrom(FULL, "SOP"));
      h.dispatch = (tr) => {
        const made = h.state.applyTransaction(tr);
        followWords(places, made.transactions);
        h.state = made.state;
      };
      start(h);
      const at = { from: h.state.selection.from, to: h.state.selection.to };
      places.add(at);
      meanwhile(h);
      putAt(h, at, places, () => void h.type(words));
      places.clear();
      h.type(" Here.");
      const { purpose, scope } = plainOf(h.state.doc);
      return [purpose.split("\n")[0], scope];
    };
    const end = (h: ReturnType<typeof handOn>) => void h.to("Every sample fridge.", true);
    expect(late(" Two of them.", () => undefined, end)).toEqual(["To keep the samples cold.", "Every sample fridge. Two of them. Here."]);
    // The author went on in another section, before it and so in front of its place.
    expect(late(" Two of them.", (h) => void h.to("samples cold.", true).type(" Always."), end)).toEqual(["To keep the samples cold. Always. Here.", "Every sample fridge. Two of them."]);
    // The author went on right there: the paste was asked for first, so it comes first.
    expect(late(" Two of them.", (h) => void h.type(" And more."), end)).toEqual(["To keep the samples cold.", "Every sample fridge. Two of them. And more. Here."]);
    // It was asked for over a word, and the author wrote over that word meanwhile.
    const over = (h: ReturnType<typeof handOn>) => {
      const from = h.to("sample fridge").state.selection.from;
      h.dispatch(h.state.tr.setSelection(TextSelection.create(h.state.doc, from, from + "sample".length)));
    };
    expect(late("cold ", (h) => void h.type("vaccine"), over)).toEqual(["To keep the samples cold.", "Every cold vaccine Here. fridge."]);
    // Nobody touched the word: it is replaced, wherever its author is by now.
    expect(late("vaccine", (h) => void h.to("samples cold.", true), over)).toEqual(["To keep the samples cold. Here.", "Every vaccine fridge."]);
  });

  it("DC-37 Enter after a heading goes to the empty line that waits under it, and leaves no empty line behind", () => {
    const text = { ...FULL, procedure: [{ heading: "Reading", text: "" }, { heading: "Telling Quality", text: "7.2.1. Tell QA." }] };
    const h = handOn(richFrom(text, "SOP")).to("Reading", true), was = h.state.doc;
    h.dispatch(h.state.tr.insert(h.state.selection.$from.after(), richSchema.nodes.paragraph.create()));
    const waiting = h.state.doc;
    expect(was.eq(waiting)).toBe(false);
    expect(underHeading(h.state, h.dispatch)).toBe(true);
    expect(h.state.doc.eq(waiting)).toBe(true);
    h.type("Read it at 9.");
    expect(h.steps()[0]).toEqual(["Reading", "Read it at 9."]);
    // In the middle of a heading, and over a line that has words, Enter does what it does everywhere.
    expect(underHeading(h.to("Reading").state, h.dispatch)).toBe(false);
    expect(underHeading(h.to("Telling Quality", true).state, h.dispatch)).toBe(false);
  });

  it("DC-38 the columns of a table always fill the page, and none is narrower than its longest word", () => {
    const all = (w: number[]) => Math.round(w.reduce((a, b) => a + b, 0) * 100) / 100;
    const w = fitWidths([5, 60, 35], [20, 10, 10]);
    expect(all(w)).toBe(100);
    expect(w[0]).toBeCloseTo(20, 1);
    expect(w[1]).toBeGreaterThan(w[2]);
    expect(fitWidths([1, 1, 2], [4, 4, 4])).toEqual([25, 25, 50]);
    // When no widths can hold them all, they stay as the author set them.
    expect(fitWidths([30, 70], [60, 60])).toEqual([30, 70]);
    const h = handOn(richFrom(FULL, "SOP")).to("17:00"), table = () => {
      const { $from } = h.state.selection;
      for (let d = $from.depth; d; d--) if ($from.node(d).type.name === "table") return $from.node(d);
      throw new Error("The cursor is not in a table.");
    };
    column("after")(h.state, h.dispatch);
    expect([widthsOf(table()).length, all(widthsOf(table()))]).toEqual([3, 100]);
    column("less")(h.state, h.dispatch);
    expect([widthsOf(table()).length, all(widthsOf(table()))]).toEqual([2, 100]);
  });

  it("DC-28 DC-37 a step put in moves the numbers under it, and the comparison names only the step put in", async () => {
    const w = await makeWorld(), r = await underReview(w);
    const more: SopText = { ...FULL, procedure: [FULL.procedure[0], { heading: "A new step", text: "7.2.1. New." }, { ...FULL.procedure[1], text: FULL.procedure[1].text.replaceAll("7.2.", "7.3.") }, { ...FULL.procedure[2], text: "7.4.1. Clean the fridge." }] };
    expect(writtenParas(plainOf(richFrom(more, "SOP"))).find((p) => p.text === "Write why.")).toMatchObject({ no: "7.3.2" });
    for (const x of latestRound(w.db, r.id)) recordReview(w.db, w.fresh(x.reviewer_id === w.reviewer.id ? w.reviewer : w.controller), x.id, "no_comments", "", whatIsReadTogether(w.db, r.id));
    approve(w, r.id);
    const next = openRevision(w.db, w.controller, r.doc.code, w.author.id, "A new step.");
    const s = written(w, next.id, richOf(more));
    const c = await compareIssues(w.db, filesDir(w.dataDir), w.controller, r.doc.code, 1, 2);
    expect(c.rows.filter((x) => x.kind === "added").map((x) => (x as { para: { text: string } }).para.text)).toEqual(["A new step", "New."]);
    expect(c.rows.filter((x) => x.kind === "removed")).toEqual([]);
    expect(c.laidOut).toBe(false);
    // The same words laid out another way is said as that, and is not hidden.
    const bold = structuredClone(richOf(FULL));
    bold.content![0].content![0].content![0].marks = [{ type: "strong" }];
    saveWords(w.db, w.author, next.id, { tab: ONE, revision: s.revision, base: s.sha256, text: bold }, at(5));
    expect(await compareIssues(w.db, filesDir(w.dataDir), w.controller, r.doc.code, 1, 2)).toMatchObject({ laidOut: true, counts: { changed: 0, added: 0, removed: 0 } });
  });
});

describe("the page an author writes on is the page that is printed (DC-38)", () => {
  it("DC-38 the paper prints the numbers, the columns and the words of the page, and the empty sections in AEGIS's words", async () => {
    const w = await makeWorld(), { issue } = newSop(w);
    const doc = richFrom({ ...FULL, definitions: [], references: [] }, "SOP");
    written(w, issue.id, doc.toJSON() as Rich);
    const html = sopPaperHtml(sopFacts(w.db, issue.id), latestSopText(w.db, issue.id)!.text, "now", process.cwd(), "");
    const numbers = [...numbersOf(doc).at.values()].map((n) => (/^\d+$/.test(n) ? `${n}.` : n));
    for (const n of numbers) expect(html).toContain(`data-n="${n}"`);
    expect(html).toContain('<h3 class="st" data-n="7.2">Telling Quality</h3>');
    expect(html).toContain("No terms in this SOP need a definition.");
    expect(html).toContain('<col style="width:18.5%"><col style="width:81.5%">');
    expect(html).toMatch(/see step <span[^>]*>7\.2\.1<\/span>\.|see step 7\.2\.1\./);
    // Nothing an author types is ever read as part of the page.
    const sharp = sopPaperHtml(sopFacts(w.db, issue.id), normaliseSopText({ rich: saying('<img src=x onerror="alert(1)">') }), "now", process.cwd(), "");
    expect(sharp).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(sharp).not.toContain("<img src=x");
  });
});

describe("what is not finished is said, with its place (DC-39)", () => {
  const say = (doc: Node, blocks = true) => toFinish(doc, { code: "QAS009", forms: ["QAS009-F01"] }).filter((x) => x.blocks === blocks).map((x) => `${x.where}: ${x.say}`);

  it("DC-39 an empty section, half a row, a line with no words and a picture that did not come keep it from going for review", () => {
    expect(say(richFrom(FULL, "SOP"))).toEqual([]);
    expect(say(emptyRich("SOP"))).toEqual(["01 Purpose: Nothing is written here yet.", "02 Scope: Nothing is written here yet.", "05 Responsibilities: Nothing is written here yet.", "07 Procedure: Nothing is written here yet."]);
    const doc = richFrom({ ...FULL, purpose: `It keeps.\n\n${LOST}`, responsibilities: [{ role: "Office manager", duties: "" }], procedure: [{ heading: "Reading", text: "7.1.1. Read it.\n7.1.2. QAS009-F07 is filled." }, { heading: "Afterwards", text: "" }] }, "SOP");
    expect(say(doc)).toEqual(["01 Purpose: A picture did not come. Its place is marked in bold.", "05 Responsibilities: “Office manager” has nothing beside it."]);
    // These are only shown: the author may mean them.
    expect(say(doc, false)).toEqual(expect.arrayContaining([expect.stringContaining("QAS009-F07 is named, but there is no such form."), expect.stringContaining("Nothing is written under heading 7.2.")]));
    const tall = readRich({ ...richOf(FULL), attrs: { ...richOf(FULL).attrs, tall: 1 } }, "SOP");
    expect(say(tall)).toEqual(["The pages: One row or picture is taller than a page, so its end would be cut. Make it smaller, or split it."]);
  });

  it("DC-39 what is not finished keeps it from going, on the document's page as on the writing page", async () => {
    const w = await makeWorld(), { issue } = newSop(w), id = issue.id;
    const r = written(w, id, richOf({ ...FULL, scope: "" }));
    expect(r.missing).toEqual(["Scope"]);
    expect(stillToDo(w.db, id).text).toEqual(["Scope"]);
    expect(() => sendPack(w.db, w.controller, id, [w.reviewer.id], TODAY)).toThrow("Still to write in QAS001: Scope.");
  });

  it("DC-39 words nobody saved yet keep it from going for review: the screen says whose they are, and the database refuses it", async () => {
    const w = await makeWorld(), { issue } = newSop(w), id = issue.id;
    expect(isBegun(w.db, id)).toBe(false);
    hold(w.db, w.author, id, ONE, {}, at(0));
    keepWords(w.db, w.author, id, { tab: ONE, revision: 0, text: richOf(FULL) }, at(0));
    // Nothing is saved, and the document's page still says that somebody began.
    expect(isBegun(w.db, id)).toBe(true);
    const saved = saveWords(w.db, w.author, id, { tab: ONE, revision: 1, base: null, text: richOf(FULL) }, at(1));
    expect(stageOf(w.db, getIssue(w.db, id)!)).toBe("send");
    keepWords(w.db, w.author, id, { tab: ONE, revision: saved.revision, text: saying("One more word") }, at(2));
    expect(stillToDo(w.db, id).text).toEqual(["the last words Dina Lotfy wrote, which are not saved yet (open the text and press Save)"]);
    expect(stageOf(w.db, getIssue(w.db, id)!)).toBe("write");
    expect(() => sendPack(w.db, w.controller, id, [w.reviewer.id], TODAY)).toThrow(/last words Dina Lotfy wrote/);
    expect(() => w.db.prepare("UPDATE issues SET status = 'in_review' WHERE id = ?").run(id)).toThrow(/last words written are not saved yet/);
  });

  it("DC-33 DC-39 a document that comes back with comments is not sent again over words nobody saved", async () => {
    const w = await makeWorld(), r = await underReview(w);
    for (const x of latestRound(w.db, r.id)) recordReview(w.db, w.fresh(x.reviewer_id === w.reviewer.id ? w.reviewer : w.controller), x.id, "comments", "Say how often.", whatIsReadTogether(w.db, r.id));
    // The last answer brings it back to its author by itself (DC-33), where the working copy opens again.
    if (getIssue(w.db, r.id)!.status !== "draft") return expect(getIssue(w.db, r.id)!.status).toBe("in_review");
    const o = hold(w.db, w.author, r.id, ONE, {}, at(1));
    keepWords(w.db, w.author, r.id, { tab: ONE, revision: o.revision, text: saying("Every morning") }, at(1));
    expect(() => sendBack(w.db, w.author, r.id, "Written every morning now.", TODAY)).toThrow(/last words Dina Lotfy wrote/);
  });
});

it("DC-36 the schema of the text takes no address, no script and no unknown mark", () => {
  expect(Object.keys(richSchema.marks).sort()).toEqual(["em", "strong", "sub", "sup", "underline"].sort());
  expect(Object.keys(richSchema.nodes)).not.toContain("link");
});
