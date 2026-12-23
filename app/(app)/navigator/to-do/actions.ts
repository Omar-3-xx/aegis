"use server";

import { AegisError } from "@/lib/audit";
import { clearItems } from "@/lib/todo";
import { countOf } from "@/lib/words";
import { act, text, type ActState } from "@/server/act";

// NV-05: a person's own list. Work leaves it only when it is done; the domain refuses anything else.
export async function removeItemsAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/navigator/to-do", (store, user) => {
    const keys = form.getAll("item").filter((v): v is string => typeof v === "string");
    if (!keys.length) throw new AegisError("Tick the notifications or reminders to remove.");
    return `${countOf(clearItems(store, user, keys), "item")} removed from your list.`;
  });
}
