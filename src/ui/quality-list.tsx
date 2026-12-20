import Link from "next/link";
import type { ReactNode } from "react";
import { KIND, RECORD_VIEWS, recordHref, type Kind, type Next, type QaAction, type QaRecord, type RecordView } from "@/lib/quality-record";
import { countOf } from "@/lib/words";
import { Section } from "./bar";
import { Icon } from "./icons";
import { Day, StateTag } from "./quality-forms";
import { RefreshButton } from "./refresh";
import { PageHead, Table } from "./ui";

/** What each log is called in the AEGIS head: Quality opens its logs as it opens every other screen of AEGIS. */
const HEADS: Record<Kind, string> = {
  complaint: "complaint", capa: "CAPA", change: "change", recall: "recall", audit: "audit", release: "batch received", nonconformance: "non-conformance report", deviation: "deviation",
};

/** What is asked of a log: the same words in its address and in its form. */
export type Asked = { view?: string; q?: string; weight?: string };

export function readAsked<W extends string>(p: Asked, weights: Record<W, string>) {
  const q = (p.q ?? "").trim().slice(0, 200);
  const view: RecordView = p.view && Object.hasOwn(RECORD_VIEWS, p.view) ? (p.view as RecordView) : q ? "all" : "open";
  const weight = p.weight && Object.hasOwn(weights, p.weight) ? (p.weight as W) : undefined;
  return { q, view, weight };
}

type Line = QaRecord & { next: Next | null; overdue: QaAction[] };

/** CA-08, CC-09, CP-09, RC-10, AU-10, RL-12: a log: what each record is, what it waits for and from whom. It holds nothing it would refuse to open. */
export function RecordLog<L extends Line>({ kind, title, rows, asked, weights, weightName, weightOf, about, add, children }: {
  kind: Kind; title: string; rows: L[]; asked: { q: string; view: RecordView; weight?: string }; weights: Record<string, string>; weightName: string; weightOf: (r: L) => string; about: (r: L) => string; add: string | null; children?: ReactNode;
}) {
  const { path, one } = KIND[kind];
  // Open records wait for somebody. Ended ones say how and when they ended, so those two columns say which it is.
  const heads = asked.view === "closed" ? ["How it ended", "Ended on"] : asked.view === "all" ? ["Waits for, or how it ended", "Due or ended"] : ["Waits for", "Due"];
  const to = (view: string) => `${path}?${new URLSearchParams({ view, ...(asked.weight ? { weight: asked.weight } : {}), ...(asked.q ? { q: asked.q } : {}) })}`;
  return (
    <>
      <PageHead eyebrow={`Quality · ${title}`} title={<>Every {HEADS[kind]}, <em>and who acts next.</em></>} lead="Each one says what it waits for, from whom and by when. Open it to take the next step." />
      <nav className="tabbar" aria-label={`Which of the ${title}`}>
        {Object.entries(RECORD_VIEWS).map(([v, label]) => (
          <Link key={v} href={to(v)} aria-current={v === asked.view ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <Section
        title={title}
        count={rows.length}
        tools={
          <>
            {add ? (
              <Link href={`${path}/new`} title={add} aria-label={add}>
                <Icon name="plus" size={19} />
              </Link>
            ) : null}
            <RefreshButton />
          </>
        }
      >
        {children}
        <form className="noprint" method="get" style={{ marginBottom: 14 }}>
          <input type="hidden" name="view" value={asked.view} />
          <div className="acts">
            <input type="search" name="q" defaultValue={asked.q} maxLength={200} placeholder={kind === "recall" || kind === "complaint" || kind === "release" || kind === "nonconformance" || kind === "deviation" ? "A number, a product or a batch" : kind === "audit" ? "A number, an area or words" : "A number, a person or words"} aria-label={`Find a ${one}`} style={{ width: "min(100%, 270px)" }} />
            <select name="weight" defaultValue={asked.weight ?? ""} aria-label={weightName} style={{ width: "auto", maxWidth: "100%" }}>
              <option value="">{kind === "capa" ? "All priorities" : kind === "audit" ? "All types" : kind === "release" ? "All decisions" : kind === "nonconformance" ? "Found anywhere" : "All classes"}</option>
              {Object.entries(weights).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button className="btn ghost" type="submit">
              Show
            </button>
            {asked.q || asked.weight ? <Link href={`${path}?view=${asked.view}`}>Clear</Link> : null}
          </div>
        </form>
        <div className="log">
          <Table
            rows={rows}
            keyOf={(r) => r.id}
            empty={asked.q || asked.weight ? `No ${one} matches.` : asked.view === "all" ? `There is no ${one} here for you to see.` : `There is nothing under ${RECORD_VIEWS[asked.view]}.`}
            dim={(r) => r.state === "cancelled" || r.state === "rejected" || r.state === "withdrawn" || r.state === "no_recall"}
            columns={[
              { label: "No.", width: "8.6rem", cell: (r) => <Link className="id" href={recordHref(r)}>{r.number}</Link> },
              {
                label: "Title",
                cell: (r) => (
                  <>
                    <Link href={recordHref(r)}>
                      <b>{r.title}</b>
                    </Link>
                    <div className="small muted">{about(r)}</div>
                  </>
                ),
              },
              {
                label: heads[0],
                width: "24%",
                cell: (r) => (r.next ? (
                  <>
                    <b>{r.next.who}</b>
                    <div className="small">{r.next.what}</div>
                    {r.overdue.length ? <div className="small" style={{ color: "var(--sig)" }}>{countOf(r.overdue.length, "action")} overdue</div> : null}
                  </>
                ) : r.conclusion),
              },
              { label: heads[1], width: "6.8rem", cell: (r) => (r.next ? r.next.due ? <Day on={r.next.due} late={r.next.late} /> : <span className="muted">No date</span> : <Day on={r.closed_on} late={false} />) },
              { label: "Status", width: "16%", cell: (r) => <><StateTag r={r} /><div className="small">{weightOf(r)}</div></> },
            ]}
          />
        </div>
      </Section>
    </>
  );
}
