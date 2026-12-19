/**
 * Schema 16: deviations (DV-01 to DV-12), as QAS006 describes them. A deviation is a quality record like a CAPA or a
 * complaint: its number, journal and documents are in the qa_ tables, and the people who work on it are in rc_team.
 *
 * What only a deviation has is here: Part A of its report (dv_deviations), each class a Quality Approver gave it
 * (dv_classes), the batches it touches and their hold (dv_batches), the decision on each batch (dv_decisions), each
 * extension of its due date (dv_extensions) and each step with the time it was really taken (dv_events).
 *
 * Classes, decisions, extensions and steps are only ever added. A step written by mistake is struck out, with a reason,
 * and stays in sight. The rules that protect the record are triggers, as everywhere in AEGIS. One of them reaches into
 * batch release: a batch an open deviation touches is never released until the QA Manager decides to release it.
 */
import { HAND_RULES, handIn } from "./hands-schema.ts";

export const DEVIATION_TABLES = ["dv_deviations", "dv_classes", "dv_batches", "dv_decisions", "dv_extensions", "dv_events"] as const;

const approver = (column: string) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role = 'quality_approver')`;
const ended = (record: string) => `(SELECT state FROM qa_records WHERE id = ${record}) IN ('closed', 'rejected', 'withdrawn')`;
const step = (record: string, kind: string) => `EXISTS (SELECT 1 FROM dv_events e WHERE e.record_id = ${record} AND e.kind = '${kind}' AND e.struck_at IS NULL)`;
const lastClass = (record: string, column: string) => `(SELECT c.${column} FROM dv_classes c WHERE c.record_id = ${record} ORDER BY c.no DESC LIMIT 1)`;
const lastDecision = (batch: string) => `(SELECT d.decision FROM dv_decisions d WHERE d.batch_id = ${batch} ORDER BY d.no DESC LIMIT 1)`;
const of = (record: string, column: string) => `(SELECT ${column} FROM dv_deviations WHERE record_id = ${record})`;
const said = (record: string, key: string) => `length(trim(COALESCE(json_extract(${of(record, "investigation")}, '$.${key}'), '')))`;
const ownerOf = (record: string) => `(SELECT owner_id FROM qa_records WHERE id = ${record})`;
/** Whether the last class is minor, which is the only class "No CAPA needed" stands for. */
const minorNow = (record: string) => `${lastClass(record, "class")} = 'minor'`;
/**
 * A deviation that still stands in the way of a batch: it is not withdrawn or refused, and its last decision on that
 * batch is not to release it. A closed deviation counts too: a batch it decided to destroy or return is never released.
 */
export const deviationStops = (product: string, batch: string) => `EXISTS (SELECT 1 FROM dv_batches b JOIN qa_records q ON q.id = b.record_id
  WHERE q.state NOT IN ('rejected', 'withdrawn') AND b.product = ${product} AND b.batch = ${batch} AND ${lastDecision("b.id")} IS NOT 'release')`;
/** The same columns before and after, whatever else moved. */
const moved = (...columns: string[]) => columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ");
/**
 * The day it is due: 15 calendar days from the report for a minor deviation, 30 for a major or critical one, or the last
 * day the QA Manager extended it to, whichever is later (QAS006, step 8). Since schema 19 the 15 days hold only while
 * every class it ever had was minor: a class lowered from major to minor never brings the due date forward (DV-08).
 */
export const dueOf = (record: string) => `MAX(date((SELECT opened_on FROM qa_records WHERE id = ${record}), CASE WHEN EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = ${record} AND c.class <> 'minor') THEN '+30 days' ELSE '+15 days' END),
  COALESCE((SELECT x.to_due FROM dv_extensions x WHERE x.record_id = ${record} ORDER BY x.no DESC LIMIT 1), ''))`;

/** The causes a root cause is trended by (QAS006, step 6). */
export const CAUSE_KEYS = ["people", "procedure", "product", "equipment", "environment", "supplier"] as const;

/**
 * Part A of a deviation. The day it happened is a day on the Cairo calendar and the moment it was found is in universal
 * time (UTC), so the store reads that moment at Cairo's widest lead over UTC, three hours in summer time, before it
 * compares the two: a deviation found just after midnight in Cairo is never refused for a day that is still yesterday in
 * UTC (schema 20). The exact Cairo day is checked by the domain (src/lib/deviation-work.ts), which knows the time zone.
 */
const deviationsTable = (name: string) => `CREATE TABLE ${name} (
  record_id INTEGER PRIMARY KEY REFERENCES qa_records(id),
  planned INTEGER NOT NULL CHECK (planned IN (0, 1)),
  origin TEXT NOT NULL CHECK (origin IN ('internal', 'external', 'pv')),
  type TEXT NOT NULL CHECK (type IN ('procedure', 'excursion', 'stock', 'data', 'system', 'other')),
  found_at TEXT NOT NULL,
  happened_on TEXT NOT NULL,
  finder TEXT NOT NULL CHECK (length(trim(finder)) >= 2),
  against TEXT NOT NULL CHECK (length(trim(against)) >= 2),
  immediate TEXT NOT NULL CHECK (length(trim(immediate)) >= 2),
  registered INTEGER NOT NULL CHECK (registered IN (0, 1)),
  maker TEXT NOT NULL DEFAULT '',
  ext_ref TEXT NOT NULL DEFAULT '',
  lasted TEXT NOT NULL DEFAULT '',
  highest REAL,
  lowest REAL,
  condition TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  starts_at TEXT,
  lasts TEXT NOT NULL DEFAULT '',
  controls TEXT NOT NULL DEFAULT '',
  lead_id INTEGER REFERENCES users(id),
  investigation TEXT NOT NULL DEFAULT '{}',
  CHECK (happened_on <= date(found_at, '+3 hours') OR planned = 1),
  CHECK (origin <> 'external' OR (length(trim(maker)) >= 2 AND length(trim(ext_ref)) >= 1)),
  CHECK (origin <> 'pv' OR length(trim(ext_ref)) >= 1),
  CHECK (type <> 'excursion' OR (length(trim(lasted)) >= 1 AND highest IS NOT NULL AND lowest IS NOT NULL AND highest >= lowest AND length(trim(condition)) >= 2)),
  CHECK ((planned = 1) = (starts_at IS NOT NULL)),
  CHECK (planned = 0 OR (length(trim(reason)) >= 5 AND length(trim(lasts)) >= 1 AND length(trim(controls)) >= 5 AND registered = 0 AND origin = 'internal'))
);`;
const BY_LEAD = `CREATE INDEX dv_deviations_by_lead ON dv_deviations(lead_id);`;

const TABLES = `${deviationsTable("dv_deviations")}
${BY_LEAD}
CREATE TABLE dv_classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  class TEXT NOT NULL CHECK (class IN ('critical', 'major', 'minor')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  impact TEXT NOT NULL CHECK (length(trim(impact)) >= 5),
  others TEXT NOT NULL CHECK (length(trim(others)) >= 2),
  falsified INTEGER NOT NULL DEFAULT 0 CHECK (falsified IN (0, 1)),
  safety INTEGER NOT NULL DEFAULT 0 CHECK (safety IN (0, 1)),
  authority INTEGER NOT NULL DEFAULT 0 CHECK (authority IN (0, 1)),
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  UNIQUE (record_id, no),
  CHECK (falsified = 0 OR class = 'critical')
);
CREATE TABLE dv_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  product TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(product)) >= 2),
  batch TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(batch)) >= 1),
  quantity TEXT NOT NULL DEFAULT '',
  expiry TEXT NOT NULL DEFAULT '' CHECK (expiry = '' OR expiry GLOB '[01][0-9]/20[0-9][0-9]'),
  added_at TEXT NOT NULL,
  added_by INTEGER NOT NULL REFERENCES users(id),
  hold TEXT CHECK (hold IN ('held', 'elsewhere')),
  hold_note TEXT NOT NULL DEFAULT '',
  hold_at TEXT,
  hold_by INTEGER REFERENCES users(id),
  UNIQUE (record_id, product, batch),
  CHECK ((hold IS NULL) = (hold_at IS NULL) AND (hold IS NULL) = (hold_by IS NULL)),
  CHECK (hold IS NULL OR length(trim(hold_note)) >= 2)
);
CREATE INDEX dv_batches_by_batch ON dv_batches(product, batch);
CREATE TABLE dv_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  batch_id INTEGER NOT NULL REFERENCES dv_batches(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  decision TEXT NOT NULL CHECK (decision IN ('release', 'hold', 'return', 'destroy')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  UNIQUE (batch_id, no)
);
CREATE TABLE dv_extensions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  from_due TEXT NOT NULL,
  to_due TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  on_day TEXT NOT NULL,
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  UNIQUE (record_id, no),
  CHECK (to_due > from_due AND on_day <= from_due)
);
CREATE TABLE dv_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  kind TEXT NOT NULL,
  at TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  journal_id INTEGER NOT NULL REFERENCES qa_journal(id),
  struck_at TEXT,
  struck_by INTEGER REFERENCES users(id),
  struck_reason TEXT
);
CREATE INDEX dv_events_by_record ON dv_events(record_id, kind);`;

/** What Part A says, fixed once the deviation is classified. */
const REPORTED = ["planned", "origin", "type", "found_at", "happened_on", "finder", "against", "immediate", "registered", "maker", "ext_ref", "lasted", "highest", "lowest", "condition", "reason", "starts_at", "lasts", "controls"];
/** The parts of Part C every investigation answers, and those a major or critical one adds (QAS006, step 6). */
const ALWAYS = ["cause", "category", "correction"];
const DEEPER = ["method", "evidence", "others"];

export const DEVIATION_RULES = `${DEVIATION_TABLES.map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, 'A deviation and its records are never deleted.'); END;`).join("\n")}
${["dv_classes", "dv_batches", "dv_decisions", "dv_extensions", "dv_events"].map((t) => `CREATE TRIGGER ${t}_ended_no_more BEFORE INSERT ON ${t} WHEN ${ended("NEW.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
${["dv_deviations", "dv_batches", "dv_events"].map((t) => `CREATE TRIGGER ${t}_ended_locked BEFORE UPDATE ON ${t} WHEN ${ended("OLD.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
${[["dv_classes", "A class is never changed. A later one is added."], ["dv_decisions", "A decision is never changed. A later one is added."], ["dv_extensions", "An extension is never changed."]].map(([t, text]) => `CREATE TRIGGER ${t}_no_change BEFORE UPDATE ON ${t}
BEGIN SELECT RAISE(ABORT, '${text}'); END;`).join("\n")}
-- DV-01: what Part A says is fixed once the deviation is classified.
CREATE TRIGGER dv_deviations_locked BEFORE UPDATE ON dv_deviations
WHEN NEW.record_id IS NOT OLD.record_id OR (EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = OLD.record_id) AND (${moved(...REPORTED)}))
BEGIN SELECT RAISE(ABORT, 'It was classified on what Part A says, so that is never rewritten.'); END;
-- DV-03: classified by a Quality Approver who does not own it. A planned deviation is approved before it happens. A
-- suspected falsification is critical, and a repeat deviation is never minor.
CREATE TRIGGER dv_classes_by_quality BEFORE INSERT ON dv_classes
WHEN NEW.by_id = ${ownerOf("NEW.record_id")} OR NOT ${approver("NEW.by_id")}
  OR NEW.no IS NOT (SELECT COUNT(*) + 1 FROM dv_classes c WHERE c.record_id = NEW.record_id)
  OR (NEW.no = 1 AND ${of("NEW.record_id", "planned")} = 1 AND NEW.at > ${of("NEW.record_id", "starts_at")})
  OR (NEW.no = 1 AND ${of("NEW.record_id", "planned")} = 0 AND ${of("NEW.record_id", "lead_id")} IS NULL)
  OR (NEW.class = 'minor' AND ${said("NEW.record_id", "repeat")} > 0 AND ${step("NEW.record_id", "report")})
BEGIN SELECT RAISE(ABORT, 'A deviation is classified by a Quality Approver who does not own it, with its investigation lead named; a planned one before it happens; a repeat one never as minor.'); END;
-- DV-05: the investigation lead is named by a Quality Approver, and stays named.
CREATE TRIGGER dv_deviations_lead BEFORE UPDATE OF lead_id ON dv_deviations
WHEN NEW.lead_id IS NOT OLD.lead_id AND (NEW.lead_id IS NULL OR (SELECT status FROM users WHERE id = NEW.lead_id) IS NOT 'active' OR ${step("OLD.record_id", "report")})
BEGIN SELECT RAISE(ABORT, 'The investigation lead is a person who works here, named until the investigation is finished.'); END;
-- DV-05: the investigation follows the class, and is locked once it is finished.
CREATE TRIGGER dv_deviations_investigated BEFORE UPDATE OF investigation ON dv_deviations
WHEN NEW.investigation IS NOT OLD.investigation AND (NOT EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = OLD.record_id) OR ${step("OLD.record_id", "report")} OR OLD.planned = 1)
BEGIN SELECT RAISE(ABORT, 'The investigation follows the class, and is locked once it is finished.'); END;
-- DV-02, DV-07: a batch is listed until it is decided on. Its hold is written once, by name, and never taken back.
CREATE TRIGGER dv_batches_locked BEFORE UPDATE ON dv_batches
WHEN ${moved("record_id", "added_at", "added_by")} OR (OLD.hold IS NOT NULL AND (${moved("hold", "hold_note", "hold_at", "hold_by")}))
  OR (EXISTS (SELECT 1 FROM dv_decisions d WHERE d.batch_id = OLD.id) AND (${moved("product", "batch", "quantity", "expiry")}))
BEGIN SELECT RAISE(ABORT, 'A batch is never moved off its deviation, its hold is never taken back, and a batch decided on stays as it was.'); END;
-- DV-07: each batch is decided by a Quality Approver who does not own the deviation, once its investigation is finished
-- (or a planned one carried out), and only after it was held or said to be elsewhere.
CREATE TRIGGER dv_decisions_by_quality BEFORE INSERT ON dv_decisions
WHEN NEW.by_id = ${ownerOf("NEW.record_id")} OR ${handIn("NEW.by_id", "NEW.record_id")} OR NOT ${approver("NEW.by_id")}
  OR NOT EXISTS (SELECT 1 FROM dv_batches b WHERE b.id = NEW.batch_id AND b.record_id = NEW.record_id AND b.hold IS NOT NULL)
  OR NEW.no IS NOT (SELECT COUNT(*) + 1 FROM dv_decisions d WHERE d.batch_id = NEW.batch_id)
  OR NOT (${step("NEW.record_id", "report")} OR ${step("NEW.record_id", "carried_out")})
BEGIN SELECT RAISE(ABORT, 'A batch is decided by a Quality Approver who does not own the deviation and never owned or led it, once it is held and the investigation is finished.'); END;
-- DV-08: a due date is extended by a Quality Approver, in writing, before it passes: always from the day then due.
CREATE TRIGGER dv_extensions_before_due BEFORE INSERT ON dv_extensions
WHEN NOT ${approver("NEW.by_id")} OR NEW.by_id = ${ownerOf("NEW.record_id")} OR NOT EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = NEW.record_id)
  OR NEW.from_due IS NOT ${dueOf("NEW.record_id")} OR NEW.on_day < substr(NEW.at, 1, 10) OR NEW.on_day > date(substr(NEW.at, 1, 10), '+1 day')
  OR NEW.no IS NOT (SELECT COUNT(*) + 1 FROM dv_extensions x WHERE x.record_id = NEW.record_id)
BEGIN SELECT RAISE(ABORT, 'A due date is extended by a Quality Approver who does not own the deviation, in writing, before it passes.'); END;
-- DV-04 to DV-06: a step keeps the time it was taken. It is only struck out, once, with a reason.
CREATE TRIGGER dv_events_locked BEFORE UPDATE ON dv_events
WHEN OLD.struck_at IS NOT NULL OR NEW.struck_at IS NULL OR NEW.struck_by IS NULL OR length(trim(COALESCE(NEW.struck_reason, ''))) < 5 OR ${moved("record_id", "kind", "at", "ref", "detail", "by_id", "recorded_at", "journal_id")}
BEGIN SELECT RAISE(ABORT, 'A step is never changed. It is struck out with a reason, and written again.'); END;
-- DV-05: an investigation finished on a minor class is opened again when the class is raised, even after a batch was decided.
CREATE TRIGGER dv_events_report_stands BEFORE UPDATE OF struck_at ON dv_events
WHEN OLD.kind IN ('report', 'carried_out') AND EXISTS (SELECT 1 FROM dv_decisions d WHERE d.record_id = OLD.record_id)
  AND NOT (OLD.kind = 'report' AND EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = OLD.record_id AND c.class <> 'minor' AND c.recorded_at >= OLD.recorded_at))
BEGIN SELECT RAISE(ABORT, 'The batches were decided on it, so it stays.'); END;
-- DV-05, DV-06: the investigation is finished on the answers its class asks for. "Human error" never stands alone, a
-- repeat deviation is never minor, and an external one waits for the manufacturer's own report.
CREATE TRIGGER dv_events_report BEFORE INSERT ON dv_events
WHEN NEW.kind = 'report' AND (NOT EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = NEW.record_id) OR ${of("NEW.record_id", "planned")} = 1
  OR ${ALWAYS.map((k) => `${said("NEW.record_id", k)} < 2`).join(" OR ")}
  OR (${lastClass("NEW.record_id", "class")} <> 'minor' AND (${DEEPER.map((k) => `${said("NEW.record_id", k)} < 2`).join(" OR ")}))
  OR json_extract(${of("NEW.record_id", "investigation")}, '$.category') NOT IN (${CAUSE_KEYS.map((k) => `'${k}'`).join(", ")})
  OR (json_extract(${of("NEW.record_id", "investigation")}, '$.category') = 'people' AND ${said("NEW.record_id", "why")} < 5)
  OR (${said("NEW.record_id", "repeat")} > 0 AND ${lastClass("NEW.record_id", "class")} = 'minor')
  OR (${of("NEW.record_id", "origin")} = 'external' AND NOT ${step("NEW.record_id", "maker_report")}))
BEGIN SELECT RAISE(ABORT, 'The investigation is finished on every answer its class asks for. Human error is never a root cause on its own, and a repeat deviation is raised one class.'); END;
CREATE TRIGGER dv_events_order BEFORE INSERT ON dv_events
WHEN (NEW.kind IN ('ceo_told', 'qppv_told', 'interim', 'recall', 'authority', 'ra_consulted', 'maker_report', 'corrected', 'carried_out', 'covered', 'no_capa', 'checked') AND NOT EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = NEW.record_id))
  OR (NEW.kind IN ('interim', 'recall', 'ceo_told') AND NOT EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = NEW.record_id AND c.class = 'critical'))
  OR (NEW.kind = 'carried_out' AND ${of("NEW.record_id", "planned")} = 0)
  OR (NEW.kind = 'corrected' AND ${of("NEW.record_id", "planned")} = 1)
  OR (NEW.kind IN ('covered', 'no_capa') AND NOT ${step("NEW.record_id", "report")})
  OR (NEW.kind = 'no_capa' AND (${lastClass("NEW.record_id", "class")} <> 'minor' OR NOT ${approver("NEW.by_id")}))
  OR (NEW.kind IN ('covered', 'recall') AND NOT ${approver("NEW.by_id")})
BEGIN SELECT RAISE(ABORT, 'That step does not belong to this deviation at this stage.'); END;
-- DV-07: a batch a deviation touches is never released, nor moved into saleable stock, until the QA Manager decides to
-- release it (QAS006, step 4). A deviation that closed on "destroy" or "return" keeps the batch out for good.
CREATE TRIGGER br_decisions_no_open_deviation BEFORE INSERT ON br_decisions
WHEN NEW.decision = 'released' AND ${deviationStops("(SELECT product FROM br_releases WHERE record_id = NEW.record_id)", "(SELECT batch FROM br_releases WHERE record_id = NEW.record_id)")}
BEGIN SELECT RAISE(ABORT, 'An open deviation touches this batch, or one whose last decision on it was not to release it.'); END;
CREATE TRIGGER br_releases_stocked_no_deviation BEFORE UPDATE OF stocked_at ON br_releases
WHEN NEW.stocked_at IS NOT NULL AND OLD.stocked_at IS NULL AND ${deviationStops("NEW.product", "NEW.batch")}
BEGIN SELECT RAISE(ABORT, 'An open deviation touches this batch, or one whose last decision on it was not to release it.'); END;
-- DV-09: what must be true before a deviation closes, whatever the screen says.
CREATE TRIGGER qa_records_deviation_done BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'deviation' AND NEW.state = 'closed' AND (${lastClass("NEW.id", "class")} IS NULL
  OR (${of("NEW.id", "planned")} = 0 AND (NOT ${step("NEW.id", "report")} OR NOT ${step("NEW.id", "corrected")}
    OR (NOT ${step("NEW.id", "covered")} AND NOT (${step("NEW.id", "no_capa")} AND ${minorNow("NEW.id")}) AND NOT EXISTS (SELECT 1 FROM ca_capas a JOIN qa_records q ON q.id = a.record_id WHERE a.source = 'deviation' AND q.state <> 'cancelled' AND instr(upper(a.source_ref), upper(NEW.number)) > 0))))
  OR (${of("NEW.id", "planned")} = 1 AND NOT ${step("NEW.id", "carried_out")})
  OR EXISTS (SELECT 1 FROM dv_batches b WHERE b.record_id = NEW.id AND (b.hold IS NULL OR ${lastDecision("b.id")} IS NULL OR ${lastDecision("b.id")} = 'hold'))
  OR ${handIn("NEW.closed_by", "NEW.id")}
  OR (${lastClass("NEW.id", "class")} = 'critical' AND (NOT ${step("NEW.id", "ceo_told")} OR NOT ${step("NEW.id", "recall")} OR (${of("NEW.id", "planned")} = 0 AND NOT ${step("NEW.id", "interim")})))
  OR (EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = NEW.id AND c.safety = 1) AND NOT ${step("NEW.id", "qppv_told")})
  OR (EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = NEW.id AND c.authority = 1) AND NOT ${step("NEW.id", "authority")})
  OR (${of("NEW.id", "registered")} = 1 AND NOT ${step("NEW.id", "ra_consulted")})
  OR NOT EXISTS (SELECT 1 FROM dv_events e WHERE e.record_id = NEW.id AND e.kind = 'checked' AND e.struck_at IS NULL AND e.by_id IS NOT NEW.closed_by))
BEGIN SELECT RAISE(ABORT, 'A deviation closes, by a Quality Approver who never owned or led it, when every batch is decided and none is still on hold, its investigation and correction are done, its CAPA is settled, those who must know were told, and a second person of Quality checked it.'); END;
-- DV-01, DV-10: a report raised in error is closed as not a deviation, by a Quality Approver who does not own it, before
-- anything was decided on it. A planned deviation that is not approved ends before it is classified.
CREATE TRIGGER qa_records_deviation_withdrawn BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'deviation' AND NEW.state = 'withdrawn' AND (NEW.closed_by = NEW.owner_id OR NOT ${approver("NEW.closed_by")} OR ${of("NEW.id", "planned")} = 1
  OR ${lastClass("NEW.id", "class")} = 'critical' OR ${step("NEW.id", "report")} OR EXISTS (SELECT 1 FROM dv_decisions d WHERE d.record_id = NEW.id))
BEGIN SELECT RAISE(ABORT, 'Only a report raised in error, before it was investigated or decided on, is closed as not a deviation.'); END;
CREATE TRIGGER qa_records_deviation_rejected BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'deviation' AND NEW.state = 'rejected' AND (NEW.closed_by = NEW.owner_id OR NOT ${approver("NEW.closed_by")} OR ${of("NEW.id", "planned")} = 0
  OR EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = NEW.id))
BEGIN SELECT RAISE(ABORT, 'Only a planned deviation is refused, by a Quality Approver who does not own it, before it is approved.'); END;`;

export const DEVIATIONS = `${TABLES}
${DEVIATION_RULES}`;

const COLUMNS = "record_id, planned, origin, type, found_at, happened_on, finder, against, immediate, registered, maker, ext_ref, lasted, highest, lowest, condition, reason, starts_at, lasts, controls, lead_id, investigation";
const dropAll = (sql: string) => [...sql.matchAll(/CREATE TRIGGER (\w+)/g)].map((m) => `DROP TRIGGER IF EXISTS ${m[1]};`).join("\n");
/**
 * Schema 20: Part A of a deviation compares the day it happened with the Cairo day it was found, not the UTC date.
 * SQLite cannot change a CHECK in place, so the table is rebuilt (its 12-step procedure, with foreign keys off and
 * checked before it commits): every row is copied with its record id, and every trigger that names the table, those of a
 * deviation and those of who had a hand in a record, comes back as it is today.
 */
export const DEVIATIONS_FOUND_IN_CAIRO = `${dropAll(DEVIATION_RULES)}
${dropAll(HAND_RULES)}
${deviationsTable("dv_deviations_new")}
INSERT INTO dv_deviations_new (${COLUMNS}) SELECT ${COLUMNS} FROM dv_deviations;
DROP TABLE dv_deviations;
ALTER TABLE dv_deviations_new RENAME TO dv_deviations;
${BY_LEAD}
${DEVIATION_RULES}
${HAND_RULES}`;
