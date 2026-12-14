import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { searchAudit } from "@/lib/audit";
import {
  appendicesOf, canSeeIssue, codeWithVersion, distribution, effectiveIssue, formsOf, getDocument, getDocumentById, isReviewerOf, issuesOf, openIssue, pad, RETENTION_LABELS,
  reviewsOf, STATUS_LABELS, type IssueRow,
} from "@/lib/documents";
import { fileInfo } from "@/lib/files";
import { approvedPaperText, canWriteSop, latestSopText, needsEffectiveCopy } from "@/lib/sop-text";
import { departments, num } from "@/lib/settings";
import { addDays, cairoDay, showDate, showTime, datesIn } from "@/lib/time";
import { can, has, listUsers, ROLE_LABELS } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Facts, PageHead, Section, Table, Tag } from "@/ui/ui";
import {
  approvalAction, attachAction, attachEffectiveAction, attachWordAction, cancelAction, changeSummaryAction, effectiveCopyAction, periodicAction, returnAction, reviewAction, revisionAction, sendForReviewAction,
} from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: decodeURIComponent((await params).code) };
}

function fileLink(issue: IssueRow, what: "file" | "scan", label: string) {
  return (
    <a href={`/files/${issue.id}/${what}`} target="_blank" rel="noopener">
      {label}
    </a>
  );
}

export default async function DocumentPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  const store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  if (!doc) notFound();
  const readAll = can(user, "readAllIssues");
  const controller = can(user, "manageDocuments");
  const quality = can(user, "approveQuality");
  const exporter = can(user, "exportCopies");
  const eff = effectiveIssue(store, doc.id);
  const open = openIssue(store, doc.id);
  const reviewer = open ? isReviewerOf(store, user.id, open.id) : false;
  const seeOpen = !!open && canSeeIssue(user, open, reviewer);
  if (!eff && !seeOpen && !readAll) notFound();

  const people = listUsers(store);
  const nameOf = (id: number | null) => people.find((p) => p.id === id)?.name ?? "";
  const active = people.filter((p) => p.status === "active");
  const deptName = departments(store).find((d) => d.code === doc.department)?.name ?? doc.department;
  const parent = doc.parent_id ? getDocumentById(store, doc.parent_id) : null;
  const forms = formsOf(store, doc.id);
  const appendices = appendicesOf(store, doc.id);
  const issues = readAll ? issuesOf(store, doc.id) : [];
  const reviews = open && seeOpen ? reviewsOf(store, open.id) : [];
  const myOpenReview = reviews.find((r) => r.reviewer_id === user.id && !r.responded_at);
  const today = cairoDay();
  const status = doc.cancelled ? "cancelled" : eff ? "effective" : open?.status ?? "draft";
  const history = can(user, "readAudit") ? searchAudit(store, { ref: doc.code, limit: 200 }).filter((a) => a.entity_ref === doc.code || a.entity_ref.startsWith(`${doc.code}/`)).slice(0, 40) : [];
  const dist = readAll && eff ? distribution(store, eff.id) : [];
  const shown = eff ?? open;
  const displayCode = shown ? codeWithVersion(doc, shown.issue_no) : doc.code;
  // DC-19: an SOP is written in AEGIS; the paper made from its text becomes the draft PDF.
  const writable = !!open && seeOpen && doc.type === "SOP" && canWriteSop(store, user, open.id);
  const written = open && seeOpen && doc.type === "SOP" ? latestSopText(store, open.id) : null;

  return (
    <>
      <PageHead eyebrow={`${doc.type} · ${deptName}`} code={displayCode} title={doc.title}>
        <p style={{ marginTop: 10 }}>
          <Tag kind={status}>{STATUS_LABELS[status as keyof typeof STATUS_LABELS]}</Tag>
          {open && seeOpen && eff ? (
            <span className="small muted" style={{ marginLeft: 14 }}>
              Issue {pad(open.issue_no, 2)} is {STATUS_LABELS[open.status]}
            </span>
          ) : null}
        </p>
      </PageHead>

      {doc.cancelled ? <p className="note">This document is cancelled. Its code is retired and will never be given to another document.</p> : null}

      <div className="grid2">
        <Section title="The working version">
          {eff ? (
            <>
              <Facts
                items={[
                  ["Issue", pad(eff.issue_no, 2)],
                  ["Issue date", showDate(eff.issue_date)],
                  ["Effective from", showDate(eff.effective_date)],
                  ["Next review", showDate(eff.next_review_date)],
                  ["Approved by", eff.approver_id ? `${nameOf(eff.approver_id)}, ${ROLE_LABELS.quality_approver}, on ${showDate(eff.approved_on)}` : ""],
                ]}
              />
              <p className="acts" style={{ marginTop: 14 }}>
                {eff.file_sha256 ? (
                  <a className="btn" href={`/files/${eff.id}/file`} target="_blank" rel="noopener">
                    Open the document
                  </a>
                ) : null}
                {readAll && eff.scan_sha256 ? (
                  <a className="btn ghost" href={`/files/${eff.id}/scan`} target="_blank" rel="noopener">
                    The signed original
                  </a>
                ) : null}
                {readAll && eff.effective_sha256 ? (
                  <a className="btn ghost" href={`/files/${eff.id}/approved`} target="_blank" rel="noopener">
                    The approved draft
                  </a>
                ) : null}
                {exporter && eff.word_sha256 ? (
                  <a className="btn ghost" href={`/word/issue/${eff.id}`}>
                    Word copy
                  </a>
                ) : null}
              </p>
              <p className="small muted">
                {eff.effective_sha256 ? "This is the Effective copy of the approved paper; the approved draft stays exactly as it was signed. " : ""}
                Your copy is stamped For Information with your name and the time. The signed paper original is the official record.
                {exporter && eff.word_sha256 ? " A Word copy says Uncontrolled copy on every page and is never a controlled copy." : ""}
              </p>
              {controller && needsEffectiveCopy(store, eff) ? (
                <details className="panel" open>
                  <summary>Make the Effective copy</summary>
                  <p className="small">
                    This SOP was written in AEGIS, and its approved paper still says Draft, as it was signed. AEGIS makes the paper again from the same approved text with the approval filled in, so the copy people open says Effective. The approved draft and the signed original stay exactly as they are.
                  </p>
                  <ActionForm action={effectiveCopyAction.bind(null, doc.code, eff.id)}>
                    <button className="btn" type="submit">
                      Make the Effective copy
                    </button>
                  </ActionForm>
                </details>
              ) : null}
              {controller && !eff.effective_sha256 && eff.file_sha256 && !approvedPaperText(store, eff) ? (
                <details className="panel" open>
                  <summary>Add the Effective copy</summary>
                  <p className="small">
                    This paper was uploaded, so it still says Draft, as it was reviewed and signed, and AEGIS cannot print it again. Upload the same paper printed with Effective on it, and it becomes the copy people open.
                  </p>
                  <ActionForm action={attachEffectiveAction.bind(null, doc.code, eff.id)}>
                    <label className="fld">
                      <span>The Effective copy (PDF)</span>
                      <input type="file" name="file" accept="application/pdf,.pdf" required />
                      <small>The approved draft and the signed original stay exactly as they are. Once added, it is fixed.</small>
                    </label>
                    <button className="btn" type="submit">
                      Add
                    </button>
                  </ActionForm>
                </details>
              ) : null}
              {controller && !eff.word_sha256 ? (
                <details className="panel">
                  <summary>Add the Word source</summary>
                  <ActionForm action={attachWordAction.bind(null, doc.code, eff.id)}>
                    <label className="fld">
                      <span>The Word file this issue was made from</span>
                      <input type="file" name="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required />
                      <small>Word copies are made from it, marked Uncontrolled copy on every page. The approved PDF stays the controlled file. Once added, it is fixed.</small>
                    </label>
                    <button className="btn" type="submit">
                      Add
                    </button>
                  </ActionForm>
                </details>
              ) : null}
            </>
          ) : (
            <p className="empty">No issue is Effective yet.</p>
          )}
        </Section>

        <Section title="The record">
          <Facts
            items={[
              ["Code", <span key="c" className="id">{doc.code}</span>],
              ["Kind", doc.type],
              ["Department", deptName],
              ["Belongs to", parent ? <Link key="p" className="id" href={`/documents/${parent.code}`}>{parent.code}</Link> : "Stands on its own"],
              ["Process owner", doc.process_owner],
              ["Retention", RETENTION_LABELS[doc.retention_class]],
            ]}
          />
        </Section>
      </div>

      {open && seeOpen ? (
        <Section title={`Issue ${pad(open.issue_no, 2)}, in progress`}>
          <Facts
            items={[
              ["Status", <Tag key="s" kind={open.status}>{STATUS_LABELS[open.status]}</Tag>],
              ["Author", nameOf(open.author_id)],
              ["What changes", open.change_summary],
              ["Draft file", open.file_sha256 ? fileLink(open, "file", fileInfo(store, open.file_sha256)?.name ?? "Open the draft") : ""],
              [
                "Word source",
                open.word_sha256 ? (
                  exporter ? (
                    <a key="w" href={`/word/issue/${open.id}`}>{fileInfo(store, open.word_sha256)?.name ?? "Word copy"}</a>
                  ) : (
                    fileInfo(store, open.word_sha256)?.name ?? "Attached"
                  )
                ) : (
                  ""
                ),
              ],
              ...(open.status === "approved"
                ? ([
                    ["Approved by", `${nameOf(open.approver_id)} on ${showDate(open.approved_on)}`],
                    ["Becomes Effective", showDate(open.effective_date)],
                    ["Signed original", readAll && open.scan_sha256 ? fileLink(open, "scan", "Open the scan") : ""],
                  ] as [string, ReactNode][])
                : []),
            ]}
          />

          {writable || written ? (
            <div className="panel-plain">
              <p className="acts">
                {writable ? (
                  <a className="btn" href={`/documents/${doc.code}/write`}>
                    {written ? "Continue writing the SOP" : "Write the SOP in AEGIS"}
                  </a>
                ) : null}
                {written ? (
                  <a className="btn ghost" href={`/documents/${doc.code}/paper`} target="_blank" rel="noopener">
                    Preview the paper
                  </a>
                ) : null}
              </p>
              <p className="small muted">
                {written
                  ? `Written in AEGIS: saved ${showTime(written.saved_at)} by ${written.saved_by}.${writable ? " On the writing page, Save and make the PDF attaches the paper as the draft." : ""}`
                  : "Fill in the sections of the SOP template. AEGIS lays it out as the controlled paper and attaches its PDF as the draft. Only the signature is written by hand."}
              </p>
            </div>
          ) : null}

          {(open.status === "draft" || open.status === "in_review") && (controller || open.author_id === user.id) ? (
            <details className="panel">
              <summary>{open.file_sha256 ? "Replace the draft PDF" : "Attach the draft PDF"}</summary>
              <ActionForm action={attachAction.bind(null, doc.code, open.id)}>
                <label className="fld">
                  <span>The draft, as a PDF</span>
                  <input type="file" name="file" accept="application/pdf" required />
                  <small>This is the file that will be approved, then read by everyone. A replaced file stays in the record.</small>
                </label>
                <button className="btn" type="submit">
                  Attach
                </button>
              </ActionForm>
            </details>
          ) : null}

          {(open.status === "draft" || open.status === "in_review") && (controller || open.author_id === user.id) ? (
            <details className="panel">
              <summary>Correct the change summary</summary>
              <ActionForm action={changeSummaryAction.bind(null, doc.code, open.id)}>
                <label className="fld">
                  <span>What this issue changes</span>
                  <textarea name="summary" defaultValue={open.change_summary} maxLength={500} rows={2} required />
                  <small>This is the issue&apos;s line in the change history, printed on the paper. The old wording stays in the audit trail.</small>
                </label>
                <label className="fld">
                  <span>Reason for the correction</span>
                  <input name="reason" minLength={5} required />
                </label>
                <button className="btn" type="submit">
                  Correct
                </button>
              </ActionForm>
            </details>
          ) : null}

          {((open.status === "draft" || open.status === "in_review") && (controller || open.author_id === user.id)) || (open.status === "approved" && controller && !open.word_sha256) ? (
            <details className="panel">
              <summary>{open.word_sha256 ? "Replace the Word source" : "Attach the Word source"}</summary>
              <ActionForm action={attachWordAction.bind(null, doc.code, open.id)}>
                <label className="fld">
                  <span>The Word file the PDF is made from</span>
                  <input type="file" name="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required />
                  <small>Optional. Word copies are made from it, marked Uncontrolled copy on every page. The PDF stays the file that is approved and read.</small>
                </label>
                <button className="btn" type="submit">
                  Attach
                </button>
              </ActionForm>
            </details>
          ) : null}

          {open.status === "draft" && controller ? (
            <details className="panel" open={!!open.file_sha256}>
              <summary>Send for review</summary>
              <ActionForm action={sendForReviewAction.bind(null, doc.code, open.id)}>
                <div className="checks">
                  {active
                    .filter((p) => p.id !== open.author_id && has(p, "reviewer", "quality_approver", "document_controller"))
                    .map((p) => (
                      <label className="check" key={p.id}>
                        <input type="checkbox" name="reviewer" value={p.id} />
                        <span>
                          {p.name}
                          <br />
                          <span className="small muted">{p.job_title}</span>
                        </span>
                      </label>
                    ))}
                </div>
                <p className="small muted">The author is never offered. Comments are due in {num(store, "P-01")} working days.</p>
                <button className="btn" type="submit">
                  Send for review
                </button>
              </ActionForm>
            </details>
          ) : null}

          {reviews.length ? (
            <>
              <h3 className="sub">Reviews</h3>
              <Table
                rows={reviews}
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
                          {r.comments ? <div className="small" style={{ whiteSpace: "pre-line", marginTop: 4 }}>{r.comments}</div> : null}
                          <div className="small muted">{showTime(r.responded_at)}</div>
                        </>
                      ) : r.due_on < today ? (
                        <Tag kind="overdue">Waiting, late</Tag>
                      ) : (
                        <span className="muted">Waiting</span>
                      ),
                  },
                  { label: "Due", width: "8rem", cell: (r) => showDate(r.due_on) },
                ]}
              />
            </>
          ) : null}

          {myOpenReview ? (
            <details className="panel" open>
              <summary>Record your review</summary>
              <ActionForm action={reviewAction.bind(null, doc.code, myOpenReview.id)}>
                <div className="checks">
                  <label className="check">
                    <input type="radio" name="outcome" value="no_comments" defaultChecked />
                    <span>No comments</span>
                  </label>
                  <label className="check">
                    <input type="radio" name="outcome" value="comments" />
                    <span>I have comments</span>
                  </label>
                </div>
                <label className="fld">
                  <span>Comments</span>
                  <textarea name="comments" />
                </label>
                <button className="btn" type="submit">
                  Record my review
                </button>
              </ActionForm>
            </details>
          ) : null}

          {open.status === "in_review" && controller ? (
            <>
              <details className="panel">
                <summary>Record the approval (the signed original is back)</summary>
                <ActionForm action={approvalAction.bind(null, doc.code, open.id)}>
                  <p className="small muted">
                    During the paper period the approval is the wet-ink signature. Record who signed, when, and attach the scan of the signed original. The draft and the scan are then fixed for ever.
                  </p>
                  <label className="fld">
                    <span>Signed by</span>
                    <select name="approver" required>
                      {active
                        .filter((p) => has(p, "quality_approver") && p.id !== open.author_id && !p.roles.includes("system_admin"))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {ROLE_LABELS.quality_approver}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div className="row">
                    <label className="fld">
                      <span>Date signed</span>
                      <input type="date" name="approvedOn" max={today} defaultValue={today} required />
                    </label>
                    <label className="fld">
                      <span>Effective date</span>
                      <input type="date" name="effective" defaultValue={addDays(today, 7)} required />
                      <small>Within {num(store, "P-02")} days of signing.</small>
                    </label>
                  </div>
                  <label className="fld">
                    <span>Scan of the signed original</span>
                    <input type="file" name="scan" accept="application/pdf,image/png,image/jpeg" required />
                  </label>
                  <button className="btn" type="submit">
                    Record the approval
                  </button>
                </ActionForm>
              </details>
              <details className="panel">
                <summary>Return to Draft for changes</summary>
                <ActionForm action={returnAction.bind(null, doc.code, open.id)}>
                  <label className="fld">
                    <span>Reason</span>
                    <input name="reason" required />
                  </label>
                  <button className="btn ghost" type="submit">
                    Return to Draft
                  </button>
                </ActionForm>
              </details>
            </>
          ) : null}
        </Section>
      ) : null}

      {(controller || quality) && !doc.cancelled ? (
        <Section title="Changes to this document">
          {!open ? (
            <details className="panel">
              <summary>Open a new issue (a revision)</summary>
              <ActionForm action={revisionAction.bind(null, doc.code)}>
                <label className="fld">
                  <span>Author</span>
                  <select name="author" required>
                    {active.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.job_title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="fld">
                  <span>What changes and why</span>
                  <textarea name="summary" required />
                </label>
                <button className="btn" type="submit">
                  Open the new issue
                </button>
              </ActionForm>
            </details>
          ) : (
            <p className="small muted">Issue {pad(open.issue_no, 2)} is already in progress. One issue at a time.</p>
          )}
          {quality && eff && !open ? (
            <details className="panel">
              <summary>Record the periodic review</summary>
              <ActionForm action={periodicAction.bind(null, doc.code, eff.id)}>
                <div className="checks">
                  <label className="check">
                    <input type="radio" name="outcome" value="no_change" defaultChecked />
                    <span>Reviewed, no change</span>
                  </label>
                  <label className="check">
                    <input type="radio" name="outcome" value="revise" />
                    <span>Needs changes: open a new issue</span>
                  </label>
                </div>
                <label className="fld">
                  <span>Note</span>
                  <textarea name="note" required />
                </label>
                <button className="btn" type="submit">
                  Record the review
                </button>
              </ActionForm>
            </details>
          ) : null}
          {quality ? (
            <details className="panel">
              <summary>Cancel this document</summary>
              <ActionForm action={cancelAction.bind(null, doc.code)} confirm={`Cancel ${doc.code}? Its code is retired for ever.`}>
                <div className="row">
                  <label className="fld">
                    <span>QAS001-F01 request reference</span>
                    <input name="request" required />
                  </label>
                </div>
                <label className="fld">
                  <span>Justification</span>
                  <textarea name="justification" required />
                </label>
                <button className="btn warn" type="submit">
                  Cancel the document
                </button>
              </ActionForm>
            </details>
          ) : null}
        </Section>
      ) : null}

      {forms.length ? (
        <Section title={`Forms of this ${doc.type === "SOP" ? "SOP" : doc.type.toLowerCase()}`} count={forms.length}>
          <Table
            rows={forms}
            keyOf={(f) => f.id}
            empty=""
            dim={(f) => !!f.cancelled}
            columns={[
              { label: "Code", width: "12rem", cell: (f) => <Link className="id" href={`/documents/${f.code}`}>{f.code}</Link> },
              { label: "Title", cell: (f) => f.title },
            ]}
          />
        </Section>
      ) : null}

      {appendices.length ? (
        <Section title="Appendices" count={appendices.length}>
          <Table
            rows={appendices}
            keyOf={(a) => a.id}
            empty=""
            dim={(a) => !!a.cancelled}
            columns={[
              { label: "Code", width: "12rem", cell: (a) => <Link className="id" href={`/documents/${a.code}`}>{a.code}</Link> },
              { label: "Title", cell: (a) => a.title },
            ]}
          />
        </Section>
      ) : null}

      {readAll && eff ? (
        <Section title="Distribution and reading" count={`${dist.filter((d) => d.status === "done").length} of ${dist.length} confirmed`}>
          <Table
            rows={dist}
            keyOf={(d) => `${d.name}${d.due_on}`}
            empty="No one is assigned this issue yet. Quality sets who needs it in the training matrix."
            columns={[
              { label: "Person", width: "30%", cell: (d) => d.name },
              { label: "Job title", cell: (d) => d.job_title },
              { label: "Read and understood", width: "16rem", cell: (d) => (d.status === "done" ? <span className="small">{showTime(d.done_at)}</span> : <Tag kind={d.due_on < today ? "overdue" : "open"}>{`Due ${showDate(d.due_on)}`}</Tag>) },
            ]}
          />
        </Section>
      ) : null}

      {issues.length ? (
        <Section title="Every issue" count={issues.length}>
          <Table
            rows={issues}
            keyOf={(i) => i.id}
            empty=""
            dim={(i) => i.status === "obsolete" || i.status === "cancelled"}
            columns={[
              { label: "Issue", width: "5rem", cell: (i) => <span className="id">{pad(i.issue_no, 2)}</span> },
              { label: "Status", width: "9rem", cell: (i) => <Tag kind={i.status}>{STATUS_LABELS[i.status]}</Tag> },
              { label: "What changed", cell: (i) => i.change_summary },
              { label: "Effective", width: "8rem", cell: (i) => showDate(i.effective_date) },
              { label: "Obsolete", width: "8rem", cell: (i) => showDate(i.obsolete_on) },
              {
                label: "Files",
                width: "9rem",
                cell: (i) => (
                  <span className="small">
                    {i.file_sha256 ? fileLink(i, "file", "Document") : null}
                    {i.scan_sha256 ? <> · {fileLink(i, "scan", "Signed")}</> : null}
                  </span>
                ),
              },
            ]}
          />
        </Section>
      ) : null}

      {history.length ? (
        <Section title="Audit trail of this document" count={history.length}>
          <Table
            rows={history}
            keyOf={(a) => a.seq}
            empty=""
            columns={[
              { label: "When", width: "12rem", cell: (a) => <span className="small">{showTime(a.at)}</span> },
              { label: "Who", width: "11rem", cell: (a) => a.actor_name },
              { label: "What", cell: (a) => (<><b>{a.action}</b><div className="small">{datesIn(a.summary)}</div>{a.reason ? <div className="small muted">Reason: {a.reason}</div> : null}</>) },
            ]}
          />
          <p className="small">
            <Link href={`/audit?ref=${encodeURIComponent(doc.code)}`}>The full audit trail of {doc.code}</Link>
          </p>
        </Section>
      ) : null}
    </>
  );
}
