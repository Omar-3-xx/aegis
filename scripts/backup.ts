// BR-01 and BR-02: one backup of the database and every stored file, with its manifest.
import { backup } from "../src/lib/backup.ts";
import { dataDir, getDb } from "../src/lib/store/db.ts";

const m = backup(getDb(), dataDir());
const records = Object.values(m.counts).reduce((a, b) => a + b, 0);
console.log(`Backup ${m.name}: ${records} records, ${m.files.length} files, chain head ${m.chainHead?.seq ?? 0}.`);
