import { redirect } from "next/navigation";
import { issueName, mayWrite, seenIssue } from "@/lib/issue-manager";
import { STOCK_ROWS } from "@/lib/nonconformance";
import { isQuality, nextNumber, seenRecord } from "@/lib/quality-record";
import { batchOf } from "@/lib/release";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { NONCONFORMANCE } from "@/server/modules";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { StartFromFile } from "@/ui/fill-from-file";
import { MoreRows } from "@/ui/issue-forms";
import { Send, Short } from "@/ui/quality-forms";
import { ReportFields, StageTable, StockFields } from "@/ui/release-parts";
import { openReportAction } from "../actions";

export const metadata = { title: "Report a non-conformance" };

/** RL-09: Quality opens a report it found itself, and whoever receives a delivery opens one from its batch file; everyone else reports what they saw (RP-01). */
export default async function NewReport({ searchParams }: { searchParams: Promise<{ release?: string; issue?: string }> }) {
  const user = await requireUser();
  if (!mayWrite(user)) redirect(NONCONFORMANCE);
  const store = db();
  const quality = isQuality(user);
  const p = await searchParams;
  const releaseId = Number(p.release);
  const release = Number.isInteger(releaseId) && releaseId > 0 ? seenRecord(store, user, "release", releaseId) : null;
  if (!quality && !release) redirect("/report");
  const b = release ? batchOf(store, release.id) : null;
  const issueNo = Number(p.issue);
  const issue = quality && Number.isInteger(issueNo) && issueNo > 0 ? seenIssue(store, user, issueNo) : null;
  return (
    <Section title="Report a non-conformance">
      <p>
        Set the stock apart first: label it Not for sale and move it to its area. Then report it here, the same working day.{" "}
        {release ? `It starts from ${release.number}. ` : ""}
        {issue ? `It starts from ${issueName(issue)}, and both records name each other. ` : ""}Its number will be{" "}
        <span style={{ whiteSpace: "nowrap" }}>{nextNumber(store, "nonconformance", cairoDay())}</span>.
      </p>
      <p className="note">
        <b>A pack that may be falsified</b> is locked away at once, its sale is suspended, and the Authority is told the same day. Nothing of it is ever returned to the market.
      </p>
      <details className="panel">
        <summary>Where it can be found, with examples</summary>
        <StageTable />
      </details>
      <ActionForm action={openReportAction}>
        {issue ? <input type="hidden" name="issue" value={issue.id} /> : null}
        <StartFromFile skip={["owner", "number"]} />
        <ReportFields store={store} release={release?.number} start={b ?? undefined} asks="new" />
        <h3>The stock set apart</h3>
        <MoreRows
          add="Add another batch"
          rows={Array.from({ length: STOCK_ROWS }, (_, n) => (
            <StockFields key={n} no={n} s={n === 0 && b ? { batch: b.batch, quantity: b.quantity, unit: b.unit, expiry: b.expiry } : undefined} required={n === 0} />
          ))}
        />
        <p className="small muted">Each batch once. Up to {STOCK_ROWS} here; more are added on the report.</p>
        {quality ? (
          <details className="panel">
            <summary>It already has a number on paper</summary>
            <Short name="number" label="Its number" hint="Such as NCR-2026-001. It is kept as it is. Left empty, AEGIS gives the next one." max={20} />
          </details>
        ) : null}
        <Send>Report it</Send>
      </ActionForm>
    </Section>
  );
}
