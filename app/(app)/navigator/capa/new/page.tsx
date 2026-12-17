import { redirect } from "next/navigation";
import type { Source } from "@/lib/capa";
import { complaintLine } from "@/lib/complaint";
import { issueName, seenIssue } from "@/lib/issue-manager";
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

/** CA-01, CA-02, CP-07, RC-07: Quality opens a CAPA, from an issue, a recall, a complaint or the paper of its source. */
export default async function NewCapa({ searchParams }: { searchParams: Promise<{ issue?: string; recall?: string; complaint?: string }> }) {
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
  const today = cairoDay();
  const start = issue
    ? { title: issue.subject, details: issue.details, source: sourceOf(issue.type), sourceRef: issueName(issue), foundOn: cairoDay(issue.raised_at) }
    : recall
      ? { title: recall.title, details: traced?.detail || recall.details, source: "recall", sourceRef: recall.number, foundOn: traced ? cairoDay(traced.at) : recall.recall.found_on }
      : complaint
        ? { title: complaint.title, details: complaint.complaint.findings.cause || complaint.details, source: "complaint" as const, sourceRef: complaint.number, foundOn: cairoDay(complaint.complaint.received_at) }
        : undefined;
  return (
    <Section title="New CAPA">
      <p>
        {issue ? `It starts from ${issueName(issue)}, and both records name each other.` : recall ? `It starts from ${recall.number}. Keep that number as its reference: the recall finds its CAPA by it.` : complaint ? `It starts from ${complaint.number}. Keep that number as its reference: the complaint finds its CAPA by it.` : "A CAPA is opened within 5 working days of the deviation, complaint, finding or trend it comes from."} Its number will be {nextNumber(store, "capa", today)}.
      </p>
      <ActionForm action={openCapaAction}>
        {issue ? <input type="hidden" name="issue" value={issue.id} /> : null}
        <CapaFields store={store} start={start} />
        <div className="fld">
          <span>Only when it is so</span>
          <div className="checks">
            <Tick name="different">AEGIS says it looks like another CAPA, and it is a different problem</Tick>
            <Tick name="psmf">A critical or major finding of a pharmacovigilance audit: its note is in the PSMF</Tick>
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
