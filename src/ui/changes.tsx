import type { ReactNode } from "react";
import { countAr, type Say } from "@/lib/arabic";
import { countOf } from "@/lib/words";
import { readsAs, saidOnce, type Para, type Piece, type Row } from "@/lib/lines";

const KIND_WORD = { changed: ["Changed", "تغيّر"], added: ["Put in", "أُضيف"], removed: ["Taken out", "حُذف"], same: ["", ""] } as const;

/** A line with the words that went and the words that came. */
export const Pieces = ({ pieces }: { pieces: Piece[] }) => pieces.map((p, i) => (p.kind === "same" ? <span key={i}>{p.text}</span> : p.kind === "del" ? <del key={i}>{p.text}</del> : <ins key={i}>{p.text}</ins>));

function Text({ para, children }: { para: Para; children: ReactNode }) {
  const no = para.no ? <span className="n">{para.no} </span> : null;
  return para.heading ? (
    <b className="h">
      {no}
      {children}
    </b>
  ) : (
    <span>
      {no}
      {children}
    </span>
  );
}

/** The rows; with only the changes, each change carries the section it is in. `show` leads from a change to its line on the page. */
export function Changes({ rows, all, show, say = (en) => en }: { rows: Row[]; all: boolean; show?: { label: string; go: (para: Para) => void }; say?: Say }) {
  // The document is English on every screen; what AEGIS says about its lines is in the reader's language.
  const lang = say("en", "ar"), empty = <span lang={lang}>{say("An empty row of the table", "صف فارغ في الجدول")}</span>;
  let section = "";
  const items: ReactNode[] = [];
  (all ? rows : saidOnce(rows)).forEach((r, n) => {
    const para = r.kind === "changed" ? r.to : r.para;
    const where = section;
    if (para.heading && r.kind !== "removed") section = `${para.no ? `${para.no} ` : ""}${para.text}`;
    if (!all && r.kind === "same") return;
    const [en, ar] = KIND_WORD[r.kind];
    items.push(
      <li key={n} className={r.kind}>
        <span className="k" lang={lang}>{say(en, ar)}</span>
        <div>
          {!all && where && !para.heading ? <span className="where">{where}</span> : null}
          {r.kind === "changed" && r.cells && r.table ? (
            <span lang={lang} dir="auto">
              {say(`The table has ${countOf(r.cells[1], "column")} now. It had ${r.cells[0]}.`, `في الجدول الآن ${countAr(r.cells[1], "عمود واحد", "عمودان", "أعمدة", "عمودًا")}. كان العدد ${r.cells[0]}.`)}
            </span>
          ) : r.kind === "changed" ? (
            <Text para={r.to}>
              <Pieces pieces={r.pieces} />
              {r.cells ? <span className="small muted" lang={lang}> {all && r.cells[0] !== r.cells[1] ? `${countOf(r.cells[1], "cell")} now, ${r.cells[0]} before.` : say("The same words, in other cells of the row.", "نفس الكلام، في خانات أخرى من الصف.")}</span> : null}
            </Text>
          ) : r.kind === "added" ? (
            <Text para={r.para}>
              <ins>{readsAs(r.para.text) || empty}</ins>
            </Text>
          ) : r.kind === "removed" ? (
            <Text para={r.para}>
              <del>{readsAs(r.para.text) || empty}</del>
            </Text>
          ) : (
            <Text para={r.para}>{readsAs(r.para.text) || empty}</Text>
          )}
          {show && r.kind !== "removed" && readsAs(para.text) ? (
            <button type="button" className="go" lang={lang} onClick={() => show.go(para)}>
              {show.label}
            </button>
          ) : null}
        </div>
      </li>,
    );
  });
  return <ol className="cmp">{items}</ol>;
}
