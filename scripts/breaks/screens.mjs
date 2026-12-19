// The screens run by tests/screens.test.ts (1.24.0, 1.25.0, 1.26.0, 1.27.0, 1.28.0, 1.31.0, 1.37.0), each broken on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const B = [
  ["In Progress shown only to those who read issues in progress", "src/server/modules.ts", `...(can(user, "readOpenIssues") ? [{ href: "/navigator/reports/in-progress"`, `...(true ? [{ href: "/navigator/reports/in-progress"`, "tests/screens.test.ts", "In Progress link"],
  ["Training screen shows a day held as a date", "app/(app)/training/page.tsx", `cell: (t) => <span className="small">{showCompleted(t)}</span>`, `cell: (t) => <span className="small">{showTime(t.done_at!)}</span>`, "tests/screens.test.ts", "day held as a date"],
  ["Training record shows a day held as a date", "app/(app)/training/record/[hrId]/page.tsx", `cell: (r) => <span className="small">{showCompleted(r)}</span>`, `cell: (r) => <span className="small">{String(r.done_at)}</span>`, "tests/screens.test.ts", "day held as a date"],
  ["Training screen shows a date inside a stored statement as a date", "app/(app)/training/page.tsx", `{datesIn(t.statement)}`, `{t.statement}`, "tests/screens.test.ts", "stored training statement"],
  ["Training record shows a date inside a stored statement as a date", "app/(app)/training/record/[hrId]/page.tsx", `{datesIn(r.statement)}`, `{r.statement}`, "tests/screens.test.ts", "stored training statement"],
  ["Word copy of a training record shows a date inside a stored statement as a date", "src/lib/exports.ts", `datesIn(r.statement ?? "")`, `r.statement ?? ""`, "tests/screens.test.ts", "stored training statement"],
  ["A late date in a log is called late in words, not by colour alone", "src/ui/quality-forms.tsx", `<b>{showDate(on)}</b> <Tag kind="overdue">Late</Tag></span>`, `<b>{showDate(on)}</b></span>`, "tests/screens.test.ts", "CA-08"],
  ["The audit trail shows fifty records a page", "app/(app)/audit/page.tsx", "{ ...query, limit: PER_PAGE, offset: (page - 1) * PER_PAGE }", "{ ...query, limit: 300 }", "tests/screens.test.ts", "AT-06"],
  ["The audit trail search reads from the page asked for", "src/lib/audit.ts", "q.limit ?? 500, q.offset ?? 0)", "q.limit ?? 500, 0)", "tests/screens.test.ts", "AT-06"],
  ["A page of the audit trail keeps the search", "app/(app)/audit/page.tsx", "new URLSearchParams([...search, ...(n > 1", "new URLSearchParams([...(n > 1", "tests/screens.test.ts", "AT-06"],
  ["A page past the end of the audit trail shows the last one", "app/(app)/audit/page.tsx", "Math.min(pages, Math.max(1,", "(Math.max(1,", "tests/screens.test.ts", "AT-06"],
  ["Every part of the Navigator stands alone for all but Document Control", "src/server/modules.ts", "const plain = !controller;", "const plain = false;", "tests/screens.test.ts", "NV-01 GEN-06"],
  ["The Navigator's home sends everyone else to Documents", "app/(app)/navigator/page.tsx", `if (!can(user, "manageDocuments") && (typeof folder !== "string" || !folder)) redirect("/documents");`, `if (false) redirect("/documents");`, "tests/screens.test.ts", "NV-01 GEN-06"],
  ["Search leads everyone to the document's page", "app/(app)/navigator/search/page.tsx", "<Link href={`/documents/${h.code}`}>", "<Link href={`/navigator?doc=${h.code}`}>", "tests/screens.test.ts", "NV-01 GEN-06"],
  ["Feedback is given from the document's own page", "app/(app)/documents/[code]/page.tsx", "{canGiveFeedback(user) && !doc.cancelled ? (\n            <Link", "{false ? (\n            <Link", "tests/screens.test.ts", "NV-01 GEN-06"],
  ["The To Do count never counts a notice, as Home", "src/lib/todo.ts", `return items.filter((i) => i.group === "incoming" || (i.group === "reminders"`, `return items.filter((i) => i.group === "incoming" || i.group === "notifications" || (i.group === "reminders"`, "tests/navigator.test.ts", "as Home counts it"],
  ["The Navigator is in Document Control's menu only", "src/lib/screens.ts", `...(can(user, "manageDocuments") ? [{ href: "/navigator", label: "Navigator" }] : []),`, `{ href: "/navigator", label: "Navigator" },`, "tests/navigator.test.ts", "for Document Control only"],
  ["A printed copy is named with its issue on the screens", "src/ui/copy-parts.tsx", "style={{ whiteSpace: \"nowrap\" }}>{copyLabel(c)}</Link>;", "style={{ whiteSpace: \"nowrap\" }}>Copy {copyNo(c)}</Link>;", "tests/screens.test.ts", "PC-01 PC-04"],
  ["A copy to hand back is named with its issue in To Do", "src/lib/copies.ts", "detail: `Hand printed ${inWords(c)} back to Document Control.", "detail: `Hand printed copy ${copyNo(c)} back to Document Control.", "tests/copies.test.ts", "PC-04 the day a new issue starts"],
  ["A copy to sign for is named with its issue in To Do", "src/lib/copies.ts", "detail: `Sign that you have printed ${inWords(c).slice(0, -1)}`,", "detail: `Sign that you have printed copy ${copyNo(c)}`,", "tests/copies.test.ts", "PC-03 the person who keeps it signs"],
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
  const failed = /\d+ failed/.test(out);
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
