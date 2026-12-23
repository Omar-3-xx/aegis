import { capaTitle, mayEnd, papersFor, recipientsOf, reportFacts } from "@/lib/audit-path";
import { capaReady, GIVEN, GRADES, isInspection, noticeDue, PART_OF, shortName, type AuditLine, type Finding, type Given } from "@/lib/audit-record";
import { INDEPENDENT } from "@/lib/audit-work";
import type { Db } from "@/lib/store/db";
import { cairoDay, showDate } from "@/lib/time";
import type { lateTraining } from "@/lib/training-block";
import type { User } from "@/lib/users";
import { acceptAnswerAction, answerPlanAction, byHandAction, dayAction, endAuditAction, noticeAction, returnAnswerAction, sendReportAction } from "../../app/(app)/navigator/audits/path-actions";
import { FindingFields } from "./audit-parts";
import { ActionForm, Repeat } from "./client";
import { AttachFields, Pick, Reason } from "./issue-forms";
import { Lines, Long, people, Send, Short, Tick } from "./quality-forms";
import { SignField } from "./sign-field";
import { Alike } from "./small-path-parts";
import { clock, When } from "./step-parts";
import { Facts, Table } from "./ui";

/** The forms of the short path of an audit (AU-14, AU-15). Server components: only the boxes that are repeated reach the browser as a script. */
type Late = ReturnType<typeof lateTraining>;

/** AU-14: the notice as its reader will have it. One send, and the word of the auditor that they are independent goes with it. */
export function NoticeForm({ store, user, r }: { store: Db; user: User; r: AuditLine }) {
  const { audit: a } = r;
  const to = recipientsOf(store, r);
  const head = to.find((x) => x.part === "head");
  const pv = to.filter((x) => x.part === "qppv");
  const outside = a.area_kind === "third" || !head;
  const last = noticeDue(r);
  const word = r.team.some((t) => t.user_id === user.id && !t.confirmed_at);
  const days = a.starts_on ? (a.ends_on && a.ends_on !== a.starts_on ? `${showDate(a.starts_on)} to ${showDate(a.ends_on)}` : showDate(a.starts_on)) : "";
  return (
    <ActionForm action={noticeAction.bind(null, r.id)}>
      <Facts
        items={[
          ["To", `${a.auditee ?? ""}${a.contact ? `. Told as well: ${a.contact}` : ""}`],
          ["Audited", a.area],
          ["On", `${days}${last ? `. The last day to send this is ${showDate(last)}, ten working days before` : ""}`],
          ["Scope and objectives", <Lines key="o">{a.objectives}</Lines>],
          ["Measured against", <Lines key="m">{a.criteria}</Lines>],
          ["Audited by", r.team.map((t) => (t.firm ? `${t.name}, ${t.firm}` : t.name)).join("; ")],
        ]}
      />
      <Long name="papers" label="The records asked for" hint="AEGIS listed what it knows of this area. Take out what you do not need, and add what is missing." value={papersFor(store, r)} rows={7} max={3000} required />
      {outside ? <Short name="how" label="How it was sent to them" hint="They have no account in AEGIS, or work outside the company. Such as: by e-mail today, to their quality manager." max={500} required /> : null}
      {word ? <Tick name="independent">{INDEPENDENT}</Tick> : null}
      <Send>Send the notice</Send>
      <p className="small muted">
        {head ? `${head.user.name} finds it in To Do.` : ""} {a.pv ? (pv.length ? `${pv.map((x) => x.user.name).join(" and ")} is told too, for pharmacovigilance.` : "Nobody holds the role of QPPV in AEGIS, so tell them yourself and write it as a step.") : ""}
      </p>
    </ActionForm>
  );
}

const MOST_FOUND = 12;
/** AU-14: what was found in a day, on one page. */
export function DayForm({ r }: { r: AuditLine }) {
  const inspection = isInspection(r);
  const begins = !r.step("opening");
  return (
    <ActionForm key={r.events.length + r.findings.length} action={dayAction.bind(null, r.id)}>
      {begins ? (
        <div className="row">
          <When name="began" label={inspection ? "When it began" : "The opening meeting"} />
          <Short name="present" label="Who was there" max={500} />
        </div>
      ) : null}
      <Repeat
        add="Add another finding"
        less="Take the last one away"
        blocks={Array.from({ length: MOST_FOUND }, (_, n) => (
          <fieldset key={n} className="plain again">
            <legend>Finding {r.findings.length + n + 1}</legend>
            <FindingFields inspection={inspection} n={n} />
          </fieldset>
        ))}
      />
      <div className="if-ended">
        <Tick name="ended">{inspection ? "The inspection ended today" : "The closing meeting was held today"}</Tick>
        <div className="row then">
          <When name="endedAt" label="When it ended" />
          <Short name="said" label="Who was there, and what was said" max={1000} />
        </div>
      </div>
      <Send>Write the day</Send>
      <p className="small muted">Leave the finding empty when nothing was found. The people who are audited read the findings after the closing meeting. Of a critical one, the QA Manager and the Chief Executive Officer are told the same day.</p>
    </ActionForm>
  );
}

/** AU-14: AEGIS put the report together. The auditor writes the conclusion, and sends it. */
export function ReportForm({ r }: { r: AuditLine }) {
  const { audit: a } = r;
  const inspection = isInspection(r);
  return (
    <>
      <Facts items={reportFacts(r).map(([label, words]) => [label, <Lines key={label}>{words}</Lines>])} />
      <ActionForm key={JSON.stringify([a.sampled, a.outcome])} action={sendReportAction.bind(null, r.id)} confirm={`Send the report of ${r.number}? What it says, and its findings, are locked after it.`}>
        <Long name="sampled" label={inspection ? "What the inspectors looked at" : "What was sampled"} hint={a.sampled ? "How many, which ones, and the people who were spoken to." : "This is what was planned. Write what was really looked at, and who was spoken to."} value={a.sampled || a.sampling} rows={3} max={10000} required />
        <Long name="outcome" label="Conclusion" hint={inspection ? "How it ended, in the words of the closing meeting." : "Whether the work does what its procedures say, what is good and what is not."} value={a.outcome} rows={4} max={10000} required />
        {inspection ? (
          <div className="row">
            <When label="The Authority's report came" />
            <Short name="ref" label="Its reference" required />
            <Short name="until" type="date" label="The answer is due" hint="The day the Authority asks for it." required />
          </div>
        ) : null}
        <AttachFields folded={inspection ? "Attach the Authority's report" : "Attach a file, a link or a document"} />
        <Send>{inspection ? "Send it to be confirmed" : "Send it to a Quality Approver"}</Send>
      </ActionForm>
    </>
  );
}

/** AU-14: who the report goes to at its approval, before it is signed. */
export function GoesTo({ store, r }: { store: Db; r: AuditLine }) {
  const to = recipientsOf(store, r);
  const missing = [to.some((x) => x.part === "head") ? "" : "the head of what was audited", to.some((x) => x.part === "ceo") ? "" : "the Chief Executive Officer", !r.audit.pv || to.some((x) => x.part === "qppv") ? "" : "the QPPV"].filter(Boolean);
  return (
    <p className="small">
      {to.length && !missing.includes("the head of what was audited") ? <>Your approval sends it: AEGIS gives it to {to.map((x) => `${x.user.name} (${PART_OF[x.part].toLowerCase().replace("qppv", "QPPV").replace("chief executive officer", "Chief Executive Officer")})`).join(", ")}. </> : null}
      {missing.length ? `AEGIS has no account for ${missing.join(", nor for ")}, so the report is given to them by hand, and that is written here.` : null}
    </p>
  );
}

const MOST_OFFERED = 6;
/** AU-15: the answer of the head of the area: why it happened, what else it may touch, and what is done, by whom and by when. */
export function AnswerForm({ store, user, r, f }: { store: Db; user: User; r: AuditLine; f: Finding }) {
  const advice = f.grade === "recommendation";
  const plan = !advice && !capaReady(f);
  const { audit: a } = r;
  return (
    <>
      {f.sentBack ? <p className="note"><b>{f.sentBack.by} sent it back, {clock(f.sentBack.at)}:</b> <Lines>{f.sentBack.reason}</Lines></p> : null}
      <ActionForm key={JSON.stringify([f.cause, f.impact, f.offers.length])} action={answerPlanAction.bind(null, r.id, f.id)}>
        <Long name="cause" label={advice ? "What is done about it, or why nothing is" : "Why it happened: the root cause"} value={f.cause} rows={3} required />
        {advice ? null : <Long name="impact" label="What else it may affect" hint="Other records, products, sites or people. Write none, when it was looked into and there is none." value={f.impact} rows={2} required />}
        {plan ? (
          <Repeat
            first={f.offers.length}
            add="Add another action"
            less="Take the last one away"
            blocks={Array.from({ length: Math.max(MOST_OFFERED, f.offers.length) }, (_, n) => {
              const now = f.offers[n];
              return (
                <fieldset key={n} className="plain again">
                  <legend>Action {n + 1}</legend>
                  <Long name={`do_${n}`} label="What is done, so that it does not happen again" value={now?.text} rows={2} max={1000} required={n === 0} />
                  <div className="row">
                    <Pick name={`who_${n}`} label="Who does it" value={now?.owner_id ?? null} options={people(store)} required={n === 0} />
                    <Short name={`by_${n}`} type="date" label="By when" value={now?.due_on} required={n === 0} />
                  </div>
                  <Short name={`proof_${n}`} label="What will show that it was done" hint="Such as: the new issue of the procedure, or the signed training records." value={now?.proof} max={500} required={n === 0} />
                </fieldset>
              );
            })}
          />
        ) : null}
        {f.answered_at ? <Reason hint="The earlier answer stays in the journal." /> : a.auditee_id === user.id ? null : <When label="When it was answered" hint={`In Cairo time. You write it for ${a.auditee ?? "the head of the area"}, from the answer that came on paper.`} />}
        <Send>{f.answered_at ? "Save the new answer" : "Send the answer"}</Send>
      </ActionForm>
    </>
  );
}

/** What the head of the area offers to do, as a table. */
export const Offered = ({ f }: { f: Finding }) => (f.offers.length ? (
  <Table
    rows={f.offers}
    keyOf={(o) => o.id}
    empty=""
    columns={[
      { label: "What is done", cell: (o) => <><Lines>{o.text}</Lines><div className="small muted">Shown by: {o.proof}</div></> },
      { label: "Who", width: "26%", cell: (o) => o.owner },
      { label: "By", width: "8.5rem", cell: (o) => showDate(o.due_on) },
    ]}
  />
) : null);

/** AU-15: the auditor reads the answer. Accepted, it is the plan of a CAPA; otherwise it goes back with why. */
export function Judge({ store, user, r, f }: { store: Db; user: User; r: AuditLine; f: Finding }) {
  const name = shortName(f);
  return (
    <div className="noprint" style={{ marginTop: 14 }}>
      <ActionForm action={acceptAnswerAction.bind(null, r.id, f.id)} confirm={`Accept the answer to ${name}? A ${GRADES[f.grade].toLowerCase()} CAPA opens with its cause and its actions.`}>
        <p>Does this answer the finding? When you accept it, AEGIS opens the CAPA with this cause and these actions. Nobody writes them again.</p>
        <Alike store={store} user={user} of={{ title: capaTitle(r, f), touches: "" }} from="Read them before you accept it." />
        <Send>Accept the answer to {name}</Send>
      </ActionForm>
      <details className="panel">
        <summary>It is not enough: send it back</summary>
        <ActionForm action={returnAnswerAction.bind(null, r.id, f.id)}>
          <Long name="reason" label="What is missing in it" rows={2} max={2000} required />
          <Send warn>Send it back</Send>
        </ActionForm>
      </details>
    </div>
  );
}

/** AU-14: nobody holds the office in AEGIS, so the report is given on paper or by e-mail, and how is written here. */
export const ByHand = ({ r }: { r: AuditLine }) => (
  <ActionForm action={byHandAction.bind(null, r.id)}>
    <div className="row">
      <When label="When it was given to the Chief Executive Officer" />
      <Short name="how" label="How it was given" hint="Such as: printed, and handed over in person." max={500} required />
    </div>
    <Send>Write it</Send>
  </ActionForm>
);

/** AU-14: who was given the papers of the audit, and when they opened them. */
export const GivenTable = ({ rows }: { rows: Given[] }) => (
  <Table
    rows={rows}
    keyOf={(g) => g.id}
    empty=""
    columns={[
      { label: "What", width: "9.5rem", cell: (g) => <b>{GIVEN[g.what]}</b> },
      { label: "To", cell: (g) => <>{g.name}<div className="small muted">{PART_OF[g.part]}</div></> },
      { label: "Given", width: "22%", cell: (g) => clock(g.at) },
      { label: "Opened", width: "22%", cell: (g) => (g.user_id === null ? <>By hand: {g.note}</> : g.opened_at ? clock(g.opened_at) : <b className="late">Not yet</b>) },
    ]}
  />
);

/** AU-09: only the evidence is left. A Quality Approver who had no part reads it and closes, with one signature. */
export function EndForm({ store, user, r, late }: { store: Db; user: User; r: AuditLine; late: Late }) {
  if (!mayEnd(store, user, r)) return null;
  const left = r.standing.filter((f) => !f.closed_at);
  return (
    <ActionForm action={endAuditAction.bind(null, r.id)} confirm={`Close ${r.number}? Nothing in it can be changed after it.`}>
      <p>Every CAPA is closed. What is left is to read the evidence of {left.length === 1 ? "one finding" : `${left.length} findings`}: the lead auditor may do it under Findings, or you do it here and close the audit at once.</p>
      {left.map((f) => (
        <Long
          key={f.id} name={`note_${f.id}`} rows={2} required
          label={`${shortName(f)}, ${GRADES[f.grade].toLowerCase()}: the evidence you checked, and what it shows`}
          hint={`${f.text.split("\n")[0].slice(0, 160)}${f.capas.length ? `. ${f.capas.map((c) => c.number).join(", ")}, closed` : ""}. Answered on ${showDate(cairoDay(f.answered_at!))}`}
        />
      ))}
      <Long name="conclusion" label="Conclusion" rows={3} required />
      <SignField late={late} />
      <Send>Close the audit</Send>
    </ActionForm>
  );
}
