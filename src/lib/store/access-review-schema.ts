/**
 * Schema 22: the access review (AC-13 to AC-15), as the AEGIS computer-systems SOP draft of Stage 1 describes it: every
 * six months (P-10) a System Administrator starts it, each line manager confirms or corrects their staff's access, a
 * System Administrator records what was done for each correction, and a Quality Approver signs it closed.
 *
 * ar_reviews holds each review; ar_lines holds each active account as it stood the day the review started, and who
 * confirmed it. What was kept that day, a confirmation and what was done are never changed, and nothing changes once the
 * review is closed. The rules that protect the record are triggers, as everywhere in AEGIS.
 */
export const ACCESS_REVIEW_TABLES = ["ar_reviews", "ar_lines"] as const;

const moved = (...columns: string[]) => columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ");
const quality = (column: string) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role = 'quality_approver')`;

export const ACCESS_REVIEWS = `CREATE TABLE ar_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE CHECK (number GLOB 'AR-[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  started_on TEXT NOT NULL,
  started_by INTEGER NOT NULL REFERENCES users(id),
  started_at TEXT NOT NULL,
  due_on TEXT NOT NULL,
  closed_at TEXT,
  closed_by INTEGER REFERENCES users(id),
  conclusion TEXT,
  CHECK ((closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (conclusion IS NULL)),
  CHECK (conclusion IS NULL OR length(trim(conclusion)) >= 5)
);
-- AC-13: one access review is open at a time.
CREATE UNIQUE INDEX ar_reviews_one_open ON ar_reviews(closed_at IS NULL) WHERE closed_at IS NULL;
CREATE TABLE ar_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL REFERENCES ar_reviews(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  job_title TEXT NOT NULL,
  department TEXT,
  roles TEXT NOT NULL,
  last_sign_in_at TEXT,
  confirmer_id INTEGER REFERENCES users(id),
  answer TEXT CHECK (answer IN ('right', 'change')),
  change_asked TEXT,
  answered_by INTEGER REFERENCES users(id),
  answered_at TEXT,
  done_note TEXT,
  done_by INTEGER REFERENCES users(id),
  done_at TEXT,
  UNIQUE (review_id, user_id),
  CHECK ((answer IS NULL) = (answered_by IS NULL) AND (answer IS NULL) = (answered_at IS NULL)),
  CHECK (answer IS NOT 'change' OR length(trim(change_asked)) >= 5),
  CHECK (answer = 'change' OR change_asked IS NULL),
  CHECK (confirmer_id IS NOT user_id),
  CHECK (answered_by IS NOT user_id),
  CHECK ((done_note IS NULL) = (done_by IS NULL) AND (done_note IS NULL) = (done_at IS NULL)),
  CHECK (done_note IS NULL OR (answer = 'change' AND length(trim(done_note)) >= 5))
);
CREATE INDEX ar_lines_by_confirmer ON ar_lines(confirmer_id, review_id);
CREATE TRIGGER ar_reviews_no_delete BEFORE DELETE ON ar_reviews
BEGIN SELECT RAISE(ABORT, 'An access review is never deleted.'); END;
CREATE TRIGGER ar_lines_no_delete BEFORE DELETE ON ar_lines
BEGIN SELECT RAISE(ABORT, 'A line of an access review is never deleted.'); END;
-- AC-13: who started a review, when, and the day it is due never change; a closed review never changes.
CREATE TRIGGER ar_reviews_locked BEFORE UPDATE ON ar_reviews
WHEN ${moved("number", "started_on", "started_by", "started_at", "due_on")} OR OLD.closed_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'The start of an access review is never changed, and a closed review never changes.'); END;
-- AC-15: a review closes only once every person is confirmed and every change asked is answered, and only by a Quality
-- Approver who is not a System Administrator.
CREATE TRIGGER ar_reviews_close_complete BEFORE UPDATE OF closed_at ON ar_reviews
WHEN NEW.closed_at IS NOT NULL AND EXISTS (SELECT 1 FROM ar_lines l WHERE l.review_id = NEW.id AND (l.answer IS NULL OR (l.answer = 'change' AND l.done_at IS NULL)))
BEGIN SELECT RAISE(ABORT, 'An access review closes only when every person is confirmed and every change asked is answered.'); END;
CREATE TRIGGER ar_reviews_closed_by_quality BEFORE UPDATE OF closed_by ON ar_reviews
WHEN NEW.closed_by IS NOT NULL AND (NOT ${quality("NEW.closed_by")} OR EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = NEW.closed_by AND r.role = 'system_admin'))
BEGIN SELECT RAISE(ABORT, 'Only a Quality Approver who is not a System Administrator signs an access review closed.'); END;
-- AC-13: a line is added only while its review is open; what was kept the day it started is never changed.
CREATE TRIGGER ar_lines_add_open BEFORE INSERT ON ar_lines
WHEN (SELECT closed_at FROM ar_reviews WHERE id = NEW.review_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'A closed access review takes no more people.'); END;
CREATE TRIGGER ar_lines_kept BEFORE UPDATE ON ar_lines
WHEN ${moved("review_id", "user_id", "name", "job_title", "department", "roles", "last_sign_in_at", "confirmer_id")}
  OR (SELECT closed_at FROM ar_reviews WHERE id = OLD.review_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'What an access review kept is never changed, and nothing changes once it is closed.'); END;
-- AC-14: a confirmation is never changed, and is given only by the line manager named, or by a Quality Approver for a
-- person with no line manager in AEGIS, or whose line manager's account was closed since.
CREATE TRIGGER ar_lines_answer_locked BEFORE UPDATE ON ar_lines
WHEN OLD.answer IS NOT NULL AND (${moved("answer", "change_asked", "answered_by", "answered_at")})
BEGIN SELECT RAISE(ABORT, 'A confirmation in an access review is never changed.'); END;
CREATE TRIGGER ar_lines_answer_by BEFORE UPDATE OF answered_by ON ar_lines
WHEN NEW.answered_by IS NOT NULL AND NEW.answered_by IS NOT OLD.confirmer_id
  AND (EXISTS (SELECT 1 FROM users m WHERE m.id = OLD.confirmer_id AND m.status = 'active') OR NOT ${quality("NEW.answered_by")})
BEGIN SELECT RAISE(ABORT, 'Only the line manager named in the review, or Quality for a person with none who is active, confirms this access.'); END;
-- AC-15: what was done for a change is never changed.
CREATE TRIGGER ar_lines_done_locked BEFORE UPDATE ON ar_lines
WHEN OLD.done_at IS NOT NULL AND (${moved("done_note", "done_by", "done_at")})
BEGIN SELECT RAISE(ABORT, 'What was done for a change in an access review is never changed.'); END;`;
