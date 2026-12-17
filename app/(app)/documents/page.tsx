import Link from "next/link";
import { codeWithVersion, myDocuments, register, searchEffective, STATUS_LABELS } from "@/lib/documents";
import { onTheirWay, STAGE_LABELS } from "@/lib/pack";
import { departments } from "@/lib/settings";
import { showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { PrintButton } from "@/ui/client";
import { PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { recordListPrint } from "./actions";

export const metadata = { title: "Documents" };

export default async function Documents({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; dept?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { q = "", status = "", dept = "" } = await searchParams;
  const mine = myDocuments(store, user);
  const moving = onTheirWay(store, user);
  const found = q.trim() ? searchEffective(store, q) : [];
  const all = can(user, "readAllIssues");
  const names = new Map(departments(store).map((d) => [d.code, d.name]));
  const rows = all
    ? register(store).filter((r) => (!dept || r.department === dept) && (!status || (status === "in_progress" ? !!r.open_status : r.status === status)))
    : [];
  const printList = recordListPrint.bind(null, "master list");

  return (
    <>
      <PrintHead title="Master list of controlled documents" by={user.name} />
      <PageHead
        eyebrow="Document control"
        title={
          <>
            Controlled <em>documents</em>
          </>
        }
        lead="Only the Effective issue is the working version. A print or download carries your name, the time and the words For Information."
      >
        {can(user, "manageDocuments") ? (
          <p className="acts noprint" style={{ marginTop: 14 }}>
            <Link className="btn" href="/documents/new">
              New document
            </Link>
          </p>
        ) : null}
      </PageHead>

      <div className="noprint">
        {moving.length ? (
          <Section title="On their way" count={moving.length}>
            <Table
              rows={moving}
              keyOf={(m) => m.issue.id}
              empty=""
              columns={[
                { label: "Code", width: "11rem", cell: (m) => <Link className="id" href={`/documents/${m.doc.code}`}>{codeWithVersion(m.doc, m.issue.issue_no)}</Link> },
                { label: "Title", cell: (m) => m.doc.title },
                { label: "Next", width: "16rem", cell: (m) => STAGE_LABELS[m.stage] },
              ]}
            />
          </Section>
        ) : null}

        <Section title="For your job" count={mine.length}>
          <Table
            rows={mine}
            keyOf={(d) => d.code}
            empty={`No document is set for the job title ${user.job_title} yet. Quality keeps the training matrix.`}
            columns={[
              { label: "Code", width: "11rem", cell: (d) => <Link className="id" href={`/documents/${d.code}`}>{codeWithVersion(d, d.issue_no)}</Link> },
              { label: "Title", cell: (d) => d.title },
              { label: "Issue", width: "5rem", cell: (d) => String(d.issue_no).padStart(2, "0") },
              { label: "Effective", width: "9rem", cell: (d) => showDate(d.effective_date) },
            ]}
          />
        </Section>

        <Section title="Search every Effective document">
          <form className="f wide" method="get">
            <div className="row">
              <label className="fld">
                <span>Code or words of the title</span>
                <input type="search" name="q" defaultValue={q} />
              </label>
            </div>
            <button className="btn ghost" type="submit">
              Search
            </button>
          </form>
          {q.trim() ? (
            <div style={{ marginTop: 14 }}>
              <Table
                rows={found}
                keyOf={(d) => d.code}
                empty="No Effective document matches."
                columns={[
                  { label: "Code", width: "11rem", cell: (d) => <Link className="id" href={`/documents/${d.code}`}>{codeWithVersion(d, d.issue_no)}</Link> },
                  { label: "Title", cell: (d) => d.title },
                  { label: "Department", width: "12rem", cell: (d) => names.get(d.department) ?? d.department },
                  { label: "Effective", width: "9rem", cell: (d) => showDate(d.effective_date) },
                ]}
              />
            </div>
          ) : null}
        </Section>
      </div>

      {all ? (
        <Section title="Master list" count={countOf(rows.length, "document")}>
          <form className="f wide noprint" method="get" style={{ marginBottom: 14 }}>
            <div className="row">
              <label className="fld">
                <span>Department</span>
                <select name="dept" defaultValue={dept}>
                  <option value="">All departments</option>
                  {[...names].map(([code, name]) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                <span>Status</span>
                <select name="status" defaultValue={status}>
                  <option value="">Every status</option>
                  <option value="effective">Effective</option>
                  <option value="in_progress">A new issue in progress</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>
            </div>
            <div className="acts">
              <button className="btn ghost" type="submit">
                Show
              </button>
              <PrintButton record={printList} label="Print the master list" />
              {can(user, "exportCopies") ? (
                <a className="btn ghost" href="/word/list/master-list">
                  Word copy
                </a>
              ) : null}
            </div>
          </form>
          <Table
            rows={rows}
            keyOf={(r) => r.id}
            empty="No document matches."
            dim={(r) => !!r.cancelled}
            columns={[
              {
                label: "Code",
                width: "9rem",
                cell: (r) => (
                  <>
                    <Link className="id" href={`/documents/${r.code}`}>{r.issue_no ? codeWithVersion(r, r.issue_no) : r.code}</Link>
                    {r.issue_no ? <div className="small muted">Issue {String(r.issue_no).padStart(2, "0")}</div> : null}
                  </>
                ),
              },
              { label: "Title", cell: (r) => r.title },
              {
                label: "Dates",
                width: "10rem",
                cell: (r) =>
                  r.effective_date ? (
                    <>
                      <div>Effective {showDate(r.effective_date)}</div>
                      <div className="small muted">Issued {showDate(r.issue_date)}</div>
                      <div className="small muted">Review {showDate(r.next_review_date)}</div>
                    </>
                  ) : (
                    <span className="muted">None yet</span>
                  ),
              },
              { label: "Process owner", width: "9rem", cell: (r) => r.process_owner },
              {
                label: "Status",
                width: "8.5rem",
                cell: (r) => (
                  <>
                    {r.status ? <Tag kind={r.status}>{STATUS_LABELS[r.status]}</Tag> : <span className="muted">Not yet effective</span>}
                    {r.open_status ? <div className="small muted">New issue: {STATUS_LABELS[r.open_status]}</div> : null}
                  </>
                ),
              },
            ]}
          />
        </Section>
      ) : null}
    </>
  );
}
