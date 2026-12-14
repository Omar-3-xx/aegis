"use server";

import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import {
  attachDraftFile, attachEffectiveCopy, attachWordSource, cancelDocument, correctChangeSummary, createDocument, getIssue, openRevision, recordApproval, recordPeriodicReview, recordReview, returnToDraft, sendForReview,
  type DocType, type Retention,
} from "@/lib/documents";
import { approvedPaperText, makeEffectiveCopy } from "@/lib/sop-text";
import { dataDir } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import { actorOf } from "@/lib/users";
import { sopPaperHtml } from "@/paper/paper";
import { printPdf } from "@/paper/print";
import { act, id, text, upload, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";
import { keepUpload } from "@/server/files";

const page = (code: string) => [`/documents/${code}`, "/documents", "/"];

export async function createDocumentAction(_: ActState, form: FormData): Promise<ActState> {
  let code = "";
  const state = await act("/documents", (store, user) => {
    const made = createDocument(store, user, {
      type: text(form, "type") as DocType,
      department: text(form, "department"),
      parentCode: text(form, "parent") || undefined,
      title: text(form, "title"),
      processOwner: text(form, "owner"),
      retention: text(form, "retention") as Retention,
      authorId: id(form, "author"),
      requestRef: text(form, "request"),
      changeSummary: text(form, "summary"),
    });
    code = made.document.code;
    return `${code} created as issue 01, Draft.`;
  });
  if (state?.ok) redirect(`/documents/${code}`);
  return state;
}

export async function attachAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    attachDraftFile(store, user, issueId, await keepUpload(store, upload(form, "file"), "pdf"));
    return "The draft PDF is attached.";
  });
}

/** DC-20: correct the issue's line in the change history while it is Draft or In Review. */
export async function changeSummaryAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act([...page(code), `/documents/${code}/write`], (store, user) => {
    correctChangeSummary(store, user, issueId, text(form, "summary"), text(form, "reason"));
    return "The change summary is corrected. The old wording stays in the audit trail.";
  });
}

/** DC-18: the Word source an uncontrolled Word copy is made from. */
export async function attachWordAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    attachWordSource(store, user, issueId, await keepUpload(store, upload(form, "file"), "docx"));
    return "The Word source is attached. Word copies are made from it, marked Uncontrolled copy on every page.";
  });
}

export async function sendForReviewAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), (store, user) => {
    sendForReview(store, user, issueId, form.getAll("reviewer").map(Number));
    return "Sent for review. Each reviewer sees it on their home screen.";
  });
}

export async function reviewAction(code: string, reviewId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), (store, user) => {
    const outcome = text(form, "outcome") === "comments" ? "comments" : "no_comments";
    recordReview(store, user, reviewId, outcome, text(form, "comments"));
    return "Your review is recorded.";
  });
}

export async function returnAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), (store, user) => {
    returnToDraft(store, user, issueId, text(form, "reason"));
    return "Returned to Draft.";
  });
}

export async function approvalAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    const scanHash = await keepUpload(store, upload(form, "scan"), "pdf-or-image");
    recordApproval(store, user, issueId, { approverId: id(form, "approver"), approvedOn: text(form, "approvedOn"), effectiveDate: text(form, "effective"), scanHash });
    const done = "Approval recorded. Training is assigned and the issue becomes Effective on its effective date.";
    const issue = getIssue(store, issueId);
    if (!issue || !approvedPaperText(store, issue)) return done;
    // DC-19: the SOP was written in AEGIS, so its paper is made again from the approved text and says Effective.
    try {
      await effectiveCopy(store, user, issueId);
      return `${done} The Effective copy of the paper is made: it is the copy people open.`;
    } catch (e) {
      return `${done} The Effective copy could not be made yet (${e instanceof Error ? e.message : "the printer did not answer"}): make it from this page.`;
    }
  });
}

const effectiveCopy = (store: Parameters<typeof makeEffectiveCopy>[0], user: Parameters<typeof makeEffectiveCopy>[1], issueId: number) =>
  makeEffectiveCopy(store, user, issueId, dataDir(), (facts, t, savedAt) => sopPaperHtml(facts, t, showTime(savedAt)), printPdf);

/** DC-19: adds the Effective copy of an approved paper that was uploaded, not written in AEGIS. */
export async function attachEffectiveAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    attachEffectiveCopy(store, user, issueId, await keepUpload(store, upload(form, "file"), "pdf"));
    return "The Effective copy is attached. It is the copy people open; the approved draft and the signed original are unchanged.";
  });
}

/** DC-19: makes the Effective copy of an approved SOP written in AEGIS (for an issue approved before 1.5.2, or a retry). */
export async function effectiveCopyAction(code: string, issueId: number, _: ActState, _form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    await effectiveCopy(store, user, issueId);
    return "The Effective copy is made from the approved text. It says Effective and is the copy people open; the approved draft and the signed original are unchanged.";
  });
}

export async function revisionAction(code: string, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), (store, user) => {
    const issue = openRevision(store, user, code, id(form, "author"), text(form, "summary"));
    return `Issue ${String(issue.issue_no).padStart(2, "0")} opened as Draft.`;
  });
}

export async function periodicAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), (store, user) => {
    const revise = text(form, "outcome") === "revise";
    recordPeriodicReview(store, user, issueId, revise ? "revise" : "no_change", text(form, "note"));
    return revise ? "Recorded. A new issue is open as Draft for the changes." : "Recorded: reviewed, no change. The next review date moved on.";
  });
}

export async function cancelAction(code: string, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), (store, user) => {
    cancelDocument(store, user, code, text(form, "request"), text(form, "justification"));
    return `${code} is cancelled. Its code is retired and will never be given again.`;
  });
}

/** AT-01: a printed list is recorded like any other print. */
export async function recordListPrint(what: string) {
  const user = await currentUser();
  if (!user) return;
  audit(db(), actorOf(user), { action: "List printed", entity: "report", ref: what, summary: `${user.name} printed the ${what}.` });
}
