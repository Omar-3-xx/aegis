/**
 * Schema 26: whose work it is (GEN-14, GEN-15), step 4 of the design of 22 December 2026.
 *
 * AEGIS works out who has each piece of work from the records each time a list is read, and keeps none of it. What it keeps
 * is only what a person said: "this is not mine", with why, and who it went to. `item` is the piece of work as the lists
 * name it. `holder_id` is set when the work is one person's own (their review, their training): it then waits with whoever
 * gave it to them. It is empty when several people may do the work, and one of the others has it now. The last word counts,
 * and every word stays: nothing here is changed or deleted.
 */
export const PASS_TABLES = ["work_passes"] as const;

export const PASSES = `CREATE TABLE work_passes (
  id INTEGER PRIMARY KEY,
  item TEXT NOT NULL CHECK (length(item) BETWEEN 3 AND 200),
  holder_id INTEGER REFERENCES users(id),
  by_id INTEGER NOT NULL REFERENCES users(id),
  to_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  at TEXT NOT NULL,
  CHECK (by_id <> to_id),
  -- A person's own work moves between them and whoever gave it to them, and nowhere else.
  CHECK (holder_id IS NULL OR holder_id IN (by_id, to_id))
);
CREATE INDEX work_passes_item ON work_passes (item, holder_id, id);
CREATE INDEX work_passes_to ON work_passes (to_id);
CREATE TRIGGER work_passes_no_change BEFORE UPDATE ON work_passes
BEGIN SELECT RAISE(ABORT, 'Who passed work on, and why, is never changed.'); END;
CREATE TRIGGER work_passes_no_delete BEFORE DELETE ON work_passes
BEGIN SELECT RAISE(ABORT, 'Who passed work on, and why, is never deleted.'); END;`;
