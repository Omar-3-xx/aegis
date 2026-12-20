import { describe, expect, it, vi } from "vitest";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";

/**
 * GEN-07 through the form's own server action, as the screen calls it: the store and the person signed in are given
 * by the test, and Claude is a fixed answer that keeps what it was sent. This proves the action hands the reader the
 * names AEGIS keeps, so a list of people is matched in AEGIS and never reaches Claude (Law 151 of 2020).
 */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as unknown as User }));
const claude = vi.hoisted(() => ({ sent: [] as string[], answer: {} as unknown }));
vi.mock("../src/server/context.ts", async (original) => ({
  ...(await original<typeof import("../src/server/context.ts")>()),
  db: () => signedIn.store,
  currentUser: async () => signedIn.user,
}));
vi.mock("../src/lib/sop-reader.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/sop-reader.ts")>()),
  askClaude: async (request: unknown) => {
    claude.sent.push(JSON.stringify(request));
    return JSON.stringify(claude.answer);
  },
}));

const { fillFromFileAction } = await import("../src/server/fill-from-file.ts");
const { makeWorld } = await import("./helpers.ts");

describe("GEN-07 names matched in AEGIS, never a list of people sent (Law 151 of 2020)", () => {
  it("GEN-07 the form's server action gives the reader AEGIS's own names, and Claude gets none of the list", async () => {
    const w = await makeWorld();
    signedIn.store = w.db;
    signedIn.user = w.controller;
    const people = [w.rep, w.rep2, w.dm];
    const form = new FormData();
    form.set("file", new File(["Training attendance sheet\nAttended: Ahmed Samir, Laila Mansour"], "sheet.txt", { type: "text/plain" }));
    form.set("fields", JSON.stringify([
      { name: "heldOn", label: "Held on", kind: "date" },
      { name: "attendee", label: "Who attended (the names on the sheet)", kind: "choices", options: people.map((p) => `${p.name} · ${p.job_title}`) },
    ]));
    claude.sent = [];
    claude.answer = { is_document: true, f1: "", f2: [{ written: "Ahmed Samir", latin: "Ahmed Samir" }, { written: "Laila Mansour", latin: "Laila Mansour" }], unreadable: [] };
    const filled = await fillFromFileAction(null, form);
    expect(filled).toMatchObject({ ok: true, values: { attendee: [`${w.rep.name} · ${w.rep.job_title}`, `${w.dm.name} · ${w.dm.job_title}`] } });
    expect(claude.sent).toHaveLength(1);
    const asked = JSON.parse(claude.sent[0]) as { schema: unknown; system: string; content: { type: string; text?: string }[] };
    // The sheet itself names who attended; the form's list (with the one who did not, and every job title) is not sent.
    const besideTheFile = JSON.stringify([asked.schema, asked.system, asked.content.filter((c) => c.type === "text" && !c.text?.includes("Training attendance sheet"))]);
    for (const p of people) {
      expect(besideTheFile).not.toContain(p.name);
      expect(besideTheFile).not.toContain(p.job_title);
    }
    expect(claude.sent[0]).not.toContain(w.rep2.name);
  });
});
