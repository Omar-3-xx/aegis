// One help (1.41.0, the ease-of-use audit of 19 December 2026, fix 09): How to is the only help, with a contents list over the
// tasks and every part, and the Navigator's help is folded into it. Each fix is broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const S = "tests/screens.test.ts";
const F = "GEN-06 AEGIS has one help";
const P = "app/(app)/how-to/page.tsx";
const H = "src/lib/help.ts";
const B = [
  ["The help has a contents list", P, `<nav className="help-contents" aria-label=`, `<nav className="gone" aria-label=`],
  ["Deviations are in the help", H, `id: "deviations", title: "Deviations",`, `id: "deviation-log", title: "Deviations",`],
  ["Training is in the help", H, `id: "training", title: "Training",`, `id: "learning", title: "Training",`],
  ["A document's feedback is named as its button", H, `Open the document and press «Give feedback» to tell`, `Open it and press the speech mark to tell`],
  ["A problem is reported from Report it", H, `Whatever went wrong is reported with «Report it»`, `Press Quality, then Report a problem`],
  ["The batch upload is explained to Document Control only", H, `{ term: "Batch Upload", for: controller, text:`, `{ term: "Batch Upload", text:`],
  ["A folder of your own, which nobody can make any more, is explained to nobody", H, `{ term: "Quick Links", text: "Folders you use often. Add one from the folder's menu." },`, `{ term: "Quick Links", text: "Folders you use often. Add one from the folder's menu." },\n      { term: "A folder of your own", text: "It holds links.", for: controller },`],
  ["A part asked for is drawn open", P, `open={p.id === first}`, `open={false}`],
  ["A part this person has not got opens the first task instead", P, "[...tasks, ...parts].some((x) => x.id === open) ? open : tasks[0]?.id", "open ?? tasks[0]?.id"],
  ["The Navigator's help sends to How to", "app/(app)/navigator/help/page.tsx", `redirect("/how-to?open=navigator#navigator");`, `redirect("/navigator");`],
  ["The foot of every screen links to How to", "app/(app)/layout.tsx", `<Link href="/how-to">`, `<Link href="/navigator/help">`],
];
let bad = 0;
for (const [name, file, from, to] of B) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", S, "-t", F], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
