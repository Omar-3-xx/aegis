import Link from "next/link";
import { qualityLists, startsFor } from "@/lib/home";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { PageHead } from "@/ui/ui";

export const metadata = { title: "Quality" };

/** GEN-06: one page for what went wrong and what should change: what to start, then the eight logs with what is open in each. */
export default async function Quality() {
  const user = await requireUser();
  const store = db();
  const starts = startsFor(store, user).quality;
  const lists = qualityLists(store, user);
  return (
    <>
      <PageHead
        eyebrow="Quality"
        title={
          <>
            What went wrong, <em>what should change.</em>
          </>
        }
        lead="An adverse event is not reported here. Tell Pharmacovigilance the same working day."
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
      {can(user, "readEveryIssue") ? (
        <p className="small">
          <Link href="/navigator/reports">Reports and figures</Link>
        </p>
      ) : null}
    </>
  );
}
