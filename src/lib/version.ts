import { audit, SYSTEM } from "./audit.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso } from "./time.ts";

/**
 * CM-03: AEGIS shows its version, and every release is listed with its date and its change control reference.
 * A new release is one more line at the top of RELEASES and the same version in package.json (a test holds the
 * two together). After validation, the change control reference is the approved change request (NF-03).
 */
export const RELEASES = [
  {
    version: "1.2.0",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Two more kinds of controlled document: a Report, coded with category R (QAR001), and an Appendix of a manual, SOP or policy, numbered after it (QAM001-A1). A document's page lists its appendices apart from its forms (DC-02).",
  },
  {
    version: "1.1.0",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "An SOP is written in AEGIS: the author fills in the sections of the SOP template, AEGIS fills in the control details and lays it out as the controlled paper, and its PDF becomes the draft that is reviewed, signed in ink and read (DC-19).",
  },
  {
    version: "1.0.0",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Release 1: document control, training, the staff link from Phoenix, the audit trail, backup and the weekly restore test, the compliance matrix.",
  },
] as const;

export const APP_VERSION: string = RELEASES[0].version;

/** Records the running release once, when it first starts on a store. */
export function recordRelease(db: Db) {
  const r = RELEASES[0];
  if (db.prepare("SELECT 1 FROM releases WHERE version = ?").get(r.version)) return;
  tx(db, () => {
    db.prepare("INSERT INTO releases (version, released_on, change_ref, notes) VALUES (?, ?, ?, ?)").run(r.version, r.releasedOn, r.changeRef, r.notes);
    audit(db, SYSTEM, { action: "Release installed", entity: "release", ref: r.version, summary: `AEGIS ${r.version} installed (change control: ${r.changeRef}).`, after: r }, nowIso());
  });
}

export function releases(db: Db) {
  return db.prepare("SELECT version, released_on, change_ref, notes FROM releases ORDER BY released_on DESC, version DESC").all() as {
    version: string; released_on: string; change_ref: string; notes: string;
  }[];
}
