import { AegisError, requireReason } from "./audit.ts";
import { mayWrite } from "./issue-manager.ts";
import { oneOf, worker, words } from "./issue-setup.ts";
import { getRecord, KIND, openRecordFor, runs, tell, type Kind } from "./quality-record.ts";
import { tx, type Db } from "./store/db.ts";
import { addMonths, cairoMinute, fromCairo, nowIso, showTime } from "./time.ts";
import { actorOf, type User } from "./users.ts";

/**
 * What a recall (QAS010) and a complaint (QAS009) have in common beyond every quality record: a team with parts, steps
 * written with the moment they were really taken, and duties measured against the clock.
 */
export const PARTS = { quality: "Quality", maker: "Toll Manufacturing", regulatory: "Regulatory Affairs", store: "The store", sales: "Sales and marketing", pv: "Pharmacovigilance" } as const;
export type Part = keyof typeof PARTS;
export type Member = { id: number; part: Part; user_id: number; name: string; active: number };

/** One thing the record still owes, or has done: by when, when it was done, and whether that was in time. */
export type Duty = {
  key: string; what: string; part: Part | "approver"; due: string | null;
  /** The latest the guideline allows, when that is later. */
  atMost: string | null;
  done: string | null; late: boolean; tab: string;
};

/** A moment typed in Cairo time. It has happened: never later than now, and never before what it follows. */
export function moment(local: string, what: string, now: string, from?: string | null): string {
  const at = fromCairo(local);
  if (!at) throw new AegisError(`Please give the day and the time of ${what}, in Cairo time.`);
  if (at > now) throw new AegisError(`The time of ${what} has not come yet.`);
  // A form writes whole minutes, so the minute something happened in is not before it.
  if (from && cairoMinute(at) < cairoMinute(from)) throw new AegisError(`The time of ${what} cannot be before ${showTime(from)}.`);
  return at;
}
export const dayStart = (day: string) => fromCairo(`${day}T00:00`) ?? fromCairo(`${day}T01:00`);
export const short = (v: string, what: string, max = 200) => (v.trim() ? words(v, what, 1, max) : "");
export function expiryOf(v: string): string {
  const expiry = v.trim();
  if (expiry && !/^(0[1-9]|1[0-2])\/20\d{2}$/.test(expiry)) throw new AegisError("The expiry is written as on the pack, such as 06/2028.");
  return expiry;
}

/** Until when its papers are kept: a year after its batches expire, and never under five years after it closes (QAS009 and QAS010, Records). */
export function keptFor(closedOn: string | null, expiries: string[]): string | null {
  if (!closedOn) return null;
  // A pack expires at the end of its month, so the year is counted from the first day of the next one.
  const after = expiries.filter(Boolean).map((e) => addMonths(`${e.slice(3)}-${e.slice(0, 2)}-01`, 13));
  return [addMonths(closedOn, 60), ...after].sort().at(-1) as string;
}

/** The CAPAs that name this record as their source. A cancelled one puts nothing right. */
export const capasNaming = (db: Db, source: "recall" | "complaint" | "deviation", number: string) => db.prepare(
  "SELECT q.number, q.opened_at FROM ca_capas a JOIN qa_records q ON q.id = a.record_id WHERE a.source = ? AND q.state <> 'cancelled' AND instr(upper(a.source_ref), upper(?)) > 0 ORDER BY q.id",
).all(source, number) as { number: string; opened_at: string }[];

// ── The team ──

export const teamOf = (db: Db, id: number) => db.prepare(
  "SELECT t.id, t.part, t.user_id, u.name, u.status = 'active' AS active FROM rc_team t JOIN users u ON u.id = t.user_id WHERE t.record_id = ? AND t.removed_at IS NULL ORDER BY t.id",
).all(id) as Member[];

/** The owner and Quality write every step; a member of the team writes the steps of their own part. */
export const mayRecord = (user: User, line: { owner_id: number; team: Member[] }, ...parts: Part[]) =>
  runs(user, line) || (mayWrite(user) && line.team.some((m) => m.user_id === user.id && (!parts.length || parts.includes(m.part))));

const OWNER: Partial<Record<Kind, string>> = { recall: "its coordinator" };

export function joinTeam(db: Db, user: User, id: number, part: string, userId: number, now = nowIso()) {
  const { kind, r } = teamRecord(db, user, id);
  const which = oneOf(part, PARTS, "their part");
  const person = worker(db, userId, "a person");
  if (teamOf(db, id).some((m) => m.part === which && m.user_id === person.id)) throw new AegisError(`${person.name} already does that part.`);
  tx(db, () => {
    db.prepare("INSERT INTO rc_team (record_id, part, user_id, added_at) VALUES (?, ?, ?, ?)").run(r.id, which, person.id, now);
    tell(db, actorOf(user), id, `${person.name} joined the ${KIND[kind].one.toLowerCase()}`, `${PARTS[which]}.`, { after: { part: PARTS[which], person: person.name } }, now);
  });
}

export function leaveTeam(db: Db, user: User, id: number, memberId: number, reason: string, now = nowIso()) {
  const { kind } = teamRecord(db, user, id);
  const m = teamOf(db, id).find((x) => x.id === memberId);
  if (!m) throw new AegisError("That person is not in the team.");
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE rc_team SET removed_at = ? WHERE id = ?").run(now, m.id);
    tell(db, actorOf(user), id, `${m.name} left the ${KIND[kind].one.toLowerCase()}`, `${PARTS[m.part]}. ${why}`, { before: { part: PARTS[m.part], person: m.name }, reason: why }, now);
  });
}

/** Only a recall, a complaint, a release, a non-conformance report and a deviation have a team. */
function teamRecord(db: Db, user: User, id: number) {
  const was = getRecord(db, id)?.kind;
  const kind: Kind = was === "complaint" || was === "release" || was === "nonconformance" || was === "deviation" ? was : "recall";
  const r = openRecordFor(db, user, kind, id);
  if (!runs(user, r)) throw new AegisError(`Only ${OWNER[kind] ?? "its owner"}, or Quality, chooses the team.`);
  return { kind, r };
}
