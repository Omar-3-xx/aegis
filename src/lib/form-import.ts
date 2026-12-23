import { Fragment, type Mark, type Node } from "prosemirror-model";
import { AegisError } from "./audit.ts";
import { sha256 } from "./files.ts";
import { asForm, asRich, BOX, formOf, richSchema, roman, ROW_MM, ticks } from "./rich.ts";
import { dotUnits, LINE_UNITS } from "./sop-format.ts";
import { find, headingLevel, kid, kids, levelNo, notRead, on, openWord, saidIn, signOf, styleBold, styleNum, styleRtl, val, type El, type Imported, type Word } from "./sop-import.ts";
import { normaliseSopText } from "./sop-text.ts";

/**
 * DC-43: a form written in Word is read onto its pages the way it stands on its paper, so the form in AEGIS is the form
 * people already fill in: the side its paper lies on, its tables with their merged cells, their widths and the height of
 * their rows, its boxes to tick, its dots as spaces to write in. AEGIS prints its own head and foot, so of Word's header and
 * footer only what is there for the pen is brought in, a line for the signatures above all, and the rest is told. Nothing is
 * saved by reading a file (DC-23).
 */
export function formFromWord(bytes: Uint8Array, fileName: string, title: string): Imported {
  const word = openWord(bytes), body = find(word.doc, "w:body"), full = body ? dotsAcross(body) : LINE_UNITS;
  const read = (el: El | undefined) => (el ? asForm(new Reader(word, full).blocks(el, title), true, full) : []);
  const blocks = read(body), head = read(word.head), foot = read(word.foot);
  if (!blocks.some(says) && ![...head, ...foot].some(forPen)) throw new AegisError("That Word file has no text AEGIS can read.");
  const wide = pages(body!, "w:pgSz").some((s) => Number(s.attrs["w:w"]) > Number(s.attrs["w:h"]));
  const text = normaliseSopText({ rich: asRich(formOf([...head.filter(forPen), ...blocks, ...foot.filter(forPen)], wide)) });
  const checks: string[] = [];
  // A picture, or a box drawn as a shape, is no text: its place is said, never passed over in silence.
  const drawn = count(body!, DRAWN);
  if (drawn) checks.push(`The file has ${drawn === 1 ? "a picture or a drawn shape" : `${drawn} pictures or drawn shapes`}. AEGIS reads words and tables only: put back what is missing.`);
  checks.push(...[body!, word.head, word.foot].flatMap((el) => (el ? notRead(el) : [])));
  // Neither is a title that is not the one it has in AEGIS, nor a line at the foot.
  const left = [...head, ...foot].filter((b) => !forPen(b)).map((b) => wordsIn(b).replace(/\s+/g, " ").trim()).filter((s) => s && same(s) !== same(title) && !OWN.test(s));
  if (left.length) checks.push(`AEGIS prints its own head and foot, so this was left out: ${left.map((s) => `“${s}”`).join(", ")}.`);
  return { text, found: ["the form"], notFound: [], forms: [], file: { file: fileName, sha256: sha256(bytes) }, ...(checks.length ? { checks } : {}) };
}
const same = (s: string) => s.replace(/[\s:.]+/g, " ").trim().toLowerCase();
/** A code of a form, and the number of a page: AEGIS prints its own. */
const OWN = /^([A-Z]{2,5}\d{3}([-/ ]*[A-Z]\d{1,2})*)?\s*(page\s*\d*\s*(\/|of)?\s*\d*)?$/i;
const wordsIn = (b: Node) => b.textBetween(0, b.content.size, " ", " ");
const says = (b: Node) => !!wordsIn(b).trim() || forPen(b) || b.type === N.table;
/** Something to tick or to write in. */
function forPen(b: Node): boolean {
  let pen = b.type === N.lines;
  b.descendants((c) => void (pen ||= c.type === N.blank || c.type === N.box || c.type === N.lines));
  return pen;
}

const N = richSchema.nodes, M = richSchema.marks;
/** Parts of a paragraph that are not its words. */
const NOT_WORDS = new Set(["w:pPr", "w:rPr", "w:del", "w:moveFrom", "w:instrText", "w:delText", "w:footnoteReference", "w:endnoteReference", "mc:Fallback", "w:drawing", "w:pict", "w:object"]);
const DRAWN = new Set(["w:drawing", "w:pict", "w:object"]);
/** Around paragraphs and tables, and not a block of its own. */
const AROUND = new Set(["w:sdt", "w:sdtContent", "w:customXml", "w:smartTag", "w:ins", "w:moveTo"]);
/** The signs of an empty box in the picture fonts Word draws them with, and of a ticked one. */
const SYMBOL_BOXES: Record<string, RegExp> = { Wingdings: /^(6F|70|71|72|A8|FE|FD)$/i, "Wingdings 2": /^(A3|2A|30|52|53|54)$/i, Webdings: /^63$/i };
/** What keeps two things apart on one line: tabs, or a run of spaces. */
const APART = /[ \u00a0\u2000-\u200a]*\t[\s\u00a0]*|[ \u00a0\u2000-\u200a]{5,}/u;
const GAP = "        ";
const MM = 1440 / 25.4;
/** A cell to tick is no wider than this, in millimetres. */
const TICK_MM = 14;

/** What Word says of its pages: their size, or their margins. */
const pages = (el: El, name: string): El[] => el.kids.flatMap((k) => (typeof k === "string" || k.name === "w:tbl" ? [] : k.name === name ? [k] : pages(k, name)));
/** Word's usual size, in points, and the largest a run of dots is measured by. */
const DOT_PT = 11, MAX_PT = 72;
/** How many dots fill a line of the page: at that size a dot is close to one millimetre wide. */
function dotsAcross(body: El): number {
  const size = pages(body, "w:pgSz").at(-1)?.attrs ?? {}, margin = pages(body, "w:pgMar").at(-1)?.attrs ?? {};
  const across = (Number(size["w:w"]) - Number(margin["w:left"]) - Number(margin["w:right"])) / MM;
  return across > 60 && across < 400 ? across / 0.97 : LINE_UNITS;
}
const count = (el: El, names: Set<string>): number => el.kids.reduce((n, k) => (typeof k === "string" || k.name === "mc:Fallback" ? n : names.has(k.name) ? n + 1 : n + count(k, names)), 0);
/** A border that is printed. */
const drawnSide = (b: El | undefined, side: string) => {
  const v = val(kid(b, `w:${side}`));
  return v === undefined ? undefined : v !== "nil" && v !== "none";
};
const SIDES = [["top", "insideH"], ["bottom", "insideH"], ["left", "insideV"], ["right", "insideV"]] as const;
/** Word stops at 63 columns; no page holds a hundred. */
const MAX_COLUMNS = 100;
const isDark = (shd: El | undefined) => !!shd && !/^(auto|ffffff)$/i.test(shd.attrs["w:fill"] ?? "auto");
const letters = (n: number) => String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26));
const counted = (n: number, format: string) => {
  const s = /Roman$/.test(format) ? roman(n) : /Letter$/.test(format) ? letters(n) : String(n);
  return /^lower/.test(format) ? s.toLowerCase() : s.toUpperCase();
};

type Par = {
  line: Node;
  list: { type: "ordered_list" | "bullet_list"; level: number; no: string } | null;
  heading: boolean;
  /** It is only the line Word draws under an empty paragraph. */
  rule: boolean;
  /** A new page begins before it. */
  newPage: boolean;
};
type Cell = { el: El; at: number; across: number; down: number; dark: boolean; bordered: boolean };

class Reader {
  private readonly word: Word;
  /** How far each of Word's lists has counted, by level. */
  private readonly counts = new Map<string, number[]>();

  /** How many dots fill a line of its page. */
  private readonly full: number;

  constructor(word: Word, full: number) {
    this.word = word;
    this.full = full;
  }

  // ── The body ──

  blocks(body: El, title: string): Node[] {
    const out: Node[] = [];
    let run: Par[] = [];
    const shut = () => {
      out.push(...this.together(run));
      run = [];
    };
    const walk = (el: El) => {
      for (const k of el.kids) {
        if (typeof k === "string") continue;
        if (k.name === "w:p") {
          const p = this.par(k);
          // The title of the form is printed once, at its head.
          if (!out.length && !run.length && !p.list && title && same(p.line.textContent) === same(title)) continue;
          run.push(...linesOf(p, this.full));
        } else if (k.name === "w:tbl") {
          shut();
          const t = this.table(k);
          if (t) out.push(t);
        } else if (AROUND.has(k.name)) walk(k);
      }
    };
    walk(body);
    shut();
    return out;
  }

  /** Paragraphs one under another: its lists, its columns made with tabs, and its lines. */
  private together(run: Par[]): Node[] {
    const out: Node[] = [];
    const list: Par[] = [];
    let columns: { line: Node; parts: Node[] }[] = [];
    const shut = () => {
      if (list.length) out.push(...listsOf(list.splice(0)));
      // One line is a line; two and more with as many parts were set side by side, and stay so.
      if (columns.length > 1) out.push(sideBySide(columns.map((c) => c.parts)));
      else out.push(...columns.map((c) => joined(c.line, c.parts)));
      columns = [];
    };
    for (const p of run) {
      if (p.newPage) {
        shut();
        out.push(N.page_break.create());
      }
      const parts = partsOf(p.line);
      if (p.rule) {
        shut();
        out.push(N.rule.create());
      } else if (!parts.length) shut();
      else if (p.list) {
        if (columns.length) shut();
        list.push({ ...p, line: joined(p.line, parts) });
      } else if (p.heading) {
        shut();
        out.push(N.step.create(null, joined(p.line, parts).content));
      } else {
        if (list.length || (columns.length && columns[0].parts.length !== parts.length)) shut();
        if (parts.length > 1) columns.push({ line: p.line, parts });
        else out.push(joined(p.line, parts));
      }
    }
    shut();
    return out;
  }

  // ── A paragraph ──

  private par(p: El): Par {
    const pPr = kid(p, "w:pPr"), styleId = val(kid(pPr, "w:pStyle")), { styles, numbering } = this.word;
    const inline: Node[] = [];
    let newPage = on(kid(pPr, "w:pageBreakBefore"));
    let large = 1;
    const put = (s: string, marks: readonly Mark[]) => {
      for (const piece of s.split(/([.…_·]{2,})/)) {
        if (!piece) continue;
        // Dots wear no marks, so a run of them that Word cut in pieces is one space again. Larger ones leave more room.
        if (/^[.…_·]+$/.test(piece) && dotUnits(piece) > 1) inline.push(richSchema.text(large > 1 ? "_".repeat(Math.round(dotUnits(piece) * large)) : piece));
        else inline.push(richSchema.text(piece, marks));
      }
    };
    // Spaces and tabs with a line under them are a space to write in.
    const lined = (marks: readonly Mark[]) => marks.some((m) => m.type === M.underline);
    const walk = (el: El, marks: readonly Mark[]) => {
      for (const k of el.kids) {
        if (typeof k === "string" || NOT_WORDS.has(k.name)) continue;
        if (k.name === "w:r") {
          const points = Math.min(MAX_PT, Number(val(kid(kid(k, "w:rPr"), "w:sz")) ?? 0) / 2);
          large = points > DOT_PT + 1 ? points / DOT_PT : 1;
          walk(k, this.marks(kid(k, "w:rPr"), styleBold(styles, styleId)));
        } else if (k.name === "w:t") {
          const s = saidIn(el, k);
          put(!s.trim() && s.length > 4 && lined(marks) ? "_".repeat(s.length) : s, marks);
        } else if (k.name === "w:tab" || k.name === "w:ptab") put(lined(marks) ? "_".repeat(12) : "\t", marks);
        else if (k.name === "w:br" && k.attrs["w:type"] === "page") newPage ||= !inline.length;
        else if (k.name === "w:br" || k.name === "w:cr") inline.push(N.hard_break.create());
        else if (k.name === "w:noBreakHyphen") put("-", marks);
        else if (k.name === "w:sym") {
          if (SYMBOL_BOXES[k.attrs["w:font"] ?? ""]?.test((k.attrs["w:char"] ?? "").replace(/^F0/i, ""))) inline.push(N.box.create());
          else put(signOf(k), marks);
        } else if (k.name === "w:fldChar") {
          if (find(k, "w:checkBox")) inline.push(N.box.create());
        } else walk(k, marks);
      }
    };
    walk(p, []);

    const own = kid(pPr, "w:numPr"), num = own ? { numId: val(kid(own, "w:numId")) ?? "0", ilvl: levelNo(val(kid(own, "w:ilvl"))) } : styleNum(styles, styleId);
    const id = num && num.numId !== "0" ? numbering.listOf.get(num.numId) ?? `n${num.numId}` : null, levels = id ? numbering.levels.get(id) : undefined;
    const level = num ? levels?.get(num.ilvl) : undefined;
    let list: Par["list"] = null;
    if (id && level && level.format !== "none") {
      const at = this.counts.get(id) ?? [];
      this.counts.set(id, at);
      at.length = num!.ilvl + 1;
      for (let i = 0; i < num!.ilvl; i += 1) at[i] ??= levels!.get(i)?.start ?? 1;
      at[num!.ilvl] = at[num!.ilvl] === undefined ? level.start : at[num!.ilvl] + 1;
      const no = level.text.replace(/%(\d)/g, (_, d: string) => counted(at[Number(d) - 1] ?? 1, levels!.get(Number(d) - 1)?.format ?? "decimal"));
      list = { type: level.format === "bullet" ? "bullet_list" : "ordered_list", level: num!.ilvl, no: level.format === "bullet" ? "" : no };
    }
    // In a paragraph that runs from right to left, "left" is its end.
    const jc = val(kid(pPr, "w:jc")) ?? "", bidi = kid(pPr, "w:bidi"), rtl = bidi ? on(bidi) : styleRtl(styles, styleId);
    const align = jc === "center" ? "center" : (rtl ? !/^(right|end)$/.test(jc) : /^(right|end)$/.test(jc)) ? "right" : null;
    const line = N.paragraph.create({ align }, inline), words = line.textContent.trim();
    return { line, list, heading: !!words && !list && headingLevel(styles, styleId) !== null, rule: !words && !!kid(kid(pPr, "w:pBdr"), "w:bottom"), newPage };
  }

  private marks(rPr: El | undefined, bold: boolean): Mark[] {
    const b = kid(rPr, "w:b"), v = val(kid(rPr, "w:vertAlign")), u = val(kid(rPr, "w:u"));
    return [
      ...((b ? on(b) : bold) ? [M.strong.create()] : []), ...(on(kid(rPr, "w:i")) ? [M.em.create()] : []), ...(u && u !== "none" ? [M.underline.create()] : []),
      ...(v === "superscript" ? [M.sup.create()] : v === "subscript" ? [M.sub.create()] : []),
    ];
  }

  // ── A table ──

  private table(tbl: El): Node | null {
    const pr = kid(tbl, "w:tblPr"), grid = kids(kid(tbl, "w:tblGrid"), "w:gridCol").map((c) => Number(c.attrs["w:w"]) || 0);
    const borders = kid(pr, "w:tblBorders"), style = val(kid(pr, "w:tblStyle")), trs = kids(tbl, "w:tr");
    // Without a word on it, a table of Word has no lines; the lines of a style are those of Word's own Table Grid.
    const every = (side: string) => drawnSide(borders, side) ?? (!!style && !/^(TableNormal|a1)$/i.test(style));
    const rows: Cell[][] = [];
    let width = 0;
    const above = new Map<number, Cell>();
    trs.forEach((tr, r) => {
      const trPr = kid(tr, "w:trPr"), row: Cell[] = [];
      let at = Number(val(kid(trPr, "w:gridBefore")) ?? 0);
      if (at) row.push({ el: EMPTY, at: 0, across: at, down: 1, dark: false, bordered: false });
      const cells = tr.kids.flatMap((k) => (typeof k === "string" ? [] : k.name === "w:tc" ? [k] : AROUND.has(k.name) ? kids(kid(k, "w:sdtContent") ?? k, "w:tc") : []));
      for (const tc of cells) {
        const tcPr = kid(tc, "w:tcPr"), merge = kid(tcPr, "w:vMerge"), own = kid(tcPr, "w:tcBorders"), across = Math.max(1, Number(val(kid(tcPr, "w:gridSpan")) ?? 1) || 1);
        const up = above.get(at);
        if (merge && val(merge) !== "restart" && up) up.down += 1;
        else {
          const edge = [r === 0, r === trs.length - 1, at === 0, at + across >= grid.length];
          const sides = SIDES.map(([side, inside], i) => drawnSide(own, side) ?? every(edge[i] ? side : inside)).filter(Boolean).length;
          const cell = { el: tc, at, across, down: 1, dark: isDark(kid(tcPr, "w:shd")), bordered: sides > 2 };
          row.push(cell);
          if (merge) above.set(at, cell);
          else above.delete(at);
        }
        at += across;
      }
      width = Math.max(width, at);
      rows.push(row);
    });
    if (!width) return null;
    if (width > MAX_COLUMNS) throw new AegisError(`A table in that Word file has more than ${MAX_COLUMNS} columns, which no page holds. Divide it in Word, then read the file again.`);
    // A row that stops before the others is filled with an empty cell, so every row is as wide as the table.
    const taken = rows.map(() => 0);
    rows.forEach((row, r) => row.forEach((c) => { for (let y = 0; y < c.down && r + y < rows.length; y += 1) taken[r + y] += c.across; }));
    rows.forEach((row, r) => { if (taken[r] < width) row.push({ el: EMPTY, at: taken[r], across: width - taken[r], down: 1, dark: false, bordered: false }); });

    // A table that runs from right to left has its first column at the right of the page.
    const back = !!pr && on(kid(pr, "w:bidiVisual"));
    if (back) for (const row of rows) row.reverse();
    const cols = grid.length === width && grid.every((w) => w > 0) ? (back ? [...grid].reverse() : grid) : null, total = cols?.reduce((a, b) => a + b, 0) ?? 1;
    const inside = rows.map((row) => row.map((c) => this.cell(c.el)));

    // One row of names with small cells to tick beside them, the only ones with lines round them, is a choice.
    if (rows.length === 1 && cols && rows[0].some((c, i) => !c.bordered && filled(inside[0][i])) && inside[0].every((c) => c.every((b) => b.isTextblock))) {
      const empty = rows[0].filter((c, i) => c.bordered && !filled(inside[0][i])), small = empty.length > 0 && empty.every((c) => cols[c.at] / MM <= TICK_MM);
      const line = small ? ticks(N.table_row.create(null, inside[0].map((c) => N.table_cell.create(null, c)))) : null;
      if (line) return N.paragraph.create({ align: val(kid(pr, "w:jc")) === "center" ? "center" : null }, line.content);
    }

    const heads = headRows(rows, inside, trs);
    const high = usual(trs.slice(heads).map((tr) => Number(val(kid(kid(tr, "w:trPr"), "w:trHeight")) ?? 0) / MM));
    return N.table.create(
      {
        cols: cols ? cols.map((w) => Math.round((w / total) * 10000) / 100) : null,
        high: high ? Math.max(ROW_MM[0], Math.min(ROW_MM[1], Math.round(high * 10) / 10)) : null,
        bare: !rows.some((row) => row.some((c) => c.bordered)),
      },
      rows.map((row, r) => N.table_row.create(null, row.map((c, i) =>
        (r < heads || (c.dark && filled(inside[r][i])) ? N.table_header : N.table_cell).create({ colspan: c.across, rowspan: Math.min(c.down, rows.length - r) }, plainHeads(inside[r][i], r < heads || c.dark))))),
    );
  }

  /** What stands in a cell: its lines and its lists. A table inside it becomes lines of the cell. */
  private cell(tc: El): Node[] {
    const pars: Par[] = [];
    const walk = (el: El) => {
      for (const k of el.kids) {
        if (typeof k === "string") continue;
        if (k.name === "w:p") pars.push(this.par(k));
        else if (k.name === "w:tbl") {
          for (const tr of kids(k, "w:tr")) {
            const words = kids(tr, "w:tc").map((c) => this.cell(c).map((b) => b.textBetween(0, b.content.size, " ", (n) => (n.type === N.box ? BOX : " "))).join(" ").trim()).filter(Boolean);
            if (words.length) pars.push({ line: N.paragraph.create(null, richSchema.text(words.join(" · "))), list: null, heading: false, rule: false, newPage: false });
          }
        } else if (AROUND.has(k.name)) walk(k);
      }
    };
    walk(tc);
    // Lines numbered by Word through a column ("1", "2", "3" beside empty cells) keep the numbers they wear there; a list that
    // begins in this cell is a list of it.
    const own = pars.filter((p) => p.list?.no && p.line.textContent.trim()).length > 1 && /^\W*1\W*$/.test(pars.find((p) => p.list?.no)!.list!.no);
    const out: Node[] = [], list: Par[] = [];
    const shut = () => void (list.length && out.push(...listsOf(list.splice(0))));
    for (const p of pars) {
      const parts = partsOf(p.line);
      if (p.list && parts.length && (own || !p.list.no)) list.push({ ...p, line: joined(p.line, parts) });
      else if (p.list?.no) {
        shut();
        out.push(N.paragraph.create(p.line.attrs, [richSchema.text(parts.length ? `${p.list.no} ` : p.list.no.replace(/\.$/, "")), ...joined(p.line, parts).content.content]));
      } else if (parts.length) {
        shut();
        out.push(joined(p.line, parts));
      }
    }
    shut();
    return out.length ? out : [N.paragraph.create()];
  }
}
const EMPTY: El = { name: "w:tc", attrs: {}, kids: [] };
const filled = (blocks: Node[]) => blocks.some((b) => !!b.textContent.trim());
/** The words of a heading are bold by their place; their own bold says nothing more. */
const plainHeads = (blocks: Node[], head: boolean): Node[] =>
  (head ? blocks.map((b) => (b.isTextblock ? b.copy(Fragment.from(b.content.content.map((c) => (c.isText ? c.mark(M.strong.removeFromSet(c.marks)) : c)))) : b)) : blocks);

/** The rows at the top that name the columns: those Word repeats on every page, or those that are all shaded or all bold. */
function headRows(rows: Cell[][], inside: Node[][][], trs: El[]): number {
  const said = trs.findIndex((tr) => !on(kid(kid(tr, "w:trPr"), "w:tblHeader")));
  const bold = (blocks: Node[]) => {
    let all = true;
    for (const b of blocks) b.descendants((c) => { if (c.isText && c.text!.trim() && !M.strong.isInSet(c.marks)) all = false; });
    return all;
  };
  let n = said > 0 ? said : 0;
  if (!n) while (n < rows.length - 1 && rows[n].length > 1 && rows[n].every((c, i) => filled(inside[n][i]) && (c.dark || bold(inside[n][i])))) n += 1;
  // A heading that reaches down into the rows under it holds none of them back.
  return rows.length > 1 && rows.slice(0, n).every((row, r) => row.every((c) => r + c.down <= n)) ? Math.min(n, rows.length - 1) : 0;
}
/** The height most rows have, in millimetres, the lower of two as common; none when most have none. */
function usual(heights: number[]): number {
  const seen = new Map<number, number>();
  for (const h of heights) seen.set(h, (seen.get(h) ?? 0) + 1);
  return [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

// ── Lines ──

/** A space to write in, and the name of the one after it on the same line. */
const NEXT_NAME = /(?<![.…_·])[.…_·]{2,}[\s\u00a0]*(?=[^\s.…_·][^.…_·:]{0,40}:)/gu;
/**
 * Names with a space after each, typed one after another in one paragraph, as Word sets them: a new line begins before the
 * name that has no room on the line. A letter takes the room of about two dots.
 */
function linesOf(p: Par, full: number): Par[] {
  if (p.list) return [p];
  const text = p.line.textBetween(0, p.line.content.size, "", " "), names = [...text.matchAll(NEXT_NAME)].map((m) => m.index + m[0].length);
  const room = (s: string) => [...s.matchAll(/[.…_·]+|\s+|[^\s.…_·]+/gu)].reduce((n, [x]) => n + (/^[.…_·]/.test(x) ? dotUnits(x) : /^\s/.test(x) ? x.length : x.length * 1.9), 0);
  const cuts: number[] = [];
  let from = 0;
  names.forEach((at, i) => {
    const next = text.slice(at, names[i + 1]);
    if (room(text.slice(from, at)) + room(next) * 0.75 > full) cuts.push((from = at));
  });
  return cuts.length ? [0, ...cuts].map((at, i) => ({ ...p, newPage: p.newPage && !i, line: p.line.cut(at, cuts[i] ?? p.line.content.size) })) : [p];
}

/** The parts of a line that tabs or long spaces keep apart. A space to write in stays with the words before it. */
function partsOf(line: Node): Node[] {
  const parts: Node[][] = [[]];
  line.forEach((c) => {
    if (!c.isText) return void parts.at(-1)!.push(c);
    c.text!.split(APART).forEach((s, i) => {
      if (i) parts.push([]);
      if (s) parts.at(-1)!.push(richSchema.text(s.replace(/[\s\u00a0]+/gu, " "), c.marks));
    });
  });
  const out: Node[] = [];
  for (const p of parts) {
    const node = trimmed(line.type.create(line.attrs, p)), words = node.textContent;
    if (!words.trim()) continue;
    const last = out.at(-1);
    if (last && /^[\s.…_·/]+$/.test(words) && !/[.…_·]\s*$/.test(last.textContent)) out[out.length - 1] = last.copy(last.content.addToEnd(richSchema.text(" ")).append(node.content));
    else out.push(node);
  }
  return out;
}
/** Without the spaces and the line ends at its two ends. */
function trimmed(line: Node): Node {
  const kids: Node[] = line.content.content.slice();
  const ends = (n: Node | undefined) => !!n && (n.type === N.hard_break || (n.isText && !n.text!.trim()));
  while (ends(kids[0])) kids.shift();
  while (ends(kids.at(-1))) kids.pop();
  if (kids[0]?.isText) kids[0] = richSchema.text(kids[0].text!.trimStart(), kids[0].marks);
  if (kids.at(-1)?.isText) kids[kids.length - 1] = richSchema.text(kids.at(-1)!.text!.trimEnd(), kids.at(-1)!.marks);
  return line.type.create(line.attrs, kids);
}
const joined = (line: Node, parts: Node[]): Node => line.type.create(line.attrs, parts.flatMap((p, i) => [...(i ? [richSchema.text(GAP)] : []), ...p.content.content]));
/** Lines set side by side with tabs, as Word has them for two signatures: a table whose lines are not printed. */
function sideBySide(rows: Node[][]): Node {
  const width = rows[0].length;
  return N.table.create({ cols: Array<number>(width).fill(Math.round(10000 / width) / 100), bare: true }, rows.map((r) => N.table_row.create(null, r.map((c) => N.table_cell.create(null, N.paragraph.create(null, c.content))))));
}
/** Paragraphs of Word's lists as lists inside lists, by their level. */
function listsOf(items: Par[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < items.length;) {
    const { type, level } = items[i].list!, lines: Node[] = [];
    while (i < items.length && items[i].list!.level === level && items[i].list!.type === type) {
      let j = i + 1;
      while (j < items.length && items[j].list!.level > level) j += 1;
      lines.push(N.list_item.create(null, [items[i].line, ...listsOf(items.slice(i + 1, j))]));
      i = j;
    }
    out.push(N[type].create(null, lines));
  }
  return out;
}
