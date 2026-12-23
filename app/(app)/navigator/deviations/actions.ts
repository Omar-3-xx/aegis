"use server";

import { signed } from "@/lib/signature";
import { redirect } from "next/navigation";
import { AegisError, recordEvent } from "@/lib/audit";
import { BATCH_ROWS, INVESTIGATION_KEYS, PAPER } from "@/lib/deviation";
import {
  classify, closeDeviation, coverByCapa, decideBatch, editDeviation, extendDue, finishInvestigation, holdBatch, nameLead, openDeviation, recordStep, refusePlanned, reviewLog, saveBatch, saveInvestigation, strikeStep,
  withdrawDeviation,
} from "@/lib/deviation-work";
import { keepReportedFrom, recordFor } from "@/lib/quality-record";
import { answerRepeat } from "@/lib/small-path";
import { tx } from "@/lib/store/db";
import { actorOf } from "@/lib/users";
import { act, id, text, type ActState } from "@/server/act";
import { draftedWith } from "@/server/drafted";
import { documentOf, sourceOf } from "@/server/attach";
import { currentUser, db } from "@/server/context";
import { hrefOf } from "@/server/record-form";

/** Every form of a deviation (DV-01 to DV-12). Each calls one rule, which checks the person, the stage and the time again. */
const HERE = ["/navigator/deviations", "/navigator/release"];

const factsInput = (form: FormData) => ({
  title: text(form, "title"), details: text(form, "details"), department: text(form, "department"), ownRef: text(form, "ownRef"),
  origin: text(form, "origin"), type: text(form, "type"), foundAt: text(form, "foundAt"), happenedOn: text(form, "happenedOn"), finder: text(form, "finder"), against: text(form, "against"), immediate: text(form, "immediate"),
  registered: text(form, "registered"), maker: text(form, "maker"), extRef: text(form, "extRef"), lasted: text(form, "lasted"), highest: text(form, "highest"), lowest: text(form, "lowest"), condition: text(form, "condition"),
  reason: text(form, "reason_planned"), startsAt: text(form, "startsAt"), lasts: text(form, "lasts"), controls: text(form, "controls"),
});
const batchRow = (form: FormData, n = "") => ({ product: text(form, `product${n}`), batch: text(form, `batch${n}`), quantity: text(form, `quantity${n}`), expiry: text(form, `expiry${n}`) });

export async function openDeviationAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    // An empty row of the form is left out.
    const batches = Array.from({ length: BATCH_ROWS }, (__, n) => batchRow(form, `_${n}`));
    // GEN-08: the file it was reported from is kept with it, in the same change.
    const source = await sourceOf(store, user, form);
    const record = tx(store, () => {
      const made = openDeviation(store, user, { ...factsInput(form), planned: text(form, "planned") === "yes", ownerId: id(form, "owner"), number: text(form, "number"), issueId: id(form, "issue") || null, batches });
      if (source) keepReportedFrom(store, user, made, source.doc, source.filledWith);
      return made;
    });
    redirect(hrefOf(store, record));
  });
}

export async function editDeviationAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    editDeviation(store, user, record, factsInput(form), text(form, "reason"));
    redirect(hrefOf(store, record, "report"));
  });
}

export async function batchAction(record: number, batch: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveBatch(store, user, record, batch, batchRow(form), text(form, "reason"));
    return batch ? "The batch is corrected." : "The batch is added. Hold it now.";
  });
}

export async function holdAction(record: number, batch: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    holdBatch(store, user, record, batch, { hold: text(form, "hold"), note: text(form, "note") });
    return "The hold is recorded, with your name and the time.";
  });
}

export async function leadAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    nameLead(store, user, record, id(form, "lead"), text(form, "reason"));
    return "The investigation lead is named.";
  });
}

export async function classifyAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    classify(store, user, record, {
      class: text(form, "class"), reason: text(form, "reason"), impact: text(form, "impact"), others: text(form, "others"),
      falsified: form.get("falsified") === "on", safety: form.get("safety") === "on", authority: form.get("authority") === "on", leadId: id(form, "lead") || null,
    });
    return "The class is recorded. Its clock now runs from it.";
  });
}

export async function refuseAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    refusePlanned(store, user, record, text(form, "reason"));
    return "It is not approved, and stays in the log.";
  });
}

export async function stepAction(record: number, kind: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    recordStep(store, user, record, { kind, at: text(form, "at"), ref: text(form, "ref"), detail: text(form, "detail"), document: await documentOf(store, form) });
    return "The step is recorded, with its time.";
  });
}

export async function strikeAction(record: number, event: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    strikeStep(store, user, record, event, text(form, "reason"));
    return "The step is struck out. It stays in the record.";
  });
}

export async function investigationAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveInvestigation(store, user, record, Object.fromEntries(INVESTIGATION_KEYS.map((k) => [k, text(form, `i_${k}`)])), undefined, draftedWith(form, "i_method"));
    return "The investigation is saved.";
  });
}

export async function finishInvestigationAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    finishInvestigation(store, user, record, { at: text(form, "at"), document: await documentOf(store, form) });
    return "The investigation is finished and locked. A Quality Approver now decides on each batch.";
  });
}

export async function coverAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    coverByCapa(store, user, record, text(form, "capa"), text(form, "reason"));
    return "Recorded, in the deviation and in the CAPA.";
  });
}

/** DV-14: whether it repeats an earlier one, on a deviation that is not decided and closed at once. */
export async function repeatAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const same = text(form, "same");
    if (same !== "yes" && same !== "no") throw new AegisError("Please say whether it is the same cause.");
    answerRepeat(store, user, record, same === "yes", text(form, "reason"));
    return "Your answer is recorded.";
  });
}

export async function decideAction(record: number, batch: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => decideBatch(store, user, record, batch, { decision: text(form, "decision"), reason: text(form, "reason"), at: text(form, "at") }));
    return "The decision is recorded.";
  });
}

export async function extendAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    extendDue(store, user, record, { toDue: text(form, "toDue"), reason: text(form, "reason") });
    return "The due date is extended, with your reason.";
  });
}

export async function closeDeviationAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => closeDeviation(store, user, record, text(form, "conclusion"), undefined, draftedWith(form, "conclusion")));
    return "The deviation is closed.";
  });
}

export async function withdrawDeviationAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    withdrawDeviation(store, user, record, text(form, "reason"));
    return "It is closed as not a deviation, and stays in the log.";
  });
}

export async function reviewLogAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    reviewLog(store, user, text(form, "note"), undefined, draftedWith(form, "note"));
    return "The review of the Deviation Log is recorded.";
  });
}

/** A form on paper leaves AEGIS, so each printing is recorded. */
export async function recordDeviationPrint(record: number) {
  const user = await currentUser();
  if (!user) return;
  const r = recordFor(db(), user, "deviation", record);
  recordEvent(db(), actorOf(user), { action: "Deviation report printed", entity: "deviation", ref: r.number, summary: `${user.name} printed the ${PAPER.name} of ${r.number}.` });
}
