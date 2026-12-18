/**
 * Schema 11: recalls (RC-01 to RC-10), as QAS010 and the Authority's guideline on recall and rapid alert describe them.
 * A recall is a quality record like a CAPA or a change: its number, journal and documents are in the qa_ tables. What
 * only a recall has is here: what is recalled (rc_recalls, rc_batches), who works on it (rc_team), each decision on its
 * class (rc_decisions), who received the product (rc_customers), the packs counted at each of them (rc_counts), and each
 * step with the time it was really taken (rc_events). rc_contacts is the list of who to call at any hour.
 *
 * Decisions, counts and steps are only ever added. A step written by mistake is struck out, with a reason, and stays in
 * sight. The rules that protect the record are triggers, as everywhere in AEGIS.
 */
export const RECALL_TABLES = ["rc_recalls", "rc_batches", "rc_team", "rc_decisions", "rc_customers", "rc_counts", "rc_events", "rc_contacts"] as const;

const approver = (column: string) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role = 'quality_approver')`;
const ended = (record: string) => `(SELECT state FROM qa_records WHERE id = ${record}) IN ('closed', 'cancelled', 'rejected', 'withdrawn', 'no_recall')`;
const step = (record: string, kind: string) => `EXISTS (SELECT 1 FROM rc_events e WHERE e.record_id = ${record} AND e.kind = '${kind}' AND e.struck_at IS NULL)`;
/** Of every batch at every customer, only the last count says how it stands. */
const LAST_COUNT = "c.id = (SELECT MAX(x.id) FROM rc_counts x WHERE x.customer_id = c.customer_id AND x.batch_id = c.batch_id)";
const untold = (record: string, kind: string) =>
  `(NOT EXISTS (SELECT 1 FROM rc_customers u WHERE u.record_id = ${record}) OR EXISTS (SELECT 1 FROM rc_customers u WHERE u.record_id = ${record} AND NOT EXISTS (SELECT 1 FROM rc_events e WHERE e.customer_id = u.id AND e.kind = '${kind}' AND e.struck_at IS NULL)))`;

const TABLES = `CREATE TABLE rc_recalls (
  record_id INTEGER PRIMARY KEY REFERENCES qa_records(id),
  type TEXT NOT NULL CHECK (type IN ('voluntary', 'statutory', 'falsified', 'mock')),
  source TEXT NOT NULL CHECK (source IN ('complaint', 'deviation', 'stability', 'safety', 'manufacturer', 'abroad', 'authority', 'exercise', 'other')),
  source_ref TEXT NOT NULL DEFAULT '',
  found_on TEXT NOT NULL,
  product TEXT NOT NULL CHECK (length(trim(product)) >= 2),
  strength TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT '',
  pack TEXT NOT NULL DEFAULT '',
  maker TEXT NOT NULL DEFAULT '',
  letter_ref TEXT NOT NULL DEFAULT '',
  letter_at TEXT,
  started_at TEXT,
  hazard TEXT NOT NULL DEFAULT '{}',
  CHECK (type NOT IN ('statutory', 'falsified') OR (letter_at IS NOT NULL AND length(trim(letter_ref)) >= 2)),
  CHECK (type <> 'mock' OR started_at IS NOT NULL)
);
CREATE TABLE rc_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  batch TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(batch)) >= 1),
  expiry TEXT NOT NULL DEFAULT '',
  made_on TEXT NOT NULL DEFAULT '',
  made INTEGER CHECK (made >= 0),
  released INTEGER CHECK (released >= 0),
  UNIQUE (record_id, batch)
);
CREATE TABLE rc_team (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  part TEXT NOT NULL CHECK (part IN ('quality', 'maker', 'regulatory', 'store', 'sales', 'pv')),
  user_id INTEGER NOT NULL REFERENCES users(id),
  added_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE UNIQUE INDEX rc_team_once ON rc_team(record_id, part, user_id) WHERE removed_at IS NULL;
CREATE INDEX rc_team_by_user ON rc_team(user_id);
CREATE TABLE rc_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  recall INTEGER NOT NULL CHECK (recall IN (0, 1)),
  class TEXT CHECK (class IN ('I', 'II', 'III')),
  level TEXT CHECK (level IN ('distributors', 'retail', 'consumers')),
  tell_hours INTEGER CHECK (tell_hours BETWEEN 1 AND 240),
  done_days INTEGER CHECK (done_days BETWEEN 1 AND 180),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  ceo TEXT NOT NULL DEFAULT '',
  by_authority INTEGER NOT NULL DEFAULT 0 CHECK (by_authority IN (0, 1)),
  ref TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  UNIQUE (record_id, no),
  CHECK (recall = 0 OR (class IS NOT NULL AND level IS NOT NULL))
);
CREATE TABLE rc_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) >= 2),
  kind TEXT NOT NULL CHECK (kind IN ('store', 'distributor', 'pharmacy', 'hospital', 'field', 'maker', 'sato')),
  person TEXT NOT NULL CHECK (length(trim(person)) >= 2),
  phone TEXT NOT NULL CHECK (length(trim(phone)) >= 4),
  email TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  checked_on TEXT,
  checked_by INTEGER REFERENCES users(id),
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
  added_at TEXT NOT NULL
);
CREATE TABLE rc_customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) >= 2),
  kind TEXT NOT NULL CHECK (kind IN ('store', 'distributor', 'pharmacy', 'hospital', 'field')),
  contact_id INTEGER REFERENCES rc_contacts(id),
  added_by INTEGER NOT NULL REFERENCES users(id),
  added_at TEXT NOT NULL,
  UNIQUE (record_id, name)
);
CREATE TABLE rc_counts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  customer_id INTEGER NOT NULL REFERENCES rc_customers(id),
  batch_id INTEGER NOT NULL REFERENCES rc_batches(id),
  sent INTEGER NOT NULL CHECK (sent >= 1),
  sent_on TEXT NOT NULL DEFAULT '',
  recovered INTEGER NOT NULL CHECK (recovered >= 0),
  held INTEGER NOT NULL CHECK (held >= 0),
  used INTEGER NOT NULL CHECK (used >= 0),
  note TEXT NOT NULL DEFAULT '',
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  CHECK (recovered + held + used <= sent)
);
CREATE INDEX rc_counts_by_line ON rc_counts(customer_id, batch_id);
CREATE INDEX rc_counts_by_record ON rc_counts(record_id);
CREATE TABLE rc_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  customer_id INTEGER REFERENCES rc_customers(id),
  kind TEXT NOT NULL,
  at TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  until_on TEXT,
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  journal_id INTEGER NOT NULL REFERENCES qa_journal(id),
  struck_at TEXT,
  struck_by INTEGER REFERENCES users(id),
  struck_reason TEXT
);
CREATE INDEX rc_events_by_record ON rc_events(record_id, kind);
CREATE INDEX rc_events_by_customer ON rc_events(customer_id, kind);`;

/** Every rule of a recall, apart from its tables: a step that rebuilds the table of quality records takes these off and puts them back. */
export const RECALL_RULES = `${RECALL_TABLES.map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, 'A recall and its records are never deleted.'); END;`).join("\n")}
${["rc_batches", "rc_team", "rc_decisions", "rc_customers", "rc_counts", "rc_events"].map((t) => `CREATE TRIGGER ${t}_ended_no_more BEFORE INSERT ON ${t} WHEN ${ended("NEW.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
${["rc_recalls", "rc_batches", "rc_team", "rc_events"].map((t) => `CREATE TRIGGER ${t}_ended_locked BEFORE UPDATE ON ${t} WHEN ${ended("OLD.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
-- RC-04 (and the team of a complaint, a release, a non-conformance report and a deviation): a member only leaves the team,
-- once, and stays in sight; who it was, their part and when they joined never change.
CREATE TRIGGER rc_team_locked BEFORE UPDATE ON rc_team
WHEN OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL OR NEW.id IS NOT OLD.id OR NEW.record_id IS NOT OLD.record_id OR NEW.part IS NOT OLD.part
  OR NEW.user_id IS NOT OLD.user_id OR NEW.added_at IS NOT OLD.added_at
BEGIN SELECT RAISE(ABORT, 'A member of the team only leaves it, and stays in sight.'); END;
${[["rc_decisions", "A decision is never changed. A later one is added."], ["rc_counts", "A count is never changed. A later one is added."], ["rc_customers", "A customer of a recall is never changed."]]
  .map(([t, text]) => `CREATE TRIGGER ${t}_no_change BEFORE UPDATE ON ${t}
BEGIN SELECT RAISE(ABORT, '${text}'); END;`).join("\n")}
-- RC-02: what the decision stood on is locked with it; the kind of recall and the Authority's letter never change.
CREATE TRIGGER rc_recalls_locked BEFORE UPDATE ON rc_recalls
WHEN NEW.record_id IS NOT OLD.record_id OR NEW.type IS NOT OLD.type OR NEW.letter_ref IS NOT OLD.letter_ref OR NEW.letter_at IS NOT OLD.letter_at OR NEW.started_at IS NOT OLD.started_at
  OR EXISTS (SELECT 1 FROM rc_decisions d WHERE d.record_id = OLD.record_id)
BEGIN SELECT RAISE(ABORT, 'What a recall was decided on is never rewritten.'); END;
-- RC-02: decided by a Quality Approver who does not coordinate it. A class the Authority sets names its letter.
CREATE TRIGGER rc_decisions_by_quality BEFORE INSERT ON rc_decisions
WHEN (NEW.by_authority = 0 AND (NEW.by_id = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR NOT ${approver("NEW.by_id")} OR length(trim(NEW.ceo)) < 3 OR (SELECT state FROM qa_records WHERE id = NEW.record_id) <> 'hazard'))
  OR (NEW.by_authority = 1 AND (length(trim(NEW.ref)) < 2 OR NEW.recall = 0))
  OR (SELECT type FROM rc_recalls WHERE record_id = NEW.record_id) IN ('falsified', 'mock')
BEGIN SELECT RAISE(ABORT, 'A recall is decided by a Quality Approver who does not coordinate it, with the Chief Executive Officer.'); END;
CREATE TRIGGER rc_decisions_path BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'recall' AND OLD.state = 'hazard' AND NEW.state NOT IN ('hazard', 'cancelled') AND (SELECT d.recall FROM rc_decisions d WHERE d.record_id = NEW.id ORDER BY d.no DESC LIMIT 1) IS NOT (CASE NEW.state WHEN 'no_recall' THEN 0 ELSE 1 END)
BEGIN SELECT RAISE(ABORT, 'A recall goes on only as it was decided.'); END;
-- RC-05: the quantities are locked once they are reconciled, and a mock recall takes nothing back.
${["INSERT", "UPDATE"].map((on) => `CREATE TRIGGER rc_batches_reconciled_${on.toLowerCase()} BEFORE ${on} ON rc_batches WHEN ${step("NEW.record_id", "reconciled")}
BEGIN SELECT RAISE(ABORT, 'The quantities are reconciled, so they are locked.'); END;`).join("\n")}
CREATE TRIGGER rc_counts_fit BEFORE INSERT ON rc_counts
WHEN ${step("NEW.record_id", "reconciled")} OR NEW.record_id IS NOT (SELECT record_id FROM rc_customers WHERE id = NEW.customer_id) OR NEW.record_id IS NOT (SELECT record_id FROM rc_batches WHERE id = NEW.batch_id)
  OR (NEW.recovered > 0 AND (SELECT type FROM rc_recalls WHERE record_id = NEW.record_id) = 'mock')
BEGIN SELECT RAISE(ABORT, 'That count does not fit this recall, or its quantities are locked.'); END;
CREATE TRIGGER rc_customers_reconciled BEFORE INSERT ON rc_customers WHEN ${step("NEW.record_id", "reconciled")}
BEGIN SELECT RAISE(ABORT, 'The quantities are reconciled, so they are locked.'); END;
CREATE TRIGGER rc_events_reconciled_by BEFORE INSERT ON rc_events
WHEN NEW.kind = 'reconciled' AND (NEW.by_id = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR NOT ${approver("NEW.by_id")})
BEGIN SELECT RAISE(ABORT, 'The reconciliation is approved by a Quality Approver who does not coordinate the recall.'); END;
-- RC-03: a step keeps the time it was taken. It is only struck out, once, with a reason.
CREATE TRIGGER rc_events_locked BEFORE UPDATE ON rc_events
WHEN OLD.struck_at IS NOT NULL OR NEW.struck_at IS NULL OR NEW.struck_by IS NULL OR length(trim(COALESCE(NEW.struck_reason, ''))) < 5 OR NEW.record_id IS NOT OLD.record_id OR NEW.customer_id IS NOT OLD.customer_id
  OR NEW.kind IS NOT OLD.kind OR NEW.at IS NOT OLD.at OR NEW.ref IS NOT OLD.ref OR NEW.detail IS NOT OLD.detail OR NEW.until_on IS NOT OLD.until_on OR NEW.by_id IS NOT OLD.by_id OR NEW.recorded_at IS NOT OLD.recorded_at OR NEW.journal_id IS NOT OLD.journal_id
BEGIN SELECT RAISE(ABORT, 'A step is never changed. It is struck out with a reason, and written again.'); END;
-- RC-06, RC-07: nothing is destroyed before the reconciliation, or while an appeal waits for its answer.
CREATE TRIGGER rc_events_destroyed BEFORE INSERT ON rc_events
WHEN NEW.kind = 'destroyed' AND (NOT ${step("NEW.record_id", "disposal_answer")} OR (${step("NEW.record_id", "appeal")} AND NOT ${step("NEW.record_id", "appeal_answer")}) OR (${step("NEW.record_id", "grievance")} AND NOT ${step("NEW.record_id", "grievance_answer")})
  OR ((SELECT type FROM rc_recalls WHERE record_id = NEW.record_id) <> 'falsified' AND NOT ${step("NEW.record_id", "reconciled")}))
BEGIN SELECT RAISE(ABORT, 'Recalled stock is destroyed after its reconciliation and the Authority''s answer, and never during an appeal.'); END;
-- RC-07: what must be true before a recall closes, whatever the screen says.
CREATE TRIGGER qa_records_recall_done BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'recall' AND NEW.state = 'closed' AND (
  ((SELECT type FROM rc_recalls WHERE record_id = NEW.id) = 'mock' AND NOT ${step("NEW.id", "mock_done")})
  OR ((SELECT type FROM rc_recalls WHERE record_id = NEW.id) <> 'mock' AND (${untold("NEW.id", "told")} OR NOT ${step("NEW.id", "investigation")}))
  OR ((SELECT type FROM rc_recalls WHERE record_id = NEW.id) IN ('voluntary', 'statutory') AND (
    NOT ${step("NEW.id", "reconciled")} OR NOT ${step("NEW.id", "final")}
    OR (${step("NEW.id", "appeal")} AND NOT ${step("NEW.id", "appeal_answer")}) OR (${step("NEW.id", "grievance")} AND NOT ${step("NEW.id", "grievance_answer")})
    OR NOT EXISTS (SELECT 1 FROM ca_capas a JOIN qa_records q ON q.id = a.record_id WHERE a.source = 'recall' AND q.state <> 'cancelled' AND instr(upper(a.source_ref), upper(NEW.number)) > 0)
    OR ((SELECT COALESCE(SUM(c.recovered + c.held), 0) FROM rc_counts c WHERE c.record_id = NEW.id AND ${LAST_COUNT}) > 0
      AND NOT EXISTS (SELECT 1 FROM rc_events e JOIN qa_documents d ON d.journal_id = e.journal_id WHERE e.record_id = NEW.id AND e.kind = 'destroyed' AND e.struck_at IS NULL)))))
BEGIN SELECT RAISE(ABORT, 'A recall closes only when every customer was told, every pack is accounted for and the stock is destroyed.'); END;
CREATE TRIGGER qa_records_no_recall_by_quality BEFORE UPDATE OF state ON qa_records
WHEN NEW.state = 'no_recall' AND (NEW.closed_by = NEW.owner_id OR NOT ${approver("NEW.closed_by")})
BEGIN SELECT RAISE(ABORT, 'It is decided by a Quality Approver who does not coordinate it.'); END;`;

export const RECALLS = `${TABLES}
${RECALL_RULES}`;
