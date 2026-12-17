import Link from "next/link";
import { canReport } from "@/lib/home";
import { howToFor } from "@/lib/how-to";
import { db, requireUser } from "@/server/context";
import { PageHead } from "@/ui/ui";

export const metadata = { title: "How to" };

/** A step with the words of the screen set apart. The names of buttons are English, so inside an Arabic step each one stays whole. */
function Step({ text }: { text: string }) {
  return (
    <li>
      {text.split(/[«»]/).map((part, i) =>
        i % 2 ? (
          <bdi key={i} className="key" lang="en" dir="ltr">
            {part}
          </bdi>
        ) : (
          part
        ),
      )}
    </li>
  );
}

/** GEN-06: short steps for the everyday tasks of this person's role, in English and in Arabic side by side. */
export default async function HowTo() {
  const user = await requireUser();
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
      <div className="howto">
        {howToFor(user, canReport(db(), user)).map((h, i) => (
          <details key={h.id} id={h.id} className="fold" open={i === 0}>
            <summary>
              {h.en}
              <span lang="ar" dir="rtl">
                {h.ar}
              </span>
            </summary>
            <div className="two">
              <ol>
                {h.steps.map((s) => (
                  <Step key={s.en} text={s.en} />
                ))}
              </ol>
              <ol lang="ar" dir="rtl">
                {h.steps.map((s) => (
                  <Step key={s.en} text={s.ar} />
                ))}
              </ol>
            </div>
            <p>
              <Link className="btn ghost small" href={h.href}>
                Go there
              </Link>
            </p>
          </details>
        ))}
      </div>
    </>
  );
}
