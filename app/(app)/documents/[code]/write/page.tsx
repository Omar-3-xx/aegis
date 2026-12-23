import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { canDeleteDraft, effectiveIssue, formsOf, getDocument, neverApproved, openIssue, pad, STATUS_LABELS, type DocumentRow, type IssueRow } from "@/lib/documents";
import { askedFor, canSendBack, draftSource, needsReply } from "@/lib/pack";
import { commentsTogether, placeNotes } from "@/lib/review-notes";
import { isSettled } from "@/lib/review-round";
import { numbersOf, richSchema, type Rich } from "@/lib/rich";
import { canWriteSop, isWritten, latestSopText, sopFacts, sopTextVersions, startingText, textVersions, typeWord, writtenKind, type SopFacts } from "@/lib/sop-text";
import { answersThatEnd, openText } from "@/lib/sop-writing";
import type { Db } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import { can, type User } from "@/lib/users";
import { namesOf } from "@/lib/words";
import { paperPieces } from "@/paper/paper";
import { db, requireUser } from "@/server/context";
import { checkSopAction } from "@/server/claude-advice";
import { draftSummaryAction } from "@/server/claude-draft";
import { ClaudeCheck } from "@/ui/claude-advice";
import { ClaudeDraft } from "@/ui/claude-draft";
import { ActionForm } from "@/ui/client";
import { SopWriter } from "@/ui/sop-writer";
import { Facts, PageHead, Tag } from "@/ui/ui";
import type { CameBack } from "@/ui/writing/answers";
import { WritingPage, type FormLine } from "@/ui/writing/writing-page";
import { addFormAction, changeSummaryAction, correctTitleAction, deleteDraftAction } from "../../actions";
import { importWordAction, saveSopAction, stillWritingAction } from "./actions";

/** DC-29 and TR-21: what the check of an SOP reads, said beside its button. */
const SOP_CHECK =
  "AEGIS checks each code against the register, and each abbreviation and definition against the text. Claude reads for a role given a task with no row in Responsibilities, a form named by its title that this SOP does not have, and a job title that does not have this SOP in the training matrix. It reads the text as last saved.";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: `Write ${decodeURIComponent((await params).code)}` };
}

/**
 * DC-36: an SOP, a policy, a manual, a report or an appendix is written on its own pages, over the whole window; AEGIS
 * writes the rest (the cover, the codes, the names, the numbers, the forms and the change history). DC-25: a form is
 * written in its parts, on a page of AEGIS. DC-22 and DC-20: the title and this issue's line in the change history are
 * open to correction from here; DC-23 and DC-26: the text can be read from a file; DC-24: a draft can be deleted.
 */
export default async function WriteSopPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  const store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  if (!doc || !isWritten(doc.type)) notFound();
  const issue = openIssue(store, doc.id);
  if (!issue || !canWriteSop(store, user, issue.id)) notFound();
  const kind = writtenKind(doc.type), word = typeWord(doc.type);
  const facts = sopFacts(store, issue.id), saved = latestSopText(store, issue.id);
  if (kind === "Form") return <WriteForm store={store} user={user} doc={doc} issue={issue} facts={facts} />;

  const opened = openText(store, user, issue.id);
  const names = numbersOf(richSchema.nodeFromJSON(opened.text), facts.forms.length > 0).parts.map((p) => p.name);
  const mayCorrect = can(user, "manageDocuments") || issue.author_id === user.id;
  const mayAddForm = (doc.type === "SOP" || doc.type === "Policy" || doc.type === "Manual") && can(user, "manageDocuments") && issue.status === "draft";
  return (
    <WritingPage
      code={doc.code}
      title={doc.title}
      word={word}
      kind={kind}
      issueId={issue.id}
      issueNo={pad(issue.issue_no, 2)}
      userId={user.id}
      status={issue.status === "in_review" ? "in_review" : "draft"}
      opened={opened}
      pieces={paperPieces(facts, names, saved ? showTime(saved.saved_at) : "")}
      forms={formLines(store, user, doc, facts)}
      versions={textVersions(store, issue.id)}
      answered={answersThatEnd(store, issue.id)}
      reviewedWith={facts.parent?.code ?? null}
      came={cameBack(store, user, issue, opened.text)}
      importFile={importWordAction.bind(null, doc.code, issue.id)}
      addForm={mayAddForm ? addFormAction.bind(null, doc.code, issue.id) : null}
      check={kind === "SOP" ? <ClaudeCheck action={checkSopAction.bind(null, issue.id)} label="Check the SOP" intro={SOP_CHECK} none="Nothing to point out in the saved text." /> : null}
      details={
        <>
          <h3>Document control</h3>
          <Facts items={factsOf(doc, facts)} />
          <ul className="wp-links">
            {saved ? (
              <li>
                <a href={`/documents/${doc.code}/paper`} target="_blank" rel="noopener">
                  See the paper of the saved text
                </a>
              </li>
            ) : null}
            {facts.parent ? (
              <li>
                <a href={`/documents/${facts.parent.code}`} target="_blank" rel="noopener">
                  Open {facts.parent.code}
                </a>
              </li>
            ) : null}
          </ul>
          {mayCorrect ? <CorrectLine store={store} doc={doc} issue={issue} /> : null}
          {mayCorrect && neverApproved(store, doc.id) ? <CorrectTitle doc={doc} issue={issue} /> : null}
          {canDeleteDraft(store, user, doc) ? <DeleteDraft doc={doc} forms={facts.forms.length} /> : null}
        </>
      }
    />
  );
}

/** DC-41: the comments its reviewers sent, each on its line in the text that opens, and where it goes back from. */
function cameBack(store: Db, user: User, issue: IssueRow, text: Rich): CameBack | null {
  const together = commentsTogether(store, issue.id), main = together[0].item, asked = askedFor(store, main.issue.id);
  const here = together.find((x) => x.item.issue.id === issue.id);
  if (!here || !asked.length || isSettled(store, main.issue.id)) return null;
  const at = placeNotes(store, here.item, here.notes, text), first = here.item.issue.id === main.issue.id;
  return {
    notes: here.notes.map((n) => ({ ...n, at: at.get(n.id) ?? null })),
    boxes: askedFor(store, issue.id).flatMap((r) => (r.comments ? [{ id: r.id, by: r.reviewer_name, words: r.comments }] : [])),
    others: together.filter((x) => x !== here && (x.notes.length || x.item === main)).map(({ item, left }) => ({
      code: item.doc.code, left: left.length,
      // The comments on an uploaded PDF are answered on the page of the document it goes with.
      href: draftSource(store, item.issue) === "text" && canWriteSop(store, user, item.issue.id) ? `/documents/${item.doc.code}/write` : `/documents/${main.doc.code}#answers`,
    })),
    names: namesOf(asked.map((r) => r.reviewer_name)),
    back: first && canSendBack(store, user, issue.id) ? { code: main.doc.code, issueId: issue.id, needsReply: needsReply(store, issue.id) } : null,
    from: first ? null : main.doc.code,
  };
}

const factsOf = (doc: DocumentRow, facts: SopFacts): [string, ReactNode][] => [
  ["Document code", facts.code],
  ["Issue", facts.issueNo],
  ["Department", facts.department],
  facts.parent ? [`${doc.type === "Form" ? "Form" : "Appendix"} of`, `${facts.parent.code} · ${facts.parent.title}`] : ["Process owner", facts.processOwner],
];

/** Each form of the document, with where it is written in AEGIS or how it stands. */
function formLines(store: Db, user: User, doc: DocumentRow, facts: SopFacts): FormLine[] {
  return formsOf(store, doc.id).filter((f) => !f.cancelled).map((f) => {
    const code = facts.forms.find((x) => x.code.startsWith(f.code))?.code ?? f.code, line = { code, title: f.title, href: `/documents/${f.code}`, note: "Open it" };
    const open = openIssue(store, f.id);
    if (!open) return line;
    const from = draftSource(store, open);
    if (from === "file") return { ...line, note: "Its PDF is attached" };
    if ((open.status !== "draft" && open.status !== "in_review") || !canWriteSop(store, user, open.id)) return line;
    return { ...line, href: `/documents/${f.code}/write`, note: from === "text" ? "Continue writing it" : "Write it in AEGIS" };
  });
}

/** DC-20: this issue's line in the change history. DC-30: Claude words it from what changed since the Effective issue. */
function CorrectLine({ store, doc, issue }: { store: Db; doc: DocumentRow; issue: IssueRow }) {
  const changed = (effectiveIssue(store, doc.id)?.id ?? issue.id) !== issue.id;
  return (
    <details className="panel">
      <summary>Correct this issue&rsquo;s line in the change history</summary>
      <ActionForm action={changeSummaryAction.bind(null, doc.code, issue.id)}>
        <label className="fld">
          <span>What this issue changes</span>
          <textarea name="summary" defaultValue={issue.change_summary} maxLength={500} rows={3} required />
          <small>The old wording stays in the audit trail.</small>
        </label>
        {changed ? <ClaudeDraft action={draftSummaryAction.bind(null, issue.id)} label="Draft the line with Claude" intro="AEGIS compares the saved text with the Effective issue, part by part; Claude words the line from what changed, and says what the line as saved leaves out." /> : null}
        <label className="fld">
          <span>Reason for the correction</span>
          <input name="reason" minLength={5} required />
        </label>
        <button className="btn" type="submit">
          Correct the line
        </button>
      </ActionForm>
    </details>
  );
}

/** DC-22: until the document is approved for the first time. */
function CorrectTitle({ doc, issue }: { doc: DocumentRow; issue: IssueRow }) {
  return (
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
  );
}

/** DC-24: a draft that was never approved leaves every list; its record and its code stay. */
function DeleteDraft({ doc, forms }: { doc: DocumentRow; forms: number }) {
  const its = forms === 1 ? "form" : "forms";
  return (
    <details className="panel" id="delete">
      <summary>Delete this draft</summary>
      <ActionForm action={deleteDraftAction.bind(null, doc.code)} confirm={`Delete the draft ${doc.code}? It leaves every list${forms ? ", with its forms" : ""}. Its record stays in the audit trail and its code is never given again.`}>
        <p className="small muted">
          {doc.code} was never approved, so it can be deleted{forms ? `, with its ${its}` : ""}. It leaves every list and To Do. What was written stays in the audit trail, as every quality record must, and the code {doc.code} is never given to another document (QAS001).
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
  );
}

/** DC-25: a form of an SOP, written in its parts as people will fill it in. */
function WriteForm({ store, user, doc, issue, facts }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow; facts: SopFacts }) {
  const saved = latestSopText(store, issue.id), { text, from } = startingText(store, issue);
  const mayCorrect = can(user, "manageDocuments") || issue.author_id === user.id;
  return (
    <>
      <PageHead
        eyebrow={`Write the form · ${facts.department}`}
        code={doc.code}
        title={doc.title}
        lead={`Write the form as people will fill it in, or read it from a Word file. AEGIS prints it with its code and issue, and it goes for review and approval with ${facts.parent?.code ?? "its SOP"}.`}
      >
        <p style={{ marginTop: 10 }}>
          <Tag kind={issue.status}>{`Issue ${pad(issue.issue_no, 2)} · ${STATUS_LABELS[issue.status]}`}</Tag>
          <span className="small muted" style={{ marginLeft: 14 }}>
            {saved ? `Saved ${showTime(saved.saved_at)} by ${saved.saved_by} · version ${sopTextVersions(store, issue.id)}` : from === "previous" ? "Starts from the text of the issue before it. Nothing saved for this issue yet." : "Nothing saved yet."}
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
        {canDeleteDraft(store, user, doc) ? <DeleteDraft doc={doc} forms={0} /> : null}
      </PageHead>

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">00</span>Document control
          <span className="small muted">Filled in by AEGIS, printed at the head of every page of the form</span>
        </h2>
        <Facts items={factsOf(doc, facts)} />
        {mayCorrect && neverApproved(store, doc.id) ? <CorrectTitle doc={doc} issue={issue} /> : null}
      </section>

      <SopWriter code={doc.code} issueId={issue.id} initial={text} save={saveSopAction.bind(null, doc.code, issue.id)} importWord={importWordAction.bind(null, doc.code, issue.id)} stillWriting={stillWritingAction} />
    </>
  );
}
