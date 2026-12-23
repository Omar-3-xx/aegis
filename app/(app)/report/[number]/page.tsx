import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { dateIn, inside, timeIn } from "@/lib/arabic";
import { reportedBy } from "@/lib/home";
import { isEnded, isQuality, recordHref, seenRecord, stateName } from "@/lib/quality-record";
import { HARM_SAID, harmSaid, mayAdd, notesOf, readsContact, safetyOf, seenReport, sortsOf, standingOf, STATE_SAID, stateOf } from "@/lib/report";
import { LEVEL_SAID, WAY_SAID } from "@/lib/report-sort";
import { answerSaid, pvPeople, readsSafety, waits, whoHasIt } from "@/lib/safety";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { handedOf } from "@/lib/complaint-path";
import { ActionForm } from "@/ui/client";
import { ReportPhoto, Said } from "@/ui/report-parts";
import { handNumberAction } from "../actions";
import { Facts, InLang, PageHead, Section, Table } from "@/ui/ui";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: decodeURIComponent((await params).number) };
}

/**
 * RP-03, RP-07: one report, as it was sent: who has it now, what is asked of whoever sent it, and what became of it. Whoever
 * reported it reads the answer here; Quality sorts it from here.
 */
export default async function ReportPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ sent?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
  const p = seenReport(store, user, decodeURIComponent((await params).number));
  if (!p) notFound();
  const s = standingOf(store, p);
  const state = stateOf(s);
  const q = safetyOf(store, p);
  const mine = p.by_id === user.id;
  const thanks = mine && (await searchParams).sent === "1" && state === "waiting";
  const notes = notesOf(store, p.id);
  const sorts = sortsOf(store, p.id);
  const quality = can(user, "readEveryIssue");
  const record = s.record && seenRecord(store, user, s.record.kind, s.record.id);
  const contact = readsContact(store, user, p);
  const harmed = p.harmed !== "no";
  // Whoever has the next step, by the same list Home reads; until somebody of Quality took it, Quality as a whole.
  const next = (mine ? reportedBy(store, user).find((r) => r.number === p.number)?.who : "") || s.record?.owner || "";
  const answer = state === "answered" ? (s.with ? sortsOf(store, s.with.id).at(-1) : s.sort) : null;

  const holders: { who: ReactNode; what: string; since: string }[] = [
    ...(q && waits(q)
      ? [{ who: whoHasIt(q, pvPeople(store)).map((u) => u.name).join(say(", ", "، ")), what: say("Pharmacovigilance", "اليقظة الدوائية"), since: mine ? say("Since the moment it was sent. You may get a call.", "منذ لحظة الإرسال. وقد يتصل بك القسم.") : say("Since the moment it was sent.", "منذ لحظة الإرسال.") }]
      : []),
    ...(state === "waiting" ? [{ who: next, what: say("Quality", "الجودة"), since: say("Reads it the same working day, and names who follows it.", "تقرؤه في يوم العمل نفسه، وتحدد مَن يتابعه.") }] : []),
    ...(state === "looking" ? [{ who: next, what: "", since: say("Looks into it, and follows it to its end.", "يبحث الأمر ويتابعه حتى نهايته.") }] : []),
  ];

  /** CP-10: the number in the hands of whoever told them is the acknowledgement of a complaint. Written once, by who gave it. */
  const handed = mine ? handedOf(store, p.id) : null;
  const Handed = () => (handed ? (
    <p className="small">{say(`You gave them the number, ${timeIn(lang, handed.at)}.`, `أعطيتهم الرقم، ${timeIn(lang, handed.at)}.`)}</p>
  ) : (
    <ActionForm action={handNumberAction.bind(null, p.number)}>
      <div className="acts"><button className="btn ghost small" type="submit">{say("I gave them the number", "أعطيتهم الرقم")}</button></div>
    </ActionForm>
  ));

  return (
    <InLang lang={lang} className="col">
      {thanks ? (
        <>
          <PageHead
            eyebrow={say(`Received, ${timeIn(lang, p.sent_at)}`, `تم الاستلام، ${timeIn(lang, p.sent_at)}`)}
            title={
              <>
                {say("Thank you.", "شكرًا.")} <em>{say("It is in safe hands.", "بلاغك وصل.")}</em>
              </>
            }
          />
          <p style={{ marginTop: 18 }}>{say("Give this number to whoever told you:", "أعطِ هذا الرقم لمن أبلغك:")}</p>
          <p className="given">
            <bdi>{p.number}</bdi>
          </p>
          <Handed />
        </>
      ) : (
        <PageHead
          eyebrow={<bdi>{p.number}</bdi>}
          title={
            <>
              {mine ? say("Your report.", "بلاغك.") : say("A report.", "بلاغ.")} <em>{say(`${STATE_SAID[state].en}.`, `${STATE_SAID[state].ar}.`)}</em>
            </>
          }
        />
      )}

      {can(user, "manageIssues") && state === "waiting" ? (
        <section className="turn">
          <h2>{s.with ? `It is kept with ${s.with.number}` : sorts.length ? "It waits for you again" : "Three answers, and it has an owner"}</h2>
          <p>{s.with ? "That one is not sorted yet, and this one goes wherever it goes." : sorts.length ? "Somebody added to it since, or its record was withdrawn. Read it again, and say where it goes." : "What it is, how serious, and who follows it. AEGIS opens the record with these words already in it."}</p>
          <div className="acts">
            <Link className="btn" href={`/report/${(s.with ?? p).number}/sort`}>
              {s.with ? `Sort ${s.with.number}` : "Sort it"}
            </Link>
          </div>
        </section>
      ) : null}

      {answer ? (
        <Section title={say("The answer", "الرد")}>
          <Said by={say(`Quality, ${timeIn(lang, answer.at)}`, `الجودة، ${timeIn(lang, answer.at)}`)}>{answer.words}</Said>
        </Section>
      ) : null}

      {holders.length ? (
        <Section title={say("Who has it now", "عند مَن الآن")}>
          <ul className="lines">
            {holders.map((h, n) => (
              <li key={n}>
                {h.who ? (
                  <b>
                    <bdi>{h.who}</bdi>
                  </b>
                ) : null}
                {h.who && h.what ? say(", ", "، ") : null}
                {h.who ? h.what : <b>{h.what}</b>}
                <span className="t">{h.since}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {state === "finished" && s.record ? (
        <Section title={say("How it ended", "كيف انتهى")}>
          <p>{say(`It was looked into to its end, and closed on ${dateIn(lang, s.record.closed_on!)}. Thank you for telling us.`, `تم بحثه حتى نهايته، وانتهى في ${dateIn(lang, s.record.closed_on!)}. شكرًا لأنك أبلغتنا.`)}</p>
        </Section>
      ) : null}

      {mine && (state === "waiting" || state === "looking") ? (
        <Section title={say("What is asked of you now", "المطلوب منك الآن")}>
          {thanks ? null : <Handed />}
          <p>{p.photo_sha256 || p.product || harmed ? say("Keep the pack if you have it. Nothing else.", "احتفظ بالعبوة إن كانت معك. لا شيء آخر.") : say("Nothing. You see the answer on your Home.", "لا شيء. الرد سيظهر في صفحتك الرئيسية.")}</p>
        </Section>
      ) : null}
      {mayAdd(user, p) || thanks ? (
        <div className="acts noprint" style={{ marginTop: 16 }}>
          {thanks ? (
            <Link className="btn" href="/">
              {say("Home", "الرئيسية")}
            </Link>
          ) : null}
          {mayAdd(user, p) ? <Link href={`/report/${p.number}/add`}>{mine ? say("I forgot something", "نسيت شيئًا") : "Add to it"}</Link> : null}
        </div>
      ) : null}

      <Section title={mine ? say("What you wrote", "ما كتبته") : say("What was written", "ما كُتب")}>
        <Said by={say(`${p.by}, ${timeIn(lang, p.sent_at)}`, `${inside(p.by)}، ${timeIn(lang, p.sent_at)}`)}>{p.words}</Said>
        {p.photo_sha256 ? <ReportPhoto sha={p.photo_sha256} alt={say("The photo that was sent with it", "الصورة المرسلة مع البلاغ")} /> : null}
        {notes.map((n) => (
          <div key={n.id}>
            <Said by={say(`Added by ${n.by}, ${timeIn(lang, n.at)}`, `إضافة من ${inside(n.by)}، ${timeIn(lang, n.at)}`)}>{n.words}</Said>
            {n.harm ? <p className="late small">{say(HARM_SAID.yes.en, HARM_SAID.yes.ar)}</p> : null}
            {n.photo_sha256 ? <ReportPhoto sha={n.photo_sha256} alt={say("A photo that was added", "صورة أُضيفت")} /> : null}
          </div>
        ))}
        <div style={{ marginTop: 16 }}>
          <Facts
            none={say("Not said", "لم يُذكر")}
            items={[
              [say("Unwell or hurt", "تعب أو ضرر"), <span key="h" className={harmed ? "late" : undefined}>{say(harmSaid(p).en, harmSaid(p).ar)}</span>],
              ...(p.harm_word && (mine || quality) ? [[say("Asked about", "سُئل عن"), say(`“${p.harm_word}”. The answer stayed no.`, `«${p.harm_word}». وبقيت الإجابة لا.`)] as [string, ReactNode]] : []),
              ...(contact && p.harm !== "no" ? ([[say("Who", "مَن"), p.who], [say("A number to call", "رقم للاتصال"), p.phone ? <bdi key="c">{p.phone}</bdi> : ""]] as [string, ReactNode][]) : []),
              [say("Product", "المنتج"), p.no_product ? say("It is not about a product", "الأمر لا يخص منتجًا") : p.product ? <bdi key="p">{p.product}</bdi> : ""],
              ...(p.no_product ? [] : [[say("Batch", "رقم التشغيلة"), p.batch ? <bdi key="b">{p.batch}</bdi> : ""] as [string, ReactNode]]),
              [say("It happened", "حدث في"), [dateIn(lang, p.happened_on), p.place].filter(Boolean).join(say(", ", "، "))],
              ...(record ? [[say("Its record", "سجله"), <Link key="r" href={recordHref(record)}><bdi>{record.number}: {record.title}</bdi></Link>] as [string, ReactNode]] : []),
              ...(mine ? [] : [[say("Sent by", "أرسله"), `${p.by}, ${p.job}${p.by_active ? "" : ". No active account"}`] as [string, ReactNode]]),
            ]}
          />
        </div>
      </Section>

      {q && readsSafety(user) ? (
        <Section title="Pharmacovigilance">
          <p>
            {waits(q) && q.again_id ? "Asked again: the report tells more of harm since their answer." : q.by_hand ? "Answered outside AEGIS. The answer is on the complaint." : q.answered_at ? `${answerSaid(q)}: ${q.answerer}, ${timeIn("en", q.answered_at)}.` : q.opened_at ? `${q.opener} opened it, ${timeIn("en", q.opened_at)}. Not answered yet.` : "Asked, and not opened yet."}{" "}
            <Link href={`/safety/${q.id}`}>The question</Link>
          </p>
        </Section>
      ) : null}
      {quality && sorts.length ? (
        <Section title="How it was sorted">
          <Table
            rows={sorts}
            keyOf={(x) => x.id}
            empty=""
            columns={[
              { label: "On", width: "24%", cell: (x) => timeIn("en", x.at).replace(/ Cairo time$/, "") },
              { label: "As", width: "26%", cell: (x) => <><b>{WAY_SAID[x.way].name}</b>{x.level ? `, ${LEVEL_SAID[x.level].name.toLowerCase()}` : ""}{x.record ? <div>{x.record}{x.state && isEnded({ state: x.state }) ? `, ${stateName({ state: x.state }).toLowerCase()}` : ""}</div> : x.joined ? <div><Link href={`/report/${x.joined}`}>{x.joined}</Link></div> : null}</> },
              { label: "In these words", cell: (x) => <bdi>{x.words}</bdi> },
              { label: "By", width: "18%", cell: (x) => x.by },
            ]}
          />
        </Section>
      ) : null}
      {isQuality(user) ? (
        <p className="acts small noprint">
          <Link href="/reports">Every report</Link>
        </p>
      ) : null}
    </InLang>
  );
}
