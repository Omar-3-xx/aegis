"use server";

import { signed } from "@/lib/signature";
import { redirect } from "next/navigation";
import { recordEvent } from "@/lib/audit";
import { monthOfReports, listReports } from "@/lib/nonconformance";
import { recordFor } from "@/lib/quality-record";
import { CHECK_KEYS, PAPER, RECEIPT_KEYS } from "@/lib/release";
import {
  checkReceipt, decideRelease, editBatch, endDelegate, finishChecklist, intoStock, liftHold, nameDelegate, openRelease, putHold, recordStep, reviewReport, saveChecklist, strikeStep, withdrawRelease,
} from "@/lib/release-work";
import { cairoDay } from "@/lib/time";
import { actorOf } from "@/lib/users";
import { act, id, text, type ActState } from "@/server/act";
import { draftedWith } from "@/server/drafted";
import { documentOf } from "@/server/attach";
import { currentUser, db } from "@/server/context";
import { hrefOf } from "@/server/record-form";

/** Every form of a batch release (RL-01 to RL-08, RL-12). Each calls one rule, which checks the person, the stage and the time again. */
const HERE = ["/navigator/release", "/navigator/nonconformance"];

const batchInput = (form: FormData) => ({
  product: text(form, "product"), strength: text(form, "strength"), form: text(form, "form"), pack: text(form, "pack"), maker: text(form, "maker"), batch: text(form, "batch"), quantity: text(form, "quantity"), unit: text(form, "unit"),
  madeOn: text(form, "madeOn"), expiry: text(form, "expiry"), arrivedAt: text(form, "arrivedAt"), deliveryRef: text(form, "deliveryRef"), ownRef: text(form, "ownRef"),
});

export async function openReleaseAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    redirect(hrefOf(store, openRelease(store, user, { ...batchInput(form), ownerId: id(form, "owner"), number: text(form, "number") })));
  });
}

export async function editBatchAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    editBatch(store, user, record, batchInput(form), text(form, "reason"));
    redirect(hrefOf(store, record, "batch"));
  });
}

export async function receiptAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    checkReceipt(store, user, record, { answers: Object.fromEntries(RECEIPT_KEYS.map((k) => [k, { answer: text(form, `r_${k}`), note: text(form, `rn_${k}`) }])), at: text(form, "at") });
    return "The receipt is checked, with its time.";
  });
}

export async function releaseStepAction(record: number, kind: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    recordStep(store, user, record, { kind, at: text(form, "at"), ref: text(form, "ref"), detail: text(form, "detail"), document: await documentOf(store, form) });
    return "The step is recorded, with its time.";
  });
}

export async function strikeReleaseAction(record: number, event: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    strikeStep(store, user, record, event, text(form, "reason"));
    return "The step is struck out. It stays in the record.";
  });
}

export async function checklistAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveChecklist(store, user, record, Object.fromEntries(CHECK_KEYS.map((k) => [k, { answer: text(form, `a_${k}`), evidence: text(form, `e_${k}`), note: text(form, `n_${k}`) }])));
    return "The checklist is saved.";
  });
}

export async function finishChecklistAction(record: number, _: ActState, __: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    finishChecklist(store, user, record);
    return "The checklist is finished and locked. The QA Manager, or the QA delegate, now decides.";
  });
}

export async function decideReleaseAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => decideRelease(store, user, record, { decision: text(form, "decision"), reason: text(form, "reason"), waitingFor: text(form, "waitingFor"), at: text(form, "at") }));
    return "The decision is recorded and signed.";
  });
}

export async function intoStockAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    intoStock(store, user, record, { quantity: text(form, "quantity"), ref: text(form, "ref"), at: text(form, "at") });
    return "The batch is in saleable stock.";
  });
}

export async function putHoldAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    putHold(store, user, record, { reason: text(form, "reason"), sourceRef: text(form, "sourceRef") });
    return "The batch is on hold. Quality decides on it.";
  });
}

export async function liftHoldAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    liftHold(store, user, record, text(form, "reason"));
    return "The hold is lifted.";
  });
}

export async function withdrawReleaseAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    withdrawRelease(store, user, record, text(form, "reason"));
    return "It is withdrawn, and stays in the register.";
  });
}

export async function nameDelegateAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    nameDelegate(store, user, id(form, "person"), text(form, "letter"));
    return "The QA delegate is named.";
  });
}

export async function endDelegateAction(delegate: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    endDelegate(store, user, delegate, text(form, "reason"));
    return "The naming is ended.";
  });
}

export async function reviewReportAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const month = cairoDay().slice(0, 7);
    const found = monthOfReports(listReports(store, user, { view: "all" }), month);
    reviewReport(store, user, text(form, "note"), { nonconformance: found }, undefined, draftedWith(form, "note"));
    return "The review is recorded, with what the report showed today.";
  });
}

/** A form on paper leaves AEGIS, so each printing is recorded. */
export async function recordReleasePrint(record: number) {
  const user = await currentUser();
  if (!user) return;
  const r = recordFor(db(), user, "release", record);
  recordEvent(db(), actorOf(user), { action: "Batch release printed", entity: "release", ref: r.number, summary: `${user.name} printed the ${PAPER.name} of ${r.number}.` });
}
