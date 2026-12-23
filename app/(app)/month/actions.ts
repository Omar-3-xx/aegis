"use server";

import { recordEvent } from "@/lib/audit";
import { signMonth } from "@/lib/month";
import { monthSaid } from "@/lib/month-days";
import { ceoSignsIn, giveMonthByHand, isMonth, openMonth, printsMonth } from "@/lib/month-pages";
import { signed } from "@/lib/signature";
import { actorOf } from "@/lib/users";
import { act, text, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";

const paths = (month: string) => ["/month", `/month/${month}`, "/"];

export async function signMonthAction(month: string, _: ActState, form: FormData): Promise<ActState> {
  return act(paths(month), async (store, user) => {
    await signed(store, user, text(form, "password"), () => signMonth(store, user, month, { note: text(form, "note"), shown: text(form, "shown") }));
    return ceoSignsIn(store) ? `Signed. The page of ${monthSaid(month)} is before the Chief Executive Officer.` : `Signed. The Chief Executive Officer cannot sign in to AEGIS: print the page of ${monthSaid(month)}, give it to them, and write how.`;
  });
}

export async function giveMonthAction(month: string, _: ActState, form: FormData): Promise<ActState> {
  return act(paths(month), (store, user) => {
    giveMonthByHand(store, user, month, text(form, "how"));
    return "Written.";
  });
}

/** MN-04: the browser of the Chief Executive Officer says that the page is on the screen. */
export async function openMonthAction(month: string) {
  const user = await currentUser();
  if (user && isMonth(month)) openMonth(db(), user, month);
}

export async function printMonthAction(month: string) {
  const user = await currentUser();
  if (user && isMonth(month) && printsMonth(db(), user, month)) recordEvent(db(), actorOf(user), { action: "Page of the month printed", entity: "month", ref: month, summary: `${user.name} printed the page of ${monthSaid(month)}.` });
}
