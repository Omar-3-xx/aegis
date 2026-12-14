"use server";

import { addToMatrix, attachExternal, completeByQuality, confirmRead, correctEntry, recordAssessment, removeFromMatrix } from "@/lib/training";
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
    const title = text(form, "newTitle").trim() || text(form, "jobTitle");
    addToMatrix(store, user, title, id(form, "document"), text(form, "reason"));
    return `Added for ${title}. People with that job title are assigned it now if it is Effective.`;
  });
}

export async function removeMatrixAction(jobTitle: string, documentId: number, _: ActState, form: FormData): Promise<ActState> {
  return act("/training/matrix", (store, user) => {
    removeFromMatrix(store, user, jobTitle, documentId, text(form, "reason"));
    return "Removed. Training already assigned or completed stays in each record.";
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
