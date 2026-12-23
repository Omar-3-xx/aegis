import { notFound } from "next/navigation";
import { isCeo } from "@/lib/heads";
import { monthOf, monthSaid } from "@/lib/month-days";
import { figuresOf } from "@/lib/month-figures";
import { isMonth, pageOf, readsMonth } from "@/lib/month-pages";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { MonthPaper } from "@/ui/month-page";

export async function generateMetadata({ params }: { params: Promise<{ month: string }> }) {
  const { month } = await params;
  return { title: isMonth(month) ? monthSaid(month) : "The month" };
}

/** MN-01, MN-05: the page of one month. The Chief Executive Officer reads what was signed, or went to them unsigned, and nothing before that. */
export default async function OneMonth({ params, searchParams }: { params: Promise<{ month: string }>; searchParams: Promise<{ list?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { month } = await params;
  const page = isMonth(month) ? pageOf(store, month) : null;
  const running = month === monthOf(cairoDay());
  if (!(readsMonth(user) ? page || running : isCeo(user) && page?.figures)) notFound();
  return <MonthPaper store={store} user={user} page={page} f={page?.figures ?? figuresOf(store, month)} list={(await searchParams).list} />;
}
