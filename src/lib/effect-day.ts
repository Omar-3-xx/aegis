import { AegisError, audit, requireReason, SYSTEM } from "./audit.ts";
import { effectiveIssue, getDocumentById, getIssue, issueLabel, pad, type DocumentRow, type IssueRow } from "./documents.ts";
import { decisionsOf, writeDecision } from "./review-round.ts";
import { num } from "./settings.ts";
import { approvedPaperText } from "./sop-text.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, addMonths, cairoDay, isDay, nowIso, showDate, workingDaysBefore } from "./time.ts";
import { assignForIssue, supersedeOpenTraining } from "./training.ts";
import { actorOf, assertCan, can, getUser, has, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * DC-34 and DC-35: the day an approved issue takes effect. Nobody works to an SOP they were never trained on by accident:
 * from two working days before, the people who have not signed are shown to the Quality Approver, who lets it take effect
 * with a written reason, or waits. With no word from them it waits, and the issue in use stays in use. The documents of
 * one signed original take effect together or wait together.
 */
export type Waiting = { doc: DocumentRow; issue: IssueRow };
const DAYS_ASKED_BEFORE = 2;

/** The documents one signed original approved, still waiting for their day, the SOP before its forms. */
export function approvedTogether(db: Db, issueId: number): Waiting[] {
  const own = getIssue(db, issueId)!;
  if (own.status !== "approved") return [];
  const rows = db.prepare("SELECT * FROM issues WHERE status = 'approved' AND scan_sha256 = ? ORDER BY id").all(own.scan_sha256) as IssueRow[];
  const all = rows.map((issue) => ({ doc: getDocumentById(db, issue.document_id)!, issue }));
  const below = (p: Waiting) => all.some((x) => x.doc.id === p.doc.parent_id);
  return [...all.filter((p) => !below(p)), ...all.filter(below)];
}

export type Unsigned = { id: number; name: string; job_title: string; codes: string };

/**
 * The people given it to read who have not signed. A joiner still inside their first weeks (P-05) stops nobody: they have
 * that time for everything their job needs.
 */
export function unsigned(db: Db, issueId: number, today = cairoDay()): Unsigned[] {
  const ids = approvedTogether(db, issueId).map((p) => p.issue.id);
  if (!ids.length) return [];
  const rows = db.prepare(
    `SELECT u.id, u.name, u.job_title, u.joined_on, GROUP_CONCAT(d.code, ', ') AS codes FROM training t JOIN users u ON u.id = t.user_id JOIN documents d ON d.id = t.document_id
     WHERE t.issue_id IN (${ids.map(() => "?").join(", ")}) AND t.status = 'open' AND t.kind <> 'correction' AND u.status = 'active' GROUP BY u.id ORDER BY u.name`,
  ).all(...ids) as (Unsigned & { joined_on: string | null })[];
  const joining = num(db, "P-05");
  return rows.filter((r) => !(r.joined_on && isDay(r.joined_on) && addDays(r.joined_on, joining) >= today)).map(({ id, name, job_title, codes }) => ({ id, name, job_title, codes }));
}

/** AC-08: the author recorded the scan of their own document, so the person who signed says the signature is theirs. */
export function signatureToConfirm(db: Db, issueId: number): boolean {
  return approvedTogether(db, issueId).some((p) => p.issue.approval_recorded_by === p.issue.author_id && !decisionsOf(db, p.issue.id).some((d) => d.kind === "signature"));
}

/** The Quality Approver's last word on it: take effect, wait, or nothing yet. */
export function effectDecision(db: Db, issueId: number): "go" | "wait" | null {
  return decisionsOf(db, issueId).filter((d): d is typeof d & { kind: "go" | "wait" } => d.kind === "go" || d.kind === "wait").at(-1)?.kind ?? null;
}

/** What stops it from taking effect on its day, if that day were today. */
export function whatHolds(db: Db, issueId: number, today = cairoDay()): { people: Unsigned[]; signature: boolean } | null {
  const signature = signatureToConfirm(db, issueId);
  const people = effectDecision(db, issueId) === "go" ? [] : unsigned(db, issueId, today);
  return signature || people.length ? { people, signature } : null;
}

/** From two working days before its date, the people who have not signed are asked about (DC-35). */
export const nearItsDay = (issue: Pick<IssueRow, "effective_date">, today = cairoDay()) => workingDaysBefore(issue.effective_date!, DAYS_ASKED_BEFORE, today) <= today;

/** Approved documents whose day is close or past and that would wait today: the Quality Approver's list, by date. */
export function beforeTheDay(db: Db, today = cairoDay()): (Waiting & { people: Unsigned[]; signature: boolean; decided: "wait" | null })[] {
  const rows = db.prepare("SELECT id FROM issues WHERE status = 'approved' ORDER BY effective_date, id").all() as { id: number }[];
  return rows.flatMap(({ id }) => {
    const [root] = approvedTogether(db, id);
    if (root.issue.id !== id) return [];
    const held = whatHolds(db, id, today);
    if (!held) return [];
    // The signature is asked for at once; the people only once the day is two working days away.
    const near = nearItsDay(root.issue, today);
    if (!near && !held.signature) return [];
    return [{ ...root, people: near ? held.people : [], signature: held.signature, decided: effectDecision(db, id) === "wait" ? ("wait" as const) : null }];
  });
}

const needApproved = (db: Db, approver: User, issueId: number): Waiting[] => {
  assertCan(approver, "approveQuality");
  const items = approvedTogether(db, issueId);
  if (!items.length) throw new AegisError("Only an approved issue that waits for its date is decided here.");
  const wrote = items.find((p) => p.issue.author_id === approver.id);
  if (wrote) throw new AegisError(`You wrote ${wrote.doc.code}, so another Quality Approver decides this.`);
  return items;
};

/**
 * DC-35: the Quality Approver lets it take effect although people have not signed yet, and writes why; or says it waits.
 * The names are kept with the decision.
 */
export function decideEffect(db: Db, approver: User, issueId: number, choice: "go" | "wait", reason: string, today = cairoDay()) {
  const items = needApproved(db, approver, issueId);
  const people = unsigned(db, issueId, today);
  if (!people.length) throw new AegisError("Everyone given it has signed. There is nothing to decide.");
  const why = choice === "go" ? requireReason(reason) : reason.trim();
  const at = nowIso();
  tx(db, () => {
    for (const p of items) {
      writeDecision(db, p.issue.id, choice, actorOf(approver), why, { unsigned: people.map((x) => x.name) }, null, at);
      audit(db, actorOf(approver), {
        action: choice === "go" ? "Takes effect before everyone has signed" : "Waits until everyone has signed", entity: "document", ref: p.doc.code,
        summary: choice === "go"
          ? `${approver.name} lets ${issueLabel(p.doc, p.issue)} take effect on its date with ${countOf(people.length, "person", "people")} still to sign.`
          : `${approver.name} decided that ${issueLabel(p.doc, p.issue)} waits until its ${countOf(people.length, "person signs", "people sign")}. The issue in use stays in use.`,
        after: { unsigned: people.map((x) => x.name), effectiveDate: p.issue.effective_date }, reason: why || undefined,
      }, at);
    }
  });
  runEffectiveSwitch(db, today);
}

/** Whoever signed the original can no longer confirm it: their account is closed, or they are no longer a Quality Approver. */
export function signerGone(db: Db, issue: Pick<IssueRow, "approver_id">): boolean {
  const signer = getUser(db, issue.approver_id!)!;
  return signer.status !== "active" || !can(signer, "approveQuality");
}

/**
 * AC-08, DC-34: whoever signed the original confirms that the signature on the scan its author recorded is theirs. Once
 * they no longer can, another Quality Approver settles it, and writes how they know the signature.
 */
export function confirmSignature(db: Db, approver: User, issueId: number, today = cairoDay(), reason = "") {
  const items = needApproved(db, approver, issueId);
  const signer = getUser(db, items[0].issue.approver_id!)!;
  const other = items.some((p) => p.issue.approver_id !== approver.id);
  if (other && !items.every((p) => signerGone(db, p.issue))) throw new AegisError(`Only ${signer.name}, who signed the original, confirms the signature.`);
  if (!signatureToConfirm(db, issueId)) throw new AegisError("The signature is already confirmed.");
  const why = other ? requireReason(reason) : "";
  const at = nowIso();
  tx(db, () => {
    for (const p of items) {
      writeDecision(db, p.issue.id, "signature", actorOf(approver), why, { scan: p.issue.scan_sha256 }, null, at);
      audit(db, actorOf(approver), {
        action: "Signature confirmed", entity: "document", ref: p.doc.code,
        summary: other
          ? `${approver.name} confirmed the signature of ${signer.name} on the scanned original of ${issueLabel(p.doc, p.issue)}, because ${signer.name} no longer can. Its author recorded the scan.`
          : `${approver.name} confirmed that the signature on the scanned original of ${issueLabel(p.doc, p.issue)} is their own. Its author recorded the scan.`,
        after: { scan: p.issue.scan_sha256 }, reason: why || undefined,
      }, at);
    }
  });
  runEffectiveSwitch(db, today);
}

/** May this person be asked, or shown, what an approved issue waits for? */
export const decidesEffect = (db: Db, user: User, issueId: number): boolean =>
  has(user, "quality_approver") && !has(user, "system_admin") && approvedTogether(db, issueId).every((p) => p.issue.author_id !== user.id);

/**
 * DC-08, DC-35: on the effective date AEGIS makes the approved issue Effective and the previous issue Obsolete at the
 * same moment, with no one's action. An issue with people still to sign, or whose signature is not confirmed, waits: the
 * issue in use stays in use, and once the day is past AEGIS writes that it waited. When it does take effect, that day is
 * its effective date. Safe to run any number of times.
 */
export function runEffectiveSwitch(db: Db, today = cairoDay()): number {
  const due = db.prepare("SELECT id FROM issues WHERE status = 'approved' AND effective_date <= ? ORDER BY effective_date, id").all(today) as { id: number }[];
  let count = 0;
  const done = new Set<number>();
  for (const { id } of due) {
    if (done.has(id)) continue;
    const items = approvedTogether(db, id);
    items.forEach((p) => done.add(p.issue.id));
    const held = whatHolds(db, id, today);
    tx(db, () => {
      // The forms first: an SOP is never Effective ahead of a form it names.
      for (const p of [...items].reverse()) {
        if (held) holdOne(db, p, held, today);
        else takeEffect(db, p, today);
      }
    });
    if (!held) count += items.length;
  }
  return count;
}

const wasHeld = (db: Db, issueId: number) => decisionsOf(db, issueId).some((d) => d.kind === "held");

function holdOne(db: Db, { doc, issue }: Waiting, held: { people: Unsigned[]; signature: boolean }, today: string) {
  if (issue.effective_date! >= today || wasHeld(db, issue.id)) return;
  const why = held.signature ? "its signature is not confirmed yet" : `${countOf(held.people.length, "person has", "people have")} still to sign`;
  const at = nowIso();
  writeDecision(db, issue.id, "held", SYSTEM, `Its date came and ${why}.`, { planned: issue.effective_date, unsigned: held.people.map((x) => x.name) }, null, at);
  audit(db, SYSTEM, {
    action: "Waits past its effective date", entity: "document", ref: doc.code,
    summary: `${issueLabel(doc, issue)} did not take effect on ${issue.effective_date}: ${why}. ${effectiveIssue(db, doc.id) ? "The issue in use stays in use." : "Nothing is in use until it does."}`,
    after: { planned: issue.effective_date, unsigned: held.people.map((x) => x.name) },
  }, at);
}

function takeEffect(db: Db, { doc, issue }: Waiting, today: string) {
  const previous = effectiveIssue(db, doc.id);
  const at = nowIso();
  if (previous) {
    db.prepare("UPDATE issues SET status = 'obsolete', obsolete_on = ? WHERE id = ?").run(today, previous.id);
    supersedeOpenTraining(db, previous.id);
    audit(db, SYSTEM, { action: "Made Obsolete", entity: "document", ref: doc.code, summary: `${issueLabel(doc, previous)} became Obsolete when issue ${pad(issue.issue_no, 2)} became Effective.`, before: { status: "effective" }, after: { status: "obsolete" } }, at);
  }
  const waited = wasHeld(db, issue.id) && issue.effective_date! < today;
  if (waited) {
    // The day it really took effect is the day on the record; the copy AEGIS made says the day first planned, so it is made again.
    const next = addMonths(today, num(db, "P-03"));
    const copy = issue.effective_sha256 && approvedPaperText(db, issue) ? null : issue.effective_sha256;
    db.prepare("UPDATE issues SET status = 'effective', effective_date = ?, next_review_date = ?, effective_sha256 = ? WHERE id = ?").run(today, next, copy, issue.id);
  } else db.prepare("UPDATE issues SET status = 'effective' WHERE id = ?").run(issue.id);
  audit(db, SYSTEM, {
    action: "Made Effective", entity: "document", ref: doc.code,
    summary: waited ? `${issueLabel(doc, issue)} became Effective on ${today}. It was planned for ${issue.effective_date} and waited.` : `${issueLabel(doc, issue)} became Effective on ${issue.effective_date}.`,
    before: { status: "approved", ...(waited ? { effectiveDate: issue.effective_date } : {}) }, after: { status: "effective", ...(waited ? { effectiveDate: today } : {}) },
  }, at);
  // Whoever took this job after the approval is given it now, with the time a new job has.
  assignForIssue(db, issue.id, addDays(today, num(db, "P-05")));
}

/** One line for the lists: what an approved issue waits for. */
export function waitsFor(db: Db, issue: IssueRow, today = cairoDay()): string {
  const held = whatHolds(db, issue.id, today);
  if (held?.signature) return `${signerGone(db, issue) ? "Another Quality Approver" : getUser(db, issue.approver_id!)!.name}, to confirm the signature`;
  if (held?.people.length && issue.effective_date! < today) return `${countOf(held.people.length, "person", "people")} to sign, or the Quality Approver's word`;
  return `Its effective date, ${showDate(issue.effective_date)}`;
}
