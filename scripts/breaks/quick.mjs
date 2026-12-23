// The quick fixes (1.43.0, the ease-of-use audit of 19 December 2026): small points across the screens. Each fix is broken
// on purpose, and the test named beside it must fail.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const QUICK = ["tests/screens.test.ts", "GEN-06 the quick fixes of the ease-of-use audit"];
const VERB = ["tests/home.test.ts", "GEN-06 the button of a training item follows its step"];
const RETRAIN = ["tests/training-tests.test.ts", "TR-17 the person sees the places to read again"];
const B = [
  ["Home says Take the test when the next step is the test", "src/lib/home.ts",
    `/^Go on/.test(item.detail) ? "Go on with the test" : /test$/.test(item.detail) ? "Take the test" : /^Read/.test(item.detail) ? "Read and sign"`,
    `/^Read/.test(item.detail) ? "Read and sign" : /test$/.test(item.detail) ? "Take the test"`, VERB],
  ["Review a draft knows its Home item", "src/lib/how-to.ts", `href: "/", waiting: "review", en:`, `href: "/", en:`, QUICK],
  ["Go there opens the item that waits", "app/(app)/how-to/page.tsx", `href={item?.href ?? href}`, `href={href}`, QUICK],
  ["The plan paper with no year asks which plan", "app/(app)/navigator/audits/plan/paper/page.tsx", `if (!asked) return <ChoosePaper`, `if (false) return <ChoosePaper`, QUICK],
  ["The plan paper lists the plans", "app/(app)/navigator/audits/plan/paper/page.tsx", `choices={plans(store).map(`, `choices={[].map(`, QUICK],
  ["The recall paper with no form asks which paper", "app/(app)/navigator/recall/[number]/paper/page.tsx", `if (!asked.form) return <ChoosePaper`, `if (false) return <ChoosePaper`, QUICK],
  ["The account shows the latest sign-in by name", "app/(app)/account/page.tsx", `[say("Latest sign-in", "آخر دخول"), signIns[0]`, `[say("Last sign-in", "آخر دخول"), signIns[0]`, QUICK],
  ["The account shows the sign-ins before it", "app/(app)/account/page.tsx", `signIns.slice(1).join(" · ")`, `"None before it"`, QUICK],
  ["The account says what to do if a sign-in was not you", "app/(app)/account/page.tsx", `Not you at one of those times?`, `Something wrong?`, QUICK],
  ["The current password box has Show", "app/(app)/account/page.tsx", `<PasswordBox lang={lang} name="current"`, `<input type="password" name="current"`, QUICK],
  ["The sign-in password box has Show", "app/sign-in/page.tsx", `<PasswordBox name="password"`, `<input type="password" name="password"`, QUICK],
  ["The Show button names itself", "src/ui/password-box.tsx", `aria-label={shown ? (ar ? "إخفاء كلمة المرور" : "Hide the password") : ar ? "إظهار كلمة المرور" : "Show the password"}`, `aria-label="Password"`, QUICK],
  ["Disabling an account is folded", "app/(app)/people/[id]/page.tsx", `<summary>Disable the account</summary>`, `<h3 className="sub">Disable the account</h3>`, QUICK],
  ["The host backups are on the Backup screen", "app/(app)/backup/page.tsx", `<Section title="Backups on the host"`, `<Section title="Backups"`, QUICK],
  ["The host backups are for a System Administrator only", "app/(app)/backup/page.tsx", `{whole ? (
        // GEN-06: the backups are kept`, `{true ? (
        // GEN-06: the backups are kept`, QUICK],
  ["Recording a retraining says which attempt is open", "src/lib/training-attempts.ts", `return { name: person.name, next: attempt.no + 1 };`, `return { name: person.name, next: attempt.no };`, RETRAIN],
  ["Retraining is shown until its attempt is taken", "src/lib/training-attempts.ts", `t.status = 'open' AND NOT EXISTS (SELECT 1 FROM tt_attempts b WHERE b.training_id = a.training_id AND b.no > a.no) ORDER BY r.recorded_at`, `t.status = 'open' ORDER BY r.recorded_at`, RETRAIN],
];
let bad = 0;
for (const [name, file, from, to, [test, filter]] of B) {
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
