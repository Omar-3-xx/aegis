import { prepareStore } from "../lib/setup.ts";
import { getDb } from "../lib/store/db.ts";

const state = globalThis as { __aegisPrepared?: boolean };

/**
 * CM-03: the release is recorded when the server starts, so its time is the time it was installed and not the time of
 * the first visit. If it fails, AEGIS still starts and says so in the log, and the first visit tries again.
 */
export function prepareOnStart() {
  if (state.__aegisPrepared) return;
  try {
    prepareStore(getDb());
    state.__aegisPrepared = true;
  } catch (error) {
    console.error("The store could not be prepared at the start; the first visit tries again:", error);
  }
}
