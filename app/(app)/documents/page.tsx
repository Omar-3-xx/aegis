import Link from "next/link";
import { copiesHeldBy, seesCopies } from "@/lib/copies";
import { parseQuery, searchDocuments } from "@/lib/doc-search";
import { codeWithVersion, getDocument, myDocuments, registerFor, STATUS_LABELS, wasDeleted } from "@/lib/documents";
import { onTheirWay, STAGE_LABELS } from "@/lib/pack";
import { departments } from "@/lib/settings";
import { canWriteSop, isWritten } from "@/lib/sop-text";
import { isBegun } from "@/lib/sop-writing";
import { showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { PrintButton } from "@/ui/client";
import { PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { recordListPrint } from "./actions";

export const metadata = { title: "Documents" };

export default async function Documents({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; dept?: string; deleted?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { q = "", status = "", dept = "", deleted = "" } = await searchParams;
  const mine = myDocuments(store, user);
  const moving = onTheirWay(store, user);
  const found = q.trim() ? searchDocuments(store, user, parseQuery(new URLSearchParams({ q }))) : null;
  const all = can(user, "readAllIssues");
  const names = new Map(departments(store).map((d) => [d.code, d.name]));
  const rows = all
    ? registerFor(store, user, { deleted: status === "deleted" }).filter(
        (r) => (!dept || r.department === dept) && (!status || (status === "in_progress" ? !!r.open_status : status === "deleted" ? !!r.deleted : r.status === status)),
      )
    : [];
  const printList = recordListPrint.bind(null, "master list");
  const goneDoc = deleted ? getDocument(store, deleted) : null;
  const gone = goneDoc && wasDeleted(store, goneDoc) ? goneDoc : null;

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
        {gone ? (
          <p className="note" role="status">
            The draft {gone.code} {gone.title} is deleted. It has left every list and To Do; who deleted it, when and why are kept in the audit trail, and its code is never given to another
            document.
          </p>
        ) : null}
        <form className="find" role="search" method="get" style={{ marginTop: 0 }}>
          <input type="search" name="q" defaultValue={q} maxLength={200} placeholder="Its code, its title or words inside it" aria-label="Find a document" />
          <button className="btn" type="submit">
            Find
          </button>
        </form>

        {found ? (
          <Section title="Found" count={found.total}>
            {found.hits.length ? (
              <ul className="tasks">
                {found.hits.map((h) => (
                  <li key={h.code}>
                    <div>
                      <Link href={`/documents/${h.code}`}>
                        <b>
                          {h.shownCode} {h.title}
                        </b>
                      </Link>
                      {h.snippet ? (
                        <span>
                          {h.snippet.before}
                          <mark>{h.snippet.match}</mark>
                          {h.snippet.after}
                        </span>
                      ) : null}
                    </div>
                    {h.status === "effective" ? <span /> : <Tag kind={h.status}>{h.statusLabel}</Tag>}
                    <Link className="btn ghost" href={`/documents/${h.code}`} aria-label={`Open ${h.shownCode}`}>
                      Open
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty">Nothing found. Try fewer words.</p>
            )}
            {found.total > found.hits.length || found.unread + found.noText ? (
              <p className="small muted">
                {found.total > found.hits.length ? `The best ${found.hits.length} are shown. ` : ""}
                {found.unread + found.noText ? `${countOf(found.unread + found.noText, "document")} can be found by code and title only. ` : ""}
                <Link href={`/navigator/search?q=${encodeURIComponent(q)}`}>Search in detail</Link>
              </p>
            ) : null}
          </Section>
        ) : null}

        {moving.length ? (
          <Section title="On their way" count={moving.length}>
            <Table
              rows={moving}
              keyOf={(m) => m.issue.id}
              empty=""
              columns={[
                { label: "Code", width: "11rem", cell: (m) => <Link className="id" href={`/documents/${m.doc.code}`}>{codeWithVersion(m.doc, m.issue.issue_no)}</Link> },
                { label: "Title", cell: (m) => m.doc.title },
                {
                  label: "Next",
                  width: "16rem",
                  cell: (m) =>
                    m.stage === "write" && isWritten(m.doc.type) && canWriteSop(store, user, m.issue.id) ? (
                      <Link href={`/documents/${m.doc.code}/write`}>{isBegun(store, m.issue.id) ? "Continue writing" : "Start writing"}</Link>
                    ) : (
                      STAGE_LABELS[m.stage]
                    ),
                },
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
              { label: "Title", cell: (d) => <Link className="plain" href={`/documents/${d.code}`}>{d.title}</Link> },
              { label: "In use since", width: "9rem", cell: (d) => showDate(d.effective_date) },
            ]}
          />
        </Section>

        <p className="acts">
          {can(user, "manageDocuments") ? <Link href="/navigator">Browse every document by department</Link> : <Link href="/navigator/search">Find a document by department or by the words in it</Link>}
          {seesCopies(user) || copiesHeldBy(store, user.id).length ? (
            <>
              <span className="muted">·</span>
              <Link href="/documents/copies">{seesCopies(user) ? "Numbered printed copies" : "The printed copies you keep"}</Link>
            </>
          ) : null}
        </p>
      </div>

      {all ? (
        <details className="fold" open={!!dept || !!status}>
          <summary>
            Master list <span className="small muted">{countOf(rows.length, "document")}</span>
          </summary>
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
                  {can(user, "readOpenIssues") ? <option value="in_progress">A new issue in progress</option> : null}
                  <option value="cancelled">Cancelled</option>
                  {can(user, "readOpenIssues") ? <option value="deleted">Deleted drafts</option> : null}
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
        </details>
      ) : null}
    </>
  );
}
