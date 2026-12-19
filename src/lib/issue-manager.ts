import { AegisError, audit, requireReason, type Actor } from "./audit.ts";
import { answerTo, companies, contacts, fieldsOf, issueType, lines, listItems, oneOf, PRIORITIES, words, worker, type Field, type IssueType, type ListKind, type Priority } from "./issue-setup.ts";
import { seenDocument } from "./navigator.ts";
import { tx, type Db } from "./store/db.ts";
import { isDay, nowIso, showDate } from "./time.ts";
import { actorOf, can, getUser, has, type User } from "./users.ts";

/**
 * The Issue Manager (IM-03, IM-04, IM-07, IM-08): one record for each matter Quality follows to its end. Here is what
 * an issue is, who may see it, how it changes, its journal and its documents. How it is raised, worked on and closed
 * is in issue-workflow.ts; what Quality sets up is in issue-setup.ts.
 */
export type IssueState = "open" | "cleared" | "cancelled";
export const RAISED = "Raised";
export const STATE_LABELS: Record<IssueState, string> = { open: "Open", cleared: "Cleared", cancelled: "Cancelled" };

export type QualityIssue = {
  id: number; number: string; type_id: number; type: string; subject: string; details: string; company_id: number | null; company: string | null; contact_id: number | null; contact: string | null;
  priority: Priority; severity_id: number | null; severity: string | null; category_id: number | null; category: string | null; product_id: number | null; product: string | null;
  state: IssueState; status_id: number | null; status: string; raised_by: number; raiser: string; raised_at: string; handler_id: number; handler: string;
  target_on: string; follow_up_on: string; path_id: number | null; path: string | null; started_at: string | null; private: number; closed_at: string | null; closed_by: number | null; closer: string | null;
  conclusion: string | null; clears: IssueType["clears"]; lock_cleared: number;
  /** The ids of everyone who has handled it, with commas between them. */
  handlers: string | null;
};

const SELECT = `SELECT i.id, i.number, i.type_id, t.name AS type, i.subject, i.details, i.company_id, o.name AS company, i.contact_id, n.name AS contact,
  i.priority, i.severity_id, v.title AS severity, i.category_id, c.title AS category, i.product_id, p.title AS product,
  i.state, i.status_id, CASE i.state WHEN 'cleared' THEN 'Cleared' WHEN 'cancelled' THEN 'Cancelled' ELSE COALESCE(s.title, '${RAISED}') END AS status,
  i.raised_by, r.name AS raiser, i.raised_at, i.handler_id, h.name AS handler, i.target_on, i.follow_up_on, i.path_id, w.title AS path, i.started_at, i.private,
  i.closed_at, i.closed_by, x.name AS closer, i.conclusion, t.clears, t.lock_cleared,
  (SELECT GROUP_CONCAT(DISTINCT j.handler_id) FROM im_journal j WHERE j.issue_id = i.id) AS handlers
  FROM im_issues i JOIN im_types t ON t.id = i.type_id JOIN users r ON r.id = i.raised_by JOIN users h ON h.id = i.handler_id LEFT JOIN users x ON x.id = i.closed_by
  LEFT JOIN im_companies o ON o.id = i.company_id LEFT JOIN im_contacts n ON n.id = i.contact_id LEFT JOIN im_paths w ON w.id = i.path_id
  LEFT JOIN im_lists v ON v.id = i.severity_id LEFT JOIN im_lists c ON c.id = i.category_id LEFT JOIN im_lists p ON p.id = i.product_id LEFT JOIN im_lists s ON s.id = i.status_id`;

/** An issue's name everywhere, on its screen, in its journal, its papers and the audit trail: its number, ISS-2026-001 (IM-03). */
export const issueName = (i: Pick<QualityIssue, "number">) => i.number;

/** The number of an issue known only by its id. */
export function issueNumber(db: Db, id: number): string {
  const row = db.prepare("SELECT number FROM im_issues WHERE id = ?").get(id) as { number: string } | undefined;
  if (!row) throw new AegisError("That issue is not in your Issue Manager.");
  return row.number;
}

/**
 * The next number of the year on the Cairo calendar, ISS-2026-001, like every other record (CA-01). A number is never given
 * twice: it is the lowest one of the year not yet taken.
 */
export function nextIssueNumber(db: Db, today: string): string {
  const start = `ISS-${today.slice(0, 4)}-`;
  const taken = new Set((db.prepare("SELECT CAST(substr(number, ?) AS INTEGER) AS n FROM im_issues WHERE number LIKE ?").all(start.length + 1, `${start}%`) as { n: number }[]).map((r) => r.n));
  let n = 1;
  while (taken.has(n)) n += 1;
  return `${start}${String(n).padStart(3, "0")}`;
}

export function getQualityIssue(db: Db, id: number): QualityIssue | null {
  return (db.prepare(`${SELECT} WHERE i.id = ?`).get(id) as QualityIssue | undefined) ?? null;
}

// ── Who sees it (IM-07) ──

/**
 * The one rule of who sees an issue, used by every list, screen, file, report and count: the people it involves, the
 * people named on it, the people of its Organisational Areas unless it is private, and the roles that read every issue.
 */
function seenBy(user: User): { sql: string; args: (string | number)[] } {
  if (can(user, "readEveryIssue")) return { sql: "1 = 1", args: [] };
  if (user.status !== "active") return { sql: "1 = 0", args: [] };
  return {
    sql: `(i.raised_by = ? OR i.handler_id = ?
      OR EXISTS (SELECT 1 FROM im_actions a WHERE a.issue_id = i.id AND a.owner_id = ?)
      OR EXISTS (SELECT 1 FROM im_people q WHERE q.issue_id = i.id AND q.user_id = ?)
      OR (i.private = 0 AND EXISTS (SELECT 1 FROM im_areas a JOIN departments d ON d.code = a.department WHERE a.issue_id = i.id AND (d.code = ? COLLATE NOCASE OR d.name = ? COLLATE NOCASE))))`,
    args: [user.id, user.id, user.id, user.id, user.department ?? "", user.department ?? ""],
  };
}

/** The issue, or null when there is none or this person may not see it: the screen then says not found in both cases. */
export function seenIssue(db: Db, user: User, id: number): QualityIssue | null {
  const seen = seenBy(user);
  return (db.prepare(`${SELECT} WHERE i.id = ? AND ${seen.sql}`).get(id, ...seen.args) as QualityIssue | undefined) ?? null;
}

/** The numbers of the issues this person sees, by their address: the menu names the open issue by it, ISS-2026-001, never "Issue 1". */
export function issueNames(db: Db, user: User): Record<string, string> {
  const seen = seenBy(user);
  const rows = db.prepare(`SELECT i.id, i.number FROM im_issues i WHERE ${seen.sql}`).all(...seen.args) as { id: number; number: string }[];
  return Object.fromEntries(rows.map((r) => [String(r.id), r.number]));
}

/** An issue this person sees, or a refusal in words. */
export function issueFor(db: Db, user: User, id: number): QualityIssue {
  const issue = seenIssue(db, user, id);
  if (!issue) throw new AegisError("That issue is not in your Issue Manager.");
  return issue;
}

export const VIEWS = { open: "Open", mine: "With me", raised: "Raised by me", late: "Late", closed: "Closed", favourites: "Favourites", all: "All" } as const;
export type View = keyof typeof VIEWS;
export type IssueFilter = { view?: View; typeId?: number; q?: string };
export type IssueLine = QualityIssue & { waiting_for: string | null };

export function listIssues(db: Db, user: User, f: IssueFilter, today: string): IssueLine[] {
  const seen = seenBy(user);
  const where = [seen.sql];
  const args: (string | number)[] = [...seen.args];
  const view = f.view ?? "open";
  if (view === "open" || view === "mine" || view === "late") where.push("i.state = 'open'");
  if (view === "mine") { where.push("(i.handler_id = ? OR EXISTS (SELECT 1 FROM im_actions a WHERE a.issue_id = i.id AND a.owner_id = ? AND a.status = 'issued'))"); args.push(user.id, user.id); }
  if (view === "raised") { where.push("i.raised_by = ?"); args.push(user.id); }
  if (view === "late") { where.push("(i.target_on < ? OR EXISTS (SELECT 1 FROM im_actions a WHERE a.issue_id = i.id AND a.status = 'issued' AND a.due_on < ?))"); args.push(today, today); }
  if (view === "closed") where.push("i.state <> 'open'");
  if (view === "favourites") { where.push("EXISTS (SELECT 1 FROM im_favourites f WHERE f.issue_id = i.id AND f.user_id = ?)"); args.push(user.id); }
  if (f.typeId) { where.push("i.type_id = ?"); args.push(f.typeId); }
  const q = (f.q ?? "").trim().slice(0, 200);
  if (q) {
    const number = /^ISS-\d{4}-\d{3,}$/i.test(q) ? q.toUpperCase() : "";
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(`(i.number = ? COLLATE NOCASE OR i.subject LIKE ? ESCAPE '\\' OR i.details LIKE ? ESCAPE '\\' OR o.name LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM im_values x WHERE x.issue_id = i.id AND x.value LIKE ? ESCAPE '\\') OR EXISTS (SELECT 1 FROM im_journal j WHERE j.issue_id = i.id AND (j.comment LIKE ? ESCAPE '\\' OR j.detail LIKE ? ESCAPE '\\')))`);
    args.push(number, like, like, like, like, like, like, like);
  }
  const waiting = "(SELECT GROUP_CONCAT(u.name || ', ' || a.title, '; ') FROM im_actions a JOIN users u ON u.id = a.owner_id WHERE a.issue_id = i.id AND a.status = 'issued') AS waiting_for";
  return db.prepare(`${SELECT.replace(" FROM im_issues i", `, ${waiting} FROM im_issues i`)} WHERE ${where.join(" AND ")} ORDER BY i.id DESC`).all(...args) as IssueLine[];
}

// ── Who changes it ──

/** Everyone with an active account writes, except an Inspector, who only reads. */
export const mayWrite = (user: User) => user.status === "active" && !has(user, "inspector");

/** The handler, and Quality, change an open issue. */
export function canChange(user: User, i: Pick<QualityIssue, "state" | "handler_id">): boolean {
  return i.state === "open" && mayWrite(user) && (i.handler_id === user.id || can(user, "manageIssues"));
}

/** Everyone who sees an issue writes in its journal, until it is closed (and locked, where its type says so). */
export function canAdd(user: User, i: Pick<QualityIssue, "state" | "lock_cleared">): boolean {
  return mayWrite(user) && (i.state === "open" || !i.lock_cleared);
}

/** Who may see an issue is set by its handler while it is open, and by Quality at any time. */
export function canShare(user: User, i: Pick<QualityIssue, "state" | "handler_id">): boolean {
  return mayWrite(user) && (can(user, "manageIssues") || (i.state === "open" && i.handler_id === user.id));
}

/** The issue, when this person may change it. */
export function issueToChange(db: Db, user: User, id: number): QualityIssue {
  const issue = issueFor(db, user, id);
  if (issue.state !== "open") throw new AegisError("A closed issue is locked. Open it again first, with a reason.");
  if (!canChange(user, issue)) throw new AegisError("Only the handler of this issue, or Quality, changes it.");
  return issue;
}

// ── The journal (IM-04) ──

export type Entry = { id: number; no: number; comment: string; detail: string; by_name: string; passed_to: string | null; at: string; status: string; documents: number };

export function journalOfIssue(db: Db, id: number): Entry[] {
  return db.prepare(
    `SELECT j.id, j.no, j.comment, j.detail, j.by_name, u.name AS passed_to, j.at, j.status, (SELECT COUNT(*) FROM im_documents d WHERE d.journal_id = j.id) AS documents
     FROM im_journal j LEFT JOIN users u ON u.id = j.passed_to WHERE j.issue_id = ? ORDER BY j.no DESC`,
  ).all(id) as Entry[];
}

/** Writes one entry, with the status and the handler the issue has at that moment. Called inside the change it tells about. */
export function note(db: Db, id: number, by: Actor, comment: string, more: { detail?: string; passedTo?: number | null } = {}, at = nowIso()): number {
  const issue = getQualityIssue(db, id) as QualityIssue;
  const next = (db.prepare("SELECT COALESCE(MAX(no), 0) + 1 AS n FROM im_journal WHERE issue_id = ?").get(id) as { n: number }).n;
  return Number(db.prepare("INSERT INTO im_journal (issue_id, no, comment, detail, by_id, by_name, passed_to, at, status, handler_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, next, comment, more.detail ?? "", by.id, by.name, more.passedTo ?? null, at, issue.status, issue.handler_id,
  ).lastInsertRowid);
}

/** The audit record of a change to an issue, beside its journal entry. */
export function log(db: Db, by: Actor, id: number, action: string, summary: string, more: { before?: unknown; after?: unknown; reason?: string | null } = {}, at = nowIso()) {
  audit(db, by, { action, entity: "quality issue", ref: issueNumber(db, id), summary, ...more }, at);
}

export type EntryInput = { comment: string; detail?: string; passTo?: number | null; statusId?: number | null; document?: DocumentInput | null };

/** A new journal entry. The handler and Quality can pass the issue to another person, or move its status, with the same entry. */
export function writeEntry(db: Db, user: User, id: number, input: EntryInput): number {
  const issue = issueFor(db, user, id);
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  if (!canAdd(user, issue)) throw new AegisError("A closed issue is locked. Open it again first, with a reason.");
  const comment = words(input.comment, "a comment", 2, 200);
  const detail = (input.detail ?? "").trim() ? lines(input.detail ?? "", "the details", 1, 5000) : "";
  const passTo = input.passTo && input.passTo !== issue.handler_id ? input.passTo : null;
  const statusId = input.statusId === undefined || input.statusId === issue.status_id ? undefined : input.statusId;
  if (passTo || statusId !== undefined) issueToChange(db, user, id);
  const next = passTo ? worker(db, passTo, "who to pass it to") : null;
  const status = statusId ? inList(db, "status", statusId, "a status") : null;
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  return tx(db, () => {
    const at = nowIso();
    if (next) db.prepare("UPDATE im_issues SET handler_id = ? WHERE id = ?").run(next.id, id);
    if (statusId !== undefined) db.prepare("UPDATE im_issues SET status_id = ? WHERE id = ?").run(statusId, id);
    const entry = note(db, id, actorOf(user), comment, { detail, passedTo: next?.id }, at);
    if (doc) keepDocument(db, user, id, doc, entry, at);
    log(db, actorOf(user), id, "Journal entry written", `${user.name} wrote in the journal of ${issueNumber(db, id)}${next ? ` and passed it to ${next.name}` : ""}.`, {
      before: next || statusId !== undefined ? { handler: issue.handler, status: issue.status } : undefined,
      after: { comment, ...(detail ? { detail } : {}), ...(next ? { handler: next.name } : {}), ...(statusId !== undefined ? { status: status ?? RAISED } : {}), ...(doc ? { document: doc.title } : {}) },
    }, at);
    return entry;
  });
}

// ── Its record (IM-03) ──

export type Value = Field & { value: string };

/** The answers to the questions of its type: the ones in use, and the retired ones this issue answered. */
export function valuesOf(db: Db, issue: Pick<QualityIssue, "id" | "type_id">): Value[] {
  const given = new Map((db.prepare("SELECT field_id, value FROM im_values WHERE issue_id = ?").all(issue.id) as { field_id: number; value: string }[]).map((v) => [v.field_id, v.value]));
  return fieldsOf(db, issue.type_id, true).filter((f) => !f.retired || given.get(f.id)).map((f) => ({ ...f, value: given.get(f.id) ?? "" }));
}

/** What still has to be written before the issue can be cleared. */
export function missingToClear(db: Db, issue: Pick<QualityIssue, "id" | "type_id">): string[] {
  return valuesOf(db, issue).filter((v) => !v.retired && v.needed !== "no" && !v.value).map((v) => v.label);
}

function inList(db: Db, kind: ListKind, id: number, what: string): string {
  const item = listItems(db, kind).find((l) => l.id === id);
  if (!item) throw new AegisError(`Please choose ${what} that is in use.`);
  return item.title;
}

export type IssueInput = {
  subject: string; details: string; companyId: number | null; contactId: number | null; priority: string; severityId: number | null; categoryId: number | null; productId: number | null; values: Record<number, string>;
};

/** Checks what was typed. Something the issue already has stays allowed, even when it has been retired since. */
export function checkIssue(db: Db, type: IssueType, input: IssueInput, old: QualityIssue | null) {
  const kept = (kind: ListKind, id: number | null, was: number | null | undefined, what: string) => (id && id !== was ? (inList(db, kind, id, what), id) : id || null);
  const row = {
    subject: words(input.subject, "its subject", 3, 200), details: lines(input.details, "what happened", 5, 5000), priority: oneOf(input.priority, PRIORITIES, "its priority"),
    company_id: type.company === "no" ? (old?.company_id ?? null) : input.companyId || null, contact_id: type.company === "no" ? (old?.contact_id ?? null) : input.contactId || null,
    severity_id: kept("severity", input.severityId, old?.severity_id, "a severity"), category_id: kept("category", input.categoryId, old?.category_id, "a category"), product_id: kept("product", input.productId, old?.product_id, "a product or asset"),
  };
  if (row.company_id && row.company_id !== old?.company_id && !companies(db).some((c) => c.id === row.company_id)) throw new AegisError("Please choose a company that is in use.");
  if (type.company === "required" && !row.company_id) throw new AegisError("Please choose the company. If it is not in the list, ask Quality to add it.");
  if (row.contact_id && (row.contact_id !== old?.contact_id || row.company_id !== old?.company_id) && !contacts(db).some((c) => c.id === row.contact_id && c.company_id === row.company_id)) throw new AegisError("That contact does not belong to the company.");
  const values = new Map<number, string>();
  for (const field of fieldsOf(db, type.id)) {
    const value = answerTo(field, input.values[field.id] ?? "");
    if (!value && field.needed === "raise") throw new AegisError(`Please answer "${field.label}".`);
    values.set(field.id, value);
  }
  return { row, values };
}

export type EditInput = IssueInput & { statusId: number | null; handlerId: number; targetOn: string; followUpOn: string };

/** Changes an open issue, with a reason. The journal names what changed; the audit trail keeps it as it was before. */
export function editIssue(db: Db, user: User, id: number, input: EditInput, reason: string) {
  const old = issueToChange(db, user, id);
  const why = requireReason(reason);
  const type = issueType(db, old.type_id) as IssueType;
  const { row, values } = checkIssue(db, type, input, old);
  const handler = input.handlerId === old.handler_id ? { id: old.handler_id, name: old.handler } : worker(db, input.handlerId, "who handles it");
  if (!isDay(input.targetOn) || !isDay(input.followUpOn)) throw new AegisError("Please give the target and the follow-up dates.");
  if (input.followUpOn > input.targetOn) throw new AegisError("The follow-up comes before the target, or on the same day.");
  const statusId = input.statusId || null;
  if (statusId && statusId !== old.status_id) inList(db, "status", statusId, "a status");
  tx(db, () => {
    const at = nowIso();
    const answers = new Map(valuesOf(db, old).map((v) => [v.id, v]));
    db.prepare("UPDATE im_issues SET subject = ?, details = ?, priority = ?, company_id = ?, contact_id = ?, severity_id = ?, category_id = ?, product_id = ?, status_id = ?, handler_id = ?, target_on = ?, follow_up_on = ? WHERE id = ?").run(
      row.subject, row.details, row.priority, row.company_id, row.contact_id, row.severity_id, row.category_id, row.product_id, statusId, handler.id, input.targetOn, input.followUpOn, id,
    );
    const now = getQualityIssue(db, id) as QualityIssue;
    const before: Record<string, string> = {};
    const after: Record<string, string> = {};
    const compare = (label: string, a: string | null, b: string | null) => {
      if ((a ?? "") === (b ?? "")) return;
      before[label] = a ?? "";
      after[label] = b ?? "";
    };
    compare("Subject", old.subject, now.subject);
    compare("Details", old.details, now.details);
    compare("Company", old.company, now.company);
    compare("Contact", old.contact, now.contact);
    compare("Priority", PRIORITIES[old.priority], PRIORITIES[now.priority]);
    compare("Severity", old.severity, now.severity);
    compare("Issue category", old.category, now.category);
    compare("Product or asset", old.product, now.product);
    compare("Status", old.status, now.status);
    compare("Handler", old.handler, now.handler);
    compare("Target date", showDate(old.target_on), showDate(now.target_on));
    compare("Follow-up date", showDate(old.follow_up_on), showDate(now.follow_up_on));
    for (const [fieldId, value] of values) {
      const was = answers.get(fieldId);
      if ((was?.value ?? "") === value) continue;
      compare(was?.label ?? "", was?.value ?? "", value);
      saveValue(db, id, fieldId, value);
    }
    const changed = Object.keys(after);
    if (!changed.length) throw new AegisError("Nothing was changed.");
    const passed = now.handler_id !== old.handler_id;
    note(db, id, actorOf(user), changed.length === 1 && passed ? `Passed to ${now.handler}` : `Changed: ${changed.join(", ")}`.slice(0, 400), { detail: why, passedTo: passed ? now.handler_id : null }, at);
    log(db, actorOf(user), id, "Issue changed", `${user.name} changed ${issueNumber(db, id)}: ${changed.join(", ")}.`, { before, after, reason: why }, at);
  });
}

export function saveValue(db: Db, issueId: number, fieldId: number, value: string) {
  db.prepare("INSERT INTO im_values (issue_id, field_id, value) VALUES (?, ?, ?) ON CONFLICT (issue_id, field_id) DO UPDATE SET value = excluded.value").run(issueId, fieldId, value);
}

// ── Its documents (IM-08) ──

/** One of three: a stored file, the address of a page, or the code of a controlled document. */
export type DocumentInput = { title: string; sha256?: string; url?: string; code?: string };
export type Attached = { id: number; journal_id: number | null; title: string; sha256: string | null; file_name: string | null; mime: string | null; url: string | null; code: string | null; added_by: string; added_at: string };

export function documentsOf(db: Db, id: number): Attached[] {
  return db.prepare(
    `SELECT a.id, a.journal_id, a.title, a.sha256, f.name AS file_name, f.mime, a.url, d.code, u.name AS added_by, a.added_at
     FROM im_documents a JOIN users u ON u.id = a.added_by LEFT JOIN files f ON f.sha256 = a.sha256 LEFT JOIN documents d ON d.id = a.document_id WHERE a.issue_id = ? ORDER BY a.id DESC`,
  ).all(id) as Attached[];
}

export type ReadyDocument = { title: string; sha256: string | null; url: string | null; documentId: number | null };

/** Checks what is to be attached and gives it a title, before anything is written. */
export function readyDocument(db: Db, user: User, input: DocumentInput): ReadyDocument {
  let url: string | null = null;
  let documentId: number | null = null;
  let fallback = "";
  if (input.url) {
    const parsed = URL.canParse(input.url.trim()) ? new URL(input.url.trim()) : null;
    if (!parsed || !["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new AegisError("A link starts with https:// and carries no password.");
    url = parsed.href;
    if (url.length > 1000) throw new AegisError("That link is too long.");
    fallback = parsed.hostname;
  } else if (input.code) {
    const doc = seenDocument(db, user, input.code.trim().toUpperCase());
    if (!doc) throw new AegisError("There is no document with that code in your Navigator.");
    documentId = doc.id;
    fallback = `${doc.code} ${doc.title}`;
  } else if (input.sha256) {
    fallback = (db.prepare("SELECT name FROM files WHERE sha256 = ?").get(input.sha256) as { name: string } | undefined)?.name ?? "";
  }
  if (!url && !documentId && !input.sha256) throw new AegisError("Please choose a file, a link or a document.");
  return { title: words(input.title.trim() || fallback, "its title", 2, 200), sha256: url || documentId ? null : (input.sha256 ?? null), url, documentId };
}

export function keepDocument(db: Db, user: User, issueId: number, doc: ReadyDocument, entry: number, at: string) {
  db.prepare("INSERT INTO im_documents (issue_id, journal_id, title, sha256, url, document_id, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    issueId, entry, doc.title, doc.sha256, doc.url, doc.documentId, user.id, at,
  );
}

export function attachDocument(db: Db, user: User, id: number, input: DocumentInput) {
  const issue = issueFor(db, user, id);
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  if (!canAdd(user, issue)) throw new AegisError("A closed issue is locked. Open it again first, with a reason.");
  const doc = readyDocument(db, user, input);
  tx(db, () => {
    const at = nowIso();
    keepDocument(db, user, id, doc, note(db, id, actorOf(user), "Document attached", { detail: doc.title }, at), at);
    log(db, actorOf(user), id, "Document attached to an issue", `${user.name} attached "${doc.title}" to ${issueNumber(db, id)}.`, { after: { title: doc.title } }, at);
  });
}

/** IM-08: a file opens only for a person who sees the issue, and each opening is recorded. */
export function openAttached(db: Db, user: User, documentId: number): { sha256: string; name: string; mime: string } | null {
  const row = db.prepare("SELECT a.issue_id, a.title, a.sha256, f.name, f.mime FROM im_documents a JOIN files f ON f.sha256 = a.sha256 WHERE a.id = ?").get(documentId) as { issue_id: number; title: string; sha256: string; name: string; mime: string } | undefined;
  if (!row || !seenIssue(db, user, row.issue_id)) return null;
  tx(db, () => log(db, actorOf(user), row.issue_id, "Issue document opened", `${user.name} opened "${row.title}" of ${issueNumber(db, row.issue_id)}.`));
  return { sha256: row.sha256, name: row.name, mime: row.mime };
}

// ── Organisational Areas and Privacy (IM-07) ──

export function areasOf(db: Db, id: number): { code: string; name: string }[] {
  return db.prepare("SELECT d.code, d.name FROM im_areas a JOIN departments d ON d.code = a.department WHERE a.issue_id = ? ORDER BY d.name").all(id) as { code: string; name: string }[];
}

export function peopleOf(db: Db, id: number): { id: number; name: string; job_title: string }[] {
  return db.prepare("SELECT u.id, u.name, u.job_title FROM im_people p JOIN users u ON u.id = p.user_id WHERE p.issue_id = ? ORDER BY u.name").all(id) as { id: number; name: string; job_title: string }[];
}

function issueToShare(db: Db, user: User, id: number): QualityIssue {
  const issue = issueFor(db, user, id);
  if (!canShare(user, issue)) throw new AegisError("Only the handler of this issue, or Quality, says who sees it.");
  return issue;
}

export function setAreas(db: Db, user: User, id: number, codes: string[], reason: string) {
  issueToShare(db, user, id);
  const why = requireReason(reason);
  const known = new Map((db.prepare("SELECT code, name FROM departments").all() as { code: string; name: string }[]).map((d) => [d.code, d.name]));
  const next = [...new Set(codes)];
  if (next.some((c) => !known.has(c))) throw new AegisError("Unknown department.");
  const before = areasOf(db, id);
  if (before.length === next.length && before.every((b) => next.includes(b.code))) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    const at = nowIso();
    db.prepare("DELETE FROM im_areas WHERE issue_id = ?").run(id);
    for (const c of next) db.prepare("INSERT INTO im_areas (issue_id, department, added_at) VALUES (?, ?, ?)").run(id, c, at);
    const names = next.map((c) => known.get(c) as string).sort();
    note(db, id, actorOf(user), "Organisational Areas changed", { detail: `${names.length ? names.join(", ") : "None"}. ${why}` }, at);
    log(db, actorOf(user), id, "Issue areas changed", `The Organisational Areas of ${issueNumber(db, id)} were changed.`, { before: { areas: before.map((b) => b.name) }, after: { areas: names }, reason: why }, at);
  });
}

export function setPrivacy(db: Db, user: User, id: number, isPrivate: boolean, userIds: number[], reason: string) {
  const issue = issueToShare(db, user, id);
  const why = requireReason(reason);
  const before = peopleOf(db, id);
  const next = [...new Set(userIds)].map((u) => before.find((b) => b.id === u) ?? getUser(db, u));
  if (next.some((u) => !u || ("status" in u && u.status !== "active"))) throw new AegisError("Please choose people with an active account.");
  const people = next as { id: number; name: string }[];
  if (!!issue.private === isPrivate && before.length === people.length && before.every((b) => people.some((p) => p.id === b.id))) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE im_issues SET private = ? WHERE id = ?").run(isPrivate ? 1 : 0, id);
    db.prepare("DELETE FROM im_people WHERE issue_id = ?").run(id);
    for (const p of people) db.prepare("INSERT INTO im_people (issue_id, user_id, added_at) VALUES (?, ?, ?)").run(id, p.id, at);
    const names = people.map((p) => p.name).sort();
    note(db, id, actorOf(user), "Privacy changed", { detail: `${isPrivate ? "Private" : "Open to its Organisational Areas"}${names.length ? `, and named: ${names.join(", ")}` : ""}. ${why}` }, at);
    log(db, actorOf(user), id, "Issue privacy changed", `Who sees ${issueNumber(db, id)} was changed.`, { before: { private: !!issue.private, people: before.map((b) => b.name) }, after: { private: isPrivate, people: names }, reason: why }, at);
  });
}

// ── A person's own favourites ──

export function isFavouriteIssue(db: Db, user: User, id: number): boolean {
  return !!db.prepare("SELECT 1 FROM im_favourites WHERE user_id = ? AND issue_id = ?").get(user.id, id);
}

export function setFavouriteIssue(db: Db, user: User, id: number, on: boolean) {
  issueFor(db, user, id);
  if (on) db.prepare("INSERT OR IGNORE INTO im_favourites (user_id, issue_id, added_at) VALUES (?, ?, ?)").run(user.id, id, nowIso());
  else db.prepare("DELETE FROM im_favourites WHERE user_id = ? AND issue_id = ?").run(user.id, id);
}
