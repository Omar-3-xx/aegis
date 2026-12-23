import { findingsOf } from "./audit-record.ts";
import { complaintOf } from "./complaint.ts";
import { deviationOf } from "./deviation.ts";
import { reportOf } from "./nonconformance.ts";
import { type Kind, recordByNumber, recordHref, type QaRecord, seenBy, seenRecord, type State, isEnded } from "./quality-record.ts";
import type { Db } from "./store/db.ts";
import { addMonths, cairoDay } from "./time.ts";
import type { User } from "./users.ts";

/** What a record is about: a product, and one batch of it when the batch is known. */
export type About = { product: string; batch: string };
export type Like = { number: string; title: string; kind: Kind; href: string; open: boolean; on: "batch" | "product" };

/** How far back a record on the same product is worth reading. One on the same batch is, however old it is. */
export const LIKE_MONTHS = 12;
const NAMED: [table: string, product: string | null, batch: string | null][] = [
  ["cp_complaints", "product", "batch"], ["dv_batches", "product", "batch"], ["nc_reports", "product", null], ["nc_lines", null, "batch"], ["rc_recalls", "product", null], ["rc_batches", null, "batch"], ["br_releases", "product", "batch"],
];
const names = (column: 1 | 2) => NAMED.filter((n) => n[column]).map((n) => `EXISTS (SELECT 1 FROM ${n[0]} x WHERE x.record_id = r.id AND x.${n[column]} = ? COLLATE NOCASE)`);

/**
 * QR-01: the other records on the same batch, then those of the last twelve months on the same product. Only what this person
 * may open: a member of one team never reads here that another record exists.
 */
export function recordsLike(db: Db, user: User, r: Pick<QaRecord, "id">, about: About[], today = cairoDay()): Like[] {
  const seen = seenBy(user);
  const out = new Map<number, Like>();
  for (const on of ["batch", "product"] as const) {
    const tests = names(on === "batch" ? 2 : 1);
    for (const value of new Set(about.map((a) => a[on].trim()).filter(Boolean))) {
      const rows = db.prepare(
        `SELECT r.id, r.kind, r.number, r.title, r.state FROM qa_records r WHERE r.id <> ? AND r.state NOT IN ('withdrawn', 'cancelled') AND ${on === "batch" ? "1 = 1" : "r.opened_on >= ?"} AND (${tests.join(" OR ")}) AND ${seen.sql} ORDER BY r.id DESC LIMIT 20`,
      ).all(r.id, ...(on === "batch" ? [] : [addMonths(today, -LIKE_MONTHS)]), ...tests.map(() => value), ...seen.args) as { id: number; kind: Kind; number: string; title: string; state: State }[];
      for (const x of rows) if (!out.has(x.id)) out.set(x.id, { number: x.number, title: x.title, kind: x.kind, href: recordHref(x), open: !isEnded(x), on });
    }
  }
  return [...out.values()];
}

/** QR-01: what the source of a CAPA already found, so that its plan starts from it. Only for a person who may open that source. */
export type AtSource = { number: string; cause: string; category: string | null; method: string; evidence: string };
export function causeAtSource(db: Db, user: User, capa: { source: string; source_ref: string }): AtSource | null {
  const number = /\b[A-Z]{2,5}-\d{4}-\d{2,4}\b/.exec(capa.source_ref.toUpperCase())?.[0];
  const named = number ? recordByNumber(db, number) : null;
  const r = named ? seenRecord(db, user, named.kind, named.id) : null;
  if (!r) return null;
  const said = (cause: string | undefined, more: Partial<AtSource> = {}): AtSource | null => (cause?.trim() ? { number: r.number, cause, category: null, method: "", evidence: "", ...more } : null);
  if (r.kind === "deviation") {
    const i = deviationOf(db, r.id).investigation;
    return said(i.cause, { category: i.category ?? null, method: i.method ?? "", evidence: i.evidence ?? "" });
  }
  if (r.kind === "complaint") return said(complaintOf(db, r.id).findings.cause);
  if (r.kind === "nonconformance") {
    const i = reportOf(db, r.id).investigation;
    return said(i.cause, { evidence: i.evidence ?? "" });
  }
  if (r.kind === "audit") {
    const no = Number(/\/F(\d{2})\b/.exec(capa.source_ref.toUpperCase())?.[1] ?? 0);
    return said(findingsOf(db, r.id, r.number).find((f) => f.no === no)?.cause);
  }
  return null;
}
