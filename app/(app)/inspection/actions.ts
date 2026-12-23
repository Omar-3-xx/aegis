"use server";

import { redirect } from "next/navigation";
import type { About } from "@/lib/dossier";
import { giveFile } from "@/lib/inspection";
import { makeFile } from "@/lib/inspection-paper";
import { dataDir } from "@/lib/store/db";
import { filePaper, partMark } from "@/paper/file-paper";
import { printPdf } from "@/paper/print";
import { act, text, type ActState } from "@/server/act";

export async function makeFileAction(about: About, _: ActState): Promise<ActState> {
  let made = "";
  const state = await act("/inspection", async (store, user) => {
    made = (await makeFile(store, dataDir(), user, about, filePaper, printPdf, partMark)).number;
    return `${made} is made.`;
  });
  if (state?.ok && made) redirect(`/inspection?file=${made}`);
  return state;
}

export async function giveFileAction(number: string, give: boolean, _: ActState, form: FormData): Promise<ActState> {
  return act(["/inspection", "/"], (store, user) => {
    giveFile(store, user, number, give, text(form, "reason"));
    return give ? "The Inspector has it now." : "Taken back.";
  });
}
