import { redirect } from "next/navigation";
import { isQuality } from "@/lib/quality-record";
import { checkDue, CONTACT_KINDS, contacts, type RecallContact } from "@/lib/recall-contacts";
import { cairoDay, showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { RECALLS } from "@/server/modules";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Pick, Reason } from "@/ui/issue-forms";
import { options, Send, Short } from "@/ui/quality-forms";
import { RefreshButton } from "@/ui/refresh";
import { Table } from "@/ui/ui";
import { checkContactAction, contactAction, retireContactAction } from "../actions";

export const metadata = { title: "Recall contacts" };

/** RC-09: who to call at any hour. Quality writes the list and checks every number once a year. */
export default async function RecallContacts() {
  const user = await requireUser();
  if (!can(user, "readEveryIssue")) redirect(RECALLS);
  const today = cairoDay();
  const writes = isQuality(user);
  const rows = contacts(db(), true);
  const inUse = rows.filter((c) => !c.retired);
  const due = inUse.filter((c) => checkDue(c) <= today).length;
  return (
    <>
      <Section title="Recall contacts" count={inUse.length} tools={<RefreshButton />}>
        <p>
          Who answers at any hour: at the store, each distributor, each manufacturer and Sato itself. Every number is called once a year. {due ? <b style={{ color: "var(--sig)" }}>{due} to check now.</b> : null}
        </p>
        <Table
          rows={rows}
          keyOf={(c) => c.id}
          empty="Nobody is in the list yet."
          dim={(c) => !!c.retired}
          columns={[
            {
              label: "Company",
              cell: (c) => (
                <>
                  <b>{c.name}</b>
                  <div className="small muted">{CONTACT_KINDS[c.kind]}</div>
                  {c.note ? <div className="small">{c.note}</div> : null}
                  {writes ? <Change c={c} /> : null}
                </>
              ),
            },
            { label: "Person", width: "30%", cell: (c) => <>{c.person}<div><a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}>{c.phone}</a></div>{c.email ? <div className="small">{c.email}</div> : null}</> },
            {
              label: "Checked",
              width: "24%",
              cell: (c) => (c.retired ? "Out of use" : (
                <>
                  {showDate(c.checked_on)}
                  <div className="small muted">{c.checker}</div>
                  <div className="small">{checkDue(c) <= today ? <b style={{ color: "var(--sig)" }}>Due since {showDate(checkDue(c))}</b> : `Next by ${showDate(checkDue(c))}`}</div>
                  {writes && c.checked_on !== today ? (
                    <div className="noprint" style={{ marginTop: 6 }}>
                      <ActionForm action={checkContactAction.bind(null, c.id)}>
                        <Send small>They answered today</Send>
                      </ActionForm>
                    </div>
                  ) : null}
                </>
              )),
            },
          ]}
        />
      </Section>
      {writes ? (
        <Section title="Add a Contact">
          <ActionForm action={contactAction.bind(null, null)}>
            <Fields />
            <Send>Add to the list</Send>
          </ActionForm>
        </Section>
      ) : null}
    </>
  );
}

function Fields({ c }: { c?: RecallContact }) {
  return (
    <>
      <div className="row">
        <Short name="name" label="Company" value={c?.name} required />
        <Pick name="kind" label="What it is" value={c?.kind ?? null} options={options(CONTACT_KINDS)} required />
      </div>
      <div className="row">
        <Short name="person" label="Person to call" value={c?.person} required />
        <Short name="phone" label="Phone at any hour" value={c?.phone} max={60} required />
        <Short name="email" label="E-mail" value={c?.email} />
      </div>
      <Short name="note" label="Note" hint="Such as a second number, or who stands in." value={c?.note} max={500} />
    </>
  );
}

function Change({ c }: { c: RecallContact }) {
  if (c.retired) {
    return (
      <details className="panel noprint">
        <summary>Bring back</summary>
        <ActionForm action={retireContactAction.bind(null, c.id, false)}>
          <Reason />
          <Send small>Bring it back</Send>
        </ActionForm>
      </details>
    );
  }
  return (
    <details className="panel noprint">
      <summary>Change</summary>
      <div>
        <ActionForm key={JSON.stringify(c)} action={contactAction.bind(null, c.id)}>
          <Fields c={c} />
          <Reason hint="Changing it counts as checking it today." />
          <Send small>Save the contact</Send>
        </ActionForm>
        <details className="panel">
          <summary>Take it out of use</summary>
          <ActionForm action={retireContactAction.bind(null, c.id, true)}>
            <Reason />
            <Send small warn>Take it out of use</Send>
          </ActionForm>
        </details>
      </div>
    </details>
  );
}
