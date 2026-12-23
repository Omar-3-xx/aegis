import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// TR-22, certificates expire: each part is broken on purpose, its test is run, the file is restored, and the test
// must FAIL.
const TA = "src/lib/training-attempts.ts", CP = "app/(app)/training/certificate/[number]/page.tsx", CL = "app/(app)/training/certificates/page.tsx";
const TD = "src/lib/todo.ts", HP = "app/(app)/page.tsx";
const T = "tests/training-tests.test.ts", F = "TR-22";
const B = [
  ["1 a certificate never expires", TA, "return c.valid_until && c.valid_until < today ? \"expired\" : \"valid\";", "return \"valid\";", T, F],
  ["2 it expires on its last valid day", TA, "c.valid_until < today ?", "c.valid_until <= today ?", T, F],
  ["3 a refresher on the day it was completed is counted", TA, "if (refresher <= c.completed_on)", "if (refresher < c.completed_on)", T, F],
  ["4 the days given to do the refresher are left out", TA, "return addDays(refresher, num(db, \"P-05\"));", "return refresher;", T, F],
  ["5 the refresher date Quality sets is ignored", TA, "const mmdd = String(getParam(db, \"P-06\"));\n  let refresher", "const mmdd = \"07-01\";\n  let refresher", T, F],
  ["6 the induction expires too", TA, "if (!c.code) return null;", "if (!c) return null;", T, F],
  ["7 an expired withdrawn certificate says expired", TA, "  if (c.withdrawn_at) return \"withdrawn\";\n  if (c.issue_status === \"obsolete\") return \"earlier\";\n  return c.valid_until", "  if (c.valid_until && c.valid_until < today) return \"expired\";\n  if (c.withdrawn_at) return \"withdrawn\";\n  if (c.issue_status === \"obsolete\") return \"earlier\";\n  return c.valid_until", T, F],
  ["8 the list is not given the day", TA, "like, like, like, like).map((c) => withValidity(db, c as Omit<Certificate, \"valid_until\">));", "like, like, like, like).map((c) => ({ ...(c as Certificate), valid_until: null }));", T, F],
  ["9 the certificate page does not say it expired", CP, ") : state === \"expired\" ? (", ") : state === \"never\" ? (", T, F],
  ["10 the certificate page does not show the day", CP, "{c.valid_until ? <dd>Valid until", "{false ? <dd>Valid until", T, F],
  ["11 the list does not show the day", CL, "(c.valid_until ? dateIn(lang, c.valid_until) : say(\"No end\", \"بلا نهاية\"))", "\"\"", T, F],
  ["12 Home tells of it a day late", TA, "!c.valid_until || c.valid_until > limit) continue;", "!c.valid_until || c.valid_until >= limit) continue;", T, F],
  ["13 a newer certificate does not take the old one's place", TA, "    if (seen.has(key)) continue;\n", "    if (false) continue;\n", T, F],
  ["14 a person who has left is still told of", TA, "if (c.person_status !== \"active\" || c.issue_status", "if (c.issue_status", T, F],
  ["15 a withdrawn certificate is still told of", TA, "if (!c.code || c.withdrawn_at) continue;", "if (!c.code) continue;", T, F],
  ["16 the person is not told of their own", TD, ".filter((x) => x.user_id === user.id)) {", ".filter((x) => x.user_id === -1)) {", T, F],
  ["17 Home does not list the others' certificates", HP, "{expiring.length ? (", "{false ? (", T, F],
  ["18 the list never says Expires soon", CL, "c.valid_until <= soon ?", "c.valid_until < \"0000\" ?", T, F],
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
