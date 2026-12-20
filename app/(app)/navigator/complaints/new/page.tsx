import { redirect } from "next/navigation";
import { issueName, mayWrite, seenIssue } from "@/lib/issue-manager";
import { isQuality, nextNumber } from "@/lib/quality-record";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { COMPLAINTS } from "@/server/modules";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { CarryIn } from "@/ui/what-is-this";
import { ComplaintFields } from "@/ui/complaint-parts";
import { StartFromFile } from "@/ui/fill-from-file";
import { Send, Short } from "@/ui/quality-forms";
import { openComplaintAction } from "../actions";

export const metadata = { title: "New complaint" };

/** CP-01: anybody passes a complaint on to Quality. Quality logs its own at once, and one that a paper log already holds. */
export default async function NewComplaint({ searchParams }: { searchParams: Promise<{ issue?: string }> }) {
  const user = await requireUser();
  if (!mayWrite(user)) redirect(COMPLAINTS);
  const store = db();
  const quality = isQuality(user);
  const no = Number((await searchParams).issue);
  const issue = quality && Number.isInteger(no) && no > 0 ? seenIssue(store, user, no) : null;
  return (
    <Section title="New complaint">
      <p>
        {quality ? "It is logged as you save it, and its clock runs from the moment it was received." : "Write down what you heard and pass it to Quality today. Quality logs it and names who follows it, and you see how it goes."}{" "}
        {issue ? `It starts from ${issueName(issue)}, and both records name each other. ` : ""}Its number will be <span style={{ whiteSpace: "nowrap" }}>{nextNumber(store, "complaint", cairoDay())}</span>.
      </p>
      <p className="note">
        <b>Tell nobody a cause, a fault or a result</b> before it is investigated. If somebody was harmed, or the medicine did not work, tell Pharmacovigilance today as well.
      </p>
      <ActionForm action={openComplaintAction}>
        {issue ? <input type="hidden" name="issue" value={issue.id} /> : null}
        <StartFromFile pictures skip={["owner", "number", "receiver", "fromName", "fromContact", "safety", "safetyDetail"]} />
        <ComplaintFields store={store} quality={quality} asks="all" start={issue ? { title: issue.subject, details: issue.details } : undefined} />
        <CarryIn />
        {quality ? (
          <details className="panel">
            <summary>It already has a number in the paper log</summary>
            <Short name="number" label="Its number" hint="Such as CMP-2026-001. It is kept as it is. Left empty, AEGIS gives the next one." max={20} />
          </details>
        ) : null}
        <Send>{quality ? "Log the complaint" : "Pass it to Quality"}</Send>
      </ActionForm>
    </Section>
  );
}
