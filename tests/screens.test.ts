import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";

/**
 * Screens rendered as the person who opens them: the page itself is run, with the store and the person signed in
 * given by the test instead of the browser's cookie, and the words it would send are read. This checks what a screen
 * shows, where the tests of src/lib check only the functions it calls.
 */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as unknown as User }));
vi.mock("../src/server/context.ts", async (original) => ({
  ...(await original<typeof import("../src/server/context.ts")>()),
  db: () => signedIn.store,
  requireUser: async () => signedIn.user,
}));

const { attachExternal } = await import("../src/lib/training.ts");
const { listWordCopy } = await import("../src/lib/exports.ts");
const { zipRead } = await import("../src/lib/word.ts");
const { modulesFor } = await import("../src/server/modules.ts");
const { makeWorld } = await import("./helpers.ts");

/** The HTML the page sends to this person. */
async function screen(store: Db, user: User, page: (props: never) => Promise<unknown>, props: unknown = {}): Promise<string> {
  signedIn.store = store;
  signedIn.user = user;
  return renderToStaticMarkup((await page(props as never)) as Parameters<typeof renderToStaticMarkup>[0]);
}

const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** The words in one column of the table row that names `row`: what a person reads in that cell. */
function cell(html: string, row: string, column: string): string {
  const tr = html.split("<tr").find((r) => words(r).includes(row));
  if (!tr) throw new Error(`No row names "${row}".`);
  const td = tr.match(new RegExp(`<td data-label="${column}">(.*?)</td>`));
  if (!td) throw new Error(`The row of "${row}" has no column "${column}".`);
  return words(td[1]);
}

describe("the screens", () => {
  it("NV-01 AC-07 the In Progress link is in the Documents menu only for the roles that read issues in progress", async () => {
    const w = await makeWorld();
    const documentsMenu = (u: User) => modulesFor(w.db, u, []).find((m) => m.name === "Documents")!.menu.map((l) => l.label);
    for (const u of [w.controller, w.approver, w.admin]) expect(documentsMenu(u)).toContain("In Progress");
    for (const u of [w.inspector, w.rep, w.reviewer, w.author, w.dm]) expect(documentsMenu(u)).not.toContain("In Progress");
    const link = modulesFor(w.db, w.controller, []).find((m) => m.name === "Documents")!.menu.find((l) => l.label === "In Progress");
    expect(link?.href).toBe("/navigator/reports/in-progress");
  });

  it("GEN-03 TR-11 the training screen and the training record show a day held as a date, never as a time", async () => {
    const w = await makeWorld();
    attachExternal(w.db, w.approver, w.rep.id, "First aid, summer course", "2026-07-15", null);
    const { default: Training } = await import("../app/(app)/training/page.tsx");
    const { default: Record } = await import("../app/(app)/training/record/[hrId]/page.tsx");
    const mine = await screen(w.db, w.rep, Training);
    const record = await screen(w.db, w.rep, Record, { params: Promise.resolve({ hrId: w.rep.hr_id }) });
    // Held on 15 July, stored as midnight in Cairo (21:00 UTC the day before): the day, never a time or the day before.
    expect(cell(mine, "First aid, summer course", "When")).toBe("15 Jul 2026");
    expect(cell(record, "First aid, summer course", "Completed")).toBe("15 Jul 2026");
  });

  it("GEN-03 TR-11 a date inside a stored training statement reads as a date on the screens and the Word copy", async () => {
    const w = await makeWorld();
    attachExternal(w.db, w.approver, w.rep.id, "First aid, summer course", "2026-07-15", null);
    // The record keeps the sentence as it was written; only the way it is shown changes.
    expect((w.db.prepare("SELECT statement FROM training WHERE title = ?").get("First aid, summer course") as { statement: string }).statement)
      .toBe("Held outside AEGIS on 2026-07-15.");
    const { default: Training } = await import("../app/(app)/training/page.tsx");
    const { default: Record } = await import("../app/(app)/training/record/[hrId]/page.tsx");
    const mine = await screen(w.db, w.rep, Training);
    const record = await screen(w.db, w.rep, Record, { params: Promise.resolve({ hrId: w.rep.hr_id }) });
    expect(cell(mine, "First aid, summer course", "Training")).toContain("Held outside AEGIS on 15 Jul 2026.");
    expect(cell(record, "First aid, summer course", "Training")).toContain("Held outside AEGIS on 15 Jul 2026.");
    for (const html of [mine, record]) expect(words(html)).not.toContain("2026-07-15");
    const word = zipRead(listWordCopy(w.db, w.approver, { kind: "training-record", hrId: w.rep.hr_id }).bytes).find((e) => e.name === "word/document.xml")!.data.toString("utf8");
    expect(word).toContain("Held outside AEGIS on 15 Jul 2026.");
    expect(word).not.toContain("2026-07-15");
  });
});
