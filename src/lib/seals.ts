import { createHash } from "node:crypto";
import { audit, recordEvent, SYSTEM, type AuditRow } from "./audit.ts";
import { alertTamper } from "./notices.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso } from "./time.ts";
import { countOf } from "./words.ts";

/**
 * B4 of the audit of 18 December 2026: the chain protects the audit trail; the seals protect the records.
 *
 * The triggers stop every change to a locked record, through AEGIS and through a direct edit of the file alike. But
 * someone who holds the file could drop a trigger, change an approved CAPA plan and put the trigger back, and nothing
 * would show it. So each night AEGIS seals every record that is locked for good: a SHA-256 fingerprint of what the lock
 * protects, kept in record_seals, with one audit record ("Locked records sealed") carrying the fingerprint of that
 * night's seals. The chain protects that audit record, and the copy away from the host protects the chain (B3), so a
 * seal cannot be rewritten to match. Every night each record is compared with its seal.
 *
 * What is sealed is only what the triggers lock for good, never a value that may still change by the rules:
 * - every table whose trigger refuses any change at all (a journal entry, a decision, evidence, a stored file), found
 *   in the schema itself, so a new such table is sealed without being named here;
 * - each record in a state whose trigger locks the whole of it (LOCKED), word for word from its trigger;
 * - the parts of a record its trigger locks once it is approved (PARTS), column by column from its trigger.
 * A record changed before its first night is not seen: the triggers alone guard that one day.
 */
type Spec = { kind: string; table: string; where: string; cols?: readonly string[] };

const ENDED = "('closed', 'cancelled', 'rejected', 'withdrawn', 'no_recall')";
const recordEnded = `(SELECT q.state FROM qa_records q WHERE q.id = t.record_id) IN ${ENDED}`;
const struck = (table: string): Spec => ({ kind: `${table} struck out`, table, where: "t.struck_at IS NOT NULL" });

/** Each record whose trigger refuses any change once it is in this state (the "OLD." condition of the trigger). */
const LOCKED: Spec[] = [
  { kind: "reviews answered", table: "reviews", where: "t.responded_at IS NOT NULL" },
  { kind: "training done", table: "training", where: "t.status = 'done'" },
  { kind: "training_plans closed", table: "training_plans", where: "t.status = 'closed'" },
  { kind: "plan_items closed", table: "plan_items", where: "t.held_on IS NOT NULL OR t.cancelled = 1 OR (SELECT p.status FROM training_plans p WHERE p.id = t.plan_id) = 'closed'" },
  { kind: "broadcasts withdrawn", table: "broadcasts", where: "t.withdrawn_at IS NOT NULL" },
  { kind: "feedback answered", table: "feedback", where: "t.answered_at IS NOT NULL" },
  { kind: "qa_records ended", table: "qa_records", where: `t.state IN ${ENDED}` },
  ...["ca_capas", "ca_plans", "cc_changes", "cc_areas", "qa_actions"].map((table) => ({ kind: `${table} of an ended record`, table, where: recordEnded })),
  { kind: "ca_plans checked", table: "ca_plans", where: "t.checked_on IS NOT NULL" },
  { kind: "qa_actions ended", table: "qa_actions", where: "t.status IN ('verified', 'withdrawn')" },
  { kind: "qa_extensions answered", table: "qa_extensions", where: "t.granted IS NOT NULL" },
  { kind: "im_actions finished", table: "im_actions", where: "t.status IN ('done', 'returned', 'withdrawn')" },
  { kind: "tt_tests retired", table: "tt_tests", where: "t.status = 'retired'" },
  { kind: "tt_attempts marked", table: "tt_attempts", where: "t.marked_at IS NOT NULL" },
  { kind: "tt_certificates withdrawn", table: "tt_certificates", where: "t.withdrawn_at IS NOT NULL" },
  { kind: "rc_recalls decided", table: "rc_recalls", where: "EXISTS (SELECT 1 FROM rc_decisions d WHERE d.record_id = t.record_id)" },
  { kind: "br_delegates ended", table: "br_delegates", where: "t.ended_at IS NOT NULL" },
  { kind: "br_holds ended", table: "br_holds", where: "t.lifted_at IS NOT NULL OR t.ncr_id IS NOT NULL" },
  { kind: "au_auditors removed", table: "au_auditors", where: "t.removed_at IS NOT NULL" },
  { kind: "au_areas retired", table: "au_areas", where: "t.retired_at IS NOT NULL" },
  { kind: "au_team removed", table: "au_team", where: "t.removed_at IS NOT NULL" },
  { kind: "au_given opened", table: "au_given", where: "t.opened_at IS NOT NULL" },
  { kind: "au_plans approved", table: "au_plans", where: "t.approved_at IS NOT NULL" },
  { kind: "au_findings ended", table: "au_findings", where: "t.closed_at IS NOT NULL OR t.struck_at IS NOT NULL" },
  ...["au_events", "cp_events", "dv_events", "rc_events", "br_events", "nc_events"].map(struck),
  { kind: "ar_reviews closed", table: "ar_reviews", where: "t.closed_at IS NOT NULL" },
  { kind: "month_pages signed", table: "month_pages", where: "t.signed_at IS NOT NULL" },
  { kind: "gaps_found mended", table: "gaps_found", where: "t.mended_at IS NOT NULL" },
  { kind: "ar_lines of a closed review", table: "ar_lines", where: "(SELECT r.closed_at FROM ar_reviews r WHERE r.id = t.review_id) IS NOT NULL" },
];

/** The parts a trigger locks once a record is approved, while the rest of it may still move on. */
const PARTS: Spec[] = [
  {
    kind: "issues approved", table: "issues", where: "t.status IN ('approved', 'effective', 'obsolete', 'cancelled')",
    cols: ["file_sha256", "scan_sha256", "approver_id", "approved_on", "issue_date", "author_id", "issue_no", "document_id", "change_summary"],
  },
  // DC-35: an issue that waited takes effect on a later day than planned, so its date is fixed only once it is Effective.
  { kind: "issues in effect", table: "issues", where: "t.status IN ('effective', 'obsolete')", cols: ["effective_date"] },
  {
    kind: "ca_plans approved", table: "ca_plans", where: "t.approved_on IS NOT NULL",
    cols: ["record_id", "rev", "due_on", "method", "evidence", "cause", "category", "why_possible", "elsewhere", "elsewhere_where", "touches_pv", "touches_registration", "touches_maker",
      "measure", "effective_when", "submitted_on", "approved_on", "approved_by", "consulted", "long_reason"],
  },
  {
    kind: "cc_changes approved", table: "cc_changes", where: "t.decided_on IS NOT NULL",
    cols: ["record_id", "type", "today_is", "reason", "external", "class", "class_reason", "risk", "decided_on", "decided_by", "decision", "conditions", "takes_effect", "authority"],
  },
  { kind: "month_pages kept", table: "month_pages", where: "t.figures IS NOT NULL", cols: ["month", "made_on", "made_at", "due_on", "figures", "frozen_at", "passed_at"] },
  {
    kind: "training_plans approved", table: "training_plans", where: "t.status IN ('approved', 'closed')",
    cols: ["approved_by", "approved_at", "approval_statement", "prepared_by", "year", "scope"],
  },
  {
    kind: "tt_certificates", table: "tt_certificates", where: "1 = 1",
    cols: ["number", "training_id", "attempt_id", "user_id", "name", "job_title", "department", "code", "issue_no", "title", "score", "pass_mark", "test_version", "test_approver", "completed_on", "issued_at"],
  },
];

/** The tables that are never changed at all: a trigger BEFORE UPDATE with no condition. The audit trail has its chain. */
function unchangeable(db: Db): Spec[] {
  const rows = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL").all() as { sql: string }[];
  const tables = new Set<string>();
  for (const { sql } of rows) {
    const m = /BEFORE\s+UPDATE\s+ON\s+(\w+)\s+BEGIN\s+SELECT\s+RAISE/i.exec(sql);
    if (m && !["audit_events", "record_seals"].includes(m[1])) tables.add(m[1]);
  }
  return [...tables].sort().map((table) => ({ kind: table, table, where: "1 = 1" }));
}

export function sealSpecs(db: Db): Spec[] {
  return [...unchangeable(db), ...LOCKED, ...PARTS];
}

export type Seal = { kind: string; tbl: string; row_key: string; cols: string; hash: string };
export type SealRow = Seal & { id: number; audit_seq: number };

const keyColumns = new Map<string, string[]>();
function keyOf(db: Db, table: string): string[] {
  let key = keyColumns.get(table);
  if (!key) {
    const info = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; pk: number }[];
    const pk = info.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    key = pk.length ? pk : ["rowid"];
    keyColumns.set(table, key);
  }
  return key;
}

const plain = (v: unknown) => (v instanceof Uint8Array ? `x'${Buffer.from(v).toString("hex")}'` : typeof v === "bigint" ? v.toString() : v ?? null);

export function sealHash(kind: string, table: string, rowKey: string, cols: string[], row: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify([kind, table, rowKey, cols.map((c) => [c, plain(row[c])])])).digest("hex");
}

/** Every record locked for good today, with the fingerprint of what its lock protects. */
export function lockedNow(db: Db): Seal[] {
  const out: Seal[] = [];
  for (const spec of sealSpecs(db)) {
    const key = keyOf(db, spec.table);
    const rows = db.prepare(`SELECT ${key.includes("rowid") ? "rowid, " : ""}t.* FROM ${spec.table} t WHERE ${spec.where}`).all() as Record<string, unknown>[];
    for (const row of rows) {
      const cols = spec.cols ? [...spec.cols] : Object.keys(row).filter((c) => c !== "rowid").sort();
      const rowKey = JSON.stringify(key.map((k) => plain(row[k])));
      out.push({ kind: spec.kind, tbl: spec.table, row_key: rowKey, cols: JSON.stringify(cols), hash: sealHash(spec.kind, spec.table, rowKey, cols, row) });
    }
  }
  return out;
}

const digestOf = (seals: Seal[]) =>
  createHash("sha256").update(seals.map((s) => `${s.kind}\t${s.row_key}\t${s.hash}`).sort().join("\n")).digest("hex");

/**
 * DC-35: a seal of before schema 31 holds the date an approved issue was planned for. When that issue waited, the audit trail,
 * which its chain protects, says both the planned day and the day it took effect. The record is then compared as it was
 * sealed, with the planned day; the day it took effect has a seal of its own. The seal itself is never changed.
 */
function asPlanned(db: Db, s: SealRow, row: Record<string, unknown>): Record<string, unknown> | null {
  if (s.kind !== "issues approved" || !(JSON.parse(s.cols) as string[]).includes("effective_date")) return null;
  const moved = db.prepare(
    `SELECT json_extract(a.before_json, '$.effectiveDate') AS planned FROM audit_events a JOIN documents d ON d.code = a.entity_ref
     WHERE a.action = 'Made Effective' AND a.entity = 'document' AND d.id = ? AND json_extract(a.after_json, '$.effectiveDate') = ? ORDER BY a.seq DESC LIMIT 1`,
  ).get(row.document_id as number, row.effective_date as string) as { planned: string | null } | undefined;
  return moved?.planned ? { ...row, effective_date: moved.planned } : null;
}

export type SealCheck = { checked: number; changed: SealRow[]; missing: SealRow[]; forged: string[] };

/** Each seal against its record, and each night's seals against the audit record that carries their fingerprint. */
export function checkSeals(db: Db): SealCheck {
  const seals = db.prepare("SELECT * FROM record_seals ORDER BY id").all() as SealRow[];
  const changed: SealRow[] = [];
  const missing: SealRow[] = [];
  for (const s of seals) {
    const key = keyOf(db, s.tbl);
    const values = JSON.parse(s.row_key) as unknown[];
    const row = db.prepare(`SELECT ${key.includes("rowid") ? "rowid, " : ""}* FROM ${s.tbl} WHERE ${key.map((k) => `${k} IS ?`).join(" AND ")}`).get(...(values as (string | number | null)[])) as Record<string, unknown> | undefined;
    if (!row) missing.push(s);
    else {
      const holds = (r: Record<string, unknown>) => sealHash(s.kind, s.tbl, s.row_key, JSON.parse(s.cols) as string[], r) === s.hash;
      if (holds(row)) continue;
      const planned = asPlanned(db, s, row);
      if (!planned || !holds(planned)) changed.push(s);
    }
  }
  const forged: string[] = [];
  const nights = db.prepare("SELECT * FROM audit_events WHERE action = 'Locked records sealed' ORDER BY seq").all() as AuditRow[];
  const byNight = new Map<number, SealRow[]>();
  for (const s of seals) byNight.set(s.audit_seq, [...(byNight.get(s.audit_seq) ?? []), s]);
  for (const night of nights) {
    const said = JSON.parse(night.after_json ?? "{}") as { count?: number; digest?: string };
    const these = byNight.get(night.seq) ?? [];
    if (these.length !== said.count || digestOf(these) !== said.digest) forged.push(`the seals of audit record ${night.seq} do not match it`);
    byNight.delete(night.seq);
  }
  for (const [seq, these] of byNight) forged.push(`${countOf(these.length, "seal")} name audit record ${seq}, which sealed none`);
  return { checked: seals.length, changed, missing, forged };
}

/** Seals every record locked for good since the last night, with one audit record for all of them. */
export function sealLocked(db: Db, at = nowIso()): number {
  return tx(db, () => {
    const have = new Set((db.prepare("SELECT kind, row_key FROM record_seals").all() as { kind: string; row_key: string }[]).map((s) => `${s.kind}\t${s.row_key}`));
    const fresh = lockedNow(db).filter((s) => !have.has(`${s.kind}\t${s.row_key}`));
    if (!fresh.length) return 0;
    const record = audit(db, SYSTEM, {
      action: "Locked records sealed", entity: "operations", ref: "seals",
      summary: `${countOf(fresh.length, "locked record")} sealed, so a change to any of them outside AEGIS is found (the audit of 18 December 2026, B4).`,
      after: { count: fresh.length, digest: digestOf(fresh) },
    }, at);
    const put = db.prepare("INSERT INTO record_seals (kind, tbl, row_key, cols, hash, audit_seq) VALUES (?, ?, ?, ?, ?, ?)");
    for (const s of fresh) put.run(s.kind, s.tbl, s.row_key, s.cols, s.hash, record.seq);
    return fresh.length;
  });
}

const named = (s: SealRow) => `${s.tbl} ${s.row_key}`;

/** The nightly step: every seal checked first, then what was locked since sealed. Any difference stops it, loudly. */
export function runSealCheck(db: Db, at = nowIso()): string {
  const check = checkSeals(db);
  const problems = [
    ...check.changed.map((s) => `${named(s)} changed (${s.kind})`),
    ...check.missing.map((s) => `${named(s)} is gone (${s.kind})`),
    ...check.forged,
  ];
  if (problems.length) {
    const shown = problems.slice(0, 20).join("; ") + (problems.length > 20 ? `; and ${problems.length - 20} more` : "");
    recordEvent(db, SYSTEM, {
      action: "Locked record changed outside AEGIS", entity: "operations", ref: "seals",
      summary: `${countOf(problems.length, "locked record")} no longer match their seals: ${shown}.`,
      after: { changed: check.changed.length, missing: check.missing.length, forged: check.forged.length },
    }, at);
    alertTamper(db, "A locked record was changed outside AEGIS", `${shown}. Compare these records with the newest copy away from the host.`);
    throw new Error(`${problems.length} locked records no longer match their seals: ${shown}`);
  }
  const sealed = sealLocked(db, at);
  return `${countOf(check.checked, "seal")} checked, every one unchanged; ${countOf(sealed, "record")} newly sealed`;
}
