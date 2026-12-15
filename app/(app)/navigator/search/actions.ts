"use server";

import { removeSearch, saveSearch } from "@/lib/doc-search";
import { act, text, type ActState } from "@/server/act";

// NV-06: a person's own saved searches.
export async function saveSearchAction(query: string, _: ActState, form: FormData): Promise<ActState> {
  return act("/navigator/search", (store, user) => {
    saveSearch(store, user, text(form, "name"), String(query));
    return "Saved. It is in your saved searches.";
  });
}

export async function removeSearchAction(id: number, _: ActState, _form: FormData): Promise<ActState> {
  return act("/navigator/search", (store, user) => {
    removeSearch(store, user, Number(id));
    return "Removed.";
  });
}
