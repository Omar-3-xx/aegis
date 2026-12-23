import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { dateIn, inside, STATUS_AR, type Lang } from "@/lib/arabic";
import { searchAudit } from "@/lib/audit";
import { copiesOf, inView } from "@/lib/copies";
import {
  appendicesOf, canDeleteDraft, canSeeIssue, codeWithVersion, formsOf, wasDeleted, distribution, effectiveIssue, getDocument, getDocumentById, isReviewerOf, issuesOf, issuesSeenBy, openIssue, opensDocument, pad, RETENTION_LABELS, stillUnder,
  reviewsOf, STATUS_LABELS, type IssueRow,
} from "@/lib/documents";
import { canGiveFeedback } from "@/lib/feedback";
import { fileInfo } from "@/lib/files";
import { travelsWith } from "@/lib/pack";
import { approvedPaperText, canWriteSop, isWritten, needsEffectiveCopy } from "@/lib/sop-text";
import { sentNotes } from "@/lib/review-notes";
import { decisionsOf } from "@/lib/review-round";
import { REVIEW_ENDS, type IssueDecision } from "@/lib/store/review-schema";
import { departments } from "@/lib/settings";
import { cairoDay, showDate, showTime, datesIn } from "@/lib/time";
import { accessText, folderAccess, folderPath, seenDocument } from "@/lib/navigator";
import { CAN, can, listUsers, ROLE_LABELS } from "@/lib/users";
import { draftSummaryAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ClaudeDraft } from "@/ui/claude-draft";
import { ActionForm } from "@/ui/client";
import { CopyTable } from "@/ui/copy-parts";
import { FormsOf, NextStep } from "@/ui/next-step";
import { NoteList } from "@/ui/review-parts";
import { FavouriteButton, Reader } from "@/ui/viewer";
import { Facts, InLang, PageHead, Section, Table, Tag } from "@/ui/ui";
import {
  attachAction, attachEffectiveAction, attachWordAction, cancelAction, changeSummaryAction, correctTitleAction, deleteDraftAction, effectiveCopyAction, periodicAction, returnAction,
  revisionAction,
} from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: decodeURIComponent((await params).code) };
}

const DECISION_WORDS: Record<IssueDecision, string> = {
  reply: "Answered the comments and sent it back", settled: "Settled the comments: it goes to its signature as it is", signature: "Confirmed the signature on the scanned original",
  wait: "It waits until everyone has signed", go: "It takes effect on its date with people still to sign", held: "It did not take effect on its date",
};

const dateOr = (lang: Lang, day: string | null) => (day ? dateIn(lang, day) : "");

function fileLink(issue: IssueRow, what: "file" | "scan", label: string) {
  return (
    <a href={`/files/${issue.id}/${what}`} target="_blank" rel="noopener">
      {label}
    </a>
  );
}

/**
 * DC-08, NV-03: the one page of a document (the ease-of-use audit of 19 December 2026). It is read here, worked on
 * here, and says who sees it; the Navigator's preview and its record of the document lead here.
 */
export default async function DocumentPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams?: Promise<{ read?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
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
  // DC-09, AC-07: a document opens only for someone who may see one of its issues (the Inspector: Effective or Obsolete).
  const seen = issuesSeenBy(store, user, doc.id);
  if (!opensDocument(store, user, doc.id)) notFound();
  const under = stillUnder(store, doc.id);
  // DC-22: a document never approved is still a draft as a whole: its title can be corrected, and cancelling it cancels a draft.
  const neverApproved = issuesOf(store, doc.id).every((i) => i.status === "draft" || i.status === "in_review" || i.status === "cancelled");

  const people = listUsers(store);
  const nameOf = (id: number | null) => people.find((p) => p.id === id)?.name ?? "";
  const active = people.filter((p) => p.status === "active");
  const deptName = departments(store).find((d) => d.code === doc.department)?.name ?? doc.department;
  const parent = doc.parent_id ? getDocumentById(store, doc.parent_id) : null;
  // DC-09: an appendix still in preparation is listed only to those who may open it.
  const appendices = appendicesOf(store, doc.id).filter((a) => opensDocument(store, user, a.id));
  const issues = readAll ? seen : [];
  const reviews = open && seeOpen ? reviewsOf(store, open.id) : [];
  const decided = open && seeOpen ? decisionsOf(store, open.id) : [];
  // DC-40: the comments on its lines, once their review is sent.
  const notes = open && seeOpen ? sentNotes(store, open.id) : null;
  const today = cairoDay();
  const status = doc.cancelled ? "cancelled" : eff ? "effective" : open?.status ?? "draft";
  const history = can(user, "readAudit") ? searchAudit(store, { ref: doc.code, limit: 200 }).filter((a) => a.entity_ref === doc.code || a.entity_ref.startsWith(`${doc.code}/`)).slice(0, 40) : [];
  const dist = readAll && eff ? distribution(store, eff.id) : [];
  const copies = readAll ? copiesOf(store, doc.id).filter((c) => !inView(c, "ended")) : [];
  const shown = eff ?? (seeOpen ? open : null);
  const displayCode = shown ? codeWithVersion(doc, shown.issue_no) : doc.code;
  const parentOnItsWay = travelsWith(store, doc);
  const writable = !!open && seeOpen && isWritten(doc.type) && canWriteSop(store, user, open.id);
  // The issue read on this page: the one in use, or the one in progress for those who may see it.
  const readable = shown && (shown.effective_sha256 ?? shown.file_sha256) && !doc.cancelled ? shown : null;
  const reading = !!readable && (await searchParams)?.read === "1";
  const inNavigator = !!seenDocument(store, user, doc.code);
  const favourite = inNavigator && !!store.prepare("SELECT 1 FROM nav_favourites WHERE user_id = ? AND document_id = ?").get(user.id, doc.id);
  const folders = readAll
    ? (store.prepare("SELECT f.id FROM nav_links l JOIN nav_folders f ON f.id = l.folder_id WHERE l.document_id = ? AND f.removed = 0").all(doc.id) as { id: number }[])
        .map(({ id }) => ({ path: folderPath(store, id), seenBy: accessText(folderAccess(store, id)) }))
    : [];
  const titles = readAll ? (store.prepare("SELECT job_title FROM matrix WHERE document_id = ? ORDER BY job_title").all(doc.id) as { job_title: string }[]).map((r) => r.job_title) : [];
  const roles = CAN.readAllIssues.map((r) => ROLE_LABELS[r]).join(", ");
  // DC-24: a draft never approved is deleted, not cancelled. Its author may delete it too.
  const forms = formsOf(store, doc.id).filter((f) => !f.cancelled);
  const deletion = canDeleteDraft(store, user, doc) ? (
    <details className="panel" id="delete">
      <summary>Delete this draft</summary>
      <ActionForm
        action={deleteDraftAction.bind(null, doc.code)}
        confirm={`Delete the draft ${doc.code}? It leaves every list${forms.length ? ", with its forms" : ""}. Its record stays in the audit trail and its code is never given again.`}
      >
        <p className="small muted">
          {doc.code} was never approved, so it is deleted rather than cancelled{forms.length ? `, with its ${forms.length === 1 ? "form" : "forms"}` : ""}. It leaves every list and To
          Do. What was written stays in the audit trail, as every quality record must, and the code {doc.code} is never given to another document (QAS001).
        </p>
        <label className="fld">
          <span>Why it is deleted</span>
          <textarea name="reason" required />
        </label>
        <button className="btn warn" type="submit">
          Delete the draft
        </button>
      </ActionForm>
    </details>
  ) : null;

  const changes = (controller || quality) && !doc.cancelled ? (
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
      {quality && !neverApproved ? (
        <details className="panel">
          <summary>Cancel this document</summary>
          {under.length ? (
            <>
              <p className="small">Its forms and appendices are cancelled first, each on its own page:</p>
              <ul className="small">
                {under.map((d) => (
                  <li key={d.id}>
                    <Link className="id" href={`/documents/${d.code}`}>{d.code}</Link> {d.title}
                  </li>
                ))}
              </ul>
            </>
          ) : (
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
          )}
        </details>
      ) : null}
      {deletion}
    </Section>
  ) : deletion ? (
    <Section title="Changes to this document">{deletion}</Section>
  ) : null;

  const statusOf = (s: string) => say(STATUS_LABELS[s as keyof typeof STATUS_LABELS], STATUS_AR[s] ?? s);

  return (
    <InLang lang={lang}>
      <PageHead eyebrow={<bdi>{doc.type} · {deptName}</bdi>} code={displayCode} title={<bdi>{doc.title}</bdi>}>
        <p style={{ marginTop: 10 }}>
          <Tag kind={status}>{statusOf(status)}</Tag>
          {open && seeOpen && eff ? (
            <span className="small muted" lang="en" dir="ltr" style={{ marginInlineStart: 14 }}>
              Issue {pad(open.issue_no, 2)} is {STATUS_LABELS[open.status]} ·{" "}
              <Link href={`/documents/${doc.code}/compare?from=${eff.issue_no}&to=${open.issue_no}`}>see what changed from issue {pad(eff.issue_no, 2)}</Link>
            </span>
          ) : null}
        </p>
      </PageHead>

      {!reading && (readable || inNavigator || canGiveFeedback(user)) ? (
        <p className="acts" style={{ marginBottom: 18 }}>
          {readable ? (
            <Link className="btn" href={`/documents/${doc.code}?read=1#read`}>
              {say("Read it here", "قراءة الوثيقة هنا")}
            </Link>
          ) : null}
          {inNavigator ? <FavouriteButton code={doc.code} favourite={favourite} lang={lang} /> : null}
          {canGiveFeedback(user) && !doc.cancelled ? (
            <Link className="btn ghost" href={`/navigator/feedback?doc=${doc.code}`}>
              {say("Give feedback", "ملاحظة على الوثيقة")}
            </Link>
          ) : null}
        </p>
      ) : null}

      {reading && readable ? (
        <Section title={say(`Issue ${pad(readable.issue_no, 2)}, ${STATUS_LABELS[readable.status]}`, `الإصدار ${readable.issue_no}، ${STATUS_AR[readable.status]}`)} id="read">
          <Reader title={`${displayCode} ${doc.title}`} issueId={readable.id} closeHref={`/documents/${doc.code}`} lang={lang} />
        </Section>
      ) : null}

      {doc.cancelled ? (
        <p className="note">
          {wasDeleted(store, doc)
            ? "This draft was deleted before it was ever approved. Its record stays here and in the audit trail, and its code will never be given to another document."
            : say("This document is cancelled. Its code is retired and will never be given to another document.", "هذه الوثيقة ملغاة. لا يُعمل بها، ولا يُعطى كودها لوثيقة أخرى.")}
        </p>
      ) : null}

      {open && seeOpen ? <NextStep store={store} user={user} doc={doc} issue={open} lang={lang} /> : null}

      {eff ? (
        <Section title={say("The working version", "الإصدار المعمول به")}>
          <p className="acts" style={{ marginBottom: 14 }}>
            {eff.file_sha256 ? (
              <a className="btn ghost" href={`/files/${eff.id}/file`} target="_blank" rel="noopener">
                {say("Print, or open in its own window", "طباعة، أو فتح في نافذة وحدها")}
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
          <Facts
            items={[
              [say("Issue", "الإصدار"), pad(eff.issue_no, 2)],
              [say("Issue date", "تاريخ الإصدار"), dateOr(lang, eff.issue_date)],
              [say("Effective from", "يُعمل به من"), dateOr(lang, eff.effective_date)],
              [say("Next review", "موعد المراجعة القادمة"), dateOr(lang, eff.next_review_date)],
              [say("Approved by", "اعتمده"), eff.approver_id ? <bdi key="a">{`${nameOf(eff.approver_id)}, ${ROLE_LABELS.quality_approver}, on ${showDate(eff.approved_on)}`}</bdi> : ""],
            ]}
          />
          <p className="small muted">
            {eff.effective_sha256 ? say("This is the Effective copy of the approved paper; the approved draft stays exactly as it was signed. ", "") : ""}
            {say("Your copy is stamped For Information with your name and the time. The signed paper original is the official record.", `نسختك عليها ختم ${inside("For Information")} واسمك والوقت. الأصل الورقي الموقّع هو السجل الرسمي.`)}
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
            <details className="panel">
              <summary>Add a copy that says Effective (optional)</summary>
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
        </Section>
      ) : null}

      <FormsOf store={store} user={user} doc={doc} open={seeOpen ? open : null} lang={lang} />

      {appendices.length ? (
        <Section title={say("Appendices", "الملاحق")} count={appendices.length}>
          <Table
            rows={appendices}
            keyOf={(a) => a.id}
            empty=""
            dim={(a) => !!a.cancelled}
            columns={[
              { label: say("Code", "الكود"), width: "12rem", cell: (a) => <Link className="id" href={`/documents/${a.code}`}>{a.code}</Link> },
              { label: say("Title", "العنوان"), cell: (a) => <bdi>{a.title}</bdi> },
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

      {readAll && (eff || copies.length) ? (
        <Section title="Printed copies" count={copies.length || undefined}>
          {copies.length ? (
            <CopyTable store={store} rows={copies} empty="" />
          ) : (
            <p className="muted">No numbered copy is out. Staff read the document in AEGIS.</p>
          )}
          <p className="acts" style={{ marginTop: 12 }}>
            <Link className="btn ghost" href={`/documents/${doc.code}/copies`}>
              {controller && !copies.length ? "Print a numbered copy" : "Open the printed copies"}
            </Link>
          </p>
        </Section>
      ) : null}

      {!open ? changes : null}

      <details className="fold">
        <summary>{say("Details and history", "تفاصيل الوثيقة")}</summary>
        <Section title={say("The record", "بيانات الوثيقة")}>
          <Facts
            items={[
              [say("Code", "الكود"), <span key="c" className="id">{doc.code}</span>],
              [say("Kind", "النوع"), <bdi key="k">{doc.type}</bdi>],
              [say("Department", "الإدارة"), <bdi key="d">{deptName}</bdi>],
              [say("Belongs to", "تابعة لـ"), parent ? <Link key="p" className="id" href={`/documents/${parent.code}`}>{parent.code}</Link> : say("Stands on its own", "مستقلة")],
              [say("Process owner", "مسؤول العملية"), <bdi key="o">{doc.process_owner}</bdi>],
              [say("Retention", "مدة الحفظ"), <bdi key="r">{RETENTION_LABELS[doc.retention_class]}</bdi>],
              ...(readAll
                ? ([
                    ["Job titles that need it", titles.length ? titles.join(", ") : "None yet. Quality sets them in the training matrix."],
                    ["Folders that link to it", folders.map((f) => f.path).join("; ") || "None"],
                  ] as [string, ReactNode][])
                : []),
            ]}
          />
        </Section>

        <Section title={say("Who sees it", "من يراها")} id="access">
          <Facts
            items={[
              [say("The Effective issue", "الإصدار الساري"), doc.cancelled ? say("None: the document is cancelled.", "لا أحد: الوثيقة ملغاة.") : say("Every person with an AEGIS account.", "كل من له حساب في AEGIS.")],
              [say("A draft, in review or approved", "المسودة، وما تحت المراجعة"), say(`Its author, its reviewers, and these roles: ${roles}.`, `كاتبها ومراجعوها، وهذه الأدوار: \u2068${roles}\u2069.`)],
              [say("An old issue, and the signed original", "الإصدار القديم، والأصل الموقّع"), say(`These roles: ${roles}.`, `هذه الأدوار: \u2068${roles}\u2069.`)],
              [say("Who changes it", "من يعدّلها"), say(`${ROLE_LABELS.document_controller}, and the author while it is Draft or In Review. The ${ROLE_LABELS.quality_approver} approves, reviews and cancels.`, "ضبط الوثائق، وكاتبها قبل الاعتماد. وتعتمدها الجودة أو تلغيها.")],
              ...(readAll ? ([["Limited folders that link to it", folders.filter((f) => f.seenBy !== "Everyone").map((f) => `${f.path}: ${f.seenBy}`).join("; ") || "None"]] as [string, ReactNode][]) : []),
            ]}
          />
          <p className="small muted">{say("A print or a saved copy carries the person's name and the time, and every opening is in the audit trail.", "كل نسخة مطبوعة أو محفوظة عليها اسم صاحبها والوقت، وكل فتح للوثيقة مسجّل.")}</p>
        </Section>

        {/* What the author, the reviewers and Quality work with is in English, as the text itself is. */}
        <div lang="en" dir="ltr">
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
                            <NoteList notes={notes?.get(r.id) ?? []} />
                            <div className="small muted">
                              {showTime(r.responded_at)}
                              {r.ended ? `, ${REVIEW_ENDS[r.ended]} on ${showTime(r.ended_at)}` : ""}
                            </div>
                          </>
                        ) : r.ended ? (
                          <span className="small muted">
                            Ended on {showTime(r.ended_at)}: {REVIEW_ENDS[r.ended]}
                          </span>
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

            {decided.length ? (
              <>
                <h3 className="sub">What was decided on the way</h3>
                <Table
                  rows={decided}
                  keyOf={(d) => d.id}
                  empty=""
                  columns={[
                    { label: "When", width: "11rem", cell: (d) => <span className="small">{showTime(d.decided_at)}</span> },
                    { label: "Who", width: "26%", cell: (d) => d.decider ?? "AEGIS" },
                    {
                      label: "What",
                      cell: (d) => (
                        <>
                          {DECISION_WORDS[d.kind]}
                          {d.reason ? <div className="small" style={{ whiteSpace: "pre-line", marginTop: 4 }}>{d.reason}</div> : null}
                        </>
                      ),
                    },
                  ]}
                />
              </>
            ) : null}

            {writable && open.status === "in_review" ? (
              <p className="small">
                <Link href={`/documents/${doc.code}/write`}>Correct the text under review</Link>: AEGIS makes the paper again as you save, and those who had answered are asked again about what changed.
              </p>
            ) : null}
            {open.status === "in_review" && controller && !parentOnItsWay ? (
              <details className="panel">
                <summary>Open it for changes again</summary>
                <ActionForm action={returnAction.bind(null, doc.code, open.id)}>
                  <label className="fld">
                    <span>Reason</span>
                    <input name="reason" required />
                  </label>
                  <button className="btn ghost" type="submit">
                    Open for changes
                  </button>
                </ActionForm>
              </details>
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

            {(open.status === "draft" || open.status === "in_review") && (controller || open.author_id === user.id) && neverApproved ? (
              <details className="panel">
                <summary>Correct the title</summary>
                <ActionForm action={correctTitleAction.bind(null, doc.code, open.id)}>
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

            {(open.status === "draft" || open.status === "in_review") && (controller || open.author_id === user.id) ? (
              <details className="panel">
                <summary>Correct the change summary</summary>
                <ActionForm action={changeSummaryAction.bind(null, doc.code, open.id)}>
                  <label className="fld">
                    <span>What this issue changes</span>
                    <textarea name="summary" defaultValue={open.change_summary} maxLength={500} rows={2} required />
                    <small>This is the issue&apos;s line in the change history, printed on the paper. The old wording stays in the audit trail.</small>
                  </label>
                  {eff && eff.id !== open.id ? <ClaudeDraft action={draftSummaryAction.bind(null, open.id)} label="Draft the line with Claude" intro="AEGIS compares this issue with the Effective one, part by part; Claude words the line from what changed, and says what the line as saved leaves out." /> : null}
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
          </Section>
        ) : null}

        {open ? changes : null}
        </div>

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
                  // DC-28: each issue against the one before it.
                  label: "Compare",
                  width: "8rem",
                  cell: (i) => {
                    const before = issues.find((x) => x.issue_no < i.issue_no && x.status !== "cancelled");
                    return i.status !== "cancelled" && before ? (
                      <Link className="small" href={`/documents/${doc.code}/compare?from=${before.issue_no}&to=${i.issue_no}`}>
                        With issue {pad(before.issue_no, 2)}
                      </Link>
                    ) : null;
                  },
                },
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
      </details>
    </InLang>
  );
}
