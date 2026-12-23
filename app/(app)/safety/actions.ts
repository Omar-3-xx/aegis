"use server";

import { revalidatePath } from "next/cache";
import { answerSafety, callPv, openSafety, saveCaseNumber, tellCeo } from "@/lib/safety-work";
import { signed } from "@/lib/signature";
import { act, text, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";

/** The question to Pharmacovigilance (RP-05, RP-06). Each step calls one rule, which checks the person and how the question stands again. */
const HERE = ["/safety", "/safety/[id]"];

/** The browser says that the page is before them. Whoever only reads it writes nothing. */
export async function openSafetyAction(id: number): Promise<void> {
  const user = await currentUser();
  if (user && openSafety(db(), user, id)) revalidatePath("/", "layout");
}

export async function answerSafetyAction(id: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    const answer = text(form, "answer");
    // A box that belongs to the other answer stays in the form when it is hidden. What stands in it was never said.
    const reason = text(form, "changed") || (answer === "no" ? text(form, "whyNot") : "");
    await signed(store, user, text(form, "password"), () => answerSafety(store, user, id, { answer, serious: text(form, "serious"), reason, caseNo: text(form, "caseNo"), seen: Number(text(form, "seen")) || 0 }));
    return "Your answer is signed. Quality reads it now.";
  });
}

export async function caseNumberAction(id: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveCaseNumber(store, user, id, text(form, "caseNo"));
    return "Its number is saved.";
  });
}

export async function callPvAction(id: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    callPv(store, user, id, text(form, "who"));
    return "Written, with the time. The question stays with Pharmacovigilance until they answer.";
  });
}

export async function tellCeoAction(id: number): Promise<ActState> {
  return act(HERE, (store, user) => {
    tellCeo(store, user, id);
    return "Written, with the time.";
  });
}
