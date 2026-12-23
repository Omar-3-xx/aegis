import { SignField } from "@/ui/sign-field";
import { lateTraining } from "@/lib/training-block";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { ACTION_DAYS, capaLine, countOfCapa, CAPA_PRIORITIES, CATEGORIES, planMissing, plansOf, PSMF_NOTES, similarCapas, SOURCES, toConsult, waitOf, whyNotCheck, type Plan } from "@/lib/capa";
import { keptCount } from "@/lib/capa-count";
import { issueName, seenIssue } from "@/lib/issue-manager";
import { isApprover, isEnded, isQuality, recordByNumber, recordHref, runs, seenRecord } from "@/lib/quality-record";
import { addDays, cairoDay, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { checkCapaPlanAction } from "@/server/claude-advice";
import { draftConclusionAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ClaudeDraft } from "@/ui/claude-draft";
import { ClaudeCheck } from "@/ui/claude-advice";
import { SimilarRecords } from "@/ui/similar-records";
import { Section, type Step } from "@/ui/bar";
import { causeAtSource } from "@/lib/record-knows";
import { ActionForm } from "@/ui/client";
import { AttachFields, Pick, Reason } from "@/ui/issue-forms";
import { CapaFields } from "@/ui/capa-fields";
import { ActionsPart, Choose, EvidencePart, JournalPart, Lines, Long, Missing, options, OwnerForm, people, Send, Short, StateTag, Tick } from "@/ui/quality-forms";
import { RecordPage, turnOf, nextWaits } from "@/ui/record-page";
import { ProblemCounts } from "@/ui/problem-counts";
import { RefreshButton } from "@/ui/refresh";
import { Facts, Table } from "@/ui/ui";
import { approvePlanAction, cancelCapaAction, checkAction, closeCapaAction, editCapaAction, psmfAction, putOffCheckAction, returnPlanAction, savePlanAction, sendPlanAction } from "../../quality-actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

const TABS = [
  { id: "details", label: "Details" },
  { id: "plan", label: "Root Cause and Plan" },
  { id: "actions", label: "Actions" },
  { id: "check", label: "Did It Work?" },
  { id: "documents", label: "Documents" },
  { id: "journal", label: "Journal" },
] as const;

/** CA-01 to CA-07: one CAPA. Each form is shown only to the people it works for; the domain checks again. */
export default async function CapaPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ tab?: string; edit?: string; add?: string }> }) {
  const user = await requireUser();
  const store = db();
  // TR-20: overdue training on this record's SOP, told before the password is typed.
  const lateSop = lateTraining(store, user.id, "capa");
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "capa", named.id) : null;
  if (!found) notFound();
  const today = cairoDay();
  const c = capaLine(store, found, today);
  const asked = await searchParams;
  const plans = plansOf(store, c.id);
  const p = plans[0];
  const ended = isEnded(c);
  const work = runs(user, c) && !isEnded(c);
  const approver = isApprover(user, c);
  const mayEdit = c.state === "plan" && c.rev === 1 && isQuality(user);

  const body: Record<(typeof TABS)[number]["id"], () => ReactNode> = {
    details: () => (asked.edit === "1" && mayEdit ? Edit() : Details()),
    plan: () => PlanPart(),
    actions: () => (<ActionsPart store={store} user={user} r={c} actions={c.actions} today={today} dueHint="Counted from the approval: critical within 30 days, major 90, minor 180." />),
    check: () => Check(),
    documents: () => (<EvidencePart store={store} user={user} r={c} actions={c.actions} />),
    journal: () => (<JournalPart store={store} user={user} r={c} adding={asked.add === "1"} />),
  };
  const turn = turnOf(ended ? [] : nextWaits(user, c, c.next), (w) => body[w.tab as keyof typeof body]?.() ?? null);
  return (
    <RecordPage
      store={store} user={user} r={c} kind={`${CAPA_PRIORITIES[c.priority]} priority`} road={c.state === "cancelled" ? [] : steps()} next={c.next} turn={turn}
      parts={TABS.map((t) => ({ id: t.id, label: t.label, body: body[t.id]() }))} open={asked.tab ?? (asked.edit === "1" ? "details" : undefined)}
    />
  );

  function steps(): Step[] {
    const order = ["plan", "approval", "doing", "check", "close", "closed"] as const;
    const at = order.indexOf(c.state as (typeof order)[number]);
    const kept = c.actions.filter((a) => a.rev === c.rev && a.status !== "withdrawn");
    const state = (n: number): Step["state"] => (at > n || c.state === "closed" ? "done" : at === n ? "now" : "next");
    return [
      { label: c.rev > 1 ? `Plan, revision ${c.rev}` : "Plan", line: p.submitted_on ? `Sent ${showDate(p.submitted_on)}` : `Due ${showDate(p.due_on)}`, state: state(0) },
      { label: "Approval", line: p.approved_on ? `${p.approver}, ${showDate(p.approved_on)}` : "A Quality Approver who does not own it", state: state(1) },
      { label: "Actions", line: kept.length ? `${kept.filter((a) => a.status === "verified").length} of ${kept.length} verified` : "Each with one owner and one date", state: state(2) },
      { label: "Did it work?", line: p.checked_on ? `Yes, ${showDate(p.checked_on)}` : p.check_on ? `Checked from ${showDate(p.check_on)}` : "After the last action", state: state(3) },
      { label: "Closed", line: c.closed_on ? showDate(c.closed_on) : "Only when it worked", state: c.state === "closed" ? "done" : at === 4 ? "now" : "next" },
    ];
  }

  function Details() {
    const issue = c.issue_id ? seenIssue(store, user, c.issue_id) : null;
    const alike = isQuality(user) && (c.state === "plan" || c.state === "approval") ? similarCapas(store, { title: c.title, touches: c.touches, issueId: c.issue_id }, today, c.id) : [];
    const ended: [string, ReactNode][] = c.closed_at ? [[c.state === "closed" ? "Closed by" : "Cancelled by", `${c.closer}, ${showTime(c.closed_at)}`], ["Conclusion", <Lines key="c">{c.conclusion}</Lines>]] : [];
    return (
      <>
        <Section title="CAPA Details" tools={<RefreshButton />}>
          <Facts
            items={[
              ["Where it was found", `${SOURCES[c.source]}, ${c.source_ref}`],
              ["Found on", showDate(c.found_on)],
              ["The problem", <Lines key="d">{c.details}</Lines>],
              ["What it touches", c.touches ? <Lines key="t">{c.touches}</Lines> : ""],
              ["Priority", `${CAPA_PRIORITIES[c.priority]}. ${c.priority_reason}`],
              ["Plan owner", c.owner],
              ["Department", `${c.department_name}${c.site ? `, ${c.site}` : ""}`],
              ["Opened by", `${c.opener}, ${showTime(c.opened_at)}`],
              ...(issue ? [["From the Issue Manager", <Link key="i" href={`/navigator/issues/${issue.id}`}>{issueName(issue)}: {issue.subject}</Link>] as [string, ReactNode]] : []),
              ...(c.own_ref ? [["Their own reference", c.own_ref] as [string, ReactNode]] : []),
              ...(c.psmf_note !== "none" ? [["Note in the PSMF", PSMF_NOTES[c.psmf_note]] as [string, ReactNode]] : []),
              ...ended,
            ]}
          />
          {mayEdit ? (
            <div className="acts noprint" style={{ marginTop: 14 }}>
              <Link className="btn" href={`${recordHref(c)}?edit=1`}>
                Correct it
              </Link>
            </div>
          ) : null}
        </Section>
        {alike.length ? (
          <Section title="It Looks Like" count={alike.length}>
            <p>These share words in their title or in what they touch, or came from the same issue.</p>
            <Table
              rows={alike}
              keyOf={(a) => a.id}
              empty=""
              columns={[
                { label: "No.", width: "9rem", cell: (a) => <Link className="id" href={recordHref({ kind: "capa", number: a.number })}>{a.number}</Link> },
                { label: "Title", cell: (a) => a.title },
                { label: "Status", width: "26%", cell: (a) => <StateTag r={a} /> },
              ]}
            />
          </Section>
        ) : null}
        {work ? <SimilarRecords recordId={c.id} /> : null}
        {work || approver ? (
          <div className="noprint" style={{ marginTop: 22 }}>
            <OwnerForm store={store} user={user} r={c} />
            {work ? <Psmf /> : null}
            {approver && c.rev === 1 && (c.state === "plan" || c.state === "approval") ? (
              <details className="panel">
                <summary>Cancel it: opened by mistake, or opened twice</summary>
                <ActionForm action={cancelCapaAction.bind(null, c.id)} confirm={`Cancel ${c.number}?`}>
                  <Reason hint="It stays in the log as Cancelled, with its number. Its actions are withdrawn." />
                  <Send warn>Cancel the CAPA</Send>
                </ActionForm>
              </details>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  function Psmf() {
    if (c.psmf_note === "removed") return null;
    const open = c.psmf_note === "open";
    if (open && c.state !== "check" && c.state !== "close") return null;
    return (
      <details className="panel" open={open}>
        <summary>{open ? "Remove its note from the PSMF" : "Add a note to the PSMF"}</summary>
        <ActionForm action={psmfAction.bind(null, c.id, open ? "removed" : "open")}>
          <Reason hint={open ? "Who removed it, and the entry in the PSMF logbook. The CAPA closes after that." : "For a critical or major finding of a pharmacovigilance audit. The note stays until every action is done."} />
          <Send>{open ? "It is removed" : "It is in the PSMF"}</Send>
        </ActionForm>
      </details>
    );
  }

  function Edit() {
    return (
      <Section title="Correct This CAPA">
        <ActionForm action={editCapaAction.bind(null, c.id)}>
          <CapaFields store={store} now={c} />
          <Reason hint="It goes into the journal with your name. What was there before stays in the audit trail." />
          <Send beside={<Link href={recordHref(c)}>Leave it as it is</Link>}>Save the changes</Send>
        </ActionForm>
      </Section>
    );
  }

  function planFacts(x: Plan): [string, ReactNode][] {
    const touched = toConsult(x);
    return [
      ["The root cause", <Lines key="c">{x.cause}</Lines>],
      ["Kind of cause", x.category ? CATEGORIES[x.category] : ""],
      ...(x.why_possible ? [["Why the error was possible", <Lines key="w">{x.why_possible}</Lines>] as [string, ReactNode]] : []),
      ["How it was found", x.method ? <Lines key="m">{x.method}</Lines> : ""],
      ["The evidence", x.evidence ? <Lines key="e">{x.evidence}</Lines> : ""],
      ["Could it happen elsewhere?", x.elsewhere === null ? "" : x.elsewhere ? <Lines key="l">{`Yes: ${x.elsewhere_where}`}</Lines> : "No"],
      ...(touched.length ? [["Consulted", x.consulted ? <Lines key="k">{x.consulted}</Lines> : `To be consulted: ${touched.join(" and ")}`] as [string, ReactNode]] : []),
      ["What will be measured", <Lines key="s">{x.measure}</Lines>],
      ["It worked when", <Lines key="f">{x.effective_when}</Lines>],
      ["Checked by", x.checker],
      ...(x.long_reason ? [["Why some dates are longer", <Lines key="g">{x.long_reason}</Lines>] as [string, ReactNode]] : []),
      ["Approved", x.approved_on ? `${x.approver}, ${showDate(x.approved_on)}` : ""],
      ...(x.checked_on ? [["The check", <Lines key="r">{`${x.effective ? "It worked" : "It did not work"}. ${x.result}`}</Lines>] as [string, ReactNode]] : []),
    ];
  }

  function PlanPart() {
    const writing = c.state === "plan" && work;
    return (
      <>
        {writing ? <PlanForm /> : (
          <Section title="Root Cause and Plan" count={c.rev > 1 ? `Revision ${c.rev}` : undefined} tools={<RefreshButton />}>
            <Facts items={planFacts(p)} />
          </Section>
        )}
        {c.state === "approval" ? <Approve /> : null}
        {plans.slice(1).map((old) => (
          <Section key={old.rev} title={`Revision ${old.rev}`} count="It did not work">
            <Facts items={planFacts(old)} />
          </Section>
        ))}
      </>
    );
  }

  function PlanForm() {
    const missing = planMissing(store, c.id);
    const actions = c.actions.filter((a) => a.rev === c.rev && a.status !== "withdrawn").length;
    // QR-01: until a cause is saved, the boxes hold what the record it came from says. Its owner reads it, changes it and saves it.
    const from = c.rev === 1 && !p.cause.trim() ? causeAtSource(store, user, c) : null;
    return (
      <>
        <Section title={c.rev > 1 ? `Find the Cause Again: Revision ${c.rev}` : "Root Cause and Plan"} count={`Due ${showDate(p.due_on)}`}>
          <ActionForm action={savePlanAction.bind(null, c.id)}>
            {/* Drawn again with what was saved, so that every choice shows what the record holds. */}
            <Fragment key={JSON.stringify(p)}>
              <Long name="cause" label="The root cause" hint={`${from ? `From ${from.number}. Change it when the cause is deeper than that. ` : ""}Why it happened, not what happened. "Human error" alone is not a root cause.`} value={p.cause || from?.cause} />
              <div className="row">
                <Pick name="category" label="Kind of cause" value={p.category ?? from?.category ?? null} empty="Choose" options={options(CATEGORIES)} />
                <Pick name="checker" label="Who checks that it worked" hint="Somebody who does none of its actions." value={p.checker_id} empty="Choose" options={people(store)} />
              </div>
              <Long name="whyPossible" label="When the cause is people: why the error was possible" value={p.why_possible} rows={2} />
              <Long name="method" label="How the cause was found" hint={c.priority === "minor" ? "Not needed for a minor CAPA." : "Such as five whys, or a cause-and-effect diagram."} value={p.method || from?.method} rows={3} />
              <Long name="evidence" label="The evidence behind it" hint="Records, photographs, interviews. Attach them under Documents." value={p.evidence || from?.evidence} rows={3} />
              <Choose name="elsewhere" label="Could the same cause act somewhere else?" value={p.elsewhere === null ? "" : p.elsewhere ? "yes" : "no"} options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} />
              <Long name="elsewhereWhere" label="Where else" hint="Other products, batches, processes, places or periods. Each one needs a preventive action." value={p.elsewhere_where} rows={2} />
              <Long name="measure" label="What will be measured to show that it worked" value={p.measure} rows={2} />
              <Short name="effectiveWhen" label="It worked when" hint="Such as: no repeat of the same cause in 3 months; 20 records read with no error." value={p.effective_when} max={1000} />
              <div className="fld" role="group" aria-label="What the plan touches">
                <span>What the plan touches</span>
                <div className="checks">
                  <Tick name="pv" checked={!!p.touches_pv}>Pharmacovigilance: the QPPV is consulted</Tick>
                  <Tick name="registration" checked={!!p.touches_registration}>A registered detail: Regulatory Affairs is consulted</Tick>
                  <Tick name="maker" checked={!!p.touches_maker}>A manufacturer: the Toll Manufacturing Manager is consulted</Tick>
                </div>
              </div>
            </Fragment>
            <Send>Save the plan</Send>
          </ActionForm>
        </Section>
        <Section title="Send It for Approval">
          <p>
            {actions ? `The plan has ${actions === 1 ? "1 action" : `${actions} actions`}. ` : "The plan has no action yet. "}
            <Link href={recordHref(c, "actions")}>{actions ? "See the actions" : "Add its actions"}</Link>
          </p>
          <Missing title="Still to write" items={missing} />
          <PlanCheck />
          {missing.length ? null : (
            <ActionForm action={sendPlanAction.bind(null, c.id)}>
              <Send>Send the plan for approval</Send>
            </ActionForm>
          )}
        </Section>
      </>
    );
  }

  /** CA-09: the plan checked against its cause, before it is sent and on the approver's page. */
  function PlanCheck() {
    if (!(work || isQuality(user))) return null;
    return (
      <ClaudeCheck
        action={checkCapaPlanAction.bind(null, c.id)}
        label="Check the plan against its cause"
        intro="AEGIS checks that the result that counts as effective can be judged; Claude reads whether the actions act on the root cause, whether each can be verified, and whether what is measured would show the cause has gone. It reads the plan as last saved."
        none="Nothing to point out in the saved plan."
      />
    );
  }

  function Approve() {
    const consult = toConsult(p);
    const late = c.actions.filter((a) => a.rev === c.rev && a.status === "draft" && a.due_on > addDays(today, ACTION_DAYS.critical));
    return (
      <Section title="Approve It, or Return It" count={`Sent ${showDate(p.submitted_on)}`}>
        <PlanCheck />
        {approver ? (
          <ActionForm action={approvePlanAction.bind(null, c.id)}>
            <Pick name="priority" label="Priority" hint="As the deviation, the audit or the inspection classed it. It sets how long the actions may take: critical 30 days, major 90, minor 180." value={c.priority} options={options(CAPA_PRIORITIES)} />
            <Short name="priorityReason" label="Why it has that priority" value={c.priority_reason} max={1000} required />
            {consult.length ? <Long name="consulted" label={`What ${consult.join(" and ")} said`} rows={2} required /> : null}
            {late.length ? <Short name="longReason" label="Why an action may take longer than its priority allows" hint={`Only when it does. Planned now: ${late.map((a) => `C${a.no} by ${showDate(a.due_on)}`).join(", ")}.`} max={1000} /> : null}
            <SignField late={lateSop} />
            <Send>Approve the plan</Send>
          </ActionForm>
        ) : (
          <p className="muted">{c.owner_id === user.id && can(user, "approveQuality") ? "You own it, so another Quality Approver approves the plan." : "A Quality Approver who does not own it approves the plan."}</p>
        )}
        {can(user, "approveQuality") ? (
          <details className="panel" style={{ marginTop: 14 }}>
            <summary>Return it to its owner</summary>
            <ActionForm action={returnPlanAction.bind(null, c.id)}>
              <Reason hint="What has to be better before it is approved." />
              <Send warn>Return the plan</Send>
            </ActionForm>
          </details>
        ) : null}
      </Section>
    );
  }

  function Check() {
    const refused = whyNotCheck(store, user, c, today);
    // CA-11: the count as it was kept with the check, or as it stands today.
    const count = p.checked_on ? keptCount(store, c.id, p.rev) : c.state === "check" ? countOfCapa(store, c, today) : null;
    const waited = waitOf(store, c.id, p.rev);
    return (
      <>
        <Section title="Did It Work?" tools={<RefreshButton />}>
          <Facts
            items={[
              ["What is measured", <Lines key="m">{p.measure}</Lines>],
              ["It worked when", <Lines key="e">{p.effective_when}</Lines>],
              ["Checked by", p.checker],
              ["Checked from", p.check_on ? showDate(p.check_on) : c.priority === "minor" ? "The end of the quarter, once its last action is done" : "Three months after its last action is done"],
              ...(p.checked_on ? [["The answer", <Lines key="r">{`${p.effective ? "It worked" : "It did not work"}. ${p.result}`}</Lines>] as [string, ReactNode], ["Checked", `${p.checked_name}, ${showDate(p.checked_on)}`] as [string, ReactNode]] : []),
              ...(waited ? [["Put off once", <Lines key="w">{`From ${showDate(waited.from_on)} to ${showDate(waited.to_on)}, by ${waited.by_name}. ${waited.reason}`}</Lines>] as [string, ReactNode]] : []),
            ]}
          />
        </Section>
        {count ? <ProblemCounts store={store} user={user} count={count} /> : c.state === "check" ? <p className="small muted">AEGIS has nothing to count here: this CAPA did not come from a deviation, a complaint or stock with a cause it can follow, or its last action was done today.</p> : null}
        {c.state === "check" ? (
          <Section title="Record the Check">
            {refused ? <p className="muted">{refused}</p> : (<>
              <ActionForm action={checkAction.bind(null, c.id)}>
                <Choose name="worked" label="Did it work?" options={[{ value: "yes", label: "Yes, the problem has stopped" }, { value: "no", label: "No, it needs a new root cause" }]} required />
                <Long name="result" label="What the check found" hint="Against the measure in the plan, with the figures." required />
                <AttachFields folded="Attach the evidence of the check" />
                <Send>Record the check</Send>
              </ActionForm>
              {waited ? null : (
                <details className="panel">
                  <summary>Too little was done since to judge it</summary>
                  <ActionForm action={putOffCheckAction.bind(null, c.id)}>
                    <Reason hint="Such as: only four deliveries came since. The check is put off once, by one quarter, and then it is made on what there is." />
                    <Send>Put the check off once</Send>
                  </ActionForm>
                </details>
              )}
            </>)}
          </Section>
        ) : null}
        {c.state === "close" ? (
          <Section title="Close It">
            {approver ? (
              <>
                <Missing title="Before it is closed" items={c.psmf_note === "open" ? ["The QPPV removes its note from the PSMF, and that is recorded under Details."] : []} />
                {c.psmf_note === "open" ? null : (
                  <ActionForm action={closeCapaAction.bind(null, c.id)} confirm={`Close ${c.number}?`}>
                    <Long name="conclusion" label="Conclusion" hint="What was wrong, what was done, and what shows that it worked. After this, nothing in it can be changed." max={2000} required />
                    <ClaudeDraft action={draftConclusionAction.bind(null, "capa", c.id)} label="Draft the conclusion with Claude" intro="Claude drafts the conclusion from what this record says, with no one's name in what is sent, and lists what it does not show. You read it against the record, correct it, and sign." />
                    <SignField late={lateSop} />
                    <Send>Close the CAPA</Send>
                  </ActionForm>
                )}
              </>
            ) : <p className="muted">A Quality Approver who does not own it reads it and closes it.</p>}
          </Section>
        ) : null}
        {plans.slice(1).map((old) => (
          <Section key={old.rev} title={`Revision ${old.rev}`} count="It did not work">
            <p><Lines>{old.result}</Lines></p>
            <p className="small muted">{old.checked_name}, {showDate(old.checked_on)}</p>
          </Section>
        ))}
      </>
    );
  }
}
