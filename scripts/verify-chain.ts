// AT-03: walks the whole audit chain and reports the first broken record. Exit code 1 when broken.
import { verifyChain } from "../src/lib/audit.ts";
import { getDb } from "../src/lib/store/db.ts";

const result = verifyChain(getDb());
if (result.ok) {
  console.log(`Audit trail intact: ${result.count} records, chain head ${result.head.slice(0, 16)}.`);
} else {
  console.error(`Audit trail BROKEN at record ${result.brokenAt}: ${result.problem}`);
  process.exitCode = 1;
}
