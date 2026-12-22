/**
 * Schema 24: what was reviewed is what is approved (DC-31 to DC-35), step 2 of the design of 22 December 2026.
 *
 * Before it, a document under review could be changed after its reviewers had answered, and be approved on answers to a
 * text nobody had read. Now an answer carries the fingerprint of what was read (reviews.read_sha256); an answer whose
 * document changed is ended and the reviewer is asked again in a new round; and what a person decides on the way to the
 * effective date is a record of its own.
 *
 * An answered review is still never rewritten (schema 18): what ends one is written beside it, in review_ends.
 */
export const REVIEW_TABLES = ["review_ends", "issue_decisions"] as const;

/** Why a review no longer counts. Only an answer is cancelled; the other three end a review nobody had answered. */
export const REVIEW_ENDS = { cancelled: "cancelled: the document changed after it", replaced: "another reviewer was named", carried: "asked again on the changed document", returned: "the document went back to Draft" } as const;
export type ReviewEnd = keyof typeof REVIEW_ENDS;

/**
 * What a person decides about an issue on its way, or (held) what AEGIS did:
 *  reply      the author's word on the comments, sent back with the document
 *  settled    after two rounds of comments, the Quality Approver sends it to the signature as it is
 *  signature  the Quality Approver confirms the signature on a scan its own author recorded
 *  wait, go   before the effective date, with people still to sign: it waits, or takes effect with a reason
 *  held       the effective date came and the issue did not take effect
 */
export const ISSUE_DECISIONS = ["reply", "settled", "signature", "wait", "go", "held"] as const;
export type IssueDecision = (typeof ISSUE_DECISIONS)[number];

const list = (words: readonly string[]) => words.map((w) => `'${w}'`).join(", ");

const TABLES = `CREATE TABLE review_ends (
  review_id INTEGER PRIMARY KEY REFERENCES reviews(id),
  kind TEXT NOT NULL CHECK (kind IN (${list(Object.keys(REVIEW_ENDS))})),
  ended_by INTEGER REFERENCES users(id),
  ended_at TEXT NOT NULL,
  why TEXT NOT NULL CHECK (length(trim(why)) >= 5)
);
CREATE TRIGGER review_ends_no_change BEFORE UPDATE ON review_ends
BEGIN SELECT RAISE(ABORT, 'The end of a review is never changed.'); END;
CREATE TRIGGER review_ends_no_delete BEFORE DELETE ON review_ends
BEGIN SELECT RAISE(ABORT, 'The end of a review is never deleted.'); END;
-- DC-31: only an answer is cancelled, and an answer is never passed over as if it had not been given.
CREATE TRIGGER review_ends_kind BEFORE INSERT ON review_ends
WHEN (NEW.kind = 'cancelled') <> ((SELECT responded_at FROM reviews WHERE id = NEW.review_id) IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'Only an answered review is cancelled, and an answered review is only cancelled.'); END;
-- DC-32: a review that ended is not answered afterwards.
CREATE TRIGGER reviews_ended_locked BEFORE UPDATE ON reviews
WHEN EXISTS (SELECT 1 FROM review_ends e WHERE e.review_id = OLD.id)
BEGIN SELECT RAISE(ABORT, 'This review has ended and takes no answer.'); END;

CREATE TABLE issue_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  kind TEXT NOT NULL CHECK (kind IN (${list(ISSUE_DECISIONS)})),
  round INTEGER,
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)),
  CHECK ((kind = 'held') = (decided_by IS NULL)),
  CHECK (kind NOT IN ('reply', 'settled', 'go') OR length(trim(reason)) >= 5)
);
CREATE INDEX issue_decisions_by_issue ON issue_decisions(issue_id, id);
CREATE TRIGGER issue_decisions_no_change BEFORE UPDATE ON issue_decisions
BEGIN SELECT RAISE(ABORT, 'A decision is never changed. Decide again instead.'); END;
CREATE TRIGGER issue_decisions_no_delete BEFORE DELETE ON issue_decisions
BEGIN SELECT RAISE(ABORT, 'A decision is never deleted.'); END;
-- AC-08: what the Quality Approver decides about an issue is never decided by its author.
CREATE TRIGGER issue_decisions_not_author BEFORE INSERT ON issue_decisions
WHEN NEW.kind IN ('settled', 'signature', 'wait', 'go') AND NEW.decided_by = (SELECT author_id FROM issues WHERE id = NEW.issue_id)
BEGIN SELECT RAISE(ABORT, 'The author of an issue does not decide this about it.'); END;`;

/** DC-06, DC-31: the database itself refuses an approval while a review of the last round stands unanswered, or none does. */
const APPROVED_AS_REVIEWED = `CREATE TRIGGER issues_approved_as_reviewed BEFORE UPDATE OF status ON issues
WHEN NEW.status = 'approved' AND OLD.status = 'in_review' AND (
  NOT EXISTS (SELECT 1 FROM reviews r WHERE r.issue_id = OLD.id AND r.responded_at IS NOT NULL
    AND r.round = (SELECT MAX(round) FROM reviews WHERE issue_id = OLD.id) AND NOT EXISTS (SELECT 1 FROM review_ends e WHERE e.review_id = r.id))
  OR EXISTS (SELECT 1 FROM reviews r WHERE r.issue_id = OLD.id AND r.responded_at IS NULL
    AND r.round = (SELECT MAX(round) FROM reviews WHERE issue_id = OLD.id) AND NOT EXISTS (SELECT 1 FROM review_ends e WHERE e.review_id = r.id))
  OR EXISTS (SELECT 1 FROM reviews r WHERE r.issue_id = OLD.id AND r.reviewer_id = NEW.approver_id AND r.responded_at IS NOT NULL
    AND r.round = (SELECT MAX(round) FROM reviews WHERE issue_id = OLD.id) AND NOT EXISTS (SELECT 1 FROM review_ends e WHERE e.review_id = r.id))
)
BEGIN SELECT RAISE(ABORT, 'An issue is approved once every reviewer has answered on it as it is, by someone who did not review it.'); END;`;

/**
 * DC-35: an issue that waited past its date takes effect on the day it does, and the record says that day. Only an issue
 * AEGIS itself held may move its date, only forward and only as it takes effect; its Effective copy, which printed the
 * date first planned, is then made again.
 */
export const HELD_THEN_EFFECTIVE = `(OLD.status = 'approved' AND NEW.status = 'effective' AND NEW.effective_date > OLD.effective_date
    AND EXISTS (SELECT 1 FROM issue_decisions x WHERE x.issue_id = OLD.id AND x.kind = 'held'))`;

/** The whole step, the same text for a new store and for one brought up from schema 23. `lock` is the approval lock with the rule above. */
export const reviewedIsApproved = (lock: string) => `ALTER TABLE reviews ADD COLUMN read_sha256 TEXT;
${TABLES}
${APPROVED_AS_REVIEWED}
DROP TRIGGER issues_locked_after_approval;
${lock}`;
