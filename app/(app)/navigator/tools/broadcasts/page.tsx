import { allBroadcasts } from "@/lib/broadcasts";
import { addDays, cairoDay, showDate } from "@/lib/time";
import { db, requireCan } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Section } from "@/ui/bar";
import { Table, Tag } from "@/ui/ui";
import { broadcastAction, withdrawAction } from "../actions";

export const metadata = { title: "Broadcasts" };

/** NV-10: a message for everyone, kept as it was written. */
export default async function Broadcasts() {
  await requireCan("broadcast");
  const rows = allBroadcasts(db());
  const today = cairoDay();
  const state = (b: (typeof rows)[number]) => (b.withdrawn_at ? "Withdrawn" : b.show_to < today ? "Ended" : b.show_from > today ? "Coming" : "Shown now");
  return (
    <>
      <Section title="New Broadcast">
        <ActionForm action={broadcastAction}>
          <label className="fld">
            <span>Message</span>
            <textarea name="message" minLength={3} maxLength={300} required />
            <small>At most 300 characters. It cannot be changed afterwards, only withdrawn.</small>
          </label>
          <div className="row">
            <label className="fld">
              <span>First day</span>
              <input type="date" name="from" defaultValue={today} required />
            </label>
            <label className="fld">
              <span>Last day</span>
              <input type="date" name="to" min={today} defaultValue={addDays(today, 7)} required />
            </label>
          </div>
          <button className="btn" type="submit">
            Show it to everyone
          </button>
        </ActionForm>
      </Section>
      <Section title="Broadcasts" count={rows.length}>
        <Table
          rows={rows}
          keyOf={(b) => b.id}
          empty="No broadcast yet."
          dim={(b) => !!b.withdrawn_at || b.show_to < today}
          columns={[
            { label: "Message", cell: (b) => b.message },
            { label: "Shown", width: "11rem", cell: (b) => `${showDate(b.show_from)} to ${showDate(b.show_to)}` },
            { label: "Set by", width: "9rem", cell: (b) => b.set_by_name },
            {
              label: "State",
              width: "15rem",
              cell: (b) => (
                <>
                  <Tag kind={state(b) === "Shown now" ? "active" : "disabled"}>{state(b)}</Tag>
                  {!b.withdrawn_at && b.show_to >= today ? (
                    <details className="panel">
                      <summary>Withdraw</summary>
                      <ActionForm action={withdrawAction.bind(null, b.id)}>
                        <label className="fld">
                          <span>Reason</span>
                          <input name="reason" minLength={5} required />
                        </label>
                        <button className="btn warn small" type="submit">
                          Withdraw it
                        </button>
                      </ActionForm>
                    </details>
                  ) : null}
                </>
              ),
            },
          ]}
        />
      </Section>
    </>
  );
}
