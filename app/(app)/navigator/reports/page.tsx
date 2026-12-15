import Link from "next/link";
import { reportsFor } from "@/lib/reports";
import { db, requireUser } from "@/server/context";
import { No, Section } from "@/ui/bar";
import { Table } from "@/ui/ui";

export const metadata = { title: "Reports" };

/** NV-08: the reports this person's role may run. */
export default async function Reports() {
  const user = await requireUser();
  return (
    <Section title="Reports">
      <Table
        rows={reportsFor(db(), user).map((r, i) => ({ ...r, no: i + 1 }))}
        keyOf={(r) => r.id}
        empty=""
        columns={[
          { label: "No.", width: "4rem", cell: (r) => <No n={r.no} /> },
          { label: "Report", width: "34%", cell: (r) => <Link href={`/navigator/reports/${r.id}`}><b>{r.title}</b></Link> },
          { label: "What it shows", cell: (r) => r.about },
        ]}
      />
    </Section>
  );
}
