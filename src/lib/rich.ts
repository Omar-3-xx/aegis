import { Fragment, Schema, type Node } from "prosemirror-model";
import { BULLET, dotUnits, isWriteSpace, LINE_UNITS, NUMBERED, SEPARATOR, TABLE_ROW, tableOf, writingLines } from "./sop-format.ts";
import type { SopText, WrittenKind } from "./sop-text.ts";

/**
 * DC-36: the text of a document as it is written on its own pages: headings, numbered lines, bullets, tables, notes and
 * pictures, inside the sections of the template. The writing page, the paper and the comparison all read this one shape,
 * so what is written is what is printed. Nothing here needs a server: the browser and the server run the same file.
 *
 * AEGIS writes every number (DC-37). Nobody types one, so none is ever wrong; a line that names another step points at the
 * step itself, and prints the number it has now.
 *
 * DC-43: a form is written on the same pages: its head, which AEGIS fills in, then one part of its own, with boxes to tick,
 * spaces and lines to write on, and tables to fill in. Its paper may lie on its side.
 */
export type RichKind = WrittenKind;
/** The text as it is kept: the JSON of the tree below. */
export type Rich = { type: string; attrs?: Record<string, unknown>; content?: Rich[]; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[] };

/** The sections of the SOP template, in the order the paper prints them (QAS001, Appendix II). */
export const SOP_SECTIONS = [
  "Purpose", "Scope", "Abbreviations", "Definitions", "Responsibilities", "Forms", "Procedure", "References", "Appendices", "Change history",
] as const;
export const SOP_KEYS = ["purpose", "scope", "abbreviations", "definitions", "responsibilities", "forms", "procedure", "references", "appendices", "history"] as const;
const SHAPE: Record<RichKind, readonly string[]> = { SOP: SOP_KEYS, Document: ["body", "forms", "history"], Form: ["head", "form"] };
/** The one part of a text that its author divides: its headings are its sections, 01, 02 and on. */
const isOwn = (key: string) => key === "body" || key === "form";
const sopPart = (key: string) => {
  const i = (SOP_KEYS as readonly string[]).indexOf(key);
  return { no: String(i + 1).padStart(2, "0"), name: SOP_SECTIONS[i] as string };
};
/** What an SOP prints in a section that is left empty because it does not need it. */
export const NOTHING: Record<string, string> = {
  abbreviations: "This SOP uses no abbreviations.", definitions: "No terms in this SOP need a definition.", references: "None.", appendices: "None.", forms: "This SOP has no forms.",
};
/** The two columns of the sections that are a table, and how wide each is, in percent of the page. */
export const COLUMNS: Record<string, { heads: [string, string]; cols: [number, number] }> = {
  abbreviations: { heads: ["Abbreviation", "Meaning"], cols: [18.5, 81.5] },
  definitions: { heads: ["Term", "Meaning"], cols: [27, 73] },
  responsibilities: { heads: ["Role", "Responsibilities"], cols: [27, 73] },
};

/** A text with nothing in it, as the parts every page of AEGIS reads. */
export const EMPTY_SOP_TEXT: SopText = {
  purpose: "",
  scope: "",
  definitions: [],
  abbreviations: [],
  responsibilities: [],
  procedure: [],
  references: [],
  appendices: [],
};

/** The mark a picture leaves when it could not come with a paste. It blocks the review until the picture is put back. */
export const LOST = "[A picture was here. Copy it on its own, paste it here, then remove this line.]";

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX"];
export const roman = (n: number) => ROMAN[n - 1] ?? String(n);

// ── The shape ──

const must = (ok: (v: unknown) => boolean) => (v: unknown) => {
  if (!ok(v)) throw new RangeError("a value the text cannot hold");
};
const span = { default: 1, validate: must((v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 200) };
const ID = /^[a-z][a-z0-9]{0,11}$/;
/** Given to a heading or a line only once another line names it. */
const id = { default: null, validate: must((v) => v === null || (typeof v === "string" && ID.test(v))) };
const style = (d: HTMLElement) => d.getAttribute("style") ?? "";
const alignOf = (d: HTMLElement) => {
  const a = /text-align:\s*(center|right)/i.exec(style(d))?.[1] ?? d.getAttribute("align") ?? "";
  return a === "center" || a === "right" ? a : null;
};
const cell = (d: HTMLElement) => {
  const n = (k: string) => Math.max(1, Math.min(200, Number(d.getAttribute(k)) || 1));
  return { colspan: n("colspan"), rowspan: n("rowspan"), colwidth: null };
};
const cellDom = (tag: string) => (n: Node): [string, Record<string, string>, 0] =>
  [tag, { ...(n.attrs.colspan !== 1 ? { colspan: String(n.attrs.colspan) } : {}), ...(n.attrs.rowspan !== 1 ? { rowspan: String(n.attrs.rowspan) } : {}) }, 0];
const CELL = "(paragraph | bullet_list | ordered_list | image)+";
/** The most lines to write on in one place, and how short and how tall a row of a form may stand, in millimetres. */
export const MAX_LINES = 30, ROW_MM = [5, 60] as const;
/** A box to tick and a space to write in, as every page that reads only words says them. */
export const BOX = "☐", BLANK = "______";
const cellAttrs = { colspan: span, rowspan: span, colwidth: { default: null, validate: must((v) => v === null) } };

export const richSchema = new Schema({
  nodes: {
    doc: {
      content: "(section | head | forms | history)+",
      attrs: {
        kind: { default: "SOP", validate: must((v) => v === "SOP" || v === "Document" || v === "Form") },
        // How many rows or pictures are taller than a page, as the writing page measured it: the end of each would be cut.
        tall: { default: 0, validate: must((v) => Number.isInteger(v) && (v as number) >= 0) },
        // A form whose paper lies on its side.
        wide: { default: false, validate: must((v) => typeof v === "boolean") },
      },
    },
    // A section of the template: its number and its name are fixed; what is inside is free.
    section: {
      content: "block+", attrs: { key: { validate: "string" } }, isolating: true, defining: true, selectable: false, draggable: false,
      toDOM: (n) => ["section", { class: "sec", "data-key": n.attrs.key }, 0],
    },
    // The parts AEGIS writes by itself: the head of a form, the forms of an SOP, the change history. The text holds their
    // place only: what they say is read from the record.
    head: { atom: true, selectable: false, draggable: false, toDOM: () => ["section", { class: "sec auto", "data-key": "head" }] },
    forms: { atom: true, selectable: false, draggable: false, toDOM: () => ["section", { class: "sec auto", "data-key": "forms" }] },
    history: { atom: true, selectable: false, draggable: false, toDOM: () => ["section", { class: "sec auto", "data-key": "history" }] },

    paragraph: {
      content: "inline*", group: "block", attrs: { align: { default: null, validate: must((v) => v === null || v === "center" || v === "right") } },
      parseDOM: [{ tag: "p", getAttrs: (d) => ({ align: alignOf(d) }) }],
      toDOM: (n) => ["p", { class: "pp", ...(n.attrs.align ? { style: `text-align:${n.attrs.align}` } : {}) }, 0],
    },
    step: {
      content: "inline*", group: "block", defining: true, marks: "_", attrs: { id },
      parseDOM: ["h1", "h2", "h3", "h4", "h5", "h6"].map((tag) => ({ tag, getAttrs: (d) => ({ id: idOf(d) }) })),
      toDOM: (n) => ["h3", { class: "st", ...(n.attrs.id ? { "data-id": n.attrs.id } : {}) }, 0],
    },
    ordered_list: { content: "list_item+", group: "block", parseDOM: [{ tag: "ol" }], toDOM: () => ["ol", { class: "nl" }, 0] },
    bullet_list: { content: "list_item+", group: "block", parseDOM: [{ tag: "ul" }], toDOM: () => ["ul", { class: "bl" }, 0] },
    list_item: {
      content: "paragraph (paragraph | ordered_list | bullet_list | image | lines)*", defining: true, attrs: { id },
      parseDOM: [{ tag: "li", getAttrs: (d) => ({ id: idOf(d) }) }], toDOM: (n) => ["li", n.attrs.id ? { "data-id": n.attrs.id } : {}, 0],
    },
    note: { content: "paragraph+", group: "block", defining: true, parseDOM: [{ tag: "div.nt" }], toDOM: () => ["div", { class: "nt" }, 0] },
    // A picture is kept once by its fingerprint; the text holds the fingerprint, how wide it stands and its shape.
    image: {
      group: "block", atom: true, draggable: true,
      attrs: {
        sha: { validate: must((v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v)) },
        w: { default: 70, validate: must((v) => typeof v === "number" && v >= 8 && v <= 100) },
        r: { default: 1, validate: must((v) => typeof v === "number" && v > 0.001 && v < 1000) },
        align: { default: "center", validate: must((v) => v === "left" || v === "center" || v === "right") },
      },
      parseDOM: [{
        tag: "img[data-sha]",
        getAttrs: (d) => {
          const sha = d.getAttribute("data-sha") ?? "", align = d.getAttribute("data-align") ?? "center";
          if (!/^[0-9a-f]{64}$/.test(sha)) return false;
          return { sha, w: Math.max(8, Math.min(100, Number(d.getAttribute("data-w")) || 70)), r: Number(d.getAttribute("data-r")) || 1, align: align === "left" || align === "right" ? align : "center" };
        },
      }],
      toDOM: (n) => ["img", { "data-sha": n.attrs.sha, "data-w": String(n.attrs.w), "data-r": String(n.attrs.r), "data-align": n.attrs.align, alt: "" }],
    },
    page_break: { group: "block", atom: true, parseDOM: [{ tag: "hr.pb" }], toDOM: () => ["hr", { class: "pb" }] },
    // What a form leaves for the pen: ruled lines to write on, and a rule between two parts of the paper.
    lines: {
      group: "block", atom: true, attrs: { n: { default: 3, validate: must((v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_LINES) } },
      parseDOM: [{ tag: "div.wls", getAttrs: (d) => ({ n: Math.max(1, Math.min(MAX_LINES, Math.round(Number(d.getAttribute("data-n"))) || 3)) }) }],
      toDOM: (n) => ["div", { class: "wls", "data-n": String(n.attrs.n) }],
    },
    rule: { group: "block", atom: true, parseDOM: [{ tag: "hr.ru" }], toDOM: () => ["hr", { class: "ru" }] },
    // The widths of the columns live on the table, in percent, so a table is always exactly as wide as the page.
    table: {
      content: "table_row+", tableRole: "table", isolating: true, group: "block",
      attrs: {
        cols: { default: null, validate: must((v) => v === null || (Array.isArray(v) && v.length <= 100 && v.every((c) => typeof c === "number" && c > 0 && c <= 100))) },
        // On a form: how tall a row stands at least, in millimetres, for the hand that fills it in; and whether its lines are printed.
        high: { default: null, validate: must((v) => v === null || (typeof v === "number" && v >= ROW_MM[0] && v <= ROW_MM[1])) },
        bare: { default: false, validate: must((v) => typeof v === "boolean") },
      },
      parseDOM: [{
        tag: "table",
        getAttrs: (d) => {
          const c = (d.getAttribute("data-cols") ?? "").split(",").map(Number).filter((n) => n > 0 && n <= 100), high = Number(d.getAttribute("data-high"));
          return { cols: c.length ? c : null, high: high >= ROW_MM[0] && high <= ROW_MM[1] ? high : null, bare: d.hasAttribute("data-bare") };
        },
      }],
      toDOM: (n) => ["table", {
        ...(n.attrs.cols ? { "data-cols": (n.attrs.cols as number[]).map((c) => c.toFixed(2)).join(",") } : {}), ...(n.attrs.high ? { "data-high": String(n.attrs.high) } : {}), ...(n.attrs.bare ? { "data-bare": "" } : {}),
      }, ["tbody", 0]],
    },
    table_row: { content: "(table_cell | table_header)*", tableRole: "row", parseDOM: [{ tag: "tr" }], toDOM: () => ["tr", 0] },
    table_cell: { content: CELL, tableRole: "cell", isolating: true, attrs: cellAttrs, parseDOM: [{ tag: "td", getAttrs: cell }], toDOM: cellDom("td") },
    table_header: { content: CELL, tableRole: "header_cell", isolating: true, attrs: cellAttrs, parseDOM: [{ tag: "th", getAttrs: cell }], toDOM: cellDom("th") },

    text: { group: "inline" },
    hard_break: { inline: true, group: "inline", selectable: false, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
    // The number of another step, a line or an appendix: it points at the thing itself, so it is always the number it has now.
    ref: {
      inline: true, group: "inline", atom: true, selectable: true, attrs: { to: { validate: must((v) => typeof v === "string" && ID.test(v)) } },
      parseDOM: [{ tag: "span.ref[data-to]", getAttrs: (d) => (ID.test(d.getAttribute("data-to") ?? "") ? { to: d.getAttribute("data-to") } : false) }],
      toDOM: (n) => ["span", { class: "ref", "data-to": n.attrs.to }],
    },
    // A box to tick, and a space to write in on the line: as wide as its share of the page, or (0) to the end of its line.
    box: { inline: true, group: "inline", atom: true, selectable: true, leafText: () => BOX, parseDOM: [{ tag: "span.bx" }], toDOM: () => ["span", { class: "bx" }] },
    blank: {
      inline: true, group: "inline", atom: true, selectable: true, leafText: () => BLANK,
      attrs: { w: { default: 0, validate: must((v) => v === 0 || (typeof v === "number" && v >= 5 && v <= 100)) } },
      parseDOM: [{ tag: "span.bk", getAttrs: (d) => { const w = Number(d.getAttribute("data-w")) || 0; return { w: w ? Math.max(5, Math.min(100, w)) : 0 }; } }],
      toDOM: (n) => ["span", { class: "bk", "data-w": String(n.attrs.w) }],
    },
  },
  marks: {
    strong: {
      parseDOM: [{ tag: "strong" }, { tag: "b", getAttrs: (d) => (/font-weight:\s*normal/i.test(style(d)) ? false : null) }, { style: "font-weight", getAttrs: (v) => (/^(bold(er)?|[6-9]\d{2})$/.test(v) ? null : false) }],
      toDOM: () => ["strong", 0],
    },
    em: { parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }], toDOM: () => ["em", 0] },
    underline: { parseDOM: [{ tag: "u" }, { style: "text-decoration", getAttrs: (v) => (/underline/.test(v) ? null : false) }], toDOM: () => ["u", 0] },
    sup: { excludes: "sub", parseDOM: [{ tag: "sup" }], toDOM: () => ["sup", 0] },
    sub: { excludes: "sup", parseDOM: [{ tag: "sub" }], toDOM: () => ["sub", 0] },
  },
});
function idOf(d: HTMLElement): string | null {
  const v = d.getAttribute("data-id") ?? "";
  return ID.test(v) ? v : null;
}
const N = richSchema.nodes;

/** The sections of a text, in order: the template never loses one and never gains one. */
export const shapeOf = (doc: Node) => {
  const out: string[] = [];
  doc.forEach((n) => out.push(n.type === N.section ? String(n.attrs.key) : n.type.name));
  return out.join();
};

export class RichError extends Error {}
/** A text of about four hundred pages. */
const MAX_RICH = 4_000_000;
const MAX_DEPTH = 40;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * A text as plain data. The editor's own objects have no prototype, and a screen is refused an object of that kind. What only
 * a form can have is said only where it is used, so a text written before forms were keeps the fingerprint it was saved with.
 */
export const asRich = (doc: Node): Rich => JSON.parse(JSON.stringify(doc.toJSON(), (k, v) => (((k === "wide" || k === "bare") && v === false) || (k === "high" && v === null) ? undefined : v))) as Rich;

/** Reads a text that came from a browser or from the store. Anything that is not this template's shape is refused whole. */
export function readRich(value: unknown, kind: RichKind): Node {
  const json = JSON.stringify(value ?? null);
  if (json.length > MAX_RICH) throw new RichError("This text is too long for one document. Move a part of it into a document of its own.");
  let doc: Node;
  try {
    doc = richSchema.nodeFromJSON(JSON.parse(json, (_, v) => (typeof v === "string" ? v.replace(CONTROL, "") : v)));
    doc.check();
  } catch {
    throw new RichError("The text could not be read. Load the page again; what you wrote is kept in this browser.");
  }
  let deep = 0;
  doc.descendants((_, pos) => {
    deep = Math.max(deep, doc.resolve(pos).depth);
  });
  if (doc.type !== N.doc || doc.attrs.kind !== kind || shapeOf(doc) !== SHAPE[kind].join() || (doc.attrs.wide && kind !== "Form") || (kind !== "Form" && holdsPen(doc)) || deep > MAX_DEPTH) throw new RichError("The text does not have the sections of its template. Load the page again.");
  return doc;
}

/** The pages of a text, or null for one written in the boxes of before. Read once for each text. */
export function docOf(text: SopText): Node | null {
  if (!text.rich) return null;
  let doc = trees.get(text.rich);
  if (!doc) trees.set(text.rich, (doc = richSchema.nodeFromJSON(text.rich)));
  return doc;
}
const trees = new WeakMap<Rich, Node>();
/** Every picture the text shows, each once, by its fingerprint. */
export function picturesIn(doc: Node): string[] {
  const out = new Set<string>();
  doc.descendants((c) => {
    if (c.type === N.image) out.add(String(c.attrs.sha));
    return !c.isTextblock;
  });
  return [...out];
}

// ── A new text ──

const p = (...inline: Node[]) => N.paragraph.create(null, inline);
const words = (s: string) => (s ? [richSchema.text(s)] : []);
/** The table a section of two columns starts with: its headings and two empty rows. */
export function startTable(key: string): Node {
  const { heads, cols } = COLUMNS[key];
  const row = (type: typeof N.table_cell, texts: string[]) => N.table_row.create(null, texts.map((t) => type.create(null, p(...words(t)))));
  return N.table.create({ cols }, [row(N.table_header, heads), row(N.table_cell, ["", ""]), row(N.table_cell, ["", ""])]);
}

/** The empty template. An SOP opens on the table of who does what; the sections it may not need, and a form, stay one line. */
export function emptyRich(kind: RichKind): Node {
  return build(kind, (key) => (key === "responsibilities" ? [startTable(key), p()] : key === "body" ? [N.step.create(), p()] : [p()]));
}
function build(kind: RichKind, blocks: (key: string) => Node[]): Node {
  return N.doc.create({ kind }, SHAPE[kind].map((key) => (key === "forms" || key === "history" || key === "head" ? N[key].create() : N.section.create({ key }, closed(blocks(key))))));
}
/** A form made of its blocks, as a file gives them (src/lib/form-import.ts). */
export const formOf = (blocks: Node[], wide: boolean): Node => N.doc.create({ kind: "Form", wide }, [N.head.create(), N.section.create({ key: "form" }, closed(blocks))]);
/** Every section ends with a line to write on, so nobody is shut in a table or a picture. */
const OPEN_END = new Set(["paragraph", "step", "ordered_list", "bullet_list"]);
const closed = (blocks: Node[]) => (blocks.length && OPEN_END.has(blocks[blocks.length - 1].type.name) ? blocks : [...blocks, p()]);
export const needsTail = (sec: Node) => sec.type === N.section && !OPEN_END.has(sec.lastChild!.type.name);
/** The empty line AEGIS keeps under a last table, picture or note: a place to click and write that takes no room and is not printed. */
export const hasTail = (sec: Node) => {
  const n = sec.childCount;
  return n > 1 && sec.child(n - 1).type === N.paragraph && !sec.child(n - 1).content.size && !OPEN_END.has(sec.child(n - 2).type.name);
};
/** A section with nothing in it at all: the paper says so in its own words. */
export const isEmpty = (sec: Node) => sec.childCount === 1 && sec.firstChild!.type === N.paragraph && !sec.firstChild!.content.size;

// ── Numbers (DC-37) ──

export type PartOfPaper = { no: string; name: string; pos: number; key: string };
export type Numbers = {
  /** The number of each heading and numbered line, by where it stands: "7.2", "7.2.1", "Appendix II", "03". */
  at: Map<number, string>;
  /** The room each numbered list keeps for its numbers. */
  room: Map<number, string>;
  /** The number of whatever is named by another line, by its id. */
  of: Map<string, string>;
  /** The sections of the paper, for its contents page and the side of each page. */
  parts: PartOfPaper[];
};
/** A line's number as it is printed: "1" gets its dot, "7.2.1" has enough of them. */
export const printed = (n: string) => (/^\d+$/.test(n) ? `${n}.` : n);

/** Every number of the text, written by AEGIS and by nobody else. The page, the paper and the comparison read them here. */
export function numbersOf(doc: Node, hasForms = true): Numbers {
  const out: Numbers = { at: new Map(), room: new Map(), of: new Map(), parts: [] };
  const name = (node: Node, pos: number, n: string, said = n) => {
    out.at.set(pos, n);
    if (node.attrs.id && !out.of.has(node.attrs.id)) out.of.set(node.attrs.id, said);
  };
  const list = (node: Node, pos: number, prefix: string, from: number) => {
    const last = prefix + (from + node.childCount);
    out.room.set(pos, last.length > 7 ? "14mm" : last.length > 5 ? "11mm" : "8mm");
    node.forEach((li, o, i) => {
      const at = pos + 1 + o, n = prefix + (from + i + 1);
      name(li, at, n);
      inside(li, at, `${n}.`);
    });
  };
  // A numbered list inside a numbered line carries that line's number (7.1.2.1); inside a bullet or a cell it starts at 1.
  const inside = (node: Node, pos: number, prefix: string) => node.forEach((c, o) => {
    const at = pos + 1 + o;
    if (c.type === N.ordered_list) list(c, at, prefix, 0);
    else if (!c.isTextblock && !c.isAtom) inside(c, at, "");
  });
  let heads = 0;
  doc.forEach((sec, off) => {
    const key = sec.type === N.section ? String(sec.attrs.key) : sec.type.name;
    const sop = doc.attrs.kind === "SOP";
    if (sop) out.parts.push({ ...sopPart(key), pos: off, key });
    else if (key === "head") out.parts.push({ no: "00", name: "Form", pos: off, key });
    else if (key === "history" || (key === "forms" && hasForms)) out.parts.push({ no: String(++heads).padStart(2, "0"), name: key === "forms" ? "Forms" : "Change history", pos: off, key });
    if (sec.type !== N.section) return;
    let step = 0, line = 0;
    sec.forEach((b, o) => {
      const at = off + 1 + o;
      if (b.type === N.step) {
        step += 1;
        line = 0;
        if (isOwn(key)) {
          const no = String(++heads).padStart(2, "0");
          name(b, at, no, String(heads));
          out.parts.push({ no, name: textOf(b, out).trim() || "Section", pos: at, key });
        } else name(b, at, key === "appendices" ? `Appendix ${roman(step)}` : `${Number(sopPart(key).no)}.${step}`);
      } else if (b.type === N.ordered_list) {
        // The lines of a step go on counting past a table, a picture or a sentence: 7.2.1, 7.2.2 … On a form they count 1, 2,
        // 3 under each heading. Elsewhere a sentence between two lists starts the second one again at 1.
        list(b, at, step && key === "procedure" ? `7.${step}.` : step && key === "body" ? `${step}.` : "", line);
        line += b.childCount;
      } else if (b.type === N.paragraph) {
        if (!(step && (key === "procedure" || isOwn(key))) && b.content.size) line = 0;
      } else if (!b.isTextblock && !b.isAtom) inside(b, at, "");
    });
  });
  return out;
}

/** The words of one line, with the number of each step it names as it is now. */
export function textOf(node: Node, n: Numbers, br = " "): string {
  let out = "";
  node.descendants((c) => {
    if (c.isText) out += c.text;
    else if (c.type === N.hard_break) out += br;
    else if (c.type === N.ref) out += n.of.get(c.attrs.to) ?? "?";
    else if (c.type === N.box || c.type === N.blank) out += c.type.spec.leafText!(c);
    return true;
  });
  return out;
}

/** A space to the end of its line has nothing after it there. One with words after it stands as a short space instead. */
export function endsLine(line: Node, i: number): boolean {
  for (let k = i + 1; k < line.childCount; k += 1) {
    const c = line.child(k);
    if (c.type === N.hard_break) return true;
    if (!c.isText || c.text!.trim()) return false;
  }
  return true;
}

// ── The plain text beside it ──

/** The cells of a table row by row, each merged cell once, where it starts. */
export function gridOf(table: Node): (Node | null)[][] {
  const rows: (Node | null)[][] = [];
  const taken: boolean[][] = [];
  table.forEach((row, _, r) => {
    const line: (Node | null)[] = (rows[r] ??= []);
    let c = 0;
    row.forEach((cell) => {
      while (taken[r]?.[c]) (line[c] ??= null), (c += 1);
      for (let y = 0; y < cell.attrs.rowspan; y++) for (let x = 0; x < cell.attrs.colspan; x++) (taken[r + y] ??= [])[c + x] = true;
      line[c] = cell;
      for (let x = 1; x < cell.attrs.colspan; x++) line[c + x] = null;
      c += cell.attrs.colspan;
    });
    while (taken[r]?.[c]) (line[c] ??= null), (c += 1);
  });
  return rows;
}
const isHeading = (row: Node) => {
  let all = true;
  row.forEach((c) => (all &&= c.type === N.table_header));
  return all;
};
export const pictureMark = (sha: string) => `[Picture ${sha.slice(0, 8)}]`;
export const linesMark = (n: number) => `[Space to write, ${n === 1 ? "1 line" : `${n} lines`}]`;

/** Blocks as the lines the rest of AEGIS reads: "7.2.1. …", "- …", "| … | … |" (src/lib/sop-format.ts). */
function linesOf(blocks: { node: Node; pos: number }[], n: Numbers): string {
  const out: string[] = [];
  let sentence = false;
  const put = (s: string, isSentence = false) => {
    if (!s.trim()) return;
    if (sentence && isSentence) out.push("");
    out.push(s);
    sentence = isSentence;
  };
  const list = (node: Node, pos: number) => node.forEach((li, o) => {
    const at = pos + 1 + o;
    const mark = node.type === N.ordered_list ? printed(n.at.get(at)!).replace(/([^.])$/, "$1.") : "-";
    li.forEach((c, o2, j) => {
      if (j === 0) put(`${mark} ${textOf(c, n).trim() || "…"}`);
      else walk(c, at + 1 + o2, false);
    });
  });
  const walk = (b: Node, pos: number, sentences = true) => {
    if (b.type === N.paragraph) put(textOf(b, n, "\n").trim(), sentences);
    else if (b.type === N.step) put(textOf(b, n).trim(), true);
    else if (b.type === N.ordered_list || b.type === N.bullet_list) list(b, pos);
    else if (b.type === N.image) put(pictureMark(b.attrs.sha));
    else if (b.type === N.lines) put(linesMark(b.attrs.n));
    else if (b.type === N.table) for (const row of gridOf(b)) put(`| ${row.map((c) => (c ? cellText(c, n).replace(/\s*\n\s*/g, " / ").replace(/\|/g, "/") : "")).join(" | ")} |`);
    else if (!b.isAtom) b.forEach((c, o) => walk(c, pos + 1 + o));
  };
  for (const b of blocks) walk(b.node, b.pos);
  return out.join("\n").trim();
}
/** The words of a cell; its lines carry their own marks. A numbered line in a cell counts from 1. */
function cellText(cell: Node, n: Numbers): string {
  const out: string[] = [];
  const walk = (b: Node, mark: string) => b.forEach((c, _, i) => {
    if (c.type === N.paragraph) (textOf(c, n).trim() ? out.push(`${i ? "" : mark}${textOf(c, n).trim()}`) : 0);
    else if (c.type === N.image) out.push(pictureMark(c.attrs.sha));
    else if (c.type === N.ordered_list) c.forEach((li, _o, k) => walk(li, `${k + 1}. `));
    else if (c.type === N.bullet_list) c.forEach((li) => walk(li, "- "));
  });
  walk(cell, "");
  return out.join("\n");
}

/**
 * The same words as the eight parts every other page of AEGIS reads (the search, the checks, the comparison, what Claude
 * is given). AEGIS writes them itself from the text, so the two can never say different things.
 */
export function plainOf(doc: Node, n = numbersOf(doc)): SopText {
  const out: SopText = { purpose: "", scope: "", definitions: [], abbreviations: [], responsibilities: [], procedure: [], references: [], appendices: [] };
  doc.forEach((sec, off) => {
    if (sec.type !== N.section) return;
    const key = String(sec.attrs.key);
    const blocks: { node: Node; pos: number }[] = [];
    sec.forEach((node, o) => blocks.push({ node, pos: off + 1 + o }));
    if (key === "purpose" || key === "scope") out[key] = linesOf(blocks, n);
    else if (key === "abbreviations" || key === "definitions" || key === "responsibilities") {
      const rows = pairsOf(blocks, n);
      if (key === "responsibilities") out[key] = rows.map(([role, duties]) => ({ role, duties }));
      else out[key] = rows.map(([term, meaning]) => ({ term, meaning }));
    } else if (key === "references") out.references = linesOf(blocks, n).split("\n").map((l) => l.replace(BULLET, "").replace(NUMBERED, "").replace(/^\|\s*|\s*\|$/g, "").replace(/\s+\|\s+/g, " – ").trim()).filter(Boolean);
    else {
      // Cut at the headings: each is a step, an appendix or a section of its own.
      const cuts: { heading: string; blocks: typeof blocks }[] = [{ heading: "", blocks: [] }];
      for (const b of blocks) {
        if (b.node.type === N.step) cuts.push({ heading: textOf(b.node, n).trim(), blocks: [] });
        else cuts[cuts.length - 1].blocks.push(b);
      }
      const steps = cuts.map((c) => ({ heading: c.heading, text: linesOf(c.blocks, n) })).filter((c, i) => i > 0 || c.text);
      if (key === "appendices" || key === "form") out.appendices = steps.map((s) => ({ title: s.heading, text: s.text }));
      else out.procedure = steps;
    }
  });
  return out;
}
/** The rows of a section of two columns: the first cell, then the rest. Words outside a table are a row with no first cell. */
function pairsOf(blocks: { node: Node; pos: number }[], n: Numbers): [string, string][] {
  const out: [string, string][] = [];
  for (const b of blocks) {
    if (b.node.type !== N.table) {
      const text = linesOf([b], n);
      if (text) out.push(["", text]);
      continue;
    }
    gridOf(b.node).forEach((row, r) => {
      if (isHeading(b.node.child(r))) return;
      const texts = row.map((c) => (c ? cellText(c, n) : ""));
      const pair: [string, string] = texts.length > 1 ? [texts[0].replace(/\n/g, " "), texts.slice(1).filter(Boolean).join("\n")] : ["", texts[0] ?? ""];
      if (pair[0] || pair[1]) out.push(pair);
    });
  }
  return out;
}

/** The number of a part of a form written on its pages, as its paper prints it; none for one that has no heading, or is no form. */
export const partNo = (t: SopText, i: number): string | undefined =>
  (t.rich?.attrs?.kind === "Form" && t.appendices[i].title ? String(t.appendices.slice(0, i + 1).filter((a) => a.title).length).padStart(2, "0") : undefined);

/** The number of a step of the Procedure, or of a section of a policy or a manual written on its pages, as the paper prints it. */
export function headingNo(t: SopText, i: number): string {
  const n = t.procedure.slice(0, i + 1).filter((s) => s.heading).length;
  return t.rich?.attrs?.kind === "Document" ? String(n) : `7.${n}`;
}

// ── What is not finished (DC-39) ──

export type ToFinish = {
  /** The section it is in, as the paper names it. */
  where: string;
  key: string;
  /** What is missing, to be read after "Still to write:". */
  what: string;
  /** The same thing said on the writing page, beside its place. */
  say: string;
  pos: number;
  /** It keeps the document from going for review; the others are only shown. */
  blocks: boolean;
};
const REQUIRED = new Set(["purpose", "scope", "responsibilities", "procedure", "body", "form"]);
const isBare = (n: Node) => !n.textContent.trim() && !hasInside(n, (c) => c.type === N.image || c.type === N.ref);
function hasInside(n: Node, is: (c: Node) => boolean): boolean {
  let found = false;
  n.descendants((c) => {
    if (is(c)) found = true;
    return !found;
  });
  return found;
}

/** Everything an author would not want printed as it is, in the order of the text. `code` and `forms` are the document's own. */
export function toFinish(doc: Node, own: { code?: string; forms?: string[] } = {}, n = numbersOf(doc)): ToFinish[] {
  const out: ToFinish[] = [];
  doc.forEach((sec, off) => {
    if (sec.type !== N.section) return;
    const key = String(sec.attrs.key), mine: ToFinish[] = [], form = key === "form";
    const name = isOwn(key) ? "" : sopPart(key).name;
    let where = form ? "The form" : key === "body" ? "Start" : `${sopPart(key).no} ${name}`, near = name || (form ? "the form" : "the text");
    const add = (pos: number, what: string, say: string, blocks = true) => mine.push({ where, key, what, say, pos, blocks });
    let written = false, underHead: { pos: number; label: string } | null = null, steps = 0;
    const seen = new Set<string>();
    sec.forEach((b, o) => {
      const at = off + 1 + o;
      if (b.type === N.step) {
        if (underHead) add(underHead.pos, `the words under ${underHead.label}`, `Nothing is written under ${underHead.label}.`, false);
        const label = key === "appendices" ? n.at.get(at)! : `heading ${n.at.get(at)}`;
        steps += 1;
        near = label;
        if (isOwn(key)) where = `${n.at.get(at)} ${textOf(b, n).trim() || "Section"}`;
        if (isBare(b)) add(at + 1, `the words of ${label}`, `${label[0].toUpperCase()}${label.slice(1)} has no words.`);
        underHead = { pos: at + 1, label };
      } else if (b.type !== N.page_break && b.type !== N.rule && !(b.isTextblock && isBare(b))) underHead = null;
      // The empty cells of a form are what it is for.
      if (b.type === N.table && isBare2(b) && !form) add(at + 3, `the words of the table in ${near}`, "This table has no words. Fill it in, or remove it.");
      else if (b.type === N.table && COLUMNS[key]) pairRows(b, at, key, add);
      const walk = (node: Node, pos: number, up: Node | null) => {
        if (node.type === N.table_header && !form) return;
        if (node.type === N.image || node.type === N.lines || (node.isTextblock && !isBare(node))) written = true;
        if (node.type === N.list_item && isBare(node.firstChild!) && node.maybeChild(1)?.type !== N.image) {
          const line = up?.type === N.ordered_list ? `line ${n.at.get(pos)}` : `a bullet in ${near}`;
          add(pos + 2, `the words of ${line}`, up?.type === N.ordered_list ? `Line ${n.at.get(pos)} has no words.` : "A bullet has no words.");
        }
        if (node.type === N.paragraph && node.textContent.includes(LOST.slice(0, 20))) add(pos + 1, `the picture that did not come in ${near}`, "A picture did not come. Its place is marked in bold.");
        if (node.type === N.ref && !n.of.has(node.attrs.to)) add(pos, `the step that ${near} points to`, "The step this line names is no longer in the text.");
        if (node.isText && own.code) for (const m of node.text!.matchAll(new RegExp(`(?<![A-Za-z0-9])${own.code}-F\\d{2}(?!\\d)`, "g"))) {
          if (own.forms && !own.forms.includes(m[0]) && !seen.has(m[0])) {
            seen.add(m[0]);
            add(pos, `the form ${m[0]}`, `${m[0]} is named, but there is no such form.`, false);
          }
        }
        node.forEach((c, o2) => walk(c, pos + 1 + o2, node));
      };
      walk(b, at, sec);
    });
    if (underHead) add((underHead as { pos: number }).pos, `the words under ${(underHead as { label: string }).label}`, `Nothing is written under ${(underHead as { label: string }).label}.`, false);
    if (written || !REQUIRED.has(key)) {
      if (key === "procedure" && !steps) add(off + 1, "a step heading in Procedure", "There is no step heading yet, so its lines are not numbered 7.1.", false);
      out.push(...mine);
    } else out.push({ where: key === "body" ? "The text" : where, key, what: name || (form ? "the form itself" : "its sections"), say: "Nothing is written here yet.", pos: off + 1, blocks: true });
  });
  if (doc.attrs.tall) out.push({ where: "The pages", key: "", what: "one row or picture that is taller than a page", say: "One row or picture is taller than a page, so its end would be cut. Make it smaller, or split it.", pos: 0, blocks: true });
  return out;
}
/** A table with nothing in it but its headings. */
const isBare2 = (table: Node) => {
  let bare = true;
  table.descendants((c) => {
    if (c.type === N.table_header) return false;
    if (c.type === N.image || (c.isTextblock && !isBare(c))) bare = false;
    return bare;
  });
  return bare;
};
/** A term with no meaning, or a role with no duties: half a row is never sent to a reviewer. */
function pairRows(table: Node, at: number, key: string, add: (pos: number, what: string, say: string, blocks?: boolean) => void) {
  const say = key === "responsibilities" ? ["a role", "its duties", "Responsibilities"] : key === "definitions" ? ["a term", "its meaning", "Definitions"] : ["an abbreviation", "its meaning", "Abbreviations"];
  const starts: number[] = [];
  table.forEach((_, o) => starts.push(at + 1 + o));
  gridOf(table).forEach((row, r) => {
    if (row.length < 2 || isHeading(table.child(r)) || row.some((c, i) => !c && i < 2)) return;
    const first = !isBare(row[0]!), rest = row.slice(1).some((c) => c && !isBare(c));
    if (first && rest) return;
    if (first || rest) add(starts[r] + 2, `${say[0]} or ${say[1]} in ${say[2]}`, first ? `“${row[0]!.textContent.trim().slice(0, 60)}” has nothing beside it.` : `A row has no ${say[0].replace(/^an? /, "")}.`);
    else add(starts[r] + 2, `an empty row in ${say[2]}`, "An empty row would be printed. Fill it in, or remove it.", false);
  });
}

// ── A plain text brought onto the pages ──

/** Every heading, line and appendix that another line can name, with its number. */
export function targetsOf(doc: Node, n = numbersOf(doc)): { pos: number; label: string; text: string; id: string | null }[] {
  const out: { pos: number; label: string; text: string; id: string | null }[] = [];
  doc.descendants((node, pos) => {
    if (node.type === N.table || node.isAtom) return false;
    const label = n.at.get(pos);
    // Only a number that is the only one of its kind can be named: 7.2, 7.2.1, Appendix II, a section of a manual.
    if (label && (node.type === N.step || /^\d+\.\d/.test(label))) out.push({ pos, label: node.type === N.step && /^\d+$/.test(label) ? String(Number(label)) : label, text: textOf(node.isTextblock ? node : node.firstChild!, n).trim(), id: node.attrs.id });
    return true;
  });
  return out;
}
/** The words an author writes before the number of a step, and an appendix by its name. */
const NAMES_A_STEP = /(?<![\p{L}\p{N}])((?:steps?|sections?|points?|lines?|items?|paragraphs?|clauses?|see)\s+(?:no\.?\s*)?)(\d{1,2}(?:\.\d{1,2}){1,4})(?![\d]|\.\d)|(?<![\p{L}\p{N}])(Appendix\s+(?:[IVX]{1,5}|\d{1,2}))(?![\p{L}\p{N}])/giu;
/** Another document beside a number: "clause 7.5 of ISO 9001", "QAS012, section 7.2", "section 4.1 of the guideline". Its numbers are never ours. */
const CODED = String.raw`[A-Z]{2,5}[\s-]?\d{2,}[\w:/.-]*`;
const OF_ANOTHER = new RegExp(String.raw`^\s+(?:of|in|from)\s+(?:th(?:e|is|at)\s+)?(?:${CODED}|ISO|ICH|EMA|WHO|EDA|GDP|GMP|GVP|PIC/S|(?:[Ll]aw|[Dd]ecree|[Rr]egulation|[Gg]uideline|[Ss]tandard|[Mm]anual)s?)(?!\p{L})`, "u");
const ANOTHERS = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${CODED}|(?:Law|Decree)\s+(?:[Nn]o\.?\s*)?\d+(?:\s+of\s+\d{4})?)[\s,(]*$`, "u");
/** "steps 7.2.1, 7.2.2 and 7.2.4": the numbers after the first, which carry no unit. */
const AND_MORE = /^(\s*(?:,\s*(?:and\s|or\s)?|(?:and|or|to)\s|[&–-])\s*)(\d{1,2}(?:\.\d{1,2}){1,4})(?!\d|\.\d|\s*[°%]|\s*(?:[mkµ]?[gl]|[mc]m|hours?|days?|minutes?)\b)/i;
/** Every step of this document that a line names by its number, or an appendix, with its place in the line. */
export const stepsNamed = (line: string): { from: number; to: number; said: string }[] => [...line.matchAll(NAMES_A_STEP)].flatMap((m) => {
  const said = m[2] ?? m[3], from = m.index + (m[1]?.length ?? 0), out = [{ from, to: from + said.length, said }];
  for (let more; m[2] && (more = AND_MORE.exec(line.slice(out.at(-1)!.to)));) {
    const next = out.at(-1)!.to + more[1].length;
    out.push({ from: next, to: next + more[2].length, said: more[2] });
  }
  return OF_ANOTHER.test(line.slice(out.at(-1)!.to)) || (!/^s(?:tep|ee)/i.test(m[0]) && ANOTHERS.test(line.slice(0, m.index))) ? [] : out;
});

/** An id nothing in the text has yet. */
export function freshId(used: Set<string>): string {
  let i = used.size + 1;
  while (used.has(`r${i}`)) i += 1;
  used.add(`r${i}`);
  return `r${i}`;
}
export const idsIn = (doc: Node) => {
  const used = new Set<string>();
  doc.descendants((c) => {
    if (c.attrs.id) used.add(c.attrs.id);
    return true;
  });
  return used;
};

/** Where the step stands that a number in a sentence names: "7.2.1", "Appendix II", "appendix 2". */
export function stepNamed(doc: Node, n = numbersOf(doc)): (said: string) => number | undefined {
  const byNumber = new Map(targetsOf(doc, n).map((t) => [t.label.toLowerCase(), t.pos]));
  return (said) => byNumber.get(numberSaid(said));
}
const numberSaid = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/^appendix (\d+)$/, (_, d: string) => `appendix ${roman(Number(d)).toLowerCase()}`);

/**
 * DC-37: "see step 7.2.1" typed as words becomes a reference to that step, when there is one. `typed` gives the number a
 * line wore where it came from, so a text whose numbers move as it comes in still points at the right line. With `whole`
 * every line came with its number, so a number none of them wore names a step of another text and stays as it was written.
 */
export function linkSteps(doc: Node, typed?: Map<string, number>, whole = false): Node {
  const byNumber = stepNamed(doc);
  const find = (s: string) => typed?.get(numberSaid(s)) ?? (whole && /^\d/.test(s) ? undefined : byNumber(s));
  type Hit = { from: number; to: number; target: number };
  const hits = (text: string): Hit[] => stepsNamed(text).flatMap(({ from, to, said }) => {
    const target = find(said);
    return target === undefined ? [] : [{ from, to, target }];
  });
  const named = new Map<number, string>(), used = idsIn(doc);
  doc.descendants((node, pos) => {
    if (node.isText) for (const h of hits(node.text!)) if (h.target !== doc.resolve(pos).before()) named.set(h.target, doc.nodeAt(h.target)!.attrs.id ?? named.get(h.target) ?? freshId(used));
    return true;
  });
  if (!named.size) return doc;
  const again = (node: Node, pos: number): Node => {
    const kids: Node[] = [];
    node.forEach((c, o) => {
      const at = pos + 1 + o;
      if (!c.isText) return void kids.push(again(c, at));
      let done = 0;
      for (const h of hits(c.text!)) {
        const to = named.get(h.target);
        if (!to || h.target === pos) continue; // a line never points at itself
        if (h.from > done) kids.push(c.cut(done, h.from));
        kids.push(N.ref.create({ to }, null, c.marks));
        done = h.to;
      }
      if (done < c.text!.length) kids.push(done ? c.cut(done) : c);
    });
    const out = node.isLeaf ? node : node.copy(Fragment.from(kids));
    return named.has(pos) && "id" in out.attrs ? out.type.create({ ...out.attrs, id: named.get(pos) }, out.content, out.marks) : out;
  };
  return again(doc, -1);
}

/** The signs a form uses for a box to tick. */
const BOXES = "☐□▢❏❐❑❒⬜◻";
const FOR_THE_PEN = new RegExp(String.raw`[.…_·]+|[${BOXES}]|\[ {1,3}\]`, "gu");
/**
 * The words of one line of a form, with what they leave for the pen: a run of dots or underscores is a space to write in, as
 * wide as it was, and one that ends its line goes to the end of it; the sign of a box is a box. The short runs of a date
 * ("../../....") are spaces too. `room` is how many dots fill the place the line stands in.
 */
export function forThePen(line: Node, room = LINE_UNITS): Node {
  const kids: Node[] = [];
  let found = false;
  line.forEach((c, _, i) => {
    if (!c.isText) return void kids.push(c);
    const text = c.text!;
    let done = 0;
    for (const m of text.matchAll(FOR_THE_PEN)) {
      const end = m.index + m[0].length, units = dotUnits(m[0]);
      const date = units > 1 && (/\/\s?$/.test(text.slice(0, m.index)) || /^\s?\//.test(text.slice(end)));
      if (units && units < 5 && !date) continue;
      const last = !text.slice(end).trim() && (i === line.childCount - 1 || line.child(i + 1).type === N.hard_break);
      if (m.index > done) kids.push(c.cut(done, m.index));
      kids.push(units ? N.blank.create({ w: last && units >= room / 4 ? 0 : Math.max(5, Math.min(100, Math.round((units / room) * 100))) }) : N.box.create());
      done = end;
      found = true;
    }
    if (done < text.length) kids.push(done ? c.cut(done) : c);
  });
  return found ? line.copy(Fragment.from(kids)) : line;
}
/** A line of names and empty cells is a choice to tick: each name with one box, however many empty cells followed it. */
export function ticks(row: Node): Node | null {
  const cells: string[] = [];
  let plain = true;
  row.forEach((c) => {
    plain &&= c.childCount === 1 && c.firstChild!.isTextblock && c.attrs.colspan === 1;
    cells.push(c.textContent.trim());
  });
  if (!plain || cells.every(Boolean) || !cells.some(Boolean)) return null;
  const kids: Node[] = [];
  cells.forEach((c, i) => {
    if (c) kids.push(richSchema.text(`${kids.length ? "        " : ""}${c}`));
    else if (!i || cells[i - 1]) kids.push(...(kids.length ? [richSchema.text("  ")] : []), N.box.create());
  });
  return p(...kids);
}
/**
 * The blocks of a form read from plain words (DC-43): a line only of dots is lines to write on, "=====" is a rule, one row of
 * names and empty cells is a choice to tick, and every other line has its spaces and its boxes. `full` is how many dots fill
 * a line of the page the words came from.
 */
export function asForm(blocks: Node[], keepRows = false, full = LINE_UNITS): Node[] {
  const out: Node[] = [], rooms = new Map<Node, number>();
  const again = (b: Node, top: boolean, room: number): Node[] => {
    if (b.type === N.paragraph) {
      const text = b.textContent;
      if (top && isWriteSpace(text)) return [N.lines.create({ n: Math.min(MAX_LINES, writingLines(text, room)) })];
      if (top && SEPARATOR.test(text)) return [N.rule.create()];
      return [forThePen(b, room)];
    }
    if (b.type === N.table && b.childCount === 1 && !keepRows) {
      const line = ticks(b.firstChild!);
      if (line) return [line];
    }
    if (b.isTextblock || b.isLeaf) return [b];
    if (b.type === N.table) for (const [c, share] of sharesOf(b)) rooms.set(c, full * share);
    const kids: Node[] = [];
    b.forEach((c) => kids.push(...join(again(c, b.type === N.list_item && kids.length > 0, rooms.get(c) ?? room), kids)));
    return [b.copy(Fragment.from(kids))];
  };
  // Lines to write on right under one another are one place to write.
  const join = (now: Node[], before: Node[]) => {
    const last = before.at(-1);
    if (now[0]?.type !== N.lines || last?.type !== N.lines) return now;
    before[before.length - 1] = N.lines.create({ n: Math.min(MAX_LINES, last.attrs.n + now[0].attrs.n) });
    return now.slice(1);
  };
  for (const b of blocks) out.push(...join(again(b, true, full), out));
  return out;
}
/** What only a form has: the release before DC-43 cannot open a text that holds one. */
const PEN = new Set<string>([N.box.name, N.blank.name, N.lines.name, N.rule.name]);
const holdsPen = (doc: Node) => {
  let pen = false;
  doc.descendants((c) => void (pen ||= PEN.has(c.type.name)));
  return pen;
};
/** Copied from a form into another document: its boxes and its spaces are the signs of one, and its rows as tall as their words. */
export const outOfForm = (parts: readonly Node[]): Node[] => parts.map((b) => {
  if (b.type === N.box || b.type === N.blank) return richSchema.text(b.type.spec.leafText!(b));
  if (b.type === N.lines) return p(richSchema.text(BLANK));
  if (b.type === N.rule) return p();
  if (b.isLeaf) return b;
  const inside = Fragment.from(outOfForm(b.content.content));
  return b.type === N.table ? N.table.create({ cols: b.attrs.cols }, inside) : b.copy(inside);
});
/** How much of the width of the page each cell of a table takes, from 0 to 1. */
function sharesOf(table: Node): Map<Node, number> {
  const grid = gridOf(table), width = Math.max(...grid.map((r) => r.length)), out = new Map<Node, number>();
  const cols = table.attrs.cols?.length === width ? (table.attrs.cols as number[]) : Array<number>(width).fill(100 / width);
  for (const row of grid) row.forEach((c, i) => c && out.set(c, cols.slice(i, i + c.attrs.colspan).reduce((a, b) => a + b, 0) / 100));
  return out;
}

/**
 * Lines of written text (src/lib/sop-format.ts) as blocks. `typed` collects the number each line was given by hand. On a
 * `form` every line is a line of its own.
 */
function blocksFrom(text: string, typed: { node: Node; label: string }[], form = false): Node[] {
  const all = text.split("\n");
  // The shortest number of the text is its first level: 7.1.1 under a step, 1 elsewhere.
  const least = Math.min(9, ...all.map((l) => NUMBERED.exec(l)?.[1].split(".").length ?? 9));
  const out: Node[] = [];
  type Item = { text: string; label: string; kids: (Node | Open)[] };
  type Open = { type: "ordered_list" | "bullet_list"; items: Item[] };
  const make = (l: Open): Node => N[l.type].create(null, l.items.map((i) => {
    const node = N.list_item.create(null, [p(...words(i.text)), ...i.kids.map((k) => ("items" in k ? make(k) : k))]);
    if (i.label) typed.push({ node, label: i.label });
    return node;
  }));
  let open: Open[] = [], rows: string[] = [], run: string[] = [], blank = true;
  const shut = () => {
    if (open.length) out.push(make(open[0]));
    open = [];
  };
  const flush = () => {
    if (rows.length) {
      const grid = tableOf(rows);
      if (grid.length && grid[0].length) out.push(N.table.create(null, grid.map((r, i) => N.table_row.create(null, r.map((c) => (i || grid.length === 1 ? N.table_cell : N.table_header).create(null, p(...words(c))))))));
      rows = [];
    }
    if (run.length) {
      const node = p(...run.flatMap((l, i) => [...(i ? [N.hard_break.create()] : []), ...words(l.trim())]));
      if (open.length) open[open.length - 1].items.at(-1)!.kids.push(node);
      else out.push(node);
      run = [];
    }
  };
  for (const line of all) {
    if (!line.trim()) {
      flush();
      blank = true;
      continue;
    }
    if (TABLE_ROW.test(line)) {
      if (run.length) flush();
      shut();
      rows.push(line);
    } else if (NUMBERED.test(line) || BULLET.test(line)) {
      flush();
      const number = NUMBERED.exec(line)?.[1] ?? "", type = number ? "ordered_list" : "bullet_list";
      const item: Item = { text: line.replace(number ? NUMBERED : BULLET, "").trim(), label: number, kids: [] };
      if (number) {
        const level = Math.max(1, Math.min(open.filter((l) => l.type === "ordered_list").length + 1, number.split(".").length - least + 1));
        while (open.length && (open.length > level || open[open.length - 1].type === "bullet_list")) open.pop() === open[0] && shut();
        if (!open.length) open = [{ type, items: [] }];
        else if (open.length < level) {
          const next: Open = { type, items: [] };
          open[open.length - 1].items.at(-1)!.kids.push(next);
          open.push(next);
        }
      } else if (!open.length || (blank && open[open.length - 1].type !== "bullet_list")) {
        shut();
        open = [{ type, items: [] }];
      } else if (open[open.length - 1].type !== "bullet_list") {
        // A bullet right under a numbered line belongs to that line.
        const next: Open = { type, items: [] };
        open[open.length - 1].items.at(-1)!.kids.push(next);
        open.push(next);
      }
      open[open.length - 1].items.push(item);
    } else {
      if (rows.length) flush();
      if (blank) shut();
      run.push(line);
      if (form) flush();
    }
    blank = false;
  }
  flush();
  shut();
  return out;
}

/**
 * A text written in the boxes of before, or read from a file, brought onto the pages with every word it has. Its typed
 * numbers go, since AEGIS writes them; a line that names a step by its old number now points at that step. `title` is the
 * document's own: a form of one part named as the form prints its title once, at its head.
 */
export function richFrom(text: SopText, kind: RichKind, title = ""): Node {
  const typed: { node: Node; label: string }[] = [];
  const blocks = (s: string) => blocksFrom(s, typed);
  const head = (s: string) => N.step.create(null, words(s.replace(/\s+/g, " ").trim()));
  const steps = (list: { heading: string; text: string }[]) => list.flatMap((s, i) => [...(s.heading || i || !s.text ? [head(s.heading)] : []), ...blocks(s.text)]);
  const appendices = steps(text.appendices.map((a) => ({ heading: a.title || " ", text: a.text })));
  const pairs = (key: string, rows: [string, string][]) => {
    if (!rows.length) return key === "responsibilities" ? [startTable(key), p()] : [];
    const row = ([a, b]: [string, string]) => N.table_row.create(null, [N.table_cell.create(null, p(...words(a.replace(/\s*\n\s*/g, " ")))), N.table_cell.create(null, cells(blocks(b)))]);
    return [N.table.create({ cols: COLUMNS[key].cols }, [startTable(key).firstChild!, ...rows.map(row)])];
  };
  // A cell holds lines, lists and pictures; a table inside a table stays as its lines of text.
  const cells = (list: Node[]) => {
    const out = list.flatMap((b) => (b.type === N.table ? gridOf(b).map((r) => p(...words(r.map((c) => c?.textContent ?? "").join(" | ")))) : [b]));
    return out.length ? out : [p()];
  };
  const refs = text.references.length ? [N.bullet_list.create(null, text.references.map((r) => N.list_item.create(null, p(...words(r)))))] : [];
  const of: Record<string, () => Node[]> = {
    purpose: () => blocks(text.purpose), scope: () => blocks(text.scope),
    abbreviations: () => pairs("abbreviations", text.abbreviations.map((d) => [d.term, d.meaning])),
    definitions: () => pairs("definitions", text.definitions.map((d) => [d.term, d.meaning])),
    responsibilities: () => pairs("responsibilities", text.responsibilities.map((d) => [d.role, d.duties])),
    procedure: () => steps(text.procedure), references: () => refs, appendices: () => appendices,
    // A policy, a manual or a report: what had a place of its own before is now a heading in its own order.
    body: () => [
      ...(text.purpose ? [head("Introduction"), ...blocks(text.purpose)] : []), ...steps(text.procedure),
      ...(refs.length ? [head("References"), ...refs] : []),
      ...text.appendices.flatMap((a, i) => [head(`Appendix ${roman(i + 1)}: ${a.title}`), ...blocks(a.text)]),
    ],
    form: () => {
      const part = (s: string) => asForm(blocksFrom(s, typed, true));
      const same = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
      const sole = !text.purpose && text.appendices.length === 1 && same(text.appendices[0].title) === same(title);
      return [
        ...(text.purpose ? [head("How to fill it in"), ...part(text.purpose)] : []),
        ...text.appendices.flatMap((a) => [...(sole || !a.title ? [] : [head(a.title)]), ...part(a.text)]),
      ];
    },
  };
  const doc = build(kind, (key) => { const b = of[key](); return b.length ? b : key === "body" ? [N.step.create(), p()] : [p()]; });
  const byNode = new Map(typed.filter((t) => t.label.includes(".")).map((t) => [t.node, t.label]));
  const numbers = new Map<string, number>();
  doc.descendants((node, pos) => {
    const label = byNode.get(node);
    if (label && !numbers.has(label)) numbers.set(label, pos);
    return true;
  });
  return linkSteps(doc, numbers);
}
