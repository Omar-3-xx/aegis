import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { issueName, seenIssue } from "@/lib/issue-manager";
import { isApprover, isEnded, isQuality, recordByNumber, recordHref, runs, seenRecord } from "@/lib/quality-record";
import {
  CLASSES, closeMissing, countsOf, CUSTOMERS, decisionMissing, gapsOf, HAZARD, HAZARD_KEYS, keptUntil, LEVELS, mayRecord, PAPERS, papersOf, PARTS, recallLine, reconcileMissing, SOURCES, stepLabel, STEPS, stepsOf, type Batch, type Customer, type Part,
  type RecallEvent, type StepKind,
} from "@/lib/recall";
import { contacts } from "@/lib/recall-contacts";
import { wasTold } from "@/lib/recall-work";
import { cairoDay, nowIso, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { CAPA, RECALLS } from "@/server/modules";
import { Road, Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { AttachFields, Pick, Reason } from "@/ui/issue-forms";
import { Choose, EvidencePart, JournalPart, Lines, Long, Missing, OwnerForm, people, RecordHead, Send, Short } from "@/ui/quality-forms";
import { BalanceTable, ClassTable, Clock, clock, customerOptions, LimitFields, number, partOptions, productOf, RecallFields, roadOf, typeAndClass, When, Written } from "@/ui/recall-parts";
import { RefreshButton } from "@/ui/refresh";
import { Facts, Table } from "@/ui/ui";
import {
  batchAction, cancelRecallAction, closeRecallAction, countAction, customersAction, decideRecallAction, editRecallAction, hazardAction, joinAction, leaveAction, letterAction, reconcileAction, stepAction, strikeAction,
} from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

const TABS = [
  { id: "clock", label: "Clock" },
  { id: "decision", label: "Facts and Decision" },
  { id: "customers", label: "Customers" },
  { id: "quantities", label: "Quantities" },
  { id: "steps", label: "Steps" },
  { id: "closure", label: "Closure" },
  { id: "documents", label: "Documents" },
  { id: "journal", label: "Journal" },
] as const;
const HEADS: Partial<Record<StepKind, string>> = { stopped: "Supply stopped", told: "Notified", passed: "Told its own", replied: "Reply slip", reached: "Reached" };

type Asked = { tab?: string; edit?: string; add?: string; customer?: string; batch?: string };

/** RC-01 to RC-08: one recall. Each form is shown only to the people it works for; the domain checks again. */
export default async function RecallPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const store = db();
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "recall", named.id) : null;
  if (!found) notFound();
  const r = recallLine(store, found, nowIso());
  const c = r.recall;
  const asked = await searchParams;
  const tab = TABS.find((t) => t.id === asked.tab)?.id ?? "clock";
  const ended = isEnded(r);
  const work = runs(user, r) && !ended;
  const approver = isApprover(user, r) && !ended;
  const may = (...parts: Part[]) => !ended && mayRecord(user, r, ...parts);
  const locked = !!r.step("reconciled");
  const real = c.type === "voluntary" || c.type === "statutory";
  const mayEdit = work && !r.decisions.length;

  return (
    <>
      <RecordHead r={r} tabs={TABS} tab={tab} next={r.next} />
      {tab === "clock" ? <Standing /> : null}
      {tab === "decision" ? asked.edit === "1" && mayEdit ? <Edit /> : <Decision /> : null}
      {tab === "customers" ? <Customers /> : null}
      {tab === "quantities" ? <Quantities /> : null}
      {tab === "steps" ? <Steps /> : null}
      {tab === "closure" ? <Closure /> : null}
      {tab === "documents" ? <EvidencePart store={store} user={user} r={r} actions={[]} /> : null}
      {tab === "journal" ? <JournalPart store={store} user={user} r={r} adding={asked.add === "1"} /> : null}
    </>
  );

  // ── RC-03: where it stands ──

  function Standing() {
    const stopped = r.state === "cancelled" || r.state === "no_recall";
    return (
      <>
        <Section title={typeAndClass(r)} tools={<RefreshButton />}>
          {stopped ? null : <Road steps={roadOf(r)} />}
          {r.duties.length ? <Clock line={r} /> : <p className="muted">{stopped ? "It ended before anything was due." : "Nothing is due yet."}</p>}
          <div className="acts noprint" style={{ marginTop: 14 }}>
            {papersOf(r).map((p) => (
              <Link key={p} className="btn ghost" href={`${recordHref(r)}/paper?form=${p}`}>
                {PAPERS[p].name}
              </Link>
            ))}
          </div>
        </Section>
        {work || approver ? (
          <div className="noprint" style={{ marginTop: 22 }}>
            <OwnerForm store={store} user={user} r={r} />
            {approver && !wasTold(r) ? (
              <details className="panel">
                <summary>It was opened by mistake: cancel it</summary>
                <ActionForm action={cancelRecallAction.bind(null, r.id)} confirm={`Cancel ${r.number}?`}>
                  <Reason hint="It keeps its number in the log. Once anybody outside was told, it can no longer be cancelled." />
                  <Send warn>Cancel the recall</Send>
                </ActionForm>
              </details>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  // ── RC-01, RC-02: the facts, the hazard and the decision ──

  function Edit() {
    return (
      <Section title="Correct the Facts">
        <ActionForm action={editRecallAction.bind(null, r.id)}>
          <RecallFields store={store} type={c.type} now={r} recall={c} />
          <Reason hint="It goes into the journal with your name. Once the recall is decided, its facts are never rewritten." />
          <Send beside={<Link href={recordHref(r, "decision")}>Leave them as they are</Link>}>Save the facts</Send>
        </ActionForm>
      </Section>
    );
  }

  function Decision() {
    const issue = r.issue_id ? seenIssue(store, user, r.issue_id) : null;
    return (
      <>
        <Section title="The Facts" tools={<RefreshButton />}>
          <Facts
            items={[
              ["Product", productOf(c)],
              ["Manufacturer", c.maker],
              [c.type === "mock" ? "What is rehearsed" : c.type === "falsified" ? "What is falsified" : "What is wrong", <Lines key="d">{r.details}</Lines>],
              ...(r.touches ? [["What it touches", <Lines key="t">{r.touches}</Lines>] as [string, ReactNode]] : []),
              ["Where it comes from", `${SOURCES[c.source]}${c.source_ref ? `, ${c.source_ref}` : ""}${c.type === "mock" ? "" : `. Found on ${showDate(c.found_on)}`}`],
              ...(c.letter_at ? [["The Authority's letter", `${c.letter_ref}, ${showTime(c.letter_at)}`] as [string, ReactNode]] : []),
              ...(c.started_at ? [["The exercise started", showTime(c.started_at)] as [string, ReactNode]] : []),
              ["Coordinator", r.owner],
              ["Opened by", `${r.opener}, ${showTime(r.opened_at)}`],
              ...(r.own_ref ? [["Their own reference", r.own_ref] as [string, ReactNode]] : []),
              ...(issue ? [["From the Issue Manager", <Link key="i" href={`/navigator/issues/${issue.id}`}>{issueName(issue)}: {issue.subject}</Link>] as [string, ReactNode]] : []),
            ]}
          />
          {mayEdit ? (
            <div className="acts noprint" style={{ marginTop: 14 }}>
              <Link className="btn ghost" href={`${recordHref(r, "decision")}&edit=1`}>
                Correct the facts
              </Link>
            </div>
          ) : null}
        </Section>
        <Batches />
        <Team />
        {c.type === "voluntary" ? <Hazard /> : null}
        {real ? <Decided /> : null}
      </>
    );
  }

  function BatchFields({ b }: { b?: Batch }) {
    return (
      <div className="row">
        {b ? null : <Short name="batch" label="Batch number" max={60} required />}
        <Short name="expiry" label="Expiry" hint="As on the pack, such as 06/2028." value={b?.expiry} max={7} />
        <Short name="madeOn" type="date" label="Made on" value={b?.made_on} />
        <Short name="made" type="number" label="Packs made" value={b?.made?.toString()} />
        <Short name="released" type="number" label="Packs released" value={b?.released?.toString()} />
      </div>
    );
  }

  function Batches() {
    const writes = may("maker", "store") && !locked;
    return (
      <Section title="Batches" count={r.batches.length || undefined}>
        <Table
          rows={r.batches}
          keyOf={(b) => b.id}
          empty="No batch is written yet."
          columns={[
            {
              label: "Batch",
              cell: (b) => (
                <>
                  <b>{b.batch}</b>
                  {writes ? (
                    <details className="panel noprint">
                      <summary>Correct it</summary>
                      <ActionForm action={batchAction.bind(null, r.id, b.id)}>
                        <BatchFields key={JSON.stringify(b)} b={b} />
                        <Send small>Save the batch</Send>
                      </ActionForm>
                    </details>
                  ) : null}
                </>
              ),
            },
            { label: "Expiry", width: "14%", cell: (b) => b.expiry || "Not set" },
            { label: "Made on", width: "17%", cell: (b) => showDate(b.made_on) || "Not set" },
            { label: "Packs made", width: "16%", cell: (b) => number(b.made) },
            { label: "Packs released", width: "18%", cell: (b) => number(b.released) },
          ]}
        />
        {writes ? (
          <details className="panel noprint" open={!r.batches.length} style={{ marginTop: 12 }}>
            <summary>Add a batch</summary>
            <ActionForm action={batchAction.bind(null, r.id, null)}>
              <BatchFields />
              <Send>Add the batch</Send>
            </ActionForm>
          </details>
        ) : null}
      </Section>
    );
  }

  function Team() {
    return (
      <Section title="The Team" count={r.team.length || undefined}>
        <p>Each person does the steps of their part, and finds them in To Do. A part with nobody is with Quality.</p>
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
                <Pick name="part" label="Part" value={null} options={partOptions} required />
                <Pick name="person" label="Person" value={null} options={people(store)} required />
              </div>
              <Send>Add to the team</Send>
            </ActionForm>
          </details>
        ) : null}
      </Section>
    );
  }

  function Hazard() {
    const answers = c.hazard;
    const written = HAZARD_KEYS.filter((k) => answers[k]).length;
    const writes = r.state === "hazard" && may("pv", "maker");
    return (
      <Section title="Hazard Assessment" count={`${written} of ${HAZARD_KEYS.length} answered`}>
        {writes ? (
          <ActionForm key={JSON.stringify(answers)} action={hazardAction.bind(null, r.id)}>
            {HAZARD_KEYS.map((k) => (
              <Long key={k} name={`hazard_${k}`} label={HAZARD[k]} value={answers[k]} rows={2} max={2000} />
            ))}
            <Send>Save the assessment</Send>
          </ActionForm>
        ) : <Facts items={HAZARD_KEYS.map((k) => [HAZARD[k], answers[k] ? <Lines key={k}>{answers[k]}</Lines> : ""])} />}
      </Section>
    );
  }

  function Decided() {
    const missing = r.state === "hazard" ? decisionMissing(r) : [];
    return (
      <>
        {r.decisions.length ? (
          <Section title="The Decision" count={r.decisions.length > 1 ? "The last one counts" : undefined}>
            <Table
              rows={[...r.decisions].reverse()}
              keyOf={(d) => d.no}
              empty=""
              columns={[
                { label: "On", width: "19%", cell: (d) => clock(d.at) },
                {
                  label: "Decided",
                  cell: (d) => (
                    <>
                      <b>{d.recall && d.class ? `Recall, ${CLASSES[d.class]}` : "No recall"}</b>
                      {d.level ? <div>It reaches: {LEVELS[d.level].charAt(0).toLowerCase()}{LEVELS[d.level].slice(1)}</div> : null}
                      <div className="small"><Lines>{d.reason}</Lines></div>
                    </>
                  ),
                },
                { label: "Limits", width: "19%", cell: (d) => (d.recall ? <>Told within {d.tell_hours} hours<div>Finished within {d.done_days} days</div></> : "") },
                { label: "By", width: "22%", cell: (d) => (d.by_authority ? <>The Authority, {d.ref}<div className="small muted">Written by {d.by}</div></> : <>{d.by}<div>with {d.ceo}</div></>) },
              ]}
            />
          </Section>
        ) : null}
        {r.state === "hazard" ? (
          <Section title="Decide It">
            <Missing title="It cannot be decided yet" items={missing} />
            {missing.length ? null : approver ? (
              <>
                <ClassTable />
                <div style={{ height: 14 }} />
                <ActionForm action={decideRecallAction.bind(null, r.id)} confirm={`Record the decision on ${r.number}? It is never rewritten.`}>
                  <Choose name="recall" label="Is the batch recalled?" options={[{ value: "yes", label: "Yes, recall it" }, { value: "no", label: "No" }]} required />
                  <LimitFields />
                  <Long name="reason" label="Why" rows={3} required />
                  <div className="row">
                    <Short name="ceo" label="Decided with, as Chief Executive Officer" max={100} required />
                    <When label="The time of the decision" hint="In Cairo time. Every limit counts from it." />
                  </div>
                  <Send>Record the decision</Send>
                </ActionForm>
              </>
            ) : <p className="muted">{can(user, "approveQuality") ? "You coordinate it, so another Quality Approver decides it." : "A Quality Approver who does not coordinate it decides it, with the Chief Executive Officer."}</p>}
          </Section>
        ) : null}
        {r.state === "recalling" && may("regulatory") ? (
          <details className="panel noprint" style={{ marginTop: 22 }}>
            <summary>The Authority set another class or other limits</summary>
            <ActionForm action={letterAction.bind(null, r.id)}>
              <div className="row">
                <Short name="ref" label="The letter: its reference" required />
                <When label="The letter arrived" hint="In Cairo time. The limits count again from it." value={null} />
              </div>
              <LimitFields authority required />
              <Long name="reason" label="What the letter says" rows={2} max={2000} required />
              <Send>Record the letter</Send>
            </ActionForm>
          </details>
        ) : null}
      </>
    );
  }

  // ── RC-04: everyone who received it ──

  function Customers() {
    const kinds = stepsOf(c.type).filter((k) => STEPS[k].with);
    const listed = new Set(r.customers.map((x) => x.name.toLowerCase()));
    const known = contacts(store).filter((k) => Object.hasOwn(CUSTOMERS, k.kind) && !listed.has(k.name.toLowerCase()));
    const takes = (k: StepKind, x: Customer) => !!STEPS[k].with?.includes(x.kind);
    const left = (k: StepKind) => r.customers.filter((x) => takes(k, x) && !r.step(k, x.id));
    const open = kinds.filter((k) => left(k).length && may(STEPS[k].part) && (r.start || STEPS[k].early));
    return (
      <>
        <Section title="Everyone Who Received It" count={r.customers.length || undefined} tools={<RefreshButton />}>
          <p>Everyone Sato itself sent the batch to. A distributor answers for its own customers.</p>
          <Table
            rows={r.customers}
            keyOf={(x) => x.id}
            empty="Nobody is listed yet."
            columns={[
              {
                label: "Customer",
                cell: (x) => (
                  <>
                    <b>{x.name}</b>
                    <div className="small muted">{CUSTOMERS[x.kind]}</div>
                    {x.phone ? <div className="small">{x.person}, <a href={`tel:${x.phone.replace(/[^\d+]/g, "")}`}>{x.phone}</a></div> : null}
                    {papersOf(r).includes("notice") ? <div className="small noprint"><Link href={`${recordHref(r)}/paper?form=notice&customer=${x.id}`}>Its notice</Link></div> : null}
                  </>
                ),
              },
              ...kinds.map((k) => ({
                label: HEADS[k] ?? stepLabel(k), width: `${Math.floor(66 / kinds.length)}%`,
                cell: (x: Customer) => {
                  const e = r.step(k, x.id);
                  return e ? <>{clock(e.at)}{e.detail ? <div className="small"><Lines>{e.detail}</Lines></div> : null}</> : <span className="muted">{takes(k, x) ? "Not yet" : "Not needed"}</span>;
                },
              })),
            ]}
          />
        </Section>
        {open.map((k) => (
          <details key={k} className="panel noprint" open={k === open[0]} style={{ marginTop: 14 }}>
            <summary>Record: {STEPS[k].label.charAt(0).toLowerCase()}{STEPS[k].label.slice(1)} ({left(k).length} to go)</summary>
            <ActionForm action={stepAction.bind(null, r.id, k)}>
              <Checks name="customer" label="Who" list={left(k).map((x) => ({ value: x.id, label: x.name }))} />
              <When label="When" />
              {STEPS[k].detail ? <Long name="detail" label={STEPS[k].detail} rows={2} required={STEPS[k].asks} /> : null}
              <Send>Record it for those chosen</Send>
            </ActionForm>
          </details>
        ))}
        {may() && !locked && !r.step("mock_done") ? (
          <details className="panel noprint" open={!r.customers.length} style={{ marginTop: 14 }}>
            <summary>Add who received it</summary>
            <ActionForm action={customersAction.bind(null, r.id)}>
              {known.length ? <Checks name="contact" label="From the recall contacts" list={known.map((k) => ({ value: k.id, label: `${k.name}, ${CUSTOMERS[k.kind as keyof typeof CUSTOMERS].toLowerCase()}` }))} /> : null}
              <div className="row">
                <Short name="name" label={known.length ? "Or another, by name" : "Name"} />
                <Pick name="kind" label="What it is" value="distributor" options={customerOptions} />
              </div>
              <Send>Add to the list</Send>
            </ActionForm>
          </details>
        ) : null}
        <History events={r.events.filter((e) => e.customer_id)} />
      </>
    );
  }

  function Checks({ name, label, list }: { name: string; label: string; list: { value: number; label: string }[] }) {
    return (
      <div className="fld" role="group" aria-label={label}>
        <span>{label}</span>
        <div className="checks">
          {list.map((x) => (
            <label className="check" key={x.value}>
              <input type="checkbox" name={name} value={x.value} defaultChecked={list.length === 1 && name === "customer"} />
              <span>{x.label}</span>
            </label>
          ))}
        </div>
      </div>
    );
  }

  function History({ events }: { events: RecallEvent[] }) {
    if (!events.length) return null;
    const strike = (e: RecallEvent) => ((e.kind === "reconciled" ? approver : work) ? (
      <details className="panel noprint">
        <summary>Strike it out</summary>
        <ActionForm action={strikeAction.bind(null, r.id, e.id)}>
          <Reason hint="For a step written by mistake. It stays in sight, struck out. Then write it again." />
          <Send small warn>Strike it out</Send>
        </ActionForm>
      </details>
    ) : null);
    return (
      <Section title="Steps Written" count={events.filter((e) => !e.struck_at).length}>
        <Written line={r} events={events} strike={strike} />
      </Section>
    );
  }

  // ── RC-05: every pack ──

  function Quantities() {
    const name = new Map(r.customers.map((x) => [x.id, x.name]));
    const batch = new Map(r.batches.map((b) => [b.id, b.batch]));
    const writes = may("store", "sales", "quality") && !locked && r.customers.length > 0 && r.batches.length > 0;
    const again = r.counts.find((x) => x.customer_id === Number(asked.customer) && x.batch_id === Number(asked.batch));
    const missing = reconcileMissing(r);
    const gaps = gapsOf(r);
    const all = countsOf(store, r.id, true);
    const done = r.step("reconciled");
    return (
      <>
        <Section title="The Balance" count={done ? `Reconciled ${showDate(cairoDay(done.at))}` : undefined} tools={<RefreshButton />}>
          <BalanceTable line={r} />
          {done ? <p style={{ marginTop: 12 }}><b>Approved by {done.by}:</b> <Lines>{done.detail || "Every pack is accounted for."}</Lines></p> : null}
        </Section>
        <Section title="Counted with Each Customer" count={r.counts.length || undefined}>
          <Table
            rows={r.counts}
            keyOf={(x) => x.id}
            empty={r.customers.length && r.batches.length ? "Nothing is counted yet." : "First the batches and everyone who received them are written."}
            columns={[
              {
                label: "Customer",
                cell: (x) => (
                  <>
                    <b>{name.get(x.customer_id)}</b>
                    <div className="small">Batch {batch.get(x.batch_id)}</div>
                    {x.note ? <div className="small"><Lines>{x.note}</Lines></div> : null}
                    {writes ? <div className="small noprint"><Link href={`${recordHref(r, "quantities")}&customer=${x.customer_id}&batch=${x.batch_id}#count`}>Count again</Link></div> : null}
                  </>
                ),
              },
              { label: "Sent", width: "13%", cell: (x) => <>{number(x.sent)}{x.sent_on ? <div className="small muted">{showDate(x.sent_on)}</div> : null}</> },
              { label: "Recovered", width: "12%", cell: (x) => number(x.recovered) },
              { label: "Still held", width: "11%", cell: (x) => number(x.held) },
              { label: "Sold or used", width: "12%", cell: (x) => number(x.used) },
              { label: "Not known", width: "11%", cell: (x) => number(x.sent - x.recovered - x.held - x.used) },
              { label: "Counted", width: "18%", cell: (x) => <>{clock(x.at)}<div className="small muted">{x.by}</div></> },
            ]}
          />
        </Section>
        {writes ? (
          <div id="count" className="noprint">
            <Section title={again ? `Count Again: ${name.get(again.customer_id)}` : "Write a Count"}>
              <p>Write the totals so far, not only what came in today. The earlier counts are kept.</p>
              <ActionForm key={again?.id ?? 0} action={countAction.bind(null, r.id)}>
                <div className="row">
                  <Pick name="customer" label="Customer" value={again?.customer_id ?? (r.customers.length === 1 ? r.customers[0].id : null)} options={r.customers.map((x) => ({ value: x.id, label: x.name }))} required />
                  <Pick name="batch" label="Batch" value={again?.batch_id ?? (r.batches.length === 1 ? r.batches[0].id : null)} options={r.batches.map((b) => ({ value: b.id, label: b.batch }))} required />
                </div>
                <div className="row">
                  <Short name="sent" type="number" label="Packs sent" value={again?.sent.toString()} required />
                  <Short name="sentOn" type="date" label="Sent on" value={again?.sent_on} />
                  {c.type === "mock" ? null : <Short name="recovered" type="number" label="Recovered" value={again?.recovered.toString()} />}
                  <Short name="held" type="number" label="Still held" value={again?.held.toString()} />
                  <Short name="used" type="number" label="Sold or used" value={again?.used.toString()} />
                </div>
                <Short name="note" label="Note" value={again?.note} max={1000} />
                <Send beside={again ? <Link href={recordHref(r, "quantities")}>Write another instead</Link> : undefined}>Record the count</Send>
              </ActionForm>
            </Section>
          </div>
        ) : null}
        {real && r.state === "recalling" ? (
          <Section title="Approve the Reconciliation">
            <Missing title="The balance still needs" items={missing} />
            {missing.length ? null : (
              <>
                <Missing title="To be explained" items={gaps} />
                {approver ? (
                  <ActionForm action={reconcileAction.bind(null, r.id)} confirm="Approve the reconciliation? The quantities are locked after it.">
                    <Long name="explanation" label={gaps.length ? "What explains them" : "Note"} hint={gaps.length ? undefined : "Every pack is accounted for, so a note is not needed."} rows={3} required={gaps.length > 0} />
                    <Send>Approve the reconciliation</Send>
                  </ActionForm>
                ) : <p className="muted">{can(user, "approveQuality") ? "You coordinate it, so another Quality Approver approves it." : "A Quality Approver who does not coordinate the recall approves it."}</p>}
              </>
            )}
          </Section>
        ) : null}
        {all.length > r.counts.length ? (
          <details className="panel" style={{ marginTop: 22 }}>
            <summary>Every count written ({all.length})</summary>
            <Table
              rows={[...all].reverse()}
              keyOf={(x) => x.id}
              empty=""
              columns={[
                { label: "Counted", width: "22%", cell: (x) => clock(x.at) },
                { label: "Customer and batch", cell: (x) => `${name.get(x.customer_id)}, ${batch.get(x.batch_id)}` },
                { label: "Sent", width: "11%", cell: (x) => number(x.sent) },
                { label: "Recovered", width: "12%", cell: (x) => number(x.recovered) },
                { label: "Still held", width: "11%", cell: (x) => number(x.held) },
                { label: "Sold or used", width: "13%", cell: (x) => number(x.used) },
              ]}
            />
          </details>
        ) : null}
      </>
    );
  }

  // ── RC-03, RC-06: the steps taken once ──

  function Steps() {
    const due = new Set(r.duties.filter((d) => !d.done).map((d) => (d.key === "trace" ? "mock_done" : d.key)));
    // A step that cannot be taken yet is not offered: the domain says the same when it is tried.
    const open = stepsOf(c.type).filter((k) => {
      const s = STEPS[k];
      if (s.with || !may(s.part) || (!s.many && r.step(k)) || (!r.start && !s.early)) return false;
      if (s.after && !r.step(s.after as StepKind)) return false;
      if (k === "disposal_request" && real && !locked) return false;
      if (k === "destroyed" && r.appealOpen) return false;
      return k !== "mock_done" || r.customers.length > 0;
    });
    const offered = [...open.filter((k) => due.has(k)), ...open.filter((k) => !due.has(k))];
    return (
      <>
        <Section title="Record a Step" tools={<RefreshButton />}>
          {offered.length ? <p>Write it the moment it is done, with the time it really happened.</p> : <p className="muted">{ended ? "It is ended, so nothing is added." : r.start ? "Nothing is open here for you now." : "The recall is not decided yet."}</p>}
          {offered.map((k) => {
            const s = STEPS[k];
            return (
              <details key={k} className="panel noprint">
                <summary>
                  {s.label}
                  {due.has(k) ? null : <span className="muted">&nbsp;(when it applies)</span>}
                </summary>
                <ActionForm action={stepAction.bind(null, r.id, k)}>
                  <div className="row">
                    <When label="When" />
                    {s.ref ? <Short name="ref" label={s.ref} required /> : null}
                    {s.until ? <Short name="until" type="date" label="To be destroyed by" hint="Only when the Authority agreed to a later day than three months." /> : null}
                  </div>
                  {s.detail ? <Long name="detail" label={s.detail} rows={3} required={s.asks} /> : null}
                  {s.proof ? <p><b>Attach its certificate:</b></p> : null}
                  <AttachFields folded={s.proof ? undefined : "Attach a file, a link or a document"} />
                  <Send>Record the step</Send>
                </ActionForm>
              </details>
            );
          })}
          {r.appealOpen ? <p>An appeal waits for its answer, so the stock stays held until then.</p> : null}
        </Section>
        <History events={r.events.filter((e) => !e.customer_id)} />
      </>
    );
  }

  // ── RC-07: closing it ──

  function Closure() {
    const early = r.state === "hazard";
    const { steps, capa } = early ? { steps: [], capa: null } : closeMissing(r);
    const missing = [...steps, ...(capa ? [capa] : [])];
    const kept = keptUntil(r);
    const whole = c.type === "mock" ? "exercise" : c.type === "falsified" ? "alert" : "recall";
    if (ended) {
      return (
        <Section title="Closure">
          <Facts
            items={[
              ["Ended by", `${r.closer}, ${showTime(r.closed_at)}`],
              ["Conclusion", <Lines key="c">{r.conclusion}</Lines>],
              ["Its CAPA", r.capas.length ? <Capas key="q" /> : "None"],
              ...(kept ? [["Its papers are kept until", showDate(kept)] as [string, ReactNode]] : []),
            ]}
          />
        </Section>
      );
    }
    return (
      <Section title="Closure" tools={<RefreshButton />}>
        {early ? <p className="muted">The recall is not decided yet. If the batch is not recalled, the decision ends it.</p> : null}
        <Missing title={`Before it is closed, ${countOf(missing.length, "thing")} to finish`} items={missing} />
        {capa && isQuality(user) ? (
          <div className="acts noprint" style={{ margin: "14px 0" }}>
            <Link className="btn ghost" href={`${CAPA}/new?recall=${r.id}`}>
              Open a CAPA from it
            </Link>
          </div>
        ) : null}
        {r.capas.length ? <p>Its CAPA: <Capas /></p> : null}
        {early || missing.length ? null : approver ? (
          <ActionForm action={closeRecallAction.bind(null, r.id)} confirm={`Close ${r.number}?`}>
            <Long name="conclusion" label="Conclusion, with what was learned" hint="After this, nothing in it can be changed." rows={4} required />
            <Send>Close the {whole}</Send>
          </ActionForm>
        ) : <p className="muted">{can(user, "approveQuality") ? "You coordinate it, so another Quality Approver closes it." : "A Quality Approver who does not coordinate it reads it and closes it."}</p>}
        <p className="small muted">It stays in the <Link href={RECALLS}>Recall Log</Link> with its number, however it ends.</p>
      </Section>
    );
  }

  function Capas() {
    return r.capas.map((n, i) => {
      const q = recordByNumber(store, n);
      return (
        <span key={n}>
          {i ? ", " : ""}
          {q && seenRecord(store, user, "capa", q.id) ? <Link href={`${CAPA}/${n}`}>{n}</Link> : n}
        </span>
      );
    });
  }
}
