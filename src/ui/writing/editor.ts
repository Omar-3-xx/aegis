import { baseKeymap, chainCommands } from "prosemirror-commands";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { closeHistory, history, redo, redoDepth, undo, undoDepth } from "prosemirror-history";
import { inputRules, undoInputRule } from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { DOMParser as Reader, DOMSerializer, Fragment, Slice, type Node } from "prosemirror-model";
import { splitListItem } from "prosemirror-schema-list";
import { EditorState, NodeSelection, Selection, type Command } from "prosemirror-state";
import { addRowAfter, addRowBefore, deleteTable, fixTables, isInTable, mergeCells, selectedRect, splitCell, tableEditing } from "prosemirror-tables";
import { EditorView } from "prosemirror-view";
import { follow as followLines, lineAt, lineSaying, linesIn, wordsOf } from "@/lib/lines";
import { asForm, asRich, idsIn, linkSteps, NOTHING, richSchema, toFinish, type Rich, type ToFinish } from "@/lib/rich";
import { chrome, flowPages, furnish, GAP_MM, MM, sheetOf, type Measured } from "@/paper/pages.mjs";
import type { PaperPieces } from "@/paper/paper";
import { contentsHtml, sheetClass } from "@/paper/rich-paper";
import {
  align, alignedTo, bold, clearAcross, dropNumber, followWords, guard, indent, inNode, insertBox, insertBreak, insertLines, insertRule, insertSpace, insertTable, isForm, italic, lastCell, lineEnd, linkedFirst, linking,
  linkLine, listAt, M, marked, moreLines, moveBy, N, nameStep, nextCell, numbering, numbersIn, NUMBERS, outdent, putAt, putBlock, sectionAt, selectSection, sizeSpace, startSection, stepsToName, sub, sup, toggleList,
  toggleNote, toggleStep, turnSheet, typeAfter, typed, underHeading, underline, type Place,
} from "./commands";
import { el, hasWords } from "./dom";
import { look } from "./look";
import { goNear, marksIn, marksPlugin, putMarks, readerHand, spotsOn, type Mark, type Picked, type Spot } from "./marks";
import { endPages, PAGES, pagesPlugin } from "./pages-plugin";
import { lose, readPaste, type KeepPicture, type Struck } from "./paste";
import { printable } from "../picture";
import { column, columnDrag, evenColumns, headingRow, hideLines, isHeading, roomForWords, rowHeight, rowLess, tablesIn, TableView } from "./tables";
import { AutoView, LinesView, PictureView, RefView, SectionView, type Fills } from "./views";

/**
 * DC-36 to DC-38: the text of a document, written on the pages it is printed on. This file holds the text and the paper
 * around it; the bars, the panels and the questions beside it are writing-page.tsx, and what is kept and saved is keep.ts.
 *
 * The paper stands in a shadow tree of its own, so it wears the rules of the printed paper and none of the screen's.
 */
/** `go` marks a question whose yes is what the person came for, and loses nothing. */
export type Question = { title: string; text?: string; items?: string[]; no?: string; yes: string; go?: boolean };
export type Part = { no: string; name: string; key: string; page: number };
/** What the bars show: read again after every change, sent on only when something in it is different. */
export type Seen = {
  step: boolean; strong: boolean; em: boolean; underline: boolean; sup: boolean; sub: boolean; ol: boolean; ul: boolean; note: boolean;
  inList: boolean; inTable: boolean; picture: boolean; merge: boolean; split: boolean; heading: boolean; align: string | null; undo: boolean; redo: boolean;
  /** On a form: the paper lies on its side, the table prints no lines, and the space or the lines to write on that are chosen. */
  wide: boolean; bare: boolean; space: boolean; lines: number;
  at: string; page: number; pages: number; parts: Part[]; zoom: number;
};
export type Setup = {
  /** The document's code and the issue: a line copied from another one never points into this one. */
  code: string;
  issueId: number;
  pieces: PaperPieces;
  forms: string[];
  text: Rich;
  mayWrite: boolean;
  /** Keeps a picture in AEGIS. It says why when it cannot. */
  sendPicture: (picture: Blob) => Promise<{ sha: string; width: number; height: number }>;
  say: (text: string) => void;
  ask: (q: Question) => Promise<boolean>;
  /** The forms a pasted SOP lists, by their titles. */
  listed: (titles: string[]) => void;
  seen: (s: Seen) => void;
  /** Every change of the text, at once. */
  changed: () => void;
  /** A moment after the last change: what is not finished yet, and how many words there are. */
  settled: (left: ToFinish[], words: number) => void;
  /** Ctrl+S inside the text. */
  save: () => void;
  notes?: NotesOn;
};
/** DC-40: the comments beside the lines, on a page that has them. */
export type NotesOn = {
  marks: Mark[];
  /** The room the comments take beside the paper. */
  side: () => number;
  /** A press on the words of a comment. */
  press: (id: string) => void;
  /** Where the words of each comment end now. */
  spots: (spots: Spot[]) => void;
  /** For whoever reads the text under review: a line was pressed, or words were dragged over. */
  pick?: (at: Picked) => void;
  /** A press where no comment on a line can stand: a page AEGIS fills in, or the heading of a section. */
  none?: (why: "front" | "head" | "auto") => void;
  /** The arrows went to a line: what it says, for those who hear the page. */
  near?: (words: string) => void;
};
export type Editor = {
  /** The text as it is kept, with how many of its rows or pictures are taller than a page. */
  text: () => Rich;
  /** Another text in its place. With `undo` it is the author's own act, which Undo takes back. */
  load: (text: Rich, undo?: boolean) => void;
  setWriting: (on: boolean) => void;
  /** The paper's own parts, made again: a form was added, a title was corrected. */
  setPieces: (pieces: PaperPieces, forms: string[]) => void;
  do: Record<Act, () => void>;
  table: (rows: number, cols: number) => void;
  pictures: (files: File[]) => void;
  steps: () => { pos: number; label: string; text: string }[];
  nameStep: (pos: number) => void;
  goTo: (pos: number) => void;
  goToPart: (no: string) => void;
  zoom: (by: 1 | -1 | 0) => void;
  /** Puts these comments on the page (or leaves those it has), with the one that is open. */
  marks: (list: Mark[] | undefined, on: string | null) => void;
  toMark: (id: string) => void;
  /** What the words of a comment say now; null when its line was taken out. */
  says: (id: string) => string | null;
  /** Shows a line, by its place or by what it says; null takes the sign away. False when it is not there. */
  toLine: (line: number | string | null) => boolean;
  focus: () => void;
  close: () => void;
};
export type Act =
  | "undo" | "redo" | "step" | "bold" | "italic" | "underline" | "sup" | "sub" | "numbers" | "bullets" | "in" | "out" | "left" | "center" | "right" | "note" | "page" | "up" | "down"
  | "rowAbove" | "rowBelow" | "rowLess" | "columnLeft" | "columnRight" | "columnLess" | "merge" | "split" | "heading" | "even" | "tableLess" | "larger" | "smaller" | "less"
  | "box" | "space" | "lines" | "rule" | "turn" | "spaceLonger" | "spaceShorter" | "spaceToEnd" | "moreLines" | "fewerLines" | "taller" | "shorter" | "bare";

const FACES = ["300 17pt 'Barlow Semi Condensed'", "400 10pt 'Barlow Semi Condensed'", "600 9pt 'Barlow Semi Condensed'", "400 9.6pt 'Source Serif 4'", "italic 400 9.6pt 'Source Serif 4'", "600 10.5pt 'Source Serif 4'"];
/** The room a desk keeps around its paper. */
const EDGE = 28;

/** Opens the text in its place on the page. `desk` is what scrolls, `host` the empty element the paper stands in. */
export function openEditor(desk: HTMLElement, host: HTMLElement, setup: Setup): Editor {
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const from = `${setup.code}:${setup.issueId}`;
  let { pieces, forms } = setup, writing = setup.mayWrite, closed = false;
  /** The sheet the text stands on now: a form may lie on its side (DC-43). */
  const wide = () => !!view.state.doc.attrs.wide, sheet = () => sheetOf(wide()), pitch = () => sheet().h + GAP_MM;
  root.innerHTML = "";
  root.append(el("style", "", look(pieces.css)));
  const room = root.appendChild(el("div", "room")), sizer = room.appendChild(el("div", "sizer")), scale = sizer.appendChild(el("div", "scale"));
  const front = scale.appendChild(el("div", "front")), paper = scale.appendChild(el("div", "paper"));
  const sheets = paper.appendChild(el("div", "sheets")), place = paper.appendChild(el("div", "text"));
  front.addEventListener("click", () => (setup.notes?.none ? setup.notes.none("front") : setup.say("AEGIS fills in this page by itself: the code, the names, the dates and the contents.")));

  // ── The text ──
  const fills: Fills = {
    auto: pieces.auto,
    picture: (sha) => pictureAt(setup.code, sha),
    moved: () => dirty(),
    startTable: (key) => {
      if (writing) startSection(view, key);
      view.focus();
    },
  };
  const autos = new Map<Element, AutoView>();
  let marks = setup.notes?.marks ?? [];
  const stateOf = (doc: Node) => {
    const s = EditorState.create({
      doc,
      plugins: [
        inputRules({ rules: typed }), keys, keymap(baseKeymap), columnDrag(), tableEditing(), history({ newGroupDelay: 600 }), dropCursor({ color: "#C23A1E", width: 2 }), gapCursor(),
        guard({ mayWrite: () => writing, say: setup.say }), numbering(() => forms.length > 0), linking(), pagesPlugin(() => dirty(true)),
        ...(setup.notes ? [marksPlugin(() => marks)] : []),
      ],
    });
    // A table that came with a hole in it is made whole before anyone writes in it.
    const fixed = fixTables(s);
    return fixed ? s.apply(fixed.setMeta("addToHistory", false).setMeta("mend", true)) : s;
  };

  /** Runs a tool. One that cannot be used here says why. */
  const use = (work: () => string | void) => () => {
    if (!writing) return setup.say("This text is open for reading here.");
    const why = work();
    if (why) setup.say(why);
    view.focus();
  };
  const command = (cmd: Command) => use(() => void cmd(view.state, view.dispatch, view));

  // Tab belongs to the lists and the tables. Esc sets it free, so nobody who writes without a mouse is shut in the text.
  let leaving = false;
  const tab = (...own: Command[]): Command => (s, d, v) => {
    if (leaving || !writing) return false;
    if (!chainCommands(...own)(s, d, v)) setup.say("Tab works in lists and tables. To leave the text press Esc, then Tab. Alt+F10 goes to the tools.");
    return true;
  };
  const did = (work: () => void): Command => () => (work(), true);
  const keys = keymap({
    Escape: did(() => {
      leaving = true;
      setup.say("Tab now goes on to the next button, and Shift+Tab goes back. Alt+F10 goes to the tools.");
    }),
    "Mod-z": undo, "Mod-y": redo, "Shift-Mod-z": redo, "Mod-b": bold, "Mod-i": italic, "Mod-u": underline, "Mod-a": selectSection,
    "Mod-Alt-1": did(() => tools.step()), "Shift-Alt-ArrowUp": did(() => tools.up()), "Shift-Alt-ArrowDown": did(() => tools.down()), "Mod-Enter": did(() => tools.page()), "Mod-s": did(setup.save), "Shift-Enter": lineEnd,
    Tab: tab(nextCell, linkedFirst(indent)), "Shift-Tab": tab(lastCell, linkedFirst(outdent)), Enter: chainCommands(underHeading, splitListItem(N.list_item)),
    Backspace: chainCommands(undoInputRule, clearAcross, dropNumber), Delete: clearAcross,
  });

  const waiting = new Set<Place>();
  let follow = false, queued = 0, settle = 0, said = "";

  const view: EditorView = new EditorView(place, {
    state: stateOf(richSchema.nodeFromJSON(setup.text)),
    attributes: (s) => ({ class: `wr ${sheetClass(s.doc)}${setup.notes?.pick ? " rv" : ""}`, spellcheck: setup.notes?.pick ? "false" : "true", lang: "en", role: "textbox", "aria-multiline": "true", "aria-label": `The text of ${setup.code}`, ...(setup.notes?.pick ? { tabindex: "0", "aria-readonly": "true" } : {}) }),
    nodeViews: {
      section: (n, _v, _g, deco) => new SectionView(n, deco, fills),
      head: (n, _v, _g, deco) => auto(new AutoView(n, deco, fills)),
      forms: (n, _v, _g, deco) => auto(new AutoView(n, deco, fills)),
      history: (n, _v, _g, deco) => auto(new AutoView(n, deco, fills)),
      table: (n) => new TableView(n),
      image: (n, v, g) => new PictureView(n, v, g, fills),
      lines: (n) => new LinesView(n),
      ref: (n, _v, _g, deco) => new RefView(n, deco),
    },
    scrollMargin: { top: 40, bottom: 60, left: 0, right: 0 }, scrollThreshold: { top: 40, bottom: 60, left: 0, right: 0 },
    editable: () => writing,
    dispatchTransaction(tr) {
      const { state, transactions } = view.state.applyTransaction(tr);
      followWords(waiting, transactions);
      const other = state.doc !== view.state.doc;
      view.updateState(state);
      if (other) {
        setup.changed();
        settleSoon();
      }
      if (!tr.getMeta(PAGES)) show();
    },
    handleTextInput(v, _from, _to, text) {
      if (typeAfter(v, text)) return true;
      if (v.state.selection.empty || !clearAcross(v.state)) return false;
      clearAcross(v.state, v.dispatch);
      v.dispatch(v.state.tr.insertText(text));
      return true;
    },
    handleClickOn(_v, _pos, node, _at, e) {
      if (node.type !== N.ref || !(e.ctrlKey || e.metaKey)) return false;
      view.state.doc.descendants((c, pos) => {
        if (c.attrs.id === node.attrs.to) goTo(pos + 1);
        return true;
      });
      return true;
    },
    handleDOMEvents: {
      keydown(_v, e) {
        if (!["Tab", "Shift", "Escape"].includes(e.key)) leaving = false;
        return false;
      },
      mousedown: () => (leaving = false),
      blur: () => (leaving = false),
      click(_v, e) {
        const mark = setup.notes && !setup.notes.pick && (e.composedPath()[0] as Element).closest?.("[data-nt]");
        if (mark) setup.notes!.press(mark.getAttribute("data-nt")!);
        return false;
      },
      paste(v, e) {
        const html = e.clipboardData?.getData("text/html") ?? "", own = /data-pm-slice/.test(html);
        if (!v.editable || (own ? !foreign(html) : !hasWords(html))) return false;
        e.preventDefault();
        void bring(html, e.clipboardData!.getData("text/rtf"), own);
        return true;
      },
    },
    // The dots and the boxes of a form that is pasted are spaces to write in and boxes to tick, as in one that is read from a file.
    transformPasted(slice, v) {
      if (!isForm(v.state) || !slice.content.firstChild?.isBlock) return slice;
      const list = asForm(slice.content.content as Node[], true);
      return new Slice(Fragment.from(list), list[0].isLeaf ? 0 : slice.openStart, list.at(-1)!.isLeaf ? 0 : slice.openEnd);
    },
    transformPastedHTML: (html) => (/data-pm-slice/.test(html) ? ownWords(html) : html),
    clipboardSerializer: copier(),
    // A picture by itself.
    handlePaste(v, e) {
      const files = picturesOf(e.clipboardData);
      if (!files.length || !v.editable || hasWords(e.clipboardData?.getData("text/html") ?? "")) return false;
      void insertPictures(files);
      return true;
    },
    handleDrop(v, e, _slice, moved) {
      const files = Array.from(e.dataTransfer?.files ?? []), html = e.dataTransfer?.getData("text/html") ?? "";
      if (moved || !v.editable || (!files.length && (/data-pm-slice/.test(html) || !hasWords(html)))) return false;
      e.preventDefault();
      const at = v.posAtCoords({ left: e.clientX, top: e.clientY });
      if (at) v.dispatch(v.state.tr.setSelection(Selection.near(v.state.doc.resolve(at.pos))));
      if (files.length) void insertPictures(files);
      else void bring(html, "", false);
      return true;
    },
  });
  function auto(v: AutoView): AutoView {
    autos.set(v.dom, v);
    return v;
  }

  // ── The pages ──
  /** `fronts` counts the pages before the text: the cover and the control page. A form has none. */
  let measured: Measured | null = null, fit = true, zoom = 1, sized = 1, fronts = 0, names = "", around = "", tallSaid = 0;
  function dirty(byTyping = false) {
    if (byTyping) follow = true;
    if (!queued && !closed) queued = requestAnimationFrame(() => {
      queued = 0;
      layout();
    });
  }
  function layout() {
    if (closed) return;
    measured = endPages(view, zoom, follow, (section, ends) => autos.get(section)?.end(ends));
    follow = false;
    frontPages();
    putSheets(measured);
    if (opening) desk.scrollTop = paperTop();
    if (measured.tall.length > tallSaid) setup.say("One row or picture is taller than a page, so its end would be cut. Make it smaller or split it.");
    if (measured.tall.length !== tallSaid) settleSoon();
    tallSaid = measured.tall.length;
    show();
    tellSpots();
  }
  let stood = "";
  function tellSpots() {
    if (!setup.notes) return;
    const spots = spotsOn(view, desk), sig = JSON.stringify(spots);
    if (sig === stood) return;
    stood = sig;
    setup.notes.spots(spots);
  }
  const blankSheet = () => {
    const t = el("template");
    t.innerHTML = pieces.sheet;
    const pg = t.content.firstElementChild!.cloneNode(true) as HTMLElement;
    pg.classList.remove("wide");
    return pg;
  };
  /** The cover and the control page, which AEGIS fills in. The contents follow the headings of the text. */
  function frontPages() {
    const now = numbersIn(view.state).parts.map((p) => p.name), sig = JSON.stringify(now);
    if (sig === names) return;
    names = sig;
    around = "";
    const cover = el("template"), control = el("div");
    cover.innerHTML = pieces.cover;
    control.innerHTML = pieces.control;
    const toc = control.querySelector("nav.toc");
    if (toc) toc.outerHTML = contentsHtml(now);
    front.replaceChildren(...cover.content.children);
    const drawn = front.querySelector(".cv-chrome");
    if (drawn) drawn.innerHTML = chrome(pieces.look, 0, true);
    if (control.children.length) flowPages(Array.from(control.children), () => front.appendChild(blankSheet())).forEach((pg) => (pg.dataset.no = pg._sec.no));
    fronts = front.children.length;
  }
  function putSheets(m: Measured) {
    const total = m.pages + fronts, side = wide(), sig = JSON.stringify([total, m.starts, side]);
    if (sig !== around) {
      around = sig;
      while (sheets.children.length > m.pages) sheets.lastElementChild!.remove();
      while (sheets.children.length < m.pages) sheets.append(blankSheet());
      Array.from(sheets.children as HTMLCollectionOf<HTMLElement>).forEach((pg, i) => {
        pg.classList.toggle("wide", side);
        pg.style.top = `${i * pitch()}mm`;
      });
      const control = [...front.querySelectorAll(":scope > .page:not(.cover)")], first = total - m.pages - control.length + 1;
      const all = [...control.map(() => ({ no: "00", name: "Document control" })), ...m.starts];
      [...control, ...sheets.children].forEach((pg, i) => furnish(pg, pieces.look, { ...all[i], page: i + first, total, frac: (i + 1) / all.length }));
      paper.style.height = `${m.pages * pitch() - GAP_MM}mm`;
      size();
    }
    for (const a of front.querySelectorAll<HTMLElement>(".tp")) a.textContent = String((m.pageOf.get(a.dataset.for!) ?? 0) + fronts + 1).padStart(2, "0");
  }
  function size() {
    const { w } = sheet();
    if (fit) zoom = Math.max(0.3, Math.min(1.3, (desk.clientWidth - (setup.notes?.side() ?? 0) - EDGE) / (w * MM)));
    scale.style.width = `${w}mm`;
    scale.style.transform = `scale(${zoom})`;
    sizer.style.width = `${w * MM * zoom}px`;
    sizer.style.height = `${scale.offsetHeight * zoom}px`;
    // The line you were reading stays where it was when the page gets larger or smaller.
    if (zoom !== sized) desk.scrollTop *= zoom / sized;
    sized = zoom;
  }

  // ── What the bars show ──
  let showing = 0;
  function show() {
    if (!showing) showing = requestAnimationFrame(() => {
      showing = 0;
      if (closed) return;
      const now = seenNow(), sig = JSON.stringify(now);
      if (sig !== said) {
        said = sig;
        setup.seen(now);
      }
    });
  }
  function seenNow(): Seen {
    const s = view.state, table = isInTable(s), list = listAt(s)?.node.type, pageOf = measured?.pageOf, chosen = s.selection instanceof NodeSelection ? s.selection.node : null;
    const pages = measured?.pages ?? 1, read = writing ? null : readNow();
    let page = 0;
    try {
      if (!read) page = Math.floor((view.coordsAtPos(s.selection.head).top - paper.getBoundingClientRect().top) / zoom / (pitch() * MM));
    } catch {
      // The cursor stands nowhere yet.
    }
    return {
      step: inNode(s, N.step), strong: marked(s, M.strong), em: marked(s, M.em), underline: marked(s, M.underline), sup: marked(s, M.sup), sub: marked(s, M.sub),
      ol: list === N.ordered_list, ul: list === N.bullet_list, note: inNode(s, N.note), inList: !!list, inTable: table,
      picture: chosen?.type === N.image, space: chosen?.type === N.blank, lines: chosen?.type === N.lines ? chosen.attrs.n : 0, wide: wide(), bare: table && !!selectedRect(s).table.attrs.bare,
      merge: table && mergeCells(s), split: table && splitCell(s), heading: table && isHeading(selectedRect(s).table),
      align: alignedTo(s), undo: undoDepth(s) > 0, redo: redoDepth(s) > 0,
      at: read ? read.at : (numbersIn(s).parts.findLast((p) => p.pos <= s.selection.from)?.no ?? ""),
      page: read ? read.page : Math.max(0, Math.min(pages - 1, page)) + fronts + 1, pages: pages + fronts,
      parts: numbersIn(s).parts.map((p) => ({ no: p.no, name: p.name, key: p.key, page: (pageOf?.get(p.no) ?? 0) + fronts + 1 })), zoom: Math.round(zoom * 100),
    };
  }
  /** Whoever only reads has no cursor: the page and the section are those the desk stands at. */
  function readNow(): { page: number; at: string } {
    const y = desk.getBoundingClientRect().top + desk.clientHeight * 0.4, above = (e: Element) => e.getBoundingClientRect().top <= y;
    return { page: Math.max(1, [...front.children, ...sheets.children].filter(above).length), at: Array.from(view.dom.querySelectorAll<HTMLElement>("[data-sec]")).findLast(above)?.dataset.sec ?? "" };
  }
  const scrolled = () => {
    if (!writing) show();
  };
  desk.addEventListener("scroll", scrolled, { passive: true });
  const withTall = () => N.doc.create({ ...view.state.doc.attrs, tall: measured?.tall.length ?? 0 }, view.state.doc.content);
  /** The author's own words: the headings of a table that the template gives are not. */
  const words = () => {
    let n = 0;
    view.state.doc.descendants((node) => {
      if (node.isTextblock) n += (node.textBetween(0, node.content.size, " ", " ").match(/\S+/g) ?? []).length;
      return node.type !== N.table_header;
    });
    return n;
  };
  function settleSoon() {
    clearTimeout(settle);
    settle = window.setTimeout(() => {
      if (!closed) setup.settled(toFinish(withTall(), { code: setup.code, forms }, numbersIn(view.state)), words());
    }, 350);
  }

  // ── Pictures ──
  async function keepOne(blob: Blob): Promise<{ sha: string; r: number; w: number }> {
    const { blob: small, width, height } = await printable(blob), got = await setup.sendPicture(small);
    return { sha: got.sha, r: Number((got.width / got.height || width / height).toFixed(5)), w: Math.max(15, Math.min(100, Math.round((width / (sheet().text * MM)) * 100))) };
  }
  const keepOrNull: KeepPicture = async (blob) => {
    try {
      return await keepOne(blob);
    } catch {
      return null;
    }
  };
  async function insertPictures(files: File[]) {
    const { from: a, to: b } = view.state.selection, at = { from: a, to: b };
    waiting.add(at);
    for (const f of files) {
      if (!f.type.startsWith("image/")) {
        setup.say("Only a picture can go here: PNG, JPEG, GIF, WebP or SVG.");
        continue;
      }
      try {
        const got = await keepOne(f);
        if (closed) return;
        const put = putBlock(view.state, N.image.create({ sha: got.sha, r: got.r, w: got.w }), true, view.state.doc.resolve(at.to));
        if (!put) continue;
        view.dispatch(put.tr.setSelection(NodeSelection.create(put.tr.doc, put.at)).scrollIntoView());
        at.from = at.to = put.at + 1;
      } catch (error) {
        setup.say(error instanceof Error && error.message ? error.message : "This picture could not be read.");
      }
    }
    waiting.delete(at);
    view.focus();
  }

  // ── Copied words ──
  /** What is copied carries where it comes from, and the number of each step it names, so it reads right anywhere. */
  function copier(): DOMSerializer {
    const nodes = DOMSerializer.nodesFromSchema(richSchema), id = (n: Node) => (n.attrs.id ? { "data-id": n.attrs.id as string, "data-from": from } : {});
    return new DOMSerializer({
      ...nodes,
      step: (n) => ["h3", { class: "st", ...id(n) }, 0],
      list_item: (n) => ["li", id(n), 0],
      ref: (n) => ["span", { class: "ref", "data-to": n.attrs.to, "data-from": from }, numbersIn(view.state).of.get(n.attrs.to) ?? "?"],
      image: (n) => ["img", { "data-sha": n.attrs.sha, "data-w": String(n.attrs.w), "data-r": String(n.attrs.r), "data-align": n.attrs.align, "data-from": from, src: new URL(pictureAt(setup.code, n.attrs.sha), location.href).href, alt: "" }],
    }, DOMSerializer.marksFromSchema(richSchema));
  }
  /** A picture of another document is not one of this document's until it is brought over. */
  const foreignPictures = (d: Document) => Array.from(d.querySelectorAll("img[data-sha]")).filter((i) => (i.getAttribute("data-from") ?? "").split(":")[0] !== setup.code);
  const foreign = (html: string) => foreignPictures(new DOMParser().parseFromString(html, "text/html")).length > 0;
  /** Words copied from another document: the number they name stays as words, for it points at nothing here. */
  function ownWords(html: string): string {
    const d = new DOMParser().parseFromString(html, "text/html");
    for (const e of d.querySelectorAll("[data-from]")) {
      if (e.getAttribute("data-from") === from) continue;
      if (e.matches(".ref")) e.replaceWith(e.textContent ?? "");
      else e.removeAttribute("data-id");
    }
    return d.body.innerHTML;
  }
  async function bring(html: string, rtf: string, own: boolean) {
    const { from: a, to: b } = view.state.selection, at = { from: a, to: b };
    const into = isInTable(view.state) ? "" : (sectionAt(view.state.selection.$from)?.key ?? "");
    waiting.add(at);
    try {
      if (own) {
        const d = new DOMParser().parseFromString(html, "text/html");
        for (const img of foreignPictures(d)) {
          const code = (img.getAttribute("data-from") ?? "").split(":")[0];
          const answer = code ? await fetch(pictureAt(code, img.getAttribute("data-sha")!)) : null;
          const got = answer?.ok ? await keepOrNull(await answer.blob()) : null;
          if (got) img.setAttribute("data-sha", got.sha);
          else lose(img);
        }
        if (!closed) pasteAt(at, d.body.innerHTML);
        return;
      }
      const slow = window.setTimeout(() => setup.say("Bringing in what you copied, with its pictures…"), 900);
      const got = await readPaste(html, rtf, into, keepOrNull, idsIn(view.state.doc));
      clearTimeout(slow);
      if (closed) return;
      if (!got.parts) {
        if (got.html) pasteAt(at, got.html);
        await tellChanges(got.tracked);
        if (got.lost) setup.say(lostText(got.lost).trim());
        return;
      }
      await bringWhole(got.parts, got.wore, got.forms, got.tracked, got.lost);
    } catch {
      setup.say("This could not be pasted. Try a smaller part of it.");
    } finally {
      waiting.delete(at);
      if (!closed) view.focus();
    }
  }
  /** Pastes at the place the words were meant for, even when the author has gone on writing somewhere else meanwhile. */
  const pasteAt = (at: Place, html: string) => putAt(view, at, waiting, () => {
    const old = tablesIn(view.state.doc);
    view.pasteHTML(html);
    roomForWords(view, old);
  });
  /** A whole SOP: each part goes to its own section, and what the template writes by itself stays with AEGIS. */
  async function bringWhole(parts: Record<string, HTMLElement>, wore: Map<string, string>, titles: string[], tracked: Struck, lost: number) {
    const n = words();
    if (n && !(await setup.ask({
      title: "Replace your text with the SOP you copied?",
      text: `Each section you copied takes the place of the same section here. This text has ${n.toLocaleString("en")} words now. Undo brings them back while this page stays open.`,
      no: "Keep my text", yes: "Replace it",
    }))) return;
    const kept: string[] = [], reader = Reader.fromSchema(richSchema), sections: Node[] = [];
    let came = 0;
    view.state.doc.forEach((sec) => {
      const part = sec.type === N.section ? parts[sec.attrs.key] : undefined;
      if (part) {
        sections.push(reader.parse(part, { topNode: N.section.create(sec.attrs) }));
        came += 1;
      } else {
        sections.push(sec);
        if (sec.type === N.section && sec.attrs.key in NOTHING === false) kept.push(numbersIn(view.state).parts.find((p) => p.key === sec.attrs.key)?.name ?? "");
      }
    });
    // A line that named another step by the number it had in Word points at that step, whatever number it has here.
    let doc = N.doc.create(view.state.doc.attrs, sections);
    const typedAs = new Map<string, number>();
    doc.descendants((node, pos) => {
      const was = node.attrs.id && wore.get(node.attrs.id);
      if (was) typedAs.set(was, pos);
      return true;
    });
    doc = linkSteps(doc, typedAs, typedAs.size > 0);
    replaceWhole(doc);
    if (titles.length) setup.listed(titles);
    await tellChanges(tracked);
    const whole = came > 4;
    setup.say(`${whole ? `The whole SOP came: ${came}` : came} sections${whole ? "," : " came,"} each in its own place. AEGIS writes the cover and the change history.${whole && kept.length ? ` Not found in what you copied, so left as they were: ${kept.join(", ")}.` : ""}${lostText(lost)} Undo brings the old text back.`);
  }
  function replaceWhole(doc: Node) {
    const tr = closeHistory(view.state.tr).replaceWith(0, view.state.doc.content.size, doc.content);
    if (doc.attrs.wide !== view.state.doc.attrs.wide) tr.setDocAttribute("wide", doc.attrs.wide);
    view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(1), 1)));
    const fixed = fixTables(view.state);
    if (fixed) view.dispatch(fixed);
    roomForWords(view);
    // Another text is read from its first section.
    desk.scrollTop = paperTop();
  }
  const lostText = (n: number) => (!n ? "" : n === 1 ? " One picture did not come: a line in bold says where it was." : ` ${n} pictures did not come: a line in bold says where each one was.`);
  /** What Word had struck does not come; the author reads which words those were, and what else was still open. */
  async function tellChanges({ struck, added, comments }: Struck) {
    const n = struck.length, many = (k: number, one: string, more: string) => `${k} ${k === 1 ? one : more}`;
    if (!n && !added && !comments) return;
    await setup.ask({
      title: n ? `${many(n, "piece of struck text was", "pieces of struck text were")} left out` : "Word had open changes in this text",
      text: [
        n && "These words were struck in Word, so they are not in your text. If one of them should stay, type it again.",
        added && `${many(added, "added piece is", "added pieces are")} in, although nobody accepted ${added === 1 ? "it" : "them"} in Word yet.`,
        comments && `${many(comments, "comment stays", "comments stay")} in Word.`,
      ].filter(Boolean).join(" "),
      items: struck.map((t) => (t.length > 160 ? `${t.slice(0, 157)}…` : t)),
      yes: "Go on",
    });
  }

  // ── The tools ──
  const wider = (by: number) => use(() => {
    const { selection } = view.state;
    if (!(selection instanceof NodeSelection) || selection.node.type !== N.image) return;
    const tr = view.state.tr.setNodeAttribute(selection.from, "w", Math.max(8, Math.min(100, selection.node.attrs.w + by)));
    view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, selection.from)));
  });
  /** The room a chosen space has to the end of its line, in percent of the line: a longer one would fall to the next line. */
  const roomOf = (): number => {
    const e = view.nodeDOM(view.state.selection.from), line = e instanceof Element ? e.closest("p")?.getBoundingClientRect() : null;
    return line ? ((line.right - (e as Element).getBoundingClientRect().left) / line.width) * 100 : 100;
  };
  const spaceBy = (by: 1 | -1 | 0) => use(() => sizeSpace(view, by, roomOf()));
  const tools: Record<Act, () => void> = {
    undo: command(undo), redo: command(redo), step: use(() => (linkLine(view), toggleStep(view))), bold: command(bold), italic: command(italic), underline: command(underline), sup: command(sup), sub: command(sub),
    numbers: use(() => toggleList(view, N.ordered_list)), bullets: use(() => toggleList(view, N.bullet_list)), in: command(linkedFirst(indent)), out: command(linkedFirst(outdent)),
    left: use(() => align(view, null)), center: use(() => align(view, "center")), right: use(() => align(view, "right")), note: use(() => toggleNote(view)), page: use(() => insertBreak(view)),
    up: use(() => moveBy(view, -1)), down: use(() => moveBy(view, 1)),
    rowAbove: command(addRowBefore), rowBelow: command(addRowAfter), rowLess: command(rowLess), columnLeft: command(column("before")), columnRight: command(column("after")), columnLess: command(column("less")),
    merge: command(mergeCells), split: command(splitCell), heading: command(headingRow), even: command(evenColumns), tableLess: command(deleteTable),
    larger: wider(10), smaller: wider(-10), less: use(() => view.dispatch(view.state.tr.deleteSelection())),
    box: use(() => insertBox(view)), space: use(() => insertSpace(view)), lines: use(() => insertLines(view)), rule: use(() => insertRule(view)), turn: use(() => turnSheet(view)),
    spaceLonger: spaceBy(1), spaceShorter: spaceBy(-1), spaceToEnd: spaceBy(0), moreLines: use(() => moreLines(view, 1)), fewerLines: use(() => moreLines(view, -1)),
    taller: command(rowHeight(1)), shorter: command(rowHeight(-1)), bare: command(hideLines),
  };
  const paperTop = () => paper.getBoundingClientRect().top - desk.getBoundingClientRect().top + desk.scrollTop - EDGE / 2;
  function goTo(pos: number) {
    const { doc } = view.state;
    view.dispatch(view.state.tr.setSelection(Selection.near(doc.resolve(Math.max(0, Math.min(pos, doc.content.size))), 1)).scrollIntoView());
    view.focus();
  }

  const watch = new ResizeObserver(() => {
    if (fit) size();
    dirty();
  });
  watch.observe(desk);
  const fontsCame = () => dirty();
  document.fonts.addEventListener("loadingdone", fontsCame);
  const letGo = setup.notes?.pick
    ? readerHand(view, {
        pick(at) {
          getSelection()?.removeAllRanges();
          setup.notes!.pick!(at);
        },
        press: setup.notes.press, none: (why) => setup.notes!.none?.(why), near: (l) => setup.notes!.near?.(`${l.place}: ${l.text}`),
      })
    : null;
  // It opens on the first section: the pages before it are AEGIS's own. It stays there while its faces arrive, until somebody does something.
  let opening = true;
  const opened = () => (opening = false), acts = ["wheel", "pointerdown", "click", "keydown"];
  for (const act of acts) window.addEventListener(act, opened, true);
  size();
  layout();
  settleSoon();
  void Promise.all(FACES.map((f) => document.fonts.load(f))).then(() => dirty(), () => undefined);

  return {
    text: () => asRich(withTall()),
    load(text, byAuthor = false) {
      const doc = richSchema.nodeFromJSON(text);
      if (byAuthor) replaceWhole(doc);
      else {
        // The comments go with their lines to the text that came.
        const was = marksIn(view), at = was.length ? followLines(linesIn(view.state.doc), linesIn(doc), was) : [];
        marks = was.flatMap((m, i) => (at[i] ? [{ id: m.id, ...at[i] }] : []));
        view.updateState(stateOf(doc));
        dirty();
        settleSoon();
        show();
      }
    },
    setWriting(on) {
      writing = on;
      view.setProps({ editable: () => writing });
      room.classList.toggle("reading", !on);
      show();
    },
    setPieces(next, own) {
      pieces = next;
      forms = own;
      fills.auto = next.auto;
      names = around = "";
      sheets.replaceChildren();
      view.dispatch(view.state.tr.setMeta(NUMBERS, true).setMeta("addToHistory", false));
      dirty();
      settleSoon();
    },
    do: tools,
    table: (rows, cols) => use(() => insertTable(view, rows, cols))(),
    pictures: (files) => void insertPictures(files),
    steps: () => stepsToName(view.state),
    nameStep: (pos) => use(() => nameStep(view, pos))(),
    goTo,
    goToPart(no) {
      const part = numbersIn(view.state).parts.find((p) => p.no === no);
      if (!part) return;
      const at = Selection.near(view.state.doc.resolve(part.pos + 1), 1);
      if (!view.state.doc.nodeAt(part.pos)?.isAtom) view.dispatch(view.state.tr.setSelection(at));
      view.focus();
      view.dom.querySelector(`[data-sec="${no}"]`)?.scrollIntoView({ block: "start" });
    },
    zoom(by) {
      fit = !by;
      if (by) zoom = Math.max(0.3, Math.min(2, Math.round(zoom * 10 + by) / 10));
      size();
      dirty();
      show();
    },
    marks(list, on) {
      putMarks(view, list, on);
      // At once: a card without its place stands at the head of the page, and the first letter typed in it would scroll there.
      tellSpots();
      dirty();
    },
    toMark(id) {
      const at = spotsOn(view, desk).find((s) => s.id === id);
      if (at) desk.scrollTo({ top: at.y - desk.clientHeight * 0.4 });
    },
    says(id) {
      const at = marksIn(view).find((m) => m.id === id), n = numbersIn(view.state), line = at && lineAt(linesIn(view.state.doc, n), at.from, at.to);
      return at && line ? wordsOf(line, at, n) : null;
    },
    toLine(line) {
      const at = typeof line === "string" ? lineSaying(linesIn(view.state.doc, numbersIn(view.state)), line)?.from : line;
      goNear(view, at ?? null);
      return at !== undefined && at !== null;
    },
    focus: () => view.focus(),
    close() {
      closed = true;
      letGo?.();
      desk.removeEventListener("scroll", scrolled);
      watch.disconnect();
      document.fonts.removeEventListener("loadingdone", fontsCame);
      for (const act of acts) window.removeEventListener(act, opened, true);
      clearTimeout(settle);
      view.destroy();
      root.innerHTML = "";
    },
  };
}

const pictureAt = (code: string, sha: string) => `/documents/${encodeURIComponent(code)}/picture/${sha}`;
const picturesOf = (d: DataTransfer | null) => Array.from(d?.files ?? []).filter((f) => f.type.startsWith("image/"));
