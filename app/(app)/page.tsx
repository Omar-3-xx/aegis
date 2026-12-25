import Link from "next/link";
import { dateIn, inside, VERBS_AR, weekdayIn, type Lang, type Say } from "@/lib/arabic";
import { currentBroadcasts } from "@/lib/broadcasts";
import { dueForReview, getDocument, isReviewerOf, openIssue } from "@/lib/documents";
import { dueWords, greetedAs, homeFor, howMany, onTheRoad, reportedBy, STATIONS, type Reported, type Task } from "@/lib/home";
import { guidesFor } from "@/lib/guides";
import { isCeo } from "@/lib/heads";
import { canRaise } from "@/lib/issue-workflow";
import { pagesForCeo } from "@/lib/month-pages";
import { isQuality } from "@/lib/quality-record";
import { readingOf, readsOnly, safetyDoor } from "@/lib/screens";
import { cairoDay, cairoHour, showDate } from "@/lib/time";
import { mayAsk } from "@/lib/sop-requests";
import type { TodoItem } from "@/lib/todo";
import { isManagerOfAnyone, overdue } from "@/lib/training";
import { CERT_WARN_DAYS, expiringCertificates } from "@/lib/training-attempts";
import { subjectName } from "@/lib/training-tests";
import { can, type User } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ActionForm } from "@/ui/client";
import { YourGuides } from "@/ui/guides";
import { InspectionPage } from "@/ui/inspection-page";
import { MonthPaper } from "@/ui/month-page";
import { titleOf, told } from "@/ui/told";
import { InLang, Section, Table, Tag } from "@/ui/ui";
import { removeItemsAction } from "./navigator/to-do/actions";

export const metadata = { title: "Home" };

/** More than this is folded: the first ones are harm, then the late and the soonest. */
const SHOWN = 8;
/** The side column says as much as fits beside the work; the rest is one press away. */
const ASIDE = 6;

/**
 * GEN-06, GEN-14: Home is the person's work and nothing else: the first thing to do in a frame, then one line for each of
 * the others, the door every problem comes through, and what became of what they reported. What others have stands beside.
 */
export default async function Home({ searchParams }: { searchParams: Promise<{ reviewed?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
  const today = cairoDay();
  const hour = cairoHour();
  const hello = hour >= 5 && hour < 12 ? say("Good morning", "صباح الخير") : hour >= 12 && hour < 17 ? say("Good afternoon", "مساء الخير") : say("Good evening", "مساء الخير");
  const head = (second: string) => (
    <header className="ph">
      <p className="eyebrow">{weekdayIn(lang, today)}</p>
      <h1>
        {hello}
        {say(", ", "، ")}
        <bdi>{greetedAs(user.name)}</bdi>. <em>{second}</em>
      </h1>
    </header>
  );
  const messages = currentBroadcasts(store, today);
  const cast = messages.length ? (
    <div className="note" role="note" aria-label={say("Message to everyone", "رسالة للجميع")}>
      {messages.map((b) => (
        <p key={b.id} dir="auto">
          {b.message}
        </p>
      ))}
    </div>
  ) : null;

  // DC-33: a reviewer whose answer sent a first issue back to its author comes here, for its own page is closed to them.
  const back = getDocument(store, (await searchParams).reviewed ?? "");
  const backIssue = back ? openIssue(store, back.id) : null;
  const reviewed = backIssue?.status === "draft" && isReviewerOf(store, user.id, backIssue.id) ? back : null;
  const { now, waiting, news, later } = homeFor(store, user, today);
  const road = onTheRoad(store, user, today);
  const mine = reportedBy(store, user, today, [...now, ...waiting]);
  const [first, ...others] = now;
  const words = { lang, say, today };
  // CM-02: the Inspector reads, so their Home is where to look, under whatever still waits for them (their own training).
  const reads = readsOnly(user);
  const safety = safetyDoor(user);
  // MN-05: the page of the month is the Home of the Chief Executive Officer: the last one that was signed, or went to them unsigned.
  const ceo = isCeo(user) && !isQuality(user);
  const month = ceo ? pagesForCeo(store)[0] : null;
  const greeting = head(reads && !now.length ? "What would you like to read?" : howMany(lang, now.length));
  const guides = <YourGuides guides={guidesFor(user, isManagerOfAnyone(store, user))} lang={lang} />;

  return (
    <InLang lang={lang} className="home">
      {ceo ? (
        <>
          {greeting}
          {cast}
          {guides}
          {month ? (
            <MonthPaper store={store} user={user} page={month} f={month.figures!} onHome />
          ) : (
            <p className="note">{say("The page of each month reaches you here once the Quality Approver has read and signed it.", "تصلك هنا صفحة كل شهر بعد أن يقرأها مسؤول اعتماد الجودة ويوقّعها.")}</p>
          )}
        </>
      ) : null}
      <div className={waiting.length || road.length ? "split" : "col"}>
        <div>
          {ceo ? null : greeting}
          {reviewed ? (
            <p className="note" role="status">
              {say("Your review of ", "تم تسجيل مراجعتك للوثيقة ")}
              <bdi>
                {reviewed.code} {reviewed.title}
              </bdi>
              {say(" is recorded. Everyone has answered, and it went back to its author with the comments.", ". اكتملت ردود المراجعين، وعادت الوثيقة إلى كاتبها بالملاحظات.")}
            </p>
          ) : null}
          {ceo ? null : cast}
          {ceo ? null : guides}
          {first ? <First task={first} {...words} /> : null}
          {others.length ? <Work rows={others.slice(0, SHOWN - 1)} {...words} /> : null}
          {now.length > SHOWN ? (
            <details className="fold">
              <summary>{say(`${countOf(now.length - SHOWN, "more thing")} to do`, `باقي القائمة (${now.length - SHOWN})`)}</summary>
              <Work rows={others.slice(SHOWN - 1)} {...words} />
            </details>
          ) : null}

          {reads ? (
            <Section title="Show me that it was done">
              <InspectionPage store={store} user={user} asked={{}} onHome />
            </Section>
          ) : null}
          {reads ? (
            <nav className="starts" aria-label="What to read">
              {readingOf(user).map((d) => (
                <Link key={d.href} href={d.href}>
                  <b>{d.label}</b>
                  <span>{d.about}</span>
                </Link>
              ))}
            </nav>
          ) : null}
          {canRaise(user) ? (
            <section className="door">
              <div>
                <h2>{say("Something is not right?", "حدث شيء غير مضبوط؟")}</h2>
                <p>{say("A damaged pack, a complaint, a mistake at work. Say what happened. Quality does the rest.", "عبوة تالفة، أو شكوى، أو خطأ في العمل. اكتب ما حدث، والجودة تتولى الباقي.")}</p>
              </div>
              <Link className="btn ghost" href="/report">
                {say("Report it", "إبلاغ")}
              </Link>
            </section>
          ) : null}
          {mine.length ? (
            <Section title={say("What you reported", "ما أبلغت عنه")}>
              <ul className="lines">
                {mine.map((r) => (
                  <li key={r.key}>
                    <Link href={r.href}>
                      <bdi>{r.title}</bdi>
                    </Link>
                    <span className="t">
                      <bdi>{r.number}</bdi> · {r.open ? withWhom(r, user, say) : say(`${r.state} ${showDate(r.ended)}`, `${r.state === "Answered" ? "تم الرد في" : "انتهى في"} ${dateIn(lang, r.ended!)}`)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="small">
                <Link href="/quality">{say("Every record you are part of", "كل السجلات التي تشارك فيها")}</Link>
              </p>
            </Section>
          ) : null}
        </div>
        {waiting.length || road.length ? (
          <aside className="aside">
            {waiting.length ? (
              <Section title={say("With others", "عند غيرك")}>
                <Others rows={waiting.slice(0, ASIDE)} {...words} />
                {waiting.length > ASIDE ? (
                  <details className="fold">
                    <summary>{say(`${waiting.length - ASIDE} more`, `الباقي (${waiting.length - ASIDE})`)}</summary>
                    <Others rows={waiting.slice(ASIDE)} {...words} />
                  </details>
                ) : null}
              </Section>
            ) : null}
            {road.length ? (
              <Section title="SOPs on the road">
                <ul className="lines">
                  {road.slice(0, ASIDE).map((r) => (
                    <li key={r.code}>
                      <Link href={`/documents/${r.code}`}>{r.title}</Link>
                      <span className="t">
                        {r.code} · {r.says}
                        {r.who ? `, ${r.who}` : ""} {r.late ? <span className="late">Late</span> : null}
                      </span>
                      <span className="mini" role="img" aria-label={`${STATIONS[r.at]}: station ${r.at + 1} of ${STATIONS.length}`}>
                        {STATIONS.map((s, n) => (
                          <i key={s} className={n < r.at ? "ok" : n === r.at ? "now" : undefined} />
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="small">
                  <Link href="/navigator/reports/in-progress">{road.length > ASIDE ? `All ${road.length} of them` : "Their dates"}</Link>
                </p>
              </Section>
            ) : null}
          </aside>
        ) : null}
      </div>

      <div className="folds">
        {news.length ? (
          <details className="fold">
            <summary>
              {say("News", "جديد")} ({news.length})
            </summary>
            <Others rows={news} {...words} />
            <ActionForm action={removeItemsAction}>
              {news.map((n) => (
                <input key={n.key} type="hidden" name="item" value={n.key} />
              ))}
              <button className="btn ghost small" type="submit">
                {say("I have read these", "قرأتها")}
              </button>
            </ActionForm>
          </details>
        ) : null}
        <TeamFolds user={user} lang={lang} say={say} today={today} />
        {later.length ? (
          <details className="fold">
            <summary>
              {say("Your reminders", "تذكيراتك")} ({later.length})
            </summary>
            <Others rows={later} {...words} />
          </details>
        ) : null}
      </div>
      <p className="acts small">
        <Link href="/navigator/to-do">{say("The whole list, by date", "القائمة كاملة بالتواريخ")}</Link>
        {mayAsk(store, user, "new") ? <Link href="/documents/ask">{say("Ask for an SOP", "طلب SOP")}</Link> : null}
        {safety ? <Link href={safety.href}>{safety.label}</Link> : null}
      </p>
    </InLang>
  );
}

type In = { lang: Lang; say: Say; today: string };

/** RP-07: who has the next step of what was reported. Until somebody of Quality takes it, Quality as a whole has it. */
const withWhom = (r: Reported, user: User, say: Say) => (!r.who ? say("With Quality", "عند الجودة") : r.who === user.name ? say("With you", "عندك") : say(`With ${r.who}`, `عند ${inside(r.who)}`));

const verb = (lang: Lang, v: string) => (lang === "ar" ? (VERBS_AR[v] ?? VERBS_AR.Open) : v);

function When({ item, lang, today }: { item: TodoItem } & In) {
  const due = dueWords(lang, item, today);
  return due ? due.late ? <span className="late">{due.says}</span> : <span>{due.says}</span> : null;
}

/** Harm to a patient, and a real recall, are named for what they are. */
const alarm = (item: TodoItem, say: Say): string | null => (item.first === 0 ? say("A patient may be hurt", "قد يكون هناك ضرر على مريض") : item.first === 1 ? say("A recall is running", "استرجاع جارٍ من السوق") : null);

function Do({ task, lang, say, ghost }: { task: Task; ghost?: boolean } & In) {
  if (task.href) {
    const word = verb(lang, task.verb);
    return (
      <Link className={ghost ? "btn ghost" : "btn"} href={task.href} aria-label={`${word}: ${task.title}`}>
        {word}
      </Link>
    );
  }
  return (
    <ActionForm action={removeItemsAction} className="one">
      <input type="hidden" name="item" value={task.key} />
      <button className="btn ghost" type="submit">
        {say("Done", "تم")}
      </button>
    </ActionForm>
  );
}

/** GEN-15: said of work that someone else could have, never of what only this person can do. */
const NotMine = ({ task, say }: { task: Task; say: Say }) => (task.passable ? <Link href={`/not-mine?item=${encodeURIComponent(task.key)}`}>{say("Not mine", "ليس من عملي")}</Link> : null);

function First({ task, ...words }: { task: Task } & In) {
  const { lang, say } = words;
  const hot = alarm(task, say);
  return (
    <section className={hot ? "first hot" : "first"} aria-label={say("The first thing", "أول شيء")}>
      <p className="eyebrow">{hot ?? say("The first thing", "أول شيء")}</p>
      <h2>
        <bdi>{task.title}</bdi>
      </h2>
      {task.detail ? <p className="why">{told(lang, task.detail)}</p> : null}
      {task.note ? <p className="why">{told(lang, task.note)}</p> : null}
      <p className="when">
        <When item={task} {...words} />
      </p>
      <div className="acts">
        <Do task={task} {...words} />
        <NotMine task={task} say={say} />
      </div>
    </section>
  );
}

/** One line for each of the others: what it is, what is asked, by when, and one button that goes straight to it. */
function Work({ rows, ...words }: { rows: Task[] } & In) {
  const { lang, say } = words;
  return (
    <ul className="work">
      {rows.map((t) => {
        const hot = alarm(t, say);
        return (
          <li key={t.key}>
            <div>
              <b>
                <bdi>{t.title}</bdi>
              </b>
              {t.detail ? <div className="w">{told(lang, t.detail)}</div> : null}
              {t.note ? <div className="w">{told(lang, t.note)}</div> : null}
              <div className="d acts">
                {hot ? <span className="late">{hot}</span> : null}
                <When item={t} {...words} />
                <NotMine task={t} say={say} />
              </div>
            </div>
            <Do task={t} ghost {...words} />
          </li>
        );
      })}
    </ul>
  );
}

/** What others have, what AEGIS tells, and the reminders of a later day: a line to read, not to do. */
function Others({ rows, ...words }: { rows: TodoItem[] } & In) {
  return (
    <ul className="lines">
      {rows.map((t) => (
        <li key={t.key}>
          {t.href && t.href !== "/" ? (
            <Link href={t.href}>{titleOf(words.lang, t)}</Link>
          ) : (
            <b>{titleOf(words.lang, t)}</b>
          )}
          <span className="t">
            {t.detail ? told(words.lang, t.detail) : null}
            {t.detail && dueWords(words.lang, t, words.today) ? " · " : null}
            <When item={t} {...words} />
          </span>
          {t.note ? <span className="t">{told(words.lang, t.note)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** What a manager, Quality or Document Control follows for others: folded, for none of it is their own to do. */
function TeamFolds({ user, lang, say, today }: { user: User; lang: Lang; say: Say; today: string }) {
  const store = db();
  const everyone = can(user, "seeOverdue");
  const late = everyone ? overdue(store, today) : isManagerOfAnyone(store, user) ? overdue(store, today, user.hr_id) : [];
  // TR-22: the certificates of the others this person may see that have expired or expire soon; their own are in the news.
  const expiring = expiringCertificates(store, user, today).filter((c) => c.user_id !== user.id);
  // A Quality Approver has these in the list above already.
  const periodic = can(user, "manageDocuments") && !can(user, "approveQuality") ? dueForReview(store, today) : [];
  return (
    <>
      {late.length ? (
        <details className="fold">
          <summary>
            {everyone ? "Late training, everyone" : say("Late training in your team", "تدريب متأخر في فريقك")} ({late.length})
          </summary>
          <Table
            rows={late}
            keyOf={(r) => r.id}
            empty=""
            columns={[
              { label: say("Person", "الاسم"), width: "30%", cell: (r) => <bdi>{r.name}</bdi> },
              { label: say("Training", "التدريب"), cell: (r) => <bdi>{r.title}</bdi> },
              { label: say("Was due", "كان موعده"), width: "9rem", cell: (r) => dateIn(lang, r.due_on) },
            ]}
          />
        </details>
      ) : null}
      {expiring.length ? (
        <details className="fold">
          <summary>
            {everyone ? "Certificates that expire, everyone" : say("Certificates that expire in your team", "شهادات تنتهي في فريقك")} ({expiring.length})
          </summary>
          <p className="small">{say(`Expired, or expiring within ${CERT_WARN_DAYS} days. Passing the yearly refresher gives a new certificate.`, `انتهت، أو تنتهي خلال ${CERT_WARN_DAYS} يومًا. اجتياز التدريب السنوي يعطي شهادة جديدة.`)}</p>
          <Table
            rows={expiring}
            keyOf={(c) => c.id}
            empty=""
            columns={[
              { label: say("Person", "الاسم"), width: "30%", cell: (c) => <bdi>{c.name}</bdi> },
              { label: say("Training", "التدريب"), cell: (c) => (<Link href={`/training/certificate/${c.number}`}><bdi>{subjectName(c)}: {c.title}</bdi></Link>) },
              { label: say("Valid until", "صالحة حتى"), width: "11rem", cell: (c) => (c.expired ? <Tag kind="overdue">{`${say("Expired", "انتهت")} ${dateIn(lang, c.valid_until!)}`}</Tag> : dateIn(lang, c.valid_until!)) },
            ]}
          />
        </details>
      ) : null}
      {periodic.length ? (
        <details className="fold">
          <summary>Documents to review again within 60 days ({periodic.length})</summary>
          <Table
            rows={periodic}
            keyOf={(r) => r.issue_id}
            empty=""
            columns={[
              { label: "Code", width: "11rem", cell: (r) => <Link className="id" href={`/documents/${r.code}`}>{r.code}</Link> },
              { label: "Title", cell: (r) => r.title },
              { label: "Review by", width: "9rem", cell: (r) => (r.next_review_date < today ? <Tag kind="overdue">{showDate(r.next_review_date)}</Tag> : showDate(r.next_review_date)) },
            ]}
          />
        </details>
      ) : null}
    </>
  );
}
