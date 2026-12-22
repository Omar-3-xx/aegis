"use server";

import { readFileSync } from "node:fs";
import { recordEvent } from "@/lib/audit";
import { chooseWho } from "@/lib/messages";
import { decideHeldRead, syncNow } from "@/lib/staff-link";
import { actorOf, assertCan } from "@/lib/users";
import { countOf } from "@/lib/words";
import { act, type ActState } from "@/server/act";

/** SL-03: a System Administrator can ask for a read at any time; the request is recorded with their name. */
export async function syncAction(_: ActState): Promise<ActState> {
  return act(["/staff-link", "/people"], async (store, user) => {
    assertCan(user, "runOperations");
    recordEvent(store, actorOf(user), { action: "Staff list read requested", entity: "staff-link", ref: "sync", summary: `${user.name} asked AEGIS to read the staff list now.` });
    const out = await syncNow(store, (path) => readFileSync(path, "utf8"));
    if (out.result === "failed") return `The read failed and nothing changed: ${out.detail}`;
    if (out.result === "held") return `The read is held for a decision: ${out.detail}`;
    return out.result === "no_change" ? "Read. Nothing has changed since the last read." : `Read and applied. ${out.detail}`;
  });
}

export async function decideAction(readId: number, release: boolean, _: ActState): Promise<ActState> {
  return act(["/staff-link", "/people"], (store, user) => {
    const out = decideHeldRead(store, user, readId, release);
    return release ? `Released and applied. ${out?.detail ?? ""}` : "Discarded. Nothing changed.";
  });
}

/** MS-04: whom AEGIS is open to inside Phoenix: their messages, and the way to choose a password there (AC-17). */
export async function whoAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/staff-link", (store, user) => {
    const n = chooseWho(store, user, form.getAll("who").filter((v): v is string => typeof v === "string"));
    return n ? `Saved. ${countOf(n, "person", "people")} will read their messages in Phoenix, from the next working morning.` : "Saved. Nobody is told anything in Phoenix now.";
  });
}
