/**
 * Schema 33: the month, the gaps and the inspection file (MN-01 to MN-05, GP-01 to GP-03, IN-01 to IN-04), step 10 of the
 * design of 22 December 2026.
 *
 * month_pages holds one page for each month: the day it was made, the last day to sign it, and, once a Quality Approver
 * signed it or it went to the Chief Executive Officer without a signature, the figures as they stood at that moment, each
 * with the list it was counted from. month_ceo is how the page reached them: opened by themselves, or given by hand.
 *
 * gaps_found is what was missing in the system itself, such as a job title with no training: when it was found and when it
 * was mended. gap_words is whoever said that one is intended, and why, or took that back.
 *
 * inspection_files is each file made for an inspection: what it is about, what it holds and lacks, and the very paper.
 * inspection_words is when Quality gave it to the Inspector, or took it back. Nothing is ever given by itself.
 */
export const MONTH_TABLES = ["month_pages", "month_ceo", "gaps_found", "gap_words", "inspection_files", "inspection_words"] as const;

/** GP-01: what is looked for. */
export const GAP_KINDS = ["sops", "titles", "passwords", "roles", "forms"] as const;

/** MN-04: how the office is written in the staff list, in small letters. */
export const CEO_TITLES = ["chief executive officer", "ceo", "c.e.o", "c.e.o.", "chief executive officer (ceo)"] as const;
const ceo = (column: string) => `EXISTS (SELECT 1 FROM users u WHERE u.id = ${column} AND u.status = 'active' AND lower(trim(u.job_title)) IN (${CEO_TITLES.map((t) => `'${t}'`).join(", ")}))`;

const holds = (column: string, ...roles: string[]) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role IN (${roles.map((r) => `'${r}'`).join(", ")}))`;
const QUALITY = ["document_controller", "quality_approver", "system_admin"];
const moved = (...columns: string[]) => columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ");
/** INSERT OR REPLACE takes the row that was there away and asks no other trigger, so a row that is there already is never written again. */
const once = (table: string, what: string, ...same: string[]) => `CREATE TRIGGER ${table}_once BEFORE INSERT ON ${table} WHEN EXISTS (SELECT 1 FROM ${table} WHERE ${same.join(" OR ")})
BEGIN SELECT RAISE(ABORT, '${what} is never written over.'); END;`;
/** A table whose rows are written once: the seals find it by this trigger. */
const kept = (table: string, what: string) => `CREATE TRIGGER ${table}_locked BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, '${what} is never changed.'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT, '${what} is never deleted.'); END;`;

export const MONTHS_AND_FILES = `CREATE TABLE month_pages (
  month TEXT PRIMARY KEY CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
  made_on TEXT NOT NULL,
  made_at TEXT NOT NULL,
  due_on TEXT NOT NULL,
  passed_at TEXT,
  figures TEXT CHECK (figures IS NULL OR json_valid(figures)),
  frozen_at TEXT,
  signed_by INTEGER REFERENCES users(id),
  signed_at TEXT,
  note TEXT NOT NULL DEFAULT '',
  CHECK (due_on > made_on),
  CHECK ((signed_by IS NULL) = (signed_at IS NULL)),
  CHECK ((figures IS NULL) = (frozen_at IS NULL)),
  CHECK ((figures IS NULL) = (signed_at IS NULL AND passed_at IS NULL)),
  CHECK (note = '' OR signed_at IS NOT NULL)
);
${once("month_pages", "The page of a month", "month = NEW.month")}
CREATE TRIGGER month_pages_begins_open BEFORE INSERT ON month_pages
WHEN NEW.signed_at IS NOT NULL OR NEW.passed_at IS NOT NULL OR NEW.note <> ''
BEGIN SELECT RAISE(ABORT, 'The page of a month is made first, and signed after it.'); END;
-- MN-03: the figures are kept once, and neither they nor a signature is ever changed.
CREATE TRIGGER month_pages_locked BEFORE UPDATE ON month_pages
WHEN ${moved("month", "made_on", "made_at", "due_on")} OR OLD.signed_at IS NOT NULL
  OR (OLD.figures IS NOT NULL AND (${moved("figures", "frozen_at", "passed_at")}))
BEGIN SELECT RAISE(ABORT, 'The figures of a month are never changed once they are kept, and a signed page never changes.'); END;
CREATE TRIGGER month_pages_by_approver BEFORE UPDATE OF signed_by ON month_pages
WHEN NEW.signed_by IS NOT NULL AND NOT ${holds("NEW.signed_by", "quality_approver")}
BEGIN SELECT RAISE(ABORT, 'Only a Quality Approver signs the page of a month.'); END;
-- MN-04: it goes to the Chief Executive Officer without a signature only once its last day has passed.
CREATE TRIGGER month_pages_passed_late BEFORE UPDATE OF passed_at ON month_pages
WHEN NEW.passed_at IS NOT NULL AND OLD.passed_at IS NULL AND (NEW.signed_at IS NOT NULL OR substr(NEW.passed_at, 1, 10) < OLD.due_on)
BEGIN SELECT RAISE(ABORT, 'A page goes on without a signature only after its last day.'); END;
CREATE TRIGGER month_pages_no_delete BEFORE DELETE ON month_pages BEGIN SELECT RAISE(ABORT, 'The page of a month is never deleted.'); END;

CREATE TABLE month_ceo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month TEXT NOT NULL REFERENCES month_pages(month),
  way TEXT NOT NULL CHECK (way IN ('opened', 'by_hand')),
  signed INTEGER NOT NULL CHECK (signed IN (0, 1)),
  how TEXT NOT NULL DEFAULT '',
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  CHECK (way = 'opened' OR length(trim(how)) >= 5)
);
-- MN-04: once for the page as it went without a signature, and once for the signed one.
CREATE UNIQUE INDEX month_ceo_once ON month_ceo(month, way, signed, by_id) WHERE way = 'opened';
CREATE TRIGGER month_ceo_after_it_went BEFORE INSERT ON month_ceo
WHEN (SELECT figures FROM month_pages WHERE month = NEW.month) IS NULL OR NEW.signed <> ((SELECT signed_at FROM month_pages WHERE month = NEW.month) IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'A page reaches the Chief Executive Officer only once it is signed, or its last day has passed.'); END;
CREATE TRIGGER month_ceo_by_whom BEFORE INSERT ON month_ceo
WHEN NOT CASE NEW.way WHEN 'opened' THEN ${ceo("NEW.by_id")} ELSE ${holds("NEW.by_id", ...QUALITY)} END
BEGIN SELECT RAISE(ABORT, 'The Chief Executive Officer opens the page of a month, and somebody of Quality gives it by hand.'); END;
${once("month_ceo", "How the page of a month reached the Chief Executive Officer", "id = NEW.id", "(NEW.way = 'opened' AND way = 'opened' AND month = NEW.month AND signed = NEW.signed AND by_id = NEW.by_id)")}
${kept("month_ceo", "How the page of a month reached the Chief Executive Officer")}

CREATE TABLE gaps_found (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN (${GAP_KINDS.map((k) => `'${k}'`).join(", ")})),
  ref TEXT NOT NULL CHECK (length(trim(ref)) >= 1),
  says TEXT NOT NULL CHECK (length(trim(says)) >= 1),
  found_at TEXT NOT NULL,
  mended_at TEXT,
  CHECK (mended_at IS NULL OR mended_at >= found_at)
);
CREATE UNIQUE INDEX gaps_found_one_open ON gaps_found(kind, ref) WHERE mended_at IS NULL;
CREATE TRIGGER gaps_found_begins_open BEFORE INSERT ON gaps_found WHEN NEW.mended_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'A gap is found first, and mended after it.'); END;
${once("gaps_found", "What was found missing", "id = NEW.id", "(kind = NEW.kind AND ref = NEW.ref AND mended_at IS NULL)")}
CREATE TRIGGER gaps_found_kept BEFORE UPDATE ON gaps_found
WHEN ${moved("id", "kind", "ref", "says", "found_at")} OR OLD.mended_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'What was found missing is never changed; it is mended once.'); END;
CREATE TRIGGER gaps_found_no_delete BEFORE DELETE ON gaps_found BEGIN SELECT RAISE(ABORT, 'What was found missing is never deleted.'); END;

CREATE TABLE gap_words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  gap_id INTEGER NOT NULL REFERENCES gaps_found(id),
  word TEXT NOT NULL CHECK (word IN ('intended', 'again')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL
);
CREATE INDEX gap_words_by_gap ON gap_words(gap_id);
CREATE TRIGGER gap_words_by_quality BEFORE INSERT ON gap_words WHEN NOT ${holds("NEW.by_id", ...QUALITY)}
BEGIN SELECT RAISE(ABORT, 'Only Quality says that a gap is intended.'); END;
${once("gap_words", "What was said of a gap", "id = NEW.id")}
${kept("gap_words", "What was said of a gap")}

CREATE TABLE inspection_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE CHECK (number GLOB 'IF-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9]*'),
  about TEXT NOT NULL CHECK (about IN ('document', 'person')),
  document_id INTEGER REFERENCES documents(id),
  issue_id INTEGER REFERENCES issues(id),
  user_id INTEGER REFERENCES users(id),
  title TEXT NOT NULL CHECK (length(trim(title)) >= 3),
  holds TEXT NOT NULL CHECK (json_valid(holds)),
  missing INTEGER NOT NULL CHECK (missing >= 0),
  pages INTEGER NOT NULL CHECK (pages > 0),
  sha256 TEXT NOT NULL REFERENCES files(sha256),
  made_by INTEGER NOT NULL REFERENCES users(id),
  made_at TEXT NOT NULL,
  CHECK ((about = 'document') = (document_id IS NOT NULL) AND (about = 'document') = (issue_id IS NOT NULL) AND (about = 'person') = (user_id IS NOT NULL))
);
CREATE TRIGGER inspection_files_by_quality BEFORE INSERT ON inspection_files WHEN NOT ${holds("NEW.made_by", ...QUALITY)}
BEGIN SELECT RAISE(ABORT, 'Only Quality makes an inspection file.'); END;
${once("inspection_files", "An inspection file", "id = NEW.id", "number = NEW.number")}
${kept("inspection_files", "An inspection file")}

CREATE TABLE inspection_words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL REFERENCES inspection_files(id),
  word TEXT NOT NULL CHECK (word IN ('given', 'taken_back')),
  -- The people it was given to: whoever held the Inspector role at that moment.
  to_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(to_ids)),
  reason TEXT NOT NULL DEFAULT '',
  by_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  CHECK (word = 'given' OR length(trim(reason)) >= 5),
  CHECK ((word = 'given') = (json_array_length(to_ids) > 0))
);
CREATE INDEX inspection_words_by_file ON inspection_words(file_id);
CREATE TRIGGER inspection_words_by_quality BEFORE INSERT ON inspection_words WHEN NOT ${holds("NEW.by_id", ...QUALITY)}
BEGIN SELECT RAISE(ABORT, 'Only Quality gives an inspection file to the Inspector.'); END;
${once("inspection_words", "When an inspection file was given", "id = NEW.id")}
${kept("inspection_words", "When an inspection file was given")}`;
