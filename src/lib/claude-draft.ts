import { AegisError, recordEvent } from "./audit.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import { actorOf, type User } from "./users.ts";

/**
 * Wave 2 of "AEGIS - Where Claude can help": the owner's "Build wave 2" of 20 December 2026, his yes to Claude drafting
 * words for a person to check (GEN-10). Claude drafts and never saves. A draft goes only into the person's own box on
 * their own form, marked until they change it; nothing is kept until they press the form's own button, and from then the
 * words are theirs: they are the author, and the record says that Claude drafted them, with the model.
 *
 * As in wave 1, only the named fields are sent, never a person's name or contact (Law 151 of 2020), and Claude sees only
 * what the person may see. Without the key every box is typed by hand, as before.
 */

/** What a draft gives back: the words for each named box of the form, and short notes for the person. */
export type Draft = { values: Record<string, string>; notes: string[] };

export const draftClip = (v: unknown, n: number) => String(v ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);

/** Asks Claude for a JSON draft of the given shape; a reply that is not one is said plainly. */
export async function draftJson<T>(ask: Ask, request: { system: string; content: unknown[]; schema: object }): Promise<T> {
  try {
    return JSON.parse(await ask({ ...request, task: "draft" })) as T;
  } catch (error) {
    if (error instanceof AegisError) throw error;
    if (error instanceof SyntaxError) throw new AegisError("Claude's draft could not be read. Draft again.");
    throw error;
  }
}

/** Without the key there is nothing to draft with: the person writes the box, as before. */
export function needClaude(ask: Ask | null): Ask {
  if (!ask) throw new AegisError("Drafting needs Claude's key on this server (ANTHROPIC_API_KEY). Write it yourself, as before.");
  return ask;
}

/** What left the server is in the audit trail: who asked Claude to draft what, and that nothing was saved. */
export function noteDrafting(db: Db, user: User, entity: string, ref: string, what: string) {
  recordEvent(db, actorOf(user), { action: "Drafted with Claude", entity, ref, summary: `${user.name} asked Claude to draft ${what}. Nothing was saved: the draft went to ${user.name}'s own form.` });
}

/**
 * GEN-10: the words a record keeps when its person saved a box Claude drafted. `model` is null when they wrote it all
 * themselves, and then nothing is said.
 */
export function draftedSaid(model: string | null, user: Pick<User, "name">, what: string): string {
  return model ? `${what.charAt(0).toUpperCase()}${what.slice(1)} was drafted by Claude (${model}); ${user.name} read it, edited it as needed and saved it.` : "";
}

/** The same, for the after of an audit record. */
export const draftedAfter = (model: string | null) => (model ? { drafted_with: `Claude (${model})` } : {});

/** A journal entry's words, with the line that says Claude drafted them when it did (GEN-10). */
export const withDrafted = (detail: string, model: string | null, user: Pick<User, "name">, what: string) => (model ? `${detail}\n\n${draftedSaid(model, user, what)}` : detail);
