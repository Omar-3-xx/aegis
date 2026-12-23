"use server";

import { sayOfGap } from "@/lib/gaps";
import { act, text, type ActState } from "@/server/act";

/** GP-03: a line is said to be intended, with a reason, or is looked for again. */
export async function gapAction(gapId: number, intended: boolean, _: ActState, form: FormData): Promise<ActState> {
  return act(["/gaps", "/"], (store, user) => {
    sayOfGap(store, user, gapId, intended, text(form, "reason"));
    return intended ? "Written. It will not come back." : "Written. It is in the list again.";
  });
}
