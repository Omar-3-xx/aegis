import { AegisError, audit } from "./audit.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, nowIso } from "./time.ts";
import { lateTraining, lateTrainingText } from "./training-block.ts";
import { actorOf, confirmIdentity, type User } from "./users.ts";

/**
 * Electronic signatures (AC-12; 21 CFR Part 11, 11.50 and 11.200; Annex 11, clause 14). Every approval, decision and
 * closure of a quality record is signed: the person enters their own password again at that moment, and the change
 * is kept in one step with a signature record that names the signer, the time and what the signature means.
 *
 * The domain function of each such step begins with `signature(db, user)`, which refuses unless it runs inside
 * `signed()`. No screen, and no other code, can make the change without the password.
 */
type Open = { db: Db; userId: number; meaning: { entity: string; ref: string; meaning: string } | null };
let current: Open | null = null;

/** Checks the password, then runs the signed step and its signature record together, or neither. */
export async function signed<T>(db: Db, user: User, password: string, work: () => T, now = Date.now()): Promise<T> {
  if (!password) throw new AegisError("Enter your own password to sign.");
  if (!(await confirmIdentity(db, user, password, now))) throw new AegisError("That password is not right. Nothing was signed.");
  return tx(db, () => {
    const outer = current;
    const mine: Open = { db, userId: user.id, meaning: null };
    current = mine;
    try {
      const out = work();
      if (out instanceof Promise) throw new AegisError("A signed step finishes at once.");
      if (!mine.meaning) throw new AegisError("This step is not one that is signed.");
      // TR-20: not while the signer's training on the SOP this step is done under is overdue. Nothing is kept.
      const late = lateTraining(db, user.id, mine.meaning.entity, cairoDay(now));
      if (late.length) throw new AegisError(`${lateTrainingText(late)} Nothing was signed.`);
      const at = nowIso(now);
      db.prepare("UPDATE users SET failed_attempts = 0 WHERE id = ?").run(user.id);
      audit(db, actorOf(user), {
        action: "Electronic signature", entity: mine.meaning.entity, ref: mine.meaning.ref,
        summary: `${user.name} signed with their own password: ${mine.meaning.meaning}.`,
        after: { signedBy: user.name, meaning: mine.meaning.meaning, signedAt: at },
      }, at);
      return out;
    } finally {
      current = outer;
    }
  });
}

/**
 * The first line of every signed step. Refuses unless the step runs inside `signed()` for this person, and gives back
 * the function that names what the signature means.
 */
export function signature(db: Db, user: Pick<User, "id">): (entity: string, ref: string, meaning: string) => void {
  const mine = current;
  if (!mine || mine.db !== db || mine.userId !== user.id) throw new AegisError("This step is signed. Enter your own password to sign it.");
  return (entity, ref, meaning) => {
    mine.meaning = { entity, ref, meaning };
  };
}
