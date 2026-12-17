"use server";

import { redirect } from "next/navigation";
import { AegisError, audit } from "@/lib/audit";
import { recordFor } from "@/lib/quality-record";
import { HAZARD_KEYS, PAPERS, type PaperForm } from "@/lib/recall";
import { checkContact, retireContact, saveContact } from "@/lib/recall-contacts";
import {
  addCustomers, cancelRecall, closeRecall, decideRecall, editRecall, joinTeam, leaveTeam, openRecall, reconcile, recordAuthorityClass, recordStep, saveBatch, saveCount, saveHazard, strikeStep,
} from "@/lib/recall-work";
import { actorOf } from "@/lib/users";
import { act, id, text, type ActState } from "@/server/act";
import { documentOf } from "@/server/attach";
import { currentUser, db } from "@/server/context";
import { hrefOf, recordInput } from "@/server/record-form";

/** Every form of a recall (RC-01 to RC-10). Each calls one rule, which checks the person, the stage and the time again. */
const HERE = "/navigator/recall";
const limits = (form: FormData) => ({ class: text(form, "class"), level: text(form, "level"), tellHours: text(form, "tellHours"), doneDays: text(form, "doneDays") });
const ids = (form: FormData, name: string) => form.getAll(name).map(Number).filter((n) => Number.isInteger(n) && n > 0);

const recallInput = (form: FormData) => ({
  ...recordInput(form), ...limits(form), type: text(form, "type"), source: text(form, "source"), sourceRef: text(form, "sourceRef"), foundOn: text(form, "foundOn"), product: text(form, "product"), strength: text(form, "strength"), form: text(form, "form"),
  pack: text(form, "pack"), maker: text(form, "maker"), letterRef: text(form, "letterRef"), letterAt: text(form, "letterAt"), startedAt: text(form, "startedAt"), number: text(form, "number"),
});

export async function openRecallAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    redirect(hrefOf(store, openRecall(store, user, recallInput(form))));
  });
}

export async function editRecallAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    editRecall(store, user, record, recallInput(form), text(form, "reason"));
    redirect(hrefOf(store, record, "decision"));
  });
}

export async function batchAction(record: number, batch: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveBatch(store, user, record, batch, { batch: text(form, "batch"), expiry: text(form, "expiry"), madeOn: text(form, "madeOn"), made: text(form, "made"), released: text(form, "released") });
    return batch ? "The batch is corrected." : "The batch was added.";
  });
}

export async function joinAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    joinTeam(store, user, record, text(form, "part"), id(form, "person"));
    return "The person is in the team, and finds the recall in To Do.";
  });
}

export async function leaveAction(record: number, member: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    leaveTeam(store, user, record, member, text(form, "reason"));
    return "The person is out of the team.";
  });
}

export async function customersAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    addCustomers(store, user, record, { contacts: ids(form, "contact"), name: text(form, "name"), kind: text(form, "kind") });
    return "Added to everyone who received the batch.";
  });
}

export async function hazardAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveHazard(store, user, record, Object.fromEntries(HAZARD_KEYS.map((k) => [k, text(form, `hazard_${k}`)])));
    return "The assessment is saved.";
  });
}

export async function decideRecallAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    decideRecall(store, user, record, { recall: text(form, "recall"), class: text(form, "class"), level: text(form, "level"), reason: text(form, "reason"), ceo: text(form, "ceo"), at: text(form, "at") });
    return text(form, "recall") === "yes" ? "The recall is decided, and its clock runs from that time." : "Recorded: the batch is not recalled.";
  });
}

export async function letterAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    recordAuthorityClass(store, user, record, { ...limits(form), ref: text(form, "ref"), at: text(form, "at"), reason: text(form, "reason") });
    return "The Authority's letter is recorded, and the limits count from it.";
  });
}

export async function stepAction(record: number, kind: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    recordStep(store, user, record, { kind, customers: ids(form, "customer"), at: text(form, "at"), ref: text(form, "ref"), detail: text(form, "detail"), untilOn: text(form, "until"), document: await documentOf(store, form) });
    return "The step is recorded, with its time.";
  });
}

export async function strikeAction(record: number, event: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    strikeStep(store, user, record, event, text(form, "reason"));
    return "The step is struck out. It stays in the record.";
  });
}

export async function countAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveCount(store, user, record, {
      customer: id(form, "customer"), batch: id(form, "batch"), sent: text(form, "sent"), sentOn: text(form, "sentOn"), recovered: text(form, "recovered"), held: text(form, "held"), used: text(form, "used"), note: text(form, "note"),
    });
    return "The count is recorded.";
  });
}

export async function reconcileAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    reconcile(store, user, record, text(form, "explanation"));
    return "The reconciliation is approved, and the quantities are locked.";
  });
}

export async function closeRecallAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    closeRecall(store, user, record, text(form, "conclusion"));
    return "The recall is closed.";
  });
}

export async function cancelRecallAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    cancelRecall(store, user, record, text(form, "reason"));
    return "It is cancelled, and stays in the log.";
  });
}

/** A form on paper leaves AEGIS, so each printing is recorded. */
export async function recordRecallPrint(record: number, form: PaperForm, customer: string) {
  const user = await currentUser();
  if (!user || !Object.hasOwn(PAPERS, form)) return;
  const r = recordFor(db(), user, "recall", record);
  const whom = customer.slice(0, 200);
  audit(db(), actorOf(user), { action: "Recall form printed", entity: "recall", ref: r.number, summary: `${user.name} printed the ${PAPERS[form].name} of ${r.number}${whom ? `, for ${whom}` : ""}.` });
}

// ── The recall contacts ──

export async function contactAction(contact: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveContact(store, user, contact, { name: text(form, "name"), kind: text(form, "kind"), person: text(form, "person"), phone: text(form, "phone"), email: text(form, "email"), note: text(form, "note") }, text(form, "reason"));
    return contact ? "The contact is changed, and counts as checked today." : "The contact was added.";
  });
}

export async function checkContactAction(contact: number, _: ActState, _form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    if (!contact) throw new AegisError("That contact is not in the list.");
    checkContact(store, user, contact);
    return "Checked today.";
  });
}

export async function retireContactAction(contact: number, retire: boolean, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    retireContact(store, user, contact, retire === true, text(form, "reason"));
    return retire === true ? "It is out of use." : "It is back in the list.";
  });
}
