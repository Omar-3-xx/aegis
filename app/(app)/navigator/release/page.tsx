import Link from "next/link";
import { listReports, monthOfReports, STAGES } from "@/lib/nonconformance";
import { mayWrite } from "@/lib/issue-manager";
import { isQuality, seenRecord } from "@/lib/quality-record";
import { DECISIONS, delegatesOf, holdsStanding, lastReview, listReleases, monthOfReleases, reviewDue, type DecisionKind } from "@/lib/release";
import { cairoDay, MONTHS, showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { draftReviewAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { ClaudeDraft } from "@/ui/claude-draft";
import { NONCONFORMANCE, RELEASES } from "@/server/modules";
import { ActionForm } from "@/ui/client";
import { Day, Long, Send } from "@/ui/quality-forms";
import { readAsked, RecordLog, type Asked } from "@/ui/quality-list";
import { quantityOf } from "@/ui/release-parts";
import { clock } from "@/ui/step-parts";
import { Facts } from "@/ui/ui";
import { reviewReportAction } from "./actions";

export const metadata = { title: "Release Register" };

const WEIGHTS: Record<DecisionKind | "open", string> = { open: "Not decided yet", ...DECISIONS };

/** RL-12: one register of every batch received, from quarantine to saleable stock. Quality reviews the month's report. */
export default async function Releases({ searchParams }: { searchParams: Promise<Asked & { review?: string }> }) {
  const user = await requireUser();
  const store = db();
  const p = await searchParams;
  const asked = readAsked(p, WEIGHTS);
  const rows = listReleases(store, user, { view: asked.view, q: asked.q, decision: asked.weight });
  const delegates = delegatesOf(store).filter((d) => !d.ended_at);
  const held = holdsStanding(store).filter((h) => seenRecord(store, user, "release", h.id));
  return (
    <RecordLog
      kind="release"
      title="Release Register"
      rows={rows}
      asked={asked}
      weights={WEIGHTS}
      weightName="Decision"
      weightOf={(r) => (r.hold ? "On hold" : r.decision ? `${DECISIONS[r.decision.decision].split(" ")[0]}${r.decision.delegate ? ", by the QA delegate" : ""}` : "")}
      about={(r) => `${quantityOf(r.batch.quantity, r.batch.unit)} from ${r.batch.maker}. Arrived ${clock(r.batch.arrived_at)}`}
      add={mayWrite(user) ? "Receive a batch" : null}
    >
      <p>
        {delegates.length ? <>QA delegate{delegates.length > 1 ? "s" : ""}: {delegates.map((d) => d.name).join(", ")}. </> : "No QA delegate is named. "}
        <Link href={`${RELEASES}/delegates`}>QA delegates</Link>
        {" · "}
        <Link href={NONCONFORMANCE}>Non-conformance reports</Link>
      </p>
      {held.length ? (
        <p className="note">
          <b>Released stock on hold:</b>{" "}
          {held.map((h, i) => <span key={h.id}>{i ? "; " : ""}<Link href={`${RELEASES}/${h.number}?tab=stock`}>{h.number}</Link> {h.title}, since {clock(h.at)}</span>)}. A Quality Approver lifts each hold, or reports it on a non-conformance report.
        </p>
      ) : null}
      {isQuality(user) && can(user, "manageIssues") ? <Review open={p.review === "1"} /> : null}
    </RecordLog>
  );

  function Review({ open }: { open: boolean }) {
    const last = lastReview(store);
    const due = reviewDue(store);
    const today = cairoDay();
    const month = today.slice(0, 7);
    const r = monthOfReleases(listReleases(store, user, { view: "all" }), month);
    const n = monthOfReports(listReports(store, user, { view: "all" }), month);
    const list = (names: string[]) => names.join(", ") || "None";
    const days = r.times.length ? `${r.times.map((t) => `${t.number}, ${countOf(t.days, "day")}`).join("; ")}` : "None decided yet";
    return (
      <>
        <p>
          {last ? `The report was last reviewed on ${showDate(last.on)}, by ${last.by}. ` : "The report of releases and non-conformances is reviewed every month. "}
          {due ? <>The next review is due on <Day on={due} late={due < today} />. </> : null}
          <Link href="/navigator/reports/release-log">Print the register</Link>
        </p>
        {due ? (
          <details className="panel noprint" open={open} style={{ marginBottom: 14 }}>
            <summary>Review the report of {MONTHS[Number(month.slice(5)) - 1]} {month.slice(0, 4)}</summary>
            <Facts
              items={[
                ["Released", list(r.released)], ["Rejected", list(r.rejected)], ["Held", list(r.held)], ["From arrival to the decision", days],
                ["Not yet ended", `${countOf(r.open, "batch", "batches")}${r.late.length ? `. Late: ${list(r.late)}` : ""}`],
                ["Non-conformance reports opened", n.opened ? `${n.opened}: ${Object.entries(n.byStage).map(([s, k]) => `${STAGES[s as keyof typeof STAGES].toLowerCase()} ${k}`).join(", ")}` : "None"],
                ["By product", Object.entries(n.byProduct).map(([prod, k]) => `${prod} ${k}`).join(", ") || "None"],
                ["Non-conformance reports open", `${list(n.open)}${n.late.length ? `. Late: ${list(n.late)}` : ""}`],
              ]}
            />
            <div style={{ height: 12 }} />
            <ActionForm action={reviewReportAction}>
              <Long name="note" label="What the review found, and what is done about it" hint="Look for one manufacturer or product that comes back: a repeat is raised with the manufacturer and may open a CAPA. What is shown above is kept with the review." rows={3} required />
              <ClaudeDraft action={draftReviewAction.bind(null, "release")} label="Draft the note with Claude" intro="Claude drafts the note from the figures shown above, which are all that is sent. You check each against the log, add what you know, and record the review." />
              <Send>Record the review</Send>
            </ActionForm>
          </details>
        ) : null}
      </>
    );
  }
}
