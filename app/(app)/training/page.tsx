import Link from "next/link";
import { outbox, overdue, trainingOf, isManagerOfAnyone } from "@/lib/training";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead, Section, Table, Tag } from "@/ui/ui";
import { confirmReadAction } from "./actions";

export const metadata = { title: "Training" };

export default async function Training() {
  const user = await requireUser();
  const store = db();
  const today = cairoDay();
  const rows = trainingOf(store, user.id);
  const open = rows.filter((t) => t.status === "open");
  const closed = rows.filter((t) => t.status !== "open");
  const quality = can(user, "seeOverdue");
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
        lead="Open each document, read it, then confirm with your own password. Your confirmation is your electronic acknowledgement: it records your name, the time, the document and its issue."
      >
        <p className="acts" style={{ marginTop: 14 }}>
          <Link className="btn ghost" href={`/training/record/${encodeURIComponent(user.hr_id)}`}>
            My training record
          </Link>
          {can(user, "manageTraining") || can(user, "seeOverdue") ? (
            <>
              <Link className="btn ghost" href="/training/matrix">
                Training matrix
              </Link>
              <Link className="btn ghost" href="/training/plan">
                Annual training plan
              </Link>
            </>
          ) : null}
          {can(user, "manageTraining") || can(user, "seeOverdue") || isManagerOfAnyone(store, user) ? (
            <Link className="btn ghost" href="/training/compliance">
              Training compliance
            </Link>
          ) : null}
        </p>
      </PageHead>

      <Section title="To complete" count={open.length}>
        {open.length ? (
          open.map((t) => (
            <div key={t.id} id={`t${t.id}`} className="sec" style={{ marginTop: 0, borderTop: "1px solid var(--ink)", padding: "12px 0 16px" }}>
              <p style={{ margin: 0 }}>
                <b>{t.title}</b>
              </p>
              <p className="small muted" style={{ margin: "2px 0 10px" }}>
                Due {showDate(t.due_on)} {t.due_on < today ? <Tag kind="overdue">Overdue</Tag> : null}
                {t.score !== null ? ` · Assessment ${t.score}%: ${t.passed ? "passed" : "not passed"}` : ""}
              </p>
              {t.issue_id ? (
                <ActionForm action={confirmReadAction.bind(null, t.id)} className="f">
                  <p className="acts">
                    <a className="btn ghost small" href={`/files/${t.issue_id}/file`} target="_blank" rel="noopener">
                      1 · Open the document
                    </a>
                  </p>
                  <label className="check">
                    <input type="checkbox" required />
                    <span>2 · I have read and understood this document.</span>
                  </label>
                  <div className="row">
                    <label className="fld">
                      <span>3 · Your password, to sign</span>
                      <input type="password" name="password" autoComplete="current-password" required />
                    </label>
                  </div>
                  <button className="btn" type="submit">
                    Sign: read and understood
                  </button>
                </ActionForm>
              ) : (
                <p className="small muted">Quality records this one when it has been held.</p>
              )}
            </div>
          ))
        ) : (
          <p className="empty">Nothing to complete.</p>
        )}
      </Section>

      <Section title="Completed" count={closed.length}>
        <Table
          rows={closed}
          keyOf={(t) => t.id}
          empty="Nothing completed yet."
          dim={(t) => t.status === "superseded"}
          columns={[
            { label: "Training", cell: (t) => (<>{t.title}{t.statement ? <div className="small muted">{t.statement}</div> : null}</>) },
            { label: "Status", width: "9rem", cell: (t) => <Tag kind={t.status}>{t.status === "superseded" ? "Superseded" : "Done"}</Tag> },
            { label: "When", width: "14rem", cell: (t) => <span className="small">{showTime(t.done_at)}</span> },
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
