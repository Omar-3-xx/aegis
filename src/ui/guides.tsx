import Link from "next/link";
import { sayIn, type Lang } from "@/lib/arabic";
import { pagesIn, WORDS, YOU, type Guide } from "@/lib/guides";
import { Facts, Section } from "./ui";

/** GEN-06: on Home, one line for the guide of each role this person holds: read in AEGIS, or kept as a PDF. */
export function YourGuides({ guides, lang }: { guides: Guide[]; lang: Lang }) {
  const say = sayIn(lang);
  if (!guides.length) return null;
  return (
    <section className="guides" aria-label={say("Your guide", "دليلك")}>
      <h2 className="micro">{say("Your work in AEGIS, step by step", "عملك في AEGIS خطوة بخطوة")}</h2>
      <ul>
        {guides.map((g) => {
          const name = say(g.name, g.ar);
          return (
            <li key={g.id}>
              <b>{name}</b>
              <span className="acts">
                <Link className="btn ghost small" href={`/guide/${g.id}`} aria-label={say(`Open the guide: ${name}`, `فتح الدليل: ${name}`)}>
                  {say("Open", "فتح")}
                </Link>
                <a className="btn ghost small" href={`/files/guide/${g.id}?download=1`} aria-label={say(`Download the guide as a PDF: ${name}`, `تنزيل الدليل: ${name}`)}>
                  {say("Download", "تنزيل")}
                </a>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Words of a guide: **what stands out**, and «a button» as it stands on the reader's own screen. */
function Said({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*|«[^»]+»)/).map((part, i) =>
        part.startsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : part.startsWith("«") ? <bdi key={i} className="key">{part.slice(1, -1)}</bdi> : part,
      )}
    </>
  );
}

/** The guide itself: a line of steps for each situation, from side to side on a wide screen and downwards on a phone. */
export function GuideSteps({ guide, lang }: { guide: Guide; lang: Lang }) {
  const say = sayIn(lang);
  return (
    <>
      <p className="flow-key">
        <span className="you">{say("A red box is you.", "المربع الأحمر أنت.")}</span>
        <span>{say("A grey box is somebody else.", "المربع الرمادي شخص آخر.")}</span>
      </p>
      {pagesIn(guide, lang).map((page) => (
        <Section key={page.title[0]} title={page.title.join(" ")}>
          {page.rows.map((row) => (
            <div key={row.t} className="situation">
              <h3>{row.t}</h3>
              <ol className="flow">
                {row.steps.map((step) => {
                  const [who, does] = step.split("|");
                  return (
                    <li key={step} className={who === YOU[lang] ? "you" : undefined}>
                      <b>{who}</b>
                      <span>
                        <Said text={does} />
                      </span>
                    </li>
                  );
                })}
              </ol>
              <p>
                <Said text={row.say} />
              </p>
            </div>
          ))}
        </Section>
      ))}
      <details className="fold">
        <summary>{say("Words you will meet", "كلمات ستقابلها")}</summary>
        <Facts items={WORDS.map(([word, means, ar, inArabic]): [string, string] => [say(word, ar), say(means, inArabic)])} />
      </details>
    </>
  );
}
