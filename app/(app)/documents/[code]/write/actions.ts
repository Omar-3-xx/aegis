"use server";

import { AegisError } from "@/lib/audit";
import { correctChangeSummary, getDocument, getIssue } from "@/lib/documents";
import { publicMessage } from "@/lib/errors";
import { addForm, draftSource } from "@/lib/pack";
import { formFromWord, sopFromWord, wordFileName, type ImportState } from "@/lib/sop-import";
import { canWriteSop, makeSopPdf, saveSopText, type TextSource } from "@/lib/sop-text";
import { dataDir, type Db } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import type { User } from "@/lib/users";
import { sopPaperHtml } from "@/paper/paper";
import { printPdf } from "@/paper/print";
import { act, text, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";

const paths = (code: string) => [`/documents/${code}`, `/documents/${code}/write`, "/documents", "/"];

function content(form: FormData): unknown {
  try {
    return JSON.parse(text(form, "content"));
  } catch {
    throw new AegisError("The form could not be read. Please try again.");
  }
}

/** The Word file the text on the page was read from, until it is saved (DC-23). */
function source(form: FormData): TextSource | undefined {
  try {
    const v = JSON.parse(text(form, "importedFrom") || "null") as TextSource | null;
    return v && typeof v.file === "string" && typeof v.sha256 === "string" ? v : undefined;
  } catch {
    return undefined;
  }
}

const remake = (store: Db, user: User, issueId: number) => makeSopPdf(store, user, issueId, dataDir(), (facts, t, savedAt) => sopPaperHtml(facts, t, showTime(savedAt)), printPdf);

/** Saves the text as a new version. Once the issue is in review its paper is made again with it, so the two never differ. */
async function keep(store: Db, user: User, issueId: number, form: FormData): Promise<{ saved: boolean; missing: string[] }> {
  const r = saveSopText(store, user, issueId, content(form), source(form));
  const issue = getIssue(store, issueId)!;
  if (issue.status === "in_review" && r.saved) {
    if (r.missing.length) throw new AegisError(`Saved, but the paper under review still says what it said before. Please write: ${r.missing.join("; ")}.`);
    if (draftSource(store, issue) === "text") await remake(store, user, issueId);
  }
  return r;
}

/** DC-19: saves the SOP's text as a new version (the audit trail records its fingerprint). */
export async function saveSopAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(paths(code), async (store, user) => {
    const r = await keep(store, user, issueId, form);
    if (!r.saved) return r.missing.length ? `Nothing has changed since the last save. Still to write: ${r.missing.join("; ")}.` : "Nothing has changed since the last save. Every section is written.";
    return r.missing.length ? `Saved. Still to write: ${r.missing.join("; ")}.` : `Saved. Every section is written: the next step is on ${code}'s page.`;
  });
}

/**
 * AC-06: typing is activity. The writer sends this while the author types, so a session ends after 15 minutes with
 * no key pressed, never in the middle of writing. Nothing is recorded; it only says the session is still in use.
 * The 12-hour limit on any session is unchanged.
 */
export async function stillWritingAction(): Promise<boolean> {
  return !!(await currentUser());
}

/** DC-21: saves what is written, then adds a form to the SOP from its title. */
export async function addFormWhileWritingAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(paths(code), async (store, user) => {
    await keep(store, user, issueId, form);
    const made = addForm(store, user, issueId, text(form, "formTitle"));
    return `${made.code} ${made.title} is added.`;
  });
}

/**
 * DC-23: reads an SOP (or a form) from a Word file and gives its text back to the page, to be checked and saved.
 * Nothing is saved or recorded here: the save that follows records the file's name and fingerprint.
 */
export async function importWordAction(code: string, issueId: number, _: ImportState, form: FormData): Promise<ImportState> {
  const at = Date.now();
  try {
    const user = await currentUser();
    if (!user) return { ok: false, message: "Your session has ended. Sign in again; what you wrote is kept in this browser.", at };
    const store = db();
    const doc = getDocument(store, code);
    if (!doc || !canWriteSop(store, user, issueId) || getIssue(store, issueId)?.document_id !== doc.id) throw new AegisError("Only Document Control or the author can write this document.");
    const file = form.get("wordFile");
    if (!(file instanceof File) || !file.size) throw new AegisError("Choose the Word file (.docx) first.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = wordFileName(file.name);
    const read = doc.type === "Form" ? formFromWord(bytes, name, doc.title) : sopFromWord(bytes, name);
    const missing = read.notFound.length ? ` Not in the file: ${read.notFound.join(", ")}.` : "";
    return { ok: true, message: `Read from ${name}: ${read.found.join(", ")}.${missing} Check each section, then press Save. Nothing is saved until you do.`, at, read };
  } catch (error) {
    return { ok: false, message: publicMessage(error), at };
  }
}

/** DC-20 while writing: saves what is written, then corrects this issue's line in the change history. */
export async function correctLineWhileWritingAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(paths(code), async (store, user) => {
    await keep(store, user, issueId, form);
    correctChangeSummary(store, user, issueId, text(form, "summary"), text(form, "reason"));
    const issue = getIssue(store, issueId)!;
    if (issue.status === "in_review" && draftSource(store, issue) === "text") await remake(store, user, issueId);
    return "What is written is saved, and the line in the change history is corrected. The old wording stays in the audit trail.";
  });
}
