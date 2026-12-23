import { lift, setBlockType, toggleMark, wrapIn } from "prosemirror-commands";
import { closeHistory, isHistoryTransaction } from "prosemirror-history";
import { InputRule, wrappingInputRule } from "prosemirror-inputrules";
import { Fragment, Slice, type Node, type NodeType, type ResolvedPos } from "prosemirror-model";
import { liftListItem, sinkListItem, wrapInList } from "prosemirror-schema-list";
import { AllSelection, NodeSelection, Plugin, PluginKey, Selection, TextSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import { addRowAfter, goToNextCell, isInTable, TableMap } from "prosemirror-tables";
import { Decoration, DecorationSet } from "prosemirror-view";
import {
  asForm, COLUMNS, endsLine, forThePen, freshId, hasTail, idsIn, isEmpty, MAX_LINES, needsTail, NOTHING, numbersOf, outOfForm, printed, richSchema, shapeOf, startTable, stepNamed, stepsNamed, targetsOf, type Numbers,
  type PartOfPaper,
} from "@/lib/rich";

/**
 * DC-36 and DC-37: what an author can do to a text, and the numbers AEGIS writes beside it. Nothing here touches the page
 * itself (that is editor.ts), so every rule is tried without a browser.
 */
export const N = richSchema.nodes, M = richSchema.marks;
/** Whatever holds a text and takes a change to it: the editor on the page. */
export type Hand = { readonly state: EditorState; dispatch(tr: Transaction): void };

// ── Numbers: AEGIS writes them, nobody types them ──

export type Numbered = { n: Numbers; set: DecorationSet };
export const NUMBERS = new PluginKey<Numbered>("numbers");
export const numbersIn = (s: EditorState): Numbers => NUMBERS.getState(s)!.n;

/** What an empty section says until something is written in it. A sentence in NOTHING is what the paper prints there. */
const HINT: Record<string, string> = {
  purpose: "Why this SOP exists.",
  scope: "What and who it applies to, and what it does not cover.",
  responsibilities: "Who does what. The button beside the heading brings the table back.",
  procedure: "Write the steps. “Heading” makes this line 7.1, and “Numbers” writes 7.1.1, 7.1.2 under it.",
  form: "Write the form as people will fill it in: “Box” to tick, “Space” to write in, “Lines” and “Table”.",
};
const HEADING_HINT: Record<string, string> = { appendices: "Title of the appendix", body: "Heading of the section", form: "Heading of this part" };

function decorate(doc: Node, n: Numbers): DecorationSet {
  const out: Decoration[] = [];
  const part = new Map(n.parts.map((p) => [p.pos, p]));
  for (const [pos, wide] of n.room) out.push(Decoration.node(pos, pos + doc.nodeAt(pos)!.nodeSize, { style: `--nw:${wide}` }));
  doc.forEach((sec, off) => {
    const key = sec.type === N.section ? String(sec.attrs.key) : sec.type.name;
    out.push(Decoration.node(off, off + sec.nodeSize, {}, { part: part.get(off) ?? null }));
    if (sec.type !== N.section) return;
    if (hasTail(sec)) out.push(Decoration.node(off + sec.nodeSize - 1 - sec.lastChild!.nodeSize, off + sec.nodeSize - 1, { class: "tail" }));
    if (isEmpty(sec) && (HINT[key] || NOTHING[key])) out.push(Decoration.node(off + 1, off + 1 + sec.firstChild!.nodeSize, { class: NOTHING[key] ? "ph said" : "ph", "data-ph": NOTHING[key] ?? HINT[key] }));
    sec.descendants((c, o, up, i) => {
      const pos = off + 1 + o, label = n.at.get(pos);
      if (c.type === N.step) {
        const p = part.get(pos), bare = !c.content.size;
        out.push(Decoration.node(pos, pos + c.nodeSize, {
          "data-n": label!, ...(p ? { "data-sec": p.no, "data-name": p.name } : {}), ...(bare ? { class: "ph", "data-ph": HEADING_HINT[key] ?? "Heading of the step" } : {}),
        }));
      } else if (label) out.push(Decoration.node(pos, pos + c.nodeSize, { "data-n": printed(label) }));
      else if (c.type === N.ref) out.push(Decoration.node(pos, pos + 1, {}, { says: n.of.get(c.attrs.to) ?? "" }));
      else if (c.type === N.blank) out.push(Decoration.node(pos, pos + 1, c.attrs.w ? { style: `width:${c.attrs.w}%` } : { class: endsLine(up!, i) ? "end" : "mid" }));
      else if (c.type === N.table && COLUMNS[key]) {
        // Abbreviations, Definitions and Responsibilities: the first column wears the look the paper gives it.
        const map = TableMap.get(c);
        for (const cell of new Set(map.cellsInRect({ left: 0, right: 1, top: 0, bottom: map.height }))) {
          const node = c.nodeAt(cell)!;
          if (node.type === N.table_cell) out.push(Decoration.node(pos + 1 + cell, pos + 1 + cell + node.nodeSize, { class: "c0" }));
        }
      }
      return true;
    });
  });
  return DecorationSet.create(doc, out);
}
/** `hasForms` says whether the document has forms: a policy or a manual without any prints no section for them. */
export const numbering = (hasForms: () => boolean) => {
  const read = (doc: Node): Numbered => {
    const n = numbersOf(doc, hasForms());
    return { n, set: decorate(doc, n) };
  };
  return new Plugin<Numbered>({
    key: NUMBERS,
    state: { init: (_, s) => read(s.doc), apply: (tr, was) => (tr.docChanged || tr.getMeta(NUMBERS) ? read(tr.doc) : was) },
    props: { decorations: (s) => NUMBERS.getState(s)!.set },
  });
};
export const isForm = (s: EditorState) => s.doc.attrs.kind === "Form";
export const partOf = (decorations: readonly Decoration[]): PartOfPaper | null => decorations.find((d) => "part" in d.spec)?.spec.part ?? null;

// ── The template is fixed; what is inside a section is free ──

export function guard({ mayWrite, say }: { mayWrite: () => boolean; say: (text: string) => void }): Plugin {
  return new Plugin({
    filterTransaction(tr, state) {
      if (!tr.docChanged) return true;
      if (!mayWrite()) {
        say("This text is open for reading here.");
        return false;
      }
      if (shapeOf(tr.doc) === shapeOf(state.doc)) return true;
      say("The sections are fixed by the template. Select inside one section at a time.");
      return false;
    },
    appendTransaction(trs, before, state) {
      if (!trs.some((t) => t.docChanged)) return null;
      const tr = state.tr;
      oneOfEach(trs, before.doc, state.doc, tr);
      state.doc.descendants((n, pos) => {
        if (n.type !== N.table) return !n.isTextblock;
        if (n.attrs.cols && n.attrs.cols.length !== TableMap.get(n).width) tr.setNodeAttribute(pos, "cols", null);
        return true;
      });
      // Every section ends with a line to write on, so nobody is shut in a table or a picture.
      const ends: number[] = [];
      state.doc.forEach((sec, off) => { if (needsTail(sec)) ends.push(off + sec.nodeSize - 1); });
      for (const p of ends.reverse()) tr.insert(p, N.paragraph.create());
      return tr.docChanged ? tr : null;
    },
  });
}
/**
 * DC-37: a heading or a line that others name keeps its name when it is copied, cut in two or moved: the words that had it
 * go on having it, and a copy gets none, so no line ever points at the wrong step.
 */
function oneOfEach(trs: readonly Transaction[], before: Node, doc: Node, tr: Transaction) {
  const places = (d: Node) => {
    const out = new Map<string, number[]>();
    d.descendants((n, pos) => {
      if (n.attrs.id) out.set(n.attrs.id, [...(out.get(n.attrs.id) ?? []), pos]);
      return !n.isTextblock;
    });
    return out;
  };
  const now = places(doc);
  if (![...now.values()].some((l) => l.length > 1)) return;
  const was = places(before);
  for (const [id, list] of now) {
    if (list.length < 2) continue;
    const old = was.get(id)?.[0], mapped = old === undefined ? undefined : trs.reduce((p, t) => t.mapping.map(p), old);
    const said = (p: number) => !!(doc.nodeAt(p)!.isTextblock ? doc.nodeAt(p)! : doc.nodeAt(p)!.firstChild!).content.size;
    const own = mapped !== undefined && list.includes(mapped) ? mapped : list[0], keep = said(own) ? own : (list.find(said) ?? own);
    for (const p of list) if (p !== keep) tr.setNodeAttribute(p, "id", null);
  }
}

// ── Where the cursor is ──

export type InSection = { depth: number; node: Node; start: number; end: number; key: string };
export function sectionAt($p: ResolvedPos): InSection | null {
  for (let d = $p.depth; d > 0; d--) if ($p.node(d).type === N.section) return { depth: d, node: $p.node(d), start: $p.start(d), end: $p.end(d), key: String($p.node(d).attrs.key) };
  return null;
}
const depthOf = ($f: ResolvedPos, ...types: NodeType[]) => {
  for (let d = $f.depth; d > 0; d--) if (types.includes($f.node(d).type)) return d;
  return 0;
};
export const inNode = (s: EditorState, type: NodeType) => depthOf(s.selection.$from, type) > 0;
const cellDepth = ($f: ResolvedPos) => depthOf($f, N.table_cell, N.table_header);
export function listAt(s: EditorState): { node: Node; pos: number } | null {
  const $f = s.selection.$from;
  for (let d = $f.depth; d > cellDepth($f); d--) if ($f.node(d).type === N.ordered_list || $f.node(d).type === N.bullet_list) return { node: $f.node(d), pos: $f.before(d) };
  return null;
}

/** Clearing or typing over a selection that runs across sections empties the part inside each one. */
export const clearAcross: Command = (state, dispatch) => {
  const { from, to } = state.selection;
  const parts: [number, number, boolean][] = [];
  state.doc.forEach((sec, off) => {
    if (sec.type !== N.section) return;
    const a = Math.max(from, off + 1), b = Math.min(to, off + sec.nodeSize - 1);
    if (a < b) parts.push([a, b, a === off + 1 && b === off + sec.nodeSize - 1]);
  });
  if (parts.length < 2 && !(state.selection instanceof AllSelection)) return false;
  if (dispatch) {
    const tr = state.tr;
    for (const [a, b, all] of parts.reverse()) all ? tr.replaceWith(a, b, N.paragraph.create()) : tr.deleteRange(a, b);
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(from + 1, tr.doc.content.size)), 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};
/** Ctrl+A takes the section first, and the whole text when it is pressed again. */
export const selectSection: Command = (state, dispatch) => {
  const s = sectionAt(state.selection.$from);
  if (!s || (state.selection.from <= s.start + 1 && state.selection.to >= s.end - 1)) return false;
  dispatch?.(state.tr.setSelection(TextSelection.between(state.doc.resolve(s.start), state.doc.resolve(s.end))));
  return true;
};

// ── What comes late: a paste is read, and a picture kept, while its author may go on writing ──

/** A place in the text that something is on its way to. */
export type Place = { from: number; to: number };
const between = (state: EditorState, p: Place) => state.tr.setSelection(TextSelection.between(state.doc.resolve(p.from), state.doc.resolve(p.to)));
/**
 * The places move with the words around them. Words typed since never become part of a place, so nothing that comes late
 * takes them away: what was selected and then written over is a place no wider than its beginning.
 */
export function followWords(places: Iterable<Place>, transactions: readonly Transaction[]): void {
  for (const t of transactions) for (const map of t.mapping.maps) for (const p of places) {
    let touched = p.from === p.to;
    map.forEach((from, to) => { touched ||= from < p.to && to > p.from; });
    if (touched) p.from = p.to = map.map(p.from, -1);
    else {
      p.from = map.map(p.from, 1);
      p.to = map.map(p.to, -1);
    }
  }
}
/** Puts it at the place it was meant for. Whoever has gone on writing somewhere else is left there, on their own line. */
export function putAt(h: Hand, at: Place, places: Set<Place>, put: () => void): void {
  const { from, to } = h.state.selection, here = { from, to };
  if (from === at.from && to === at.to) return put();
  h.dispatch(between(h.state, at));
  places.add(here);
  try {
    put();
  } finally {
    places.delete(here);
    h.dispatch(between(h.state, here).scrollIntoView());
  }
}

// ── Headings, lists and notes. A tool that cannot be used here says why. ──

export const run = (h: Hand, cmd: Command) => cmd(h.state, (tr) => h.dispatch(tr));
function outOfLists(h: Hand) {
  for (let i = 0; i < 6 && listAt(h.state); i++) if (!run(h, liftListItem(N.list_item))) break;
}
export function toggleList(h: Hand, type: NodeType): string | void {
  const at = listAt(h.state);
  if (at?.node.type === type) return outOfLists(h);
  if (at) return h.dispatch(h.state.tr.setNodeMarkup(at.pos, type));
  if (inNode(h.state, N.step)) run(h, setBlockType(N.paragraph));
  if (!run(h, wrapInList(type))) return "Select lines of text to make them a list.";
}
export function toggleStep(h: Hand): string | void {
  if (isInTable(h.state)) return "A heading stands on its own line, outside a table.";
  if (inNode(h.state, N.step)) return void run(h, setBlockType(N.paragraph));
  outOfLists(h);
  if (inNode(h.state, N.note)) run(h, lift);
  run(h, setBlockType(N.step));
}
export function toggleNote(h: Hand): string | void {
  if (inNode(h.state, N.note)) return void run(h, lift);
  if (isInTable(h.state)) return "A note stands on its own, outside a table.";
  outOfLists(h);
  if (inNode(h.state, N.step)) run(h, setBlockType(N.paragraph));
  run(h, wrapIn(N.note));
}
export const indent: Command = (state, dispatch) => {
  if (!listAt(state)) return false;
  const $f = state.selection.$from;
  let deep = 0;
  for (let d = $f.depth; d > 0; d--) if ($f.node(d).type === N.list_item) deep += 1;
  if (deep < 4) sinkListItem(N.list_item)(state, dispatch);
  return true;
};
export const outdent: Command = (state, dispatch) => (listAt(state) ? (liftListItem(N.list_item)(state, dispatch), true) : false);
/** At the start of a list line or a heading, Backspace takes its number away first, as in Word. */
export const dropNumber: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor || $cursor.parentOffset) return false;
  if ($cursor.parent.type === N.step) return setBlockType(N.paragraph)(state, dispatch);
  return !!listAt(state) && !$cursor.index($cursor.depth - 1) && liftListItem(N.list_item)(state, dispatch);
};
/** Enter at the end of a heading goes to the empty line that waits under it, rather than leaving that line behind. */
export const underHeading: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if ($cursor?.parent.type !== N.step || $cursor.parentOffset < $cursor.parent.content.size) return false;
  const under = state.doc.resolve($cursor.after()).nodeAfter;
  if (under?.type !== N.paragraph || under.content.size) return false;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $cursor.after() + 1)).scrollIntoView());
  return true;
};
export const lineEnd: Command = (state, dispatch) => {
  if (!state.selection.$from.parent.inlineContent) return false;
  dispatch?.(state.tr.replaceSelectionWith(N.hard_break.create()).scrollIntoView());
  return true;
};
export function align(h: Hand, to: "center" | "right" | null): void {
  const { state } = h, { tr } = state, sel = state.selection;
  if (sel instanceof NodeSelection && sel.node.type === N.image) tr.setNodeMarkup(sel.from, null, { ...sel.node.attrs, align: to ?? "left" }).setSelection(NodeSelection.create(tr.doc, sel.from));
  else for (const r of sel.ranges) state.doc.nodesBetween(r.$from.pos, r.$to.pos, (n, pos) => { if (n.type === N.paragraph) tr.setNodeMarkup(pos, null, { ...n.attrs, align: to }); });
  if (tr.docChanged) h.dispatch(tr);
}
export const alignedTo = (s: EditorState): string | null => {
  if (s.selection instanceof NodeSelection && s.selection.node.type === N.image) return s.selection.node.attrs.align;
  const p = s.selection.$from.parent;
  return p.type === N.paragraph ? (p.attrs.align ?? "left") : null;
};
export const marked = (s: EditorState, mark: (typeof M)[string]) => {
  const { from, to, empty, $from } = s.selection;
  return empty ? !!mark.isInSet(s.storedMarks ?? $from.marks()) : s.doc.rangeHasMark(from, to, mark);
};
export const bold = toggleMark(M.strong), italic = toggleMark(M.em), underline = toggleMark(M.underline), sup = toggleMark(M.sup), sub = toggleMark(M.sub);

const isHeadRow = (row: Node) => {
  let all = row.childCount > 0;
  row.forEach((c) => (all &&= c.type === N.table_header));
  return all;
};
/** How many rows of headings a table begins with: they are printed again at the head of each page it goes on to. */
export const headRows = (table: Node): number => {
  let n = 0;
  while (n < table.childCount && isHeadRow(table.child(n))) n += 1;
  return n;
};

// ── Moving a step, a line or a row (DC-37): every number follows it ──

/**
 * Moves what the cursor is in one place up or down: the row of a table, a line of a list with the lines under it, or a step
 * with everything written under its heading.
 */
export function moveBy(h: Hand, by: 1 | -1): string | void {
  linkLine(h);
  const { state } = h, $f = state.selection.$from, away = state.selection.from;
  const swap = (from: number, mid: number, to: number) => {
    // The two pieces change places; the cursor goes with the one that moved.
    const a = state.doc.slice(from, mid).content, b = state.doc.slice(mid, to).content;
    const tr = state.tr.replaceWith(from, to, b.append(a)), at = by > 0 ? away + (to - mid) : away - (mid - from);
    const lands = tr.doc.resolve(Math.max(0, Math.min(at, tr.doc.content.size)));
    h.dispatch(tr.setSelection(state.selection instanceof NodeSelection && lands.nodeAfter?.eq(state.selection.node) ? NodeSelection.create(tr.doc, at) : Selection.near(lands)).scrollIntoView());
  };
  const beside = (depth: number) => {
    const up = $f.node(depth - 1), i = $f.index(depth - 1), pos = $f.before(depth), node = $f.node(depth), other = up.maybeChild(i + by);
    return other ? { pos, node, other, i } : null;
  };
  const cell = cellDepth($f), list = listAt(state);
  if (list) {
    const d = depthOf($f, N.list_item), x = beside(d);
    if (!x) return by < 0 ? "This is the first line of its list." : "This is the last line of its list.";
    return by < 0 ? swap(x.pos - x.other.nodeSize, x.pos, x.pos + x.node.nodeSize) : swap(x.pos, x.pos + x.node.nodeSize, x.pos + x.node.nodeSize + x.other.nodeSize);
  }
  if (cell) {
    const row = cell - 1, table = $f.node(row - 1), x = beside(row), heads = headRows(table);
    if ($f.index(row - 1) < heads) return "The heading of a table stays at its head.";
    if (!x || x.i + by < heads) return by < 0 ? "This is the first row of its table." : "This is the last row of its table.";
    let merged = false;
    table.forEach((r, _, i) => r.forEach((c) => { if (c.attrs.rowspan > 1 && i + c.attrs.rowspan > heads) merged = true; }));
    if (merged) return "This table has cells merged over its rows. Split them first, then move the row.";
    return by < 0 ? swap(x.pos - x.other.nodeSize, x.pos, x.pos + x.node.nodeSize) : swap(x.pos, x.pos + x.node.nodeSize, x.pos + x.node.nodeSize + x.other.nodeSize);
  }
  const sec = sectionAt($f);
  if (!sec) return;
  // The headings of the section cut it into steps; what stands above the first one is not a step.
  const cuts: number[] = [];
  let tail = sec.end;
  sec.node.forEach((c, o) => { if (c.type === N.step) cuts.push(sec.start + o); });
  if (hasTail(sec.node)) tail -= sec.node.lastChild!.nodeSize;
  const k = cuts.findLastIndex((p) => p <= $f.pos);
  if (k < 0) return "Put the cursor in a step, a line of a list or a row of a table first.";
  if (!cuts[k + by]) return by < 0 ? "This is the first step of its section." : "This is the last step of its section.";
  const end = (i: number) => cuts[i + 1] ?? tail;
  if (by < 0) swap(cuts[k - 1], cuts[k], end(k));
  else swap(cuts[k], cuts[k + 1], end(k + 1));
}

// ── Putting a block in ──

/** Puts a block after the one a place is in, or in its place when that is an empty line. `into` lets it go inside a cell. */
export function putBlock(state: EditorState, node: Node, into = false, $f = state.selection.$from): { tr: Transaction; at: number } | null {
  const sec = sectionAt($f);
  if (!sec) return null;
  const { tr } = state, d = sec.depth + 1, inCell = into ? cellDepth($f) : 0;
  let at: number;
  if ($f.depth < d) at = $f.pos;
  else if (inCell) at = $f.depth > inCell ? $f.after(inCell + 1) : $f.pos;
  else {
    const here = $f.node(d);
    at = $f.before(d);
    if (here.type === N.paragraph && !here.content.size) return { tr: tr.replaceWith(at, at + here.nodeSize, node), at };
    const list = here.type === N.ordered_list || here.type === N.bullet_list;
    if (list && (node.type === N.image || node.type === N.lines)) at = $f.after($f.depth);
    else if (list && $f.index(d) < here.childCount - 1) {
      // Under the line the cursor is on: the list is cut there and its numbers go on after the table.
      at = $f.after(d + 1);
      tr.split(at);
      at += 1;
    } else at = $f.after(d);
  }
  return { tr: tr.insert(at, node), at };
}
export function insertTable(h: Hand, rows: number, cols: number): string | void {
  if (isInTable(h.state)) return "Put the cursor outside the table first.";
  const row = (type: NodeType) => N.table_row.create(null, Array.from({ length: cols }, () => type.createAndFill()!));
  const put = putBlock(h.state, N.table.create({ cols: Array<number>(cols).fill(100 / cols) }, Array.from({ length: rows }, (_, r) => row(r || rows === 1 ? N.table_cell : N.table_header))));
  if (!put) return;
  h.dispatch(put.tr.setSelection(TextSelection.near(put.tr.doc.resolve(put.at + 3))).scrollIntoView());
}
/** The table a section of two columns starts with, put back into an empty one. */
export function startSection(h: Hand, key: string): void {
  h.state.doc.forEach((sec, off) => {
    if (sec.type !== N.section || sec.attrs.key !== key || !isEmpty(sec)) return;
    const { tr } = h.state, table = startTable(key);
    tr.insert(off + 1, table);
    // The cursor waits in the first empty cell, under the heading.
    h.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(off + 2 + table.firstChild!.nodeSize + 3))).scrollIntoView());
  });
}
export const insertBreak = (h: Hand) => putAcross(h, N.page_break.create());
export const insertRule = (h: Hand) => putAcross(h, N.rule.create());
/** What runs over the whole page, and the cursor waits on the line under it. */
function putAcross(h: Hand, node: Node): string | void {
  if (isInTable(h.state)) return "Put the cursor outside the table first.";
  const put = putBlock(h.state, node);
  if (!put) return;
  const { tr, at } = put;
  if (!tr.doc.resolve(at + 1).nodeAfter?.isTextblock) tr.insert(at + 1, N.paragraph.create());
  h.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2))).scrollIntoView());
}

// ── What a form leaves for the pen (DC-43) ──

/** Puts something on the line where the cursor is. A box or a space that is chosen stays, and this comes after it. */
function putInLine(h: Hand, make: (before: string, after: string) => Node[]): string | void {
  const { state } = h, sel = state.selection, line = sel.$from.parent;
  if (!line.inlineContent || line.type === N.step) return "Put the cursor in a line of text first.";
  const tr = sel instanceof NodeSelection ? state.tr.setSelection(TextSelection.create(state.doc, sel.to)) : state.tr.deleteSelection();
  const { $from } = tr.selection, at = $from.parentOffset, here = $from.parent;
  const near = (a: number) => (a < 0 || a >= here.content.size ? "" : here.textBetween(a, a + 1, null, "\ufffc"));
  const kids = make(near(at - 1), near(at));
  tr.insert($from.pos, kids);
  h.dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.pos + kids.reduce((n, k) => n + k.nodeSize, 0))).scrollIntoView());
}
const gapIf = (is: boolean) => (is ? [richSchema.text(" ")] : []);
export const insertBox = (h: Hand) => putInLine(h, (before, after) => [...gapIf(/\S/.test(before)), N.box.create(), ...gapIf(!/\s/.test(after))]);
/** A space to write in goes to the end of its line; words written after it make it a short one. */
export const insertSpace = (h: Hand) => putInLine(h, (before, after) => [...gapIf(/\S/.test(before)), N.blank.create(), ...gapIf(/\S/.test(after))]);
export function insertLines(h: Hand): string | void {
  if (isInTable(h.state)) return "Put the cursor outside the table first. In a table, “Taller rows” gives room to write.";
  const put = putBlock(h.state, N.lines.create());
  if (put) h.dispatch(put.tr.setSelection(NodeSelection.create(put.tr.doc, put.at)).scrollIntoView());
}
const chosen = (s: EditorState, type: NodeType) => (s.selection instanceof NodeSelection && s.selection.node.type === type ? { node: s.selection.node, pos: s.selection.from } : null);
const setOn = (h: Hand, pos: number, attr: string, value: unknown) => {
  const tr = h.state.tr.setNodeAttribute(pos, attr, value);
  h.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
};
export function moreLines(h: Hand, by: 1 | -1): void {
  const at = chosen(h.state, N.lines);
  if (at) setOn(h, at.pos, "n", Math.max(1, Math.min(MAX_LINES, at.node.attrs.n + by)));
}
const WIDTHS = [5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100];
/** The chosen space made longer or shorter, or (0) to go to the end of its line. `room` is what the line has for it. */
export function sizeSpace(h: Hand, by: 1 | -1 | 0, room: number): void {
  const at = chosen(h.state, N.blank);
  if (!at) return;
  const $p = h.state.doc.resolve(at.pos), now = at.node.attrs.w || (endsLine($p.parent, $p.index()) ? room : 30);
  setOn(h, at.pos, "w", !by ? 0 : (by > 0 ? WIDTHS.find((w) => w > now + 0.5) : WIDTHS.findLast((w) => w < now - 0.5)) ?? at.node.attrs.w);
}
/** The paper of a form lies on its side, or stands again. */
export const turnSheet = (h: Hand) => h.dispatch(h.state.tr.setDocAttribute("wide", !h.state.doc.attrs.wide).scrollIntoView());
/** Typing never takes away what is chosen: a picture, a box, a space or the lines to write on stay, and the words go after them. */
export function typeAfter(h: Hand, text: string): boolean {
  const { selection: sel, tr } = h.state;
  if (!(sel instanceof NodeSelection)) return false;
  let at = sel.to;
  if (sel.node.isBlock) {
    const next = tr.doc.resolve(at).nodeAfter;
    if (next?.type !== N.paragraph || next.content.size) tr.insert(at, N.paragraph.create());
    at += 1;
  }
  tr.insert(at, richSchema.text(text));
  h.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + text.length)).scrollIntoView());
  return true;
}
/** On a form, dots or underscores typed by habit become a space to write in, and a line only of them ruled lines, once their author leaves the line. */
function penIn(s: EditorState, at: number): Transaction | null {
  const $a = s.doc.resolve(at), line = $a.parent;
  if (!isForm(s) || line.type !== N.paragraph) return null;
  const made = $a.depth === 2 ? asForm([line]) : [forThePen(line)];
  return made.length === 1 && made[0] === line ? null : s.tr.replaceWith($a.before(), $a.after(), made);
}

/**
 * What is pasted, for the document it is pasted in. The dots and the boxes of a form are spaces to write in and boxes to tick,
 * as in one that is read from a file; in any other document they are the signs of them (DC-43).
 */
export function pastedIn(s: EditorState, slice: Slice): Slice {
  const all = slice.content.content as Node[];
  if (!isForm(s)) return new Slice(Fragment.from(outOfForm(all)), slice.openStart, slice.openEnd);
  if (!all[0]?.isBlock) return slice;
  const list = asForm(all, true);
  return new Slice(Fragment.from(list), list[0].isLeaf ? 0 : slice.openStart, list.at(-1)!.isLeaf ? 0 : slice.openEnd);
}

// ── A line that names another step points at the step itself (DC-37) ──

export const stepsToName = (s: EditorState) => targetsOf(s.doc, numbersIn(s));
function pointAt(tr: Transaction, pos: number): string {
  const has = tr.doc.nodeAt(pos)!.attrs.id as string | null, id = has ?? freshId(idsIn(tr.doc));
  if (!has) tr.setNodeAttribute(pos, "id", id);
  return id;
}
/** Writes the number of the step that stands at `pos` where the cursor is. */
export function nameStep(h: Hand, pos: number): string | void {
  if (!h.state.selection.$from.parent.inlineContent) return "Put the cursor in a line of text first.";
  const { tr } = h.state, to = pointAt(tr, pos);
  h.dispatch(tr.replaceSelectionWith(N.ref.create({ to })).scrollIntoView());
}
/** Each step that the line at `at` names by its number becomes the step itself. A number nothing has, or the line's own, stays as words. */
function linkIn(s: EditorState, at: number): Transaction | null {
  const $a = s.doc.resolve(at), line = $a.parent;
  if (!line.inlineContent) return null;
  const find = stepNamed(s.doc, numbersIn(s)), { tr } = s, own = [$a.before(), $a.depth > 1 ? $a.before($a.depth - 1) : -1];
  for (const { from, to, said } of stepsNamed(line.textBetween(0, line.content.size, null, "\ufffc")).reverse()) {
    const target = find(said), a = $a.start() + from;
    if (target === undefined || own.includes(target)) continue;
    const id = pointAt(tr, tr.mapping.map(target));
    tr.replaceWith(a, a + to - from, N.ref.create({ to: id }, null, s.doc.resolve(a + 1).marks()));
  }
  return tr.docChanged ? tr : null;
}
/** The line somebody wrote in last, until they leave it. */
const WRITTEN = new PluginKey<number | null>("written");
/** A line is read for the steps it names, and on a form for its dots, when its author leaves it, so nothing is taken half written. Undo takes it back for good. */
export const linking = () => new Plugin<number | null>({
  key: WRITTEN,
  state: {
    init: () => null,
    apply(tr, was, _old, s) {
      const { $head } = s.selection, here = $head.parent.inlineContent ? $head.start() : null;
      return !isHistoryTransaction(tr) && (tr.docChanged || here === was) ? here : null;
    },
  },
  appendTransaction(trs, old, s) {
    let at = WRITTEN.getState(old) ?? null;
    if (at === null || trs.some(isHistoryTransaction)) return null;
    for (const tr of trs) at = tr.mapping.map(at, -1);
    const { $head } = s.selection;
    // It is a step of its own to Undo: the words stay as they were typed.
    const made = $head.parent.inlineContent && $head.start() === at ? null : (penIn(s, at) ?? linkIn(s, at));
    return made && closeHistory(made);
  },
});
/** The same at once, before the numbers change under the line that is being written. */
export function linkLine(h: Hand): void {
  const { $head } = h.state.selection, tr = $head.parent.inlineContent && linkIn(h.state, $head.start());
  if (tr) h.dispatch(tr);
}
export const linkedFirst = (cmd: Command): Command => (s, d, v) => (d && v ? (linkLine(v), cmd(v.state, d, v)) : cmd(s, d, v));

// ── What an author types by habit becomes the real thing ──

const plain = (re: RegExp, type: NodeType) => {
  const rule = wrappingInputRule(re, type) as InputRule & { handler: (s: EditorState, m: RegExpMatchArray, a: number, b: number) => Transaction | null };
  return new InputRule(re, (s, m, a, b) => (listAt(s) || inNode(s, N.step) ? null : rule.handler(s, m, a, b)));
};
/** "1. " or "7.2.1 " a numbered line, "- " a bullet, "7.2 " a heading of the Procedure. */
export const typed: InputRule[] = [
  plain(/^\s?(?:1[.)]|\d+\.\d+(?:\.\d+)+\.?)\s$/, N.ordered_list),
  plain(/^\s*[-•*]\s$/, N.bullet_list),
  new InputRule(/^7\.\d+\.?\s$/, (s, _m, a, b) => {
    const $a = s.doc.resolve(a);
    return sectionAt($a)?.key === "procedure" && $a.depth === 2 && $a.parent.type === N.paragraph ? s.tr.delete(a, b).setBlockType(a, a, N.step) : null;
  }),
];

/** Tab goes from cell to cell, and in the last one it writes a new row, as in Word. */
export const nextCell: Command = (state, dispatch, view) => {
  if (!isInTable(state) || listAt(state)) return false;
  if (goToNextCell(1)(state, dispatch)) return true;
  addRowAfter(state, dispatch);
  if (view) goToNextCell(1)(view.state, view.dispatch);
  return true;
};
export const lastCell: Command = (state, dispatch) => (isInTable(state) && !listAt(state) ? (goToNextCell(-1)(state, dispatch), true) : false);
