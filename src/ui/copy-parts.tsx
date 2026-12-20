import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { collectBy, copyLabel, copyNo, needsReviewStamp, STANDS, STAND_TAG, type CopyRow } from "@/lib/copies";
import { printOpen } from "@/lib/copy-work";
import { codeWithVersion, pad } from "@/lib/documents";
import type { Db } from "@/lib/store/db";
import { cairoDay, showDate } from "@/lib/time";
import type { User } from "@/lib/users";
import { Table, Tag, type Column } from "./ui";

/** What the screens of the printed copies share (PC-01 to PC-09). Server components: no script reaches the browser from here. */

/** A copy is always named with its issue: copy 01 of issue 01 and copy 01 of issue 02 are two papers. On a narrow phone
 * the name breaks only between the copy and the issue. */
export const CopyLink = ({ c }: { c: CopyRow }) => (
  <Link className="id" href={`/documents/copies/${c.id}`}>
    {copyLabel(c).split(", ").map((part, i, all) => (
      <Fragment key={i}>
        {i ? " " : null}
        <span className="nobr">{i < all.length - 1 ? `${part},` : part}</span>
      </Fragment>
    ))}
  </Link>
);

/** The day a copy of an old issue should be back, in red once it has passed. */
export function BackBy({ store, c }: { store: Db; c: CopyRow }) {
  const due = collectBy(store, c);
  if (!due) return null;
  const late = due < cairoDay();
  return <span style={late ? { color: "var(--sig)" } : undefined}>{late ? "Was due back" : "Back by"} {showDate(due)}</span>;
}

/** Where a copy stands, and the day it should be back. */
export function Stands({ store, c }: { store: Db; c: CopyRow }) {
  return (
    <>
      <Tag kind={`${STAND_TAG[c.stand]} wrap`}>{STANDS[c.stand]}</Tag>
      <div className="small"><BackBy store={store} c={c} /></div>
      {needsReviewStamp(c) ? <div className="small">Needs the Reviewed stamp</div> : null}
    </>
  );
}

const PLACE: Column<CopyRow> = { label: "Kept at", cell: (c) => <><b>{c.place}</b><div className="small muted">{c.department_name}</div></> };
const HOLDER: Column<CopyRow> = { label: "Kept by", width: "24%", cell: (c) => (c.holder_active ? c.holder : `${c.holder} (left)`) };

/** Copies of one document, or of many when the document is named in the first column. */
export function CopyTable({ store, rows, empty, named }: { store: Db; rows: CopyRow[]; empty: string; named?: boolean }) {
  return (
    <Table
      rows={rows}
      keyOf={(c) => c.id}
      empty={empty}
      columns={[
        { label: "Copy", width: "18%", cell: (c) => <CopyLink c={c} /> },
        ...(named ? [{ label: "Document", width: "28%", cell: (c: CopyRow) => <><Link className="id" href={`/documents/${c.code}`}>{codeWithVersion(c, c.issue_no)}</Link> {c.title}</> }] : []),
        PLACE,
        HOLDER,
        { label: "Stands", width: "20%", cell: (c) => <Stands store={store} c={c} /> },
      ]}
    />
  );
}

/** Copies to tick inside a form, all of them ticked to begin with. */
export function TickCopies({ rows, about }: { rows: CopyRow[]; about?: (c: CopyRow) => ReactNode }) {
  return (
    <div className="checks">
      {rows.map((c) => (
        <label className="check" key={c.id}>
          <input type="checkbox" name="copy" value={c.id} defaultChecked />
          <span>
            <CopyLink c={c} />, {c.place}
            <br />
            <span className="small muted">{about ? about(c) : c.holder}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/** The paper this person has just recorded a print of, for as long as it opens. */
export function OpenPaper({ store, user, copies }: { store: Db; user: User; copies: CopyRow[] }) {
  const open = copies.filter((c) => printOpen(store, user, c.id));
  if (!open.length) return null;
  return (
    <p className="note">
      <a className="btn" href={`/files/copies/${open.map((c) => c.id).join("-")}`} target="_blank" rel="noopener">
        Open the stamped paper
      </a>
      <br />
      <span className="small">
        {open.length === 1 ? copyLabel(open[0]) : new Set(open.map((c) => c.issue_no)).size === 1 ? `Copies ${open.map(copyNo).join(", ")}, issue ${pad(open[0].issue_no, 2)}` : open.map(copyLabel).join("; ")}. It opens for ten minutes after the print is recorded. Print it, give it to the person who keeps it, and ask them to sign for it on their Home.
      </span>
    </p>
  );
}
