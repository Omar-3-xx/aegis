// Creates the first System Administrator on a new, empty store, and prints a one-time set-up code for them.
// Usage: node scripts/bootstrap-admin.ts <HR id> "<full name>" "<job title>" [work e-mail]
import { AegisError } from "../src/lib/audit.ts";
import { prepareStore } from "../src/lib/setup.ts";
import { getDb } from "../src/lib/store/db.ts";
import { bootstrapAdmin, issueSetupCode } from "../src/lib/users.ts";

const [hrId, name, jobTitle, email] = process.argv.slice(2);
if (!hrId || !name || !jobTitle) {
  console.error('Usage: node scripts/bootstrap-admin.ts <HR id> "<full name>" "<job title>" [work e-mail]');
  process.exit(2);
}
try {
  const db = getDb();
  prepareStore(db);
  const admin = bootstrapAdmin(db, { hrId, name, jobTitle, email: email ?? null });
  const code = issueSetupCode(db, admin, admin.id);
  console.log(`${admin.name} is the first System Administrator. Their set-up code, valid 72 hours: ${code}`);
} catch (error) {
  console.error(error instanceof AegisError ? error.message : error);
  process.exitCode = 1;
}
