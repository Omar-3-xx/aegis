import Link from "next/link";
import { CAUSES, CLASSES, lastReview, listDeviations, LOG_PAPER, reviewDue, trendOf, TYPES } from "@/lib/deviation";
import { isQuality } from "@/lib/quality-record";
import { addMonths, cairoDay, showDate } from "@/lib/time";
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

export const metadata = { title: "Deviation Log" };

/** DV-12: one log of every deviation, from which each person sees the ones they take part in. The QA Manager reviews it every month. */
export default async function Deviations({ searchParams }: { searchParams: Promise<Asked & { review?: string }> }) {
  const user = await requireUser();
  const store = db();
  const p = await searchParams;
  const asked = readAsked(p, CLASSES);
  const rows = listDeviations(store, user, { view: asked.view, q: asked.q, class: asked.weight });
  return (
    <RecordLog
      kind="deviation"
      title="Deviation Log"
      rows={rows}
      asked={asked}
      weights={CLASSES}
      weightName="Class"
      weightOf={(r) => (r.class ? CLASSES[r.class.class] : r.dev.planned ? "Planned, to be approved" : "Not classified yet")}
      about={(r) => `${r.dev.planned ? "Planned. " : ""}${TYPES[r.dev.type].split(",")[0]}. ${r.department_name}. ${r.dev.planned ? `To start on ${showDate(r.dev.happened_on)}` : `Found on ${showDate(cairoDay(r.dev.found_at))}`}${r.dueOn ? `. To close by ${showDate(r.dueOn)}` : ""}`}
      add={isQuality(user) ? "Report a deviation" : null}
    >
      {can(user, "manageIssues") ? <Review open={p.review === "1"} /> : null}
    </RecordLog>
  );

  function Review({ open }: { open: boolean }) {
    const last = lastReview(store);
    const due = reviewDue(store);
    const today = cairoDay();
    const t = trendOf(listDeviations(store, user, { view: "all" }), addMonths(today, -1), today, today);
    const list = (names: string[]) => names.join(", ") || "None";
    const tally = (counts: Record<string, number | undefined>, names: Record<string, string>) => Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${names[k] ?? k} ${n}`).join(", ") || "None";
    return (
      <>
        <p>
          {last ? `The log was last reviewed on ${showDate(last.on)}, by ${last.by}. ` : "The QA Manager reviews the log every month. "}
          {due ? <>The next review is due on <Day on={due} late={due < today} />. </> : null}
          <Link href="/navigator/reports/deviation-log">Print the log, {LOG_PAPER.code}</Link>
        </p>
        {due && can(user, "approveQuality") ? (
          <details className="panel noprint" open={open} style={{ marginBottom: 14 }}>
            <summary>Review the log</summary>
            <Facts
              items={[
                ["Reported in the last month", countOf(t.opened, "deviation")],
                ["By class", tally(t.byClass, CLASSES)],
                ["By department", tally(t.byDepartment, {})],
                ["By root cause", tally(t.byCause, CAUSES)],
                ["Open", list(t.open)],
                ["Open beyond their due date", t.overdue.length ? `${list(t.overdue)}. Each is reported with its reason` : "None"],
                ["Repeats", t.repeats.length ? `${list(t.repeats)}. A repeat is raised one class and needs a CAPA` : "None"],
                ["The same cause in more than one department", t.spread.length ? `${t.spread.map((s) => `${CAUSES[s.cause]}: ${s.departments.join(", ")}`).join("; ")}. Each is to be raised as a preventive action` : "None"],
              ]}
            />
            <div style={{ height: 12 }} />
            <ActionForm action={reviewLogAction}>
              <Long name="note" label="What the review found, and what is done about it" hint="What is shown above is kept with the review." rows={3} required />
              <ClaudeDraft action={draftReviewAction.bind(null, "deviation")} label="Draft the note with Claude" intro="Claude drafts the note from the figures shown above, which are all that is sent. You check each against the log, add what you know, and record the review." />
              <Send>Record the review</Send>
            </ActionForm>
          </details>
        ) : null}
      </>
    );
  }
}
