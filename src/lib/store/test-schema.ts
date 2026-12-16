/**
 * Schema 10: training tests and certificates (TR-14 to TR-19, QAS002 and its form QAS002-F05).
 *
 * A test belongs to one issue of one document, or to the induction (no document). Its questions are locked from the
 * moment it goes for approval. Every attempt keeps the questions it asked, in the order it asked them, the answers given
 * and the pass mark of that day. After a fail the next attempt needs its retraining on record, and after a second fail the
 * day it was raised to HR and the department manager. A certificate is written once, from a passed attempt.
 *
 * As everywhere in AEGIS, what protects the record is written here as triggers: nothing is deleted, an approved test and a
 * marked attempt are never changed, and a certificate is only ever withdrawn.
 */
export const TEST_TABLES = ["tt_tests", "tt_questions", "tt_attempts", "tt_retraining", "tt_certificates"] as const;

export const TRAINING_TESTS = `CREATE TABLE tt_tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER REFERENCES documents(id),
  issue_id INTEGER REFERENCES issues(id),
  version INTEGER NOT NULL CHECK (version >= 1),
  status TEXT NOT NULL CHECK (status IN ('draft', 'ready', 'approved', 'retired')),
  ask INTEGER NOT NULL DEFAULT 0 CHECK (ask >= 0),
  note TEXT NOT NULL DEFAULT '',
  written_by INTEGER NOT NULL REFERENCES users(id),
  written_at TEXT NOT NULL,
  returned_note TEXT NOT NULL DEFAULT '',
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  statement TEXT,
  retired_by INTEGER REFERENCES users(id),
  retired_at TEXT,
  retired_reason TEXT,
  CHECK ((document_id IS NULL) = (issue_id IS NULL))
);
CREATE UNIQUE INDEX tt_tests_version ON tt_tests(COALESCE(document_id, 0), version);
CREATE UNIQUE INDEX tt_tests_one_in_force ON tt_tests(COALESCE(issue_id, 0)) WHERE status = 'approved';
CREATE UNIQUE INDEX tt_tests_one_in_work ON tt_tests(COALESCE(document_id, 0)) WHERE status IN ('draft', 'ready');

CREATE TABLE tt_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL REFERENCES tt_tests(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  text TEXT NOT NULL CHECK (length(trim(text)) >= 5),
  place TEXT NOT NULL CHECK (length(trim(place)) >= 1),
  many INTEGER NOT NULL CHECK (many IN (0, 1)),
  answers TEXT NOT NULL,
  saved_by INTEGER NOT NULL REFERENCES users(id),
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
  UNIQUE (test_id, no)
);

CREATE TABLE tt_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  training_id INTEGER NOT NULL REFERENCES training(id),
  test_id INTEGER NOT NULL REFERENCES tt_tests(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  paper TEXT NOT NULL,
  started_at TEXT NOT NULL,
  marked_at TEXT,
  given TEXT,
  asked INTEGER NOT NULL CHECK (asked >= 1),
  right_count INTEGER,
  score INTEGER CHECK (score BETWEEN 0 AND 100),
  pass_mark INTEGER,
  passed INTEGER CHECK (passed IN (0, 1)),
  UNIQUE (training_id, no)
);
CREATE INDEX tt_attempts_by_test ON tt_attempts(test_id);

CREATE TABLE tt_retraining (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL UNIQUE REFERENCES tt_attempts(id),
  given_on TEXT NOT NULL,
  trainer TEXT NOT NULL CHECK (length(trim(trainer)) >= 3),
  covered TEXT NOT NULL CHECK (length(trim(covered)) >= 5),
  raised_on TEXT,
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL
);

CREATE TABLE tt_certificates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE COLLATE NOCASE,
  training_id INTEGER NOT NULL UNIQUE REFERENCES training(id),
  attempt_id INTEGER NOT NULL UNIQUE REFERENCES tt_attempts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  job_title TEXT NOT NULL,
  department TEXT NOT NULL,
  code TEXT NOT NULL,
  issue_no INTEGER,
  title TEXT NOT NULL,
  score INTEGER NOT NULL,
  pass_mark INTEGER NOT NULL,
  test_version INTEGER NOT NULL,
  test_approver TEXT NOT NULL,
  completed_on TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  withdrawn_at TEXT,
  withdrawn_by INTEGER REFERENCES users(id),
  withdrawn_reason TEXT
);

${TEST_TABLES.map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, 'A training test, its attempts and its certificates are never deleted.'); END;`).join("\n")}
-- TR-14: draft, ready, approved, retired. A test goes back only from ready to draft.
CREATE TRIGGER tt_tests_path BEFORE UPDATE OF status ON tt_tests
WHEN NOT (NEW.status = OLD.status OR (OLD.status = 'draft' AND NEW.status = 'ready') OR (OLD.status = 'ready' AND NEW.status IN ('draft', 'approved'))
  OR (OLD.status IN ('draft', 'ready', 'approved') AND NEW.status = 'retired'))
BEGIN SELECT RAISE(ABORT, 'That change of test status is not allowed.'); END;
CREATE TRIGGER tt_tests_new BEFORE INSERT ON tt_tests WHEN NEW.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'A test starts as a draft.'); END;
-- TR-14: approved by a Quality Approver who wrote none of it.
CREATE TRIGGER tt_tests_approval BEFORE UPDATE OF status ON tt_tests
WHEN NEW.status = 'approved' AND OLD.status <> 'approved' AND (NEW.approved_by IS NULL OR NEW.approved_at IS NULL OR NEW.approved_by = NEW.written_by
  OR EXISTS (SELECT 1 FROM tt_questions q WHERE q.test_id = NEW.id AND q.saved_by = NEW.approved_by)
  OR NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = NEW.approved_by AND r.role = 'quality_approver'))
BEGIN SELECT RAISE(ABORT, 'A test is approved by a Quality Approver who did not write it.'); END;
CREATE TRIGGER tt_tests_locked BEFORE UPDATE ON tt_tests
WHEN OLD.status = 'retired' OR NEW.document_id IS NOT OLD.document_id OR NEW.issue_id IS NOT OLD.issue_id OR NEW.version IS NOT OLD.version
  OR NEW.written_by IS NOT OLD.written_by OR NEW.written_at IS NOT OLD.written_at
  OR (OLD.status <> 'draft' AND (NEW.ask IS NOT OLD.ask OR NEW.note IS NOT OLD.note))
  OR (OLD.status = 'approved' AND (NEW.approved_by IS NOT OLD.approved_by OR NEW.approved_at IS NOT OLD.approved_at OR NEW.statement IS NOT OLD.statement))
BEGIN SELECT RAISE(ABORT, 'An approved test is never changed. Write its next version.'); END;
CREATE TRIGGER tt_questions_locked BEFORE UPDATE ON tt_questions
WHEN NEW.test_id IS NOT OLD.test_id OR NEW.no IS NOT OLD.no OR (SELECT status FROM tt_tests WHERE id = OLD.test_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'The questions change only while the test is a draft.'); END;
CREATE TRIGGER tt_questions_draft_only BEFORE INSERT ON tt_questions WHEN (SELECT status FROM tt_tests WHERE id = NEW.test_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'The questions change only while the test is a draft.'); END;
-- TR-16: an attempt is made by the person trained, on their open training, with an approved test.
CREATE TRIGGER tt_attempts_start BEFORE INSERT ON tt_attempts
WHEN NEW.marked_at IS NOT NULL OR NEW.passed IS NOT NULL OR NEW.score IS NOT NULL OR (SELECT status FROM tt_tests WHERE id = NEW.test_id) <> 'approved'
  OR NOT EXISTS (SELECT 1 FROM training t JOIN tt_tests x ON x.id = NEW.test_id WHERE t.id = NEW.training_id AND t.status = 'open' AND t.user_id = NEW.user_id AND t.issue_id IS x.issue_id)
BEGIN SELECT RAISE(ABORT, 'A test is taken on your own open training, with the approved test of its issue.'); END;
-- TR-17: no new attempt before the last one is marked, and none after a pass or before the retraining is on record.
CREATE TRIGGER tt_attempts_next BEFORE INSERT ON tt_attempts
WHEN (NEW.no > 1 AND NOT EXISTS (SELECT 1 FROM tt_attempts a JOIN tt_retraining r ON r.attempt_id = a.id WHERE a.training_id = NEW.training_id AND a.no = NEW.no - 1 AND a.passed = 0))
  OR EXISTS (SELECT 1 FROM tt_attempts a WHERE a.training_id = NEW.training_id AND a.no >= NEW.no)
BEGIN SELECT RAISE(ABORT, 'The next attempt opens once the retraining after the last one is on record.'); END;
CREATE TRIGGER tt_attempts_locked BEFORE UPDATE ON tt_attempts
WHEN OLD.marked_at IS NOT NULL OR NEW.training_id IS NOT OLD.training_id OR NEW.test_id IS NOT OLD.test_id OR NEW.user_id IS NOT OLD.user_id OR NEW.no IS NOT OLD.no
  OR NEW.paper IS NOT OLD.paper OR NEW.started_at IS NOT OLD.started_at OR NEW.asked IS NOT OLD.asked
BEGIN SELECT RAISE(ABORT, 'A marked attempt is never changed.'); END;
-- TR-16: the mark follows from the count of right answers; nobody writes another one.
CREATE TRIGGER tt_attempts_marked BEFORE UPDATE ON tt_attempts
WHEN NEW.marked_at IS NULL OR NEW.given IS NULL OR NEW.right_count IS NULL OR NEW.right_count < 0 OR NEW.right_count > NEW.asked OR NEW.pass_mark IS NULL
  OR NEW.score IS NOT (NEW.right_count * 100 / NEW.asked) OR NEW.passed IS NOT (NEW.score >= NEW.pass_mark)
BEGIN SELECT RAISE(ABORT, 'The mark of an attempt follows from its answers.'); END;
CREATE TRIGGER tt_retraining_after_fail BEFORE INSERT ON tt_retraining
WHEN NOT EXISTS (SELECT 1 FROM tt_attempts a WHERE a.id = NEW.attempt_id AND a.passed = 0 AND a.user_id <> NEW.recorded_by AND (a.no = 1 OR NEW.raised_on IS NOT NULL))
BEGIN SELECT RAISE(ABORT, 'Retraining is recorded by Quality after a fail; a second fail is first raised to HR and the manager.'); END;
CREATE TRIGGER tt_retraining_locked BEFORE UPDATE ON tt_retraining
BEGIN SELECT RAISE(ABORT, 'A retraining record is never changed.'); END;
-- TR-18: a certificate comes from a passed attempt on training that is complete.
CREATE TRIGGER tt_certificates_earned BEFORE INSERT ON tt_certificates
WHEN NEW.withdrawn_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM tt_attempts a JOIN training t ON t.id = a.training_id
  WHERE a.id = NEW.attempt_id AND a.passed = 1 AND a.training_id = NEW.training_id AND a.user_id = NEW.user_id AND t.status = 'done' AND a.score = NEW.score AND a.pass_mark = NEW.pass_mark)
BEGIN SELECT RAISE(ABORT, 'A certificate comes only from a passed test on completed training.'); END;
CREATE TRIGGER tt_certificates_locked BEFORE UPDATE ON tt_certificates
WHEN OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL OR NEW.withdrawn_by IS NULL OR length(trim(COALESCE(NEW.withdrawn_reason, ''))) < 5
  OR NEW.number IS NOT OLD.number OR NEW.training_id IS NOT OLD.training_id OR NEW.attempt_id IS NOT OLD.attempt_id OR NEW.user_id IS NOT OLD.user_id OR NEW.name IS NOT OLD.name
  OR NEW.job_title IS NOT OLD.job_title OR NEW.department IS NOT OLD.department OR NEW.code IS NOT OLD.code OR NEW.issue_no IS NOT OLD.issue_no OR NEW.title IS NOT OLD.title
  OR NEW.score IS NOT OLD.score OR NEW.pass_mark IS NOT OLD.pass_mark OR NEW.test_version IS NOT OLD.test_version OR NEW.test_approver IS NOT OLD.test_approver
  OR NEW.completed_on IS NOT OLD.completed_on OR NEW.issued_at IS NOT OLD.issued_at
BEGIN SELECT RAISE(ABORT, 'A certificate is never changed. It can only be withdrawn, with a reason.'); END;`;
