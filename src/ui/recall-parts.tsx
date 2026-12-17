import type { ReactNode } from "react";
import type { QaRecord } from "@/lib/quality-record";
import { CLASS_MEANS, CLASSES, CUSTOMERS, dutyWith, LEVELS, LIMITS, PARTS, SOURCES, stepLabel, TYPES, type Recall, type RecallClass, type RecallEvent, type RecallLine, type RecallType } from "@/lib/recall";
import type { Db } from "@/lib/store/db";
import { cairoDay, cairoMinute, nowIso, showDate, showTime } from "@/lib/time";
import type { Step } from "./bar";
import { Pick } from "./issue-forms";
import { Lines, options, RecordFields, Short } from "./quality-forms";
import { Table, Tag } from "./ui";

/** What the screens and the papers of a recall share (RC-01 to RC-10). Server components: no script reaches the browser from here. */

/** An instant without its zone, where the screen says once that every time is Cairo time. */
export const clock = (iso: string | null | undefined) => showTime(iso).replace(/ Cairo time$/, "");
export const number = (n: number | null | undefined) => (n === null || n === undefined ? "Not set" : n.toLocaleString("en"));
export const productOf = (c: Pick<Recall, "product" | "strength" | "form" | "pack">) => [c.product, c.strength, c.form, c.pack].filter(Boolean).join(", ");

/** The time something was really done. It is now, until somebody writes another. */
export const When = ({ name = "at", label, hint, value }: { name?: string; label: string; hint?: string; value?: string | null }) => (
  <Short name={name} type="datetime-local" label={label} hint={hint ?? "In Cairo time, when it really happened."} value={value === undefined ? cairoMinute(nowIso()) : value} required />
);

/** The class with how far it reaches. Only the Authority sets other hours and days than the guideline. */
export function LimitFields({ authority, required }: { authority?: boolean; required?: boolean }) {
  return (
    <>
      <div className="row">
        <Pick name="class" label="Class" value={null} options={options(CLASSES)} required={required} />
        <Pick name="level" label="It reaches" value={null} empty="As its class asks" options={options(LEVELS)} hint={authority ? "Choose only when the letter says otherwise." : "It may reach further than its class asks, never less."} />
      </div>
      {authority ? (
        <div className="row">
          <Short name="tellHours" type="number" label="Hours to tell the customers" hint="Only when the letter gives other hours than the class." />
          <Short name="doneDays" type="number" label="Days to finish the recall" hint="Only when the letter gives other days than the class." />
        </div>
      ) : null}
    </>
  );
}

export function ClassTable() {
  return (
    <Table
      rows={Object.keys(CLASSES) as RecallClass[]}
      keyOf={(c) => c}
      empty=""
      columns={[
        { label: "Class", width: "5.6rem", cell: (c) => <b>{CLASSES[c]}</b> },
        { label: "What it means", cell: (c) => CLASS_MEANS[c] },
        { label: "It reaches", width: "28%", cell: (c) => LEVELS[LIMITS[c].level] },
        { label: "Customers told", width: "8.4rem", cell: (c) => `${LIMITS[c].tell} hours${LIMITS[c].atMost > LIMITS[c].tell ? `, at most ${LIMITS[c].atMost}` : ""}` },
        { label: "Finished", width: "6rem", cell: (c) => `${LIMITS[c].done} days` },
      ]}
    />
  );
}

const DETAILS: Record<RecallType, { details: string; hint: string }> = {
  voluntary: { details: "What is wrong", hint: "Facts only: the defect, where and how it was found. Never write a patient's name." }, statutory: { details: "What is wrong", hint: "As the Authority's letter says it, with the facts Sato has." },
  falsified: { details: "What is falsified, and how it is known", hint: "The marks that tell it from the genuine pack. Never write a patient's name." }, mock: { details: "What is rehearsed", hint: "Such as: trace one real batch from release to the last customer." },
};

/** RC-01: what a recall says about itself, when it is opened and until it is decided. */
export function RecallFields({ store, type, now, recall, start }: { store: Db; type: RecallType; now?: QaRecord; recall?: Recall; start?: { title: string; details: string; source: string; sourceRef: string; foundOn: string } }) {
  const mock = type === "mock";
  const fixed = mock ? "exercise" : "";
  const today = cairoDay();
  return (
    <RecordFields
      store={store}
      now={now}
      start={start}
      words={{ details: DETAILS[type].details, detailsHint: DETAILS[type].hint, ownRef: "Their own reference", ownRefHint: "The number a manufacturer or the Authority gave it.", owner: "Coordinator", ownerHint: "Runs it from here to its end. A Quality Approver who does not coordinate it decides it and closes it." }}
    >
      <input type="hidden" name="type" value={type} />
      <div className="row">
        <Short name="product" label="Product" value={recall?.product} required />
        <Short name="strength" label="Strength" value={recall?.strength} />
        <Short name="form" label="Form" hint="Such as film-coated tablets." value={recall?.form} />
        <Short name="pack" label="Pack" hint="Such as 20 tablets." value={recall?.pack} />
      </div>
      <Short name="maker" label="Manufacturer" value={recall?.maker} />
      {mock ? (
        <>
          <input type="hidden" name="source" value={fixed} />
          <input type="hidden" name="sourceRef" value={recall?.source_ref ?? ""} />
          <input type="hidden" name="foundOn" value={recall?.found_on ?? today} />
        </>
      ) : (
        <div className="row">
          <Pick name="source" label="Where it comes from" value={recall?.source ?? (start?.source || (type === "voluntary" ? null : "authority"))} options={options(SOURCES).filter((o) => o.value !== "exercise")} required />
          <Short name="sourceRef" label="Its reference" hint="The number of the complaint, the deviation or the report." value={recall?.source_ref ?? start?.sourceRef} />
          <Short name="foundOn" type="date" label="Found on" value={recall?.found_on ?? start?.foundOn ?? today} required />
        </div>
      )}
      {now ? null : type === "statutory" || type === "falsified" ? (
        <>
          <div className="row">
            <Short name="letterRef" label="The Authority's letter: its reference" required />
            <When name="letterAt" label="The letter arrived" hint="In Cairo time. The limits count from it." value={null} />
          </div>
          {type === "statutory" ? <LimitFields authority required /> : null}
        </>
      ) : mock ? (
        <When name="startedAt" label="The exercise started" hint="In Cairo time. The batch is to be traced within 24 hours of it." />
      ) : null}
    </RecordFields>
  );
}

/** RC-03: every clock of the recall, each with who it waits for, its limit and the time it was really met. */
export function Clock({ line }: { line: RecallLine }) {
  return (
    <>
      <Table
        rows={line.duties}
        keyOf={(d) => d.key}
        empty="Nothing is measured on this one."
        columns={[
          { label: "What is due", cell: (d) => <b>{d.what}</b> },
          ...(line.duties.every((d) => d.done) ? [] : [{ label: "With", width: "22%", cell: (d: RecallLine["duties"][number]) => (d.done ? "" : dutyWith(line, d).who) }]),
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

/** The steps written, those struck out among them. */
export function Written({ line, events, strike }: { line: RecallLine; events: RecallEvent[]; strike?: (e: RecallEvent) => ReactNode }) {
  const who = new Map(line.customers.map((c) => [c.id, c.name]));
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
              <b style={e.struck_at ? { textDecoration: "line-through" } : undefined}>{stepLabel(e.kind)}</b>
              {e.customer_id ? <div>{who.get(e.customer_id)}</div> : null}
              {e.ref || e.detail || e.until_on ? <div className="small"><Lines>{[e.ref, e.detail, e.until_on ? `To be destroyed by ${showDate(e.until_on)}` : ""].filter(Boolean).join(". ")}</Lines></div> : null}
              {e.struck_at ? <div className="small">Struck out by {e.struck_by}, {clock(e.struck_at)}: {e.struck_reason}</div> : strike?.(e)}
            </>
          ),
        },
        { label: "Written by", width: "24%", cell: (e) => e.by },
      ]}
    />
  );
}

/** Each batch, added up over everyone who received it. */
export function BalanceTable({ line }: { line: RecallLine }) {
  const n = (v: number | null, red = false) => (red && v ? <b style={{ color: "var(--sig)" }}>{number(v)}</b> : number(v));
  return (
    <Table
      rows={line.balance}
      keyOf={(b) => b.batch.id}
      empty="No batch is written yet."
      columns={[
        { label: "Batch", cell: (b) => <b>{b.batch.batch}</b> },
        { label: "Made", width: "11%", cell: (b) => n(b.batch.made) },
        { label: "Released", width: "12%", cell: (b) => n(b.batch.released) },
        { label: "Sent", width: "11%", cell: (b) => n(b.sent) },
        { label: "Recovered", width: "13%", cell: (b) => n(b.recovered) },
        { label: "Still held", width: "12%", cell: (b) => n(b.held, line.recall.type !== "mock") },
        { label: "Sold or used", width: "13%", cell: (b) => n(b.used) },
        { label: "Not known", width: "12%", cell: (b) => <>{n(b.unknown, true)}{b.untraced ? <div className="small" style={{ color: "var(--sig)" }}>{number(b.untraced)} not traced</div> : null}</> },
      ]}
    />
  );
}

const day = (iso: string | null | undefined) => (iso ? showDate(cairoDay(iso)) : "");

/** How far it has come, in a few points. */
export function roadOf(line: RecallLine): Step[] {
  const { recall: c, step } = line;
  const done = (key: string) => line.duties.find((d) => d.key === key)?.done ?? null;
  const closed = { label: "Closed", at: line.closed_on ? line.closed_at : null, line: "By a Quality Approver" };
  const points: { label: string; at: string | null; line: string }[] = c.type === "mock" ? [
    { label: "Started", at: c.started_at, line: "" }, { label: "Contacts reached", at: done("reached"), line: "Everyone who received it" }, { label: "Batch traced", at: step("mock_done")?.at ?? null, line: "Within 24 hours" }, closed,
  ] : c.type === "falsified" ? [
    { label: "Alert", at: c.letter_at, line: "" }, { label: "Customers told", at: done("told"), line: "Within 24 hours" }, { label: "Investigated", at: step("investigation")?.at ?? null, line: "With the manufacturer" }, closed,
  ] : [
    { label: "Opened", at: line.opened_at, line: "" },
    { label: "Decided", at: line.decisions[0]?.recall ? line.decisions[0].at : null, line: "With the Chief Executive Officer" },
    { label: "Customers told", at: done("told"), line: line.decision?.tell_hours ? `Within ${line.decision.tell_hours} hours` : "By its class" },
    { label: "Reconciled", at: step("reconciled")?.at ?? null, line: line.decision?.done_days ? `Within ${line.decision.done_days} days` : "Every pack" },
    { label: "Destroyed", at: step("destroyed")?.at ?? (step("reconciled") && !line.toDestroy ? (step("reconciled")?.at ?? null) : null), line: "With the Authority's answer" },
    closed,
  ];
  const now = points.findIndex((p) => !p.at);
  return points.map((p, n) => ({ label: p.label, line: p.at ? day(p.at) : p.line, state: p.at ? "done" : n === now ? "now" : "next" }));
}

export const typeAndClass = (line: Pick<RecallLine, "recall" | "decision">) => `${TYPES[line.recall.type]}${line.decision?.class ? `, ${CLASSES[line.decision.class]}` : ""}`;
export const partOptions = options(PARTS);
export const customerOptions = options(CUSTOMERS);
