import Link from "next/link";
import { notFound } from "next/navigation";
import { COMPLAINERS, complaintOf, SAFETY } from "@/lib/complaint";
import { getRecord } from "@/lib/quality-record";
import { HARM_SAID, harmSaid, notesOf, reportById } from "@/lib/report";
import { answersOf, answerSaid, isSerious, OPEN_HOURS, pvPeople, questionById, readsSafety, stepsOf, toCall, waits, waitsSince, wantsNumber, whoHasIt } from "@/lib/safety";
import { showDate, showTime } from "@/lib/time";
import { lateTraining } from "@/lib/training-block";
import { can, isPv } from "@/lib/users";
import { currentUser, db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Opens } from "@/ui/opens";
import { Lines, Long, Send, Short } from "@/ui/quality-forms";
import { ReportPhoto, Said } from "@/ui/report-parts";
import { SignField } from "@/ui/sign-field";
import { PageHead, Section, Table } from "@/ui/ui";
import { answerSafetyAction, callPvAction, caseNumberAction, openSafetyAction, tellCeoAction } from "../actions";

const one = async (params: Promise<{ id: string }>) => {
  const id = Number((await params).id);
  return Number.isInteger(id) && id > 0 ? questionById(db(), id) : null;
};
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  // Its number is said to whoever may read it, and to nobody else.
  const user = await currentUser();
  return { title: user && readsSafety(user) ? `Safety question ${(await one(params))?.ref ?? ""}` : "Safety question" };
}

function Picks({ name, list }: { name: string; list: [value: string, label: string, means: string][] }) {
  return (
    <div className="pick" role="radiogroup">
      {list.map(([value, label, means]) => (
        <label key={value}>
          <input type="radio" name={name} value={value} />
          {label}
          <small>{means}</small>
        </label>
      ))}
    </div>
  );
}
const missing = (says: string) => <span className="late">{says}</span>;

/** RP-05, RP-06: one question with everything that was said, and its one answer. Quality and the Inspector read it here. */
export default async function SafetyQuestion({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const q = await one(params);
  if (!q || !readsSafety(user)) notFound();
  const store = db();
  const p = q.report_id ? reportById(store, q.report_id)! : null;
  const r = q.complaint_id ? getRecord(store, q.complaint_id) : null;
  const c = r && complaintOf(store, r.id);
  const notes = p ? notesOf(store, p.id) : [];
  const answers = answersOf(store, q.id);
  const steps = stepsOf(store, q.id);
  const people = pvPeople(store);
  const waiting = waits(q);
  const has = whoHasIt(q, people).map((u) => u.name);
  const mine = isPv(user);
  const again = answers.length > 0;
  const photos = [p?.photo_sha256, ...notes.map((n) => n.photo_sha256)].filter((s): s is string => !!s);

  // The four things a safety case needs, from what was said: what is missing is asked on the phone.
  const patient = p ? p.who : c?.safety_detail;
  const phone = p ? p.phone : c?.from_contact;
  const product = p?.product || c?.product;
  const batch = p?.batch || c?.batch;

  const form = (
    <ActionForm action={answerSafetyAction.bind(null, q.id)} className="f wide">
      <input type="hidden" name="seen" value={notes.length} />
      <Picks name="answer" list={[["yes", "Yes, it is", "You work the case in your safety database, as today"], ["no", "No, it is not", "Your reason stays with the report"]]} />
      <div className="if-case">
        <Picks name="serious" list={[["yes", "Serious", "The Chief Executive Officer is told the same day"], ["no", "Not serious", "Quality goes on with it as usual"]]} />
        {q.case_no ? null : <Short name="caseNo" label="Its number in the safety database" hint="You can write it later." max={60} />}
      </div>
      {again ? (
        <Long name="changed" label="Why it is answered again" hint="The earlier answer stays, with this under it." rows={2} max={2000} required />
      ) : (
        <div className="if-not-case">
          <Long name="whyNot" label="Why not, in one line" rows={2} max={2000} />
        </div>
      )}
      <SignField late={lateTraining(store, user.id, "safety")} />
      <Send>Sign the answer</Send>
      <p className="aft">Quality reads it at once. Only Pharmacovigilance can answer this one.</p>
    </ActionForm>
  );

  return (
    <div className="split">
      <div>
        {mine && waiting && !q.opened_at ? <Opens tell={openSafetyAction.bind(null, q.id)} /> : null}
        <PageHead
          eyebrow={
            <>
              <Link href="/safety">Pharmacovigilance</Link> · {q.ref}
            </>
          }
          title={
            <>
              Is this <em>a safety case?</em>
            </>
          }
        />
        {p ? (
          <>
            <Said by={`${p.by}, ${p.job}. ${showTime(p.sent_at)}. It happened on ${showDate(p.happened_on)}${p.place ? `, ${p.place}` : ""}`}>{p.words}</Said>
            {notes.map((n) => (
              <div key={n.id}>
                <Said by={`Added by ${n.by}, ${showTime(n.at)}`}>{n.words}</Said>
                {n.harm ? <p className="late small">{HARM_SAID.yes.en}</p> : null}
              </div>
            ))}
            <p className={p.harmed === "no" ? "small muted" : "small late"} style={{ marginTop: 12 }}>
              {harmSaid(p).en}.{p.harm_word ? ` They wrote “${p.harm_word}”, were asked, and said no.` : ""}
            </p>
          </>
        ) : (
          <>
            <Said by={`${c!.receiver}, ${showTime(c!.received_at)}. Written on ${r!.number}`}>{r!.details}</Said>
            <p className="small late" style={{ marginTop: 12 }}>
              {SAFETY[c!.safety]}. {COMPLAINERS[c!.from_kind]}.
            </p>
          </>
        )}
        {photos.map((sha, n) => (
          <ReportPhoto key={sha} sha={sha} alt={`Photo ${n + 1} of ${photos.length} that was sent`} />
        ))}

        {mine && waiting ? (
          <section className="turn">
            <h2>{again ? "It tells more of harm since your answer" : "Your answer"}</h2>
            {form}
          </section>
        ) : null}
        {!mine && waiting ? (
          <section className="turn">
            <h2>{has.length ? `With ${has.join(" and ")}` : "Nobody has it"}</h2>
            <p>{q.opened_at ? `${q.opener} opened it, ${showTime(q.opened_at)}. Not answered yet. You do not need to wait: go on with the report.` : q.called_at ? `${q.called} was called, ${showTime(q.called_at)}. Not opened yet.` : "Not opened yet. You do not need to wait: go on with the report."}</p>
            {can(user, "manageIssues") && toCall(q, people) ? (
              <ActionForm action={callPvAction.bind(null, q.id)}>
                <p className="late">{has.length ? `${q.unheard_at === q.asked_at ? "Nobody opened it" : "It tells more of harm, and nobody opened that"} for ${OPEN_HOURS} hours. Call them now.` : "Nobody of Pharmacovigilance can sign in, so nobody was asked. Call them now."}</p>
                <Short name="who" label="Whom you spoke to" max={120} required />
                <Send>I called them</Send>
              </ActionForm>
            ) : null}
          </section>
        ) : null}
        {!waiting && (q.answer_id || q.by_hand) ? (
          <section className="turn">
            <h2>{q.by_hand ? q.by_hand_said || "Answered outside AEGIS" : answerSaid(q)}</h2>
            {q.by_hand ? (
              <p>
                They said it outside AEGIS, and Quality wrote it on <Link href={`/navigator/complaints/${q.complaint}`}>{q.complaint}</Link>, {showTime(q.by_hand)}. {q.by_hand_detail}
              </p>
            ) : (
              <p>
                {q.answerer}, {showTime(q.answered_at!)}.{q.case_no ? ` Its number is ${q.case_no}.` : ""}
              </p>
            )}
            {mine && wantsNumber(q) ? (
              <ActionForm action={caseNumberAction.bind(null, q.id)}>
                <Short name="caseNo" label="Its number in the safety database" max={60} required />
                <Send>Save the number</Send>
              </ActionForm>
            ) : null}
            {isSerious(q) ? (
              q.ceo_at ? (
                <p>The Chief Executive Officer was told, {showTime(q.ceo_at)}, by {q.ceo_teller}.</p>
              ) : can(user, "approveQuality") ? (
                <ActionForm action={tellCeoAction.bind(null, q.id)}>
                  <p className="late">Tell the Chief Executive Officer today, then say so here.</p>
                  <Send>The CEO was told</Send>
                </ActionForm>
              ) : (
                <p className="late">The Chief Executive Officer is not told yet.</p>
              )
            ) : null}
          </section>
        ) : null}

        {answers.length ? (
          <Section title="Every answer">
            <Table
              rows={answers}
              keyOf={(a) => a.id}
              empty=""
              columns={[
                { label: "On", width: "24%", cell: (a) => showTime(a.at).replace(/ Cairo time$/, "") },
                { label: "Answer", width: "26%", cell: (a) => <><b>{answerSaid(a)}</b>{a.case_no ? <div>{a.case_no}</div> : null}</> },
                { label: "Why", cell: (a) => (a.reason ? <Lines>{a.reason}</Lines> : "") },
                { label: "Signed by", width: "20%", cell: (a) => a.by },
              ]}
            />
            {mine && !waiting ? (
              <details className="panel noprint">
                <summary>Answer it again</summary>
                {form}
              </details>
            ) : null}
          </Section>
        ) : null}
      </div>
      <aside className="aside">
        <Section title="The four things a case needs">
          <ul className="lines">
            <li>
              A patient<span className="t">{patient ? <bdi>{patient}</bdi> : missing("Not written. Ask when you call")}</span>
            </li>
            <li>
              Someone who tells it
              <span className="t">
                {p ? p.by : c!.from_name || COMPLAINERS[c!.from_kind]}, {phone ? <bdi>{phone}</bdi> : missing("no number to call yet")}
              </span>
            </li>
            <li>
              A product
              <span className="t">
                {product ? (
                  <>
                    <bdi>{product}</bdi>, batch {batch ? <bdi>{batch}</bdi> : "not known"}
                  </>
                ) : (
                  missing("None named")
                )}
              </span>
            </li>
            <li>
              An effect<span className="t">In the words of the report</span>
            </li>
          </ul>
        </Section>
        <Section title="The clock">
          <p className="small">It started {showTime(waitsSince(q))}, when it was sent. Not when it was opened.</p>
          {steps.length ? (
            <ul className="lines">
              {steps.map((s) => (
                <li key={s.id}>
                  {s.kind === "opened" ? `${s.by} opened it` : `${s.who} was called`}
                  <span className="t">{showTime(s.at)}{s.kind === "called" ? `, by ${s.by}` : ""}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="small">
            {p ? <Link href={`/report/${p.number}`}>{p.number}</Link> : null}
            {p && r ? ", " : null}
            {r ? <Link href={`/navigator/complaints/${r.number}`}>{r.number}</Link> : null}
          </p>
        </Section>
      </aside>
    </div>
  );
}
