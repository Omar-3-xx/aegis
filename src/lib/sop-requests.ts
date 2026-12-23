import { inside, type Lang } from "./arabic.ts";
import { AegisError, audit, requireReason, SYSTEM, type Actor } from "./audit.ts";
import {
  cancelDocument, deleteDraft, documentTitle, dueForReview, effectiveIssue, getDocument, getDocumentById, getIssue, issueLabel, issuesOf, openIssue, openRevision, pad, recordPeriodicReview, type DocType, type DocumentRow, type FormsAfter, type IssueRow, type IssueStatus,
  type Retention,
} from "./documents.ts";
import { headOf } from "./heads.ts";
import { mayWrite } from "./issue-manager.ts";
import { lines, oneOf } from "./issue-setup.ts";
import { nearTitles } from "./near-titles.ts";
import { visibleDocuments } from "./navigator.ts";
import { createWithForms, usualRetention } from "./pack.ts";
import { getRecord, isQuality, seenRecord, tell, type Kind } from "./quality-record.ts";
import { sopOfAction } from "./request-links.ts";
import { departments, num } from "./settings.ts";
import { signature } from "./signature.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, addWorkingDays, cairoDay, isDay, nowIso, showDate } from "./time.ts";
import { isManagerOfAnyone } from "./training.ts";
import { actorOf, assertCan, can, getUser, has, listUsers, type User } from "./users.ts";

/**
 * DC-44 to DC-47: QAS001-F01, the request for a new SOP, for a change to one or for its cancellation. Any manager asks, in
 * three questions; a Quality Approver says whether Sato needs it; Document Control starts it, with everything AEGIS already
 * knows filled in. A CAPA, a change or a periodic review that needs an SOP changed makes the same request, so every issue of
 * an SOP can say why it was opened. The code is given as it always was, when Document Control starts the draft.
 */
export const REQUEST_KINDS = { new: "A new SOP", change: "A change to an SOP", cancel: "The cancellation of a document" } as const;
export type RequestKind = keyof typeof REQUEST_KINDS;
export const SOON = { normal: "In the usual order", urgent: "Someone is waiting for it: the Authority, or an inspection" } as const;
export type Soon = keyof typeof SOON;
/** "Everyone", among the departments that will work by it. */
export const EVERYONE = "*";
/** Two weeks with nothing written: is it still wanted? */
export const QUIET_DAYS = 14;

export type SopRequest = {
  id: number; number: string; kind: RequestKind; title: string; document_id: number | null; code: string | null; type: DocType; department: string | null; why: string; who: string[]; soon: Soon;
  source: "person" | "action" | "change" | "periodic";
  /** The CAPA or the change it came from, and its action. */
  record_id: number | null; record_kind: Kind | null; record_number: string | null; action_id: number | null; action_no: number | null; action_status: string | null; from_issue_id: number | null;
  asked_by: number; asker: string; asked_at: string; due_on: string;
  decision: "yes" | "no" | null; reason: string; decided_by: number | null; decider: string | null; decided_at: string | null; recorded_by: number | null; recorder: string | null; signed_on: string | null; scan_sha256: string | null;
  started_at: string | null; started_by: number | null; starter: string | null; issue_id: number | null; issue_no: number | null; issue_status: IssueStatus | null; issue_code: string | null; author_id: number | null; author: string | null;
  issue_opened_at: string | null;
  withdrawn_at: string | null; withdrawn_by: number | null; withdrawer: string | null; withdrawn_why: string;
};

const SELECT = `SELECT q.*, COALESCE(d.type, 'SOP') AS type, d.code, r.kind AS record_kind, r.number AS record_number, a.no AS action_no, a.status AS action_status, u.name AS asker, k.name AS decider, c.name AS recorder, s.name AS starter,
  i.issue_no, i.status AS issue_status, i.created_at AS issue_opened_at, x.code AS issue_code, i.author_id, w.name AS author, t.name AS withdrawer
  FROM sop_requests q JOIN users u ON u.id = q.asked_by LEFT JOIN documents d ON d.id = q.document_id LEFT JOIN qa_records r ON r.id = q.record_id LEFT JOIN qa_actions a ON a.id = q.action_id
  LEFT JOIN users k ON k.id = q.decided_by LEFT JOIN users c ON c.id = q.recorded_by LEFT JOIN users s ON s.id = q.started_by LEFT JOIN issues i ON i.id = q.issue_id LEFT JOIN documents x ON x.id = i.document_id
  LEFT JOIN users w ON w.id = i.author_id LEFT JOIN users t ON t.id = q.withdrawn_by`;
const asRequest = (row: unknown): SopRequest => { const r = row as Omit<SopRequest, "who"> & { who: string }; return { ...r, who: JSON.parse(r.who) as string[] }; };

export function getRequest(db: Db, id: number): SopRequest | null {
  const row = db.prepare(`${SELECT} WHERE q.id = ?`).get(id);
  return row ? asRequest(row) : null;
}
export function requestByNumber(db: Db, number: string): SopRequest | null {
  const row = db.prepare(`${SELECT} WHERE q.number = ?`).get(number.trim().toUpperCase());
  return row ? asRequest(row) : null;
}
const where = (db: Db, sql: string, ...args: (string | number)[]) => db.prepare(`${SELECT} WHERE ${sql}`).all(...args).map(asRequest);

/** Why an issue was opened: every request that led to it, the first first (DC-47). */
export const requestsOfIssue = (db: Db, issueId: number) => where(db, "q.issue_id = ? ORDER BY q.id", issueId);
export const requestOfAction = (db: Db, actionId: number) => where(db, "q.action_id = ?", actionId)[0] ?? null;
export const requestsOfDocument = (db: Db, documentId: number) => where(db, "q.document_id = ? OR i.document_id = ? ORDER BY q.id DESC", documentId, documentId);

// ── Where it stands ──

export type RequestState = "asked" | "refused" | "agreed" | "begun" | "done" | "dropped" | "withdrawn";
export const REQUEST_STATES: Record<RequestState, { en: string; ar: string }> = {
  asked: { en: "Waiting for the decision", ar: "في انتظار القرار" },
  refused: { en: "Not needed", ar: "لا حاجة إليها" },
  agreed: { en: "Agreed, to be started", ar: "تمت الموافقة، ولم تبدأ الكتابة" },
  begun: { en: "On its way", ar: "قيد الإعداد" },
  done: { en: "Done", ar: "تم" },
  dropped: { en: "Ended before it was in use", ar: "انتهت قبل أن تصبح سارية" },
  withdrawn: { en: "Withdrawn", ar: "تم سحبها" },
};
export function stateOf(r: Pick<SopRequest, "withdrawn_at" | "decision" | "started_at" | "kind" | "issue_status">): RequestState {
  if (r.withdrawn_at) return "withdrawn";
  if (r.decision !== "yes") return r.decision === "no" ? "refused" : "asked";
  if (!r.started_at) return "agreed";
  if (r.kind === "cancel" || r.issue_status === "effective" || r.issue_status === "obsolete") return "done";
  return r.issue_status === "cancelled" ? "dropped" : "begun";
}
export const isWaiting = (r: SopRequest) => stateOf(r) === "asked" || stateOf(r) === "agreed";
/** DC-47: it was added to an issue that was already on its way. */
export const addedLater = (r: SopRequest) => !!r.started_at && !!r.issue_opened_at && r.issue_opened_at < r.started_at;
/** Who ended the document of a request before its issue was in use, when, and why. */
export function endOf(db: Db, r: SopRequest): { by: string; at: string; why: string } | null {
  return (db.prepare("SELECT actor_name AS by, at, reason AS why FROM audit_events WHERE entity_ref = ? AND action IN ('Draft deleted', 'Document cancelled') ORDER BY seq DESC LIMIT 1").get(r.issue_code) as { by: string; at: string; why: string } | undefined) ?? null;
}

/** Who reads a request: whoever asked, Quality, the author it is written by, and whoever reads the record it came from. */
export function seesRequest(db: Db, user: User, r: SopRequest): boolean {
  if (r.asked_by === user.id || r.author_id === user.id || can(user, "readOpenIssues")) return true;
  if (r.record_id && r.record_kind && seenRecord(db, user, r.record_kind, r.record_id)) return true;
  // CM-02: the Inspector never hears of what is still on its way.
  return can(user, "readAllIssues") && ["done", "refused"].includes(stateOf(r));
}

export function listRequests(db: Db, user: User, all = false): SopRequest[] {
  return where(db, "1 = 1 ORDER BY q.id DESC").filter((r) => seesRequest(db, user, r) && (all || isWaiting(r) || stateOf(r) === "begun"));
}

export function requestFor(db: Db, user: User, id: number): SopRequest {
  const r = getRequest(db, id);
  if (!r || !seesRequest(db, user, r)) throw new AegisError("That request is not in your list.");
  return r;
}

/** What it is about, in a few words: "A change to QAS003 Data Integrity". */
export const requestLabel = (r: Pick<SopRequest, "kind" | "title" | "code">) => (r.kind === "new" ? `A new SOP: ${r.title}` : `${r.kind === "change" ? "A change to" : "Cancel"} ${r.code} ${r.title}`);
/** The same in the language of the person's pages. */
export const requestIn = (lang: Lang, r: Pick<SopRequest, "kind" | "title" | "code">) =>
  lang === "en" ? requestLabel(r) : r.kind === "new" ? `طلب SOP جديد: ${inside(r.title)}` : `${r.kind === "change" ? "طلب تعديل" : "طلب إلغاء"} ${inside(`${r.code} ${r.title}`)}`;
/** The CAPA or the change it came from, with the action, as both SOPs write it. */
export const cameFromRecord = (r: Pick<SopRequest, "record_number" | "action_no">) => (r.record_number ? `${r.record_number}${r.action_no ? `/C${r.action_no}` : ""}` : "");
/** The same on a screen: the number is for whoever may open that record. Anybody else reads what it was, and no more. */
export function cameFromFor(db: Db, user: User, r: SopRequest, lang: Lang = "en"): string {
  const number = cameFromRecord(r);
  if (!number || seenRecord(db, user, r.record_kind!, r.record_id!)) return number;
  return r.record_kind === "capa" ? (lang === "ar" ? "CAPA" : "a CAPA") : lang === "ar" ? "تغيير" : "a change";
}

// ── Asking (DC-44) ──

/** A new SOP and a cancellation are asked for by whoever leads people, or by Quality; a change, by anyone who works by it. */
export function mayAsk(db: Db, user: User, kind: RequestKind): boolean {
  if (!mayWrite(user)) return false;
  return kind === "change" || isQuality(user) || isManagerOfAnyone(db, user);
}

/** The departments people are in, by the staff list: those who will work by it are chosen among them. */
export function staffDepartments(db: Db): string[] {
  return (db.prepare("SELECT DISTINCT department FROM users WHERE status = 'active' AND trim(COALESCE(department, '')) <> '' ORDER BY department").all() as { department: string }[]).map((r) => r.department);
}
/** The job titles of the people who will work by it, as the staff list has them today: ticked for its training when it is approved. */
export function titlesOfWho(db: Db, who: readonly string[]): string[] {
  if (!who.length) return [];
  const chosen = new Set(who.map((w) => w.toLowerCase()));
  return [...new Set(listUsers(db).filter((u) => u.status === "active" && u.job_title.trim() && (chosen.has(EVERYONE) || chosen.has((u.department ?? "").toLowerCase()))).map((u) => u.job_title))].sort();
}

/** The code of a person's own department, when the staff list and QAS001 give it the same name. */
export const departmentOf = (db: Db, user: Pick<User, "department">): string | null =>
  departments(db).find((d) => [d.name.toLowerCase(), d.code.toLowerCase()].includes((user.department ?? "").trim().toLowerCase()))?.code ?? null;

const nextNumber = (db: Db, today: string): string => {
  const start = `REQ-${today.slice(0, 4)}-`;
  const { n } = db.prepare("SELECT COALESCE(MAX(CAST(substr(number, ?) AS INTEGER)), 0) + 1 AS n FROM sop_requests WHERE number LIKE ?").get(start.length + 1, `${start}%`) as { n: number };
  return `${start}${pad(n, 3)}`;
};

type NewRequest = {
  kind: RequestKind; title: string; documentId: number | null; department: string | null; why: string; who: readonly string[]; soon: Soon; source: SopRequest["source"]; recordId?: number | null; actionId?: number | null;
  fromIssueId?: number | null; agreedBy?: User;
};

function addRequest(db: Db, asker: Pick<User, "id" | "name">, r: NewRequest, today: string, at = nowIso()): SopRequest {
  const number = nextNumber(db, today);
  const yes = r.agreedBy ? ["yes", r.agreedBy.id, at, r.agreedBy.id] : [null, null, null, null];
  const id = Number(db.prepare(
    `INSERT INTO sop_requests (number, kind, title, document_id, department, why, who, soon, source, record_id, action_id, from_issue_id, asked_by, asked_at, due_on, decision, decided_by, decided_at, recorded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(number, r.kind, r.title, r.documentId, r.department, r.why, JSON.stringify(r.who), r.soon, r.source, r.recordId ?? null, r.actionId ?? null, r.fromIssueId ?? null, asker.id, at, addWorkingDays(today, num(db, "P-01")), ...yes).lastInsertRowid);
  const made = getRequest(db, id)!;
  const from = cameFromRecord(made);
  audit(db, actorOf(r.agreedBy ?? asker), {
    action: "Request made (QAS001-F01)", entity: "request", ref: number,
    summary: `${number}: ${requestLabel(made)}. ${r.agreedBy ? `Agreed with ${from}` : `Asked by ${asker.name}${from ? `, from ${from}` : r.source === "periodic" ? ", at its periodic review" : ""}`}.`,
    after: { kind: REQUEST_KINDS[r.kind], title: r.title, document: made.code, why: r.why, who: r.who, soon: SOON[r.soon], asker: asker.name, ...(from ? { from } : {}) },
  }, at);
  return made;
}

export type AskInput = {
  kind: string; title: string; code: string; why: string; who: readonly string[]; soon: string;
  /** The person said that none of the documents near it covers it, and the codes they were shown when they said so. */
  none: boolean; shown: readonly string[];
};

/** DC-44: three questions, and AEGIS fills in the form. A title near one Sato has is answered first: that one may only need a change. */
export function ask(db: Db, user: User, input: AskInput, today = cairoDay()): SopRequest {
  const kind = oneOf(input.kind, REQUEST_KINDS, "what you are asking for");
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  if (!mayAsk(db, user, kind)) throw new AegisError("A new SOP, or the end of one, is asked for by whoever leads the people who work by it. Ask your line manager, or ask for a change to one you work by.");
  const soon = oneOf(input.soon, SOON, "how soon it is needed");
  if (kind !== "new") {
    const why = lines(input.why, kind === "change" ? "what should change, and why" : "why it is no longer needed", 5, 2000);
    const seen = visibleDocuments(db, user).find((d) => d.code === input.code.trim().toUpperCase());
    const doc = seen ? getDocumentById(db, seen.id)! : null;
    if (!doc) throw new AegisError("There is no document with that code in your Navigator.");
    if (!effectiveIssue(db, doc.id)) throw new AegisError(`${doc.code} is not in use yet. Tell its author what should be different.`);
    if (kind === "cancel" && where(db, "q.document_id = ? AND q.kind = 'cancel'", doc.id).some(isWaiting)) throw new AegisError(`The cancellation of ${doc.code} is already asked for.`);
    return tx(db, () => addRequest(db, user, { kind, title: doc.title, documentId: doc.id, department: doc.department, why, who: [], soon, source: "person" }, today));
  }
  const title = documentTitle(input.title);
  const why = lines(input.why, "what goes wrong today without it", 5, 2000);
  const known = new Set([EVERYONE, ...staffDepartments(db)]);
  const who = [...new Set(input.who)].filter((w) => known.has(w));
  if (!who.length) throw new AegisError("Say who will work by it: choose at least one department.");
  const same = where(db, "q.kind = 'new' AND q.title = ? COLLATE NOCASE", title).find((r) => isWaiting(r) || stateOf(r) === "begun");
  if (same) throw new AegisError(`${same.asker} already asked for it: ${same.number}.`);
  const near = nearTitles(title, visibleDocuments(db, user).filter((d) => d.type !== "Form" && d.type !== "Appendix"));
  const unread = near.filter((d) => !input.none || !input.shown.includes(d.code));
  if (unread.length) throw new AegisError(`Near this one: ${unread.map((d) => `${d.code} ${d.title}`).join("; ")}. If one of them covers it, ask for a change there. If none does, say so and send it again.`);
  return tx(db, () => addRequest(db, user, { kind, title, documentId: null, department: departmentOf(db, user), why, who: who.includes(EVERYONE) ? [EVERYONE] : who, soon, source: "person" }, today));
}

export function withdrawRequest(db: Db, user: User, id: number, reason: string) {
  const r = requestFor(db, user, id);
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  if (r.asked_by !== user.id && !isQuality(user)) throw new AegisError("Only whoever asked, or Quality, withdraws a request.");
  if (r.source === "action" && r.action_status !== "withdrawn") throw new AegisError(`It belongs to ${cameFromRecord(r)}. Withdraw that action, and the request goes with it.`);
  if (!isWaiting(r)) throw new AegisError(`${r.number} is ${REQUEST_STATES[stateOf(r)].en.toLowerCase()}, so it is not withdrawn.`);
  const why = requireReason(reason);
  tx(db, () => endRequest(db, user, r, why));
}
function endRequest(db: Db, user: User, r: SopRequest, why: string) {
  const at = nowIso();
  db.prepare("UPDATE sop_requests SET withdrawn_at = ?, withdrawn_by = ?, withdrawn_why = ? WHERE id = ?").run(at, user.id, why, r.id);
  audit(db, actorOf(user), { action: "Request withdrawn", entity: "request", ref: r.number, summary: `${r.number} was withdrawn: ${requestLabel(r)}.`, reason: why }, at);
}

// ── Deciding (DC-45) ──

/** P-11: Quality chose that the decision is signed in AEGIS. Until then it stands on the signed paper, and its scan is kept. */
export const signedHere = (db: Db) => num(db, "P-11") === 1;
export const wantsPaper = (db: Db, r: Pick<SopRequest, "scan_sha256">) => !signedHere(db) && !r.scan_sha256;

export type Paper = { signedOn: string; scan: string };
function checkPaper(db: Db, r: SopRequest, paper: Paper | null, today: string): Paper {
  if (!paper?.scan) throw new AegisError("Attach the scan of the signed request, QAS001-F01.");
  if (!isDay(paper.signedOn) || paper.signedOn > today || paper.signedOn < cairoDay(r.asked_at)) throw new AegisError(`Give the day the request was signed, from ${showDate(cairoDay(r.asked_at))} to today.`);
  const other = db.prepare("SELECT number FROM sop_requests WHERE scan_sha256 = ? AND id <> ?").get(paper.scan, r.id) as { number: string } | undefined;
  if (other) throw new AegisError(`That scan is the signed form of ${other.number}. Attach the one of ${r.number}.`);
  return paper;
}

/** Who may decide it, or null: a Quality Approver, never a System Administrator (AC-08). */
export const decides = (user: User) => has(user, "quality_approver") && !has(user, "system_admin");
export const approversOf = (db: Db) => listUsers(db).filter(decides);

export type RequestDecision = { yes: boolean; reason: string; paper: Paper | null; /** Named by Document Control, who records what was signed on the paper. */ approverId?: number; forms?: FormsAfter };

/**
 * DC-45: do we need it? A Quality Approver decides. On the signed paper, whose scan is kept with it, Document Control may record
 * it in the name of whoever signed, as it records an approval (DC-07); signed in AEGIS, only the approver can. A cancellation
 * that is agreed is carried out at once, by the approver.
 */
export function decideRequest(db: Db, user: User, id: number, input: RequestDecision, today = cairoDay()): SopRequest {
  const here = signedHere(db);
  const sign = here ? signature(db, user) : null;
  const r = requestFor(db, user, id);
  if (stateOf(r) !== "asked") throw new AegisError(`${r.number} is ${REQUEST_STATES[stateOf(r)].en.toLowerCase()}. There is nothing to decide.`);
  const own = decides(user);
  const approver = own ? user : !here && r.kind !== "cancel" && can(user, "manageDocuments") && input.approverId ? getUser(db, input.approverId) : null;
  if (!approver || !decides(approver)) throw new AegisError(r.kind === "cancel" || here ? "A Quality Approver decides this." : "Name the Quality Approver who signed the request.");
  const reason = input.yes ? input.reason.trim() : lines(input.reason, "why it is not needed, for whoever asked", 5, 2000);
  const paper = here ? null : checkPaper(db, r, input.paper, today);
  return tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE sop_requests SET decision = ?, reason = ?, decided_by = ?, decided_at = ?, recorded_by = ?, signed_on = ?, scan_sha256 = ? WHERE id = ?")
      .run(input.yes ? "yes" : "no", reason, approver.id, at, user.id, paper?.signedOn ?? null, paper?.scan ?? null, r.id);
    audit(db, actorOf(user), {
      action: input.yes ? "Request agreed" : "Request refused", entity: "request", ref: r.number,
      summary: `${r.number}, ${requestLabel(r)}: ${input.yes ? "agreed" : "not needed"} by ${approver.name}${paper ? `, on the form signed on ${showDate(paper.signedOn)}` : ""}.`,
      after: { decision: input.yes ? "yes" : "no", approver: approver.name, ...(paper ? { signedOn: paper.signedOn, scan: paper.scan } : {}) }, reason: reason || undefined,
    }, at);
    tellRecord(db, user, r, input.yes ? "Its request was agreed" : "Its request was refused", `${r.number}${r.action_no ? `, for C${r.action_no}` : ""}.${reason ? ` ${reason}` : ""}`, at);
    if (input.yes && r.kind === "cancel") {
      const { gone } = cancelDocument(db, user, r.code!, requestRef(getRequest(db, r.id)!), r.why, today, input.forms);
      db.prepare("UPDATE sop_requests SET started_at = ?, started_by = ? WHERE id = ?").run(at, user.id, r.id);
      // Whatever still waited to change what is cancelled ends with it, and whoever asked is told.
      for (const x of where(db, "q.document_id IS NOT NULL AND q.id <> ? ORDER BY q.id", r.id)) if (isWaiting(x) && gone.includes(x.code!)) endRequest(db, user, x, `${x.code} was cancelled with ${r.number}.`);
    }
    releaseActions(db, actorOf(user));
    sign?.("request", r.number, `decision on the request ${r.number}`);
    return getRequest(db, r.id)!;
  });
}

/** How an audit record names the request it follows. */
const requestRef = (r: SopRequest) => `${r.number}${r.signed_on ? `, QAS001-F01 signed ${showDate(r.signed_on)}` : ""}`;

/** The record it came from says what became of it, while that record is open. A change that was no change ended when it was sent here. */
function tellRecord(db: Db, user: User, r: SopRequest, comment: string, detail: string, at: string) {
  const record = r.record_id ? getRecord(db, r.record_id) : null;
  if (record && !record.closed_at) tell(db, actorOf(user), record.id, comment, detail, {}, at);
}

// ── Starting (DC-46, DC-47) ──

export type StartInput = { title: string; department: string; owner: string; retention: string; authorId: number; forms: readonly string[]; line: string; paper: Paper | null };

/** The line of a request in the change history: what was asked for, and where it came from, as both SOPs write it. */
const lineOf = (r: SopRequest) => `${r.why.replace(/\s+/g, " ").trim()}${r.record_number ? ` (${cameFromRecord(r)})` : ""}`.slice(0, 500);

/** DC-47: the issue of its document that takes no reason now, and why: its reviewers are reading it, or it is signed and waits for its day. */
export function heldBy(db: Db, r: SopRequest): { issue: IssueRow; says: string } | null {
  const doc = r.document_id ? getDocumentById(db, r.document_id) : null;
  const open = doc ? openIssue(db, doc.id) : null;
  if (!open || open.status === "draft") return null;
  const label = issueLabel(doc!, open);
  return {
    issue: open,
    says: open.status === "approved" ? `${label} is signed and waits for its day. Start this once it is in use.` : `${label} is under review, and nothing is added to what its reviewers read. Start this once it is a draft again, or in use.`,
  };
}

/** What the form of Document Control starts with. Nothing is asked that AEGIS already knows. */
export function startWith(db: Db, controller: User, r: SopRequest): { title: string; department: string; owner: string; retention: Retention; authorId: number; line: string; open: IssueRow | null } {
  const doc = r.document_id ? getDocumentById(db, r.document_id) : null;
  const asker = getUser(db, r.asked_by)!;
  const last = doc ? getUser(db, issuesOf(db, doc.id)[0].author_id) : null;
  // The author never approves (AC-08), so whoever decides on requests is not put forward to write.
  const writes = (u: User | null): u is User => !!u && mayWrite(u) && !decides(u);
  const author = [last, asker, controller].find(writes) ?? controller;
  const department = doc?.department ?? r.department ?? "";
  return {
    title: r.title, department, owner: doc?.process_owner ?? asker.job_title, retention: doc?.retention_class ?? usualRetention(department), authorId: author.id, open: doc ? openIssue(db, doc.id) : null,
    line: doc ? lineOf(r) : "First issue.",
  };
}

/**
 * DC-46: Document Control starts what was agreed, with one button. A new SOP gets its code and its first issue; a change opens
 * the next issue. DC-47: when a draft of it is already on its way, the reason is added to that one, and to its line in the
 * change history while there is room: one issue at a time. Nothing is added to what reviewers are reading.
 */
export function startRequest(db: Db, controller: User, id: number, input: StartInput, today = cairoDay()): { request: SopRequest; issue: IssueRow; added: boolean; /** Its reason is in the change history of the issue. */ lined: boolean } {
  assertCan(controller, "manageDocuments");
  const r = requestFor(db, controller, id);
  if (stateOf(r) !== "agreed") throw new AegisError(`${r.number} is ${REQUEST_STATES[stateOf(r)].en.toLowerCase()}, so nothing is started from it.`);
  if (r.source === "action" && r.action_status === "withdrawn") throw new AegisError(`${cameFromRecord(r)} was withdrawn, so its SOP is not changed.`);
  const held = heldBy(db, r);
  if (held) throw new AegisError(held.says);
  const paper = wantsPaper(db, r) ? checkPaper(db, r, input.paper, today) : null;
  return tx(db, () => {
    const at = nowIso();
    if (paper) db.prepare("UPDATE sop_requests SET signed_on = ?, scan_sha256 = ? WHERE id = ?").run(paper.signedOn, paper.scan, r.id);
    const now = getRequest(db, r.id)!;
    const doc = r.document_id ? getDocumentById(db, r.document_id)! : null;
    const open = doc ? openIssue(db, doc.id) : null;
    const issue = doc
      ? open ?? openRevision(db, controller, doc.code, input.authorId, input.line)
      : createWithForms(db, controller, {
          type: "SOP", department: input.department, title: input.title, processOwner: input.owner, retention: input.retention as Retention, authorId: input.authorId, requestRef: requestRef(now), changeSummary: input.line,
        }, [...input.forms]).issue;
    db.prepare("UPDATE sop_requests SET started_at = ?, started_by = ?, issue_id = ? WHERE id = ?").run(at, controller.id, issue.id, r.id);
    const is = getDocumentById(db, issue.document_id)!;
    const label = issueLabel(is, issue);
    audit(db, actorOf(controller), {
      action: open ? "Reason added to an open issue" : "Request started", entity: "request", ref: r.number,
      summary: open ? `${r.number} is one more reason for ${label}, which is already on its way: ${r.why}` : `${label} was opened from ${r.number}${cameFromRecord(r) ? `, for ${cameFromRecord(r)}` : ""}.`,
      after: { issue: label, author: getUser(db, issue.author_id)!.name, ...(paper ? { signedOn: paper.signedOn, scan: paper.scan } : {}) },
    }, at);
    // The document's own history says so too, when its open issue gets one more reason.
    const longer = open ? `${open.change_summary.replace(/[\s.]+$/, "")}. ${lineOf(r)}` : "";
    const lined = !open || longer.length <= 500;
    if (open) {
      if (lined) db.prepare("UPDATE issues SET change_summary = ? WHERE id = ?").run(longer, open.id);
      audit(db, actorOf(controller), {
        action: "Reason added", entity: "document", ref: is.code,
        summary: `${label} is also written for ${requestRef(now)}${cameFromRecord(r) ? `, from ${cameFromRecord(r)}` : ""}: ${r.why}${lined ? "" : " Its line in the change history has no room for it, and is corrected there."}`,
        ...(lined ? { before: { changeSummary: open.change_summary }, after: { changeSummary: longer } } : {}),
      }, at);
    }
    tellRecord(db, controller, r, `${label} ${open ? "is on its way, and takes this in" : "opened"}`, `For ${r.action_no ? `C${r.action_no}` : r.number}. Its author is ${getUser(db, issue.author_id)!.name}.`, at);
    return { request: getRequest(db, r.id)!, issue: getIssue(db, issue.id)!, added: !!open, lined };
  });
}

/** The job titles its requests named, for the approval of an issue: whoever asked said who will work by it. */
export function titlesAskedFor(db: Db, issueId: number): string[] {
  return titlesOfWho(db, [...new Set(requestsOfIssue(db, issueId).flatMap((r) => r.who))]);
}

// ── From a CAPA, a change or a periodic review ──

export type ActionLink = { action_id: number; document_id: number | null; code: string | null; title: string | null; new_title: string | null; proof_at: string | null; proof_signed: number | null; proof_issue_id: number | null };
export function linkOf(db: Db, actionId: number): ActionLink | null {
  const row = db.prepare("SELECT l.*, d.code, d.title FROM action_documents l LEFT JOIN documents d ON d.id = l.document_id WHERE l.action_id = ?").get(actionId) as ActionLink | undefined;
  return row && (row.document_id || row.new_title) ? row : null;
}

/**
 * An action that is agreed and changes an SOP makes its request by itself: whoever approved the plan approved this too.
 * `agreed` is false for an action added later, once decisions are signed in AEGIS: nobody signed for that one, so it is asked for.
 */
export function requestsFromActions(db: Db, approver: User, recordId: number, today = cairoDay(), agreed = true) {
  const rows = db.prepare(
    `SELECT a.id, a.no, a.text, a.owner_id, l.document_id, l.new_title FROM qa_actions a JOIN action_documents l ON l.action_id = a.id
     WHERE a.record_id = ? AND a.status = 'open' AND (l.document_id IS NOT NULL OR l.new_title IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM sop_requests q WHERE q.action_id = a.id) ORDER BY a.no`,
  ).all(recordId) as { id: number; no: number; text: string; owner_id: number; document_id: number | null; new_title: string | null }[];
  for (const a of rows) {
    const owner = getUser(db, a.owner_id)!;
    const doc = a.document_id ? getDocumentById(db, a.document_id)! : null;
    if (doc && !effectiveIssue(db, doc.id)) throw new AegisError(`C${a.no} changes ${doc.code}, which is no longer in use. Its action needs another SOP first.`);
    const made = addRequest(db, owner, {
      kind: doc ? "change" : "new", title: doc?.title ?? a.new_title!, documentId: doc?.id ?? null, department: doc?.department ?? departmentOf(db, owner), why: a.text, who: [], soon: "normal", source: "action", recordId, actionId: a.id, agreedBy: agreed ? approver : undefined,
    }, today);
    tell(db, actorOf(approver), recordId, `${requestLabel(made)} asked for`, `${made.number}, for C${made.action_no}. ${agreed ? "Document Control starts it." : "A Quality Approver signs the decision."}`);
  }
}

/**
 * CA-10: the SOP of an action may never come: its draft is deleted, its document is cancelled, its request is refused, or a
 * newer issue takes its place before everyone signed. The action is then its owner's to report by hand, with the evidence,
 * and the record says so, once. Safe to run any number of times.
 */
export function releaseActions(db: Db, by: Actor = SYSTEM): number {
  const rows = db.prepare(
    `SELECT a.id, a.no, a.record_id, q.number, q.withdrawn_why, q.withdrawn_at FROM qa_actions a JOIN action_documents l ON l.action_id = a.id JOIN sop_requests q ON q.action_id = a.id LEFT JOIN issues i ON i.id = q.issue_id
     WHERE a.status = 'open' AND l.proof_at IS NULL AND l.ended_at IS NULL AND (q.withdrawn_at IS NOT NULL OR q.decision = 'no' OR i.status IN ('cancelled', 'obsolete')) ORDER BY a.id`,
  ).all() as { id: number; no: number; record_id: number; number: string; withdrawn_why: string; withdrawn_at: string | null }[];
  for (const a of rows) {
    const why = a.withdrawn_at ? `${a.number}: ${a.withdrawn_why}` : sopOfAction(db, a.id)!.over!;
    tx(db, () => {
      const at = nowIso();
      db.prepare("UPDATE action_documents SET ended_at = ? WHERE action_id = ?").run(at, a.id);
      tell(db, by, a.record_id, `C${a.no} is reported by hand`, `${why} Its owner says what was done, with the evidence.`, {}, at);
    });
  }
  return rows.length;
}

/** DC-24: a draft that is deleted takes nothing with it in silence: the action it was written for goes back to its owner. */
export function dropDraft(db: Db, user: User, code: string, reason: string): DocumentRow[] {
  return tx(db, () => {
    const gone = deleteDraft(db, user, code, reason);
    releaseActions(db, actorOf(user));
    return gone;
  });
}

/** CC-12: what was proposed as a change is a document only. It goes on as a request, with nothing written twice. */
export function requestFromChange(db: Db, user: User, change: { id: number; opened_by: number; department: string; title: string; why: string }, to: { code: string; title: string }, today = cairoDay()): SopRequest {
  const asker = getUser(db, change.opened_by)!;
  const code = to.code.trim().toUpperCase();
  const doc = code ? getDocument(db, code) : null;
  if (code && (!doc || doc.cancelled || !effectiveIssue(db, doc.id))) throw new AegisError("Choose the document in use that is to be changed.");
  return addRequest(db, asker, {
    kind: doc ? "change" : "new", title: doc?.title ?? documentTitle(to.title || change.title), documentId: doc?.id ?? null, department: doc?.department ?? change.department, why: change.why, who: [], soon: "normal", source: "change", recordId: change.id,
  }, today);
}

// ── The periodic review (DC-48) ──

/** The owner answers first; this many days before the review they have not, it goes to the Quality Approver as it is. */
export const OWNER_DAYS = 30;
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Who owns the work a document describes, as an account: the person or the job title it names, else whoever heads its department. */
export function ownerOf(db: Db, doc: Pick<DocumentRow, "process_owner" | "department">, users = listUsers(db)): User | null {
  const able = users.filter((u) => mayWrite(u));
  const named = able.filter((u) => same(u.name, doc.process_owner)).concat(able.filter((u) => same(u.job_title, doc.process_owner)));
  const head = () => headOf(users, departments(db).find((d) => d.code === doc.department)?.name ?? "");
  const one = named.find((u) => u.has_password && !u.locked) ?? named[0] ?? head();
  return one && mayWrite(one) ? one : null;
}

export type PeriodicAnswer = { id: number; issue_id: number; review_on: string; still: 0 | 1; note: string; by_id: number; by_name: string; at: string };
export function periodicAnswer(db: Db, issue: Pick<IssueRow, "id" | "next_review_date">): PeriodicAnswer | null {
  return (db.prepare("SELECT p.*, u.name AS by_name FROM periodic_answers p JOIN users u ON u.id = p.by_id WHERE p.issue_id = ? AND p.review_on IS ?").get(issue.id, issue.next_review_date) as PeriodicAnswer | undefined) ?? null;
}
/** The request its review made, while it waits or is on its way: the review is then answered by the new issue. */
export const requestOfReview = (db: Db, issueId: number) => where(db, "q.from_issue_id = ? ORDER BY q.id DESC", issueId).find((r) => isWaiting(r) || stateOf(r) === "begun") ?? null;

export type ReviewStands = { owner: User | null; said: PeriodicAnswer | null; request: SopRequest | null; /** The owner is asked first, until this day. */ ownerUntil: string | null };
/** Where the review of a document in use stands. An owner who decides on documents is not asked twice: they sign the review itself. */
export function reviewStands(db: Db, doc: DocumentRow, issue: Pick<IssueRow, "id" | "next_review_date">, today = cairoDay(), users = listUsers(db)): ReviewStands {
  const owner = ownerOf(db, doc, users), said = periodicAnswer(db, issue);
  const until = issue.next_review_date ? addDays(issue.next_review_date, -OWNER_DAYS) : "";
  return { owner, said, request: requestOfReview(db, issue.id), ownerUntil: owner && !decides(owner) && !said && until > today ? until : null };
}

/** DC-48: the owner of the work says whether it is still done this way. Still right goes to the Quality Approver, who signs; a change makes its request. */
export function answerPeriodic(db: Db, user: User, issueId: number, still: boolean, note: string, today = cairoDay()): SopRequest | null {
  const issue = getIssue(db, issueId);
  const doc = issue ? getDocumentById(db, issue.document_id)! : null;
  if (!issue || !doc || issue.status !== "effective") throw new AegisError("Only a document in use is reviewed.");
  if (ownerOf(db, doc)?.id !== user.id) throw new AegisError(`${doc.process_owner} answers for ${doc.code}.`);
  if (periodicAnswer(db, issue)) throw new AegisError("Your answer is already recorded.");
  if (!dueForReview(db, today).some((d) => d.issue_id === issue.id)) throw new AegisError(`${doc.code} is reviewed by ${showDate(issue.next_review_date)}. You are asked sixty days before. When something changes sooner, ask for a change.`);
  const waiting = requestOfReview(db, issue.id);
  if (waiting) throw new AegisError(`${waiting.number} already asks for its new issue.`);
  const said = lines(note, still ? "what you looked at to say so" : "what should change, and why", 5, 2000);
  return tx(db, () => {
    const at = nowIso();
    db.prepare("INSERT INTO periodic_answers (issue_id, review_on, still, note, by_id, at) VALUES (?, ?, ?, ?, ?, ?)").run(issue.id, issue.next_review_date, still ? 1 : 0, said, user.id, at);
    audit(db, actorOf(user), {
      action: "Periodic review: its owner answered", entity: "document", ref: doc.code, summary: `${user.name} says of ${issueLabel(doc, issue)}: ${still ? "the work is still done this way" : "it needs a change"}.`, after: { still, said },
    }, at);
    return still ? null : reviewAsks(db, user, doc, issue, said, today);
  });
}

const reviewAsks = (db: Db, asker: User, doc: DocumentRow, issue: IssueRow, why: string, today: string) =>
  addRequest(db, asker, { kind: "change", title: doc.title, documentId: doc.id, department: doc.department, why, who: [], soon: "normal", source: "periodic", fromIssueId: issue.id }, today);

/** DC-48: "Reviewed, no change" is not signed over an owner who still has time to answer, nor beside a request for the new issue. */
export function noChangeAtReview(db: Db, approver: User, issueId: number, note: string, today = cairoDay()) {
  const issue = getIssue(db, issueId);
  const doc = issue ? getDocumentById(db, issue.document_id) : null;
  if (issue && doc) {
    const { owner, request, ownerUntil } = reviewStands(db, doc, issue, today);
    if (request) throw new AegisError(`${request.number} asks for its new issue, and that answers its review.`);
    if (ownerUntil) throw new AegisError(`${owner!.name} owns the work, and has until ${showDate(ownerUntil)} to say whether it is still done this way.`);
  }
  recordPeriodicReview(db, approver, issueId, note, today);
}

/** The Quality Approver asks for the new issue at the review: when it needs a change, or at the second review without one. */
export function askAtReview(db: Db, approver: User, issueId: number, why: string, today = cairoDay()): SopRequest {
  assertCan(approver, "approveQuality");
  const issue = getIssue(db, issueId);
  if (!issue || issue.status !== "effective") throw new AegisError("Only the Effective issue is reviewed.");
  const waiting = requestOfReview(db, issueId);
  if (waiting) throw new AegisError(`${waiting.number} already asks for its new issue.`);
  const said = lines(why, "what should change, and why", 5, 2000);
  return tx(db, () => reviewAsks(db, approver, getDocumentById(db, issue.document_id)!, issue, said, today));
}
