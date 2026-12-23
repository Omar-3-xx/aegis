import { SignField } from "@/ui/sign-field";
import { lateTraining } from "@/lib/training-block";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import {
  WHAT_MAJOR, AREAS, ASKED_FOR, assessmentsOf, AUTHORITY, changeLine, changeMissing, CHANGE_TYPES, CLASSES, DECISIONS, MAJOR_AREAS, myAssessments, readyMissing, ROUTES, type Area,
} from "@/lib/change-control";
import { issueName, seenIssue } from "@/lib/issue-manager";
import { isApprover, isEnded, isOpenAction, isQuality, recordByNumber, recordHref, runs, seenRecord } from "@/lib/quality-record";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { checkChangeReachAction } from "@/server/claude-advice";
import { db, requireUser } from "@/server/context";
import { ClaudeCheck } from "@/ui/claude-advice";
import { Section, type Step } from "@/ui/bar";
import { ChangeFields } from "@/ui/change-fields";
import { ActionForm } from "@/ui/client";
import { Pick, Reason } from "@/ui/issue-forms";
import { ActionsPart, Choose, EvidencePart, JournalPart, Lines, Long, Missing, options, OwnerForm, people, Send, Short, Tick } from "@/ui/quality-forms";
import { RecordPage, turnOf, nextWaits } from "@/ui/record-page";
import { ChangeEnd, ChangeSort } from "@/ui/small-path-parts";
import { SopChoice } from "@/ui/sop-choice";
import { RefreshButton } from "@/ui/refresh";
import { Facts, Table, Tag } from "@/ui/ui";
import {
  askAction, assessAction, authorityAction, ceoAction, closeChangeAction, decideAction, editChangeAction, effectAction, emergencyAction, readyAction, reclassifyAction, reviewAction, riskAction, screenAction, sendChangeAction,
  withdrawChangeAction,
} from "../../quality-actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

const TABS = [
  { id: "request", label: "Request" },
  { id: "impact", label: "Impact" },
  { id: "actions", label: "Actions" },
  { id: "decision", label: "Decision and Effect" },
  { id: "documents", label: "Documents" },
  { id: "journal", label: "Journal" },
] as const;

/** CC-01 to CC-08: one change. Each form is shown only to the people it works for; the domain checks again. */
export default async function ChangePage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ tab?: string; edit?: string; add?: string }> }) {
  const user = await requireUser();
  const store = db();
  // TR-20: overdue training on this record's SOP, told before the password is typed.
  const lateSop = lateTraining(store, user.id, "change");
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "change", named.id) : null;
  if (!found) notFound();
  const today = cairoDay();
  const r = changeLine(store, found, today);
  const c = r.change;
  const asked = await searchParams;
  const ended = isEnded(r);
  const work = runs(user, r) && !ended;
  const quality = isQuality(user) && !ended;
  const approver = isApprover(user, r);
  const before = r.state === "screen" || r.state === "classify" || r.state === "assess" || r.state === "approval";
  const mayEdit = (r.state === "screen" || r.state === "classify" || r.state === "assess") && (work || (r.state === "screen" && r.opened_by === user.id && runs(user, { owner_id: user.id })));

  const body: Record<(typeof TABS)[number]["id"], () => ReactNode> = {
    request: () => (asked.edit === "1" && mayEdit ? Edit() : Request()),
    impact: () => Impact(),
    actions: () => (<ActionsPart store={store} user={user} r={r} actions={r.actions} today={today} />),
    decision: () => Decision(),
    documents: () => (<EvidencePart store={store} user={user} r={r} actions={r.actions} />),
    journal: () => (<JournalPart store={store} user={user} r={r} adding={asked.add === "1"} />),
  };
  // An approver screens and classifies it in one, so what stands open is Impact; the request, where it is said to be no change, stays below.
  const inOne = r.state === "screen" && approver;
  const turn = turnOf(ended ? [] : nextWaits(user, r, r.next), (w) => inOne ? body.impact() : body[w.tab as keyof typeof body]?.() ?? null, (w) => inOne ? "impact" : w.tab);
  return (
    <RecordPage
      store={store} user={user} r={r} kind={c.class ? CLASSES[c.class] : "Not classified yet"} road={r.state === "rejected" || r.state === "withdrawn" ? [] : steps()} next={r.next} turn={turn}
      parts={TABS.map((t) => ({ id: t.id, label: t.label, body: body[t.id]() }))} open={asked.tab ?? (asked.edit === "1" ? "request" : undefined)}
    />
  );

  function steps(): Step[] {
    const place = { screen: 0, classify: 0, assess: 1, approval: 2, doing: 3, ready: 3, effect: 4, close: 4, closed: 5 } as Record<string, number>;
    const at = place[r.state];
    const state = (n: number): Step["state"] => (at > n ? "done" : at === n ? "now" : "next");
    const answered = r.areas.filter((a) => a.answered_on).length;
    return [
      { label: "Request", line: c.class ? `${CLASSES[c.class]}, ${showDate(c.classified_on)}` : "Screened, then classified", state: state(0) },
      { label: "Impact", line: r.areas.length ? `${answered} of ${r.areas.length} assessed` : "By the people it touches", state: state(1) },
      { label: "Approval", line: c.decided_on ? `${c.decider}, ${showDate(c.decided_on)}` : "Before it is made", state: state(2) },
      { label: "In effect", line: c.in_effect_on ? showDate(c.in_effect_on) : c.ready_on ? `Ready since ${showDate(c.ready_on)}` : "When everything before it is done", state: c.in_effect_on ? "done" : state(3) },
      { label: "Closed", line: r.closed_on ? showDate(r.closed_on) : c.reviewed_on ? `Reviewed ${showDate(c.reviewed_on)}` : c.review_on ? `Reviewed from ${showDate(c.review_on)}` : "After its effect is reviewed", state: state(4) },
    ];
  }

  function Request() {
    const issue = r.issue_id ? seenIssue(store, user, r.issue_id) : null;
    return (
      <>
        <Section title="The Request" tools={<RefreshButton />}>
          <Facts
            items={[
              ["Kind of change", CHANGE_TYPES[c.type]],
              ["What is done today", <Lines key="t">{c.today_is}</Lines>],
              ["What is proposed", <Lines key="d">{r.details}</Lines>],
              ["Why it is wanted", <Lines key="w">{c.reason}</Lines>],
              ["What it touches", r.touches ? <Lines key="x">{r.touches}</Lines> : ""],
              ["Wanted by", c.wanted_on ? showDate(c.wanted_on) : ""],
              ["Change owner", r.owner],
              ["Department", `${r.department_name}${r.site ? `, ${r.site}` : ""}`],
              ["Proposed by", `${r.opener}, ${showTime(r.opened_at)}${c.external ? ". It comes from a manufacturer or supplier" : ""}`],
              ...(r.own_ref ? [["Their own reference", r.own_ref] as [string, ReactNode]] : []),
              ...(issue ? [["From the Issue Manager", <Link key="i" href={`/navigator/issues/${issue.id}`}>{issueName(issue)}: {issue.subject}</Link>] as [string, ReactNode]] : []),
            ]}
          />
          {mayEdit ? (
            <div className="acts noprint" style={{ marginTop: 14 }}>
              <Link className="btn ghost" href={`${recordHref(r)}?edit=1`}>
                Correct the request
              </Link>
            </div>
          ) : null}
        </Section>
        {r.state === "screen" && quality ? (
          <Section title="Screen It: Is It a Change?">
            <ActionForm action={screenAction.bind(null, r.id)}>
              <Choose name="route" label="What it is" options={[{ value: "change", label: "A change: it goes on to be classified" }, ...options(ROUTES)]} required />
              <div className="if-document">
                <SopChoice store={store} user={user} label="Which document?" none="Choose" hint="AEGIS makes its request from what is written here, in the name of whoever proposed this." />
              </div>
              <Short name="note" label="Note" hint="Needed when it is not a change: the reason, and where it was sent." max={500} />
              <Send>Record the answer</Send>
            </ActionForm>
          </Section>
        ) : null}
        {work || (r.opened_by === user.id && !ended) ? (
          <div className="noprint" style={{ marginTop: 22 }}>
            <OwnerForm store={store} user={user} r={r} />
            {c.in_effect_on ? null : (
              <details className="panel">
                <summary>Withdraw the request</summary>
                <ActionForm action={withdrawChangeAction.bind(null, r.id)} confirm={`Withdraw ${r.number}?`}>
                  <Reason hint="It stays in the log as Withdrawn, with its number." />
                  <Send warn>Withdraw the change</Send>
                </ActionForm>
              </details>
            )}
          </div>
        ) : null}
      </>
    );
  }

  function Edit() {
    return (
      <Section title="Correct the Request">
        <ActionForm action={editChangeAction.bind(null, r.id)}>
          <ChangeFields store={store} now={r} change={c} />
          <Reason hint="It goes into the journal with your name. Whoever had already assessed it is asked again." />
          <Send beside={<Link href={recordHref(r)}>Leave it as it is</Link>}>Save the changes</Send>
        </ActionForm>
      </Section>
    );
  }

  // ── CC-03, CC-04 ──

  function Impact() {
    const all = assessmentsOf(store, r.id, true);
    const mine = myAssessments(user, r);
    const missing = r.state === "assess" ? changeMissing(store, r.id) : [];
    if (!c.class) {
      return (
        <Section title="Classify It, and Choose Who Assesses It">
          {approver ? (
            <ChangeSort store={store} r={r} type={c.type}>
              {r.state === "screen" ? <p className="small"><Link href={recordHref(r, "request")}>It is not a change, or only a document changes</Link></p> : null}
            </ChangeSort>
          ) : r.state === "screen" ? <p className="muted">Quality screens the request first.</p> : <p className="muted">A Quality Approver who does not own it classifies it, and chooses who assesses what it would do.</p>}
        </Section>
      );
    }
    return (
      <>
        <Section title="Impact" count={`${CLASSES[c.class]} change`} tools={<RefreshButton />}>
          <Facts items={[["Class", `${CLASSES[c.class]}. ${c.class_reason}`], ["Classified by", `${c.classifier}, ${showDate(c.classified_on)}`]]} />
          <div style={{ marginTop: 16 }}>
            <Table
              rows={all}
              keyOf={(a) => a.id}
              empty="Nobody is asked yet."
              dim={(a) => !!a.replaced}
              columns={[
                { label: "Effect on", width: "26%", cell: (a) => <b>{AREAS[a.area]}</b> },
                { label: "Assessed by", width: "19%", cell: (a) => <>{a.assessor}<div className="small muted">{a.answered_on ? showDate(a.answered_on) : `Asked ${showDate(a.asked_on)}`}</div></> },
                { label: "Answer", width: "8.6rem", cell: (a) => (a.replaced ? <Tag kind="cancelled">Asked again</Tag> : a.effect === null ? <Tag kind="open">Waiting</Tag> : a.effect ? <b>An effect</b> : "No effect") },
                { label: "What it would do", cell: (a) => (a.answer ? <Lines>{a.answer}</Lines> : "") },
              ]}
            />
          </div>
        </Section>
        {r.state === "assess" && (work || quality) ? (
          <ClaudeCheck
            action={checkChangeReachAction.bind(null, r.id)}
            label="What else could it touch?"
            intro="AEGIS lists a part its kind of change always asks for that nobody assesses; Claude reads the change and the answers so far, with no one's name in what is sent, and names the other parts it could act on. Quality decides whom to ask."
            none="Nothing more: the parts asked cover what the change could act on."
          />
        ) : null}
        {mine.map((a) => (
          <Section key={a.id} title={`With You: ${AREAS[a.area]}`}>
            <ActionForm action={assessAction.bind(null, a.id)}>
              <Choose name="effect" label="Would this change have an effect here?" options={[{ value: "yes", label: "Yes, it has an effect" }, { value: "no", label: "No, it has none" }]} required />
              <Long name="answer" label="What it would do, or why it does nothing" hint="Once it is recorded it is not rewritten. Quality can ask again." rows={3} required />
              <Send>Record my assessment</Send>
            </ActionForm>
          </Section>
        ))}
        {c.class === "major" || c.risk ? (
          <Section title="Risk Assessment" count={c.class === "major" ? "Needed: it is major" : undefined}>
            {r.state === "assess" && work ? (
              <ActionForm action={riskAction.bind(null, r.id)}>
                <Long name="risk" label="What could go wrong, how likely and how bad it is, and what is done about it" value={c.risk} rows={5} max={6000} required />
                <Send>Save the risk assessment</Send>
              </ActionForm>
            ) : <p>{c.risk ? <Lines>{c.risk}</Lines> : <span className="muted">Not written yet.</span>}</p>}
          </Section>
        ) : null}
        {r.state === "assess" && work ? (
          <Section title="Send It for Approval">
            <Missing title="Still to do" items={missing} />
            <p>
              <Link href={recordHref(r, "actions")}>{r.actions.some((a) => a.status !== "withdrawn") ? "See its actions" : "Plan its actions"}</Link>
            </p>
            {missing.length ? null : (
              <ActionForm action={sendChangeAction.bind(null, r.id)}>
                <Send>Send the change for approval</Send>
              </ActionForm>
            )}
          </Section>
        ) : null}
        {(r.state === "assess" && quality) || ((r.state === "assess" || r.state === "approval") && approver) ? (
          <div className="noprint" style={{ marginTop: 22 }}>
            {r.state === "assess" && quality ? (
              <details className="panel">
                <summary>Ask one more person, or ask again</summary>
                <ActionForm action={askAction.bind(null, r.id)}>
                  <div className="row">
                    <Pick name="area" label="Effect on" value={null} options={options(AREAS)} required />
                    <Pick name="assessor" label="Who assesses it" value={null} options={people(store)} required />
                  </div>
                  <Reason hint="What was answered before stays in the record." />
                  <Send>Ask this person</Send>
                </ActionForm>
              </details>
            ) : null}
            {approver ? (
              <details className="panel">
                <summary>Change its class</summary>
                <ActionForm action={reclassifyAction.bind(null, r.id)}>
                  <Pick name="class" label="Class" hint={WHAT_MAJOR} value={c.class === "major" ? "minor" : "major"} options={options(CLASSES)} />
                  <Reason />
                  <Send>Change the class</Send>
                </ActionForm>
              </details>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  // ── CC-05 to CC-08 ──

  function Decision() {
    const waiting = c.emergency_on && !c.in_effect_on;
    // CC-07: once it is decided, only a day before the decision is recorded until it is ready.
    const late = waiting && c.decided_on && !c.ready_on ? c.decided_on : null;
    return (
      <>
        <Section title="Decision and Effect" tools={<RefreshButton />}>
          <Facts
            items={[
              ...(c.emergency_on ? [["Emergency", <Lines key="e">{`Approved by ${c.emergency_name}, ${showDate(c.emergency_on)}. ${c.emergency_reason}`}</Lines>] as [string, ReactNode]] : []),
              ["Approved", c.decided_on ? `${c.decider}, ${showDate(c.decided_on)}. ${c.decision}` : ""],
              ...(c.conditions ? [["On these conditions", <Lines key="c">{c.conditions}</Lines>] as [string, ReactNode]] : []),
              ["It takes effect", c.takes_effect],
              ["The Authority", c.decided_on ? `${AUTHORITY[c.authority]}${c.authority_on ? `: ${c.authority_ref}, ${showDate(c.authority_on)}` : ""}` : ""],
              ...(c.class === "major" ? [["Chief Executive Officer told", c.ceo_told_on ? showDate(c.ceo_told_on) : ""] as [string, ReactNode]] : []),
              ["Ready", c.ready_on ? `${c.readier}, ${showDate(c.ready_on)}. ${c.ready_note}` : ""],
              ["In effect since", c.in_effect_on ? `${showDate(c.in_effect_on)}. First under it: ${c.first_batch}` : ""],
              ["Its effect", c.reviewed_on ? <Lines key="r">{`${c.worked ? "It did what it was meant to do" : `It did not work; followed by ${c.follow_up}`}. ${c.review} ${c.reviewer}, ${showDate(c.reviewed_on)}`}</Lines> : c.review_on ? `Reviewed from ${showDate(c.review_on)}` : ""],
            ]}
          />
        </Section>
        {r.state === "approval" ? <Decide /> : null}
        {r.state === "doing" ? <Ready /> : null}
        {(r.state === "ready" || waiting) && work ? (
          <Section title="It Is Made: Record the Day">
            {late ? <p>Only if it was made as an emergency before it was decided on {showDate(late)}: record that day. Otherwise it is made once Quality confirms that it is ready.</p> : waiting && !c.decided_on ? <p>It was approved as an emergency, so it may be made now. Its papers go on.</p> : null}
            <ActionForm action={effectAction.bind(null, r.id)}>
              <div className="row">
                <Short name="on" type="date" label="In effect from" value={late ? "" : today} required />
                <Short name="first" label="The first batch, shipment or day under it" required />
              </div>
              <Send>Record it</Send>
            </ActionForm>
          </Section>
        ) : null}
        {r.state === "effect" ? <Review /> : null}
        {r.state === "close" ? <Close /> : null}
        {before && !c.emergency_on && approver && r.opened_by !== user.id ? (
          <details className="panel noprint" style={{ marginTop: 22 }}>
            <summary>It cannot wait: approve it as an emergency</summary>
            <ActionForm action={emergencyAction.bind(null, r.id)} confirm={`Approve ${r.number} as an emergency?`}>
              <Long name="reason" label="Which patient, product or record has to be protected at once" hint="It may then be made today. Its request, assessment and approval are completed within 5 working days." rows={2} max={2000} required />
              <Tick name="noAuthority">It needs no approval from the Authority. Where it does, it waits for it.</Tick>
              <SignField late={lateSop} />
              <Send warn>Approve it as an emergency</Send>
            </ActionForm>
          </details>
        ) : null}
        {c.decided_on && r.state !== "doing" ? <Authority /> : null}
        {quality && c.class === "major" && !c.ceo_told_on && r.state !== "doing" ? <Ceo /> : null}
      </>
    );
  }

  function Decide() {
    const missing = changeMissing(store, r.id);
    const may = approver && r.opened_by !== user.id;
    const list = options(DECISIONS).filter((d) => d.value !== "reject" || !c.in_effect_on);
    return (
      <Section title="Decide It" count={`Sent ${showDate(c.submitted_on)}`}>
        <Missing title="It cannot be approved yet" items={missing} />
        {may ? (
          <ActionForm action={decideAction.bind(null, r.id)}>
            <Choose name="decision" label="The decision" options={list} required />
            <Reason hint="Why. It goes into the record with your name." />
            <p>
              <b>Only when you approve it:</b>
            </p>
            <div className="row">
              <Short name="takesEffect" label="It takes effect" hint="From which day, or from which batch." max={300} />
              <Pick name="authority" label="The Authority" value="none" options={options(AUTHORITY)} />
            </div>
            <Long name="conditions" label="The conditions, when there are any" rows={2} max={2000} />
            <SignField late={lateSop} />
            <Send>Record the decision</Send>
          </ActionForm>
        ) : <p className="muted">A Quality Approver who neither owns it nor proposed it decides it.</p>}
      </Section>
    );
  }

  function Ready() {
    const missing = readyMissing(store, r.id);
    return (
      <>
        <Authority />
        {quality && c.class === "major" && !c.ceo_told_on ? <Ceo /> : null}
        <Section title="Is It Ready?">
          <Missing title="Before the change is made" items={missing} />
          {missing.length ? null : quality ? (
            <ActionForm action={readyAction.bind(null, r.id)}>
              <Long name="note" label="What was checked" hint="The documents are issued, the training is recorded, the validation passed, the agreement is in writing." rows={3} max={2000} required />
              <Send>It is ready: it may be made</Send>
            </ActionForm>
          ) : <p className="muted">Quality confirms that it is ready. The change is made after that.</p>}
        </Section>
      </>
    );
  }

  function Authority() {
    if (!work || c.authority === "none" || c.authority_on) return null;
    return (
      <Section title={c.authority === "approval" ? "The Authority's Approval" : "The Notice to the Authority"}>
        <ActionForm action={authorityAction.bind(null, r.id)}>
          <div className="row">
            <Short name="ref" label="Their reference" required />
            <Short name="on" type="date" label="On" required />
          </div>
          <Send>Record it</Send>
        </ActionForm>
      </Section>
    );
  }

  function Ceo() {
    return (
      <Section title="Tell the Chief Executive Officer">
        <p>The Chief Executive Officer is told of a major change before it is made. Tell them, then record the day here.</p>
        <ActionForm action={ceoAction.bind(null, r.id)}>
          <Short name="on" type="date" label="Told on" required />
          <Send>Record it</Send>
        </ActionForm>
      </Section>
    );
  }

  function Review() {
    const open = r.actions.filter(isOpenAction).map((a) => `C${a.no}, ${a.owner}: ${a.text}`);
    const early = today < (c.review_on as string);
    const own = r.owner_id === user.id;
    return (
      <Section title="Review Its Effect">
        <Missing title="Its actions come first" items={open} />
        {!open.length && !early && c.class === "minor" && approver ? <><p>It is minor, so its effect is reviewed and it is closed with one signature.</p><ChangeEnd id={r.id} number={r.number} late={lateSop} /><p className="small muted">When it did not work, or somebody else closes it, use the form below.</p></> : null}
        {open.length ? null : early ? (
          <p className="muted">A major change is reviewed after three months or its first three batches, whichever comes later. Not before {showDate(c.review_on)}.</p>
        ) : quality && !own ? (
          <ActionForm action={reviewAction.bind(null, r.id)}>
            <Choose name="worked" label="Did it do what it was meant to do?" options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} required />
            <Long name="review" label="What the review found" hint="With the batches, the records or the figures that were looked at." rows={3} required />
            <Short name="followUp" label="When it did not work: the deviation or CAPA it opened" hint="Such as CAPA-2026-004." max={20} />
            <Send>Record the review</Send>
          </ActionForm>
        ) : <p className="muted">Quality reviews its effect, and not the person who owns it.</p>}
      </Section>
    );
  }

  function Close() {
    const missing = readyMissing(store, r.id);
    return (
      <Section title="Close It">
        <Missing title="Before it is closed" items={missing} />
        {missing.length ? null : approver ? (
          <ActionForm action={closeChangeAction.bind(null, r.id)} confirm={`Close ${r.number}?`}>
            <Long name="conclusion" label="Conclusion" hint="After this, nothing in it can be changed." rows={3} max={2000} required />
            <SignField late={lateSop} />
            <Send>Close the change</Send>
          </ActionForm>
        ) : <p className="muted">{can(user, "approveQuality") ? "You own it, so another Quality Approver closes it." : "A Quality Approver who does not own it reads it and closes it."}</p>}
      </Section>
    );
  }
}
