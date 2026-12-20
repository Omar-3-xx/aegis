import Link from "next/link";
import { redirect } from "next/navigation";
import { companies, contacts, fieldsOf, issueTypes, listItems } from "@/lib/issue-setup";
import { canRaise, canRaiseType } from "@/lib/issue-workflow";
import { addDays, cairoDay, showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { No, Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { CarryIn } from "@/ui/what-is-this";
import { AttachFields, IssueFields } from "@/ui/issue-forms";
import { Table } from "@/ui/ui";
import { raiseAction } from "../actions";

export const metadata = { title: "New issue" };

/** IM-01: anyone who works in AEGIS raises an issue. Its type decides what is asked, who handles it and by when. */
export default async function NewIssue({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const user = await requireUser();
  if (!canRaise(user)) redirect("/navigator/issues");
  const store = db();
  const types = issueTypes(store).filter((t) => canRaiseType(user, t));
  const asked = Number((await searchParams).type);
  const type = types.find((t) => t.id === asked);
  if (!type) {
    return (
      <Section title="What kind of problem is it?">
        <Table
          rows={types.map((t, i) => ({ ...t, no: i + 1 }))}
          keyOf={(t) => t.id}
          empty={can(user, "manageIssues") ? "No kind of problem is set up yet. Set them up in one step in Issue admin." : "Quality has not set up the Issue Manager yet. Tell Quality what happened."}
          columns={[
            { label: "No.", width: "4rem", cell: (t) => <No n={t.no} /> },
            { label: "Issue type", width: "26%", cell: (t) => <Link href={`/navigator/issues/new?type=${t.id}`}><b>{t.name}</b></Link> },
            { label: "When to use it", cell: (t) => t.about },
            { label: "Handled by", width: "22%", cell: (t) => t.handler_name },
          ]}
        />
        <p>
          A patient, a doctor or a pharmacy is not satisfied with a product? <Link href="/navigator/complaints/new">Report a complaint</Link>
        </p>
        <p>
          Something was not done as its procedure says? <Link href="/navigator/deviations/new">Report a deviation</Link>
        </p>
        <p className="small muted">An adverse event is never raised here. Tell Pharmacovigilance the same working day.</p>
      </Section>
    );
  }
  return (
    <Section title={`Report: ${type.name}`}>
      <p>
        {type.about} It goes to {type.handler_name}, with a target of {showDate(addDays(cairoDay(), type.target_days))}. <Link href="/navigator/issues/new">Choose another type</Link>
      </p>
      <ActionForm action={raiseAction.bind(null, type.id)}>
        <CarryIn title="subject" />
        <IssueFields
          type={type}
          fields={fieldsOf(store, type.id)}
          companies={companies(store)}
          contacts={contacts(store)}
          lists={{ severity: listItems(store, "severity"), category: listItems(store, "category"), product: listItems(store, "product") }}
        >
          <AttachFields folded="Attach a file, a link or a document" />
        </IssueFields>
        <div className="acts">
          <button className="btn" type="submit">
            Raise the issue
          </button>
        </div>
      </ActionForm>
    </Section>
  );
}
