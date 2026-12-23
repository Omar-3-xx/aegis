"use server";

import { arabicOf } from "@/lib/arabic";
import { getDocument, getIssue } from "@/lib/documents";
import { publicMessage } from "@/lib/errors";
import { noteViewed } from "@/lib/navigator";
import { recordPackReview, stageOf } from "@/lib/pack";
import { afterReview, answerNote, changeNote, deleteNote, recordReading, writeNote, type Note, type NoteInput } from "@/lib/review-notes";
import type { Db } from "@/lib/store/db";
import type { User } from "@/lib/users";
import { act } from "@/server/act";
import { currentUser, db } from "@/server/context";
import { langOf } from "@/server/lang";

/** What a comment is answered with. Nothing on the page is loaded again: whoever writes keeps their place in the text. */
export type Said<T> = { ok: true; value: T } | { ok: false; message: string };
async function quietly<T>(work: (store: Db, user: User) => T): Promise<Said<T>> {
  let say = (said: string) => said;
  try {
    const user = await currentUser();
    if (!user) return { ok: false, message: "Your session has ended. Sign in again in another window: what you wrote is kept in this browser." };
    if ((await langOf(user)) === "ar") say = (said) => arabicOf(said) ?? said;
    return { ok: true, value: work(db(), user) };
  } catch (error) {
    return { ok: false, message: say(publicMessage(error)) };
  }
}

/** DC-40: a reviewer's own comment on a line, or on the whole document, written or changed. Nobody else sees it before it is sent. */
export async function saveNoteAction(issueId: number, noteId: number | null, input: NoteInput): Promise<Said<Note>> {
  return quietly((store, user) => (noteId === null ? writeNote(store, user, issueId, input) : changeNote(store, user, noteId, input.comment)));
}
export async function dropNoteAction(noteId: number): Promise<Said<true>> {
  return quietly((store, user) => (deleteNote(store, user, noteId), true as const));
}

/** DC-41: the author's answer to one comment: changed, or not changed and why. */
export async function answerNoteAction(noteId: number, kind: "changed" | "no_change", words: string): Promise<Said<Note>> {
  return quietly((store, user) => answerNote(store, user, noteId, kind, words));
}

/** DC-11: the text was opened on its pages by the person asked to review it. */
export async function readingAction(issueId: number): Promise<void> {
  await quietly((store, user) => {
    const issue = getIssue(store, issueId);
    if (issue && recordReading(store, user, issueId)) noteViewed(store, user, issue.document_id);
  });
}

/** DC-06: the answer on everything reviewed together, with every comment that was written. `to` is where its reviewer goes on. */
export async function sendReviewAction(code: string, reviewId: number, outcome: "comments" | "no_comments", read: string): Promise<{ ok: boolean; message: string; to: string }> {
  let to = `/documents/${code}`;
  const state = await act([`/documents/${code}`, "/documents", "/"], (store, user) => {
    const issue = recordPackReview(store, user, reviewId, outcome === "comments" ? "comments" : "no_comments", "", read);
    to = afterReview(store, user, getDocument(store, code)!) ?? "/";
    const now = issue.status === "draft" ? "back" : stageOf(store, issue);
    return `Your review is recorded.${now === "back" ? " Everyone has answered, and it went back to its author with the comments." : now === "sign" ? " Everyone has answered, and it goes to its signature." : ""}`;
  });
  return { ok: !!state?.ok, message: state?.message ?? "", to };
}
