import Link from "next/link";
import { redirect } from "next/navigation";
import { issueName, mayWrite, seenIssue } from "@/lib/issue-manager";
import { isQuality, nextNumber } from "@/lib/quality-record";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { CHANGES } from "@/server/modules";
import { Section } from "@/ui/bar";
import { ChangeFields } from "@/ui/change-fields";
import { ActionForm } from "@/ui/client";
import { CarryIn } from "@/ui/what-is-this";
import { Send, Short } from "@/ui/quality-forms";
import { proposeAction } from "../../quality-actions";

export const metadata = { title: "Propose a change" };

/** CC-01: anyone who works here proposes a change. Nothing is changed before it is approved. */
export default async function NewChange({ searchParams }: { searchParams: Promise<{ issue?: string }> }) {
  const user = await requireUser();
  if (!mayWrite(user)) redirect(CHANGES);
  const store = db();
  const no = Number((await searchParams).issue);
  const issue = Number.isInteger(no) && no > 0 ? seenIssue(store, user, no) : null;
  return (
    <Section title="Propose a change">
      <p>
        {issue ? `It starts from ${issueName(issue)}, and both records name each other. ` : ""}
        Nothing is changed before it is approved. When only a document changes, use <Link href="/navigator/changes">Document Changes</Link>. A departure that happens once is a deviation: <Link href="/navigator/deviations/new">report it as a deviation</Link>. Its number will be {nextNumber(store, "change", cairoDay())}.
      </p>
      <ActionForm action={proposeAction}>
        {issue ? <input type="hidden" name="issue" value={issue.id} /> : null}
        <ChangeFields store={store} start={issue ? { title: issue.subject, details: "" } : undefined} />
        <CarryIn />
        {isQuality(user) ? (
          <details className="panel">
            <summary>It already has a number in the paper log</summary>
            <Short name="number" label="Its number" hint="Such as CC-2026-001. It is kept as it is. Left empty, AEGIS gives the next one." max={20} />
          </details>
        ) : null}
        <Send>Propose the change</Send>
      </ActionForm>
    </Section>
  );
}
