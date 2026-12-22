"use server";

import { redirect } from "next/navigation";
import { notMine } from "@/lib/not-mine";
import { act, id, text, type ActState } from "@/server/act";

// GEN-15: the domain checks that the work is still theirs, that the person named may do it, and that why is said.
export async function notMineAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/", (store, user) => {
    notMine(store, user, { item: text(form, "item"), reason: text(form, "reason"), personId: id(form, "person") || null });
    redirect("/");
  });
}
