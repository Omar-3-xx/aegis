import Link from "next/link";
import { dueForReview, getDocument, isReviewerOf, openIssue } from "@/lib/documents";
import { homeFor, startsFor, type Task } from "@/lib/home";
import { cairoDay, showDate } from "@/lib/time";
import type { TodoItem } from "@/lib/todo";
import { isManagerOfAnyone, overdue } from "@/lib/training";
import { CERT_WARN_DAYS, expiringCertificates } from "@/lib/training-attempts";
import { subjectName } from "@/lib/training-tests";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { hasClaude } from "@/lib/sop-reader";
import { whatIsThisAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead, Table, Tag } from "@/ui/ui";
import { WhatIsThis } from "@/ui/what-is-this";
import { removeItemsAction } from "./navigator/to-do/actions";

export const metadata = { title: "Home" };

/** More than this is folded: the first ones are the late and the soonest. */
const SHOWN = 8;

/** GEN-06: what to do now, what to start, and where to look. Everything else is folded under them. */
export default async function Home({ searchParams }: { searchParams: Promise<{ reviewed?: string }> }) {
  const user = await requireUser();
  const store = db();
  // DC-33: a reviewer whose answer sent a first issue back to its author comes here, for its own page is closed to them.
  const back = getDocument(store, (await searchParams).reviewed ?? "");
  const backIssue = back ? openIssue(store, back.id) : null;
  const reviewed = backIssue?.status === "draft" && isReviewerOf(store, user.id, backIssue.id) ? back : null;
  const today = cairoDay();
  const { now, waiting, news } = homeFor(store, user, today);
  const late = can(user, "seeOverdue") ? overdue(store, today) : isManagerOfAnyone(store, user) ? overdue(store, today, user.hr_id) : [];
  // TR-22: the certificates of the others this person may see that have expired or expire soon; their own are in the news.
  const expiring = expiringCertificates(store, user, today).filter((c) => c.user_id !== user.id);
  // A Quality Approver has these in the list above already.
  const periodic = can(user, "manageDocuments") && !can(user, "approveQuality") ? dueForReview(store, today) : [];
  const first = user.name.split(" ")[0];
  const begin = startsFor(store, user);
  const starts = [
    ...begin.documents,
    // A recall is rare and never started by chance: it is on Quality.
    ...begin.quality.filter((s) => s.href !== "/navigator/recall/new"),
    { href: "/how-to", name: "How do I…?", about: "Short steps, in Arabic and English" },
  ];
  // GEN-12: offered to whoever may report into a log.
  const reports = begin.quality.some((s) => /\/(deviations|complaints|nonconformance|change-control|issues)\/new$/.test(s.href));

  return (
    <>
      <PageHead
        eyebrow={showDate(today)}
        title={
          now.length ? (
            <>
              {countOf(now.length, "thing")} to do, <em>{first}.</em>
            </>
          ) : (
            <>
              All done, <em>{first}.</em>
            </>
          )
        }
      />

      {reviewed ? (
        <p className="note" role="status">
          Your review of {reviewed.code} {reviewed.title} is recorded. Everyone has answered, and it went back to its author with the comments.
        </p>
      ) : null}
      {now.length ? <Tasks rows={now.slice(0, SHOWN)} today={today} /> : <p className="lead">Nothing waits for you.</p>}
      {now.length > SHOWN ? (
        <details className="fold">
          <summary>{countOf(now.length - SHOWN, "more thing")} to do</summary>
          <Tasks rows={now.slice(SHOWN)} today={today} />
        </details>
      ) : null}

      <form className="find" role="search" action="/documents">
        <input type="search" name="q" maxLength={200} placeholder="Find an SOP or a form: its code, its title or words inside it" aria-label="Find a document" required />
        <button className="btn" type="submit">
          Find
        </button>
      </form>

      <nav className="starts" aria-label="Start something">
        {starts.map((s) => (
          <Link key={s.href} href={s.href}>
            <b>{s.name}</b>
            <span>{s.about}</span>
          </Link>
        ))}
      </nav>
      {reports ? <WhatIsThis action={whatIsThisAction} claude={hasClaude()} /> : null}

      <div className="folds">
        {news.length ? (
          <details className="fold">
            <summary>News ({news.length})</summary>
            <Lines rows={news} today={today} />
            <ActionForm action={removeItemsAction}>
              {news.map((n) => (
                <input key={n.key} type="hidden" name="item" value={n.key} />
              ))}
              <button className="btn ghost small" type="submit">
                I have read these
              </button>
            </ActionForm>
          </details>
        ) : null}
        {waiting.length ? (
          <details className="fold">
            <summary>Waiting for others ({waiting.length})</summary>
            <Lines rows={waiting} today={today} />
          </details>
        ) : null}
        {late.length ? (
          <details className="fold">
            <summary>{can(user, "seeOverdue") ? "Late training, everyone" : "Late training in your team"} ({late.length})</summary>
            <Table
              rows={late}
              keyOf={(r) => r.id}
              empty=""
              columns={[
                { label: "Person", width: "30%", cell: (r) => r.name },
                { label: "Training", cell: (r) => r.title },
                { label: "Was due", width: "9rem", cell: (r) => showDate(r.due_on) },
              ]}
            />
          </details>
        ) : null}
        {expiring.length ? (
          <details className="fold">
            <summary>
              {can(user, "seeOverdue") ? "Certificates that expire, everyone" : "Certificates that expire in your team"} ({expiring.length})
            </summary>
            <p className="small">Expired, or expiring within {CERT_WARN_DAYS} days. Passing the yearly refresher gives a new certificate.</p>
            <Table
              rows={expiring}
              keyOf={(c) => c.id}
              empty=""
              columns={[
                { label: "Person", width: "30%", cell: (c) => c.name },
                { label: "Training", cell: (c) => (<Link href={`/training/certificate/${c.number}`}>{subjectName(c)}: {c.title}</Link>) },
                { label: "Valid until", width: "11rem", cell: (c) => (c.expired ? <Tag kind="overdue">{`Expired ${showDate(c.valid_until)}`}</Tag> : showDate(c.valid_until)) },
              ]}
            />
          </details>
        ) : null}
        {periodic.length ? (
          <details className="fold">
            <summary>Documents to review again within 60 days ({periodic.length})</summary>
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
          </details>
        ) : null}
      </div>
    </>
  );
}

function Due({ item, today }: { item: TodoItem; today: string }) {
  if (!item.due) return item.urgent ? <Tag kind="overdue">Now</Tag> : null;
  return item.due < today ? <Tag kind="overdue">Late, {showDate(item.due)}</Tag> : <span className="small muted">By {showDate(item.due)}</span>;
}

/** One line for each thing to do: what it is, what is asked, by when, and one button that goes straight to it. */
function Tasks({ rows, today }: { rows: Task[]; today: string }) {
  return (
    <ul className="tasks">
      {rows.map((t) => (
        <li key={t.key}>
          <div>
            <b>{t.title}</b>
            {t.detail ? <span>{t.detail}</span> : null}
          </div>
          <Due item={t} today={today} />
          {t.href ? (
            <Link className="btn" href={t.href} aria-label={`${t.verb}: ${t.title}`}>
              {t.verb}
            </Link>
          ) : (
            <ActionForm action={removeItemsAction} className="one">
              <input type="hidden" name="item" value={t.key} />
              <button className="btn ghost" type="submit">
                Done
              </button>
            </ActionForm>
          )}
        </li>
      ))}
    </ul>
  );
}

function Lines({ rows, today }: { rows: TodoItem[]; today: string }) {
  return (
    <ul className="tasks">
      {rows.map((t) => (
        <li key={t.key}>
          <div>
            {t.href && t.href !== "/" ? (
              <Link href={t.href}>
                <b>{t.title}</b>
              </Link>
            ) : (
              <b>{t.title}</b>
            )}
            {t.detail ? <span>{t.detail}</span> : null}
          </div>
          <Due item={t} today={today} />
        </li>
      ))}
    </ul>
  );
}
