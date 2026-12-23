import Link from "next/link";
import type { ReactNode } from "react";
import { seenReport } from "@/lib/report";
import { LEVEL_SAID, levelOf, reportsOfRecord } from "@/lib/report-sort";
import type { Db } from "@/lib/store/db";
import type { User } from "@/lib/users";

/** What the pages of a report and of the question to Pharmacovigilance share. Server components: no script reaches the browser from here. */

/** The words of a person, as they wrote them, in their own direction, with who and when above them. */
export function Said({ by, children }: { by?: ReactNode; children: string }) {
  return (
    <div className="words">
      {by ? <p className="small muted">{by}</p> : null}
      <p dir="auto" className="said-by">
        {children}
      </p>
    </div>
  );
}

/** RP-04: the reports a record answers, as a line of its facts: the one it was sorted from, and those kept with it since. */
export function cameFrom(db: Db, user: User, recordId: number): [string, ReactNode][] {
  const all = reportsOfRecord(db, recordId);
  if (!all.length) return [];
  return [
    [
      all.length > 1 ? "The reports it answers" : "The report it came from",
      <ul key="r" className="lines">
        {all.map((p) => (
          <li key={p.id}>
            {seenReport(db, user, p.number) ? <Link href={`/report/${p.number}`}>{p.number}</Link> : p.number}
            <span className="t">{p.by}</span>
          </li>
        ))}
      </ul>,
    ],
  ];
}

/** How serious Quality said it was when it was sorted. Whoever classifies the record decides, and may say otherwise. */
export function SortedAs({ db, recordId }: { db: Db; recordId: number }) {
  const sorted = levelOf(db, recordId);
  if (!sorted) return null;
  return (
    <p className="note">
      <b>Sorted as {LEVEL_SAID[sorted.level].name.toLowerCase()}.</b> <bdi>{sorted.words}</bdi>
    </p>
  );
}

/** Loaded with the page, never on scrolling: Pharmacovigilance decides on it, and a page that is printed holds it. */
export function ReportPhoto({ sha, alt }: { sha: string; alt: string }) {
  return (
    <p className="shot">
      <a href={`/files/report/${sha}`} target="_blank" rel="noopener noreferrer">
        <img src={`/files/report/${sha}`} alt={alt} />
      </a>
    </p>
  );
}
