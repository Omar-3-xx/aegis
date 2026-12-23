import type { ReactNode } from "react";
import { PARTS, type Duty, type Member, type Part } from "@/lib/quality-steps";
import type { Db } from "@/lib/store/db";
import { cairoDay, cairoMinute, nowIso, showDate, showTime } from "@/lib/time";
import type { ActState } from "@/server/act";
import { joinAction, leaveAction } from "../../app/(app)/navigator/quality-actions";
import { Section } from "./bar";
import { ActionForm } from "./client";
import { Pick, Reason } from "./issue-forms";
import { Lines, options, people, Send, Short } from "./quality-forms";
import { Table, Tag } from "./ui";

/** What the screens and the papers of a recall and of a complaint share: the clock, the steps written and the team. Server components: no script reaches the browser from here. */

/** An instant without its zone, where the screen says once that every time is Cairo time. */
export const clock = (iso: string | null | undefined) => showTime(iso).replace(/ Cairo time$/, "");
/** The day of an instant, for a point on the road. */
export const day = (iso: string | null | undefined) => (iso ? showDate(cairoDay(iso)) : "");

/** The time something was really done. It is now, until somebody writes another. */
export const When = ({ name = "at", label, hint, value }: { name?: string; label: string; hint?: string; value?: string | null }) => (
  <Short name={name} type="datetime-local" label={label} hint={hint ?? "In Cairo time, when it really happened."} value={value === undefined ? cairoMinute(nowIso()) : value} required />
);

/** RC-03, CP-02: everything that is due, with who it waits for, its limit and the time it was really met. */
export function Clock({ duties, who }: { duties: Duty[]; who: (d: Duty) => string }) {
  return (
    <>
      <Table
        rows={duties}
        keyOf={(d) => d.key}
        empty="Nothing is measured on this one."
        columns={[
          { label: "What is due", cell: (d) => <b>{d.what}</b> },
          ...(duties.every((d) => d.done) ? [] : [{ label: "With", width: "22%", cell: (d: Duty) => (d.done ? "" : who(d)) }]),
          {
            label: "By",
            width: "20%",
            cell: (d) => (d.due ? <>{d.late && !d.done ? <b style={{ color: "var(--sig)" }}>{clock(d.due)}</b> : clock(d.due)}{d.atMost ? <div className="small muted">At most: {clock(d.atMost)}</div> : null}</> : <span className="muted">No fixed time</span>),
          },
          {
            label: "Done",
            width: "20%",
            cell: (d) => (d.done ? <>{clock(d.done)}{d.due ? <div className="small" style={d.late ? { color: "var(--sig)" } : undefined}>{d.late ? "After its limit" : "In time"}</div> : null}</> : d.late ? <Tag kind="overdue">Overdue</Tag> : <Tag kind="open">To do</Tag>),
          },
        ]}
      />
      <p className="small muted">Every time is Cairo time.</p>
    </>
  );
}

type Event = { id: number; at: string; ref: string; detail: string; until_on: string | null; by: string; struck_at: string | null; struck_by: string | null; struck_reason: string | null };

/** The steps written, those struck out among them. */
export function Written<E extends Event>({ events, label, whom, until, strike }: { events: E[]; label: (e: E) => string; whom?: (e: E) => ReactNode; until: string; strike?: (e: E) => ReactNode }) {
  return (
    <Table
      rows={events}
      keyOf={(e) => e.id}
      empty="No step is written yet."
      dim={(e) => !!e.struck_at}
      columns={[
        { label: "Taken", width: "19%", cell: (e) => clock(e.at) },
        {
          label: "Step",
          cell: (e) => (
            <>
              <b style={e.struck_at ? { textDecoration: "line-through" } : undefined}>{label(e)}</b>
              {whom?.(e)}
              {e.ref || e.detail || e.until_on ? <div className="small"><Lines>{[e.ref, e.detail, e.until_on ? `${until} ${showDate(e.until_on)}` : ""].filter(Boolean).join(". ")}</Lines></div> : null}
              {e.struck_at ? <div className="small">Struck out by {e.struck_by}, {clock(e.struck_at)}: {e.struck_reason}</div> : strike?.(e)}
            </>
          ),
        },
        { label: "Written by", width: "24%", cell: (e) => e.by },
      ]}
    />
  );
}

/** One step to write: folded in its list, or open when it is the turn of whoever reads the page. */
export function StepBox({ label, due, open, children }: { label: string; due: boolean; open?: boolean; children: ReactNode }) {
  if (open) return <div className="noprint"><h2 className="ttl">{label}</h2>{children}</div>;
  return (
    <details className="panel noprint">
      <summary>
        {label}
        {due ? null : <span className="muted">&nbsp;(when it applies)</span>}
      </summary>
      {children}
    </details>
  );
}

export function StrikeForm({ action }: { action: (state: ActState, form: FormData) => Promise<ActState> }) {
  return (
    <details className="panel noprint">
      <summary>Strike it out</summary>
      <ActionForm action={action}>
        <Reason hint="For a step written by mistake. It stays in sight, struck out. Then write it again." />
        <Send small warn>Strike it out</Send>
      </ActionForm>
    </details>
  );
}

/** Who does which part of it. */
export function TeamPart({ store, r, parts, work, about }: { store: Db; r: { id: number; team: Member[] }; parts: Part[]; work: boolean; about: string }) {
  return (
    <Section title="The Team" count={r.team.length || undefined}>
      <p>{about}</p>
      <Table
        rows={r.team}
        keyOf={(m) => m.id}
        empty="Nobody is in the team yet."
        columns={[
          { label: "Part", width: "32%", cell: (m) => <b>{PARTS[m.part]}</b> },
          {
            label: "Person",
            cell: (m) => (
              <>
                {m.active ? m.name : `${m.name} (no active account)`}
                {work ? (
                  <details className="panel noprint">
                    <summary>Take out of the team</summary>
                    <ActionForm action={leaveAction.bind(null, r.id, m.id)}>
                      <Reason />
                      <Send small warn>Take them out</Send>
                    </ActionForm>
                  </details>
                ) : null}
              </>
            ),
          },
        ]}
      />
      {work ? (
        <details className="panel noprint" open={!r.team.length} style={{ marginTop: 12 }}>
          <summary>Add a person</summary>
          <ActionForm action={joinAction.bind(null, r.id)}>
            <div className="row">
              <Pick name="part" label="Part" value={null} options={options(PARTS).filter((o) => parts.includes(o.value as Part))} required />
              <Pick name="person" label="Person" value={null} options={people(store)} required />
            </div>
            <Send>Add to the team</Send>
          </ActionForm>
        </details>
      ) : null}
    </Section>
  );
}

/** A line to write on by hand, on a form that leaves AEGIS. */
export const Blank = () => <span className="blank">&nbsp;</span>;
export const Sign = ({ of }: { of: string[] }) => (
  <div className="sign">
    {of.map((what) => (
      <div key={what}>
        <Blank />
        <span>{what}</span>
      </div>
    ))}
  </div>
);
