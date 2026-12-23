"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { arabicOf } from "@/lib/arabic";
import { publicMessage } from "@/lib/errors";
import { handNumber } from "@/lib/complaint-path";
import { addToReport, sendReport } from "@/lib/report";
import { sortReport } from "@/lib/report-sort";
import type { Db } from "@/lib/store/db";
import type { User } from "@/lib/users";
import { act, id, text, upload, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";
import { draftedWith } from "@/server/drafted";
import { keepUpload } from "@/server/files";
import { langOf } from "@/server/lang";

type Failed = { kind: "error"; message: string } | { kind: "signin" };
export type SendState = { kind: "sent" | "same"; number: string } | { kind: "ask"; word: string } | Failed;
export type AddState = { kind: "added" } | { kind: "ask"; word: string } | Failed;

const photoOf = async (store: Db, form: FormData) => {
  const file = upload(form, "photo");
  return file ? { sha256: await keepUpload(store, file, "photo") } : null;
};
/** CP-10: whoever reported it gave its number to the person who told them. */
export async function handNumberAction(number: string, _: ActState, _form: FormData): Promise<ActState> {
  return act(["/", "/navigator/complaints"], (store, user) => {
    handNumber(store, user, number);
    return "Written. Thank you.";
  });
}

const yes = (form: FormData, name: string) => text(form, name) === "1";

/** A refusal in the language of the person's page. */
async function refused(user: User, error: unknown): Promise<{ kind: "error"; message: string }> {
  const message = publicMessage(error);
  return { kind: "error", message: (await langOf(user)) === "ar" ? (arabicOf(message) ?? message) : message };
}

/** RP-01, RP-02: what was seen or heard, from whoever saw it. The domain asks again about harm, whatever the screen asked. */
export async function sendReportAction(form: FormData): Promise<SendState> {
  const user = await currentUser();
  if (!user) return { kind: "signin" };
  try {
    const store = db();
    const sent = sendReport(store, user, {
      draft: text(form, "draft"), words: text(form, "words"), harm: text(form, "harm"), sure: yes(form, "sure"), again: yes(form, "again"), who: text(form, "who"), phone: text(form, "phone"),
      product: text(form, "product"), batch: text(form, "batch"), noProduct: yes(form, "noProduct"), happenedOn: text(form, "happenedOn"), place: text(form, "place"), photo: await photoOf(store, form),
    });
    if (sent.kind === "sent") revalidatePath("/", "layout");
    return sent;
  } catch (error) {
    return refused(user, error);
  }
}

/** RP-03: what they remembered later. */
export async function addToReportAction(number: string, form: FormData): Promise<AddState> {
  const user = await currentUser();
  if (!user) return { kind: "signin" };
  try {
    const store = db();
    const added = addToReport(store, user, number, { words: text(form, "words"), harm: yes(form, "harm"), sure: yes(form, "sure"), photo: await photoOf(store, form) });
    if (added.kind === "added") revalidatePath("/", "layout");
    return added;
  } catch (error) {
    return refused(user, error);
  }
}

const FIELDS = [
  "way", "level", "words", "joined", "title", "product", "batch", "fromKind", "sample", "safety", "against", "department", "registered", "type", "hold", "holdNote", "lasted", "highest", "lowest", "condition", "stage", "placed", "quantity", "unit",
] as const;

/** RP-04: what it is, how serious, and who follows it. The record opens itself with the words already in it. */
export async function sortReportAction(number: string, _: ActState, form: FormData): Promise<ActState> {
  return act("/report/[number]", (store, user) => {
    const said = Object.fromEntries(FIELDS.map((name) => [name, text(form, name)])) as Record<(typeof FIELDS)[number], string>;
    sortReport(store, user, number, { ...said, seen: Number(text(form, "seen")) || 0, ownerId: id(form, "owner"), drafted: draftedWith(form, "title") });
    redirect(`/report/${number}`);
  });
}
