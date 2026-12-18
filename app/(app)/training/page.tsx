import Link from "next/link";
import { outbox, overdue, showCompleted, trainingOf, isManagerOfAnyone } from "@/lib/training";
import { cairoDay, datesIn, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { PageHead, Section, Table, Tag } from "@/ui/ui";
import { certificateOf, placesToRead, turnOf } from "@/lib/training-attempts";
import { needFor } from "@/lib/training-tests";
import { SignForm } from "./parts";

export const metadata = { title: "Training" };

export default async function Training() {
  const user = await requireUser();
  const store = db();
  const today = cairoDay();
  const rows = trainingOf(store, user.id);
  const open = rows.filter((t) => t.status === "open");
  const closed = rows.filter((t) => t.status !== "open");
  const quality = can(user, "seeOverdue");
  const runs = can(user, "manageTraining") || quality;
  const late = quality ? overdue(store, today) : isManagerOfAnyone(store, user) ? overdue(store, today, user.hr_id) : [];
  const notices = can(user, "manageTraining") ? outbox(store).filter((o) => o.subject.startsWith("Overdue")) : [];

  return (
    <>
      <PageHead
        eyebrow="Training · QAS002"
        title={
          <>
            Read, understood, <em>signed.</em>
          </>
        }
        lead="Open the document, read it, then confirm with your own password. That is your signature."
      >
        <p className="acts" style={{ marginTop: 14 }}>
          <Link className="btn ghost" href={`/training/record/${encodeURIComponent(user.hr_id)}`}>
            My training record
          </Link>
          <Link className="btn ghost" href="/training/certificates">
            Certificates
          </Link>
        </p>
      </PageHead>

      <Section title="To complete" count={open.length}>
        {open.length ? (
          open.map((t) => {
            const need = needFor(store, t);
            const { turn, last } = turnOf(store, t);
            return (
            <div key={t.id} id={`t${t.id}`} className="sec" style={{ marginTop: 0, borderTop: "1px solid var(--ink)", padding: "12px 0 16px" }}>
              <p style={{ margin: 0 }}>
                <b>{t.title}</b>
              </p>
              <p className="small muted" style={{ margin: "2px 0 10px" }}>
                Due {showDate(t.due_on)} {t.due_on < today ? <Tag kind="overdue">Overdue</Tag> : null}
                {t.score !== null ? ` · ${last ? "Test" : "Assessment"} ${t.score}%: ${t.passed ? "passed" : "not passed"}` : ""}
              </p>
              {t.issue_id ? (
                <div className="f">
                  <p className="acts">
                    <a className="btn ghost small" href={`/files/${t.issue_id}/file`} target="_blank" rel="noopener">
                      1 · Open the document
                    </a>
                    {need.state === "test" && t.passed !== 1 && turn !== "retraining" ? (
                      <Link className="btn small" href={`/training/test/${t.id}`}>
                        2 · {turn === "resume" ? "Go on with the test" : "Take the test"}
                      </Link>
                    ) : null}
                    {last && t.passed === 1 ? (
                      <Link className="btn ghost small" href={`/training/test/${t.id}`}>
                        2 · Test passed: see it
                      </Link>
                    ) : null}
                  </p>
                  {need.state === "missing" ? (
                    <p className="note">Quality is still writing the test of this issue. You can read it now, and sign it once the test is ready and passed.</p>
                  ) : turn === "retraining" && need.state === "test" ? (
                    <div className="note">
                      <b>Not passed this time.</b> Quality arranges your retraining, then the test opens again. Read again: {placesToRead(store, last!).join("; ")}.
                    </div>
                  ) : need.state === "test" && t.passed !== 1 ? (
                    <p className="small muted">
                      {need.test.ask} questions. Once you pass, you sign here and your certificate is ready.
                    </p>
                  ) : (
                    <>
                      {need.state === "knows" ? <p className="small muted">You {need.part} the test of this document, so you sign without taking it. What you sign says so.</p> : null}
                      <SignForm trainingId={t.id} step={last ? 3 : 2} />
                    </>
                  )}
                </div>
              ) : need.state === "test" && turn === "retraining" ? (
                <p className="note">
                  <b>Not passed this time.</b> Quality arranges your retraining, then the test opens again.
                </p>
              ) : need.state === "test" && t.passed !== 1 ? (
                <p className="acts">
                  <Link className="btn small" href={`/training/test/${t.id}`}>
                    {turn === "resume" ? "Go on with the test" : "Take the test"}
                  </Link>
                  <span className="small muted">Take it after your induction. Quality then records the day it was held.</span>
                </p>
              ) : (
                <p className="small muted">Quality records this one when it has been held.</p>
              )}
            </div>
            );
          })
        ) : (
          <p className="empty">Nothing to complete.</p>
        )}
      </Section>

      {runs || isManagerOfAnyone(store, user) ? (
        <Section title={runs ? "Run the training" : "Your team"}>
          <nav className="starts" aria-label="Run the training" style={{ marginTop: 0 }}>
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
              <b>Who has finished</b>
              <span>Training compliance</span>
            </Link>
          </nav>
        </Section>
      ) : null}

      <Section title="Completed" count={closed.length}>
        <Table
          rows={closed}
          keyOf={(t) => t.id}
          empty="Nothing completed yet."
          dim={(t) => t.status === "superseded"}
          columns={[
            { label: "Training", cell: (t) => (<>{t.title}{t.statement ? <div className="small muted">{datesIn(t.statement)}</div> : null}</>) },
            { label: "Status", width: "9rem", cell: (t) => <Tag kind={t.status}>{t.status === "superseded" ? "Superseded" : "Done"}</Tag> },
            { label: "When", width: "14rem", cell: (t) => <span className="small">{showCompleted(t)}</span> },
            {
              label: "Certificate",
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
        <Section title={quality ? "Overdue, everyone" : "Overdue in your team"} count={late.length}>
          <Table
            rows={late}
            keyOf={(r) => r.id}
            empty="Nothing is overdue."
            columns={[
              { label: "Person", width: "24%", cell: (r) => <Link href={`/training/record/${encodeURIComponent(r.hr_id)}`}>{r.name}</Link> },
              { label: "Training", cell: (r) => r.title },
              { label: "Was due", width: "8rem", cell: (r) => showDate(r.due_on) },
              { label: "Line manager", width: "18%", cell: (r) => r.manager_name ?? <span className="muted">Not in AEGIS</span> },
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
    </>
  );
}
