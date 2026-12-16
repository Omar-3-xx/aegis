import { canLoadStart, LIST_KINDS, LIST_LABELS, listItems, workers, type ListItem } from "@/lib/issue-setup";
import { can } from "@/lib/users";
import { db, requireCan } from "@/server/context";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Pick, Reason, Retire } from "@/ui/issue-forms";
import { Table } from "@/ui/ui";
import { listItemAction, startSetAction } from "../actions";

export const metadata = { title: "Issue Admin" };

/** IM-02: the lists an issue chooses from. Quality writes them; nothing is deleted, an entry is retired. */
export default async function IssueAdmin() {
  const user = await requireCan("readEveryIssue");
  const store = db();
  const edits = can(user, "manageIssues");
  return (
    <>
      {edits && canLoadStart(store) ? (
        <Section title="Proposed Start">
          <p>
            Two issue types (Deviation and Complaint), their questions, two workflows and the lists below, ready to change. They are a proposal until QAS006 and QAS009 are Effective. A CAPA has a log of its own, under CAPA.
          </p>
          <ActionForm action={startSetAction} confirm="Load the proposed start?">
            <Pick name="handler" label="Who handles the first issues" value={null} options={workers(store).map((u) => ({ value: u.id, label: `${u.name}, ${u.job_title}` }))} required hint="Each type can have its own handler afterwards." />
            <div className="acts">
              <button className="btn" type="submit">
                Load the proposed start
              </button>
            </div>
          </ActionForm>
        </Section>
      ) : null}
      {LIST_KINDS.map((kind) => {
        const items = listItems(store, kind, true);
        return (
          <Section key={kind} title={LIST_LABELS[kind].many} count={items.filter((i) => !i.retired).length}>
            <p className="small muted">{LIST_LABELS[kind].about}</p>
            <Table
              rows={items}
              keyOf={(i) => i.id}
              empty="This list is empty."
              dim={(i) => !!i.retired}
              columns={[
                { label: LIST_LABELS[kind].one, cell: (i: ListItem) => <>{i.title}{i.retired ? <span className="small muted"> Out of use</span> : null}</> },
                ...(edits ? [{ label: "In use", width: "40%", cell: (i: ListItem) => <Retire table="im_lists" id={i.id} retired={!!i.retired} /> }] : []),
              ]}
            />
            {edits ? (
              <details className="panel" style={{ marginTop: 10 }}>
                <summary>Add to this list</summary>
                <ActionForm action={listItemAction.bind(null, kind)}>
                  <label className="fld">
                    <span>{LIST_LABELS[kind].one}</span>
                    <input name="title" minLength={2} maxLength={80} required />
                  </label>
                  <Reason />
                  <div className="acts">
                    <button className="btn" type="submit">
                      Add it
                    </button>
                  </div>
                </ActionForm>
              </details>
            ) : null}
          </Section>
        );
      })}
    </>
  );
}
