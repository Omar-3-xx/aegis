import Link from "next/link";
import { recordHref } from "@/lib/quality-record";
import { allReports, HARM_SAID, REPORT_VIEWS, safetyOf, stateOf, STATE_SAID, titleOf, type ReportView, type Standing } from "@/lib/report";
import { answerSaid, waits } from "@/lib/safety";
import { showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireCan } from "@/server/context";
import { PageHead, Section, Table, Tag } from "@/ui/ui";

export const metadata = { title: "What people reported" };

const readView = (view: string | undefined, q: string): ReportView => (view && Object.hasOwn(REPORT_VIEWS, view) ? (view as ReportView) : q ? "all" : "waiting");

/** RP-04, RP-07: everything that was reported behind the one door: what it said, and what became of it. */
export default async function Reports({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const user = await requireCan("readEveryIssue");
  const store = db();
  const p = await searchParams;
  const q = (p.q ?? "").trim().slice(0, 200);
  const view = readView(p.view, q);
  const rows = allReports(store, { view, q });
  const sorts = can(user, "manageIssues");
  const harm = (s: Standing) => {
    const asked = safetyOf(store, s.report);
    return asked ? <div className={waits(asked) || asked.safety_case ? "small late" : "small"}>{waits(asked) ? "With Pharmacovigilance" : asked.answer_id && !asked.by_hand ? answerSaid(asked) : "Answered by Pharmacovigilance"}</div> : null;
  };
  return (
    <>
      <PageHead
        eyebrow="Records"
        title={
          <>
            What people reported, <em>and what became of it.</em>
          </>
        }
        lead="In their own words, as they were sent. Each is sorted the same working day, and whoever sent it reads the answer."
      />
      <nav className="views" aria-label="Which reports">
        {Object.entries(REPORT_VIEWS).map(([v, label]) => (
          <Link key={v} href={`/reports?${new URLSearchParams({ view: v, ...(q ? { q } : {}) })}`} aria-current={v === view ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <Section title={REPORT_VIEWS[view]} count={rows.length}>
        <form className="noprint" method="get" style={{ marginBottom: 14 }}>
          <input type="hidden" name="view" value={view} />
          <div className="acts">
            <input type="search" name="q" defaultValue={q} maxLength={200} placeholder="A number, words, a product, a batch or a person" aria-label="Find a report" style={{ width: "min(100%, 340px)" }} />
            <button className="btn ghost" type="submit">
              Show
            </button>
            {q ? <Link href={`/reports?view=${view}`}>Clear</Link> : null}
          </div>
        </form>
        <Table
          rows={rows}
          keyOf={(s) => s.report.id}
          empty={q ? "No report matches." : view === "waiting" ? "Every report is sorted." : "There is no report here."}
          columns={[
            { label: "No.", width: "9rem", cell: ({ report: r }) => <Link className="id" href={`/report/${r.number}`}>{r.number}</Link> },
            {
              label: "In their words",
              cell: ({ report: r, waiting, with: other }) => (
                <>
                  <Link href={waiting && sorts && !other ? `/report/${r.number}/sort` : `/report/${r.number}`}>
                    <b>
                      <bdi>{titleOf(r)}</bdi>
                    </b>
                  </Link>
                  <div className="small muted">
                    {r.by}. {showTime(r.sent_at).replace(/ Cairo time$/, "")}
                    {r.product ? <>. <bdi>{r.product}</bdi></> : null}
                    {r.batch ? <>, batch <bdi>{r.batch}</bdi></> : null}
                  </div>
                </>
              ),
            },
            { label: "Unwell or hurt", width: "19%", cell: (s) => <>{s.report.harmed === "no" ? "No" : <span className="late">{s.report.harmed === "yes" ? "Yes" : HARM_SAID.unsure.en}</span>}{harm(s)}</> },
            {
              label: "Where it stands",
              width: "25%",
              cell: (s) => {
                const state = stateOf(s);
                return (
                  <>
                    <Tag kind={state === "waiting" ? "open wrap" : state === "looking" ? "approved wrap" : "done wrap"}>{state === "waiting" ? "To sort" : STATE_SAID[state].en}</Tag>
                    <div className="small">
                      {s.record ? <><Link href={recordHref(s.record)}>{s.record.number}</Link>, {s.record.owner}</> : null}
                      {s.with ? <> With <Link href={`/report/${s.with.number}`}>{s.with.number}</Link></> : null}
                    </div>
                  </>
                );
              },
            },
          ]}
        />
      </Section>
    </>
  );
}
