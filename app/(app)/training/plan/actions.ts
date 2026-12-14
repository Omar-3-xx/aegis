"use server";

import { redirect } from "next/navigation";
import { addPlanItem, approvePlan, cancelPlanItem, closePlan, createPlan, recordHeld, updatePlanItem, type ItemInput } from "@/lib/training-plan";
import { act, text, upload, type ActState } from "@/server/act";
import { keepUpload } from "@/server/files";

const PAGES = ["/training/plan", "/training/plan/[id]", "/training", "/training/compliance"];

function itemOf(form: FormData): ItemInput {
  return {
    topic: text(form, "topic"),
    target: text(form, "target"),
    trainer: text(form, "trainer"),
    method: Number(text(form, "method")) || null,
    plannedMonth: text(form, "plannedMonth"),
    plannedOn: text(form, "plannedOn"),
  };
}

export async function createPlanAction(_: ActState, form: FormData): Promise<ActState> {
  let made = 0;
  const state = await act(PAGES, (store, user) => {
    made = createPlan(store, user, Number(text(form, "year")), text(form, "scope")).id;
    return "Plan started.";
  });
  if (made) redirect(`/training/plan/${made}`);
  return state;
}

export async function addItemAction(planId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    const item = addPlanItem(store, user, planId, itemOf(form), text(form, "reason"));
    return `Item ${String(item.no).padStart(2, "0")} added.`;
  });
}

export async function updateItemAction(itemId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    updatePlanItem(store, user, itemId, itemOf(form), text(form, "reason"));
    return "Item saved.";
  });
}

export async function cancelItemAction(itemId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    cancelPlanItem(store, user, itemId, text(form, "reason"));
    return "Item cancelled. Its open assignments are withdrawn; nothing is deleted.";
  });
}

export async function approvePlanAction(planId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, async (store, user) => {
    const { assigned } = await approvePlan(store, user, planId, text(form, "password"));
    return `Signed and approved. ${assigned} assignments made.`;
  });
}

export async function heldAction(itemId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, async (store, user) => {
    const scan = upload(form, "scan");
    const ids = form.getAll("attendee").map((v) => Number(v));
    const { attended, absent } = recordHeld(store, user, itemId, { heldOn: text(form, "heldOn"), attendeeIds: ids, fileHash: scan ? await keepUpload(store, scan, "pdf-or-image") : null, note: text(form, "note") });
    return `Recorded: ${attended} attended, ${absent} still to train.`;
  });
}

export async function closePlanAction(planId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, async (store, user) => {
    await closePlan(store, user, planId, text(form, "password"), text(form, "note"));
    return "Signed and closed. The plan is now fixed.";
  });
}
