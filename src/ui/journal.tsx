"use client";

import Link from "next/link";
import { useState } from "react";
import type { JournalEntry } from "@/lib/journal";
import { Icon } from "./icons";
import { RefreshButton } from "./refresh";

/** NV-03: the journal of a document: one line an entry, opened one by one or all together. */
export function JournalList({ entries, addHref, auditHref }: { entries: JournalEntry[]; addHref: string | null; auditHref: string }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const all = entries.length > 0 && entries.every((e) => open.has(e.no));
  const toggle = (no: number) => setOpen((was) => {
    const next = new Set(was);
    if (!next.delete(no)) next.add(no);
    return next;
  });
  return (
    <section className="sec">
      <div className="sh">
        <h2 className="ttl">Journal</h2>
        <span className="tools">
          {addHref ? (
            <Link href={addHref} title="Add feedback to the journal" aria-label="Add feedback to the journal">
              <Icon name="plus" size={19} />
            </Link>
          ) : null}
          <RefreshButton />
        </span>
      </div>
      <label className="expand-all noprint">
        <input type="checkbox" checked={all} onChange={() => setOpen(all ? new Set() : new Set(entries.map((e) => e.no)))} />
        Expand All
      </label>
      <div className="tw">
        <table className="t">
          <colgroup>
            <col style={{ width: "3.4rem" }} />
            <col />
            <col style={{ width: "16%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "18%" }} />
            <col style={{ width: "6.5rem" }} />
            <col style={{ width: "5.2rem" }} />
          </colgroup>
          <thead>
            <tr>
              {["No.", "Comment", "Input By", "Passed To", "Date", "Status", "Expand"].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => {
              const shown = open.has(e.no);
              return (
                <tr key={e.no}>
                  <td data-label="No.">{e.no}</td>
                  <td data-label="Comment">
                    <div>
                      {e.comment}
                      {shown ? (
                        <div className="entry small">
                          {e.detail}
                          {e.reason ? <div className="muted">Reason: {e.reason}</div> : null}
                        </div>
                      ) : null}
                    </div>
                  </td>
                  <td data-label="Input By">{e.by}</td>
                  <td data-label="Passed To">{e.passedTo}</td>
                  <td data-label="Date">{e.at}</td>
                  <td data-label="Status">{e.status}</td>
                  <td data-label="Expand">
                    <button type="button" className="exp" aria-expanded={shown} aria-label={`${shown ? "Close" : "Open"} entry ${e.no}`} onClick={() => toggle(e.no)}>
                      <Icon name="page" size={18} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="small">
        <Link href={auditHref}>The full audit trail of this document</Link>
      </p>
    </section>
  );
}
