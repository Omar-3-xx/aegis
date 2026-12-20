"use server";

import { AegisError, recordEvent } from "@/lib/audit";
import { copyLabel, getCopy } from "@/lib/copies";
import {
  destroyCopies, handCopy, issueCopy, issueSamePlaces, loseCopy, receiveCopy, recordCopyPrint, recordCopyPrints, returnCopies, stampReviewed, voidCopy,
} from "@/lib/copy-work";
import type { Db } from "@/lib/store/db";
import { nowIso } from "@/lib/time";
import { actorOf, assertCan, type User } from "@/lib/users";
import { countOf } from "@/lib/words";
import { act, id, text, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";
import { copyPaper } from "@/server/copy-paper";

/** Every form of a printed copy (PC-01 to PC-08). Each calls one rule, which checks the person, the copy and the day again. */
const HERE = ["/documents/copies", "/documents/copies/[id]", "/documents/copies/scan", "/documents/[code]/copies", "/documents/[code]", "/"];
const ticked = (form: FormData) => form.getAll("copy").map(Number).filter((n) => Number.isInteger(n) && n > 0);
const copiesText = (n: number) => countOf(n, "copy", "copies");

export async function giveCopyAction(issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const c = issueCopy(store, user, issueId, { department: text(form, "department"), place: text(form, "place"), holderId: id(form, "holder") });
    return `${copyLabel(c)} is for ${c.holder}. Print it next.`;
  });
}

export async function samePlacesAction(issueId: number, _: ActState, __: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const { given, left } = issueSamePlaces(store, user, issueId);
    const gone = left.map((c) => `${c.department_name}, ${c.place} (${c.holder})`).join("; ");
    if (!given.length) throw new AegisError(`The people who kept them have left. Give each of these places its copy below: ${gone}.`);
    return `${copiesText(given.length)} given a number. Print ${given.length === 1 ? "it" : "them"} next.${left.length ? ` Still to give, because the person left: ${gone}.` : ""}`;
  });
}

/** The paper is made before the print is recorded, so a file that cannot be stamped leaves no trace of a print. */
async function canStamp(store: Db, user: User, ids: number[]) {
  assertCan(user, "manageDocuments");
  const copies = ids.map((n) => getCopy(store, n)).filter((c) => c !== null);
  if (!copies.length) throw new AegisError("Please choose a copy to print.");
  if (copies.some((c) => c.issue_id !== copies[0].issue_id)) throw new AegisError("Only copies of one issue are printed together.");
  await copyPaper(store, copies.slice(0, 1).map((copy) => ({ copy, print: copy.prints + 1, by: user.name, at: nowIso() })));
}

const PRINTED = "Recorded. Open the paper below and print it within ten minutes.";

export async function printAllAction(ids: number[], _: ActState, __: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await canStamp(store, user, ids);
    recordCopyPrints(store, user, ids);
    return PRINTED;
  });
}

export async function printCopyAction(copy: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await canStamp(store, user, [copy]);
    recordCopyPrint(store, user, copy, text(form, "reason"));
    return PRINTED;
  });
}

export async function receiveCopyAction(copy: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await receiveCopy(store, user, copy, text(form, "password"));
    return "Signed. The copy is in use, and you keep it.";
  });
}

export async function handCopyAction(copy: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const c = handCopy(store, user, copy, id(form, "holder"), text(form, "reason"));
    return `${c.holder} keeps it now, and ${c.prints ? "signs for it" : "signs for it once it is printed"}.`;
  });
}

export async function stampReviewedAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => `${copiesText(stampReviewed(store, user, ticked(form), text(form, "day")))} stamped Reviewed.`);
}

export async function returnCopiesAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => `${copiesText(returnCopies(store, user, ticked(form), text(form, "day"), text(form, "note")))} handed back. Destroy the paper next.`);
}

export async function destroyCopiesAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => `${copiesText(destroyCopies(store, user, ticked(form), text(form, "day"), text(form, "how")))} recorded as destroyed.`);
}

export async function loseCopyAction(copy: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    loseCopy(store, user, copy, text(form, "day"), text(form, "reason"));
    return "Reported lost. The Quality Approver is told in their To Do.";
  });
}

export async function voidCopyAction(copy: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    voidCopy(store, user, copy, text(form, "reason"));
    return "Its number is set aside and is not given again.";
  });
}

export async function recordCopiesPrint(code: string, what: string) {
  const user = await currentUser();
  if (!user) return;
  recordEvent(db(), actorOf(user), { action: "List printed", entity: "document", ref: code, summary: `${user.name} printed ${what} of ${code}.` });
}
