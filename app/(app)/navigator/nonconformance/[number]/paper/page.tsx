import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { closeMissing, DISPOSITIONS, dutyWith, INVESTIGATION, INVESTIGATION_KEYS, keptUntil, ncLine, PAPER, PLACES, STAGES, stepLabel, type EventKind } from "@/lib/nonconformance";
import { evidenceOf, recordByNumber, recordHref, seenRecord, stateName } from "@/lib/quality-record";
import { showDate, showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { Section, TitleBlock } from "@/ui/bar";
import { PrintButton } from "@/ui/client";
import { Lines } from "@/ui/quality-forms";
import { quantityOf } from "@/ui/release-parts";
import { Clock, Sign, Written } from "@/ui/step-parts";
import { Facts, PrintHead, Table } from "@/ui/ui";
import { recordReportPrint } from "../../actions";

export const metadata = { title: "Non-conformance form" };

/** RL-09 to RL-11: QAS012-F02, the Non-conformance Report, in its four parts, filled from the record. */
export default async function ReportPaper({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const store = db();
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "nonconformance", named.id) : null;
  if (!found) notFound();
  const r = ncLine(store, found);
  const n = r.report;
  const kept = keptUntil(r);
  const missing = closeMissing(r);
  const at = (kind: EventKind, none = "Not yet") => {
    const e = r.step(kind);
    return e ? <Lines>{[showTime(e.at), e.by, e.ref, e.detail].filter(Boolean).join(". ")}</Lines> : none;
  };
  const d = r.disposition;

  return (
    <div className="qa-form">
      <PrintHead title={`${PAPER.name}, ${r.number}`} by={user.name} />
      <div className="acts noprint" style={{ marginBottom: 14 }}>
        <PrintButton record={recordReportPrint.bind(null, r.id)} />
        <Link href={recordHref(r)}>Back to the report</Link>
      </div>
      <TitleBlock cells={[["Form", PAPER.code], ["Report", r.number], ["Found", STAGES[n.stage]], ["Status", stateName(r)]]} />

      <Section title={`${PAPER.name}, Part A: Report`}>
        <Facts
          items={[
            ["Title", r.title],
            ["Found", `${showTime(n.found_at)}, by ${n.finder}. ${STAGES[n.stage]}`],
            ["Product", [n.product, n.strength].filter(Boolean).join(", ")],
            ["Manufacturer", n.maker || "Not known"],
            ["What failed", <Lines key="f">{n.failed}</Lines>],
            ["The requirement it fails", n.against],
            ["Where the stock was put", <span key="p">{PLACES[n.placed]}.{r.step("set_apart") ? <> {at("set_apart")}</> : null}</span>],
            ...(n.release ? [["Its batch release", n.release] as [string, ReactNode]] : []),
            ...(n.links ? [["Linked to", n.links] as [string, ReactNode]] : []),
            ["Owner", r.owner],
          ]}
        />
        <div style={{ height: 12 }} />
        <Table
          rows={r.stock}
          keyOf={(l) => l.id}
          empty="No stock is listed."
          columns={[
            { label: "Batch", cell: (l) => <b>{l.batch}</b> },
            { label: "Quantity", width: "28%", cell: (l) => quantityOf(l.quantity, l.unit) },
            { label: "Expiry", width: "20%", cell: (l) => l.expiry || "Not given" },
          ]}
        />
      </Section>

      <Section title="Part B: Assessment">
        <Facts
          items={n.assessed_at ? [
            ["The risk to patients", <Lines key="r">{n.risk}</Lines>],
            ["Other batches, products or stock", <Lines key="o">{n.others}</Lines>],
            ["Other stock held", n.others_held ? at("others_held", "To be held") : "No"],
            ["To be told", <Lines key="t">{n.told}</Lines>],
            ["Assessed by", `${n.assessor}, ${showTime(n.assessed_at)}`],
            ...(n.stage === "falsified" ? [["Sale suspended", at("suspended")], ["The Authority told", at("authority")]] as [string, ReactNode][] : []),
          ] : [["Assessed", "Not yet"]]}
        />
      </Section>

      <Section title="Part C: Investigation">
        <Facts
          items={[
            ...INVESTIGATION_KEYS.map((k) => [INVESTIGATION[k], n.investigation[k] ? <Lines key={k}>{n.investigation[k]}</Lines> : "Not written yet"] as [string, ReactNode]),
            ["The manufacturer asked", at("maker_asked", "Not asked")],
            ["Finished", r.step("report") ? `${r.step("report")?.by}, ${showTime(r.step("report")?.at)}` : "Not yet"],
          ]}
        />
      </Section>

      <Section title="Part D: Disposition and Closure">
        <Facts
          items={[
            ["Disposition", d ? <><b>{DISPOSITIONS[d.disposition].label}</b>. <Lines>{d.reason}</Lines></> : "Not yet"],
            ...(d ? [["Decided by", `${d.by}, ${showTime(d.at)}`]] as [string, ReactNode][] : []),
            ...(d?.disposition === "destroy" ? [["Destruction applied for", at("applied")]] as [string, ReactNode][] : []),
            ...(n.stage === "falsified" || d?.disposition === "authority" ? [["The Authority told", at("authority")]] as [string, ReactNode][] : []),
            ...(n.stage === "falsified" ? [["Declared it will not return to the market", at("declaration")]] as [string, ReactNode][] : []),
            ["Carried out", at("done")],
            ["Quantities reconciled", at("reconciled")],
            ["CAPA", r.capas.join(", ") || r.step("covered")?.ref || (r.step("no_capa") ? `None is needed: ${r.step("no_capa")?.detail}` : "Not yet")],
            ["Documents", evidenceOf(store, r.id).map((e) => e.title).join("; ") || "None"],
            ...(r.closed_at ? [["Ended", `${r.closer}, ${showTime(r.closed_at)}`], ["Conclusion", <Lines key="x">{r.conclusion}</Lines>]] as [string, ReactNode][] : missing.length ? [["Still to do", missing.join("; ")] as [string, ReactNode]] : []),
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
      <Sign of={["Reported by: name, signature and date", "QA Specialist: name, signature and date", "QA Manager: name, signature and date"]} />
      <p className="small muted" style={{ marginTop: 18 }}>Every time is Cairo time. Paper period: the signed paper original is the official record.</p>
    </div>
  );
}
