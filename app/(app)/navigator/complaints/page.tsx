import Link from "next/link";
import { CLASSES, lastReview, listComplaints, LOG_PAPER, reviewDue, reviewOf } from "@/lib/complaint";
import { isQuality } from "@/lib/quality-record";
import { cairoDay, showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { draftReviewAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ClaudeDraft } from "@/ui/claude-draft";
import { ActionForm } from "@/ui/client";
import { Day, Long, Send } from "@/ui/quality-forms";
import { readAsked, RecordLog, type Asked } from "@/ui/quality-list";
import { Facts } from "@/ui/ui";
import { reviewLogAction } from "./actions";

export const metadata = { title: "Complaint Log" };

/** CP-09: one log of every complaint, from which each person sees the ones they take part in. CP-08: Quality reviews it every month. */
export default async function Complaints({ searchParams }: { searchParams: Promise<Asked & { review?: string }> }) {
  const user = await requireUser();
  const store = db();
  const p = await searchParams;
  const asked = readAsked(p, CLASSES);
  const rows = listComplaints(store, user, { view: asked.view, q: asked.q, class: asked.weight });
  return (
    <RecordLog
      kind="complaint"
      title="Complaint Log"
      rows={rows}
      asked={asked}
      weights={CLASSES}
      weightName="Class"
      weightOf={(r) => (r.class ? CLASSES[r.class.class] : r.complaint.urgent ? "May be dangerous" : "Not classified yet")}
      about={(r) => `${[r.complaint.product, r.complaint.batch ? `batch ${r.complaint.batch}` : ""].filter(Boolean).join(", ")}. Received on ${showDate(cairoDay(r.complaint.received_at))}`}
      add={isQuality(user) ? "New complaint" : null}
    >
      {can(user, "manageIssues") ? <Review open={p.review === "1"} /> : null}
    </RecordLog>
  );

  function Review({ open }: { open: boolean }) {
    const last = lastReview(store);
    const due = reviewDue(store);
    const found = reviewOf(listComplaints(store, user, { view: "all" }));
    const list = (names: string[]) => names.join(", ") || "None";
    return (
      <>
        <p>
          {last ? `The log was last reviewed on ${showDate(last.on)}, by ${last.by}. ` : "The log is reviewed every month. "}
          {due ? <>The next review is due on <Day on={due} late={due < cairoDay()} />. </> : null}
          <Link href="/navigator/reports/complaint-log">Print the log, {LOG_PAPER.code}</Link>
        </p>
        {due ? (
          <details className="panel noprint" open={open} style={{ marginBottom: 14 }}>
            <summary>Review the log</summary>
            <Facts
              items={[
                ["Open", countOf(found.open, "complaint")], ["With something late", list(found.late)], ["Open beyond 30 days", found.overThirty.length ? `${list(found.overThirty)}. Each has its reason and a new date in its record` : "None"],
                ["Came back", found.repeated.length ? `${list(found.repeated)}. The same defect on one product opens a CAPA` : "None"],
              ]}
            />
            <div style={{ height: 12 }} />
            <ActionForm action={reviewLogAction}>
              <Long name="note" label="What the review found, and what is done about it" hint="Look as well for one batch, manufacturer or distributor that comes back. What is shown above is kept with the review." rows={3} required />
              <ClaudeDraft action={draftReviewAction.bind(null, "complaint")} label="Draft the note with Claude" intro="Claude drafts the note from the figures shown above, which are all that is sent. You check each against the log, add what you know, and record the review." />
              <Send>Record the review</Send>
            </ActionForm>
          </details>
        ) : null}
      </>
    );
  }
}
