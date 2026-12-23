import { AegisError } from "./audit.ts";
import { sha256 } from "./files.ts";
import { EMPTY_SOP_TEXT, normaliseSopText, type Appendix, type Duty, type Pair, type SopText, type FileSource, type Step } from "./sop-text.ts";
import { zipRead } from "./word.ts";

/**
 * DC-23: an SOP or a form already written in Word is read into AEGIS. Quality asked for it on 19 December 2026:
 * their SOPs and forms exist as Word files (.docx). A Word file is a zip of XML parts, so AEGIS reads it itself, with
 * no outside library, the same way it writes Word copies (src/lib/word.ts).
 *
 * The SOP's sections are found by their headings (Purpose, Scope, Abbreviations, Definitions, Responsibilities,
 * Forms, Procedure, References, Appendices), numbered or not, with or without a colon, as Word headings or as bold
 * lines. Inside the Procedure, a heading one level below the section heading starts a step (7.1, 7.2 …) and the
 * numbered statements under it are numbered in AEGIS's own order (7.1.1, 7.1.2 …). Tables stay tables; a table of
 * terms, abbreviations or roles fills that section's rows. What AEGIS fills in itself is left out: the header with
 * the code, issue and signatures, the forms list (its forms are listed for Document Control to add) and the change
 * history.
 *
 * Nothing is saved by reading a file: the text is put on the writing page to be checked, and saved by the author
 * like any other text. The save records the file's name and fingerprint.
 */

export type Imported = {
  text: SopText;
  /** The sections found, in the words of the paper. */
  found: string[];
  /** The sections of the template the file did not have. */
  notFound: string[];
  /** The forms the file lists: Document Control adds each one, so it gets its own code. */
  forms: { code: string; title: string }[];
  /** The file it was read from, kept with the save that follows (the same shape the save takes). */
  file: FileSource;
  /** What the author must check before saving: what AEGIS could not read (DC-43), and when Claude placed the text, what is not as in the file (DC-26, src/lib/sop-reader.ts). */
  checks?: string[];
};

/** What the writing page gets back from reading a Word file: a sentence, and the text to put on the page. */
export type ImportState = { ok: boolean; message: string; at: number; read?: Imported } | null;

const MAX_FILE = 15 * 1024 * 1024;
const MAX_PART = 40 * 1024 * 1024;

// ── A small XML reader ──

export type El = { name: string; attrs: Record<string, string>; kids: Node[] };
type Node = El | string;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (all, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[e] ?? all;
  });

export function parseXml(xml: string): El {
  const root: El = { name: "#root", attrs: {}, kids: [] };
  const stack: El[] = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.kids.push(m[1]);
    else if (m[6] !== undefined) top.kids.push(decode(m[6]));
    else if (m[3]) {
      if (m[2] === "/") {
        // A closing tag closes its element and anything left open inside it.
        const at = stack.map((e) => e.name).lastIndexOf(m[3]);
        if (at > 0) stack.length = at;
        continue;
      }
      const attrs: Record<string, string> = {};
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] ?? a[3] ?? "");
      const el: El = { name: m[3], attrs, kids: [] };
      top.kids.push(el);
      if (m[5] !== "/") stack.push(el);
    }
  }
  return root;
}

const isEl = (n: Node | undefined): n is El => !!n && typeof n !== "string";
export const kids = (el: El | undefined, name: string): El[] => (el ? el.kids.filter((k): k is El => isEl(k) && k.name === name) : []);
export const kid = (el: El | undefined, name: string): El | undefined => kids(el, name)[0];
export const val = (el: El | undefined) => el?.attrs["w:val"];
/** A switch such as <w:b/> or <w:b w:val="0"/>: on unless it says 0 or false. */
export const on = (el: El | undefined) => !!el && !["0", "false", "off"].includes(val(el) ?? "");

export function find(el: El, name: string): El | undefined {
  for (const k of el.kids) {
    if (!isEl(k)) continue;
    if (k.name === name) return k;
    const deep = find(k, name);
    if (deep) return deep;
  }
  return undefined;
}

// ── Styles and numbering ──

type Style = { name: string; outline: number | null; basedOn?: string; bold: boolean; num?: { numId: string; ilvl: number }; rtl?: boolean };
type Level = { format: string; text: string; start: number };
/** Word has nine levels in a list, and counts to 32,767. */
export const levelNo = (v: string | undefined) => Math.min(8, Math.max(0, Math.trunc(Number(v ?? 0)) || 0));
const startNo = (v: string | undefined) => Math.min(32_767, Math.max(0, Math.trunc(Number(v ?? 1)) || 0));

/** What a paragraph that names no style wears. */
const DEFAULT_STYLE = " default";
function readStyles(xml: string | undefined): Map<string, Style> {
  const map = new Map<string, Style>();
  if (!xml) return map;
  for (const s of kids(kid(parseXml(xml), "w:styles"), "w:style")) {
    if (s.attrs["w:type"] !== "paragraph") continue;
    const pPr = kid(s, "w:pPr");
    const outline = val(kid(pPr, "w:outlineLvl"));
    const numPr = kid(pPr, "w:numPr");
    const numId = val(kid(numPr, "w:numId"));
    const bidi = kid(pPr, "w:bidi");
    const style: Style = {
      name: (val(kid(s, "w:name")) ?? "").toLowerCase(),
      outline: outline !== undefined && Number(outline) < 9 ? Number(outline) : null,
      basedOn: val(kid(s, "w:basedOn")),
      bold: on(kid(kid(s, "w:rPr"), "w:b")),
      num: numId && numId !== "0" ? { numId, ilvl: levelNo(val(kid(numPr, "w:ilvl"))) } : undefined,
      rtl: bidi && on(bidi),
    };
    map.set(s.attrs["w:styleId"] ?? "", style);
    if (/^(1|true|on)$/.test(s.attrs["w:default"] ?? "")) map.set(DEFAULT_STYLE, style);
  }
  return map;
}

/** A style's heading level, read through the styles it is based on: Heading 1 is 0, Heading 2 is 1. */
export function headingLevel(styles: Map<string, Style>, id: string | undefined): number | null {
  for (let hop = 0, s = id ? styles.get(id) : undefined; s && hop < 6; hop++, s = s.basedOn ? styles.get(s.basedOn) : undefined) {
    if (s.outline !== null) return s.outline;
    const h = s.name.match(/^heading (\d)$/);
    if (h) return Number(h[1]) - 1;
    if (s.name === "title") return 0;
  }
  return null;
}

export function styleNum(styles: Map<string, Style>, id: string | undefined): Style["num"] {
  for (let hop = 0, s = id ? styles.get(id) : undefined; s && hop < 6; hop++, s = s.basedOn ? styles.get(s.basedOn) : undefined) if (s.num) return s.num;
  return undefined;
}

export function styleBold(styles: Map<string, Style>, id: string | undefined): boolean {
  for (let hop = 0, s = id ? styles.get(id) : undefined; s && hop < 6; hop++, s = s.basedOn ? styles.get(s.basedOn) : undefined) if (s.bold) return true;
  return false;
}

/** Whether the paragraphs of a style run from right to left. Word made for Arabic has it on its default style, so most of its files do unless a paragraph says otherwise. */
export function styleRtl(styles: Map<string, Style>, id: string | undefined): boolean {
  for (let hop = 0, s = styles.get(id ?? DEFAULT_STYLE); s && hop < 6; hop++, s = s.basedOn ? styles.get(s.basedOn) : undefined) if (s.rtl !== undefined) return s.rtl;
  return false;
}

/** numId to its list (the abstract numbering) and the format of each level: "decimal", "bullet", "lowerLetter" … */
function readNumbering(xml: string | undefined): { listOf: Map<string, string>; levels: Map<string, Map<number, Level>> } {
  const listOf = new Map<string, string>();
  const levels = new Map<string, Map<number, Level>>();
  if (!xml) return { listOf, levels };
  const root = kid(parseXml(xml), "w:numbering");
  for (const a of kids(root, "w:abstractNum")) {
    const lv = new Map<number, Level>();
    for (const l of kids(a, "w:lvl")) lv.set(levelNo(l.attrs["w:ilvl"]), { format: val(kid(l, "w:numFmt")) ?? "decimal", text: val(kid(l, "w:lvlText")) ?? "", start: startNo(val(kid(l, "w:start"))) });
    levels.set(a.attrs["w:abstractNumId"] ?? "", lv);
  }
  for (const n of kids(root, "w:num")) listOf.set(n.attrs["w:numId"] ?? "", val(kid(n, "w:abstractNumId")) ?? "");
  return { listOf, levels };
}

// ── The body, as lines and tables ──

type Line = {
  kind: "line";
  text: string;
  /** Word's list this paragraph is numbered in, and its level in it. */
  list: string | null;
  ilvl: number;
  bullet: boolean;
  /** The heading level of its style (Heading 1 is 0), whatever its numbering. */
  heading: number | null;
  bold: boolean;
};
type Table = { kind: "table"; rows: string[][][]; headerRow: boolean };
type Block = Line | Table;

/**
 * The picture fonts of Word: what is stored as a letter prints as a sign, "m" of Symbol as µ and its 0xA3 as ≤. A limit read
 * without its sign is another limit, so each is read as the sign it prints, and one AEGIS does not know is marked and told.
 */
const from = (code: number, signs: string): [number, string][] => [...signs].flatMap((c, i) => (c === "¤" ? [] : [[code + i, c] as [number, string]]));
const SIGNS: Record<string, Map<number, string>> = {
  Symbol: new Map([
    ...from(0x20, " !∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_¤αβχδεφγηιϕκλµνοπθρστυϖωξψζ{|}∼"),
    ...from(0xa1, "ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…¤¤↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑"),
  ]),
  Wingdings: new Map([
    [0x20, " "], [0x6c, "●"], [0x6e, "■"], [0x6f, "☐"], [0x70, "☐"], [0x71, "☐"], [0x72, "☐"], [0x9f, "•"], [0xa7, "▪"], [0xa8, "☐"], [0xd8, "➢"], [0xdf, "←"], [0xe0, "→"], [0xe1, "↑"], [0xe2, "↓"],
    [0xe8, "➔"], [0xf0, "⇨"], [0xfb, "✗"], [0xfc, "✓"], [0xfd, "☒"], [0xfe, "☑"],
  ]),
  "Wingdings 2": new Map([[0x20, " "], [0x2a, "☐"], [0x30, "☐"], [0x4f, "✗"], [0x50, "✓"], [0x52, "☑"], [0x53, "☒"], [0x54, "☒"], [0xa3, "☐"]]),
  Webdings: new Map([[0x20, " "], [0x61, "✓"], [0x63, "☐"], [0x72, "✗"]]),
};
/** Where a sign stood that AEGIS cannot read. */
const UNREAD = "[?]";
/** Word writes the letters of these fonts either as they are or from 0xF000 on. */
const signIn = (font: string, code: number) => SIGNS[font]?.get(code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code);
/** The sign put in with Insert, Symbol. */
export function signOf(sym: El): string {
  const font = sym.attrs["w:font"] ?? "", code = parseInt(sym.attrs["w:char"] ?? "", 16);
  if (!(code >= 0x20 && code <= 0xffff)) return UNREAD;
  return known(font, code) ?? UNREAD;
}
/** A letter as it prints: the sign of its font, or itself where the font is none of these or has no such place. */
const known = (font: string, code: number) => signIn(font, code) ?? (code >= 0xf000 && code <= 0xf0ff || (SIGNS[font] && code < 0x100) ? undefined : String.fromCharCode(code));
/** The words of one w:t, in the font its run wears. */
export function saidIn(run: El | undefined, t: El): string {
  const s = t.kids.filter((x): x is string => typeof x === "string").join(""), fonts = kid(kid(run, "w:rPr"), "w:rFonts")?.attrs, font = fonts?.["w:ascii"] ?? fonts?.["w:hAnsi"] ?? "";
  return SIGNS[font] ? s.replace(/[\u0020-\u00ff\uf020-\uf0ff]/g, (c) => known(font, c.charCodeAt(0)) ?? UNREAD) : s;
}
/** What a file has that AEGIS does not read, in words, for whoever compares it with the file. */
export function notRead(body: El): string[] {
  let signs = 0, notes = 0;
  const walk = (el: El, run?: El) => {
    for (const k of el.kids) {
      if (!isEl(k) || ["w:del", "w:moveFrom", "mc:Fallback"].includes(k.name)) continue;
      if (k.name === "w:sym") signs += Number(signOf(k) === UNREAD);
      else if (k.name === "w:t") signs += saidIn(run, k).split(UNREAD).length - k.kids.join("").split(UNREAD).length;
      else if (k.name === "w:footnoteReference" || k.name === "w:endnoteReference") notes += 1;
      else walk(k, k.name === "w:r" ? k : run);
    }
  };
  walk(body);
  return [
    ...(signs ? [`${signs === 1 ? "A sign" : `${signs} signs`} of a picture font could not be read. ${signs === 1 ? "Its place is" : "Their places are"} marked ${UNREAD}: write what the file shows there.`] : []),
    ...(notes ? [`The file has ${notes === 1 ? "a footnote" : `${notes} footnotes`}. AEGIS does not read footnotes: write what ${notes === 1 ? "it says" : "they say"} where it belongs.`] : []),
  ];
}

/** Parts of a paragraph that are not its text: its settings, deleted text, text boxes and drawings. */
const SKIP = new Set(["w:pPr", "w:rPr", "w:del", "w:moveFrom", "w:txbxContent", "mc:Fallback", "w:drawing", "w:pict", "w:object", "w:instrText", "w:delText", "w:footnoteReference", "w:endnoteReference"]);

function paragraphText(p: El, styleBoldOn: boolean): { text: string; bold: boolean } {
  let text = "";
  let shown = 0;
  let boldShown = 0;
  const add = (t: string, bold: boolean) => {
    text += t;
    const chars = t.replace(/\s/g, "").length;
    shown += chars;
    if (bold) boldShown += chars;
  };
  const walk = (el: El, bold: boolean) => {
    for (const k of el.kids) {
      if (!isEl(k)) continue;
      if (SKIP.has(k.name)) continue;
      if (k.name === "w:r") {
        const rb = kid(kid(k, "w:rPr"), "w:b");
        walk(k, rb ? on(rb) : bold);
        continue;
      }
      if (k.name === "w:t") add(saidIn(el, k), bold);
      else if (k.name === "w:sym") add(signOf(k), bold);
      else if (k.name === "w:tab" || k.name === "w:ptab") text += "\t";
      else if (k.name === "w:br" || k.name === "w:cr") text += "\n";
      else if (k.name === "w:noBreakHyphen") text += "-";
      else walk(k, bold);
    }
  };
  walk(p, styleBoldOn);
  return { text, bold: shown > 0 && boldShown === shown };
}

/** Tidies a line: tabs and runs of spaces become one space, the ends are trimmed. */
const tidy = (s: string) => s.replace(/[\t\u00a0 ]+/g, " ").replace(/ *\n */g, "\n").trim();

function readBody(doc: El, styles: Map<string, Style>, numbering: ReturnType<typeof readNumbering>): Block[] {
  const body = find(doc, "w:body");
  if (!body) throw new AegisError("That Word file has no text AEGIS can read.");
  const out: Block[] = [];
  const line = (p: El): Line => {
    const pPr = kid(p, "w:pPr");
    const styleId = val(kid(pPr, "w:pStyle"));
    const numPr = kid(pPr, "w:numPr");
    const own = numPr ? { numId: val(kid(numPr, "w:numId")) ?? "0", ilvl: levelNo(val(kid(numPr, "w:ilvl"))) } : undefined;
    // A paragraph's own numbering wins over its style's; numId 0 means its numbering was taken off.
    const num = own ?? styleNum(styles, styleId);
    const list = num && num.numId !== "0" ? numbering.listOf.get(num.numId) ?? `n${num.numId}` : null;
    const level = list ? numbering.levels.get(list)?.get(num!.ilvl) : undefined;
    const { text, bold } = paragraphText(p, styleBold(styles, styleId));
    return {
      kind: "line", text: tidy(text), list: level?.format === "none" ? null : list, ilvl: num?.ilvl ?? 0,
      bullet: level?.format === "bullet", heading: headingLevel(styles, styleId), bold,
    };
  };
  const cellLines = (tc: El): string[] => {
    const lines: string[] = [];
    const walk = (el: El) => {
      for (const k of el.kids) {
        if (!isEl(k)) continue;
        if (k.name === "w:p") {
          const l = line(k);
          if (l.text) lines.push(l.bullet ? `- ${l.text}` : l.text);
        } else if (k.name === "w:tbl") {
          // A table inside a cell: its rows become lines of the cell.
          for (const tr of kids(k, "w:tr")) {
            const row = kids(tr, "w:tc").map((c) => cellLines(c).join(" ")).filter(Boolean);
            if (row.length) lines.push(row.join(" · "));
          }
        } else if (!SKIP.has(k.name)) walk(k);
      }
    };
    walk(tc);
    return lines;
  };
  const table = (tbl: El): Table => {
    const trs = kids(tbl, "w:tr");
    const rows = trs.map((tr) =>
      kids(tr, "w:tc").map((tc) => {
        const merge = kid(kid(tc, "w:tcPr"), "w:vMerge");
        // A cell merged with the one above it repeats nothing: it is left empty.
        return merge && val(merge) !== "restart" ? [] : cellLines(tc);
      }),
    );
    return { kind: "table", rows: rows.filter((r) => r.some((c) => c.length)), headerRow: !!trs[0] && !!kid(kid(trs[0], "w:trPr"), "w:tblHeader") };
  };
  const walk = (el: El) => {
    for (const k of el.kids) {
      if (!isEl(k)) continue;
      if (k.name === "w:p") {
        const l = line(k);
        if (l.text) out.push(l);
      } else if (k.name === "w:tbl") {
        const t = table(k);
        if (t.rows.length) out.push(t);
      } else if (k.name === "w:sdt") walk(kid(k, "w:sdtContent") ?? k);
      else if (k.name === "w:customXml" || k.name === "w:smartTag" || k.name === "w:ins" || k.name === "w:moveTo") walk(k);
    }
  };
  walk(body);
  return out;
}

// ── From blocks to the template ──

type Key = "purpose" | "scope" | "abbreviations" | "definitions" | "responsibilities" | "forms" | "procedure" | "references" | "appendices" | "history";

const SECTION_WORDS: [RegExp, Key][] = [
  [/^(purpose|objective|objectives|aim)$/, "purpose"],
  [/^(scope|scope of application|application)$/, "scope"],
  [/^(abbreviations?|acronyms?|abbreviations and acronyms|list of abbreviations)$/, "abbreviations"],
  [/^(definitions?|terms and definitions|definitions and abbreviations|glossary)$/, "definitions"],
  [/^(responsibilit(y|ies)|roles and responsibilities|roles)$/, "responsibilities"],
  [/^(forms?|forms list|list of forms|related forms|forms and records|forms list and records)$/, "forms"],
  [/^(procedures?|method|process|procedure details|instructions)$/, "procedure"],
  [/^(references?|related documents|references and related documents|reference documents)$/, "references"],
  [/^(appendix|appendices|annex|annexes|attachments?)$/, "appendices"],
  [/^(change history|revision history|document history|history of changes|history|change log|record of changes)$/, "history"],
];

const PAPER_NAMES: Record<Key, string> = {
  purpose: "Purpose", scope: "Scope", abbreviations: "Abbreviations", definitions: "Definitions", responsibilities: "Responsibilities",
  forms: "Forms", procedure: "Procedure", references: "References", appendices: "Appendices", history: "Change history",
};

/** "1. Purpose:" or "3- Definitions" or "PURPOSE" to the section it heads, if it is one. */
function sectionOf(text: string): Key | null {
  if (text.length > 60) return null;
  const words = text.toLowerCase().replace(/^\s*(\d{1,2}(\.\d{1,2})*|[a-z])\s*[.)\-–:]\s*/, "").replace(/[\s:.\-–—]+$/, "").replace(/\s+/g, " ").trim();
  for (const [re, key] of SECTION_WORDS) if (re.test(words)) return key;
  return null;
}

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 };
function romanValue(r: string): number {
  let total = 0;
  for (let i = 0; i < r.length; i++) {
    const v = ROMAN[r[i]] ?? 0;
    total += v < (ROMAN[r[i + 1]] ?? 0) ? -v : v;
  }
  return total;
}

/** "Appendix I: Stamps", "Appendix IIStamps", "Annex 2 - List" to its number and title. */
function appendixLabel(text: string): { no: number; title: string } | null {
  const m = text.match(/^(?:appendix|annex|attachment)\s*([IVXL]+|\d{1,2})(?=[^a-z]|$)\s*[:.\-–—)]?\s*([\s\S]*)$/i);
  if (!m) return null;
  const no = /^\d+$/.test(m[1]) ? Number(m[1]) : romanValue(m[1].toUpperCase());
  return no ? { no, title: m[2].trim() } : null;
}

const HEADER_CELL = /^(no\.?|#|s\.? ?no\.?|item|terms?|definitions?|abbreviations?|acronyms?|meaning|full (term|form)( \/ meaning)?|description|explanation|roles?|responsibilit(y|ies)|duties|position|job title|code|form (code|no\.?|number)|title|form title|name|form name)$/i;
const isHeader = (row: string[][]) => row.length > 0 && row.every((c) => !c.length || HEADER_CELL.test(c.join(" ").trim()));

/** A table written as table rows on the writing page: one line a row, | between the cells. */
function tableLines(t: Table): string[] {
  return t.rows.map((r) => `| ${r.map((c) => c.join(" ").replace(/\|/g, "/").trim()).join(" | ")} |`);
}

/**
 * Lines and tables to the text of one part. Numbered statements are numbered in the order they come, under `base`
 * (7.1 gives 7.1.1, 7.1.2), each level counted on its own; bullets start with "-". A line that only carries on the
 * sentence of the line above (Word broke it in two) is joined to it.
 */
function written(blocks: Block[], base: string, depthOf: (l: Line) => number | null): string {
  const out: string[] = [];
  const counters: number[] = [];
  for (const b of blocks) {
    if (b.kind === "table") {
      // Two tables one after the other stay two tables: an empty line between them.
      if (out.at(-1)?.startsWith("|")) out.push("");
      out.push(...tableLines(b));
      continue;
    }
    const depth = depthOf(b);
    if (b.bullet) out.push(`- ${b.text}`);
    else if (depth !== null) {
      counters[depth] = (counters[depth] ?? 0) + 1;
      counters.length = depth + 1;
      for (let i = 0; i < depth; i++) counters[i] ||= 1;
      out.push(`${[base, ...counters].filter(Boolean).join(".")}. ${b.text}`);
    } else {
      const last = out[out.length - 1];
      if (last !== undefined && !last.startsWith("|") && !/[.:;!?)]$/.test(last) && /^[a-z(]/.test(b.text)) out[out.length - 1] = `${last} ${b.text}`;
      else out.push(b.text);
    }
  }
  return out.join("\n");
}

function pairs(blocks: Block[]): Pair[] {
  const out: Pair[] = [];
  for (const b of blocks) {
    if (b.kind === "table") {
      b.rows.forEach((r, i) => {
        if (i === 0 && (b.headerRow || isHeader(r))) return;
        const [term, ...rest] = r;
        out.push({ term: (term ?? []).join(" "), meaning: rest.map((c) => c.join("\n")).filter(Boolean).join("\n") });
      });
    } else {
      const m = b.text.match(/^(.{1,80}?)\s*(?::|\s[–—-]\s|\t)\s*([\s\S]+)$/);
      out.push(m ? { term: m[1].trim(), meaning: m[2].trim() } : { term: "", meaning: b.text });
    }
  }
  return out;
}

/**
 * Responsibilities: a table of roles fills the rows; as lines, a role is a line one level below the section heading
 * or a short bold line, "Role: what it does" is a role with its duties, and the lines under a role are its duties.
 */
function duties(blocks: Block[], structural: (l: Line) => number | null, level: number): Duty[] {
  const out: Duty[] = [];
  const add = (l: string) => {
    if (!out.length) out.push({ role: "", duties: "" });
    const d = out[out.length - 1];
    d.duties = [d.duties, l].filter(Boolean).join("\n");
  };
  for (const b of blocks) {
    if (b.kind === "table") {
      b.rows.forEach((r, i) => {
        if (i === 0 && (b.headerRow || isHeader(r))) return;
        const [role, ...rest] = r;
        out.push({ role: (role ?? []).join(" "), duties: rest.map((c) => c.join("\n")).filter(Boolean).join("\n") });
      });
      continue;
    }
    const s = structural(b);
    const pair = b.bullet ? null : b.text.match(/^([A-Z][^:.]{1,59}):\s+([\s\S]+)$/);
    if (pair && pair[1].split(/\s+/).length <= 6) out.push({ role: pair[1].trim(), duties: pair[2].trim() });
    else if (!b.bullet && ((s !== null && s === level + 1) || (b.bold && b.text.length <= 80 && !/\.$/.test(b.text)))) out.push({ role: b.text.replace(/:\s*$/, ""), duties: "" });
    else add(b.bullet ? `- ${b.text}` : b.text);
  }
  return out;
}

/**
 * Quality's template lists its appendices in a section of their own ("7. Appendices List"), before the procedure.
 * AEGIS prints the appendices themselves, so the list is known as a heading and left out, never read as forms.
 */
const LIST_OF_APPENDICES = /^(appendices list|appendix list|list of appendices|annexes list|list of annexes|attachments list|list of attachments)$/;

/** "N/A", "None", "Not applicable" or a dash: a section the paper says it does not have, never a form or a row. */
export function saysNothing(text: string): boolean {
  return /^(n\.?\s?\/?\s?a\.?|none\.?|nil\.?|not applicable\.?|[-–—]+)$/i.test(text.trim());
}

type Reader = {
  blocks: Block[]; found: Key[]; sections: Map<Key, Block[]>; secList: string | null; secLevel: number;
  /** Headings at the level of the sections that are none of the template's: the file is laid out another way. */
  unknown: string[];
};

/** Splits the body at the section headings. What comes before the first heading (the header table) is left out. */
function sections(blocks: Block[]): Reader {
  const found: Key[] = [];
  const unknown: string[] = [];
  const map = new Map<Key, Block[]>();
  let current: Key | null = null;
  let secList: string | null = null;
  let secLevel = 0;
  let byStyle = false;
  for (const b of blocks) {
    const key = b.kind === "line" ? sectionOf(b.text) : null;
    if (b.kind === "line" && key && !map.has(key)) {
      const sameList = secList === null || b.list !== secList || b.ilvl === secLevel;
      const looksLikeHeading = b.heading !== null || b.list !== null || b.bold || /:\s*$/.test(b.text) || b.text === b.text.toUpperCase();
      if (sameList && looksLikeHeading) {
        if (!found.length) {
          secList = b.list;
          secLevel = b.list ? b.ilvl : b.heading ?? 0;
          byStyle = !b.list && b.heading !== null;
        }
        found.push(key);
        map.set(key, []);
        current = key;
        continue;
      }
    }
    // A line numbered in the sections' own list at their level, or styled as their heading, is a section heading too.
    const atSectionLevel = b.kind === "line" && found.length > 0 && !key && b.text.length <= 60 && !b.bullet &&
      (secList !== null ? b.list === secList && b.ilvl === secLevel : byStyle && b.list === null && b.heading === secLevel);
    if (atSectionLevel) {
      const words = b.text.toLowerCase().replace(/^\s*(\d{1,2}(\.\d{1,2})*|[a-z])\s*[.)\-–:]\s*/, "").replace(/[\s:.\-–—]+$/, "").replace(/\s+/g, " ").trim();
      if (LIST_OF_APPENDICES.test(words)) {
        current = null;
        continue;
      }
      unknown.push(b.text.replace(/:\s*$/, ""));
    }
    if (current) map.get(current)!.push(b);
  }
  return { blocks, found, sections: map, secList, secLevel, unknown };
}

/** The level a line holds in the document's own outline: its level in the sections' list, or its heading level. */
function outlineOf(r: Reader) {
  return (l: Line): number | null => {
    if (r.secList && l.list === r.secList) return l.ilvl;
    if (l.list === null && l.heading !== null && !r.secList) return l.heading;
    return null;
  };
}

/** Reads an SOP written in Word into the sections of the template. */
export function sopFromWord(bytes: Uint8Array, fileName: string): Imported {
  const word = openWord(bytes), r = sections(readBody(word.doc, word.styles, word.numbering)), checks = notRead(word.doc);
  if (!r.found.length) {
    throw new AegisError("AEGIS found none of the SOP's section headings (Purpose, Scope, Procedure …) in that Word file. Check that each section starts with its heading on a line of its own.");
  }
  const outline = outlineOf(r);
  const of = (k: Key) => r.sections.get(k) ?? [];
  // Inside a section, numbered lines that are not part of the outline are counted from the section's own start.
  const listDepth = (l: Line) => (l.list !== null && !l.bullet ? l.ilvl : null);
  const below = (l: Line, level: number) => {
    const o = outline(l);
    return o !== null && o > level ? o - level - 1 : listDepth(l);
  };

  const text: SopText = structuredClone(EMPTY_SOP_TEXT);
  text.purpose = written(of("purpose"), "", (l) => below(l, r.secLevel));
  text.scope = written(of("scope"), "", (l) => below(l, r.secLevel));
  // "N/A" under a heading says the section is empty: it is never a row, a reference, an appendix or a form.
  const real = (p: Pair) => !saysNothing(`${p.term} ${p.meaning}`) && !(saysNothing(p.term) && !p.meaning.trim()) && !(!p.term.trim() && saysNothing(p.meaning));
  text.abbreviations = pairs(of("abbreviations")).filter(real);
  text.definitions = pairs(of("definitions")).filter(real);
  text.responsibilities = duties(of("responsibilities"), outline, r.secLevel);

  // The Procedure: a line one level below the section heading (or a Word heading under it) starts a step.
  const steps: { heading: string; blocks: Block[] }[] = [];
  for (const b of of("procedure")) {
    const o = b.kind === "line" ? outline(b) : null;
    const stepHeading = b.kind === "line" && ((o !== null && o === r.secLevel + 1) || (o === null && b.list === null && b.heading !== null && b.heading > r.secLevel));
    if (stepHeading) steps.push({ heading: b.text.replace(/:\s*$/, ""), blocks: [] });
    else {
      if (!steps.length) steps.push({ heading: "", blocks: [] });
      steps[steps.length - 1].blocks.push(b);
    }
  }
  text.procedure = steps.map((s, i): Step => ({ heading: s.heading, text: written(s.blocks, `7.${i + 1}`, (l) => below(l, r.secLevel + 1)) }));

  text.references = of("references").flatMap((b) => (b.kind === "table" ? b.rows.map((row) => row.map((c) => c.join(" ")).filter(Boolean).join(" – ")) : [b.text.replace(/^[-•*]\s*/, "")])).filter((r) => !saysNothing(r));

  // Appendices: "Appendix I …" starts one; the same label again with nothing under it yet only renames it.
  const apps: { no: number; title: string; blocks: Block[] }[] = [];
  for (const b of of("appendices")) {
    const label = b.kind === "line" ? appendixLabel(b.text) : null;
    const last = apps[apps.length - 1];
    if (label && last && last.no === label.no && !last.blocks.length) last.title = label.title || last.title;
    else if (label) apps.push({ no: label.no, title: label.title, blocks: [] });
    else {
      // Text before any "Appendix …" line is a first appendix whose title is still to be typed.
      if (!apps.length) apps.push({ no: 1, title: "", blocks: [] });
      apps[apps.length - 1].blocks.push(b);
    }
  }
  text.appendices = apps
    .map((a): Appendix => ({ title: a.title, text: written(a.blocks, "", listDepth) }))
    .filter((a) => !(saysNothing(a.text) && !a.title.trim()) && !(saysNothing(a.title) && !a.text.trim()));

  const forms = of("forms").flatMap((b) => {
    if (b.kind === "line") return [{ code: "", title: b.text }];
    return b.rows.filter((row, i) => !(i === 0 && (b.headerRow || isHeader(row)))).map((row) => {
      const cells = row.map((c) => c.join(" ").trim());
      const code = cells.find((c) => /^[A-Z]{2,4}\d{2,4}-F\d{1,2}/i.test(c)) ?? "";
      return { code, title: cells.filter((c) => c && c !== code && !/^\d{1,2}$/.test(c)).join(" ") };
    });
  })
    // A title is a name, not a sentence: Word's closing full stop ("SOPs Master List.") never reaches the register.
    .map((f) => ({ ...f, title: f.title.replace(/[\s.;,:]+$/, "") }))
    .filter((f) => f.title && !saysNothing(f.title));

  const found = r.found.map((k) => PAPER_NAMES[k]);
  const notFound = (["purpose", "scope", "abbreviations", "definitions", "responsibilities", "procedure", "references", "appendices"] as Key[]).filter((k) => !r.found.includes(k)).map((k) => PAPER_NAMES[k]);
  return { text: normaliseSopText(text), found, notFound, forms, file: { file: fileName, sha256: sha256(bytes) }, ...(checks.length ? { checks } : {}) };
}

/**
 * DC-23, DC-26: a Word file is in Quality's template when AEGIS finds at least three of its sections by their headings
 * AND every heading at the level of the sections is one of the template's. Then AEGIS reads it itself, word for word.
 * A file laid out another way ("Field of Application", "Method of Work") gives null, and Claude places it: read by
 * AEGIS, each unknown heading would be swallowed by the section before it, the whole procedure inside Definitions.
 */
export function sopInTemplate(bytes: Uint8Array, fileName: string): Imported | null {
  let read: Imported;
  try {
    read = sopFromWord(bytes, fileName);
  } catch (error) {
    if (error instanceof AegisError) return null;
    throw error;
  }
  return read.found.length >= 3 && !sections(readWord(bytes)).unknown.length ? read : null;
}

/**
 * DC-26: the whole Word file as written text (numbered lines, "-" bullets, "|" table rows), for a Word file that is not
 * in Quality's template. Its tables stay tables, so whoever places the text in the template sees their rows and columns.
 */
export function wordAsText(bytes: Uint8Array): string {
  return written(readWord(bytes), "", (l) => (l.list !== null && !l.bullet ? l.ilvl : null));
}

/** A Word file, opened: its text, its styles and its numbering, and what stands at the head and at the foot of its pages. */
export type Word = { doc: El; styles: Map<string, Style>; numbering: ReturnType<typeof readNumbering>; head?: El; foot?: El };
const RELS = "word/_rels/document.xml.rels";
export function openWord(bytes: Uint8Array): Word {
  if (bytes.length > MAX_FILE) throw new AegisError("That Word file is larger than 15 MB. Save it without its pictures and read it again.");
  let entries: ReturnType<typeof zipRead>;
  try {
    entries = zipRead(bytes, { only: (n) => ["word/document.xml", "word/styles.xml", "word/numbering.xml", RELS].includes(n) || /^word\/(header|footer)\d*\.xml$/.test(n), maxBytes: MAX_PART });
  } catch (error) {
    // A cut or crafted file can point past its own end; that is a damaged file, said in plain words.
    if (error instanceof AegisError) throw error;
    throw new AegisError("That Word file is damaged. Open it in Word, save it again as a Word Document (.docx), and read that file.");
  }
  const parts = new Map(entries.map((e) => [e.name, e.data.toString("utf8")]));
  const doc = parts.get("word/document.xml");
  if (!doc) throw new AegisError("That file is not a Word (.docx) file. In Word, choose File, Save As, Word Document (.docx), and read that file.");
  const tree = parseXml(doc), rels = parts.has(RELS) ? kids(kid(parseXml(parts.get(RELS)!), "Relationships"), "Relationship") : [];
  // The head and the foot of its pages: Word names them in the settings of its last part, those of the first page apart.
  const around = (name: string) => {
    const last = kids(find(tree, "w:body"), "w:sectPr").at(-1), of = (type: string) => kids(last, name).find((e) => e.attrs["w:type"] === type)?.attrs["r:id"];
    const id = (on(kid(last, "w:titlePg")) && of("first")) || of("default");
    const xml = id && parts.get(`word/${rels.find((e) => e.attrs.Id === id)?.attrs.Target?.replace(/^\/word\//, "")}`);
    return xml ? parseXml(xml).kids.find(isEl) : undefined;
  };
  return { doc: tree, styles: readStyles(parts.get("word/styles.xml")), numbering: readNumbering(parts.get("word/numbering.xml")), head: around("w:headerReference"), foot: around("w:footerReference") };
}
function readWord(bytes: Uint8Array): Block[] {
  const { doc, styles, numbering } = openWord(bytes);
  return readBody(doc, styles, numbering);
}

/** What AEGIS does not read of a Word file, for whoever checks it. */
export const wordNotRead = (bytes: Uint8Array): string[] => notRead(openWord(bytes).doc);

/** The Word file's name, as kept with the save: no path, at most 200 characters. */
export function wordFileName(name: string): string {
  return (name.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f]/g, "").slice(0, 200) || "Word file";
}
