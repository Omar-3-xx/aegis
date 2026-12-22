import type { ReactNode } from "react";
import type { Para, Row } from "@/lib/compare";

const KIND_WORD = { changed: "Changed", added: "Put in", removed: "Taken out", same: "" } as const;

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

/** The rows; with only the changes, each change carries the section it is in. */
export function Changes({ rows, all }: { rows: Row[]; all: boolean }) {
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
              {r.pieces.map((p, i) => (p.kind === "same" ? <span key={i}>{p.text}</span> : p.kind === "del" ? <del key={i}>{p.text}</del> : <ins key={i}>{p.text}</ins>))}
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
        </div>
      </li>,
    );
  });
  return <ol className="cmp">{items}</ol>;
}
