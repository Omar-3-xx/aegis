import { AegisError, audit } from "./audit.ts";
import { num } from "./settings.ts";
import type { Db } from "./store/db.ts";
import { addDays, cairoDay, isDay, nowIso } from "./time.ts";
import { actorOf, type User } from "./users.ts";

/** What an action of a CAPA or a change needs to know of the SOP it is done through (CA-10), with nothing else behind it. */
export type SopOfAction = {
  request: string; label: string; document_id: number | null; issue_id: number | null; status: string | null; author_id: number | null; effective_on: string | null;
  /** The people given it to read who have signed, those who still have to, and the last day somebody signed. */
  signed: number; left: number; last_on: string | null;
};

/** The SOP an action asked for, where it stands, and who has signed that they read it. Null for an action with no SOP, or before its request. */
export function sopOfAction(db: Db, actionId: number, today = cairoDay()): SopOfAction | null {
  const q = db.prepare(
    `SELECT q.number, q.title, d.code, i.id AS issue_id, i.document_id, i.issue_no, i.status, i.author_id, i.effective_date, x.code AS issue_code FROM sop_requests q LEFT JOIN documents d ON d.id = q.document_id
     LEFT JOIN issues i ON i.id = q.issue_id LEFT JOIN documents x ON x.id = i.document_id WHERE q.action_id = ? AND q.withdrawn_at IS NULL`,
  ).get(actionId) as { number: string; title: string; code: string | null; issue_id: number | null; document_id: number | null; issue_no: number | null; status: string | null; author_id: number | null; effective_date: string | null; issue_code: string | null } | undefined;
  if (!q) return null;
  const base = { request: q.number, document_id: q.document_id, issue_id: q.issue_id, status: q.status, author_id: q.author_id, effective_on: q.effective_date };
  if (!q.issue_id) return { ...base, label: q.code ? `the next issue of ${q.code}` : `the new SOP ${q.title}`, signed: 0, left: 0, last_on: null };
  const rows = db.prepare("SELECT t.user_id, t.status, t.done_at, u.joined_on FROM training t JOIN users u ON u.id = t.user_id WHERE t.issue_id = ? AND t.kind <> 'correction' AND (t.status = 'done' OR (t.status = 'open' AND u.status = 'active'))")
    .all(q.issue_id) as { user_id: number; status: string; done_at: string | null; joined_on: string | null }[];
  // DC-35: somebody still inside their first weeks has that time for everything their job needs, and holds nobody up.
  const joining = num(db, "P-05");
  const left = rows.filter((r) => r.status === "open" && !(r.joined_on && isDay(r.joined_on) && addDays(r.joined_on, joining) >= today));
  const done = rows.filter((r) => r.status === "done");
  return {
    ...base, label: `${q.issue_code} issue ${String(q.issue_no).padStart(2, "0")}`, signed: new Set(done.map((r) => r.user_id)).size, left: new Set(left.map((r) => r.user_id)).size,
    last_on: done.map((r) => (r.done_at ? cairoDay(r.done_at) : "")).filter(Boolean).sort().at(-1) ?? null,
  };
}

/** CA-10: an action done through an SOP is not done before that SOP is in use. */
export function sopInUse(db: Db, actionId: number) {
  const sop = sopOfAction(db, actionId);
  if (sop && sop.status !== "effective" && sop.status !== "obsolete") throw new AegisError(`This action is done through ${sop.label}, which is not in use yet. Once it is, and everyone has signed that they read it, AEGIS reports the action itself.`);
}

/** CA-10: whoever wrote the SOP of an action does not verify the action. */
export function notItsWriter(db: Db, user: Pick<User, "id">, actionId: number) {
  const sop = sopOfAction(db, actionId);
  if (sop?.author_id === user.id) throw new AegisError(`You wrote ${sop.label}, so another person verifies this action.`);
}

/** What was asked for by actions that are withdrawn goes with them, unless its SOP is already being written. */
export function dropRequestsOf(db: Db, user: User, actionIds: readonly number[], why: string) {
  const at = nowIso();
  for (const id of actionIds) {
    const r = db.prepare("SELECT id, number, title FROM sop_requests WHERE action_id = ? AND started_at IS NULL AND withdrawn_at IS NULL").get(id) as { id: number; number: string; title: string } | undefined;
    if (!r) continue;
    db.prepare("UPDATE sop_requests SET withdrawn_at = ?, withdrawn_by = ?, withdrawn_why = ? WHERE id = ?").run(at, user.id, why, r.id);
    audit(db, actorOf(user), { action: "Request withdrawn", entity: "request", ref: r.number, summary: `${r.number}, ${r.title}, was withdrawn with its action.`, reason: why }, at);
  }
}
