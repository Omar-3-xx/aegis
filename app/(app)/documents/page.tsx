import Link from "next/link";
import { dateIn, sayIn, STATUS_AR } from "@/lib/arabic";
import { copiesHeldBy, seesCopies } from "@/lib/copies";
import { parseQuery, searchDocuments } from "@/lib/doc-search";
import { codeWithVersion, getDocument, myDocuments, registerFor, STATUS_LABELS, wasDeleted } from "@/lib/documents";
import { onTheirWay, STAGE_LABELS, type Stage } from "@/lib/pack";
import { departments } from "@/lib/settings";
import { listRequests, mayAsk } from "@/lib/sop-requests";
import { canWriteSop, isWritten } from "@/lib/sop-text";
import { isBegun } from "@/lib/sop-writing";
import { showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { langOf } from "@/server/lang";
import { PrintButton } from "@/ui/client";
import { InLang, PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { recordListPrint } from "./actions";

/** Where a document stands on its way, in Arabic (GEN-16). */
const STAGE_AR: Record<Stage, string> = { write: "تُكتب", send: "جاهزة للمراجعة", reviewing: "تحت المراجعة", comments: "ملاحظات للرد عليها", sign: "تنتظر التوقيع", approved: "معتمدة، تنتظر موعدها" };

export const metadata = { title: "Documents" };

export default async function Documents({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; dept?: string; deleted?: string }> }) {
  const user = await requireUser();
  const store = db();
  const lang = await langOf(user);
  const say = sayIn(lang);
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
  const requests = listRequests(store, user);
  const goneDoc = deleted ? getDocument(store, deleted) : null;
  const gone = goneDoc && wasDeleted(store, goneDoc) ? goneDoc : null;

  return (
    <InLang lang={lang}>
      <PrintHead title="Master list of controlled documents" by={user.name} />
      <PageHead
        eyebrow={say("Documents", "الوثائق")}
        title={
          <>
            {say("Controlled ", "وثائق ")}
            <em>{say("documents", "العمل")}</em>
          </>
        }
      >
        {can(user, "manageDocuments") || mayAsk(store, user, "change") ? (
          <p className="acts noprint" style={{ marginTop: 14 }}>
            {can(user, "manageDocuments") ? (
              <Link className="btn" href="/documents/new">
                New document
              </Link>
            ) : null}
            {mayAsk(store, user, "change") ? (
              <Link className="btn ghost" href={mayAsk(store, user, "new") ? "/documents/ask" : "/documents/ask?code=choose"}>
                {mayAsk(store, user, "new") ? say("Ask for an SOP", "طلب SOP") : say("Ask for a change", "طلب تعديل")}
              </Link>
            ) : null}
            {requests.length ? <Link href="/documents/requests">{say(`What was asked for (${requests.length})`, `الطلبات (${requests.length})`)}</Link> : null}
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
          <input type="search" name="q" defaultValue={q} maxLength={200} placeholder={say("Its code, its title or words inside it", "الكود، أو العنوان، أو كلمات من داخلها")} aria-label={say("Find a document", "البحث عن وثيقة")} dir="auto" />
          <button className="btn" type="submit">
            {say("Find", "بحث")}
          </button>
        </form>

        {found ? (
          <Section title={say("Found", "نتيجة البحث")} count={found.total}>
            {found.hits.length ? (
              <ul className="tasks">
                {found.hits.map((h) => (
                  <li key={h.code}>
                    <div>
                      <Link href={`/documents/${h.code}`}>
                        <b>
                          <bdi>
                            {h.shownCode} {h.title}
                          </bdi>
                        </b>
                      </Link>
                      {h.snippet ? (
                        <span dir="ltr">
                          {h.snippet.before}
                          <mark>{h.snippet.match}</mark>
                          {h.snippet.after}
                        </span>
                      ) : null}
                    </div>
                    {h.status === "effective" ? <span /> : <Tag kind={h.status}>{say(h.statusLabel, STATUS_AR[h.status])}</Tag>}
                    <Link className="btn ghost" href={`/documents/${h.code}`} aria-label={say(`Open ${h.shownCode}`, `فتح ${h.shownCode}`)}>
                      {say("Open", "فتح")}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty">{say("Nothing found. Try fewer words.", "لا توجد نتيجة. جرّب كلمات أقل.")}</p>
            )}
            {found.total > found.hits.length || found.unread + found.noText ? (
              <p className="small muted">
                {found.total > found.hits.length ? say(`The best ${found.hits.length} are shown. `, `المعروض أقرب ${found.hits.length} نتيجة. `) : ""}
                {found.unread + found.noText ? say(`${countOf(found.unread + found.noText, "document")} can be found by code and title only. `, `بعض الوثائق (${found.unread + found.noText}) تُبحث بالكود والعنوان فقط. `) : ""}
                <Link href={`/navigator/search?q=${encodeURIComponent(q)}`}>{say("Search in detail", "بحث مفصّل")}</Link>
              </p>
            ) : null}
          </Section>
        ) : null}

        {moving.length ? (
          <Section title={say("On their way", "قيد الإعداد")} count={moving.length}>
            <Table
              rows={moving}
              keyOf={(m) => m.issue.id}
              empty=""
              columns={[
                { label: say("Code", "الكود"), width: "11rem", cell: (m) => <Link className="id" href={`/documents/${m.doc.code}`}>{codeWithVersion(m.doc, m.issue.issue_no)}</Link> },
                { label: say("Title", "العنوان"), cell: (m) => <bdi>{m.doc.title}</bdi> },
                {
                  label: say("Next", "الخطوة التالية"),
                  width: "16rem",
                  cell: (m) =>
                    m.stage === "write" && isWritten(m.doc.type) && canWriteSop(store, user, m.issue.id) ? (
                      <Link href={`/documents/${m.doc.code}/write`}>{isBegun(store, m.issue.id) ? say("Continue writing", "متابعة الكتابة") : say("Start writing", "بدء الكتابة")}</Link>
                    ) : (
                      say(STAGE_LABELS[m.stage], STAGE_AR[m.stage])
                    ),
                },
              ]}
            />
          </Section>
        ) : null}

        <Section title={say("For your job", "المطلوبة لوظيفتك")} count={mine.length}>
          <Table
            rows={mine}
            keyOf={(d) => d.code}
            empty={say(`No document is set for the job title ${user.job_title} yet. Quality keeps the training matrix.`, `لم تُحدَّد وثائق لوظيفة \u2068${user.job_title}\u2069 بعد. الجودة هي من يحددها.`)}
            columns={[
              { label: say("Code", "الكود"), width: "11rem", cell: (d) => <Link className="id" href={`/documents/${d.code}`}>{codeWithVersion(d, d.issue_no)}</Link> },
              { label: say("Title", "العنوان"), cell: (d) => <Link className="plain" href={`/documents/${d.code}`}><bdi>{d.title}</bdi></Link> },
              { label: say("In use since", "يُعمل بها من"), width: "9rem", cell: (d) => (d.effective_date ? dateIn(lang, d.effective_date) : "") },
            ]}
          />
        </Section>

        <p className="acts">
          <Link href="/navigator">{say("Every document, by department", "كل الوثائق، حسب الإدارة")}</Link>
          <span className="muted">·</span>
          <Link href="/navigator/changes">{say("What changed lately", "ما تغيّر حديثًا")}</Link>
          {seesCopies(user) || copiesHeldBy(store, user.id).length ? (
            <>
              <span className="muted">·</span>
              <Link href="/documents/copies">{seesCopies(user) ? "Numbered printed copies" : say("The printed copies you keep", "النسخ المطبوعة التي تحتفظ بها")}</Link>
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
    </InLang>
  );
}
