"use server";

import { AREAS, type Area } from "@/lib/change-control";
import { signed } from "@/lib/signature";
import { decideMinor, decideStock, endChange, sendMinor, sortChange } from "@/lib/small-path";
import { act, alike, id, text, type ActState } from "@/server/act";
import { documentOf } from "@/server/attach";

/** The forms of the small path (DV-14, RL-13, CC-11). Each calls one rule, which checks the person, the stage and the time again. */
const HERE = ["/navigator/deviations", "/navigator/nonconformance", "/navigator/change-control", "/navigator/capa", "/navigator/release"];

export async function sendMinorAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    const { checked } = sendMinor(store, user, record, {
      cause: text(form, "cause"), category: text(form, "category"), why: text(form, "why"), correction: text(form, "correction"), at: text(form, "at"), document: await documentOf(store, form), checked: text(form, "checked") === "1",
    });
    return checked ? "Sent. A Quality Approver decides it now." : "Sent. A person of Quality checks that it is complete, then a Quality Approver decides it.";
  });
}

export async function decideMinorAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => signed(store, user, text(form, "password"), () => decideMinor(store, user, record, {
    outcome: text(form, "outcome"), reason: text(form, "reason"), capa: text(form, "capa"), capaOwnerId: id(form, "capaOwner"), alike: alike(form), same: text(form, "same"), sameWhy: text(form, "sameWhy"),
  }).said));
}

export async function decideStockAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => signed(store, user, text(form, "password"), () => {
    decideStock(store, user, record, {
      risk: text(form, "risk"), cause: text(form, "cause"), evidence: text(form, "evidence"), disposition: text(form, "disposition"), reason: text(form, "reason"), needs: text(form, "needs"), capa: text(form, "capa"), capaWhy: text(form, "capaWhy"),
    });
    return "The decision is signed. The store carries it out next.";
  }));
}

export async function sortChangeAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    sortChange(store, user, record, { class: text(form, "class"), reason: text(form, "reason"), asked: Object.fromEntries((Object.keys(AREAS) as Area[]).map((a) => [a, id(form, `ask_${a}`) || null])) });
    return "It is a change, and it is classified. The people it touches have it in To Do.";
  });
}

export async function endChangeAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => signed(store, user, text(form, "password"), () => {
    endChange(store, user, record, text(form, "review"));
    return "The change is reviewed and closed.";
  }));
}
