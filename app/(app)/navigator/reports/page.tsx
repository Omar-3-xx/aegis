import Link from "next/link";
import { reportsFor } from "@/lib/reports";
import { db, requireUser } from "@/server/context";
import { Section } from "@/ui/bar";
import { Table } from "@/ui/ui";

export const metadata = { title: "Reports" };

/** NV-08: the reports this person's role may run. */
export default async function Reports() {
  const user = await requireUser();
  return (
    <Section title="Reports">
      <Table
        rows={reportsFor(db(), user)}
        keyOf={(r) => r.id}
        empty=""
        columns={[
          { label: "Report", width: "34%", cell: (r) => <Link href={`/navigator/reports/${r.id}`}><b>{r.title}</b></Link> },
          { label: "What it shows", cell: (r) => r.about },
        ]}
      />
    </Section>
  );
}
