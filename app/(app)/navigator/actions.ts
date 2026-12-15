"use server";

import { redirect } from "next/navigation";
import { AegisError } from "@/lib/audit";
import { answerFeedback, giveFeedback } from "@/lib/feedback";
import {
  addQuickLink, clearRecent, createFolder, editFolder, linkDocument, removeFolder, removeQuickLink, setFavourite, setPreset, unlinkDocument,
} from "@/lib/navigator";
import type { Role } from "@/lib/users";
import { act, id, text, type ActState } from "@/server/act";

const HERE = "/navigator";

// NV-04: a person's own shortcuts.
export async function favouriteAction(code: string, on: boolean): Promise<ActState> {
  return act(HERE, (store, user) => {
    setFavourite(store, user, String(code), on === true);
    return on ? `${code} is in your favourites.` : `${code} was taken out of your favourites.`;
  });
}

export async function quickLinkAction(key: string, on: boolean): Promise<ActState> {
  return act(HERE, (store, user) => {
    if (on !== true) {
      removeQuickLink(store, user, String(key));
      return "The quick link was removed.";
    }
    return `${addQuickLink(store, user, String(key))} is in your quick links.`;
  });
}

export async function clearRecentAction(): Promise<ActState> {
  return act(HERE, (store, user) => {
    clearRecent(store, user);
    return "The list is empty. Every opening stays in the audit trail.";
  });
}

// NV-02: Document Control's folders.
export async function presetAction(key: string, on: boolean): Promise<ActState> {
  return act([HERE, "/navigator/tools/presets"], (store, user) => {
    setPreset(store, user, String(key), on === true);
    return on ? "It is now a quick link for everyone who can see the folder." : "It is no longer a quick link for everyone.";
  });
}

export async function unlinkAction(folderId: number, code: string): Promise<ActState> {
  return act(HERE, (store, user) => {
    unlinkDocument(store, user, Number(folderId), String(code));
    return `The link to ${code} was removed. The document itself is unchanged.`;
  });
}

const lines = (form: FormData, name: string) => form.getAll(name).filter((v): v is string => typeof v === "string" && v !== "");

export async function saveFolderAction(folderId: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const limited = text(form, "who") === "some";
    const access = { roles: limited ? (lines(form, "role") as Role[]) : [], jobTitles: limited ? lines(form, "jobTitle") : [] };
    if (limited && !access.roles.length && !access.jobTitles.length) throw new AegisError("Choose the roles or job titles that see this folder, or choose Everyone.");
    if (folderId) editFolder(store, user, folderId, text(form, "name"), access, text(form, "reason"));
    const saved = folderId ?? createFolder(store, user, text(form, "under"), text(form, "name"), access, text(form, "reason"));
    redirect(`/navigator?folder=own:${saved}`);
  });
}

export async function removeFolderAction(folderId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    removeFolder(store, user, folderId, text(form, "reason"));
    redirect("/navigator");
  });
}

export async function linkAction(folderId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const code = text(form, "code").trim().toUpperCase();
    linkDocument(store, user, folderId, code);
    return `${code} is linked into this folder.`;
  });
}

// NV-09: feedback and its answer.
export async function feedbackAction(code: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const given = giveFeedback(store, user, code, text(form, "message"));
    redirect(`/navigator/feedback?id=${given}`);
  });
}

export async function answerAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    answerFeedback(store, user, id(form, "feedback"), text(form, "answer"));
    return "Answered. The person sees your answer in their To Do list.";
  });
}
