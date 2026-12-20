import { AegisError, recordEvent } from "./audit.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import { actorOf, type User } from "./users.ts";

/**
 * Wave 1 of "AEGIS - Where Claude can help" (the owner's word, 20 December 2026): Claude checks beside a person and
 * saves nothing. DC-29 checks an SOP before its review, TR-21 the training matrix against it, CA-09 a CAPA plan against
 * its cause, and GEN-09 finds the records that describe the same problem. GEN-08, a report filled from a file, is
 * GEN-07's reader on three more forms.
 *
 * Every check keeps the eight rules of that paper. Claude never saves, signs or decides: what it says is a list for the
 * person, who does what they always did. AEGIS checks first what it can itself (the register, the matrix, the records)
 * and lists every point; Claude reads only what a code cannot, and AEGIS keeps a point of Claude's only where it can see
 * what the point is about (an action that exists, a word that is in the text, a record this person may open). Only the
 * named fields are sent, never a person's name or contact (Law 151 of 2020). Claude sees only what the person may see.
 * Without the key, AEGIS's own checks still run and the screen says so.
 */

export type Point = { where: string; text: string; by: "AEGIS" | "Claude"; href?: string };
/** The points, and a line about Claude's part when it could not run (no key, busy, declined). */
export type Advice = { points: Point[]; note: string };

/** A point said by AEGIS itself. */
export const aegis = (where: string, text: string, href?: string): Point => ({ where, text, by: "AEGIS", ...(href ? { href } : {}) });
/** A point Claude made, cut to a readable length. */
export const fromClaude = (where: string, text: string, href?: string): Point => ({ where: clip(where, 120), text: clip(text, 400), by: "Claude", ...(href ? { href } : {}) });

export const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Asks Claude for a JSON answer of the given shape; a reply that is not one is said plainly. */
export async function askJson<T>(ask: Ask, request: { system: string; content: unknown[]; schema: object }): Promise<T> {
  try {
    return JSON.parse(await ask({ ...request, task: "check" })) as T;
  } catch (error) {
    if (error instanceof AegisError) throw error;
    if (error instanceof SyntaxError) throw new AegisError("Claude's answer could not be read. Check again.");
    throw error;
  }
}

/**
 * Runs Claude's part of a check after AEGIS's own. Without the key (`ask` null) or when Claude cannot answer, AEGIS's
 * points still stand and the note says why Claude's part is missing.
 */
export async function withClaude(ask: Ask | null, own: Point[], claude: (ask: Ask) => Promise<Point[]>): Promise<Advice> {
  if (!ask) return { points: own, note: "Claude's part of this check needs its key on this server (ANTHROPIC_API_KEY). AEGIS's own checks are listed." };
  try {
    return { points: [...own, ...(await claude(ask))], note: "" };
  } catch (error) {
    if (error instanceof AegisError) return { points: own, note: `${error.message} AEGIS's own checks are listed.` };
    throw error;
  }
}

/**
 * What left the server is in the audit trail: who asked, about what, and that nothing was saved. Written only when
 * Claude was asked.
 */
export function noteAsked(db: Db, user: User, entity: string, ref: string, what: string) {
  recordEvent(db, actorOf(user), { action: "Checked with Claude", entity, ref, summary: `${user.name} asked Claude to check ${what}. Nothing was saved or changed.` });
}

// ── How often one person may check ──

const checking = new Set<number>();
const checked = new Map<number, number[]>();
export const CHECKS_PER_HOUR = 30;

/** One check at a time for each person, and at most 30 an hour. Returns what to call when the check is over. */
export function startChecking(userId: number, now = Date.now()): () => void {
  if (checking.has(userId)) throw new AegisError("A check is still running. Wait for it to finish.");
  const recent = (checked.get(userId) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= CHECKS_PER_HOUR) throw new AegisError(`That is ${CHECKS_PER_HOUR} checks in the last hour. Check again later.`);
  checked.set(userId, [...recent, now]);
  checking.add(userId);
  return () => checking.delete(userId);
}
