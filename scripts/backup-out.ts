// BR-01: the copy away from the host. Run on the host by the laptop copy (scripts/off-host/), over ssh.
//
//   node scripts/backup-out.ts                     writes the newest backup (a new one if it is older than 26 hours)
//                                                  as one ZIP to standard output, and nothing else to it
//   node scripts/backup-out.ts --newest             writes the name of that backup, so the laptop asks for it only when it does not
//                                                  keep it already
//   node scripts/backup-out.ts --checked <backup name> <sha256 of the ZIP> <where>
//                                                  records, after the laptop checked its copy against the manifest,
//                                                  that the backup is now kept away from the host
//   node scripts/backup-out.ts --anchor <record number> <hash> <where>
//                                                  checks, before the laptop fetches anything, that the chain on the
//                                                  host still reaches the head of the newest copy it keeps (B3);
//                                                  exit code 1, an audit record and a notice if it does not
import { archiveOfBackup, checkOffHostAnchor, latestBackup, recordOffHostCopy } from "../src/lib/backup-copy.ts";
import { prepareStore } from "../src/lib/setup.ts";
import { dataDir, getDb } from "../src/lib/store/db.ts";

const db = getDb();
prepareStore(db);
const args = process.argv.slice(2);

if (args[0] === "--checked") {
  const [, name, sha, ...where] = args;
  if (!name || !sha) {
    console.error("Usage: node scripts/backup-out.ts --checked <backup name> <sha256> <where>");
    process.exit(2);
  }
  recordOffHostCopy(db, name, sha, where.join(" "));
  console.error(`Recorded: backup ${name} is kept away from the host.`);
} else if (args[0] === "--anchor") {
  const [, seq, hash, ...where] = args;
  if (!/^\d+$/.test(seq ?? "") || !/^[0-9a-f]{64}$/.test(hash ?? "")) {
    console.error("Usage: node scripts/backup-out.ts --anchor <record number> <sha256> <where>");
    process.exit(2);
  }
  const result = checkOffHostAnchor(db, Number(seq), hash, where.join(" "));
  console.error(result.message);
  if (!result.ok) process.exit(1);
} else if (args[0] === "--newest") {
  console.log(latestBackup(db, dataDir()).name);
} else if (args.length) {
  console.error("Usage: node scripts/backup-out.ts  |  --newest  |  --checked <backup name> <sha256> <where>  |  --anchor <record number> <sha256> <where>");
  process.exit(2);
} else {
  const manifest = latestBackup(db, dataDir());
  const bytes = archiveOfBackup(dataDir(), manifest);
  console.error(`Backup ${manifest.name}: ${bytes.length} bytes.`);
  await new Promise<void>((resolve, reject) => process.stdout.write(bytes, (error) => (error ? reject(error) : resolve())));
}
