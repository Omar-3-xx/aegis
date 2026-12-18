import { searchAudit, type AuditQuery } from "@/lib/audit";
import { isDay, showDate, showTime, datesIn } from "@/lib/time";
import { accessEvents, can } from "@/lib/users";
import { db, requireCan } from "@/server/context";
import { ActionForm, PrintButton } from "@/ui/client";
import { PageHead, PrintHead, Section, Table } from "@/ui/ui";
import { recordAuditPrint, reviewAction, verifyAction } from "./actions";

export const metadata = { title: "Audit trail" };

type Q = { person?: string; ref?: string; action?: string; from?: string; to?: string };

function pretty(json: string | null): string {
  if (!json) return "";
  try {
    const v = JSON.parse(json) as Record<string, unknown>;
    const plain = (x: unknown) => {
      const s = String(x);
      return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) ? showTime(s) : datesIn(s);
    };
    return Object.entries(v).map(([k, x]) => `${k}: ${Array.isArray(x) ? x.map(plain).join(", ") : typeof x === "object" && x !== null ? JSON.stringify(x) : plain(x)}`).join(" · ");
  } catch {
    return json;
  }
}

export default async function Audit({ searchParams }: { searchParams: Promise<Q> }) {
  const user = await requireCan("readAudit");
  const store = db();
  const q = await searchParams;
  const query: AuditQuery = {
    person: q.person?.trim() || undefined,
    ref: q.ref?.trim() || undefined,
    action: q.action?.trim() || undefined,
    from: q.from && isDay(q.from) ? q.from : undefined,
    to: q.to && isDay(q.to) ? q.to : undefined,
    limit: 300,
  };
  const rows = searchAudit(store, query);
  const params = new URLSearchParams(Object.entries(q).filter(([, v]) => typeof v === "string" && v.trim()) as [string, string][]).toString();
  const reviews = store
    .prepare("SELECT r.period_from, r.period_to, r.outcome, r.reviewed_at, u.name FROM audit_reviews r JOIN users u ON u.id = r.reviewer_id ORDER BY r.id DESC LIMIT 10")
    .all() as { period_from: string; period_to: string; outcome: string; reviewed_at: string; name: string }[];
  // C4: who was given a way in, and who used it, over the last 90 days: checked at every review.
  const access = accessEvents(store, new Date(Date.now() - 90 * 86_400_000).toISOString());

  return (
    <>
      <PrintHead title="Audit trail" by={user.name} />
      <PageHead
        eyebrow="Audit trail · AT-01 to AT-07"
        title={
          <>
            Every action, <em>kept for good.</em>
          </>
        }
        lead="AEGIS records every creation, change, signature, print, export and sign-in by itself. No one can change or delete a record, and each record is linked to the one before it, so any change shows."
      />

      <div className="acts noprint" style={{ marginBottom: 6 }}>
        <ActionForm action={verifyAction} className="acts">
          <button className="btn" type="submit">
            Check the chain
          </button>
        </ActionForm>
      </div>

      <Section title="Search">
        <form className="f wide noprint" method="get">
          <div className="row">
            <label className="fld">
              <span>Person</span>
              <input name="person" defaultValue={q.person} />
            </label>
            <label className="fld">
              <span>Record (a code or a name)</span>
              <input name="ref" defaultValue={q.ref} />
            </label>
            <label className="fld">
              <span>Action</span>
              <input name="action" defaultValue={q.action} placeholder="for example Approval" />
            </label>
            <label className="fld">
              <span>From</span>
              <input type="date" name="from" defaultValue={q.from} />
            </label>
            <label className="fld">
              <span>To</span>
              <input type="date" name="to" defaultValue={q.to} />
            </label>
          </div>
          <div className="acts">
            <button className="btn ghost" type="submit">
              Search
            </button>
            <a className="btn ghost" href={`/audit-export${params ? `?${params}` : ""}`}>
              Export CSV
            </a>
            <PrintButton record={recordAuditPrint} label="Print or save as PDF" />
            {can(user, "exportCopies") ? (
              <a className="btn ghost" href={`/word/list/audit-trail${params ? `?${params}` : ""}`}>
                Word copy
              </a>
            ) : null}
          </div>
        </form>
      </Section>

      <Section title={query.from || query.to ? `${query.from ? showDate(query.from) : "The start"} to ${query.to ? showDate(query.to) : "today"}` : "Latest records"} count={`${rows.length}${rows.length === 300 ? " shown, the newest" : ""}`}>
        <Table
          rows={rows}
          keyOf={(a) => a.seq}
          empty="No record matches."
          columns={[
            { label: "No.", width: "4.5rem", cell: (a) => <span className="id">{a.seq}</span> },
            { label: "When", width: "11rem", cell: (a) => <span className="small">{showTime(a.at)}</span> },
            { label: "Who", width: "11rem", cell: (a) => a.actor_name },
            {
              label: "What happened",
              cell: (a) => (
                <>
                  <b>{a.action}</b> <span className="muted small">· {datesIn(a.entity_ref)}</span>
                  <div className="small">{datesIn(a.summary)}</div>
                  {a.reason ? <div className="small">Reason: {a.reason}</div> : null}
                  {a.before_json ? <div className="small muted">Before: {pretty(a.before_json)}</div> : null}
                  {a.after_json ? <div className="small muted">After: {pretty(a.after_json)}</div> : null}
                </>
              ),
            },
          ]}
        />
      </Section>

      <Section title="Access to check at every review: the last 90 days" count={access.length}>
        <p className="small muted">
          Set-up codes, passwords set with them, roles, locks and unlocks. A password set with a code its owner did not ask for, or a role
          nobody asked for, is raised with Quality.
        </p>
        <Table
          rows={access}
          keyOf={(a) => a.seq}
          empty="Nothing in the last 90 days."
          columns={[
            { label: "No.", width: "4.5rem", cell: (a) => <span className="id">{a.seq}</span> },
            { label: "When", width: "11rem", cell: (a) => <span className="small">{showTime(a.at)}</span> },
            { label: "Who", width: "11rem", cell: (a) => a.actor_name },
            {
              label: "What happened",
              cell: (a) => (
                <>
                  <b>{a.action}</b> <span className="muted small">· {a.entity_ref}</span>
                  <div className="small">{a.summary}</div>
                  {a.reason ? <div className="small">Reason: {a.reason}</div> : null}
                </>
              ),
            },
          ]}
        />
      </Section>

      <Section title="Reviews of the audit trail" count={reviews.length}>
        <Table
          rows={reviews}
          keyOf={(r) => r.reviewed_at}
          empty="No review recorded yet."
          columns={[
            { label: "Period", width: "14rem", cell: (r) => `${showDate(r.period_from)} to ${showDate(r.period_to)}` },
            { label: "Outcome", cell: (r) => r.outcome },
            { label: "Reviewed by", width: "16rem", cell: (r) => (<>{r.name}<div className="small muted">{showTime(r.reviewed_at)}</div></>) },
          ]}
        />
        {can(user, "reviewAudit") ? (
          <details className="panel noprint">
            <summary>Record a review</summary>
            <ActionForm action={reviewAction}>
              <div className="row">
                <label className="fld">
                  <span>Period from</span>
                  <input type="date" name="from" required />
                </label>
                <label className="fld">
                  <span>Period to</span>
                  <input type="date" name="to" required />
                </label>
              </div>
              <label className="fld">
                <span>Outcome</span>
                <textarea name="outcome" required />
              </label>
              <button className="btn" type="submit">
                Record the review
              </button>
            </ActionForm>
          </details>
        ) : null}
      </Section>
    </>
  );
}
