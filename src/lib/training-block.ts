import type { Db } from "./store/db.ts";
import { cairoDay, showDate } from "./time.ts";

/**
 * TR-20: nobody signs a step done under an SOP while their training on that SOP is overdue (EU GMP Chapter 2, 2.11:
 * people are trained in the procedures they carry out). Overdue is as on the list of overdue training (TR-09): open,
 * and its due day has passed. Training not yet due blocks nothing, so a new issue does not stop work in its first days.
 */

/** The SOP each signed step is done under, by the record it signs. */
export const SIGNED_UNDER: Record<string, string> = {
  deviation: "QAS006",
  capa: "QAS007",
  change: "QAS008",
  complaint: "QAS009",
  recall: "QAS010",
  audit: "QAS011",
  "audit-plan": "QAS011",
  release: "QAS012",
  nonconformance: "QAS012",
};

export type LateTraining = { title: string; due_on: string };

/** The person's overdue training on the SOP a signed step of this record is done under, the oldest first. */
export function lateTraining(db: Db, userId: number, entity: string, today = cairoDay()): LateTraining[] {
  const code = SIGNED_UNDER[entity];
  if (!code) return [];
  return db.prepare(
    `SELECT t.title, t.due_on FROM training t JOIN documents d ON d.id = t.document_id
     WHERE t.user_id = ? AND t.status = 'open' AND t.due_on < ? AND d.code = ? ORDER BY t.due_on, t.id`,
  ).all(userId, today, code) as LateTraining[];
}

/** What the person is told: the training, the day it was due, and where to do it. */
export function lateTrainingText(rows: LateTraining[]): string {
  const list = rows.map((r) => `${r.title}, due ${showDate(r.due_on)}`).join("; ");
  return `You cannot sign this until your overdue training is done: ${list}. Complete it under Training, then sign.`;
}
