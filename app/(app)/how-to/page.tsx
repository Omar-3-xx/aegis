import Link from "next/link";
import type { ReactNode } from "react";
import { helpFor } from "@/lib/help";
import { canReport, homeFor } from "@/lib/home";
import { howToFor } from "@/lib/how-to";
import { db, requireUser } from "@/server/context";
import { Facts, PageHead } from "@/ui/ui";

export const metadata = { title: "How to" };

/** Text with the words of the screen set apart. The names of buttons are English, so inside an Arabic step each one stays whole. */
function Words({ text }: { text: string }) {
  return (
    <>
      {text.split(/[«»]/).map((part, i) =>
        i % 2 ? (
          <bdi key={i} className="key" lang="en" dir="ltr">
            {part}
          </bdi>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** «Go there»: to the item of this task that waits for this person, named, or else to the place where such items are. */
function GoThere({ href, item }: { href: string; item?: { href: string; title: string } }) {
  return (
    <p>
      <Link className="btn ghost small" href={item?.href ?? href}>
        Go there
      </Link>
      {item ? <span className="small"> {item.title}</span> : null}
    </p>
  );
}

/** A link of the contents: it opens its fold, which the page draws open, and goes to it. */
const opening = (id: string) => `/how-to?open=${id}#${id}`;

/**
 * GEN-06: the one help of AEGIS. Short steps for the everyday tasks of this person's role, in English and in Arabic side
 * by side, then how each part of AEGIS works, with a contents list over both (the ease-of-use audit of 19 December 2026).
 */
export default async function HowTo({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  const user = await requireUser();
  const { open } = await searchParams;
  const store = db();
  const tasks = howToFor(user, canReport(store, user));
  // The soonest item of each task that waits for this person now: its «Go there» opens it.
  const now = homeFor(store, user).now;
  const itemOf = (kind?: string) => (kind ? now.find((i) => i.key.startsWith(`${kind}:`)) : undefined);
  const parts = helpFor(user);
  // The fold asked for, if this person has it; otherwise the first task.
  const first = [...tasks, ...parts].some((x) => x.id === open) ? open : tasks[0]?.id;
  return (
    <>
      <PageHead
        eyebrow="How to"
        title={
          <>
            Short steps, <em>one task at a time.</em>
          </>
        }
      />
      <nav className="help-contents" aria-label="Contents">
        <div>
          <h2 className="micro">Step by step</h2>
          <ol>
            {tasks.map((h) => (
              <li key={h.id}>
                <a href={opening(h.id)}>{h.en}</a>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h2 className="micro">How each part works</h2>
          <ol>
            {parts.map((p) => (
              <li key={p.id}>
                <a href={opening(p.id)}>{p.title}</a>
              </li>
            ))}
          </ol>
        </div>
      </nav>
      <h2 className="help-head">Step by step</h2>
      <div className="howto">
        {tasks.map((h) => (
          <details key={h.id} id={h.id} className="fold" open={h.id === first}>
            <summary>
              {h.en}
              <span lang="ar" dir="rtl">
                {h.ar}
              </span>
            </summary>
            <div className="two">
              <ol>
                {h.steps.map((s) => (
                  <li key={s.en}>
                    <Words text={s.en} />
                  </li>
                ))}
              </ol>
              <ol lang="ar" dir="rtl">
                {h.steps.map((s) => (
                  <li key={s.en}>
                    <Words text={s.ar} />
                  </li>
                ))}
              </ol>
            </div>
            <GoThere href={h.href} item={itemOf(h.waiting)} />
          </details>
        ))}
      </div>
      <h2 className="help-head">How each part works</h2>
      <div className="howto">
        {parts.map((p) => (
          <details key={p.id} id={p.id} className="fold" open={p.id === first}>
            <summary>{p.title}</summary>
            <Facts items={p.lines.map((l): [string, ReactNode] => [l.term, <Words key={l.term} text={l.text} />])} />
          </details>
        ))}
      </div>
    </>
  );
}
