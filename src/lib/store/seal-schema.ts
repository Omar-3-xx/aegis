/**
 * Schema 18: the audit of 18 December 2026, B4 and B5.
 *
 * B5: a review, once answered, is locked by the database itself, as every other answer in AEGIS is. Only the screen
 * stopped a second answer before.
 *
 * B4: the seals of locked records (seals.ts). Each night AEGIS takes a SHA-256 fingerprint of every record that is
 * locked for good (an approved CAPA plan, a release decision, a closed record, a completed training) and keeps it here.
 * One audit record a night carries the fingerprint of that night's seals, so a seal cannot be changed without
 * breaking the audit chain. The next nights compare each record with its seal: a record changed in the file, behind
 * AEGIS's back, is found. A seal is never changed and never deleted.
 */
export const SEAL_TABLES = ["record_seals"] as const;

export const SEALS = `CREATE TABLE record_seals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  tbl TEXT NOT NULL,
  row_key TEXT NOT NULL,
  cols TEXT NOT NULL,
  hash TEXT NOT NULL,
  audit_seq INTEGER NOT NULL,
  UNIQUE (kind, row_key)
);
CREATE INDEX record_seals_by_night ON record_seals(audit_seq);
CREATE TRIGGER record_seals_no_change BEFORE UPDATE ON record_seals
BEGIN SELECT RAISE(ABORT, 'A seal is never changed.'); END;
CREATE TRIGGER record_seals_no_delete BEFORE DELETE ON record_seals
BEGIN SELECT RAISE(ABORT, 'A seal is never deleted.'); END;
-- DC-06, B5 of the audit of 18 December 2026: an answered review is never rewritten.
CREATE TRIGGER reviews_answered_locked BEFORE UPDATE ON reviews
WHEN OLD.responded_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'A review, once answered, is never changed.'); END;`;
