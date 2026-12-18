/**
 * Schema 9: CAPA (CA-01 to CA-08, QAS007) and change control (CC-01 to CC-09, QAS008). The two share what they have in
 * common: the record with its number, its actions, their extensions, its journal and its documents (qa_). What only a
 * CAPA has is in ca_, what only a change has is in cc_.
 *
 * What protects the record is written here as triggers, like everywhere else in AEGIS: nothing is deleted, a number is
 * never reused, an action is verified on evidence by someone else, an approved plan is locked, a change never takes
 * effect before it is approved, and a closed record is never changed.
 *
 * Schema 11 lets a recall (RC-01 to RC-10, recall-schema.ts) be such a record too, with its own states, and schema 12 a
 * complaint (CP-01 to CP-09, complaint-schema.ts). Schema 14 adds an audit (AU-01 to AU-12, audit-schema.ts), and schema 15
 * a batch release and a non-conformance report (RL-01 to RL-12, release-schema.ts), and schema 16 a deviation (DV-01 to DV-12,
 * deviation-schema.ts).
 */
type Since = 9 | 11 | 12 | 14 | 15 | 16;
const RECALL_STATES = "('hazard', 'recalling', 'disposal', 'close', 'closed', 'cancelled', 'no_recall')";
const COMPLAINT_STATES = "('received', 'classify', 'investigate', 'decide', 'reply', 'close', 'closed', 'withdrawn')";
const AUDIT_STATES = "('planned', 'prepare', 'audit', 'report', 'approval', 'answer', 'doing', 'close', 'closed', 'withdrawn')";
const RELEASE_STATES = "('quarantine', 'review', 'decide', 'held', 'stock', 'closed', 'rejected', 'withdrawn')";
const NONCONFORMANCE_STATES = "('assess', 'investigate', 'decide', 'disposal', 'close', 'closed', 'withdrawn')";
const DEVIATION_STATES = "('approval', 'underway', 'classify', 'investigate', 'decide', 'close', 'closed', 'withdrawn', 'rejected')";
const recordsTable = (name: string, since: Since) => `CREATE TABLE ${name} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('capa', 'change'${since >= 11 ? ", 'recall'" : ""}${since >= 12 ? ", 'complaint'" : ""}${since >= 14 ? ", 'audit'" : ""}${since >= 15 ? ", 'release', 'nonconformance'" : ""}${since >= 16 ? ", 'deviation'" : ""})),
  number TEXT NOT NULL UNIQUE COLLATE NOCASE,
  title TEXT NOT NULL CHECK (length(trim(title)) >= 3),
  details TEXT NOT NULL CHECK (length(trim(details)) >= 5),
  touches TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL REFERENCES departments(code),
  site TEXT NOT NULL DEFAULT '',
  own_ref TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  opened_by INTEGER NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL,
  opened_on TEXT NOT NULL,
  issue_id INTEGER REFERENCES im_issues(id),
  closed_at TEXT,
  closed_on TEXT,
  closed_by INTEGER REFERENCES users(id),
  conclusion TEXT,
  CHECK ((kind = 'capa' AND state IN ('plan', 'approval', 'doing', 'check', 'close', 'closed', 'cancelled'))
    OR (kind = 'change' AND state IN ('screen', 'classify', 'assess', 'approval', 'doing', 'ready', 'effect', 'close', 'closed', 'rejected', 'withdrawn'))${since >= 11 ? `
    OR (kind = 'recall' AND state IN ${RECALL_STATES})` : ""}${since >= 12 ? `
    OR (kind = 'complaint' AND state IN ${COMPLAINT_STATES})` : ""}${since >= 14 ? `
    OR (kind = 'audit' AND state IN ${AUDIT_STATES})` : ""}${since >= 15 ? `
    OR (kind = 'release' AND state IN ${RELEASE_STATES})
    OR (kind = 'nonconformance' AND state IN ${NONCONFORMANCE_STATES})` : ""}${since >= 16 ? `
    OR (kind = 'deviation' AND state IN ${DEVIATION_STATES})` : ""})
);`;
const approver = (column: string) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role = 'quality_approver')`;

const INDEXES = `CREATE INDEX qa_records_by_state ON qa_records(kind, state);
CREATE INDEX qa_records_by_issue ON qa_records(issue_id);`;
const TABLES = `CREATE TABLE ca_capas (
  record_id INTEGER PRIMARY KEY REFERENCES qa_records(id),
  source TEXT NOT NULL CHECK (source IN ('deviation', 'complaint', 'internal_audit', 'supplier_audit', 'inspection', 'pv', 'trend', 'recall', 'management_review', 'change', 'other')),
  source_ref TEXT NOT NULL,
  found_on TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('critical', 'major', 'minor')),
  priority_reason TEXT NOT NULL CHECK (length(trim(priority_reason)) >= 5),
  rev INTEGER NOT NULL DEFAULT 1 CHECK (rev BETWEEN 1 AND 99),
  psmf_note TEXT NOT NULL DEFAULT 'none' CHECK (psmf_note IN ('none', 'open', 'removed'))
);
CREATE TABLE ca_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  rev INTEGER NOT NULL CHECK (rev BETWEEN 1 AND 99),
  due_on TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '',
  cause TEXT NOT NULL DEFAULT '',
  category TEXT CHECK (category IN ('people', 'procedure', 'product', 'equipment', 'environment', 'supplier')),
  why_possible TEXT NOT NULL DEFAULT '',
  elsewhere INTEGER CHECK (elsewhere IN (0, 1)),
  elsewhere_where TEXT NOT NULL DEFAULT '',
  touches_pv INTEGER NOT NULL DEFAULT 0 CHECK (touches_pv IN (0, 1)),
  touches_registration INTEGER NOT NULL DEFAULT 0 CHECK (touches_registration IN (0, 1)),
  touches_maker INTEGER NOT NULL DEFAULT 0 CHECK (touches_maker IN (0, 1)),
  measure TEXT NOT NULL DEFAULT '',
  effective_when TEXT NOT NULL DEFAULT '',
  checker_id INTEGER REFERENCES users(id),
  submitted_on TEXT,
  approved_on TEXT,
  approved_by INTEGER REFERENCES users(id),
  consulted TEXT NOT NULL DEFAULT '',
  long_reason TEXT NOT NULL DEFAULT '',
  check_on TEXT,
  checked_on TEXT,
  checked_by INTEGER REFERENCES users(id),
  effective INTEGER CHECK (effective IN (0, 1)),
  result TEXT,
  UNIQUE (record_id, rev)
);
CREATE TABLE cc_changes (
  record_id INTEGER PRIMARY KEY REFERENCES qa_records(id),
  type TEXT NOT NULL CHECK (type IN ('product', 'supplier', 'process', 'premises', 'system', 'pv', 'organisation')),
  today_is TEXT NOT NULL CHECK (length(trim(today_is)) >= 5),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  external INTEGER NOT NULL CHECK (external IN (0, 1)),
  wanted_on TEXT,
  screened_on TEXT,
  class TEXT CHECK (class IN ('major', 'minor')),
  class_reason TEXT NOT NULL DEFAULT '',
  classified_on TEXT,
  classified_by INTEGER REFERENCES users(id),
  risk TEXT NOT NULL DEFAULT '',
  submitted_on TEXT,
  decided_on TEXT,
  decided_by INTEGER REFERENCES users(id),
  decision TEXT NOT NULL DEFAULT '',
  conditions TEXT NOT NULL DEFAULT '',
  takes_effect TEXT NOT NULL DEFAULT '',
  authority TEXT NOT NULL DEFAULT 'none' CHECK (authority IN ('none', 'notice', 'approval')),
  authority_ref TEXT NOT NULL DEFAULT '',
  authority_on TEXT,
  ceo_told_on TEXT,
  ready_on TEXT,
  ready_by INTEGER REFERENCES users(id),
  ready_note TEXT NOT NULL DEFAULT '',
  in_effect_on TEXT,
  first_batch TEXT NOT NULL DEFAULT '',
  emergency_on TEXT,
  emergency_by INTEGER REFERENCES users(id),
  emergency_reason TEXT NOT NULL DEFAULT '',
  review_on TEXT,
  reviewed_on TEXT,
  reviewed_by INTEGER REFERENCES users(id),
  worked INTEGER CHECK (worked IN (0, 1)),
  review TEXT NOT NULL DEFAULT '',
  follow_up TEXT NOT NULL DEFAULT ''
);
CREATE TABLE cc_areas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  area TEXT NOT NULL CHECK (area IN ('quality', 'registration', 'pv', 'manufacturer', 'store', 'systems', 'documents', 'training', 'stock')),
  assessor_id INTEGER NOT NULL REFERENCES users(id),
  asked_on TEXT NOT NULL,
  effect INTEGER CHECK (effect IN (0, 1)),
  answer TEXT NOT NULL DEFAULT '',
  answered_on TEXT,
  replaced INTEGER NOT NULL DEFAULT 0 CHECK (replaced IN (0, 1))
);
CREATE INDEX cc_areas_by_record ON cc_areas(record_id);
CREATE INDEX cc_areas_by_assessor ON cc_areas(assessor_id);
CREATE TABLE qa_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  rev INTEGER NOT NULL,
  no INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('correction', 'corrective', 'preventive', 'before', 'after')),
  area TEXT,
  text TEXT NOT NULL CHECK (length(trim(text)) >= 5),
  proof TEXT NOT NULL CHECK (length(trim(proof)) >= 3),
  change_ref TEXT NOT NULL DEFAULT '',
  owner_id INTEGER NOT NULL REFERENCES users(id),
  due_on TEXT NOT NULL,
  first_due_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'reported', 'verified', 'withdrawn')),
  report TEXT NOT NULL DEFAULT '',
  reported_on TEXT,
  verified_on TEXT,
  verified_by INTEGER REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '',
  UNIQUE (record_id, no)
);
CREATE INDEX qa_actions_by_owner ON qa_actions(owner_id, status);
CREATE TABLE qa_extensions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action_id INTEGER NOT NULL REFERENCES qa_actions(id),
  asked_by INTEGER NOT NULL REFERENCES users(id),
  asked_on TEXT NOT NULL,
  from_due TEXT NOT NULL,
  to_due TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  granted INTEGER CHECK (granted IN (0, 1)),
  decided_by INTEGER REFERENCES users(id),
  decided_on TEXT,
  answer TEXT NOT NULL DEFAULT ''
);
CREATE INDEX qa_extensions_by_action ON qa_extensions(action_id);
CREATE TABLE qa_journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  no INTEGER NOT NULL,
  comment TEXT NOT NULL CHECK (length(trim(comment)) >= 2),
  detail TEXT NOT NULL DEFAULT '',
  by_id INTEGER REFERENCES users(id),
  by_name TEXT NOT NULL,
  at TEXT NOT NULL,
  state TEXT NOT NULL,
  UNIQUE (record_id, no)
);
CREATE TABLE qa_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  action_id INTEGER REFERENCES qa_actions(id),
  journal_id INTEGER NOT NULL REFERENCES qa_journal(id),
  title TEXT NOT NULL CHECK (length(trim(title)) >= 2),
  sha256 TEXT REFERENCES files(sha256),
  url TEXT,
  document_id INTEGER REFERENCES documents(id),
  added_by INTEGER NOT NULL REFERENCES users(id),
  added_at TEXT NOT NULL,
  CHECK ((sha256 IS NOT NULL) + (url IS NOT NULL) + (document_id IS NOT NULL) = 1)
);
CREATE INDEX qa_documents_by_record ON qa_documents(record_id);`;

/**
 * Every trigger of the quality records. A recall adds one more way to end: decided, and not needed. A release is closed
 * by the store when the batch goes into saleable stock, so it has its own rule for that (release-schema.ts).
 */
function rules(recalls: boolean, releases = false): string {
  const ended = `('closed', 'cancelled', 'rejected', 'withdrawn'${recalls ? ", 'no_recall'" : ""})`;
  return `${["qa_records", "ca_capas", "ca_plans", "cc_changes", "cc_areas", "qa_actions", "qa_extensions", "qa_journal", "qa_documents"]
  .map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, '${recalls ? "A quality record" : "A CAPA or a change"} is never deleted.'); END;`)
  .join("\n")}
CREATE TRIGGER qa_journal_no_change BEFORE UPDATE ON qa_journal
BEGIN SELECT RAISE(ABORT, 'A journal entry is never changed. Write a new one.'); END;
CREATE TRIGGER qa_documents_no_change BEFORE UPDATE ON qa_documents
BEGIN SELECT RAISE(ABORT, 'Evidence is never changed.'); END;
-- CA-01, CC-01: a number, who opened the record and when never change.
CREATE TRIGGER qa_records_origin_locked BEFORE UPDATE ON qa_records
WHEN NEW.id IS NOT OLD.id OR NEW.kind IS NOT OLD.kind OR NEW.number IS NOT OLD.number OR NEW.opened_by IS NOT OLD.opened_by OR NEW.opened_at IS NOT OLD.opened_at OR NEW.opened_on IS NOT OLD.opened_on
BEGIN SELECT RAISE(ABORT, 'The number of a record, who opened it and when never change.'); END;
-- CA-07, CC-08: what has ended is locked for good.
CREATE TRIGGER qa_records_ended_locked BEFORE UPDATE ON qa_records WHEN OLD.state IN ${ended}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;
${[["ca_capas", "record_id"], ["ca_plans", "record_id"], ["cc_changes", "record_id"], ["cc_areas", "record_id"], ["qa_actions", "record_id"]]
  .map(([t, c]) => `CREATE TRIGGER ${t}_ended_locked BEFORE UPDATE ON ${t} WHEN (SELECT state FROM qa_records WHERE id = OLD.${c}) IN ${ended}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`)
  .join("\n")}
${["ca_plans", "cc_areas", "qa_actions", "qa_journal", "qa_documents"]
  .map((t) => `CREATE TRIGGER ${t}_ended_no_more BEFORE INSERT ON ${t} WHEN (SELECT state FROM qa_records WHERE id = NEW.record_id) IN ${ended}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`)
  .join("\n")}
-- CA-04, CC-05: what a record says is fixed once it is approved.
CREATE TRIGGER qa_records_approved_locked BEFORE UPDATE ON qa_records
WHEN (NEW.title IS NOT OLD.title OR NEW.details IS NOT OLD.details OR NEW.touches IS NOT OLD.touches OR NEW.department IS NOT OLD.department OR NEW.own_ref IS NOT OLD.own_ref OR NEW.issue_id IS NOT OLD.issue_id)
  AND (EXISTS (SELECT 1 FROM ca_plans p WHERE p.record_id = OLD.id AND p.approved_on IS NOT NULL) OR EXISTS (SELECT 1 FROM cc_changes c WHERE c.record_id = OLD.id AND c.decided_on IS NOT NULL))
BEGIN SELECT RAISE(ABORT, 'What was approved is never rewritten.'); END;
CREATE TRIGGER ca_capas_approved_locked BEFORE UPDATE ON ca_capas
WHEN (NEW.priority IS NOT OLD.priority OR NEW.priority_reason IS NOT OLD.priority_reason OR NEW.source IS NOT OLD.source OR NEW.source_ref IS NOT OLD.source_ref OR NEW.found_on IS NOT OLD.found_on)
  AND EXISTS (SELECT 1 FROM ca_plans p WHERE p.record_id = OLD.record_id AND p.rev = OLD.rev AND p.approved_on IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'What was approved is never rewritten.'); END;
CREATE TRIGGER qa_records_ending_needs BEFORE UPDATE OF state ON qa_records
WHEN NEW.state IN ${ended} AND (NEW.closed_at IS NULL OR NEW.closed_on IS NULL OR NEW.closed_by IS NULL OR length(trim(COALESCE(NEW.conclusion, ''))) < 5
  OR EXISTS (SELECT 1 FROM qa_actions a WHERE a.record_id = NEW.id AND a.status IN ('draft', 'open', 'reported')))
BEGIN SELECT RAISE(ABORT, 'A record ends with its conclusion, and with no action left open.'); END;
CREATE TRIGGER qa_records_closed_by_quality BEFORE UPDATE OF state ON qa_records
WHEN NEW.state = 'closed' AND ${releases ? "NEW.kind <> 'release' AND " : ""}(NEW.closed_by = NEW.owner_id OR NOT ${approver("NEW.closed_by")})
BEGIN SELECT RAISE(ABORT, 'It is closed by a Quality Approver who does not own it.'); END;
-- CA-06, CA-07: a CAPA closes only when its check showed that it worked, and no note is left in the PSMF.
CREATE TRIGGER qa_records_capa_worked BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'capa' AND NEW.state = 'closed' AND (
  NOT EXISTS (SELECT 1 FROM ca_capas c JOIN ca_plans p ON p.record_id = c.record_id AND p.rev = c.rev WHERE c.record_id = NEW.id AND p.approved_on IS NOT NULL AND p.checked_on IS NOT NULL AND p.effective = 1)
  OR (SELECT psmf_note FROM ca_capas WHERE record_id = NEW.id) = 'open')
BEGIN SELECT RAISE(ABORT, 'A CAPA closes only when its check showed that it worked.'); END;
-- CC-08: a change closes after its review; one that did not work names the deviation or the CAPA it opened.
CREATE TRIGGER qa_records_change_reviewed BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'change' AND NEW.state = 'closed' AND NOT EXISTS (
  SELECT 1 FROM cc_changes c WHERE c.record_id = NEW.id AND c.decided_on IS NOT NULL AND c.in_effect_on IS NOT NULL AND c.reviewed_on IS NOT NULL AND (c.worked = 1 OR length(c.follow_up) > 0))
BEGIN SELECT RAISE(ABORT, 'A change closes only after the review of its effect.'); END;
-- CA-04: a plan is approved by a Quality Approver who does not own it, and what was approved never changes.
CREATE TRIGGER ca_plans_approval BEFORE UPDATE OF approved_on ON ca_plans
WHEN NEW.approved_on IS NOT NULL AND OLD.approved_on IS NULL AND (NEW.approved_by IS NULL OR NEW.approved_by = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR NOT ${approver("NEW.approved_by")})
BEGIN SELECT RAISE(ABORT, 'A CAPA plan is approved by a Quality Approver who does not own it.'); END;
CREATE TRIGGER ca_plans_locked BEFORE UPDATE ON ca_plans
WHEN OLD.checked_on IS NOT NULL OR NEW.record_id IS NOT OLD.record_id OR NEW.rev IS NOT OLD.rev OR (OLD.approved_on IS NOT NULL AND (
  NEW.due_on IS NOT OLD.due_on OR NEW.method IS NOT OLD.method OR NEW.evidence IS NOT OLD.evidence OR NEW.cause IS NOT OLD.cause OR NEW.category IS NOT OLD.category OR NEW.why_possible IS NOT OLD.why_possible
  OR NEW.elsewhere IS NOT OLD.elsewhere OR NEW.elsewhere_where IS NOT OLD.elsewhere_where OR NEW.touches_pv IS NOT OLD.touches_pv OR NEW.touches_registration IS NOT OLD.touches_registration OR NEW.touches_maker IS NOT OLD.touches_maker
  OR NEW.measure IS NOT OLD.measure OR NEW.effective_when IS NOT OLD.effective_when OR NEW.submitted_on IS NOT OLD.submitted_on OR NEW.approved_on IS NOT OLD.approved_on OR NEW.approved_by IS NOT OLD.approved_by
  OR NEW.consulted IS NOT OLD.consulted OR NEW.long_reason IS NOT OLD.long_reason))
BEGIN SELECT RAISE(ABORT, 'An approved CAPA plan is never changed.'); END;
-- CA-06: the check is done on an approved plan, by someone who did none of its actions.
CREATE TRIGGER ca_plans_check BEFORE UPDATE OF checked_on ON ca_plans
WHEN NEW.checked_on IS NOT NULL AND OLD.checked_on IS NULL AND (
  NEW.approved_on IS NULL OR NEW.checked_by IS NULL OR NEW.effective IS NULL OR length(trim(COALESCE(NEW.result, ''))) < 5
  OR EXISTS (SELECT 1 FROM qa_actions a WHERE a.record_id = NEW.record_id AND a.rev = NEW.rev AND (a.status IN ('draft', 'open', 'reported') OR (a.status = 'verified' AND a.owner_id = NEW.checked_by))))
BEGIN SELECT RAISE(ABORT, 'The effect of a CAPA is checked after its actions, by someone who did none of them.'); END;
-- CA-05: an action is verified on evidence, by someone else; what was approved and what has ended never change.
CREATE TRIGGER qa_actions_verified BEFORE UPDATE OF status ON qa_actions
WHEN NEW.status = 'verified' AND (OLD.status <> 'reported' OR NEW.verified_on IS NULL OR NEW.verified_by IS NULL OR NEW.verified_by = NEW.owner_id
  OR NOT EXISTS (SELECT 1 FROM qa_documents d WHERE d.action_id = NEW.id))
BEGIN SELECT RAISE(ABORT, 'An action is done only when someone else has verified its evidence.'); END;
CREATE TRIGGER qa_actions_locked BEFORE UPDATE ON qa_actions
WHEN OLD.status IN ('verified', 'withdrawn') OR NEW.record_id IS NOT OLD.record_id OR NEW.rev IS NOT OLD.rev OR NEW.no IS NOT OLD.no OR (OLD.status <> 'draft' AND (NEW.status = 'draft' OR NEW.kind IS NOT OLD.kind OR NEW.area IS NOT OLD.area
  OR NEW.text IS NOT OLD.text OR NEW.proof IS NOT OLD.proof OR NEW.change_ref IS NOT OLD.change_ref OR NEW.first_due_on IS NOT OLD.first_due_on))
BEGIN SELECT RAISE(ABORT, 'An approved action is never rewritten. Withdraw it, with a reason, and add another.'); END;
CREATE TRIGGER qa_actions_due_by_extension BEFORE UPDATE OF due_on ON qa_actions
WHEN OLD.status <> 'draft' AND NEW.due_on IS NOT OLD.due_on AND NOT EXISTS (SELECT 1 FROM qa_extensions e WHERE e.action_id = NEW.id AND e.granted = 1 AND e.from_due = OLD.due_on AND e.to_due = NEW.due_on)
BEGIN SELECT RAISE(ABORT, 'A due date moves only by an extension Quality granted.'); END;
CREATE TRIGGER qa_extensions_locked BEFORE UPDATE ON qa_extensions
WHEN OLD.granted IS NOT NULL OR NEW.action_id IS NOT OLD.action_id OR NEW.asked_by IS NOT OLD.asked_by OR NEW.from_due IS NOT OLD.from_due OR NEW.to_due IS NOT OLD.to_due OR NEW.reason IS NOT OLD.reason
BEGIN SELECT RAISE(ABORT, 'An answered extension is never changed.'); END;
CREATE TRIGGER qa_extensions_by_quality BEFORE UPDATE OF granted ON qa_extensions
WHEN NEW.granted IS NOT NULL AND (NEW.decided_by IS NULL OR NEW.decided_by = NEW.asked_by OR NOT ${approver("NEW.decided_by")})
BEGIN SELECT RAISE(ABORT, 'An extension is answered by a Quality Approver who did not ask for it.'); END;
-- CC-04: an assessment, once written, is never rewritten. It is asked for again instead.
CREATE TRIGGER cc_areas_answered_locked BEFORE UPDATE ON cc_areas
WHEN NEW.record_id IS NOT OLD.record_id OR NEW.area IS NOT OLD.area OR (OLD.answered_on IS NOT NULL AND (NEW.effect IS NOT OLD.effect OR NEW.answer IS NOT OLD.answer OR NEW.answered_on IS NOT OLD.answered_on OR NEW.assessor_id IS NOT OLD.assessor_id))
BEGIN SELECT RAISE(ABORT, 'An assessment is never rewritten. Ask for it again.'); END;
-- CC-05: a change is approved by a Quality Approver who does not own it; what was approved never changes.
CREATE TRIGGER cc_changes_approval BEFORE UPDATE OF decided_on ON cc_changes
WHEN NEW.decided_on IS NOT NULL AND OLD.decided_on IS NULL AND (NEW.decided_by IS NULL OR NEW.class IS NULL OR NEW.decided_by = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR NOT ${approver("NEW.decided_by")}
  OR NOT EXISTS (SELECT 1 FROM cc_areas a WHERE a.record_id = NEW.record_id AND a.replaced = 0)
  OR EXISTS (SELECT 1 FROM cc_areas a WHERE a.record_id = NEW.record_id AND a.replaced = 0 AND a.answered_on IS NULL))
BEGIN SELECT RAISE(ABORT, 'A change is approved by a Quality Approver who does not own it, after every assessment.'); END;
CREATE TRIGGER cc_changes_locked BEFORE UPDATE ON cc_changes
WHEN NEW.record_id IS NOT OLD.record_id OR (OLD.decided_on IS NOT NULL AND (
    NEW.type IS NOT OLD.type OR NEW.today_is IS NOT OLD.today_is OR NEW.reason IS NOT OLD.reason OR NEW.external IS NOT OLD.external OR NEW.class IS NOT OLD.class OR NEW.class_reason IS NOT OLD.class_reason OR NEW.risk IS NOT OLD.risk
    OR NEW.decided_on IS NOT OLD.decided_on OR NEW.decided_by IS NOT OLD.decided_by OR NEW.decision IS NOT OLD.decision OR NEW.conditions IS NOT OLD.conditions OR NEW.takes_effect IS NOT OLD.takes_effect OR NEW.authority IS NOT OLD.authority))
  OR (OLD.in_effect_on IS NOT NULL AND (NEW.in_effect_on IS NOT OLD.in_effect_on OR NEW.first_batch IS NOT OLD.first_batch))
  OR (OLD.emergency_on IS NOT NULL AND (NEW.emergency_on IS NOT OLD.emergency_on OR NEW.emergency_by IS NOT OLD.emergency_by OR NEW.emergency_reason IS NOT OLD.emergency_reason))
BEGIN SELECT RAISE(ABORT, 'An approved change is never rewritten.'); END;
CREATE TRIGGER cc_changes_emergency BEFORE UPDATE OF emergency_on ON cc_changes
WHEN NEW.emergency_on IS NOT NULL AND OLD.emergency_on IS NULL AND (NEW.emergency_by IS NULL OR length(trim(NEW.emergency_reason)) < 5 OR NEW.emergency_by = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR NOT ${approver("NEW.emergency_by")})
BEGIN SELECT RAISE(ABORT, 'An emergency change is approved by a Quality Approver who does not own it.'); END;
-- CC-06: ready means approved, every action due before it verified, the Authority's answer held and, for a major change, the Chief Executive Officer told.
CREATE TRIGGER cc_changes_ready BEFORE UPDATE OF ready_on ON cc_changes
WHEN NEW.ready_on IS NOT NULL AND OLD.ready_on IS NULL AND (NEW.decided_on IS NULL OR NEW.ready_by IS NULL
  OR EXISTS (SELECT 1 FROM qa_actions a WHERE a.record_id = NEW.record_id AND a.kind = 'before' AND a.status NOT IN ('verified', 'withdrawn'))
  OR (NEW.authority <> 'none' AND (NEW.authority_on IS NULL OR length(trim(NEW.authority_ref)) < 2)) OR (NEW.class = 'major' AND NEW.ceo_told_on IS NULL))
BEGIN SELECT RAISE(ABORT, 'The change is not ready yet.'); END;
CREATE TRIGGER cc_changes_effect BEFORE UPDATE OF in_effect_on ON cc_changes
WHEN NEW.in_effect_on IS NOT NULL AND OLD.in_effect_on IS NULL AND NEW.ready_on IS NULL AND NEW.emergency_on IS NULL
BEGIN SELECT RAISE(ABORT, 'A change is never made before it is approved and ready.'); END;`;
}

const quality = (since: Since) => [recordsTable("qa_records", since), INDEXES, TABLES, rules(since >= 11, since >= 15)].join("\n");
/** As they were made by schemas 9, 11, 12, 14 and 15, for a store that comes from before. */
export const QUALITY_RECORDS_9 = quality(9);
export const QUALITY_RECORDS_11 = quality(11);
export const QUALITY_RECORDS_12 = quality(12);
export const QUALITY_RECORDS_14 = quality(14);
export const QUALITY_RECORDS_15 = quality(15);
export const QUALITY_RECORDS = quality(16);

const COLUMNS = "id, kind, number, title, details, touches, department, site, own_ref, state, owner_id, opened_by, opened_at, opened_on, issue_id, closed_at, closed_on, closed_by, conclusion";
const dropAll = (sql: string) => [...sql.matchAll(/CREATE TRIGGER (\w+)/g)].map((m) => `DROP TRIGGER IF EXISTS ${m[1]};`).join("\n");
/**
 * One more kind of quality record. SQLite cannot widen a CHECK in place, so the table of records is rebuilt (its own
 * 12-step procedure, with foreign keys off and checked before it commits): every row is copied with its id, and every
 * trigger that names the table comes back, at least as strict as before.
 */
const rebuilt = (since: Since, before: string, after: string) => `${dropAll(before)}
${recordsTable("qa_records_new", since)}
INSERT INTO qa_records_new (${COLUMNS}) SELECT ${COLUMNS} FROM qa_records;
DROP TABLE qa_records;
ALTER TABLE qa_records_new RENAME TO qa_records;
${INDEXES}
${after}`;
/** The step from 10 to 11 for these tables. */
export const QUALITY_WITH_RECALLS = rebuilt(11, rules(false), rules(true));
/** The step from 11 to 12: the rules of a recall name the table of records too, so they are taken off and come back with the others. */
const again = (since: Since, ...others: string[]) => rebuilt(since, [rules(true), ...others].join("\n"), [rules(true), ...others].join("\n"));
export const qualityWithComplaints = (recallRules: string) => again(12, recallRules);
/** The step from 12 to 14: the same, with the rules of a complaint. */
export const qualityWithAudits = (recallRules: string, complaintRules: string) => again(14, recallRules, complaintRules);
/** The step from 14 to 15: the same, with the rules of an audit; a release is closed by its own rule from now on. */
export const qualityWithReleases = (...others: string[]) => rebuilt(15, [rules(true), ...others].join("\n"), [rules(true, true), ...others].join("\n"));
/** The step from 15 to 16: the same, with the rules of a release and a non-conformance report. */
export const qualityWithDeviations = (...others: string[]) => rebuilt(16, [rules(true, true), ...others].join("\n"), [rules(true, true), ...others].join("\n"));

export const QUALITY_TABLES = ["qa_records", "ca_capas", "ca_plans", "cc_changes", "cc_areas", "qa_actions", "qa_extensions", "qa_journal", "qa_documents"] as const;
