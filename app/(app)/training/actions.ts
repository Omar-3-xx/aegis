"use server";

import { addToMatrix, attachExternal, cellKey, changeMatrix, chosenTitle, completeByQuality, confirmRead, correctEntry, recordAssessment } from "@/lib/training";
import { countOf } from "@/lib/words";
import { act, id, text, upload, type ActState } from "@/server/act";
import { keepUpload } from "@/server/files";

export async function confirmReadAction(trainingId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(["/training", "/"], async (store, user) => {
    const row = await confirmRead(store, user, trainingId, text(form, "password"));
    return `Signed: ${row.statement}`;
  });
}

export async function addMatrixAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/training/matrix", (store, user) => {
    const title = chosenTitle(text(form, "jobTitle"), text(form, "newTitle"));
    addToMatrix(store, user, title, id(form, "document"), text(form, "reason"));
    return `Added for ${title}. People with that job title are assigned it now if it is Effective.`;
  });
}

/** The grid saved at once: every box changed, with the one reason (TR-01, GEN-06). */
export async function saveMatrixAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/training/matrix", (store, user) => {
    const all = (name: string) => form.getAll(name).filter((v): v is string => typeof v === "string");
    const shown = { titles: all("title"), documents: all("doc").map(Number).filter((n) => Number.isInteger(n) && n > 0) };
    const ticked = new Set(all("cell").map((c) => c.split(":")).map(([d, t]) => cellKey(Number(d), shown.titles[Number(t)] ?? "")));
    const { added, removed } = changeMatrix(store, user, shown, ticked, text(form, "reason"));
    if (!added && !removed) return "Nothing was changed: tick or clear a box first.";
    return [added ? `${countOf(added, "document")} added` : "", removed ? `${countOf(removed, "document")} removed` : ""].filter(Boolean).join(", ") +
      ". People are assigned what was added if it is Effective; training already assigned or completed stays in each record.";
  });
}

export async function assessmentAction(trainingId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(["/training", "/training/record/[hrId]"], (store, user) => {
    recordAssessment(store, user, trainingId, Number(text(form, "score")));
    return "Score recorded against the pass mark.";
  });
}

export async function completeAction(trainingId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(["/training", "/training/record/[hrId]"], async (store, user) => {
    const scan = upload(form, "scan");
    completeByQuality(store, user, trainingId, text(form, "heldOn"), scan ? await keepUpload(store, scan, "pdf-or-image") : null, text(form, "note"));
    return "Recorded as completed.";
  });
}

export async function externalAction(userId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(["/training", "/training/record/[hrId]"], async (store, user) => {
    const scan = upload(form, "scan");
    attachExternal(store, user, userId, text(form, "title"), text(form, "heldOn"), scan ? await keepUpload(store, scan, "pdf-or-image") : null);
    return "Added to the record.";
  });
}

export async function correctAction(trainingId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(["/training", "/training/record/[hrId]"], (store, user) => {
    correctEntry(store, user, trainingId, text(form, "correction"), text(form, "reason"));
    return "Correction added. The original entry stays visible.";
  });
}
