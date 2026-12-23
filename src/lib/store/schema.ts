import { ACCESS_REVIEWS } from "./access-review-schema.ts";
import { CALENDAR } from "./calendar-schema.ts";
import { AUDIT_RULES, AUDITS } from "./audit-schema.ts";
import { COMPLAINT_RULES, COMPLAINTS } from "./complaint-schema.ts";
import { COPIES } from "./copy-schema.ts";
import { ISSUE_MANAGER, ISSUE_NUMBERS } from "./issue-schema.ts";
import { DEVIATION_RULES, DEVIATIONS, DEVIATIONS_FOUND_IN_CAIRO } from "./deviation-schema.ts";
import { HANDS, HANDS_17, replaceTriggers } from "./hands-schema.ts";
import { QUALITY_RECORDS, QUALITY_RECORDS_9, QUALITY_WITH_RECALLS, qualityWithAudits, qualityWithComplaints, qualityWithDeviations, qualityWithReleases } from "./quality-schema.ts";
import { RECALL_RULES, RECALLS } from "./recall-schema.ts";
import { RELEASE_RULES, RELEASES } from "./release-schema.ts";
import { HELD_THEN_EFFECTIVE, reviewedIsApproved } from "./review-schema.ts";
import { SEALS } from "./seal-schema.ts";
import { TRAINING_TESTS } from "./test-schema.ts";
import { MESSAGES } from "./message-schema.ts";
import { PV_ROLES, REPORTS, userRolesTable } from "./report-schema.ts";
import { NOTES } from "./note-schema.ts";
import { TEST_WRITERS, WRITERS_SO_FAR } from "./writer-schema.ts";
import { PASSES } from "./pass-schema.ts";
import { MONTHS_AND_FILES } from "./month-schema.ts";
import { REQUESTS } from "./request-schema.ts";
import { SMALL_PATH } from "./small-path-schema.ts";
import { WRITING } from "./writing-schema.ts";

/**
 * The AEGIS schema. Times are ISO strings in UTC (GEN-03); calendar dates (effective, due, review) are
 * YYYY-MM-DD on the Cairo calendar. Every rule that protects the record is ALSO a trigger here, so it holds
 * against a direct edit of the file, not only through the application.
 */
export const SCHEMA_VERSION = 33;

export const ROLES = [
  "system_admin",
  "document_controller",
  "quality_approver",
  "reviewer",
  "employee",
  "inspector",
  ...PV_ROLES,
] as const;

/** AC-08(b), said again when the table of roles is rebuilt. */
const ADMIN_NOT_APPROVER = `CREATE TRIGGER roles_admin_not_approver BEFORE INSERT ON user_roles
WHEN (NEW.role = 'quality_approver' AND EXISTS (SELECT 1 FROM user_roles WHERE user_id = NEW.user_id AND role = 'system_admin'))
  OR (NEW.role = 'system_admin' AND EXISTS (SELECT 1 FROM user_roles WHERE user_id = NEW.user_id AND role = 'quality_approver'))
BEGIN SELECT RAISE(ABORT, 'A System Administrator cannot also be a Quality Approver.'); END;`;

/**
 * DC-07, DC-18 and DC-19: the approval lock. `withEffectiveCopy` is the lock since schema 6; migration 2 keeps the
 * text it was written with, so an old store passes through every step exactly as it did. `whenHeld` is the lock since
 * schema 24: the one case in which the effective date moves on (DC-35).
 */
const lockedAfterApproval = (withEffectiveCopy: boolean, whenHeld = "") => `-- DC-07: once approved, the issue's file, its signed scan, approver and dates are fixed for ever.
-- DC-18: its Word source may be added once after approval, but never replaced or removed.${withEffectiveCopy ? `
-- DC-19: its Effective copy (the SOP paper made again from the approved text) may be added once, never replaced.` : ""}
CREATE TRIGGER issues_locked_after_approval BEFORE UPDATE ON issues
WHEN OLD.status IN ('approved', 'effective', 'obsolete', 'cancelled') AND (
  NEW.file_sha256 IS NOT OLD.file_sha256 OR NEW.scan_sha256 IS NOT OLD.scan_sha256
  OR NEW.approver_id IS NOT OLD.approver_id OR NEW.approved_on IS NOT OLD.approved_on
  OR NEW.issue_date IS NOT OLD.issue_date OR ${whenHeld ? `(NEW.effective_date IS NOT OLD.effective_date AND NOT ${whenHeld})` : "NEW.effective_date IS NOT OLD.effective_date"}
  OR NEW.author_id IS NOT OLD.author_id OR NEW.issue_no IS NOT OLD.issue_no OR NEW.document_id IS NOT OLD.document_id
  OR NEW.change_summary IS NOT OLD.change_summary
  OR (OLD.word_sha256 IS NOT NULL AND NEW.word_sha256 IS NOT OLD.word_sha256)${withEffectiveCopy ? `
  OR (OLD.effective_sha256 IS NOT NULL AND NEW.effective_sha256 IS NOT OLD.effective_sha256${whenHeld ? ` AND NOT (NEW.effective_sha256 IS NULL AND ${whenHeld})` : ""})` : ""}
)
BEGIN SELECT RAISE(ABORT, 'An approved issue is locked. Any correction needs a new issue.'); END;`;
const LOCKED_AFTER_APPROVAL = lockedAfterApproval(true);
/** Schema 24, DC-31 to DC-35: what was reviewed is what is approved. */
export const REVIEWED_IS_APPROVED = reviewedIsApproved(lockedAfterApproval(true, HELD_THEN_EFFECTIVE));

/** DC-19: an Effective copy exists only for an approved issue; a draft's paper is its draft file, nothing else. */
const EFFECTIVE_COPY_AFTER_APPROVAL = `CREATE TRIGGER issues_effective_copy_after_approval BEFORE UPDATE OF effective_sha256 ON issues
WHEN NEW.effective_sha256 IS NOT NULL AND OLD.status NOT IN ('approved', 'effective')
BEGIN SELECT RAISE(ABORT, 'The Effective copy is made only once the issue is approved.'); END;`;

/**
 * DC-02: the kinds of controlled document. Report (category R, QAR001) and Appendix (a numbered annex of a manual,
 * SOP or policy, QAM001-A1) came in schema 4.
 */
export const DOC_TYPES = ["SOP", "Form", "Policy", "Manual", "Report", "Appendix"] as const;

/** The documents table, written once and used by the schema and by migration 4, which rebuilds it. */
function documentsTable(name: string): string {
  return `CREATE TABLE ${name} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN (${DOC_TYPES.map((t) => `'${t}'`).join(", ")})),
  department TEXT NOT NULL REFERENCES departments(code),
  parent_id INTEGER REFERENCES documents(id),
  seq INTEGER NOT NULL,
  process_owner TEXT NOT NULL,
  retention_class TEXT NOT NULL CHECK (retention_class IN ('pv_data', 'pv_document', 'patient', 'standard')),
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);`;
}

/** RT-02 and DC-03: the two triggers on the documents table, put back unchanged when migration 4 rebuilds it. */
const DOCUMENTS_NO_DELETE = `CREATE TRIGGER documents_no_delete BEFORE DELETE ON documents
BEGIN SELECT RAISE(ABORT, 'A document is never deleted.'); END;`;
const DOCUMENTS_CODE_LOCKED = `-- DC-03: a code, once given, is never changed and never given again (UNIQUE above; documents are never deleted).
CREATE TRIGGER documents_code_locked BEFORE UPDATE OF code, department, type, parent_id, seq ON documents
BEGIN SELECT RAISE(ABORT, 'A document code never changes.'); END;`;

const DOCUMENT_COLUMNS = "id, code, title, type, department, parent_id, seq, process_owner, retention_class, cancelled, created_at";

/**
 * The training table, written once and used by the schema and by migration 5, which rebuilds it to add the kind
 * "plan" (a session of the Annual Training Plan, TR-12) and the plan item it came from.
 */
function trainingTable(name: string): string {
  return `CREATE TABLE ${name} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  document_id INTEGER REFERENCES documents(id),
  issue_id INTEGER REFERENCES issues(id),
  kind TEXT NOT NULL CHECK (kind IN ('issue', 'induction', 'joiner', 'mover', 'refresher', 'external', 'correction', 'plan')),
  title TEXT NOT NULL,
  assigned_at TEXT NOT NULL,
  due_on TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'done', 'superseded')),
  done_at TEXT,
  statement TEXT,
  score INTEGER,
  passed INTEGER,
  file_sha256 TEXT REFERENCES files(sha256),
  corrects_id INTEGER REFERENCES training(id),
  reason TEXT,
  plan_item_id INTEGER REFERENCES plan_items(id)
);`;
}

const TRAINING_COLUMNS = "id, user_id, document_id, issue_id, kind, title, assigned_at, due_on, status, done_at, statement, score, passed, file_sha256, corrects_id, reason";

const TRAINING_INDEXES = `CREATE INDEX training_by_user ON training(user_id, status);
CREATE INDEX training_by_plan_item ON training(plan_item_id) WHERE plan_item_id IS NOT NULL;`;

/** RT-02 and TR-10: the two triggers on the training table, put back unchanged when migration 5 rebuilds it. */
const TRAINING_NO_DELETE = `CREATE TRIGGER training_no_delete BEFORE DELETE ON training
BEGIN SELECT RAISE(ABORT, 'A training record is never deleted.'); END;`;
const TRAINING_DONE_LOCKED = `-- TR-10: a completed training record is never changed; a correction is a new entry.
CREATE TRIGGER training_done_locked BEFORE UPDATE ON training
WHEN OLD.status = 'done'
BEGIN SELECT RAISE(ABORT, 'A completed training record is never changed. Record a correction instead.'); END;`;
/** TR-10, since schema 19: a withdrawn (superseded) training record is never changed either, so it is never set to done. */
export const TRAINING_SUPERSEDED_LOCKED = `-- TR-10: a superseded training record is never changed; training given again is a new entry.
CREATE TRIGGER training_superseded_locked BEFORE UPDATE ON training
WHEN OLD.status = 'superseded'
BEGIN SELECT RAISE(ABORT, 'A superseded training record is never changed. Assign the training again instead.'); END;`;

/**
 * TR-12: the Annual Training Plan (form QAS002-F08). One plan a year for the whole company or for one department
 * (scope '' is company-wide), with its items: topic, target job title ('' is everyone in scope), trainer, method
 * (1 reading, 2 OJT, 3 classroom, 4 e-learning, 5 external), planned month and the day it was held.
 */
export const TRAINING_PLANS = `CREATE TABLE training_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  scope TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'closed')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  revised_on TEXT,
  prepared_by INTEGER NOT NULL REFERENCES users(id),
  prepared_at TEXT NOT NULL,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  approval_statement TEXT,
  closed_by INTEGER REFERENCES users(id),
  closed_at TEXT,
  closing_note TEXT,
  UNIQUE (year, scope)
);

CREATE TABLE plan_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES training_plans(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  topic TEXT NOT NULL CHECK (length(trim(topic)) >= 3),
  target TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  trainer TEXT NOT NULL DEFAULT '',
  method INTEGER CHECK (method BETWEEN 1 AND 5),
  planned_month TEXT CHECK (planned_month IS NULL OR planned_month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  planned_on TEXT,
  held_on TEXT,
  held_note TEXT,
  held_file_sha256 TEXT REFERENCES files(sha256),
  recorded_by INTEGER REFERENCES users(id),
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
  cancel_reason TEXT,
  UNIQUE (plan_id, no)
);`;

export const TRAINING_PLAN_RULES = `-- TR-12: a plan and its items are never deleted; an item that is not held is cancelled with a reason.
CREATE TRIGGER training_plans_no_delete BEFORE DELETE ON training_plans
BEGIN SELECT RAISE(ABORT, 'A training plan is never deleted.'); END;
CREATE TRIGGER plan_items_no_delete BEFORE DELETE ON plan_items
BEGIN SELECT RAISE(ABORT, 'A training plan item is never deleted. Cancel it with a reason.'); END;
-- TR-12: a plan moves draft, approved, closed, and never back; it is approved by someone who did not prepare it.
CREATE TRIGGER training_plans_status_path BEFORE UPDATE OF status ON training_plans
WHEN NOT (NEW.status = OLD.status OR (OLD.status = 'draft' AND NEW.status = 'approved') OR (OLD.status = 'approved' AND NEW.status = 'closed'))
BEGIN SELECT RAISE(ABORT, 'That change of plan status is not allowed.'); END;
CREATE TRIGGER training_plans_approver BEFORE UPDATE OF status ON training_plans
WHEN NEW.status = 'approved' AND OLD.status = 'draft' AND (NEW.approved_by IS NULL OR NEW.approved_by = NEW.prepared_by)
BEGIN SELECT RAISE(ABORT, 'A plan is approved by someone who did not prepare it.'); END;
-- TR-12: a closed plan, and its approval, are fixed for ever.
CREATE TRIGGER training_plans_locked BEFORE UPDATE ON training_plans
WHEN OLD.status = 'closed' OR (OLD.status = 'approved' AND (
  NEW.approved_by IS NOT OLD.approved_by OR NEW.approved_at IS NOT OLD.approved_at OR NEW.approval_statement IS NOT OLD.approval_statement
  OR NEW.prepared_by IS NOT OLD.prepared_by OR NEW.year IS NOT OLD.year OR NEW.scope IS NOT OLD.scope OR NEW.revision < OLD.revision))
BEGIN SELECT RAISE(ABORT, 'An approved training plan is locked. Revise its items instead.'); END;
-- TR-12: an item that was held or cancelled is never changed, and nothing changes in a closed plan.
CREATE TRIGGER plan_items_locked BEFORE UPDATE ON plan_items
WHEN OLD.held_on IS NOT NULL OR OLD.cancelled = 1 OR (SELECT status FROM training_plans WHERE id = OLD.plan_id) = 'closed'
BEGIN SELECT RAISE(ABORT, 'This plan item is closed and cannot be changed.'); END;
CREATE TRIGGER plan_items_closed_plan BEFORE INSERT ON plan_items
WHEN (SELECT status FROM training_plans WHERE id = NEW.plan_id) = 'closed'
BEGIN SELECT RAISE(ABORT, 'A closed plan takes no new items.'); END;`;

/**
 * DC-19: the text of an SOP written in AEGIS. Each save is a new row, so every saved version stays; the paper and
 * its PDF are made from the latest. A text is saved only while its issue is Draft or In Review, and never changed
 * or deleted.
 */
const SOP_TEXTS = `CREATE TABLE sop_texts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  content TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  saved_by INTEGER NOT NULL REFERENCES users(id),
  saved_at TEXT NOT NULL
);
CREATE INDEX sop_texts_issue ON sop_texts(issue_id, id);
CREATE TRIGGER sop_texts_no_change BEFORE UPDATE ON sop_texts
BEGIN SELECT RAISE(ABORT, 'A saved SOP text is never changed. Save a new version instead.'); END;
CREATE TRIGGER sop_texts_no_delete BEFORE DELETE ON sop_texts
BEGIN SELECT RAISE(ABORT, 'A saved SOP text is never deleted.'); END;
CREATE TRIGGER sop_texts_open_issue_only BEFORE INSERT ON sop_texts
WHEN (SELECT status FROM issues WHERE id = NEW.issue_id) NOT IN ('draft', 'in_review')
BEGIN SELECT RAISE(ABORT, 'An approved issue is locked. Any correction needs a new issue.'); END;`;

/**
 * NV-01 to NV-10: the Navigator. Folders of Document Control's own, the documents linked into them, broadcasts and
 * feedback are records: never deleted, and every change to them is in the audit trail. Favourites, quick links, recently
 * viewed documents, saved searches, reminders and cleared notices are a person's own shortcuts, not records.
 * file_texts holds the words of a stored PDF for the search: it is made from the file and can be made again at any time.
 */
export const NAVIGATOR = `CREATE TABLE nav_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER REFERENCES nav_folders(id),
  department TEXT REFERENCES departments(code),
  name TEXT NOT NULL CHECK (length(trim(name)) >= 2),
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
  created_at TEXT NOT NULL,
  CHECK (parent_id IS NULL OR department IS NULL)
);
CREATE TABLE nav_folder_access (
  folder_id INTEGER NOT NULL REFERENCES nav_folders(id),
  kind TEXT NOT NULL CHECK (kind IN ('role', 'job_title')),
  value TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (folder_id, kind, value)
);
CREATE TABLE nav_links (
  folder_id INTEGER NOT NULL REFERENCES nav_folders(id),
  document_id INTEGER NOT NULL REFERENCES documents(id),
  added_at TEXT NOT NULL,
  PRIMARY KEY (folder_id, document_id)
);
CREATE TABLE nav_quick_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  target TEXT NOT NULL,
  added_at TEXT NOT NULL
);
CREATE UNIQUE INDEX nav_quick_links_once ON nav_quick_links(COALESCE(user_id, 0), target);
CREATE TABLE nav_favourites (
  user_id INTEGER NOT NULL REFERENCES users(id),
  document_id INTEGER NOT NULL REFERENCES documents(id),
  added_at TEXT NOT NULL,
  PRIMARY KEY (user_id, document_id)
);
CREATE TABLE nav_recent (
  user_id INTEGER NOT NULL REFERENCES users(id),
  document_id INTEGER NOT NULL REFERENCES documents(id),
  viewed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, document_id)
);
CREATE TABLE saved_searches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL COLLATE NOCASE,
  query TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  UNIQUE (user_id, name)
);
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  due_on TEXT NOT NULL,
  created_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE TABLE cleared_notices (
  user_id INTEGER NOT NULL REFERENCES users(id),
  notice TEXT NOT NULL,
  cleared_at TEXT NOT NULL,
  PRIMARY KEY (user_id, notice)
);
CREATE TABLE broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message TEXT NOT NULL CHECK (length(trim(message)) >= 3),
  show_from TEXT NOT NULL,
  show_to TEXT NOT NULL,
  set_by INTEGER NOT NULL REFERENCES users(id),
  set_at TEXT NOT NULL,
  withdrawn_at TEXT
);
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  from_user_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT NOT NULL CHECK (length(trim(message)) >= 3),
  given_at TEXT NOT NULL,
  due_on TEXT NOT NULL,
  answer TEXT,
  answered_by INTEGER REFERENCES users(id),
  answered_at TEXT
);
CREATE TABLE file_texts (
  sha256 TEXT PRIMARY KEY REFERENCES files(sha256),
  content TEXT NOT NULL,
  made_at TEXT NOT NULL
);
CREATE TRIGGER nav_folders_no_delete BEFORE DELETE ON nav_folders
BEGIN SELECT RAISE(ABORT, 'A folder is removed with a reason, never deleted.'); END;
CREATE TRIGGER broadcasts_no_delete BEFORE DELETE ON broadcasts
BEGIN SELECT RAISE(ABORT, 'A broadcast is withdrawn, never deleted.'); END;
CREATE TRIGGER broadcasts_locked BEFORE UPDATE ON broadcasts
WHEN NEW.message IS NOT OLD.message OR NEW.show_from IS NOT OLD.show_from OR NEW.show_to IS NOT OLD.show_to
  OR NEW.set_by IS NOT OLD.set_by OR NEW.set_at IS NOT OLD.set_at OR OLD.withdrawn_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'A broadcast is never changed. Withdraw it and write a new one.'); END;
CREATE TRIGGER feedback_no_delete BEFORE DELETE ON feedback
BEGIN SELECT RAISE(ABORT, 'Feedback is never deleted.'); END;
CREATE TRIGGER feedback_locked BEFORE UPDATE ON feedback
WHEN OLD.answered_at IS NOT NULL OR NEW.message IS NOT OLD.message OR NEW.from_user_id IS NOT OLD.from_user_id
  OR NEW.given_at IS NOT OLD.given_at OR NEW.document_id IS NOT OLD.document_id OR NEW.issue_id IS NOT OLD.issue_id
BEGIN SELECT RAISE(ABORT, 'Feedback and its answer are never changed.'); END;`;

export const SCHEMA = `
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE releases (
  version TEXT PRIMARY KEY,
  released_on TEXT NOT NULL,
  change_ref TEXT NOT NULL,
  notes TEXT NOT NULL
);

CREATE TABLE departments (
  code TEXT PRIMARY KEY CHECK (length(code) = 2 AND code = upper(code)),
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hr_id TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  email TEXT COLLATE NOCASE,
  job_title TEXT NOT NULL DEFAULT '',
  department TEXT,
  manager_hr_id TEXT COLLATE NOCASE,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  joined_on TEXT,
  left_on TEXT,
  password_hash TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  totp_secret TEXT,
  totp_last_step INTEGER,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  last_sign_in_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX users_email ON users(email) WHERE email IS NOT NULL;

${userRolesTable("user_roles", ROLES)}

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  stage TEXT NOT NULL CHECK (stage IN ('password', 'full')),
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE TABLE setup_codes (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE files (
  sha256 TEXT PRIMARY KEY CHECK (length(sha256) = 64),
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime TEXT NOT NULL,
  stored_at TEXT NOT NULL
);

${documentsTable("documents")}

CREATE TABLE issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  issue_no INTEGER NOT NULL CHECK (issue_no >= 1),
  status TEXT NOT NULL CHECK (status IN ('draft', 'in_review', 'approved', 'effective', 'obsolete', 'cancelled')),
  author_id INTEGER NOT NULL REFERENCES users(id),
  change_summary TEXT NOT NULL,
  file_sha256 TEXT REFERENCES files(sha256),
  scan_sha256 TEXT REFERENCES files(sha256),
  word_sha256 TEXT REFERENCES files(sha256),
  effective_sha256 TEXT REFERENCES files(sha256),
  approver_id INTEGER REFERENCES users(id),
  approved_on TEXT,
  approval_recorded_by INTEGER REFERENCES users(id),
  issue_date TEXT,
  effective_date TEXT,
  next_review_date TEXT,
  last_reviewed_on TEXT,
  obsolete_on TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (document_id, issue_no)
);
CREATE UNIQUE INDEX one_effective_issue ON issues(document_id) WHERE status = 'effective';
CREATE UNIQUE INDEX one_open_issue ON issues(document_id) WHERE status IN ('draft', 'in_review', 'approved');

CREATE TABLE reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  round INTEGER NOT NULL,
  reviewer_id INTEGER NOT NULL REFERENCES users(id),
  assigned_at TEXT NOT NULL,
  due_on TEXT NOT NULL,
  responded_at TEXT,
  outcome TEXT CHECK (outcome IN ('no_comments', 'comments')),
  comments TEXT,
  UNIQUE (issue_id, round, reviewer_id)
);

CREATE TABLE matrix (
  job_title TEXT NOT NULL COLLATE NOCASE,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  added_at TEXT NOT NULL,
  PRIMARY KEY (job_title, document_id)
);

${TRAINING_PLANS}
${trainingTable("training")}
${TRAINING_INDEXES}

CREATE TABLE staff_reads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  source TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('applied', 'no_change', 'held', 'failed', 'released', 'discarded')),
  total INTEGER NOT NULL DEFAULT 0,
  joiners INTEGER NOT NULL DEFAULT 0,
  movers INTEGER NOT NULL DEFAULT 0,
  leavers INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT '',
  payload TEXT,
  decided_by INTEGER REFERENCES users(id)
);

CREATE TABLE staff_snapshot (
  hr_key TEXT PRIMARY KEY,
  record TEXT NOT NULL
);

CREATE TABLE audit_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_id INTEGER,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_ref TEXT NOT NULL,
  summary TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE
);
CREATE INDEX audit_by_entity ON audit_events(entity, entity_ref);
CREATE INDEX audit_by_actor ON audit_events(actor_id);

CREATE TABLE audit_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reviewer_id INTEGER NOT NULL REFERENCES users(id),
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  outcome TEXT NOT NULL,
  reviewed_at TEXT NOT NULL
);

CREATE TABLE restore_tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  backup_name TEXT NOT NULL,
  chain_ok INTEGER NOT NULL,
  files_ok INTEGER NOT NULL,
  counts_ok INTEGER NOT NULL,
  passed INTEGER NOT NULL,
  detail TEXT NOT NULL
);

CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_user_id INTEGER NOT NULL REFERENCES users(id),
  about_user_id INTEGER REFERENCES users(id),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sent_at TEXT
);

-- AT-02: the audit trail is append-only, for every user and for a direct edit of the file.
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'An audit record can never be changed.'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'An audit record can never be deleted.'); END;
CREATE TRIGGER audit_reviews_no_change BEFORE UPDATE ON audit_reviews
BEGIN SELECT RAISE(ABORT, 'An audit review record can never be changed.'); END;
CREATE TRIGGER audit_reviews_no_delete BEFORE DELETE ON audit_reviews
BEGIN SELECT RAISE(ABORT, 'An audit review record can never be deleted.'); END;
CREATE TRIGGER restore_tests_no_change BEFORE UPDATE ON restore_tests
BEGIN SELECT RAISE(ABORT, 'Restore-test evidence can never be changed.'); END;
CREATE TRIGGER restore_tests_no_delete BEFORE DELETE ON restore_tests
BEGIN SELECT RAISE(ABORT, 'Restore-test evidence can never be deleted.'); END;

-- RT-02: nothing GxP is ever deleted in release 1.
CREATE TRIGGER users_no_delete BEFORE DELETE ON users
BEGIN SELECT RAISE(ABORT, 'A user is disabled, never deleted.'); END;
${DOCUMENTS_NO_DELETE}
CREATE TRIGGER issues_no_delete BEFORE DELETE ON issues
BEGIN SELECT RAISE(ABORT, 'A document issue is never deleted.'); END;
CREATE TRIGGER reviews_no_delete BEFORE DELETE ON reviews
BEGIN SELECT RAISE(ABORT, 'A review record is never deleted.'); END;
${TRAINING_NO_DELETE}
CREATE TRIGGER files_no_delete BEFORE DELETE ON files
BEGIN SELECT RAISE(ABORT, 'A stored file is never deleted.'); END;
CREATE TRIGGER files_no_change BEFORE UPDATE ON files
BEGIN SELECT RAISE(ABORT, 'A stored file is never changed.'); END;
CREATE TRIGGER staff_reads_no_delete BEFORE DELETE ON staff_reads
BEGIN SELECT RAISE(ABORT, 'A staff-link read is never deleted.'); END;

${DOCUMENTS_CODE_LOCKED}

-- DC-05: an issue moves only along the allowed transitions (Appendix I of AEGIS-URS-001).
CREATE TRIGGER issues_status_path BEFORE UPDATE OF status ON issues
WHEN NOT (
  NEW.status = OLD.status
  OR (OLD.status = 'draft' AND NEW.status IN ('in_review', 'cancelled'))
  OR (OLD.status = 'in_review' AND NEW.status IN ('draft', 'approved', 'cancelled'))
  OR (OLD.status = 'approved' AND NEW.status = 'effective')
  OR (OLD.status = 'effective' AND NEW.status = 'obsolete')
)
BEGIN SELECT RAISE(ABORT, 'That change of status is not allowed.'); END;

${LOCKED_AFTER_APPROVAL}

${EFFECTIVE_COPY_AFTER_APPROVAL}

-- AC-08(a): approval needs a named approver who is not the author, a file and a signed scan.
CREATE TRIGGER issues_approval_needs BEFORE UPDATE OF status ON issues
WHEN NEW.status = 'approved' AND OLD.status <> 'approved' AND (
  NEW.approver_id IS NULL OR NEW.approver_id = NEW.author_id
  OR NEW.file_sha256 IS NULL OR NEW.scan_sha256 IS NULL OR NEW.effective_date IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Approval needs an approver who is not the author, the file and the signed scan.'); END;

-- AC-08(a): an author never reviews the same issue.
CREATE TRIGGER reviews_not_author BEFORE INSERT ON reviews
WHEN NEW.reviewer_id = (SELECT author_id FROM issues WHERE id = NEW.issue_id)
BEGIN SELECT RAISE(ABORT, 'The author of an issue cannot review it.'); END;

-- AC-08(b): a System Administrator never holds the Quality Approver role.
${ADMIN_NOT_APPROVER}

${TRAINING_DONE_LOCKED}

${TRAINING_SUPERSEDED_LOCKED}

${TRAINING_PLAN_RULES}

${SOP_TEXTS}

${NAVIGATOR}

${ISSUE_MANAGER}

${ISSUE_NUMBERS}

${QUALITY_RECORDS}

${TRAINING_TESTS}

${RECALLS}

${COMPLAINTS}

${COPIES}

${AUDITS}

${RELEASES}

${DEVIATIONS}

${HANDS}

${SEALS}

${ACCESS_REVIEWS}

${CALENDAR}

${REVIEWED_IS_APPROVED}

${WRITING}

${PASSES}

${MESSAGES}

${REPORTS}

${NOTES}

${SMALL_PATH}

${TEST_WRITERS}

${REQUESTS}

${MONTHS_AND_FILES}
`;

/**
 * The steps that bring an older store up to this schema, one per version. A step only adds: it never drops a
 * record, and a trigger it replaces comes back at least as strict as before.
 */
export const MIGRATIONS: Record<number, string> = {
  // 2: DC-18, the Word source of an issue, and the approval lock that now covers it.
  2: `
ALTER TABLE issues ADD COLUMN word_sha256 TEXT REFERENCES files(sha256);
DROP TRIGGER issues_locked_after_approval;
${lockedAfterApproval(false)}
`,
  // 3: DC-19, the text of an SOP written in AEGIS.
  3: SOP_TEXTS,
  // 4: DC-02, two more kinds of document, Report and Appendix. SQLite cannot widen a CHECK in place, so the table is
  // rebuilt (SQLite's own 12-step procedure, with foreign keys off for the step and checked before it commits):
  // every row is copied with its id, and both triggers come back exactly as they were.
  4: `
${documentsTable("documents_new")}
INSERT INTO documents_new (${DOCUMENT_COLUMNS}) SELECT ${DOCUMENT_COLUMNS} FROM documents;
DROP TABLE documents;
ALTER TABLE documents_new RENAME TO documents;
${DOCUMENTS_NO_DELETE}
${DOCUMENTS_CODE_LOCKED}
`,
  // 5: TR-12 and TR-13, the Annual Training Plan. Its two tables are new; the training table is rebuilt (the same
  // 12-step procedure as 4) to widen its kinds with "plan" and add the plan item each session came from. Every row
  // is copied with its id, and the index and both triggers come back exactly as they were.
  5: `
${TRAINING_PLANS}
${trainingTable("training_new")}
INSERT INTO training_new (${TRAINING_COLUMNS}) SELECT ${TRAINING_COLUMNS} FROM training;
DROP TABLE training;
ALTER TABLE training_new RENAME TO training;
${TRAINING_INDEXES}
${TRAINING_NO_DELETE}
${TRAINING_DONE_LOCKED}
${TRAINING_PLAN_RULES}
`,
  // 6: DC-19, the Effective copy of an SOP paper: the paper made again from the approved text once the issue is
  // approved, so the copy people open says Effective. The approved draft and the signed scan are untouched. The
  // approval lock comes back with the new column in it, and a draft can never carry an Effective copy.
  6: `
ALTER TABLE issues ADD COLUMN effective_sha256 TEXT REFERENCES files(sha256);
DROP TRIGGER issues_locked_after_approval;
${LOCKED_AFTER_APPROVAL}
${EFFECTIVE_COPY_AFTER_APPROVAL}
`,
  // 7: NV-01 to NV-10, the Navigator. New tables only; nothing that was there before is touched.
  7: NAVIGATOR,
  // 8: IM-01 to IM-11, the Issue Manager. New tables only; nothing that was there before is touched.
  8: ISSUE_MANAGER,
  // 9: CA-01 to CA-08 and CC-01 to CC-09, CAPA and change control. New tables only; nothing that was there before is touched.
  9: QUALITY_RECORDS_9,
  // 10: TR-14 to TR-19, training tests and certificates. New tables only; nothing that was there before is touched.
  10: TRAINING_TESTS,
  // 11: RC-01 to RC-10, recalls. The table of quality records is rebuilt to let a recall be one, with every row and every
  // trigger kept; the eight tables of a recall are new.
  11: `
${QUALITY_WITH_RECALLS}
${RECALLS}
`,
  // 12: CP-01 to CP-09, complaints. The table of quality records is rebuilt again in the same way, to let a complaint be
  // one; the four tables of a complaint are new.
  12: `
${qualityWithComplaints(RECALL_RULES)}
${COMPLAINTS}
`,
  // 13: PC-01 to PC-09, numbered printed copies. New tables only; nothing that was there before is touched.
  13: COPIES,
  // 14: AU-01 to AU-12, internal audit. The table of quality records is rebuilt once more in the same way, to let an audit
  // be one; the ten tables of an audit are new.
  14: `
${qualityWithAudits(RECALL_RULES, COMPLAINT_RULES)}
${AUDITS}
`,
  // 15: RL-01 to RL-12, batch release and non-conformance. The table of quality records is rebuilt once more in the same
  // way, to let a release and a non-conformance report be one; the nine tables they have of their own are new.
  15: `
${qualityWithReleases(RECALL_RULES, COMPLAINT_RULES, AUDIT_RULES)}
${RELEASES}
`,
  // 16: DV-01 to DV-12, deviations. The table of quality records is rebuilt once more in the same way, to let a deviation
  // be one; the six tables of a deviation are new, and one rule of theirs stands on a batch's release.
  16: `
${qualityWithDeviations(RECALL_RULES, COMPLAINT_RULES, AUDIT_RULES, RELEASE_RULES)}
${DEVIATIONS}
`,
  // 17: the audit of 18 December 2026. Who ever owned, led, audited or wrote the plan of a quality record is kept, so that
  // none of them approves it (qa_hands, filled from today's owners, leads and auditors), down to the approval of a CAPA
  // plan and of an audit report. Six triggers of batch release and deviations are replaced by stricter ones, and three are
  // added: a batch stays out of saleable stock while a deviation or a non-conformance report keeps it out, a rejected
  // batch is never released through its report, and a deviation never closes on a batch still on hold, or on "No CAPA"
  // once it is no longer minor. No record is touched.
  17: `
${HANDS_17}
${replaceTriggers(RELEASE_RULES, ["br_releases_stocked_no_report", "nc_reports_assessed", "nc_dispositions_by_quality", "nc_dispositions_not_rejected"])}
${replaceTriggers(DEVIATION_RULES, ["dv_events_report_stands", "dv_decisions_by_quality", "br_decisions_no_open_deviation", "br_releases_stocked_no_deviation", "qa_records_deviation_done"])}
`,
  // 18: the audit of 18 December 2026, B4 and B5. The seals of locked records are a new table, filled by the nightly run
  // from its first night; an answered review is locked. No record is touched.
  18: `
${SEALS}
`,
  // 19: the minor findings of the audit of 18 December 2026. A superseded training record is never changed (TR-10); who
  // checked a batch's receipt, and when, never change once it is checked (RL-02); a member of a team only leaves it, and
  // stays in sight (RC-04); the stock a non-conformance report was assessed on is never rewritten, though stock found
  // later is still added until the disposition (RL-10); a deviation's due date is extended from the day the screen shows,
  // which keeps the 30 days of a class lowered from major to minor (DV-08). Each trigger is added or replaced by a
  // stricter one; no record is touched.
  19: `
DROP TRIGGER IF EXISTS training_superseded_locked;
${TRAINING_SUPERSEDED_LOCKED}
${replaceTriggers(RELEASE_RULES, ["br_releases_receipt_locked", "nc_lines_assessed_locked"])}
${replaceTriggers(RECALL_RULES, ["rc_team_locked"])}
${replaceTriggers(DEVIATION_RULES, ["dv_extensions_before_due"])}
`,
  // 20: the ease-of-use audit of 19 December 2026. A deviation found between midnight and 2 a.m. Cairo time (3 a.m. in
  // summer time) was refused, because Part A compared the Cairo day it happened with the UTC date it was found. The table
  // of Part A is rebuilt with the Cairo reading (DV-01); every row and every trigger comes back as it was.
  20: DEVIATIONS_FOUND_IN_CAIRO,
  // 21: the ease-of-use audit of 19 December 2026. An issue is numbered like every other record, ISS-2026-001 (IM-03).
  // The number is a new column, given to each issue already raised in the order it was raised in its year, and locked.
  21: ISSUE_NUMBERS,
  // 22: AC-13 to AC-15, the access review. New tables only; nothing that was there before is touched.
  22: ACCESS_REVIEWS,
  // 23: GEN-13, the official holidays of the working calendar. A new table only; no record and no date already given is touched.
  23: CALENDAR,
  // 24: DC-31 to DC-35, what was reviewed is what is approved. An answer gains the fingerprint of what was read (empty for
  // the answers already given); why a review ended and what is decided on the way to the effective date are new tables. The
  // approval lock comes back with one case added: an issue AEGIS held takes effect on the day it does. No record is touched.
  24: REVIEWED_IS_APPROVED,
  // 25: DC-36 to DC-39, the writing page. Two new tables: the working copy of a text while it is written, and the pictures of
  // a document's texts; and one rule on sending for review. No record is touched: a text of before stays exactly as it was
  // saved, and is brought onto the pages when it is next opened.
  25: WRITING,
  // 26: GEN-14, GEN-15, one owner of each piece of work. A new table only, for what a person said is not theirs. No record is touched.
  26: PASSES,
  // 27: MS-01 to MS-05, AC-17, TR-25: what AEGIS tells a person inside Phoenix, the way from Phoenix to a password, and the
  // day a person on leave is back. New tables only. No record is touched, and nobody is told anything until a System
  // Administrator chooses who.
  27: MESSAGES,
  // 28: RP-01 to RP-07, the one door for what people report, and the question before Pharmacovigilance. The five tables are
  // new. The table of roles is rebuilt with every row, to let two more roles be given: the QPPV and the deputy. The rules
  // that ask it keep its name, and its own rule comes back as it was. No record is touched, and nobody is given a role.
  28: `
PRAGMA legacy_alter_table = ON;
${userRolesTable("user_roles_new", ROLES)}
INSERT INTO user_roles_new (user_id, role, granted_at) SELECT user_id, role, granted_at FROM user_roles;
DROP TABLE user_roles;
ALTER TABLE user_roles_new RENAME TO user_roles;
PRAGMA legacy_alter_table = OFF;
${ADMIN_NOT_APPROVER}
${REPORTS}
`,
  // 29: DC-40 to DC-43, comments on the line itself. Two new tables: the comments of a review, each beside the words it is on,
  // and what the author did about each; and one rule more on sending for review: every comment was answered. No record is touched.
  29: NOTES,
  // 30: DV-14 and RL-13, the small path. Two new tables: whether a deviation repeats an earlier one, and how many of each batch
  // were really returned, destroyed or released. No record is touched.
  30: SMALL_PATH,
  // 31: TR-14, TR-15, everyone who wrote a part of a training test, in a new table filled from the questions and the audit
  // trail; and AC-14, Quality confirms the access of a person whose line manager's account was closed since the review
  // started. No record is touched.
  31: `
${TEST_WRITERS}
${WRITERS_SO_FAR}
${replaceTriggers(ACCESS_REVIEWS, ["ar_lines_answer_by"])}
`,
  // 32: DC-44 to DC-49, CA-10, CA-11, from the cause to the SOP to the training. Six new tables: what is asked for on
  // QAS001-F01, the SOP an action changes, what an owner says at a review, a form kept for another SOP, and the count and the
  // wait of a CAPA's check; and one rule more on verifying an action. No record is touched: a code written by hand in an
  // earlier action stays written.
  32: REQUESTS,
  // 33: MN-01 to MN-05, GP-01 to GP-03, IN-01 to IN-04, the month, the gaps and the inspection file. Six new tables: the page
  // of each month and how it reached the Chief Executive Officer, what was found missing and what was said of it, and each file
  // made for an inspection and when it was given. No record is touched.
  33: MONTHS_AND_FILES,
};
