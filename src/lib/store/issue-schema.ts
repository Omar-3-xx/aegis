/**
 * Schema 8: the Issue Manager (IM-01 to IM-11). Every table starts with im_, because in AEGIS the word "issue" already
 * names a version of a document (the issues table). An issue here is a matter Quality follows to its end that has no log
 * of its own: a quality problem, a problem with a supplier or a service.
 *
 * What protects the record is written here as triggers, like everywhere else in AEGIS: a journal entry is never
 * changed, nothing is deleted, a finished action and a closed issue are locked, and only Quality clears what only
 * Quality may clear.
 */
export const ISSUE_MANAGER = `CREATE TABLE im_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('category', 'severity', 'product', 'status')),
  title TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(title)) >= 2),
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
  added_at TEXT NOT NULL,
  UNIQUE (kind, title)
);
CREATE TABLE im_action_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  title TEXT NOT NULL CHECK (length(trim(title)) >= 2),
  instructions TEXT NOT NULL CHECK (length(trim(instructions)) >= 5),
  days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 365),
  may_redirect INTEGER NOT NULL DEFAULT 1 CHECK (may_redirect IN (0, 1)),
  may_return INTEGER NOT NULL DEFAULT 0 CHECK (may_return IN (0, 1)),
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
  added_at TEXT NOT NULL
);
CREATE TABLE im_paths (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  title TEXT NOT NULL CHECK (length(trim(title)) >= 2),
  description TEXT NOT NULL DEFAULT '',
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
  added_at TEXT NOT NULL
);
CREATE TABLE im_path_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path_id INTEGER NOT NULL REFERENCES im_paths(id),
  seq INTEGER NOT NULL CHECK (seq BETWEEN 1 AND 99),
  action_type_id INTEGER NOT NULL REFERENCES im_action_types(id),
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('handler', 'raiser', 'manager', 'person')),
  owner_id INTEGER REFERENCES users(id),
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
  CHECK ((owner_kind = 'person') = (owner_id IS NOT NULL))
);
CREATE TABLE im_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) >= 2),
  about TEXT NOT NULL DEFAULT '',
  target_days INTEGER NOT NULL CHECK (target_days BETWEEN 1 AND 730),
  follow_days INTEGER NOT NULL CHECK (follow_days BETWEEN 1 AND 730),
  handler_id INTEGER NOT NULL REFERENCES users(id),
  priority TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
  path_id INTEGER REFERENCES im_paths(id),
  auto_start INTEGER NOT NULL DEFAULT 0 CHECK (auto_start IN (0, 1)),
  company TEXT NOT NULL CHECK (company IN ('no', 'optional', 'required')),
  raised_by TEXT NOT NULL CHECK (raised_by IN ('everyone', 'quality')),
  clears TEXT NOT NULL CHECK (clears IN ('approver', 'handler', 'auto')),
  lock_cleared INTEGER NOT NULL DEFAULT 1 CHECK (lock_cleared IN (0, 1)),
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
  added_at TEXT NOT NULL
);
CREATE TABLE im_fields (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id INTEGER NOT NULL REFERENCES im_types(id),
  label TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(label)) >= 2),
  kind TEXT NOT NULL CHECK (kind IN ('text', 'long', 'date', 'yes_no', 'choice')),
  choices TEXT NOT NULL DEFAULT '',
  needed TEXT NOT NULL CHECK (needed IN ('raise', 'clear', 'no')),
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
  added_at TEXT NOT NULL,
  UNIQUE (type_id, label)
);
CREATE TABLE im_companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) >= 2),
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
  added_at TEXT NOT NULL
);
CREATE TABLE im_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES im_companies(id),
  name TEXT NOT NULL CHECK (length(trim(name)) >= 2),
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
  added_at TEXT NOT NULL
);
CREATE TABLE im_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id INTEGER NOT NULL REFERENCES im_types(id),
  subject TEXT NOT NULL CHECK (length(trim(subject)) >= 3),
  details TEXT NOT NULL CHECK (length(trim(details)) >= 5),
  company_id INTEGER REFERENCES im_companies(id),
  contact_id INTEGER REFERENCES im_contacts(id),
  priority TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
  severity_id INTEGER REFERENCES im_lists(id),
  category_id INTEGER REFERENCES im_lists(id),
  product_id INTEGER REFERENCES im_lists(id),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'cleared', 'cancelled')),
  status_id INTEGER REFERENCES im_lists(id),
  raised_by INTEGER NOT NULL REFERENCES users(id),
  raised_at TEXT NOT NULL,
  handler_id INTEGER NOT NULL REFERENCES users(id),
  target_on TEXT NOT NULL,
  follow_up_on TEXT NOT NULL,
  path_id INTEGER REFERENCES im_paths(id),
  started_at TEXT,
  private INTEGER NOT NULL DEFAULT 0 CHECK (private IN (0, 1)),
  closed_at TEXT,
  closed_by INTEGER REFERENCES users(id),
  conclusion TEXT
);
CREATE INDEX im_issues_by_state ON im_issues(state, target_on);
CREATE TABLE im_values (
  issue_id INTEGER NOT NULL REFERENCES im_issues(id),
  field_id INTEGER NOT NULL REFERENCES im_fields(id),
  value TEXT NOT NULL,
  PRIMARY KEY (issue_id, field_id)
);
CREATE TABLE im_journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES im_issues(id),
  no INTEGER NOT NULL,
  comment TEXT NOT NULL CHECK (length(trim(comment)) >= 2),
  detail TEXT NOT NULL DEFAULT '',
  by_id INTEGER REFERENCES users(id),
  by_name TEXT NOT NULL,
  passed_to INTEGER REFERENCES users(id),
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  handler_id INTEGER NOT NULL REFERENCES users(id),
  UNIQUE (issue_id, no)
);
CREATE TABLE im_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES im_issues(id),
  seq INTEGER NOT NULL CHECK (seq BETWEEN 1 AND 99),
  action_type_id INTEGER NOT NULL REFERENCES im_action_types(id),
  title TEXT NOT NULL,
  instructions TEXT NOT NULL,
  days INTEGER NOT NULL,
  may_redirect INTEGER NOT NULL,
  may_return INTEGER NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'issued', 'done', 'returned', 'withdrawn')),
  issued_at TEXT,
  due_on TEXT,
  ended_at TEXT,
  result TEXT
);
CREATE INDEX im_actions_by_issue ON im_actions(issue_id, seq);
CREATE INDEX im_actions_by_owner ON im_actions(owner_id, status);
CREATE TABLE im_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES im_issues(id),
  journal_id INTEGER REFERENCES im_journal(id),
  title TEXT NOT NULL CHECK (length(trim(title)) >= 2),
  sha256 TEXT REFERENCES files(sha256),
  url TEXT,
  document_id INTEGER REFERENCES documents(id),
  added_by INTEGER NOT NULL REFERENCES users(id),
  added_at TEXT NOT NULL,
  CHECK ((sha256 IS NOT NULL) + (url IS NOT NULL) + (document_id IS NOT NULL) = 1)
);
CREATE INDEX im_documents_by_issue ON im_documents(issue_id);
CREATE TABLE im_areas (
  issue_id INTEGER NOT NULL REFERENCES im_issues(id),
  department TEXT NOT NULL REFERENCES departments(code),
  added_at TEXT NOT NULL,
  PRIMARY KEY (issue_id, department)
);
CREATE TABLE im_people (
  issue_id INTEGER NOT NULL REFERENCES im_issues(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  added_at TEXT NOT NULL,
  PRIMARY KEY (issue_id, user_id)
);
CREATE TABLE im_favourites (
  user_id INTEGER NOT NULL REFERENCES users(id),
  issue_id INTEGER NOT NULL REFERENCES im_issues(id),
  added_at TEXT NOT NULL,
  PRIMARY KEY (user_id, issue_id)
);
${["im_lists", "im_action_types", "im_paths", "im_path_steps", "im_types", "im_fields", "im_companies", "im_contacts", "im_issues", "im_values", "im_journal", "im_actions", "im_documents"]
  .map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, 'A record of the Issue Manager is never deleted.'); END;`)
  .join("\n")}
-- IM-04: a journal entry, and a document attached to an issue, is never changed.
CREATE TRIGGER im_journal_no_change BEFORE UPDATE ON im_journal
BEGIN SELECT RAISE(ABORT, 'A journal entry is never changed. Write a new one.'); END;
CREATE TRIGGER im_documents_no_change BEFORE UPDATE ON im_documents
BEGIN SELECT RAISE(ABORT, 'A document attached to an issue is never changed.'); END;
-- IM-03: who raised an issue, when and as which type never changes.
CREATE TRIGGER im_issues_origin_locked BEFORE UPDATE ON im_issues
WHEN NEW.id IS NOT OLD.id OR NEW.type_id IS NOT OLD.type_id OR NEW.raised_by IS NOT OLD.raised_by OR NEW.raised_at IS NOT OLD.raised_at
BEGIN SELECT RAISE(ABORT, 'Who raised an issue, when and as which type never changes.'); END;
-- IM-06: a closed issue is locked. It can be opened again, with everything that was written in it as it was; only who may see it can still change.
CREATE TRIGGER im_issues_closed_locked BEFORE UPDATE ON im_issues
WHEN OLD.state <> 'open' AND (
  NEW.state NOT IN (OLD.state, 'open')
  OR NEW.subject IS NOT OLD.subject OR NEW.details IS NOT OLD.details OR NEW.company_id IS NOT OLD.company_id OR NEW.contact_id IS NOT OLD.contact_id
  OR NEW.priority IS NOT OLD.priority OR NEW.severity_id IS NOT OLD.severity_id OR NEW.category_id IS NOT OLD.category_id OR NEW.product_id IS NOT OLD.product_id
  OR NEW.handler_id IS NOT OLD.handler_id OR NEW.path_id IS NOT OLD.path_id
  OR (NEW.state = OLD.state AND (NEW.status_id IS NOT OLD.status_id OR NEW.target_on IS NOT OLD.target_on OR NEW.follow_up_on IS NOT OLD.follow_up_on
    OR NEW.started_at IS NOT OLD.started_at OR NEW.closed_at IS NOT OLD.closed_at OR NEW.closed_by IS NOT OLD.closed_by OR NEW.conclusion IS NOT OLD.conclusion))
)
BEGIN SELECT RAISE(ABORT, 'A closed issue is locked. Open it again first, with a reason.'); END;
CREATE TRIGGER im_issues_closing_needs BEFORE UPDATE OF state ON im_issues
WHEN OLD.state = 'open' AND NEW.state <> 'open' AND (
  NEW.closed_at IS NULL OR length(trim(COALESCE(NEW.conclusion, ''))) < 5
  OR EXISTS (SELECT 1 FROM im_actions a WHERE a.issue_id = NEW.id AND a.status IN ('waiting', 'issued'))
)
BEGIN SELECT RAISE(ABORT, 'An issue closes with its conclusion, and with no action left open.'); END;
-- IM-06: where the type is Quality's to clear, a Quality Approver closes it (cleared or cancelled), never a person who handled it. The journal keeps
-- who handled it at each entry, so passing it on just before closing it does not help.
CREATE TRIGGER im_issues_closed_by_quality BEFORE UPDATE OF state ON im_issues
WHEN NEW.state <> 'open' AND OLD.state = 'open' AND (SELECT clears FROM im_types WHERE id = NEW.type_id) = 'approver' AND (
  NEW.closed_by IS NULL OR NEW.closed_by = NEW.handler_id
  OR EXISTS (SELECT 1 FROM im_journal j WHERE j.issue_id = NEW.id AND j.handler_id = NEW.closed_by)
  OR NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = NEW.closed_by AND r.role = 'quality_approver')
)
BEGIN SELECT RAISE(ABORT, 'This issue is closed by a Quality Approver who did not handle it.'); END;
-- IM-05: an action that has ended is locked, and its work is never taken over without trace.
CREATE TRIGGER im_actions_ended_locked BEFORE UPDATE ON im_actions
WHEN OLD.status IN ('done', 'returned', 'withdrawn') OR NEW.issue_id IS NOT OLD.issue_id OR NEW.seq IS NOT OLD.seq OR NEW.title IS NOT OLD.title OR NEW.instructions IS NOT OLD.instructions
BEGIN SELECT RAISE(ABORT, 'A finished action is never changed.'); END;
CREATE TRIGGER im_actions_end_needs BEFORE UPDATE OF status ON im_actions
WHEN NEW.status IN ('done', 'returned', 'withdrawn') AND (NEW.ended_at IS NULL OR length(trim(COALESCE(NEW.result, ''))) < 2 OR (NEW.status <> 'withdrawn' AND OLD.status <> 'issued'))
BEGIN SELECT RAISE(ABORT, 'An action ends with its result, and only once it has been issued.'); END;
CREATE TRIGGER im_actions_open_issue BEFORE INSERT ON im_actions
WHEN (SELECT state FROM im_issues WHERE id = NEW.issue_id) <> 'open'
BEGIN SELECT RAISE(ABORT, 'A closed issue is locked. Open it again first, with a reason.'); END;
CREATE TRIGGER im_values_open_issue BEFORE INSERT ON im_values
WHEN (SELECT state FROM im_issues WHERE id = NEW.issue_id) <> 'open'
BEGIN SELECT RAISE(ABORT, 'A closed issue is locked. Open it again first, with a reason.'); END;
CREATE TRIGGER im_values_open_issue_change BEFORE UPDATE ON im_values
WHEN NEW.issue_id IS NOT OLD.issue_id OR NEW.field_id IS NOT OLD.field_id OR (SELECT state FROM im_issues WHERE id = NEW.issue_id) <> 'open'
BEGIN SELECT RAISE(ABORT, 'A closed issue is locked. Open it again first, with a reason.'); END;
-- IM-02: what a question asked never changes once an issue could have answered it. Retire it and add the new one.
CREATE TRIGGER im_fields_locked BEFORE UPDATE ON im_fields
WHEN NEW.type_id IS NOT OLD.type_id OR NEW.label IS NOT OLD.label OR NEW.kind IS NOT OLD.kind OR NEW.choices IS NOT OLD.choices OR NEW.needed IS NOT OLD.needed
BEGIN SELECT RAISE(ABORT, 'A field is never changed. Retire it and add a new one.'); END;
CREATE TRIGGER im_lists_locked BEFORE UPDATE ON im_lists
WHEN NEW.kind IS NOT OLD.kind OR NEW.title IS NOT OLD.title
BEGIN SELECT RAISE(ABORT, 'A list entry is never renamed. Retire it and add a new one.'); END;`;

export const ISSUE_TABLES = [
  "im_lists", "im_action_types", "im_paths", "im_path_steps", "im_types", "im_fields", "im_companies", "im_contacts", "im_issues", "im_values", "im_journal", "im_actions", "im_documents",
  "im_areas", "im_people", "im_favourites",
] as const;

/**
 * Schema 21: the ease-of-use audit of 19 December 2026. An issue is numbered like every other record, ISS-2026-001, the
 * next of its year on the Cairo calendar, given when it is raised and never changed. An issue already in the store takes
 * its number in the order it was raised in its year; nothing else of it is touched.
 */
export const ISSUE_NUMBERS = `ALTER TABLE im_issues ADD COLUMN number TEXT;
UPDATE im_issues SET number = 'ISS-' || strftime('%Y', raised_at, '+2 hours') || '-' || printf('%03d',
  (SELECT COUNT(*) FROM im_issues j WHERE strftime('%Y', j.raised_at, '+2 hours') = strftime('%Y', im_issues.raised_at, '+2 hours') AND j.id <= im_issues.id));
CREATE UNIQUE INDEX im_issues_by_number ON im_issues(number COLLATE NOCASE);
-- IM-03: an issue is raised with its number, and its number never changes.
CREATE TRIGGER im_issues_numbered BEFORE INSERT ON im_issues
WHEN NEW.number IS NULL OR NEW.number NOT GLOB 'ISS-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9]*'
BEGIN SELECT RAISE(ABORT, 'An issue is raised with its number, like ISS-2026-001.'); END;
CREATE TRIGGER im_issues_number_locked BEFORE UPDATE ON im_issues
WHEN NEW.number IS NOT OLD.number
BEGIN SELECT RAISE(ABORT, 'The number of an issue never changes.'); END;`;
