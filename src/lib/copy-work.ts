import { AegisError, audit, recordEvent, requireReason } from "./audit.ts";
import { copiesOf, copyName, copyNo, eventsOf, getCopy, lastEvent, needsReviewStamp, placesBefore, STANDS, whyNotIssue, whyNotPrint, type CopyEvent, type CopyEventKind, type CopyRow } from "./copies.ts";
import { getIssue } from "./documents.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, isDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, can, confirmIdentity, getUser, type User } from "./users.ts";

/**
 * Everything that changes a printed copy (PC-01 to PC-08). Each step checks the person, where the copy stands and the day,
 * then writes the copy, its own history and the audit trail of its document together, or nothing at all.
 */
function need(db: Db, id: number): CopyRow {
  const c = getCopy(db, id);
  if (!c) throw new AegisError("Unknown copy.");
  return c;
}

const named = (c: CopyRow) => `C${copyName(c).slice(1)}`;
const stands = (c: CopyRow) => `${named(c)} stands as ${STANDS[c.stand]}`;

type Entry = { kind: CopyEventKind; by: User; holder?: number; day: string; note?: string; action: string; summary: string; reason?: string; after?: Record<string, unknown> };

function write(db: Db, c: CopyRow, at: string, e: Entry) {
  db.prepare("INSERT INTO pc_events (copy_id, kind, on_day, at, by_id, holder_id, note) VALUES (?, ?, ?, ?, ?, ?, ?)").run(c.id, e.kind, e.day, at, e.by.id, e.holder ?? c.holder_id, e.note ?? "");
  audit(db, actorOf(e.by), { action: e.action, entity: "document", ref: c.code, summary: e.summary, after: { copy: copyNo(c), issue: c.issue_no, ...e.after }, reason: e.reason }, at);
}

const line = (value: string) => (value ?? "").replace(/\s+/g, " ").trim();

/** The place is printed in the stamp, in the letters the stamp has. */
function place(value: string): string {
  const text = line(value);
  if (text.length < 2 || text.length > 60) throw new AegisError("Please say where the copy is kept, in at most 60 letters, for example Quality office, shelf 2.");
  if (/[^\x20-\x7e\xa0-\xff]/.test(text)) throw new AegisError("Please write the place in English: it is printed on the copy.");
  return text;
}

function dayFrom(value: string, first: string, why: string, at: string, what: string): string {
  if (!isDay(value) || value > cairoDay(at) || value < first) throw new AegisError(`Please give the day ${what}: from ${showDate(first)}, ${why}, to today.`);
  return value;
}

function each(ids: number[]): number[] {
  const list = [...new Set(ids)];
  if (!list.length) throw new AegisError("Please tick at least one copy.");
  return list;
}

export type NewCopy = { department: string; place: string; holderId: number };

/** PC-01: AEGIS gives the next number. The earlier copy kept in the same place is the one this copy replaces (QAS001-F02). */
export function issueCopy(db: Db, controller: User, issueId: number, input: NewCopy, at = nowIso()): CopyRow {
  assertCan(controller, "manageDocuments");
  const issue = getIssue(db, issueId);
  const stop = whyNotIssue(db, issue);
  if (stop) throw new AegisError(stop);
  const where = place(input.place);
  if (!db.prepare("SELECT 1 FROM departments WHERE code = ?").get(input.department)) throw new AegisError("Please choose the department.");
  const holder = getUser(db, input.holderId);
  if (!holder || holder.status !== "active") throw new AegisError("Please choose the person who keeps the copy. They need an active account.");
  return tx(db, () => {
    const there = copiesOf(db, issue!.document_id).filter((c) => c.department === input.department && c.place.toLowerCase() === where.toLowerCase());
    const same = there.find((c) => c.issue_id === issueId && (c.state === "issued" || c.state === "received"));
    if (same) throw new AegisError(`${named(same)} is already kept there. Give the second place a name of its own, for example ${where} 2.`);
    const old = there.filter((c) => c.state !== "void").sort((a, b) => b.id - a.id)[0] ?? null;
    const { n } = db.prepare("SELECT COALESCE(MAX(copy_no), 0) AS n FROM pc_copies WHERE issue_id = ?").get(issueId) as { n: number };
    if (n >= 999) throw new AegisError("This issue has used every copy number.");
    const id = Number(db.prepare("INSERT INTO pc_copies (issue_id, copy_no, department, place, holder_id, replaces_id, state, issued_at, issued_by) VALUES (?, ?, ?, ?, ?, ?, 'issued', ?, ?)")
      .run(issueId, n + 1, input.department, where, holder.id, old?.id ?? null, at, controller.id).lastInsertRowid);
    const c = need(db, id);
    write(db, c, at, {
      kind: "issued", by: controller, day: cairoDay(at), action: "Controlled copy given a number",
      summary: `${named(c)} was given to ${holder.name}, ${c.department_name}, ${where}${old ? `, in place of ${copyName(old)}` : ""}.`,
      after: { department: c.department_name, place: where, holder: holder.name, replaces: old ? copyName(old) : null },
    });
    return c;
  });
}

/** PC-01: one copy of this issue for every place that kept the issue before it. A place whose person left is told apart, not guessed at. */
export function issueSamePlaces(db: Db, controller: User, issueId: number, at = nowIso()): { given: CopyRow[]; left: CopyRow[] } {
  assertCan(controller, "manageDocuments");
  const places = placesBefore(db, issueId);
  if (!places.length) throw new AegisError("Every place that kept the issue before this one already has its copy.");
  return tx(db, () => ({
    given: places.filter((c) => c.holder_active).map((c) => issueCopy(db, controller, issueId, { department: c.department, place: c.place, holderId: c.holder_id }, at)),
    left: places.filter((c) => !c.holder_active),
  }));
}

/** PC-02: a print is recorded before the paper opens. Another print says why, because the earlier sheets are destroyed. */
export function recordCopyPrint(db: Db, controller: User, id: number, reason: string, at = nowIso()): CopyRow {
  assertCan(controller, "manageDocuments");
  const c = need(db, id);
  const stop = whyNotPrint(c) ?? whyNotIssue(db, getIssue(db, c.issue_id));
  if (stop) throw new AegisError(stop);
  const why = c.prints ? requireReason(reason) : "";
  tx(db, () => {
    db.prepare("UPDATE pc_copies SET prints = prints + 1, reviewed_on = ? WHERE id = ?").run(c.last_reviewed_on, id);
    write(db, c, at, {
      kind: "printed", by: controller, day: cairoDay(at), note: why, action: "Controlled copy printed",
      summary: `${named(c)} was printed for ${c.holder}, ${c.department_name}${c.prints ? ` (print ${c.prints + 1})` : ""}.`, after: { print: c.prints + 1 }, reason: why || undefined,
    });
  });
  return need(db, id);
}

/** PC-02: several copies of one issue printed as one paper. None is recorded unless all can be. */
export function recordCopyPrints(db: Db, controller: User, ids: number[], at = nowIso()): CopyRow[] {
  return tx(db, () => each(ids).map((id) => recordCopyPrint(db, controller, id, "", at)));
}

const PRINT_OPEN_MS = 10 * 60_000;

/** PC-02: the stamped paper opens only for the person who recorded the print, and only for ten minutes. */
export function printOpen(db: Db, user: User, id: number, now = nowIso()): { copy: CopyRow; print: CopyEvent } | null {
  const c = getCopy(db, id);
  if (!c || !can(user, "manageDocuments") || whyNotPrint(c)) return null;
  const print = lastEvent(eventsOf(db, id), "printed");
  return print && print.by_id === user.id && Date.parse(now) - Date.parse(print.at) < PRINT_OPEN_MS ? { copy: c, print } : null;
}

/** PC-03: the person who keeps the copy signs for it with their own password, once the paper is in their hands. */
export async function receiveCopy(db: Db, user: User, id: number, password: string, at = nowIso()): Promise<CopyRow> {
  mayReceive(need(db, id), user, "");
  if (!(await confirmIdentity(db, user, password))) {
    recordEvent(db, actorOf(user), { action: "Signature refused", entity: "user", ref: user.name, summary: `${user.name} entered a wrong password when signing for a printed copy.` }, at);
    throw new AegisError("That password is not right. Nothing was signed.");
  }
  tx(db, () => {
    // The copy may have been given to another person, voided or called back while the password was checked: read it again.
    const c = need(db, id);
    mayReceive(c, user, " Nothing was signed.");
    db.prepare("UPDATE pc_copies SET state = 'received' WHERE id = ?").run(id);
    write(db, c, at, { kind: "received", by: user, day: cairoDay(at), action: "Controlled copy received (signature)", summary: `${user.name} signed: "I received ${copyName(c)}."` });
  });
  return need(db, id);
}

/** Only the person who keeps a printed copy signs for it, and only while it waits for that signature. */
function mayReceive(c: CopyRow, user: User, more: string) {
  const stop = c.holder_id !== user.id ? "Only the person who keeps the copy signs for it."
    : c.stand === "to_collect" ? "This issue is no longer in use. Hand the copy back to Document Control."
      : c.stand === "to_print" ? "Document Control has not printed this copy yet."
        : c.stand !== "to_sign" ? `${stands(c)}, so it is not signed for.` : null;
  if (stop) throw new AegisError(`${stop}${more}`);
}

/** PC-07: the copy stays in its place and another person keeps it from now on. They sign for it again. */
export function handCopy(db: Db, controller: User, id: number, holderId: number, reason: string, at = nowIso()): CopyRow {
  assertCan(controller, "manageDocuments");
  const c = need(db, id);
  if (c.stand !== "to_print" && c.stand !== "to_sign" && c.stand !== "in_use") throw new AegisError(`${stands(c)}, so it is not given to another person.`);
  const next = getUser(db, holderId);
  if (!next || next.status !== "active") throw new AegisError("Please choose the person who keeps the copy from now on. They need an active account.");
  if (next.id === c.holder_id) throw new AegisError(`${next.name} already keeps this copy.`);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE pc_copies SET state = 'issued', holder_id = ? WHERE id = ?").run(next.id, id);
    write(db, c, at, {
      kind: "handed", by: controller, holder: next.id, day: cairoDay(at), note: why, action: "Controlled copy given to another person",
      summary: `${named(c)} passed from ${c.holder} to ${next.name}, who signs for it.`, after: { from: c.holder, to: next.name }, reason: why,
    });
  });
  return need(db, id);
}

/** PC-08: after a review with no change, the copies in use are stamped Reviewed by hand, and it is recorded here. */
export function stampReviewed(db: Db, controller: User, ids: number[], day: string, at = nowIso()): number {
  assertCan(controller, "manageDocuments");
  return tx(db, () => each(ids).map((id) => {
    const c = need(db, id);
    if (!needsReviewStamp(c)) throw new AegisError(`${named(c)} needs no Reviewed stamp.`);
    const review = c.last_reviewed_on as string;
    const on = dayFrom(day, review, "the day of the review", at, "it was stamped");
    db.prepare("UPDATE pc_copies SET reviewed_on = ? WHERE id = ?").run(review, id);
    write(db, c, at, { kind: "reviewed", by: controller, day: on, note: `Review of ${showDate(review)}`, action: "Controlled copy stamped Reviewed", summary: `${named(c)} was stamped Reviewed on ${on}, for the review of ${review}.`, after: { review, on } });
    return id;
  }).length);
}

/** PC-05: Quality takes copies back, never the person who kept them, so no one signs for both sides. */
export function returnCopies(db: Db, quality: User, ids: number[], day: string, note: string, at = nowIso()): number {
  assertCan(quality, "manageIssues");
  return tx(db, () => each(ids).map((id) => {
    const c = need(db, id);
    if (c.stand !== "to_sign" && c.stand !== "in_use" && c.stand !== "to_collect" && c.stand !== "lost") throw new AegisError(`${stands(c)}, so it is not handed back.`);
    if (c.holder_id === quality.id) throw new AegisError(`You keep ${copyName(c)}. Another person in Quality records that you handed it back.`);
    const on = dayFrom(day, cairoDay(c.issued_at), "the day it was given", at, "it was handed back");
    // Back while its issue is still in use, or found after it was lost, is not the usual way: it says why.
    const why = c.stand === "to_collect" ? line(note).slice(0, 500) : requireReason(note);
    db.prepare("UPDATE pc_copies SET state = 'returned' WHERE id = ?").run(id);
    write(db, c, at, { kind: "returned", by: quality, day: on, note: why, action: "Controlled copy handed back", summary: `${c.holder} handed back ${copyName(c)} on ${on}, to ${quality.name}.`, after: { from: c.holder, on }, reason: why || undefined });
    return id;
  }).length);
}

/** PC-06: a copy that cannot be found. The Quality Approver is told in their To Do. */
export function loseCopy(db: Db, quality: User, id: number, day: string, reason: string, at = nowIso()): CopyRow {
  assertCan(quality, "manageIssues");
  const c = need(db, id);
  if (c.stand !== "to_sign" && c.stand !== "in_use" && c.stand !== "to_collect") throw new AegisError(`${stands(c)}, so it is not reported lost.`);
  const why = requireReason(reason);
  const on = dayFrom(day, cairoDay(c.issued_at), "the day it was given", at, "it was found missing");
  tx(db, () => {
    db.prepare("UPDATE pc_copies SET state = 'lost' WHERE id = ?").run(id);
    write(db, c, at, { kind: "lost", by: quality, day: on, note: why, action: "Controlled copy lost", summary: `${named(c)}, kept by ${c.holder}, was found missing on ${on}.`, after: { holder: c.holder, on }, reason: why });
  });
  return need(db, id);
}

/** PC-05: the copies that were handed back are destroyed, and each is a line of QAS001-F04. */
export function destroyCopies(db: Db, quality: User, ids: number[], day: string, how: string, at = nowIso()): number {
  assertCan(quality, "manageIssues");
  const way = line(how);
  if (way.length < 5 || way.length > 200) throw new AegisError("Please say how they were destroyed, for example Shredded.");
  return tx(db, () => each(ids).map((id) => {
    const c = need(db, id);
    if (c.stand !== "returned") throw new AegisError(`${stands(c)}. Only a copy that was handed back is destroyed.`);
    const on = dayFrom(day, lastEvent(eventsOf(db, id), "returned")!.on_day, "the day it came back", at, "it was destroyed");
    db.prepare("UPDATE pc_copies SET state = 'destroyed' WHERE id = ?").run(id);
    write(db, c, at, { kind: "destroyed", by: quality, day: on, note: way, action: "Controlled copy destroyed", summary: `${named(c)} was destroyed on ${on} (${way}).`, after: { on, how: way } });
    return id;
  }).length);
}

/** PC-06: a number that was given and never printed. It stays in the register and is not given again. */
export function voidCopy(db: Db, controller: User, id: number, reason: string, at = nowIso()): CopyRow {
  assertCan(controller, "manageDocuments");
  const c = need(db, id);
  if (c.state !== "issued" || c.prints) throw new AegisError("Only a copy that was never printed is set aside. A printed one is handed back, then destroyed.");
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE pc_copies SET state = 'void' WHERE id = ?").run(id);
    write(db, c, at, { kind: "void", by: controller, day: cairoDay(at), note: why, action: "Controlled copy not used", summary: `${named(c)} was never printed and is not used. Its number is not given again.`, reason: why });
  });
  return need(db, id);
}
