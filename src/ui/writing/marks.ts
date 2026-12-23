import type { Node } from "prosemirror-model";
import { Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { follow, lineAt, linesIn, placeIn, type Line, type Span } from "@/lib/lines";
import { N, numbersIn } from "./commands";

/**
 * DC-40: the comments on the lines, as they are seen on the page. A mark stays on its words while its author writes around
 * them, goes when its line is taken out, and comes back when Undo brings the line back. A press on a line says which line it
 * is; the comment itself is written beside it (cards.tsx).
 */
export type Mark = Span & { id: string };
/** Where the words of a comment end on the desk, and the section they stand in. A comment whose line is gone has no spot. */
export type Spot = { id: string; x: number; y: number; part: string };
export type Picked = Span & { place: string; said: string; words: boolean };

/** `was` is what the line said when it was taken out, so it is known when it comes back. */
type Held = { id: string; at: Span | null; was: string };
type Marks = { list: Held[]; on: string | null; near: number | null; set: DecorationSet };
type Told = { list?: Mark[]; on?: string | null; near?: number | null };
export const MARKS = new PluginKey<Marks>("marks");

/** A picture, or ruled lines to write on: a line of the text with no words of its own. */
const isThing = (n: Node | null | undefined): n is Node => n?.type === N.image || n?.type === N.lines;
const isLine = (n: Node | null | undefined): n is Node => !!n && (n.isTextblock || isThing(n));
/** The line a place stands in, whole; null when it stands between two lines. */
function lineOf(doc: Node, pos: number): Span | null {
  const $p = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  if ($p.parent.isTextblock) return { from: $p.before(), to: $p.after() };
  return isLine($p.nodeAfter) ? { from: pos, to: pos + $p.nodeAfter.nodeSize } : null;
}
const whole = (doc: Node, at: Span) => {
  const n = doc.nodeAt(at.from);
  return isLine(n) && at.to === at.from + n.nodeSize;
};

/** Where a mark stands after a change; null when what it stood on was taken out, or another text took its place. */
function moved(tr: Transaction, before: Node, at: Span): Span | null {
  const all = whole(before, at), picture = all && !before.nodeAt(at.from)!.isTextblock;
  if (all) {
    const p = tr.mapping.mapResult(picture ? at.from : at.from + 1, 1);
    return (picture ? p.deletedAfter : p.deletedAcross) ? null : lineOf(tr.doc, p.pos);
  }
  const a = tr.mapping.mapResult(at.from, 1), b = tr.mapping.mapResult(at.to, 1);
  if (a.deletedAcross && b.deletedAcross) return null;
  const line = lineOf(tr.doc, a.pos), to = Math.min(b.pos, (line?.to ?? 0) - 1);
  // Its words were taken out and the line is still there: the comment is on the line.
  return line && to > a.pos ? { from: a.pos, to } : line;
}

function decorate(doc: Node, list: Held[], on: string | null, near: number | null): DecorationSet {
  const out: Decoration[] = [];
  for (const { id, at } of list) {
    if (!at) continue;
    const attrs = { class: id === on ? "cmt on" : "cmt", "data-nt": id }, all = whole(doc, at), inner = all && doc.nodeAt(at.from)!.isTextblock;
    if (inner && at.to - at.from > 2) out.push(Decoration.inline(at.from + 1, at.to - 1, attrs));
    else if (all) out.push(Decoration.node(at.from, at.to, { ...attrs, class: `${attrs.class} all` }));
    else out.push(Decoration.inline(at.from, at.to, attrs));
  }
  const line = near === null ? null : lineOf(doc, near);
  if (line) out.push(Decoration.node(line.from, line.to, { class: "near" }));
  return DecorationSet.create(doc, out);
}

export const marksPlugin = (first: () => Mark[]) => new Plugin<Marks>({
  key: MARKS,
  state: {
    init(_, s) {
      const list = first().map((m) => ({ id: m.id, at: { from: m.from, to: m.to }, was: "" }));
      return { list, on: null, near: null, set: decorate(s.doc, list, null, null) };
    },
    apply(tr, was, before, now) {
      const told = tr.getMeta(MARKS) as Told | undefined;
      if (!told && !tr.docChanged) return was;
      let list = told?.list ? told.list.map((m): Held => ({ id: m.id, at: { from: m.from, to: m.to }, was: "" })) : was.list;
      if (tr.docChanged && !told?.list) list = followed(tr, before.doc, list, () => linesIn(before.doc, numbersIn(before)), () => linesIn(tr.doc, numbersIn(now)));
      const on = told?.on !== undefined ? told.on : was.on, near = told?.near !== undefined ? told.near : tr.docChanged ? null : was.near;
      return { list, on, near, set: decorate(tr.doc, list, on, near) };
    },
  },
  props: { decorations: (s) => MARKS.getState(s)!.set },
});

function followed(tr: Transaction, before: Node, list: Held[], linesBefore: () => Line[], linesNow: () => Line[]): Held[] {
  if (!list.length) return list;
  const next = list.map((h) => (h.at ? { ...h, at: moved(tr, before, h.at) } : h));
  // A whole text came in place of this one, or the line was cut and put elsewhere: it is looked for by its words.
  const lost = list.flatMap((h, i) => (h.at && !next[i].at ? [i] : []));
  if (lost.length) {
    const a = linesBefore(), at = follow(a, linesNow(), lost.map((i) => list[i].at!));
    lost.forEach((i, k) => (next[i] = { ...next[i], at: at[k], was: lineAt(a, list[i].at!.from, list[i].at!.to)?.text ?? "" }));
  }
  if (next.some((h) => !h.at && h.was)) {
    const lines = linesNow();
    next.forEach((h, i) => {
      const line = !h.at && h.was ? lines.find((l) => l.text === h.was) : undefined;
      if (line) next[i] = { ...h, at: { from: line.from, to: line.to } };
    });
  }
  return next;
}

/** The marks with a place on the page now. */
export const marksIn = (view: EditorView): Mark[] => MARKS.getState(view.state)!.list.flatMap((h) => (h.at ? [{ id: h.id, ...h.at }] : []));

/** Where the words of each comment end, measured on the page as it is laid out now. */
export function spotsOn(view: EditorView, desk: HTMLElement): Spot[] {
  const box = desk.getBoundingClientRect(), parts = numbersIn(view.state).parts, { doc } = view.state;
  return marksIn(view).flatMap((m) => {
    const all = whole(doc, m), picture = all && !doc.nodeAt(m.from)!.isTextblock;
    try {
      const at = picture ? (view.nodeDOM(m.from) as HTMLElement).getBoundingClientRect() : view.coordsAtPos(all ? m.to - 1 : m.to, -1);
      return [{ id: m.id, x: Math.round(at.right - box.left + desk.scrollLeft), y: Math.round(at.bottom - box.top + desk.scrollTop), part: parts.findLast((p) => p.pos <= m.from)?.no ?? "" }];
    } catch {
      return [];
    }
  });
}

const WORD = /[\p{L}\p{M}\p{N}]/u;
/** Half a word is never meant: the ends move out to where the words begin and end. */
function wholeWords(doc: Node, line: Line, at: Span): Span {
  const n = doc.nodeAt(line.from)!, text = n.isTextblock ? n.textBetween(0, n.content.size, "", "\uFFFC") : "";
  let a = Math.max(0, at.from - line.from - 1), b = Math.min(text.length, at.to - line.from - 1);
  while (a > 0 && WORD.test(text[a - 1]) && WORD.test(text[a] ?? "")) a -= 1;
  while (b < text.length && WORD.test(text[b]) && WORD.test(text[b - 1] ?? "")) b += 1;
  return { from: line.from + 1 + a, to: line.from + 1 + b };
}

/**
 * The reader's hand on a text that is locked: a press chooses the line, words are dragged over or pressed twice, and
 * without a mouse the arrows go from line to line and Enter writes on it.
 */
export function readerHand(view: EditorView, on: { pick: (at: Picked) => void; press: (id: string) => void; none: (why: "head" | "auto") => void; near: (line: Line) => void }): () => void {
  const lines = () => linesIn(view.state.doc, numbersIn(view.state));
  const at = (x: number, y: number) => view.posAtCoords({ left: x, top: y });
  let down: { x: number; y: number; pos: number } | null = null;

  function choose(span: Span, words: boolean) {
    const all = lines(), found = placeIn(all, span);
    if (!found) return;
    const put = words ? placeIn(all, wholeWords(view.state.doc, found.line, found)) ?? found : { from: found.line.from, to: found.line.to, line: found.line };
    const some = put.from !== put.line.from;
    on.pick({ from: put.from, to: put.to, place: put.line.place, said: some ? view.state.doc.textBetween(put.from, put.to, " ", " ").trim() : put.line.text, words: some });
  }
  const pressed = (e: PointerEvent) => {
    const p = e.button === 0 ? at(e.clientX, e.clientY) : null;
    down = p ? { x: e.clientX, y: e.clientY, pos: p.pos } : null;
  };
  const left = (e: PointerEvent) => {
    const was = down, target = e.composedPath()[0] as Element;
    down = null;
    if (!was) return;
    const inside = target instanceof Element && view.dom.contains(target), p = at(e.clientX, e.clientY);
    if (Math.hypot(e.clientX - was.x, e.clientY - was.y) > 6) {
      if (p && p.pos !== was.pos) choose({ from: Math.min(was.pos, p.pos), to: Math.max(was.pos, p.pos) }, true);
      return;
    }
    if (!inside || !p) return;
    if (target.closest(".s")) return on.none("head");
    if (target.closest(".auto")) return on.none("auto");
    const mark = target.closest("[data-nt]");
    if (mark) return on.press(mark.getAttribute("data-nt")!);
    const thing = p.inside >= 0 && isThing(view.state.doc.nodeAt(p.inside));
    choose(thing ? { from: p.inside, to: p.inside + 1 } : { from: p.pos, to: p.pos }, false);
  };
  // The second press of two: the word under it, in place of the line the first one chose.
  const twice = (e: MouseEvent) => {
    const p = at(e.clientX, e.clientY), line = p && placeIn(lines(), { from: p.pos, to: p.pos })?.line;
    if (!line || !line.node.isTextblock) return;
    const word = wholeWords(view.state.doc, line, { from: p.pos, to: p.pos });
    if (word.to > word.from) choose(word, true);
  };
  const gone = () => (down = null);
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const all = lines(), { near } = MARKS.getState(view.state)!, i = near === null ? -1 : all.findIndex((l) => l.from <= near && near < l.to);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const next = all[i < 0 ? 0 : Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (!next) return;
      e.preventDefault();
      goNear(view, next.from);
      on.near(next);
    } else if (e.key === "Enter" && i >= 0) {
      e.preventDefault();
      choose({ from: all[i].from, to: all[i].to }, false);
    }
  };
  view.dom.addEventListener("pointerdown", pressed);
  view.dom.addEventListener("dblclick", twice);
  view.dom.addEventListener("keydown", keys);
  addEventListener("pointerup", left);
  addEventListener("pointercancel", gone);
  return () => {
    view.dom.removeEventListener("pointerdown", pressed);
    view.dom.removeEventListener("dblclick", twice);
    view.dom.removeEventListener("keydown", keys);
    removeEventListener("pointerup", left);
    removeEventListener("pointercancel", gone);
  };
}

/** Shows one line, and brings it into view. */
export function goNear(view: EditorView, pos: number | null) {
  view.dispatch(view.state.tr.setMeta(MARKS, { near: pos } satisfies Told).setMeta("addToHistory", false));
  view.dom.querySelector(".near")?.scrollIntoView({ block: "center" });
}
/** Puts these comments on the page, with the one that is open now. */
export const putMarks = (view: EditorView, list: Mark[] | undefined, on: string | null) => view.dispatch(view.state.tr.setMeta(MARKS, { ...(list ? { list } : {}), on } satisfies Told).setMeta("addToHistory", false));
