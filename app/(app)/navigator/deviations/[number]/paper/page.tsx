import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CAUSES, CLASSES, closeMissing, DECISIONS, dutyWith, dvLine, INVESTIGATION, INVESTIGATION_KEYS, keptUntil, ORIGINS, PAPER, stepLabel, TYPES, type EventKind } from "@/lib/deviation";
import { HOLDS } from "@/lib/deviation-work";
import { evidenceOf, recordByNumber, recordHref, seenRecord, stateName } from "@/lib/quality-record";
import { showDate, showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { Section, TitleBlock } from "@/ui/bar";
import { PrintButton } from "@/ui/client";
import { Lines } from "@/ui/quality-forms";
import { Clock, Sign, Written } from "@/ui/step-parts";
import { Facts, PrintHead, Table } from "@/ui/ui";
import { recordDeviationPrint } from "../../actions";

export const metadata = { title: "Deviation form" };

/** DV-10: QAS006-F01, the Deviation Report, in its four parts, filled from the record. */
export default async function DeviationPaper({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const store = db();
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "deviation", named.id) : null;
  if (!found) notFound();
  const r = dvLine(store, found);
  const d = r.dev;
  const c = r.class;
  const kept = keptUntil(r);
  const missing = closeMissing(r);
  const at = (kind: EventKind, none = "Not yet") => {
    const e = r.step(kind);
    return e ? <Lines>{[showTime(e.at), e.by, e.ref, e.detail].filter(Boolean).join(". ")}</Lines> : none;
  };
  const said = (k: (typeof INVESTIGATION_KEYS)[number]) => (k === "category" && d.investigation.category ? CAUSES[d.investigation.category as keyof typeof CAUSES] : d.investigation[k]);

  return (
    <div className="qa-form">
      <PrintHead title={`${PAPER.name}, ${r.number}`} by={user.name} />
      <div className="acts noprint" style={{ marginBottom: 14 }}>
        <PrintButton record={recordDeviationPrint.bind(null, r.id)} />
        <Link href={recordHref(r)}>Back to the deviation</Link>
      </div>
      <TitleBlock cells={[["Form", PAPER.code], ["Deviation", r.number], ["Class", c ? CLASSES[c.class] : "Not yet"], ["Status", stateName(r)]]} />

      <Section title={`${PAPER.name}, Part A: ${d.planned ? "Request" : "Report"}`}>
        <Facts
          items={[
            ["Title", r.title],
            ["Planned or not", d.planned ? "Planned: approved before it starts" : "Unplanned"],
            ["Department", r.department_name],
            ["Kind", TYPES[d.type]],
            ["What happened", <Lines key="w">{r.details}</Lines>],
            ["It departs from", d.against],
            ...(d.planned ? [
              ["Why it is needed", <Lines key="r">{d.reason}</Lines>], ["Starts", showTime(d.starts_at)], ["Lasts", d.lasts], ["The controls while it lasts", <Lines key="c">{d.controls}</Lines>], ["Asked for by", d.finder],
            ] as [string, ReactNode][] : [
              ["Where it happened", ORIGINS[d.origin]],
              ...(d.maker || d.ext_ref ? [["Manufacturer or supplier, and its reference", [d.maker, d.ext_ref].filter(Boolean).join(", ")]] as [string, ReactNode][] : []),
              ["Happened on", showDate(d.happened_on)],
              ["Found", `${showTime(d.found_at)}, by ${d.finder}`],
              ["Done at once", <Lines key="i">{d.immediate}</Lines>],
              ["Touches a registered detail", d.registered ? `Yes. Regulatory Affairs consulted: ${r.step("ra_consulted") ? "" : "not yet"}` : "No"],
              ...(d.registered && r.step("ra_consulted") ? [["Regulatory Affairs said", at("ra_consulted")]] as [string, ReactNode][] : []),
            ] as [string, ReactNode][]),
            ...(d.type === "excursion" ? [["The excursion", `${d.lowest} to ${d.highest}, for ${d.lasted}. Labelled: ${d.condition}`]] as [string, ReactNode][] : []),
            ["Reported", `${showTime(r.opened_at)}, by ${r.opener}`],
          ]}
        />
        <div style={{ height: 12 }} />
        <Table
          rows={r.batches}
          keyOf={(b) => b.id}
          empty="It touches no batch."
          columns={[
            { label: "Product and batch", cell: (b) => <b>{b.product}, {b.batch}</b> },
            { label: "Quantity", width: "18%", cell: (b) => b.quantity || "Not given" },
            { label: "Expiry", width: "15%", cell: (b) => b.expiry || "Not given" },
            { label: "Hold", width: "30%", cell: (b) => (b.hold ? `${HOLDS[b.hold]}. ${b.hold_note}` : "Not held yet") },
          ]}
        />
      </Section>

      <Section title={`Part B: ${d.planned ? "Approval and " : ""}Classification`}>
        <Facts
          items={c ? [
            ["Class", <b key="c">{CLASSES[c.class]}</b>],
            ["Why", <Lines key="w">{c.reason}</Lines>],
            ["Possible impact on quality, safety and data", <Lines key="i">{c.impact}</Lines>],
            ["Other batches, products or processes", <Lines key="o">{c.others}</Lines>],
            ["A record may have been falsified", c.falsified ? "Yes" : "No"],
            ["Patient safety may be touched", c.safety ? `Yes. The QPPV told: ${r.step("qppv_told") ? "" : "not yet"}` : "No"],
            ...(c.safety && r.step("qppv_told") ? [["The QPPV", at("qppv_told")]] as [string, ReactNode][] : []),
            ["The Authority to be told", c.authority ? "Yes" : "No"],
            ...(c.class === "critical" ? [["The Chief Executive Officer told", at("ceo_told")], ["Whether to recall", at("recall")]] as [string, ReactNode][] : []),
            ...(r.authority ? [["Notice to the Authority", at("authority")]] as [string, ReactNode][] : []),
            ["Classified by", `${c.by}, ${showTime(c.at)}`],
            ...(r.classes.length > 1 ? [["Earlier classes", r.classes.slice(0, -1).map((x) => `${CLASSES[x.class]} (${x.by}, ${showTime(x.at)})`).join("; ")]] as [string, ReactNode][] : []),
            ...(d.planned ? [] : [["Investigation lead", d.lead ?? "Not named"]] as [string, ReactNode][]),
          ] : [["Classified", "Not yet"]]}
        />
      </Section>

      {d.planned ? (
        <Section title="Part C: Carried Out">
          <Facts items={[["Carried out as approved", at("carried_out")]]} />
        </Section>
      ) : (
        <Section title="Part C: Investigation">
          <Facts
            items={[
              ...INVESTIGATION_KEYS.map((k) => [INVESTIGATION[k], said(k) ? <Lines key={k}>{said(k)}</Lines> : "Not written yet"] as [string, ReactNode]),
              ...(c && c.class !== "minor" ? [["Interim report", at("interim")]] as [string, ReactNode][] : []),
              ...(d.origin === "external" ? [["The manufacturer's report", at("maker_report")]] as [string, ReactNode][] : []),
              ["The correction", at("corrected")],
              ["Finished", r.step("report") ? `${r.step("report")?.by}, ${showTime(r.step("report")?.at)}` : "Not yet"],
            ]}
          />
        </Section>
      )}

      <Section title="Part D: Batch Decisions and Closure">
        <Table
          rows={r.batches}
          keyOf={(b) => b.id}
          empty="No batch to decide on."
          columns={[
            { label: "Batch", width: "30%", cell: (b) => `${b.product}, ${b.batch}` },
            { label: "Decision", cell: (b) => (b.decision ? <><b>{DECISIONS[b.decision.decision].label}</b>. <Lines>{b.decision.reason}</Lines></> : "Not yet") },
            { label: "By", width: "24%", cell: (b) => (b.decision ? `${b.decision.by}, ${showTime(b.decision.at)}` : "") },
          ]}
        />
        <div style={{ height: 12 }} />
        <Facts
          items={[
            ...(d.planned ? [] : [["CAPA", r.capas.join(", ") || r.step("covered")?.ref || (r.step("no_capa") ? `None is needed: ${r.step("no_capa")?.detail}` : "Not yet")]] as [string, ReactNode][]),
            ["Checked complete", at("checked")],
            ["Due date", r.dueOn ? showDate(r.dueOn) : "Once it is classified"],
            ...(r.extensions.length ? [["Extended", r.extensions.map((x) => `${showDate(x.from_due)} to ${showDate(x.to_due)}, by ${x.by}: ${x.reason}`).join("; ")]] as [string, ReactNode][] : []),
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
      <Sign of={[d.planned ? "Asked for by: name, signature and date" : "Reported by: name, signature and date", "Department head: name, signature and date", "QA Manager: name, signature and date"]} />
      <p className="small muted" style={{ marginTop: 18 }}>Every time is Cairo time. Paper period: the signed paper original is the official record.</p>
    </div>
  );
}
