/**
 * Schema 17: everybody who ever had a hand in a quality record, so that none of them approves it (GEN-03, the audit of
 * 18 December 2026, C1). "A Quality Approver who does not own it" used to be checked against the owner of the moment
 * only: an owner could pass the record on and then approve it, an approver could name themselves investigation lead and
 * then decide the batches, and an auditor taken off the team could approve the report.
 *
 * A hand is written by the database itself whenever somebody becomes the owner, the investigation lead or an auditor of
 * the team, so no screen can forget it. Who wrote a CAPA's plan is written by the plan's own function. A hand is never
 * changed and never deleted.
 *
 * The four triggers on qa_records, dv_deviations and au_team are in HAND_RULES: a later step that rebuilds one of those
 * tables must put them back, as it puts back every other rule of the table.
 */
export const HAND_TABLES = ["qa_hands"] as const;

export const HAND_PARTS = { owner: "owned it", plan: "wrote its plan", lead: "led its investigation", auditor: "audited it" } as const;
export type HandPart = keyof typeof HAND_PARTS;

/** Whether this person had a hand in the record, in a trigger. */
export const handIn = (user: string, record: string) => `EXISTS (SELECT 1 FROM qa_hands h WHERE h.record_id = ${record} AND h.user_id = ${user})`;
const now = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
const hand = (record: string, user: string, part: HandPart, at: string) =>
  `INSERT OR IGNORE INTO qa_hands (record_id, user_id, part, at) VALUES (${record}, ${user}, '${part}', ${at});`;

const TABLE = `CREATE TABLE qa_hands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  part TEXT NOT NULL CHECK (part IN (${Object.keys(HAND_PARTS).map((p) => `'${p}'`).join(", ")})),
  at TEXT NOT NULL,
  UNIQUE (record_id, user_id, part)
);
CREATE INDEX qa_hands_by_user ON qa_hands(user_id, record_id);`;

export const HAND_RULES = `CREATE TRIGGER qa_hands_no_delete BEFORE DELETE ON qa_hands
BEGIN SELECT RAISE(ABORT, 'Who had a hand in a record is never forgotten.'); END;
CREATE TRIGGER qa_hands_no_change BEFORE UPDATE ON qa_hands
BEGIN SELECT RAISE(ABORT, 'Who had a hand in a record is never forgotten.'); END;
CREATE TRIGGER qa_records_hand_opened AFTER INSERT ON qa_records
BEGIN ${hand("NEW.id", "NEW.owner_id", "owner", "NEW.opened_at")} END;
CREATE TRIGGER qa_records_hand_owner AFTER UPDATE OF owner_id ON qa_records WHEN NEW.owner_id IS NOT OLD.owner_id
BEGIN ${hand("NEW.id", "NEW.owner_id", "owner", now)} END;
CREATE TRIGGER dv_deviations_hand_lead AFTER UPDATE OF lead_id ON dv_deviations WHEN NEW.lead_id IS NOT NULL AND NEW.lead_id IS NOT OLD.lead_id
BEGIN ${hand("NEW.record_id", "NEW.lead_id", "lead", now)} END;
CREATE TRIGGER dv_deviations_hand_lead_new AFTER INSERT ON dv_deviations WHEN NEW.lead_id IS NOT NULL
BEGIN ${hand("NEW.record_id", "NEW.lead_id", "lead", now)} END;
CREATE TRIGGER au_team_hand AFTER INSERT ON au_team WHEN (SELECT user_id FROM au_auditors WHERE id = NEW.auditor_id) IS NOT NULL
BEGIN ${hand("NEW.record_id", "(SELECT user_id FROM au_auditors WHERE id = NEW.auditor_id)", "auditor", "NEW.added_at")} END;
-- AC-08, CA-04: whoever wrote a CAPA's plan, or ever owned it, never approves the plan.
CREATE TRIGGER ca_plans_approval_no_hand BEFORE UPDATE OF approved_on ON ca_plans
WHEN NEW.approved_on IS NOT NULL AND OLD.approved_on IS NULL AND ${handIn("NEW.approved_by", "NEW.record_id")}
BEGIN SELECT RAISE(ABORT, 'A CAPA plan is approved by a Quality Approver who does not own it, and who never owned the CAPA or wrote its plan.'); END;
-- AC-08, AU-07: an auditor taken off the team, or a past owner, never approves the report.
CREATE TRIGGER au_events_approval_no_hand BEFORE INSERT ON au_events
WHEN NEW.kind = 'approved' AND ${handIn("NEW.by_id", "NEW.record_id")}
BEGIN SELECT RAISE(ABORT, 'A report is approved by a Quality Approver who did not audit it, and who never owned the audit or was in its team.'); END;`;

/** The hands a store already holds when it comes to schema 17: every owner, lead and auditor of today. */
const FILLED = `INSERT OR IGNORE INTO qa_hands (record_id, user_id, part, at) SELECT id, owner_id, 'owner', opened_at FROM qa_records;
INSERT OR IGNORE INTO qa_hands (record_id, user_id, part, at) SELECT d.record_id, d.lead_id, 'lead', q.opened_at FROM dv_deviations d JOIN qa_records q ON q.id = d.record_id WHERE d.lead_id IS NOT NULL;
INSERT OR IGNORE INTO qa_hands (record_id, user_id, part, at) SELECT t.record_id, a.user_id, 'auditor', t.added_at FROM au_team t JOIN au_auditors a ON a.id = t.auditor_id WHERE a.user_id IS NOT NULL;`;

export const HANDS = `${TABLE}
${HAND_RULES}`;
export const HANDS_17 = `${TABLE}
${FILLED}
${HAND_RULES}`;

/**
 * The CREATE TRIGGER statements of a set of rules, each preceded by DROP TRIGGER IF EXISTS: how a later step replaces a
 * trigger with one at least as strict, without touching a record.
 */
export function replaceTriggers(rules: string, names: string[]): string {
  const found = new Map<string, string>();
  for (const m of rules.matchAll(/CREATE TRIGGER (\w+)[\s\S]*?END;/g)) found.set(m[1], m[0]);
  return names.map((name) => {
    const sql = found.get(name);
    if (!sql) throw new Error(`No trigger called ${name} in these rules.`);
    return `DROP TRIGGER IF EXISTS ${name};\n${sql}`;
  }).join("\n");
}
