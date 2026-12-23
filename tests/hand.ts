import { history } from "prosemirror-history";
import type { Node } from "prosemirror-model";
import { EditorState, NodeSelection, TextSelection, type Command, type Transaction } from "prosemirror-state";
import { tableEditing } from "prosemirror-tables";
import { plainOf } from "../src/lib/rich.ts";
import { guard, linking, numbering } from "../src/ui/writing/commands.ts";

/** A hand on a text, as the writing page has it, without a screen. */
export function handOn(doc: Node, mayWrite = true) {
  const said: string[] = [];
  const h = {
    said,
    state: EditorState.create({ doc, plugins: [history(), tableEditing(), guard({ mayWrite: () => mayWrite, say: (t) => said.push(t) }), numbering(() => true), linking()] }),
    dispatch(tr: Transaction) { h.state = h.state.apply(tr); },
    /** Puts the cursor at these words, or right after them. */
    to(words: string, after = false) {
      let pos = -1;
      h.state.doc.descendants((n, p) => {
        if (pos < 0 && n.isText && n.text!.includes(words)) pos = p + n.text!.indexOf(words) + (after ? words.length : 0);
        return true;
      });
      if (pos < 0) throw new Error(`"${words}" is not in the text.`);
      h.dispatch(h.state.tr.setSelection(TextSelection.create(h.state.doc, pos)));
      return h;
    },
    /** Chooses the first box, space, picture or place to write on of this kind. */
    choose(kind: string) {
      const at = h.all(kind)[0];
      if (!at) throw new Error(`There is no ${kind} in the text.`);
      h.dispatch(h.state.tr.setSelection(NodeSelection.create(h.state.doc, at.pos)));
      return h;
    },
    type(words: string) { h.dispatch(h.state.tr.insertText(words)); return h; },
    /** A command of the page, as its button gives it. */
    does: (c: Command) => c(h.state, h.dispatch),
    /** Every part of this kind in the text, in order. */
    all(kind: string): { node: Node; pos: number }[] {
      const out: { node: Node; pos: number }[] = [];
      h.state.doc.descendants((node, pos) => void (node.type.name === kind && out.push({ node, pos })));
      return out;
    },
    steps: () => plainOf(h.state.doc).procedure.map((s) => [s.heading, s.text]),
  };
  return h;
}
