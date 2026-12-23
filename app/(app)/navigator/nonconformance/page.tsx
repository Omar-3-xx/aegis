import Link from "next/link";
import { isQuality } from "@/lib/quality-record";
import { listReports, stockSaid, STAGES } from "@/lib/nonconformance";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { RELEASES } from "@/server/modules";
import { readAsked, RecordLog, type Asked } from "@/ui/quality-list";
import { clock } from "@/ui/step-parts";

export const metadata = { title: "Non-conformance Register" };

/** RL-12: one register of every product found to fail a requirement, and of the stock it sets apart. Its month is reviewed with the release report. */
export default async function Reports({ searchParams }: { searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const store = db();
  const asked = readAsked(await searchParams, STAGES);
  const rows = listReports(store, user, { view: asked.view, q: asked.q, stage: asked.weight });
  return (
    <RecordLog
      kind="nonconformance"
      title="Non-conformance Register"
      rows={rows}
      asked={asked}
      weights={STAGES}
      weightName="Where it was found"
      weightOf={(r) => STAGES[r.report.stage]}
      about={(r) => `${r.report.product}. ${stockSaid(r.stock) || "No stock listed"}. Found ${clock(r.report.found_at)}`}
      add={isQuality(user) ? "Report a non-conformance" : null}
    >
      <p>
        Whoever finds that a product fails a requirement sets it apart and reports it the same working day. The month is reviewed with the <Link href={`${RELEASES}?review=1`}>release report</Link>.
        {can(user, "readEveryIssue") ? <> <Link href="/navigator/reports/nonconforming-stock">Statement of non-conforming stock</Link></> : null}
      </p>
    </RecordLog>
  );
}
