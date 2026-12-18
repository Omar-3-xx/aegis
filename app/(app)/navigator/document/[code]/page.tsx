import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import {
  appendicesOf, canSeeIssue, codeWithVersion, distribution, effectiveIssue, formsOf, getDocument, getDocumentById, isReviewerOf, issuesSeenBy, openIssue, pad, RETENTION_LABELS, reviewsOf, STATUS_LABELS,
  type DocumentRow,
} from "@/lib/documents";
import { canGiveFeedback } from "@/lib/feedback";
import { journalOf } from "@/lib/journal";
import { accessText, folderAccess, folderPath, visibleDocuments } from "@/lib/navigator";
import { departments } from "@/lib/settings";
import { cairoDay, datesIn, showDate, showTime } from "@/lib/time";
import { CAN, can, listUsers, ROLE_LABELS } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { Gauge, Road, Section, type Step } from "@/ui/bar";
import { Icon } from "@/ui/icons";
import { JournalList } from "@/ui/journal";
import { RefreshButton } from "@/ui/refresh";
import { Facts, Table, Tag } from "@/ui/ui";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: decodeURIComponent((await params).code) };
}

/**
 * NV-03: an open document with its tabs. It only reads: every change to a document is made on its own page under
 * Documents, where the checks and the forms are.
 */
export default async function RecordPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  if (!doc) notFound();
  const readAll = can(user, "readAllIssues");
  const eff = effectiveIssue(store, doc.id);
  const open = openIssue(store, doc.id);
  const seeOpen = !!open && canSeeIssue(user, open, isReviewerOf(store, user.id, open.id));
  // DC-09, AC-07: a document opens only for someone who may see one of its issues (the Inspector: Effective or Obsolete).
  const seen = issuesSeenBy(store, user, doc.id);
  if (!eff && !seeOpen && !(readAll && seen.length)) notFound();

  const names = new Map(listUsers(store).map((p) => [p.id, p.name]));
  const nameOf = (id: number | null) => (id ? (names.get(id) ?? "") : "");
  const deptName = departments(store).find((d) => d.code === doc.department)?.name ?? doc.department;
  const shown = eff ?? (seeOpen ? open : null);
  const status = doc.cancelled ? "cancelled" : eff ? "effective" : (open?.status ?? "draft");

  // A tab whose part is not this person's is left out.
  const tabs = [
    { id: "details", label: "Details", on: true },
    { id: "journal", label: "Journal", on: can(user, "readAudit") },
    { id: "documents", label: "Documents", on: true },
    { id: "workflow", label: "Workflow", on: seeOpen || readAll },
    { id: "departments", label: "Departments", on: readAll },
    { id: "access", label: "Access", on: true },
  ].filter((t) => t.on);
  const asked = (await searchParams).tab;
  const tab = tabs.find((t) => t.id === asked)?.id ?? "details";

  return (
    <>
      <nav className="tabbar" aria-label={`Parts of ${doc.code}`}>
        {tabs.map((t) => (
          <Link key={t.id} href={`/navigator/document/${doc.code}?tab=${t.id}`} aria-current={t.id === tab ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <h1 className="rec-line">
        <span className="id">{shown ? codeWithVersion(doc, shown.issue_no) : doc.code}</span>
        <span>{doc.title}</span>
        <Tag kind={status}>{STATUS_LABELS[status]}</Tag>
      </h1>
      {tab === "details" ? <Details /> : null}
      {tab === "journal" ? (
        <JournalList
          entries={journalOf(store, doc.code).map((e) => ({ ...e, at: showTime(e.at).replace(/ Cairo time$/, ""), detail: datesIn(e.detail) }))}
          addHref={canGiveFeedback(user) && !doc.cancelled ? `/navigator/feedback?doc=${doc.code}` : null}
          auditHref={`/audit?ref=${encodeURIComponent(doc.code)}`}
        />
      ) : null}
      {tab === "documents" ? <Documents /> : null}
      {tab === "workflow" ? <Workflow /> : null}
      {tab === "departments" ? <Departments /> : null}
      {tab === "access" ? <Access /> : null}
    </>
  );

  function Details() {
    const parent = doc!.parent_id ? getDocumentById(store, doc!.parent_id) : null;
    return (
      <Section
        title="Details"
        tools={
          <>
            {shown && (shown.effective_sha256 ?? shown.file_sha256) && !doc!.cancelled ? (
              <Link href={`/navigator?doc=${doc!.code}`} title="Read the document" aria-label="Read the document">
                <Icon name="page" size={18} />
              </Link>
            ) : null}
            <RefreshButton />
          </>
        }
      >
        <Facts
          items={[
            ["Code", <span key="c" className="id">{doc!.code}</span>],
            ["Title", doc!.title],
            ["Kind", doc!.type],
            ["Department", deptName],
            ["Belongs to", parent ? <Link key="p" className="id" href={`/navigator/document/${parent.code}`}>{parent.code}</Link> : "Stands on its own"],
            ["Process owner", doc!.process_owner],
            ["Retention", RETENTION_LABELS[doc!.retention_class]],
            ...(eff
              ? ([
                  ["Issue", pad(eff.issue_no, 2)],
                  ["Issue date", showDate(eff.issue_date)],
                  ["Effective from", showDate(eff.effective_date)],
                  ["Next review", showDate(eff.next_review_date)],
                  ["Approved by", eff.approver_id ? `${nameOf(eff.approver_id)}, ${ROLE_LABELS.quality_approver}, on ${showDate(eff.approved_on)}` : ""],
                ] as [string, ReactNode][])
              : ([["Effective issue", doc!.cancelled ? "None: the document is cancelled." : "None yet"]] as [string, ReactNode][])),
          ]}
        />
        <p>
          <Link href={`/documents/${doc!.code}`}>Its page under Documents</Link>
        </p>
      </Section>
    );
  }

  function Documents() {
    // A person is shown only the forms and appendices they may open (DC-09).
    const opens = can(user, "readOpenIssues") ? null : new Set(visibleDocuments(store, user).map((d) => d.code));
    const rows = [...formsOf(store, doc!.id), ...appendicesOf(store, doc!.id)].filter((f) => !opens || opens.has(f.code));
    const issues = readAll ? seen : [];
    return (
      <>
        <Section title="Forms and Appendices" count={rows.length} tools={<RefreshButton />}>
          <Table
            rows={rows}
            keyOf={(f: DocumentRow) => f.id}
            empty="No form or appendix belongs to this document."
            dim={(f) => !!f.cancelled}
            columns={[
              { label: "Code", width: "11rem", cell: (f) => <Link className="id" href={`/navigator/document/${f.code}`}>{f.code}</Link> },
              { label: "Title", cell: (f) => f.title },
              { label: "Kind", width: "8rem", cell: (f) => f.type },
            ]}
          />
        </Section>
        {issues.length ? (
          <Section title="Every Issue" count={issues.length}>
            <Table
              rows={issues}
              keyOf={(i) => i.id}
              empty=""
              dim={(i) => i.status === "obsolete" || i.status === "cancelled"}
              columns={[
                { label: "Issue", width: "5rem", cell: (i) => pad(i.issue_no, 2) },
                { label: "Status", width: "9rem", cell: (i) => <Tag kind={i.status}>{STATUS_LABELS[i.status]}</Tag> },
                { label: "What changed", cell: (i) => i.change_summary },
                { label: "Effective", width: "8rem", cell: (i) => showDate(i.effective_date) },
                {
                  label: "Files",
                  width: "9rem",
                  cell: (i) => (
                    <span className="small">
                      {i.file_sha256 ? <a href={`/files/${i.id}/file`} target="_blank" rel="noopener">Document</a> : null}
                      {i.scan_sha256 ? <> · <a href={`/files/${i.id}/scan`} target="_blank" rel="noopener">Signed</a></> : null}
                    </span>
                  ),
                },
              ]}
            />
          </Section>
        ) : null}
      </>
    );
  }

  function Workflow() {
    const today = cairoDay();
    const steps = open && seeOpen ? reviewsOf(store, open.id) : [];
    const round = Math.max(0, ...steps.map((r) => r.round));
    const asked = steps.filter((r) => r.round === round);
    const issue = open && seeOpen ? open : eff;
    const at = issue ? ["draft", "in_review", "approved", "effective"].indexOf(issue.status) : -1;
    const road: Step[] = !issue ? [] : [
      { label: "Draft", line: `${nameOf(issue.author_id)} writes it` },
      { label: "In Review", line: asked.length ? `${asked.filter((r) => r.responded_at).length} of ${asked.length} answered, round ${round}` : at > 1 ? "Reviewed" : "Not sent yet" },
      { label: "Approved", line: issue.approver_id ? `${nameOf(issue.approver_id)}, ${showDate(issue.approved_on)}` : "Signed on paper, then recorded" },
      { label: "Effective", line: issue.effective_date ? `From ${showDate(issue.effective_date)}` : "On its effective date" },
    ].map((s, n) => ({ ...s, state: n === at && at < 3 ? "now" : n <= at ? "done" : "next" }) as Step);
    return (
      <>
        <Section title={open && seeOpen ? `Issue ${pad(open.issue_no, 2)} in Progress` : "Workflow"} tools={<RefreshButton />}>
          {road.length ? <Road steps={road} /> : null}
          {open && seeOpen ? (
            <Facts
              items={[
                ["What changes", open.change_summary],
                ["Draft file", open.file_sha256 ? <a key="f" href={`/files/${open.id}/file`} target="_blank" rel="noopener">Open the draft</a> : ""],
                ...(open.status === "approved"
                  ? ([["Approved by", `${nameOf(open.approver_id)} on ${showDate(open.approved_on)}`], ["Becomes Effective", showDate(open.effective_date)]] as [string, ReactNode][])
                  : []),
              ]}
            />
          ) : (
            <p className="muted">Issue {pad(issue?.issue_no ?? 1, 2)} is in force. No new issue is in progress.</p>
          )}
          <p className="acts" style={{ marginTop: 14 }}>
            <Link className="btn" href={`/documents/${doc!.code}`}>
              Work on it under Documents
            </Link>
          </p>
        </Section>
        {steps.length ? (
          <Section title="Reviews" count={steps.length}>
            <Table
              rows={steps}
              keyOf={(r) => r.id}
              empty=""
              columns={[
                { label: "Round", width: "5rem", cell: (r) => r.round },
                { label: "Reviewer", width: "26%", cell: (r) => r.reviewer_name },
                {
                  label: "Outcome",
                  cell: (r) =>
                    r.responded_at ? (
                      <>
                        <Tag kind={r.outcome === "comments" ? "open" : "done"}>{r.outcome === "comments" ? "Comments" : "No comments"}</Tag>
                        {r.comments ? <div className="small" style={{ whiteSpace: "pre-line" }}>{r.comments}</div> : null}
                        <div className="small muted">{showTime(r.responded_at)}</div>
                      </>
                    ) : (
                      <Tag kind={r.due_on < today ? "overdue" : "approved"}>{r.due_on < today ? "Waiting, late" : "Waiting"}</Tag>
                    ),
                },
                { label: "Due", width: "8rem", cell: (r) => showDate(r.due_on) },
              ]}
            />
          </Section>
        ) : null}
      </>
    );
  }

  function linkedFolders() {
    return (store.prepare("SELECT f.id FROM nav_links l JOIN nav_folders f ON f.id = l.folder_id WHERE l.document_id = ? AND f.removed = 0").all(doc!.id) as { id: number }[])
      .map(({ id }) => ({ path: folderPath(store, id), seenBy: accessText(folderAccess(store, id)) }));
  }

  function Departments() {
    const today = cairoDay();
    const titles = (store.prepare("SELECT job_title FROM matrix WHERE document_id = ? ORDER BY job_title").all(doc!.id) as { job_title: string }[]).map((r) => r.job_title);
    const readers = eff ? distribution(store, eff.id) : [];
    const read = readers.filter((d) => d.status === "done").length;
    return (
      <>
        <Section title="Departments" tools={<RefreshButton />}>
          <Facts
            items={[
              ["Department", deptName],
              ["Job titles that need it", titles.length ? titles.join(", ") : "None yet. Quality sets them in the training matrix."],
              ["Folders that link to it", linkedFolders().map((f) => f.path).join("; ") || "None"],
            ]}
          />
        </Section>
        <Section title="Who Has Read It" count={`${read} of ${readers.length}`}>
          {readers.length ? <Gauge done={read} of={readers.length} label={`${read} of ${readers.length} have read it`} /> : null}
          <Table
            rows={readers}
            keyOf={(d) => `${d.name}${d.due_on}`}
            empty="No one is assigned this issue yet."
            columns={[
              { label: "Person", width: "30%", cell: (d) => d.name },
              { label: "Job title", cell: (d) => d.job_title },
              { label: "Read and understood", width: "16rem", cell: (d) => (d.status === "done" ? showTime(d.done_at) : <Tag kind={d.due_on < today ? "overdue" : "approved"}>{`Due ${showDate(d.due_on)}`}</Tag>) },
            ]}
          />
        </Section>
      </>
    );
  }

  function Access() {
    const roles = CAN.readAllIssues.map((r) => ROLE_LABELS[r]).join(", ");
    return (
      <Section title="Access" tools={<RefreshButton />}>
        <Facts
          items={[
            ["The Effective issue", doc!.cancelled ? "None: the document is cancelled." : "Every person with an AEGIS account."],
            ["A draft, in review or approved", `Its author, its reviewers, and these roles: ${roles}.`],
            ["An old issue, and the signed original", `These roles: ${roles}.`],
            ["Who changes it", `${ROLE_LABELS.document_controller}, and the author while it is Draft or In Review. The ${ROLE_LABELS.quality_approver} approves, reviews and cancels.`],
            ...(readAll ? ([["Limited folders that link to it", linkedFolders().filter((f) => f.seenBy !== "Everyone").map((f) => `${f.path}: ${f.seenBy}`).join("; ") || "None"]] as [string, ReactNode][]) : []),
          ]}
        />
        <p className="small muted">A print or a saved copy carries the person&apos;s name and the time, and every opening is in the audit trail.</p>
      </Section>
    );
  }
}
