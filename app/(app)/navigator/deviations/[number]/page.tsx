import { SignField } from "@/ui/sign-field";
import { decisionWaits, isSmall } from "@/lib/small-path";
import { lateTraining } from "@/lib/training-block";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import {
  repeatsAsked, isMine, batchOpen, CAUSES, CLASSES, closeMissing, DECISIONS, DEVIATION_PARTS, dutyWith, dvLine, INVESTIGATION, INVESTIGATION_KEYS, investigationMissing, keptUntil, mayHold, mayInvestigate, mayWriteStep, ORIGINS, PAPER, repeatsOf,
  stepLabel, stepOpen, STEPS, TYPES, type BatchLine, type DvEvent, type StepKind,
} from "@/lib/deviation";
import { HOLDS, withdrawStops } from "@/lib/deviation-work";
import { issueName, seenIssue } from "@/lib/issue-manager";
import { isApprover, isEnded, isQuality, recordByNumber, recordHref, runs, seenRecord, stateName } from "@/lib/quality-record";
import { closingSummary } from "@/lib/record-summary";
import { CLASS_OF, levelOf } from "@/lib/report-sort";
import { cairoDay, nowIso, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { draftConclusionAction, draftRootCauseAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ClaudeDraft } from "@/ui/claude-draft";
import { CAPA, DEVIATIONS, RELEASES } from "@/server/modules";
import { Section } from "@/ui/bar";
import { SimilarRecords } from "@/ui/similar-records";
import { ActionForm } from "@/ui/client";
import { BatchFields, ClassTable, DecisionTable, DeviationFields, deviationRoad } from "@/ui/deviation-parts";
import { AttachFields, Pick, Reason } from "@/ui/issue-forms";
import { Choose, EvidencePart, JournalPart, Lines, Long, Missing, options, OwnerForm, people, Send, Short, Tick } from "@/ui/quality-forms";
import { RecordPage, turnOf, waitsOf } from "@/ui/record-page";
import { FilledNotice } from "@/ui/record-summary";
import { Answers, MinorDecision, MinorForm } from "@/ui/small-path-parts";
import { RefreshButton } from "@/ui/refresh";
import { cameFrom, SortedAs } from "@/ui/report-parts";
import { StepBox, Clock, clock, StrikeForm, TeamPart, When, Written } from "@/ui/step-parts";
import { Facts, Table } from "@/ui/ui";
import {
  repeatAction, batchAction, classifyAction, closeDeviationAction, coverAction, decideAction, editDeviationAction, extendAction, finishInvestigationAction, holdAction, investigationAction, leadAction, refuseAction, stepAction, strikeAction,
  withdrawDeviationAction,
} from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

const TABS = [
  { id: "clock", label: "Clock" },
  { id: "report", label: "The Report" },
  { id: "class", label: "Class" },
  { id: "batches", label: "Batches" },
  { id: "steps", label: "Steps" },
  { id: "investigation", label: "Investigation" },
  { id: "closure", label: "Closure" },
  { id: "documents", label: "Documents" },
  { id: "journal", label: "Journal" },
] as const;

type Asked = { tab?: string; edit?: string; add?: string };

/** DV-01 to DV-12: one deviation. Each form is shown only to the people it works for; the domain checks again. */
export default async function DeviationPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const store = db();
  // TR-20: overdue training on this record's SOP, told before the password is typed.
  const lateSop = lateTraining(store, user.id, "deviation");
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "deviation", named.id) : null;
  if (!found) notFound();
  const r = dvLine(store, found, nowIso());
  const d = r.dev;
  const asked = await searchParams;
  // A planned deviation is approved or refused, both on one tab named for it; it is never investigated.
  const tabs = d.planned ? TABS.filter((t) => t.id !== "investigation").map((t) => (t.id === "class" ? { ...t, label: "Approval" } : t)) : TABS;
  const ended = isEnded(r);
  const work = runs(user, r) && !ended;
  const approver = isApprover(user, r) && !ended;
  const mayEdit = (work || (r.opened_by === user.id && !ended)) && !r.classes.length;
  /** What stands between a Quality Approver and the deviation they own. */
  const other = (does: string) => <p className="muted">{can(user, "approveQuality") ? `You own it, so another Quality Approver ${does} it.` : `A Quality Approver who does not own it ${does} it.`}</p>;

  const body: Record<(typeof TABS)[number]["id"], () => ReactNode> = {
    clock: () => Standing(),
    report: () => (asked.edit === "1" && mayEdit ? Edit() : TheReport()),
    class: () => TheClass(),
    batches: () => Batches(),
    steps: () => Steps(),
    investigation: () => Investigation(),
    closure: () => Closure(),
    documents: () => (<EvidencePart store={store} user={user} r={r} actions={[]} />),
    journal: () => (<JournalPart store={store} user={user} r={r} adding={asked.add === "1"} />),
  };
  // The one form of a minor one carries its correction too, so nobody is told that it comes after it.
  const waits = ended ? [] : waitsOf(user, r, r.duties, (x) => isMine(user, r, x) && !(x.key === "corrected" && isSmall(r) && !r.step("report")));
  const turn = turnOf(waits, (w) => w.tab === "steps" ? Steps({ only: [w.key] }) : w.key === "checked" ? Checking() : body[w.tab as keyof typeof body]?.() ?? null);
  return (
    <RecordPage
      summary={r.state === "close" ? closingSummary(r) : undefined}
      store={store} user={user} r={r} kind={r.class ? `${CLASSES[r.class.class]}${d.planned ? ", planned" : ""}` : d.planned ? "Planned" : "Not classified yet"} road={ended && r.state !== "closed" ? [] : deviationRoad(r)} next={r.next} turn={turn}
      parts={tabs.map((t) => ({ id: t.id, label: t.label, body: body[t.id]() }))} open={asked.tab ?? (asked.edit === "1" ? "report" : undefined)}
      about={r.batches} paper={PAPER.name}
    />
  );

  // ── Where it stands ──

  function Standing() {
    const stops = withdrawStops(r);
    const title = r.class ? `${CLASSES[r.class.class]}${d.planned ? " planned deviation" : ""}: ${stateName(r).toLowerCase()}` : stateName(r);
    return (
      <>
        <Section title={title} tools={<RefreshButton />}>
          {r.dueOn ? <p>It is to close by <b>{showDate(r.dueOn)}</b>{r.extensions.length ? `, extended ${countOf(r.extensions.length, "time")}` : ""}.</p> : null}
          <Clock duties={r.duties} who={(x) => dutyWith(r, x).who} />
        </Section>
        {work || approver ? (
          <div className="noprint" style={{ marginTop: 22 }}>
            <OwnerForm store={store} user={user} r={r} />
            {approver && r.dueOn && cairoDay() <= r.dueOn ? (
              <details className="panel">
                <summary>It needs more time: extend its due date</summary>
                <ActionForm action={extendAction.bind(null, r.id)}>
                  <Short name="toDue" type="date" label="The new due date" hint={`Later than ${showDate(r.dueOn)}, by six months at most.`} required />
                  <Long name="reason" label="Why it needs more time" hint="Such as: waiting for the manufacturer's report, or for stability data." rows={2} max={2000} required />
                  <Send>Extend it</Send>
                </ActionForm>
              </details>
            ) : null}
            {approver && !stops ? (
              <details className="panel">
                <summary>It departs from nothing: close it as not a deviation</summary>
                <ActionForm action={withdrawDeviationAction.bind(null, r.id)} confirm={`Close ${r.number} as not a deviation?`}>
                  <Long name="reason" label="Why it is not a deviation" hint="It keeps its number in the log, with this reason. A critical deviation, or one investigated or decided on, goes on to its end." rows={2} required />
                  <Send warn>Close it as not a deviation</Send>
                </ActionForm>
              </details>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  // ── DV-01: Part A ──

  function TheReport() {
    const issue = r.issue_id ? seenIssue(store, user, r.issue_id) : null;
    const facts: [string, ReactNode][] = [
      ["What happened", <Lines key="d">{r.details}</Lines>],
      ["Department", r.department_name],
      ["Kind", TYPES[d.type]],
      ["It departs from", d.against],
      ...(d.planned ? [
        ["Why it is needed", <Lines key="w">{d.reason}</Lines>], ["Starts", showTime(d.starts_at)], ["Lasts", d.lasts], ["The controls while it lasts", <Lines key="c">{d.controls}</Lines>], ["Asked for by", d.finder],
      ] as [string, ReactNode][] : [
        ["Where it happened", ORIGINS[d.origin]],
        ...(d.maker || d.ext_ref ? [["Manufacturer or supplier, and its reference", [d.maker, d.ext_ref].filter(Boolean).join(", ")]] as [string, ReactNode][] : []),
        ["Happened on", showDate(d.happened_on)],
        ["Found", `${showTime(d.found_at)}, by ${d.finder}`],
        ["Done at once", <Lines key="i">{d.immediate}</Lines>],
        ["Touches a registered detail", d.registered ? "Yes: Regulatory Affairs is consulted" : "No"],
      ] as [string, ReactNode][]),
      ...(d.type === "excursion" ? [["The excursion", `${d.lowest} to ${d.highest}, for ${d.lasted}. Labelled: ${d.condition}`]] as [string, ReactNode][] : []),
      ["Reported", `${showTime(r.opened_at)}, by ${r.opener}`],
      ["Follows it for Quality", r.owner],
      ["Leads the investigation", d.lead ?? "Not named yet"],
      ...(r.own_ref && r.own_ref !== levelOf(store, r.id)?.report ? [["Another reference", r.own_ref] as [string, ReactNode]] : []),
      ...cameFrom(store, user, r.id),
      ...(issue ? [["From the Issue Manager", <Link key="i" href={`/navigator/issues/${issue.id}`}>{issueName(issue)}: {issue.subject}</Link>] as [string, ReactNode]] : []),
    ];
    return (
      <>
        <Section title="Part A: the Report" tools={<RefreshButton />}>
          <Facts items={facts} />
          {mayEdit ? (
            <div className="acts noprint" style={{ marginTop: 14 }}>
              <Link className="btn ghost" href={`${recordHref(r, "report")}&edit=1`}>
                Correct Part A
              </Link>
            </div>
          ) : null}
        </Section>
        <TeamPart store={store} r={r} parts={DEVIATION_PARTS} work={work} about="The store holds the batches, Toll Manufacturing works with the manufacturer, Regulatory Affairs is consulted on a registered detail and tells the Authority, Pharmacovigilance answers for a safety case. While nobody of the store is named, the investigation lead holds the batches." />
      </>
    );
  }

  function Edit() {
    return (
      <Section title="Correct Part A">
        <ActionForm action={editDeviationAction.bind(null, r.id)}>
          <DeviationFields store={store} r={r} d={d} planned={!!d.planned} asks="facts" />
          <Reason hint="It goes into the journal with your name. Once it is classified, what it says is never rewritten." />
          <Send beside={<Link href={recordHref(r, "report")}>Leave it as it is</Link>}>Save Part A</Send>
        </ActionForm>
      </Section>
    );
  }

  // ── DV-03: Part B, the class and the lead ──

  function TheClass() {
    const first = !r.classes.length;
    const leadOptions = people(store);
    const sorted = first ? levelOf(store, r.id) : null;
    const form = (
      <ActionForm action={classifyAction.bind(null, r.id)} confirm={first ? (d.planned ? "Approve it with this class?" : "Record the class?") : "Change its class? The earlier one stays in sight."}>
        <details className="panel">
          <summary>What each class means, with examples</summary>
          <ClassTable />
        </details>
        <Pick name="class" label="Its class" value={r.class?.class ?? (sorted ? CLASS_OF[sorted.level].deviation : null)} options={options(CLASSES)} required />
        {first ? <SortedAs db={store} recordId={r.id} /> : null}
        <Long name="reason" label={first ? "Why it has this class" : "Why the class changes"} rows={2} required />
        <Long name="impact" label="Its possible impact on product quality, patient safety and data" rows={2} required />
        <Long name="others" label="Could other batches, products or processes be affected?" rows={2} required />
        <Tick name="falsified" checked={!!r.class?.falsified}>A record may have been falsified. It is critical.</Tick>
        <Tick name="safety" checked={!!r.class?.safety}>Patient safety may be touched. The QPPV is told.</Tick>
        <Tick name="authority" checked={!!r.class?.authority}>The Authority is to be told.</Tick>
        {!d.planned && !d.lead_id ? <Pick name="lead" label="Who leads the investigation" hint="The department head, or a person they name." value={null} options={leadOptions} required /> : null}
        <Send>{first ? (d.planned ? "Approve it" : "Classify it") : "Change the class"}</Send>
      </ActionForm>
    );
    return (
      <>
        {r.classes.length ? (
          <Section title={d.planned ? "Approved, with its Class" : "Its Class"} count={r.classes.length > 1 ? "The last one counts" : undefined} tools={<RefreshButton />}>
            <Table
              rows={[...r.classes].reverse()}
              keyOf={(c) => c.no}
              empty=""
              columns={[
                { label: "On", width: "19%", cell: (c) => clock(c.at) },
                {
                  label: "Class",
                  cell: (c) => (
                    <>
                      <b>{CLASSES[c.class]}</b>
                      {[c.falsified && "a record may be falsified", c.safety && "patient safety", c.authority && "the Authority is told"].filter(Boolean).length ? <span className="small"> ({[c.falsified && "a record may be falsified", c.safety && "patient safety", c.authority && "the Authority is told"].filter(Boolean).join(", ")})</span> : null}
                      <div className="small"><Lines>{c.reason}</Lines></div>
                      <div className="small muted">Impact: {c.impact} Elsewhere: {c.others}</div>
                    </>
                  ),
                },
                { label: "By", width: "20%", cell: (c) => c.by },
              ]}
            />
          </Section>
        ) : null}
        {ended ? null : first && d.planned ? (
          <Section title="Approve or Refuse It">
            <p>It is decided before it starts, on {showTime(d.starts_at)}: approved with its class, or refused with the reason. Nothing of it is done until it is approved.</p>
            {approver ? (
              <>
                <h3>Approve it</h3>
                {form}
                <h3 style={{ marginTop: 28 }}>Or refuse it</h3>
                <ActionForm action={refuseAction.bind(null, r.id)} confirm={`Refuse ${r.number}? It is then never carried out.`}>
                  <Long name="reason" label="Why it is not approved" hint="Such as: the risk is too high, or it is a change to a registered detail and goes through change control." rows={2} required />
                  <Send warn>Refuse it</Send>
                </ActionForm>
              </>
            ) : (
              other("approves or refuses")
            )}
          </Section>
        ) : first ? (
          <Section title="Classify It">
            <p>By its risk, within one working day of the report. A major or critical deviation is investigated in depth; the QA Manager hears of a critical one at once.</p>
            {approver ? form : other("classifies")}
          </Section>
        ) : approver ? (
          <details className="panel noprint" style={{ marginTop: 22 }}>
            <summary>What is now known changes its class</summary>
            {form}
          </details>
        ) : null}
        {!d.planned ? (
          <Section title="The Investigation Lead">
            <p>{d.lead ? `${d.lead} leads the investigation.` : "Not named yet. It is named with the class."}</p>
            {approver && !r.step("report") && d.lead_id ? (
              <details className="panel noprint">
                <summary>Name another lead</summary>
                <ActionForm action={leadAction.bind(null, r.id)}>
                  <Pick name="lead" label="Who leads the investigation" value={null} options={leadOptions} required />
                  <Reason />
                  <Send>Name them</Send>
                </ActionForm>
              </details>
            ) : approver && !d.lead_id ? (
              <ActionForm action={leadAction.bind(null, r.id)}>
                <Pick name="lead" label="Who leads the investigation" value={null} options={leadOptions} required />
                <Send>Name them</Send>
              </ActionForm>
            ) : null}
          </Section>
        ) : null}
      </>
    );
  }

  // ── DV-02, DV-07: the batches, their hold and the decision ──

  function Batches() {
    const lists = mayHold(user, r) && !ended;
    const done = d.planned ? r.step("carried_out") : r.step("report");
    return (
      <>
        <Section title="The Batches it Touches" count={r.batches.length} tools={<RefreshButton />}>
          <p>Each batch is held at once, labelled and set apart, until a Quality Approver decides on it. While it is open, the batch is never released. <Link href={RELEASES}>Release Register</Link></p>
          <Table
            rows={r.batches}
            keyOf={(b) => b.id}
            empty="It touches no batch."
            columns={[
              { label: "Batch", cell: (b) => <><b>{b.product}, {b.batch}</b><div className="small">{[b.quantity, b.expiry ? `Expiry ${b.expiry}` : ""].filter(Boolean).join(". ")}</div>{lists && batchOpen(r, b) ? <Fix b={b} /> : null}</> },
              { label: "Hold", width: "28%", cell: (b) => (b.hold ? <>{HOLDS[b.hold]}<div className="small">{b.hold_note}. {b.holder}, {clock(b.hold_at)}</div></> : lists ? <Hold b={b} /> : <span className="muted">Not held yet</span>) },
              { label: "Decided", width: "28%", cell: (b) => (b.decision ? <><b>{DECISIONS[b.decision.decision].label}</b><div className="small">{b.decision.by}, {clock(b.decision.at)}</div></> : <span className="muted">{done ? "To decide" : "After the investigation"}</span>) },
            ]}
          />
          {lists ? (
            <details className="panel noprint" style={{ marginTop: 14 }}>
              <summary>Add a batch</summary>
              <ActionForm action={batchAction.bind(null, r.id, null)}>
                <BatchFields store={store} required />
                <Send>Add it</Send>
              </ActionForm>
            </details>
          ) : null}
        </Section>
        {r.batches.some((b) => b.decisions.length) ? (
          <Section title="Every Decision">
            <Table
              rows={r.batches.flatMap((b) => b.decisions.map((x) => ({ ...x, b })))}
              keyOf={(x) => `${x.b.id}-${x.no}`}
              empty=""
              columns={[
                { label: "On", width: "19%", cell: (x) => clock(x.at) },
                { label: "Batch", width: "22%", cell: (x) => `${x.b.product}, ${x.b.batch}` },
                { label: "Decided", cell: (x) => <><b>{DECISIONS[x.decision].label}</b><div className="small"><Lines>{x.reason}</Lines></div></> },
                { label: "By", width: "18%", cell: (x) => x.by },
              ]}
            />
          </Section>
        ) : null}
        {done && !ended && r.batches.some((b) => b.hold && (!b.decision || b.decision.decision === "hold")) ? (
          <Section title="Decide on the Batches">
            <DecisionTable />
            <div style={{ height: 12 }} />
            {approver ? r.batches.filter((b) => b.hold && (!b.decision || b.decision.decision === "hold")).map((b) => (
              <details key={b.id} className="panel noprint">
                <summary>{b.product}, batch {b.batch}{b.decision ? " (kept on hold)" : ""}</summary>
                <ActionForm action={decideAction.bind(null, r.id, b.id)} confirm={`Record the decision on batch ${b.batch}?`}>
                  <div className="row">
                    <Pick name="decision" label="What happens to it" value={null} options={Object.entries(DECISIONS).filter(([k]) => !(b.decision && k === "hold")).map(([value, x]) => ({ value, label: x.label }))} required />
                    <When label="The time of the decision" />
                  </div>
                  <Long name="reason" label="Why" hint="A batch is released only on the evidence that it is not affected." rows={2} required />
                  <SignField late={lateSop} />
                  <Send>Record the decision</Send>
                </ActionForm>
              </details>
            )) : other("decides on")}
          </Section>
        ) : null}
      </>
    );
  }

  function Hold({ b }: { b: BatchLine }) {
    return (
      <details className="noprint">
        <summary className="small">Record its hold</summary>
        <ActionForm action={holdAction.bind(null, r.id, b.id)}>
          <Choose name="hold" label="Where it is" options={options(HOLDS)} required />
          <Short name="note" label="Where it is held, and the quantity, or where it went" max={500} required />
          <Send small>Record it</Send>
        </ActionForm>
      </details>
    );
  }

  function Fix({ b }: { b: BatchLine }) {
    return (
      <details className="noprint">
        <summary className="small">Correct it</summary>
        <ActionForm action={batchAction.bind(null, r.id, b.id)}>
          <BatchFields store={store} b={b} required />
          <Reason />
          <Send small>Save</Send>
        </ActionForm>
      </details>
    );
  }

  // ── DV-04 to DV-06: the steps ──

  /** All that is open here, or only the step that is the turn of whoever reads the page, with its form open. */
  function Steps({ only }: { only?: string[] } = {}) {
    const due = new Set(r.duties.filter((x) => !x.done).map((x) => x.key));
    const open = (Object.keys(STEPS) as StepKind[]).filter((k) => stepOpen(r, k) && mayWriteStep(user, r, k) && k !== "no_capa" && k !== "checked");
    const offered = only ? open.filter((k) => only.includes(k)) : [...open.filter((k) => due.has(k)), ...open.filter((k) => !due.has(k))];
    const strike = (e: DvEvent) => {
      const approverStep = e.kind === "covered" || e.kind === "no_capa" || e.kind === "recall";
      return (approverStep ? can(user, "approveQuality") : work) ? <StrikeForm action={strikeAction.bind(null, r.id, e.id)} /> : null;
    };
    const forms = offered.map((k) => <StepForm key={k} kind={k} due={due.has(k)} open={!!only} />);
    if (only) return forms.length ? <>{forms}</> : null;
    return (
      <>
        <Section title="Record a Step" tools={<RefreshButton />}>
          {offered.length ? <p>Write it the moment it is done, with the time it really happened.</p> : <p className="muted">{ended ? "It is ended, so nothing is added." : !r.class ? "It is classified first." : "Nothing is open here for you now."}</p>}
          {forms}
        </Section>
        {r.events.length ? (
          <Section title="Steps Written" count={r.events.filter((e) => !e.struck_at).length}>
            <Written events={r.events.map((e) => ({ ...e, until_on: null }))} label={(e) => stepLabel(e.kind)} until="New date:" strike={strike} />
          </Section>
        ) : null}
      </>
    );
  }

  function StepForm({ kind, due, open }: { kind: StepKind; due: boolean; open?: boolean }) {
    const s = STEPS[kind];
    return (
      <StepBox label={s.label} due={due} open={open}>
        {kind === "authority" ? <FilledNotice line={r} /> : null}
        <ActionForm action={stepAction.bind(null, r.id, kind)}>
          <div className="row">
            <When label="When" />
            {s.ref ? <Short name="ref" label={s.ref} required /> : null}
          </div>
          <Long name="detail" label={s.detail} rows={3} required={s.asks} />
          <AttachFields folded={s.evidence ? undefined : "Attach a file, a link or a document"} />
          <Send>Record the step</Send>
        </ActionForm>
      </StepBox>
    );
  }

  // ── DV-05: Part C, the investigation ──

  function Investigation() {
    // DV-14: a minor one is written on one form. Its longer parts stay underneath, for whoever wants them.
    if (isSmall(r) && !r.step("report") && mayInvestigate(user, r) && (d.lead_id === user.id || work)) {
      return (
        <>
          <Section title="The Cause, and What You Did"><MinorForm user={user} r={r} /></Section>
          <details className="panel noprint"><summary>Write it in its separate parts</summary><InParts /></details>
        </>
      );
    }
    return <InParts />;
  }

  function InParts() {
    const done = r.step("report");
    const missing = investigationMissing(r);
    const writes = !!r.class && !done && !ended && mayInvestigate(user, r);
    const repeats = repeatsOf(store, r);
    const said = (k: (typeof INVESTIGATION_KEYS)[number]) => (k === "category" && d.investigation.category ? CAUSES[d.investigation.category as keyof typeof CAUSES] : d.investigation[k]);
    const answers = INVESTIGATION_KEYS.map((k) => [INVESTIGATION[k], said(k) ? <Lines key={k}>{said(k)}</Lines> : ""] as [string, ReactNode]);
    return (
      <>
        <Section title="Part C: the Investigation" count={done ? `Finished ${clock(done.at)}` : r.class ? `${countOf(missing.length, "answer")} still to write` : undefined} tools={<RefreshButton />}>
          {r.class ? (
            <p>
              {r.class.class === "minor" ? "A minor deviation needs its root cause, the category of that cause and the correction." : "A major or critical deviation is investigated in depth: how, on what evidence, and what else was checked."}{" "}
              Human error is never a root cause on its own: say why the error was possible. {d.lead ? `${d.lead} leads it.` : ""}
            </p>
          ) : <p className="muted">It is classified first, so that it is investigated in proportion to its risk.</p>}
          {repeats.length ? <p className="note"><b>Read these first.</b> The same department, with the same category of cause, in the twelve months before: <Records numbers={repeats} />. A repeat is raised one class and needs a CAPA.</p> : null}
          {writes ? (
            <ActionForm key={JSON.stringify(d.investigation)} action={investigationAction.bind(null, r.id)}>
              {INVESTIGATION_KEYS.map((k) =>
                k === "category" ? (
                  <Pick key={k} name="i_category" label={INVESTIGATION[k]} value={d.investigation.category ?? null} options={options(CAUSES)} />
                ) : k === "repeat" || k === "change" ? (
                  <Short key={k} name={`i_${k}`} label={INVESTIGATION[k]} value={d.investigation[k]} max={500} />
                ) : (
                  <Long key={k} name={`i_${k}`} label={INVESTIGATION[k]} value={d.investigation[k]} rows={2} />
                ),
              )}
              <ClaudeDraft action={draftRootCauseAction.bind(null, r.id)} label="Draft the questions with Claude" intro="While How it was investigated is empty, Claude drafts the questions of a five-whys and a cause-and-effect diagram from Part A, with no one's name in what is sent. They are questions, not the cause: you answer them from the evidence." />
              <Send>Save what is written</Send>
            </ActionForm>
          ) : r.class ? <Facts items={answers} /> : null}
        </Section>
        {writes ? (
          <Section title="Finish It">
            <Missing title="Still to write" items={[...missing, ...(d.origin === "external" && !r.step("maker_report") ? ["The manufacturer's own investigation report, under Steps"] : [])]} />
            {missing.length || (d.origin === "external" && !r.step("maker_report")) ? null : (
              <ActionForm action={finishInvestigationAction.bind(null, r.id)} confirm="Finish the investigation? What it says is locked after it.">
                <When label="The time it was finished" />
                <AttachFields folded="Attach the investigation report" />
                <Send>Finish the investigation</Send>
              </ActionForm>
            )}
          </Section>
        ) : null}
        {work ? <SimilarRecords recordId={r.id} /> : null}
      </>
    );
  }

  // ── DV-08, DV-09: the CAPA, the check and the close ──

  /** Whoever checks it reads what was done first, with the one form open. */
  function Checking() {
    const i = d.investigation;
    if (!stepOpen(r, "checked") || !mayWriteStep(user, r, "checked")) return Closure();
    return (
      <>
        <Facts items={[["The cause", <Lines key="c">{[i.cause, i.why].filter(Boolean).join("\n")}</Lines>], ["Kind of cause", i.category ? CAUSES[i.category as keyof typeof CAUSES] : ""], ["What was done", <Lines key="w">{i.correction ?? ""}</Lines>]]} />
        <StepForm kind="checked" due open />
      </>
    );
  }

  function Closure() {
    const missing = closeMissing(r);
    const kept = keptUntil(r);
    const covered = r.step("covered");
    const noCapa = r.step("no_capa");
    const checked = r.step("checked");
    // DV-14: a minor one that was checked is decided and closed at once, by an approver who did not check it.
    const small = approver && isSmall(r) && !r.capaSettled && !!checked && checked.by_id !== user.id && !decisionWaits(r).length;
    const settles = approver && !d.planned && !!r.step("report") && !r.capaSettled;
    const asksRepeat = approver && r.duties.some((x) => x.key === "repeat" && !x.done);
    if (small) return <Section title="Decide It"><MinorDecision store={store} user={user} r={r} late={lateSop} /></Section>;
    const capa: ReactNode = d.planned ? "A planned deviation needs none" : r.capas.length ? <Records numbers={r.capas} /> : covered ? <><Records numbers={[covered.ref]} />, which covers it: {covered.detail}</> : noCapa ? <>None is needed: {noCapa.detail}</> : "Not yet";
    const extensions = r.extensions.length ? r.extensions.map((x) => `${showDate(x.from_due)} to ${showDate(x.to_due)}, by ${x.by}: ${x.reason}`).join(" ") : "None";
    if (ended) {
      return (
        <Section title="Closure">
          <Facts
            items={[
              ["Ended by", `${r.closer}, ${showTime(r.closed_at)}`],
              ["Conclusion", <Lines key="c">{r.conclusion}</Lines>],
              ...(r.state === "closed" ? [["Its CAPA", capa], ["Checked complete", checked ? `${checked.by}, ${showTime(checked.at)}` : ""], ["Due date extended", extensions]] as [string, ReactNode][] : []),
              ...(kept ? [["Its papers are kept until", showDate(kept)] as [string, ReactNode]] : []),
            ]}
          />
        </Section>
      );
    }
    return (
      <Section title="Closure">
        <Missing title={`Before it is closed, ${countOf(missing.length, "thing")} to finish`} items={missing} />
        <Facts items={[["Its CAPA", capa], ["To close by", r.dueOn ? showDate(r.dueOn) : "Once it is classified"], ["Due date extended", extensions]]} />
        {isQuality(user) && !d.planned && !r.capaSettled ? (
          <div className="acts noprint" style={{ margin: "14px 0" }}>
            <Link className="btn ghost" href={`${CAPA}/new?deviation=${r.id}`}>Open a CAPA from it</Link>
          </div>
        ) : null}
        <p className="small muted">The corrective and preventive actions are in the CAPA, whose check three months on shows whether the cause has stopped.</p>
        {settles ? (
          <>
            <details className="panel noprint">
              <summary>An open CAPA covers it already</summary>
              <ActionForm action={coverAction.bind(null, r.id)}>
                <Short name="capa" label="Its number" hint="Such as CAPA-2026-001." max={20} required />
                <Long name="reason" label="Why it covers this deviation" rows={2} max={2000} required />
                <Send>Record it</Send>
              </ActionForm>
            </details>
            {stepOpen(r, "no_capa") ? <StepForm kind="no_capa" due /> : null}
          </>
        ) : null}
        {stepOpen(r, "checked") && mayWriteStep(user, r, "checked") ? <StepForm kind="checked" due /> : null}
        {asksRepeat ? (
          <ActionForm action={repeatAction.bind(null, r.id)}>
            <p className="note"><b>It happened before.</b> In the same department, with the same kind of cause, in the twelve months before: <Records numbers={repeatsAsked(r)} />.</p>
            <Answers name="same" label="Is it the same cause?" list={[{ value: "no", name: "No, another cause" }, { value: "yes", name: "Yes, the same cause", means: r.class?.class === "minor" ? "It is raised to major" : "It is counted as a repeat" }]} />
            <Long name="reason" label="How you know" rows={2} max={2000} required />
            <Send>Record the answer</Send>
          </ActionForm>
        ) : null}
        {r.state !== "close" ? null : approver ? (
          checked?.by_id === user.id ? <p className="muted">You checked it, so another Quality Approver closes it.</p> : (
            <div style={{ marginTop: 14 }}>
              <ActionForm action={closeDeviationAction.bind(null, r.id)} confirm={`Close ${r.number}?`}>
                <Long name="conclusion" label="Conclusion" hint="After this, nothing in it can be changed." rows={3} required />
                <ClaudeDraft action={draftConclusionAction.bind(null, "deviation", r.id)} label="Draft the conclusion with Claude" intro="Claude drafts the conclusion from what this record says, with no one's name in what is sent, and lists what it does not show. You read it against the record, correct it, and sign." />
                <SignField late={lateSop} />
                <Send>Close the deviation</Send>
              </ActionForm>
            </div>
          )
        ) : other("reads it and closes")}
      </Section>
    );
  }

  /** Other records by their numbers: each opens for a person who may see it. */
  function Records({ numbers }: { numbers: string[] }) {
    return numbers.map((no, i) => {
      const q = recordByNumber(store, no);
      const path = q?.kind === "capa" ? CAPA : DEVIATIONS;
      return (
        <span key={no}>
          {i ? ", " : ""}
          {q && (q.kind === "capa" || q.kind === "deviation") && seenRecord(store, user, q.kind, q.id) ? <Link href={`${path}/${no}`}>{no}</Link> : no}
        </span>
      );
    });
  }
}
