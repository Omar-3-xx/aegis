import Link from "next/link";
import { CHANGE_LABELS, recentChanges } from "@/lib/changes";
import { cairoDay, showDate } from "@/lib/time";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { RefreshButton } from "@/ui/refresh";
import { Section } from "@/ui/bar";
import { PrintHead, Table, Tag } from "@/ui/ui";

export const metadata = { title: "Document changes" };

const SPANS = [30, 90, 365] as const;

/** NV-07: what took effect, was reviewed or was withdrawn lately. */
export default async function Changes({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const user = await requireUser();
  const asked = Number((await searchParams).days);
  const days = (SPANS as readonly number[]).includes(asked) ? asked : 30;
  const rows = recentChanges(db(), user, days);
  const today = cairoDay();
  return (
    <>
      <PrintHead title={`Document changes, the last ${days} days`} by={user.name} />
      <nav className="tabbar" aria-label="How far back">
        {SPANS.map((n) => (
          <Link key={n} href={`/navigator/changes?days=${n}`} aria-current={n === days ? "page" : undefined}>
            {n === 365 ? "The last year" : `The last ${n} days`}
          </Link>
        ))}
      </nav>
      <Section title="Document Changes" count={countOf(rows.length, "change")} tools={<RefreshButton />}>
        <Table
          rows={rows}
          keyOf={(r) => r.key}
          empty="No controlled document changed in this time."
          columns={[
            { label: "On", width: "8rem", cell: (r) => showDate(r.on) },
            { label: "Change", width: "11rem", cell: (r) => <Tag kind={r.kind === "withdrawn" ? "open" : r.on > today ? "approved" : "done"}>{CHANGE_LABELS[r.kind]}</Tag> },
            { label: "Document", cell: (r) => (<>{r.opens ? <Link className="id" href={r.kind === "withdrawn" || r.kind === "coming" ? `/navigator/document/${r.code}` : `/navigator?doc=${r.code}`}>{r.shownCode}</Link> : <span className="id">{r.shownCode}</span>}<div>{r.title}</div></>) },
            { label: "Issue", width: "4.5rem", cell: (r) => String(r.issueNo).padStart(2, "0") },
            { label: "What changed", cell: (r) => r.what },
          ]}
        />
      </Section>
    </>
  );
}
