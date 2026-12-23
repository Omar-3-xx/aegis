import Link from "next/link";
import { qualityLists, startsFor } from "@/lib/home";
import { alsoHere, hasAdministration, isOfQuality, wholeOf } from "@/lib/screens";
import { db, requireUser } from "@/server/context";
import { PageHead, Section } from "@/ui/ui";

export const metadata = { title: "Records" };

/** GEN-06, GEN-16: one page for what went wrong and what should change: what to start, then what people reported, the safety questions and the eight logs, with what is open in each. */
export default async function Quality() {
  const user = await requireUser();
  const store = db();
  const starts = startsFor(user).quality;
  const lists = qualityLists(store, user);
  return (
    <>
      <PageHead
        eyebrow="Records"
        title={
          <>
            What went wrong, <em>what should change.</em>
          </>
        }
      />
      {starts.length ? (
        <nav className="starts" aria-label="Start something">
          {starts.map((s) => (
            <Link key={s.href} href={s.href}>
              <b>{s.name}</b>
              <span>{s.about}</span>
            </Link>
          ))}
        </nav>
      ) : null}
      <ul className="lists">
        {lists.map((l) => (
          <li key={l.href}>
            <Link href={l.href}>
              <b>{l.name}</b>
              <span className={l.n ? "n" : "n none"}>{l.n} open</span>
            </Link>
          </li>
        ))}
      </ul>
      {wholeOf(user).length ? (
        <Section title="All of it together">
          <nav className="starts" aria-label="All of it together" style={{ marginTop: 0 }}>
            {wholeOf(user).map((d) => (
              <Link key={d.href} href={d.href}>
                <b>{d.label}</b>
                <span>{d.about}</span>
              </Link>
            ))}
          </nav>
        </Section>
      ) : null}
      {/* Whoever runs the system has these in Administration. */}
      {isOfQuality(user) && !hasAdministration(user) ? (
        <Section title="Behind the records">
          <nav className="starts" aria-label="Behind the records" style={{ marginTop: 0 }}>
            {alsoHere(user).map((d) => (
              <Link key={d.href} href={d.href}>
                <b>{d.label}</b>
                <span>{d.about}</span>
              </Link>
            ))}
          </nav>
        </Section>
      ) : null}
    </>
  );
}
