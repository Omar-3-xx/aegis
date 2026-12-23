import Link from "next/link";
import type { ReactNode } from "react";
import { monthAfter, monthOf, monthSaid } from "@/lib/month-days";
import { MONTH_LISTS, type MonthFigures, type MonthLine, type MonthList } from "@/lib/month-figures";
import { showDate } from "@/lib/time";
import { countOf, withStop } from "@/lib/words";
import { Section, Table } from "./ui";

/** A count of days as it is said; none of them is today. */
const daysSaid = (n: number | null, none: string, many: (days: string) => string = (d) => d) => (n ? many(countOf(n, "day")) : none);
/** More lines than this are folded: the first ones are the latest by the most days. */
const SHOWN = 12;

/**
 * MN-01, MN-02: the page of a month, from its figures: harm and recalls, what is late and with whom, what came back, what waits
 * for a decision, and beside them what was closed and what comes next. Each figure opens the list it was counted from. `opens` is
 * whether its reader may open the records: the Chief Executive Officer reads the page, and it opens no record for them.
 */
export function MonthView({ f, opens, list, at, children }: { f: MonthFigures; opens: boolean; list?: string; at: string; children?: ReactNode }) {
  const name = monthSaid(f.month).split(" ")[0], running = monthOf(f.readOn) === f.month;
  const Named = ({ l }: { l: { what: string; href: string } }) => (opens ? <Link href={l.href}>{l.what}</Link> : <b>{l.what}</b>);
  const shown = MONTH_LISTS.find((l) => l === list) ?? null;
  const Figure = ({ of, n, red, children: says }: { of: MonthList; n: string; red?: boolean; children: ReactNode }) => (
    <div className="fig">
      <Link href={`${at}?list=${of}#list`} aria-current={shown === of ? "true" : undefined}>
        <b className={red ? "sig" : "ink"}>{n}</b>
        <span className="small">{says}</span>
      </Link>
    </div>
  );
  const Late = ({ rows }: { rows: MonthLine[] }) => (
    <Table
      rows={rows}
      keyOf={(r) => `${r.what} ${r.about}`}
      empty=""
      columns={[
        { label: "What", cell: (r) => (<><Named l={r} /><div className="small muted">{r.about}</div></>) },
        { label: "With whom", width: "34%", cell: (r) => r.who },
        { label: "Late by", width: "7rem", cell: (r) => <span className="late">{daysSaid(r.days, "Some hours")}</span> },
      ]}
    />
  );
  return (
    <div className="split month">
      <div>
        <div className="figs">
          <Figure of="open" n={String(f.open.length)}>{f.open.length === 1 ? "record is open" : "records are open"}</Figure>
          <Figure of="late" n={String(f.late.length)} red={f.late.length > 0}>{f.late.length === 0 ? "things are late" : f.late.length === 1 ? "thing is late, and named here" : "things are late, each named here"}</Figure>
          <Figure of="closed" n={String(f.closed.length)}>{f.closed.length === 1 ? "record was" : "records were"} closed in {name}</Figure>
          <Figure of="training" n={f.training.onTimePct === null ? "None" : `${f.training.onTimePct}%`}>{running ? (f.training.onTimePct === null ? `No training of ${name} is done or past its day yet` : `of the training of ${name} that is done or past its day was in time`) : f.training.onTimePct === null ? `No training was due in ${name}` : `of the training due in ${name} was done in time`}</Figure>
        </div>
        {shown ? <Counted f={f} of={shown} at={at} Named={Named} Late={Late} /> : null}

        <Section title="Harm and recalls">
          {f.danger.length ? (
            <ul className="lines">
              {f.danger.map((d) => (
                <li key={d.what}>
                  <Named l={d} /> {d.late ? <span className="late">Late</span> : null}
                  <span className="t">
                    {d.about}. {d.ended ? `It ended on ${showDate(d.ended)}` : `With ${d.who}${d.days === null ? "" : `, ${daysSaid(d.days, "opened today", (n) => `open for ${n}`)}`}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nothing that may hurt a patient is open or came in {name}, and there was no recall.</p>
          )}
        </Section>

        {/* Its figure opened it above, whole. */}
        {shown === "late" ? null : (
          <Section title="Late, and with whom" count={f.late.length || undefined}>
            {f.late.length ? (
              <>
                <Late rows={f.late.slice(0, SHOWN)} />
                {f.late.length > SHOWN ? (
                  <>
                    <details className="fold noprint">
                      <summary>{f.late.length - SHOWN} more</summary>
                      <Late rows={f.late.slice(SHOWN)} />
                    </details>
                    {/* Nothing is folded on paper. */}
                    <div className="onpaper">
                      <Late rows={f.late.slice(SHOWN)} />
                    </div>
                  </>
                ) : null}
              </>
            ) : (
              <p>Nothing is late.</p>
            )}
          </Section>
        )}

        <Section title="What came back more than once" count={f.cameBack.length || undefined}>
          {f.cameBack.length ? (
            <ul className="lines">
              {f.cameBack.map((c) => (
                <li key={c.numbers.join(" ")}>
                  <Named l={c} />, {c.times} times in twelve months
                  <span className="t">
                    {c.about}. {c.numbers.join(", ")}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nothing came back.</p>
          )}
        </Section>

        <Section title="What waits for a decision" count={f.decisions.length || undefined}>
          {f.deciders ? null : <p className="note" role="note"><b>Nobody holds the role of Quality Approver.</b> Nothing that waits here can be decided until somebody does.</p>}
          {f.decisions.length ? (
            <ul className="lines">
              {f.decisions.map((d) => (
                <li key={`${d.what} ${d.about}`}>
                  <Named l={d} />
                  <span className="t">
                    {withStop(d.about)} With {d.who}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>{f.deciders ? "No decision waits." : "No record waits for one now."}</p>
          )}
        </Section>
        {children}
      </div>
      <aside className="aside">
        <Section title={`Closed in ${name}`}>
          {f.closed.length ? (
            <ul className="lines">
              {f.closed.map((c, i) => (
                <li key={c.what} className={i < SHOWN ? undefined : "onpaper"}>
                  <Named l={c} />
                  <span className="t">{c.about}</span>
                </li>
              ))}
              {f.closed.length > SHOWN ? (
                <li className="noprint">
                  <Link href={`${at}?list=closed#list`}>All {f.closed.length} of them</Link>
                </li>
              ) : null}
            </ul>
          ) : (
            <p className="small">Nothing was closed.</p>
          )}
        </Section>
        <Section title={monthSaid(monthAfter(f.month))}>
          {f.ahead.length ? (
            <ul className="lines">
              {f.ahead.map((a) => (
                <li key={a.what}>
                  <Named l={a} />
                  <span className="t">{a.on}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="small">Nothing is planned in it yet.</p>
          )}
        </Section>
      </aside>
    </div>
  );
}

/** MN-02: the very list a figure was counted from. */
function Counted({ f, of, at, Named, Late }: { f: MonthFigures; of: MonthList; at: string; Named: (p: { l: MonthLine }) => ReactNode; Late: (p: { rows: MonthLine[] }) => ReactNode }) {
  const name = monthSaid(f.month).split(" ")[0];
  const title = { open: "Every record that is open", late: "Everything that is late", closed: `Every record closed in ${name}`, training: `Every training that was due in ${name}${monthOf(f.readOn) === f.month ? ", so far" : ""}` }[of];
  const inTime = (r: { due: string; done: string | null }) => (r.done === null ? <span className="late">Not done</span> : r.done <= r.due ? showDate(r.done) : <span className="late">{showDate(r.done)}, late</span>);
  return (
    <Section title={title} count={of === "training" ? f.training.rows.length : f[of].length} id="list">
      {of === "training" ? (
        <Table
          rows={f.training.rows.map((r, i) => ({ ...r, i }))}
          keyOf={(r) => r.i}
          empty={`No training was due in ${name}${monthOf(f.readOn) === f.month ? " so far" : ""}.`}
          columns={[
            { label: "Person", width: "28%", cell: (r) => r.who }, { label: "Training", cell: (r) => r.what }, { label: "Due", width: "7.5rem", cell: (r) => showDate(r.due) }, { label: "Done", width: "9rem", cell: inTime },
          ]}
        />
      ) : of === "late" ? (
        f.late.length ? <Late rows={f.late} /> : <p className="empty">Nothing is late.</p>
      ) : (
        <Table
          rows={f[of]}
          keyOf={(r) => r.what}
          empty="There is none."
          columns={[
            { label: "Record", cell: (r) => <Named l={r} /> },
            { label: "Where it stands", width: "24%", cell: (r) => r.about },
            { label: of === "open" ? "Who follows it" : "Closed by", width: "24%", cell: (r) => r.who },
            ...(of === "open" ? [{ label: "Open for", width: "7rem", cell: (r: MonthLine) => daysSaid(r.days, "Opened today") }] : []),
          ]}
        />
      )}
      <p className="small noprint">
        <Link href={at}>Close this list</Link>
      </p>
    </Section>
  );
}
