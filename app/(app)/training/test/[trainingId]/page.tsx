import Link from "next/link";
import { notFound } from "next/navigation";
import { num } from "@/lib/settings";
import { showTime } from "@/lib/time";
import { getTraining } from "@/lib/training";
import { attemptsOf, certificateOf, markedPaper, paperOf, placesToRead, turnOf } from "@/lib/training-attempts";
import { needFor } from "@/lib/training-tests";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead, Section, Tag } from "@/ui/ui";
import { MarkedPaper, SignForm } from "../../parts";
import { markTestAction, startTestAction } from "../../tests/actions";

export const metadata = { title: "Training test" };

/** TR-16: one person takes the test of their own training. The right answers never reach this page before a pass. */
export default async function TakeTest({ params }: { params: Promise<{ trainingId: string }> }) {
  const user = await requireUser();
  const store = db();
  const row = getTraining(store, Number((await params).trainingId));
  if (!row || row.user_id !== user.id) notFound();
  const need = needFor(store, row);
  const { turn, last } = turnOf(store, row);
  const done = attemptsOf(store, row.id).find((a) => a.passed === 1);
  if (!last && need.state !== "test") notFound();
  const passMark = num(store, "P-07");
  const certificate = certificateOf(store, row.id);
  const back = (
    <p className="acts noprint" style={{ marginTop: 14 }}>
      {row.issue_id ? (
        <a className="btn ghost" href={`/files/${row.issue_id}/file`} target="_blank" rel="noopener">
          Open the document
        </a>
      ) : null}
      <Link className="btn ghost" href={`/training#t${row.id}`}>
        Back to training
      </Link>
    </p>
  );

  if (done) {
    const marked = markedPaper(store, done);
    const wrong = marked.filter((m) => !m.right);
    return (
      <>
        <PageHead
          eyebrow="Training test"
          title={
            <>
              Passed, <em>{done.score}%</em>
            </>
          }
          lead={`${done.right_count} of ${done.asked} right, pass mark ${done.pass_mark}%. ${row.title}.`}
        >
          {back}
        </PageHead>
        {certificate ? (
          <p className="acts">
            <Link className="btn" href={`/training/certificate/${certificate}`}>
              Open your certificate
            </Link>
          </p>
        ) : row.status === "open" && row.issue_id ? (
          <Section title="Sign, and your certificate is ready">
            <SignForm trainingId={row.id} step={1} />
          </Section>
        ) : row.status === "open" ? (
          <p className="note">Quality records the day your induction was held. Your certificate is ready then.</p>
        ) : null}
        {wrong.length ? (
          <Section title="What to read again" count={wrong.length}>
            <MarkedPaper rows={wrong} showRight />
          </Section>
        ) : null}
      </>
    );
  }

  if (row.status !== "open") {
    return (
      <PageHead eyebrow="Training test" title="This training is closed" lead="A newer issue of the document has replaced it, so this test is not needed any more.">
        {back}
      </PageHead>
    );
  }

  if (turn === "retraining") {
    return (
      <>
        <PageHead
          eyebrow={`Training test · attempt ${last!.no}`}
          title={
            <>
              Not passed, <em>{last!.score}%</em>
            </>
          }
          lead={`${last!.right_count} of ${last!.asked} right, pass mark ${last!.pass_mark}%. Quality arranges your retraining, then the test opens again with its questions in a new order.`}
        >
          {back}
        </PageHead>
        <Section title="Read these again">
          <ul className="sq">
            {placesToRead(store, last!).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Section>
      </>
    );
  }

  if (turn === "resume") {
    const paper = paperOf(store, last!);
    return (
      <>
        <PageHead
          eyebrow={`Training test · attempt ${last!.no}`}
          title={row.title}
          lead={`${paper.length} questions, pass mark ${passMark}%. Your answers are sent together at the end. If you leave this page first, the same questions wait for you, without your ticks.`}
        >
          <p className="small muted" style={{ marginTop: 8 }}>
            Opened {showTime(last!.started_at)}
          </p>
          {back}
        </PageHead>
        <ActionForm action={markTestAction.bind(null, last!.id)} className="f wide" confirm="Send your answers? They are marked at once and cannot be changed.">
          <ol className="paper">
            {paper.map((q, i) => (
              <li key={q.id} className="q">
                <p className="q-text" id={`q${q.id}`}>
                  <span className="num">{i + 1}</span>
                  <span>{q.text}</span>
                </p>
                <div className="q-body" role="group" aria-labelledby={`q${q.id}`}>
                  {q.many ? <p className="small muted">Several answers are right. Tick each one.</p> : null}
                  {q.answers.map((a, n) => (
                    <label key={a} className="choice">
                      <input type={q.many ? "checkbox" : "radio"} name={`q${q.id}`} value={n} required={!q.many} />
                      <span>{a}</span>
                    </label>
                  ))}
                </div>
              </li>
            ))}
          </ol>
          <button className="btn" type="submit">
            Send my answers
          </button>
        </ActionForm>
      </>
    );
  }

  if (need.state !== "test") {
    return (
      <PageHead eyebrow="Training test" title="No test to take" lead="This document no longer has a test for you. Go back to your training to sign it.">
        {back}
      </PageHead>
    );
  }
  return (
    <>
      <PageHead eyebrow={last ? `Training test · attempt ${last.no + 1}` : "Training test"} title={row.title} lead={`${need.test.ask} questions. You need ${passMark}% to pass. There is no time limit, and you may have the document open beside you.`}>
        {back}
      </PageHead>
      {last ? (
        <p className="note">
          Your retraining is on record, so the test is open again. <Tag kind="failed">Last time {last.score}%</Tag>
        </p>
      ) : null}
      <ActionForm action={startTestAction.bind(null, row.id)}>
        <button className="btn" type="submit">
          Start the test
        </button>
      </ActionForm>
    </>
  );
}
