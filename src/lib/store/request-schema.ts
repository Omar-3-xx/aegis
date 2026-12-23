/**
 * Schema 32: from the cause to the SOP to the training (DC-44 to DC-49, CA-10, CA-11), step 8 of the design of 22 December 2026.
 *
 * sop_requests is QAS001-F01: a new SOP, a change to one, or its cancellation, asked for by a person or by an action of a
 * CAPA or a change; what the Quality Approver decided, on the signed paper or in AEGIS; and the issue that was opened from it.
 *
 * action_documents ties an action to the SOP it changes, or to the new one it asks for, and keeps the proof AEGIS put on the
 * action when that issue was in use and everyone had signed that they read it. When that issue will not come any more, it
 * keeps the day, and the owner of the action reports it by hand.
 *
 * periodic_answers is what the owner of the work said when the review of a document came near. forms_kept is a form that
 * stays in use when its SOP is cancelled, because another SOP works with it. capa_counts is how often the problem of a CAPA
 * happened before it and after it, as it stood on the day of the check; capa_waits is a check put off once, and why.
 */
export const REQUEST_TABLES = ["sop_requests", "action_documents", "periodic_answers", "forms_kept", "capa_counts", "capa_waits"] as const;

const approver = (column: string) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role = 'quality_approver')`;
const ended = (record: string) => `(SELECT closed_at FROM qa_records WHERE id = ${record}) IS NOT NULL`;
const kept = (table: string, what: string) => `CREATE TRIGGER ${table}_locked BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, '${what} is never changed.'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT, '${what} is never deleted.'); END;`;
const ASKED = ["number", "kind", "title", "document_id", "department", "why", "who", "soon", "source", "record_id", "action_id", "from_issue_id", "asked_by", "asked_at", "due_on"];
/** P-11: whether a decision is signed in AEGIS (1), or stands on the signed paper alone, whose scan is then needed (0). */
const ON_PAPER = "COALESCE((SELECT value FROM settings WHERE key = 'request_signed_in_aegis'), '0') <> '1'";

export const REQUESTS = `CREATE TABLE sop_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('new', 'change', 'cancel')),
  title TEXT NOT NULL CHECK (length(trim(title)) >= 3),
  document_id INTEGER REFERENCES documents(id),
  department TEXT REFERENCES departments(code),
  why TEXT NOT NULL CHECK (length(trim(why)) >= 5),
  who TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(who)),
  soon TEXT NOT NULL CHECK (soon IN ('normal', 'urgent')),
  source TEXT NOT NULL CHECK (source IN ('person', 'action', 'change', 'periodic')),
  record_id INTEGER REFERENCES qa_records(id),
  action_id INTEGER UNIQUE REFERENCES qa_actions(id),
  from_issue_id INTEGER REFERENCES issues(id),
  asked_by INTEGER NOT NULL REFERENCES users(id),
  asked_at TEXT NOT NULL,
  due_on TEXT NOT NULL,
  decision TEXT CHECK (decision IN ('yes', 'no')),
  reason TEXT NOT NULL DEFAULT '',
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  recorded_by INTEGER REFERENCES users(id),
  signed_on TEXT,
  scan_sha256 TEXT REFERENCES files(sha256),
  started_at TEXT,
  started_by INTEGER REFERENCES users(id),
  issue_id INTEGER REFERENCES issues(id),
  withdrawn_at TEXT,
  withdrawn_by INTEGER REFERENCES users(id),
  withdrawn_why TEXT NOT NULL DEFAULT '',
  CHECK ((kind = 'new') = (document_id IS NULL)),
  CHECK ((source IN ('action', 'change')) = (record_id IS NOT NULL)),
  CHECK ((source = 'action') = (action_id IS NOT NULL)),
  CHECK ((source = 'periodic') = (from_issue_id IS NOT NULL)),
  CHECK ((decision IS NULL) = (decided_by IS NULL) AND (decision IS NULL) = (decided_at IS NULL) AND (decision IS NULL) = (recorded_by IS NULL)),
  CHECK (decision IS NOT 'no' OR length(trim(reason)) >= 5),
  CHECK ((scan_sha256 IS NULL) = (signed_on IS NULL)),
  CHECK ((started_at IS NULL) = (started_by IS NULL)),
  CHECK (started_at IS NULL OR kind = 'cancel' OR issue_id IS NOT NULL),
  CHECK (withdrawn_at IS NULL OR (withdrawn_by IS NOT NULL AND length(trim(withdrawn_why)) >= 5))
);
CREATE INDEX sop_requests_by_document ON sop_requests(document_id);
CREATE INDEX sop_requests_by_issue ON sop_requests(issue_id);
CREATE INDEX sop_requests_by_asker ON sop_requests(asked_by);
CREATE UNIQUE INDEX sop_requests_scan_once ON sop_requests(scan_sha256);
CREATE TRIGGER sop_requests_begins_open BEFORE INSERT ON sop_requests
WHEN NEW.started_at IS NOT NULL OR NEW.withdrawn_at IS NOT NULL OR NEW.scan_sha256 IS NOT NULL OR (NEW.decision IS NOT NULL AND NEW.source <> 'action')
BEGIN SELECT RAISE(ABORT, 'A request is asked first, and decided after it.'); END;
-- DC-44: what was asked for is never rewritten.
CREATE TRIGGER sop_requests_asked_locked BEFORE UPDATE ON sop_requests
WHEN ${ASKED.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ")} OR NEW.id IS NOT OLD.id
BEGIN SELECT RAISE(ABORT, 'What was asked for is never rewritten. Withdraw it and ask again.'); END;
-- DC-45: a Quality Approver decides, once; what is decided, begun or withdrawn stays.
CREATE TRIGGER sop_requests_decided_locked BEFORE UPDATE ON sop_requests
WHEN (OLD.decision IS NOT NULL AND (NEW.decision IS NOT OLD.decision OR NEW.reason IS NOT OLD.reason OR NEW.decided_by IS NOT OLD.decided_by OR NEW.decided_at IS NOT OLD.decided_at OR NEW.recorded_by IS NOT OLD.recorded_by))
  OR (OLD.scan_sha256 IS NOT NULL AND (NEW.scan_sha256 IS NOT OLD.scan_sha256 OR NEW.signed_on IS NOT OLD.signed_on))
  OR (OLD.started_at IS NOT NULL AND (NEW.started_at IS NOT OLD.started_at OR NEW.started_by IS NOT OLD.started_by OR NEW.issue_id IS NOT OLD.issue_id))
  OR OLD.withdrawn_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'What was decided on a request is never changed.'); END;
CREATE TRIGGER sop_requests_by_approver BEFORE UPDATE OF decision ON sop_requests
WHEN NEW.decision IS NOT NULL AND OLD.decision IS NULL AND (NOT ${approver("NEW.decided_by")} OR (NEW.scan_sha256 IS NULL AND ${ON_PAPER}))
BEGIN SELECT RAISE(ABORT, 'A request is decided by a Quality Approver, on the signed QAS001-F01.'); END;
CREATE TRIGGER sop_requests_agreed_with_plan BEFORE INSERT ON sop_requests
WHEN NEW.decision IS NOT NULL AND (NEW.decision <> 'yes' OR NOT ${approver("NEW.decided_by")})
BEGIN SELECT RAISE(ABORT, 'The request of an action is agreed by the Quality Approver of its plan.'); END;
-- DC-46: nothing is opened before it was agreed, and never without its signed form while the paper is the record.
CREATE TRIGGER sop_requests_start BEFORE UPDATE OF started_at ON sop_requests
WHEN NEW.started_at IS NOT NULL AND OLD.started_at IS NULL AND (NEW.decision IS NOT 'yes' OR NEW.withdrawn_at IS NOT NULL OR (NEW.scan_sha256 IS NULL AND ${ON_PAPER}))
BEGIN SELECT RAISE(ABORT, 'An SOP is opened from a request that was agreed, with its signed QAS001-F01.'); END;
CREATE TRIGGER sop_requests_withdrawn_in_time BEFORE UPDATE OF withdrawn_at ON sop_requests
WHEN NEW.withdrawn_at IS NOT NULL AND (OLD.started_at IS NOT NULL OR OLD.decision IS 'no')
BEGIN SELECT RAISE(ABORT, 'A request is withdrawn before the writing starts.'); END;
CREATE TRIGGER sop_requests_no_delete BEFORE DELETE ON sop_requests BEGIN SELECT RAISE(ABORT, 'A request is never deleted.'); END;

CREATE TABLE action_documents (
  action_id INTEGER PRIMARY KEY REFERENCES qa_actions(id),
  document_id INTEGER REFERENCES documents(id),
  new_title TEXT CHECK (new_title IS NULL OR length(trim(new_title)) >= 3),
  proof_issue_id INTEGER REFERENCES issues(id),
  proof_signed INTEGER,
  proof_at TEXT,
  ended_at TEXT,
  CHECK (document_id IS NULL OR new_title IS NULL),
  CHECK ((proof_issue_id IS NULL) = (proof_at IS NULL) AND (proof_issue_id IS NULL) = (proof_signed IS NULL)),
  CHECK (proof_signed IS NULL OR proof_signed > 0)
);
CREATE INDEX action_documents_by_document ON action_documents(document_id);
CREATE TRIGGER action_documents_locked BEFORE UPDATE ON action_documents
WHEN NEW.action_id IS NOT OLD.action_id OR OLD.proof_at IS NOT NULL OR OLD.ended_at IS NOT NULL
  OR ((NEW.document_id IS NOT OLD.document_id OR NEW.new_title IS NOT OLD.new_title) AND (SELECT status FROM qa_actions WHERE id = OLD.action_id) <> 'draft')
BEGIN SELECT RAISE(ABORT, 'The SOP of an approved action is never changed. Withdraw the action, with a reason, and add another.'); END;
-- CA-10: the proof is an issue in use, opened from the request of this very action, that nobody has still to sign for.
CREATE TRIGGER action_documents_proof BEFORE UPDATE OF proof_at ON action_documents
WHEN NEW.proof_at IS NOT NULL AND (
  NOT EXISTS (SELECT 1 FROM sop_requests q JOIN issues i ON i.id = q.issue_id WHERE q.action_id = NEW.action_id AND i.id = NEW.proof_issue_id AND i.status = 'effective')
  OR NEW.proof_signed IS NOT (SELECT COUNT(DISTINCT t.user_id) FROM training t WHERE t.issue_id = NEW.proof_issue_id AND t.status = 'done' AND t.kind <> 'correction'))
BEGIN SELECT RAISE(ABORT, 'An action is proven by the issue it asked for, once that is in use.'); END;
CREATE TRIGGER action_documents_no_delete BEFORE DELETE ON action_documents BEGIN SELECT RAISE(ABORT, 'The SOP of an action is never deleted.'); END;
-- CA-10: whoever wrote the SOP of an action does not verify the action.
CREATE TRIGGER qa_actions_verified_not_writer BEFORE UPDATE OF status ON qa_actions
WHEN NEW.status = 'verified' AND EXISTS (SELECT 1 FROM sop_requests q JOIN issues i ON i.id = q.issue_id WHERE q.action_id = NEW.id AND i.author_id = NEW.verified_by)
BEGIN SELECT RAISE(ABORT, 'Whoever wrote the SOP of an action does not verify it.'); END;

CREATE TABLE periodic_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  review_on TEXT NOT NULL,
  still INTEGER NOT NULL CHECK (still IN (0, 1)),
  note TEXT NOT NULL CHECK (length(trim(note)) >= 5),
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  UNIQUE (issue_id, review_on)
);
CREATE TRIGGER periodic_answers_in_use BEFORE INSERT ON periodic_answers
WHEN (SELECT status FROM issues WHERE id = NEW.issue_id) IS NOT 'effective' OR NEW.review_on IS NOT (SELECT next_review_date FROM issues WHERE id = NEW.issue_id)
BEGIN SELECT RAISE(ABORT, 'The owner answers for the issue in use, once for each review.'); END;
${kept("periodic_answers", "What the owner of a document said at its review")}

CREATE TABLE forms_kept (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  form_id INTEGER NOT NULL REFERENCES documents(id),
  cancelled_id INTEGER NOT NULL REFERENCES documents(id),
  for_id INTEGER NOT NULL REFERENCES documents(id),
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  UNIQUE (form_id, cancelled_id),
  CHECK (for_id <> cancelled_id AND for_id <> form_id)
);
CREATE INDEX forms_kept_by_home ON forms_kept(for_id);
CREATE TRIGGER forms_kept_of_the_sop BEFORE INSERT ON forms_kept
WHEN ((SELECT parent_id FROM documents WHERE id = NEW.form_id) IS NOT NEW.cancelled_id AND NOT EXISTS (SELECT 1 FROM forms_kept k WHERE k.form_id = NEW.form_id AND k.for_id = NEW.cancelled_id))
  OR (SELECT cancelled FROM documents WHERE id = NEW.for_id) <> 0 OR NOT EXISTS (SELECT 1 FROM issues i WHERE i.document_id = NEW.for_id AND i.status = 'effective') OR NOT ${approver("NEW.by_id")}
BEGIN SELECT RAISE(ABORT, 'A form is kept for another SOP in use, by a Quality Approver, when its own SOP is cancelled.'); END;
${kept("forms_kept", "Which SOP a form was kept for")}

CREATE TABLE capa_counts (
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  rev INTEGER NOT NULL,
  days INTEGER NOT NULL CHECK (days >= 1),
  before_from TEXT NOT NULL,
  before_to TEXT NOT NULL,
  before_numbers TEXT NOT NULL CHECK (json_valid(before_numbers)),
  before_open TEXT NOT NULL CHECK (json_valid(before_open)),
  after_from TEXT NOT NULL,
  after_to TEXT NOT NULL,
  after_numbers TEXT NOT NULL CHECK (json_valid(after_numbers)),
  after_open TEXT NOT NULL CHECK (json_valid(after_open)),
  counted TEXT NOT NULL,
  lacking TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (record_id, rev)
);
CREATE TRIGGER capa_counts_with_its_check BEFORE INSERT ON capa_counts
WHEN ${ended("NEW.record_id")} OR NOT EXISTS (SELECT 1 FROM ca_plans p WHERE p.record_id = NEW.record_id AND p.rev = NEW.rev AND p.checked_on IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'How often the problem happened is kept with the check of its CAPA.'); END;
${kept("capa_counts", "How often a problem happened before and after its CAPA")}

CREATE TABLE capa_waits (
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  rev INTEGER NOT NULL,
  from_on TEXT NOT NULL,
  to_on TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  PRIMARY KEY (record_id, rev),
  CHECK (to_on > from_on)
);
CREATE TRIGGER capa_waits_once BEFORE INSERT ON capa_waits
WHEN ${ended("NEW.record_id")} OR NOT EXISTS (SELECT 1 FROM ca_plans p WHERE p.record_id = NEW.record_id AND p.rev = NEW.rev AND p.check_on = NEW.from_on AND p.checked_on IS NULL)
  OR EXISTS (SELECT 1 FROM capa_waits WHERE record_id = NEW.record_id AND rev = NEW.rev)
BEGIN SELECT RAISE(ABORT, 'The check of a CAPA is put off once.'); END;
${kept("capa_waits", "Why the check of a CAPA was put off")}
`;
