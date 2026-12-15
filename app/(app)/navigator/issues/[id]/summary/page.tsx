import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { areasOf, documentsOf, issueName, journalOfIssue, seenIssue, valuesOf } from "@/lib/issue-manager";
import { PRIORITIES } from "@/lib/issue-setup";
import { ACTION_LABELS, actionsOf } from "@/lib/issue-workflow";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { Section } from "@/ui/bar";
import { PrintButton } from "@/ui/client";
import { Facts, PrintHead, Table } from "@/ui/ui";
import { recordIssuePrint } from "../../actions";

export const metadata = { title: "Issue summary" };

const pre = { whiteSpace: "pre-line" } as const;

/** IM-11: one issue on paper: its facts, its actions, its documents and its whole journal, oldest first. */
export default async function Summary({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const store = db();
  const no = Number((await params).id);
  const i = Number.isInteger(no) && no > 0 ? seenIssue(store, user, no) : null;
  if (!i) notFound();
  const closed: [string, ReactNode][] = i.state === "open" ? [] : [
    [i.state === "cleared" ? "Cleared by" : "Cancelled by", `${i.closer ?? "AEGIS (automatic)"}, ${showTime(i.closed_at)}`],
    ["Conclusion", <span key="c" style={pre}>{i.conclusion}</span>],
  ];
  return (
    <>
      <PrintHead title={`${issueName(i)}, ${i.type}`} by={user.name} />
      <Section title={`Summary of ${issueName(i)}`}>
        <div className="acts noprint" style={{ marginBottom: 14 }}>
          <PrintButton record={recordIssuePrint.bind(null, i.id)} />
          <Link href={`/navigator/issues/${i.id}`}>Back to the issue</Link>
        </div>
        <Facts
          items={[
            ["Subject", i.subject],
            ["Issue type", i.type],
            ["Status", i.status],
            ["What happened", <span key="d" style={pre}>{i.details}</span>],
            ...(i.company ? ([["Company", [i.company, i.contact].filter(Boolean).join(", ")]] as [string, ReactNode][]) : []),
            ...valuesOf(store, i).map((v): [string, ReactNode] => [v.label, v.kind === "date" ? showDate(v.value) : <span key={v.id} style={pre}>{v.value || "Not answered"}</span>]),
            ["Priority", PRIORITIES[i.priority]],
            ["Severity", i.severity],
            ["Issue category", i.category],
            ["Product or asset", i.product],
            ["Organisational Areas", areasOf(store, i.id).map((a) => a.name).join(", ") || "None"],
            ["Raised by", `${i.raiser}, ${showTime(i.raised_at)}`],
            ["Handler", i.handler],
            ["Target date", showDate(i.target_on)],
            ...closed,
          ]}
        />
      </Section>
      <Section title="Actions">
        <Table
          rows={actionsOf(store, i.id)}
          keyOf={(a) => a.id}
          empty="No action was given."
          columns={[
            { label: "Step", width: "3.6rem", cell: (a) => a.seq },
            { label: "Action", cell: (a) => <><b>{a.title}</b>{a.result ? <div className="small" style={pre}>{a.result}</div> : null}</> },
            { label: "Given to", width: "20%", cell: (a) => a.owner },
            { label: "Status", width: "6.5rem", cell: (a) => ACTION_LABELS[a.status] },
            { label: "Due", width: "7rem", cell: (a) => (a.due_on ? showDate(a.due_on) : "") },
            { label: "Ended", width: "7rem", cell: (a) => (a.ended_at ? showDate(cairoDay(a.ended_at)) : "") },
          ]}
        />
      </Section>
      <Section title="Documents">
        <Table
          rows={documentsOf(store, i.id)}
          keyOf={(d) => d.id}
          empty="Nothing is attached."
          columns={[
            { label: "Title", cell: (d) => d.title },
            { label: "Kind", width: "34%", cell: (d) => (d.code ? `Controlled document ${d.code}` : (d.url ?? d.file_name)) },
            { label: "Attached by", width: "22%", cell: (d) => d.added_by },
          ]}
        />
      </Section>
      <Section title="Journal">
        <Table
          rows={journalOfIssue(store, i.id).reverse()}
          keyOf={(e) => e.id}
          empty="The journal is empty."
          columns={[
            { label: "No.", width: "3rem", cell: (e) => e.no },
            { label: "Comment", cell: (e) => <>{e.comment}{e.detail ? <div className="small" style={pre}>{e.detail}</div> : null}</> },
            { label: "Input By", width: "17%", cell: (e) => e.by_name },
            { label: "Passed To", width: "17%", cell: (e) => e.passed_to ?? "No Change" },
            { label: "Date", width: "16%", cell: (e) => showTime(e.at).replace(/ Cairo time$/, "") },
            { label: "Status", width: "6rem", cell: (e) => e.status },
          ]}
        />
        <p className="small muted">Every time is Cairo time.</p>
      </Section>
    </>
  );
}
