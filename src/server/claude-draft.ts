"use server";

import { draftChecklist } from "@/lib/audit-check";
import { startChecking } from "@/lib/claude-advice";
import type { Draft } from "@/lib/claude-draft";
import { publicMessage } from "@/lib/errors";
import { draftIssueConclusion } from "@/lib/issue-draft";
import type { Kind } from "@/lib/quality-record";
import { draftConclusion, draftReply, draftRootCause } from "@/lib/record-draft";
import { draftReviewNote, draftYearSummary, type Review } from "@/lib/review-draft";
import { askClaude, hasClaude, type Ask } from "@/lib/sop-reader";
import type { Db } from "@/lib/store/db";
import { draftSummary } from "@/lib/summary-draft";
import { suggestQuestions, type Suggestions } from "@/lib/test-draft";
import { whatIsThis, type WhatItIs } from "@/lib/what-is-this";
import type { User } from "@/lib/users";
import { currentUser, db } from "./context";

type Failed = { ok: false; message: string; at: number };
export type DraftState = ({ ok: true } & Draft & { at: number }) | Failed | null;
export type SuggestState = ({ ok: true } & Suggestions & { at: number }) | Failed | null;

/**
 * The drafts of wave 2 (GEN-10). Each runs the rule's own rights check for the person signed in; nothing is saved, the
 * words go to that person's own form, and what left the server is in the audit trail. A draft counts with the checks:
 * one at a time for each person, thirty an hour.
 */
async function drafting<T extends object>(run: (store: Db, user: User, ask: Ask | null) => Promise<T>): Promise<({ ok: true } & T & { at: number }) | Failed> {
  const at = Date.now();
  try {
    const user = await currentUser();
    if (!user) return { ok: false, message: "Your session has ended. Sign in again.", at };
    const done = startChecking(user.id);
    try {
      return { ok: true, ...(await run(db(), user, hasClaude() ? askClaude : null)), at };
    } finally {
      done();
    }
  } catch (error) {
    return { ok: false, message: publicMessage(error), at };
  }
}

/** TR-23: questions for a draft training test. */
export async function suggestQuestionsAction(testId: number): Promise<SuggestState> {
  return drafting((store, user, ask) => suggestQuestions(store, user, testId, ask));
}

/** DC-30: the line of an issue in the change history, from what changed since the Effective issue. */
export async function draftSummaryAction(issueId: number): Promise<DraftState> {
  return drafting((store, user, ask) => draftSummary(store, user, issueId, ask));
}

/** DV-13: the questions of a root-cause analysis, for "How it was investigated". */
export async function draftRootCauseAction(recordId: number): Promise<DraftState> {
  return drafting((store, user, ask) => draftRootCause(store, user, recordId, ask));
}

/** GEN-11: the conclusion of a deviation, complaint, nonconformance report or CAPA at its closure. */
export async function draftConclusionAction(kind: Kind, recordId: number): Promise<DraftState> {
  return drafting((store, user, ask) => draftConclusion(store, user, kind, recordId, ask));
}

/** GEN-11: what the answer to the complainant says. */
export async function draftReplyAction(recordId: number): Promise<DraftState> {
  return drafting((store, user, ask) => draftReply(store, user, recordId, ask));
}

/** GEN-11: the note of a monthly log review, from the figures it keeps. */
export async function draftReviewAction(which: Review): Promise<DraftState> {
  return drafting((store, user, ask) => draftReviewNote(store, user, which, ask));
}

/** GEN-11: the yearly summary of audits, from the year's figures. */
export async function draftYearSummaryAction(year: number): Promise<DraftState> {
  return drafting((store, user, ask) => draftYearSummary(store, user, year, ask));
}

/** AU-13: the checklist of an audit, from its preparation. */
export async function draftChecklistAction(recordId: number): Promise<DraftState> {
  return drafting((store, user, ask) => draftChecklist(store, user, recordId, ask));
}

/** IM-12: the conclusion of an issue that may be cleared. */
export async function draftIssueConclusionAction(issueId: number): Promise<DraftState> {
  return drafting((store, user, ask) => draftIssueConclusion(store, user, issueId, ask));
}

export type WhatState = ({ ok: true } & WhatItIs & { at: number }) | Failed | null;

/** GEN-12: which log what a person describes belongs in, and a title for it. */
export async function whatIsThisAction(words: string): Promise<WhatState> {
  return drafting((store, user, ask) => whatIsThis(store, user, String(words ?? ""), ask));
}
