"use server";

import { AegisError } from "@/lib/audit";
import { setBroadcast, withdrawBroadcast } from "@/lib/broadcasts";
import { attachDraftFile } from "@/lib/documents";
import { publicMessage } from "@/lib/errors";
import { draftForFile, setPreset } from "@/lib/navigator";
import { assertCan } from "@/lib/users";
import { act, text, type ActState } from "@/server/act";
import { keepUpload } from "@/server/files";

// NV-10
export async function broadcastAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/navigator/tools/broadcasts", (store, user) => {
    setBroadcast(store, user, text(form, "message"), text(form, "from"), text(form, "to"));
    return "Set. Everyone sees it above the Navigator on those days.";
  });
}

export async function withdrawAction(id: number, _: ActState, form: FormData): Promise<ActState> {
  return act("/navigator/tools/broadcasts", (store, user) => {
    withdrawBroadcast(store, user, Number(id), text(form, "reason"));
    return "Withdrawn. It stays in the record.";
  });
}

// NV-04
export async function addPresetAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/navigator/tools/presets", (store, user) => {
    setPreset(store, user, text(form, "folder"), true);
    return "It is now a quick link for everyone who can see the folder.";
  });
}

/** NV-02: each PDF goes to the open Draft whose code its name carries. One that fits none, or is refused, is named and left out. */
export async function batchAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/navigator/tools/batch", async (store, user) => {
    assertCan(user, "manageDocuments");
    const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) throw new AegisError("Choose the PDF files.");
    const said: string[] = [];
    const taken = new Set<number>();
    for (const file of files) {
      const draft = draftForFile(store, file.name);
      if (!draft) said.push(`${file.name}: not attached. No open Draft has the code in its name.`);
      else if (taken.has(draft.issueId)) said.push(`${file.name}: not attached. Another file of this batch is already on ${draft.code}.`);
      else {
        try {
          attachDraftFile(store, user, draft.issueId, await keepUpload(store, file, "pdf"));
          taken.add(draft.issueId);
          said.push(`${file.name}: attached to ${draft.code}, issue ${String(draft.issueNo).padStart(2, "0")}.`);
        } catch (error) {
          said.push(`${file.name}: not attached. ${publicMessage(error)}`);
        }
      }
    }
    const all = `${taken.size} of ${files.length} attached.\n${said.join("\n")}`;
    if (!taken.size) throw new AegisError(all);
    return all;
  });
}
