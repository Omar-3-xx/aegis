/**
 * Schema 30: the small path of a small thing (DV-14, RL-13), step 7 of the design of 22 December 2026.
 *
 * dv_repeats is the answer of a Quality Approver on the earlier deviations AEGIS found beside this one: the same department and
 * the same kind of cause within twelve months. The same cause raises its class; another cause is said, with why.
 *
 * nc_carried is how many of each batch were really returned, destroyed or released when a disposition was carried out. AEGIS
 * sets them against what was set apart, so nobody adds them up by hand, and a difference is never closed in silence.
 *
 * au_given is to whom AEGIS gave the notice, the report or the plans of an audit, when, and when that person opened it (AU-14).
 * A Chief Executive Officer with no account is given the report by hand: that line has no user, and says how it was given.
 * au_offers is what the head of the area offers to do about a finding, by whom and by when; au_replies is what the auditor said
 * of the answer, and the CAPA that was opened from it (AU-15).
 *
 * report_handed is when whoever sent a report gave its number to the person who complained: the acknowledgement of a complaint
 * that is opened from it (CP-10).
 */
export const SMALL_PATH_TABLES = ["dv_repeats", "nc_carried", "au_given", "au_offers", "au_replies", "report_handed"] as const;

const approver = (column: string) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role = 'quality_approver')`;
const ended = (record: string) => `(SELECT closed_at FROM qa_records WHERE id = ${record}) IS NOT NULL`;
const kept = (table: string, what: string) => `CREATE TRIGGER ${table}_locked BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, '${what} is never changed.'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT, '${what} is never deleted.'); END;`;

export const SMALL_PATH = `CREATE TABLE dv_repeats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  earlier TEXT NOT NULL CHECK (length(trim(earlier)) >= 5),
  same INTEGER NOT NULL CHECK (same IN (0, 1)),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX dv_repeats_by_record ON dv_repeats(record_id, id);
CREATE TRIGGER dv_repeats_by_approver BEFORE INSERT ON dv_repeats
WHEN NOT ${approver("NEW.by_id")} OR NEW.by_id = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR ${ended("NEW.record_id")}
  OR EXISTS (SELECT 1 FROM dv_repeats WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'A Quality Approver who does not own the deviation says whether it repeats an earlier one, before it is closed.'); END;
${kept("dv_repeats", "Whether a deviation repeats an earlier one")}

CREATE TABLE nc_carried (
  event_id INTEGER NOT NULL REFERENCES nc_events(id),
  line_id INTEGER NOT NULL REFERENCES nc_lines(id),
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (event_id, line_id)
);
CREATE TRIGGER nc_carried_with_its_step BEFORE INSERT ON nc_carried
WHEN NOT EXISTS (SELECT 1 FROM nc_events e JOIN nc_lines l ON l.record_id = e.record_id WHERE e.id = NEW.event_id AND l.id = NEW.line_id AND e.kind = 'done' AND e.struck_at IS NULL AND NOT ${ended("e.record_id")})
  OR EXISTS (SELECT 1 FROM nc_carried WHERE event_id = NEW.event_id AND line_id = NEW.line_id)
BEGIN SELECT RAISE(ABORT, 'A quantity is written once, with the step that carried the disposition out.'); END;
${kept("nc_carried", "A quantity that was carried out")}

CREATE TABLE au_given (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  what TEXT NOT NULL CHECK (what IN ('notice', 'report', 'plans')),
  user_id INTEGER REFERENCES users(id),
  part TEXT NOT NULL CHECK (part IN ('head', 'management', 'ceo', 'qppv')),
  at TEXT NOT NULL,
  opened_at TEXT,
  note TEXT NOT NULL DEFAULT '',
  by_id INTEGER NOT NULL REFERENCES users(id),
  UNIQUE (record_id, what, user_id, part, at),
  CHECK (opened_at IS NULL OR (user_id IS NOT NULL AND opened_at >= at)),
  CHECK (user_id IS NOT NULL OR (what = 'report' AND part = 'ceo' AND length(trim(note)) >= 5))
);
CREATE INDEX au_given_by_user ON au_given(user_id, record_id);
CREATE TRIGGER au_given_in_time BEFORE INSERT ON au_given
WHEN NEW.opened_at IS NOT NULL OR (NEW.what <> 'notice' AND NOT EXISTS (SELECT 1 FROM au_events e WHERE e.record_id = NEW.record_id AND e.kind = 'approved' AND e.struck_at IS NULL)) OR ${ended("NEW.record_id")}
BEGIN SELECT RAISE(ABORT, 'The report of an audit is given to nobody before it is approved.'); END;
CREATE TRIGGER au_given_locked BEFORE UPDATE ON au_given
WHEN OLD.opened_at IS NOT NULL OR NEW.opened_at IS NULL OR NEW.id IS NOT OLD.id OR NEW.record_id IS NOT OLD.record_id OR NEW.what IS NOT OLD.what OR NEW.user_id IS NOT OLD.user_id OR NEW.part IS NOT OLD.part OR NEW.at IS NOT OLD.at OR NEW.note IS NOT OLD.note OR NEW.by_id IS NOT OLD.by_id
BEGIN SELECT RAISE(ABORT, 'Who was given the papers of an audit, and when they opened them, is never changed.'); END;
CREATE TRIGGER au_given_no_delete BEFORE DELETE ON au_given BEGIN SELECT RAISE(ABORT, 'Who was given the papers of an audit is never deleted.'); END;

CREATE TABLE au_offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  finding_id INTEGER NOT NULL REFERENCES au_findings(id),
  round INTEGER NOT NULL CHECK (round >= 1),
  text TEXT NOT NULL CHECK (length(trim(text)) >= 5),
  proof TEXT NOT NULL CHECK (length(trim(proof)) >= 3),
  owner_id INTEGER NOT NULL REFERENCES users(id),
  due_on TEXT NOT NULL,
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX au_offers_by_finding ON au_offers(finding_id, round);
CREATE TRIGGER au_offers_while_open BEFORE INSERT ON au_offers
WHEN EXISTS (SELECT 1 FROM au_findings f WHERE f.id = NEW.finding_id AND (f.closed_at IS NOT NULL OR f.struck_at IS NOT NULL OR f.answered_at IS NULL)) OR EXISTS (SELECT 1 FROM au_replies r WHERE r.finding_id = NEW.finding_id AND r.accepted = 1)
BEGIN SELECT RAISE(ABORT, 'What is offered is written with the answer, and stays once it was accepted.'); END;
${kept("au_offers", "What was offered for a finding")}

CREATE TABLE au_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  finding_id INTEGER NOT NULL REFERENCES au_findings(id),
  accepted INTEGER NOT NULL CHECK (accepted IN (0, 1)),
  reason TEXT NOT NULL DEFAULT '',
  capa_id INTEGER REFERENCES qa_records(id),
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  CHECK (accepted = 1 OR length(trim(reason)) >= 5),
  CHECK ((accepted = 1) = (capa_id IS NOT NULL))
);
CREATE UNIQUE INDEX au_replies_accepted_once ON au_replies(finding_id) WHERE accepted = 1;
CREATE INDEX au_replies_by_finding ON au_replies(finding_id, id);
-- AU-15: nobody accepts their own answer, and an answer that is accepted says what is done.
CREATE TRIGGER au_replies_independent BEFORE INSERT ON au_replies
WHEN EXISTS (SELECT 1 FROM au_findings f JOIN au_audits a ON a.record_id = f.record_id WHERE f.id = NEW.finding_id
    AND (f.answered_at IS NULL OR f.closed_at IS NOT NULL OR f.struck_at IS NOT NULL OR f.answered_by = NEW.by_id OR a.auditee_id IS NEW.by_id))
  OR (NEW.accepted = 1 AND NOT EXISTS (SELECT 1 FROM au_offers o WHERE o.finding_id = NEW.finding_id))
BEGIN SELECT RAISE(ABORT, 'An answer is accepted or sent back by somebody who did not write it and does not head what was audited, and only when it says what is done.'); END;
${kept("au_replies", "What was said of an answer")}

CREATE TABLE report_handed (
  report_id INTEGER PRIMARY KEY REFERENCES reports(id),
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id)
);
CREATE TRIGGER report_handed_by_its_sender BEFORE INSERT ON report_handed
WHEN NEW.by_id IS NOT (SELECT by_id FROM reports WHERE id = NEW.report_id) OR EXISTS (SELECT 1 FROM report_handed WHERE report_id = NEW.report_id)
BEGIN SELECT RAISE(ABORT, 'Only whoever sent the report writes that its number was given, once.'); END;
${kept("report_handed", "When the number of a report was given")}
`;
