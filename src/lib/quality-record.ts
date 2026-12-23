import { AegisError, audit, recordEvent, requireReason, SYSTEM, type Actor } from "./audit.ts";
import { getQualityIssue, mayWrite, note as issueNote, readyDocument, seenIssue, type DocumentInput, type ReadyDocument } from "./issue-manager.ts";
import { lines, oneOf, words, worker } from "./issue-setup.ts";
import { dropRequestsOf, notItsWriter, sopInUse } from "./request-links.ts";
import { tx, type Db } from "./store/db.ts";
import type { HandPart } from "./store/hands-schema.ts";
import { addDays, addMonths, addWorkingDays, isDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, can, has, isPv, type User } from "./users.ts";

/**
 * What a CAPA (QAS007), a change (QAS008), a recall (QAS010), a complaint (QAS009), an audit (QAS011), a batch release and a
 * non-conformance report (QAS012) and a deviation (QAS006) have in common: one
 * numbered record, seen by the people it involves, with a journal, its evidence, and actions that each have one owner and
 * one due date. How a CAPA goes is in capa.ts, a change in change-control.ts, a recall in recall.ts, a complaint in
 * complaint.ts, an audit in audit-record.ts, a release in release.ts, a non-conformance in nonconformance.ts and a deviation in
 * deviation.ts.
 */
export type Kind = "capa" | "change" | "recall" | "complaint" | "audit" | "release" | "nonconformance" | "deviation";
export const KIND: Record<Kind, { one: string; prefix: string; path: string }> = {
  capa: { one: "CAPA", prefix: "CAPA", path: "/navigator/capa" },
  change: { one: "Change", prefix: "CC", path: "/navigator/change-control" },
  recall: { one: "Recall", prefix: "RCL", path: "/navigator/recall" },
  complaint: { one: "Complaint", prefix: "CMP", path: "/navigator/complaints" },
  audit: { one: "Audit", prefix: "AUD", path: "/navigator/audits" },
  release: { one: "Batch release", prefix: "BR", path: "/navigator/release" },
  nonconformance: { one: "Non-conformance report", prefix: "NCR", path: "/navigator/nonconformance" },
  deviation: { one: "Deviation", prefix: "DEV", path: "/navigator/deviations" },
};

/** Its screen, and the part of it that is open. */
export const recordHref = (r: { kind: Kind; number: string }, tab = "") => `${KIND[r.kind].path}/${r.number}${tab ? `?tab=${tab}` : ""}`;

export const STATES = {
  plan: "Plan being written", approval: "Waiting for approval", doing: "Actions under way", check: "Waiting for its check", close: "Ready to close", closed: "Closed", cancelled: "Cancelled",
  screen: "To be screened", classify: "To be classified", assess: "Impact being assessed", ready: "Ready to take effect", effect: "In effect", rejected: "Not accepted", withdrawn: "Withdrawn",
  hazard: "Hazard being assessed", recalling: "Recall under way", disposal: "Stock being disposed of", no_recall: "Decided: no recall",
  received: "To be logged", investigate: "Being investigated", decide: "Waiting for the decision", reply: "Reply and last steps",
  planned: "In a plan being written", prepare: "Being prepared", audit: "Audit under way", report: "Report being written", answer: "Findings being answered",
  quarantine: "In quarantine", review: "Checklist being completed", held: "Held for information", stock: "Released, to go into stock",
  underway: "Approved, under way",
} as const;
export type State = keyof typeof STATES;
const ENDED: State[] = ["closed", "cancelled", "rejected", "withdrawn", "no_recall"];
export const isEnded = (r: { state: State }) => ENDED.includes(r.state);
/** What its state is called. A batch that was not accepted is rejected, in the words of QAS012; a report raised in error is not a deviation, and a planned one refused is not approved (QAS006). */
export function stateName(r: { kind?: Kind; state: State }): string {
  if (r.kind === "release" && r.state === "rejected") return "Rejected";
  if (r.kind === "deviation" && r.state === "withdrawn") return "Not a deviation";
  if (r.kind === "deviation" && r.state === "rejected") return "Not approved";
  return STATES[r.state];
}

export type QaRecord = {
  id: number; kind: Kind; number: string; title: string; details: string; touches: string; department: string; department_name: string; site: string; own_ref: string; state: State;
  owner_id: number; owner: string; owner_active: number; opened_by: number; opener: string; opened_at: string; opened_on: string; issue_id: number | null;
  closed_at: string | null; closed_on: string | null; closed_by: number | null; closer: string | null; conclusion: string | null;
  /** Everybody who ever owned it, led its investigation, audited it or wrote its plan, as "user id:part" joined by commas (AC-08). */
  hands: string | null;
};

const SELECT = `SELECT r.id, r.kind, r.number, r.title, r.details, r.touches, r.department, d.name AS department_name, r.site, r.own_ref, r.state, r.owner_id, o.name AS owner, o.status = 'active' AS owner_active,
  r.opened_by, p.name AS opener, r.opened_at, r.opened_on, r.issue_id, r.closed_at, r.closed_on, r.closed_by, c.name AS closer, r.conclusion,
  (SELECT group_concat(h.user_id || ':' || h.part) FROM qa_hands h WHERE h.record_id = r.id) AS hands
  FROM qa_records r JOIN departments d ON d.code = r.department JOIN users o ON o.id = r.owner_id JOIN users p ON p.id = r.opened_by LEFT JOIN users c ON c.id = r.closed_by`;

export function getRecord(db: Db, id: number): QaRecord | null {
  return (db.prepare(`${SELECT} WHERE r.id = ?`).get(id) as QaRecord | undefined) ?? null;
}

export function recordByNumber(db: Db, number: string): QaRecord | null {
  return (db.prepare(`${SELECT} WHERE r.number = ?`).get(number.trim()) as QaRecord | undefined) ?? null;
}

// ── Who sees it ──

/** RP-06: Pharmacovigilance reads the complaints it was asked about. */
const ASKED = "(r.kind = 'complaint' AND EXISTS (SELECT 1 FROM safety_questions s WHERE s.record_id = r.id OR s.report_id IN (SELECT x.report_id FROM report_sorts x WHERE x.record_id = r.id)))";

/** The one rule of who sees a record: the people it involves, and the roles that read every issue. Its table is `r`. */
export function seenBy(user: User): { sql: string; args: number[] } {
  if (can(user, "readEveryIssue")) return { sql: "1 = 1", args: [] };
  if (user.status !== "active") return { sql: "1 = 0", args: [] };
  return {
    sql: `(r.owner_id = ? OR r.opened_by = ? OR EXISTS (SELECT 1 FROM qa_actions a WHERE a.record_id = r.id AND a.owner_id = ? AND a.status <> 'draft')
      OR EXISTS (SELECT 1 FROM cc_areas a WHERE a.record_id = r.id AND a.assessor_id = ?) OR EXISTS (SELECT 1 FROM ca_plans a WHERE a.record_id = r.id AND a.checker_id = ?)
      OR EXISTS (SELECT 1 FROM rc_team a WHERE a.record_id = r.id AND a.user_id = ? AND a.removed_at IS NULL)
      OR EXISTS (SELECT 1 FROM cp_complaints a WHERE a.record_id = r.id AND a.receiver_id = ?) OR EXISTS (SELECT 1 FROM au_audits a WHERE a.record_id = r.id AND a.auditee_id = ?)
      OR EXISTS (SELECT 1 FROM au_team a JOIN au_auditors p ON p.id = a.auditor_id WHERE a.record_id = r.id AND p.user_id = ? AND a.removed_at IS NULL)
      OR EXISTS (SELECT 1 FROM au_given g WHERE g.record_id = r.id AND g.user_id = ?)
      OR (r.kind = 'release' AND EXISTS (SELECT 1 FROM br_delegates g WHERE g.user_id = ? AND g.ended_at IS NULL))
      OR EXISTS (SELECT 1 FROM dv_deviations a WHERE a.record_id = r.id AND a.lead_id = ?)${isPv(user) ? ` OR ${ASKED}` : ""})`,
    args: Array<number>(12).fill(user.id),
  };
}

/** The record, or null when there is none or this person may not see it: the screen then says not found in both cases. */
export function seenRecord(db: Db, user: User, kind: Kind, id: number): QaRecord | null {
  const seen = seenBy(user);
  return (db.prepare(`${SELECT} WHERE r.kind = ? AND r.id = ? AND ${seen.sql}`).get(kind, id, ...seen.args) as QaRecord | undefined) ?? null;
}

export function recordFor(db: Db, user: User, kind: Kind, id: number): QaRecord {
  const r = seenRecord(db, user, kind, id);
  if (!r) throw new AegisError(`That ${kind === "capa" ? "CAPA" : kind} is not in your list.`);
  return r;
}

/** The record, when this person may work on it now. */
export function openRecordFor(db: Db, user: User, kind: Kind, id: number): QaRecord {
  const r = recordFor(db, user, kind, id);
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  if (isEnded(r)) throw new AegisError(`${r.number} is ${stateName(r).toLowerCase()}, so it is never changed.`);
  return r;
}

export const isQuality = (user: User) => can(user, "manageIssues");
/**
 * AC-07, AC-08: a QA delegate decides batches in the QA Manager's place, so is a person of Quality itself (Document Control
 * or a Quality Approver), never a System Administrator, who holds Quality's other rights but never approves.
 */
export const mayDeputise = (user: User) => has(user, "document_controller", "quality_approver");
/** A deviation, a non-conformance report and a batch release are followed by a person of Quality, from the day they open to the day they close. */
export const QUALITY_OWNS: readonly Kind[] = ["deviation", "nonconformance", "release"];
/** Whether this person may own a record of this kind: anybody who works here, and for those above only Quality. */
export const mayOwn = (kind: Kind, person: User) => !QUALITY_OWNS.includes(kind) || isQuality(person);
/** The owner of a record, and Quality, work on it. */
export const runs = (user: User, r: Pick<QaRecord, "owner_id">) => mayWrite(user) && (r.owner_id === user.id || isQuality(user));

export function inState(r: QaRecord, ...states: State[]) {
  if (!states.includes(r.state)) throw new AegisError(`${r.number} is at "${stateName(r)}", so this cannot be done now.`);
}

export const RECORD_VIEWS = { open: "Open", mine: "With me", late: "Late", closed: "Closed", all: "All" } as const;
export type RecordView = keyof typeof RECORD_VIEWS;
export type RecordFilter = { view?: RecordView; q?: string };

export function listRecords(db: Db, user: User, kind: Kind, f: RecordFilter = {}): QaRecord[] {
  const seen = seenBy(user);
  const where = ["r.kind = ?", seen.sql];
  const args: (string | number)[] = [kind, ...seen.args];
  const ended = ENDED.map((s) => `'${s}'`).join(", ");
  if (f.view === "closed") where.push(`r.state IN (${ended})`);
  else if (f.view !== "all") where.push(`r.state NOT IN (${ended})`);
  const q = (f.q ?? "").trim().slice(0, 200);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const columns = ["r.number", "r.title", "r.details", "r.touches", "r.own_ref", "d.name", "o.name"];
    // A recall, a complaint, a release, a non-conformance and a deviation are looked for by their product, or by the batch number on the pack.
    const inside = [
      "qa_actions x WHERE x.record_id = r.id AND x.text", "rc_recalls x WHERE x.record_id = r.id AND x.product", "rc_batches x WHERE x.record_id = r.id AND x.batch", "cp_complaints x WHERE x.record_id = r.id AND x.product", "cp_complaints x WHERE x.record_id = r.id AND x.batch",
      "br_releases x WHERE x.record_id = r.id AND x.maker", "nc_reports x WHERE x.record_id = r.id AND x.product", "nc_reports x WHERE x.record_id = r.id AND x.maker", "nc_lines x WHERE x.record_id = r.id AND x.batch",
      "dv_batches x WHERE x.record_id = r.id AND x.product", "dv_batches x WHERE x.record_id = r.id AND x.batch", "dv_deviations x WHERE x.record_id = r.id AND x.maker", "dv_deviations x WHERE x.record_id = r.id AND x.ext_ref",
    ];
    where.push(`(${[...columns.map((c) => `${c} LIKE ? ESCAPE '\\'`), ...inside.map((s) => `EXISTS (SELECT 1 FROM ${s} LIKE ? ESCAPE '\\')`)].join(" OR ")})`);
    args.push(...[...columns, ...inside].map(() => like));
  }
  return db.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY r.id DESC`).all(...args) as QaRecord[];
}

/** The CAPAs, changes, recalls, complaints, audits, non-conformance reports and deviations that came from an issue, as far as this person may see them. */
export function recordsOfIssue(db: Db, user: User, issueId: number): QaRecord[] {
  const seen = seenBy(user);
  return db.prepare(`${SELECT} WHERE r.issue_id = ? AND ${seen.sql} ORDER BY r.id`).all(issueId, ...seen.args) as QaRecord[];
}

// ── Opening one ──

/**
 * The next number of the year, CAPA-2026-001, of an audit AUD-2027-01, or of a recall the next of its month, RCL-2026-12-01.
 * A number in the log is never given twice (CA-01, CC-01, RC-01, CP-01, AU-01, DV-01).
 *
 * A number typed in from the paper log is kept as it is, and never pushes the series up: DEV-2026-900 typed in leaves the
 * next one given here at DEV-2026-004, not 901. The rule is one above the highest number AEGIS itself gave, skipping any
 * number already taken. A record does not say whether its number was typed in, so this is counted as the lowest number not
 * yet taken: AEGIS gives each number in turn, so every number below the highest it gave is taken, and the two are the same.
 */
export function nextNumber(db: Db, kind: Kind, today: string): string {
  const monthly = kind === "recall";
  const start = `${KIND[kind].prefix}-${today.slice(0, monthly ? 7 : 4)}-`;
  const taken = new Set((db.prepare("SELECT CAST(substr(number, ?) AS INTEGER) AS n FROM qa_records WHERE number LIKE ?").all(start.length + 1, `${start}%`) as { n: number }[]).map((r) => r.n));
  let n = 1;
  while (taken.has(n)) n += 1;
  return `${start}${String(n).padStart(monthly || kind === "audit" ? 2 : 3, "0")}`;
}

/** A number a paper log already gave, kept as it is. */
export function keptNumber(db: Db, raw: string, form: RegExp, example: string): string {
  const number = raw.trim().toUpperCase();
  if (!form.test(number)) throw new AegisError(`A number is written like ${example}.`);
  if (recordByNumber(db, number)) throw new AegisError(`${number} is already in the log. A number is never used twice.`);
  return number;
}

export type RecordInput = { title: string; details: string; touches: string; department: string; site: string; ownRef: string; ownerId: number; issueId: number | null };

const optional = (value: string, what: string, max: number) => (value.trim() ? lines(value, what, 1, max) : "");

export function checkRecord(db: Db, user: User, input: RecordInput, labels: { details: string; owner: string }, old: QaRecord | null = null) {
  const department = input.department.trim().toUpperCase();
  if (!db.prepare("SELECT 1 FROM departments WHERE code = ?").get(department)) throw new AegisError("Please choose the department.");
  const issueId = input.issueId || null;
  if (issueId && issueId !== old?.issue_id && !seenIssue(db, user, issueId)) throw new AegisError("That issue is not in your Issue Manager.");
  return {
    title: words(input.title, "a title", 3, 200), details: lines(input.details, labels.details, 5, 5000), touches: optional(input.touches, "what it touches", 2000), department,
    site: optional(input.site, "the site", 200), ownRef: optional(input.ownRef, "the other reference", 200), issueId,
    owner: old && input.ownerId === old.owner_id ? { id: old.owner_id, name: old.owner } : worker(db, input.ownerId, labels.owner),
  };
}

export function addRecord(db: Db, user: Pick<User, "id">, kind: Kind, number: string, state: State, r: ReturnType<typeof checkRecord>, today: string, at: string): number {
  return Number(db.prepare(
    `INSERT INTO qa_records (kind, number, title, details, touches, department, site, own_ref, state, owner_id, opened_by, opened_at, opened_on, issue_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(kind, number, r.title, r.details, r.touches, r.department, r.site, r.ownRef, state, r.owner.id, user.id, at, today, r.issueId).lastInsertRowid);
}

/**
 * RP-04: a record that somebody's report became. Whoever reported it opened it, and its clocks run from the moment they sent
 * it, however long it waited to be sorted. The journal and the audit trail name who sorted it, and when.
 */
export type FromReport = { by: Pick<User, "id" | "name">; at: string; number: string };

/** The issue it came from says so in its own journal, as long as that issue is open. */
export function tellIssue(db: Db, user: User, issueId: number | null, comment: string, at: string) {
  if (issueId && getQualityIssue(db, issueId)?.state === "open") issueNote(db, issueId, actorOf(user), comment, {}, at);
}

export function setState(db: Db, id: number, state: State) {
  db.prepare("UPDATE qa_records SET state = ? WHERE id = ?").run(state, id);
}

/** Ends a record for good. What it still had open was withdrawn or verified before. */
export function endRecord(db: Db, user: User, r: QaRecord, state: "closed" | "cancelled" | "rejected" | "withdrawn" | "no_recall", conclusion: string, today: string, at: string) {
  db.prepare("UPDATE qa_records SET state = ?, closed_at = ?, closed_on = ?, closed_by = ?, conclusion = ? WHERE id = ?").run(state, at, today, user.id, conclusion, r.id);
}

export function changeOwner(db: Db, user: User, kind: Kind, id: number, ownerId: number, reason: string) {
  const r = openRecordFor(db, user, kind, id);
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, passes it to another person.");
  const why = requireReason(reason);
  const next = worker(db, ownerId, "the new owner");
  if (!mayOwn(kind, next)) throw new AegisError(`${next.name} is not in Quality. Please choose the person of Quality who follows it.`);
  if (next.id === r.owner_id) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE qa_records SET owner_id = ? WHERE id = ?").run(next.id, id);
    tell(db, actorOf(user), id, "Owner changed", `${r.owner} to ${next.name}. ${why}`, { before: { owner: r.owner }, after: { owner: next.name }, reason: why }, at);
  });
}

// ── The journal ──

export type QaEntry = { id: number; no: number; comment: string; detail: string; by_name: string; at: string; state: string; documents: number };

export function journalOfRecord(db: Db, id: number): QaEntry[] {
  return db.prepare("SELECT j.id, j.no, j.comment, j.detail, j.by_name, j.at, j.state, (SELECT COUNT(*) FROM qa_documents d WHERE d.journal_id = j.id) AS documents FROM qa_journal j WHERE j.record_id = ? ORDER BY j.no DESC").all(id) as QaEntry[];
}

/** One journal entry and its audit record, written inside the change they tell about. Returns the entry. */
export function tell(db: Db, by: Actor, id: number, comment: string, detail = "", more: { before?: unknown; after?: unknown; reason?: string | null; state?: State } = {}, at = nowIso()): number {
  const r = getRecord(db, id) as QaRecord;
  const next = (db.prepare("SELECT COALESCE(MAX(no), 0) + 1 AS n FROM qa_journal WHERE record_id = ?").get(id) as { n: number }).n;
  const entry = Number(db.prepare("INSERT INTO qa_journal (record_id, no, comment, detail, by_id, by_name, at, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, next, comment, detail, by.id, by.name, at, stateName({ kind: r.kind, state: more.state ?? r.state }),
  ).lastInsertRowid);
  const { state: _state, ...values } = more;
  audit(db, by, { action: comment, entity: r.kind, ref: r.number, summary: `${r.number}: ${comment}.${detail ? ` ${detail}` : ""}`, ...values }, at);
  return entry;
}

export function writeNote(db: Db, user: User, kind: Kind, id: number, input: { comment: string; detail: string; document?: DocumentInput | null }) {
  openRecordFor(db, user, kind, id);
  const comment = words(input.comment, "a comment", 2, 200);
  const detail = optional(input.detail, "the details", 5000);
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    const at = nowIso();
    const entry = tell(db, actorOf(user), id, comment, detail, doc ? { after: { document: doc.title } } : {}, at);
    if (doc) keepEvidence(db, user, id, null, doc, entry, at);
  });
}

/**
 * GEN-08: the file a report was started from is kept as its evidence, in the same change that opens it. When Claude
 * filled the form's boxes from it, the journal says so, with the model, and that the person who reported it checked
 * them (`filledWith` is the model; null when the person typed every box).
 */
export function keepReportedFrom(db: Db, user: User, id: number, doc: ReadyDocument, filledWith: string | null, at = nowIso()) {
  tx(db, () => {
    const said = filledWith ? `Claude (${filledWith}) filled the empty boxes of the form from it; ${user.name} checked them and reported it.` : "";
    const entry = tell(db, actorOf(user), id, "Reported from a file", `${doc.title}.${said ? ` ${said}` : ""}`, { after: { document: doc.title, ...(filledWith ? { filled_with: `Claude (${filledWith})` } : {}) } }, at);
    keepEvidence(db, user, id, null, doc, entry, at);
  });
}

// ── Its evidence ──

export type Evidence = { id: number; journal_id: number; action_id: number | null; title: string; sha256: string | null; file_name: string | null; mime: string | null; url: string | null; code: string | null; added_by: string; added_at: string };

export function evidenceOf(db: Db, id: number): Evidence[] {
  return db.prepare(
    `SELECT a.id, a.journal_id, a.action_id, a.title, a.sha256, f.name AS file_name, f.mime, a.url, d.code, CASE WHEN j.by_id IS NULL THEN j.by_name ELSE u.name END AS added_by, a.added_at
     FROM qa_documents a JOIN qa_journal j ON j.id = a.journal_id JOIN users u ON u.id = a.added_by LEFT JOIN files f ON f.sha256 = a.sha256 LEFT JOIN documents d ON d.id = a.document_id WHERE a.record_id = ? ORDER BY a.id DESC`,
  ).all(id) as Evidence[];
}

export function keepEvidence(db: Db, user: User, recordId: number, actionId: number | null, doc: ReadyDocument, entry: number, at: string) {
  db.prepare("INSERT INTO qa_documents (record_id, action_id, journal_id, title, sha256, url, document_id, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    recordId, actionId, entry, doc.title, doc.sha256, doc.url, doc.documentId, user.id, at,
  );
}

/** A file opens only for a person who sees the record, and each opening is recorded. */
export function openEvidence(db: Db, user: User, evidenceId: number): { sha256: string; name: string; mime: string } | null {
  const row = db.prepare("SELECT a.record_id, a.title, a.sha256, f.name, f.mime, r.kind, r.number FROM qa_documents a JOIN files f ON f.sha256 = a.sha256 JOIN qa_records r ON r.id = a.record_id WHERE a.id = ?").get(evidenceId) as
    | { record_id: number; title: string; sha256: string; name: string; mime: string; kind: Kind; number: string }
    | undefined;
  if (!row || !seenRecord(db, user, row.kind, row.record_id)) return null;
  recordEvent(db, actorOf(user), { action: "Evidence opened", entity: row.kind, ref: row.number, summary: `${user.name} opened "${row.title}" of ${row.number}.` });
  return { sha256: row.sha256, name: row.name, mime: row.mime };
}

// ── Its actions (CA-03, CA-05, CC-05, CC-06) ──

export const ACTION_KINDS = { correction: "Correction", corrective: "Corrective action", preventive: "Preventive action", before: "Before the change", after: "After the change" } as const;
export type ActionKind = keyof typeof ACTION_KINDS;
/** A recall, a complaint and an audit have no actions of their own: they have steps, and what they show has to be put right is a CAPA. */
export const KINDS_OF: Record<Kind, ActionKind[]> = { capa: ["correction", "corrective", "preventive"], change: ["before", "after"], recall: [], complaint: [], audit: [], release: [], nonconformance: [], deviation: [] };
export const ACTION_STATES = { draft: "Planned", open: "Open", reported: "Reported done", verified: "Verified", withdrawn: "Withdrawn" } as const;
export type ActionState = keyof typeof ACTION_STATES;

export type QaAction = {
  id: number; record_id: number; rev: number; no: number; kind: ActionKind; area: string | null; text: string; proof: string; change_ref: string; owner_id: number; owner: string; owner_active: number;
  due_on: string; first_due_on: string; status: ActionState; report: string; reported_on: string | null; verified_on: string | null; verifier: string | null; note: string; evidence: number;
  /** An extension that was asked for and not answered yet, and how many were granted. */
  asked_id: number | null; asked_to: string | null; asked_reason: string | null; asked_by: number | null; granted: number;
};

const ACTIONS = `SELECT a.id, a.record_id, a.rev, a.no, a.kind, a.area, a.text, a.proof, a.change_ref, a.owner_id, u.name AS owner, u.status = 'active' AS owner_active, a.due_on, a.first_due_on, a.status, a.report, a.reported_on,
  a.verified_on, v.name AS verifier, a.note, (SELECT COUNT(*) FROM qa_documents d WHERE d.action_id = a.id) AS evidence,
  e.id AS asked_id, e.to_due AS asked_to, e.reason AS asked_reason, e.asked_by, (SELECT COUNT(*) FROM qa_extensions x WHERE x.action_id = a.id AND x.granted = 1) AS granted
  FROM qa_actions a JOIN users u ON u.id = a.owner_id LEFT JOIN users v ON v.id = a.verified_by LEFT JOIN qa_extensions e ON e.action_id = a.id AND e.granted IS NULL`;

export function actionsOfRecord(db: Db, recordId: number): QaAction[] {
  return db.prepare(`${ACTIONS} WHERE a.record_id = ? ORDER BY a.no`).all(recordId) as QaAction[];
}

/** CAPA-2026-012/C1, as both SOPs write it. */
export const actionName = (r: Pick<QaRecord, "number">, a: Pick<QaAction, "no">) => `${r.number}/C${a.no}`;
export const isOpenAction = (a: Pick<QaAction, "status">) => a.status === "open" || a.status === "reported";

/** Every action this person owns, from every record, that still waits. */
export function actionsWithMe(db: Db, userId: number): QaAction[] {
  return db.prepare(`${ACTIONS} WHERE a.owner_id = ? AND a.status = 'open' ORDER BY a.due_on, a.id`).all(userId) as QaAction[];
}

function actionFor(db: Db, user: User, actionId: number): { r: QaRecord; a: QaAction } {
  const a = db.prepare(`${ACTIONS} WHERE a.id = ?`).get(actionId) as QaAction | undefined;
  const kind = a && getRecord(db, a.record_id)?.kind;
  if (!a || !kind) throw new AegisError("That action is not in your list.");
  return { r: openRecordFor(db, user, kind, a.record_id), a };
}

const revOf = (db: Db, r: QaRecord) => (r.kind === "capa" ? (db.prepare("SELECT rev FROM ca_capas WHERE record_id = ?").get(r.id) as { rev: number }).rev : 1);

/** The priority of a CAPA, or the class of any other record: what a second extension and a late action are reported by. */
export function weightOf(db: Db, r: Pick<QaRecord, "id" | "kind">): "critical" | "major" | "minor" | null {
  if (r.kind === "recall") {
    const last = db.prepare("SELECT class FROM rc_decisions WHERE record_id = ? ORDER BY no DESC LIMIT 1").get(r.id) as { class: "I" | "II" | "III" | null } | undefined;
    return last?.class ? ({ I: "critical", II: "major", III: "minor" } as const)[last.class] : null;
  }
  if (r.kind === "complaint") {
    const last = db.prepare("SELECT class FROM cp_classes WHERE record_id = ? ORDER BY no DESC LIMIT 1").get(r.id) as { class: "critical" | "moderate" | "low" } | undefined;
    return last ? ({ critical: "critical", moderate: "major", low: "minor" } as const)[last.class] : null;
  }
  if (r.kind === "audit") {
    const grades = (db.prepare("SELECT DISTINCT grade FROM au_findings WHERE record_id = ? AND struck_at IS NULL").all(r.id) as { grade: string }[]).map((f) => f.grade);
    return (["critical", "major", "minor"] as const).find((g) => grades.includes(g)) ?? null;
  }
  if (r.kind === "deviation") {
    const last = db.prepare("SELECT class FROM dv_classes WHERE record_id = ? ORDER BY no DESC LIMIT 1").get(r.id) as { class: "critical" | "major" | "minor" } | undefined;
    return last?.class ?? null;
  }
  if (r.kind === "release" || r.kind === "nonconformance") return null;
  const row = r.kind === "capa" ? db.prepare("SELECT priority AS w FROM ca_capas WHERE record_id = ?").get(r.id) : db.prepare("SELECT class AS w FROM cc_changes WHERE record_id = ?").get(r.id);
  return (row as { w: "critical" | "major" | "minor" | null }).w;
}

export type ActionInput = { kind: string; area?: string; text: string; proof: string; changeRef: string; ownerId: number; dueOn: string };
const CHANGING: Record<Kind, { writing: State[]; approved: State[] }> = { capa: { writing: ["plan"], approved: ["doing"] }, change: { writing: ["assess"], approved: ["doing", "effect"] }, recall: { writing: [], approved: [] }, complaint: { writing: [], approved: [] }, audit: { writing: [], approved: [] }, release: { writing: [], approved: [] }, nonconformance: { writing: [], approved: [] }, deviation: { writing: [], approved: [] } };

/** While the plan is written, its owner and Quality write its actions. Once it is approved, only a Quality Approver adds one, with a reason. */
export function saveAction(db: Db, user: User, recordKind: Kind, recordId: number, actionId: number | null, input: ActionInput, reason = ""): number {
  const r = openRecordFor(db, user, recordKind, recordId);
  const { writing, approved } = CHANGING[recordKind];
  inState(r, ...writing, ...approved);
  const isDraft = writing.includes(r.state);
  if (isDraft ? !runs(user, r) : !can(user, "approveQuality")) throw new AegisError(isDraft ? "Only its owner, or Quality, writes its actions." : "After the approval, only a Quality Approver adds an action.");
  const why = isDraft ? null : requireReason(reason);
  const old = actionId ? actionsOfRecord(db, recordId).find((a) => a.id === actionId) : null;
  if (actionId && old?.status !== "draft") throw new AegisError("An approved action is never rewritten. Withdraw it, with a reason, and add another.");
  const kind = oneOf(input.kind, ACTION_KINDS, "the kind of action");
  if (!KINDS_OF[recordKind].includes(kind)) throw new AegisError("Please choose the kind of action.");
  if (r.state === "effect" && kind === "before") throw new AegisError("The change is already in effect, so a new action is one to do after it.");
  const text = lines(input.text, "what is to be done", 5, 1000);
  const proof = lines(input.proof, "the evidence that will show it done", 3, 500);
  const owner = worker(db, input.ownerId, "who does it");
  if (!isDay(input.dueOn)) throw new AegisError("Please give the day it is due.");
  const from = recordKind === "capa" ? (db.prepare("SELECT found_on FROM ca_capas WHERE record_id = ?").get(recordId) as { found_on: string }).found_on : r.opened_on;
  if (input.dueOn < from) throw new AegisError(`An action cannot be due before ${showDate(from)}.`);
  const changeRef = input.changeRef.trim().toUpperCase();
  if (changeRef && !recordByNumber(db, changeRef) && !/^QAS\d{3}-F\d{2}\b/.test(changeRef)) throw new AegisError(`${changeRef} is not in the Change Log. Propose the change first, or name the request form, such as QAS001-F01.`);
  return tx(db, () => {
    const at = nowIso();
    const detail = `${text} Owner: ${owner.name}. Due ${showDate(input.dueOn)}.${why ? ` ${why}` : ""}`;
    const after = { kind: ACTION_KINDS[kind], action: text, evidence: proof, owner: owner.name, due: input.dueOn, ...(changeRef ? { change: changeRef } : {}) };
    if (old) {
      db.prepare("UPDATE qa_actions SET kind = ?, area = ?, text = ?, proof = ?, change_ref = ?, owner_id = ?, due_on = ?, first_due_on = ? WHERE id = ?").run(kind, input.area || null, text, proof, changeRef, owner.id, input.dueOn, input.dueOn, old.id);
      tell(db, actorOf(user), recordId, `Action C${old.no} changed`, detail, { before: { kind: ACTION_KINDS[old.kind], action: old.text, evidence: old.proof, owner: old.owner, due: old.due_on }, after }, at);
      return old.id;
    }
    const no = (db.prepare("SELECT COALESCE(MAX(no), 0) + 1 AS n FROM qa_actions WHERE record_id = ?").get(recordId) as { n: number }).n;
    const id = Number(db.prepare("INSERT INTO qa_actions (record_id, rev, no, kind, area, text, proof, change_ref, owner_id, due_on, first_due_on, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      recordId, revOf(db, r), no, kind, input.area || null, text, proof, changeRef, owner.id, input.dueOn, input.dueOn, isDraft ? "draft" : "open",
    ).lastInsertRowid);
    tell(db, actorOf(user), recordId, `Action C${no} ${isDraft ? "planned" : "added"}`, detail, { after, reason: why }, at);
    return id;
  });
}

export function withdrawAction(db: Db, user: User, actionId: number, reason: string, today: string) {
  const { r, a } = actionFor(db, user, actionId);
  if (a.status === "verified" || a.status === "withdrawn") throw new AegisError(`That action is ${ACTION_STATES[a.status].toLowerCase()}, so it stays as it is.`);
  if (a.status === "draft" ? !runs(user, r) : !can(user, "approveQuality")) throw new AegisError("After the approval, only a Quality Approver withdraws an action.");
  if (a.status === "draft") inState(r, ...CHANGING[r.kind].writing);
  const why = requireReason(reason);
  if (r.kind === "capa" && a.status !== "draft" && !actionsOfRecord(db, r.id).some((x) => x.id !== a.id && x.rev === a.rev && x.status !== "withdrawn" && x.kind !== "correction")) {
    throw new AegisError("An approved CAPA keeps at least one corrective or preventive action. Add the new one first.");
  }
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE qa_extensions SET granted = 0, decided_by = ?, decided_on = ?, answer = 'The action was withdrawn.' WHERE action_id = ? AND granted IS NULL AND asked_by <> ?").run(user.id, today, a.id, user.id);
    db.prepare("UPDATE qa_actions SET status = 'withdrawn', note = ? WHERE id = ?").run(why, a.id);
    dropRequestsOf(db, user, [a.id], why);
    tell(db, actorOf(user), r.id, `Action C${a.no} withdrawn`, why, { before: { status: ACTION_STATES[a.status] }, after: { status: ACTION_STATES.withdrawn }, reason: why }, at);
    settle(db, r.id, at);
  });
}

/** Used when the record itself ends: what was still open ends with it. */
export function withdrawAll(db: Db, user: User, r: QaRecord, why: string) {
  dropRequestsOf(db, user, actionsOfRecord(db, r.id).filter((a) => a.status !== "verified").map((a) => a.id), why);
  db.prepare("UPDATE qa_actions SET status = 'withdrawn', note = ? WHERE record_id = ? AND status IN ('draft', 'open', 'reported')").run(why, r.id);
}

/** CA-05: the owner reports it done, and hands over the evidence the plan asked for. */
export function reportAction(db: Db, user: User, actionId: number, input: { report: string; document: DocumentInput | null }, today: string) {
  const { r, a } = actionFor(db, user, actionId);
  if (a.owner_id !== user.id) throw new AegisError("Only the owner of an action reports it done.");
  if (a.status !== "open") throw new AegisError(`That action is ${ACTION_STATES[a.status].toLowerCase()}.`);
  sopInUse(db, a.id);
  const report = lines(input.report, "what was done", 5, 2000);
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  if (!doc && !a.evidence) throw new AegisError(`Please attach the evidence: ${a.proof}`);
  const change = a.change_ref ? recordByNumber(db, a.change_ref) : null;
  if (change && change.kind === "change" && !(db.prepare("SELECT in_effect_on FROM cc_changes WHERE record_id = ?").get(change.id) as { in_effect_on: string | null }).in_effect_on) {
    throw new AegisError(`This action is done through ${change.number}, which has not taken effect yet.`);
  }
  tx(db, () => {
    const at = nowIso();
    const entry = tell(db, actorOf(user), r.id, `Action C${a.no} reported done`, report, { after: { status: ACTION_STATES.reported, ...(doc ? { evidence: doc.title } : {}) } }, at);
    if (doc) keepEvidence(db, user, r.id, a.id, doc, entry, at);
    db.prepare("UPDATE qa_actions SET status = 'reported', report = ?, reported_on = ? WHERE id = ?").run(report, today, a.id);
  });
}

/** CA-05: Quality checks the evidence against what the plan asked for, or sends the action back with the reason. */
export function verifyAction(db: Db, user: User, actionId: number, passed: boolean, note: string, today: string) {
  assertCan(user, "manageIssues");
  const { r, a } = actionFor(db, user, actionId);
  if (a.status !== "reported") throw new AegisError("Its owner has not reported it done.");
  if (a.owner_id === user.id) throw new AegisError("Nobody verifies their own action.");
  if (passed) notItsWriter(db, user, a.id);
  const why = passed ? note.trim() : requireReason(note);
  tx(db, () => {
    const at = nowIso();
    if (passed) db.prepare("UPDATE qa_actions SET status = 'verified', verified_on = ?, verified_by = ?, note = ? WHERE id = ?").run(today, user.id, why, a.id);
    else db.prepare("UPDATE qa_actions SET status = 'open', reported_on = NULL, note = ? WHERE id = ?").run(why, a.id);
    tell(db, actorOf(user), r.id, `Action C${a.no} ${passed ? "verified" : "sent back to its owner"}`, why, { before: { status: ACTION_STATES.reported }, after: { status: passed ? ACTION_STATES.verified : ACTION_STATES.open }, reason: passed ? null : why }, at);
    settle(db, r.id, at);
  });
}

export function passAction(db: Db, user: User, actionId: number, ownerId: number, reason: string) {
  const { r, a } = actionFor(db, user, actionId);
  if (!runs(user, r)) throw new AegisError("Only the owner of the record, or Quality, gives an action to another person.");
  if (a.status !== "open" && a.status !== "draft") throw new AegisError(`That action is ${ACTION_STATES[a.status].toLowerCase()}.`);
  const why = requireReason(reason);
  const next = worker(db, ownerId, "who does it");
  if (next.id === a.owner_id) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE qa_actions SET owner_id = ? WHERE id = ?").run(next.id, a.id);
    tell(db, actorOf(user), r.id, `Action C${a.no} passed to ${next.name}`, why, { before: { owner: a.owner }, after: { owner: next.name }, reason: why });
  });
}

// ── Extensions (CA-05) ──

export type Extension = { id: number; action_id: number; asker: string; asked_on: string; from_due: string; to_due: string; reason: string; granted: number | null; decider: string | null; decided_on: string | null; answer: string };

export function extensionsOf(db: Db, recordId: number): Extension[] {
  return db.prepare(
    `SELECT e.id, e.action_id, u.name AS asker, e.asked_on, e.from_due, e.to_due, e.reason, e.granted, d.name AS decider, e.decided_on, e.answer
     FROM qa_extensions e JOIN qa_actions a ON a.id = e.action_id JOIN users u ON u.id = e.asked_by LEFT JOIN users d ON d.id = e.decided_by WHERE a.record_id = ? ORDER BY e.id`,
  ).all(recordId) as Extension[];
}

/** Asked in writing before the due date passes, never after it. */
export function askExtension(db: Db, user: User, actionId: number, toDue: string, reason: string, today: string) {
  const { r, a } = actionFor(db, user, actionId);
  if (a.owner_id !== user.id && !runs(user, r)) throw new AegisError("Only the owner of an action asks for more time.");
  if (a.status !== "open") throw new AegisError(`That action is ${ACTION_STATES[a.status].toLowerCase()}.`);
  if (a.asked_id) throw new AegisError("More time was already asked for, and Quality has not answered yet.");
  if (today > a.due_on) throw new AegisError(`It was due on ${showDate(a.due_on)}. An extension is asked for before the due date, so this action is overdue.`);
  if (!isDay(toDue) || toDue <= a.due_on) throw new AegisError(`Please give a day after ${showDate(a.due_on)}.`);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("INSERT INTO qa_extensions (action_id, asked_by, asked_on, from_due, to_due, reason) VALUES (?, ?, ?, ?, ?, ?)").run(a.id, user.id, today, a.due_on, toDue, why);
    tell(db, actorOf(user), r.id, `More time asked for C${a.no}`, `From ${showDate(a.due_on)} to ${showDate(toDue)}. ${why}`, { before: { due: a.due_on }, after: { asked: toDue }, reason: why });
  });
}

/** A second extension of a critical or major action is reported to the Chief Executive Officer. */
export const ceoHearsOfExtension = (weight: string | null, a: Pick<QaAction, "granted">) => a.granted > 0 && weight !== "minor";

export function answerExtension(db: Db, user: User, actionId: number, grant: boolean, answer: string, ceoTold: boolean, today: string) {
  assertCan(user, "approveQuality");
  const { r, a } = actionFor(db, user, actionId);
  if (!a.asked_id) throw new AegisError("Nobody asked for more time on that action.");
  if (a.asked_by === user.id) throw new AegisError("Nobody answers their own request for more time.");
  const why = requireReason(answer);
  const second = grant && ceoHearsOfExtension(weightOf(db, r), a);
  if (second && !ceoTold) throw new AegisError("This is a second extension of a critical or major action. Tell the Chief Executive Officer first, then confirm it here.");
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE qa_extensions SET granted = ?, decided_by = ?, decided_on = ?, answer = ? WHERE id = ?").run(grant ? 1 : 0, user.id, today, why, a.asked_id);
    if (grant) db.prepare("UPDATE qa_actions SET due_on = ? WHERE id = ?").run(a.asked_to, a.id);
    tell(db, actorOf(user), r.id, `More time for C${a.no} ${grant ? "granted" : "refused"}`, `${grant ? `Now due ${showDate(a.asked_to)}. ` : ""}${why}${second ? " The Chief Executive Officer was told." : ""}`, { before: { due: a.due_on }, after: { due: grant ? a.asked_to : a.due_on }, reason: why }, at);
  });
}

// ── When the last action is done ──

/** The last day of the quarter a day is in: 31 March, 30 June, 30 September or 31 December. */
export function quarterEnd(day: string): string {
  const month = Math.ceil(Number(day.slice(5, 7)) / 3) * 3;
  return addDays(addMonths(`${day.slice(0, 4)}-${String(month).padStart(2, "0")}-01`, 1), -1);
}

/** CA-06: once its last action is verified, a CAPA waits for its check: three months later, or at the quarter's end for a minor one. */
function settle(db: Db, recordId: number, at: string) {
  const r = getRecord(db, recordId) as QaRecord;
  if (r.kind !== "capa" || r.state !== "doing") return;
  const rev = revOf(db, r);
  const actions = actionsOfRecord(db, recordId).filter((a) => a.rev === rev && a.status !== "withdrawn");
  if (!actions.length || actions.some((a) => a.status !== "verified")) return;
  const last = actions.map((a) => a.reported_on as string).sort().at(-1) as string;
  const checkOn = weightOf(db, r) === "minor" ? quarterEnd(last) : addMonths(last, 3);
  db.prepare("UPDATE ca_plans SET check_on = ? WHERE record_id = ? AND rev = ?").run(checkOn, recordId, rev);
  setState(db, recordId, "check");
  tell(db, SYSTEM, recordId, "Every action is verified", `Its effect is checked ${weightOf(db, r) === "minor" ? "by" : "on or after"} ${showDate(checkOn)}.`, { after: { check: checkOn } }, at);
}

// ── What comes next ──

/** The one thing a record waits for: what, from whom, and by when. A list, the screen and To Do all read this. */
export type Next = { what: string; who: string; whoId: number | null; due: string | null; late: boolean; /** The part of the record where it is done. */ tab: string };
export const QUALITY = "Quality";
export const APPROVER = "Quality Approver";

export const nextIs = (today: string, what: string, who: string, whoId: number | null, due: string | null, tab: string): Next => ({ what, who, whoId, due, late: due !== null && due < today, tab });

/** Of the actions still open, the one that is due first. */
export function nextAction(r: QaRecord, actions: QaAction[], today: string): Next | null {
  const open = actions.filter(isOpenAction);
  const work = open.map((a) => (a.status === "open"
    ? nextIs(today, `C${a.no}: ${a.text}`, a.owner, a.owner_id, a.due_on, "actions")
    : nextIs(today, `Verify the evidence of C${a.no}`, QUALITY, null, addWorkingDays(a.reported_on as string, 5), "actions")));
  return work.sort((x, y) => (x.due as string).localeCompare(y.due as string))[0] ?? null;
}

/** Whether the next step of a record is this person's: by name, or by the role it waits for. */
export function waitsFor(user: User, r: QaRecord & { next: Next | null; actions: QaAction[] }): boolean {
  if (r.owner_id === user.id) return true;
  if (r.actions.some((a) => isOpenAction(a) && a.owner_id === user.id)) return true;
  if (r.actions.some((a) => a.status === "open" && a.asked_id && a.asked_by !== user.id) && can(user, "approveQuality")) return true;
  if (!r.next) return false;
  return r.next.whoId === user.id || (r.next.who === APPROVER ? can(user, "approveQuality") : r.next.who === QUALITY && isQuality(user));
}

export const isApprover = (user: User, r: Pick<QaRecord, "owner_id">) => has(user, "quality_approver") && r.owner_id !== user.id;

export function approverOf(user: User, r: QaRecord, what: string) {
  assertCan(user, "approveQuality");
  if (r.owner_id === user.id) throw new AegisError(`You own ${r.number}. Another Quality Approver ${what}.`);
  const part = hadHand(r, user.id);
  if (part) throw new AegisError(`${HAD[part](r.number)} Another Quality Approver ${what}.`);
}
const HAD: Record<HandPart, (number: string) => string> = {
  auditor: () => "You audited it.",
  lead: (n) => `You led the investigation of ${n}.`,
  plan: (n) => `You wrote the plan of ${n}.`,
  owner: (n) => `You owned ${n} before.`,
};
/**
 * The part this person ever had in the record, if any: audited it, led its investigation, wrote its plan or owned it, in
 * that order when there were several (AC-08). Whoever had a hand in it never approves it.
 */
export function hadHand(r: Pick<QaRecord, "hands">, userId: number): HandPart | null {
  const parts = (r.hands ?? "").split(",").filter((h) => h.startsWith(`${userId}:`)).map((h) => h.slice(h.indexOf(":") + 1));
  return (Object.keys(HAD) as HandPart[]).find((p) => parts.includes(p)) ?? null;
}
/** Keeps that this person wrote a part of the record that a Quality Approver will approve. Written once, never removed. */
export function addHand(db: Db, recordId: number, userId: number, part: HandPart, at: string) {
  db.prepare("INSERT OR IGNORE INTO qa_hands (record_id, user_id, part, at) VALUES (?, ?, ?, ?)").run(recordId, userId, part, at);
}
