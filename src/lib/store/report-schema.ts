/**
 * Schema 28: the one door (RP-01 to RP-07), step 6 of the design of 22 December 2026.
 *
 * What a person reported is kept in their own words and never changes. What they remember later is added under it. Quality
 * sorts it once: into the record it belongs in, into an answer, or with an earlier report. When somebody may have been hurt,
 * a question stands before Pharmacovigilance from the moment it was sent, and only the QPPV or the deputy answers it.
 */
export const REPORT_TABLES = ["reports", "report_notes", "report_sorts", "safety_questions", "safety_steps", "safety_answers"] as const;

/** Whoever answers whether it is a safety case, in the order they are asked. */
export const PV_ROLES = ["qppv", "qppv_deputy"] as const;
export const HARMS = ["no", "yes", "unsure"] as const;
export type Harm = (typeof HARMS)[number];
export const LEVELS = ["minor", "major", "critical"] as const;
export type Level = (typeof LEVELS)[number];
/** The records a report becomes. The other two ways are an answer, and an earlier report it is kept with. */
export const RECORD_WAYS = ["complaint", "deviation", "nonconformance"] as const;
export const WAYS = [...RECORD_WAYS, "answer", "joined"] as const;
export type Way = (typeof WAYS)[number];
/** What brought it before Pharmacovigilance. */
export const BECAUSE = ["report", "note", "sorting", "complaint"] as const;
export type Because = (typeof BECAUSE)[number];

const list = (of: readonly string[]) => of.map((v) => `'${v}'`).join(", ");
const never = (table: string, what: string) => `CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table}
BEGIN SELECT RAISE(ABORT, '${what} is never deleted.'); END;`;
const locked = (table: string, what: string) => `CREATE TRIGGER ${table}_no_change BEFORE UPDATE ON ${table}
BEGIN SELECT RAISE(ABORT, '${what} is never changed.'); END;
${never(table, what)}`;

/** Schema 28 widens the roles. The table is rebuilt with every row: a CHECK cannot be widened in place. */
export const userRolesTable = (name: string, roles: readonly string[]) => `CREATE TABLE ${name} (
  user_id INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN (${roles.map((r) => `'${r}'`).join(",")})),
  granted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, role)
);`;

export const REPORTS = `CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE CHECK (number GLOB 'RPT-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9]*'),
  -- The fingerprint of what was sent, and from which page: a phone that sends twice on a poor line is given the same number twice,
  -- and one that sends another answer after it sends another report.
  draft TEXT NOT NULL UNIQUE CHECK (length(draft) BETWEEN 8 AND 64),
  words TEXT NOT NULL CHECK (length(trim(words)) >= 5),
  harm TEXT NOT NULL CHECK (harm IN (${list(HARMS)})),
  -- The word AEGIS asked about, when the answer stayed no.
  harm_word TEXT NOT NULL DEFAULT '' CHECK (harm_word = '' OR harm = 'no'),
  who TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  product TEXT NOT NULL DEFAULT '',
  batch TEXT NOT NULL DEFAULT '',
  no_product INTEGER NOT NULL DEFAULT 0 CHECK (no_product = 0 OR (no_product = 1 AND product = '' AND batch = '')),
  happened_on TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  photo_sha256 TEXT REFERENCES files(sha256),
  by_id INTEGER NOT NULL REFERENCES users(id),
  sent_at TEXT NOT NULL,
  -- RP-01: when somebody may have been hurt, their words are enough. Otherwise it says which product, or that it is about none.
  CHECK (harm <> 'no' OR no_product = 1 OR product <> '')
);
CREATE INDEX reports_by_person ON reports (by_id, sent_at);
${locked("reports", "What a person reported")}
CREATE TABLE report_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id INTEGER NOT NULL REFERENCES reports(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  words TEXT NOT NULL CHECK (length(trim(words)) >= 2),
  -- It tells that somebody was unwell or hurt.
  harm INTEGER NOT NULL DEFAULT 0 CHECK (harm IN (0, 1)),
  photo_sha256 TEXT REFERENCES files(sha256),
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  UNIQUE (report_id, no)
);
${locked("report_notes", "What was added to a report")}
CREATE TABLE report_sorts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id INTEGER NOT NULL REFERENCES reports(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  way TEXT NOT NULL CHECK (way IN (${list(WAYS)})),
  record_id INTEGER UNIQUE REFERENCES qa_records(id),
  joined_id INTEGER REFERENCES reports(id),
  level TEXT CHECK (level IN (${list(LEVELS)})),
  -- How serious, in one line; or what the person who reported it reads.
  words TEXT NOT NULL CHECK (length(trim(words)) >= 5),
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  UNIQUE (report_id, no),
  CHECK ((way IN (${list(RECORD_WAYS)})) = (record_id IS NOT NULL) AND (record_id IS NOT NULL) = (level IS NOT NULL)),
  CHECK ((way = 'joined') = (joined_id IS NOT NULL) AND (joined_id IS NULL OR joined_id <> report_id))
);
CREATE INDEX report_sorts_joined ON report_sorts (joined_id) WHERE joined_id IS NOT NULL;
${locked("report_sorts", "How a report was sorted")}
CREATE TRIGGER report_sorts_by_quality BEFORE INSERT ON report_sorts
WHEN NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = NEW.by_id AND r.role IN ('document_controller', 'quality_approver', 'system_admin'))
BEGIN SELECT RAISE(ABORT, 'Quality sorts what people report.'); END;
-- RP-04: one report is one record. It is sorted again only when that record was withdrawn or cancelled, or when somebody added to it after the record ended.
CREATE TRIGGER report_sorts_one_record BEFORE INSERT ON report_sorts
WHEN EXISTS (SELECT 1 FROM report_sorts s JOIN qa_records r ON r.id = s.record_id WHERE s.report_id = NEW.report_id AND r.state NOT IN ('withdrawn', 'cancelled')
  AND (r.closed_at IS NULL OR NOT EXISTS (SELECT 1 FROM report_notes n WHERE n.report_id = NEW.report_id AND n.at > r.closed_at)))
BEGIN SELECT RAISE(ABORT, 'This report already has its record.'); END;
CREATE TABLE safety_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id INTEGER UNIQUE REFERENCES reports(id),
  record_id INTEGER UNIQUE REFERENCES qa_records(id),
  because TEXT NOT NULL CHECK (because IN (${list(BECAUSE)})),
  -- The clock: when it was sent, never when it was opened.
  asked_at TEXT NOT NULL,
  -- The Chief Executive Officer was told that it is serious.
  ceo_at TEXT, ceo_by INTEGER REFERENCES users(id),
  CHECK ((report_id IS NULL) <> (record_id IS NULL)),
  CHECK ((ceo_at IS NULL) = (ceo_by IS NULL))
);
CREATE TRIGGER safety_questions_locked BEFORE UPDATE ON safety_questions
WHEN NEW.id IS NOT OLD.id OR NEW.report_id IS NOT OLD.report_id OR NEW.record_id IS NOT OLD.record_id OR NEW.because IS NOT OLD.because OR NEW.asked_at IS NOT OLD.asked_at
  OR (OLD.ceo_at IS NOT NULL AND (NEW.ceo_at IS NOT OLD.ceo_at OR NEW.ceo_by IS NOT OLD.ceo_by))
BEGIN SELECT RAISE(ABORT, 'When Pharmacovigilance was asked, and when the Chief Executive Officer was told, is written once.'); END;
${never("safety_questions", "A question to Pharmacovigilance")}
-- RP-05: each time they had it before them, and each time Quality called them. More harm told later is opened, or called about, again.
CREATE TABLE safety_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES safety_questions(id),
  kind TEXT NOT NULL CHECK (kind IN ('opened', 'called')),
  -- Whom Quality spoke to.
  who TEXT NOT NULL DEFAULT '' CHECK ((kind = 'called') = (who <> '')),
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL
);
CREATE INDEX safety_steps_by_question ON safety_steps (question_id, kind, at);
CREATE TRIGGER safety_steps_opened_by_pv BEFORE INSERT ON safety_steps
WHEN NEW.kind = 'opened' AND NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = NEW.by_id AND r.role IN (${list(PV_ROLES)}))
BEGIN SELECT RAISE(ABORT, 'Only Pharmacovigilance opens a question that is put to them.'); END;
${locked("safety_steps", "When Pharmacovigilance opened a question, and when it was called,")}
CREATE TABLE safety_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES safety_questions(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  safety_case INTEGER NOT NULL CHECK (safety_case IN (0, 1)),
  serious INTEGER NOT NULL DEFAULT 0 CHECK (serious = 0 OR (serious = 1 AND safety_case = 1)),
  reason TEXT NOT NULL DEFAULT '',
  -- Its number in the safety database. It may come later, and is then written once.
  case_no TEXT NOT NULL DEFAULT '' CHECK (case_no = '' OR safety_case = 1),
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  UNIQUE (question_id, no),
  -- RP-06: "no" says why, and so does an answer that changes an earlier one.
  CHECK (length(trim(reason)) >= 5 OR (safety_case = 1 AND no = 1))
);
CREATE TRIGGER safety_answers_by_pv BEFORE INSERT ON safety_answers
WHEN NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = NEW.by_id AND r.role IN (${list(PV_ROLES)}))
BEGIN SELECT RAISE(ABORT, 'Only Pharmacovigilance says whether it is a safety case.'); END;
CREATE TRIGGER safety_answers_locked BEFORE UPDATE ON safety_answers
WHEN NEW.id IS NOT OLD.id OR NEW.question_id IS NOT OLD.question_id OR NEW.no IS NOT OLD.no OR NEW.safety_case IS NOT OLD.safety_case OR NEW.serious IS NOT OLD.serious
  OR NEW.reason IS NOT OLD.reason OR NEW.by_id IS NOT OLD.by_id OR NEW.at IS NOT OLD.at OR (OLD.case_no <> '' AND NEW.case_no IS NOT OLD.case_no)
BEGIN SELECT RAISE(ABORT, 'What Pharmacovigilance answered is never changed. A new answer is written under it.'); END;
${never("safety_answers", "What Pharmacovigilance answered")}`;
