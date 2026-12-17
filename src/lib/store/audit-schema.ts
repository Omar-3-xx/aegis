/**
 * Schema 14: internal audit (AU-01 to AU-12), as QAS011 describes it. An audit, and an inspection of Sato by the
 * Authority, is a quality record like a CAPA or a complaint: its number, journal and documents are in the qa_ tables.
 * What only an audit has is here: the approved auditors, what is audited and how risky it is, the plan of each year, and
 * for each audit its preparation, its team, its findings and its steps.
 *
 * An approved plan and an approved report are never rewritten. A change to a plan is a new line with its reason; a step
 * or a finding written by mistake is struck out and stays in sight. The rules are triggers, as everywhere in AEGIS.
 */
export const AUDIT_TABLES = ["au_auditors", "au_areas", "au_plans", "au_ratings", "au_changes", "au_audits", "au_team", "au_findings", "au_events", "au_summaries"] as const;

const approver = (column: string) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role = 'quality_approver')`;
const ended = (record: string) => `(SELECT state FROM qa_records WHERE id = ${record}) IN ('closed', 'withdrawn')`;
const step = (record: string, kind: string) => `EXISTS (SELECT 1 FROM au_events e WHERE e.record_id = ${record} AND e.kind = '${kind}' AND e.struck_at IS NULL)`;
const approvedPlan = (plan: string) => `(SELECT approved_at FROM au_plans WHERE id = ${plan}) IS NOT NULL`;
const typeOf = (record: string) => `(SELECT type FROM au_audits WHERE record_id = ${record})`;
const areaOf = (record: string, column: string) => `(SELECT x.${column} FROM au_audits a JOIN au_areas x ON x.id = a.area_id WHERE a.record_id = ${record})`;
/** The auditors who stand in the team of a record. */
const team = (record: string, where: string) => `EXISTS (SELECT 1 FROM au_team t JOIN au_auditors p ON p.id = t.auditor_id WHERE t.record_id = ${record} AND t.removed_at IS NULL AND ${where})`;
/** The same columns before and after, whatever else moved. */
const moved = (...columns: string[]) => columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ");
/** A CAPA that answers a finding: it names the finding as its source, or a Quality Approver said that it covers it. */
const capa = (finding: string, states: string) => `EXISTS (SELECT 1 FROM ca_capas c JOIN qa_records q ON q.id = c.record_id WHERE q.state ${states} AND (q.number = ${finding}.covered_by
    OR (c.source IN ('internal_audit', 'supplier_audit', 'inspection', 'pv') AND instr(upper(c.source_ref), (SELECT upper(r.number) FROM qa_records r WHERE r.id = ${finding}.record_id) || '/F' || printf('%02d', ${finding}.no)) > 0)))`;

const TABLES = `CREATE TABLE au_auditors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  name TEXT NOT NULL CHECK (length(trim(name)) >= 3),
  firm TEXT NOT NULL DEFAULT '',
  training TEXT NOT NULL CHECK (length(trim(training)) >= 5),
  added_at TEXT NOT NULL,
  added_by INTEGER NOT NULL REFERENCES users(id),
  removed_at TEXT,
  removed_reason TEXT,
  CHECK (user_id IS NOT NULL OR length(trim(firm)) >= 2)
);
CREATE UNIQUE INDEX au_auditors_once ON au_auditors(user_id) WHERE user_id IS NOT NULL AND removed_at IS NULL;
CREATE TABLE au_areas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) >= 3),
  kind TEXT NOT NULL CHECK (kind IN ('process', 'third')),
  department TEXT REFERENCES departments(code),
  pv INTEGER NOT NULL DEFAULT 0 CHECK (pv IN (0, 1)),
  added_at TEXT NOT NULL,
  added_by INTEGER NOT NULL REFERENCES users(id),
  retired_at TEXT,
  retired_reason TEXT
);
CREATE UNIQUE INDEX au_areas_once ON au_areas(name) WHERE retired_at IS NULL;
CREATE TABLE au_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL UNIQUE CHECK (year BETWEEN 2020 AND 2100),
  strategy TEXT NOT NULL DEFAULT '',
  room TEXT NOT NULL DEFAULT '',
  qppv TEXT NOT NULL DEFAULT '',
  written_at TEXT NOT NULL,
  written_by INTEGER NOT NULL REFERENCES users(id),
  approved_at TEXT,
  approved_by INTEGER REFERENCES users(id),
  ceo TEXT NOT NULL DEFAULT '',
  ceo_on TEXT
);
CREATE TABLE au_ratings (
  plan_id INTEGER NOT NULL REFERENCES au_plans(id),
  area_id INTEGER NOT NULL REFERENCES au_areas(id),
  level TEXT NOT NULL CHECK (level IN ('high', 'medium', 'low')),
  why TEXT NOT NULL CHECK (length(trim(why)) >= 5),
  last_on TEXT,
  open_findings TEXT NOT NULL DEFAULT '',
  year INTEGER NOT NULL,
  PRIMARY KEY (plan_id, area_id)
);
CREATE TABLE au_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES au_plans(id),
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  what TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5)
);
CREATE TABLE au_audits (
  record_id INTEGER PRIMARY KEY REFERENCES qa_records(id),
  type TEXT NOT NULL CHECK (type IN ('planned', 'for_cause', 'follow_up', 'inspection')),
  area_id INTEGER NOT NULL REFERENCES au_areas(id),
  plan_id INTEGER REFERENCES au_plans(id),
  month INTEGER CHECK (month BETWEEN 1 AND 12),
  follows_id INTEGER REFERENCES qa_records(id),
  cause TEXT NOT NULL DEFAULT '',
  objectives TEXT NOT NULL,
  criteria TEXT NOT NULL,
  auditee_id INTEGER REFERENCES users(id),
  contact TEXT NOT NULL DEFAULT '',
  starts_on TEXT,
  ends_on TEXT,
  risks TEXT NOT NULL DEFAULT '',
  sampling TEXT NOT NULL DEFAULT '',
  agenda TEXT NOT NULL DEFAULT '',
  checklist TEXT NOT NULL DEFAULT '',
  sampled TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL DEFAULT '',
  CHECK ((type = 'planned') = (plan_id IS NOT NULL)),
  CHECK (type <> 'planned' OR month IS NOT NULL),
  CHECK ((type = 'follow_up') = (follows_id IS NOT NULL)),
  CHECK (type <> 'for_cause' OR length(trim(cause)) >= 5),
  CHECK (ends_on IS NULL OR (starts_on IS NOT NULL AND ends_on >= starts_on))
);
CREATE INDEX au_audits_by_plan ON au_audits(plan_id);
CREATE INDEX au_audits_by_area ON au_audits(area_id);
CREATE INDEX au_audits_by_auditee ON au_audits(auditee_id);
CREATE TABLE au_team (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  auditor_id INTEGER NOT NULL REFERENCES au_auditors(id),
  lead INTEGER NOT NULL CHECK (lead IN (0, 1)),
  added_at TEXT NOT NULL,
  confirmed_at TEXT,
  confirmed TEXT NOT NULL DEFAULT '',
  removed_at TEXT,
  removed_reason TEXT
);
CREATE UNIQUE INDEX au_team_once ON au_team(record_id, auditor_id) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX au_team_one_lead ON au_team(record_id) WHERE lead = 1 AND removed_at IS NULL;
CREATE TABLE au_findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  no INTEGER NOT NULL CHECK (no BETWEEN 1 AND 99),
  grade TEXT NOT NULL CHECK (grade IN ('critical', 'major', 'minor', 'recommendation')),
  text TEXT NOT NULL CHECK (length(trim(text)) >= 5),
  evidence TEXT NOT NULL CHECK (length(trim(evidence)) >= 5),
  requirement TEXT NOT NULL DEFAULT '',
  disagreed TEXT NOT NULL DEFAULT '',
  found_at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  struck_at TEXT,
  struck_by INTEGER REFERENCES users(id),
  struck_reason TEXT,
  cause TEXT NOT NULL DEFAULT '',
  impact TEXT NOT NULL DEFAULT '',
  answered_at TEXT,
  answered_by INTEGER REFERENCES users(id),
  covered_by TEXT,
  covered_id INTEGER REFERENCES users(id),
  covered_why TEXT NOT NULL DEFAULT '',
  closed_at TEXT,
  closed_by INTEGER REFERENCES users(id),
  closed_note TEXT NOT NULL DEFAULT '',
  UNIQUE (record_id, no),
  CHECK (grade = 'recommendation' OR length(trim(requirement)) >= 3),
  CHECK ((answered_at IS NULL) = (answered_by IS NULL)),
  CHECK (closed_at IS NULL OR (closed_by IS NOT NULL AND length(trim(closed_note)) >= 5 AND answered_at IS NOT NULL))
);
CREATE TABLE au_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  kind TEXT NOT NULL,
  finding_id INTEGER REFERENCES au_findings(id),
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
CREATE INDEX au_events_by_record ON au_events(record_id, kind);
CREATE TABLE au_summaries (
  year INTEGER PRIMARY KEY,
  text TEXT NOT NULL CHECK (length(trim(text)) >= 5),
  figures TEXT NOT NULL,
  ceo TEXT NOT NULL CHECK (length(trim(ceo)) >= 3),
  ceo_on TEXT NOT NULL,
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id)
);`;

const PART_A = ["type", "area_id", "plan_id", "follows_id", "cause", "objectives", "criteria", "auditee_id", "contact", "starts_on", "risks", "sampling", "agenda", "checklist"];
const FOUND = ["grade", "text", "evidence", "requirement", "disagreed", "struck_at", "struck_by", "struck_reason"];
const ANSWER = ["cause", "impact", "answered_at", "answered_by", "covered_by", "covered_id", "covered_why"];
const REPORT_LOCK = "'The report is approved, so its findings are never rewritten.'";

export const AUDIT_RULES = `${AUDIT_TABLES.map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, 'An audit and its records are never deleted.'); END;`).join("\n")}
${["au_team", "au_findings", "au_events"].map((t) => `CREATE TRIGGER ${t}_ended_no_more BEFORE INSERT ON ${t} WHEN ${ended("NEW.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
${["au_audits", "au_team", "au_findings", "au_events"].map((t) => `CREATE TRIGGER ${t}_ended_locked BEFORE UPDATE ON ${t} WHEN ${ended("OLD.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
${[["au_changes", "A change to the plan is never rewritten. Write another."], ["au_summaries", "A yearly summary is never rewritten."]].map(([t, text]) => `CREATE TRIGGER ${t}_no_change BEFORE UPDATE ON ${t}
BEGIN SELECT RAISE(ABORT, '${text}'); END;`).join("\n")}
-- AU-01, AU-02: an auditor and an area keep their names. They leave the list once, with the reason, and stay in sight.
CREATE TRIGGER au_auditors_locked BEFORE UPDATE ON au_auditors
WHEN OLD.removed_at IS NOT NULL OR ${moved("user_id", "name", "firm", "added_at", "added_by")} OR (NEW.removed_at IS NOT NULL AND length(trim(COALESCE(NEW.removed_reason, ''))) < 5)
BEGIN SELECT RAISE(ABORT, 'An auditor leaves the list with a reason, and is never renamed.'); END;
CREATE TRIGGER au_areas_locked BEFORE UPDATE ON au_areas
WHEN OLD.retired_at IS NOT NULL OR ${moved("name", "kind", "added_at", "added_by")} OR (NEW.retired_at IS NOT NULL AND length(trim(COALESCE(NEW.retired_reason, ''))) < 5)
BEGIN SELECT RAISE(ABORT, 'An area leaves the list with a reason, and is never renamed.'); END;
-- AU-03: a plan is approved by a Quality Approver and signed by the Chief Executive Officer. It then never changes.
CREATE TRIGGER au_plans_locked BEFORE UPDATE ON au_plans
WHEN OLD.approved_at IS NOT NULL OR ${moved("year", "written_at", "written_by")}
BEGIN SELECT RAISE(ABORT, 'An approved plan is never rewritten. A change is added to it, with its reason.'); END;
CREATE TRIGGER au_plans_approval BEFORE UPDATE OF approved_at ON au_plans
WHEN NEW.approved_at IS NOT NULL AND (NEW.approved_by IS NULL OR NOT ${approver("NEW.approved_by")} OR length(trim(NEW.ceo)) < 3 OR NEW.ceo_on IS NULL OR length(trim(NEW.strategy)) < 5 OR length(trim(NEW.room)) < 5
  OR EXISTS (SELECT 1 FROM au_areas x WHERE x.retired_at IS NULL AND NOT EXISTS (SELECT 1 FROM au_ratings g WHERE g.plan_id = NEW.id AND g.area_id = x.id))
  OR EXISTS (SELECT 1 FROM au_ratings g WHERE g.plan_id = NEW.id AND g.year = NEW.year AND NOT EXISTS (
    SELECT 1 FROM au_audits a JOIN qa_records q ON q.id = a.record_id WHERE a.plan_id = NEW.id AND a.area_id = g.area_id AND q.state <> 'withdrawn') AND EXISTS (SELECT 1 FROM au_areas x WHERE x.id = g.area_id AND x.retired_at IS NULL)))
BEGIN SELECT RAISE(ABORT, 'A plan is approved by a Quality Approver and signed by the Chief Executive Officer, once every area is rated and every audit due is in it.'); END;
CREATE TRIGGER au_plans_never_born_approved BEFORE INSERT ON au_plans WHEN NEW.approved_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'A plan is written first, and then approved.'); END;
${["INSERT", "UPDATE"].map((on) => `CREATE TRIGGER au_ratings_locked_${on.toLowerCase()} BEFORE ${on} ON au_ratings WHEN ${approvedPlan("NEW.plan_id")}
BEGIN SELECT RAISE(ABORT, 'The risk assessment is approved, so it is never rewritten.'); END;`).join("\n")}
-- AU-02: no area waits longer than its rating allows: one, two or three years.
${["INSERT", "UPDATE"].map((on) => `CREATE TRIGGER au_ratings_in_time_${on.toLowerCase()} BEFORE ${on} ON au_ratings
WHEN NEW.year < (SELECT year FROM au_plans WHERE id = NEW.plan_id) OR NEW.year > (SELECT year FROM au_plans WHERE id = NEW.plan_id) + CASE NEW.level WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END
BEGIN SELECT RAISE(ABORT, 'That area would wait longer than its risk allows.'); END;`).join("\n")}
-- AU-04: nobody audits their own work.
CREATE TRIGGER au_team_independent BEFORE INSERT ON au_team
WHEN EXISTS (SELECT 1 FROM au_auditors p WHERE p.id = NEW.auditor_id AND (p.removed_at IS NOT NULL OR p.user_id = (SELECT auditee_id FROM au_audits WHERE record_id = NEW.record_id)
  OR (${areaOf("NEW.record_id", "department")} = 'QA' AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = p.user_id AND r.role IN ('document_controller', 'quality_approver')))))
BEGIN SELECT RAISE(ABORT, 'Nobody audits their own work.'); END;
CREATE TRIGGER au_audits_auditee_independent BEFORE UPDATE OF auditee_id ON au_audits
WHEN NEW.auditee_id IS NOT NULL AND ${team("NEW.record_id", "p.user_id = NEW.auditee_id")}
BEGIN SELECT RAISE(ABORT, 'Nobody audits their own work.'); END;
CREATE TRIGGER au_team_locked BEFORE UPDATE ON au_team
WHEN OLD.removed_at IS NOT NULL OR ${moved("record_id", "auditor_id", "added_at")} OR (NEW.removed_at IS NOT NULL AND length(trim(COALESCE(NEW.removed_reason, ''))) < 5)
BEGIN SELECT RAISE(ABORT, 'An auditor leaves the team with a reason, and stays in sight.'); END;
-- AU-05, AU-07: what was prepared is fixed at the opening meeting, and what was reported at the approval.
CREATE TRIGGER au_audits_prepared BEFORE UPDATE ON au_audits
WHEN NEW.record_id IS NOT OLD.record_id OR (${step("OLD.record_id", "opening")} AND (${moved(...PART_A)}))
BEGIN SELECT RAISE(ABORT, 'The audit has begun, so its plan is never rewritten.'); END;
CREATE TRIGGER au_audits_reported BEFORE UPDATE ON au_audits
WHEN ${step("OLD.record_id", "report")} AND (${moved("sampled", "outcome", "ends_on")})
BEGIN SELECT RAISE(ABORT, 'The report is finished, so it is never rewritten.'); END;
-- AU-03: a planned audit moves to another month only by a change of the plan.
CREATE TRIGGER au_audits_month BEFORE UPDATE OF month ON au_audits
WHEN NEW.month IS NOT OLD.month AND ${approvedPlan("OLD.plan_id")} AND NOT EXISTS (SELECT 1 FROM au_changes c WHERE c.plan_id = OLD.plan_id AND instr(c.what, (SELECT number FROM qa_records WHERE id = OLD.record_id)) > 0)
BEGIN SELECT RAISE(ABORT, 'A planned audit moves only by a change of the plan, with its reason.'); END;
CREATE TRIGGER au_events_locked BEFORE UPDATE ON au_events
WHEN OLD.struck_at IS NOT NULL OR NEW.struck_at IS NULL OR NEW.struck_by IS NULL OR length(trim(COALESCE(NEW.struck_reason, ''))) < 5 OR ${moved("record_id", "kind", "finding_id", "at", "ref", "detail", "until_on", "by_id", "recorded_at", "journal_id")}
BEGIN SELECT RAISE(ABORT, 'A step is never changed. It is struck out with a reason, and written again.'); END;
CREATE TRIGGER au_events_approved_stands BEFORE UPDATE OF struck_at ON au_events
WHEN OLD.kind = 'approved' OR (OLD.kind IN ('opening', 'closing', 'report') AND ${step("OLD.record_id", "approved")})
BEGIN SELECT RAISE(ABORT, 'The report was approved on it, so it stays.'); END;
-- AU-05: an audit opens only when it is planned, announced, prepared and led by somebody independent.
CREATE TRIGGER au_events_opening BEFORE INSERT ON au_events
WHEN NEW.kind = 'opening' AND ${typeOf("NEW.record_id")} <> 'inspection' AND (
  NOT ${team("NEW.record_id", "t.lead = 1")} OR ${team("NEW.record_id", "t.confirmed_at IS NULL")} OR NOT ${step("NEW.record_id", "notice")}
  OR EXISTS (SELECT 1 FROM au_audits a WHERE a.record_id = NEW.record_id AND (a.auditee_id IS NULL OR a.starts_on IS NULL OR length(trim(a.risks)) < 5 OR length(trim(a.sampling)) < 5 OR length(trim(a.agenda)) < 5 OR length(trim(a.checklist)) < 5
    OR (a.plan_id IS NOT NULL AND NOT ${approvedPlan("a.plan_id")}))))
BEGIN SELECT RAISE(ABORT, 'An audit opens when its plan is approved, the notice is sent, Part A is written and every auditor is independent.'); END;
-- AU-07: the report is approved by a Quality Approver who did not audit. For Quality's own processes the Chief Executive Officer accepts it.
CREATE TRIGGER au_events_approval BEFORE INSERT ON au_events
WHEN NEW.kind = 'approved' AND (NOT ${step("NEW.record_id", "report")} OR NEW.by_id = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR NOT ${approver("NEW.by_id")} OR ${team("NEW.record_id", "p.user_id = NEW.by_id")}
  OR (${typeOf("NEW.record_id")} <> 'inspection' AND ${areaOf("NEW.record_id", "department")} = 'QA' AND length(trim(NEW.ref)) < 3))
BEGIN SELECT RAISE(ABORT, 'A report is approved by a Quality Approver who did not audit, and for Quality itself by the Chief Executive Officer too.'); END;
CREATE TRIGGER au_findings_not_after_report BEFORE INSERT ON au_findings WHEN ${step("NEW.record_id", "approved")}
BEGIN SELECT RAISE(ABORT, ${REPORT_LOCK}); END;
CREATE TRIGGER au_findings_locked BEFORE UPDATE ON au_findings
WHEN OLD.closed_at IS NOT NULL OR ${moved("record_id", "no", "found_at", "by_id", "recorded_at")} OR (${step("OLD.record_id", "approved")} AND (${moved(...FOUND)}))
  OR (OLD.struck_at IS NOT NULL) OR (NEW.struck_at IS NOT NULL AND (NEW.struck_by IS NULL OR length(trim(COALESCE(NEW.struck_reason, ''))) < 5))
BEGIN SELECT RAISE(ABORT, ${REPORT_LOCK}); END;
-- AU-08: a finding is answered once its report is approved.
CREATE TRIGGER au_findings_answered BEFORE UPDATE ON au_findings
WHEN (${moved(...ANSWER, "closed_at")}) AND NOT ${step("OLD.record_id", "approved")}
BEGIN SELECT RAISE(ABORT, 'A finding is answered once its report is approved.'); END;
CREATE TRIGGER au_findings_covered BEFORE UPDATE OF covered_by ON au_findings
WHEN NEW.covered_by IS NOT NULL AND (NEW.covered_id IS NULL OR NOT ${approver("NEW.covered_id")} OR length(trim(NEW.covered_why)) < 5)
BEGIN SELECT RAISE(ABORT, 'A Quality Approver says that an open CAPA covers a finding, and why.'); END;
-- AU-09: a finding closes on its closed CAPA, a critical one after a follow-up audit too, and never by the person who answered it.
CREATE TRIGGER au_findings_closed BEFORE UPDATE OF closed_at ON au_findings
WHEN NEW.closed_at IS NOT NULL AND (NEW.answered_at IS NULL OR NEW.closed_by = NEW.answered_by OR NEW.closed_by IS (SELECT auditee_id FROM au_audits WHERE record_id = NEW.record_id)
  OR (NEW.grade <> 'recommendation' AND (NOT ${capa("NEW", "= 'closed'")} OR ${capa("NEW", "NOT IN ('closed', 'cancelled')")}))
  OR (NEW.grade = 'critical' AND NOT EXISTS (SELECT 1 FROM au_audits f JOIN qa_records q ON q.id = f.record_id WHERE f.follows_id = NEW.record_id AND q.state <> 'withdrawn' AND ${step("f.record_id", "approved")})))
BEGIN SELECT RAISE(ABORT, 'A finding closes when its CAPA is closed and, for a critical one, when a follow-up audit has checked it.'); END;
-- AU-09: what must be true before an audit closes, whatever the screen says.
CREATE TRIGGER qa_records_audit_done BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'audit' AND NEW.state = 'closed' AND (NOT ${step("NEW.id", "approved")} OR NOT ${step("NEW.id", "sent")}
  OR EXISTS (SELECT 1 FROM au_findings f WHERE f.record_id = NEW.id AND f.struck_at IS NULL AND f.closed_at IS NULL)
  OR (${typeOf("NEW.id")} = 'inspection' AND NOT ${step("NEW.id", "authority_answer")} AND EXISTS (SELECT 1 FROM au_findings f WHERE f.record_id = NEW.id AND f.struck_at IS NULL))
  OR (${areaOf("NEW.id", "pv")} = 1 AND NOT ${step("NEW.id", "qppv_report")}) OR (${areaOf("NEW.id", "kind")} = 'third' AND NOT ${step("NEW.id", "maker_report")})
  OR ${team("NEW.id", "p.user_id = NEW.closed_by")})
BEGIN SELECT RAISE(ABORT, 'An audit closes when its report was approved and sent, and every finding is closed with evidence.'); END;
-- AU-01: an audit that has begun goes on to its end.
CREATE TRIGGER qa_records_audit_withdrawn BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'audit' AND NEW.state = 'withdrawn' AND (${step("NEW.id", "opening")} OR (NOT ${approver("NEW.closed_by")} AND (SELECT a.plan_id IS NULL OR ${approvedPlan("a.plan_id")} FROM au_audits a WHERE a.record_id = NEW.id)))
BEGIN SELECT RAISE(ABORT, 'An audit is withdrawn by a Quality Approver, before its opening meeting.'); END;`;

export const AUDITS = `${TABLES}
${AUDIT_RULES}`;
