import Link from "next/link";
import { giveMonthAction, openMonthAction, printMonthAction, signMonthAction } from "../../app/(app)/month/actions";
import { isCeo } from "@/lib/heads";
import { asksForWord, headlineOf, printOf } from "@/lib/month";
import { monthSaid, SIGN_DAYS } from "@/lib/month-days";
import type { MonthFigures } from "@/lib/month-figures";
import { hasReached, pagesForCeo, reachedCeo, toGiveByHand, type MonthPage } from "@/lib/month-pages";
import { isQuality } from "@/lib/quality-record";
import type { Db } from "@/lib/store/db";
import { showDate, showTime } from "@/lib/time";
import { lateTraining } from "@/lib/training-block";
import { can, type User } from "@/lib/users";
import { ActionForm, PrintButton } from "./client";
import { MonthView } from "./month-view";
import { Opens } from "./opens";
import { SignField } from "./sign-field";
import { PageHead, PrintHead, Section, Tag } from "./ui";

/** MN-03, MN-04: where the page stands, in one sentence. */
export function whereItIs(page: MonthPage | null, f: MonthFigures, ceo = false): string {
  if (!page) return `Counted from the records this moment. AEGIS makes the page of the month on the first working day after it, for the Quality Approver to sign.`;
  if (page.signed_at) return `Read and signed by ${page.signer} on ${showTime(page.signed_at)}. The figures are those of ${showDate(f.readOn)}${page.passed_at ? ", when its last day had passed without a signature" : ""}.`;
  if (page.passed_at) return `Nobody signed it in ${SIGN_DAYS} working days, so ${ceo ? "you have it" : "it goes to the Chief Executive Officer"} as it stood on ${showDate(f.readOn)}.`;
  return `It waits for the Quality Approver, who signs it by ${showDate(page.due_on)}. Its figures are counted this moment, and kept as they stand when it is signed.`;
}

/** The whole page of a month, for Quality and for the Chief Executive Officer. On Home the greeting stands above it. */
export function MonthPaper({ store, user, page, f, list, onHome }: { store: Db; user: User; page: MonthPage | null; f: MonthFigures; list?: string; onHome?: boolean }) {
  const said = monthSaid(f.month), at = `/month/${f.month}`, [first, second] = headlineOf(f), quality = isQuality(user), ceo = isCeo(user);
  const signs = !!page && !page.signed_at && can(user, "approveQuality");
  const reached = page ? reachedCeo(store, page.month) : [];
  const byHand = !!page && quality && toGiveByHand(store).some((p) => p.month === page.month);
  const unread = !!page && !page.signed_at && !!page.passed_at;
  // What came in after the month and before this day is on it too, so the day is always beside the name of the month.
  const eyebrow = `${said}, ${page ? `counted on ${showDate(f.readOn)}` : "so far"}`;
  const others = ceo ? pagesForCeo(store).filter((p) => p.month !== f.month) : [];
  const title = (
    <>
      {first} <em>{second}</em>
    </>
  );
  return (
    <div lang="en" dir="ltr">
      {ceo && page?.figures ? <Opens tell={openMonthAction.bind(null, page.month)} /> : null}
      {onHome ? (
        <header className="month-h">
          <p className="eyebrow">{eyebrow}</p>
          <h2>{title}</h2>
          {unread ? null : <p className="lead">{whereItIs(page, f)}</p>}
        </header>
      ) : (
        <>
          <PrintHead title={`The month, ${said}`} by={user.name} />
          <PageHead eyebrow={eyebrow} title={title} lead={unread ? undefined : whereItIs(page, f)}>
            <p className="acts noprint" style={{ marginTop: 14 }}>
              <PrintButton record={printMonthAction.bind(null, f.month)} label="Print the page" />
              {quality && page ? <Link className="btn ghost" href="/month">Every month</Link> : null}
            </p>
          </PageHead>
        </>
      )}
      {unread ? <p className="note" role="note"><b>Not reviewed yet.</b> {whereItIs(page, f, ceo)}</p> : null}
      <MonthView f={f} opens={quality} list={list} at={at}>
        {page?.note ? (
          <Section title="What is done about it">
            <p style={{ whiteSpace: "pre-line" }} dir="auto">{page.note}</p>
          </Section>
        ) : null}
        {others.length ? (
          <div className="noprint">
            <Section title="The other months" id="others">
              <ul className="lines">
                {others.map((p) => (
                  <li key={p.month}>
                    <Link href={`/month/${p.month}`}>{monthSaid(p.month)}</Link> {hasReached(store, p) ? null : <Tag kind="open">Not opened yet</Tag>}
                    <span className="t">{p.signed_at ? `Signed by ${p.signer} on ${showTime(p.signed_at)}` : "Not reviewed yet"}</span>
                  </li>
                ))}
              </ul>
            </Section>
          </div>
        ) : null}
        {ceo && !quality ? (
          <Section title="What is asked of you">
            <p>Nothing to approve. A recall or a serious harm reaches you on its own day, not on this page.</p>
          </Section>
        ) : null}
        {signs ? (
          <div className="noprint">
            <Section title="Sign that you read it" id="sign">
              <p>Your signature is the monthly review of the complaints, the deviations, the audits and the releases as well. After it, no figure on this page changes.</p>
              <ActionForm action={signMonthAction.bind(null, page.month)} className="f">
                <input type="hidden" name="shown" value={printOf(f)} />
                <label className="fld">
                  <span>What is done about it</span>
                  <textarea name="note" rows={4} maxLength={4000} required={asksForWord(f)} dir="auto" />
                  <small>{asksForWord(f) ? "Something is late, came back, or may hurt a patient: write what is done about it" : "Nothing asks for an answer. Write here only if you want to"}</small>
                </label>
                <SignField late={lateTraining(store, user.id, "month")} />
                <button className="btn" type="submit">I have reviewed the month</button>
              </ActionForm>
            </Section>
          </div>
        ) : null}
        {quality && page?.figures ? (
          <div className="noprint">
            <Section title="With the Chief Executive Officer" id="ceo">
              {reached.length ? (
                <ul className="lines">
                  {reached.map((c) => (
                    <li key={c.id}>
                      {c.way === "opened" ? `${c.by} opened it${c.signed ? "" : ", not signed yet"}` : `${c.by} gave it by hand${c.signed ? "" : ", not signed yet"}: ${c.how}`}
                      <span className="t">{showTime(c.at)}</span>
                    </li>
                  ))}
                </ul>
              ) : byHand ? null : (
                <p>It is before them in AEGIS. They have not opened it yet.</p>
              )}
              {byHand ? <p>They cannot sign in to AEGIS. Print the page{reached.length ? " again, now that it is signed" : ""}, give it to them, and write how.</p> : null}
              {byHand ? (
                <ActionForm action={giveMonthAction.bind(null, page.month)} className="f">
                  <label className="fld">
                    <span>How it was given</span>
                    <input name="how" required minLength={5} maxLength={500} placeholder="On paper, in the meeting of 5 January" />
                  </label>
                  <button className="btn ghost" type="submit">Record it</button>
                </ActionForm>
              ) : null}
            </Section>
          </div>
        ) : null}
      </MonthView>
    </div>
  );
}
