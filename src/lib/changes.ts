import { codeWithVersion, type DocType } from "./documents.ts";
import type { Db } from "./store/db.ts";
import { addDays, cairoDay } from "./time.ts";
import { can, type User } from "./users.ts";

/**
 * NV-07: what changed in the controlled documents. Read from the issues themselves, not kept apart, so it is always
 * what the register says. Everyone is told what took effect, what was reviewed and what was withdrawn; an issue that is
 * approved and waiting for its date is shown to the roles that read every issue.
 */
export type ChangeKind = "new_document" | "new_issue" | "reviewed" | "withdrawn" | "coming";

export const CHANGE_LABELS: Record<ChangeKind, string> = {
  new_document: "New document", new_issue: "New issue", reviewed: "Reviewed, no change", withdrawn: "Withdrawn", coming: "Takes effect soon",
};

export type Change = { key: string; on: string; kind: ChangeKind; code: string; shownCode: string; title: string; type: DocType; department: string; issueNo: number; what: string; opens: boolean };

type Row = {
  id: number; issue_no: number; status: string; effective_date: string | null; obsolete_on: string | null; last_reviewed_on: string | null; change_summary: string;
  code: string; title: string; type: DocType; department: string; cancelled: number;
};

export function recentChanges(db: Db, user: User, days = 30, today = cairoDay()): Change[] {
  const since = addDays(today, -days);
  const all = can(user, "readAllIssues");
  const open = can(user, "readOpenIssues"); // AC-07, CM-02: an issue not yet Effective is never shown to the Inspector
  const rows = db.prepare(
    `SELECT i.id, i.issue_no, i.status, i.effective_date, i.obsolete_on, i.last_reviewed_on, i.change_summary, d.code, d.title, d.type, d.department, d.cancelled
     FROM issues i JOIN documents d ON d.id = i.document_id WHERE i.status IN ('approved', 'effective', 'obsolete')`,
  ).all() as Row[];
  const out: Change[] = [];
  for (const r of rows) {
    const add = (kind: ChangeKind, on: string, what: string, opens = true) =>
      out.push({ key: `${kind}:${r.id}`, on, kind, code: r.code, shownCode: codeWithVersion(r, r.issue_no), title: r.title, type: r.type, department: r.department, issueNo: r.issue_no, what, opens });
    if (r.status === "effective" && r.effective_date && r.effective_date >= since) add(r.issue_no === 1 ? "new_document" : "new_issue", r.effective_date, r.change_summary);
    if (r.status === "effective" && r.last_reviewed_on && r.last_reviewed_on >= since) add("reviewed", r.last_reviewed_on, "Quality reviewed it. It stays as it is.");
    if (r.status === "obsolete" && r.cancelled && r.obsolete_on && r.obsolete_on >= since) add("withdrawn", r.obsolete_on, "Do not use it any more.", all);
    if (r.status === "approved" && r.effective_date && open) add("coming", r.effective_date, r.change_summary);
  }
  return out.sort((a, b) => b.on.localeCompare(a.on) || a.code.localeCompare(b.code));
}
