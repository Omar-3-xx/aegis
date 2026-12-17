import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { copyNo, distributionOf, seesCopies } from "@/lib/copies";
import { codeWithVersion, effectiveIssue, getDocument, pad } from "@/lib/documents";
import { showDate, showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { PrintButton } from "@/ui/client";
import { Facts, PageHead, PrintHead, Table } from "@/ui/ui";
import { recordCopiesPrint } from "../../../copies/actions";

export const metadata = { title: "Distribution list" };

const Line = () => <span className="ink-line">&nbsp;</span>;

/** PC-03: QAS001-F02, the distribution and withdrawal list of the issue in use, with the lines signed in ink while paper is the official record. */
export default async function DistributionList({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  const store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  const issue = doc ? effectiveIssue(store, doc.id) : null;
  if (!doc || !issue) notFound();
  if (!seesCopies(user)) redirect("/documents/copies");
  const rows = distributionOf(store, issue.id);
  return (
    <>
      <PrintHead title={`QAS001-F02 Distribution and withdrawal, ${doc.code}`} by={user.name} />
      <PageHead eyebrow="QAS001-F02" code={codeWithVersion(doc, issue.issue_no)} title="Distribution and withdrawal list">
        <p className="acts noprint" style={{ marginTop: 14 }}>
          <PrintButton record={recordCopiesPrint.bind(null, doc.code, "the distribution list (QAS001-F02)")} />
          <Link href={`/documents/${doc.code}/copies`}>Back to the copies</Link>
        </p>
      </PageHead>
      <Facts items={[["Title", doc.title], ["Issue", pad(issue.issue_no, 2)], ["Effective from", showDate(issue.effective_date)], ["Copies given", String(rows.length)]]} />
      <div style={{ height: 18 }} />
      <Table
        rows={rows}
        keyOf={(r) => r.copy.id}
        empty="No copy of this issue is given yet."
        columns={[
          { label: "Copy No.", width: "8%", cell: (r) => <b>{copyNo(r.copy)}</b> },
          { label: "Department", width: "19%", cell: (r) => <>{r.copy.department_name} ({r.copy.department})<div className="small muted">{r.copy.place}</div></> },
          { label: "Name", width: "16%", cell: (r) => r.copy.holder },
          { label: "Received: signature and date", width: "21%", cell: (r) => <><Line />{r.received ? <div className="small">In AEGIS: {showTime(r.received.at)}</div> : null}</> },
          { label: "Old copy", width: "14%", cell: (r) => (r.old ? `No. ${copyNo(r.old)}, issue ${pad(r.old.issue_no, 2)}` : "None") },
          { label: "Old copy collected: signature and date", width: "22%", cell: (r) => (r.old ? <><Line />{r.collected ? <div className="small">In AEGIS: {r.collected.by}, {showDate(r.collected.on_day)}</div> : r.old.stand === "lost" ? <div className="small">In AEGIS: reported lost</div> : null}</> : "") },
        ]}
      />
      <p className="small muted" style={{ marginTop: 18 }}>Paper period: the list signed in ink is the official record. Every time is Cairo time.</p>
    </>
  );
}
