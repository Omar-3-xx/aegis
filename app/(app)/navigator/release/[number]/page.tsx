import { SignField } from "@/ui/sign-field";
import { lateTraining } from "@/lib/training-block";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { mayWrite } from "@/lib/issue-manager";
import { isEnded, isQuality, recordByNumber, recordHref, runs, seenRecord, stateName } from "@/lib/quality-record";
import {
  delegatesOf, isMine, allClear, ANSWERS, CHECK_KEYS, CHECKS, checklistMissing, DAYS, DECISIONS, dutyWith, keptUntil, mayStore, mayWriteStep, PAPER, RECEIPT, RECEIPT_KEYS, RELEASE_PARTS, releaseLine, stepLabel, stepOpen, STEPS,
  type ReleaseEvent, type StepKind,
} from "@/lib/release";
import { decidesAs } from "@/lib/release-work";
import { nowIso, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { DEVIATIONS, NONCONFORMANCE } from "@/server/modules";
import { DECISIONS as DV_DECISIONS, deviationsOnBatch } from "@/lib/deviation";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { AttachFields, Pick, Reason } from "@/ui/issue-forms";
import { Choose, EvidencePart, JournalPart, Lines, Long, Missing, options, OwnerForm, Send, Short } from "@/ui/quality-forms";
import { RecordPage, turnOf, waitsOf } from "@/ui/record-page";
import { RefreshButton } from "@/ui/refresh";
import { BatchFields, productOf, quantityOf, releaseRoad } from "@/ui/release-parts";
import { Clock, clock, day, StrikeForm, TeamPart, When, Written } from "@/ui/step-parts";
import { Facts, Table } from "@/ui/ui";
import {
  checklistAction, decideReleaseAction, editBatchAction, finishChecklistAction, intoStockAction, liftHoldAction, putHoldAction, receiptAction, releaseStepAction, strikeReleaseAction, withdrawReleaseAction,
} from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

const TABS = [
  { id: "clock", label: "Clock" },
  { id: "batch", label: "The Batch" },
  { id: "receipt", label: "Receipt" },
  { id: "file", label: "Batch File" },
  { id: "checklist", label: "Checklist" },
  { id: "decision", label: "Decision" },
  { id: "stock", label: "Stock and Holds" },
  { id: "documents", label: "Documents" },
  { id: "journal", label: "Journal" },
] as const;
const YES_NO = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];

type Asked = { tab?: string; edit?: string; add?: string };

/** RL-01 to RL-08: one batch, from quarantine to saleable stock. Each form is shown only to the people it works for; the domain checks again. */
export default async function ReleasePage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const store = db();
  // TR-20: overdue training on this record's SOP, told before the password is typed.
  const lateSop = lateTraining(store, user.id, "release");
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "release", named.id) : null;
  if (!found) notFound();
  const r = releaseLine(store, found, nowIso());
  const b = r.batch;
  const open = deviationsOnBatch(store, b.product, b.batch);
  const asked = await searchParams;
  const ended = isEnded(r);
  const work = runs(user, r) && !ended;
  const store_ = mayStore(user, r) && !ended;
  const mayEdit = (work || store_) && !b.checked_at && !r.decision;

  const body: Record<(typeof TABS)[number]["id"], () => ReactNode> = {
    clock: () => Standing(),
    batch: () => (asked.edit === "1" && mayEdit ? Edit() : TheBatch()),
    receipt: () => Receipt(),
    file: () => File(),
    checklist: () => Checklist(),
    decision: () => Decision(),
    stock: () => Stock(),
    documents: () => (<EvidencePart store={store} user={user} r={r} actions={[]} />),
    journal: () => (<JournalPart store={store} user={user} r={r} adding={asked.add === "1"} />),
  };
  const turn = turnOf(ended ? [] : waitsOf(user, r, r.duties, (x) => isMine(user, { ...r, delegates: delegatesOf(store).filter((g) => !g.ended_at).map((g) => g.user_id) }, x)), (w) => body[w.tab as keyof typeof body]?.() ?? null);
  return (
    <RecordPage
      store={store} user={user} r={r} kind={`${b.product}, batch ${b.batch}`} road={r.state === "withdrawn" ? [] : releaseRoad(r)} next={r.next} turn={turn}
      parts={TABS.map((t) => ({ id: t.id, label: t.label, body: body[t.id]() }))} open={asked.tab ?? (asked.edit === "1" ? "batch" : undefined)}
      alert={
        <>
          {r.hold ? <p className="note"><b>On hold since {showTime(r.hold.at)}</b>, by {r.hold.by}: <Lines>{r.hold.reason}</Lines> It waits for Quality&apos;s decision.</p> : null}
          {r.setApart.length ? <p className="note"><b>Set apart under {r.setApart.join(", ")}.</b> It stays out of saleable stock until that report releases it.</p> : null}
        </>
      }
      about={[{ product: b.product, batch: b.batch }]} paper={PAPER.name}
    />
  );

  // ── Where it stands ──

  function Standing() {
    return (
      <>
        <Section title={r.hold ? "On hold" : r.setApart.length ? "Set apart" : stateName(r)} tools={<RefreshButton />}>
          <Clock duties={r.duties} who={(d) => dutyWith(r, d).who} />
        </Section>
        {work || (!ended && can(user, "approveQuality")) ? (
          <div className="noprint" style={{ marginTop: 22 }}>
            <OwnerForm store={store} user={user} r={r} />
            {can(user, "approveQuality") && !ended && !r.decisions.length ? (
              <details className="panel">
                <summary>It was entered twice, or by mistake: withdraw it</summary>
                <ActionForm action={withdrawReleaseAction.bind(null, r.id)} confirm={`Withdraw ${r.number}?`}>
                  <Reason hint="It keeps its number in the register, with this reason. A batch that was decided on goes on to its end." />
                  <Send warn>Withdraw it</Send>
                </ActionForm>
              </details>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  // ── RL-01: the batch ──

  function TheBatch() {
    return (
      <>
        <Section title="The Batch" tools={<RefreshButton />}>
          <Facts
            items={[
              ["Product", productOf(b)],
              ["Manufacturer", b.maker],
              ["Batch", b.batch],
              ["Quantity received", quantityOf(b.quantity, b.unit)],
              ["Manufactured and expiry", [b.made_on ? `made ${b.made_on}` : "", `expiry ${b.expiry}`].filter(Boolean).join(", ")],
              ["Arrived", `${showTime(b.arrived_at)}, entered by ${r.opener}`],
              ["Delivery note", b.delivery_ref || "Not given"],
              ["Follows it for Quality", r.owner],
              ...(r.own_ref ? [["Another reference", r.own_ref] as [string, ReactNode]] : []),
              ...(r.reports.length ? [["Non-conformance reports", <Reports key="n" />] as [string, ReactNode]] : []),
              ...(open.length ? [["Open deviations", <Deviations key="d" />] as [string, ReactNode]] : []),
            ]}
          />
          {mayEdit ? (
            <div className="acts noprint" style={{ marginTop: 14 }}>
              <Link className="btn ghost" href={`${recordHref(r, "batch")}&edit=1`}>
                Correct the batch
              </Link>
            </div>
          ) : null}
        </Section>
        <TeamPart store={store} r={r} parts={RELEASE_PARTS} work={work} about="Toll Manufacturing obtains the batch file, Regulatory Affairs confirms the registration, the store checks the receipt and moves the stock. While nobody of the store is named, whoever entered the batch does its part." />
      </>
    );
  }

  function Edit() {
    return (
      <Section title="Correct the Batch">
        <ActionForm action={editBatchAction.bind(null, r.id)}>
          <BatchFields store={store} r={r} b={b} asks="facts" />
          <Reason hint="It goes into the journal with your name. Once the checklist is finished, what the batch is is never rewritten." />
          <Send beside={<Link href={recordHref(r, "batch")}>Leave it as it is</Link>}>Save the batch</Send>
        </ActionForm>
      </Section>
    );
  }

  // ── RL-02: the receipt ──

  function Receipt() {
    if (b.receipt_at) {
      return (
        <Section title="The Receipt" count={`Checked ${clock(b.receipt_at)}`} tools={<RefreshButton />}>
          <p>Checked by {b.receipt_by}, {showTime(b.receipt_at)}.</p>
          <Table
            rows={RECEIPT_KEYS}
            keyOf={(k) => k}
            empty=""
            columns={[
              { label: "Check", cell: (k) => RECEIPT[k] },
              { label: "Answer", width: "6rem", cell: (k) => (b.receipt[k]?.answer === "no" ? <b style={{ color: "var(--sig)" }}>No</b> : "Yes") },
              { label: "Note", width: "38%", cell: (k) => <Lines>{b.receipt[k]?.note ?? ""}</Lines> },
            ]}
          />
          {r.receiptFailed.length ? (
            r.reports.length ? <p>It is reported on <Reports />.</p> : (
              <p className="note">
                <b>Something failed at receipt.</b> It is reported on a non-conformance report the same working day.{" "}
                {mayWrite(user) ? <Link href={`${NONCONFORMANCE}/new?release=${r.id}`}>Report it now</Link> : null}
              </p>
            )
          ) : null}
        </Section>
      );
    }
    return (
      <Section title="Check the Receipt" tools={<RefreshButton />}>
        <p>Against the order and the delivery note, the same day it arrives. A no is described here, and reported on a non-conformance report.</p>
        {store_ ? (
          <ActionForm action={receiptAction.bind(null, r.id)} confirm="Record the receipt? It is checked once.">
            {RECEIPT_KEYS.map((k) => (
              <div key={k} className="row">
                <Choose name={`r_${k}`} label={RECEIPT[k]} options={YES_NO} required />
                <Short name={`rn_${k}`} label="What is wrong, or a note" hint="Needed for a no." max={1000} />
              </div>
            ))}
            <When label="When it was checked" />
            <Send>Record the receipt</Send>
          </ActionForm>
        ) : <p className="muted">{ended ? "It is ended." : "The store, whoever entered the batch, its owner or Quality checks it."}</p>}
      </Section>
    );
  }

  // ── RL-03: the batch file ──

  function File() {
    const kinds: StepKind[] = ["registration", "file_complete", "chased"];
    return (
      <>
        <Section title="The Batch File" tools={<RefreshButton />}>
          <p>Toll Manufacturing obtains the batch file from the manufacturer, and Regulatory Affairs confirms what the batch is checked against. A missing document is chased until it arrives; the batch stays in quarantine.</p>
          <Steps kinds={kinds} />
        </Section>
        <Done kinds={kinds} />
      </>
    );
  }

  function Steps({ kinds }: { kinds: StepKind[] }) {
    const due = new Set(r.duties.filter((d) => !d.done).map((d) => d.key));
    const open = kinds.filter((k) => stepOpen(r, k) && mayWriteStep(user, r, k));
    if (!open.length) return <p className="muted">{ended ? "It is ended, so nothing is added." : "Nothing is open here for you now."}</p>;
    return open.map((k) => {
      const s = STEPS[k];
      return (
        <details key={k} className="panel noprint" open={open.length === 1}>
          <summary>
            {s.label}
            {due.has(k) ? null : <span className="muted">&nbsp;(when it applies)</span>}
          </summary>
          <ActionForm action={releaseStepAction.bind(null, r.id, k)}>
            <div className="row">
              <When label="When" />
              {s.ref ? <Short name="ref" label={s.ref} required /> : null}
            </div>
            <Long name="detail" label={s.detail} rows={3} required />
            <AttachFields folded={s.evidence ? undefined : "Attach a file, a link or a document"} />
            <Send>Record it</Send>
          </ActionForm>
        </details>
      );
    });
  }

  function Done({ kinds }: { kinds: StepKind[] }) {
    const events = r.events.filter((e) => kinds.includes(e.kind)).map((e) => ({ ...e, until_on: null }));
    if (!events.length) return null;
    const strike = (e: ReleaseEvent) => ((e.kind === "manager_review" ? can(user, "approveQuality") : work) && !((e.kind === "file_complete" || e.kind === "registration") && b.checked_at) ? <StrikeForm action={strikeReleaseAction.bind(null, r.id, e.id)} /> : null);
    return (
      <Section title="Written" count={events.filter((e) => !e.struck_at).length}>
        <Written events={events} label={(e) => stepLabel(e.kind)} until="New date:" strike={strike} />
      </Section>
    );
  }

  // ── RL-04: the checklist ──

  function Checklist() {
    const c = b.checklist;
    const writes = isQuality(user) && !ended && (r.state === "review" || r.state === "held");
    const missing = checklistMissing(c);
    const held = r.decision?.decision === "held" && !b.checked_at ? r.decision : null;
    if (!writes) {
      return (
        <Section title="Batch Release Checklist, Part A" count={b.checked_at ? `Finished ${clock(b.checked_at)}` : `${CHECK_KEYS.length - missing.length} of ${CHECK_KEYS.length} answered`} tools={<RefreshButton />}>
          {!b.receipt_at || !r.step("file_complete") ? <p className="muted">It is completed once the receipt is checked and the batch file is complete.</p> : null}
          {b.checked_at ? <p>Completed by {b.checked_by}, {showTime(b.checked_at)}.{b.check_no > 1 ? ` This is its ${b.check_no === 2 ? "second" : `${b.check_no}th`} completion.` : ""}</p> : null}
          <CheckTable />
        </Section>
      );
    }
    return (
      <>
        <Section title="Batch Release Checklist, Part A" count={`${CHECK_KEYS.length - missing.length} of ${CHECK_KEYS.length} answered`} tools={<RefreshButton />}>
          {held ? <p className="note"><b>Held on {day(held.at)}</b>, waiting for: <Lines>{held.waiting_for}</Lines> Complete the checklist again when it has arrived.</p> : <p>Answer each check with the evidence you saw. A no, and a check that does not apply, say why. It is completed within {DAYS.checklist} working days of the batch file being complete.</p>}
          <ActionForm key={JSON.stringify(c)} action={checklistAction.bind(null, r.id)}>
            {CHECK_KEYS.map((k) => (
              <fieldset key={k} className="fld" style={{ border: 0, padding: 0, margin: "0 0 14px" }}>
                <b>{CHECKS[k].label}</b>
                <div className="small muted" style={{ marginBottom: 6 }}>{CHECKS[k].confirms}</div>
                <div className="row">
                  <Choose name={`a_${k}`} label="Answer" value={c[k]?.answer} options={options(ANSWERS)} />
                  <Short name={`e_${k}`} label="Evidence seen" hint="Such as the certificate's number." value={c[k]?.evidence} max={1000} />
                </div>
                <Long name={`n_${k}`} label="Note" hint="Needed for a no, or not applicable." value={c[k]?.note} rows={1} max={2000} />
              </fieldset>
            ))}
            <Send>Save the checklist</Send>
          </ActionForm>
        </Section>
        <Section title="Finish It">
          <Missing title="Still to answer" items={missing} />
          {missing.length ? null : (
            <>
              {allClear(c) ? null : <p className="note"><b>A check is answered no.</b> The batch cannot be released; it is rejected, or held until what is missing arrives.</p>}
              <ActionForm action={finishChecklistAction.bind(null, r.id)} confirm="Finish the checklist? It is locked after it, and the days to decide begin.">
                <Send>Finish the checklist</Send>
              </ActionForm>
            </>
          )}
        </Section>
      </>
    );
  }

  function CheckTable() {
    return (
      <Table
        rows={CHECK_KEYS}
        keyOf={(k) => k}
        empty=""
        columns={[
          { label: "Check", width: "34%", cell: (k) => <><b>{CHECKS[k].label}</b><div className="small muted">{CHECKS[k].confirms}</div></> },
          { label: "Answer", width: "8rem", cell: (k) => { const a = b.checklist[k]?.answer; return a ? (a === "no" ? <b style={{ color: "var(--sig)" }}>No</b> : ANSWERS[a]) : <span className="muted">Not yet</span>; } },
          { label: "Evidence and note", cell: (k) => <>{b.checklist[k]?.evidence}{b.checklist[k]?.note ? <div className="small"><Lines>{b.checklist[k]?.note}</Lines></div> : null}</> },
        ]}
      />
    );
  }

  // ── RL-05 to RL-07: the decision ──

  function Decision() {
    const as = r.state === "decide" ? decidesAs(store, user, r) : null;
    const review = stepOpen(r, "manager_review") && mayWriteStep(user, r, "manager_review");
    return (
      <>
        {r.decisions.length ? (
          <Section title="Decisions" count={r.decisions.length > 1 ? "The last one counts" : undefined} tools={<RefreshButton />}>
            <Table
              rows={[...r.decisions].reverse()}
              keyOf={(x) => x.no}
              empty=""
              columns={[
                { label: "On", width: "19%", cell: (x) => clock(x.at) },
                { label: "Decided", cell: (x) => <><b>{DECISIONS[x.decision]}</b><div className="small"><Lines>{x.reason}</Lines></div>{x.waiting_for ? <div className="small">It waits for: <Lines>{x.waiting_for}</Lines></div> : null}</> },
                { label: "Signed by", width: "24%", cell: (x) => <>{x.by}{x.delegate ? <div className="small">QA delegate</div> : null}</> },
              ]}
            />
            {r.decision?.delegate && r.decision.decision === "released" ? <p>{r.step("manager_review") ? `The QA Manager reviewed it: ${r.step("manager_review")?.by}, ${showTime(r.step("manager_review")?.at)}.` : "The QA Manager reviews the delegate's release when he is back."}</p> : null}
          </Section>
        ) : null}
        {r.state === "decide" ? (
          <Section title="Batch Release Checklist, Part B: the Decision">
            <CheckTable />
            <div style={{ height: 14 }} />
            {as && "stop" in as ? <p className="muted">{as.stop}</p> : (
              <ActionForm action={decideReleaseAction.bind(null, r.id)} confirm={`Sign the decision on ${r.number}? It is never rewritten.`}>
                {allClear(b.checklist) ? null : <p className="note"><b>A check is answered no.</b> It is rejected, or held until what is missing arrives. There is no conditional release.</p>}
                <div className="row">
                  <Pick name="decision" label="The decision" value={null} options={options(DECISIONS).filter((o) => o.value !== "released" || allClear(b.checklist))} required />
                  <When label="The time of the decision" />
                </div>
                <Long name="reason" label="Why" rows={3} required />
                <Long name="waitingFor" label="What it waits for" hint="Only when it is held: the information that must arrive before the checklist is completed again." rows={2} max={1000} />
                <p className="small muted">You sign as {as && "delegate" in as && as.delegate ? `${user.name}, QA delegate` : user.name}. Your password, your name and the time are the signature.</p>
                <SignField late={lateSop} />
                <Send>Sign the decision</Send>
              </ActionForm>
            )}
          </Section>
        ) : !r.decisions.length ? (
          <Section title="The Decision"><p className="muted">{ended ? "It ended without a decision." : `It is decided once its checklist is finished, within ${DAYS.decide} working days.`}</p></Section>
        ) : null}
        {review ? (
          <Section title="Review the Delegate's Release">
            <Steps kinds={["manager_review"]} />
          </Section>
        ) : null}
        <Done kinds={["manager_review"]} />
      </>
    );
  }

  // ── RL-07, RL-08: into stock, and holds ──

  function Stock() {
    const released = r.decision?.decision === "released";
    const kept = keptUntil(r);
    const moves = released && !b.stocked_at && mayStore(user, r) && !r.hold && !r.setApart.length;
    return (
      <>
        <Section title="Saleable Stock" tools={<RefreshButton />}>
          {b.stocked_at ? (
            <Facts
              items={[
                ["Moved into saleable stock", `${quantityOf(b.stocked_qty ?? 0, b.unit)}, ${showTime(b.stocked_at)}`],
                ["By", b.stocked_by],
                ...(b.stock_ref ? [["Stock record", b.stock_ref] as [string, ReactNode]] : []),
                ...(r.closed_at ? [["Closed", `${r.closer}, ${showTime(r.closed_at)}`], ["Conclusion", <Lines key="c">{r.conclusion}</Lines>]] as [string, ReactNode][] : []),
                ...(kept ? [["Its papers are kept until", showDate(kept)] as [string, ReactNode]] : []),
              ]}
            />
          ) : r.state === "rejected" ? (
            <p>It was rejected, so it never goes into saleable stock. Its stock is under <Reports />.</p>
          ) : !released ? (
            <p className="muted">A batch goes into saleable stock only on a signed release.</p>
          ) : moves ? (
            <ActionForm action={intoStockAction.bind(null, r.id)} confirm="Move it into saleable stock?">
              <p>On a copy of the signed certificate, {PAPER.code}.</p>
              <div className="row">
                <Short name="quantity" type="number" label="Quantity moved" hint={`Of the ${quantityOf(b.quantity, b.unit)} received.`} value={String(b.quantity)} required />
                <Short name="ref" label="Stock record" hint="Its reference in the store's system." />
                <When label="When it was moved" />
              </div>
              <Send>Move it into saleable stock</Send>
            </ActionForm>
          ) : <p className="muted">{r.hold ? "It is on hold, so it stays where it is." : r.setApart.length ? `${r.setApart.join(", ")} has it set apart, so it stays where it is.` : "The store moves it, on the signed certificate."}</p>}
        </Section>
        <Holds />
      </>
    );
  }

  function Holds() {
    const released = r.decision?.decision === "released";
    if (!released && !r.holds.length) return null;
    return (
      <Section title="Holds" count={r.holds.length ? countOf(r.holds.length, "hold") : undefined}>
        <p>Released stock whose quality comes into doubt, from a deviation, a complaint, a recall or other information, is put on hold at once. Quality lifts the hold, or reports it on a non-conformance report.</p>
        {r.holds.length ? (
          <Table
            rows={r.holds}
            keyOf={(h) => h.id}
            empty=""
            columns={[
              { label: "Put on hold", width: "22%", cell: (h) => <>{clock(h.at)}<div className="small">{h.by}</div></> },
              { label: "Why", cell: (h) => <><Lines>{h.reason}</Lines>{h.source_ref ? <div className="small">From {h.source_ref}</div> : null}</> },
              { label: "How it ended", width: "32%", cell: (h) => (h.ncr ? <>Reported on <Link href={`${NONCONFORMANCE}/${h.ncr}`}>{h.ncr}</Link></> : h.lifted_at ? <>Lifted, {clock(h.lifted_at)}, by {h.lifted_by}<div className="small"><Lines>{h.lift_reason ?? ""}</Lines></div></> : <b style={{ color: "var(--sig)" }}>On hold</b>) },
            ]}
          />
        ) : null}
        {released && !r.hold && mayWrite(user) ? (
          <details className="panel noprint" style={{ marginTop: 14 }}>
            <summary>Put it on hold</summary>
            <ActionForm action={putHoldAction.bind(null, r.id)} confirm="Put this batch on hold? It stops at once.">
              <Long name="reason" label="Why its quality is in doubt" rows={2} max={2000} required />
              <Short name="sourceRef" label="Where it comes from" hint="The deviation, complaint or recall, or the information." />
              <Send warn>Put it on hold</Send>
            </ActionForm>
          </details>
        ) : null}
        {r.hold ? (
          <div className="acts noprint" style={{ marginTop: 14 }}>
            {mayWrite(user) ? <Link className="btn" href={`${NONCONFORMANCE}/new?release=${r.id}`}>Report it on a non-conformance report</Link> : null}
          </div>
        ) : null}
        {r.hold && can(user, "approveQuality") ? (
          <details className="panel noprint" style={{ marginTop: 14 }}>
            <summary>Lift the hold</summary>
            <ActionForm action={liftHoldAction.bind(null, r.id)}>
              <Long name="reason" label="Why its quality is no longer in doubt" rows={2} max={2000} required />
              <Send>Lift the hold</Send>
            </ActionForm>
          </details>
        ) : null}
      </Section>
    );
  }

  /** DV-07: the open deviations on this batch. While one is not decided to release it, the batch is not released. */
  function Deviations() {
    return open.map((x, i) => (
      <span key={x.id}>
        {i ? ", " : ""}
        {seenRecord(store, user, "deviation", x.id) ? <Link href={`${DEVIATIONS}/${x.number}`}>{x.number}</Link> : x.number}
        {x.decision ? ` (${DV_DECISIONS[x.decision].label.toLowerCase()})` : " (not decided: it cannot be released yet)"}
      </span>
    ));
  }

  /** The non-conformance reports on this batch, each a link for whoever may see it. */
  function Reports() {
    return r.reports.map((n, i) => (
      <span key={n.id}>
        {i ? ", " : ""}
        {seenRecord(store, user, "nonconformance", n.id) ? <Link href={`${NONCONFORMANCE}/${n.number}`}>{n.number}</Link> : n.number}
      </span>
    ));
  }
}
