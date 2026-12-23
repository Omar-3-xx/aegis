import type { ReactNode } from "react";
import {
  answerCommentAction, effectAction, papersAgainAction, replaceReviewerAction, returnAction, sendBackAction, settleAction, signatureAction,
} from "../../app/(app)/documents/actions";
import { latestRound, type DocumentRow, type IssueRow, type ReviewRow } from "@/lib/documents";
import { approvedTogether, decidesEffect, effectDecision, nearItsDay, signatureToConfirm, signerGone, unsigned } from "@/lib/effect-day";
import { canSendBack, draftSource, needsReply } from "@/lib/pack";
import { commentsTogether, leftToAnswer, notesOf, type Note } from "@/lib/review-notes";
import { papersToMake, reviewedTogether, reviewersFor, suggestedReviewers, whyReplace } from "@/lib/review-round";
import type { Db } from "@/lib/store/db";
import { cairoDay, showDate } from "@/lib/time";
import { can, getUser, type User } from "@/lib/users";
import { countOf, namesOf } from "@/lib/words";
import { ActionForm } from "./client";
import { Day } from "./quality-forms";

/** DC-40, DC-41: comments as they were sent: the line, the words they are on, and how each was answered. */
export function NoteList({ notes, by = false, children }: { notes: Note[]; by?: boolean; children?: (n: Note) => ReactNode }) {
  return notes.length ? (
    <ol className="note-list">
      {notes.map((n) => (
        <li key={n.id}>
          {by || n.place ? (
            <p className="small muted">
              {by ? <b>{n.reviewer}{n.place ? ", " : ""}</b> : null}
              {n.place ? <>{n.place}: <q dir="auto">{n.said}</q></> : null}
            </p>
          ) : null}
          <p className="said" dir="auto">{n.comment}</p>
          {n.answer ? (
            <p className="small">
              <b>{n.answer.kind === "changed" ? "Changed" : "Not changed"}</b>, {n.answer.by}
              {n.answer.words ? <>: <bdi>{n.answer.words}</bdi></> : null}
            </p>
          ) : null}
          {children?.(n)}
        </li>
      ))}
    </ol>
  ) : null;
}

/** What these reviewers wrote in the box of their answer and, with `lines`, every comment on the documents reviewed together. */
export function Comments({ store, said, lines = false }: { store: Db; said: ReviewRow[]; lines?: boolean }) {
  const items = lines && said.length ? reviewedTogether(store, said[0].issue_id).map((p) => ({ code: p.doc.code, notes: latestRound(store, p.issue.id).filter((r) => r.responded_at).flatMap((r) => notesOf(store, r.id)) })).filter((x) => x.notes.length) : [];
  return (
    <>
      {said.filter((r) => r.comments).map((r) => (
        <p className="note" key={r.id} style={{ whiteSpace: "pre-line" }}>
          <b>{r.reviewer_name}:</b> {r.comments}
        </p>
      ))}
      {items.map((x) => (
        <section key={x.code} aria-label={`Comments on ${x.code}`}>
          {items.length > 1 ? <h3 className="sub">{x.code}</h3> : null}
          <NoteList notes={x.notes} by />
        </section>
      ))}
    </>
  );
}

/** DC-41: the comments on an uploaded PDF are answered here, for want of a page of AEGIS to stand beside. */
export function AnswerHere({ store, user, doc, issue }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow }) {
  const items = commentsTogether(store, issue.id).filter((x) => x.notes.length && draftSource(store, x.item.issue) !== "text");
  return items.length ? (
    <section id="answers" aria-label="The comments to answer here">
      {items.map(({ item, notes }) => (
        <div key={item.doc.id}>
          <h3 className="sub">Comments on {item.doc.code}</h3>
          <NoteList notes={notes} by>
            {(n) => (can(user, "manageDocuments") || item.issue.author_id === user.id) && n.reviewer_id !== user.id ? (
              <details className="panel" open={!n.answer}>
                <summary>{n.answer ? "Change this answer" : "Answer it"}</summary>
                <ActionForm action={answerCommentAction.bind(null, doc.code, n.id)}>
                  <div className="checks">
                    <label className="check">
                      <input type="radio" name="kind" value="changed" defaultChecked={n.answer?.kind === "changed"} required />
                      <span>Changed</span>
                    </label>
                    <label className="check">
                      <input type="radio" name="kind" value="no_change" defaultChecked={n.answer?.kind === "no_change"} />
                      <span>No change</span>
                    </label>
                  </div>
                  <label className="fld">
                    <span>What you changed, or why it is not changed</span>
                    <textarea name="words" rows={2} dir="auto" defaultValue={n.answer?.words ?? ""} />
                    <small>A comment that is not followed needs the reason.</small>
                  </label>
                  <button className="btn" type="submit">
                    Save the answer
                  </button>
                </ActionForm>
              </details>
            ) : null}
          </NoteList>
        </div>
      ))}
    </section>
  ) : null;
}

/** DC-32: who reviews it. The names AEGIS suggests are ticked; those who cannot answer are named with the reason, not offered. */
export function Reviewers({ store, issueId }: { store: Db; issueId: number }) {
  const { able, not } = reviewersFor(store, issueId);
  const ticked = suggestedReviewers(store, issueId);
  return (
    <>
      <div className="checks">
        {able.map((p) => (
          <label className="check" key={p.id}>
            <input type="checkbox" name="reviewer" value={p.id} defaultChecked={ticked.includes(p.id)} />
            <span>
              {p.name}
              <br />
              <span className="small muted">{p.job_title}</span>
            </span>
          </label>
        ))}
      </div>
      {able.length ? null : <p className="note">Nobody can review it yet.</p>}
      {not.length ? (
        <details className="panel">
          <summary>{countOf(not.length, "person", "people")} who cannot review it</summary>
          <ul className="small">
            {not.map(({ person, why }) => (
              <li key={person.id}>
                <b>{person.name}</b> {why}.
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

/** DC-31: the paper no longer says what the document says. Nobody answers or signs before it is made again. */
export function PaperAgain({ store, user, doc, issue }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow }) {
  const due = papersToMake(store, issue.id);
  if (!due.length) return null;
  const codes = due.map((p) => p.doc.code).join(", ");
  const may = can(user, "manageDocuments") || due.every((p) => p.issue.author_id === user.id);
  return (
    <div className="note">
      <p>{codes} was changed after its paper was made, so the paper is made again before anyone answers or signs.</p>
      {may ? (
        <ActionForm action={papersAgainAction.bind(null, doc.code, issue.id)}>
          <button className="btn" type="submit">
            Make the paper again
          </button>
        </ActionForm>
      ) : null}
    </div>
  );
}

/** Who has not answered, by when, and for Document Control the way to ask someone else (DC-32). */
export function StillToAnswer({ store, user, doc, issue }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow }) {
  const round = latestRound(store, issue.id);
  const today = cairoDay();
  // A reviewer answers above; the others who are still to answer are named here.
  const waiting = round.filter((r) => !r.responded_at && r.reviewer_id !== user.id);
  const { able } = reviewersFor(store, issue.id);
  const others = able.filter((p) => !round.some((r) => r.reviewer_id === p.id));
  return waiting.map((r) => {
    const why = whyReplace(store, r, today);
    const late = r.due_on < today;
    return (
      <div key={r.id}>
        <p className="small muted">
          {why?.includes(" has not answered by ") ? `${r.reviewer_name} has not answered.` : (why ?? `${r.reviewer_name} has it on their home screen.`)} Due <Day on={r.due_on} late={late} />.
        </p>
        {why && can(user, "manageDocuments") ? (
          others.length ? (
            <ActionForm action={replaceReviewerAction.bind(null, doc.code, issue.id, r.id)} className="f row">
              <label className="fld">
                <span>Ask someone else instead of {r.reviewer_name}</span>
                <select name="reviewer" required defaultValue="">
                  <option value="">Choose</option>
                  {others.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.job_title}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn" type="submit">
                Ask them instead
              </button>
            </ActionForm>
          ) : (
            <p className="note">Nobody else can review it yet: a reviewer needs the Reviewer role and a password of their own. Or open it for changes again, under Details and history, and send it without {r.reviewer_name}.</p>
          )
        ) : null}
      </div>
    );
  });
}

/** DC-33: two rounds without agreement. The Quality Approver may let it go on as it is, with the reason. */
export function Settle({ doc, issue }: { doc: DocumentRow; issue: IssueRow }) {
  return (
    <ActionForm action={settleAction.bind(null, doc.code, issue.id)}>
      <label className="fld">
        <span>Two rounds, and they have not agreed. Why it goes on as it is</span>
        <textarea name="reason" required minLength={5} />
        <small>Your reason stays with the comments. Leave it empty and do nothing if its author should change it.</small>
      </label>
      <button className="btn" type="submit">
        Send it to its signature as it is
      </button>
    </ActionForm>
  );
}

/** DC-33, DC-41: an uploaded PDF goes back from here once each comment is answered; a text written in AEGIS goes back from its own page. */
export function SendBack({ store, user, doc, issue }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow }) {
  if (!canSendBack(store, user, issue.id) || leftToAnswer(store, issue.id)) return null;
  const readers = latestRound(store, issue.id), names = `${namesOf(readers.map((r) => r.reviewer_name))} ${readers.length === 1 ? "reads" : "read"}`;
  return (
    <ActionForm action={sendBackAction.bind(null, doc.code, issue.id)}>
      {needsReply(store, issue.id) ? (
        <label className="fld">
          <span>What you did about the comments, or why not</span>
          <textarea name="reply" required minLength={5} />
          <small>{names} it beside what changed.</small>
        </label>
      ) : (
        <p className="small muted">{names} your answers beside what changed.</p>
      )}
      <button className="btn" type="submit">
        Send it back to its reviewers
      </button>
    </ActionForm>
  );
}

/** Reviewed on what it said before, so nothing is signed: Document Control opens it, and it is sent again (DC-31). */
export function OpenAgain({ doc, issue, reason }: { doc: DocumentRow; issue: IssueRow; reason: string }) {
  return (
    <ActionForm action={returnAction.bind(null, doc.code, issue.id)}>
      <input type="hidden" name="reason" value={reason} />
      <button className="btn" type="submit">
        Open it for changes
      </button>
    </ActionForm>
  );
}

/** DC-34, DC-35: an approved issue on the way to its day: who has not signed, and what the Quality Approver may decide. */
export function BeforeItsDay({ store, user, doc, issue }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow }) {
  const today = cairoDay();
  const people = unsigned(store, issue.id, today);
  const several = approvedTogether(store, issue.id).length > 1;
  const toConfirm = signatureToConfirm(store, issue.id);
  const signer = getUser(store, issue.approver_id!)!;
  const decided = effectDecision(store, issue.id);
  const near = nearItsDay(issue, today);
  const decides = decidesEffect(store, user, issue.id);
  return (
    <>
      {toConfirm && user.id === signer.id ? (
        <ActionForm action={signatureAction.bind(null, doc.code, issue.id)}>
          <p className="small">Its author recorded the scan of the original you signed. Open it and look at the signature.</p>
          <p className="acts">
            <a className="btn ghost" href={`/files/${issue.id}/scan`} target="_blank" rel="noopener">
              See the signed original
            </a>
            <button className="btn" type="submit">
              The signature is mine
            </button>
          </p>
        </ActionForm>
      ) : toConfirm && decides && signerGone(store, issue) ? (
        <ActionForm action={signatureAction.bind(null, doc.code, issue.id)}>
          <p className="small">
            Its author recorded the signed original, and {signer.name}, who signed it, can no longer confirm the signature. Open it and look at the signature.
          </p>
          <label className="fld">
            <span>How you know that it is the signature of {signer.name}</span>
            <textarea name="reason" required minLength={5} />
            <small>Your reason is kept with your name.</small>
          </label>
          <p className="acts">
            <a className="btn ghost" href={`/files/${issue.id}/scan`} target="_blank" rel="noopener">
              See the signed original
            </a>
            <button className="btn" type="submit">
              Confirm the signature
            </button>
          </p>
        </ActionForm>
      ) : toConfirm ? (
        <p className="note">Its author recorded the signed original, so {signerGone(store, issue) ? "another Quality Approver" : signer.name} confirms the signature first.</p>
      ) : null}
      {people.length ? (
        <>
          <h3 className="sub">Still to sign that they read it: {people.length}</h3>
          <ul className="small">
            {people.map((p) => (
              <li key={p.id}>
                {p.name}{" "}
                <span className="muted">
                  · {p.job_title}
                  {several ? ` · ${p.codes}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {people.length && decided !== "go" && near && decides ? (
        <>
          <ActionForm action={effectAction.bind(null, doc.code, issue.id)}>
            <input type="hidden" name="choice" value="go" />
            <label className="fld">
              <span>Why it can take effect without them</span>
              <textarea name="reason" required minLength={5} />
              <small>Your reason and their names are kept.</small>
            </label>
            <button className="btn" type="submit">
              Let it take effect on its date
            </button>
          </ActionForm>
          {decided === "wait" ? (
            <p className="small muted">You decided that it waits for them.</p>
          ) : (
            <ActionForm action={effectAction.bind(null, doc.code, issue.id)}>
              <input type="hidden" name="choice" value="wait" />
              <button className="btn ghost" type="submit">
                Wait for them
              </button>
            </ActionForm>
          )}
        </>
      ) : null}
      {people.length && decided !== "go" && !(near && decides) ? (
        <p className="small muted">
          If they have not signed by {showDate(issue.effective_date)}, it waits for them, or for the Quality Approver&apos;s word.
        </p>
      ) : null}
    </>
  );
}
