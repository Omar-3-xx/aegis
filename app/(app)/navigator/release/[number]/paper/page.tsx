import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { evidenceOf, recordByNumber, recordHref, seenRecord, stateName } from "@/lib/quality-record";
import { ANSWERS, CHECK_KEYS, CHECKS, DECISIONS, dutyWith, keptUntil, PAPER, RECEIPT, releaseLine, stepLabel } from "@/lib/release";
import { showDate, showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { Section, TitleBlock } from "@/ui/bar";
import { PrintButton } from "@/ui/client";
import { Lines } from "@/ui/quality-forms";
import { productOf, quantityOf } from "@/ui/release-parts";
import { Clock, clock, Sign, Written } from "@/ui/step-parts";
import { Facts, PrintHead, Table } from "@/ui/ui";
import { recordReleasePrint } from "../../actions";

export const metadata = { title: "Batch release form" };

/** RL-04 to RL-07: QAS012-F01, the Batch Release Checklist and Certificate, filled from the record. */
export default async function ReleasePaper({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const store = db();
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "release", named.id) : null;
  if (!found) notFound();
  const r = releaseLine(store, found);
  const b = r.batch;
  const d = r.decision;
  const kept = keptUntil(r);
  const review = r.step("manager_review");

  return (
    <div className="qa-form">
      <PrintHead title={`${PAPER.name}, ${r.number}`} by={user.name} />
      <div className="acts noprint" style={{ marginBottom: 14 }}>
        <PrintButton record={recordReleasePrint.bind(null, r.id)} />
        <Link href={recordHref(r)}>Back to the batch</Link>
      </div>
      <TitleBlock cells={[["Form", PAPER.code], ["Release", r.number], ["Batch", b.batch], ["Status", r.hold ? "On hold" : r.setApart.length ? "Set apart" : stateName(r)]]} />

      <Section title="The Batch">
        <Facts
          items={[
            ["Product", productOf(b)],
            ["Manufacturer", b.maker],
            ["Batch, made and expiry", [b.batch, b.made_on ? `made ${b.made_on}` : "", `expiry ${b.expiry}`].filter(Boolean).join(", ")],
            ["Quantity received", quantityOf(b.quantity, b.unit)],
            ["Arrived", `${showTime(b.arrived_at)}${b.delivery_ref ? `, delivery note ${b.delivery_ref}` : ""}`],
            ["Receipt checked", b.receipt_at ? `${b.receipt_by}, ${showTime(b.receipt_at)}. ${r.receiptFailed.length ? `Failed: ${r.receiptFailed.map((k) => RECEIPT[k].toLowerCase()).join("; ")}` : "Every check passed"}` : "Not yet"],
            ["Registration confirmed", r.step("registration") ? `${r.step("registration")?.by}, ${showTime(r.step("registration")?.at)}` : "Not yet"],
            ["Batch file complete", r.step("file_complete") ? `${r.step("file_complete")?.by}, ${showTime(r.step("file_complete")?.at)}` : "Not yet"],
          ]}
        />
      </Section>

      <Section title={`${PAPER.name}, Part A: Checklist`}>
        <Table
          rows={CHECK_KEYS}
          keyOf={(k) => k}
          empty=""
          columns={[
            { label: "No.", width: "2.6rem", cell: (k) => String(CHECK_KEYS.indexOf(k) + 1) },
            { label: "Check", width: "40%", cell: (k) => <><b>{CHECKS[k].label}</b><div className="small">{CHECKS[k].confirms}</div></> },
            { label: "Answer", width: "6.6rem", cell: (k) => (b.checklist[k] ? ANSWERS[b.checklist[k].answer] : "") },
            { label: "Evidence and note", cell: (k) => <>{b.checklist[k]?.evidence}{b.checklist[k]?.note ? <div className="small"><Lines>{b.checklist[k]?.note}</Lines></div> : null}</> },
          ]}
        />
        <p>{b.checked_at ? `Completed by ${b.checked_by}, ${showTime(b.checked_at)}.` : "Not completed yet."}</p>
      </Section>

      <Section title="Part B: Decision">
        <Facts
          items={[
            ["Decision", d ? <><b>{DECISIONS[d.decision]}</b>. <Lines>{d.reason}</Lines></> : "Not yet"],
            ...(d?.waiting_for ? [["It waits for", <Lines key="w">{d.waiting_for}</Lines>] as [string, ReactNode]] : []),
            ...(d ? [["Signed", `${d.by}${d.delegate ? ", QA delegate" : ", QA Manager"}, ${showTime(d.at)}`]] as [string, ReactNode][] : []),
            ...(d?.delegate ? [["Reviewed by the QA Manager", review ? `${review.by}, ${showTime(review.at)}. ${review.detail}` : "Not yet"] as [string, ReactNode]] : []),
            ...(r.decisions.length > 1 ? [["Earlier decisions", r.decisions.slice(0, -1).map((x) => `${DECISIONS[x.decision]}, ${x.by}, ${clock(x.at)}`).join("; ")] as [string, ReactNode]] : []),
            ...(r.reports.length ? [["Non-conformance reports", r.reports.map((n) => n.number).join(", ")] as [string, ReactNode]] : []),
          ]}
        />
      </Section>

      <Section title="Part C: Into Saleable Stock">
        <Facts
          items={[
            ["Moved", b.stocked_at ? `${quantityOf(b.stocked_qty ?? 0, b.unit)}, ${showTime(b.stocked_at)}, by ${b.stocked_by}` : d?.decision === "released" ? "Not yet" : "Only on a signed release"],
            ...(b.stock_ref ? [["Stock record", b.stock_ref] as [string, ReactNode]] : []),
            ...(r.holds.length ? [["Holds", r.holds.map((h) => `${clock(h.at)}, ${h.reason}${h.ncr ? `, reported on ${h.ncr}` : h.lifted_at ? `, lifted ${clock(h.lifted_at)}` : ", on hold"}`).join("; ")] as [string, ReactNode]] : []),
            ["Documents", evidenceOf(store, r.id).map((e) => e.title).join("; ") || "None"],
            ...(r.closed_at ? [["Ended", `${r.closer}, ${showTime(r.closed_at)}`]] as [string, ReactNode][] : []),
            ...(kept ? [["Kept until", showDate(kept)] as [string, ReactNode]] : []),
          ]}
        />
      </Section>

      <Section title="Limits and When They Were Met">
        <Clock duties={r.duties} who={(x) => dutyWith(r, x).who} />
      </Section>
      {r.events.length ? (
        <Section title="Every Step Written">
          <Written events={r.events.map((e) => ({ ...e, until_on: null }))} label={(e) => stepLabel(e.kind)} until="New date:" />
        </Section>
      ) : null}
      <Sign of={["QA Specialist, Part A: name, signature and date", "QA Manager or QA delegate, Part B: name, signature and date", "Store, Part C: name, signature and date"]} />
      <p className="small muted" style={{ marginTop: 18 }}>Every time is Cairo time. Paper period: the signed paper original is the official record.</p>
    </div>
  );
}
