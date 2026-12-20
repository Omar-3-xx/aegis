import Link from "next/link";
import { CONFIRM_WORKING_DAYS, linesOf, listAccessReviews, nextReviewDue, openAccessReview } from "@/lib/access-review";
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
