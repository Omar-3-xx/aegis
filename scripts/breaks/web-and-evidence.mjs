// The lead's own fixes of the minor findings (audit of 18 December 2026), each broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const B = [
  ["Image sniff: PNG", "src/lib/files.ts", `if (mime === "image/png" && !startsWith(bytes, PNG))`, `if (false)`, "tests/web.test.ts", "first bytes"],
  ["Image sniff: JPEG", "src/lib/files.ts", `if (mime === "image/jpeg" && !startsWith(bytes, JPEG))`, `if (false)`, "tests/web.test.ts", "first bytes"],
  ["Word sniff", "src/lib/files.ts", `if (mime === ALLOWED_DOCX && !startsWith(bytes, ZIP))`, `if (false)`, "tests/web.test.ts", "first bytes"],
  ["HSTS sent in production", "next.config.ts", `...(production ? [{ key: "Strict-Transport-Security"`, `...(false ? [{ key: "Strict-Transport-Security"`, "tests/web.test.ts", "HTTPS only"],
  ["HSTS two years", "next.config.ts", `max-age=63072000; includeSubDomains`, `max-age=86400`, "tests/web.test.ts", "HTTPS only"],
  ["Freeze: change request named", "src/lib/version.ts", `&& !/^CC-\\d{4}-\\d{3}$/.test(r.changeRef.trim())`, ``, "tests/compliance.test.ts", "names its approved change request"],
  ["Freeze: only after the frozen release", "src/lib/version.ts", `.filter((r) => laterThan(r.version, frozenAt) && `, `.filter((r) => `, "tests/compliance.test.ts", "names its approved change request"],
  ["Freeze: frozen release must exist", "src/lib/version.ts", `if (!list.some((r) => r.version === frozenAt)) return`, `if (false) return`, "tests/compliance.test.ts", "names its approved change request"],
  ["Version order by numbers", "src/lib/version.ts", `return (x[i] ?? 0) > (y[i] ?? 0);`, `return String(x[i]) > String(y[i]);`, "tests/compliance.test.ts", "names its approved change request"],
  ["Own assessment refused", "src/lib/training.ts", `if (row.user_id === quality.id) throw new AegisError("This is your own assessment.`, `if (false) throw new AegisError("This is your own assessment.`, "tests/training.test.ts", "never records, marks or corrects"],
  ["Own correction refused", "src/lib/training.ts", `if (row.user_id === quality.id) throw new AegisError("This is your own training record. Another person in Quality corrects it.");`, ``, "tests/training.test.ts", "never records, marks or corrects"],
  ["Inspector's Word master list filtered", "src/lib/exports.ts", "const rows = registerFor(db, user);", "const rows = registerFor(db, { ...user, roles: [...user.roles, \"document_controller\"] });", "tests/export.test.ts", "names no document or issue in preparation"],
  ["Every requirement has a risk or a reason", "validation/urs.json", `"riskNote": "How names are shown.`, `"riskNoteX": "How names are shown.`, "tests/compliance.test.ts", "says in writing why"],
];
let bad = 0;
for (const [name, file, from, to, test, filter] of B) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", test, "-t", filter], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
