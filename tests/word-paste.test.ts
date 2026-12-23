import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { openIssue } from "../src/lib/documents.ts";
import { asRich, EMPTY_SOP_TEXT, formOf, LOST, richFrom, richSchema, ROW_MM } from "../src/lib/rich.ts";
import { latestSopText, normaliseSopText, saveSopText, sopFacts } from "../src/lib/sop-text.ts";
import { createWithForms, requestSigned } from "../src/lib/pack.ts";
import { sopPaperHtml } from "../src/paper/paper.ts";
import { findChrome } from "../src/paper/print.ts";
import type { Pasted } from "../src/ui/writing/paste.ts";
import { makeWorld, TODAY } from "./helpers.ts";

/**
 * What only a browser can answer: what a paste from Word becomes (DC-37), and where the pages of a paper end (DC-38).
 * The browser is the one that prints the papers. It opens one file of the test, with no network, and says what it made.
 */
function inBrowser<T>(html: string): T {
  const chrome = findChrome();
  if (!chrome) throw new Error("This test needs the browser that prints the papers (AEGIS_CHROME).");
  const dir = mkdtempSync(join(tmpdir(), "aegis-browser-"));
  try {
    writeFileSync(join(dir, "page.html"), html);
    const out = execFileSync(chrome, [
      "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--disable-extensions", "--proxy-server=127.0.0.1:9",
      `--user-data-dir=${join(dir, "profile")}`, "--virtual-time-budget=15000", "--dump-dom", pathToFileURL(join(dir, "page.html")).href,
    ], { timeout: 60_000, maxBuffer: 1 << 27, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).toString("utf8");
    const said = /<pre id="said">([\w+/=]*)<\/pre>/.exec(out)?.[1];
    if (!said) throw new Error("The page said nothing.");
    return JSON.parse(Buffer.from(said, "base64").toString("utf8")) as T;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
const SAY = `const say = (x) => { const e = document.createElement("pre"); e.id = "said"; e.textContent = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(x)))); document.body.append(e); };`;
const inPage = (json: unknown) => JSON.stringify(json).replaceAll("<", "\\u003c");

type Out = Omit<Pasted, "parts" | "wore"> & { parts: Record<string, string> | null; wore: [string, string][]; kept: number };
/** Pastes each one of these, as the writing page does, into a section of that key. */
function paste(list: { html: string; rtf?: string; into: string }[]): Out[] {
  const code = stripTypeScriptTypes(readFileSync(join(import.meta.dirname, "../src/ui/writing/paste.ts"), "utf8"), { mode: "transform" })
    .replace(/^import .*$/m, `const LOST = ${JSON.stringify(LOST)}, ROW_MM = ${JSON.stringify(ROW_MM)};`).replace(/^export /gm, "");
  return inBrowser<Out[]>(`<!doctype html><meta charset="utf-8"><body><script type="module">${SAY}
${code}
const out = [];
for (const { html, rtf, into } of ${inPage(list)}) {
  let kept = 0;
  const r = await readPaste(html, rtf ?? "", into, async (b) => (b.size ? (kept++, { sha: "f".repeat(64), r: 1, w: 40 }) : null));
  out.push({ ...r, parts: r.parts && Object.fromEntries(Object.entries(r.parts).map(([k, e]) => [k, e.innerHTML])), wore: [...r.wore], kept });
}
say(out);
</script>`);
}
/** A line of a Word list, as Word writes it. */
const listed = (level: number, sign: string, words: string, tag = "p") =>
  `<${tag} class=MsoListParagraph style='mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='mso-list:Ignore'>${sign}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>${words}<o:p></o:p></${tag}>`;
const p = (words: string) => `<p class=MsoNormal>${words}<o:p></o:p></p>`;
const page = (body: string) => `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>h1{font-weight:bold}</style></head><body lang=EN-US><!--StartFragment-->${body}<!--EndFragment--></body></html>`;

function png(side: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4);
    n.writeUInt32BE(data.length);
    c.writeUInt32BE(crc32(b));
    return Buffer.concat([n, b, c]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head.set([8, 2], 8);
  const rows = Buffer.concat(Array.from({ length: side }, (_, y) => Buffer.from([0, ...Array.from({ length: side * 3 }, (_, x) => (x * 37 + y * 91) % 256)])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

describe("what a paste from Word becomes (DC-37)", () => {
  it("DC-37 a whole SOP copied from Word is cut at its titles, its typed numbers go and its lines keep their levels", () => {
    const sop = page([
      p("QAS099 - Cold storage"), "<h1>1. PURPOSE</h1>", p("To keep the samples cold."), "<h1>2. Scope:</h1>", p("Every sample fridge."),
      "<h1>4. Definitions</h1>", `<table><tr><td width=100><p><b>Term</b></p></td><td width=300><p><b>Meaning</b></p></td></tr><tr><td width=100><p align=center>Batch</p></td><td width=300>${listed(1, "·", "made at once")}</td></tr></table>`,
      "<h1>6. Related forms</h1>", p("QAS099-F01/V01: Fridge Log"),
      "<h1>7. Procedure</h1>", listed(2, "7.1.", "Reading", "h2"), listed(3, "7.1.1.", "Read it at 9.", "h3"), p("Write what it shows."), listed(1, "a)", "the time"), listed(2, "i.", "in ink"), listed(3, "7.1.2.", "Close it, see step 7.2.1.", "h3"),
      p("7.2 Telling Quality"), p("7.2.1 Tell QA."), p("7.2.1.1 by phone"),
      "<h1>9. Appendices</h1>", p("Appendix I: The log"), p("What the log holds."), "<h1>10. Change history</h1>", p("V01, the first issue."),
    ].join(""));
    const [r] = paste([{ html: sop, into: "purpose" }]);
    expect(r.html).toBe("");
    expect(Object.keys(r.parts!)).toEqual(["purpose", "scope", "definitions", "procedure", "appendices"]);
    expect(r.parts).toMatchObject({
      purpose: "<p>To keep the samples cold.</p>", scope: "<p>Every sample fridge.</p>",
      appendices: "<h3>The log</h3><p>What the log holds.</p>",
    });
    expect(r.parts!.definitions).toContain('data-cols="25.00,75.00"');
    expect(r.parts!.definitions).toMatch(/<th><p><b>Term<\/b><\/p><\/th>/);
    expect(r.parts!.definitions).toMatch(/<td[^>]*><p>Batch<\/p><\/td><td[^>]*><ul><li><p>made at once<\/p><\/li><\/ul><\/td>/);
    // Word wrote those two lines in a bold heading style, so they stay bold; the steps themselves are headings here.
    expect(r.parts!.procedure.replace(/ data-id="w\d+"/g, "")).toBe(
      "<h3>Reading</h3><ol><li><p><b>Read it at 9.</b></p><p>Write what it shows.</p><ol><li><p>the time</p><ol><li><p>in ink</p></li></ol></li></ol></li><li><p><b>Close it, see step 7.2.1.</b></p></li></ol>"
      + "<h3>Telling Quality</h3><ol><li><p>Tell QA.</p><ol><li><p>by phone</p></li></ol></li></ol>",
    );
    expect(r.forms).toEqual(["Fridge Log"]);
    // The number each line wore, so a line that names one still points at it.
    expect(r.wore.map(([, n]) => n)).toEqual(["7.1", "7.1.1", "7.1.2", "7.2", "7.2.1", "7.2.1.1"]);
  });

  it("DC-37 words struck in Word stay out and are told to the author; added words, comments and hidden words are settled", () => {
    const [r] = paste([{ into: "scope", html: page(
      p("Every <del>old </del><ins>sample </ins>fridge<span style='mso-special-character:comment'><a class=msocomanchor href='#_msocom_1'>[A1]</a></span>.<span style='display:none'>hidden</span>")
      + "<p class=MsoNormal><del>This line is gone.<o:p></o:p></del></p>" + p("And <s>two</s> rooms.")
      + "<div style='mso-element:comment'><p>Is this right?</p></div>",
    ) }]);
    expect(r.html).toBe("<p>Every <ins>sample </ins>fridge.</p><p>And  rooms.</p>");
    expect(r.tracked).toEqual({ struck: ["old", "This line is gone.", "two"], added: 1, comments: 1 });
  });

  it("DC-37 a picture of Word comes from beside its address, and one that does not come leaves a line in its place", () => {
    const html = page(p("Before.") + `<p class=MsoNormal><img width=60 height=60 src="file:///C:/Users/x/msohtmlclip1/01/clip_image002.png"></p>` + p("After."));
    const rtf = `{\\rtf1{\\*\\shppict{\\pict\\picwgoal900\\pichgoal900\\picscalex100\\picscaley100\\pngblip\n${png(24).toString("hex")}}}}`;
    const [came, lost] = paste([{ html, rtf, into: "scope" }, { html, into: "scope" }]);
    expect([came.kept, came.lost]).toEqual([1, 0]);
    expect(came.html).toMatch(/^<p>Before\.<\/p><img [^>]*data-sha="f{64}"[^>]*><p>After\.<\/p>$/);
    expect([lost.kept, lost.lost]).toEqual([0, 1]);
    expect(lost.html).toBe(`<p>Before.</p><p class="lostpic"><b>${LOST}</b></p><p>After.</p>`);
  });

  it("DC-43 a form copied from Word keeps its two rows of headings and the height of its rows, and a row of small boxes is a choice", () => {
    const lined = "style='border:solid windowtext 1.0pt'", none = "style='border:none'", b = (s: string) => `<p class=MsoNormal><b>${s}</b></p>`;
    const choice = `<table><tr><td width=100 ${none}>${p("New")}</td><td width=20 ${lined}>${p("&nbsp;")}</td><td width=40 ${none}>${p("&nbsp;")}</td><td width=100 ${none}>${p("Change")}</td><td width=20 ${lined}>${p("&nbsp;")}</td></tr></table>`;
    const row = `<tr style='height:28.35pt'>${`<td width=100>${p("&nbsp;")}</td>`.repeat(3)}</tr>`;
    const log = `<table><tr><td width=100 rowspan=2>${b("Fridge")}</td><td width=200 colspan=2>${b("Reading")}</td></tr><tr><td width=100>${b("Morning")}</td><td width=100>${b("Evening")}</td></tr>${row.repeat(3)}</table>`;
    const [form, sop] = paste([{ into: "form", html: page(choice + log) }, { into: "scope", html: page(choice + log) }]);
    expect(form.html).toMatch(/^<p>New ☐ {8}Change ☐<\/p><table/);
    expect(form.html).toContain('data-high="10"');
    expect(form.html.match(/<th/g)).toHaveLength(4);
    expect(form.html).toMatch(/<th rowspan="2"><p><b>Fridge<\/b><\/p><\/th><th colspan="2">/);
    // In an SOP a table is a table: no boxes, no height, one row of headings.
    expect([sop.html.match(/<table/g)!.length, sop.html.match(/<th[ >]/g)!.length, /☐|data-high/.test(sop.html)]).toEqual([2, 2, false]);
  });
});

describe("where the pages of a paper end (DC-38)", () => {
  it("DC-38 no line is cut or lost at the end of a page, and the heading of a table is written again at the head of the next", async () => {
    const w = await makeWorld();
    const { issue } = createWithForms(w.db, w.controller, { type: "SOP", department: "QA", title: "A long one", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY) }, []);
    const rows = Array.from({ length: 70 }, (_, i) => `| Fridge ${i + 1} | Read at nine and at five, row ${i + 1}, and written in the log at once |`);
    const steps = Array.from({ length: 60 }, (_, i) => `7.1.${i + 1}. This is line ${i + 1} of the step, long enough to turn over onto a second line of the paper where it stands, as most of the lines of an SOP do, and it ends at mark ${i + 1}.`);
    const text = { ...EMPTY_SOP_TEXT, procedure: [{ heading: "Reading", text: steps.join("\n") }, { heading: "Fridges", text: ["| Fridge | What is done |", ...rows].join("\n") }] };
    saveSopText(w.db, w.author, issue.id, { rich: richFrom(text, "SOP").toJSON() });
    const html = sopPaperHtml(sopFacts(w.db, issue.id), latestSopText(w.db, issue.id)!.text, "now", process.cwd(), "");
    const pages = inBrowser<{ over: number; text: string }[]>(html.replace("</body>", () => `<script type="module">${SAY}
await document.fonts.ready;
await new Promise((r) => setTimeout(r, 1500));
say([...document.querySelectorAll(".page .body")].map((b) => ({ over: b.scrollHeight - b.clientHeight, text: b.innerText.replace(/\\s+/g, " ").trim() })));
</script></body>`));
    expect(pages.length).toBeGreaterThan(6);
    expect(Math.max(...pages.map((x) => x.over))).toBeLessThan(2); // what the browser rounds
    // Every line and every row is there once, in its order, whatever page it came to stand on.
    const whole = pages.map((x) => x.text).join(" "), found = (re: RegExp) => [...whole.matchAll(re)].map((m) => Number(m[1]));
    const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
    expect(found(/This is line (\d+) of/g)).toEqual(upTo(60));
    expect(found(/it ends at mark (\d+)\./g)).toEqual(upTo(60));
    expect(found(/row (\d+), and written/g)).toEqual(upTo(70));
    const table = pages.filter((x) => /row \d+, and written/.test(x.text));
    expect(table.length).toBeGreaterThan(3);
    for (const x of table.slice(1)) expect(x.text).toMatch(/^fridge what is done Fridge \d+/i);
    // A heading is never left alone at the foot of a page, nor with the heading row of its table.
    for (const x of pages) expect(x.text).not.toMatch(/Fridges( Fridge What is done)?$/i);
  });

  it("DC-43 a form that lies on its side goes on over sideways sheets, no row cut, with both rows of its headings on each", async () => {
    const w = await makeWorld(), N = richSchema.nodes;
    const { forms } = createWithForms(w.db, w.controller, { type: "SOP", department: "QA", title: "Cold storage", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY) }, ["Fridge log"]);
    const cell = (words: string, type = N.table_cell, attrs = {}) => type.create(attrs, N.paragraph.create(null, words ? richSchema.text(words) : null)), H = N.table_header;
    const rows = [
      N.table_row.create(null, [cell("Fridge", H, { rowspan: 2 }), cell("Reading", H, { colspan: 2 })]), N.table_row.create(null, [cell("Morning", H), cell("Evening", H)]),
      ...Array.from({ length: 50 }, (_, i) => N.table_row.create(null, [cell(`Row ${i + 1}.`), cell(""), cell("")])),
    ];
    const text = normaliseSopText({ rich: asRich(formOf([N.table.create({ high: 10, cols: [40, 30, 30] }, rows)], true)) });
    const html = sopPaperHtml(sopFacts(w.db, openIssue(w.db, forms[0].id)!.id), text, "now", process.cwd(), "");
    const pages = inBrowser<{ over: number; w: number; h: number; text: string; row: number }[]>(html.replace("</body>", () => `<script type="module">${SAY}
await document.fonts.ready;
await new Promise((r) => setTimeout(r, 1500));
const mm = (px) => Math.round(px / 96 * 25.4);
say([...document.querySelectorAll(".page")].map((pg) => { const b = pg.querySelector(".body"), r = pg.getBoundingClientRect(); return { over: b.scrollHeight - b.clientHeight, w: mm(r.width), h: mm(r.height), text: b.innerText.replace(/\\s+/g, " ").trim(), row: mm(b.querySelector("td").getBoundingClientRect().height) }; }));
</script></body>`));
    expect(pages.length).toBeGreaterThan(3);
    for (const x of pages) expect(x).toMatchObject({ w: 297, h: 210, row: 10 });
    expect(Math.max(...pages.map((x) => x.over))).toBeLessThan(2);
    expect([...pages.map((x) => x.text).join(" ").matchAll(/Row (\d+)\./g)].map((m) => Number(m[1]))).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    for (const x of pages.slice(1)) expect(x.text).toMatch(/^Fridge Reading Morning Evening Row \d+\./i);
  });

  it("DC-43 a form of one page stays on one page: fifteen rows on their side with the signatures under them; and words over lines to write on stay with them", async () => {
    const w = await makeWorld(), N = richSchema.nodes;
    const { forms } = createWithForms(w.db, w.controller, { type: "SOP", department: "QA", title: "Cold storage", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY) }, ["Fridge log"]);
    const facts = sopFacts(w.db, openIssue(w.db, forms[0].id)!.id), words = (s: string) => N.paragraph.create(null, s ? richSchema.text(s) : null);
    const row = (cells: string[], type = N.table_cell) => N.table_row.create(null, cells.map((s) => type.create(null, words(s))));
    const pagesOf = (blocks: Parameters<typeof formOf>[0], wide: boolean) => inBrowser<string[]>(sopPaperHtml(facts, normaliseSopText({ rich: asRich(formOf(blocks, wide)) }), "now", process.cwd(), "").replace("</body>", () => `<script type="module">${SAY}
await document.fonts.ready;
await new Promise((r) => setTimeout(r, 1500));
say([...document.querySelectorAll(".page .body")].map((b) => b.innerText.replace(/\\s+/g, " ").trim()));
</script></body>`));
    const log = N.table.create({ high: 6.4 }, [row(["Fridge", "Morning", "Evening"], N.table_header), ...Array.from({ length: 15 }, () => row(["", "", ""]))]);
    const signed = N.table.create({ bare: true }, [row(["", "Prepared by:", "Approved by:"]), row(["Signature/Date:", "", ""])]);
    const one = pagesOf([words("Fridges of the stores"), log, signed], true);
    expect(one).toHaveLength(1);
    expect(one[0]).toMatch(/Signature\/Date:$/);
    // Thirty lines fill most of a page, so the ten after them begin the next, and take the words over them along.
    const two = pagesOf([N.lines.create({ n: 30 }), words("What was done:"), N.lines.create({ n: 10 })], false);
    expect(two).toHaveLength(2);
    expect(two[0]).not.toContain("What was done:");
    expect(two[1]).toMatch(/^What was done:/);
  });
});
