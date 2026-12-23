import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import {
  asksPv, CHANNELS, CLASSES, closeMissing, COMPLAINERS, complaintLine, DEFECTS, dutyWith, FINDING_KEYS, FINDINGS, keptUntil, KINDS, PAPER, readsPerson, RECALLING, SAFETY, SAMPLES, stepLabel, STOCK, type StepKind,
} from "@/lib/complaint";
import { PARTS } from "@/lib/quality-steps";
import { evidenceOf, recordByNumber, recordHref, seenRecord } from "@/lib/quality-record";
import { showDate, showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { Section, TitleBlock } from "@/ui/bar";
import { PrintButton } from "@/ui/client";
import { productOf } from "@/ui/complaint-parts";
import { Lines } from "@/ui/quality-forms";
import { Clock, clock, Sign, Written } from "@/ui/step-parts";
import { Facts, PrintHead, Table } from "@/ui/ui";
import { recordComplaintPrint } from "../../actions";

export const metadata = { title: "Complaint form" };

/** CP-09: QAS009-F01, the Complaint Record, in its four parts, filled from the record. */
export default async function ComplaintPaper({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const store = db();
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "complaint", named.id) : null;
  if (!found) notFound();
  const r = complaintLine(store, found);
  const c = r.complaint;
  const d = r.decision;
  const kept = keptUntil(r);
  const person = readsPerson(user, r);
  const at = (kind: StepKind, none = "Not yet") => {
    const e = r.step(kind);
    return e ? <Lines>{[showTime(e.at), e.ref, e.detail].filter(Boolean).join(". ")}</Lines> : none;
  };
  const missing = closeMissing(r);

  return (
    <div className="qa-form">
      <PrintHead title={`${PAPER.name}, ${r.number}`} by={user.name} />
      <div className="acts noprint" style={{ marginBottom: 14 }}>
        <PrintButton record={recordComplaintPrint.bind(null, r.id)} />
        <Link href={recordHref(r)}>Back to the complaint</Link>
      </div>
      <TitleBlock cells={[["Form", PAPER.code], ["Complaint", r.number], ["Kind", r.class ? KINDS[r.class.kind] : "Not classified"], ["Class", r.class ? CLASSES[r.class.class] : "Not classified"]]} />

      <Section title={`${PAPER.name}, Part A: Receipt`}>
        <Facts
          items={[
            ["Title", r.title],
            ["Received", `${CHANNELS[c.channel]}, by ${c.receiver}, ${showTime(c.received_at)}`],
            ["With Quality", showTime(c.passed_at)],
            ["Logged", c.logged_at ? `${c.logger}, ${showTime(c.logged_at)}` : "Not yet"],
            ["Who complains", [COMPLAINERS[c.from_kind], ...(person ? [c.from_name, c.from_contact] : [])].filter(Boolean).join(", ")],
            ["Product", productOf(c)],
            ["Batch and expiry", [c.batch, c.expiry].filter(Boolean).join(", ")],
            ["Manufacturer", c.maker],
            ["The problem, in their words", <Lines key="d">{r.details}</Lines>],
            ["Where and when it was found", c.found],
            ["Harm, or no effect", c.safety === "none" ? "None told" : [SAFETY[c.safety], ...(person ? [c.safety_detail] : [])].join(". ")],
            ...(asksPv(r) ? [["Pharmacovigilance told", at("pv_told")], ["Its answer", at("pv_answer")]] as [string, ReactNode][] : []),
            ["A sample", SAMPLES[c.sample]],
            ...(r.step("sample_received") ? [["Where it is kept", at("sample_received")] as [string, ReactNode]] : r.step("sample_none") ? [["No sample", at("sample_none")] as [string, ReactNode]] : []),
            ["Acknowledged", at("ack")],
            ["Owner", c.logged_at ? r.owner : "Not named yet"],
            ["Team", r.team.map((m) => `${m.name} (${PARTS[m.part]})`).join(", ") || "None"],
          ]}
        />
      </Section>

      <Section title="Part B: Classification and Notices">
        <Table
          rows={r.classes}
          keyOf={(k) => k.no}
          empty="It is not classified yet."
          columns={[
            { label: "On", width: "20%", cell: (k) => clock(k.at) },
            { label: "Kind and class", cell: (k) => <><b>{KINDS[k.kind]}, {CLASSES[k.class].toLowerCase()}</b><div>{DEFECTS[k.defect].label}</div><div className="small"><Lines>{k.reason}</Lines></div></> },
            { label: "What follows", width: "32%", cell: (k) => [k.hold ? "Stock is held" : "No stock is held", k.authority ? "The Authority is told" : `The Authority is not told: ${k.authority_why}`].join(". ") },
            { label: "By", width: "20%", cell: (k) => k.by },
          ]}
        />
        <div style={{ height: 14 }} />
        <Facts
          items={[
            ["Stock held", r.held ? at("held") : "None"],
            ["History of the batch", at("history")],
            ["The Authority told", at("authority", r.class && !r.class.authority ? "Not told, for the reason above" : "Not yet")],
            ["The manufacturer told", at("maker_told", r.class?.kind === "distribution" ? "Not asked for a distribution complaint" : "Not yet")],
            ["The Chief Executive Officer told", at("ceo_told", r.class?.class === "critical" ? "Not yet" : "Asked only for a critical complaint")],
          ]}
        />
      </Section>

      <Section title="Part C: Investigation">
        <Facts
          items={[
            ...FINDING_KEYS.map((k) => [FINDINGS[k], c.findings[k] ? <Lines key={k}>{c.findings[k]}</Lines> : "Not written yet"] as [string, ReactNode]),
            ["Finished", r.step("report") ? `${r.step("report")!.by}, ${showTime(r.step("report")!.at)}` : "Not yet"],
            ...(r.step("authority") ? [["Follow-up report to the Authority", at("authority_final")] as [string, ReactNode]] : []),
          ]}
        />
      </Section>

      <Section title="Part D: Decision, Reply and Closure">
        <Facts
          items={[
            ["Decision", d ? <><b>{d.justified ? "Justified" : "Not justified"}</b>. <Lines>{d.reason}</Lines></> : "Not yet"],
            ...(d ? [["Decided by", `${d.by}, ${showTime(d.at)}`], ["The held stock", STOCK[d.stock]], ["A recall", `${RECALLING[d.recall]}${d.ceo ? `, with ${d.ceo}` : ""}${r.recalls.length ? `. ${r.recalls.join(", ")}` : ""}`]] as [string, ReactNode][] : []),
            ["CAPA", r.capas.join(", ") || r.step("covered")?.ref || (d && !r.capaFor ? "None is needed" : "Not yet")],
            ["The complainant answered", at("replied")],
            ["Shared with those who took part", at("shared")],
            ...(r.step("sample_received") ? [["What became of the sample", at("sample_ended")] as [string, ReactNode]] : []),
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
          <Written events={r.events} label={(e) => stepLabel(e.kind)} until="New date:" />
        </Section>
      ) : null}
      <Sign of={["QA Specialist: name, signature and date", "QA Manager: name, signature and date"]} />
      <p className="small muted" style={{ marginTop: 18 }}>Every time is Cairo time. Paper period: the signed paper original is the official record.</p>
    </div>
  );
}
