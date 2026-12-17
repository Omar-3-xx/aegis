/**
 * Schema 12: complaints (CP-01 to CP-09), as QAS009 describes them. A complaint is a quality record like a CAPA, a change
 * or a recall: its number, journal and documents are in the qa_ tables, and the people who work on it are in rc_team. What
 * only a complaint has is here: who complained and about what (cp_complaints), each decision on its class (cp_classes), on
 * its outcome (cp_decisions), and each step with the time it was really taken (cp_events).
 *
 * Classes, decisions and steps are only ever added. A step written by mistake is struck out, with a reason, and stays in
 * sight. The rules that protect the record are triggers, as everywhere in AEGIS.
 */
export const COMPLAINT_TABLES = ["cp_complaints", "cp_classes", "cp_decisions", "cp_events"] as const;

const approver = (column: string) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role = 'quality_approver')`;
const ended = (record: string) => `(SELECT state FROM qa_records WHERE id = ${record}) IN ('closed', 'withdrawn')`;
const step = (record: string, kind: string) => `EXISTS (SELECT 1 FROM cp_events e WHERE e.record_id = ${record} AND e.kind = '${kind}' AND e.struck_at IS NULL)`;
const lastClass = (record: string, column: string) => `(SELECT c.${column} FROM cp_classes c WHERE c.record_id = ${record} ORDER BY c.no DESC LIMIT 1)`;
const lastDecision = (record: string, column: string) => `(SELECT d.${column} FROM cp_decisions d WHERE d.record_id = ${record} ORDER BY d.no DESC LIMIT 1)`;
/** The same columns before and after, whatever else moved. */
const moved = (...columns: string[]) => columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ");

const TABLES = `CREATE TABLE cp_complaints (
  record_id INTEGER PRIMARY KEY REFERENCES qa_records(id),
  received_at TEXT NOT NULL,
  receiver_id INTEGER NOT NULL REFERENCES users(id),
  passed_at TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('person', 'phone', 'message', 'email', 'letter', 'report')),
  from_kind TEXT NOT NULL CHECK (from_kind IN ('patient', 'doctor', 'pharmacy', 'hospital', 'distributor', 'representative', 'manufacturer', 'authority', 'pv', 'other')),
  from_name TEXT NOT NULL DEFAULT '',
  from_contact TEXT NOT NULL DEFAULT '',
  product TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(product)) >= 2),
  strength TEXT NOT NULL DEFAULT '',
  batch TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  expiry TEXT NOT NULL DEFAULT '',
  maker TEXT NOT NULL DEFAULT '',
  found TEXT NOT NULL DEFAULT '',
  safety TEXT NOT NULL CHECK (safety IN ('none', 'harm', 'no_effect', 'error', 'misuse')),
  safety_detail TEXT NOT NULL DEFAULT '',
  sample TEXT NOT NULL CHECK (sample IN ('none', 'coming', 'here')),
  urgent INTEGER NOT NULL DEFAULT 0 CHECK (urgent IN (0, 1)),
  logged_at TEXT,
  logged_by INTEGER REFERENCES users(id),
  findings TEXT NOT NULL DEFAULT '{}',
  CHECK (safety = 'none' OR length(trim(safety_detail)) >= 5),
  CHECK (passed_at >= received_at),
  CHECK ((logged_at IS NULL) = (logged_by IS NULL))
);
CREATE INDEX cp_complaints_by_product ON cp_complaints(product, received_at);
CREATE INDEX cp_complaints_by_receiver ON cp_complaints(receiver_id);
CREATE TABLE cp_classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('quality', 'distribution', 'falsified')),
  defect TEXT NOT NULL,
  class TEXT NOT NULL CHECK (class IN ('critical', 'moderate', 'low')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  hold INTEGER NOT NULL CHECK (hold IN (0, 1)),
  authority INTEGER NOT NULL CHECK (authority IN (0, 1)),
  authority_why TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  UNIQUE (record_id, no),
  CHECK (kind <> 'falsified' OR class = 'critical'),
  CHECK (authority = 1 OR (class <> 'critical' AND length(trim(authority_why)) >= 5))
);
CREATE TABLE cp_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  justified INTEGER NOT NULL CHECK (justified IN (0, 1)),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  stock TEXT NOT NULL CHECK (stock IN ('none', 'release', 'keep', 'return', 'destroy')),
  recall TEXT NOT NULL CHECK (recall IN ('not_needed', 'considered', 'recall')),
  ceo TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  UNIQUE (record_id, no),
  CHECK (recall = 'not_needed' OR length(trim(ceo)) >= 3),
  CHECK (recall <> 'recall' OR (justified = 1 AND stock <> 'release'))
);
CREATE TABLE cp_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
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
CREATE INDEX cp_events_by_record ON cp_events(record_id, kind);`;

const FACTS = ["channel", "from_kind", "from_name", "from_contact", "product", "strength", "batch", "expiry", "maker", "found", "safety", "safety_detail", "sample", "urgent"];

export const COMPLAINT_RULES = `${COMPLAINT_TABLES.map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, 'A complaint and its records are never deleted.'); END;`).join("\n")}
${["cp_classes", "cp_decisions", "cp_events"].map((t) => `CREATE TRIGGER ${t}_ended_no_more BEFORE INSERT ON ${t} WHEN ${ended("NEW.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
${["cp_complaints", "cp_events"].map((t) => `CREATE TRIGGER ${t}_ended_locked BEFORE UPDATE ON ${t} WHEN ${ended("OLD.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
${[["cp_classes", "A class is never changed. A later one is added."], ["cp_decisions", "A decision is never changed. A later one is added."]].map(([t, text]) => `CREATE TRIGGER ${t}_no_change BEFORE UPDATE ON ${t}
BEGIN SELECT RAISE(ABORT, '${text}'); END;`).join("\n")}
-- CP-01: when it was received, who received it and when it was logged never change once written; what it was decided on is locked with the decision.
CREATE TRIGGER cp_complaints_locked BEFORE UPDATE ON cp_complaints
WHEN ${moved("record_id", "received_at", "receiver_id", "passed_at")} OR (OLD.logged_at IS NOT NULL AND (${moved("logged_at", "logged_by")}))
  OR (EXISTS (SELECT 1 FROM cp_decisions d WHERE d.record_id = OLD.record_id) AND (${moved(...FACTS)}))
BEGIN SELECT RAISE(ABORT, 'What a complaint was received with and decided on is never rewritten.'); END;
-- CP-05: the investigation is locked once its report is finished.
CREATE TRIGGER cp_complaints_reported BEFORE UPDATE OF findings ON cp_complaints
WHEN NEW.findings IS NOT OLD.findings AND ${step("OLD.record_id", "report")}
BEGIN SELECT RAISE(ABORT, 'The investigation is reported, so it is locked.'); END;
-- CP-03: classified by a Quality Approver who does not own it, once it is in the log and until it is decided.
CREATE TRIGGER cp_classes_by_quality BEFORE INSERT ON cp_classes
WHEN NEW.by_id = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR NOT ${approver("NEW.by_id")} OR (SELECT logged_at FROM cp_complaints WHERE record_id = NEW.record_id) IS NULL
  OR EXISTS (SELECT 1 FROM cp_decisions d WHERE d.record_id = NEW.record_id)
BEGIN SELECT RAISE(ABORT, 'A complaint is classified by a Quality Approver who does not own it, before it is decided.'); END;
-- CP-06: decided by a Quality Approver who does not own it, on a finished report, and never again once the complainant was answered.
CREATE TRIGGER cp_decisions_by_quality BEFORE INSERT ON cp_decisions
WHEN NEW.by_id = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR NOT ${approver("NEW.by_id")} OR NOT ${step("NEW.record_id", "report")} OR ${step("NEW.record_id", "replied")}
BEGIN SELECT RAISE(ABORT, 'A complaint is decided by a Quality Approver who does not own it, on the finished investigation.'); END;
-- CP-06: a falsified product never returns to the market, and a critical defect that is confirmed has its recall considered.
CREATE TRIGGER cp_decisions_safe BEFORE INSERT ON cp_decisions
WHEN NEW.justified = 1 AND ((${lastClass("NEW.record_id", "kind")} = 'falsified' AND NEW.stock = 'release') OR (${lastClass("NEW.record_id", "class")} = 'critical' AND NEW.recall = 'not_needed'))
BEGIN SELECT RAISE(ABORT, 'A falsified product is never released, and a critical defect has its recall considered.'); END;
-- CP-04: a step keeps the time it was taken. It is only struck out, once, with a reason.
CREATE TRIGGER cp_events_locked BEFORE UPDATE ON cp_events
WHEN OLD.struck_at IS NOT NULL OR NEW.struck_at IS NULL OR NEW.struck_by IS NULL OR length(trim(COALESCE(NEW.struck_reason, ''))) < 5 OR ${moved("record_id", "kind", "at", "ref", "detail", "until_on", "by_id", "recorded_at", "journal_id")}
BEGIN SELECT RAISE(ABORT, 'A step is never changed. It is struck out with a reason, and written again.'); END;
CREATE TRIGGER cp_events_report_stands BEFORE UPDATE OF struck_at ON cp_events
WHEN OLD.kind = 'report' AND EXISTS (SELECT 1 FROM cp_decisions d WHERE d.record_id = OLD.record_id)
BEGIN SELECT RAISE(ABORT, 'The decision stands on that report.'); END;
-- CP-07: nobody is answered before the decision, and a sample is kept until the answer.
CREATE TRIGGER cp_events_order BEFORE INSERT ON cp_events
WHEN (NEW.kind = 'replied' AND NOT EXISTS (SELECT 1 FROM cp_decisions d WHERE d.record_id = NEW.record_id)) OR (NEW.kind = 'sample_ended' AND NOT ${step("NEW.record_id", "replied")})
BEGIN SELECT RAISE(ABORT, 'The complainant is answered after the decision, and the sample is kept until the answer.'); END;
-- CP-07: what must be true before a complaint closes, whatever the screen says.
CREATE TRIGGER qa_records_complaint_done BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'complaint' AND NEW.state = 'closed' AND (
  ${lastDecision("NEW.id", "justified")} IS NULL OR NOT ${step("NEW.id", "report")} OR NOT ${step("NEW.id", "replied")}
  OR ((SELECT safety FROM cp_complaints WHERE record_id = NEW.id) <> 'none' AND NOT ${step("NEW.id", "pv_told")})
  OR (${lastClass("NEW.id", "authority")} = 1 AND NOT ${step("NEW.id", "authority")})
  OR (${lastClass("NEW.id", "kind")} <> 'distribution' AND NOT ${step("NEW.id", "maker_told")})
  OR (${lastClass("NEW.id", "class")} = 'critical' AND NOT ${step("NEW.id", "ceo_told")})
  OR (${lastDecision("NEW.id", "justified")} = 1 AND NOT ${step("NEW.id", "covered")}
    AND NOT EXISTS (SELECT 1 FROM ca_capas a JOIN qa_records q ON q.id = a.record_id WHERE a.source = 'complaint' AND q.state <> 'cancelled' AND instr(upper(a.source_ref), upper(NEW.number)) > 0))
  OR (${lastDecision("NEW.id", "recall")} = 'recall'
    AND NOT EXISTS (SELECT 1 FROM rc_recalls a JOIN qa_records q ON q.id = a.record_id WHERE a.source = 'complaint' AND q.state <> 'cancelled' AND instr(upper(a.source_ref), upper(NEW.number)) > 0)))
BEGIN SELECT RAISE(ABORT, 'A complaint closes only when it is investigated, decided and answered, everyone who must know was told, and its CAPA is open.'); END;
-- CP-01: a complaint is withdrawn by Quality, with its reason, never once it is critical or somebody outside was told.
CREATE TRIGGER qa_records_complaint_withdrawn BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'complaint' AND NEW.state = 'withdrawn' AND (NEW.closed_by = NEW.owner_id OR NOT ${approver("NEW.closed_by")} OR ${lastClass("NEW.id", "class")} = 'critical' OR ${step("NEW.id", "authority")} OR ${step("NEW.id", "maker_told")}
  OR ((SELECT safety FROM cp_complaints WHERE record_id = NEW.id) <> 'none' AND NOT ${step("NEW.id", "pv_told")}))
BEGIN SELECT RAISE(ABORT, 'That complaint goes on to its end. It cannot be withdrawn.'); END;`;

export const COMPLAINTS = `${TABLES}
${COMPLAINT_RULES}`;
