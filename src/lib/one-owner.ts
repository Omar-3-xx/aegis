import { mayWrite } from "./issue-manager.ts";
import type { Db } from "./store/db.ts";
import { CAN, getUser, has, type User } from "./users.ts";

/**
 * GEN-14: a piece of work stands before one person. What a role may do used to stand on the list of everyone with that
 * role, so three people read one line and each thought another had it. Now one of them has it, and the others read who
 * has it and since when. Nobody loses a right by it: whoever may take the step still may, from the record itself.
 */
type Right = keyof typeof CAN;

/** Whose work it may be, and who comes first among them. */
export type Hands = {
  /** Everyone with this right... */
  right?: Right;
  /** ...and these people by name. */
  people?: (number | null | undefined)[];
  /** The step's own rule on who may take it, asked again for each of them: who wrote a thing never approves it. */
  when?: (person: User) => boolean;
  /** Whose it is before anyone else's: who follows the record, or was named for the step. */
  first?: (number | null | undefined)[];
  /** The record it is about, as the audit trail names it: next comes whoever worked on it last. */
  on?: [entity: string, ref: string];
};

export type Owner = { id: number; name: string };

/** One reading of the people and of what was passed on, kept while one list is made. */
export type Desk = {
  /** Everyone who may take it, whoever comes first standing first. */
  hands: (h: Hands) => User[];
  /** Who has this shared work: whoever it was passed to last, or who comes first. Nobody when nobody can take it. */
  whose: (key: string, h: Hands) => { owner: User | null; able: User[]; pass: Pass | null };
  lastPass: (item: string, holderId: number | null) => Pass | null;
  /** Whether a person's own work can wait with this one: they may take it, and can sign in as well as the person or another. */
  takes: (h: Hands | undefined, to: number, holder: User) => boolean;
  /** Whether this person passed this shared work on, however many have had it since. */
  passedBy: (item: string, userId: number) => boolean;
};

/** What the audit trail calls work changing hands. It is no work on the record, so it never makes anyone the last to work on it. */
export const PASSED_ON = "Work passed on";
export const GIVEN_BACK = "Work given back";

export type Pass = { id: number; item: string; holder_id: number | null; by_id: number; by_name: string; to_id: number; to_name: string; reason: string; at: string };

const PASSES = `SELECT p.id, p.item, p.holder_id, p.by_id, b.name AS by_name, p.to_id, t.name AS to_name, p.reason, p.at
  FROM work_passes p JOIN users b ON b.id = p.by_id JOIN users t ON t.id = p.to_id`;

/** The last word on who has a piece of work that was passed on: shared work by its key, a person's own by its key and theirs. */
export function lastPass(db: Db, item: string, holderId: number | null): Pass | null {
  return (db.prepare(`${PASSES} WHERE p.item = ? AND p.holder_id IS ? ORDER BY p.id DESC LIMIT 1`).get(item, holderId) as Pass | undefined) ?? null;
}

/** GEN-15: this person said that their own work is not theirs, and it waits with whoever gave it to them, who can still act. */
export function givenBack(db: Db, item: string, holderId: number, right: Right): (Pass & { to: User }) | null {
  const pass = lastPass(db, item, holderId);
  if (!pass || pass.by_id !== holderId) return null;
  const [to, holder] = [getUser(db, pass.to_id), getUser(db, holderId)];
  return to && holder && openDesk(db).takes({ right }, to.id, holder) ? { ...pass, to } : null;
}

/** What others gave back to this person and nobody has answered since. The work itself is read again by the list. */
export function passedTo(db: Db, userId: number): Pass[] {
  return db.prepare(
    `${PASSES} WHERE p.to_id = ? AND p.holder_id IS NOT NULL AND p.holder_id <> p.to_id
       AND p.id = (SELECT MAX(x.id) FROM work_passes x WHERE x.item = p.item AND x.holder_id = p.holder_id) ORDER BY p.id`,
  ).all(userId) as Pass[];
}

/** They have a password, and their account is not locked. */
export const signsIn = (u: User) => !!u.has_password && !u.locked;

export function openDesk(db: Db): Desk {
  const people = new Map<number, User | null>();
  const person = (id: number) => {
    if (!people.has(id)) people.set(id, getUser(db, id));
    return people.get(id) ?? null;
  };
  const holders = new Map<Right, number[]>();
  const holding = (right: Right) => {
    if (!holders.has(right)) {
      holders.set(right, (db.prepare(`SELECT DISTINCT user_id AS id FROM user_roles WHERE role IN (${CAN[right].map(() => "?").join(", ")}) ORDER BY user_id`).all(...CAN[right]) as { id: number }[]).map((r) => r.id));
    }
    return holders.get(right)!;
  };

  const hands = (h: Hands): User[] => {
    const named = (h.people ?? []).filter((id): id is number => typeof id === "number");
    const ids = [...new Set([...named, ...(h.right ? holding(h.right) : [])])];
    const able = ids.map(person).filter((u): u is User => !!u && mayWrite(u) && (named.includes(u.id) || (!!h.right && has(u, ...CAN[h.right]))) && (!h.when || h.when(u)));
    if (able.length < 2) return able;
    const last = new Map<number, number>();
    if (h.on) {
      for (const r of db.prepare(`SELECT actor_id AS id, MAX(seq) AS seq FROM audit_events WHERE entity = ? AND entity_ref = ? AND action NOT IN (?, ?) AND actor_id IN (${able.map(() => "?").join(", ")}) GROUP BY actor_id`).all(...h.on, PASSED_ON, GIVEN_BACK, ...able.map((u) => u.id)) as { id: number; seq: number }[]) last.set(r.id, r.seq);
    }
    const first = (h.first ?? []).filter((id): id is number => typeof id === "number");
    const rank = (u: User) => [
      // Someone who cannot sign in is given nothing while another can take it.
      signsIn(u) ? 0 : 1,
      first.includes(u.id) ? first.indexOf(u.id) : first.length,
      -(last.get(u.id) ?? 0),
      // The role the step is written for comes before one that may take it too (AC-07).
      h.right && has(u, ...CAN[h.right]) ? CAN[h.right].findIndex((r) => u.roles.includes(r)) : 9,
      u.id,
    ];
    return able.map((u) => ({ u, r: rank(u) })).sort((a, b) => a.r.map((v, i) => v - b.r[i]).find((d) => d !== 0) ?? 0).map((x) => x.u);
  };

  // Most lists have nothing that was passed on, so the table is asked once for whether it holds anything.
  let passes: boolean | null = null;
  const last = (item: string, holderId: number | null) => {
    passes ??= !!db.prepare("SELECT 1 FROM work_passes LIMIT 1").get();
    return passes ? lastPass(db, item, holderId) : null;
  };
  const whose = (key: string, h: Hands) => {
    const able = hands(h);
    const pass = last(key, null);
    // Work passed to someone who cannot sign in, now or since, goes to the next one until they can.
    const given = pass && able.find((u) => u.id === pass.to_id && (signsIn(u) || !able.some(signsIn)));
    return { able, pass, owner: given || able[0] || null };
  };
  const takes = (h: Hands | undefined, to: number, holder: User) => {
    const able = h ? hands(h) : [];
    const one = able.find((u) => u.id === to);
    return !!one && (signsIn(one) || ![holder, ...able].some(signsIn));
  };
  const passedBy = (item: string, userId: number) => !!last(item, null) && !!db.prepare("SELECT 1 FROM work_passes WHERE item = ? AND holder_id IS NULL AND by_id = ? LIMIT 1").get(item, userId);
  return { hands, whose, lastPass: last, takes, passedBy };
}
