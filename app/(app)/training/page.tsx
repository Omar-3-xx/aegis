import Link from "next/link";
import { dateIn } from "@/lib/arabic";
import { LONGEST_LEAVE, mayBeOnLeave } from "@/lib/late-training";
import { outbox, overdue, showCompleted, trainingOf, isManagerOfAnyone } from "@/lib/training";
import { addDays, cairoDay, datesIn, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { InLang, PageHead, Section, Table, Tag } from "@/ui/ui";
import { certificateOf, placesToRead, turnOf } from "@/lib/training-attempts";
import { needFor } from "@/lib/training-tests";
import { LeaveForm, SignForm } from "./parts";

export const metadata = { title: "Training" };

export default async function Training() {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
  const today = cairoDay();
  const rows = trainingOf(store, user.id);
  const open = rows.filter((t) => t.status === "open");
  const closed = rows.filter((t) => t.status !== "open");
  const quality = can(user, "seeOverdue");
  const runs = can(user, "manageTraining") || quality;
  const late = quality ? overdue(store, today) : isManagerOfAnyone(store, user) ? overdue(store, today, user.hr_id) : [];
  const notices = can(user, "manageTraining") ? outbox(store).filter((o) => o.subject.startsWith("Overdue")) : [];
  const onLeave = mayBeOnLeave(store, user).map((u) => ({ id: u.id, name: u.name }));

  return (
    <InLang lang={lang}>
      <PageHead
        eyebrow={say("Training · QAS002", "التدريب")}
        title={
          <>
            {say("Read, understood, ", "قراءة، وفهم، ")}
            <em>{say("signed.", "وتوقيع.")}</em>
          </>
        }
        lead={say("Open the document, read it, then confirm with your own password. That is your signature.", "افتح الوثيقة واقرأها، ثم أكّد بكلمة المرور الخاصة بك. هذا هو توقيعك.")}
      >
        <p className="acts" style={{ marginTop: 14 }}>
          <Link className="btn ghost" href={`/training/record/${encodeURIComponent(user.hr_id)}`}>
            {say("My training record", "سجل تدريبي")}
          </Link>
          <Link className="btn ghost" href="/training/certificates">
            {say("Certificates", "الشهادات")}
          </Link>
        </p>
      </PageHead>

      <Section title={say("To complete", "المطلوب منك")} count={open.length}>
        {open.length ? (
          open.map((t) => {
            const need = needFor(store, t);
            const { turn, last } = turnOf(store, t);
            return (
            <div key={t.id} id={`t${t.id}`} className="sec" style={{ marginTop: 0, borderTop: "1px solid var(--ink)", padding: "12px 0 16px" }}>
              <p style={{ margin: 0 }}>
                <b>
                  <bdi>{t.title}</bdi>
                </b>
              </p>
              <p className="small muted" style={{ margin: "2px 0 10px" }}>
                {say("Due ", "آخر موعد ")}
                {dateIn(lang, t.due_on)} {t.due_on < today ? <Tag kind="overdue">{say("Overdue", "متأخر")}</Tag> : null}
                {t.score !== null ? say(` · ${last ? "Test" : "Assessment"} ${t.score}%: ${t.passed ? "passed" : "not passed"}`, ` · الاختبار ${t.score}%: ${t.passed ? "تم الاجتياز" : "لم يتم الاجتياز"}`) : ""}
              </p>
              {t.issue_id ? (
                <div className="f">
                  <p className="acts">
                    <a className="btn ghost small" href={`/files/${t.issue_id}/file`} target="_blank" rel="noopener">
                      1 · {say("Open the document", "فتح الوثيقة")}
                    </a>
                    {need.state === "test" && t.passed !== 1 && turn !== "retraining" ? (
                      <Link className="btn small" href={`/training/test/${t.id}`}>
                        2 · {turn === "resume" ? say("Go on with the test", "متابعة الاختبار") : say("Take the test", "بدء الاختبار")}
                      </Link>
                    ) : null}
                    {last && t.passed === 1 ? (
                      <Link className="btn ghost small" href={`/training/test/${t.id}`}>
                        2 · {say("Test passed: see it", "تم اجتياز الاختبار")}
                      </Link>
                    ) : null}
                  </p>
                  {need.state === "missing" ? (
                    <p className="note">{say("Quality is still writing the test of this issue. You can read it now, and sign it once the test is ready and passed.", "الجودة ما زالت تكتب اختبار هذا الإصدار. يمكنك قراءته الآن، والتوقيع بعد أن يجهز الاختبار وتجتازه.")}</p>
                  ) : turn === "retraining" && need.state === "test" ? (
                    <div className="note">
                      <b>{say("Not passed this time.", "لم يتم الاجتياز هذه المرة.")}</b> {say("Quality arranges your retraining, then the test opens again. Read again:", "ترتّب الجودة إعادة التدريب، ثم يُفتح الاختبار من جديد. اقرأ مرة أخرى:")} <bdi>{placesToRead(store, last!).join("; ")}</bdi>.
                    </div>
                  ) : need.state === "test" && t.passed !== 1 ? (
                    <p className="small muted">
                      {say(`${need.test.ask} questions. Once you pass, you sign here and your certificate is ready.`, `عدد الأسئلة ${need.test.ask}. بعد الاجتياز توقّع هنا وتجهز شهادتك.`)}
                    </p>
                  ) : (
                    <>
                      {need.state === "knows" && t.passed !== 1 ? <p className="small muted">{say(`You ${need.part} the test of this document, so you sign without taking it. What you sign says so.`, "شاركت في إعداد اختبار هذه الوثيقة، فتوقّع بدون أدائه، وهذا مذكور في ما توقّع عليه.")}</p> : null}
                      <SignForm trainingId={t.id} step={last ? 3 : 2} say={say} />
                    </>
                  )}
                </div>
              ) : need.state === "test" && turn === "retraining" ? (
                <p className="note">
                  <b>{say("Not passed this time.", "لم يتم الاجتياز هذه المرة.")}</b> {say("Quality arranges your retraining, then the test opens again.", "ترتّب الجودة إعادة التدريب، ثم يُفتح الاختبار من جديد.")}
                </p>
              ) : need.state === "test" && t.passed !== 1 ? (
                <p className="acts">
                  <Link className="btn small" href={`/training/test/${t.id}`}>
                    {turn === "resume" ? say("Go on with the test", "متابعة الاختبار") : say("Take the test", "بدء الاختبار")}
                  </Link>
                  <span className="small muted">{say("Take it after your induction. Quality then records the day it was held.", "يُؤدّى بعد التدريب التعريفي، ثم تسجّل الجودة يوم انعقاده.")}</span>
                </p>
              ) : (
                <p className="small muted">{say("Quality records this one when it has been held.", "تسجّله الجودة بعد انعقاده.")}</p>
              )}
            </div>
            );
          })
        ) : (
          <p className="empty">{say("Nothing to complete.", "لا شيء مطلوب.")}</p>
        )}
      </Section>

      {runs || isManagerOfAnyone(store, user) ? (
        <Section title={runs ? "Run the training" : say("Your team", "فريقك")}>
          <nav className="starts" aria-label={runs ? "Run the training" : say("Your team", "فريقك")} style={{ marginTop: 0 }}>
            {runs ? (
              <>
                <Link href="/training/matrix">
                  <b>Who reads what</b>
                  <span>The training matrix, by job title</span>
                </Link>
                <Link href="/training/tests">
                  <b>Tests</b>
                  <span>Write them and approve them</span>
                </Link>
                <Link href="/training/plan">
                  <b>Yearly plan</b>
                  <span>The annual training plan</span>
                </Link>
              </>
            ) : null}
            <Link href="/training/compliance">
              <b>{say("Who has finished", "من أكمل تدريبه")}</b>
              <span>{say("Training compliance", "كل شخص وما تبقى عليه")}</span>
            </Link>
          </nav>
          {onLeave.length ? <LeaveForm people={onLeave} from={addDays(today, 1)} until={addDays(today, LONGEST_LEAVE)} say={say} /> : null}
        </Section>
      ) : null}

      <Section title={say("Completed", "تم")} count={closed.length}>
        <Table
          rows={closed}
          keyOf={(t) => t.id}
          empty={say("Nothing completed yet.", "لا يوجد بعد.")}
          dim={(t) => t.status === "superseded"}
          columns={[
            { label: say("Training", "التدريب"), cell: (t) => (<><bdi>{t.title}</bdi>{t.statement ? <div className="small muted" lang="en"><bdi>{datesIn(t.statement)}</bdi></div> : null}</>) },
            { label: say("Status", "الحالة"), width: "9rem", cell: (t) => <Tag kind={t.status}>{t.status === "superseded" ? say("Superseded", "حل محله أحدث") : say("Done", "تم")}</Tag> },
            { label: say("When", "متى"), width: "14rem", cell: (t) => <span className="small"><bdi>{showCompleted(t)}</bdi></span> },
            {
              label: say("Certificate", "الشهادة"),
              width: "9rem",
              cell: (t) => {
                const number = certificateOf(store, t.id);
                return number ? <Link className="id" href={`/training/certificate/${number}`}>{number}</Link> : null;
              },
            },
          ]}
        />
      </Section>

      {late.length || quality ? (
        <Section title={quality ? "Overdue, everyone" : say("Overdue in your team", "متأخر في فريقك")} count={late.length}>
          <Table
            rows={late}
            keyOf={(r) => r.id}
            empty="Nothing is overdue."
            columns={[
              { label: say("Person", "الاسم"), width: "24%", cell: (r) => <Link href={`/training/record/${encodeURIComponent(r.hr_id)}`}>{r.name}</Link> },
              { label: say("Training", "التدريب"), cell: (r) => <bdi>{r.title}</bdi> },
              { label: say("Was due", "كان موعده"), width: "8rem", cell: (r) => dateIn(lang, r.due_on) },
              { label: say("Line manager", "المدير المباشر"), width: "18%", cell: (r) => r.manager_name ?? <span className="muted">Not in AEGIS</span> },
            ]}
          />
        </Section>
      ) : null}

      {notices.length ? (
        <Section title="Notices prepared for line managers" count={notices.length}>
          <Table
            rows={notices.slice(0, 30)}
            keyOf={(n) => n.id}
            empty=""
            columns={[
              { label: "To", width: "22%", cell: (n) => n.to_name },
              { label: "Notice", cell: (n) => (<><b>{n.subject}</b><div className="small" style={{ whiteSpace: "pre-line" }}>{n.body}</div></>) },
              { label: "Sent", width: "9rem", cell: (n) => (n.sent_at ? showTime(n.sent_at) : <span className="muted">Not sent</span>) },
            ]}
          />
          <p className="small muted">Release 1 sends no e-mail. Each manager sees their notice on their home screen.</p>
        </Section>
      ) : null}
    </InLang>
  );
}
