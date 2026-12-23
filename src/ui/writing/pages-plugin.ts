import type { Node } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { headAgain, measure, space, type Measured, type PageEnd } from "@/paper/pages.mjs";

/**
 * DC-38: real pages while the author writes. The text is one document; it is measured as the browser has laid it out, by
 * the same file that cuts the paper (pages.mjs), and a space is put where each page ends.
 */
type End = { pos: number; kind: PageEnd["kind"]; h: number; head: string[] };
type Shown = { set: DecorationSet; sig: string };
export const PAGES = new PluginKey<Shown>("pages");

const decorate = (doc: Node, ends: End[]) => DecorationSet.create(doc, ends.flatMap((b) => {
  const out = [Decoration.widget(b.pos, () => space(b.kind, b.h), { side: -2, key: `gap-${b.kind}-${b.h.toFixed(1)}`, ignoreSelection: true })];
  // A table that goes on: its heading rows are printed again at the head of the next page.
  b.head.forEach((h, i) => out.push(Decoration.widget(b.pos, () => headAgain(h), { side: -1 + i / 100, key: `rep-${i}-${h}`, ignoreSelection: true })));
  return out;
}));

export const pagesPlugin = (typed: () => void) => new Plugin<Shown>({
  key: PAGES,
  state: {
    init: () => ({ set: DecorationSet.empty, sig: "" }),
    apply(tr, was) {
      const m = tr.getMeta(PAGES) as { ends: End[]; sig: string } | undefined;
      if (m) return { set: decorate(tr.doc, m.ends), sig: m.sig };
      return tr.docChanged ? { set: was.set.map(tr.mapping, tr.doc), sig: "" } : was;
    },
  },
  props: { decorations: (s) => PAGES.getState(s)!.set },
  view: () => ({ update: (view, before) => { if (view.state.doc !== before.doc) typed(); } }),
});

/** The place in the text that an element, or a letter of a line, stands at. */
function placeOf(view: EditorView, b: PageEnd): number {
  let el = b.before;
  if (b.text) {
    const ref = b.text.parentElement?.closest(".ref");
    if (!ref) return view.posAtDOM(b.text, b.offset);
    el = ref;
  }
  const up = el!.parentElement!;
  return view.posAtDOM(up, Array.prototype.indexOf.call(up.childNodes, el), 1);
}

/** Measures the text, moves its page ends to where they are now, and says what each page holds. */
export function endPages(view: EditorView, zoom: number, follow: boolean, inAuto: (section: Element, ends: PageEnd[]) => void): Measured {
  const m = measure(view.dom, zoom);
  const ends: End[] = [], auto = new Map<Element, PageEnd[]>();
  for (const s of view.dom.querySelectorAll(":scope > .auto")) auto.set(s, []);
  for (const b of m.breaks) {
    const section = b.before?.closest(".auto");
    if (section && section !== b.before) auto.get(section)!.push(b);
    else ends.push({ pos: placeOf(view, b), kind: b.kind, h: b.h, head: b.head });
  }
  const said = (b: PageEnd) => `${b.kind}:${b.h.toFixed(1)}:${b.head.join().length}:${b.before ? rowOf(b.before) : 0}`;
  const sig = [...ends.map((b) => `${b.pos}:${b.kind}:${b.h.toFixed(1)}:${b.head.join().length}`), ...[...auto.values()].map((l) => l.map(said).join())].join("|");
  if (sig !== PAGES.getState(view.state)!.sig) {
    for (const [section, list] of auto) inAuto(section, list);
    const tr = view.state.tr.setMeta(PAGES, { ends, sig }).setMeta("addToHistory", false);
    if (follow && view.hasFocus()) tr.scrollIntoView();
    view.dispatch(tr);
  }
  return m;
}
/** Which row of its table an element is, not counting the spaces between pages. */
function rowOf(e: Element): number {
  let n = 0;
  for (let x = e.previousElementSibling; x; x = x.previousElementSibling) if (!x.classList.contains("gap")) n += 1;
  return n;
}
