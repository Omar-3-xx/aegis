import { SignField } from "@/ui/sign-field";
import { lateTraining } from "@/lib/training-block";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import {
  areas, auditedBy, auditsOfPlan, changesOf, EVERY_SAID, figuresOf, lastAuditOf, LEVELS, openFindingsOf, planMissing, planOf, plans, ratingsOf, summaryOf, uncovered, type Area, type Level, type Plan, type Rating,
} from "@/lib/audit-plan";
import { monthName, PLAN_PAPER, readsProgramme } from "@/lib/audit-record";
import { isQuality, recordHref } from "@/lib/quality-record";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { draftYearSummaryAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ClaudeDraft } from "@/ui/claude-draft";
import { AUDITS } from "@/server/modules";
import { figureFacts } from "@/ui/audit-parts";
import { Section, TitleBlock } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Pick } from "@/ui/issue-forms";
import { Lines, Long, Missing, options, Send, Short, StateTag } from "@/ui/quality-forms";
import { RefreshButton } from "@/ui/refresh";
import { Facts, Table, Tag } from "@/ui/ui";
import { approvePlanAction, planTextAction, rateAreaAction, startPlanAction, summaryAction } from "../actions";

export const metadata = { title: "Yearly Audit Plan" };

const ROOM = "Room kept for follow-up and for-cause audits";
const QPPV = "What the QPPV said of the pharmacovigilance audits";

/** AU-02, AU-03, AU-10: the plan of a year: the risk of every area, the strategy of three years, its audits, its approval, its changes and its summary. */
export default async function YearlyPlan({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const user = await requireUser();
  if (!readsProgramme(user)) redirect(AUDITS);
  const store = db();
  // TR-20: overdue training on this record's SOP, told before the password is typed.
  const lateSop = lateTraining(store, user.id, "audit-plan");
  const today = cairoDay();
  const thisYear = Number(today.slice(0, 4));
  const all = plans(store);
  const quality = isQuality(user);
  const years = [...new Set([...all.map((p) => p.year), ...(quality ? [thisYear, thisYear + 1] : [])])].sort();
  const wanted = Number((await searchParams).year);
  const year = years.includes(wanted) ? wanted : (all.find((p) => p.year === thisYear)?.year ?? all[0]?.year ?? thisYear);
  const plan = planOf(store, year);
  const list = areas(store);

  return (
    <>
      <nav className="tabbar" aria-label="Which year">
        {(years.length ? years : [year]).map((y) => (
          <Link key={y} href={`${AUDITS}/plan?year=${y}`} aria-current={y === year ? "page" : undefined}>
            {y}
          </Link>
        ))}
      </nav>
      {plan ? <TheYear plan={plan} /> : (
        <Section title={`Yearly Audit Plan ${year}`}>
          <p>The plan of {year} is not started yet. It gives every process and third party its risk, says what is audited in the year and who leads it, and is signed by the Chief Executive Officer before the end of January.</p>
          {list.length ? null : <p className="note">Nothing is in the list of what is audited yet. <Link href={`${AUDITS}/auditors`}>Write that list first</Link></p>}
          {quality ? (
            <ActionForm action={startPlanAction.bind(null, year)}>
              <Send>Start the plan of {year}</Send>
            </ActionForm>
          ) : null}
        </Section>
      )}
    </>
  );

  function TheYear({ plan }: { plan: Plan }) {
    const writes = quality && !plan.approved_at;
    const rated = new Map(ratingsOf(store, plan.id).map((g) => [g.area_id, g]));
    const audits = auditsOfPlan(store, plan.id);
    const held = audits.filter((r) => r.state !== "withdrawn").length;
    const missing = plan.approved_at ? [] : planMissing(store, plan, today);
    // An audit that is withdrawn after the approval may leave its area with none.
    const left = plan.approved_at ? uncovered(store, plan).map((g) => g.area) : [];
    const changes = changesOf(store, plan.id);
    const summary = summaryOf(store, year);
    const pv = list.some((x) => x.pv);
    // An approved plan shows the areas it rated. While it is written, every area of the list waits for its rating.
    const rows: { id: number; area: string; third: boolean; g: Rating | undefined; x: Area | undefined }[] = plan.approved_at
      ? [...rated.values()].map((g) => ({ id: g.area_id, area: g.area, third: g.kind === "third", g, x: undefined }))
      : list.map((x) => ({ id: x.id, area: x.name, third: x.kind === "third", g: rated.get(x.id), x }));
    return (
      <>
        <Section title={`Yearly Audit Plan ${year}`} count={plan.approved_at ? "Approved" : "Being written"} tools={<RefreshButton />}>
          <TitleBlock cells={[["Year", year], ["Audits", held], ["Approved by", plan.approved_at ? plan.approver : "Not yet"], ["Signed by the CEO", plan.ceo_on ? <>{plan.ceo}, {showDate(plan.ceo_on)}</> : "Not yet"]]} />
          <Missing title="Before it is approved, it still needs" items={missing} />
          <Missing title={`Due in ${year}, with no audit left in the plan`} items={left} />
          <div className="acts noprint" style={{ marginTop: 14 }}>
            <Link className="btn ghost" href={`${AUDITS}/plan/paper?year=${year}`}>{PLAN_PAPER.name}, {PLAN_PAPER.code}</Link>
            <Link className="btn ghost" href={`${AUDITS}/auditors`}>Auditors and areas</Link>
          </div>
        </Section>

        <Section title="Risk of Each Area" count={rows.length ? `${rows.filter((r) => r.g).length} of ${rows.length} rated` : undefined}>
          <p>High risk is audited every year, medium every two years, low every three. A high risk is one where a failure could reach a patient, or where findings are still open.</p>
          <Table
            rows={rows}
            keyOf={(r) => r.id}
            empty="Nothing is in the list of what is audited yet."
            columns={[
              {
                label: "Area",
                cell: (r) => (
                  <>
                    <b>{r.area}</b>{r.third ? <span className="muted"> (third party)</span> : null}
                    {r.g ? <div className="small"><Lines>{r.g.why}</Lines></div> : null}
                    {writes && r.x ? <Rate x={r.x} g={r.g} /> : null}
                  </>
                ),
              },
              { label: "Risk", width: "18%", cell: (r) => (r.g ? <><b>{LEVELS[r.g.level]}</b><div className="small muted">{EVERY_SAID[r.g.level]}</div></> : <Tag kind="open">To rate</Tag>) },
              { label: "Last audit", width: "24%", cell: (r) => (r.g ? <>{r.g.last_on ? showDate(r.g.last_on) : "Never"}{r.g.open_findings ? <div className="small">Open: {r.g.open_findings}</div> : null}</> : "") },
              { label: "Next", width: "5.4rem", cell: (r) => (r.g ? r.g.year === year ? <b>{r.g.year}</b> : r.g.year : "") },
            ]}
          />
        </Section>

        <Section title={`Audits of ${year}`} count={held}>
          <Table
            rows={audits}
            keyOf={(r) => r.id}
            empty="No audit is in the plan yet."
            dim={(r) => r.state === "withdrawn"}
            columns={[
              { label: "No.", width: "7.4rem", cell: (r) => <Link className="id" href={recordHref(r)}>{r.number}</Link> },
              { label: "Area", cell: (r) => <><b>{r.audit.area}</b><div className="small muted">{r.lead ? `Led by ${r.lead.name}` : "No lead auditor yet"}</div></> },
              { label: "Month", width: "20%", cell: (r) => <>{monthName(r.audit.month)}{r.audit.starts_on ? <div className="small">{showDate(r.audit.starts_on)}</div> : null}</> },
              { label: "Status", width: "24%", cell: (r) => <StateTag r={r} /> },
            ]}
          />
          {quality && year >= thisYear && (!plan.approved_at || can(user, "approveQuality")) ? (
            <div className="acts noprint" style={{ marginTop: 14 }}>
              <Link className="btn" href={`${AUDITS}/new?type=planned&year=${year}`}>Add an audit</Link>
            </div>
          ) : null}
        </Section>

        <Section title="Three-Year Strategy">
          {writes ? (
            <ActionForm key={JSON.stringify([plan.strategy, plan.room, plan.qppv])} action={planTextAction.bind(null, year)}>
              <Long name="strategy" label={`The strategy from ${year} to ${year + 2}`} hint="What is audited in each of the three years, and why in that order." value={plan.strategy} rows={5} max={5000} />
              <Long name="room" label={ROOM} hint="Such as: ten working days of the year, and one auditor from outside." value={plan.room} rows={2} max={5000} />
              {pv ? <Long name="qppv" label={QPPV} hint="The QPPV is asked before the plan is approved." value={plan.qppv} rows={2} max={5000} /> : null}
              <Send>Save the strategy</Send>
            </ActionForm>
          ) : (
            <Facts items={[[`From ${year} to ${year + 2}`, <Lines key="s">{plan.strategy || "Not written yet"}</Lines>], [ROOM, <Lines key="r">{plan.room || "Not written yet"}</Lines>], ...(pv || plan.qppv ? [[QPPV, <Lines key="q">{plan.qppv || "Not written yet"}</Lines>] as [string, ReactNode]] : [])]} />
          )}
        </Section>

        {plan.approved_at ? null : (
          <Section title="Approve It">
            {missing.length ? <p className="muted">It is approved when nothing above is missing.</p> : can(user, "approveQuality") ? (
              <ActionForm action={approvePlanAction.bind(null, year)} confirm={`Approve the plan of ${year}? It is never rewritten after it.`}>
                <p>The Chief Executive Officer signs the printed plan first. After this, an audit is added, moved or taken out only as a change, with its reason.</p>
                <div className="row">
                  <Short name="ceo" label="Signed by, as Chief Executive Officer" max={100} required />
                  <Short name="ceoOn" type="date" label="Signed on" required />
                </div>
                <SignField late={lateSop} />
                <Send>Approve the plan of {year}</Send>
              </ActionForm>
            ) : <p className="muted">A Quality Approver approves it, with the signature of the Chief Executive Officer.</p>}
          </Section>
        )}

        {changes.length ? (
          <Section title="Changes since Its Approval" count={changes.length}>
            <Table
              rows={changes}
              keyOf={(c) => c.id}
              empty=""
              columns={[
                { label: "On", width: "22%", cell: (c) => showTime(c.at).replace(/ Cairo time$/, "") },
                { label: "Change", cell: (c) => <><b>{c.what}</b><div className="small">{c.reason}</div></> },
                { label: "By", width: "24%", cell: (c) => c.by },
              ]}
            />
          </Section>
        ) : null}

        {summary ? (
          <Section title={`Summary of ${year}`}>
            <p><Lines>{summary.text}</Lines></p>
            <Facts items={[...figureFacts(summary.figures), ["Given to", `${summary.ceo}, Chief Executive Officer, on ${showDate(summary.ceo_on)}`], ["Written by", `${summary.by}, ${showTime(summary.at)}`]]} />
          </Section>
        ) : plan.approved_at && today > `${year}-12-31` ? (
          <Section title={`Summary of ${year}`}>
            <p>It is written by the end of January, and given to the Chief Executive Officer. These are its figures as they stand today.</p>
            <Facts items={figureFacts(figuresOf(store, year))} />
            {quality ? (
              <div style={{ marginTop: 14 }}>
                <ActionForm action={summaryAction.bind(null, year)} confirm={`Keep the summary of ${year}? It is never rewritten, and its figures are kept with it.`}>
                  <Long name="text" label="The summary" hint="What was done against the plan, what was found, what is overdue, and how good the audits were." rows={6} max={10000} required />
                  <ClaudeDraft action={draftYearSummaryAction.bind(null, year)} label="Draft the summary with Claude" intro="Claude drafts the summary from the figures shown above, which are all that is sent. You check each, add what the figures cannot say, and keep it." />
                  <div className="row">
                    <Short name="ceo" label="Given to, as Chief Executive Officer" max={100} required />
                    <Short name="ceoOn" type="date" label="Given on" required />
                  </div>
                  <Send>Keep the summary</Send>
                </ActionForm>
              </div>
            ) : null}
          </Section>
        ) : null}
      </>
    );
  }

  /** The risk of one area. What AEGIS knows of its last audit and its open findings is already filled in. */
  function Rate({ x, g }: { x: Area; g: Rating | undefined }) {
    const last = lastAuditOf(store, x.id);
    const before = all.filter((p) => p.year < year).map((p) => ratingsOf(store, p.id).find((q) => q.area_id === x.id)).find(Boolean);
    const on = g?.last_on ?? last?.on ?? before?.last_on ?? null;
    const level: Level | null = g?.level ?? before?.level ?? null;
    const next = g?.year ?? (level ? auditedBy(level, year, on) : null);
    return (
      <details className="panel noprint">
        <summary>{g ? "Rate it again" : "Rate it"}</summary>
        <ActionForm key={JSON.stringify(g ?? null)} action={rateAreaAction.bind(null, year, x.id)}>
          <div className="row">
            <Pick name="level" label="Risk" value={level} options={options(LEVELS)} required />
            <Pick name="next" label="Audited next in" value={next} options={[year, year + 1, year + 2].map((y) => ({ value: y, label: String(y) }))} required />
            <Short name="lastOn" type="date" label="Last audit" hint={last ? `${last.number} in AEGIS.` : "Left empty when it was never audited."} value={on} />
          </div>
          <Long name="why" label="Why it has this risk" hint="What a failure would do, what changed, and what went wrong there." value={g?.why ?? before?.why} rows={2} max={2000} required />
          <Short name="openFindings" label="Findings still open" hint="Left empty when there are none." value={g?.open_findings || openFindingsOf(store, x.id)} max={2000} />
          <Send small>Save its risk</Send>
        </ActionForm>
      </details>
    );
  }
}
