import {
  effectAction, papersAgainAction, replaceReviewerAction, returnAction, reviewAction, sendBackAction, settleAction, signatureAction,
} from "../../app/(app)/documents/actions";
import { sayIn, type Lang } from "@/lib/arabic";
import type { Since } from "@/lib/compare";
import { latestRound, type DocumentRow, type IssueRow, type ReviewRow } from "@/lib/documents";
import { approvedTogether, decidesEffect, effectDecision, nearItsDay, signatureToConfirm, unsigned } from "@/lib/effect-day";
import { canSendBack } from "@/lib/pack";
import { canSettle, papersToMake, replyBefore, reviewersFor, suggestedReviewers, whatIsReadTogether, whyReplace } from "@/lib/review-round";
import type { Db } from "@/lib/store/db";
import { cairoDay, showDate } from "@/lib/time";
import { can, getUser, type User } from "@/lib/users";
import { countOf, namesOf } from "@/lib/words";
import { Changes } from "./changes";
import { ActionForm } from "./client";
import { Day } from "./quality-forms";

/** The comments of these reviewers, each under their name. */
export function Comments({ said }: { said: ReviewRow[] }) {
  return said.map((r) => (
    <p className="note" key={r.id} style={{ whiteSpace: "pre-line" }}>
      <b>{r.reviewer_name}:</b> {r.comments}
    </p>
  ));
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

/** What changed in the documents since the reviewer answered (DC-31). */
export function WhatChanged({ since, lang = "en" }: { since: Since[]; lang?: Lang }) {
  return since.map(({ doc, rows, also, why }) => (
    <section key={doc.id} aria-label={sayIn(lang)(`What changed in ${doc.code}`, `ما تغيّر في ${doc.code}`)}>
      <h3 className="sub">{sayIn(lang)(`What changed in ${doc.code} since you answered`, `ما تغيّر في ${doc.code} بعد ردك`)}</h3>
      {also.map((line) => (
        <p className="small" key={line}>
          {line}
        </p>
      ))}
      {why ? <p className="note">{why}</p> : null}
      {rows.length ? (
        <div lang="en" dir="ltr">
          <Changes rows={rows} all={false} />
        </div>
      ) : null}
    </section>
  ));
}

/** The reviewer's own answer. The form carries the fingerprint of what is on the page, so an answer is on what was read. */
export function MyReview({ store, doc, issue, own, before, since, lang = "en" }: { store: Db; doc: DocumentRow; issue: IssueRow; own: ReviewRow; before: ReviewRow | null; since: Since[]; lang?: Lang }) {
  const say = sayIn(lang);
  const reply = replyBefore(store, issue.id, own.round);
  return (
    <>
      {before ? (
        <>
          <p className="note" style={{ whiteSpace: "pre-line" }}>
            <b>{say("Your answer before:", "ردك السابق:")}</b> <bdi>{before.outcome === "comments" ? before.comments : say("No comments.", "لا توجد ملاحظات.")}</bdi>
          </p>
          {reply ? (
            <p className="note" style={{ whiteSpace: "pre-line" }}>
              <b>{reply.decider}:</b> <bdi>{reply.reason}</bdi>
            </p>
          ) : null}
          {since.length ? <WhatChanged since={since} lang={lang} /> : <p className="small muted">{say("Nothing in it changed since you answered.", "لم يتغير فيها شيء بعد ردك.")}</p>}
        </>
      ) : null}
      {papersToMake(store, issue.id).length ? null : (
        <ActionForm action={reviewAction.bind(null, doc.code, own.id)}>
          <input type="hidden" name="read" value={whatIsReadTogether(store, issue.id)} />
          <div className="checks">
            <label className="check">
              <input type="radio" name="outcome" value="no_comments" required />
              <span>{say("No comments", "لا توجد ملاحظات")}</span>
            </label>
            <label className="check">
              <input type="radio" name="outcome" value="comments" />
              <span>{say("I have comments", "عندي ملاحظات")}</span>
            </label>
          </div>
          <label className="fld">
            <span>{say("Comments, if you have any", "الملاحظات، إن وُجدت")}</span>
            <textarea name="comments" dir="auto" />
          </label>
          <button className="btn" type="submit">
            {say("Record my review", "تسجيل ردي")}
          </button>
        </ActionForm>
      )}
    </>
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

/** DC-33: comments came back. The author answers them and sends it back; after two rounds the Quality Approver may decide. */
export function AnswerComments({ store, user, doc, issue }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow }) {
  const names = namesOf(latestRound(store, issue.id).map((r) => r.reviewer_name));
  return (
    <>
      {canSettle(store, user, issue.id) ? (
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
      ) : null}
      {canSendBack(store, user, issue.id) ? (
        <ActionForm action={sendBackAction.bind(null, doc.code, issue.id)}>
          <label className="fld">
            <span>What you did about the comments, or why not</span>
            <textarea name="reply" required minLength={5} />
            <small>
              {names} {latestRound(store, issue.id).length === 1 ? "reads" : "read"} it beside what changed.
            </small>
          </label>
          <button className="btn" type="submit">
            Send it back to its reviewers
          </button>
        </ActionForm>
      ) : null}
    </>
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
      ) : toConfirm ? (
        <p className="note">Its author recorded the signed original, so {signer.name} confirms the signature first.</p>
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
