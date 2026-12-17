/**
 * Schema 13: numbered printed copies (PC-01 to PC-09), as QAS001 7.3 and its forms QAS001-F02 (distribution and
 * withdrawal) and QAS001-F04 (destruction) describe them. pc_copies holds each copy where it stands now; pc_events holds
 * everything that happened to it, in order, and is only ever added to.
 *
 * That a copy is to be collected is never stored: it follows from the status of its issue, so it is true the moment the
 * issue stops being Effective. The rules that protect the record are triggers, as everywhere in AEGIS.
 */
export const COPY_TABLES = ["pc_copies", "pc_events"] as const;

const holds = (column: string, ...roles: string[]) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role IN (${roles.map((r) => `'${r}'`).join(", ")}))`;
const effective = (issue: string) => `(SELECT status FROM issues WHERE id = ${issue}) = 'effective'`;
const moved = (...columns: string[]) => columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ");

const TABLES = `CREATE TABLE pc_copies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  copy_no INTEGER NOT NULL CHECK (copy_no BETWEEN 1 AND 999),
  department TEXT NOT NULL REFERENCES departments(code),
  place TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(place)) >= 2),
  holder_id INTEGER NOT NULL REFERENCES users(id),
  replaces_id INTEGER REFERENCES pc_copies(id),
  state TEXT NOT NULL CHECK (state IN ('issued', 'received', 'returned', 'destroyed', 'lost', 'void')),
  prints INTEGER NOT NULL DEFAULT 0 CHECK (prints >= 0),
  reviewed_on TEXT,
  issued_at TEXT NOT NULL,
  issued_by INTEGER NOT NULL REFERENCES users(id),
  UNIQUE (issue_id, copy_no)
);
CREATE INDEX pc_copies_by_holder ON pc_copies(holder_id, state);
CREATE UNIQUE INDEX pc_copies_replaced_once ON pc_copies(replaces_id) WHERE state <> 'void';
CREATE TABLE pc_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  copy_id INTEGER NOT NULL REFERENCES pc_copies(id),
  kind TEXT NOT NULL CHECK (kind IN ('issued', 'printed', 'received', 'handed', 'reviewed', 'returned', 'lost', 'destroyed', 'void')),
  on_day TEXT NOT NULL,
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  holder_id INTEGER NOT NULL REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '',
  CHECK (kind NOT IN ('handed', 'lost', 'destroyed', 'void') OR length(trim(note)) >= 5)
);
CREATE INDEX pc_events_by_copy ON pc_events(copy_id, id);`;

const RULES = `${COPY_TABLES.map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, 'A printed copy and its history are never deleted.'); END;`).join("\n")}
CREATE TRIGGER pc_events_no_change BEFORE UPDATE ON pc_events
BEGIN SELECT RAISE(ABORT, 'What happened to a copy is never rewritten.'); END;
-- PC-01: a copy is of the Effective issue, takes the next number and is given by Document Control.
CREATE TRIGGER pc_copies_new BEFORE INSERT ON pc_copies
WHEN NOT ${effective("NEW.issue_id")} OR NEW.state <> 'issued' OR NEW.prints <> 0
  OR NEW.copy_no <> (SELECT COALESCE(MAX(copy_no), 0) + 1 FROM pc_copies WHERE issue_id = NEW.issue_id)
  OR NOT ${holds("NEW.issued_by", "document_controller")}
BEGIN SELECT RAISE(ABORT, 'Document Control gives the next copy number, and only of the Effective issue.'); END;
-- PC-01: what a copy is never changes: its issue, its number, its place and who gave it.
CREATE TRIGGER pc_copies_locked BEFORE UPDATE ON pc_copies
WHEN ${moved("id", "issue_id", "copy_no", "department", "place", "replaces_id", "issued_at", "issued_by")}
BEGIN SELECT RAISE(ABORT, 'The number, the issue and the place of a copy never change.'); END;
-- PC-02: a copy is printed while it is being given out and its issue is Effective; every print counts.
CREATE TRIGGER pc_copies_print BEFORE UPDATE OF prints ON pc_copies
WHEN NEW.prints <> OLD.prints AND (NEW.prints <> OLD.prints + 1 OR OLD.state <> 'issued' OR NEW.state <> 'issued' OR NOT ${effective("OLD.issue_id")})
BEGIN SELECT RAISE(ABORT, 'A copy is printed only before it is received, and only while its issue is Effective.'); END;
-- PC-03 to PC-06: the only ways a copy moves.
CREATE TRIGGER pc_copies_path BEFORE UPDATE OF state ON pc_copies
WHEN NEW.state <> OLD.state AND NOT (
  (OLD.state = 'issued' AND NEW.state = 'received' AND OLD.prints > 0 AND ${effective("OLD.issue_id")})
  OR (OLD.state = 'issued' AND NEW.state = 'void' AND OLD.prints = 0)
  OR (OLD.state = 'received' AND NEW.state = 'issued' AND NEW.holder_id <> OLD.holder_id AND ${effective("OLD.issue_id")})
  OR (OLD.state IN ('issued', 'received') AND NEW.state IN ('returned', 'lost') AND OLD.prints > 0)
  OR (OLD.state = 'lost' AND NEW.state = 'returned')
  OR (OLD.state = 'returned' AND NEW.state = 'destroyed')
)
BEGIN SELECT RAISE(ABORT, 'A copy cannot move that way.'); END;
-- PC-07: a copy changes hands only while it is out, and is signed for again.
CREATE TRIGGER pc_copies_holder BEFORE UPDATE OF holder_id ON pc_copies
WHEN NEW.holder_id <> OLD.holder_id AND (NEW.state <> 'issued' OR OLD.state NOT IN ('issued', 'received') OR NOT ${effective("OLD.issue_id")})
BEGIN SELECT RAISE(ABORT, 'A copy changes hands only while it is out, and is then signed for again.'); END;
-- PC-03: only the person who holds a copy signs for it.
CREATE TRIGGER pc_events_received_by_holder BEFORE INSERT ON pc_events
WHEN NEW.kind = 'received' AND NEW.by_id <> (SELECT holder_id FROM pc_copies WHERE id = NEW.copy_id)
BEGIN SELECT RAISE(ABORT, 'Only the person who holds a copy signs for it.'); END;
-- PC-05: Quality takes a copy back and destroys it, and no one takes back their own.
CREATE TRIGGER pc_events_by_quality BEFORE INSERT ON pc_events
WHEN (NEW.kind IN ('returned', 'lost', 'destroyed') AND NOT ${holds("NEW.by_id", "document_controller", "quality_approver")})
  OR (NEW.kind = 'returned' AND NEW.by_id = (SELECT holder_id FROM pc_copies WHERE id = NEW.copy_id))
  OR (NEW.kind IN ('issued', 'printed', 'handed', 'reviewed', 'void') AND NOT ${holds("NEW.by_id", "document_controller")})
BEGIN SELECT RAISE(ABORT, 'Quality records this, and no one takes back their own copy.'); END;`;

export const COPIES = `${TABLES}
${RULES}`;
