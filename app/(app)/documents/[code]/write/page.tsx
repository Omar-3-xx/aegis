import Link from "next/link";
import { notFound } from "next/navigation";
import { getDocument, issuesOf, openIssue, pad, STATUS_LABELS } from "@/lib/documents";
import { canWriteSop, latestSopText, sopFacts, sopTextVersions, startingText } from "@/lib/sop-text";
import { showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { SopWriter } from "@/ui/sop-writer";
import { Facts, PageHead, Table, Tag } from "@/ui/ui";
import { changeSummaryAction, correctTitleAction } from "../../actions";
import { addFormWhileWritingAction, saveSopAction, stillWritingAction } from "./actions";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: `Write ${decodeURIComponent((await params).code)}` };
}

/**
 * DC-19: the author writes the SOP in the sections of the approved template. AEGIS fills in the rest (code, issue,
 * department, signatories, forms, change history) and makes the paper from it. Section 00 shows what AEGIS fills in,
 * as the paper's control page does, with the title (DC-22) and this issue's line in the change history (DC-20) open
 * to correction.
 */
export default async function WriteSopPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  const store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  if (!doc || doc.type !== "SOP") notFound();
  const issue = openIssue(store, doc.id);
  if (!issue || !canWriteSop(store, user, issue.id)) notFound();
  const { text, from } = startingText(store, issue);
  const saved = latestSopText(store, issue.id);
  const facts = sopFacts(store, issue.id);
  const versions = sopTextVersions(store, issue.id);
  const mayCorrect = can(user, "manageDocuments") || issue.author_id === user.id;
  const neverApproved = issuesOf(store, doc.id).every((i) => i.status === "draft" || i.status === "in_review" || i.status === "cancelled");

  return (
    <>
      <PageHead
        eyebrow={`Write the SOP · ${facts.department}`}
        code={doc.code}
        title={doc.title}
        lead="Write the sections. AEGIS does the cover, the codes, the names, the change history and the layout."
      >
        <p style={{ marginTop: 10 }}>
          <Tag kind={issue.status}>{`Issue ${pad(issue.issue_no, 2)} · ${STATUS_LABELS[issue.status]}`}</Tag>
          <span className="small muted" style={{ marginLeft: 14 }}>
            {saved ? `Saved ${showTime(saved.saved_at)} by ${saved.saved_by} · version ${versions}` : from === "previous" ? "Starts from the text of the issue before it. Nothing saved for this issue yet." : "Nothing saved yet."}
          </span>
        </p>
        <p className="acts" style={{ marginTop: 12 }}>
          <Link className="btn ghost small" href={`/documents/${doc.code}`}>
            Back to {doc.code}
          </Link>
          {saved ? (
            <a className="btn ghost small" href={`/documents/${doc.code}/paper`} target="_blank" rel="noopener">
              Preview the paper
            </a>
          ) : null}
        </p>
      </PageHead>

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">00</span>Document control
          <span className="small muted">Filled in by AEGIS, printed on the control page of the paper</span>
        </h2>
        <Facts
          items={[
            ["Document code", facts.code],
            ["Issue", facts.issueNo],
            ["Department", facts.department],
            ["Process owner", facts.processOwner],
          ]}
        />
        {mayCorrect && neverApproved ? (
          <details className="panel">
            <summary>Correct the title</summary>
            <ActionForm action={correctTitleAction.bind(null, doc.code, issue.id)}>
              <label className="fld">
                <span>Title</span>
                <input name="title" defaultValue={doc.title} minLength={3} maxLength={200} required />
                <small>Until {doc.code} is approved for the first time. The old title stays in the audit trail.</small>
              </label>
              <label className="fld">
                <span>Reason for the correction</span>
                <input name="reason" minLength={5} required />
              </label>
              <button className="btn" type="submit">
                Correct the title
              </button>
            </ActionForm>
          </details>
        ) : null}
        <h3 className="tech-label" style={{ margin: "8px 0 0" }}>
          Change history
        </h3>
        <Table
          columns={[
            { label: "Issue", width: "70px", cell: (h) => <span className="id">{h.issue}</span> },
            { label: "Date", width: "190px", cell: (h) => h.date },
            { label: "What changed", cell: (h) => h.change },
          ]}
          rows={facts.history}
          keyOf={(h) => h.issue}
          empty="No issue yet."
        />
        {mayCorrect ? (
          <details className="panel">
            <summary>Correct the line of issue {pad(issue.issue_no, 2)}</summary>
            <ActionForm action={changeSummaryAction.bind(null, doc.code, issue.id)}>
              <label className="fld">
                <span>What this issue changes</span>
                <textarea name="summary" defaultValue={issue.change_summary} maxLength={500} rows={2} required />
                <small>The old wording stays in the audit trail.</small>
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
      </section>

      <SopWriter
        code={doc.code}
        issueId={issue.id}
        initial={text}
        forms={facts.forms}
        save={saveSopAction.bind(null, doc.code, issue.id)}
        addForm={can(user, "manageDocuments") && issue.status === "draft" ? addFormWhileWritingAction.bind(null, doc.code, issue.id) : null}
        stillWriting={stillWritingAction}
      />
    </>
  );
}
