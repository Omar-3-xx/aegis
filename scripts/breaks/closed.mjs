// Step 11 of the approved design (1.77.0): eight pages are closed. The writing behind them is gone, what was written
// before is still read, each old address opens the place its work went to, and no door leads to a closed page. Each
// of these is broken on purpose here, and the test that guards it must fail.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const C = "tests/closed.test.ts", N = "tests/navigator.test.ts", A = "tests/arabic.test.ts", H = "tests/home.test.ts", E = "tests/every-page.test.ts";
const NAV = "src/lib/navigator.ts", WAY = "src/lib/closed.ts", TODO = "src/lib/todo.ts";
const B = [
  // A closed page only leads on
  ["1 a closed address leads to another closed page", WAY, `"/navigator/folder": "/navigator",`, `"/navigator/folder": "/navigator/tools",`, C, "each closed page does one thing"],
  ["2 a closed page stops leading anywhere", "app/(app)/navigator/to-do/reminder/page.tsx", `redirect(opensNow("/navigator/to-do/reminder"));`, `throw new Error("closed");`, C, "each closed page does one thing"],
  ["3 a name asked for becomes part of the address", WAY, `to.replace("[id]", encodeURIComponent(id ?? ""))`, `to.replace("[id]", id ?? "")`, C, "each closed page does one thing"],
  ["4 a report of the Issue Manager opens somewhere else than the Reports", WAY, `"/navigator/issues/reports/[id]": "/navigator/reports/[id]",`, `"/navigator/issues/reports/[id]": "/navigator/reports",`, E, "each closed address sends"],
  ["5 a closed address is shown to whoever opens it", "app/(app)/navigator/link/page.tsx", `redirect(opensNow("/navigator/link"));`, `return null as never;`, E, "each closed address sends"],
  // Nothing writes any more
  ["6 an action writes a reminder again", "app/(app)/navigator/to-do/actions.ts", `export async function removeItemsAction(`, `export async function reminderAction() {\n  return null;\n}\nexport async function removeItemsAction(`, C, "nothing in AEGIS writes"],
  ["7 an action sets a message for everyone again", "app/(app)/navigator/tools/actions.ts", `export async function batchAction(`, `export async function broadcastAction() {\n  return null;\n}\nexport async function batchAction(`, C, "nothing in AEGIS writes"],
  ["8 a line of AEGIS writes a folder again", NAV, `export const KEEP_RECENT = 20;`, `export const KEEP_RECENT = 20;\nexport const AGAIN = "INSERT INTO nav_folders (name, created_at) VALUES (?, ?)";`, C, "nothing in AEGIS writes"],
  ["9 a line of AEGIS sets a quick link for everyone again", NAV, `export const KEEP_RECENT = 20;`, `export const KEEP_RECENT = 20;\nexport const AGAIN = "INSERT INTO nav_quick_links (user_id, target, added_at) VALUES (NULL, ?, ?)";`, C, "nothing in AEGIS writes"],
  ["10 the demonstration holds a reminder the real system cannot have", "scripts/seed-demo.ts", `setFavourite(db, nadia, qas001, true);`, `setFavourite(db, nadia, qas001, true);\ndb.prepare("INSERT INTO reminders (user_id, title, note, due_on, created_at) VALUES (?, 'x', '', ?, ?)").run(nadia.id, today, today);`, C, "nothing in AEGIS writes"],
  ["11 the library adds a folder again", NAV, `export function folderPath(`, `export function createFolder() {}\nexport function folderPath(`, N, "NV-02 no folder is added"],
  ["12 the library links a document again", NAV, `export function folderPath(`, `export function linkDocument() {}\nexport function folderPath(`, N, "NV-02 no folder is added"],
  ["13 the library sets a quick link for everyone again", NAV, `export function folderPath(`, `export function setPreset() {}\nexport function folderPath(`, N, "NV-04 no quick link is set for everyone"],
  ["14 the library writes a reminder again", TODO, `/** Clears notifications and reminders from this person's list.`, `export function addReminder() {}\n/** Clears notifications and reminders from this person's list.`, N, "NV-05 a person clears"],
  ["15 the library sets a message for everyone again", "src/lib/broadcasts.ts", `export function currentBroadcasts(`, `export function setBroadcast() {}\nexport function currentBroadcasts(`, N, "NV-10 no message is set"],
  ["16 a role holds the right to set a message again", "src/lib/users.ts", `  /** IM-01 to IM-11: Quality runs the Issue Manager;`, `  broadcast: ["document_controller"] as Role[],\n  /** IM-01 to IM-11: Quality runs the Issue Manager;`, N, "NV-10 no message is set"],
  // No door leads to a closed page
  ["17 Administration offers the closed page of the tools", "src/lib/screens.ts", `{ href: "/navigator/tools/batch", label: "Batch upload", about: "Attach several draft files at once" }`, `{ href: "/navigator/tools", label: "Batch upload", about: "Attach several draft files at once" }`, C, "no line of AEGIS names"],
  ["18 a door of Administration leads to a closed page", "src/lib/screens.ts", `{ href: "/navigator/tools/batch", label: "Batch upload", about: "Attach several draft files at once" }`, `{ href: "/navigator/tools", label: "Batch upload", about: "Attach several draft files at once" }`, H, "every screen a person could open before"],
  ["19 the To Do list offers a new reminder", "app/(app)/navigator/to-do/page.tsx", `        <RefreshButton />\n      }`, `        <a href="/navigator/to-do/reminder">New reminder</a>\n      }`, A, "a message for everyone and a reminder written before"],
  ["20 a screen shows a door to a closed page", "app/(app)/navigator/to-do/page.tsx", `        <RefreshButton />\n      }`, `        <a href="/navigator/to-do/reminder">+</a>\n      }`, E, "no screen breaks for Salma Nabil"],
  ["21 the menu of a part of AEGIS names a closed page", "src/server/modules.ts", `{ href: "/navigator/tools/batch", label: "Batch Upload" }] : [] },`, `{ href: "/navigator/tools/presets", label: "Batch Upload" }] : [] },`, C, "no line of AEGIS names"],
  // What was written before is still read, and the store is as it was
  ["22 a folder made before is no longer shown", NAV, `const own = db.prepare("SELECT * FROM nav_folders WHERE removed = 0").all() as FolderRow[];`, `const own = [] as FolderRow[];`, N, "NV-02 a folder made before"],
  ["23 a link made before shows nothing", NAV, `FROM nav_links").all()`, `FROM nav_links WHERE 0").all()`, N, "NV-02 a link made before"],
  ["24 a limited folder made before opens to everyone", NAV, `if (!opensFolder(user, access)) return null;`, `if (false) return null;`, N, "NV-02 a limited folder"],
  ["25 a limited folder opens a document by itself", NAV, `.map((l) => byId.get(l.document_id)).filter((d): d is SeenDocument => !!d)`, `.map((l) => byId.get(l.document_id) ?? ({ ...docs[0], id: l.document_id, code: "SAS001" } as SeenDocument)).filter((d): d is SeenDocument => !!d)`, N, "NV-02 a limited folder"],
  ["26 a quick link set for everyone before is no longer shown", NAV, `WHERE user_id = ? OR user_id IS NULL ORDER BY`, `WHERE user_id = ? ORDER BY`, N, "NV-04 no quick link is set for everyone"],
  ["27 a reminder written before leaves the list by itself", TODO, `FROM reminders WHERE user_id = ? AND removed_at IS NULL ORDER BY due_on, id`, `FROM reminders WHERE user_id = ? AND removed_at IS NOT NULL ORDER BY due_on, id`, N, "NV-05 a person clears"],
  ["28 a message set before is no longer shown on Home", "app/(app)/page.tsx", `const messages = currentBroadcasts(store, today);`, `const messages = currentBroadcasts(store, "1900-01-01");`, A, "a message for everyone and a reminder written before"],
  ["29 a message set before is shown after its last day", "src/lib/broadcasts.ts", `AND b.show_from <= ? AND b.show_to >= ? ORDER BY`, `AND b.show_from <= ? AND b.show_from <= ? ORDER BY`, N, "NV-10 no message is set"],
  ["30 the store lets a message set before be deleted", "src/lib/store/schema.ts", `CREATE TRIGGER broadcasts_no_delete BEFORE DELETE ON broadcasts\nBEGIN SELECT RAISE(ABORT, 'A broadcast is withdrawn, never deleted.'); END;\n`, ``, N, "NV-10 no message is set"],
  ["31 the store lets a folder made before be deleted", "src/lib/store/schema.ts", `CREATE TRIGGER nav_folders_no_delete BEFORE DELETE ON nav_folders\nBEGIN SELECT RAISE(ABORT, 'A folder is removed with a reason, never deleted.'); END;\n`, ``, N, "NV-02 a folder made before"],
  ["32 an update takes a reminder off its owner's list", "src/lib/setup.ts", `  recordRelease(db);\n`, `  recordRelease(db);\n  db.prepare("UPDATE reminders SET removed_at = 'x'").run();\n`, C, "closing them changed nothing in the store"],
];
const only = (process.argv[2] ?? "").split(",").filter(Boolean);
let bad = 0;
for (const [name, file, from, to, test, filter] of B.filter(([n]) => !only.length || only.includes(n.split(" ")[0]))) {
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
