import type { AuditRow } from "./audit.ts";
import { STATUS_LABELS, type IssueStatus } from "./documents.ts";
import type { Db } from "./store/db.ts";

/**
 * NV-03: the journal of a document, newest first. It is the document's own audit records shown as a list of entries:
 * who wrote each, whom it was passed to and the status it left the document in. Nothing is kept twice.
 */
export type JournalEntry = { no: number; comment: string; by: string; passedTo: string; at: string; status: string; detail: string; reason: string | null };

/** Openings change nothing; they stay in the audit trail (DC-11). */
const OPENINGS = ["Document printed or downloaded", "Document read on its page", "Signed original viewed", "Exported as Word"];

const text = (v: unknown): string => (typeof v === "string" ? v : Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : "");

export function journalOf(db: Db, code: string): JournalEntry[] {
  const rows = (db.prepare("SELECT * FROM audit_events WHERE entity = 'document' AND entity_ref = ? ORDER BY seq").all(code) as AuditRow[]).filter((r) => !OPENINGS.includes(r.action));
  let status = "";
  return rows.map((r, i): JournalEntry => {
    let after: Record<string, unknown> = {};
    try {
      after = JSON.parse(r.after_json ?? "{}") as Record<string, unknown>;
    } catch {
      // a record whose details do not parse still shows its own words
    }
    if (typeof after.status === "string" && after.status in STATUS_LABELS) status = STATUS_LABELS[after.status as IssueStatus];
    else if (r.action === "Document created" || r.action === "Revision opened") status = STATUS_LABELS.draft;
    else if (r.action === "Document cancelled") status = STATUS_LABELS.cancelled;
    else if (r.action === "Draft deleted") status = "Deleted";
    const passedTo = r.action === "Sent for review" ? text(after.reviewers) : r.action === "Document created" || r.action === "Revision opened" ? text(after.author) : r.action === "Feedback given" ? "Document Control" : "";
    return { no: i + 1, comment: r.action, by: r.actor_name, passedTo: passedTo || "No change", at: r.at, status, detail: r.summary, reason: r.reason };
  }).reverse();
}
