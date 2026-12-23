import { createHash } from "node:crypto";
import { tx, type Db } from "./store/db.ts";
import { nowIso } from "./time.ts";

/**
 * The audit trail (AT-01 to AT-07). Every change in AEGIS writes one record here, inside the same transaction
 * as the change, so one never happens without the other. Records are append-only (triggers in schema.ts) and
 * each carries a SHA-256 hash over its own content and the hash of the record before it, so a changed,
 * removed or inserted record breaks the chain at that point (AT-03).
 */
export type Actor = { id: number | null; name: string };

/** Changes AEGIS makes on its own (the effective-date switch, the nightly staff link) carry this actor. */
export const SYSTEM: Actor = { id: null, name: "AEGIS (automatic)" };

export const GENESIS = "0".repeat(64);

export type AuditInput = {
  action: string;
  entity: string;
  ref: string;
  summary: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
};

export type AuditRow = {
  seq: number;
  at: string;
  actor_id: number | null;
  actor_name: string;
  action: string;
  entity: string;
  entity_ref: string;
  summary: string;
  before_json: string | null;
  after_json: string | null;
  reason: string | null;
  prev_hash: string;
  hash: string;
};

function json(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

/** The exact bytes a record's hash covers. Changing this breaks every existing chain: never change it. */
export function hashOf(prev: string, row: Omit<AuditRow, "hash" | "prev_hash">): string {
  const content = JSON.stringify([
    row.seq, row.at, row.actor_id, row.actor_name, row.action, row.entity, row.entity_ref, row.summary,
    row.before_json, row.after_json, row.reason,
  ]);
  return createHash("sha256").update(`${prev}\n${content}`).digest("hex");
}

/**
 * A record of something that changed no data (a refused sign-in or signature, an export, a file opened). It is still
 * written in a transaction of its own, so the guard in audit() holds for every record.
 */
export function recordEvent(db: Db, actor: Actor, input: AuditInput, at: string = nowIso()): AuditRow {
  return tx(db, () => audit(db, actor, input, at));
}

export function audit(db: Db, actor: Actor, input: AuditInput, at: string = nowIso()): AuditRow {
  // AT-01, Part 11 11.10(e): a change and its audit record are saved together or not at all, so the record is only
  // ever written inside the transaction of its change (tx in store/db.ts).
  if (!db.isTransaction) throw new Error(`The audit record "${input.action}" was written outside the transaction of its change.`);
  const last = db.prepare("SELECT seq, hash FROM audit_events ORDER BY seq DESC LIMIT 1").get() as
    | { seq: number; hash: string }
    | undefined;
  const prev = last?.hash ?? GENESIS;
  const row = {
    seq: (last?.seq ?? 0) + 1,
    at,
    actor_id: actor.id,
    actor_name: actor.name,
    action: input.action,
    entity: input.entity,
    entity_ref: input.ref,
    summary: input.summary,
    before_json: json(input.before),
    after_json: json(input.after),
    reason: input.reason?.trim() || null,
  };
  const hash = hashOf(prev, row);
  db.prepare(
    `INSERT INTO audit_events (seq, at, actor_id, actor_name, action, entity, entity_ref, summary, before_json, after_json, reason, prev_hash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(row.seq, row.at, row.actor_id, row.actor_name, row.action, row.entity, row.entity_ref, row.summary,
    row.before_json, row.after_json, row.reason, prev, hash);
  return { ...row, prev_hash: prev, hash };
}

/** A change to a GxP record needs a reason (AT-04). */
export function requireReason(reason: string | null | undefined): string {
  const text = (reason ?? "").trim();
  if (text.length < 5) throw new AegisError("Please give a reason for this change (at least 5 characters).");
  return text;
}

export type ChainResult =
  | { ok: true; count: number; head: string; headSeq: number }
  | { ok: false; count: number; brokenAt: number; problem: string };

/**
 * Walks the whole chain (AT-03). An anchor (the head recorded by an earlier backup or restore test) also
 * catches records cut off the end, which a chain alone cannot see.
 */
export function verifyChain(db: Db, anchor?: { seq: number; hash: string }): ChainResult {
  const rows = db.prepare("SELECT * FROM audit_events ORDER BY seq").all() as AuditRow[];
  let prev = GENESIS;
  let expectedSeq = 1;
  for (const row of rows) {
    if (row.seq !== expectedSeq) return { ok: false, count: rows.length, brokenAt: expectedSeq, problem: `Record ${expectedSeq} is missing.` };
    if (row.prev_hash !== prev) return { ok: false, count: rows.length, brokenAt: row.seq, problem: `Record ${row.seq} does not follow the record before it.` };
    if (hashOf(prev, row) !== row.hash) return { ok: false, count: rows.length, brokenAt: row.seq, problem: `Record ${row.seq} has been altered.` };
    prev = row.hash;
    expectedSeq += 1;
  }
  if (anchor) {
    const at = rows.find((r) => r.seq === anchor.seq);
    if (!at) return { ok: false, count: rows.length, brokenAt: anchor.seq, problem: `Records from ${anchor.seq} onwards are missing.` };
    if (at.hash !== anchor.hash) return { ok: false, count: rows.length, brokenAt: anchor.seq, problem: `Record ${anchor.seq} no longer matches the recorded chain head.` };
  }
  return { ok: true, count: rows.length, head: prev, headSeq: rows.length };
}

/** A chain head recorded somewhere else: in a backup's manifest, or in the copy kept away from the host. */
export type ChainAnchor = { seq: number; hash: string; from: string };

/**
 * B2 and B3 of the audit of 18 December 2026: the chain, then each head recorded elsewhere. On its own the chain finds a
 * record changed, removed or added in the middle; it cannot see records cut off its end, or a chain recomputed from a
 * changed record onwards. A head kept in a backup or away from the host is still there, and the live chain must reach it.
 */
export function verifyChainAgainst(db: Db, anchors: ChainAnchor[]): ChainResult {
  const chain = verifyChain(db);
  if (!chain.ok) return chain;
  const hashAt = db.prepare("SELECT hash FROM audit_events WHERE seq = ?");
  for (const a of anchors) {
    const row = hashAt.get(a.seq) as { hash: string } | undefined;
    if (!row) return { ok: false, count: chain.count, brokenAt: a.seq, problem: `Records from ${a.seq} onwards are missing, but ${a.from} holds them.` };
    if (row.hash !== a.hash) return { ok: false, count: chain.count, brokenAt: a.seq, problem: `Record ${a.seq} is not the record ${a.from} holds: the chain was rebuilt.` };
  }
  return chain;
}

export type AuditQuery = { person?: string; entity?: string; ref?: string; action?: string; from?: string; to?: string; limit?: number; offset?: number };

/** Search for the periodic audit-trail review (AT-06). Dates are Cairo calendar days, inclusive. */
export function searchAudit(db: Db, q: AuditQuery): AuditRow[] {
  const [where, args] = matching(q);
  const sql = `SELECT * FROM audit_events ${where} ORDER BY seq DESC LIMIT ? OFFSET ?`;
  return db.prepare(sql).all(...args, q.limit ?? 500, q.offset ?? 0) as AuditRow[];
}

/** How many records a search finds, so the audit trail is read a page at a time and says how many there are. */
export function countAudit(db: Db, q: AuditQuery): number {
  const [where, args] = matching(q);
  return (db.prepare(`SELECT COUNT(*) AS n FROM audit_events ${where}`).get(...args) as { n: number }).n;
}

function matching(q: AuditQuery): [string, (string | number)[]] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.person) { where.push("actor_name LIKE ?"); args.push(`%${q.person}%`); }
  if (q.entity) { where.push("entity = ?"); args.push(q.entity); }
  if (q.ref) { where.push("entity_ref LIKE ?"); args.push(`%${q.ref}%`); }
  if (q.action) { where.push("action LIKE ?"); args.push(`%${q.action}%`); }
  if (q.from) { where.push("at >= ?"); args.push(cairoDayStartUtc(q.from)); }
  if (q.to) { where.push("at < ?"); args.push(cairoDayStartUtc(nextDay(q.to))); }
  return [where.length ? `WHERE ${where.join(" AND ")}` : "", args];
}

function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** The UTC instant at which a Cairo calendar day starts (summer time included). */
export function cairoDayStartUtc(day: string): string {
  const guess = Date.parse(`${day}T00:00:00Z`);
  for (const offsetHours of [2, 3]) {
    const t = guess - offsetHours * 3_600_000;
    const local = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).format(t);
    if (local.startsWith(day) && local.endsWith("00")) return new Date(t).toISOString();
  }
  return new Date(guess - 2 * 3_600_000).toISOString();
}

/** One CSV cell: quoted, and never read as a formula by a spreadsheet. */
export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function auditCsv(rows: AuditRow[], show: (iso: string) => string): string {
  const head = ["Record", "Time (Cairo time)", "Person", "Action", "Record type", "Record", "What happened", "Before", "After", "Reason", "Hash"];
  const lines = rows.map((r) => [r.seq, show(r.at), r.actor_name, r.action, r.entity, r.entity_ref, r.summary, r.before_json, r.after_json, r.reason, r.hash].map(csvCell).join(","));
  return [head.map(csvCell).join(","), ...lines].join("\r\n");
}

export function recordAuditReview(db: Db, actor: Actor & { id: number }, from: string, to: string, outcome: string) {
  const text = outcome.trim();
  if (text.length < 5) throw new AegisError("Please record the outcome of the review.");
  const at = nowIso();
  tx(db, () => {
    db.prepare("INSERT INTO audit_reviews (reviewer_id, period_from, period_to, outcome, reviewed_at) VALUES (?, ?, ?, ?, ?)").run(actor.id, from, to, text, at);
    audit(db, actor, { action: "Audit trail reviewed", entity: "audit", ref: `${from} to ${to}`, summary: `Audit trail reviewed for ${from} to ${to}.`, after: { outcome: text } }, at);
  });
}

/** A refusal a person can read. Anything else is an internal error and is never shown in detail (NF-05). */
export class AegisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AegisError";
  }
}
