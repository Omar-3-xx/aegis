import Link from "next/link";
import type { ReactNode } from "react";
import { recordsLike, type About } from "@/lib/record-knows";
import { APPROVER, hadHand, isApprover, isEnded, isQuality, journalOfRecord, KIND, QUALITY, recordHref, stateName, type Next, type QaRecord } from "@/lib/quality-record";
import type { Db } from "@/lib/store/db";
import { cairoDay, showDate } from "@/lib/time";
import { can, type User } from "@/lib/users";
import { Road, Section, type Step } from "./bar";
import { Reveal } from "./client";
import { Day, Lines, StateTag } from "./quality-forms";
import { Summary } from "./record-summary";
import { clock } from "./step-parts";

/**
 * QR-01: one page for a record, whatever its kind. How far it has come stands at the head; in the middle, what the person
 * reading it has to do now, with its form open; under it, what happened so far; beside it, what AEGIS knows. Everything else
 * is kept on the same page, folded. Who may do what is decided by the domain, never here.
 */
export type RecordPart = { id: string; label: string; body: ReactNode };
/** One thing that waits for the person reading, and the part of the page it is done in. */
export type Wait = { key: string; what: string; tab: string; due: string | null; late: boolean };
export type Turn = { of: Wait; /** Its form, or null where it has none of its own. */ body: ReactNode | null; /** The part of the page its form is the whole of, which is then not folded below as well; null when it is only a piece of one. */ part: string | null; after: Wait[] };

/** What waits for this person, the nearest day first: the first is their turn, the others are named after it. A page whose form is not the part it is done in says which part it is, so nothing else in that part is lost. */
export function turnOf(waits: Wait[], body: (w: Wait) => ReactNode, part: (w: Wait) => string | null = (w) => w.tab): Turn | null {
  const [of, ...after] = [...waits].sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"));
  return of ? { of, body: body(of), part: part(of), after } : null;
}
/** Whoever had a hand in a record never approves it (AC-08), so its approval is never called their turn. */
export const waitsOf = <D extends { key: string; what: string; tab: string; due: string | null; done: string | null; late: boolean; part?: string }>(user: User, r: QaRecord, duties: D[], mine: (d: D) => boolean): Wait[] => duties.filter((d) => !d.done && mine(d) && !(d.part === "approver" && hadHand(r, user.id))).map((d) => ({ key: d.key, what: d.what, tab: d.tab, due: d.due ? cairoDay(d.due) : null, late: d.late }));
/** A record with no clock of its own, a CAPA or a change: its next step waits for one person, for Quality, or for an approver. */
export function nextWaits(user: User, r: QaRecord, next: Next | null): Wait[] {
  if (!next) return [];
  const mine = next.whoId ? next.whoId === user.id : next.who === APPROVER ? isApprover(user, r) && !hadHand(r, user.id) : next.who === QUALITY && isQuality(user);
  return mine ? [{ key: next.tab, what: next.what, tab: next.tab, due: next.due, late: next.late }] : [];
}

const FIRST = 5;
/** So much of what happened is read under the title; the rest is one press away, in the part of the page that keeps it. */
const SAID = 600;
const WHERE: Record<QaRecord["kind"], string> = { deviation: "report", complaint: "facts", nonconformance: "report", capa: "details", change: "request", audit: "prepare", recall: "decision", release: "batch" };
function WhatItIs({ r }: { r: QaRecord }) {
  const all = r.details.trim();
  if (!all) return null;
  const cut = all.length > SAID ? `${all.slice(0, SAID).replace(/\s+\S*$/, "")} …` : all;
  return <div className="what-it-is"><p dir="auto">{cut}</p>{cut === all ? null : <p className="small"><Link href={recordHref(r, WHERE[r.kind])}>Read all of it</Link></p>}</div>;
}

export function RecordPage({ store, user, r, kind, road, next, turn, parts, open, about = [], knows = [], alert, paper, summary, untold }: {
  store: Db; user: User; r: QaRecord;
  /** Its class, in words, after the name of its kind. */
  kind: string;
  road: Step[]; next: Next | null; turn: Turn | null; parts: RecordPart[]; open: string | undefined;
  /** The products and batches it is about. */
  about?: About[];
  knows?: ReactNode[];
  /** What nobody may miss, above everything else: a batch on hold, a plan not approved yet. */
  alert?: ReactNode;
  paper?: string;
  /** What it says in a few lines, read by whoever closes it. */
  summary?: [string, string][];
  /** Why this reader does not read yet what was written: an auditee hears the findings of an audit at its closing meeting (AU-11). */
  untold?: string;
}) {
  const story = journalOfRecord(store, r.id);
  const near = recordsLike(store, user, r, about);
  // The part that is their turn stands open in the middle, so it is not folded below as well.
  const kept = turn?.body ? parts.filter((p) => p.id !== turn.part || turn.part === "steps") : parts;
  const shown = kept.some((p) => p.id === open) ? open : undefined;
  return (
    <>
      <div className="split rec">
        <div>
          <p className="eyebrow">{KIND[r.kind].one} · {kind}</p>
          <h1 className="rec-line">
            <span className="id">{r.number}</span>
            <span>{r.title}</span>
            <StateTag r={r} />
          </h1>
          {untold ? null : <WhatItIs r={r} />}
          {road.length ? <Road steps={road} /> : null}
          {alert}
          {turn ? (
            <section className="first turn" id="turn" aria-label="Your turn">
              <p className="eyebrow">
                Your turn: {turn.of.what}
                {turn.of.due ? <>{turn.of.late ? ", late since " : ", by "}<Day on={turn.of.due} late={turn.of.late} /></> : null}
              </p>
              {summary && turn.of.key === "close" ? <Summary said={summary} /> : null}
              {turn.body ?? <p><Link href={recordHref(r, turn.of.tab)}>Open where it is done</Link></p>}
              {turn.after.length ? (
                <p className="small">
                  After it: {turn.after.map((w, i) => <span key={w.key}>{i ? "; " : ""}<Link href={recordHref(r, w.tab)}>{w.what}</Link>{w.due ? <>, by <Day on={w.due} late={w.late} /></> : null}</span>)}.
                </p>
              ) : null}
            </section>
          ) : next ? (
            <p className="note">
              With <b>{next.who}</b>: {next.what}
              {next.due ? <>{next.late ? ", late since " : ", by "}<Day on={next.due} late={next.late} /></> : null}. Nothing is asked of you.
            </p>
          ) : isEnded(r) ? (
            <p className="note ink">
              <b>
                {stateName(r)} by {r.closer}, {showDate(r.closed_on)}:
              </b>{" "}
              <Lines>{r.conclusion}</Lines>
            </p>
          ) : null}
          <Section title="What Happened So Far">
            {untold ? <p className="muted">{untold}</p> : <ol className="story">
              {story.slice(0, FIRST).map((e) => (
                <li key={e.id}>
                  <time>{clock(e.at)}</time>
                  <div>
                    <b>{e.comment}</b>, {e.by_name}
                    {e.detail ? <div className="small"><Lines>{e.detail.length > 240 ? `${e.detail.slice(0, 240).trimEnd()} …` : e.detail}</Lines></div> : null}
                  </div>
                </li>
              ))}
            </ol>}
            {!untold && story.length > FIRST && parts.some((p) => p.id === "journal") ? <p className="small"><Link href={recordHref(r, "journal")}>All {story.length} entries</Link></p> : null}
          </Section>
        </div>
        <aside className="aside">
          <Section title="What AEGIS Knows" quiet>
            <ul className="lines">
              <li>{r.owner_active ? <>Followed by <b>{r.owner}</b></> : <><b>{r.owner}</b> follows it, and has no active account</>}, opened by {r.opener} on {showDate(r.opened_on)}</li>
              {knows.map((k, i) => <li key={i}>{k}</li>)}
              {near.slice(0, FIRST).map((n) => <li key={n.number}>The same {n.on}: <Link href={n.href}>{n.number}</Link>, {n.open ? "open" : "ended"}. {n.title}</li>)}
              {!near.length && about.some((a) => a.product || a.batch) && can(user, "readEveryIssue") ? <li>No other record in twelve months names what it is about.</li> : null}
              {near.length > FIRST ? <li>And {near.length - FIRST} more.</li> : null}
            </ul>
          </Section>
          {paper || can(user, "readAudit") ? (
            <Section title="Take It Out" quiet>
              <ul className="lines">
                {paper ? <li><Link href={`${recordHref(r)}/paper`}>{paper}</Link>, to print</li> : null}
                {can(user, "readAudit") ? <li><Link href={`/audit?ref=${encodeURIComponent(r.number)}`}>Its audit trail</Link></li> : null}
              </ul>
            </Section>
          ) : null}
        </aside>
      </div>
      <div className="rec-parts">
        {kept.map((p) => (
          <details key={p.id} id={`part-${p.id}`} className="panel part" open={p.id === shown}>
            <summary>{p.label}</summary>
            <div>{p.body}</div>
          </details>
        ))}
      </div>
      {shown ? <Reveal id={`part-${shown}`} /> : null}
    </>
  );
}
