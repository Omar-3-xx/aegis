import Link from "next/link";
import { redirect } from "next/navigation";
import { BATCH_ROWS } from "@/lib/deviation";
import { issueName, mayWrite, seenIssue } from "@/lib/issue-manager";
import { isQuality, nextNumber } from "@/lib/quality-record";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { DEVIATIONS } from "@/server/modules";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { BatchFields, ClassTable, DeviationFields } from "@/ui/deviation-parts";
import { StartFromFile } from "@/ui/fill-from-file";
import { MoreRows } from "@/ui/issue-forms";
import { Send, Short } from "@/ui/quality-forms";
import { openDeviationAction } from "../actions";

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ planned?: string }> }) {
  return { title: (await searchParams).planned === "1" ? "Ask for a planned deviation" : "Report a deviation" };
}

/** DV-01: Quality opens a deviation it found itself; everyone else reports what happened (RP-01). DV-04: anybody asks for a planned one before it happens. */
export default async function NewDeviation({ searchParams }: { searchParams: Promise<{ planned?: string; issue?: string }> }) {
  const user = await requireUser();
  if (!mayWrite(user)) redirect(DEVIATIONS);
  const store = db();
  const quality = isQuality(user);
  const p = await searchParams;
  const planned = p.planned === "1";
  if (!planned && !quality) redirect("/report");
  const issueNo = Number(p.issue);
  const issue = quality && Number.isInteger(issueNo) && issueNo > 0 ? seenIssue(store, user, issueNo) : null;
  return (
    <Section title={planned ? "Ask for a planned deviation" : "Report a deviation"}>
      {planned ? (
        <p>
          A planned deviation is a temporary, deliberate departure from a procedure, for a set time or set batches. A Quality Approver approves it before it starts. A change to a registered detail is never a planned deviation: it goes
          through change control. <Link href={quality ? `${DEVIATIONS}/new` : "/report"}>It has already happened: report it</Link>
        </p>
      ) : (
        <p>
          Make it safe first: hold the stock, stop the equipment, lock the system. Then report it here, the same day. A deviation found in pharmacovigilance is reported within one working day.{" "}
          <Link href={`${DEVIATIONS}/new?planned=1`}>It has not happened yet: ask for a planned deviation</Link>
        </p>
      )}
      <p>
        {issue ? `It starts from ${issueName(issue)}, and both records name each other. ` : ""}Its number will be <span style={{ whiteSpace: "nowrap" }}>{nextNumber(store, "deviation", cairoDay())}</span>.
      </p>
      <details className="panel">
        <summary>How a deviation is classified, with examples</summary>
        <ClassTable />
      </details>
      <ActionForm action={openDeviationAction}>
        <input type="hidden" name="planned" value={planned ? "yes" : "no"} />
        {issue ? <input type="hidden" name="issue" value={issue.id} /> : null}
        <StartFromFile skip={["owner", "number", "finder"]} />
        <DeviationFields store={store} planned={planned} asks="new" />
        <h3>The batches it touches</h3>
        <p className="small muted">Each batch it touches is held at once, labelled and set apart. Leave the row empty when it touches no batch.</p>
        <MoreRows add="Add another batch" rows={Array.from({ length: BATCH_ROWS }, (_, n) => <BatchFields key={n} store={store} no={n} />)} />
        <p className="small muted">Each batch once. Up to {BATCH_ROWS} here; more are added on the deviation.</p>
        {quality ? (
          <details className="panel">
            <summary>It already has a number on paper</summary>
            <Short name="number" label="Its number" hint="Such as DEV-2026-001. It is kept as it is. Left empty, AEGIS gives the next one." max={20} />
          </details>
        ) : null}
        <Send>{planned ? "Ask for it" : "Report it"}</Send>
      </ActionForm>
    </Section>
  );
}
