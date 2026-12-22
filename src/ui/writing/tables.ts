import { closeHistory } from "prosemirror-history";
import type { Node } from "prosemirror-model";
import { Plugin, type Command } from "prosemirror-state";
import { addColumnAfter, addColumnBefore, deleteColumn, deleteRow, deleteTable, isInTable, selectedRect, TableMap } from "prosemirror-tables";
import type { EditorView, NodeView, ViewMutationRecord } from "prosemirror-view";
import type { Transaction } from "prosemirror-state";
import { N } from "./commands";
import { el } from "./dom";

/**
 * A table is always exactly as wide as the page (DC-36). Its columns share that width in percent, and none is ever
 * narrower than its longest word, so a word is never broken in two.
 */
const LEAST = 4;
const evenly = (n: number) => Array<number>(n).fill(100 / n);
export const widthsOf = (table: Node): number[] => {
  const n = TableMap.get(table).width, cols = table.attrs.cols as number[] | null;
  return cols?.length === n ? [...cols] : evenly(n);
};
/** Widths that add up to the page: a column too narrow for its longest word takes the room from the wider ones. */
export function fitWidths(cols: number[], least: number[]): number[] {
  const sum = cols.reduce((a, b) => a + b, 0), w = cols.map((c) => (c * 100) / sum);
  if (least.reduce((a, b) => a + b, 0) >= 100) return w;
  for (let k = 0; k < 6; k++) {
    let need = 0, spare = 0;
    w.forEach((c, i) => (c < least[i] ? (need += least[i] - c) : (spare += c - least[i])));
    if (need < 0.01) break;
    w.forEach((c, i) => (w[i] = c < least[i] ? least[i] : c - ((c - least[i]) * need) / spare));
  }
  return w;
}
const cellPos = (table: Node, row: number, i: number) => {
  let pos = 1;
  for (let r = 0; r < row; r++) pos += table.child(r).nodeSize;
  for (let c = 0; c < i; c++) pos += table.child(row).child(c).nodeSize;
  return pos;
};
/** The least width of each column, in percent of the page: its longest word. */
function leastWidths(node: Node, dom: HTMLTableElement): number[] {
  const map = TableMap.get(node), was = dom.style.cssText, width = dom.getBoundingClientRect().width, px = Array<number>(map.width).fill(0);
  dom.style.cssText = "table-layout:auto;width:min-content";
  dom.classList.add("least");
  Array.from(dom.tBodies[0].rows).filter((r) => !r.classList.contains("gap")).forEach((r, i) => Array.from(r.cells).forEach((c, j) => {
    const at = map.findCell(cellPos(node, i, j));
    if (at.right === at.left + 1) px[at.left] = Math.max(px[at.left], c.getBoundingClientRect().width);
  }));
  dom.classList.remove("least");
  dom.style.cssText = was;
  return px.map((p) => Math.max(LEAST, (p / width) * 100));
}
const tableDom = (view: EditorView, pos: number) => (view.nodeDOM(pos) as HTMLElement).querySelector("table")!;

/** The tables that came in from Word or a file: a column Word had narrower than its longest word here gets its room, in the same Undo. */
export function roomForWords(view: EditorView, old: Set<Node> = new Set()): void {
  const { doc, tr } = view.state;
  doc.descendants((node, pos) => {
    if (node.type !== N.table) return !node.isTextblock;
    if (old.has(node)) return false;
    const cols = widthsOf(node), least = leastWidths(node, tableDom(view, pos));
    if (cols.some((c, i) => c < least[i] - 0.01)) tr.setNodeMarkup(pos, null, { ...node.attrs, cols: fitWidths(cols, least) });
    return false;
  });
  if (tr.docChanged) view.dispatch(tr);
}
export const tablesIn = (doc: Node) => {
  const all = new Set<Node>();
  doc.descendants((node) => (node.type === N.table ? (all.add(node), false) : !node.isTextblock));
  return all;
};

/** A column added or taken away: the others give or take the room. */
export const column = (kind: "before" | "after" | "less"): Command => (state, dispatch, view) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state), n = rect.map.width;
  if (kind === "less" && rect.left === 0 && rect.right === n) return deleteTable(state, dispatch);
  let tr: Transaction | null = null;
  (kind === "before" ? addColumnBefore : kind === "after" ? addColumnAfter : deleteColumn)(state, (t) => (tr = t));
  if (!tr) return false;
  if (!dispatch) return true;
  const pos = rect.tableStart - 1, cols = widthsOf(rect.table), least = view ? leastWidths(rect.table, tableDom(view, pos)) : cols.map(() => LEAST);
  if (kind === "less") for (const a of [cols, least]) a.splice(rect.left, rect.right - rect.left);
  else for (const [a, w] of [[cols, 100 / n], [least, 8]] as const) a.splice(kind === "before" ? rect.left : rect.right, 0, w);
  dispatch((tr as Transaction).setNodeAttribute(pos, "cols", fitWidths(cols, least)));
  return true;
};
export const rowLess: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  const r = selectedRect(state);
  return r.top === 0 && r.bottom === r.map.height ? deleteTable(state, dispatch) : deleteRow(state, dispatch);
};
/** The heading row is always the first one: it is printed again at the head of each page the table goes on to. */
export const isHeading = (table: Node) => {
  let all = true;
  table.firstChild!.forEach((c) => (all &&= c.type === N.table_header));
  return all;
};
export const headingRow: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  const { table, tableStart } = selectedRect(state), type = isHeading(table) ? N.table_cell : N.table_header, { tr } = state;
  table.firstChild!.forEach((c, o) => tr.setNodeMarkup(tableStart + 1 + o, type, c.attrs));
  dispatch?.(tr);
  return true;
};
export const evenColumns: Command = (state, dispatch, view) => {
  if (!isInTable(state)) return false;
  const r = selectedRect(state), pos = r.tableStart - 1;
  dispatch?.(state.tr.setNodeAttribute(pos, "cols", fitWidths(evenly(r.map.width), view ? leastWidths(r.table, tableDom(view, pos)) : evenly(r.map.width).map(() => LEAST))));
  return true;
};

/** A table on the page, in the elements the paper uses (rich-paper.ts). */
export class TableView implements NodeView {
  dom = el("div", "tw");
  contentDOM: HTMLElement;
  private cols: HTMLElement;
  constructor(node: Node) {
    const table = this.dom.appendChild(el("table", "t wt"));
    this.cols = table.appendChild(el("colgroup"));
    this.contentDOM = table.appendChild(el("tbody"));
    this.update(node);
  }
  update(node: Node): boolean {
    if (node.type !== N.table) return false;
    this.cols.replaceChildren(...widthsOf(node).map((c) => {
      const col = el("col");
      col.style.width = `${c}%`;
      return col;
    }));
    return true;
  }
  ignoreMutation(m: ViewMutationRecord): boolean {
    return m.type !== "selection" && !this.contentDOM.contains(m.target);
  }
}

type Edge = { pos: number; node: Node; col: number; dom: HTMLTableElement };
/** The line between two columns that stands under the mouse. */
function edgeAt(view: EditorView, e: MouseEvent): Edge | null {
  const cell = (e.target as Element).closest?.("td,th");
  if (!cell || !view.dom.contains(cell) || cell.closest(".gap,.auto")) return null;
  const r = cell.getBoundingClientRect(), right = r.right - e.clientX < 6, left = e.clientX - r.left < 6;
  if (!right && !left) return null;
  const table = cell.closest("table")!, at = view.posAtDOM(table.tBodies[0], 0) - 1, node = view.state.doc.nodeAt(at);
  if (node?.type !== N.table) return null;
  const map = TableMap.get(node), box = map.findCell(view.posAtDOM(cell, 0) - 1 - (at + 1)), col = right ? box.right - 1 : box.left - 1;
  return col < 0 || col >= map.width - 1 ? null : { pos: at, node, col, dom: table };
}
/** The line between two columns is dragged with the mouse; the two columns share the change. */
export function columnDrag(): Plugin {
  let dragging = false;
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousemove(view, e) {
          if (!dragging && !e.buttons) view.dom.classList.toggle("colr", view.editable && !!edgeAt(view, e));
          return false;
        },
        mousedown(view, e) {
          const hit = e.button || !view.editable ? null : edgeAt(view, e);
          if (!hit) return false;
          e.preventDefault();
          const { pos, node, col, dom } = hit, w = widthsOf(node), width = dom.getBoundingClientRect().width;
          const pair = w[col] + w[col + 1], a0 = w[col], least = leastWidths(node, dom), l1 = least[col], l2 = least[col + 1], tight = l1 + l2 > pair;
          const cols = dom.querySelectorAll("col");
          dragging = true;
          const move = (m: MouseEvent) => {
            const a = tight ? a0 : Math.max(l1, Math.min(pair - l2, a0 + ((m.clientX - e.clientX) / width) * 100));
            w[col] = a;
            w[col + 1] = pair - a;
            cols[col].style.width = `${a}%`;
            cols[col + 1].style.width = `${pair - a}%`;
          };
          const up = () => {
            removeEventListener("mousemove", move);
            removeEventListener("mouseup", up);
            dragging = false;
            if (view.state.doc.nodeAt(pos) === node) view.dispatch(closeHistory(view.state.tr.setNodeAttribute(pos, "cols", w)));
          };
          addEventListener("mousemove", move);
          addEventListener("mouseup", up);
          return true;
        },
      },
    },
  });
}
