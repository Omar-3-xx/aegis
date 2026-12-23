import { SignField } from "@/ui/sign-field";
import { isSmallStock } from "@/lib/small-path";
import { lateTraining } from "@/lib/training-block";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import {
  canNow, isMine, closeMissing, DAYS, disposeDue, DISPOSITIONS, dutyWith, INVESTIGATION, INVESTIGATION_KEYS, investigationMissing, keptUntil, mayInvestigate, mayStock, mayWriteStep, ncLine, NONCONFORMANCE_PARTS, PAPER, PLACES, repeatsOf,
  STAGES, stepLabel, stepOpen, STEPS, stockOpen, type NcEvent, type StepKind,
} from "@/lib/nonconformance";
import { withdrawStops } from "@/lib/nonconformance-work";
import { issueName, seenIssue } from "@/lib/issue-manager";
import { isApprover, isEnded, isQuality, recordByNumber, recordHref, runs, seenRecord, stateName } from "@/lib/quality-record";
import { closingSummary } from "@/lib/record-summary";
import { levelOf } from "@/lib/report-sort";
import { nowIso, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { draftConclusionAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ClaudeDraft } from "@/ui/claude-draft";
import { CAPA, NONCONFORMANCE, RELEASES } from "@/server/modules";
import { Section } from "@/ui/bar";
import { SimilarRecords } from "@/ui/similar-records";
import { ActionForm } from "@/ui/client";
import { AttachFields, Pick, Reason } from "@/ui/issue-forms";
import { Choose, EvidencePart, JournalPart, Lines, Long, Missing, options, OwnerForm, Send, Short } from "@/ui/quality-forms";
import { RecordPage, turnOf, waitsOf } from "@/ui/record-page";
import { FilledNotice } from "@/ui/record-summary";
import { Carried, StockDecision } from "@/ui/small-path-parts";
import { RefreshButton } from "@/ui/refresh";
import { cameFrom, SortedAs } from "@/ui/report-parts";
import { DispositionTable, quantityOf, ReportFields, reportRoad, StockFields } from "@/ui/release-parts";
import { StepBox, Clock, clock, StrikeForm, TeamPart, When, Written } from "@/ui/step-parts";
import { Facts, Table } from "@/ui/ui";
import {
  assessAction, closeReportAction, coverAction, disposeAction, editReportAction, finishInvestigationAction, investigationAction, reportStepAction, stockAction, strikeReportAction, withdrawReportAction,
} from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

const TABS = [
  { id: "clock", label: "Clock" },
  { id: "report", label: "The Report" },
  { id: "assessment", label: "Assessment" },
  { id: "steps", label: "Steps" },
  { id: "investigation", label: "Investigation" },
  { id: "disposition", label: "Disposition and Closure" },
  { id: "documents", label: "Documents" },
  { id: "journal", label: "Journal" },
] as const;
const YES_NO = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];

type Asked = { tab?: string; edit?: string; add?: string };

/** RL-09 to RL-12: one non-conformance report. Each form is shown only to the people it works for; the domain checks again. */
export default async function ReportPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const store = db();
  // TR-20: overdue training on this record's SOP, told before the password is typed.
  const lateSop = lateTraining(store, user.id, "nonconformance");
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "nonconformance", named.id) : null;
  if (!found) notFound();
  const r = ncLine(store, found, nowIso());
  const n = r.report;
  const asked = await searchParams;
  const ended = isEnded(r);
  const work = runs(user, r) && !ended;
  const approver = isApprover(user, r) && !ended;
  const mayEdit = work && !n.assessed_at;
  /** What stands between a Quality Approver and the report they own. */
  const other = (does: string) => <p className="muted">{can(user, "approveQuality") ? `You own it, so another Quality Approver ${does} it.` : `A Quality Approver who does not own it ${does} it.`}</p>;

  const body: Record<(typeof TABS)[number]["id"], () => ReactNode> = {
    clock: () => Standing(),
    report: () => (asked.edit === "1" && mayEdit ? Edit() : TheReport()),
    assessment: () => Assessment(),
    steps: () => Steps(),
    investigation: () => Investigation(),
    disposition: () => Disposition(),
    documents: () => (<EvidencePart store={store} user={user} r={r} actions={[]} />),
    journal: () => (<JournalPart store={store} user={user} r={r} adding={asked.add === "1"} />),
  };
  const turn = turnOf(ended ? [] : waitsOf(user, r, r.duties, (x) => isMine(user, r, x) && canNow(r, x)), (w) => w.tab === "steps" ? Steps({ only: [w.key] }) : body[w.tab as keyof typeof body]?.() ?? null);
  return (
    <RecordPage
      summary={r.state === "close" ? closingSummary(r) : undefined}
      store={store} user={user} r={r} kind={STAGES[n.stage]} road={r.state === "withdrawn" ? [] : reportRoad(r)} next={r.next} turn={turn}
      parts={TABS.map((t) => ({ id: t.id, label: t.label, body: body[t.id]() }))} open={asked.tab ?? (asked.edit === "1" ? "report" : undefined)}
      about={[{ product: n.product, batch: "" }, ...r.stock.map((l) => ({ product: n.product, batch: l.batch }))]} paper={PAPER.name}
    />
  );

  // ── Where it stands ──

  function Standing() {
    const stops = withdrawStops(store, r);
    return (
      <>
        <Section title={`${STAGES[n.stage]}: ${stateName(r).toLowerCase()}`} tools={<RefreshButton />}>
          <Clock duties={r.duties} who={(d) => dutyWith(r, d).who} />
        </Section>
        {work || approver ? (
          <div className="noprint" style={{ marginTop: 22 }}>
            <OwnerForm store={store} user={user} r={r} />
            {approver && !stops ? (
              <details className="panel">
                <summary>It was reported twice, or fails no requirement: withdraw it</summary>
                <ActionForm action={withdrawReportAction.bind(null, r.id)} confirm={`Withdraw ${r.number}?`}>
                  <Reason hint="It keeps its number in the register, with this reason. A suspected falsified product, or stock already decided on, goes on to its end." />
                  <Send warn>Withdraw the report</Send>
                </ActionForm>
              </details>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  // ── RL-09: Part A, the report and its stock ──

  function TheReport() {
    const issue = r.issue_id ? seenIssue(store, user, r.issue_id) : null;
    const repeats = repeatsOf(store, r);
    const lists = mayStock(user, r) && stockOpen(r);
    return (
      <>
        <Section title="The Report" tools={<RefreshButton />}>
          <Facts
            items={[
              ["Where it was found", STAGES[n.stage]],
              ["Product", [n.product, n.strength].filter(Boolean).join(", ")],
              ["Manufacturer", n.maker || "Not known"],
              ["What failed", <Lines key="f">{n.failed}</Lines>],
              ["The requirement it fails", n.against],
              ["Where the stock was put", PLACES[n.placed]],
              ["Found", `${showTime(n.found_at)}, by ${n.finder}`],
              ["Reported", showTime(r.opened_at)],
              ["Follows it for Quality", r.owner],
              ...(n.release && n.release_id ? [["Its batch release", seenRecord(store, user, "release", n.release_id) ? <Link key="b" href={`${RELEASES}/${n.release}`}>{n.release}</Link> : n.release] as [string, ReactNode]] : []),
              ...(n.links ? [["Linked to", n.links] as [string, ReactNode]] : []),
              ...(r.own_ref && r.own_ref !== levelOf(store, r.id)?.report ? [["Another reference", r.own_ref] as [string, ReactNode]] : []),
              ...cameFrom(store, user, r.id),
              ...(issue ? [["From the Issue Manager", <Link key="i" href={`/navigator/issues/${issue.id}`}>{issueName(issue)}: {issue.subject}</Link>] as [string, ReactNode]] : []),
            ]}
          />
          {repeats.length ? <p className="note"><b>It came back.</b> The same manufacturer in the twelve months before: <Records numbers={repeats} />. A repeat is raised with the manufacturer and may open a CAPA.</p> : null}
          {mayEdit ? (
            <div className="acts noprint" style={{ marginTop: 14 }}>
              <Link className="btn ghost" href={`${recordHref(r, "report")}&edit=1`}>
                Correct the report
              </Link>
            </div>
          ) : null}
        </Section>
        <Section title="The Stock Set Apart" count={r.stock.length}>
          <Table
            rows={r.stock}
            keyOf={(l) => l.id}
            empty="No stock is listed yet."
            columns={[
              { label: "Batch", cell: (l) => <><b>{l.batch}</b>{lists && !n.assessed_at ? <Fix id={l.id} /> : null}</> },
              { label: "Quantity", width: "22%", cell: (l) => quantityOf(l.quantity, l.unit) },
              { label: "Expiry", width: "14%", cell: (l) => l.expiry || "Not given" },
              { label: "Listed", width: "22%", cell: (l) => <>{clock(l.added_at)}<div className="small">{l.by}</div></> },
            ]}
          />
          {lists ? (
            <details className="panel noprint" style={{ marginTop: 14 }}>
              <summary>Add a batch</summary>
              <ActionForm action={stockAction.bind(null, r.id, null)}>
                <StockFields required />
                <Send>Add it</Send>
              </ActionForm>
            </details>
          ) : <p className="small muted">{stockOpen(r) ? "The store, whoever found it, its owner or Quality lists the stock." : "The stock is decided on, so its list is locked."}</p>}
        </Section>
        <TeamPart store={store} r={r} parts={NONCONFORMANCE_PARTS} work={work} about="The store sets the stock apart and carries out the disposition, Toll Manufacturing works with the manufacturer, Regulatory Affairs tells the Authority. While nobody of the store is named, whoever found it does its part." />
      </>
    );
  }

  function Fix({ id }: { id: number }) {
    const l = r.stock.find((x) => x.id === id);
    if (!l) return null;
    return (
      <details className="noprint">
        <summary className="small">Correct it</summary>
        <ActionForm action={stockAction.bind(null, r.id, id)}>
          <StockFields s={l} required />
          <Reason />
          <Send small>Save</Send>
        </ActionForm>
      </details>
    );
  }

  function Edit() {
    return (
      <Section title="Correct the Report">
        <ActionForm action={editReportAction.bind(null, r.id)}>
          <ReportFields store={store} r={r} n={n} asks="facts" />
          <Reason hint="It goes into the journal with your name. Once it is assessed, what it says is never rewritten." />
          <Send beside={<Link href={recordHref(r, "report")}>Leave it as it is</Link>}>Save the report</Send>
        </ActionForm>
      </Section>
    );
  }

  // ── RL-10: Part B, the assessment ──

  function Assessment() {
    if (n.assessed_at) {
      return (
        <Section title="The Assessment" count={`Assessed ${clock(n.assessed_at)}`} tools={<RefreshButton />}>
          <Facts
            items={[
              ["The risk to patients", <Lines key="r">{n.risk}</Lines>],
              ["Other batches, products or stock", <Lines key="o">{n.others}</Lines>],
              ["Other stock held", n.others_held ? "Yes, at once" : "No"],
              ["To be told", <Lines key="t">{n.told}</Lines>],
              ["Assessed by", `${n.assessor}, ${showTime(n.assessed_at)}`],
            ]}
          />
        </Section>
      );
    }
    // RL-13: a small quantity is assessed, explained and decided on at once.
    if (approver && isSmallStock(r)) {
      return (
        <>
          <Section title="Decide It"><SortedAs db={store} recordId={r.id} /><StockDecision r={r} late={lateSop} /></Section>
          <details className="panel noprint"><summary>It may touch other stock, or somebody outside: assess it in its own parts</summary><Assess /></details>
        </>
      );
    }
    return <Assess />;
  }

  function Assess() {
    return (
      <Section title="Assess It" tools={<RefreshButton />}>
        <p>How serious it is for patients, and whether other stock may fail the same way. A suspected falsified product, or a defect that may need a recall, is raised under the recall guideline at once.</p>
        <SortedAs db={store} recordId={r.id} />
        {approver ? (
          <ActionForm action={assessAction.bind(null, r.id)} confirm="Record the assessment? It is never rewritten.">
            <Long name="risk" label="The risk to patients" rows={3} required />
            <Long name="others" label="Could other batches, products or stock be affected the same way?" rows={2} required />
            <Choose name="othersHeld" label="Is other stock held at once?" options={YES_NO} required />
            <Long name="told" label="Who must be told" hint="The manufacturer, the Authority, the distributor, the Chief Executive Officer." rows={2} max={2000} required />
            <Send>Record the assessment</Send>
          </ActionForm>
        ) : other("assesses")}
      </Section>
    );
  }

  // ── The steps ──

  /** All that is open here, or only the step that is the turn of whoever reads the page, with its form open. */
  function Steps({ only }: { only?: string[] } = {}) {
    const due = new Set(r.duties.filter((d) => !d.done).map((d) => d.key));
    const writes = (k: StepKind) => mayWriteStep(user, r, k) || (STEPS[k].part === "store" && mayStock(user, r));
    const open = (Object.keys(STEPS) as StepKind[]).filter((k) => stepOpen(r, k) && writes(k) && k !== "no_capa");
    const offered = only ? open.filter((k) => only.includes(k)) : [...open.filter((k) => due.has(k)), ...open.filter((k) => !due.has(k))];
    const strike = (e: NcEvent) => {
      const approverStep = e.kind === "covered" || (e.kind !== "report" && STEPS[e.kind].part === "approver");
      return (approverStep ? can(user, "approveQuality") : work) && !(e.kind === "report" && r.disposition) ? <StrikeForm action={strikeReportAction.bind(null, r.id, e.id)} /> : null;
    };
    const forms = offered.map((k) => <StepForm key={k} kind={k} due={due.has(k)} open={!!only} />);
    if (only) return forms.length ? <>{forms}</> : null;
    return (
      <>
        <Section title="Record a Step" tools={<RefreshButton />}>
          {offered.length ? <p>Write it the moment it is done, with the time it really happened.</p> : <p className="muted">{ended ? "It is ended, so nothing is added." : "Nothing is open here for you now."}</p>}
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
        <ActionForm action={reportStepAction.bind(null, r.id, kind)}>
          <div className="row">
            <When label="When" />
            {s.ref ? <Short name="ref" label={s.ref} required /> : null}
          </div>
          {kind === "done" ? <Carried r={r} /> : null}
          <Long name="detail" label={s.detail} rows={3} required={s.asks} />
          <AttachFields folded={s.evidence ? undefined : "Attach a file, a link or a document"} />
          <Send>Record the step</Send>
        </ActionForm>
      </StepBox>
    );
  }

  // ── RL-10: Part C, the investigation ──

  function Investigation() {
    const done = r.step("report");
    const missing = investigationMissing(n);
    const writes = !!n.assessed_at && !done && !ended && mayInvestigate(user, r);
    const answers = INVESTIGATION_KEYS.map((k) => [INVESTIGATION[k], n.investigation[k] ? <Lines key={k}>{n.investigation[k]}</Lines> : ""] as [string, ReactNode]);
    return (
      <>
        <Section title="The Investigation" count={done ? `Finished ${clock(done.at)}` : `${INVESTIGATION_KEYS.length - missing.length} of ${INVESTIGATION_KEYS.length} written`} tools={<RefreshButton />}>
          {n.assessed_at ? (
            <p>
              {n.stage === "release" ? "The manufacturer investigates, through Toll Manufacturing, against Sato's quality agreement." : n.stage === "recall" || n.stage === "falsified" ? "It is investigated under the recall guideline." : "The store investigates, with the manufacturer where the cause may be its own."}{" "}
              In proportion to its risk. <Link href={`${NONCONFORMANCE}?${new URLSearchParams({ view: "all", q: n.product })}`}>Other reports on {n.product}</Link>
            </p>
          ) : <p className="muted">It is assessed first.</p>}
          {writes ? (
            <ActionForm key={JSON.stringify(n.investigation)} action={investigationAction.bind(null, r.id)}>
              {INVESTIGATION_KEYS.map((k) => (
                <Long key={k} name={`i_${k}`} label={INVESTIGATION[k]} value={n.investigation[k]} rows={2} />
              ))}
              <Send>Save what is written</Send>
            </ActionForm>
          ) : n.assessed_at ? <Facts items={answers} /> : null}
        </Section>
        {writes ? (
          <Section title="Finish It">
            <Missing title="Still to write" items={missing} />
            {missing.length ? null : (
              <ActionForm action={finishInvestigationAction.bind(null, r.id)} confirm="Finish the investigation? What it says is locked after it.">
                <When label="The time it was finished" />
                <AttachFields folded="Attach the report of the manufacturer or the store" />
                <Send>Finish the investigation</Send>
              </ActionForm>
            )}
          </Section>
        ) : null}
        {work ? <SimilarRecords recordId={r.id} /> : null}
      </>
    );
  }

  // ── RL-11: Part D, the disposition, and the close ──

  function Disposition() {
    const d = r.disposition;
    const decides = approver && !!r.step("report") && !r.step("done");
    const form = (
      <ActionForm action={disposeAction.bind(null, r.id)} confirm={`Record what happens to the stock of ${r.number}?`}>
        <DispositionTable />
        <div style={{ height: 12 }} />
        <div className="row">
          <Pick name="disposition" label="What happens to the stock" value={d?.disposition ?? null} options={Object.entries(DISPOSITIONS).map(([value, x]) => ({ value, label: x.label })).filter((o) => n.stage !== "falsified" || o.value === "authority")} required />
          <When label="The time of the decision" />
        </div>
        <Long name="reason" label="Why" hint="When in doubt, it is not released." rows={3} required />
        <SignField late={lateSop} />
        <Send>{d ? "Decide it again" : "Record the disposition"}</Send>
      </ActionForm>
    );
    return (
      <>
        {r.dispositions.length ? (
          <Section title="The Disposition" count={r.dispositions.length > 1 ? "The last one counts" : undefined} tools={<RefreshButton />}>
            <Table
              rows={[...r.dispositions].reverse()}
              keyOf={(x) => x.no}
              empty=""
              columns={[
                { label: "On", width: "19%", cell: (x) => clock(x.at) },
                { label: "Decided", cell: (x) => <><b>{DISPOSITIONS[x.disposition].label}</b><div className="small"><Lines>{x.reason}</Lines></div></> },
                { label: "By", width: "22%", cell: (x) => x.by },
              ]}
            />
          </Section>
        ) : null}
        {ended ? null : !r.step("report") ? (
          <Section title="The Disposition"><p className="muted">It is decided once its investigation is finished, and within {DAYS.dispose} days of the report: by {clock(disposeDue(n))}.</p></Section>
        ) : d ? (decides ? <details className="panel noprint" style={{ marginTop: 22 }}><summary>Decide it again</summary>{form}</details> : null) : (
          <Section title="Decide It">{decides ? form : other("decides")}</Section>
        )}
        {r.step("report") || ended ? <Closure /> : null}
      </>
    );
  }

  function Closure() {
    const missing = closeMissing(r);
    const kept = keptUntil(r);
    const covered = r.step("covered");
    const noCapa = r.step("no_capa");
    const settles = approver && !!r.step("report") && !r.capaSettled;
    const capa: ReactNode = r.capas.length ? <Records numbers={r.capas} /> : covered ? <><Records numbers={[covered.ref]} />, which covers it: {covered.detail}</> : noCapa ? <>None is needed: {noCapa.detail}</> : "Not yet";
    if (ended) {
      return (
        <Section title="Closure">
          <Facts
            items={[
              ["Ended by", `${r.closer}, ${showTime(r.closed_at)}`],
              ["Conclusion", <Lines key="c">{r.conclusion}</Lines>],
              ...(r.state === "closed" ? [["Its CAPA", capa] as [string, ReactNode]] : []),
              ...(kept ? [["Its papers are kept until", showDate(kept)] as [string, ReactNode]] : []),
            ]}
          />
        </Section>
      );
    }
    return (
      <Section title="Closure">
        <Missing title={`Before it is closed, ${countOf(missing.length, "thing")} to finish`} items={missing} />
        <Facts items={[["Its CAPA", capa]]} />
        {isQuality(user) && !r.capaSettled ? (
          <div className="acts noprint" style={{ margin: "14px 0" }}>
            <Link className="btn ghost" href={`${CAPA}/new?nonconformance=${r.id}`}>Open a CAPA from it</Link>
          </div>
        ) : null}
        {settles ? (
          <>
            <details className="panel noprint">
              <summary>An open CAPA covers it already</summary>
              <ActionForm action={coverAction.bind(null, r.id)}>
                <Short name="capa" label="Its number" hint="Such as CAPA-2026-001." max={20} required />
                <Long name="reason" label="Why it covers this report" rows={2} max={2000} required />
                <Send>Record it</Send>
              </ActionForm>
            </details>
            {stepOpen(r, "no_capa") ? <StepForm kind="no_capa" due /> : null}
          </>
        ) : null}
        {r.state !== "close" ? null : approver ? (
          <div style={{ marginTop: 14 }}>
            <ActionForm action={closeReportAction.bind(null, r.id)} confirm={`Close ${r.number}?`}>
              <Long name="conclusion" label="Conclusion" hint="After this, nothing in it can be changed." rows={3} required />
              <ClaudeDraft action={draftConclusionAction.bind(null, "nonconformance", r.id)} label="Draft the conclusion with Claude" intro="Claude drafts the conclusion from what this record says, with no one's name in what is sent, and lists what it does not show. You read it against the record, correct it, and sign." />
              <SignField late={lateSop} />
              <Send>Close the report</Send>
            </ActionForm>
          </div>
        ) : other("reads it and closes")}
      </Section>
    );
  }

  /** Other records by their numbers: each opens for a person who may see it. */
  function Records({ numbers }: { numbers: string[] }) {
    return numbers.map((no, i) => {
      const q = recordByNumber(store, no);
      const path = q?.kind === "capa" ? CAPA : NONCONFORMANCE;
      return (
        <span key={no}>
          {i ? ", " : ""}
          {q && (q.kind === "capa" || q.kind === "nonconformance") && seenRecord(store, user, q.kind, q.id) ? <Link href={`${path}/${no}`}>{no}</Link> : no}
        </span>
      );
    });
  }
}
