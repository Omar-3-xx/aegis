import Link from "next/link";
import { notFound } from "next/navigation";
import { timeIn } from "@/lib/arabic";
import { num } from "@/lib/settings";
import { getTraining } from "@/lib/training";
import { attemptsOf, certificateOf, markedPaper, paperOf, placesToRead, turnOf } from "@/lib/training-attempts";
import { needFor } from "@/lib/training-tests";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ActionForm } from "@/ui/client";
import { InLang, PageHead, Section, Tag } from "@/ui/ui";
import { MarkedPaper, SignForm } from "../../parts";
import { markTestAction, startTestAction } from "../../tests/actions";

export const metadata = { title: "Training test" };

/** TR-16: one person takes the test of their own training. The right answers never reach this page before a pass. */
export default async function TakeTest({ params }: { params: Promise<{ trainingId: string }> }) {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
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
          {say("Open the document", "فتح الوثيقة")}
        </a>
      ) : null}
      <Link className="btn ghost" href={`/training#t${row.id}`}>
        {say("Back to training", "رجوع إلى التدريب")}
      </Link>
    </p>
  );
  const eyebrow = (no?: number) => (no ? say(`Training test · attempt ${no}`, `اختبار التدريب · محاولة ${no}`) : say("Training test", "اختبار التدريب"));

  if (done) {
    const marked = markedPaper(store, done);
    const wrong = marked.filter((m) => !m.right);
    return (
      <InLang lang={lang}>
        <PageHead
          eyebrow={eyebrow()}
          title={
            <>
              {say("Passed, ", "تم الاجتياز، ")}
              <em>{done.score}%</em>
            </>
          }
          lead={
            <>
              {say(`${done.right_count} of ${done.asked} right, pass mark ${done.pass_mark}%.`, `${done.right_count} إجابة صحيحة من ${done.asked}، ودرجة النجاح ${done.pass_mark}%.`)} <bdi>{row.title}</bdi>.
            </>
          }
        >
          {back}
        </PageHead>
        {certificate ? (
          <p className="acts">
            <Link className="btn" href={`/training/certificate/${certificate}`}>
              {say("Open your certificate", "فتح شهادتك")}
            </Link>
          </p>
        ) : row.status === "open" && row.issue_id ? (
          <Section title={say("Sign, and your certificate is ready", "وقّع وتجهز شهادتك")}>
            <SignForm trainingId={row.id} step={1} say={say} />
          </Section>
        ) : row.status === "open" ? (
          <p className="note">{say("Quality records the day your induction was held. Your certificate is ready then.", "تسجّل الجودة يوم انعقاد تدريبك التعريفي، وتجهز شهادتك وقتها.")}</p>
        ) : null}
        {wrong.length ? (
          <Section title={say("What to read again", "ما يحتاج إلى قراءة مرة أخرى")} count={wrong.length}>
            <MarkedPaper rows={wrong} showRight say={say} />
          </Section>
        ) : null}
      </InLang>
    );
  }

  if (row.status !== "open") {
    return (
      <InLang lang={lang}>
        <PageHead
          eyebrow={eyebrow()}
          title={say("This training is closed", "هذا التدريب مغلق")}
          lead={say("A newer issue of the document has replaced it, so this test is not needed any more.", "صدر إصدار أحدث من الوثيقة، فلم يعد هذا الاختبار مطلوبًا.")}
        >
          {back}
        </PageHead>
      </InLang>
    );
  }

  if (turn === "retraining") {
    return (
      <InLang lang={lang}>
        <PageHead
          eyebrow={eyebrow(last!.no)}
          title={
            <>
              {say("Not passed, ", "لم يتم الاجتياز، ")}
              <em>{last!.score}%</em>
            </>
          }
          lead={say(
            `${last!.right_count} of ${last!.asked} right, pass mark ${last!.pass_mark}%. Quality arranges your retraining, then the test opens again with its questions in a new order.`,
            `${last!.right_count} إجابة صحيحة من ${last!.asked}، ودرجة النجاح ${last!.pass_mark}%. ترتّب الجودة إعادة التدريب، ثم يُفتح الاختبار من جديد بترتيب مختلف للأسئلة.`,
          )}
        >
          {back}
        </PageHead>
        <Section title={say("Read these again", "اقرأ هذه الأجزاء مرة أخرى")}>
          <ul className="sq">
            {placesToRead(store, last!).map((p) => (
              <li key={p}>
                <bdi>{p}</bdi>
              </li>
            ))}
          </ul>
        </Section>
      </InLang>
    );
  }

  if (turn === "resume") {
    const paper = paperOf(store, last!);
    return (
      <InLang lang={lang}>
        <PageHead
          eyebrow={eyebrow(last!.no)}
          title={<bdi>{row.title}</bdi>}
          lead={say(
            `${paper.length} questions, pass mark ${passMark}%. Your answers are sent together at the end. If you leave this page first, the same questions wait for you, without your ticks.`,
            `عدد الأسئلة ${paper.length}، ودرجة النجاح ${passMark}%. تُرسل إجاباتك كلها معًا في النهاية. إذا خرجت من الصفحة قبل الإرسال تبقى الأسئلة نفسها، لكن بدون اختياراتك.`,
          )}
        >
          <p className="small muted" style={{ marginTop: 8 }}>
            {say("Opened", "فُتح في")} {timeIn(lang, last!.started_at)}
          </p>
          {back}
        </PageHead>
        <ActionForm action={markTestAction.bind(null, last!.id)} className="f wide" confirm={say("Send your answers? They are marked at once and cannot be changed.", "إرسال إجاباتك؟ تُصحَّح فورًا ولا يمكن تغييرها.")}>
          <ol className="paper">
            {paper.map((q, i) => (
              <li key={q.id} className="q">
                <p className="q-text" id={`q${q.id}`}>
                  <span className="num">{i + 1}</span>
                  <span dir="auto">{q.text}</span>
                </p>
                <div className="q-body" role="group" aria-labelledby={`q${q.id}`}>
                  {q.many ? <p className="small muted">{say("Several answers are right. Tick each one.", "أكثر من إجابة صحيحة. اخترها كلها.")}</p> : null}
                  {q.answers.map((a, n) => (
                    <label key={a} className="choice">
                      <input type={q.many ? "checkbox" : "radio"} name={`q${q.id}`} value={n} required={!q.many} />
                      <span dir="auto">{a}</span>
                    </label>
                  ))}
                </div>
              </li>
            ))}
          </ol>
          <button className="btn" type="submit">
            {say("Send my answers", "إرسال إجاباتي")}
          </button>
        </ActionForm>
      </InLang>
    );
  }

  if (need.state !== "test") {
    return (
      <InLang lang={lang}>
        <PageHead
          eyebrow={eyebrow()}
          title={say("No test to take", "لا يوجد اختبار")}
          lead={say("This document no longer has a test for you. Go back to your training to sign it.", "لم يعد لهذه الوثيقة اختبار مطلوب منك. ارجع إلى التدريب لتوقّع عليها.")}
        >
          {back}
        </PageHead>
      </InLang>
    );
  }
  return (
    <InLang lang={lang}>
      <PageHead
        eyebrow={eyebrow(last ? last.no + 1 : undefined)}
        title={<bdi>{row.title}</bdi>}
        lead={say(
          `${need.test.ask} questions. You need ${passMark}% to pass. There is no time limit, and you may have the document open beside you.`,
          `عدد الأسئلة ${need.test.ask}، ودرجة النجاح ${passMark}%. لا يوجد وقت محدد، ويمكنك أن تفتح الوثيقة بجانبك.`,
        )}
      >
        {back}
      </PageHead>
      {last ? (
        <p className="note">
          {say("Your retraining is on record, so the test is open again.", "سُجّلت إعادة تدريبك، فالاختبار مفتوح من جديد.")} <Tag kind="failed">{say(`Last time ${last.score}%`, `المرة السابقة ${last.score}%`)}</Tag>
        </p>
      ) : null}
      <ActionForm action={startTestAction.bind(null, row.id)}>
        <button className="btn" type="submit">
          {say("Start the test", "ابدأ الاختبار")}
        </button>
      </ActionForm>
    </InLang>
  );
}
