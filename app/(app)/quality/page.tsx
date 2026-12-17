import Link from "next/link";
import { startsFor } from "@/lib/home";
import { listIssues } from "@/lib/issue-manager";
import { listRecords } from "@/lib/quality-record";
import { cairoDay } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { AUDITS, CAPA, CHANGES, COMPLAINTS, DEVIATIONS, ISSUES, NONCONFORMANCE, RECALLS, RELEASES } from "@/server/modules";
import { PageHead } from "@/ui/ui";

export const metadata = { title: "Quality" };

/** GEN-06: one page for what went wrong and what should change: what to start, then the eight lists with what is open in each. */
export default async function Quality() {
  const user = await requireUser();
  const store = db();
  const starts = startsFor(store, user).quality;
  const lists = [
    { href: ISSUES, name: "Problems reported", n: listIssues(store, user, { view: "open" }, cairoDay()).length },
    { href: COMPLAINTS, name: "Complaints", n: listRecords(store, user, "complaint").length },
    { href: DEVIATIONS, name: "Deviations", n: listRecords(store, user, "deviation").length },
    { href: CAPA, name: "CAPA", n: listRecords(store, user, "capa").length },
    { href: CHANGES, name: "Changes", n: listRecords(store, user, "change").length },
    { href: RECALLS, name: "Recalls", n: listRecords(store, user, "recall").length },
    { href: AUDITS, name: "Audits", n: listRecords(store, user, "audit").length },
    { href: RELEASES, name: "Batch releases", n: listRecords(store, user, "release").length },
    { href: NONCONFORMANCE, name: "Non-conformance", n: listRecords(store, user, "nonconformance").length },
  ];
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
