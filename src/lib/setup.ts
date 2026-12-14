import { SYSTEM } from "./audit.ts";
import { seedDepartments } from "./settings.ts";
import type { Db } from "./store/db.ts";
import { recordRelease } from "./version.ts";

/** Runs on every start: records the release (CM-03) and the QAS001 department list (DC-04) once. Safe to repeat. */
export function prepareStore(db: Db) {
  recordRelease(db);
  if (!(db.prepare("SELECT 1 FROM departments LIMIT 1").get())) seedDepartments(db, SYSTEM);
}
