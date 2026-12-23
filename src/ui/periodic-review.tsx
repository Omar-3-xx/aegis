import Link from "next/link";
import { dateIn, inside, sayIn, type Lang } from "@/lib/arabic";
import { dueForReview, issueLabel, reviewedOnce, type DocumentRow, type IssueRow } from "@/lib/documents";
import { cameFromFor, reviewStands, type SopRequest } from "@/lib/sop-requests";
import type { Db } from "@/lib/store/db";
import { cairoDay, showDate } from "@/lib/time";
import { can, type User } from "@/lib/users";
import { periodicAction } from "../../app/(app)/documents/actions";
import { answerPeriodicAction, askAtReviewAction } from "../../app/(app)/documents/requests/actions";
import { ActionForm } from "./client";
import { Long, Send } from "./quality-forms";
import { Answers } from "./small-path-parts";

/** The review of a document in use (DC-13, DC-48). Server components: no script reaches the browser from here. */

/** Whether its review waits for this person now: the owner of the work first, then a Quality Approver. */
export function reviewTurn(store: Db, user: User, doc: DocumentRow, issue: IssueRow, today = cairoDay()): "owner" | "approver" | null {
  if (!dueForReview(store, today).some((d) => d.issue_id === issue.id)) return null;
  const at = reviewStands(store, doc, issue, today);
  if (at.request) return null;
  if (at.ownerUntil) return at.owner!.id === user.id ? "owner" : null;
  return can(user, "approveQuality") ? "approver" : null;
}

export function PeriodicReview({ store, user, doc, issue, lang = "en" }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow; lang?: Lang }) {
  const say = sayIn(lang);
  const today = cairoDay();
  const at = reviewStands(store, doc, issue, today), day = dateIn(lang, issue.next_review_date ?? today);
  if (at.request) {
    return (
      <p className="small">
        <Link href={`/documents/requests/${at.request.number}`}>{at.request.number}</Link> asks for its new issue. That answers its review.
      </p>
    );
  }
  if (at.ownerUntil && at.owner!.id === user.id) {
    return (
      <>
        <h2>{say("Is the work still done this way?", "هل ما زال العمل يتم بهذه الطريقة؟")}</h2>
        <p>
          {say(`${doc.code} is reviewed by ${day}, and you own the work it describes. Read it once more, then choose.`, `مراجعة ${inside(doc.code)} قبل ${day}، والعمل الذي تصفه من مسؤوليتك. اقرأها مرة أخرى، ثم اختر.`)}
        </p>
        <ActionForm action={answerPeriodicAction.bind(null, issue.id)}>
          <Answers
            name="still" label={say("Your answer", "إجابتك")}
            list={[
              { value: "yes", name: say("Yes, it is still right", "نعم، ما زالت صحيحة"), means: say("A Quality Approver signs the review", "يوقّع مسؤول الجودة على المراجعة") },
              { value: "no", name: say("No, something changed", "لا، تغيّر شيء"), means: say("Your words ask for its new issue", "كلامك يطلب إصدارًا جديدًا منها") },
            ]}
          />
          <Long name="note" label={say("What you looked at, or what should change and why", "ماذا راجعت، أو ما الذي يتغيّر ولماذا")} rows={3} max={2000} required />
          <Send>{say("Send your answer", "إرسال الإجابة")}</Send>
        </ActionForm>
      </>
    );
  }
  const once = reviewedOnce(issue);
  const asks = (
    <ActionForm action={askAtReviewAction.bind(null, issue.id)}>
      <Long name="why" label="What should change, and why" value={once ? "Its second periodic review: QAS001 asks for a new issue, with a new number and date." : ""} rows={3} max={2000} required />
      <Send>Ask for its new issue</Send>
    </ActionForm>
  );
  return (
    <>
      <h2>{once ? "It is issued again" : "Is it still right as it is?"}</h2>
      <p>
        {issueLabel(doc, issue)} is reviewed by {day}.{" "}
        {at.said ? (
          <>
            {at.said.by_name}, who owns the work, said on {showDate(cairoDay(at.said.at))} that it {at.said.still ? "is still done this way" : "needs a change"}: <bdi>{at.said.note}</bdi>
          </>
        ) : at.owner ? (
          `${at.owner.name} owns the work, and has not answered.`
        ) : (
          `Nobody in AEGIS holds the job title that owns it: ${doc.process_owner}.`
        )}
      </p>
      {once ? (
        <>
          <p>It was reviewed with no change on {showDate(once)}. QAS001 allows that once: at the second review the document is issued again.</p>
          {asks}
        </>
      ) : (
        <>
          <ActionForm action={periodicAction.bind(null, doc.code, issue.id)}>
            <Long name="note" label="Reviewed with no change: what shows that it is still right" rows={2} max={2000} required />
            <Send>Reviewed, no change</Send>
          </ActionForm>
          <details className="panel">
            <summary>It needs a change</summary>
            {asks}
          </details>
        </>
      )}
    </>
  );
}

/** What this person answered at the review that is still open, and who has it now: the question goes, so its answer stays in sight. */
export function MyAnswer({ store, user, doc, issue, lang }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow; lang: Lang }) {
  const say = sayIn(lang), { said, request } = reviewStands(store, doc, issue);
  if (said?.by_id !== user.id) return null;
  const day = dateIn(lang, cairoDay(said.at));
  return (
    <p className="note" id="review">
      {said.still
        ? say(`You said on ${day} that the work is still done this way. A Quality Approver signs the review.`, `أجبت يوم ${day} بأن العمل ما زال يتم بهذه الطريقة. يوقّع مسؤول الجودة على المراجعة.`)
        : say(`You said on ${day} that something changed. Your words ask for its new issue.`, `أجبت يوم ${day} بأن شيئًا تغيّر. كلامك يطلب إصدارًا جديدًا منها.`)}{" "}
      {request ? <Link href={`/documents/requests/${request.number}`}>{request.number}</Link> : null}
    </p>
  );
}

/** DC-47: why an issue was opened: every request behind it, with the CAPA or the change it came from. */
export const AskedFor = ({ store, user, of }: { store: Db; user: User; of: SopRequest[] }) =>
  of.length ? (
    <span className="small muted" style={{ display: "block" }}>
      Asked for in{" "}
      {of.map((r, i) => (
        <span key={r.id}>
          {i ? ", " : ""}
          <Link href={`/documents/requests/${r.number}`}>{r.number}</Link> by {r.asker}
          {r.record_number ? `, for ${cameFromFor(store, user, r)}` : r.source === "periodic" ? ", at its review" : ""}
        </span>
      ))}
    </span>
  ) : null;
