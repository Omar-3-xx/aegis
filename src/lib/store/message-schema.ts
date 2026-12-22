/**
 * Schema 27: what AEGIS tells a person inside Phoenix, and the way from Phoenix to a password (MS-01 to MS-05, AC-17), step
 * 5 of the design of 22 December 2026.
 *
 * AEGIS writes nothing to Phoenix. It keeps here the lines it prepared for each person, and Phoenix reads them. What was
 * told is never changed or deleted: only the moment Phoenix took it and the moment its reader opened it are added, each once. `message_steps` holds what a person
 * was already told of each piece of work, so nothing is told twice. `phoenix_entries` holds each ticket Phoenix signed for a
 * person, by its fingerprint only: it opens the page that chooses a password once, and never again.
 */
export const MESSAGE_TABLES = ["messages", "message_steps", "phoenix_link", "phoenix_entries", "training_leaves"] as const;

/** `team` tells a line manager of a password in their team; `admin` tells a System Administrator that somebody was not reached. */
export const MESSAGE_KINDS = ["daily", "harm", "recall", "authority", "password", "team", "admin"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
/** What was said of one piece of work: that it came, that its day is near, that it is late, that it is a week late, at once, on its last day, and that nobody opened it. */
export const MESSAGE_STEPS = ["new", "soon", "late", "week", "now", "last", "unopened"] as const;
export type MessageStep = (typeof MESSAGE_STEPS)[number];

const now = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
const LOCKED_BUT = (table: string, columns: string[], once: string[]) =>
  `CREATE TRIGGER ${table}_locked BEFORE UPDATE ON ${table}
WHEN ${columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ")} OR ${once.map((c) => `(OLD.${c} IS NOT NULL AND NEW.${c} IS NOT OLD.${c})`).join(" OR ")}
BEGIN SELECT RAISE(ABORT, 'What was told, and who came in, is never changed.'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table}
BEGIN SELECT RAISE(ABORT, 'What was told, and who came in, is never deleted.'); END;`;

export const MESSAGES = `CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN (${MESSAGE_KINDS.map((k) => `'${k}'`).join(", ")})),
  day TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 80),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 5 AND 400),
  -- A place inside AEGIS, never an address of somewhere else.
  href TEXT NOT NULL CHECK (substr(href, 1, 1) = '/' AND substr(href, 2, 1) NOT IN ('/', '\\')),
  -- The work an urgent one is about, by its keys in the lists: read here only, never given to Phoenix.
  work TEXT NOT NULL DEFAULT '[]' CHECK (json_type(work) = 'array'),
  made_at TEXT NOT NULL,
  handed_at TEXT,
  opened_at TEXT
);
-- One a day at most: only what cannot wait comes besides.
CREATE UNIQUE INDEX messages_one_a_day ON messages (user_id, day) WHERE kind = 'daily';
CREATE INDEX messages_by_time ON messages (made_at);
${LOCKED_BUT("messages", ["id", "user_id", "kind", "day", "title", "body", "href", "work", "made_at"], ["handed_at", "opened_at"])}
CREATE TABLE message_steps (
  user_id INTEGER NOT NULL REFERENCES users(id),
  item TEXT NOT NULL,
  step TEXT NOT NULL CHECK (step IN (${MESSAGE_STEPS.map((s) => `'${s}'`).join(", ")})),
  at TEXT NOT NULL,
  PRIMARY KEY (user_id, item, step)
);
-- One row: whom the messages go to, how far they are prepared, when a look last ended, when Phoenix last read them, and the
-- days on which the administrators were told that Phoenix is silent and that somebody's list could not be read.
CREATE TABLE phoenix_link (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  goes_to TEXT NOT NULL DEFAULT '[]',
  prepared_on TEXT,
  looked_on TEXT,
  looked_to INTEGER NOT NULL DEFAULT 0,
  looked_at TEXT,
  read_at TEXT,
  quiet_on TEXT,
  failed_on TEXT
);
INSERT INTO phoenix_link (id) VALUES (1);
CREATE TABLE phoenix_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_sha256 TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  pass_sha256 TEXT NOT NULL UNIQUE,
  at TEXT NOT NULL,
  ends_at INTEGER NOT NULL,
  used_at TEXT
);
${LOCKED_BUT("phoenix_entries", ["id", "ticket_sha256", "user_id", "pass_sha256", "at", "ends_at"], ["used_at"])}
-- TR-25: the line manager said when a person on leave is back; their open training is due that day.
CREATE TABLE training_leaves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  training_id INTEGER NOT NULL REFERENCES training(id),
  by_id INTEGER NOT NULL REFERENCES users(id),
  was_due TEXT NOT NULL,
  back_on TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (${now}),
  CHECK (back_on > was_due)
);
CREATE INDEX training_leaves_by_training ON training_leaves (training_id, id);
CREATE TRIGGER training_leaves_no_change BEFORE UPDATE ON training_leaves
BEGIN SELECT RAISE(ABORT, 'Why a training is due later is never changed.'); END;
CREATE TRIGGER training_leaves_no_delete BEFORE DELETE ON training_leaves
BEGIN SELECT RAISE(ABORT, 'Why a training is due later is never deleted.'); END;`;
