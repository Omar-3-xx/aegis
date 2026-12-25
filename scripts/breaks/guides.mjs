// The guide of each role on Home (1.80.0, GEN-06). Each protection is broken on purpose, and the test beside it must fail.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = "tests/guides.test.ts", W = "src/lib/guides.ts", HOME = "app/(app)/page.tsx", PAGE = "app/(app)/guide/[id]/page.tsx", FILE = "app/files/guide/[id]/route.ts", UI = "src/ui/guides.tsx";
const WHOSE = "every role of AEGIS has its guide", BAND = "everyone finds their guides under the greeting", READ = "a guide is read in AEGIS with every step", PDF = "the PDF is given to whoever holds the role", PRINTED = "every PDF was printed from the words", DAYS = "the days a guide gives", BUTTON = "every button a guide names", SAME = "a guide is written the same way in both languages", DOORS = "everyone finds each thing where their guide sends them";
const B = [
  ["Nobody is given the guide of a role they do not hold", W, `g.of === "employee" || has(user, g.of)`, "true", T, WHOSE],
  ["The line manager's guide is for whoever has people under them", W, `(g.of === "line manager" ? manages :`, `(g.of === "line manager" ? true :`, T, WHOSE],
  ["An Inspector is given the Inspector's guide alone", W, `if (has(user, "inspector")) return`, `if (false) return`, T, WHOSE],
  ["A closed account is given none", W, `if (user.status !== "active") return [];`, "", T, WHOSE],
  ["Home shows the guides", HOME, `          {ceo ? null : guides}\n`, "", T, BAND],
  ["The Home of the Chief Executive Officer shows them too", HOME, `          {cast}\n          {guides}\n`, `          {cast}\n`, T, BAND],
  ["Each guide is offered to download", UI, "href={`/files/guide/${g.id}?download=1`} aria-label", "href={`/guide/${g.id}`} aria-label", T, BAND],
  ["The guides are named in the reader's language", UI, "const name = say(g.name, g.ar);", "const name = g.name;", T, BAND],
  ["The page of a guide opens only for whoever holds the role", PAGE, "guideOf(user, isManagerOfAnyone(db(), user), (await params).id)", "GUIDES.find((g) => g.id === ID) ?? null", T, READ, [[`import { guideOf } from "@/lib/guides";`, `import { GUIDES } from "@/lib/guides";`], [`  if (!guide) notFound();`, `  if (!guide) notFound();`], [`  const user = await requireUser();`, `  const user = await requireUser();\n  const ID = (await params).id;`]]],
  ["The reader's own steps are the red ones", UI, `className={who === YOU[lang] ? "you" : undefined}`, `className="you"`, T, READ],
  ["The page is in the reader's language", UI, "pagesIn(guide, lang).map", `pagesIn(guide, "en").map`, T, READ],
  ["The PDF is given only to whoever holds the role", FILE, "guideOf(user, isManagerOfAnyone(db(), user), (await params).id)", "GUIDES.find((g) => g.id === ID)", T, PDF, [[`import { guideFile, guideOf } from "@/lib/guides";`, `import { guideFile, GUIDES } from "@/lib/guides";`], [`  if (!user) return signInFirst(request);`, `  if (!user) return signInFirst(request);\n  const ID = (await params).id;`]]],
  ["The PDF is in the language the person reads", FILE, "guideFile(guide, await langOf(user))", `guideFile(guide, (await langOf(user)) && "en")`, T, PDF],
  ["Download keeps the file, and does not only open it", FILE, `kept ? "attachment" : "inline"`, `kept ? "inline" : "inline"`, T, PDF],
  ["A PDF asked for with no session comes back to it after sign-in", "src/server/sign-in-first.ts", String.raw`(?:\?download=1)?$/,`, "$/,", T, PDF],
  ["A PDF printed before its words changed is found", W, "Take its short test, if it has one", "Take its test, if it has one", T, PRINTED],
  ["A button that is on no screen is found", W, "Press «Sort it», the same working day", "Press «Sort this out», the same working day", T, BUTTON],
  ["A number of days AEGIS does not count is found", "src/lib/settings.ts", `label: "Review comments due", unit: "working days", value: 5`, `label: "Review comments due", unit: "working days", value: 6`, T, DAYS],
  ["A guide that sends a line manager to a place they do not have is found", W, "On your Home, open «Late training in your team»", "On «Training», see who is late", T, DOORS],
  ["A step that is in one language only is found", W, `, "أنت|أجب عن اختبارها إن وُجد"`, "", T, SAME],
];
let bad = 0;
for (const [name, file, from, to, test, filter, more = []] of B) {
  const was = readFileSync(file, "utf8");
  let text = was.replace(/\r\n/g, "\n");
  if ([[from], ...more].some(([part]) => text.split(part).length !== 2)) { console.log(`?? ${name}: not found once`); bad++; continue; }
  for (const [a, b] of [[from, to], ...more]) text = text.replace(a, () => b);
  writeFileSync(file, text);
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", test, "-t", filter], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
