import { SignField } from "@/ui/sign-field";
import { lateTraining } from "@/lib/training-block";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import {
  isMine, CHANNELS, CLASSES, closeMissing, COMPLAINERS, COMPLAINT_PARTS, complaintLine, DEFECTS, dutyWith, FINDING_KEYS, FINDINGS, findingsMissing, keptUntil, KINDS, mayInvestigate, mayWriteStep, PAPER, readsPerson, RECALLING, SAFETY, SAMPLES, stepLabel, stepOpen, STEPS, STOCK,
  type ComplaintEvent, type StepKind,
} from "@/lib/complaint";
import { pvStays, withdrawStops } from "@/lib/complaint-work";
import { issueName, seenIssue } from "@/lib/issue-manager";
import { isApprover, isEnded, isQuality, recordByNumber, recordHref, runs, seenRecord } from "@/lib/quality-record";
import { closingSummary } from "@/lib/record-summary";
import { CLASS_OF, levelOf } from "@/lib/report-sort";
import { ANSWERS, answerSaid, readsSafety, waits } from "@/lib/safety";
import { nowIso, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { draftConclusionAction, draftReplyAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ClaudeDraft } from "@/ui/claude-draft";
import { CAPA, COMPLAINTS, RECALLS } from "@/server/modules";
import { Section } from "@/ui/bar";
import { SimilarRecords } from "@/ui/similar-records";
import { ActionForm } from "@/ui/client";
import { ClassTable, ComplaintFields, DefectField, kindAndClass, productOf, roadOf } from "@/ui/complaint-parts";
import { AttachFields, Pick, Reason } from "@/ui/issue-forms";
import { Choose, EvidencePart, JournalPart, Lines, Long, Missing, options, OwnerForm, Send, Short, Tick } from "@/ui/quality-forms";
import { CapaChoice, MakerLetter } from "@/ui/complaint-path-parts";
import { earlierFound, historyFound } from "@/lib/complaint-path";
import { RecordPage, turnOf, waitsOf } from "@/ui/record-page";
import { FilledNotice } from "@/ui/record-summary";
import { RefreshButton } from "@/ui/refresh";
import { cameFrom, SortedAs } from "@/ui/report-parts";
import { StepBox, Clock, clock, StrikeForm, TeamPart, When, Written } from "@/ui/step-parts";
import { Facts, Table } from "@/ui/ui";
import {
  classifyComplaintAction, closeComplaintAction, complaintStepAction, coverAction, decideComplaintAction, editComplaintAction, findingsAction, logComplaintAction, strikeComplaintAction, withdrawComplaintAction,
} from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

const TABS = [
  { id: "clock", label: "Clock" },
  { id: "facts", label: "The Complaint" },
  { id: "class", label: "Classification" },
  { id: "steps", label: "Steps" },
  { id: "investigation", label: "Investigation" },
  { id: "decision", label: "Decision and Closure" },
  { id: "documents", label: "Documents" },
  { id: "journal", label: "Journal" },
] as const;
const YES_NO = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];

type Asked = { tab?: string; edit?: string; add?: string };

/** CP-01 to CP-08: one complaint. Each form is shown only to the people it works for; the domain checks again. */
export default async function ComplaintPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const store = db();
  // TR-20: overdue training on this record's SOP, told before the password is typed.
  const lateSop = lateTraining(store, user.id, "complaint");
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "complaint", named.id) : null;
  if (!found) notFound();
  const r = complaintLine(store, found, nowIso());
  const c = r.complaint;
  const asked = await searchParams;
  const ended = isEnded(r);
  const logged = !!c.logged_at;
  const work = logged && runs(user, r) && !ended;
  const approver = logged && isApprover(user, r) && !ended;
  const mayLog = !logged && !ended && can(user, "manageIssues");
  const mayEdit = work && !r.decision;
  const person = readsPerson(user, r);
  /** What stands between a Quality Approver and the record they own. */
  const other = (does: string) => <p className="muted">{can(user, "approveQuality") ? `You own it, so another Quality Approver ${does} it.` : `A Quality Approver who does not own it ${does} it.`}</p>;

  const body: Record<(typeof TABS)[number]["id"], () => ReactNode> = {
    clock: () => Standing(),
    facts: () => (mayLog ? <Log /> : asked.edit === "1" && mayEdit ? <Edit /> : <TheComplaint />),
    class: () => Classification(),
    steps: () => Steps(),
    investigation: () => Investigation(),
    decision: () => Decision(),
    documents: () => (<EvidencePart store={store} user={user} r={r} actions={[]} />),
    journal: () => (<JournalPart store={store} user={user} r={r} adding={asked.add === "1"} />),
  };
  // The answer to whoever complained carries the result for the others, so nobody is told that it comes after it.
  const mine = ended ? [] : waitsOf(user, r, r.duties, (x) => isMine(user, r, x) && !(x.key === "shared" && !r.step("replied")));
  const turn = turnOf(mine, (w) => w.tab === "steps" ? Steps({ only: w.key === "sample" ? ["sample_received", "sample_none"] : [w.key.split(":")[0]] }) : body[w.tab as keyof typeof body]?.() ?? null);
  return (
    <RecordPage
      summary={r.state === "close" ? closingSummary(r) : undefined}
      store={store} user={user} r={r} kind={kindAndClass(r)} road={r.state === "withdrawn" ? [] : roadOf(r)} next={r.next} turn={turn}
      parts={TABS.map((t) => ({ id: t.id, label: t.label, body: body[t.id]() }))} open={asked.tab ?? (asked.edit === "1" ? "facts" : undefined)}
      about={[{ product: c.product, batch: c.batch }]} paper={PAPER.name}
      knows={[
        ...(r.capas.length ? [<>Its CAPA: <Records key="c" numbers={r.capas} kind="capa" path={CAPA} /></>] : r.step("covered") ? [<>Covered by <Records key="c" numbers={[r.step("covered")!.ref]} kind="capa" path={CAPA} /></>] : []),
        ...(r.recalls.length ? [<>Its recall: <Records key="r" numbers={r.recalls} kind="recall" path={RECALLS} /></>] : []),
      ]}
    />
  );

  // ── CP-02: where it stands ──

  function Standing() {
    const stops = withdrawStops(r);
    const owns = work || approver;
    const q = r.asked;
    return (
      <>
        <Section title={kindAndClass(r)} tools={<RefreshButton />}>
          {q ? (
            <p>
              <b>Pharmacovigilance.</b> {q.answer_id && !waits(q) && !q.by_hand ? `${answerSaid(q)}: ${q.answerer}, ${clock(q.answered_at!)}.` : waits(q) ? `${q.again_id ? "Asked again: the report tells more of harm since their answer." : q.opened_at ? `${q.opener} opened it, ${clock(q.opened_at)}, and has not answered yet.` : `Asked, ${clock(q.asked_at)}, and not opened yet.`} Go on with the complaint meanwhile.` : `${q.by_hand_said || "Answered"}. They said it outside AEGIS, and the answer is a step here.`}{" "}
              {readsSafety(user) ? <Link href={`/safety/${q.id}`}>The question</Link> : null}
            </p>
          ) : null}
          <Clock duties={r.duties} who={(d) => dutyWith(r, d).who} />
        </Section>
        {owns || (!ended && can(user, "approveQuality")) ? (
          <div className="noprint" style={{ marginTop: 22 }}>
            {logged ? <OwnerForm store={store} user={user} r={r} /> : null}
            {isApprover(user, r) && !ended && !stops ? (
              <details className="panel">
                <summary>It came twice, or is no complaint: withdraw it</summary>
                <ActionForm action={withdrawComplaintAction.bind(null, r.id)} confirm={`Withdraw ${r.number}?`}>
                  <Reason hint="It keeps its number in the log, with this reason. A critical one, or one that somebody outside was told of, goes on to its end." />
                  <Send warn>Withdraw the complaint</Send>
                </ActionForm>
              </details>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  // ── CP-01, CP-02: what was said, and logging it ──

  function Log() {
    return (
      <Section title="Log It">
        <p>
          {c.receiver} passed it on, {showTime(c.passed_at)}. Received {showTime(c.received_at)}. Read it, complete what is missing, and name who follows it to its end.
        </p>
        <ActionForm action={logComplaintAction.bind(null, r.id)}>
          <ComplaintFields store={store} now={r} c={c} quality asks="owner" />
          <Send>Log the complaint</Send>
        </ActionForm>
      </Section>
    );
  }

  function Edit() {
    return (
      <Section title="Correct the Facts">
        <ActionForm action={editComplaintAction.bind(null, r.id)}>
          <ComplaintFields store={store} now={r} c={c} quality asks="facts" />
          <Reason hint="It goes into the journal with your name. Once the complaint is decided, its facts are never rewritten." />
          <Send beside={<Link href={recordHref(r, "facts")}>Leave them as they are</Link>}>Save the facts</Send>
        </ActionForm>
      </Section>
    );
  }

  function TheComplaint() {
    const issue = r.issue_id ? seenIssue(store, user, r.issue_id) : null;
    return (
      <>
        <Section title="The Complaint" tools={<RefreshButton />}>
          <Facts
            items={[
              ["Product", productOf(c)],
              ["Batch", [c.batch, c.expiry ? `expiry ${c.expiry}` : ""].filter(Boolean).join(", ")],
              ["Manufacturer", c.maker],
              ["The problem, in their words", <Lines key="d">{r.details}</Lines>],
              ["Where and when it was found", c.found],
              ["Who complains", [COMPLAINERS[c.from_kind], ...(person ? [c.from_name, c.from_contact] : [])].filter(Boolean).join(", ")],
              ["Harm, or no effect", c.safety === "none" ? "None told" : <><b>{SAFETY[c.safety]}</b>{person ? <div><Lines>{c.safety_detail}</Lines></div> : null}</>],
              ["A sample", SAMPLES[c.sample]],
              ["Received", `${CHANNELS[c.channel]}, by ${c.receiver}, ${showTime(c.received_at)}`],
              ["With Quality since", showTime(c.passed_at)],
              ["Logged", logged ? `${c.logger}, ${showTime(c.logged_at)}` : "Not yet. Quality logs it and names its owner"],
              ...(logged ? [["Owner", r.owner] as [string, ReactNode]] : []),
              ...(r.own_ref && r.own_ref !== levelOf(store, r.id)?.report ? [["Their own reference", r.own_ref] as [string, ReactNode]] : []),
              ...cameFrom(store, user, r.id),
              ...(issue ? [["From the Issue Manager", <Link key="i" href={`/navigator/issues/${issue.id}`}>{issueName(issue)}: {issue.subject}</Link>] as [string, ReactNode]] : []),
            ]}
          />
          {mayEdit ? (
            <div className="acts noprint" style={{ marginTop: 14 }}>
              <Link className="btn ghost" href={`${recordHref(r, "facts")}&edit=1`}>
                Correct the facts
              </Link>
            </div>
          ) : null}
        </Section>
        {logged ? <TeamPart store={store} r={r} parts={COMPLAINT_PARTS} work={work} about="Each person does the steps of their part, and finds them in To Do. A part with nobody is with the owner." /> : null}
      </>
    );
  }

  // ── CP-03: its class ──

  function Classification() {
    const k = r.class;
    const open = logged && !r.decision && !ended;
    const sorted = k ? null : levelOf(store, r.id);
    const form = (
      <ActionForm action={classifyComplaintAction.bind(null, r.id)} confirm={k ? "Classify it again? The earlier class stays in the record." : undefined}>
        <div className="row">
          <DefectField value={k?.defect} />
          <Pick name="class" label="Its class" value={k?.class ?? (sorted ? CLASS_OF[sorted.level].complaint : null)} options={options(CLASSES)} hint="When in doubt, the higher one." required />
        </div>
        <Long name="reason" label="Why" rows={2} max={2000} required />
        <div className="row">
          <Choose name="hold" label="Is stock held until the decision?" value={k ? (k.hold ? "yes" : "no") : undefined} options={YES_NO} required />
          <Choose name="authority" label="Is the Authority told?" value={k ? (k.authority ? "yes" : "no") : undefined} options={YES_NO} required />
        </div>
        <Long name="authorityWhy" label="Why the Authority is not told" hint="Only when the answer is no. A critical complaint, or a defect that could lead to a recall, is always told." value={k?.authority_why} rows={2} max={1000} />
        {r.step("history") || !approver ? null : <Long name="history" label="The history of the batch" hint="AEGIS wrote what it found. Read it, add what you know of its release and its stock, and it is recorded with the class." value={historyFound(store, user, r)} rows={4} max={4000} />}
        <When label="The time of the classification" />
        <Send>{k ? "Classify it again" : "Record the classification"}</Send>
      </ActionForm>
    );
    return (
      <>
        {r.classes.length ? (
          <Section title="Its Class" count={r.classes.length > 1 ? "The last one counts" : undefined} tools={<RefreshButton />}>
            <Table
              rows={[...r.classes].reverse()}
              keyOf={(x) => x.no}
              empty=""
              columns={[
                { label: "On", width: "19%", cell: (x) => clock(x.at) },
                { label: "Class", cell: (x) => <><b>{KINDS[x.kind]}, {CLASSES[x.class].toLowerCase()}</b><div>{DEFECTS[x.defect].label}</div><div className="small"><Lines>{x.reason}</Lines></div></> },
                { label: "What follows", width: "32%", cell: (x) => <>{x.hold ? "Stock is held" : "No stock is held"}<div>{x.authority ? "The Authority is told" : "The Authority is not told"}</div>{x.authority_why ? <div className="small"><Lines>{x.authority_why}</Lines></div> : null}</> },
                { label: "By", width: "20%", cell: (x) => x.by },
              ]}
            />
            {r.repeats.length ? <p className="note"><b>It came back.</b> The same defect on this product within twelve months: <Records numbers={r.repeats} kind="complaint" path={COMPLAINTS} />. A CAPA is opened, whatever is decided here.</p> : null}
          </Section>
        ) : null}
        {!logged ? <Section title="Classify It"><p className="muted">Quality logs it first.</p></Section> : null}
        {open ? (
          k ? (approver ? <details className="panel noprint" style={{ marginTop: 22 }}><summary>Classify it again</summary>{form}</details> : null) : (
            <Section title="Classify It">
              <ClassTable />
              <SortedAs db={store} recordId={r.id} />
              <div style={{ height: 14 }} />
              {approver ? form : other("classifies")}
            </Section>
          )
        ) : null}
      </>
    );
  }

  // ── CP-04: the steps ──

  /** All that is open here, or only the step that is the turn of whoever reads the page, with its form open. */
  function Steps({ only }: { only?: string[] } = {}) {
    const due = new Set(r.duties.filter((d) => !d.done).flatMap((d) => (d.key === "sample" ? ["sample_received", "sample_none"] : [d.key])));
    const open = (Object.keys(STEPS) as StepKind[]).filter((k) => stepOpen(r, k) && mayWriteStep(user, r, k));
    const offered = only ? open.filter((k) => only.includes(k)) : [...open.filter((k) => due.has(k)), ...open.filter((k) => !due.has(k))];
    const strike = (e: ComplaintEvent) => ((e.kind === "covered" ? approver : work) && !(e.kind === "report" && r.decision) && !pvStays(store, r, e) ? <StrikeForm action={strikeComplaintAction.bind(null, r.id, e.id)} /> : null);
    const forms = offered.map((k) => {
        const s = STEPS[k];
        return (
          <StepBox key={k} label={s.label} due={due.has(k)} open={!!only}>
            {k === "authority" ? <FilledNotice line={r} /> : null}
            {k === "maker_told" ? <MakerLetter line={r} /> : null}
            <ActionForm action={complaintStepAction.bind(null, r.id, k)}>
              <div className="row">
                <When label="When" />
                {s.ref ? <Short name="ref" label={s.ref} required /> : null}
                {s.until ? <Short name="until" type="date" label="The new date" required /> : null}
              </div>
              {k === "pv_answer" && r.asked ? <Choose name="answer" label="Their answer" options={(["no", "case", "serious"] as const).map((value) => ({ value, label: ANSWERS[value] }))} required /> : null}
              {s.detail ? <Long name="detail" label={s.detail} rows={3} required={s.asks} /> : null}
              {k === "replied" && !r.step("shared") ? <Long name="shared" label="Who else was told of the result" hint="The manufacturer, the distributor and the Authority, as far as they took part, and how. It is recorded with the answer. Leave it empty when they are told later." rows={2} max={4000} /> : null}
              {k === "replied" ? <ClaudeDraft action={draftReplyAction.bind(null, r.id)} label="Draft the answer with Claude" intro="Claude drafts what the answer says from the decision and the findings. The complainant's name, contact and own words are never sent." /> : null}
              <AttachFields folded="Attach a file, a link or a document" />
              <Send>Record the step</Send>
            </ActionForm>
          </StepBox>
        );
      });
    if (only) return forms.length ? <>{forms}</> : null;
    return (
      <>
        <Section title="Record a Step" tools={<RefreshButton />}>
          {offered.length ? <p>Write it the moment it is done, with the time it really happened.</p> : <p className="muted">{ended ? "It is ended, so nothing is added." : "Nothing is open here for you now."}</p>}
          {forms}
        </Section>
        {r.events.length ? (
          <Section title="Steps Written" count={r.events.filter((e) => !e.struck_at).length}>
            <Written events={r.events} label={(e) => stepLabel(e.kind)} until="New date:" strike={strike} />
          </Section>
        ) : null}
      </>
    );
  }

  // ── CP-05: the investigation ──

  function Investigation() {
    const done = r.step("report");
    const missing = findingsMissing(c);
    const writes = !!r.class && !done && !ended && mayInvestigate(user, r);
    const earlier = writes ? earlierFound(store, user, r) : "";
    const answers = FINDING_KEYS.map((k) => [FINDINGS[k], c.findings[k] ? <Lines key={k}>{c.findings[k]}</Lines> : ""] as [string, ReactNode]);
    return (
      <>
        <Section title="The Investigation" count={done ? `Finished ${clock(done.at)}` : `${FINDING_KEYS.length - missing.length} of ${FINDING_KEYS.length} written`} tools={<RefreshButton />}>
          {r.class ? (
            <p>
              {r.class.kind === "distribution" ? "The store looks into it with the distributor: storage, transport and delivery." : r.class.kind === "falsified" ? "The manufacturer compares it with a genuine pack, and the distributor traces where it came from. The stock stays apart." : "The manufacturer looks into it with Sato: the sample against the retained one, the batch record and its tests."}{" "}
              <Link href={`${COMPLAINTS}?${new URLSearchParams({ view: "all", q: c.product })}`}>Other complaints about {c.product}</Link>
            </p>
          ) : <p className="muted">It is classified first.</p>}
          {writes ? (
            <ActionForm key={JSON.stringify(c.findings)} action={findingsAction.bind(null, r.id)}>
              {FINDING_KEYS.map((k) => (
                <Long key={k} name={`finding_${k}`} label={FINDINGS[k]} hint={k === "earlier" && !c.findings[k] && earlier ? "AEGIS wrote what it found. Read it, and add what you know." : undefined} value={c.findings[k] || (k === "earlier" ? earlier : "")} rows={2} />
              ))}
              <div className="if-finished">
                <Tick name="finished">It is finished: send it to a Quality Approver. What it says is locked after it.</Tick>
                <div className="then">
                  <When label="The time it was finished" hint="In Cairo time. The days to decide count from it." />
                  <AttachFields folded="Attach the report of the manufacturer or the distributor" />
                </div>
              </div>
              <Send><span className="to-save">Save it</span><span className="to-send">Send it to a Quality Approver</span></Send>
            </ActionForm>
          ) : r.class ? <Facts items={answers} /> : null}
        </Section>
        {work ? <SimilarRecords recordId={r.id} /> : null}
      </>
    );
  }

  // ── CP-06, CP-07, CP-08: the decision and the end ──

  function Decision() {
    const d = r.decision;
    const waits = !r.step("report");
    const again = !!d && !r.step("replied");
    const form = (
      <ActionForm action={decideComplaintAction.bind(null, r.id)} confirm={`Record the decision on ${r.number}? It is never rewritten.`}>
        <Choose name="justified" label="Is the complaint justified?" value={d ? (d.justified ? "yes" : "no") : undefined} options={YES_NO} required />
        <Long name="reason" label="Why" rows={3} required />
        <div className="row">
          {r.held ? <Pick name="stock" label="The held stock" value={d?.stock ?? null} options={options(STOCK).filter((o) => o.value !== "none")} required /> : <input type="hidden" name="stock" value="none" />}
          <Pick name="recall" label="A recall" value={d?.recall ?? null} options={options(RECALLING)} required />
        </div>
        <div className="row">
          <Short name="ceo" label="Decided with, as Chief Executive Officer" hint="Only when a recall is considered or decided." value={d?.ceo} max={100} />
          <When label="The time of the decision" hint="In Cairo time. The days to answer count from it." />
        </div>
        {r.capas.length || r.step("covered") ? null : <CapaChoice store={store} user={user} r={r} />}
        <SignField late={lateSop} />
        <Send>{d ? "Decide it again" : "Record the decision"}</Send>
      </ActionForm>
    );
    return (
      <>
        {r.decisions.length ? (
          <Section title="The Decision" count={r.decisions.length > 1 ? "The last one counts" : undefined} tools={<RefreshButton />}>
            <Table
              rows={[...r.decisions].reverse()}
              keyOf={(x) => x.no}
              empty=""
              columns={[
                { label: "On", width: "19%", cell: (x) => clock(x.at) },
                { label: "Decided", cell: (x) => <><b>{x.justified ? "Justified" : "Not justified"}</b><div className="small"><Lines>{x.reason}</Lines></div></> },
                { label: "Stock and recall", width: "30%", cell: (x) => <>{x.stock === "none" ? STOCK.none : `The held stock: ${STOCK[x.stock].charAt(0).toLowerCase()}${STOCK[x.stock].slice(1)}`}<div>{x.recall === "not_needed" ? "No recall is needed" : x.recall === "recall" ? "It is recalled" : "A recall was considered, and is not needed"}</div></> },
                { label: "By", width: "20%", cell: (x) => <>{x.by}{x.ceo ? <div>with {x.ceo}</div> : null}</> },
              ]}
            />
          </Section>
        ) : null}
        {ended ? null : waits ? (
          <Section title="The Decision"><p className="muted">It is decided when its investigation is finished.</p></Section>
        ) : d ? (again && approver ? <details className="panel noprint" style={{ marginTop: 22 }}><summary>Decide it again</summary>{form}</details> : null) : (
          <Section title="Decide It">
            {approver ? (
              <>
                <Facts items={[...FINDING_KEYS.map((k) => [FINDINGS[k], <Lines key={k}>{c.findings[k]}</Lines>] as [string, ReactNode])]} />
                {form}
              </>
            ) : other("decides")}
          </Section>
        )}
        {d || ended ? <Closure /> : null}
      </>
    );
  }

  function Closure() {
    const missing = closeMissing(r);
    const kept = keptUntil(r);
    const owes = (key: string) => r.duties.some((x) => x.key === key && !x.done);
    const covered = r.step("covered");
    const followed: [string, ReactNode][] = [
      ["Its CAPA", r.capas.length ? <Records key="c" numbers={r.capas} kind="capa" path={CAPA} /> : covered ? <><Records numbers={[covered.ref]} kind="capa" path={CAPA} />, which covers it: {covered.detail}</> : r.capaFor ? "Not yet" : "None is needed"],
      ...(r.recalls.length || r.decision?.recall === "recall" ? [["Its recall", r.recalls.length ? <Records key="r" numbers={r.recalls} kind="recall" path={RECALLS} /> : "Not yet"] as [string, ReactNode]] : []),
    ];
    if (ended) {
      return (
        <Section title="Closure">
          <Facts
            items={[
              ["Ended by", `${r.closer}, ${showTime(r.closed_at)}`],
              ["Conclusion", <Lines key="c">{r.conclusion}</Lines>],
              ...(r.state === "closed" ? followed : []),
              ...(kept ? [["Its papers are kept until", showDate(kept)] as [string, ReactNode]] : []),
            ]}
          />
        </Section>
      );
    }
    return (
      <Section title="Closure">
        <Missing title={`Before it is closed, ${countOf(missing.length, "thing")} to finish`} items={missing} />
        <Facts items={followed} />
        {isQuality(user) && (owes("capa") || owes("recall")) ? (
          <div className="acts noprint" style={{ margin: "14px 0" }}>
            {owes("recall") ? <Link className="btn" href={`${RECALLS}/new?complaint=${r.id}`}>Open its recall</Link> : null}
            {owes("capa") ? <Link className="btn ghost" href={`${CAPA}/new?complaint=${r.id}`}>Open a CAPA from it</Link> : null}
          </div>
        ) : null}
        {owes("capa") && approver ? (
          <details className="panel noprint">
            <summary>An open CAPA covers it already</summary>
            <ActionForm action={coverAction.bind(null, r.id)}>
              <Short name="capa" label="Its number" hint="Such as CAPA-2026-001." max={20} required />
              <Long name="reason" label="Why it covers this complaint" rows={2} max={2000} required />
              <Send>Record it</Send>
            </ActionForm>
          </details>
        ) : null}
        {missing.length ? null : approver ? (
          <div style={{ marginTop: 14 }}>
            <ActionForm action={closeComplaintAction.bind(null, r.id)} confirm={`Close ${r.number}?`}>
              <Long name="conclusion" label="Conclusion" hint="After this, nothing in it can be changed." rows={3} required />
              <ClaudeDraft action={draftConclusionAction.bind(null, "complaint", r.id)} label="Draft the conclusion with Claude" intro="Claude drafts the conclusion from what this record says, with no one's name in what is sent, and lists what it does not show. You read it against the record, correct it, and sign." />
              <SignField late={lateSop} />
              <Send>Close the complaint</Send>
            </ActionForm>
          </div>
        ) : other("reads it and closes")}
      </Section>
    );
  }

  /** Other records by their numbers: each opens for a person who may see it. */
  function Records({ numbers, kind, path }: { numbers: string[]; kind: "capa" | "recall" | "complaint"; path: string }) {
    return numbers.map((n, i) => {
      const q = recordByNumber(store, n);
      return (
        <span key={n}>
          {i ? ", " : ""}
          {q && seenRecord(store, user, kind, q.id) ? <Link href={`${path}/${n}`}>{n}</Link> : n}
        </span>
      );
    });
  }
}
