/**
 * Schema 25: the writing page (DC-36 to DC-39), step 3 of the design of 22 December 2026.
 *
 * sop_drafts is the working copy of a text while it is written: one row for each issue, kept as the author types, so
 * nothing typed is ever lost and two people never write over each other. It is not a record: a text becomes one when its
 * author presses Save, and then it is a new row of sop_texts, which nobody changes. `tab` is the window that writes it now;
 * none when nobody has it open. `content` is only there while it says something the last saved text does not.
 *
 * sop_pictures names the pictures of a document's texts. Their bytes are stored files, kept once by their fingerprint and
 * never changed or deleted, as every file of AEGIS (DC-07).
 */
export const WRITING_TABLES = ["sop_drafts", "sop_pictures"] as const;

export const WRITING = `CREATE TABLE sop_drafts (
  issue_id INTEGER PRIMARY KEY REFERENCES issues(id),
  writer_id INTEGER NOT NULL REFERENCES users(id),
  tab TEXT CHECK (tab IS NULL OR length(tab) BETWEEN 16 AND 64),
  since TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  content TEXT CHECK (content IS NULL OR json_valid(content)),
  content_by INTEGER REFERENCES users(id),
  content_at TEXT,
  CHECK ((content IS NULL) = (content_by IS NULL) AND (content IS NULL) = (content_at IS NULL))
);
-- DC-31, DC-36: words that are not saved yet exist only while the issue is a Draft: under review, what is read is what is saved.
CREATE TRIGGER sop_drafts_of_a_draft_new BEFORE INSERT ON sop_drafts
WHEN NEW.content IS NOT NULL AND (SELECT status FROM issues WHERE id = NEW.issue_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'Only a Draft has words that are not saved yet.'); END;
CREATE TRIGGER sop_drafts_of_a_draft BEFORE UPDATE ON sop_drafts
WHEN NEW.content IS NOT NULL AND (SELECT status FROM issues WHERE id = NEW.issue_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'Only a Draft has words that are not saved yet.'); END;
-- A Draft that still has words nobody saved does not go for review: they would be lost, or never read (DC-39).
CREATE TRIGGER issues_review_what_is_saved BEFORE UPDATE OF status ON issues
WHEN OLD.status = 'draft' AND NEW.status = 'in_review' AND EXISTS (SELECT 1 FROM sop_drafts d WHERE d.issue_id = OLD.id AND d.content IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'The last words written are not saved yet. Save them, then send it for review.'); END;

CREATE TABLE sop_pictures (
  document_id INTEGER NOT NULL REFERENCES documents(id),
  sha256 TEXT NOT NULL REFERENCES files(sha256),
  mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg')),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  added_by INTEGER NOT NULL REFERENCES users(id),
  added_at TEXT NOT NULL,
  PRIMARY KEY (document_id, sha256)
);
CREATE TRIGGER sop_pictures_no_change BEFORE UPDATE ON sop_pictures
BEGIN SELECT RAISE(ABORT, 'A picture of a text is never changed. Put in another one instead.'); END;
CREATE TRIGGER sop_pictures_no_delete BEFORE DELETE ON sop_pictures
BEGIN SELECT RAISE(ABORT, 'A picture of a text is never deleted: an earlier version may show it.'); END;`;
