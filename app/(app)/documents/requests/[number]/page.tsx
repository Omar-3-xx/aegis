import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { dateIn, inside, timeIn } from "@/lib/arabic";
import { codeWithVersion, effectiveIssue, getDocumentById, keptAt, openIssue } from "@/lib/documents";
import { recordHref, seenRecord } from "@/lib/quality-record";
import { cameFromFor, decides, endOf, EVERYONE, heldBy, isWaiting, REQUEST_STATES, requestByNumber, requestIn, seesRequest, signedHere, SOON, stateOf, titlesOfWho, wantsPaper } from "@/lib/sop-requests";
import { cairoDay } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf, namesOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ActionForm } from "@/ui/client";
import { Reason } from "@/ui/issue-forms";
import { Send } from "@/ui/quality-forms";
import { DecideForm, NearIt, PrintForm, StartForm } from "@/ui/request-forms";
import { Facts, InLang, PageHead, Section } from "@/ui/ui";
import { withdrawRequestAction } from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

/** What a person wrote, in its own direction. */
const Own = ({ children }: { children: ReactNode }) => <bdi dir="auto" className="own">{children}</bdi>;

/**
 * DC-44 to DC-47: one request for an SOP, from whoever asked to the issue that was opened from it. A Quality Approver decides it
 * here, Document Control starts it here, and whoever asked reads here what became of it.
 */
export default async function RequestPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ sent?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
  const r = requestByNumber(store, decodeURIComponent((await params).number));
  if (!r || !seesRequest(store, user, r)) notFound();
  const state = stateOf(r), mine = r.asked_by === user.id;
  const controller = can(user, "manageDocuments");
  const decidesIt = state === "asked" && (decides(user) || (controller && r.kind !== "cancel" && !signedHere(store)));
  // Whoever decides it reads the request itself: nobody thanks them for asking themselves.
  const thanks = mine && !decidesIt && (await searchParams).sent === "1" && state === "asked";
  const record = r.record_id && r.record_kind ? seenRecord(store, user, r.record_kind, r.record_id) : null;
  const doc = r.document_id ? getDocumentById(store, r.document_id) : null;
  const inUse = doc ? effectiveIssue(store, doc.id) : null;
  const onItsWay = doc && r.kind === "change" ? openIssue(store, doc.id) : null;
  const held = state === "agreed" ? heldBy(store, r) : null;
  const from = cameFromFor(store, user, r, lang);
  const titles = titlesOfWho(store, r.who);
  const kept = doc && r.kind === "cancel" ? keptAt(store, doc.id).map((f) => say(`${f.code} stays in use, for ${f.home}.`, `تبقى ${inside(f.code)} سارية من أجل ${inside(f.home)}.`)).join(" ") : "";
  const end = state === "dropped" ? endOf(store, r) : null;
  const issue = r.issue_code ? `${r.issue_code} ${say("issue", "إصدار")} ${String(r.issue_no).padStart(2, "0")}` : "";

  const story: { at: string; what: string; by: string; more?: ReactNode }[] = [
    { at: r.asked_at, what: r.source === "action" ? say("Asked for", "طُلب") : say("Asked for it", "قُدّم الطلب"), by: r.asker },
    // A cancellation is decided and done in one: one line says both.
    ...(r.decided_at && !(r.kind === "cancel" && r.started_at) ? [{ at: r.decided_at, what: r.decision === "yes" ? (r.source === "action" ? say(`Agreed with ${from}`, `تمت الموافقة عليه مع ${inside(from)}`) : say("Agreed", "تمت الموافقة")) : say("Not needed", "لا حاجة إليه"), by: r.decider!, more: r.reason || undefined }] : []),
    ...(r.started_at ? [{ at: r.started_at, what: r.kind === "cancel" ? say(`${r.code} was cancelled`, `أُلغيت ${inside(r.code!)}`) : say(`${issue} was opened for ${r.author} to write`, `فُتح ${inside(issue)} ليكتبه ${inside(r.author!)}`), by: r.starter!, more: kept || undefined }] : []),
    ...(end ? [{ at: end.at, what: say(`${issue} ended before it was in use`, `انتهى ${inside(issue)} قبل أن يصبح ساريًا`), by: end.by, more: end.why }] : []),
    ...(r.withdrawn_at ? [{ at: r.withdrawn_at, what: say("Withdrawn", "تم سحبه"), by: r.withdrawer!, more: r.withdrawn_why }] : []),
  ];

  return (
    <InLang lang={lang}>
      <div className="split">
        <div>
          {thanks ? (
            <PageHead
              eyebrow={<bdi>{r.number}</bdi>}
              title={
                <>
                  {say("Thank you.", "شكرًا.")} <em>{say("Quality has it.", "طلبك عند الجودة.")}</em>
                </>
              }
              lead={say(`They answer by ${dateIn(lang, r.due_on)}, and you see the answer on your Home.`, `سيصل الرد قبل ${dateIn(lang, r.due_on)}، ويظهر في صفحتك الرئيسية.`)}
            />
          ) : (
            <PageHead
              eyebrow={<bdi>{r.number}</bdi>}
              title={
                <>
                  <bdi>{requestIn(lang, r)}.</bdi> <em>{REQUEST_STATES[state][lang]}.</em>
                </>
              }
            />
          )}
          <div className="words">
            <p className="small muted">{say(`${r.asker}, ${dateIn(lang, cairoDay(r.asked_at))}`, `${inside(r.asker)}، ${dateIn(lang, cairoDay(r.asked_at))}`)}</p>
            <p className="said-by">
              <Own>{r.why}</Own>
            </p>
          </div>

          {decidesIt ? (
            <section className="first turn" id="decide" lang="en" dir="ltr">
              <h2>{decides(user) ? "Your decision" : "Record what was decided on the paper"}</h2>
              <DecideForm store={store} user={user} r={r} />
            </section>
          ) : held && controller ? (
            <p className="note" lang="en" dir="ltr">{held.says}</p>
          ) : state === "agreed" && controller ? (
            <section className="first turn" id="start" lang="en" dir="ltr">
              <h2>{!doc ? "Start it" : onItsWay ? `Add it to issue ${String(onItsWay.issue_no).padStart(2, "0")} of ${doc.code}` : `Open the next issue of ${doc.code}`}</h2>
              <StartForm store={store} user={user} r={r} />
            </section>
          ) : state === "asked" ? (
            <p className="note">{say(`With the Quality Approver, by ${dateIn(lang, r.due_on)}. Nothing is asked of you now.`, `عند مسؤول الاعتماد في الجودة، قبل ${dateIn(lang, r.due_on)}. لا شيء مطلوب منك الآن.`)}</p>
          ) : state === "agreed" ? (
            <p className="note">
              {held
                ? say("With Document Control. Another issue is on its way, and this starts after it. Nothing is asked of you now.", "عند ضبط الوثائق. هناك إصدار آخر قيد المراجعة، ويبدأ هذا بعده. لا شيء مطلوب منك الآن.")
                : say("With Document Control, to start it. Nothing is asked of you now.", "عند ضبط الوثائق للبدء. لا شيء مطلوب منك الآن.")}
            </p>
          ) : null}
          {r.issue_code ? (
            <p className="acts">
              <Link className="btn" href={`/documents/${r.issue_code}`}>
                {say(`Open ${r.issue_code}`, `فتح ${r.issue_code}`)}
              </Link>
            </p>
          ) : null}

          <Section title={say("What happened so far", "ما حدث حتى الآن")}>
            <ol className="story">
              {story.reverse().map((s) => (
                <li key={s.at + s.what}>
                  <time>{timeIn(lang, s.at)}</time>
                  <div>
                    <b>{s.what}</b>{say(", ", "، ")}<bdi>{s.by}</bdi>
                    {s.more ? (
                      <div className="small">
                        <Own>{s.more}</Own>
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          </Section>

          {isWaiting(r) && r.source !== "action" && (mine || can(user, "manageIssues")) ? (
            <details className="panel">
              <summary>{say("Withdraw this request", "سحب هذا الطلب")}</summary>
              <ActionForm action={withdrawRequestAction.bind(null, r.number)}>
                {lang === "ar" ? (
                  <label className="fld">
                    <span>السبب</span>
                    <input name="reason" minLength={5} maxLength={500} dir="auto" required />
                  </label>
                ) : (
                  <Reason />
                )}
                <Send>{say("Withdraw it", "سحب الطلب")}</Send>
              </ActionForm>
            </details>
          ) : null}
        </div>

        <aside className="aside">
          <Section title={say("The request", "الطلب")}>
            <Facts
              none={say("Not said", "غير مذكور")}
              items={[
                doc ? [say("Document", "الوثيقة"), <bdi key="w"><Link href={`/documents/${doc.code}`}>{inUse ? codeWithVersion(doc, inUse.issue_no) : doc.code}</Link></bdi>] : [say("A new SOP", "تعليمة جديدة"), <bdi key="w">{r.title}</bdi>],
                ...(r.kind === "new" && r.source === "person" ? [[say("Who will work by it", "مَن سيعمل به"), r.who.includes(EVERYONE) ? say("Everyone", "كل الموظفين") : <bdi key="q">{namesOf(r.who)}</bdi>] as [string, ReactNode]] : []),
                ...(r.kind === "cancel" ? [] : [[say("How soon", "متى"), say(SOON[r.soon], r.soon === "urgent" ? "جهة تنتظره: الهيئة، أو تفتيش" : "بالترتيب المعتاد")] as [string, ReactNode]]),
                ...(from ? [[say("It came from", "مصدره"), record ? <Link key="f" href={recordHref(record)}>{from}</Link> : <bdi key="f">{from}</bdi>] as [string, ReactNode]] : r.source === "periodic" ? [[say("It came from", "مصدره"), say("Its periodic review", "مراجعته الدورية")] as [string, ReactNode]] : []),
                ...(r.signed_on ? [[say("Form signed on", "توقيع النموذج"), can(user, "readOpenIssues") || mine || can(user, "readAllIssues") ? <a key="s" href={`/files/request/${r.number}`} target="_blank" rel="noopener">{dateIn(lang, r.signed_on)}</a> : dateIn(lang, r.signed_on)] as [string, ReactNode]] : []),
              ]}
            />
            {titles.length ? <p className="small muted">{say(`${countOf(titles.length, "job title")} will be ticked for its training when it is approved.`, "تُحدَّد الوظائف المطلوب تدريبها تلقائيًا عند الاعتماد.")}</p> : null}
          </Section>
          {r.kind === "new" && (decidesIt || (state === "agreed" && controller)) ? (
            <Section title="Near this one">
              <NearIt store={store} user={user} r={r} />
            </Section>
          ) : null}
          {!decidesIt && !(state === "agreed" && controller && wantsPaper(store, r)) && (controller || decides(user) || mine) && state !== "withdrawn" ? (
            <p className="acts">
              <PrintForm r={r} lang={lang} />
            </p>
          ) : null}
          {can(user, "readAudit") ? (
            <p className="small">
              <Link href={`/audit?ref=${encodeURIComponent(r.number)}`}>Its audit trail</Link>
            </p>
          ) : null}
        </aside>
      </div>
    </InLang>
  );
}
