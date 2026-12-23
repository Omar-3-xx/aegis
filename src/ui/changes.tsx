import type { ReactNode } from "react";
import type { Para, Piece, Row } from "@/lib/lines";

const KIND_WORD = { changed: "Changed", added: "Put in", removed: "Taken out", same: "" } as const;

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
export function Changes({ rows, all, show }: { rows: Row[]; all: boolean; show?: { label: string; go: (para: Para) => void } }) {
  let section = "";
  const items: ReactNode[] = [];
  rows.forEach((r, n) => {
    const para = r.kind === "changed" ? r.to : r.para;
    const where = section;
    if (para.heading && r.kind !== "removed") section = `${para.no ? `${para.no} ` : ""}${para.text}`;
    if (!all && r.kind === "same") return;
    items.push(
      <li key={n} className={r.kind}>
        <span className="k">{KIND_WORD[r.kind]}</span>
        <div>
          {!all && where && !para.heading ? <span className="where">{where}</span> : null}
          {r.kind === "changed" ? (
            <Text para={r.to}>
              <Pieces pieces={r.pieces} />
            </Text>
          ) : r.kind === "added" ? (
            <Text para={r.para}>
              <ins>{r.para.text}</ins>
            </Text>
          ) : r.kind === "removed" ? (
            <Text para={r.para}>
              <del>{r.para.text}</del>
            </Text>
          ) : (
            <Text para={r.para}>{r.para.text}</Text>
          )}
          {show && r.kind !== "removed" ? (
            <button type="button" className="go" onClick={() => show.go(para)}>
              {show.label}
            </button>
          ) : null}
        </div>
      </li>,
    );
  });
  return <ol className="cmp">{items}</ol>;
}
