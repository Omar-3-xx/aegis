import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { accessReview, canSeeReview, changesToMake, readsEveryLine, visibleLines, waitingOn, whyNotClose, type AccessLine } from "@/lib/access-review";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { can, has } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { ActionForm, PrintButton } from "@/ui/client";
import { Day } from "@/ui/quality-forms";
import { SignField } from "@/ui/sign-field";
import { Facts, PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { changeDoneAction, closeReviewAction, confirmAction, recordReviewPrintAction } from "../actions";

export const metadata = { title: "Access review" };

/** What became of one person's access, in words. */
function Outcome({ l }: { l: AccessLine }) {
  if (!l.answer) return <span className="muted">Not confirmed yet</span>;
  return (
    <>
      {l.answer === "right" ? <Tag kind="done">Right</Tag> : <Tag kind="open">Change asked</Tag>}
      <div className="small muted">
        {l.answerer}, {showTime(l.answered_at)}
      </div>
      {l.change_asked ? <div className="small">{l.change_asked}</div> : null}
      {l.done_note ? (
        <div className="small">
          <b>Done:</b> {l.done_note} <span className="muted">({l.doer}, {showTime(l.done_at)})</span>
        </div>
      ) : null}
    </>
  );
}

export default async function Review({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const store = db();
  const id = Number((await params).id);
  const r = accessReview(store, id);
  if (!r) notFound();
  if (!canSeeReview(store, user, id)) redirect("/");
  const lines = visibleLines(store, user, id);
  const mine = waitingOn(store, user, id);
  const all = readsEveryLine(user);
  const changes = changesToMake(lines);
  const left = r.closed_at ? [] : whyNotClose(store, id);
  const closer = !r.closed_at && has(user, "quality_approver") && !has(user, "system_admin");
  const admin = can(user, "manageUsers");
  const late = !r.closed_at && r.due_on < cairoDay();

  return (
    <>
      <PrintHead title={`Access review ${r.number}`} by={user.name} />
      <PageHead
        eyebrow="Access review · AC-13 to AC-15"
        code={r.number}
        title={
          <>
            Who holds <em>which access</em>
          </>
        }
        lead={`Every active account as it stood on ${showDate(r.started_on)}, the day the review started. Each line manager confirms their own staff; Quality confirms the people with no line manager in AEGIS. Nobody confirms their own access.`}
      >
        <p className="acts noprint" style={{ marginTop: 14 }}>
          <PrintButton record={recordReviewPrintAction.bind(null, id)} label="Print the review" />
          {all ? <Link className="btn ghost" href="/people/access-review">Every review</Link> : null}
        </p>
      </PageHead>

      <Facts
        items={[
          ["Started", `${showDate(r.started_on)}, by ${r.starter}`],
          ["Confirm by", r.closed_at ? showDate(r.due_on) : <Day key="d" on={r.due_on} late={late} />],
          ["Accounts", all ? countOf(lines.length, "account") : `${countOf(lines.length, "person", "people")} of yours`],
          ["State", r.closed_at ? `Closed ${showTime(r.closed_at)}, signed by ${r.closer}` : left.length ? left.join(" ") : "Everyone is confirmed: a Quality Approver signs it closed."],
          ...(r.conclusion ? [["Conclusion", r.conclusion] as [string, string]] : []),
        ]}
      />

      {mine.length ? (
        <Section title="Confirm their access" count={countOf(mine.length, "person", "people")}>
          <p className="small muted">For each person, say whether their roles are right for their job today. Where something must change, write what: a role to remove or to give, or an account to close. Then sign with your own password.</p>
          <ActionForm action={confirmAction.bind(null, id)}>
            {mine.map((l) => (
              <fieldset className="panel" key={l.id} style={{ marginBottom: 12 }}>
                <legend>
                  <b>{l.name}</b>, {l.job_title}
                  {l.department ? `, ${l.department}` : ""}
                </legend>
                <p className="small">
                  <b>Roles:</b> {l.roles} · {l.last_sign_in_at ? `Last signed in ${showTime(l.last_sign_in_at)}` : "Never signed in"}
                </p>
                <div className="fld" role="radiogroup" aria-label={`The access of ${l.name}`}>
                  <div className="checks">
                    <label className="check">
                      <input type="radio" name={`a${l.id}`} value="right" required />
                      <span>Right for the job</span>
                    </label>
                    <label className="check">
                      <input type="radio" name={`a${l.id}`} value="change" />
                      <span>Something must change</span>
                    </label>
                  </div>
                </div>
                <label className="fld">
                  <span>What must change (only if something must)</span>
                  <input name={`c${l.id}`} />
                </label>
              </fieldset>
            ))}
            <SignField />
            <button className="btn" type="submit">
              Sign: confirm {countOf(mine.length, "person", "people")}
            </button>
          </ActionForm>
        </Section>
      ) : null}

      {admin && changes.length && !r.closed_at ? (
        <Section title="Changes asked" count={countOf(changes.length, "change")}>
          <p className="small muted">Make each change on the person&apos;s page under People, where it is recorded with its reason. Then record here what was done, or why nothing was changed.</p>
          {changes.map((l) => (
            <div className="panel" key={l.id} style={{ marginBottom: 12 }}>
              <p>
                <b>{l.name}</b>, {l.job_title}. <b>Roles:</b> {l.roles}
              </p>
              <p className="small">
                <b>{l.answerer} asked:</b> {l.change_asked}
              </p>
              {l.user_id === user.id ? (
                <p className="small muted">This is your own access: another System Administrator records what was done.</p>
              ) : (
                <ActionForm action={changeDoneAction.bind(null, id, l.id)} className="acts">
                  <input name="note" placeholder="What was done" aria-label={`What was done for ${l.name}`} required style={{ flex: "1 1 16rem", width: "auto" }} />
                  <button className="btn small" type="submit">
                    Record
                  </button>
                  <Link className="small" href={`/people/${l.user_id}`}>
                    Open {l.name}&apos;s page
                  </Link>
                </ActionForm>
              )}
            </div>
          ))}
        </Section>
      ) : null}

      <Section title={all ? "Every account" : "Your staff"} count={countOf(lines.length, "account")}>
        <Table
          rows={lines}
          keyOf={(l) => l.id}
          empty="No account."
          columns={[
            { label: "Name", width: "20%", cell: (l) => <>{l.name}<div className="small muted">{l.job_title}{l.department ? `, ${l.department}` : ""}</div></> },
            { label: "Roles that day", width: "22%", cell: (l) => <>{l.roles}<div className="small muted">{l.last_sign_in_at ? `Signed in ${showTime(l.last_sign_in_at)}` : "Never signed in"}</div></> },
            { label: "Confirmed by", width: "16%", cell: (l) => (l.confirmer_id === null ? "Quality (no line manager in AEGIS)" : (l.answered_by ? l.answered_by !== l.confirmer_id : !l.confirmer_active) ? `Quality (${l.confirmer} has left)` : l.confirmer) },
            { label: "Outcome", cell: (l) => <Outcome l={l} /> },
          ]}
        />
      </Section>

      {closer && !left.length ? (
        <Section title="Sign the review closed">
          <ActionForm action={closeReviewAction.bind(null, id)}>
            <label className="fld">
              <span>Conclusion</span>
              <textarea name="conclusion" rows={3} required placeholder="For example: every account confirmed; two roles removed; access is right for every job." />
            </label>
            <SignField />
            <button className="btn" type="submit">
              Sign: close {r.number}
            </button>
          </ActionForm>
        </Section>
      ) : null}
    </>
  );
}
