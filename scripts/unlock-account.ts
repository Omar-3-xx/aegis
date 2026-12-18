// Unlocks a locked System Administrator's account, on the host, when no System Administrator can sign in (AC-05).
// Every other account is unlocked by a System Administrator on the People screen. The unlock is recorded with its reason.
// Usage: node scripts/unlock-account.ts <HR id> "<reason>"
import { AegisError } from "../src/lib/audit.ts";
import { prepareStore } from "../src/lib/setup.ts";
import { getDb } from "../src/lib/store/db.ts";
import { unlockOnHost } from "../src/lib/users.ts";

const [hrId, reason] = process.argv.slice(2);
if (!hrId || !reason) {
  console.error('Usage: node scripts/unlock-account.ts <HR id> "<reason>"');
  process.exit(2);
}
try {
  const db = getDb();
  prepareStore(db);
  const user = unlockOnHost(db, hrId, reason);
  console.log(`The account of ${user.name} is unlocked. They sign in with their own password.`);
} catch (error) {
  console.error(error instanceof AegisError ? error.message : error);
  process.exitCode = 1;
}
