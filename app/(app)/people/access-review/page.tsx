import Link from "next/link";
import { CONFIRM_WORKING_DAYS, confirmersNow, linesOf, listAccessReviews, nextReviewDue, openAccessReview } from "@/lib/access-review";
import { num } from "@/lib/settings";
import { cairoDay, showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireAny } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Day } from "@/ui/quality-forms";
import { PageHead, Section, Table, Tag } from "@/ui/ui";
import { startReviewAction } from "./actions";

export const metadata = { title: "Access reviews" };

export default async function AccessReviews() {
  const user = await requireAny("manageUsers", "readAudit");
  const store = db();
  const reviews = listAccessReviews(store);
  const open = openAccessReview(store);
  const due = nextReviewDue(store);
  const late = !open && due < cairoDay();
  const months = num(store, "P-10");
  const confirmers = open ? [] : confirmersNow(store);
  const waiting = confirmers.filter((c) => !c.canSign);

  return (
    <>
      <PageHead
        eyebrow="Access · AC-13 to AC-15"
        title={
          <>
            The access review, <em>every {countOf(months, "month")}</em>
          </>
        }
        lead={`A System Administrator starts it. Each line manager then confirms, with their own password, that each of their staff holds the right access, or says what must change, within ${CONFIRM_WORKING_DAYS} working days. Quality confirms the people with no line manager in AEGIS. A System Administrator records what was done for each change, and a Quality Approver signs the review closed.`}
      >
        <p className="small" style={{ marginTop: 10 }}>
          <Link href="/people">Back to people</Link>
        </p>
      </PageHead>

      {open ? (
        <p className="note">
          <b>{open.number} is open.</b> <Link href={`/people/access-review/${open.id}`}>Open it</Link>
        </p>
      ) : (
        <Section title="The next review">
          <p>
            Due <Day on={due} late={late} />. {reviews.length ? `Every ${countOf(months, "month")} from the start of the last one (P-10).` : "No access review has been held in AEGIS yet."}
          </p>
          <p>
            <b>
              {confirmers.length - waiting.length} of {countOf(confirmers.length, "confirmer")} can sign today.
            </b>{" "}
            {waiting.length
              ? `${countOf(waiting.length, "has", "have")} not set a password yet, so cannot sign until they do: ${countOf(waiting.reduce((n, c) => n + c.staff, 0), "person", "people")} wait on them.`
              : "Every confirmer has set their password."}
          </p>
          {waiting.length ? (
            <details className="fold">
              <summary>Who has no password yet</summary>
              <ul>
                {waiting.map((c) => (
                  <li key={c.name}>
                    {c.name}, {countOf(c.staff, "person", "people")} to confirm
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {can(user, "manageUsers") ? (
            <ActionForm action={startReviewAction} className="acts">
              <button className="btn" type="submit">
                Start the access review
              </button>
            </ActionForm>
          ) : null}
        </Section>
      )}

      <Section title="Every review" count={countOf(reviews.length, "review")}>
        <Table
          rows={reviews}
          keyOf={(r) => r.id}
          empty="No access review yet."
          columns={[
            { label: "Review", width: "9rem", cell: (r) => <Link className="id" href={`/people/access-review/${r.id}`}>{r.number}</Link> },
            { label: "Started", cell: (r) => <>{showDate(r.started_on)}<div className="small muted">by {r.starter}</div></> },
            { label: "Accounts", width: "7rem", cell: (r) => linesOf(store, r.id).length },
            {
              label: "State",
              width: "14rem",
              cell: (r) =>
                r.closed_at ? (
                  <>
                    <Tag kind="closed">Closed</Tag>
                    <div className="small muted">{showDate(cairoDay(r.closed_at))}, by {r.closer}</div>
                  </>
                ) : (
                  <>
                    <Tag kind="open">Open</Tag>
                    <div className="small muted">Confirm by <Day on={r.due_on} late={r.due_on < cairoDay()} /></div>
                  </>
                ),
            },
          ]}
        />
      </Section>
    </>
  );
}
