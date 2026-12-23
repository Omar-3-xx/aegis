import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// PC-10, printed copies recorded by scanning their paper: each part is broken on purpose, its test is run, the file is
// restored, and the test must FAIL.
const CS = "src/lib/copy-scan.ts", SP = "app/(app)/documents/copies/scan/page.tsx", RP = "app/(app)/documents/copies/page.tsx";
const T = "tests/copies.test.ts", S = "tests/screens.test.ts", F = "PC-10";
const B = [
  ["1 any number scanned is taken as a copy", CS, "const m = /^\\s*(?:https?:\\/\\/[^\\s/?#]+)?\\/c\\/([1-9]\\d{0,8})\\/?\\s*$/i.exec(scanned ?? \"\");", "const m = /([1-9]\\d{0,8})/.exec(scanned ?? \"\");", T, F],
  ["2 a paper scanned twice joins the pile twice", CS, "if (pile.includes(id)) throw", "if (false) throw", T, F],
  ["3 a code AEGIS has not got joins the pile", CS, "if (!c) throw new AegisError(\"No printed copy", "if (false) throw new AegisError(\"No printed copy", T, F],
  ["4 the pile has no limit", CS, "if (pile.length >= PILE_MAX) throw", "if (false) throw", T, F],
  ["5 the address keeps a paper twice", CS, "return [...new Set(ids)].slice(0, PILE_MAX);", "return ids;", T, F],
  ["6 a person records their own copy", CS, "if (c.holder_id === user.id) return no(", "if (false) return no(", T, F],
  ["7 a copy of the issue in use comes back with no reason", CS, "ready: true, reason: true, says: \"Still the issue in use.", "ready: true, reason: false, says: \"Still the issue in use.", T, F],
  ["8 a lost copy comes back with no reason", CS, "ready: true, reason: true, says: \"It was reported lost.", "ready: true, reason: false, says: \"It was reported lost.", T, F],
  ["9 a copy that did not come back is destroyed", CS, "if (c.stand === \"returned\") return { copy: c, ready: true", "if (c.stand !== \"destroyed\") return { copy: c, ready: true", T, F],
  ["10 a copy never printed, or ended, is handed back", CS, "if (!OUT.includes(c.stand) && c.stand !== \"lost\") return no(", "if (false) return no(", T, F],
  ["11 anyone may scan", CS, "export const scansCopies = (user: User): boolean => can(user, \"takeBackCopies\");", "export const scansCopies = (user: User): boolean => !!user;", T, F],
  ["12 the copies still out are not listed", CS, ".filter((c) => wanted.includes(c.stand) && !pile.includes(c.id));", ".filter(() => false);", T, F],
  ["13 a paper in the pile is listed as still out", CS, "wanted.includes(c.stand) && !pile.includes(c.id)", "wanted.includes(c.stand)", T, F],
  ["14 a good scan is not kept in the address", SP, "if (next) redirect(here(mode, next));", "if (false) redirect(here(mode, next));", S, F],
  ["15 the page opens to everyone", SP, "if (!scansCopies(user)) notFound();", "if (false) notFound();", S, F],
  ["16 a refused scan says nothing", SP, "refused = publicMessage(error);", "refused = \"\";", S, F],
  ["17 a paper that may not be recorded goes to the form", SP, "const ready = lines.filter((l) => l.ready);", "const ready = lines;", S, F],
  ["18 a paper scanned by mistake cannot be taken out", SP, "pile.filter((id) => id !== l.copy.id)", "pile", S, F],
  ["19 the register has no way to the scan page", RP, "{scansCopies(user) ? (\n        <p className=\"acts\">", "{false ? (\n        <p className=\"acts\">", S, F],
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
