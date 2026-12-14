// Prints the current authenticator code of a demonstration account, so a new password can be set in the demo without a phone.
// Refuses anything but the fictional demonstration store.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { codeAt } from "../src/lib/auth/totp.ts";

const hrId = (process.argv[2] ?? "").trim().toUpperCase();
if (!/^DEMO-\d{3}$/.test(hrId)) {
  console.error("Give a demonstration HR id, for example: node scripts/demo-code.ts DEMO-004");
  process.exit(1);
}
const list = readFileSync(join(import.meta.dirname, "..", ".demo-data", "demo-accounts.txt"), "utf8");
const line = list.split("\n").find((l) => l.includes(`with ${hrId} `));
const key = line ? /authenticator key (\S+)/.exec(line)?.[1] : undefined;
if (!key) {
  console.error(`${hrId} needs no authenticator code (its role does not use one), or is not a demonstration account.`);
  process.exit(1);
}
const now = Math.floor(Date.now() / 1000);
console.log(`${codeAt(key, now)}  (valid for ${30 - (now % 30)} more seconds)`);
