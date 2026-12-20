"use server";

import { checkAuditReport } from "@/lib/audit-check";
import { checkChangeReach } from "@/lib/change-check";
import { catchUp } from "@/lib/issue-draft";
import { startChecking, type Advice } from "@/lib/claude-advice";
import { checkCapaPlan } from "@/lib/capa-check";
import { publicMessage } from "@/lib/errors";
import { similarRecords } from "@/lib/similar-records";
import { checkMatrix, checkSop } from "@/lib/sop-check";
import { checkTest } from "@/lib/test-draft";
import { askClaude, hasClaude } from "@/lib/sop-reader";
import type { Db } from "@/lib/store/db";
import type { User } from "@/lib/users";
import { currentUser, db } from "./context";

export type AdviceState = ({ ok: true } & Advice & { at: number }) | { ok: false; message: string; at: number } | null;

/**
 * The checks of wave 1 (DC-29, TR-21, CA-09, GEN-09) and wave 2 (TR-24, CC-10, AU-13, GEN-12). Each runs the rule's own
 * rights check for the person signed in; nothing is saved or changed, and what left the server is in the audit trail.
 */
async function check(run: (store: Db, user: User) => Promise<Advice>): Promise<AdviceState> {
  const at = Date.now();
  try {
    const user = await currentUser();
    if (!user) return { ok: false, message: "Your session has ended. Sign in again.", at };
    const done = startChecking(user.id);
    try {
      return { ok: true, ...(await run(db(), user)), at };
    } finally {
      done();
    }
  } catch (error) {
    return { ok: false, message: publicMessage(error), at };
  }
}

const claude = () => (hasClaude() ? askClaude : null);

export async function checkSopAction(issueId: number): Promise<AdviceState> {
  return check((store, user) => checkSop(store, user, issueId, claude()));
}

export async function checkMatrixAction(): Promise<AdviceState> {
  return check((store, user) => checkMatrix(store, user, claude()));
}

export async function checkCapaPlanAction(recordId: number): Promise<AdviceState> {
  return check((store, user) => checkCapaPlan(store, user, recordId, claude()));
}

export async function similarRecordsAction(recordId: number): Promise<AdviceState> {
  return check((store, user) => similarRecords(store, user, recordId, claude()));
}

export async function checkTestAction(testId: number): Promise<AdviceState> {
  return check((store, user) => checkTest(store, user, testId, claude()));
}

export async function checkChangeReachAction(recordId: number): Promise<AdviceState> {
  return check((store, user) => checkChangeReach(store, user, recordId, claude()));
}

export async function checkAuditReportAction(recordId: number): Promise<AdviceState> {
  return check((store, user) => checkAuditReport(store, user, recordId, claude()));
}

export async function catchUpAction(issueId: number): Promise<AdviceState> {
  return check((store, user) => catchUp(store, user, issueId, claude()));
}
