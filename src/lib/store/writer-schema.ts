/**
 * Schema 31: everyone who wrote a part of a training test (TR-14, TR-15), kept for good. A question holds only who saved it
 * last; this holds each person who ever saved one, and the next version of the test takes them with it, since it starts with
 * the same questions. None of them approves the test or takes it.
 */
export const WRITER_TABLES = ["tt_writers"] as const;

export const TEST_WRITERS = `CREATE TABLE tt_writers (
  test_id INTEGER NOT NULL REFERENCES tt_tests(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (test_id, user_id)
);
CREATE TRIGGER tt_writers_no_change BEFORE UPDATE ON tt_writers
BEGIN SELECT RAISE(ABORT, 'Who wrote a training test is never changed.'); END;
CREATE TRIGGER tt_writers_no_delete BEFORE DELETE ON tt_writers
BEGIN SELECT RAISE(ABORT, 'Who wrote a training test is never deleted.'); END;
CREATE TRIGGER tt_questions_writer_new AFTER INSERT ON tt_questions
WHEN NOT EXISTS (SELECT 1 FROM tt_writers w WHERE w.test_id = NEW.test_id AND w.user_id = NEW.saved_by)
BEGIN INSERT INTO tt_writers (test_id, user_id) VALUES (NEW.test_id, NEW.saved_by); END;
CREATE TRIGGER tt_questions_writer_changed AFTER UPDATE OF saved_by ON tt_questions
WHEN NOT EXISTS (SELECT 1 FROM tt_writers w WHERE w.test_id = NEW.test_id AND w.user_id = NEW.saved_by)
BEGIN INSERT INTO tt_writers (test_id, user_id) VALUES (NEW.test_id, NEW.saved_by); END;
-- TR-14: approved by a Quality Approver who wrote none of it, now or before.
CREATE TRIGGER tt_tests_approval_writers BEFORE UPDATE OF status ON tt_tests
WHEN NEW.status = 'approved' AND OLD.status <> 'approved' AND EXISTS (SELECT 1 FROM tt_writers w WHERE w.test_id = NEW.id AND w.user_id = NEW.approved_by)
BEGIN SELECT RAISE(ABORT, 'A test is approved by a Quality Approver who did not write it.'); END;`;

/** For a store that has tests already: their writers, from the questions and the audit trail, then on to each later version. */
export const WRITERS_SO_FAR = `INSERT INTO tt_writers (test_id, user_id)
SELECT test_id, saved_by FROM tt_questions
UNION
SELECT t.id, a.actor_id FROM tt_tests t LEFT JOIN documents d ON d.id = t.document_id
JOIN audit_events a ON a.entity = 'training test' AND a.entity_ref = COALESCE(d.code, 'Induction') AND a.action IN ('Test question added', 'Test question changed')
WHERE a.actor_id IS NOT NULL AND instr(a.summary, ', version ' || t.version || '.') > 0;
INSERT OR IGNORE INTO tt_writers (test_id, user_id)
SELECT later.id, w.user_id FROM tt_writers w JOIN tt_tests e ON e.id = w.test_id
JOIN tt_tests later ON COALESCE(later.document_id, 0) = COALESCE(e.document_id, 0) AND later.version > e.version;`;
