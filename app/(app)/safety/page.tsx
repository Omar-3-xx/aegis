import Link from "next/link";
import { notFound } from "next/navigation";
import { reportById, titleOf } from "@/lib/report";
import { allQuestions, answerSaid, pvPeople, pvSignsIn, readsSafety, waits, waitsSince, whoHasIt, type Question } from "@/lib/safety";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { PageHead, Section, Table } from "@/ui/ui";

export const metadata = { title: "Safety questions" };

/** RP-06: every question that was put to Pharmacovigilance: what was asked, who has it, and what was answered. */
export default async function Safety() {
  const user = await requireUser();
  if (!readsSafety(user)) notFound();
  const store = db();
  const people = pvPeople(store);
  const all = allQuestions(store);
  const waiting = all.filter(waits).reverse();
  const about = (q: Question) => (q.report_id ? titleOf(reportById(store, q.report_id)!) : q.complaint_title);
  const what = {
    label: "What was reported",
    cell: (q: Question) => (
      <>
        <Link href={`/safety/${q.id}`}>
          <b>
            <bdi>{about(q)}</bdi>
          </b>
        </Link>
        <div className="small muted">{q.complaint && q.complaint !== q.ref ? `Followed as ${q.complaint}` : ""}</div>
      </>
    ),
  };
  const number = { label: "No.", width: "9rem", cell: (q: Question) => <Link className="id" href={`/safety/${q.id}`}>{q.ref}</Link> };
  return (
    <>
      <PageHead
        eyebrow="Pharmacovigilance"
        title={
          <>
            Is this <em>a safety case?</em>
          </>
        }
        lead="Asked in the moment somebody may have been hurt. Only the QPPV and the deputy answer, and nobody waits for the answer to go on."
      />
      {!pvSignsIn(people) ? (
        <p className="note">
          <b>Nobody of Pharmacovigilance can sign in.</b> {can(user, "manageUsers") ? <Link href="/people">Give the QPPV and the deputy their roles</Link> : "A System Administrator gives the QPPV and the deputy their roles."}
        </p>
      ) : null}
      <Section title="Not answered yet" count={waiting.length}>
        <Table
          rows={waiting}
          keyOf={(q) => q.id}
          empty="No question waits for an answer."
          columns={[
            number, what,
            { label: "Asked", width: "17%", cell: (q) => showTime(waitsSince(q)).replace(/ Cairo time$/, "") },
            { label: "With", width: "26%", cell: (q) => <><b>{whoHasIt(q, people).map((u) => u.name).join(", ") || "Nobody"}</b><div className={q.opened_at ? "small muted" : "small late"}>{q.opened_at ? `${q.opener} opened it` : q.called_at ? `${q.called} was called` : "Not opened yet"}</div></> },
          ]}
        />
      </Section>
      <Section title="Answered" count={all.length - waiting.length}>
        <Table
          rows={all.filter((q) => !waits(q))}
          keyOf={(q) => q.id}
          empty="No question was answered yet."
          columns={[
            number, what,
            { label: "Answered", width: "17%", cell: (q) => showDate(cairoDay(q.by_hand ?? q.answered_at!)) },
            { label: "Answer", width: "26%", cell: (q) => (q.answer_id && !q.by_hand ? <><b className={q.serious ? "late" : undefined}>{answerSaid(q)}</b><div className="small muted">{q.answerer}{q.safety_case ? `. ${q.case_no || "No number yet"}` : ""}</div></> : <>Written on <Link href={`/navigator/complaints/${q.complaint}`}>{q.complaint}</Link></>) },
          ]}
        />
      </Section>
    </>
  );
}
