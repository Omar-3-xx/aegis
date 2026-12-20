"use server";

import { redirect } from "next/navigation";
import { closeAccessReview, confirmAccess, recordChangeDone, recordReviewPrint, startAccessReview, waitingOn } from "@/lib/access-review";
import { signed } from "@/lib/signature";
import { countOf } from "@/lib/words";
import { act, text, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";

const pages = (id?: number) => ["/people/access-review", ...(id ? [`/people/access-review/${id}`] : [])];

export async function startReviewAction(_: ActState): Promise<ActState> {
  let to = 0;
  const state = await act(pages(), (store, user) => {
    const r = startAccessReview(store, user);
    to = r.id;
    return `${r.number} started.`;
  });
  if (state?.ok && to) redirect(`/people/access-review/${to}`);
  return state;
}

export async function confirmAction(reviewId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(reviewId), async (store, user) => {
    const lines = waitingOn(store, user, reviewId);
    const answers = lines.map((l) => ({ lineId: l.id, answer: text(form, `a${l.id}`), change: text(form, `c${l.id}`) }));
    await signed(store, user, text(form, "password"), () => confirmAccess(store, user, reviewId, answers));
    return `Signed: the access of ${countOf(lines.length, "person", "people")} confirmed.`;
  });
}

export async function changeDoneAction(reviewId: number, lineId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(reviewId), (store, user) => {
    recordChangeDone(store, user, lineId, text(form, "note"));
    return "Recorded.";
  });
}

export async function closeReviewAction(reviewId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(reviewId), async (store, user) => {
    await signed(store, user, text(form, "password"), () => closeAccessReview(store, user, reviewId, text(form, "conclusion")));
    return "Signed: the access review is closed.";
  });
}

export async function recordReviewPrintAction(reviewId: number) {
  const user = await currentUser();
  if (!user) return;
  recordReviewPrint(db(), user, reviewId);
}
