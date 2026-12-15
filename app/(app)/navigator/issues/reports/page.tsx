import Link from "next/link";
import { reportsFor } from "@/lib/reports";
import { db, requireUser } from "@/server/context";
import { No, Section } from "@/ui/bar";
import { Table } from "@/ui/ui";

export const metadata = { title: "Issue Reports" };

/** IM-11: the reports of the Issue Manager. They are in the Reports of the Navigator too. */
export default async function IssueReports() {
  const user = await requireUser();
  return (
    <Section title="Issue Reports">
      <Table
        rows={reportsFor(db(), user, "Issue Manager").map((r, i) => ({ ...r, no: i + 1 }))}
        keyOf={(r) => r.id}
        empty="There is no issue to report on yet."
        columns={[
          { label: "No.", width: "4rem", cell: (r) => <No n={r.no} /> },
          { label: "Report", width: "34%", cell: (r) => <Link href={`/navigator/issues/reports/${r.id}`}><b>{r.title}</b></Link> },
          { label: "What it shows", cell: (r) => r.about },
        ]}
      />
      <p className="small muted">To print one issue with its journal and its actions, open it and press Print Summary.</p>
    </Section>
  );
}
