import { redirect } from "next/navigation";
import { auditLine, findingName, GRADES, readsFindings } from "@/lib/audit-record";
import type { Source } from "@/lib/capa";
import { complaintLine } from "@/lib/complaint";
import { CAUSES, CLASSES, dvLine } from "@/lib/deviation";
import { issueName, seenIssue } from "@/lib/issue-manager";
import { ncLine } from "@/lib/nonconformance";
import { isQuality, nextNumber, seenRecord } from "@/lib/quality-record";
import { recallLine } from "@/lib/recall";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { CAPA } from "@/server/modules";
import { Section } from "@/ui/bar";
import { CapaFields } from "@/ui/capa-fields";
import { ActionForm } from "@/ui/client";
import { Send, Short, Tick } from "@/ui/quality-forms";
import { openCapaAction } from "../../quality-actions";

export const metadata = { title: "New CAPA" };

/** The type of an issue says where its CAPA comes from, when Quality named that type after the source. */
const sourceOf = (type: string): Source | "" => (/deviation/i.test(type) ? "deviation" : /complaint/i.test(type) ? "complaint" : /change/i.test(type) ? "change" : "");

/** CA-01, CA-02, CP-07, RC-07, AU-08, RL-11, DV-08: Quality opens a CAPA, from an issue, a recall, a complaint, a finding of an audit, a non-conformance report, a deviation or the paper of its source. */
export default async function NewCapa({ searchParams }: { searchParams: Promise<{ issue?: string; recall?: string; complaint?: string; audit?: string; finding?: string; nonconformance?: string; deviation?: string }> }) {
  const user = await requireUser();
  if (!isQuality(user)) redirect(CAPA);
  const store = db();
  const asked = await searchParams;
  const [no, from, told] = [Number(asked.issue), Number(asked.recall), Number(asked.complaint)];
  const issue = Number.isInteger(no) && no > 0 ? seenIssue(store, user, no) : null;
  const seen = Number.isInteger(from) && from > 0 ? seenRecord(store, user, "recall", from) : null;
  const recall = seen ? recallLine(store, seen) : null;
  const heard = Number.isInteger(told) && told > 0 ? seenRecord(store, user, "complaint", told) : null;
  const complaint = heard ? complaintLine(store, heard) : null;
  // What an exercise has to put right is the gaps it found, on the day it found them.
  const traced = recall?.step("mock_done");
  const looked = Number(asked.audit);
  const held = Number.isInteger(looked) && looked > 0 ? seenRecord(store, user, "audit", looked) : null;
  const audit = held ? auditLine(store, held) : null;
  const finding = audit && readsFindings(user, audit) ? audit.standing.find((f) => String(f.no) === asked.finding) : undefined;
  const ref = audit && finding ? findingName(audit.number, finding) : "";
  const graded = finding && finding.grade !== "recommendation" ? finding.grade : undefined;
  const reported = Number(asked.nonconformance);
  const ncr = Number.isInteger(reported) && reported > 0 ? seenRecord(store, user, "nonconformance", reported) : null;
  const report = ncr ? ncLine(store, ncr) : null;
  const departed = Number(asked.deviation);
  const dvr = Number.isInteger(departed) && departed > 0 ? seenRecord(store, user, "deviation", departed) : null;
  const deviation = dvr ? dvLine(store, dvr) : null;
  const why = deviation?.dev.investigation;
  const today = cairoDay();
  const start = issue
    ? { title: issue.subject, details: issue.details, source: sourceOf(issue.type), sourceRef: issueName(issue), foundOn: cairoDay(issue.raised_at) }
    : recall
      ? { title: recall.title, details: traced?.detail || recall.details, source: "recall", sourceRef: recall.number, foundOn: traced ? cairoDay(traced.at) : recall.recall.found_on }
      : complaint
        ? { title: complaint.title, details: complaint.complaint.findings.cause || complaint.details, source: "complaint" as const, sourceRef: complaint.number, foundOn: cairoDay(complaint.complaint.received_at) }
        : audit && finding
          ? {
              title: finding.text.length <= 200 && !finding.text.includes("\n") ? finding.text : `Finding ${ref}: ${audit.audit.area}`, details: `${finding.text}\n\nEvidence: ${finding.evidence}${finding.requirement ? `\n\nIt breaks: ${finding.requirement}` : ""}${finding.cause ? `\n\nThe auditee's answer: ${finding.cause}` : ""}`,
              source: (audit.audit.type === "inspection" ? "inspection" : audit.audit.pv ? "pv" : audit.audit.area_kind === "third" ? "supplier_audit" : "internal_audit") satisfies Source, sourceRef: ref, foundOn: cairoDay(finding.found_at),
              ...(graded ? { priority: graded, priorityReason: `The audit graded it ${GRADES[graded].toLowerCase()}.` } : {}),
            }
          : report
            ? { title: report.title, details: [report.report.failed, report.report.investigation.cause ? `Root cause: ${report.report.investigation.cause}` : ""].filter(Boolean).join("\n\n"), source: "deviation" as const, sourceRef: report.number, foundOn: cairoDay(report.report.found_at) }
            : deviation && why
              ? {
                  title: deviation.title,
                  details: [deviation.details, why.cause ? `Root cause: ${why.cause}` : "", why.category ? `Category: ${CAUSES[why.category as keyof typeof CAUSES]}` : ""].filter(Boolean).join("\n\n"),
                  source: "deviation" as const, sourceRef: deviation.number, foundOn: cairoDay(deviation.dev.found_at),
                  ...(deviation.class ? { priority: deviation.class.class, priorityReason: `The deviation is classified ${CLASSES[deviation.class.class].toLowerCase()}.` } : {}),
                }
              : undefined;
  return (
    <Section title="New CAPA">
      <p>
        {issue ? `It starts from ${issueName(issue)}, and both records name each other.` : recall ? `It starts from ${recall.number}. Keep that number as its reference: the recall finds its CAPA by it.` : complaint ? `It starts from ${complaint.number}. Keep that number as its reference: the complaint finds its CAPA by it.` : report ? `It starts from ${report.number}. Keep that number as its reference: the report finds its CAPA by it.` : deviation ? `It starts from ${deviation.number}. Keep that number as its reference: the deviation finds its CAPA by it.` : finding ? `It answers ${ref}. Keep that as its reference: the audit finds its CAPA by it, and its priority is never lighter than the grade of the finding.` : "A CAPA is opened within 5 working days of the deviation, complaint, finding or trend it comes from."} Its number will be {nextNumber(store, "capa", today)}.
      </p>
      <ActionForm action={openCapaAction}>
        {issue ? <input type="hidden" name="issue" value={issue.id} /> : null}
        <CapaFields store={store} start={start} />
        <div className="fld">
          <span>Only when it is so</span>
          <div className="checks">
            <Tick name="different">AEGIS says it looks like another CAPA, and it is a different problem</Tick>
            <Tick name="psmf" checked={!!audit?.audit.pv && (graded === "critical" || graded === "major")}>A critical or major finding of a pharmacovigilance audit: its note is in the PSMF</Tick>
          </div>
        </div>
        <details className="panel">
          <summary>It already has a number in the paper log</summary>
          <Short name="number" label="Its number" hint="Such as CAPA-2026-001 or DEV-2026-001. It is kept as it is. Left empty, AEGIS gives the next one." max={20} />
        </details>
        <Send>Open the CAPA</Send>
      </ActionForm>
    </Section>
  );
}
