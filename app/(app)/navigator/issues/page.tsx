import Link from "next/link";
import { listIssues, VIEWS, type IssueLine, type View } from "@/lib/issue-manager";
import { isLate } from "@/lib/issue-reports";
import { issueTypes, PRIORITIES } from "@/lib/issue-setup";
import { canRaise } from "@/lib/issue-workflow";
import { cairoDay, showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { Section } from "@/ui/bar";
import { Icon } from "@/ui/icons";
import { RefreshButton } from "@/ui/refresh";
import { Table, Tag } from "@/ui/ui";

export const metadata = { title: "Issues" };

const TAG = { open: "open", cleared: "done", cancelled: "cancelled" } as const;

/** IM-03: the issues this person may see. The list holds nothing it would refuse to open. */
export default async function Issues({ searchParams }: { searchParams: Promise<{ view?: string; type?: string; q?: string }> }) {
  const user = await requireUser();
  const store = db();
  const p = await searchParams;
  const today = cairoDay();
  const q = (p.q ?? "").trim().slice(0, 200);
  const view: View = p.view && Object.hasOwn(VIEWS, p.view) ? (p.view as View) : q ? "all" : "open";
  const types = issueTypes(store, true);
  const typeId = types.find((t) => t.id === Number(p.type))?.id;
  const rows = listIssues(store, user, { view, typeId, q }, today);
  const to = (v: string) => `/navigator/issues?${new URLSearchParams({ view: v, ...(typeId ? { type: String(typeId) } : {}), ...(q ? { q } : {}) })}`;
  const nothing = !types.length
    ? can(user, "manageIssues") ? "No issue type is set up yet. Start in Issue Admin." : "Quality has not set up the Issue Manager yet."
    : q || typeId ? "No issue matches." : `There is no issue under ${VIEWS[view]}.`;
  return (
    <>
      <nav className="tabbar" aria-label="Which issues">
        {Object.entries(VIEWS).map(([v, label]) => (
          <Link key={v} href={to(v)} aria-current={v === view ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <Section
        title="Issues"
        count={rows.length}
        tools={
          <>
            {canRaise(user) ? (
              <Link href="/navigator/issues/new" title="New issue" aria-label="New issue">
                <Icon name="plus" size={19} />
              </Link>
            ) : null}
            <RefreshButton />
          </>
        }
      >
        {types.length ? (
          <form className="noprint" method="get" style={{ marginBottom: 14 }}>
            <input type="hidden" name="view" value={view} />
            <div className="acts">
              <input type="search" name="q" defaultValue={q} maxLength={200} placeholder="A number, or words in the issue" aria-label="Find an issue" style={{ width: "min(100%, 270px)" }} />
              <select name="type" defaultValue={typeId ?? ""} aria-label="Issue type" style={{ width: "auto", maxWidth: "100%" }}>
                <option value="">All types</option>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <button className="btn ghost" type="submit">
                Show
              </button>
              {q || typeId ? <Link href={`/navigator/issues?view=${view}`}>Clear</Link> : null}
            </div>
          </form>
        ) : null}
        <div className="report many">
          <Table
            rows={rows}
            keyOf={(r) => r.id}
            empty={nothing}
            dim={(r) => r.state === "cancelled"}
            columns={[
              { label: "No.", cell: (r: IssueLine) => <Link className="id" href={`/navigator/issues/${r.id}`}>{r.id}</Link> },
              {
                label: "Subject",
                cell: (r) => (
                  <>
                    <Link href={`/navigator/issues/${r.id}`}>
                      <b>{r.subject}</b>
                    </Link>
                    {r.private ? <span className="small muted"> Private</span> : null}
                    {r.waiting_for ? <div className="small muted">With {r.waiting_for}</div> : null}
                  </>
                ),
              },
              { label: "Type", cell: (r) => r.type },
              { label: "Status", cell: (r) => <Tag kind={TAG[r.state]}>{r.status}</Tag> },
              { label: "Priority", cell: (r) => PRIORITIES[r.priority] },
              { label: "Handler", cell: (r) => r.handler },
              { label: "Raised", cell: (r) => <span className="day">{showDate(cairoDay(r.raised_at))}</span> },
              {
                label: "Target",
                cell: (r) => (r.state === "open" && isLate(r, today) ? <b className="day" style={{ color: "var(--sig)" }}>{showDate(r.target_on)}</b> : <span className="day">{showDate(r.target_on)}</span>),
              },
            ]}
          />
        </div>
      </Section>
    </>
  );
}
