"use server";

import { AegisError } from "@/lib/audit";
import { latestSopText, makeSopPdf, saveSopText } from "@/lib/sop-text";
import { dataDir } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import { sopPaperHtml } from "@/paper/paper";
import { printPdf } from "@/paper/print";
import { act, text, type ActState } from "@/server/act";

const paths = (code: string) => [`/documents/${code}`, `/documents/${code}/write`, "/documents", "/"];

function content(form: FormData): unknown {
  try {
    return JSON.parse(text(form, "content"));
  } catch {
    throw new AegisError("The form could not be read. Please try again.");
  }
}

/** DC-19: saves the SOP's text as a new version (the audit trail records its fingerprint). */
export async function saveSopAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(paths(code), (store, user) => {
    const r = saveSopText(store, user, issueId, content(form));
    if (!r.saved) return "Nothing has changed since the last save.";
    return r.missing.length ? `Saved. Still to write before the paper can be made: ${r.missing.join("; ")}.` : "Saved. Every section is written: make the PDF when you are ready.";
  });
}

/** DC-19: saves, then makes the paper's PDF from the saved text and attaches it as the issue's draft file. */
export async function makeSopPaperAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(paths(code), async (store, user) => {
    saveSopText(store, user, issueId, content(form));
    await makeSopPdf(store, user, issueId, dataDir(), (facts, t, savedAt) => sopPaperHtml(facts, t, showTime(savedAt)), printPdf);
    const saved = latestSopText(store, issueId);
    return `The PDF is made from the text saved ${showTime(saved?.saved_at)} and attached as the draft. It is the file that is reviewed, signed in ink and read.`;
  });
}
