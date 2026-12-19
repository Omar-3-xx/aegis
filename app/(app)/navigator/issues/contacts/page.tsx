import Link from "next/link";
import { companies, contacts } from "@/lib/issue-setup";
import { can } from "@/lib/users";
import { db, requireCan } from "@/server/context";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Pick, Reason, Retire } from "@/ui/issue-forms";
import { RefreshButton } from "@/ui/refresh";
import { Table } from "@/ui/ui";
import { companyAction, contactAction } from "../actions";

export const metadata = { title: "Companies and Contacts" };

const HERE = "/navigator/issues/contacts";

/** IM-10: the companies an issue can be about, and the people to speak to there. Quality writes them; the roles that read every issue see them. */
export default async function Contacts({ searchParams }: { searchParams: Promise<{ company?: string; contact?: string }> }) {
  const user = await requireCan("readEveryIssue");
  const store = db();
  const edits = can(user, "manageIssues");
  const asked = await searchParams;
  const firms = companies(store, true);
  const people = contacts(store, true);
  const firm = edits ? firms.find((c) => c.id === Number(asked.company)) : undefined;
  const person = edits ? people.find((c) => c.id === Number(asked.contact)) : undefined;
  const reach = (row?: { phone: string; email: string }) => (
    <div className="row">
      <label className="fld">
        <span>Telephone</span>
        <input name="phone" defaultValue={row?.phone} maxLength={60} inputMode="tel" />
      </label>
      <label className="fld">
        <span>E-mail</span>
        <input type="email" name="email" defaultValue={row?.email} maxLength={150} />
      </label>
    </div>
  );
  const buttons = (change: boolean, add: string) => (
    <div className="acts">
      <button className="btn" type="submit">
        {change ? "Save the changes" : add}
      </button>
      {change ? <Link href={HERE}>Leave it as it is</Link> : null}
    </div>
  );
  const companyForm = (
    <ActionForm action={companyAction.bind(null, firm?.id ?? null)}>
      <label className="fld">
        <span>Company</span>
        <input name="name" defaultValue={firm?.name} minLength={2} maxLength={150} required />
      </label>
      <label className="fld">
        <span>Address</span>
        <input name="address" defaultValue={firm?.address} maxLength={500} />
      </label>
      {reach(firm)}
      <Reason />
      {buttons(!!firm, "Add the company")}
    </ActionForm>
  );
  const contactForm = (
    <ActionForm action={contactAction.bind(null, person?.id ?? null)}>
      <div className="row">
        <label className="fld">
          <span>Contact</span>
          <input name="name" defaultValue={person?.name} minLength={2} maxLength={120} required />
        </label>
        <Pick name="company" label="Company" value={person?.company_id ?? null} options={firms.filter((c) => !c.retired || c.id === person?.company_id).map((c) => ({ value: c.id, label: c.name }))} required />
      </div>
      {reach(person)}
      <Reason />
      {buttons(!!person, "Add the contact")}
    </ActionForm>
  );
  if (firm) return <Section title={`Change ${firm.name}`}>{companyForm}</Section>;
  if (person) return <Section title={`Change ${person.name}`}>{contactForm}</Section>;
  return (
    <>
      <Section title="Companies" count={firms.length} tools={<RefreshButton />}>
        <Table
          rows={firms}
          keyOf={(c) => c.id}
          empty="No company is in the list yet."
          dim={(c) => !!c.retired}
          columns={[
            { label: "Company", cell: (c) => <><b>{edits ? <Link href={`${HERE}?company=${c.id}`}>{c.name}</Link> : c.name}</b>{c.retired ? <span className="small muted"> Out of use</span> : null}<div className="small muted">{c.address}</div></> },
            { label: "Telephone", width: "20%", cell: (c) => c.phone },
            { label: "E-mail", width: "26%", cell: (c) => c.email },
            ...(edits ? [{ label: "In use", width: "20%", cell: (c: (typeof firms)[number]) => <Retire table="im_companies" id={c.id} retired={!!c.retired} /> }] : []),
          ]}
        />
        {edits ? (
          <details className="panel" style={{ marginTop: 14 }}>
            <summary>Add a company</summary>
            {companyForm}
          </details>
        ) : null}
      </Section>
      <Section title="Contacts" count={people.length}>
        <Table
          rows={people}
          keyOf={(c) => c.id}
          empty="No contact is in the list yet."
          dim={(c) => !!c.retired}
          columns={[
            { label: "Contact", cell: (c) => <><b>{edits ? <Link href={`${HERE}?contact=${c.id}`}>{c.name}</Link> : c.name}</b>{c.retired ? <span className="small muted"> Out of use</span> : null}<div className="small muted">{c.company}</div></> },
            { label: "Telephone", width: "20%", cell: (c) => c.phone },
            { label: "E-mail", width: "26%", cell: (c) => c.email },
            ...(edits ? [{ label: "In use", width: "20%", cell: (c: (typeof people)[number]) => <Retire table="im_contacts" id={c.id} retired={!!c.retired} /> }] : []),
          ]}
        />
        {edits && firms.some((c) => !c.retired) ? (
          <details className="panel" style={{ marginTop: 14 }}>
            <summary>Add a contact</summary>
            {contactForm}
          </details>
        ) : null}
      </Section>
    </>
  );
}
