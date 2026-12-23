import Link from "next/link";
import { redirect } from "next/navigation";
import { isCeo } from "@/lib/heads";
import { monthOf, monthSaid } from "@/lib/month-days";
import { figuresOf } from "@/lib/month-figures";
import { pages, pagesForCeo, readsMonth } from "@/lib/month-pages";
import { cairoDay, showDate } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { MonthPaper } from "@/ui/month-page";
import { Section, Tag } from "@/ui/ui";

export const metadata = { title: "The month" };

/** MN-01: the month that is running, counted this moment, and the page of every month before it. */
export default async function Month({ searchParams }: { searchParams: Promise<{ list?: string }> }) {
  const user = await requireUser();
  const store = db();
  if (!readsMonth(user)) redirect(isCeo(user) && pagesForCeo(store).length ? `/month/${pagesForCeo(store)[0].month}` : "/");
  const made = pages(store), wait = made.filter((p) => !p.signed_at);
  const { list } = await searchParams;
  return (
    <>
      {wait.map((p) => (
        <p key={p.month} className="note">
          <b>{monthSaid(p.month)} waits for its signature.</b> <Link href={`/month/${p.month}`}>Open its page</Link>
        </p>
      ))}
      <MonthPaper store={store} user={user} page={null} f={figuresOf(store, monthOf(cairoDay()))} list={list} />
      <Section title="The months before" count={made.length}>
        {made.length ? (
          <ul className="lines">
            {made.map((p) => (
              <li key={p.month}>
                <Link href={`/month/${p.month}`}>{monthSaid(p.month)}</Link> <Tag kind={p.signed_at ? "done" : p.passed_at ? "overdue" : "open"}>{p.signed_at ? "Signed" : p.passed_at ? "Not reviewed yet" : "To sign"}</Tag>
                <span className="t">{p.signed_at ? `${p.signer}, ${showDate(cairoDay(p.signed_at))}` : `By ${showDate(p.due_on)}`}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">The first page is made on the first working day after this month.</p>
        )}
      </Section>
    </>
  );
}
