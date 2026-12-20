import Link from "next/link";
import { notFound } from "next/navigation";
import { canDeleteDraft, effectiveIssue, formsOf, getDocument, neverApproved, openIssue, pad, STATUS_LABELS } from "@/lib/documents";
import { draftSource } from "@/lib/pack";
import { canWriteSop, isWritten, latestSopText, sopFacts, sopTextVersions, startingText, typeWord, writtenKind } from "@/lib/sop-text";
import { showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { checkSopAction } from "@/server/claude-advice";
import { draftSummaryAction } from "@/server/claude-draft";
import { ClaudeCheck } from "@/ui/claude-advice";
import { ActionForm } from "@/ui/client";
import { SopWriter } from "@/ui/sop-writer";
import { Facts, PageHead, Tag } from "@/ui/ui";
import { correctTitleAction, deleteDraftAction } from "../../actions";
import { addFormWhileWritingAction, correctLineWhileWritingAction, importWordAction, saveSopAction, stillWritingAction } from "./actions";

/** DC-29 and TR-21: what the check of an SOP reads, said beside its button. */
const SOP_CHECK =
  "AEGIS checks each code against the register, and each abbreviation and definition against the text. Claude reads for a role given a task with no row in Responsibilities, a form named by its title that this SOP does not have, and a job title that does not have this SOP in the training matrix. It reads the text as last saved.";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: `Write ${decodeURIComponent((await params).code)}` };
}

/**
 * DC-19: the author writes the SOP in the sections of the approved template; DC-25: a form of an SOP is written the
 * same way. AEGIS fills in the rest (code, issue, department, signatories, forms, change history) and makes the paper
 * from it. Section 00 shows what AEGIS fills in, as the paper's control page does, with the title open to correction
 * (DC-22); the change history closes the page, as it closes the paper (QAS001, Appendix II), with this issue's line
 * open to correction (DC-20). DC-23: the text can be read from a Word file. DC-24: a draft can be deleted from here.
 */
export default async function WriteSopPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  const store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  if (!doc || !isWritten(doc.type)) notFound();
  const issue = openIssue(store, doc.id);
  if (!issue || !canWriteSop(store, user, issue.id)) notFound();
  const kind = writtenKind(doc.type);
  const word = typeWord(doc.type);
  const hasForms = doc.type === "SOP" || doc.type === "Policy" || doc.type === "Manual";
  const { text, from } = startingText(store, issue);
  const saved = latestSopText(store, issue.id);
  const facts = sopFacts(store, issue.id);
  const versions = sopTextVersions(store, issue.id);
  const mayCorrect = can(user, "manageDocuments") || issue.author_id === user.id;
  const draftOnly = neverApproved(store, doc.id);

  // Each form of the SOP (or the policy or manual), with where it is written in AEGIS or how it stands.
  const forms = hasForms
    ? formsOf(store, doc.id).filter((f) => !f.cancelled).map((f) => {
        const shown = facts.forms.find((x) => x.code.startsWith(f.code))?.code ?? f.code;
        const open = openIssue(store, f.id);
        if (!open) return { code: shown, title: f.title, href: `/documents/${f.code}`, note: "Open it" };
        const source = draftSource(store, open);
        const writable = (open.status === "draft" || open.status === "in_review") && canWriteSop(store, user, open.id) && source !== "file";
        if (writable) return { code: shown, title: f.title, href: `/documents/${f.code}/write`, note: source === "text" ? "Continue writing it" : "Write it in AEGIS" };
        return { code: shown, title: f.title, href: `/documents/${f.code}`, note: source === "file" ? "Its PDF is attached" : "Open it" };
      })
    : [];

  return (
    <>
      <PageHead
        eyebrow={`Write the ${word} · ${facts.department}`}
        code={doc.code}
        title={doc.title}
        lead={
          kind === "SOP"
            ? "Write the sections, or read them from a Word file. AEGIS does the cover, the codes, the names, the change history and the layout."
            : kind === "Document"
              ? `Write the ${word} in its own sections, or read it from any file: Word, PDF, a scan or a photograph, Excel or PowerPoint. AEGIS does the cover, the codes, the names, the change history and the layout.`
              : `Write the form as people will fill it in, or read it from a Word file. AEGIS prints it with its code and issue, and it goes for review and approval with ${facts.parent?.code ?? "its SOP"}.`
        }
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
          {facts.parent ? (
            <Link className="btn ghost small" href={`/documents/${facts.parent.code}`}>
              Its {facts.parent.type === "SOP" ? "SOP" : facts.parent.type.toLowerCase()}, {facts.parent.code}
            </Link>
          ) : null}
          {saved ? (
            <a className="btn ghost small" href={`/documents/${doc.code}/paper`} target="_blank" rel="noopener">
              Preview the paper
            </a>
          ) : null}
        </p>
        {canDeleteDraft(store, user, doc) ? (
          <details className="panel" id="delete">
            <summary>Delete this draft</summary>
            <ActionForm action={deleteDraftAction.bind(null, doc.code)} confirm={`Delete the draft ${doc.code}? It leaves every list${forms.length ? ", with its forms" : ""}. Its record stays in the audit trail and its code is never given again.`}>
              <p className="small muted">
                {doc.code} was never approved, so it can be deleted{forms.length ? `, with its ${forms.length === 1 ? "form" : "forms"}` : ""}. It leaves every list and To Do. What was written stays in the audit trail, as every quality record must, and the code {doc.code} is never given to another document (QAS001).
              </p>
              <label className="fld">
                <span>Why it is deleted</span>
                <input name="reason" minLength={5} required />
              </label>
              <button className="btn warn" type="submit">
                Delete the draft
              </button>
            </ActionForm>
          </details>
        ) : null}
      </PageHead>

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">00</span>Document control
          <span className="small muted">Filled in by AEGIS{kind === "Form" ? ", printed at the head of every page of the form" : ", printed on the control page of the paper"}</span>
        </h2>
        <Facts
          items={[
            ["Document code", facts.code],
            ["Issue", facts.issueNo],
            ["Department", facts.department],
            facts.parent ? [`${doc.type === "Form" ? "Form" : "Appendix"} of`, `${facts.parent.code} · ${facts.parent.title}`] : ["Process owner", facts.processOwner],
          ]}
        />
        {mayCorrect && draftOnly ? (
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
      </section>

      <SopWriter
        kind={kind}
        typeWord={word}
        code={doc.code}
        issueId={issue.id}
        issueNo={pad(issue.issue_no, 2)}
        initial={text}
        forms={forms}
        history={facts.history}
        changeSummary={issue.change_summary}
        save={saveSopAction.bind(null, doc.code, issue.id)}
        addForm={hasForms && can(user, "manageDocuments") && issue.status === "draft" ? addFormWhileWritingAction.bind(null, doc.code, issue.id) : null}
        correctLine={mayCorrect ? correctLineWhileWritingAction.bind(null, doc.code, issue.id) : null}
        draftLine={mayCorrect && (effectiveIssue(store, doc.id)?.id ?? issue.id) !== issue.id ? draftSummaryAction.bind(null, issue.id) : null}
        importWord={importWordAction.bind(null, doc.code, issue.id)}
        stillWriting={stillWritingAction}
      />

      {kind === "SOP" ? (
        <section className="sop-sec noprint" aria-label="Check it before review">
          <h2 className="sop-h">Check it before review</h2>
          <ClaudeCheck action={checkSopAction.bind(null, issue.id)} label="Check the SOP" intro={SOP_CHECK} none="Nothing to point out in the saved text." />
        </section>
      ) : null}
    </>
  );
}
