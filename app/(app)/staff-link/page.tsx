import { EVERYONE, howTheyGo, QUALITY_TEAM, QUIET_MINUTES, reached, teams } from "@/lib/messages";
import { phoenixKey } from "@/lib/phoenix-entry";
import { num } from "@/lib/settings";
import { feedSource, staffReads } from "@/lib/staff-link";
import { showDate, showTime } from "@/lib/time";
import { countOf } from "@/lib/words";
import { db, requireCan } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Facts, PageHead, Section, Table, Tag } from "@/ui/ui";
import { phoenixAddress } from "@/server/phoenix";
import { decideAction, syncAction, whoAction } from "./actions";

export const metadata = { title: "Staff link" };

const RESULT: Record<string, string> = { applied: "Applied", no_change: "No change", held: "Held", failed: "Failed", released: "Released", discarded: "Discarded" };

export default async function StaffLink() {
  await requireCan("runOperations");
  const store = db();
  const source = feedSource();
  const reads = staffReads(store, 40);
  const held = reads.filter((r) => r.result === "held");
  const go = howTheyGo(store);
  const teamList = teams(store);
  const quiet = !go.readAt || Date.now() - Date.parse(go.readAt) > QUIET_MINUTES * 60_000;
  const missing = [
    ...((process.env.AEGIS_MESSAGES_TOKEN?.trim().length ?? 0) >= 32 ? [] : ["the token Phoenix reads with"]),
    ...(phoenixKey() ? [] : ["the key Phoenix signs with"]),
    ...(phoenixAddress() ? [] : ["the address of AEGIS inside Phoenix"]),
  ];

  return (
    <>
      <PageHead
        eyebrow="Staff link · SL-01 to SL-07"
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

      <Section title="Messages in Phoenix">
        <p className="small muted">
          What waits for a person in AEGIS is told where they already are. Once each working morning at most, and at once for harm to a patient, a recall, and the last day at the Authority. These three go to whoever has the work, chosen here or not. One that nobody opens for two hours is told to you. The same people choose their password from Phoenix, with no code. AEGIS prepares the lines and Phoenix reads them: a line says how many and by when, never about whom or what.
        </p>
        <Facts
          items={[
            ["Goes to", go.to.length ? countOf(reached(store, go.to), "person", "people") : <span key="w" className="muted">Nobody yet</span>],
            ["Last read by Phoenix", go.readAt ? <span key="r">{showTime(go.readAt)} {quiet && go.to.length ? <Tag kind="failed">Quiet for over an hour</Tag> : null}</span> : <span key="r" className="muted">Never</span>],
            ...(missing.length ? [["Not set on the host", missing.join(", ")] as [string, string]] : []),
          ]}
        />
        <details className="panel" open={!go.to.length}>
          <summary>Choose who</summary>
          <ActionForm action={whoAction}>
            <fieldset className="plain">
              {[
                { key: QUALITY_TEAM, name: "Quality and the administrators", people: null as number | null },
                ...teamList.map((t) => ({ key: t.key, name: `The team of ${t.name}`, people: t.people as number | null })),
                { key: EVERYONE, name: "Everyone", people: null },
              ].map((o) => (
                <label key={o.key} className="check">
                  <input type="checkbox" name="who" value={o.key} defaultChecked={go.to.includes(o.key)} />
                  <span>
                    {o.name} {o.people ? <small className="muted">{countOf(o.people, "person", "people")} and their manager</small> : null}
                  </span>
                </label>
              ))}
            </fieldset>
            <button className="btn" type="submit">
              Save
            </button>
          </ActionForm>
        </details>
        <Table
          rows={go.days}
          keyOf={(d) => d.day}
          empty="Nothing was sent in the last seven days."
          columns={[
            { label: "Day", width: "12rem", cell: (d) => showDate(d.day) },
            { label: "Messages", width: "8rem", cell: (d) => d.sent },
            { label: "Taken by Phoenix", width: "9rem", cell: (d) => d.handed },
            { label: "Opened", cell: (d) => d.opened },
          ]}
        />
        {go.silent.length ? (
          <p className="note">
            <b>Told at least twice this week, and opened nothing:</b> {go.silent.map((s) => s.user.name).join(", ")}.
          </p>
        ) : null}
      </Section>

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
