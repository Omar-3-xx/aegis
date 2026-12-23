/**
 * Schema 29: comments on the line itself (DC-40 to DC-43), step 9 of the design of 22 December 2026.
 *
 * review_notes is one comment of one reviewer, on one line of the text they read, or on the document as a whole. Until the
 * reviewer sends the review it is their own: they change it or delete it, and nobody else sees it. Once sent, it is part of
 * the answer and stays as it was sent, beside the words it was written on.
 *
 * review_note_answers is what the author did about one comment: changed, or not changed and why. It is open while the
 * document is back with its author, and fixed the moment the document goes to its reviewers again. No document goes back
 * with a comment nobody answered.
 */
export const NOTE_TABLES = ["review_notes", "review_note_answers"] as const;

export const NOTE_ANSWERS = ["changed", "no_change"] as const;
export type NoteAnswerKind = (typeof NOTE_ANSWERS)[number];

const sent = (review: string) => `(SELECT responded_at FROM reviews WHERE id = ${review}) IS NOT NULL`;
const ended = (review: string) => `EXISTS (SELECT 1 FROM review_ends e WHERE e.review_id = ${review})`;

/** May this comment be answered now: it was sent, its answer still counts, and its document is back with its author. */
const answerable = (note: string) => `EXISTS (SELECT 1 FROM review_notes n JOIN reviews r ON r.id = n.review_id JOIN issues i ON i.id = r.issue_id
    WHERE n.id = ${note} AND r.responded_at IS NOT NULL AND i.status = 'draft' AND NOT ${ended("r.id")}
      AND NOT EXISTS (SELECT 1 FROM reviews later WHERE later.issue_id = r.issue_id AND later.round > r.round))`;

export const NOTES = `CREATE TABLE review_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL REFERENCES reviews(id),
  text_sha256 TEXT,
  from_pos INTEGER,
  to_pos INTEGER,
  place TEXT NOT NULL DEFAULT '',
  said TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL CHECK (length(trim(comment)) >= 3),
  written_at TEXT NOT NULL,
  CHECK ((from_pos IS NULL) = (to_pos IS NULL)),
  CHECK (from_pos IS NULL OR (from_pos >= 0 AND to_pos > from_pos AND text_sha256 IS NOT NULL AND said <> ''))
);
CREATE INDEX review_notes_by_review ON review_notes(review_id, id);
CREATE TRIGGER review_notes_while_asked BEFORE INSERT ON review_notes
WHEN ${sent("NEW.review_id")} OR ${ended("NEW.review_id")}
BEGIN SELECT RAISE(ABORT, 'A comment is written only while its reviewer is asked.'); END;
-- INSERT OR REPLACE takes the row that was there away and asks no other trigger.
CREATE TRIGGER review_notes_once BEFORE INSERT ON review_notes
WHEN EXISTS (SELECT 1 FROM review_notes WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'A comment is never written over another.'); END;
-- A comment that was sent is never changed. One not sent yet goes on with its own reviewer when they are asked again, word for word.
CREATE TRIGGER review_notes_sent_locked BEFORE UPDATE ON review_notes
WHEN ${sent("OLD.review_id")} OR NEW.id <> OLD.id
  OR (NEW.review_id = OLD.review_id AND ${ended("OLD.review_id")})
  OR (NEW.review_id <> OLD.review_id AND (${sent("NEW.review_id")} OR ${ended("NEW.review_id")} OR NEW.comment IS NOT OLD.comment OR NEW.said IS NOT OLD.said
    OR NOT EXISTS (SELECT 1 FROM reviews a JOIN reviews b ON b.issue_id = a.issue_id AND b.reviewer_id = a.reviewer_id WHERE a.id = OLD.review_id AND b.id = NEW.review_id)))
BEGIN SELECT RAISE(ABORT, 'A comment that was sent is never changed, and a comment never passes to another person.'); END;
CREATE TRIGGER review_notes_no_delete BEFORE DELETE ON review_notes
WHEN ${sent("OLD.review_id")} OR ${ended("OLD.review_id")}
BEGIN SELECT RAISE(ABORT, 'A comment that was sent is never deleted.'); END;

CREATE TABLE review_note_answers (
  note_id INTEGER PRIMARY KEY REFERENCES review_notes(id),
  kind TEXT NOT NULL CHECK (kind IN (${NOTE_ANSWERS.map((k) => `'${k}'`).join(", ")})),
  words TEXT NOT NULL DEFAULT '',
  answered_by INTEGER NOT NULL REFERENCES users(id),
  answered_at TEXT NOT NULL,
  CHECK (kind = 'changed' OR length(trim(words)) >= 5)
);
CREATE TRIGGER review_note_answers_new BEFORE INSERT ON review_note_answers
WHEN NOT ${answerable("NEW.note_id")}
BEGIN SELECT RAISE(ABORT, 'A comment is answered only while its document is back with its author.'); END;
CREATE TRIGGER review_note_answers_locked BEFORE UPDATE ON review_note_answers
WHEN NEW.note_id <> OLD.note_id OR NOT ${answerable("OLD.note_id")}
BEGIN SELECT RAISE(ABORT, 'The answer to a comment is fixed once the document went back to its reviewers.'); END;
CREATE TRIGGER review_note_answers_no_delete BEFORE DELETE ON review_note_answers
WHEN NOT ${answerable("OLD.note_id")}
BEGIN SELECT RAISE(ABORT, 'The answer to a comment is fixed once the document went back to its reviewers.'); END;
-- AC-08: nobody answers their own comment.
CREATE TRIGGER review_note_answers_not_own_new BEFORE INSERT ON review_note_answers
WHEN NEW.answered_by = (SELECT r.reviewer_id FROM review_notes n JOIN reviews r ON r.id = n.review_id WHERE n.id = NEW.note_id)
BEGIN SELECT RAISE(ABORT, 'Whoever wrote a comment does not answer it.'); END;
CREATE TRIGGER review_note_answers_not_own BEFORE UPDATE ON review_note_answers
WHEN NEW.answered_by = (SELECT r.reviewer_id FROM review_notes n JOIN reviews r ON r.id = n.review_id WHERE n.id = NEW.note_id)
BEGIN SELECT RAISE(ABORT, 'Whoever wrote a comment does not answer it.'); END;
-- DC-41: no document goes on with a comment nobody answered, unless the Quality Approver settled that round (DC-33).
CREATE TRIGGER issues_review_answers_notes BEFORE UPDATE OF status ON issues
WHEN OLD.status = 'draft' AND NEW.status = 'in_review' AND EXISTS (
  SELECT 1 FROM review_notes n JOIN reviews r ON r.id = n.review_id
  WHERE r.issue_id = OLD.id AND r.responded_at IS NOT NULL AND NOT ${ended("r.id")}
    AND NOT EXISTS (SELECT 1 FROM review_note_answers a WHERE a.note_id = n.id)
    AND NOT EXISTS (SELECT 1 FROM issue_decisions x WHERE x.issue_id = OLD.id AND x.kind = 'settled' AND x.round = r.round))
BEGIN SELECT RAISE(ABORT, 'A comment of its reviewers is not answered yet. Answer each one, then send it back.'); END;`;
