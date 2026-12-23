import { undo } from "prosemirror-history";
import { Slice, type Node } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writtenParas } from "../src/lib/compare.ts";
import { getIssue, latestRound, openIssue } from "../src/lib/documents.ts";
import { formFromWord } from "../src/lib/form-import.ts";
import { linesIn } from "../src/lib/lines.ts";
import { createWithForms, recordPackReview, requestSigned, sendBack, sendPack, stillToDo } from "../src/lib/pack.ts";
import { answerNote, notesOf, pagesOf, readLines, settledNotes, writeNote } from "../src/lib/review-notes.ts";
import { reviewedTogether, whatIsReadTogether } from "../src/lib/review-round.ts";
import { asForm, asRich, docOf, emptyRich, formOf, MAX_LINES, plainOf, readRich, richFrom, richSchema, toFinish, type Rich } from "../src/lib/rich.ts";
import { partsOf } from "../src/lib/sop-check.ts";
import { levelNo } from "../src/lib/sop-import.ts";
import { latestSopText, makeSopPdf, missingParts, normaliseSopText, saveSopText, sopFacts, sopTextHash, type SopText } from "../src/lib/sop-text.ts";
import { hold, keepWords, openText, saveWords } from "../src/lib/sop-writing.ts";
import { zipWrite } from "../src/lib/word.ts";
import { paperPieces, sopPaperHtml } from "../src/paper/paper.ts";
import { headRows, insertBox, insertLines, insertRule, insertSpace, moreLines, moveBy, pastedIn, sizeSpace, turnSheet, typeAfter } from "../src/ui/writing/commands.ts";
import { hideLines, rowHeight } from "../src/ui/writing/tables.ts";
import { handOn } from "./hand.ts";
import { makeWorld, pdfBytes, TODAY, type World } from "./helpers.ts";

/**
 * Step 9 of the approved design (22 December 2026), DC-43: a form is written on the pages it is printed on, with boxes to
 * tick, spaces and lines to write on and tables to fill in, and its paper may lie on its side.
 */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T10:00:00.000+02:00`));
});
afterEach(() => vi.useRealTimers());

const N = richSchema.nodes;
const formText = (text: string, title = "", purpose = ""): SopText => ({ ...normaliseSopText({}), purpose, appendices: [{ title, text }] });
/** The parts of a form in short: what each one is, and its words. */
const short = (doc: Node): string[] => {
  const out: string[] = [];
  const sec = doc.child(1);
  sec.forEach((b) => out.push(b.type === N.lines ? `lines ${b.attrs.n}` : b.type === N.table ? `table ${b.childCount}` : b.isTextblock ? `${b.type.name}: ${b.textContent}` : b.type.name));
  return out;
};
const DOTS = (n: number) => ".".repeat(n);

// ── A Word file built here, part by part, the way Word writes one ──

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const r = (text: string, o: { b?: boolean; u?: boolean } = {}) => `<w:r>${o.b || o.u ? `<w:rPr>${o.b ? "<w:b/>" : ""}${o.u ? '<w:u w:val="single"/>' : ""}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const TAB = "<w:r><w:tab/></w:r>", TICK = '<w:r><w:sym w:font="Wingdings" w:char="F0A8"/></w:r>', DRAWING = "<w:r><w:drawing/></w:r>";
const wp = (inside: string, pPr = "") => `<w:p><w:pPr>${pPr}</w:pPr>${inside}</w:p>`;
const NUMBER = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>', BULLETS = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>';
const ALL = ["top", "left", "bottom", "right"].map((s) => `<w:${s} w:val="single"/>`).join("");
type C = { p?: string; span?: number; merge?: "restart" | "on"; lined?: boolean };
const tc = (c: C | string) => {
  const o = typeof c === "string" ? { p: c && wp(r(c)) } : c;
  return `<w:tc><w:tcPr>${o.span ? `<w:gridSpan w:val="${o.span}"/>` : ""}${o.merge ? `<w:vMerge${o.merge === "restart" ? ' w:val="restart"' : ""}/>` : ""}${o.lined ? `<w:tcBorders>${ALL}</w:tcBorders>` : ""}</w:tcPr>${o.p || wp("")}</w:tc>`;
};
const tr = (cells: (C | string)[], high = 0) => `<w:tr><w:trPr>${high ? `<w:trHeight w:val="${high}"/>` : ""}</w:trPr>${cells.map(tc).join("")}</w:tr>`;
const tbl = (cols: number[], rows: string[], o: { lined?: boolean; back?: boolean } = {}) =>
  `<w:tbl><w:tblPr>${o.back ? "<w:bidiVisual/>" : ""}${o.lined ? `<w:tblBorders>${ALL}<w:insideH w:val="single"/><w:insideV w:val="single"/></w:tblBorders>` : ""}</w:tblPr><w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c}"/>`).join("")}</w:tblGrid>${rows.join("")}</w:tbl>`;
const bold = (text: string) => wp(r(text, { b: true }));
const SIDEWAYS = '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:left="1440" w:right="1440"/></w:sectPr>';
const UPRIGHT = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:left="1134" w:right="1134"/></w:sectPr>';
const lvl = (format: string, text: string) => `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl>`;
type Around = { head?: string; foot?: string; firstHead?: string; rtl?: boolean };
/** What stands at the head and at the foot of its pages, a file each, named in the settings of the page. */
const named = (o: Around) => Object.entries({ header1: o.head, header2: o.firstHead, footer1: o.foot }).filter((x): x is [string, string] => !!x[1]);
const settings = (o: Around, page: string) =>
  page.replace("<w:pgSz", () => `${named(o).map(([k]) => `<w:${k.slice(0, 6)}Reference w:type="${k === "header2" ? "first" : "default"}" r:id="${k}"/>`).join("")}<w:pgSz`).replace("</w:sectPr>", () => `${o.firstHead ? "<w:titlePg/>" : ""}</w:sectPr>`);
const word = (...body: string[]) => wordWith({}, ...body);
function wordWith(o: Around, ...body: string[]): Buffer {
  return zipWrite([
    ...named(o).map(([k, xml]) => ({ name: `word/${k}.xml`, data: Buffer.from(`<w:${k.startsWith("h") ? "hdr" : "ftr"} ${NS}>${xml}</w:${k.startsWith("h") ? "hdr" : "ftr"}>`) })),
    { name: "word/_rels/document.xml.rels", data: Buffer.from(`<Relationships xmlns="x">${named(o).map(([k]) => `<Relationship Id="${k}" Target="${k}.xml"/>`).join("")}</Relationships>`) },
    { name: "[Content_Types].xml", data: Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: "word/document.xml", data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body.join("")}</w:body></w:document>`) },
    { name: "word/styles.xml", data: Buffer.from(`<w:styles ${NS}>${o.rtl ? '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:bidi/></w:pPr></w:style>' : ""}<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`) },
    { name: "word/numbering.xml", data: Buffer.from(`<w:numbering ${NS}><w:abstractNum w:abstractNumId="1">${lvl("decimal", "%1.")}</w:abstractNum><w:abstractNum w:abstractNumId="2">${lvl("bullet", "•")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num></w:numbering>`) },
  ]);
}
const readWord = (...body: string[]) => formFromWord(word(...body), "form.docx", "Fridge log");
const treeOf = (...body: string[]) => docOf(readWord(...body).text)!;

/** A log as a department keeps one: two rows of headings, cells merged both ways, rows as tall as a hand needs. */
const LOG = tbl([1000, 3000, 1500, 1500], [
  tr([{ p: bold("No."), merge: "restart" }, { p: bold("Fridge"), merge: "restart" }, { p: bold("Reading"), span: 2 }]),
  tr([{ merge: "on" }, { merge: "on" }, { p: bold("Morning") }, { p: bold("Evening") }]),
  tr([{ p: wp("", NUMBER) }, "", "", ""], 567), tr([{ p: wp("", NUMBER) }, "", "", ""], 567), tr([{ p: wp("", NUMBER) }, "", "", ""], 567),
], { lined: true });

describe("a form is written on the pages it is printed on (DC-43)", () => {
  it("DC-43 a form is its head, which AEGIS writes, and one part of its author's; only a form lies on its side", () => {
    const doc = emptyRich("Form"), wide = (kind: "SOP" | "Form") => ({ ...asRich(emptyRich(kind)), attrs: { kind, tall: 0, wide: true } });
    expect(doc.content.content.map((n) => n.type.name)).toEqual(["head", "section"]);
    expect(readRich(wide("Form"), "Form").attrs.wide).toBe(true);
    expect(() => readRich(wide("SOP"), "SOP")).toThrow(/sections of its template/);
    // Its head is never taken out, and no part of an SOP comes in.
    expect(() => readRich({ ...asRich(doc), content: asRich(doc).content!.slice(1) }, "Form")).toThrow(/sections of its template/);
    expect(() => readRich(asRich(emptyRich("SOP")), "Form")).toThrow(/sections of its template/);
    // A place to write on has its bounds.
    const holding = (b: Rich): Rich => ({ ...asRich(doc), content: [{ type: "head" }, { type: "section", attrs: { key: "form" }, content: [b, { type: "paragraph" }] }] });
    expect(() => readRich(holding({ type: "lines", attrs: { n: MAX_LINES } }), "Form")).not.toThrow();
    for (const b of [{ type: "lines", attrs: { n: MAX_LINES + 1 } }, { type: "lines", attrs: { n: 0 } }, { type: "paragraph", content: [{ type: "blank", attrs: { w: 101 } }] }, { type: "paragraph", content: [{ type: "blank", attrs: { w: 2 } }] }]) {
      expect(() => readRich(holding(b), "Form")).toThrow(/could not be read/);
    }
  });

  it("DC-43 a text written before forms had their pages keeps the fingerprint it was saved with", () => {
    // What only a form can have is never said in a text that does not use it.
    const said = JSON.stringify(asRich(richFrom({ ...normaliseSopText({}), purpose: "To log.", procedure: [{ heading: "Read", text: "| Time | Reading |\n| 9:00 | |" }] }, "SOP")));
    expect(said).toContain('"table"');
    expect(said).not.toMatch(/"(wide|high|bare)"/);
    const used = JSON.stringify(asRich(formOf([N.table.create({ high: 10, bare: true }, [N.table_row.create(null, [N.table_cell.create(null, N.paragraph.create())])])], true)));
    expect(used).toMatch(/"wide":true/);
    expect(used).toMatch(/"high":10,"bare":true/);
  });

  it("DC-43 the empty cells of a form are what it is for; an empty form, or a heading with no words, does not go for review", () => {
    const table = richFrom(formText("| Item | Yes | No |\n| Cold chain checked | | |\n| | | |"), "Form");
    expect(toFinish(table).filter((x) => x.blocks)).toEqual([]);
    const only = richFrom(formText("| | |\n| | |"), "Form");
    expect(toFinish(only).filter((x) => x.blocks).map((x) => x.what)).toEqual(["the form itself"]);
    expect(toFinish(emptyRich("Form")).map((x) => [x.what, x.blocks])).toEqual([["the form itself", true]]);
    const noWords = formOf([N.step.create(), ...asForm([N.paragraph.create(null, richSchema.text("Name: ______________"))])], false);
    expect(toFinish(noWords).filter((x) => x.blocks).map((x) => x.say)).toEqual(["Heading 01 has no words."]);
    // Lines to write on are enough for a form by themselves.
    expect(toFinish(formOf([N.lines.create({ n: 4 })], false))).toEqual([]);
  });

  it("DC-43 a form written in the boxes of before comes onto its pages: dots are spaces and lines, empty cells are boxes, its title is printed once", () => {
    const text = ["Request type:", "| New |  |  | Change |  |", `Reason: ${DOTS(60)}`, `Date: ../../.... Signed ${DOTS(20)} by`, DOTS(520), "=====", "| Item | Yes | No |", "| Checked | | |"].join("\n");
    const doc = richFrom(formText(text, "Fridge log", ""), "Form", "Fridge log");
    expect(short(doc)).toEqual(["paragraph: Request type:", "paragraph: New  ☐        Change  ☐", "paragraph: Reason: ______", "paragraph: Date: ______/______/______ Signed ______ by", "lines 3", "rule", "table 2", "paragraph: "]);
    const blanks = handOn(doc).all("blank").map((b) => b.node.attrs.w);
    // The first goes to the end of its line; those of the date are short, and so is one with words after it.
    expect(blanks).toEqual([0, 5, 5, 5, 12]);
    // Named another way, its one part keeps its heading; how it is filled in comes first.
    const two = richFrom(formText("Name", "The reading", "Fill it in at nine."), "Form", "Fridge log");
    expect(short(two)).toEqual(["step: How to fill it in", "paragraph: Fill it in at nine.", "step: The reading", "paragraph: Name"]);
    expect(plainOf(two).appendices).toEqual([{ title: "How to fill it in", text: "Fill it in at nine." }, { title: "The reading", text: "Name" }]);
  });
});

describe("a form of Word is read as it stands on its paper (DC-43)", () => {
  it("DC-43 its tables keep their merged cells, their two rows of headings, their widths and the height of their rows, and its sheet its side", () => {
    const doc = treeOf(wp(r("Fridge log:", { b: true })), LOG, SIDEWAYS), table = doc.child(1).firstChild!;
    expect(doc.attrs.wide).toBe(true);
    expect(table.attrs).toMatchObject({ cols: [14.29, 42.86, 21.43, 21.43], high: 10, bare: false });
    expect(headRows(table)).toBe(2);
    expect(table.child(0).content.content.map((c) => [c.textContent, c.attrs.colspan, c.attrs.rowspan])).toEqual([["No.", 1, 2], ["Fridge", 1, 2], ["Reading", 2, 1]]);
    expect(table.child(1).content.content.map((c) => c.textContent)).toEqual(["Morning", "Evening"]);
    // The numbers Word wrote down the first column are written in its cells.
    expect([2, 3, 4].map((i) => table.child(i).firstChild!.textContent)).toEqual(["1", "2", "3"]);
    // The title is not said again, and the paper of an upright form stands.
    expect(short(doc)).toEqual(["table 5", "paragraph: "]);
    expect(treeOf(LOG, UPRIGHT).attrs.wide).toBe(false);
  });

  it("DC-43 its boxes, its dots, its lines set side by side and its rules are the form's own, and a list stays a list", () => {
    const doc = treeOf(
      wp(r("The reading"), '<w:pStyle w:val="Heading1"/>'),
      wp(`${TICK}${r(" Morning")}${TAB}${TICK}${r(" Evening")}`),
      wp(r(`Fridge ${DOTS(8)} read by ${"_".repeat(60)}`)), wp(r(DOTS(100))), wp(r(DOTS(100))),
      wp("", '<w:pBdr><w:bottom w:val="single"/></w:pBdr>'),
      wp(r("Read it at nine"), NUMBER), wp(r("Close the door"), NUMBER), wp(r("no ice"), BULLETS),
      wp(`${r("Name: ")}${r("          ", { u: true })}`),
      wp(`${r("Read by")}${TAB}${r("Checked by")}`), wp(`${r("Date")}${TAB}${r("Date")}`),
      UPRIGHT,
    );
    expect(short(doc)).toEqual([
      "step: The reading", "paragraph: ☐ Morning        ☐ Evening", "paragraph: Fridge ______ read by ______", "lines 2", "rule", "ordered_list", "bullet_list", "paragraph: Name: ______", "table 2", "paragraph: ",
    ]);
    const side = doc.child(1).child(8);
    expect(side.attrs).toMatchObject({ bare: true, cols: [50, 50] });
    expect(side.child(0).content.content.map((c) => c.textContent)).toEqual(["Read by", "Checked by"]);
  });

  it("DC-43 one row of names with small cells beside them is a choice to tick, and a table that runs from right to left is turned round", () => {
    const choice = tbl([2000, 400, 800, 2000, 400], [tr(["New", { lined: true }, "", "Change", { lined: true }])]);
    expect(short(treeOf(choice))).toEqual(["paragraph: New  ☐        Change  ☐"]);
    // With lines round its names it is a table to fill in, of one row.
    expect(short(treeOf(tbl([2000, 400], [tr(["Batch", ""])], { lined: true })))).toEqual(["table 1", "paragraph: "]);
    const back = treeOf(tbl([1000, 3000], [tr(["First", "Second"]), tr(["1", "2"])], { lined: true, back: true })).child(1).firstChild!;
    expect(back.attrs.cols).toEqual([75, 25]);
    expect(back.child(0).content.content.map((c) => c.textContent)).toEqual(["Second", "First"]);
  });

  it("DC-43 what Word keeps at the head and the foot of its pages for the pen comes with the form, and the rest of it is told", () => {
    const o = { head: wp(r("Fridge book of the stores")) + wp(r(`Fridge no. ${DOTS(20)}`)), foot: wp(r(`Checked by ${DOTS(30)}`)) + wp(r("QAS001-F03/V01 Page 1/ 1")) };
    const got = formFromWord(wordWith(o, wp(r("Reading")), settings(o, UPRIGHT)), "form.docx", "Fridge log");
    expect(short(docOf(got.text)!)).toEqual(["paragraph: Fridge no. ______", "paragraph: Reading", "paragraph: Checked by ______"]);
    // A code and the number of a page are not worth telling: AEGIS prints its own.
    expect(got.checks).toEqual(["AEGIS prints its own head and foot, so this was left out: “Fridge book of the stores”."]);
    // Its own title is not told, and a first page with a head of its own is the one that is read.
    const first = { head: wp(r("Another head")), firstHead: wp(r("Fridge log:")) };
    expect(formFromWord(wordWith(first, wp(r("Reading")), settings(first, UPRIGHT)), "form.docx", "Fridge log").checks).toBeUndefined();
  });

  it("DC-43 names with a space after each turn over where Word turns them, and larger dots leave more room", () => {
    const line = `Name: ${DOTS(50)} Department: ${DOTS(50)} Signature: ${DOTS(50)} Date: ${DOTS(20)}`;
    expect(short(treeOf(wp(r(line)), UPRIGHT))).toEqual(["paragraph: Name: ______ Department: ______", "paragraph: Signature: ______ Date: ______"]);
    // On a sheet on its side there is room for more, and a line that fits is left whole.
    expect(short(treeOf(wp(r(`Name: ${DOTS(50)} Date: ${DOTS(20)}`)), SIDEWAYS))).toEqual(["paragraph: Name: ______ Date: ______"]);
    const wide = (size: number) => handOn(treeOf(wp(`<w:r><w:rPr><w:sz w:val="${size}"/></w:rPr><w:t>List for ${DOTS(30)} department</w:t></w:r>`), UPRIGHT)).all("blank")[0].node.attrs.w as number;
    expect(wide(36)).toBeGreaterThan(wide(22) * 1.4);
  });

  it("DC-43 a file made for Arabic runs from right to left by itself, and its lines still stand on the side they stood on", () => {
    const side = (rtl: boolean, jc: string, own = "") => docOf(formFromWord(wordWith({ rtl }, wp(r("Reading"), `${own}<w:jc w:val="${jc}"/>`)), "form.docx", "Fridge log").text)!.child(1).firstChild!.attrs.align;
    expect([side(false, "right"), side(false, "left"), side(true, "right"), side(true, "left"), side(true, "center")]).toEqual(["right", null, null, "right", "center"]);
    // A paragraph that says otherwise is taken at its word.
    expect(side(true, "right", '<w:bidi w:val="0"/>')).toBe("right");
  });

  it("DC-43 what it cannot read is told, never passed over: a picture or a drawn box, and a file with no words", () => {
    expect(readWord(wp(r("Sign here")), wp(DRAWING)).checks).toEqual([expect.stringMatching(/a picture or a drawn shape\. AEGIS reads words and tables only/)]);
    expect(readWord(wp(r("Sign here"))).checks).toBeUndefined();
    expect(() => readWord(wp(""))).toThrow(/no text AEGIS can read/);
  });
});

describe("a file is read for what it prints, and what is not read is told (DC-43)", () => {
  const sym = (font: string, char: string) => `<w:r><w:sym w:font="${font}" w:char="${char}"/></w:r>`, inFont = (font: string, text: string) => `<w:r><w:rPr><w:rFonts w:ascii="${font}"/></w:rPr><w:t>${text}</w:t></w:r>`;

  it("DC-43 a sign of Word's picture fonts is the sign it prints: a limit keeps its sign, and a microgram is no milligram", () => {
    const got = readWord(wp(r("Keep at ") + sym("Symbol", "F0A3") + r(" 25 ") + sym("Symbol", "F0B0") + r("C, ") + sym("Symbol", "F0B1") + r(" 2")), wp(r("Take 5 ") + inFont("Symbol", "m") + r("g")), wp(sym("Times New Roman", "2265") + r(" 60 % ") + inFont("Symbol", "\uf0b3")));
    expect(short(docOf(got.text)!)).toEqual(["paragraph: Keep at ≤ 25 °C, ± 2", "paragraph: Take 5 µg", "paragraph: ≥ 60 % ≥"]);
    expect(got.checks).toBeUndefined();
    // A tick of a picture font is a tick, and its empty box is a box of the form.
    expect(short(treeOf(wp(sym("Wingdings", "F0FC") + r(" Done ") + TICK + r(" Not done"))))).toEqual(["paragraph: ✓ Done ☐ Not done"]);
  });

  it("DC-43 a sign it does not know is marked where it stood and told, and so is a footnote", () => {
    const got = readWord(wp(r("Handle with care ") + sym("Wingdings", "F04A")), wp(r("Read twice") + "<w:r><w:footnoteReference w:id=\"1\"/></w:r>" + r(" a day") + "<w:r><w:footnoteReference w:id=\"2\"/></w:r>"));
    expect(short(docOf(got.text)!)).toEqual(["paragraph: Handle with care [?]", "paragraph: Read twice a day"]);
    expect(got.checks).toEqual([
      "A sign of a picture font could not be read. Its place is marked [?]: write what the file shows there.",
      "The file has 2 footnotes. AEGIS does not read footnotes: write what they say where it belongs.",
    ]);
    // "[?]" written by somebody is their own words.
    expect(readWord(wp(r("Is it [?] or not"))).checks).toBeUndefined();
  });

  it("DC-43 a crafted file asks for no more than Word itself allows", () => {
    expect([levelNo("1000000000"), levelNo("-3"), levelNo("x"), levelNo("2"), levelNo(undefined)]).toEqual([8, 0, 0, 2, 0]);
    expect(short(treeOf(wp(`<w:r><w:rPr><w:sz w:val="2000000000"/></w:rPr><w:t>Name ${DOTS(30)} here</w:t></w:r>`)))).toEqual(["paragraph: Name ______ here"]);
    expect(() => readWord(tbl([1000], [tr([{ p: wp(r("Wide")), span: 150 }, "x"])], { lined: true }))).toThrow(/more than 100 columns/);
    const at = performance.now();
    treeOf(wp(r(`Name ${DOTS(60_000)}x`)));
    expect(performance.now() - at).toBeLessThan(2_000);
  });
});

describe("what only a form has stays in forms (DC-43)", () => {
  const formDoc = () => richFrom(formText(`Read by ${DOTS(80)} ☐ Morning\n${DOTS(400)}\n| Time | ☐ Yes |\n| | |`, "Reading"), "Form");
  const only = new Set(["box", "blank", "lines", "rule"]), held = (parts: readonly Node[]) => parts.flatMap((b) => { const out = only.has(b.type.name) ? [b.type.name] : []; b.descendants((c) => void (only.has(c.type.name) && out.push(c.type.name))); return out; });

  it("DC-43 copied into an SOP, its boxes and spaces are signs and its table is a table; pasted into a form they stay what they are", () => {
    const table = N.table.create({ high: 12, bare: true }, N.table_row.create(null, N.table_cell.create(null, N.paragraph.create(null, N.box.create()))));
    const slice = new Slice(formDoc().child(1).content.addToEnd(N.rule.create()).addToEnd(table), 0, 0);
    expect(held(slice.content.content)).toEqual(expect.arrayContaining(["box", "blank", "lines", "rule"]));
    const inSop = pastedIn(EditorState.create({ doc: emptyRich("SOP") }), slice);
    expect(held(inSop.content.content)).toEqual([]);
    expect(inSop.content.textBetween(0, inSop.content.size, "\n")).toMatch(/^.*Read by ______ ☐ Morning/s);
    expect(inSop.content.lastChild!.attrs).toEqual({ cols: null, high: null, bare: false });
    inSop.content.forEach((b) => b.check());
    expect(held(pastedIn(EditorState.create({ doc: emptyRich("Form") }), slice).content.content)).toEqual(expect.arrayContaining(["box", "blank", "lines"]));
    // Words copied from the middle of a line have no block round them.
    const inline = new Slice(N.paragraph.create(null, [richSchema.text("Yes "), N.box.create()]).content, 0, 0);
    expect(pastedIn(EditorState.create({ doc: emptyRich("SOP") }), inline).content.textBetween(0, 5)).toBe("Yes ☐");
  });

  it("DC-43 an SOP that holds one is refused, because the release before could not open it", () => {
    for (const bit of [N.box.create(), N.blank.create()]) {
      const sop = emptyRich("SOP"), at = sop.child(0).nodeSize; let to = 0;
      sop.descendants((c, pos) => { if (!to && c.type === N.paragraph && pos >= at) to = pos + 1; });
      const doc = sop.replace(to, to, new Slice(N.paragraph.create(null, bit).content, 0, 0));
      expect(held([doc])).toHaveLength(1);
      expect(() => readRich(asRich(doc), "SOP")).toThrow(/does not have the sections of its template/);
    }
    expect(readRich(asRich(formDoc()), "Form").attrs.kind).toBe("Form");
  });
});

describe("the paper of a form (DC-43)", () => {
  async function made(w: World) {
    const { document, issue, forms } = createWithForms(w.db, w.controller, {
      type: "SOP", department: "QA", title: "Cold storage of samples", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY),
    }, ["Fridge log"]);
    return { document, issue, form: forms[0], formIssue: openIssue(w.db, forms[0].id)! };
  }
  const print = async (html: string) => pdfBytes(`paper ${html.length} ${Math.random()}`);
  const paper = (w: World, id: number, reviewers?: number[]) => makeSopPdf(w.db, w.controller, id, w.dataDir, (f, t, at) => sopPaperHtml(f, t, at), print, reviewers);

  it("DC-43 it prints the form itself: its head, its boxes, its spaces and lines, its rows as tall as they were, on the side it lies on", async () => {
    const w = await makeWorld(), { document, form, formIssue } = await made(w), f = sopFacts(w.db, formIssue.id);
    const text = readWord(wp(`${TICK}${r(" Morning")}`), wp(r(`Read by ${DOTS(200)}`)), wp(r(DOTS(250))), LOG, SIDEWAYS).text;
    const html = sopPaperHtml(f, text, "now", process.cwd(), ""), flow = html.slice(html.indexOf('id="rich"'));
    expect(html).toContain('<div class="wr form wide" id="rich">');
    expect(html).toContain("@page { size: A4 landscape; }");
    expect(html).not.toContain('class="cover');
    expect(flow).toContain(`Form of <b>${document.code}</b><span class="of"> Cold storage of samples</span>`);
    expect(flow).toContain("Draft, not for use");
    expect(flow).toContain(form.code);
    expect(flow).toContain('<p class="pp"><span class="bx"></span> Morning</p>');
    expect(flow).toContain('Read by <span class="bk end"></span></p>');
    expect(flow).toContain('<div class="wls"><i></i></div>');
    expect(flow).toContain('style="--rh:10mm"');
    expect(flow).toMatch(/<th rowspan="2">.*?No\..*?<th colspan="2">.*?Reading/);
    // A long title is set smaller, so the head takes no more of the page.
    expect(flow).toContain('<h2 class="s fh"');
    expect(sopPaperHtml({ ...f, title: "Request to issue, change or cancel a procedure" }, text, "now", process.cwd(), "")).toContain('<h2 class="s fh long"');
    // One that stands has no sideways page; the writing page is given neither a cover nor a control page for it.
    expect(sopPaperHtml(f, readWord(wp(r("Name"))).text, "now")).not.toContain("landscape");
    expect(paperPieces(f, [], "")).toMatchObject({ cover: "", control: "" });
    expect(paperPieces(f, [], "").auto.head).toContain("Fridge log");
  });

  it("DC-43 it is held, written, sent, commented on its lines, answered and read again as an SOP is", async () => {
    const w = await makeWorld(), { issue, formIssue } = await made(w), id = formIssue.id, tab = "window-one-0000000";
    saveSopText(w.db, w.author, issue.id, { ...normaliseSopText({}), purpose: "To log.", scope: "Every fridge.", responsibilities: [{ role: "QA Specialist", duties: "- Reads it" }], procedure: [{ heading: "Reading", text: "7.1.1. Read it." }] });
    const opened = openText(w.db, w.author, id);
    expect(opened).toMatchObject({ from: "template", text: { attrs: { kind: "Form" } } });
    expect(stillToDo(w.db, issue.id).forms).toHaveLength(1);
    const write = (text: Rich) => {
      const o = hold(w.db, w.author, id, tab, {});
      return saveWords(w.db, w.author, id, { tab, revision: o.revision, base: o.latest?.base ?? null, text });
    };
    const first = asRich(richFrom(formText(`Read by ${DOTS(80)}\n${DOTS(400)}\n| Time | Reading |\n| | |`), "Form"));
    write(first);
    expect(stillToDo(w.db, issue.id)).toMatchObject({ text: [], forms: [] });
    // Changed since and not saved: it is asked for by what is missing, the press on Save, and not as a form nobody wrote.
    keepWords(w.db, w.author, id, { tab, revision: hold(w.db, w.author, id, tab, {}).revision, text: asRich(richFrom(formText("Read by night"), "Form")) });
    const [open] = stillToDo(w.db, issue.id).forms;
    expect(() => sendPack(w.db, w.controller, issue.id, [w.reviewer.id], TODAY)).toThrow(`The last words in ${open.doc.code} ${open.doc.title} are not saved yet. Open it and press Save first.`);
    write(first);
    for (const i of [issue.id, id]) await paper(w, i, [w.reviewer.id]);
    sendPack(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);

    const item = () => reviewedTogether(w.db, issue.id).find((p) => p.issue.id === id)!;
    const page = pagesOf(w.db, item())!, { lines } = readLines(page.text);
    expect(lines.map((l) => [l.place, l.text])).toEqual([
      ["the form", "Read by ______"], ["the lines to write on in the form", "[Space to write, 2 lines]"], ["a table in the form", "Time"], ["a table in the form", "Reading"],
    ]);
    const on = lines[1];
    writeNote(w.db, w.reviewer, id, { text: page.sha256, from: on.from, to: on.to, comment: "Four lines, there is more to say." });
    recordPackReview(w.db, w.reviewer, latestRound(w.db, issue.id)[0].id, "comments", "", whatIsReadTogether(w.db, issue.id));
    const [note] = notesOf(w.db, latestRound(w.db, id)[0].id);
    expect([note.place, note.said]).toEqual(["the lines to write on in the form", "[Space to write, 2 lines]"]);

    // Its author gives it four lines on the page of the form, says so beside the comment, and it goes back.
    const h = handOn(docOf(latestSopText(w.db, id)!.text)!).choose("lines");
    moreLines(h, 1);
    moreLines(h, 1);
    saveSopText(w.db, w.author, id, { rich: asRich(h.state.doc) });
    answerNote(w.db, w.author, note.id, "changed", "");
    for (const i of [issue.id, id]) await paper(w, i, [w.reviewer.id]);
    sendBack(w.db, w.author, issue.id, "", TODAY);
    expect(getIssue(w.db, id)!.status).toBe("in_review");
    expect(settledNotes(w.db, item(), w.reviewer.id).map((n) => [n.was, n.now])).toEqual([["[Space to write, 2 lines]", "[Space to write, 4 lines]"]]);
  });

  it("DC-43 a form saved on its pages is given back as it was, and a release before this one still opens it with every word", async () => {
    const w = await makeWorld(), { formIssue } = await made(w), rich = asRich(richFrom(formText(`Read by ${DOTS(80)}\n${DOTS(400)}\n| Time | Reading |\n| | |`, "Reading"), "Form"));
    const { sha256 } = saveSopText(w.db, w.author, formIssue.id, { rich });
    const saved = latestSopText(w.db, formIssue.id)!;
    expect(saved).toMatchObject({ sha256, text: { rich } });
    expect(sopTextHash(saved.text)).toBe(sha256);
    expect(saveSopText(w.db, w.author, formIssue.id, { rich }).saved).toBe(false);
    const { content } = w.db.prepare("SELECT content FROM sop_texts WHERE issue_id = ?").get(formIssue.id) as { content: string };
    // What the release before does with it: it reads `rich` as the pages of an SOP, and everything else as the parts of a form.
    expect(JSON.parse(content).rich).toBeUndefined();
    expect(normaliseSopText(JSON.parse(content)).appendices).toEqual([{ title: "Reading", text: "Read by ______\n[Space to write, 2 lines]\n| Time | Reading |\n|  |  |" }]);
  });

  it("DC-43 the search, the checks and the comparison read a form by the headings it prints", () => {
    const text = normaliseSopText({ rich: asRich(formOf([N.paragraph.create(null, richSchema.text("Before use")), N.step.create(null, richSchema.text("Reading")), N.lines.create({ n: 2 }), N.step.create(null, richSchema.text("Closing")), N.paragraph.create(null, richSchema.text("Signed"))], false)) });
    expect(text.appendices).toEqual([{ title: "", text: "Before use" }, { title: "Reading", text: "[Space to write, 2 lines]" }, { title: "Closing", text: "Signed" }]);
    expect(writtenParas(text).filter((x) => x.heading).map((x) => [x.no, x.text])).toEqual([["01", "Reading"], ["02", "Closing"]]);
    expect(partsOf(text).map((x) => x.where)).toEqual(["The form", "01 Reading", "02 Closing"]);
    expect(linesIn(docOf(text)!).map((l) => l.place)).toEqual(["the form", "01 Reading", "the lines to write on in 01 Reading", "02 Closing", "02 Closing"]);
    expect(missingParts(text, "Form")).toEqual([]);
  });
});

describe("what a form leaves for the pen is put in with a press (DC-43)", () => {
  const start = (text = "Fridge checked\nAfter it") => handOn(richFrom(formText(text), "Form"));

  it("DC-43 a box and a space go where the cursor is, with room around them; never in a heading", () => {
    const h = start().to("Fridge checked", true);
    insertBox(h);
    h.type("Yes");
    insertSpace(h);
    expect(short(h.state.doc)[0]).toBe("paragraph: Fridge checked ☐ Yes ______");
    const [space] = h.all("blank");
    expect(space.node.attrs.w).toBe(0);
    // Longer from what it takes now, shorter again, and back to the end of its line.
    sizeSpace(h.choose("blank"), 1, 44);
    expect(h.all("blank")[0].node.attrs.w).toBe(50);
    sizeSpace(h, -1, 44);
    expect(h.all("blank")[0].node.attrs.w).toBe(40);
    sizeSpace(h, 0, 44);
    expect(h.all("blank")[0].node.attrs.w).toBe(0);
    const head = handOn(formOf([N.step.create(null, richSchema.text("Reading")), N.paragraph.create()], false)).to("Reading", true);
    expect(insertBox(head)).toMatch(/line of text first/);
    expect(head.all("box")).toEqual([]);
  });

  it("DC-43 lines to write on are chosen as they go in, and are made more or fewer; words typed on them go under them", () => {
    const h = start().to("Fridge checked", true);
    insertLines(h);
    expect(short(h.state.doc)).toEqual(["paragraph: Fridge checked", "lines 3", "paragraph: After it"]);
    moreLines(h, 1);
    moreLines(h, 1);
    expect(short(h.state.doc)[1]).toBe("lines 5");
    for (let i = 0; i < 9; i += 1) moreLines(h, -1);
    expect(short(h.state.doc)[1]).toBe("lines 1");
    // A letter pressed while they are chosen never takes them away.
    expect(typeAfter(h, "W")).toBe(true);
    expect(short(h.state.doc)).toEqual(["paragraph: Fridge checked", "lines 1", "paragraph: W", "paragraph: After it"]);
    const box = start("Yes ☐").choose("box");
    typeAfter(box, " done");
    expect(short(box.state.doc)[0]).toBe("paragraph: Yes ☐ done");
    expect(typeAfter(start().to("After"), "x")).toBe(false);
  });

  it("DC-43 a rule, a sheet on its side, taller rows and a table with no lines, each undone as it was done", () => {
    const h = start("Before\n| Item | Yes |\n| Checked | |").to("Before", true);
    insertRule(h);
    expect(short(h.state.doc)).toEqual(["paragraph: Before", "rule", "paragraph: ", "table 2", "paragraph: "]);
    turnSheet(h);
    expect(h.state.doc.attrs.wide).toBe(true);
    undo(h.state, h.dispatch);
    expect(h.state.doc.attrs.wide).toBe(false);
    h.to("Checked");
    const table = () => h.all("table")[0].node.attrs;
    h.does(rowHeight(1));
    expect(table().high).toBe(10);
    h.does(rowHeight(-1));
    expect(table().high).toBeNull(); // the usual height is not said
    h.does(rowHeight(-1));
    expect(table().high).toBe(6.5);
    h.does(hideLines);
    expect(table().bare).toBe(true);
    // In a table there is no place for what runs over the page.
    expect([insertRule(h), insertLines(h)]).toEqual([expect.stringMatching(/outside the table/), expect.stringMatching(/Taller rows/)]);
    // Whoever only reads turns nothing.
    const reader = handOn(h.state.doc, false);
    turnSheet(reader);
    expect(reader.state.doc.attrs.wide).toBe(false);
    expect(reader.said).toEqual(["This text is open for reading here."]);
  });

  it("DC-43 dots typed by habit become a space, and a line only of them lines to write on, once their author leaves the line; Undo leaves the dots", () => {
    const h = start().to("Fridge checked", true).type(` by ${DOTS(60)}`);
    expect(h.all("blank")).toEqual([]); // not while it is written
    h.to("After it", true);
    expect(short(h.state.doc)[0]).toBe("paragraph: Fridge checked by ______");
    undo(h.state, h.dispatch);
    expect(short(h.state.doc)[0]).toBe(`paragraph: Fridge checked by ${DOTS(60)}`);
    const lines = start("Why\nx").to("x", true).type(DOTS(300));
    lines.dispatch(lines.state.tr.delete(lines.state.selection.from - 301, lines.state.selection.from - 300));
    lines.to("Why");
    expect(short(lines.state.doc).slice(0, 2)).toEqual(["paragraph: Why", "lines 2"]);
    // In an SOP dots are words.
    const sop = handOn(richFrom({ ...normaliseSopText({}), purpose: "To log", scope: "All" }, "SOP")).to("To log", true).type(DOTS(60)).to("All");
    expect(sop.all("blank")).toEqual([]);
  });

  it("DC-43 the two rows of headings stay at the head of their table, and its template keeps its head", () => {
    const h = handOn(treeOf(LOG)).to("Morning");
    expect(moveBy(h, -1)).toBe("The heading of a table stays at its head.");
    h.to("1");
    expect(moveBy(h, -1)).toBe("This is the first row of its table.");
    expect(moveBy(h, 1)).toBeUndefined();
    expect(h.all("table")[0].node.child(2).firstChild!.textContent).toBe("2");
    const was = h.state.doc;
    h.dispatch(h.state.tr.delete(0, 1));
    expect(h.state.doc.eq(was)).toBe(true);
    expect(h.said).toEqual([expect.stringMatching(/sections are fixed/)]);
  });
});
