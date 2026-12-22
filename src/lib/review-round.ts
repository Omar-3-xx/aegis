import { AegisError, audit, requireReason, SYSTEM, type Actor } from "./audit.ts";
import { formsAndAppendicesOf, getDocumentById, getIssue, issueLabel, latestRound, openIssue, reviewsOf, type DocumentRow, type IssueRow, type ReviewRow } from "./documents.ts";
import { sha256 } from "./files.ts";
import { num } from "./settings.ts";
import { givenBack } from "./one-owner.ts";
import { draftSource } from "./pack.ts";
import { formsListed, latestSopText, paperRecord } from "./sop-text.ts";
import type { IssueDecision, ReviewEnd } from "./store/review-schema.ts";
import { tx, type Db } from "./store/db.ts";
import { addWorkingDays, cairoDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, getUser, has, listUsers, type User } from "./users.ts";

/**
 * DC-31 and DC-32: what was reviewed is what is approved (the design of 22 December 2026, step 2). An SOP and the forms and
 * appendices that travel with it are read as one, so one change to any of them ends every answer given on them, and the
 * same people are asked again about what changed. A reviewer who does not answer, or cannot sign in, is replaced without
 * the document going back to Draft.
 */
export type Reviewed = { doc: DocumentRow; issue: IssueRow };

/** The documents reviewed together: the SOP (or the document on its own) first, then what travels with it, in review now. */
export function reviewedTogether(db: Db, issueId: number): Reviewed[] {
  const issue = getIssue(db, issueId)!;
  const doc = getDocumentById(db, issue.document_id)!;
  const parent = doc.parent_id ? getDocumentById(db, doc.parent_id) : null;
  const above = parent ? openIssue(db, parent.id) : null;
  const root: Reviewed = above && above.status === issue.status ? { doc: parent!, issue: above } : { doc, issue };
  const rest = formsAndAppendicesOf(db, root.doc.id).map((d) => ({ doc: d, issue: openIssue(db, d.id) }));
  return [root, ...rest.filter((p): p is Reviewed => !!p.issue && p.issue.status === root.issue.status)];
}

/**
 * What a reader of this document reads: its text as last saved in AEGIS, or the PDF that was uploaded, with its title, its
 * line in the change history and the forms it names. Made again from the same text, the paper is a new file that says the
 * same thing, so the text is what counts and not the file.
 */
export function whatIsRead(db: Db, item: Reviewed): string {
  const source = draftSource(db, item.issue);
  return says(db, source, source === "text" ? latestSopText(db, item.issue.id)!.sha256 : item.issue.file_sha256, item);
}

/** The fingerprint of these words (a saved text, or a PDF) under this document's title, change line and list of forms. */
export function says(db: Db, source: "text" | "file" | null, read: string | null, item: Reviewed): string {
  return sha256(new TextEncoder().encode(JSON.stringify([source, read, item.doc.title, item.issue.change_summary, formsListed(db, item)])));
}

/** The one fingerprint of everything reviewed together. The reviewer's form carries it, so an answer is on what was opened. */
export function whatIsReadTogether(db: Db, issueId: number): string {
  return sha256(new TextEncoder().encode(reviewedTogether(db, issueId).map((p) => `${p.issue.id}:${whatIsRead(db, p)}`).join("\n")));
}

/**
 * Does the paper people open say what the document says now, and name the reviewers it has now? A paper AEGIS made does until
 * its text, its title, its change line, its forms or a reviewer is changed. AEGIS does not read an uploaded PDF.
 */
export function paperSaysIt(db: Db, item: Reviewed): boolean {
  if (draftSource(db, item.issue) !== "text") return !!item.issue.file_sha256;
  const made = paperRecord(db, item.issue);
  if (!made) return false;
  if (!made.says) return made.text === latestSopText(db, item.issue.id)!.sha256;
  const named = made.reviewers ?? [];
  const now = item.issue.status === "in_review" ? latestRound(db, item.issue.id).map((r) => r.reviewer_id) : named;
  return made.says === whatIsRead(db, item) && now.length === named.length && now.every((id) => named.includes(id));
}

/** The documents reviewed together whose paper must be made again: AEGIS made it, and it no longer says what they say. */
export function papersToMake(db: Db, issueId: number): Reviewed[] {
  return reviewedTogether(db, issueId).filter((p) => p.issue.status === "in_review" && draftSource(db, p.issue) === "text" && !paperSaysIt(db, p));
}

/** Refuses to go on while a paper still says what the document said before its last change. */
export function assertPapersSayIt(db: Db, issueId: number) {
  for (const p of reviewedTogether(db, issueId)) {
    if (!paperSaysIt(db, p)) throw new AegisError(`${p.doc.code} was changed after its paper was made. Its paper is made again first, from the document's page.`);
  }
}

// ── A change under review ──

/** Ends a review: why it no longer counts is written beside it, and the answer itself is never touched. */
export function endReview(db: Db, reviewId: number, kind: ReviewEnd, by: Actor, why: string, at: string) {
  db.prepare("INSERT INTO review_ends (review_id, kind, ended_by, ended_at, why) VALUES (?, ?, ?, ?, ?)").run(reviewId, kind, by.id, at, why);
}

/**
 * DC-31: every change to a document under review runs through here. When what is read is no longer what it was, the answers
 * given on it are ended and the same reviewers are asked again. Nobody who had not answered yet loses a day: they simply
 * read it as it is now.
 */
export function changing<T>(db: Db, by: Actor, issueId: number, what: string, work: () => T): T {
  return tx(db, () => {
    const open = getIssue(db, issueId)?.status === "in_review";
    const before = open ? whatIsReadTogether(db, issueId) : "";
    const out = work();
    if (open && whatIsReadTogether(db, issueId) !== before) askAgain(db, by, issueId, what);
    return out;
  });
}

function askAgain(db: Db, by: Actor, issueId: number, what: string) {
  const at = nowIso();
  const due = addWorkingDays(cairoDay(at), num(db, "P-01"));
  const changed = getDocumentById(db, getIssue(db, issueId)!.document_id)!.code;
  const why = `${what} (${changed}).`;
  for (const p of reviewedTogether(db, issueId)) {
    const rows = latestRound(db, p.issue.id);
    const answered = rows.filter((r) => r.responded_at);
    if (!answered.length) continue;
    const round = rows[0].round + 1;
    for (const r of rows) {
      endReview(db, r.id, r.responded_at ? "cancelled" : "carried", by, why, at);
      db.prepare("INSERT INTO reviews (issue_id, round, reviewer_id, assigned_at, due_on) VALUES (?, ?, ?, ?, ?)").run(p.issue.id, round, r.reviewer_id, at, r.responded_at ? due : r.due_on);
    }
    const names = answered.map((r) => r.reviewer_name).join(", ");
    audit(db, by, {
      action: "Review asked again", entity: "document", ref: p.doc.code,
      summary: `${why} The answer of ${names} on ${issueLabel(p.doc, p.issue)} no longer counts; ${names} ${answered.length === 1 ? "is" : "are"} asked again, due ${due}.`,
      before: { round: round - 1, answers: answered.map((r) => ({ reviewer: r.reviewer_name, outcome: r.outcome, at: r.responded_at })) }, after: { round, due, changed },
    }, at);
  }
}

// ── Who can review it ──

const signs = (p: User, authors: Set<number>) => p.status === "active" && has(p, "quality_approver") && !has(p, "system_admin") && !authors.has(p.id);
const authorsOf = (db: Db, issueId: number) => new Set([...reviewedTogether(db, issueId)].map((p) => p.issue.author_id));

/** DC-06, DC-32: why this person cannot be asked to review it, in words that follow their name; null when they can. */
export function whyNotReviewer(db: Db, issueId: number, person: User, people = listUsers(db)): string | null {
  const wrote = reviewedTogether(db, issueId).find((p) => p.issue.author_id === person.id);
  if (person.status !== "active") return "has no active account";
  if (wrote) return `wrote ${wrote.doc.code} and cannot review it`;
  if (!has(person, "reviewer", "quality_approver", "document_controller")) return "does not hold the Reviewer role";
  if (!person.has_password) return "has not set a password yet, so cannot sign in to answer";
  const approvers = people.filter((p) => signs(p, authorsOf(db, issueId)));
  if (approvers.length === 1 && approvers[0].id === person.id) return "is the only one who can approve it, and whoever reviews it does not approve it";
  return null;
}

/** The people who can be asked, and those who hold the role but cannot be, each with the reason. */
export function reviewersFor(db: Db, issueId: number): { able: User[]; not: { person: User; why: string }[] } {
  const people = listUsers(db);
  const able: User[] = [];
  const not: { person: User; why: string }[] = [];
  for (const p of people) {
    if (p.status !== "active" || !has(p, "reviewer", "quality_approver", "document_controller")) continue;
    const why = whyNotReviewer(db, issueId, p, people);
    if (why) not.push({ person: p, why });
    else able.push(p);
  }
  return { able, not };
}

/**
 * The two names AEGIS suggests: those who reviewed it last time; for a first review, one from Quality and the head of the
 * work, who is the process owner when AEGIS knows them by name or job title, else the author's line manager.
 */
export function suggestedReviewers(db: Db, issueId: number): number[] {
  const { able } = reviewersFor(db, issueId);
  const last = latestRound(db, issueId).map((r) => r.reviewer_id).filter((id) => able.some((p) => p.id === id));
  if (last.length) return last;
  const { doc, issue } = reviewedTogether(db, issueId)[0];
  const same = (a: string | null, b: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  const author = getUser(db, issue.author_id)!;
  const head = able.find((p) => same(p.name, doc.process_owner) || same(p.job_title, doc.process_owner)) ?? able.find((p) => same(p.hr_id, author.manager_hr_id));
  const quality = able.find((p) => p.id !== head?.id && has(p, "quality_approver", "document_controller")) ?? able.find((p) => p.id !== head?.id && /quality/i.test(p.job_title));
  return [quality, head].filter((p): p is User => !!p).map((p) => p.id);
}

// ── A reviewer who does not answer ──

/** GEN-15: the reviewer said it is not theirs, and Document Control has it to give to another or to send back. */
const reviewBack = (db: Db, r: Pick<ReviewRow, "id" | "reviewer_id">) => givenBack(db, `review:${r.id}`, r.reviewer_id, "manageDocuments");

/** DC-32: why this reviewer may be replaced now, as a sentence; null while they still have time, can sign in and have not said it is not theirs. */
export function whyReplace(db: Db, r: Pick<ReviewRow, "id" | "reviewer_id" | "due_on">, today = cairoDay()): string | null {
  const p = getUser(db, r.reviewer_id)!;
  if (p.status !== "active") return `${p.name} no longer has an active account.`;
  if (!p.has_password) return `${p.name} has not set a password yet, so cannot sign in to answer.`;
  const back = reviewBack(db, r);
  if (back) return `${p.name} said it is not theirs to review: ${back.reason.replace(/[.!?]?$/, ".")}`;
  return r.due_on < today ? `${p.name} has not answered by ${showDate(r.due_on)}.` : null;
}

/** Every review waiting for a reviewer who may be replaced, once for each pack, the longest waiting first. */
export function silentReviews(db: Db, today = cairoDay()): (ReviewRow & { code: string; title: string; why: string; back: User | null })[] {
  const open = db.prepare("SELECT id FROM issues WHERE status = 'in_review' ORDER BY id").all() as { id: number }[];
  return open
    .filter(({ id }) => reviewedTogether(db, id)[0].issue.id === id)
    .flatMap(({ id }) => {
      const doc = getDocumentById(db, getIssue(db, id)!.document_id)!;
      return latestRound(db, id).filter((r) => !r.responded_at).map((r) => ({ ...r, code: doc.code, title: doc.title, why: whyReplace(db, r, today), back: reviewBack(db, r)?.to ?? null }));
    })
    .filter((r): r is ReviewRow & { code: string; title: string; why: string; back: User | null } => !!r.why)
    .sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id - b.id);
}

/**
 * DC-32: Document Control names another reviewer in place of one who has not answered in time, or cannot sign in. The
 * document stays in review, the answers of the others stand, and the new reviewer gets the full time.
 */
export function replaceReviewer(db: Db, controller: User, reviewId: number, newReviewerId: number, today = cairoDay()): User {
  assertCan(controller, "manageDocuments");
  const row = db.prepare("SELECT issue_id FROM reviews WHERE id = ?").get(reviewId) as { issue_id: number } | undefined;
  const review = row && latestRound(db, row.issue_id).find((r) => r.id === reviewId);
  if (!review || getIssue(db, review.issue_id)!.status !== "in_review") throw new AegisError("This review is no longer waiting for an answer.");
  if (review.responded_at) throw new AegisError(`${review.reviewer_name} has already answered.`);
  const why = whyReplace(db, review, today);
  if (!why) throw new AegisError(`${review.reviewer_name} still has until ${showDate(review.due_on)} to answer.`);
  const person = getUser(db, newReviewerId);
  if (!person) throw new AegisError("Choose who reviews it instead.");
  const no = whyNotReviewer(db, review.issue_id, person);
  if (no) throw new AegisError(`${person.name} ${no}.`);
  const due = addWorkingDays(today, num(db, "P-01"));
  const at = nowIso();
  tx(db, () => {
    for (const p of reviewedTogether(db, review.issue_id)) {
      const rows = latestRound(db, p.issue.id);
      const own = rows.find((r) => r.reviewer_id === review.reviewer_id && !r.responded_at);
      if (!own) continue;
      if (reviewsOf(db, p.issue.id).some((r) => r.round === own.round && r.reviewer_id === person.id)) throw new AegisError(`${person.name} is already a reviewer of ${p.doc.code} in this round.`);
      endReview(db, own.id, "replaced", actorOf(controller), why, at);
      db.prepare("INSERT INTO reviews (issue_id, round, reviewer_id, assigned_at, due_on) VALUES (?, ?, ?, ?, ?)").run(p.issue.id, own.round, person.id, at, due);
      audit(db, actorOf(controller), {
        action: "Reviewer replaced", entity: "document", ref: p.doc.code,
        summary: `${why} ${person.name} reviews ${issueLabel(p.doc, p.issue)} instead, due ${due}. It stays in review.`,
        before: { reviewer: review.reviewer_name, due: own.due_on }, after: { reviewer: person.name, due, round: own.round }, reason: why,
      }, at);
    }
  });
  return person;
}

// ── Comments, the author's reply, and two rounds without agreement ──

/** Writes one decision about an issue. The database keeps it as it is for ever. */
export function writeDecision(db: Db, issueId: number, kind: IssueDecision, by: Actor, reason: string, details: Record<string, unknown> = {}, round: number | null = null, at = nowIso()) {
  db.prepare("INSERT INTO issue_decisions (issue_id, kind, round, decided_by, decided_at, reason, details) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(issueId, kind, round, by.id === SYSTEM.id ? null : by.id, at, reason, JSON.stringify(details));
}

export type DecisionRow = { id: number; issue_id: number; kind: IssueDecision; round: number | null; decided_by: number | null; decider: string | null; decided_at: string; reason: string; details: string };

export function decisionsOf(db: Db, issueId: number): DecisionRow[] {
  return db.prepare("SELECT x.*, u.name AS decider FROM issue_decisions x LEFT JOIN users u ON u.id = x.decided_by WHERE x.issue_id = ? ORDER BY x.id").all(issueId) as DecisionRow[];
}

/** The comments of the last round have been settled by the Quality Approver: it goes on as it is. */
export function isSettled(db: Db, issueId: number): boolean {
  const round = latestRound(db, issueId)[0]?.round;
  return decisionsOf(db, issueId).some((d) => d.kind === "settled" && d.round === round);
}

/** The rounds that ended with comments still standing, on the document as it was reviewed. */
export function roundsWithComments(db: Db, issueId: number): number {
  return new Set(reviewsOf(db, issueId).filter((r) => r.outcome === "comments" && !r.ended).map((r) => r.round)).size;
}

/** After this many rounds of comments, the Quality Approver may decide. */
export const ROUNDS_BEFORE_SETTLING = 2;

/** DC-33: may the Quality Approver settle it now? In Draft after two rounds of comments, with nothing changed since the last. */
export function canSettle(db: Db, user: User, issueId: number): boolean {
  const items = reviewedTogether(db, issueId);
  if (items[0].issue.id !== issueId || items[0].issue.status !== "draft" || !has(user, "quality_approver") || authorsOf(db, issueId).has(user.id)) return false;
  const rows = latestRound(db, issueId);
  return rows.some((r) => r.outcome === "comments") && rows.every((r) => r.responded_at) && roundsWithComments(db, issueId) >= ROUNDS_BEFORE_SETTLING
    && items.every((p) => latestRound(db, p.issue.id).every((r) => r.read_sha256 === whatIsRead(db, p)));
}

/** DC-33: two rounds and still no agreement. The Quality Approver reads the comments, writes why, and it goes on to the signature as it is. */
export function settleComments(db: Db, approver: User, issueId: number, reason: string) {
  assertCan(approver, "approveQuality");
  const why = requireReason(reason);
  if (!canSettle(db, approver, issueId)) throw new AegisError("The Quality Approver settles the comments after two rounds of them, while nothing has been changed since the last. Send it back to its reviewers instead.");
  const at = nowIso();
  tx(db, () => {
    for (const p of reviewedTogether(db, issueId)) {
      const rows = latestRound(db, p.issue.id);
      writeDecision(db, p.issue.id, "settled", actorOf(approver), why, { reviewers: rows.map((r) => r.reviewer_name) }, rows[0]?.round ?? null, at);
      db.prepare("UPDATE issues SET status = 'in_review' WHERE id = ?").run(p.issue.id);
      audit(db, actorOf(approver), {
        action: "Comments settled", entity: "document", ref: p.doc.code,
        summary: `${approver.name} read the comments of ${rows.filter((r) => r.outcome === "comments").map((r) => r.reviewer_name).join(", ") || "the reviewers"} on ${issueLabel(p.doc, p.issue)} and sent it to the signature as it is.`,
        before: { status: "draft" }, after: { status: "in_review", round: rows[0]?.round }, reason: why,
      }, at);
    }
  });
}

/** The author's reply to the comments of the round before this one, for its reviewers to read beside what changed. */
export function replyBefore(db: Db, issueId: number, round: number): DecisionRow | null {
  return decisionsOf(db, issueId).filter((d) => d.kind === "reply" && d.round !== null && d.round < round).at(-1) ?? null;
}

/** The last answer of a reviewer who is asked again now, to show them what changed since. None when they are not asked, or were never asked before. */
export function answerBefore(db: Db, issueId: number, reviewerId: number): ReviewRow | null {
  if (!latestRound(db, issueId).some((r) => r.reviewer_id === reviewerId && !r.responded_at)) return null;
  const given = reviewsOf(db, issueId).filter((r) => r.reviewer_id === reviewerId && r.responded_at);
  return given.sort((a, b) => a.id - b.id).at(-1) ?? null;
}

/** The answers of the last round that were given on the document as it was before, so they cannot carry an approval (DC-31). */
export function answeredBefore(db: Db, issueId: number): ReviewRow[] {
  return reviewedTogether(db, issueId).flatMap((p) => latestRound(db, p.issue.id).filter((r) => r.responded_at && r.read_sha256 !== whatIsRead(db, p)));
}

/** DC-07, DC-31: refuses an approval unless every reviewer answered on this document as it is, and the approver is not one of them. */
export function assertReviewed(db: Db, item: Reviewed, approver: User) {
  const rows = latestRound(db, item.issue.id);
  if (!rows.length || rows.some((r) => !r.responded_at)) throw new AegisError("Every reviewer must record their review first.");
  if (rows.some((r) => r.outcome === "comments") && !isSettled(db, item.issue.id)) {
    throw new AegisError(`${rows.filter((r) => r.outcome === "comments").map((r) => r.reviewer_name).join(", ")} asked for changes in ${item.doc.code}. Make them, or answer the comments, and send it back.`);
  }
  const before = rows.filter((r) => r.read_sha256 !== whatIsRead(db, item));
  if (before.length) throw new AegisError(`${before.map((r) => r.reviewer_name).join(", ")} answered on ${item.doc.code} as it was before. Open it for changes and send it for review again.`);
  if (rows.some((r) => r.reviewer_id === approver.id)) throw new AegisError(`${approver.name} reviewed ${item.doc.code}, and whoever reviews it does not approve it.`);
  if (!paperSaysIt(db, item)) throw new AegisError(`${item.doc.code} was changed after its paper was made. Make its paper again, then print and sign that one.`);
}
