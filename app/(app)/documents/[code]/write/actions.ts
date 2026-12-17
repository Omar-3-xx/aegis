"use server";

import { redirect } from "next/navigation";
import { AegisError } from "@/lib/audit";
import { getIssue } from "@/lib/documents";
import { addForm, draftSource } from "@/lib/pack";
import { latestSopText, makeSopPdf, missingParts, saveSopText } from "@/lib/sop-text";
import { dataDir, type Db } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import type { User } from "@/lib/users";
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

/** Saves the text as a new version. Once the issue is in review its paper is made again with it, so the two never differ. */
async function keep(store: Db, user: User, issueId: number, form: FormData): Promise<{ saved: boolean; missing: string[] }> {
  const r = saveSopText(store, user, issueId, content(form));
  const issue = getIssue(store, issueId)!;
  if (issue.status === "in_review" && r.saved) {
    if (r.missing.length) throw new AegisError(`Saved, but the paper under review still says what it said before. Please write: ${r.missing.join("; ")}.`);
    if (draftSource(store, issue) === "text") await makeSopPdf(store, user, issueId, dataDir(), (facts, t, savedAt) => sopPaperHtml(facts, t, showTime(savedAt)), printPdf);
  }
  return r;
}

/** DC-19: saves the SOP's text as a new version (the audit trail records its fingerprint). */
export async function saveSopAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(paths(code), async (store, user) => {
    const r = await keep(store, user, issueId, form);
    if (!r.saved) return "Nothing has changed since the last save.";
    return r.missing.length ? `Saved. Still to write: ${r.missing.join("; ")}.` : "Saved. Every section is written.";
  });
}

/** Saves and, when every section is written, goes on to the SOP's page, where the next step waits. */
export async function finishSopAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  let done = false;
  const state = await act(paths(code), async (store, user) => {
    await keep(store, user, issueId, form);
    const missing = missingParts(latestSopText(store, issueId)!.text);
    done = !missing.length;
    return `Saved. Still to write: ${missing.join("; ")}.`;
  });
  if (state?.ok && done) redirect(`/documents/${code}`);
  return state;
}

/** DC-21: saves what is written, then adds a form to the SOP from its title. */
export async function addFormWhileWritingAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(paths(code), async (store, user) => {
    await keep(store, user, issueId, form);
    const made = addForm(store, user, issueId, text(form, "formTitle"));
    return `${made.code} ${made.title} is added.`;
  });
}
