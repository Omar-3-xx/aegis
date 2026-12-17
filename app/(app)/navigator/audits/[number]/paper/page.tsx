import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { auditLine, closeMissing, findingName, FINDING_STATES, findingState, GRADES, isInspection, keptUntil, monthName, PAPER, readsFindings, readsPrepared, shortName, stepLabel, TYPES, type StepKind } from "@/lib/audit-record";
import { evidenceOf, recordByNumber, recordHref, seenRecord } from "@/lib/quality-record";
import { showDate, showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { countGrades, findingFacts } from "@/ui/audit-parts";
import { Section, TitleBlock } from "@/ui/bar";
import { PrintButton } from "@/ui/client";
import { Lines } from "@/ui/quality-forms";
import { Clock, Sign, Written } from "@/ui/step-parts";
import { Facts, PrintHead } from "@/ui/ui";
import { recordAuditPrint } from "../../actions";

export const metadata = { title: "Audit Report" };

type Row = [string, ReactNode];
const said = (text: string, none = "Not written yet") => (text ? <Lines>{text}</Lines> : none);

/** AU-11: QAS011-F02, the Audit Report, in its four parts, filled from the record. What the auditee may not read yet is not on their copy. */
export default async function AuditPaper({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const store = db();
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "audit", named.id) : null;
  if (!found) notFound();
  const r = auditLine(store, found);
  const a = r.audit;
  const inspection = isInspection(r);
  const told = readsFindings(user, r);
  const kept = keptUntil(r);
  const missing = closeMissing(r);
  const report = r.step("report");
  const approved = r.step("approved");
  const at = (kind: StepKind, none = "Not yet") => {
    const e = r.step(kind);
    return e ? <Lines>{[showTime(e.at), e.ref, e.detail].filter(Boolean).join(". ")}</Lines> : none;
  };
  const closingWaits = <p>It is said at the closing meeting.</p>;

  return (
    <div className="qa-form">
      <PrintHead title={`${PAPER.name}, ${r.number}`} by={user.name} />
      <div className="acts noprint" style={{ marginBottom: 14 }}>
        <PrintButton record={recordAuditPrint.bind(null, r.id)} />
        <Link href={recordHref(r)}>Back to the {inspection ? "inspection" : "audit"}</Link>
      </div>
      <TitleBlock cells={[["Form", PAPER.code], [inspection ? "Inspection" : "Audit", r.number], ["Type", TYPES[a.type]], ["Findings", told ? countGrades(r.standing) : "Not told yet"]]} />

      <Section title={`${PAPER.name}, Part A: Plan`}>
        <Facts
          items={[
            [inspection ? "What is inspected" : "Auditee", `${a.area}${a.area_kind === "third" ? ", a third party" : ""}`],
            [inspection ? "Head of the area" : "The auditee's head", a.auditee ?? "Not chosen yet"],
            ...(a.plan_year ? [["Planned for", `${monthName(a.month)} ${a.plan_year}`] as Row] : []),
            ...(a.follows ? [["It checks the findings of", a.follows] as Row] : []),
            ...(a.cause ? [[a.type === "for_cause" ? "What calls for it" : "Why", said(a.cause)] as Row] : []),
            [inspection ? "What it covers" : "Scope and objectives", said(a.objectives)],
            ["Criteria", said(a.criteria)],
            ["Dates", a.starts_on ? (a.ends_on && a.ends_on !== a.starts_on ? `${showDate(a.starts_on)} to ${showDate(a.ends_on)}` : showDate(a.starts_on)) : "Not chosen yet"],
            ...(inspection
              ? [["The inspectors", a.contact || "Not written yet"], ["Host, note taker and room", said(a.agenda)], ...(readsPrepared(user, r) ? [["Made ready for it", said(a.checklist)]] : [])] as Row[]
              : [
                ["Auditors", r.team.length ? <Lines key="t">{r.team.map((t) => `${t.name}${t.firm ? `, ${t.firm}` : ""}${t.lead ? " (lead auditor)" : ""}: ${t.confirmed_at ? `confirmed that they are independent, ${showTime(t.confirmed_at)}` : "not confirmed yet"}`).join("\n")}</Lines> : "Not named yet"],
                ["Who else is told", a.contact || "Nobody else"],
                ...(readsPrepared(user, r) ? [["The risks of the area", said(a.risks)], ["What is sampled, and how", said(a.sampling)]] : []),
                ["Agenda", said(a.agenda)],
                ...(readsPrepared(user, r) ? [["Checklist", said(a.checklist)]] : []),
                ["Notice sent", at("notice")],
              ] as Row[]),
            ...(a.pv ? [["The QPPV told", at("qppv_told")] as Row] : []),
            [inspection ? "It began" : "Opening meeting", at("opening")],
            [inspection ? "It ended" : "Closing meeting", at("closing")],
          ]}
        />
      </Section>

      <Section title="Part B: Findings">
        {told ? (
          <>
            <Facts items={[[inspection ? "What the inspectors looked at" : "What was sampled", said(a.sampled)], ["Findings", countGrades(r.standing)], ["Conclusion", said(a.outcome)]]} />
            {r.standing.map((f) => (
              <div key={f.id} style={{ marginTop: 18 }}>
                <p style={{ marginBottom: 6 }}><b>{findingName(r.number, f)}: {GRADES[f.grade]}</b></p>
                <Facts
                  items={[
                    ...findingFacts(f),
                    ...(f.grade === "critical" ? [["The QA Manager and the CEO told", r.step("critical_told", f.id) ? <Lines key="c">{`${showTime(r.step("critical_told", f.id)!.at)}. ${r.step("critical_told", f.id)!.detail}`}</Lines> : "Not yet"] as Row] : []),
                  ]}
                />
              </div>
            ))}
            <div style={{ height: 18 }} />
            <Facts
              items={[
                [inspection ? "The Authority's report" : "Report finished", report ? [report.ref, `${report.by}, ${showTime(report.at)}`, report.until_on ? `the answer is due ${showDate(report.until_on)}` : ""].filter(Boolean).join(", ") : "Not yet"],
                [inspection ? "Findings confirmed" : "Report approved", approved ? `${approved.by}, ${showTime(approved.at)}${approved.ref ? `. Accepted by ${approved.ref}, Chief Executive Officer` : ""}` : "Not yet"],
                ["Report sent", at("sent")],
                ...(a.pv ? [["Sent to the QPPV", at("qppv_report")] as Row] : []),
                ...(a.area_kind === "third" ? [["Sent to the third party and Toll Manufacturing", at("maker_report")] as Row] : []),
              ]}
            />
          </>
        ) : closingWaits}
      </Section>

      <Section title="Part C: Answers">
        {!told ? closingWaits : r.standing.length ? r.standing.map((f) => (
          <div key={f.id} style={{ marginBottom: 18 }}>
            <p style={{ marginBottom: 6 }}><b>{findingName(r.number, f)}: {GRADES[f.grade]}</b></p>
            <Facts
              items={f.grade === "recommendation" ? [["What is done about it", said(f.cause, "Not answered yet")], ["Answered by", f.answered_at ? `${f.answered_by}, ${showTime(f.answered_at)}` : "Not yet"]] : [
                ["Root cause", said(f.cause, "Not answered yet")], ["What else it may affect", said(f.impact, "Not answered yet")], ["CAPA", f.capas.length ? `${f.capas.map((c) => c.number).join(", ")}${f.covered_why ? `. ${f.covered_by} covers it: ${f.covered_why}` : ""}` : "Not yet"],
                ["Answered by", f.answered_at ? `${f.answered_by}, ${showTime(f.answered_at)}` : "Not yet"],
              ]}
            />
          </div>
        )) : <p>{approved ? "There is nothing to answer." : "Nothing is to be answered yet."}</p>}
        {told && inspection && r.standing.length ? <Facts items={[["The answer to the Authority", at("authority_answer")]]} /> : null}
        {told && a.pv && r.standing.some((f) => f.grade !== "recommendation") ? <Facts items={[["CAPA plans copied to the QPPV", at("qppv_plan")]]} /> : null}
      </Section>

      <Section title="Part D: Closure">
        <Facts
          items={[
            ...(told ? r.standing.map((f) => [`The evidence of ${shortName(f)}`, f.closed_at ? <Lines key={f.id}>{`${f.closed_note}\nClosed by ${f.closed_by}, ${showTime(f.closed_at)}`}</Lines> : FINDING_STATES[findingState(r, f)]] as Row) : []),
            ["Follow-up audit", r.followUps.map((u) => `${u.number}${u.approved_at ? `, its report approved ${showTime(u.approved_at)}` : ""}`).join("; ") || "None"],
            ...(inspection ? [] : [["What the auditee said of the audit", at("feedback", "Nothing yet")] as Row]),
            ...(told ? [["Documents", evidenceOf(store, r.id).map((e) => e.title).join("; ") || "None"] as Row] : []),
            ...(r.closed_at ? [["Ended", `${r.closer}, ${showTime(r.closed_at)}`], ["Conclusion", said(r.conclusion ?? "")]] as Row[] : missing.length ? [["Still to do", missing.join("; ")] as Row] : []),
            ...(kept ? [["Kept until", showDate(kept)] as Row] : []),
          ]}
        />
      </Section>

      <Section title="Limits and When They Were Met">
        <Clock duties={r.duties} who={(x) => r.duties.find((d) => d.key === x.key)?.who ?? ""} />
      </Section>
      {told && r.events.length ? (
        <Section title="Every Step Written">
          <Written events={r.events} label={(e) => `${stepLabel(e.kind, a.type)}${e.finding_id ? ` (${shortName(r.findings.find((f) => f.id === e.finding_id) ?? { no: 0 })})` : ""}`} until="The answer is due" />
        </Section>
      ) : null}
      <Sign of={inspection ? ["Head of the area: name, signature and date", "QA Manager: name, signature and date"] : ["Lead auditor: name, signature and date", "Auditee's head: name, signature and date", "QA Manager: name, signature and date"]} />
      <p className="small muted" style={{ marginTop: 18 }}>Every time is Cairo time. Paper period: the signed paper original is the official record.</p>
    </div>
  );
}
