import Link from "next/link";
import type { ReactNode } from "react";
import type { Lang } from "@/lib/arabic";
import { helpFor } from "@/lib/help";
import { canReport, homeFor } from "@/lib/home";
import { howToFor } from "@/lib/how-to";
import { isManagerOfAnyone } from "@/lib/training";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { Facts, InLang, PageHead } from "@/ui/ui";

export const metadata = { title: "How to" };

/**
 * Text with the words of the screen set apart. A button that is English on this person's screen stays whole inside an Arabic
 * step; «Read and sign|قراءة وتوقيع» is shown as it stands on the reader's own pages.
 */
function Words({ text, lang = "en" }: { text: string; lang?: Lang }) {
  return (
    <>
      {text.split(/[«»]/).map((part, i) => {
        if (i % 2 === 0) return part;
        const [en, ar] = part.split("|");
        return lang === "ar" && ar ? (
          <bdi key={i} className="key">
            {ar}
          </bdi>
        ) : (
          <bdi key={i} className="key" lang="en" dir="ltr">
            {en}
          </bdi>
        );
      })}
    </>
  );
}

/** «Go there»: to the item of this task that waits for this person, named, or else to the place where such items are. */
function GoThere({ href, item, label }: { href: string; item?: { href: string; title: string }; label: string }) {
  return (
    <p>
      <Link className="btn ghost small" href={item?.href ?? href}>
        {label}
      </Link>
      {item ? <span className="small"> <bdi>{item.title}</bdi></span> : null}
    </p>
  );
}

/** A link of the contents: it opens its fold, which the page draws open, and goes to it. */
const opening = (id: string) => `/how-to?open=${id}#${id}`;

/**
 * GEN-06: the one help of AEGIS. Short steps for the everyday tasks of this person's role, in English and in Arabic side
 * by side, or in Arabic alone for whoever reads AEGIS in Arabic (GEN-16), then how each part of AEGIS works, with a contents list over both (the ease-of-use audit of 19 December 2026).
 */
export default async function HowTo({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  const user = await requireUser();
  const { open } = await searchParams;
  const store = db();
  const { lang, say } = await speakTo(user);
  const arabic = lang === "ar";
  const tasks = howToFor(user, canReport(store, user), isManagerOfAnyone(store, user) || can(user, "manageTraining"));
  // The soonest item of each task that waits for this person now: its «Go there» opens it.
  const now = homeFor(store, user).now;
  const itemOf = (kind?: string) => (kind ? now.find((i) => i.key.startsWith(`${kind}:`)) : undefined);
  const parts = helpFor(user);
  // The fold asked for, if this person has it; otherwise the first task.
  const first = [...tasks, ...parts].some((x) => x.id === open) ? open : tasks[0]?.id;
  return (
    <InLang lang={lang}>
      <PageHead
        eyebrow={say("How to", "كيف أعمل…؟")}
        title={
          <>
            {say("Short steps,", "خطوات قصيرة،")} <em>{say("one task at a time.", "عمل واحد في كل مرة.")}</em>
          </>
        }
      />
      <nav className="help-contents" aria-label={say("Contents", "المحتويات")}>
        <div>
          <h2 className="micro">{say("Step by step", "خطوة بخطوة")}</h2>
          <ol>
            {tasks.map((h) => (
              <li key={h.id}>
                <a href={opening(h.id)}>{say(h.en, h.ar)}</a>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h2 className="micro">{say("How each part works", "كيف يعمل كل جزء (بالإنجليزية)")}</h2>
          <ol lang="en">
            {parts.map((p) => (
              <li key={p.id}>
                <a href={opening(p.id)}>
                  <bdi>{p.title}</bdi>
                </a>
              </li>
            ))}
          </ol>
        </div>
      </nav>
      <h2 className="help-head">{say("Step by step", "خطوة بخطوة")}</h2>
      <div className="howto">
        {tasks.map((h) => (
          <details key={h.id} id={h.id} className="fold" open={h.id === first}>
            <summary>
              {say(h.en, h.ar)}
              {arabic ? null : (
                <span lang="ar" dir="rtl">
                  {h.ar}
                </span>
              )}
            </summary>
            <div className={arabic ? undefined : "two"}>
              {arabic ? null : (
                <ol>
                  {h.steps.map((s) => (
                    <li key={s.en}>
                      <Words text={s.en} />
                    </li>
                  ))}
                </ol>
              )}
              <ol lang="ar" dir="rtl">
                {h.steps.map((s) => (
                  <li key={s.en}>
                    <Words text={s.ar} lang={lang} />
                  </li>
                ))}
              </ol>
            </div>
            <GoThere href={h.href} item={itemOf(h.waiting)} label={say("Go there", "اذهب إليه")} />
          </details>
        ))}
      </div>
      <h2 className="help-head">{say("How each part works", "كيف يعمل كل جزء (بالإنجليزية)")}</h2>
      <div className="howto" lang="en" dir="ltr">
        {parts.map((p) => (
          <details key={p.id} id={p.id} className="fold" open={p.id === first}>
            <summary>{p.title}</summary>
            <Facts items={p.lines.map((l): [string, ReactNode] => [l.term, <Words key={l.term} text={l.text} />])} />
          </details>
        ))}
      </div>
    </InLang>
  );
}
