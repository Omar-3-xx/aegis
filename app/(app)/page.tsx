import Link from "next/link";
import { dueForReview, myDocuments, myReviews, overdueReviews, codeWithVersion } from "@/lib/documents";
import { noticesFor } from "@/lib/notices";
import { showDate, showTime, cairoDay } from "@/lib/time";
import { isManagerOfAnyone, overdue, trainingOf } from "@/lib/training";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { PageHead, Section, Table, Tag } from "@/ui/ui";

export const metadata = { title: "Home" };

export default async function Home() {
  const user = await requireUser();
  const store = db();
  const today = cairoDay();
  const open = trainingOf(store, user.id).filter((t) => t.status === "open");
  const reviews = myReviews(store, user.id);
  const docs = myDocuments(store, user);
  const notices = noticesFor(store, user.id, 8);
  const quality = can(user, "seeOverdue");
  const teamOverdue = isManagerOfAnyone(store, user) ? overdue(store, today, user.hr_id) : [];
  const allOverdue = quality ? overdue(store, today) : [];
  const lateReviews = can(user, "manageDocuments") ? overdueReviews(store, today) : [];
  const periodic = can(user, "approveQuality") || can(user, "manageDocuments") ? dueForReview(store, today) : [];
  const first = user.name.split(" ")[0];

  return (
    <>
      <PageHead
        eyebrow={`${showDate(today)} · ${user.job_title}`}
        title={
          <>
            Good to see you, <em>{first}.</em>
          </>
        }
        lead="What needs you today: the documents to read and confirm, the drafts to review, and what is late."
      />
      <div className="figs">
        <div className="fig">
          <b className={open.length ? undefined : "ink"}>{open.length}</b>
          <span className="micro">Training to complete</span>
        </div>
        <div className="fig">
          <b className={reviews.length ? undefined : "ink"}>{reviews.length}</b>
          <span className="micro">Drafts to review</span>
        </div>
        <div className="fig">
          <b className="ink">{docs.length}</b>
          <span className="micro">Documents for your job</span>
        </div>
        {quality ? (
          <div className="fig">
            <b className={allOverdue.length ? undefined : "ink"}>{allOverdue.length}</b>
            <span className="micro">Overdue training, everyone</span>
          </div>
        ) : null}
      </div>

      <Section title="Your training" count={open.length ? `${open.length} open` : undefined}>
        <Table
          rows={open}
          keyOf={(t) => t.id}
          empty="Nothing to complete. Every document your job needs is read and confirmed."
          columns={[
            { label: "Training", cell: (t) => <Link href={`/training#t${t.id}`}>{t.title}</Link> },
            { label: "Due", width: "9rem", cell: (t) => (t.due_on < today ? <Tag kind="overdue">{showDate(t.due_on)}</Tag> : showDate(t.due_on)) },
          ]}
        />
      </Section>

      {reviews.length ? (
        <Section title="Drafts waiting for your review" count={reviews.length}>
          <Table
            rows={reviews}
            keyOf={(r) => r.id}
            empty=""
            columns={[
              { label: "Code", width: "11rem", cell: (r) => <Link className="id" href={`/documents/${r.code}`}>{codeWithVersion(r, r.issue_no)}</Link> },
              { label: "Title", cell: (r) => r.title },
              { label: "Due", width: "9rem", cell: (r) => (r.due_on < today ? <Tag kind="overdue">{showDate(r.due_on)}</Tag> : showDate(r.due_on)) },
            ]}
          />
        </Section>
      ) : null}

      {teamOverdue.length ? (
        <Section title="Overdue in your team" count={teamOverdue.length}>
          <Table
            rows={teamOverdue}
            keyOf={(r) => r.id}
            empty=""
            columns={[
              { label: "Person", width: "30%", cell: (r) => r.name },
              { label: "Training", cell: (r) => r.title },
              { label: "Was due", width: "9rem", cell: (r) => showDate(r.due_on) },
            ]}
          />
        </Section>
      ) : null}

      {lateReviews.length ? (
        <Section title="Reviews past their due date" count={lateReviews.length}>
          <Table
            rows={lateReviews}
            keyOf={(r) => r.id}
            empty=""
            columns={[
              { label: "Code", width: "11rem", cell: (r) => <Link className="id" href={`/documents/${r.code}`}>{r.code}</Link> },
              { label: "Reviewer", cell: (r) => r.reviewer_name },
              { label: "Was due", width: "9rem", cell: (r) => showDate(r.due_on) },
            ]}
          />
        </Section>
      ) : null}

      {periodic.length ? (
        <Section title="Periodic review due within 60 days" count={periodic.length}>
          <Table
            rows={periodic}
            keyOf={(r) => r.issue_id}
            empty=""
            columns={[
              { label: "Code", width: "11rem", cell: (r) => <Link className="id" href={`/documents/${r.code}`}>{r.code}</Link> },
              { label: "Title", cell: (r) => r.title },
              { label: "Review by", width: "9rem", cell: (r) => (r.next_review_date < today ? <Tag kind="overdue">{showDate(r.next_review_date)}</Tag> : showDate(r.next_review_date)) },
            ]}
          />
        </Section>
      ) : null}

      <Section title="Notices" count={notices.length || undefined}>
        <Table
          rows={notices}
          keyOf={(n) => n.id}
          empty="No notices."
          columns={[
            { label: "Notice", cell: (n) => (<><b>{n.subject}</b><div className="small muted" style={{ whiteSpace: "pre-line" }}>{n.body}</div></>) },
            { label: "Prepared", width: "14rem", cell: (n) => <span className="small">{showTime(n.created_at)}</span> },
          ]}
        />
        <p className="small muted">Release 1 sends no e-mail. Notices wait here until Quality switches sending on, once AEGIS is hosted.</p>
      </Section>
    </>
  );
}
