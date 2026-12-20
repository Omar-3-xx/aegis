import Link from "next/link";
import { redirect } from "next/navigation";
import { complaintLine } from "@/lib/complaint";
import { issueName, seenIssue } from "@/lib/issue-manager";
import { isQuality, nextNumber, seenRecord } from "@/lib/quality-record";
import { TYPES, type RecallType } from "@/lib/recall";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { RECALLS } from "@/server/modules";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Send, Short } from "@/ui/quality-forms";
import { RecallFields } from "@/ui/recall-parts";
import { openRecallAction } from "../actions";

export const metadata = { title: "New recall" };

const ABOUT: Record<RecallType, string> = {
  voluntary: "Sato asks itself whether to recall a batch. Open it the moment a defect may need it: the hazard is assessed and decided the same day.",
  statutory: "The Authority directed the recall in a letter. Its limits count from the letter, so nothing waits for a decision here.",
  falsified: "The Authority warns of a falsified product. Customers are told within 24 hours of the letter.",
  mock: "The yearly exercise: one real batch is traced to everyone who received it, within 24 hours. Nobody is asked to send stock back.",
};

/** RC-01: Quality opens a recall, an alert or an exercise. Each kind asks only what it needs. */
export default async function NewRecall({ searchParams }: { searchParams: Promise<{ issue?: string; type?: string; complaint?: string }> }) {
  const user = await requireUser();
  if (!isQuality(user)) redirect(RECALLS);
  const store = db();
  const asked = await searchParams;
  const no = Number(asked.issue);
  const issue = Number.isInteger(no) && no > 0 ? seenIssue(store, user, no) : null;
  const told = Number(asked.complaint);
  const heard = Number.isInteger(told) && told > 0 ? seenRecord(store, user, "complaint", told) : null;
  const complaint = heard ? complaintLine(store, heard) : null;
  const type: RecallType = asked.type && Object.hasOwn(TYPES, asked.type) ? (asked.type as RecallType) : "voluntary";
  const to = (t: string) => `${RECALLS}/new?${new URLSearchParams({ type: t, ...(issue ? { issue: String(issue.id) } : {}), ...(complaint ? { complaint: String(complaint.id) } : {}) })}`;
  return (
    <>
      <nav className="tabbar" aria-label="Which kind of recall">
        {Object.entries(TYPES).map(([t, label]) => (
          <Link key={t} href={to(t)} aria-current={t === type ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <Section title={`New ${TYPES[type].replace(/ [a-z]/g, (c) => c.toUpperCase())}`}>
        <p>
          {ABOUT[type]} {issue ? `It starts from ${issueName(issue)}, and both records name each other. ` : complaint && type !== "mock" ? `It starts from ${complaint.number}. Keep that number as its reference: the complaint finds its recall by it. ` : ""}Its number will be <span style={{ whiteSpace: "nowrap" }}>{nextNumber(store, "recall", cairoDay())}</span>.
        </p>
        <ActionForm key={type} action={openRecallAction}>
          {issue ? <input type="hidden" name="issue" value={issue.id} /> : null}
          <RecallFields
            store={store}
            type={type}
            start={issue && type !== "mock" ? { title: issue.subject, details: issue.details, source: /complaint/i.test(issue.type) ? "complaint" : /deviation/i.test(issue.type) ? "deviation" : "", sourceRef: issueName(issue), foundOn: cairoDay(issue.raised_at) }
              : complaint && type !== "mock" ? { title: complaint.title, details: complaint.details, source: "complaint", sourceRef: complaint.number, foundOn: cairoDay(complaint.complaint.received_at), product: complaint.complaint.product, strength: complaint.complaint.strength, maker: complaint.complaint.maker } : undefined}
          />
          <details className="panel">
            <summary>It already has a number in the paper log</summary>
            <Short name="number" label="Its number" hint="Such as RCL-2026-12-01. It is kept as it is. Left empty, AEGIS gives the next one." max={20} />
          </details>
          <Send>{type === "mock" ? "Start the exercise" : type === "falsified" ? "Open the alert" : "Open the recall"}</Send>
        </ActionForm>
      </Section>
    </>
  );
}
