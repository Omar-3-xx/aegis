import { AegisError, audit, SYSTEM } from "./audit.ts";
import { LATE_A_WEEK, LATE_IN_TEAM, notice, told, wasTold } from "./notices.ts";
import { openDesk } from "./one-owner.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, cairoDay, isDay, nowIso, showDate } from "./time.ts";
import { overdue, type OverdueRow } from "./training.ts";
import { actorOf, can, getUser, listUsers, userByHrId, type User } from "./users.ts";
import { countOf } from "./words.ts";

/** TR-09: this many days late, Quality is told too. */
const WEEK = 7;
/** TR-25: a leave of longer than this is not a leave of a few weeks: Quality looks at the training itself. */
export const LONGEST_LEAVE = 120;

/**
 * TR-09: a line manager is told once that a training in their team is late, and Quality once when it is still late a week
 * later, or at once when the person has no line manager here. Until 1.69 the manager was told the same thing every night. It
 * waits on their Home; nothing is e-mailed. Returns how many notices were made.
 */
export function prepareOverdueNotices(db: Db, today = cairoDay()): number {
  const at = nowIso();
  const desk = openDesk(db);
  // The day is part of what was said: a training moved by a leave (TR-25) and late again is told again.
  const itemOf = (r: OverdueRow) => `late:${r.id}:${r.due_on}`;
  const toldAnyone = (item: string) => !!db.prepare("SELECT 1 FROM message_steps WHERE item = ? AND step = 'week' LIMIT 1").get(item);
  const lines = new Map<string, { to: number; subject: string; body: string[]; items: string[]; step: "late" | "week" }>();
  const say = (to: number, step: "late" | "week", r: OverdueRow) => {
    const key = `${step}:${to}`;
    const subject = `${step === "late" ? LATE_IN_TEAM : LATE_A_WEEK}, ${today}`;
    if (!lines.has(key)) lines.set(key, { to, subject, body: [], items: [], step });
    lines.get(key)!.body.push(`${r.name}: ${r.title}, due ${r.due_on}`);
    lines.get(key)!.items.push(itemOf(r));
  };
  for (const r of overdue(db, today)) {
    const item = itemOf(r);
    const manager = r.manager_hr_id ? userByHrId(db, r.manager_hr_id) : null;
    const hasManager = manager?.status === "active" && manager.id !== r.user_id;
    if (hasManager && !wasTold(db, manager.id, item, "late")) say(manager.id, "late", r);
    if ((!hasManager || addDays(r.due_on, WEEK) <= today) && !toldAnyone(item)) {
      const quality = desk.hands({ right: "manageTraining", when: (u) => u.id !== r.user_id })[0];
      if (quality) say(quality.id, "week", r);
    }
  }
  tx(db, () => {
    for (const n of lines.values()) {
      notice(db, n.to, n.subject, n.body.join("\n"), at);
      for (const item of n.items) told(db, n.to, item, n.step, at);
    }
    if (lines.size) audit(db, SYSTEM, { action: "Overdue notices prepared", entity: "training", ref: today, summary: `${countOf(lines.size, "notice")} of late training prepared for line managers and Quality (not sent by e-mail).` }, at);
  });
  return lines.size;
}

/** TR-25: whether this person may say that another is on leave: their line manager, or Quality. Never about themselves. */
export const mayGiveLeave = (user: User, person: Pick<User, "id" | "manager_hr_id" | "status">): boolean =>
  person.status === "active" && user.id !== person.id && (can(user, "manageTraining") || (!!person.manager_hr_id && person.manager_hr_id.toLowerCase() === user.hr_id.toLowerCase()));

/** Whoever this person may say is on leave, and has something open to read. */
export const mayBeOnLeave = (db: Db, user: User): User[] => {
  const open = new Set((db.prepare("SELECT DISTINCT user_id AS id FROM training WHERE status = 'open'").all() as { id: number }[]).map((r) => r.id));
  return listUsers(db).filter((u) => open.has(u.id) && mayGiveLeave(user, u));
};

/** The open training a leave until this day would move. */
export const movedBy = (db: Db, personId: number, backOn: string) =>
  db.prepare("SELECT id, title, due_on FROM training WHERE user_id = ? AND status = 'open' AND due_on < ? ORDER BY due_on, id").all(personId, backOn) as { id: number; title: string; due_on: string }[];

/**
 * TR-25: a person on leave cannot read and sign. Their line manager says when they are back, and what was due before that day
 * is due on it. The first day it was due stays in the record, with who moved it.
 */
export function onLeave(db: Db, by: User, personId: number, backOn: string, today = cairoDay()): { person: User; moved: number } {
  const person = getUser(db, personId);
  if (!person || !mayGiveLeave(by, person)) throw new AegisError("Only the person's line manager, or Quality, says when they are back.");
  if (!isDay(backOn) || backOn <= today) throw new AegisError("Choose the day the person is back, after today.");
  if (backOn > addDays(today, LONGEST_LEAVE)) throw new AegisError(`The day is at most ${LONGEST_LEAVE} days from today. For a longer leave, speak to Quality.`);
  const rows = movedBy(db, personId, backOn);
  if (!rows.length) throw new AegisError("Nothing of theirs is due before that day, so nothing was changed.");
  const at = nowIso();
  tx(db, () => {
    for (const r of rows) {
      db.prepare("UPDATE training SET due_on = ? WHERE id = ? AND status = 'open'").run(backOn, r.id);
      db.prepare("INSERT INTO training_leaves (training_id, by_id, was_due, back_on, at) VALUES (?, ?, ?, ?, ?)").run(r.id, by.id, r.due_on, backOn, at);
    }
    audit(db, actorOf(by), {
      action: "Training moved for a leave", entity: "training", ref: person.name,
      summary: `${person.name} is on leave until ${showDate(backOn)}: ${countOf(rows.length, "training item")} due before that day ${rows.length === 1 ? "is" : "are"} due on it.`,
      before: { due: rows.map((r) => ({ title: r.title, due: r.due_on })) }, after: { due: backOn }, reason: "On leave.",
    }, at);
  });
  return { person, moved: rows.length };
}

/** Why a training is due later than it was, for whoever reads the record: each leave, the first one first. */
export const leavesOf = (db: Db, trainingId: number) =>
  db.prepare("SELECT l.was_due, l.back_on, l.at, u.name AS by_name FROM training_leaves l JOIN users u ON u.id = l.by_id WHERE l.training_id = ? ORDER BY l.id").all(trainingId) as { was_due: string; back_on: string; at: string; by_name: string }[];
