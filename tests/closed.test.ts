import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLOSED, leadsToClosed, opensNow, type ClosedPage } from "../src/lib/closed.ts";
import { makeWorld, written } from "./helpers.ts";

/**
 * Step 11 of the approved design (release 1.77.0): eight pages are closed. The writing behind them is gone, what was
 * written through them is still read, and each old address opens the place its work went to. Opening the addresses as
 * every person, and reading every door the screens show, is in every-page.test.ts; what was written before is read in
 * navigator.test.ts, home.test.ts and arabic.test.ts. Here: what the code itself may no longer hold.
 */
const read = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? sources(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name).replaceAll("\\", "/")] : []);
const CODE = [...sources("app"), ...sources("src")];
const pageOf = (address: ClosedPage) => `app/(app)${address}/page.tsx`;

describe("the pages closed in release 1.77.0", () => {
  it("NV-02 NV-04 NV-05 NV-10 IM-11 each closed page does one thing: it sends whoever opens it to the place its work went to", () => {
    expect(Object.keys(CLOSED)).toHaveLength(8);
    for (const address of Object.keys(CLOSED) as ClosedPage[]) {
      const page = read(pageOf(address));
      // No store, no form and no action: nothing is read, shown or written here any more.
      expect([address, page.match(/^import .*$/gm)]).toEqual([address, ['import { redirect } from "next/navigation";', 'import { opensNow } from "@/lib/closed";']]);
      expect(page, address).toContain(`redirect(opensNow("${address}"`);
      expect(page, address).not.toMatch(/\breturn\b|await (?!params)|db\(|requireUser|Action|"use /);
      // Where it leads is open, and one address leads to one place only.
      expect([address, leadsToClosed(opensNow(address, "register"))]).toEqual([address, false]);
    }
    // A name asked for stays a name: it never becomes part of the address.
    expect(opensNow("/navigator/issues/reports/[id]", "register")).toBe("/navigator/reports/register");
    expect(opensNow("/navigator/issues/reports/[id]", "../../people?x=1")).toBe("/navigator/reports/..%2F..%2Fpeople%3Fx%3D1");
    // The folders of the closed pages hold their page and nothing else, except the batch upload, which stays.
    for (const address of Object.keys(CLOSED) as ClosedPage[]) {
      const own = readdirSync(`app/(app)${address}`, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort();
      expect([address, own]).toEqual([address, { "/navigator/tools": ["actions.ts", "page.tsx"] }[address as string] ?? ["page.tsx"]]);
    }
  });

  it("NV-02 NV-04 NV-05 NV-10 nothing in AEGIS writes a folder, a link, a quick link for everyone, a message for everyone or a reminder any more", () => {
    const actions = (file: string) => [...read(file).matchAll(/^export async function (\w+)/gm)].map((m) => m[1]);
    const gone = ["presetAction", "unlinkAction", "saveFolderAction", "removeFolderAction", "linkAction", "broadcastAction", "withdrawAction", "addPresetAction", "reminderAction"];
    const offered = CODE.filter((f) => f.endsWith("actions.ts")).flatMap((f) => actions(f).filter((a) => f.includes("/navigator/") && gone.includes(a)).map((a) => `${f}: ${a}`));
    expect(offered).toEqual([]);
    // What stays beside them is still there, so the list above was read from the right files.
    expect(actions("app/(app)/navigator/actions.ts")).toEqual(expect.arrayContaining(["favouriteAction", "quickLinkAction", "feedbackAction"]));
    expect(actions("app/(app)/navigator/tools/actions.ts")).toEqual(["batchAction"]);
    expect(actions("app/(app)/navigator/to-do/actions.ts")).toEqual(["removeItemsAction"]);
    // And no line of AEGIS writes those tables, whatever calls it: a person's own quick link and taking a reminder off the list are all that is left.
    const writes = /(INSERT (?:OR \w+ )?INTO|UPDATE|DELETE FROM) (nav_folders|nav_folder_access|nav_links|nav_quick_links|broadcasts|reminders)\b[^"`]*/g;
    const found = CODE.flatMap((f) => [...read(f).matchAll(writes)].map((m) => `${f}: ${m[0]}`));
    expect(found).toEqual([
      "src/lib/navigator.ts: INSERT OR IGNORE INTO nav_quick_links (user_id, target, added_at) VALUES (?, ?, ?)",
      "src/lib/navigator.ts: DELETE FROM nav_quick_links WHERE user_id = ? AND target = ?",
      "src/lib/todo.ts: UPDATE reminders SET removed_at = ? WHERE id = ? AND user_id = ?",
    ]);
    // The demonstration store is filled by the same functions, so it holds none either.
    expect(read("scripts/seed-demo.ts")).not.toMatch(/createFolder|linkDocument|setPreset|setBroadcast|addReminder|nav_folders|nav_links|INTO broadcasts|INTO reminders/);
  });

  it("NV-02 NV-04 NV-05 NV-10 IM-11 no line of AEGIS names a closed address as a place to go", () => {
    // A place may still say which addresses belong to it (the batch upload is under /navigator/tools): that is no door.
    const belongs = /\b(owns|paths): \[[^\]]*\]/g;
    const named = CODE.filter((f) => f !== "src/lib/closed.ts" && !(Object.keys(CLOSED) as ClosedPage[]).map(pageOf).includes(f)).flatMap((f) =>
      read(f).split("\n").flatMap((line, n) => [...line.replace(belongs, "").matchAll(/["'`](\/navigator\/[^"'`\s]*)/g)].filter((m) => leadsToClosed(m[1].replace(/\$\{[^}]*\}?.*$/, "x"))).map((m) => `${f}:${n + 1} ${m[1]}`)));
    expect(named).toEqual([]);
    // The check reads the addresses it should: the ones that stay are found the same way.
    const stays = CODE.flatMap((f) => [...read(f).matchAll(/["'`](\/navigator\/[^"'`\s]*)/g)].map((m) => m[1]));
    for (const open of ["/navigator/tools/batch", "/navigator/to-do", "/navigator/reports", "/navigator/issues/types"]) expect(stays, open).toContain(open);
    expect([leadsToClosed("/navigator/tools/batch"), leadsToClosed("/navigator/tools"), leadsToClosed("/navigator/folder?under=dept:QA"), leadsToClosed("/navigator/issues/reports/x"), leadsToClosed("/navigator/issues/types"), leadsToClosed("/")]).toEqual([false, true, true, true, false, false]);
  });

  it("NV-02 NV-04 NV-05 NV-10 closing them changed nothing in the store: what was written stays, row for row, and its protections with it", async () => {
    // No table, column or rule was touched: the tables are all there, and the store still refuses what it refused.
    const w = await makeWorld();
    const tables = ["nav_folders", "nav_folder_access", "nav_links", "nav_quick_links", "reminders", "broadcasts"];
    const there = (w.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${tables.map(() => "?").join(", ")}) ORDER BY name`).all(...tables) as { name: string }[]).map((r) => r.name);
    expect(there).toEqual([...tables].sort());
    const folder = written.folder(w.db, "dept:QA", "Inspection room", { roles: ["reviewer"], jobTitles: [] });
    written.quickLinkForEveryone(w.db, `own:${folder}`);
    written.reminder(w.db, w.rep, "Call the printer", "", "2027-06-01");
    written.broadcast(w.db, w.controller, "The audit is on Sunday.", "2026-12-15", "2026-12-20");
    const rows = () => tables.map((t) => JSON.stringify(w.db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()));
    const before = rows();
    // Starting AEGIS on a store that holds them, as an update does, leaves every row as it was.
    const { prepareStore } = await import("../src/lib/setup.ts");
    prepareStore(w.db);
    expect(rows()).toEqual(before);
    expect(before.map((r) => (JSON.parse(r) as unknown[]).length)).toEqual([1, 1, 0, 1, 1, 1]);
    expect(() => w.db.prepare("DELETE FROM nav_folders").run()).toThrow(/never deleted/);
    expect(() => w.db.prepare("DELETE FROM broadcasts").run()).toThrow(/never deleted/);
    expect(() => w.db.prepare("UPDATE broadcasts SET message = 'x'").run()).toThrow(/never changed/);
  });
});
