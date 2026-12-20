"use server";

import { signed } from "@/lib/signature";
import { redirect } from "next/navigation";
import { recordEvent } from "@/lib/audit";
import { FINDING_KEYS, PAPER } from "@/lib/complaint";
import {
  classify, closeComplaint, coverByCapa, decideComplaint, editComplaint, finishReport, logComplaint, openComplaint, recordStep, reviewLog, saveFindings, strikeStep, withdrawComplaint,
} from "@/lib/complaint-work";
import { keepReportedFrom, keepTitleSuggested, recordFor } from "@/lib/quality-record";
import { tx } from "@/lib/store/db";
import { actorOf } from "@/lib/users";
import { act, id, text, type ActState } from "@/server/act";
import { draftedWith } from "@/server/drafted";
import { documentOf, sourceOf } from "@/server/attach";
import { currentUser, db } from "@/server/context";
import { hrefOf } from "@/server/record-form";

/** Every form of a complaint (CP-01 to CP-09). Each calls one rule, which checks the person, the stage and the time again. */
const HERE = "/navigator/complaints";

const factsInput = (form: FormData) => ({
  title: text(form, "title"), details: text(form, "details"), ownRef: text(form, "ownRef"), ownerId: id(form, "owner"), channel: text(form, "channel"), fromKind: text(form, "fromKind"), fromName: text(form, "fromName"), fromContact: text(form, "fromContact"),
  product: text(form, "product"), strength: text(form, "strength"), batch: text(form, "batch"), expiry: text(form, "expiry"), maker: text(form, "maker"), found: text(form, "found"), safety: text(form, "safety"), safetyDetail: text(form, "safetyDetail"),
  sample: text(form, "sample"), urgent: form.has("urgent"),
});

export async function openComplaintAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    // GEN-08: the photograph it was reported from is kept with it, in the same change.
    const source = await sourceOf(store, user, form);
    const record = tx(store, () => {
      const made = openComplaint(store, user, {
        ...factsInput(form), issueId: id(form, "issue") || null, receivedAt: text(form, "receivedAt"), receiverId: id(form, "receiver"), passedAt: text(form, "passedAt"), number: text(form, "number"),
      });
      if (source) keepReportedFrom(store, user, made, source.doc, source.filledWith);
      keepTitleSuggested(store, user, made, draftedWith(form, "title"));
      return made;
    });
    redirect(hrefOf(store, record));
  });
}

export async function logComplaintAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    logComplaint(store, user, record, factsInput(form));
    redirect(hrefOf(store, record));
  });
}

export async function editComplaintAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    editComplaint(store, user, record, factsInput(form), text(form, "reason"));
    redirect(hrefOf(store, record, "facts"));
  });
}

export async function classifyComplaintAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    classify(store, user, record, { defect: text(form, "defect"), class: text(form, "class"), reason: text(form, "reason"), hold: text(form, "hold"), authority: text(form, "authority"), authorityWhy: text(form, "authorityWhy"), at: text(form, "at") });
    return "Classified. Whoever must be told, and by when, is on its clock.";
  });
}

export async function complaintStepAction(record: number, kind: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    recordStep(store, user, record, { kind, at: text(form, "at"), ref: text(form, "ref"), detail: text(form, "detail"), untilOn: text(form, "until"), document: await documentOf(store, form), drafted: draftedWith(form, "detail") });
    return "The step is recorded, with its time.";
  });
}

export async function strikeComplaintAction(record: number, event: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    strikeStep(store, user, record, event, text(form, "reason"));
    return "The step is struck out. It stays in the record.";
  });
}

export async function findingsAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveFindings(store, user, record, Object.fromEntries(FINDING_KEYS.map((k) => [k, text(form, `finding_${k}`)])));
    return "The investigation is saved.";
  });
}

export async function finishReportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    finishReport(store, user, record, { at: text(form, "at"), document: await documentOf(store, form) });
    return "The investigation is finished and locked. A Quality Approver now decides the complaint.";
  });
}

export async function decideComplaintAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => decideComplaint(store, user, record, { justified: text(form, "justified"), reason: text(form, "reason"), stock: text(form, "stock"), recall: text(form, "recall"), ceo: text(form, "ceo"), at: text(form, "at") }));
    return "The decision is recorded. The complainant is now answered.";
  });
}

export async function coverAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    coverByCapa(store, user, record, text(form, "capa"), text(form, "reason"));
    return "Recorded, in the complaint and in the CAPA.";
  });
}

export async function closeComplaintAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => closeComplaint(store, user, record, text(form, "conclusion"), undefined, draftedWith(form, "conclusion")));
    return "The complaint is closed.";
  });
}

export async function withdrawComplaintAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    withdrawComplaint(store, user, record, text(form, "reason"));
    return "It is withdrawn, and stays in the log.";
  });
}

export async function reviewLogAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    reviewLog(store, user, text(form, "note"), undefined, draftedWith(form, "note"));
    return "The review is recorded, with what the log showed today.";
  });
}

/** A form on paper leaves AEGIS, so each printing is recorded. */
export async function recordComplaintPrint(record: number) {
  const user = await currentUser();
  if (!user) return;
  const r = recordFor(db(), user, "complaint", record);
  recordEvent(db(), actorOf(user), { action: "Complaint form printed", entity: "complaint", ref: r.number, summary: `${user.name} printed the ${PAPER.name} of ${r.number}.` });
}
