"use server";

import { redirect } from "next/navigation";
import { answerFeedback, giveFeedback } from "@/lib/feedback";
import { addQuickLink, clearRecent, removeQuickLink, setFavourite } from "@/lib/navigator";
import { act, id, text, type ActState } from "@/server/act";

const HERE = "/navigator";

// NV-04: a person's own shortcuts.
export async function favouriteAction(code: string, on: boolean): Promise<ActState> {
  return act(HERE, (store, user) => {
    setFavourite(store, user, String(code), on === true);
    return on ? `${code} is in your favourites.` : `${code} was taken out of your favourites.`;
  });
}

export async function quickLinkAction(key: string, on: boolean): Promise<ActState> {
  return act(HERE, (store, user) => {
    if (on !== true) {
      removeQuickLink(store, user, String(key));
      return "The quick link was removed.";
    }
    return `${addQuickLink(store, user, String(key))} is in your quick links.`;
  });
}

export async function clearRecentAction(): Promise<ActState> {
  return act(HERE, (store, user) => {
    clearRecent(store, user);
    return "The list is empty. Every opening stays in the audit trail.";
  });
}

// NV-09: feedback and its answer.
export async function feedbackAction(code: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const given = giveFeedback(store, user, code, text(form, "message"));
    redirect(`/navigator/feedback?id=${given}`);
  });
}

export async function answerAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    answerFeedback(store, user, id(form, "feedback"), text(form, "answer"));
    return "Answered. The person sees your answer in their To Do list.";
  });
}
