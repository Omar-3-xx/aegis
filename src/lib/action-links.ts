import { AegisError, SYSTEM } from "./audit.ts";
import { documentTitle, effectiveIssue, getDocument, getDocumentById, needsParent } from "./documents.ts";
import { actionsOfRecord, saveAction, tell, type ActionInput, type Kind } from "./quality-record.ts";
import { sopOfAction } from "./request-links.ts";
import { linkOf, requestsFromActions, signedHere } from "./sop-requests.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, nowIso, showDate } from "./time.ts";
import { actorOf, type User } from "./users.ts";
import { countOf } from "./words.ts";

/** The SOP an action changes: one in use, by its code, or a new one, by its title. Both empty: it changes none. */
export type SopChoice = { code: string; newTitle: string };

/**
 * CA-10, CC-06: an action of a CAPA or a change that changes an SOP names it, chosen from the documents in use. Nobody writes a
 * code by hand, and once the plan is approved its request makes itself (DC-47). An action added after the approval is open at
 * once, so its request is made at once too: agreed by the approver who adds it, or, once decisions are signed in AEGIS
 * (P-11), still to be decided, because nobody signed for it.
 */
export function saveSopAction(db: Db, user: User, kind: Kind, recordId: number, actionId: number | null, input: ActionInput, reason: string, sop: SopChoice, today = cairoDay()): number {
  const code = sop.code.trim().toUpperCase();
  const doc = code ? getDocument(db, code) : null;
  if (code && (!doc || doc.cancelled || needsParent(doc.type) || !effectiveIssue(db, doc.id))) throw new AegisError("Choose the SOP in use that this action changes.");
  const title = !doc && sop.newTitle.trim() ? documentTitle(sop.newTitle) : null;
  return tx(db, () => {
    const id = saveAction(db, user, kind, recordId, actionId, input, reason);
    const was = linkOf(db, id);
    if ((was?.document_id ?? null) !== (doc?.id ?? null) || (was?.new_title ?? null) !== title) {
      db.prepare("INSERT INTO action_documents (action_id, document_id, new_title) VALUES (?, ?, ?) ON CONFLICT(action_id) DO UPDATE SET document_id = excluded.document_id, new_title = excluded.new_title").run(id, doc?.id ?? null, title);
      const a = actionsOfRecord(db, recordId).find((x) => x.id === id)!;
      tell(db, actorOf(user), recordId, `C${a.no} ${doc ? `changes ${doc.code}` : title ? "needs a new SOP" : "changes no SOP"}`, doc ? doc.title : title ?? "", { after: { action: `C${a.no}`, document: doc?.code ?? null, newSop: title } });
    }
    requestsFromActions(db, user, recordId, today, !signedHere(db));
    return id;
  });
}

/**
 * CA-10: the proof comes by itself. When the issue an action asked for is in use and nobody has still to sign that they read it,
 * AEGIS puts both on the action, with the day and how many signed, and reports it done. It judges nothing: a person who
 * neither owns the action nor wrote the SOP looks at it and verifies it. Safe to run any number of times.
 */
export function proveActions(db: Db, today = cairoDay()): number {
  const rows = db.prepare(
    `SELECT a.id, a.no, a.record_id, a.owner_id, i.id AS issue_id, i.document_id FROM qa_actions a JOIN sop_requests q ON q.action_id = a.id JOIN issues i ON i.id = q.issue_id JOIN action_documents l ON l.action_id = a.id
     WHERE a.status = 'open' AND i.status = 'effective' AND l.proof_at IS NULL ORDER BY a.id`,
  ).all() as { id: number; no: number; record_id: number; owner_id: number; issue_id: number; document_id: number }[];
  let count = 0;
  for (const a of rows) {
    const sop = sopOfAction(db, a.id, today)!;
    if (sop.left || !sop.signed) continue;
    const at = nowIso();
    const doc = getDocumentById(db, a.document_id)!;
    const says = `${sop.label} is in use since ${showDate(sop.effective_on)}. ${countOf(sop.signed, "person", "people")} signed that they read it, the last on ${showDate(sop.last_on)}. ${
      sop.joining ? `${countOf(sop.joining, "person in their first weeks has", "people in their first weeks have")} that time to sign. Nobody else has still to.` : "Nobody has still to sign."
    }`;
    tx(db, () => {
      const entry = tell(db, SYSTEM, a.record_id, `C${a.no} is ready to be looked at`, says, { after: { evidence: sop.label, inUseSince: sop.effective_on, signed: sop.signed, inTheirFirstWeeks: sop.joining } }, at);
      // Every file of evidence names a person: the owner, whose action it is. The journal entry it hangs on says that AEGIS put it there.
      db.prepare("INSERT INTO qa_documents (record_id, action_id, journal_id, title, document_id, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(a.record_id, a.id, entry, `${sop.label}, ${doc.title}: in use, and signed by ${countOf(sop.signed, "person", "people")}`.slice(0, 200), doc.id, a.owner_id, at);
      db.prepare("UPDATE action_documents SET proof_issue_id = ?, proof_signed = ?, proof_at = ? WHERE action_id = ?").run(a.issue_id, sop.signed, at, a.id);
      db.prepare("UPDATE qa_actions SET status = 'reported', report = ?, reported_on = ? WHERE id = ?").run(says, today, a.id);
    });
    count += 1;
  }
  return count;
}
