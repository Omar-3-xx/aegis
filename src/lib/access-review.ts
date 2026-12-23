import { AegisError, audit } from "./audit.ts";
import { num } from "./settings.ts";
import { signature } from "./signature.ts";
import { tx, type Db } from "./store/db.ts";
import { addMonths, addWorkingDays, cairoDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, can, has, listUsers, ROLE_LABELS, userByHrId, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * The access review (AC-13 to AC-15), as the AEGIS computer-systems SOP drafted in Stage 1 describes it: every six
 * months (P-10) a System Administrator starts it, and AEGIS keeps every active account as it stands that day; each line
 * manager confirms, with their own password, that each of their staff holds the right access, or says what must change;
 * Quality confirms the people with no line manager in AEGIS; a System Administrator records what was done for each
 * change asked; and a Quality Approver signs the review closed. Nobody confirms their own access. The database refuses
 * a changed confirmation, a confirmation by anyone else, and a closure before everything is answered.
 */

/** The working days the line managers have to confirm, from the day the review starts. */
export const CONFIRM_WORKING_DAYS = 10;

export type AccessReview = {
  id: number; number: string; started_on: string; started_by: number; starter: string; started_at: string; due_on: string;
  closed_at: string | null; closed_by: number | null; closer: string | null; conclusion: string | null;
};

export type AccessLine = {
  id: number; review_id: number; user_id: number; name: string; job_title: string; department: string | null; roles: string;
  last_sign_in_at: string | null; confirmer_id: number | null; confirmer: string | null; confirmer_active: 0 | 1 | null; answer: "right" | "change" | null;
  change_asked: string | null; answered_by: number | null; answerer: string | null; answered_at: string | null;
  done_note: string | null; done_by: number | null; doer: string | null; done_at: string | null;
};

const REVIEW = `SELECT r.*, s.name AS starter, c.name AS closer FROM ar_reviews r JOIN users s ON s.id = r.started_by LEFT JOIN users c ON c.id = r.closed_by`;
const LINE = `SELECT l.*, m.name AS confirmer, m.status = 'active' AS confirmer_active, a.name AS answerer, d.name AS doer FROM ar_lines l
  LEFT JOIN users m ON m.id = l.confirmer_id LEFT JOIN users a ON a.id = l.answered_by LEFT JOIN users d ON d.id = l.done_by`;

export function listAccessReviews(db: Db): AccessReview[] {
  return db.prepare(`${REVIEW} ORDER BY r.id DESC`).all() as AccessReview[];
}

export function accessReview(db: Db, id: number): AccessReview | null {
  return (db.prepare(`${REVIEW} WHERE r.id = ?`).get(id) as AccessReview | undefined) ?? null;
}

export function openAccessReview(db: Db): AccessReview | null {
  return (db.prepare(`${REVIEW} WHERE r.closed_at IS NULL`).get() as AccessReview | undefined) ?? null;
}

export function linesOf(db: Db, reviewId: number): AccessLine[] {
  return db.prepare(`${LINE} WHERE l.review_id = ? ORDER BY l.name, l.id`).all(reviewId) as AccessLine[];
}

/** The line manager who confirms a person: their line manager in AEGIS when that account is active, else Quality (null). */
function confirmerOf(db: Db, p: User): User | null {
  const manager = p.manager_hr_id ? userByHrId(db, p.manager_hr_id) : null;
  return manager && manager.status === "active" && manager.id !== p.id ? manager : null;
}

export type Confirmer = { name: string; staff: number; canSign: boolean };

/**
 * Who a review started today would ask to confirm, and whether each can sign: a person who has not set their password
 * yet cannot sign until they do. Quality is counted as one confirmer, able to sign when one of its Quality Approvers can.
 */
export function confirmersNow(db: Db): Confirmer[] {
  const people = listUsers(db).filter((u) => u.status === "active");
  const by = new Map<number, Confirmer>();
  let quality = 0;
  for (const p of people) {
    const m = confirmerOf(db, p);
    if (!m) { quality += 1; continue; }
    const c = by.get(m.id) ?? { name: m.name, staff: 0, canSign: !!m.has_password };
    c.staff += 1;
    by.set(m.id, c);
  }
  const out = [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (quality) out.push({ name: "Quality", staff: quality, canSign: people.some((u) => confirmsForQuality(u) && !!u.has_password) });
  return out;
}

/**
 * AC-13: what Home and the To Do say about a review not started yet. While some confirmers have no password, how many
 * can sign today, so the review is started once they can (the owner, 20 December 2026: "After passwords").
 */
export function startDetail(db: Db): string {
  const confirmers = confirmersNow(db);
  const rest = confirmers.filter((c) => !c.canSign).length;
  if (!rest) return "Start it: each line manager then confirms their staff's access";
  if (rest === confirmers.length) return `None of the ${countOf(rest, "confirmer")} can sign yet. Start it once they have set a password`;
  return `${confirmers.length - rest} of ${countOf(confirmers.length, "confirmer")} can sign today. Start it once ${rest === 1 ? "the last one has" : `the other ${rest} have`} set a password`;
}

/** The day the next review is due: P-10 months after the last one started, or today when there has been none. */
export function nextReviewDue(db: Db, today = cairoDay()): string {
  const last = db.prepare("SELECT started_on FROM ar_reviews ORDER BY started_on DESC, id DESC LIMIT 1").get() as { started_on: string } | undefined;
  return last ? addMonths(last.started_on, num(db, "P-10")) : today;
}

/** Who may read a whole review: the people who read the audit trail, and the System Administrators. */
export const readsEveryLine = (user: User) => can(user, "readAudit") || can(user, "manageUsers");

/** A Quality Approver confirms the people with no line manager in AEGIS, never a System Administrator (AC-08). */
const confirmsForQuality = (user: User) => has(user, "quality_approver") && !has(user, "system_admin");

/** The lines a person may see in a review: all of them for those who read every line, else the ones they confirm. */
export function visibleLines(db: Db, user: User, reviewId: number): AccessLine[] {
  const all = linesOf(db, reviewId);
  if (readsEveryLine(user)) return all;
  return all.filter((l) => l.confirmer_id === user.id || l.answered_by === user.id);
}

export function canSeeReview(db: Db, user: User, reviewId: number): boolean {
  return readsEveryLine(user) || visibleLines(db, user, reviewId).length > 0;
}

/** AC-14: Quality confirms a person with no line manager in AEGIS, and one whose line manager's account was closed since. */
export const forQuality = (l: AccessLine) => l.confirmer_id === null || !l.confirmer_active;

/** The lines of a review that wait for this person to confirm them. */
export function waitingOn(db: Db, user: User, reviewId: number): AccessLine[] {
  const r = accessReview(db, reviewId);
  if (!r || r.closed_at || user.status !== "active") return [];
  return linesOf(db, reviewId).filter((l) => !l.answer && l.user_id !== user.id && (l.confirmer_id === user.id || (forQuality(l) && confirmsForQuality(user))));
}

/** The changes asked that still wait for a System Administrator. */
export const changesToMake = (lines: AccessLine[]) => lines.filter((l) => l.answer === "change" && !l.done_at);

/** What still keeps a review from being closed, in words; empty when it can be. */
export function whyNotClose(db: Db, reviewId: number): string[] {
  const lines = linesOf(db, reviewId);
  const out: string[] = [];
  const unanswered = lines.filter((l) => !l.answer);
  if (unanswered.length) {
    const by = new Map<string, number>();
    for (const l of unanswered) {
      const who = forQuality(l) ? "Quality" : (l.confirmer as string);
      by.set(who, (by.get(who) ?? 0) + 1);
    }
    out.push(...[...by].map(([who, n]) => `${who} has ${countOf(n, "person", "people")} still to confirm.`));
  }
  const changes = changesToMake(lines);
  if (changes.length) out.push(`${countOf(changes.length, "change")} asked still ${changes.length === 1 ? "waits" : "wait"} for a System Administrator.`);
  return out;
}

function reviewFor(db: Db, id: number): AccessReview {
  const r = accessReview(db, id);
  if (!r) throw new AegisError("Unknown access review.");
  if (r.closed_at) throw new AegisError(`${r.number} is closed.`);
  return r;
}

const words = (text: string, what: string, min = 5, max = 1000): string => {
  const t = text.trim();
  if (t.length < min) throw new AegisError(`Please write ${what}.`);
  if (t.length > max) throw new AegisError(`Please write ${what} in at most ${max} characters.`);
  return t;
};

// ── Starting it (AC-13) ──

/**
 * A System Administrator starts the review. AEGIS keeps every active account as it stands now, with its line manager,
 * who confirms it; a person whose line manager is not an active account in AEGIS is confirmed by Quality.
 */
export function startAccessReview(db: Db, user: User, today = cairoDay()): AccessReview {
  assertCan(user, "manageUsers");
  const open = openAccessReview(db);
  if (open) throw new AegisError(`${open.number} is still open. Close it before starting the next.`);
  const people = listUsers(db).filter((u) => u.status === "active");
  if (!people.length) throw new AegisError("There is no active account to review.");
  const year = today.slice(0, 4);
  const n = (db.prepare("SELECT COUNT(*) AS n FROM ar_reviews WHERE number LIKE ?").get(`AR-${year}-%`) as { n: number }).n + 1;
  const number = `AR-${year}-${String(n).padStart(2, "0")}`;
  const due = addWorkingDays(today, CONFIRM_WORKING_DAYS);
  return tx(db, () => {
    const at = nowIso();
    const id = Number(db.prepare("INSERT INTO ar_reviews (number, started_on, started_by, started_at, due_on) VALUES (?, ?, ?, ?, ?)").run(number, today, user.id, at, due).lastInsertRowid);
    const add = db.prepare("INSERT INTO ar_lines (review_id, user_id, name, job_title, department, roles, last_sign_in_at, confirmer_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    let byQuality = 0;
    for (const p of people) {
      const confirmer = confirmerOf(db, p)?.id ?? null;
      if (!confirmer) byQuality += 1;
      add.run(id, p.id, p.name, p.job_title, p.department, p.roles.map((r) => ROLE_LABELS[r]).join(", "), p.last_sign_in_at, confirmer);
    }
    audit(db, actorOf(user), {
      action: "Access review started", entity: "access review", ref: number,
      summary: `${number} started for ${countOf(people.length, "active account")}: line managers confirm by ${showDate(due)}${byQuality ? `, Quality confirms ${countOf(byQuality, "person", "people")} with no line manager in AEGIS` : ""}.`,
      after: { accounts: people.length, due, confirmedByQuality: byQuality },
    }, at);
    return accessReview(db, id) as AccessReview;
  });
}

// ── Confirming (AC-14) ──

export type Answer = { lineId: number; answer: string; change: string };

/**
 * A line manager, or Quality for the people with no active line manager in AEGIS, confirms every person waiting on them at
 * once, signing with their own password: the access is right, or what must change.
 */
export function confirmAccess(db: Db, user: User, reviewId: number, answers: Answer[]) {
  const sign = signature(db, user);
  const r = reviewFor(db, reviewId);
  const mine = waitingOn(db, user, reviewId);
  if (!mine.length) throw new AegisError(`Nobody in ${r.number} waits for you to confirm them.`);
  sign("access review", r.number, `confirmation of the access of ${countOf(mine.length, "person", "people")} in ${r.number}`);
  const given = new Map(answers.map((a) => [a.lineId, a]));
  const stray = answers.filter((a) => !mine.some((l) => l.id === a.lineId));
  if (stray.length) throw new AegisError("You may confirm only the people the review gives you.");
  const rows = mine.map((l) => {
    const a = given.get(l.id);
    if (!a || (a.answer !== "right" && a.answer !== "change")) throw new AegisError(`Please say whether the access of ${l.name} is right.`);
    const change = a.answer === "change" ? words(a.change, `what must change in the access of ${l.name}`) : null;
    return { line: l, answer: a.answer as "right" | "change", change };
  });
  const changes = rows.filter((x) => x.answer === "change");
  tx(db, () => {
  const at = nowIso();
  for (const x of rows) db.prepare("UPDATE ar_lines SET answer = ?, change_asked = ?, answered_by = ?, answered_at = ? WHERE id = ?").run(x.answer, x.change, user.id, at, x.line.id);
  audit(db, actorOf(user), {
    action: "Access confirmed", entity: "access review", ref: r.number,
    summary: `${user.name} confirmed the access of ${countOf(rows.length, "person", "people")} in ${r.number}${changes.length ? `, and asked for ${countOf(changes.length, "change")}: ${changes.map((x) => x.line.name).join(", ")}` : ", all right"}.`,
    after: { people: rows.map((x) => ({ name: x.line.name, roles: x.line.roles, answer: x.answer === "right" ? "Right" : "Change", change: x.change ?? undefined })) },
  }, at);
  });
}

// ── The changes asked, and the close (AC-15) ──

/** A System Administrator records what was done for a change asked: the role changed on the person's page, or why not. */
export function recordChangeDone(db: Db, user: User, lineId: number, note: string) {
  assertCan(user, "manageUsers");
  const line = db.prepare(`${LINE} WHERE l.id = ?`).get(lineId) as AccessLine | undefined;
  if (!line) throw new AegisError("Unknown line of an access review.");
  const r = reviewFor(db, line.review_id);
  if (line.answer !== "change") throw new AegisError(`No change was asked for ${line.name}.`);
  if (line.done_at) throw new AegisError(`What was done for ${line.name} is already recorded.`);
  if (line.user_id === user.id) throw new AegisError("Another System Administrator records what was done about your own access.");
  const text = words(note, "what was done, or why nothing was changed");
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE ar_lines SET done_note = ?, done_by = ?, done_at = ? WHERE id = ?").run(text, user.id, at, lineId);
    audit(db, actorOf(user), {
      action: "Access change recorded", entity: "access review", ref: r.number,
      summary: `For ${line.name} in ${r.number}: ${text}`, after: { person: line.name, asked: line.change_asked, done: text },
    }, at);
  });
}

/** A Quality Approver who is not a System Administrator signs the review closed, once nothing is left (AC-15). */
export function closeAccessReview(db: Db, user: User, reviewId: number, conclusion: string) {
  const sign = signature(db, user);
  const r = reviewFor(db, reviewId);
  sign("access review", r.number, `closure of ${r.number}`);
  if (!confirmsForQuality(user)) throw new AegisError("A Quality Approver who is not a System Administrator signs an access review closed.");
  const left = whyNotClose(db, reviewId);
  if (left.length) throw new AegisError(`${r.number} cannot close yet. ${left.join(" ")}`);
  const text = words(conclusion, "the conclusion of the review", 5, 2000);
  const lines = linesOf(db, reviewId);
  tx(db, () => {
  const at = nowIso();
  db.prepare("UPDATE ar_reviews SET closed_at = ?, closed_by = ?, conclusion = ? WHERE id = ?").run(at, user.id, text, reviewId);
  audit(db, actorOf(user), {
    action: "Access review closed", entity: "access review", ref: r.number,
    summary: `${r.number} closed: ${countOf(lines.length, "account")} confirmed, ${countOf(lines.filter((l) => l.answer === "change").length, "change")} asked and answered. ${text}`,
    after: { accounts: lines.length, changes: lines.filter((l) => l.answer === "change").length, conclusion: text, next: showDate(addMonths(r.started_on, num(db, "P-10"))) },
  }, at);
  });
}

/** AC-15: printing a review is recorded, as every print of a GxP list is. */
export function recordReviewPrint(db: Db, user: User, reviewId: number) {
  const r = accessReview(db, reviewId);
  if (!r || !canSeeReview(db, user, reviewId)) throw new AegisError("Unknown access review.");
  tx(db, () => audit(db, actorOf(user), { action: "Access review printed", entity: "access review", ref: r.number, summary: `${user.name} printed ${r.number}.` }));
}
