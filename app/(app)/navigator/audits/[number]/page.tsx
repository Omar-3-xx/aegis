import { SignField } from "@/ui/sign-field";
import { lateTraining } from "@/lib/training-block";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import {
  auditLine, capaReady, closeMissing, findingState, findingStops, FINDING_STATES, GRADES, isInspection, keptUntil, mayAnswer, mayApprove, mayAudit, mayFind, monthName, openingMissing, PAPER, readsFindings, readsPrepared, reportMissing, shortName, stepLabel, stepOpen, STEPS, TYPES,
  type AuditEvent, type Finding, type StepKind,
} from "@/lib/audit-record";
import { INDEPENDENT, mayCheck, needsCeo } from "@/lib/audit-work";
import { issueName, mayWrite, seenIssue } from "@/lib/issue-manager";
import { isEnded, isQuality, recordByNumber, recordHref, runs, seenRecord } from "@/lib/quality-record";
import { nowIso, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { checkAuditReportAction } from "@/server/claude-advice";
import { draftChecklistAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ClaudeCheck } from "@/ui/claude-advice";
import { ClaudeDraft } from "@/ui/claude-draft";
import { AUDITS, CAPA } from "@/server/modules";
import { FindingFields, findingFacts, GradeTable, LeadPick, monthOptions, Records, roadOf, ScopeFields } from "@/ui/audit-parts";
import { Road, Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { AttachFields, Pick, Reason } from "@/ui/issue-forms";
import { EvidencePart, JournalPart, Lines, Long, Missing, OwnerForm, RecordHead, Send, Short } from "@/ui/quality-forms";
import { RefreshButton } from "@/ui/refresh";
import { Clock, clock, StrikeForm, When, Written } from "@/ui/step-parts";
import { Facts, Table, Tag } from "@/ui/ui";
import {
  answerAction, approveReportAction, auditStepAction, closeAuditAction, closeFindingAction, coverFindingAction, findingAction, finishAuditReportAction, independentAction, joinAuditAction, leaveAuditAction, moveAuditAction, prepareAuditAction, reportAction,
  returnReportAction, strikeAuditStepAction, strikeFindingAction, withdrawAuditAction,
} from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

const TABS = [
  { id: "clock", label: "Clock" },
  { id: "prepare", label: "Preparation" },
  { id: "steps", label: "Steps" },
  { id: "findings", label: "Findings" },
  { id: "report", label: "Report" },
  { id: "end", label: "Closure" },
  { id: "documents", label: "Documents" },
  { id: "journal", label: "Journal" },
] as const;

type Asked = { tab?: string; add?: string };
type Row = [string, ReactNode];

/** AU-04 to AU-09, AU-12: one audit or inspection. Each form is shown only to the people it works for; the domain checks again. */
export default async function AuditPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const store = db();
  // TR-20: overdue training on this record's SOP, told before the password is typed.
  const lateSop = lateTraining(store, user.id, "audit");
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "audit", named.id) : null;
  if (!found) notFound();
  const r = auditLine(store, found, nowIso());
  const a = r.audit;
  const asked = await searchParams;
  const tab = TABS.find((t) => t.id === asked.tab)?.id ?? "clock";
  const inspection = isInspection(r);
  const ended = isEnded(r);
  const work = mayAudit(user, r) && !ended;
  // AU-04: what was found and the report are written by the team, or an owner who has no part in the work audited.
  const finds = mayFind(store, user, r) && !ended;
  const owns = runs(user, r) && !ended;
  const approver = mayApprove(user, r) && !ended;
  const opening = r.step("opening");
  const report = r.step("report");
  const approved = r.step("approved");
  const told = readsFindings(user, r);
  /** What stands between a Quality Approver and an audit they own or audited. */
  const other = (does: string) => <p className="muted">{can(user, "approveQuality") ? `You own it or audited it, so another Quality Approver ${does}.` : `A Quality Approver who did not audit it ${does}.`}</p>;
  const later = (what: string) => <p className="muted">{what} opens to you after the closing meeting, where the findings are said and you are heard.</p>;

  return (
    <>
      <RecordHead r={r} tabs={TABS} tab={tab} next={r.next} />
      {tab === "clock" ? <Standing /> : null}
      {tab === "prepare" ? <Preparation /> : null}
      {tab === "steps" ? <Steps /> : null}
      {tab === "findings" ? <Findings /> : null}
      {tab === "report" ? <Report /> : null}
      {tab === "end" ? <Closure /> : null}
      {tab === "documents" ? told ? <EvidencePart store={store} user={user} r={r} actions={[]} /> : <Section title="Documents">{later("What was attached")}</Section> : null}
      {tab === "journal" ? told ? <JournalPart store={store} user={user} r={r} adding={asked.add === "1"} /> : <Section title="Journal">{later("The journal")}</Section> : null}
    </>
  );

  // ── Where it stands ──

  function Standing() {
    const inPlan = !!a.plan_id && !opening && !ended;
    const mayMove = inPlan && can(user, a.plan_approved ? "approveQuality" : "manageIssues");
    const mayWithdraw = !opening && !ended && can(user, a.plan_id && !a.plan_approved ? "manageIssues" : "approveQuality");
    return (
      <>
        <Section title={TYPES[a.type]} tools={<RefreshButton />}>
          {r.state === "withdrawn" ? null : <Road steps={roadOf(r)} />}
          {r.state === "planned" ? <p className="note ink">It is in the plan of {a.plan_year}, which is not approved yet. It can be prepared now, and nothing is sent or held before the approval.</p> : null}
          <Clock duties={r.duties} who={(d) => r.duties.find((x) => x.key === d.key)?.who ?? ""} />
          <div className="acts noprint" style={{ marginTop: 14 }}>
            <Link className="btn ghost" href={`${recordHref(r)}/paper`}>{PAPER.name}</Link>
            {a.plan_year && can(user, "readEveryIssue") ? <Link className="btn ghost" href={`${AUDITS}/plan?year=${a.plan_year}`}>The plan of {a.plan_year}</Link> : null}
          </div>
        </Section>
        {owns || mayMove || mayWithdraw ? (
          <div className="noprint" style={{ marginTop: 22 }}>
            <OwnerForm store={store} user={user} r={r} />
            {mayMove ? (
              <details className="panel">
                <summary>Move it to another month</summary>
                <ActionForm action={moveAuditAction.bind(null, r.id)}>
                  <Pick name="month" label={`The month of ${a.plan_year}`} value={null} options={monthOptions.filter((m) => m.value !== a.month)} required />
                  {a.plan_approved ? <Reason hint="The plan is approved, so the move stands in it as a change, with this reason." /> : null}
                  <Send>Move it</Send>
                </ActionForm>
              </details>
            ) : null}
            {mayWithdraw ? (
              <details className="panel">
                <summary>It is not held: withdraw it</summary>
                <ActionForm action={withdrawAuditAction.bind(null, r.id)} confirm={`Withdraw ${r.number}?`}>
                  <Reason hint={a.plan_approved ? "It keeps its number in the log, and the plan shows that it was taken out, with this reason." : "It keeps its number in the log, with this reason."} />
                  <Send warn>Withdraw it</Send>
                </ActionForm>
              </details>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  // ── AU-04, AU-05: what it is, its auditors, and preparing it ──

  function Preparation() {
    const issue = r.issue_id ? seenIssue(store, user, r.issue_id) : null;
    const writes = work && !opening;
    const missing = openingMissing(r);
    const about: Row[] = [
      ["What is audited", `${a.area}${a.area_kind === "third" ? ", a third party" : ""}${a.pv ? ". It is part of pharmacovigilance" : ""}`],
      ...(a.plan_year ? [["Planned for", `${monthName(a.month)} ${a.plan_year}`] as Row] : []),
      ...(a.follows ? [["It checks the findings of", <Records key="f" store={store} user={user} kind="audit" path={AUDITS} numbers={[a.follows]} />] as Row] : []),
      ...(r.followUps.length ? [["Its follow-up audits", <Records key="u" store={store} user={user} kind="audit" path={AUDITS} numbers={r.followUps.map((u) => u.number)} />] as Row] : []),
      ...(a.cause ? [[a.type === "for_cause" ? "What calls for it" : "Why", <Lines key="c">{a.cause}</Lines>] as Row] : []),
      ["Followed to its end by", r.owner],
      ...(r.own_ref ? [[inspection ? "The Authority's reference" : "Another reference", r.own_ref] as Row] : []),
      ...(issue ? [["From the Issue Manager", <Link key="i" href={`/navigator/issues/${issue.id}`}>{issueName(issue)}: {issue.subject}</Link>] as Row] : []),
    ];
    const scope: Row[] = [
      [inspection ? "What it covers" : "Scope and objectives", <Lines key="o">{a.objectives}</Lines>],
      ["Measured against", <Lines key="m">{a.criteria}</Lines>],
      [inspection ? "Head of the area" : "The auditee's head", a.auditee ?? "Not chosen yet"],
      [inspection ? "The inspectors, and who else is told" : "Who else is told", a.contact || "Nobody else"],
      ["Dates", a.starts_on ? (a.ends_on && a.ends_on !== a.starts_on ? `${showDate(a.starts_on)} to ${showDate(a.ends_on)}` : showDate(a.starts_on)) : "Not chosen yet"],
      [inspection ? "Host, note taker and room" : "Agenda", a.agenda ? <Lines key="g">{a.agenda}</Lines> : "Not written yet"],
    ];
    const inside: Row[] = readsPrepared(user, r) ? [
      ...(inspection ? [] : [["The risks of the area", a.risks ? <Lines key="r">{a.risks}</Lines> : "Not written yet"], ["What is sampled, and how", a.sampling ? <Lines key="s">{a.sampling}</Lines> : "Not written yet"]] as Row[]),
      [inspection ? "Made ready for it" : "Checklist", a.checklist ? <Lines key="l">{a.checklist}</Lines> : "Not written yet"],
    ] : [["Samples and checklist", "They open to you when the audit begins"]];
    return (
      <>
        <Section title={inspection ? "The Inspection" : "The Audit"} tools={<RefreshButton />}>
          <Facts items={writes ? about : [...about, ...scope, ...inside]} />
        </Section>
        {inspection ? null : <Team />}
        {writes ? (
          <Section title="Prepare It" count={missing.length ? `${missing.length} to do` : "Ready to open"}>
            <Missing title={inspection ? "Still to choose" : "Before it opens"} items={missing} />
            <ActionForm key={JSON.stringify([a, r.team.length])} action={prepareAuditAction.bind(null, r.id)}>
              <ScopeFields store={store} now={a} inspection={inspection} />
              {inspection ? null : (
                <>
                  <Long name="risks" label="The risks of the area" hint="What could go wrong there, what went wrong before, and the findings still open." value={a.risks} rows={3} max={10000} />
                  <Long name="sampling" label="What is sampled, and how" hint="Such as: ten personnel files, drawn at random, two from each line." value={a.sampling} rows={3} max={10000} />
                </>
              )}
              <Long name="agenda" label={inspection ? "Who hosts it, who takes notes, and the room" : "Agenda"} hint={inspection ? "And who brings the documents that are asked for." : "The opening meeting, what is looked at and when, and the closing meeting."} value={a.agenda} rows={4} max={10000} />
              <Long name="checklist" label={inspection ? "What is made ready before it" : "Checklist"} hint={inspection ? "Such as the Quality Manual, the organisation chart and the procedures in force." : "One question on each line."} value={a.checklist} rows={6} max={10000} />
              {inspection ? null : <ClaudeDraft action={draftChecklistAction.bind(null, r.id)} label="Draft the checklist with Claude" intro="While the checklist is empty, Claude drafts its questions from the scope, the criteria, the risks and the sampling as saved, with no one's name in what is sent." />}
              {r.step("notice") ? <Short name="reason" label="Why it is changed" hint="The auditee was told. A change of the scope, the dates or the head needs its reason: tell them too." max={500} /> : null}
              <Send>Save the preparation</Send>
            </ActionForm>
          </Section>
        ) : null}
      </>
    );
  }

  function Team() {
    const open = !report && !ended;
    const names = open && isQuality(user);
    const joins = open && runs(user, r);
    const here = r.team.map((t) => t.auditor_id);
    return (
      <Section title="The Auditors" count={r.team.length || undefined}>
        <p>Each one has no part in the work that is audited, and says so before it opens.</p>
        <Table
          rows={r.team}
          keyOf={(t) => t.id}
          empty="No auditor is named yet."
          columns={[
            {
              label: "Auditor",
              cell: (t) => (
                <>
                  <b>{t.name}</b>{t.active ? "" : " (no active account)"}
                  <div className="small muted">{[t.lead ? "Lead auditor" : "Auditor", t.firm].filter(Boolean).join(", ")}</div>
                  {joins && !t.lead ? (
                    <details className="panel noprint">
                      <summary>Take out of the team</summary>
                      <ActionForm action={leaveAuditAction.bind(null, r.id, t.id)}>
                        <Reason />
                        <Send small warn>Take them out</Send>
                      </ActionForm>
                    </details>
                  ) : null}
                </>
              ),
            },
            {
              label: "Independent",
              width: "48%",
              cell: (t) => (t.confirmed_at ? (
                <>
                  Confirmed, {clock(t.confirmed_at)}
                  {t.user_id ? null : <div className="small"><Lines>{t.confirmed}</Lines></div>}
                </>
              ) : ended || !mayWrite(user) ? <Tag kind="open">Not yet</Tag> : t.user_id === user.id ? (
                <div className="noprint">
                  <p>{INDEPENDENT}</p>
                  <ActionForm action={independentAction.bind(null, r.id, t.id)}>
                    <Send small>I confirm it</Send>
                  </ActionForm>
                </div>
              ) : !t.user_id && joins ? (
                <details className="panel noprint">
                  <summary>Not yet. Write how they confirmed it</summary>
                  <ActionForm action={independentAction.bind(null, r.id, t.id)}>
                    <Long name="written" label="Their written word" hint="Such as their letter and its date." rows={2} max={1000} required />
                    <AttachFields folded="Attach the letter" />
                    <Send small>Write it</Send>
                  </ActionForm>
                </details>
              ) : <Tag kind="open">Not yet</Tag>),
            },
          ]}
        />
        {names ? (
          <details className="panel noprint" open={!r.lead} style={{ marginTop: 12 }}>
            <summary>{r.lead ? "Name another lead auditor" : "Name the lead auditor"}</summary>
            <ActionForm action={joinAuditAction.bind(null, r.id, true)}>
              <LeadPick store={store} a={a} name="auditor" label="Lead auditor" but={r.lead ? [r.lead.auditor_id] : []} />
              <Send>They lead it</Send>
            </ActionForm>
          </details>
        ) : null}
        {joins ? (
          <details className="panel noprint" style={{ marginTop: 12 }}>
            <summary>Add an auditor to the team</summary>
            <ActionForm action={joinAuditAction.bind(null, r.id, false)}>
              <LeadPick store={store} a={a} name="auditor" label="Auditor" but={here} />
              <Send>Add to the team</Send>
            </ActionForm>
          </details>
        ) : null}
      </Section>
    );
  }

  // ── AU-05, AU-06, AU-08: the steps ──

  function Steps() {
    const due = new Set(r.duties.filter((d) => !d.done).map((d) => d.key.split(":")[0]));
    const may = (k: StepKind) => work || (k === "feedback" && !ended && mayAnswer(user, r));
    const open = (Object.keys(STEPS) as StepKind[]).filter((k) => may(k) && stepOpen(r, k));
    const offered = [...open.filter((k) => due.has(k)), ...open.filter((k) => !due.has(k))];
    const waiting = !opening && work && !stepOpen(r, "opening") ? openingMissing(r) : [];
    const strike = (e: AuditEvent) => (work && e.kind !== "approved" && e.kind !== "report" && !(approved && (e.kind === "opening" || e.kind === "closing")) ? <StrikeForm action={strikeAuditStepAction.bind(null, r.id, e.id)} /> : null);
    const seen = r.events.filter((e) => told || e.finding_id === null);
    return (
      <>
        <Section title="Record a Step" tools={<RefreshButton />}>
          {r.state === "planned" ? <p className="muted">It waits for the approval of the plan of {a.plan_year}.</p> : offered.length ? <p>Write it the moment it is done, with the time it really happened.</p> : <p className="muted">{ended ? "It is ended, so nothing is added." : "Nothing is open here for you now."}</p>}
          {r.state === "planned" ? null : <Missing title="Before the opening meeting" items={waiting} />}
          {offered.map((k) => {
            const s = STEPS[k];
            const critical = s.finding ? r.standing.filter((f) => f.grade === "critical" && !r.step("critical_told", f.id)) : [];
            return (
              <details key={k} className="panel noprint">
                <summary>
                  {stepLabel(k, a.type)}
                  {due.has(k) ? null : <span className="muted">&nbsp;(when it applies)</span>}
                </summary>
                <ActionForm action={auditStepAction.bind(null, r.id, k)}>
                  {s.finding ? <Pick name="finding" label="The critical finding" value={critical[0]?.id ?? null} options={critical.map((f) => ({ value: f.id, label: `${shortName(f)}: ${f.text.split("\n")[0]}` }))} required /> : null}
                  <div className="row">
                    <When label="When" />
                    {s.ref ? <Short name="ref" label={s.ref} required /> : null}
                  </div>
                  {s.detail ? <Long name="detail" label={s.detail} rows={3} required={s.asks} /> : null}
                  <AttachFields folded="Attach a file, a link or a document" />
                  <Send>Record the step</Send>
                </ActionForm>
              </details>
            );
          })}
        </Section>
        {seen.length ? (
          <Section title="Steps Written" count={seen.filter((e) => !e.struck_at).length}>
            <Written events={seen} label={(e) => stepLabel(e.kind, a.type) + (e.kind === "approved" && e.ref ? ", and accepted as Chief Executive Officer by" : "")} whom={(e) => about(e)} until="The answer is due" strike={strike} />
          </Section>
        ) : null}
      </>
    );
  }
  function about(e: AuditEvent) {
    const f = e.finding_id ? r.findings.find((x) => x.id === e.finding_id) : undefined;
    return f ? <div>{shortName(f)}</div> : null;
  }

  // ── AU-06, AU-08, AU-09: the findings, their answers and their evidence ──

  function Findings() {
    const writes = finds && !!opening && !report;
    if (!told) return <Section title="Findings">{later("What was found")}</Section>;
    return (
      <>
        <Section title="Findings" count={r.standing.length ? `${r.standing.filter((f) => f.closed_at).length} of ${r.standing.length} closed` : undefined} tools={<RefreshButton />}>
          {r.standing.length ? null : <p className="muted">{!opening ? "Nothing is found before it begins." : report ? "Nothing was found." : "No finding is written yet."}</p>}
          <details className="panel noprint" open={writes && !r.findings.length}>
            <summary>What each grade means</summary>
            <GradeTable />
          </details>
        </Section>
        {writes ? (
          <Section title="Write a Finding">
            <ActionForm action={findingAction.bind(null, r.id, null)}>
              <FindingFields inspection={inspection} />
              <When label="When it was found" hint="In Cairo time. The QA Manager and the Chief Executive Officer are told of a critical one the same day." />
              <Send>Write the finding</Send>
            </ActionForm>
          </Section>
        ) : null}
        {r.findings.map((f) => <One key={f.id} f={f} writes={writes} />)}
      </>
    );
  }

  function One({ f, writes }: { f: Finding; writes: boolean }) {
    const name = shortName(f);
    if (f.struck_at) {
      return (
        <Section title={`${name}: Struck Out`} quiet>
          <p style={{ textDecoration: "line-through" }}><Lines>{f.text}</Lines></p>
          <p className="small">Struck out by {f.struck_by}, {clock(f.struck_at)}: {f.struck_reason}</p>
        </Section>
      );
    }
    const state = findingState(r, f);
    const advice = f.grade === "recommendation";
    const toldAt = r.step("critical_told", f.id);
    const answers = !!r.step("sent") && !f.closed_at && !ended && mayAnswer(user, r);
    const stop = findingStops(r, f);
    const needsCapa = !!approved && !ended && !advice && !f.closed_at && !capaReady(f);
    const follow = f.grade === "critical" && !!approved && !f.closed_at && !r.followUps.length && isQuality(user) && !ended;
    const answer = (
      <ActionForm key={JSON.stringify([f.cause, f.impact])} action={answerAction.bind(null, r.id, f.id)}>
        <Long name="cause" label={advice ? "What is done about it, or why nothing is" : "Why it happened: the root cause"} value={f.cause} rows={3} required />
        {advice ? null : <Long name="impact" label="What else it may affect" hint="Other records, products, sites or people. Write none, when it was looked into and there is none." value={f.impact} rows={2} required />}
        {f.answered_at ? <Reason hint="The earlier answer stays in the journal." /> : <When label="When it was answered" hint={a.auditee_id === user.id ? undefined : `In Cairo time. You write it for ${a.auditee ?? "the head of the area"}, from the answer that came on paper.`} />}
        <Send>{f.answered_at ? "Save the new answer" : "Send the answer"}</Send>
      </ActionForm>
    );
    const rows: Row[] = [
      ...findingFacts(f),
      ["Found", `${f.by}, ${showTime(f.found_at)}`],
      ...(f.grade === "critical" ? [["The QA Manager and the CEO told", toldAt ? <Lines key="w">{`${showTime(toldAt.at)}. ${toldAt.detail}`}</Lines> : "Not yet"] as Row] : []),
      ...(f.answered_at ? [[advice ? "What is done about it" : "Its root cause", <Lines key="c">{f.cause}</Lines>] as Row, ...(f.impact ? [["What else it may affect", <Lines key="i">{f.impact}</Lines>] as Row] : []), ["Answered", `${f.answered_by}, ${showTime(f.answered_at)}`] as Row] : []),
      ...(approved && !advice ? [["Its CAPA", f.capas.length ? <><Records store={store} user={user} kind="capa" path={CAPA} numbers={f.capas.map((c) => c.number)} />{f.covered_why ? <div className="small">{f.covered_by} covers it: {f.covered_why}</div> : null}</> : "Not yet"] as Row] : []),
      ...(f.closed_at ? [["The evidence checked", <Lines key="n">{f.closed_note}</Lines>] as Row, ["Closed", `${f.closed_by}, ${showTime(f.closed_at)}`] as Row] : []),
    ];
    return (
      <Section title={`${name}: ${GRADES[f.grade]}`} count={FINDING_STATES[state]}>
        <Facts items={rows} />
        {writes ? (
          <div className="noprint" style={{ marginTop: 12 }}>
            <details className="panel">
              <summary>Correct it, or grade it again</summary>
              <ActionForm key={JSON.stringify(f)} action={findingAction.bind(null, r.id, f.id)}>
                <FindingFields now={f} inspection={inspection} />
                <Reason />
                <Send>Save the finding</Send>
              </ActionForm>
            </details>
            <details className="panel">
              <summary>Strike it out</summary>
              <ActionForm action={strikeFindingAction.bind(null, r.id, f.id)}>
                <Reason hint="It keeps its number and stays in sight, with this reason." />
                <Send small warn>Strike it out</Send>
              </ActionForm>
            </details>
          </div>
        ) : null}
        {answers ? (f.answered_at ? (
          <details className="panel noprint" style={{ marginTop: 12 }}>
            <summary>Answer it again</summary>
            {answer}
          </details>
        ) : <div className="noprint" style={{ marginTop: 14 }}>{answer}</div>) : null}
        {(needsCapa && isQuality(user)) || follow ? (
          <div className="acts noprint" style={{ marginTop: 14 }}>
            {needsCapa && isQuality(user) && !f.capas.length ? <Link className="btn" href={`${CAPA}/new?audit=${r.id}&finding=${f.no}`}>Open its CAPA</Link> : null}
            {follow ? <Link className="btn ghost" href={`${AUDITS}/new?type=follow_up&follows=${r.id}`}>Open a follow-up audit</Link> : null}
          </div>
        ) : null}
        {needsCapa && f.capas.length ? <p className="note">{f.capas[0].number} is lighter than this finding. Raise its priority to {GRADES[f.grade].toLowerCase()}, in its plan.</p> : null}
        {needsCapa && approver ? (
          <details className="panel noprint" style={{ marginTop: 12 }}>
            <summary>An open CAPA covers it already</summary>
            <ActionForm action={coverFindingAction.bind(null, r.id, f.id)}>
              <Short name="capa" label="Its number" hint="Such as CAPA-2027-001." max={20} required />
              <Long name="why" label="Why it covers this finding" rows={2} max={2000} required />
              <Send>Record it</Send>
            </ActionForm>
          </details>
        ) : null}
        {f.closed_at || !f.answered_at || ended ? null : stop ? <p className="muted" style={{ marginTop: 12 }}>It cannot be closed yet. {stop}</p> : mayCheck(store, user, r, f) ? (
          <div className="noprint" style={{ marginTop: 14 }}>
            <ActionForm action={closeFindingAction.bind(null, r.id, f.id)} confirm={`Close ${name}?`}>
              <Long name="note" label="The evidence you checked, and what it shows" hint={advice ? undefined : "That the action was done, and that it works."} rows={3} required />
              <AttachFields folded="Attach the evidence" />
              <SignField late={lateSop} />
              <Send>Close {name}</Send>
            </ActionForm>
          </div>
        ) : work ? <p className="muted" style={{ marginTop: 12 }}>You answered it, or head what was audited. Somebody else checks the evidence.</p> : null}
      </Section>
    );
  }

  // ── AU-07: the report ──

  function Report() {
    const writes = finds && !!opening && !report;
    const missing = reportMissing(r);
    const ceo = needsCeo(a);
    if (!told) return <Section title="Report">{later("The report")}</Section>;
    return (
      <>
        <Section title="Report" count={approved ? "Approved" : report ? "Waiting for approval" : undefined} tools={<RefreshButton />}>
          {!opening ? <p className="muted">It is written once {inspection ? "the inspection" : "the audit"} has begun.</p> : writes ? (
            <ActionForm key={JSON.stringify([a.sampled, a.outcome])} action={reportAction.bind(null, r.id)}>
              <Long name="sampled" label={inspection ? "What the inspectors looked at" : "What was sampled"} hint="How many, which ones, and the people who were spoken to." value={a.sampled} rows={3} max={10000} />
              <Long name="outcome" label="Conclusion" hint={inspection ? "How it ended, in the words of the closing meeting." : "Whether the work does what its procedures say, what is good and what is not."} value={a.outcome} rows={4} max={10000} />
              <Send>Save the report</Send>
            </ActionForm>
          ) : (
            <Facts
              items={[
                [inspection ? "What the inspectors looked at" : "What was sampled", <Lines key="s">{a.sampled}</Lines>],
                ["Conclusion", <Lines key="o">{a.outcome}</Lines>],
                ["Findings", r.standing.length ? <Link key="f" href={recordHref(r, "findings")}>{r.standing.map((f) => `${shortName(f)}, ${GRADES[f.grade].toLowerCase()}`).join("; ")}</Link> : "None"],
                [inspection ? "The Authority's report" : "Finished", report ? [report.ref, `${report.by}, ${showTime(report.at)}`, report.until_on ? `the answer is due ${showDate(report.until_on)}` : ""].filter(Boolean).join(", ") : "Not yet"],
                [inspection ? "Confirmed" : "Approved", approved ? `${approved.by}, ${showTime(approved.at)}${approved.ref ? `. Accepted by ${approved.ref}, Chief Executive Officer` : ""}` : "Not yet"],
              ]}
            />
          )}
        </Section>
        {writes && r.step("closing") ? (
          <Section title={inspection ? "The Authority's Report" : "Finish It"}>
            <Missing title="Still to write" items={missing} />
            {inspection ? null : <ReportCheck />}
            {missing.length ? null : (
              <ActionForm action={finishAuditReportAction.bind(null, r.id)} confirm="Finish the report? What it says, and its findings, are locked after it.">
                <p>It carries {countOf(r.standing.length, "finding")}{r.standing.length ? `: ${r.standing.map((f) => `${shortName(f)}, ${GRADES[f.grade].toLowerCase()}`).join("; ")}` : ""}.</p>
                <div className="row">
                  <When label={inspection ? "The Authority's report came" : "It was finished"} />
                  {inspection ? <Short name="ref" label="Its reference" required /> : null}
                  {inspection ? <Short name="until" type="date" label="The answer is due" hint="The day the Authority asks for it." required /> : null}
                </div>
                <AttachFields folded={inspection ? "Attach the Authority's report" : "Attach a file, a link or a document"} />
                <Send>{inspection ? "Record the report" : "Finish the report"}</Send>
              </ActionForm>
            )}
          </Section>
        ) : null}
        {report && !approved && !ended ? (
          <Section title={inspection ? "Confirm It" : "Approve It"}>
            {approver ? (
              <ActionForm action={approveReportAction.bind(null, r.id)} confirm={`Approve the report of ${r.number}? It is never rewritten after it.`}>
                <p>{inspection ? "Read the findings beside the Authority's report. They carry its words and its grades." : "Read the findings, their evidence and their grades. After this, the report is sent and answered."}</p>
                {ceo ? <Short name="ceo" label="Accepted by, as Chief Executive Officer" hint="It is an audit of Quality's own work, so the Chief Executive Officer accepts its report." max={100} required /> : null}
                <SignField late={lateSop} />
                <Send>{inspection ? "Confirm the findings" : "Approve the report"}</Send>
              </ActionForm>
            ) : other(inspection ? "confirms the findings" : "approves the report")}
            {approver && !inspection ? <ReportCheck /> : null}
            {approver || work ? (
              <details className="panel noprint" style={{ marginTop: 12 }}>
                <summary>{approver ? "Return it to be corrected" : "Take it back to correct it"}</summary>
                <ActionForm action={returnReportAction.bind(null, r.id)}>
                  <Reason />
                  <Send warn>Return the report</Send>
                </ActionForm>
              </details>
            ) : null}
          </Section>
        ) : null}
      </>
    );
  }

  function ReportCheck() {
    return (
      <ClaudeCheck
        action={checkAuditReportAction.bind(null, r.id)}
        label="Check the report"
        intro="AEGIS lists a finding with no requirement or no evidence; Claude reads the findings, their evidence and grades and the conclusion, with no one's name in what is sent, and says where they do not fit. The auditors correct, and the approver decides."
        none="Nothing to point out in the report as saved."
      />
    );
  }

  // ── AU-09: the end ──

  function Closure() {
    const missing = closeMissing(r);
    const kept = keptUntil(r);
    if (ended) {
      return (
        <Section title="Closure">
          <Facts
            items={[
              ["Ended by", `${r.closer}, ${showTime(r.closed_at)}`],
              ["Conclusion", <Lines key="c">{r.conclusion}</Lines>],
              ...(kept ? [["Its papers are kept until", showDate(kept)] as Row] : []),
            ]}
          />
        </Section>
      );
    }
    return (
      <Section title="Closure">
        {r.state === "close" ? null : <Missing title={missing.length ? "To do now, before it can be closed" : "It is not at its end yet"} items={missing} />}
        {r.state !== "close" ? null : approver ? (
          <ActionForm action={closeAuditAction.bind(null, r.id)} confirm={`Close ${r.number}?`}>
            <Long name="conclusion" label="Conclusion" hint="After this, nothing in it can be changed." rows={3} required />
            <SignField late={lateSop} />
            <Send>{inspection ? "Close the inspection" : "Close the audit"}</Send>
          </ActionForm>
        ) : other("reads it and closes it")}
      </Section>
    );
  }
}
