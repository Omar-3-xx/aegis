import { num } from "@/lib/settings";
import { feedSource, staffReads } from "@/lib/staff-link";
import { showTime } from "@/lib/time";
import { db, requireCan } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Facts, PageHead, Section, Table, Tag } from "@/ui/ui";
import { decideAction, syncAction } from "./actions";

export const metadata = { title: "Staff link" };

const RESULT: Record<string, string> = { applied: "Applied", no_change: "No change", held: "Held", failed: "Failed", released: "Released", discarded: "Discarded" };

export default async function StaffLink() {
  await requireCan("runOperations");
  const store = db();
  const source = feedSource();
  const reads = staffReads(store, 40);
  const held = reads.filter((r) => r.result === "held");

  return (
    <>
      <PageHead
        eyebrow="Staff link · SL-01 to SL-06"
        title={
          <>
            The staff list, <em>from Phoenix.</em>
          </>
        }
        lead="A one-way, read-only feed. AEGIS reads Phoenix every night and when you ask, compares the list with the last one, and records each joiner, mover and leaver. AEGIS never writes to Phoenix."
      />
      <Facts
        items={[
          ["Source", source ? (source.kind === "url" ? "Phoenix, through its authenticated staff feed" : "A file of the same shape (until the Phoenix token is set)") : <span key="n" className="muted">Not set: the read will fail safely until it is</span>],
          ["Safety hold", `A read that would disable more than ${num(store, "P-08")}% of active accounts waits for your decision`],
          ["Fields read", "HR id, name, work e-mail, job title, department, line manager, status, joining and leaving dates. Nothing else."],
        ]}
      />
      <div style={{ marginTop: 16 }}>
        <ActionForm action={syncAction} className="f">
          <button className="btn" type="submit">
            Read the staff list now
          </button>
        </ActionForm>
      </div>

      {held.length ? (
        <Section title="Waiting for your decision" count={held.length}>
          {held.map((r) => (
            <div key={r.id} className="note">
              <b>Read {r.id}, {showTime(r.at)}.</b> {r.detail}
              <div className="acts" style={{ marginTop: 10 }}>
                <ActionForm action={decideAction.bind(null, r.id, true)} className="acts" confirm="Apply this read? The leavers in it will be disabled.">
                  <button className="btn small" type="submit">
                    Release and apply
                  </button>
                </ActionForm>
                <ActionForm action={decideAction.bind(null, r.id, false)} className="acts">
                  <button className="btn ghost small" type="submit">
                    Discard
                  </button>
                </ActionForm>
              </div>
            </div>
          ))}
        </Section>
      ) : null}

      <Section title="Reads" count={reads.length}>
        <Table
          rows={reads}
          keyOf={(r) => r.id}
          empty="No read yet."
          columns={[
            { label: "Read", width: "4.5rem", cell: (r) => <span className="id">{r.id}</span> },
            { label: "When", width: "12rem", cell: (r) => <span className="small">{showTime(r.at)}</span> },
            { label: "Result", width: "8.5rem", cell: (r) => <Tag kind={r.result === "released" ? "applied" : r.result === "discarded" ? "cancelled" : r.result}>{RESULT[r.result] ?? r.result}</Tag> },
            { label: "What it found", cell: (r) => (<>{r.detail}{r.decided_by_name ? <div className="small muted">Decided by {r.decided_by_name}</div> : null}</>) },
            { label: "From", width: "7rem", cell: (r) => <span className="small">{r.source}</span> },
          ]}
        />
      </Section>
    </>
  );
}
