"use server";

import { redirect } from "next/navigation";
import { AegisError, recordEvent } from "@/lib/audit";
import {
  attachDraftFile, attachEffectiveCopy, attachWordSource, cancelDocument, correctChangeSummary, correctTitle, deleteDraft, getIssue, openRevision, recordPeriodicReview,
  type DocType, type Retention,
} from "@/lib/documents";
import { addForm, assertReady, createWithForms, draftSource, packOf, recordPackApproval, recordPackReview, requestSigned, returnPack, sendPack, titlesOf, writtenForms } from "@/lib/pack";
import { approvedPaperText, canWriteSop, isWritten, makeEffectiveCopy, makeSopPdf, type SopFacts, type SopText } from "@/lib/sop-text";
import { dataDir, type Db } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import { actorOf, type User } from "@/lib/users";
import { countOf } from "@/lib/words";
import { sopPaperHtml } from "@/paper/paper";
import { printPdf } from "@/paper/print";
import { act, id, text, upload, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";
import { draftedWith } from "@/server/drafted";
import { keepUpload } from "@/server/files";

const page = (code: string) => [`/documents/${code}`, "/documents", "/"];

export async function createDocumentAction(_: ActState, form: FormData): Promise<ActState> {
  let next = "";
  const state = await act("/documents", (store, user) => {
    const made = createWithForms(store, user, {
      type: text(form, "type") as DocType,
      department: text(form, "department"),
      parentCode: text(form, "parent") || undefined,
      title: text(form, "title"),
      processOwner: text(form, "owner"),
      retention: text(form, "retention") as Retention,
      authorId: id(form, "author"),
      requestRef: requestSigned(text(form, "requested")),
      changeSummary: text(form, "summary"),
    }, titlesOf(text(form, "forms")));
    // The next thing to do is open at once: an SOP or a form opens on its writing page, anything else on its own page.
    next = `/documents/${made.document.code}${isWritten(made.document.type) && canWriteSop(store, user, made.issue.id) ? "/write" : ""}`;
    return `${made.document.code} created as issue 01, Draft.`;
  });
  if (state?.ok) redirect(next);
  return state;
}

export async function attachAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    attachDraftFile(store, user, issueId, await keepUpload(store, upload(form, "file"), "pdf"));
    return "The draft PDF is attached.";
  });
}

/** DC-21: the PDFs of an SOP's forms, chosen together and attached with one button. A form left empty stays as it is. */
export async function attachFormsAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    const chosen = packOf(store, getIssue(store, issueId)!.document_id).map((p) => ({ ...p, file: upload(form, `form-${p.issue.id}`) })).filter((p) => p.file);
    if (!chosen.length) throw new AegisError("Choose the PDF of at least one form.");
    for (const p of chosen) attachDraftFile(store, user, p.issue.id, await keepUpload(store, p.file, "pdf"));
    return `Attached: ${chosen.map((p) => p.doc.code).join(", ")}.`;
  });
}

/** DC-20: correct the issue's line in the change history while it is Draft or In Review. */
export async function changeSummaryAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act([...page(code), `/documents/${code}/write`], async (store, user) => {
    correctChangeSummary(store, user, issueId, text(form, "summary"), text(form, "reason"), draftedWith(form, "summary"));
    await refreshPaper(store, user, issueId);
    return "The change summary is corrected. The old wording stays in the audit trail.";
  });
}

/** DC-22: correct the title of a document that has never been approved. */
export async function correctTitleAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act([...page(code), `/documents/${code}/write`], async (store, user) => {
    correctTitle(store, user, issueId, text(form, "title"), text(form, "reason"));
    await refreshPaper(store, user, issueId);
    return "The title is corrected. The old title stays in the audit trail.";
  });
}

/** DC-18: the Word source an uncontrolled Word copy is made from. */
export async function attachWordAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    attachWordSource(store, user, issueId, await keepUpload(store, upload(form, "file"), "docx"));
    return "The Word source is attached. Word copies are made from it, marked Uncontrolled copy on every page.";
  });
}

/**
 * DC-19 and DC-21: one button sends the SOP and its forms. The PDF of an SOP written in AEGIS is made here, once, with
 * the reviewers' names already on it: no one has to make it, or make it again before it is signed.
 */
export async function sendForReviewAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    const reviewers = [...new Set(form.getAll("reviewer").map(Number))];
    assertReady(store, user, issueId, reviewers);
    if (draftSource(store, getIssue(store, issueId)!) === "text") await makeSopPdf(store, user, issueId, dataDir(), paper, printPdf, reviewers);
    // DC-25: a form written in AEGIS gets its paper here too, with the same reviewers on it.
    for (const f of writtenForms(store, issueId)) await makeSopPdf(store, user, f.issue.id, dataDir(), paper, printPdf, reviewers);
    const forms = sendPack(store, user, issueId, reviewers);
    return `Sent for review${forms.length ? `, with ${countOf(forms.length, "form or appendix", "forms and appendices")}` : ""}. Each reviewer sees it on their home screen.`;
  });
}

/** Once an issue is in review its paper is what gets signed, so any correction makes the paper again at once. */
async function refreshPaper(store: Db, user: User, issueId: number) {
  const issue = getIssue(store, issueId)!;
  if (issue.status === "in_review" && draftSource(store, issue) === "text") await makeSopPdf(store, user, issueId, dataDir(), paper, printPdf);
}

/** DC-21: a form of a Draft, from its title alone. */
export async function addFormAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), (store, user) => {
    const made = addForm(store, user, issueId, text(form, "formTitle"));
    return `${made.code} ${made.title} is added.`;
  });
}

export async function reviewAction(code: string, reviewId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), (store, user) => {
    const outcome = text(form, "outcome") === "comments" ? "comments" : "no_comments";
    recordPackReview(store, user, reviewId, outcome, text(form, "comments"));
    return "Your review is recorded.";
  });
}

export async function returnAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), (store, user) => {
    returnPack(store, user, issueId, text(form, "reason"));
    return "Open for changes again.";
  });
}

export async function approvalAction(code: string, issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(page(code), async (store, user) => {
    const scanHash = await keepUpload(store, upload(form, "scan"), "pdf-or-image");
    const pack = recordPackApproval(store, user, issueId, { approverId: id(form, "approver"), approvedOn: text(form, "approvedOn"), effectiveDate: text(form, "effective"), scanHash });
    const done = "Approval recorded. Training is assigned and the issue becomes Effective on its effective date.";
    // DC-19, DC-25: what was written in AEGIS (the SOP, its forms) is made again from the approved text and says Effective.
    const made = [{ id: issueId }, ...pack.map((p) => ({ id: p.issue.id }))].filter((p) => {
      const issue = getIssue(store, p.id);
      return !!issue && !!approvedPaperText(store, issue);
    });
    if (!made.length) return done;
    try {
      for (const p of made) await effectiveCopy(store, user, p.id);
      return `${done} The Effective copy of the paper is made${made.length > 1 ? ", for each one written in AEGIS" : ""}: it is the copy people open.`;
    } catch (e) {
      return `${done} The Effective copy could not be made yet (${e instanceof Error ? e.message : "the printer did not answer"}): make it from each page, under Details and history.`;
    }
  });
}

const paper = (facts: SopFacts, t: SopText, savedAt: string) => sopPaperHtml(facts, t, showTime(savedAt));
const effectiveCopy = (store: Db, user: User, issueId: number) => makeEffectiveCopy(store, user, issueId, dataDir(), paper, printPdf);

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

/** DC-24: deletes a draft that was never approved, with a reason; its record stays in the audit trail. */
export async function deleteDraftAction(code: string, _: ActState, form: FormData): Promise<ActState> {
  const state = await act(page(code), (store, user) => {
    const gone = deleteDraft(store, user, code, text(form, "reason"));
    return `${gone.map((d) => d.code).join(", ")} deleted.`;
  });
  if (state?.ok) redirect(`/documents?deleted=${encodeURIComponent(code)}`);
  return state;
}

/** AT-01: a printed list is recorded like any other print. */
export async function recordListPrint(what: string) {
  const user = await currentUser();
  if (!user) return;
  recordEvent(db(), actorOf(user), { action: "List printed", entity: "report", ref: what, summary: `${user.name} printed the ${what}.` });
}
