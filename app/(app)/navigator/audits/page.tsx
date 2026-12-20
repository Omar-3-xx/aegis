import Link from "next/link";
import { planOf, plans } from "@/lib/audit-plan";
import { aboutAudit, lastReview, listAudits, LOG_PAPER, readsFindings, reviewDue, reviewOf, TYPES } from "@/lib/audit-record";
import { isQuality } from "@/lib/quality-record";
import { cairoDay, showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { draftReviewAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ClaudeDraft } from "@/ui/claude-draft";
import { AUDITS } from "@/server/modules";
import { countGrades } from "@/ui/audit-parts";
import { ActionForm } from "@/ui/client";
import { Day, Long, Send } from "@/ui/quality-forms";
import { readAsked, RecordLog, type Asked } from "@/ui/quality-list";
import { Facts } from "@/ui/ui";
import { reviewAuditLogAction } from "./actions";

export const metadata = { title: "Audit Log" };

/** AU-10: one log of every audit and inspection, from which each person sees the ones they take part in. Quality reviews it every month. */
export default async function Audits({ searchParams }: { searchParams: Promise<Asked & { review?: string }> }) {
  const user = await requireUser();
  const store = db();
  const p = await searchParams;
  const asked = readAsked(p, TYPES);
  const rows = listAudits(store, user, { view: asked.view, q: asked.q, type: asked.weight });
  return (
    <RecordLog
      kind="audit"
      title="Audit Log"
      rows={rows}
      asked={asked}
      weights={TYPES}
      weightName="Type"
      weightOf={(r) => (r.step("closing") && readsFindings(user, r) ? `Findings: ${countGrades(r.standing).toLowerCase()}` : "")}
      about={(r) => `${aboutAudit(r)}. ${r.audit.type === "inspection" ? `Followed by ${r.owner}` : r.lead ? `Led by ${r.lead.name}` : "No lead auditor yet"}`}
      add={isQuality(user) ? "New audit" : null}
    >
      {can(user, "readEveryIssue") ? <Programme /> : null}
      {isQuality(user) ? <Review open={p.review === "1"} /> : null}
    </RecordLog>
  );

  function Programme() {
    const year = Number(cairoDay().slice(0, 4));
    const plan = planOf(store, year) ?? plans(store)[0] ?? null;
    return (
      <p>
        {plan ? <><Link href={`${AUDITS}/plan?year=${plan.year}`}>The plan of {plan.year}</Link> is {plan.approved_at ? "approved" : "being written"}.</> : <>No yearly plan is written yet. <Link href={`${AUDITS}/plan`}>See the plan</Link></>}
      </p>
    );
  }

  function Review({ open }: { open: boolean }) {
    const last = lastReview(store);
    const due = reviewDue(store);
    const found = reviewOf(store, listAudits(store, user, { view: "all" }), cairoDay());
    const list = (names: string[]) => names.join(", ") || "None";
    return (
      <>
        <p>
          {last ? `The log was last reviewed on ${showDate(last.on)}, by ${last.by}. ` : "The log is reviewed every month, once the first report is approved. "}
          {due ? <>The next review is due on <Day on={due} late={due < cairoDay()} />. </> : null}
          <Link href="/navigator/reports/audit-findings">Print the log of findings, {LOG_PAPER.code}</Link>
        </p>
        {due ? (
          <details className="panel noprint" open={open} style={{ marginBottom: 14 }}>
            <summary>Review the log</summary>
            <Facts
              items={[
                ["Open", countOf(found.open, "audit")], ["Findings not closed", String(found.findings)], ["With something late", list(found.late)], ["Overdue actions of their CAPAs", list(found.overdueActions)],
              ]}
            />
            <div style={{ height: 12 }} />
            <ActionForm action={reviewAuditLogAction}>
              <Long name="note" label="What the review found, and what is done about it" hint="Tell the owners of what is late. What is shown above is kept with the review." rows={3} required />
              <ClaudeDraft action={draftReviewAction.bind(null, "audit")} label="Draft the note with Claude" intro="Claude drafts the note from the figures shown above, which are all that is sent. You check each against the log, add what you know, and record the review." />
              <Send>Record the review</Send>
            </ActionForm>
          </details>
        ) : null}
      </>
    );
  }
}
