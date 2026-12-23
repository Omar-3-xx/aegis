import type { Node } from "prosemirror-model";
import { hasTail, isEmpty, linesMark, NOTHING, numbersOf, richSchema, textOf, type Numbers } from "./rich.ts";
import { TABLE_ROW, tableCells } from "./sop-format.ts";

/**
 * The lines of a text and what became of each one. The comparison of two issues (DC-28), what changed since a reviewer
 * answered (DC-42) and the comments on the lines (DC-40) all read a text here, line by line, so the three can never see two
 * different texts. Nothing here needs a server: the page and the server run the same file.
 */

/**
 * One paragraph of an issue; a heading is a section's name. `no` is the number of the line: it is shown, never compared,
 * because a step put in moves the number of every step under it, and none of those lines changed (DC-37).
 */
export type Para = { text: string; heading: boolean; no?: string };

// ── The comparison ──

type Op<T> = { op: "same" | "del" | "ins"; a?: T; b?: T };

/** The shortest edit from a to b (Myers, 1986): what stays, what goes and what comes, in order. */
export function diff<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean = (x, y) => x === y): Op<T>[] {
  const n = a.length, m = b.length, max = n + m;
  const v = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];
  let found = false;
  for (let d = 0; d <= max && !found; d += 1) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1)) ? v.get(k + 1)! : v.get(k - 1)! + 1;
      let y = x - k;
      while (x < n && y < m && eq(a[x], b[y])) (x += 1, y += 1);
      v.set(k, x);
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  // Walk back from the end through the saved fronts.
  const ops: Op<T>[] = [];
  let x = n, y = m;
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const front = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && (front.get(k - 1) ?? -1) < (front.get(k + 1) ?? -1)) ? k + 1 : k - 1;
    const prevX = front.get(prevK) ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) ops.push({ op: "same", a: a[(x -= 1)], b: b[(y -= 1)] });
    if (d > 0) {
      if (x === prevX) ops.push({ op: "ins", b: b[(y -= 1)] });
      else ops.push({ op: "del", a: a[(x -= 1)] });
    }
  }
  return ops.reverse();
}

/** A piece of a changed paragraph: words kept, taken out or put in. */
export type Piece = { kind: "same" | "del" | "ins"; text: string };
/**
 * One row of the comparison. A changed paragraph carries its words; an added or removed one only its text. `cells` is on a row
 * of a table whose words are all the same and stand in other cells: how many cells it had, and how many it has. `table` is on the
 * row that speaks for its whole table (saidOnce).
 */
export type Row<P extends Para = Para> =
  | { kind: "same"; para: P; was: P }
  | { kind: "added"; para: P }
  | { kind: "removed"; para: P }
  | { kind: "changed"; from: P; to: P; pieces: Piece[]; cells?: [number, number]; table?: true };

/** What a line says to a person: a row of a table is written "| a | | b |", and an empty cell in it says nothing. */
export const readsAs = (text: string) => (TABLE_ROW.test(text) ? tableCells(text).filter(Boolean).join(" | ") : text);
const sameWords = (a: string, b: string) => a === b || (TABLE_ROW.test(a) && TABLE_ROW.test(b) && readsAs(a) === readsAs(b));

const words = (s: string) => s.split(/(\s+)/).filter(Boolean);

/** The words of two versions of one paragraph, joined where they agree. */
export function wordPieces(from: string, to: string): Piece[] {
  const out: Piece[] = [];
  for (const o of diff(words(from), words(to))) {
    const kind = o.op, text = (o.op === "ins" ? o.b : o.a)!;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  }
  return out;
}

/** How alike two paragraphs are, 0 to 1, by the words they share. */
function likeness(a: string, b: string): number {
  const x = words(a).filter((w) => w.trim()), y = words(b).filter((w) => w.trim());
  if (!x.length || !y.length) return 0;
  const same = diff(x, y).filter((o) => o.op === "same").length;
  return (2 * same) / (x.length + y.length);
}

/** Paragraph by paragraph; a paragraph taken out where a like one comes in is shown as changed, word by word. */
export function compareParas<P extends Para>(a: P[], b: P[]): Row<P>[] {
  // A column put in a table changes every row of it and the words of one. The rows are matched by their words, so each is told for what it is.
  const ops = diff(a, b, (x, y) => x.heading === y.heading && sameWords(x.text, y.text));
  const rows: Row<P>[] = [];
  for (let i = 0; i < ops.length; ) {
    if (ops[i].op === "same") {
      const was = ops[i].a!, now = ops[i].b!, words = readsAs(now.text);
      rows.push(was.text === now.text
        ? { kind: "same", para: now, was }
        : { kind: "changed", from: was, to: now, pieces: words ? [{ kind: "same", text: words }] : [], cells: [tableCells(was.text).length, tableCells(now.text).length] });
      i += 1;
      continue;
    }
    const dels: P[] = [], ins: P[] = [];
    while (i < ops.length && ops[i].op !== "same") (ops[i].op === "del" ? dels.push(ops[i].a!) : ins.push(ops[i].b!), (i += 1));
    // Paired in order while they are alike; the rest is removed or added.
    let j = 0;
    for (; j < Math.min(dels.length, ins.length); j += 1) {
      const [was, now] = [readsAs(dels[j].text), readsAs(ins[j].text)];
      if (dels[j].heading !== ins[j].heading || likeness(was, now) < 0.4) break;
      rows.push({ kind: "changed", from: dels[j], to: ins[j], pieces: wordPieces(was, now) });
    }
    for (const p of dels.slice(j)) rows.push({ kind: "removed", para: p });
    for (const p of ins.slice(j)) rows.push({ kind: "added", para: p });
  }
  return rows;
}

/** The comparison as a person reads it: a column put in a table is one change, said once, and not again for each of its rows. */
export function saidOnce<P extends Para>(rows: Row<P>[]): Row<P>[] {
  // Which column of the table is which now, as its rows show it. A row that says otherwise had its words moved, so it is told by itself.
  let told = "", now = new Map<number, number>(), was = new Map<number, number>();
  return rows.flatMap((r): Row<P>[] => {
    if (!TABLE_ROW.test((r.kind === "changed" ? r.to : r.para).text)) told = "";
    if (r.kind !== "changed" || !r.cells || r.cells[0] === r.cells[1]) return [r];
    const [a, b] = [r.from, r.to].map((p) => tableCells(p.text).flatMap((c, i) => (c ? [i] : [])));
    const first = told !== r.cells.join();
    if (first) (told = r.cells.join()), (now = new Map()), (was = new Map());
    if (a.length !== b.length || a.some((from, i) => (now.get(from) ?? b[i]) !== b[i] || (was.get(b[i]) ?? from) !== from)) return [r];
    a.forEach((from, i) => (now.set(from, b[i]), was.set(b[i], from)));
    return first ? [{ ...r, table: true }] : [];
  });
}

// ── The lines of a text written on its pages ──

const N = richSchema.nodes;
/**
 * One line as it is read on the page: a sentence, a heading, a numbered line, the words of a cell, a picture, a space to write. `from` and `to`
 * are where it starts and ends in the text, `place` is how a person names it: "7.1.2", "under 7.2", "a table in 7.2", "Scope".
 */
export type Line = Para & { from: number; to: number; place: string; node: Node };

/** Every line that has words or a picture, in order. The one empty line of a section left empty is what the paper prints there. */
export function linesIn(doc: Node, n: Numbers = numbersOf(doc)): Line[] {
  const out: Line[] = [];
  const parts = new Map(n.parts.map((p) => [p.pos, p]));
  doc.forEach((sec, off) => {
    if (sec.type !== N.section) return;
    const key = String(sec.attrs.key), name = parts.get(off)?.name ?? (key === "form" ? "the form" : "the text");
    let near = name, sentence = name;
    const put = (node: Node, pos: number, text: string, place: string, no?: string, heading = false) => {
      if (text) out.push({ text, heading, from: pos, to: pos + node.nodeSize, place, node, ...(no ? { no } : {}) });
    };
    const walk = (node: Node, pos: number, cell: boolean) => {
      if (node.type === N.image) return put(node, pos, "A picture", `a picture in ${near}`);
      if (node.type === N.lines) return put(node, pos, linesMark(node.attrs.n), `the lines to write on in ${near}`);
      if (node.type === N.step) {
        const no = n.at.get(pos)!, words = textOf(node, n).trim(), part = parts.get(pos);
        near = part ? `${no} ${words}`.trim() : no;
        sentence = part ? near : `under ${no}`;
        return put(node, pos, words, near, no, true);
      }
      if (node.type === N.paragraph) return put(node, pos, textOf(node, n).trim(), cell ? `a table in ${near}` : sentence);
      if (node.type === N.list_item) {
        const no = cell ? undefined : n.at.get(pos), was = sentence;
        node.forEach((c, o, i) => {
          if (i || !no) return walk(c, pos + 1 + o, cell);
          put(c, pos + 1 + o, textOf(c, n).trim(), no, no);
          sentence = `under ${no}`;
        });
        sentence = was;
        return;
      }
      if (!node.isAtom) node.forEach((c, o) => walk(c, pos + 1 + o, cell || node.type === N.table));
    };
    if (isEmpty(sec)) return put(sec.firstChild!, off + 1, NOTHING[key] ?? "", name);
    sec.forEach((b, o, i) => {
      if (!(hasTail(sec) && i === sec.childCount - 1)) walk(b, off + 1 + o, false);
    });
  });
  return out;
}

const spoken = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).join("");
/** The line that says these words, as the comparison writes them: a line, the first cell of a row of a table, or the first line of a section named by them. */
export function lineSaying(lines: Line[], text: string): Line | undefined {
  const exact = lines.find((l) => l.text === text);
  if (exact) return exact;
  const want = spoken(text);
  return (want ? lines.find((_, i) => {
    let said = "";
    for (let j = i; j < lines.length && said.length < want.length && want.startsWith(said); j += 1) said += spoken(lines[j].text);
    return said === want;
  }) : undefined) ?? lines.find((l) => l.place === text);
}

/** The line a place stands in. */
export const lineAt = (lines: Line[], from: number, to = from): Line | undefined => lines.find((l) => l.from <= from && to <= l.to);
/** A line with every letter in the place it has in the text, so a place in the words is a place in the text. */
const letters = (l: Line) => (l.node.isTextblock ? l.node.textBetween(0, l.node.content.size, "", "\uFFFC") : "");
export type Span = { from: number; to: number };
/** The words a span holds, as they are read: the whole line, or a part of it with the number of each step it names. */
export function wordsOf(l: Line, at: Span, n: Numbers): string {
  if (!l.node.isTextblock || (at.from <= l.from + 1 && at.to >= l.to - 1)) return l.text;
  return textOf(l.node.cut(at.from - l.from - 1, at.to - l.from - 1), n).trim();
}

/** A place as it can be commented on: one line, or words inside one line. A press on two lines is on the first of them. */
export function placeIn(lines: Line[], at: Span): (Span & { line: Line }) | null {
  const line = lines.find((l) => l.from < Math.max(at.to, at.from + 1) && l.to > at.from);
  if (!line) return null;
  const from = Math.max(at.from, line.from + 1), to = Math.min(at.to, line.to - 1);
  const words = line.node.isTextblock && line.node.content.size ? letters(line).slice(from - line.from - 1, to - line.from - 1) : "";
  // The whole of a line, or a press inside it, is the line itself; so is a drag over nothing but a space.
  if (!words.trim() || (from === line.from + 1 && to === line.to - 1)) return { from: line.from, to: line.to, line };
  return { from: from + words.length - words.trimStart().length, to: to - (words.length - words.trimEnd().length), line };
}

/**
 * Where the places of one text stand in another: on the same line when it is still there or was written again where it
 * stood, on the same words when the line still has them, and nowhere (null) when the line itself was taken out.
 */
export function follow(a: Line[], b: Line[], places: Span[]): (Span | null)[] {
  const now = new Map<Line, Line>(), stood = new Map<Line, Line>(), went: Line[] = [], came: Line[] = [];
  let out: Line[] = [], put: Line[] = [];
  for (const r of [...compareParas(a, b), null]) {
    if (r?.kind === "removed") out.push(r.para);
    else if (r?.kind === "added") put.push(r.para);
    else {
      // As many lines came in one place as went from it: a short cell is often written again with none of its words.
      if (out.length === put.length) out.forEach((l, i) => stood.set(l, put[i]));
      went.push(...out);
      came.push(...put);
      out = [];
      put = [];
      if (r?.kind === "same") now.set(r.was, r.para);
      else if (r) now.set(r.from, r.to);
    }
  }
  const alike = (l: Line, c: Line) => (c.heading === l.heading && c.node.type === l.node.type ? likeness(l.text, c.text) : 0);
  // A line that was moved, or that came back beside new ones, is found by its words.
  const moved = (l: Line) => {
    let best: Line | undefined, most = 0.5;
    for (const c of came) {
      const like = alike(l, c);
      if (like >= most && (like > most || !best)) (best = c), (most = like);
    }
    return best;
  };
  // The line that stands where this one stood, unless it is another line of before that moved there.
  const again = (l: Line) => {
    const c = stood.get(l);
    return c && c.heading === l.heading && c.node.type === l.node.type && !went.some((g) => g !== l && alike(g, c) >= 0.5) ? c : undefined;
  };
  return places.map((p) => {
    const was = lineAt(a, p.from, p.to), is = was && (now.get(was) ?? moved(was) ?? again(was));
    if (!was || !is) return null;
    const whole = { from: is.from, to: is.to };
    if (p.from === was.from && p.to === was.to) return whole;
    const at = p.from - was.from - 1, said = letters(was).slice(at, p.to - was.from - 1), text = letters(is);
    // The nearest of the same words: a line may say them twice.
    let best = -1;
    for (let i = text.indexOf(said); said && i >= 0; i = text.indexOf(said, i + 1)) if (best < 0 || Math.abs(i - at) < Math.abs(best - at)) best = i;
    return best < 0 ? whole : { from: is.from + 1 + best, to: is.from + 1 + best + said.length };
  });
}
