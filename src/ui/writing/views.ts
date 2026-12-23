import type { Node } from "prosemirror-model";
import { NodeSelection } from "prosemirror-state";
import type { Decoration, EditorView, NodeView, ViewMutationRecord } from "prosemirror-view";
import { open, type PageEnd } from "@/paper/pages.mjs";
import { COLUMNS, isEmpty, type PartOfPaper } from "@/lib/rich";
import type { Auto } from "@/paper/rich-paper";
import { N, partOf } from "./commands";
import { el } from "./dom";

/**
 * DC-36: the parts of a text on the page, in the same elements with the same names as the paper (rich-paper.ts), so both
 * wear one set of rules and end their pages at the same line.
 */
export type Fills = {
  /** What AEGIS fills in, as the paper prints it: the head of a form, the forms of a document, its change history. */
  auto: Auto;
  /** The address of a picture, by its fingerprint. */
  picture: (sha: string) => string;
  /** Something changed its height by itself: a picture came. */
  moved: () => void;
  /** The author asks for the table a section of two columns starts with. */
  startTable: (key: string) => void;
};

function headOf(part: PartOfPaper): HTMLElement {
  const h = el("h2", "s");
  h.dataset.sec = part.no;
  h.dataset.name = part.name;
  h.contentEditable = "false";
  h.append(el("span", "no", part.no), el("span", "", part.name));
  return h;
}

export class SectionView implements NodeView {
  dom = el("section", "sec");
  contentDOM: HTMLElement;
  private key: string;
  private add: HTMLElement | null = null;
  constructor(node: Node, decorations: readonly Decoration[], fills: Fills) {
    this.key = node.attrs.key;
    this.dom.dataset.key = this.key;
    const part = partOf(decorations);
    if (part) this.dom.append(headOf(part));
    this.contentDOM = this.dom.appendChild(el("div", "in"));
    if (COLUMNS[this.key]) {
      const add = this.dom.appendChild(el("button", "addt noprint", "Add the table"));
      add.type = "button";
      add.contentEditable = "false";
      add.title = `${COLUMNS[this.key].heads.join(" and ")}, side by side`;
      add.addEventListener("mousedown", (e) => e.preventDefault());
      add.addEventListener("click", () => fills.startTable(this.key));
      this.add = add;
    }
    this.update(node);
  }
  update(node: Node): boolean {
    if (node.type !== N.section || node.attrs.key !== this.key) return false;
    if (this.add) this.add.hidden = !isEmpty(node);
    return true;
  }
  stopEvent(e: Event): boolean {
    return !!this.add?.contains(e.target as HTMLElement);
  }
  ignoreMutation(m: ViewMutationRecord): boolean {
    return m.type !== "selection" && !this.contentDOM.contains(m.target);
  }
}

/** The head of a form, Forms and Change history: AEGIS fills them in from the record. A page end inside one is put here, not in the text. */
export class AutoView implements NodeView {
  dom = el("section", "sec auto");
  private body: HTMLElement | null = null;
  private key: keyof Auto;
  private no = "";
  private shown = "";
  private fills: Fills;
  constructor(node: Node, decorations: readonly Decoration[], fills: Fills) {
    this.fills = fills;
    this.key = node.type.name as keyof Auto;
    this.dom.dataset.key = this.key;
    this.dom.contentEditable = "false";
    this.update(node, decorations);
  }
  update(node: Node, decorations: readonly Decoration[]): boolean {
    if (node.type !== N[this.key]) return false;
    // A policy or a manual without forms has no such section.
    const part = partOf(decorations), html = part ? this.fills.auto[this.key] : "";
    if ((part?.no ?? "") === this.no && html === this.shown) return true;
    this.no = part?.no ?? "";
    this.shown = html;
    this.body = null;
    this.dom.replaceChildren();
    if (this.key === "head") {
      this.dom.innerHTML = html;
      this.body = this.dom.querySelector<HTMLElement>(".in");
    } else if (part) {
      this.dom.append(headOf(part));
      this.body = this.dom.appendChild(el("div", "in"));
      this.body.innerHTML = html;
    }
    return true;
  }
  /** Puts the page ends that fall inside this section, in place of the ones it had. */
  end(ends: PageEnd[]): void {
    this.body?.querySelectorAll(".gap").forEach((g) => g.remove());
    open(ends);
  }
  ignoreMutation(): boolean {
    return true;
  }
}

/** Ruled lines to write on (DC-43), drawn one by one as on the paper. */
export class LinesView implements NodeView {
  dom = el("div", "wls");
  constructor(node: Node) {
    this.dom.title = "Lines to write on. Press them to have more or fewer";
    this.update(node);
  }
  update(node: Node): boolean {
    if (node.type !== N.lines) return false;
    while (this.dom.children.length > node.attrs.n) this.dom.lastElementChild!.remove();
    while (this.dom.children.length < node.attrs.n) this.dom.append(el("i"));
    return true;
  }
  ignoreMutation(): boolean {
    return true;
  }
}

/** The number of another step: written by AEGIS, from the step itself (DC-37). */
export class RefView implements NodeView {
  dom = el("span", "ref");
  private node: Node;
  constructor(node: Node, decorations: readonly Decoration[]) {
    this.node = node;
    this.update(node, decorations);
  }
  update(node: Node, decorations: readonly Decoration[]): boolean {
    if (node.type !== N.ref || node.attrs.to !== this.node.attrs.to) return false;
    this.node = node;
    const says = (decorations.find((d) => "says" in d.spec)?.spec.says as string | undefined) || "?";
    if (this.dom.textContent !== says) this.dom.textContent = says;
    this.dom.classList.toggle("gone", says === "?");
    this.dom.title = says === "?" ? "The step this named is no longer in the text" : "AEGIS writes this number. Ctrl and a click goes to the step";
    return true;
  }
  ignoreMutation(): boolean {
    return true;
  }
}

/** A picture, as wide as its author makes it: its corner is dragged, or the picture's own tools size it. */
export class PictureView implements NodeView {
  dom = el("figure", "im");
  private img = el("img");
  private box = el("span", "imb");
  private handle = el("i", "imh noprint");
  private node: Node;
  private fills: Fills;
  constructor(node: Node, view: EditorView, getPos: () => number | undefined, fills: Fills) {
    this.node = node;
    this.fills = fills;
    this.img.alt = "";
    this.img.draggable = false;
    this.img.addEventListener("load", fills.moved);
    this.img.addEventListener("error", () => this.dom.classList.add("nopic"));
    this.handle.title = "Drag to make the picture larger or smaller";
    this.box.append(this.img, this.handle);
    this.dom.append(this.box);
    this.handle.addEventListener("pointerdown", (e) => {
      if (!view.editable) return;
      e.preventDefault();
      e.stopPropagation();
      const x0 = e.clientX, full = this.dom.getBoundingClientRect().width, w0 = this.node.attrs.w as number, k = this.node.attrs.align === "center" ? 2 : 1;
      let w = w0;
      const move = (m: PointerEvent) => {
        w = Math.round(Math.max(8, Math.min(100, w0 + ((m.clientX - x0) * k * 100) / full)));
        this.box.style.width = `${w}%`;
      };
      const up = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        const pos = getPos();
        if (pos === undefined) return;
        const tr = view.state.tr.setNodeAttribute(pos, "w", w);
        view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
    });
    this.update(node);
  }
  update(node: Node): boolean {
    if (node.type !== N.image) return false;
    this.node = node;
    const src = this.fills.picture(node.attrs.sha);
    if (this.img.getAttribute("src") !== src) {
      this.dom.classList.remove("nopic");
      this.img.src = src;
    }
    this.img.style.aspectRatio = String(node.attrs.r);
    this.box.style.width = `${node.attrs.w}%`;
    this.dom.dataset.align = node.attrs.align;
    return true;
  }
  stopEvent(e: Event): boolean {
    return e.target === this.handle;
  }
  ignoreMutation(): boolean {
    return true;
  }
}
