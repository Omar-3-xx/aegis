import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";

/** MN-01 to MN-05, GP-01 to GP-03, IN-01 to IN-04: the pages of step 10, rendered as the person who opens them, and what their buttons do. */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as unknown as User | null, dir: "" }));
vi.mock("../src/server/context.ts", async (original) => ({ ...(await original<typeof import("../src/server/context.ts")>()), db: () => signedIn.store, requireUser: async () => signedIn.user, currentUser: async () => signedIn.user }));
vi.mock("../src/lib/store/db.ts", async (original) => ({ ...(await original<typeof import("../src/lib/store/db.ts")>()), dataDir: () => signedIn.dir }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("../src/ui/refresh.tsx", () => ({ RefreshButton: () => null }));
// The page is signed here as on the screen, with a password.
vi.unmock("../src/lib/signature.ts");

const { documentInReview, effectiveDocument, givePassword, makeWorld, nextHolidays, PASSWORD, storePdf, stripProtection, TODAY } = await import("./helpers.ts");
const { searchAudit } = await import("../src/lib/audit.ts");
const { openCapa } = await import("../src/lib/capa.ts");
const { gapsOf, lookForGaps, openGaps } = await import("../src/lib/gaps.ts");
const { dossierOf } = await import("../src/lib/dossier.ts");
const { fileFor, giveFile, keepFile, nextFileNumber } = await import("../src/lib/inspection.ts");
const { printOf, settleMonths, signMonth } = await import("../src/lib/month.ts");
const { figuresOf } = await import("../src/lib/month-figures.ts");
const { pageOf, reachedCeo } = await import("../src/lib/month-pages.ts");
const { openReport } = await import("../src/lib/nonconformance-work.ts");
const { signed } = await import("../src/lib/signature.ts");
const { addDays, cairoDay, cairoMinute, nowIso } = await import("../src/lib/time.ts");
const { actorOf, createUser, getUser } = await import("../src/lib/users.ts");
const months = await import("../app/(app)/month/actions.ts");
const { gapAction } = await import("../app/(app)/gaps/actions.ts");
const { giveFileAction } = await import("../app/(app)/inspection/actions.ts");
type World = Awaited<ReturnType<typeof makeWorld>>;

const DECEMBER = "2026-12", MADE = "2027-01-03";
const clock = (day: string, time = "10:00") => vi.setSystemTime(new Date(`${day}T${time}:00.000+02:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(TODAY);
});
afterEach(() => vi.useRealTimers());

const PAGES = {
  home: () => import("../app/(app)/page.tsx"), months: () => import("../app/(app)/month/page.tsx"), month: () => import("../app/(app)/month/[month]/page.tsx"),
  gaps: () => import("../app/(app)/gaps/page.tsx"), inspection: () => import("../app/(app)/inspection/page.tsx"),
};
const as = (w: World, user: User) => {
  signedIn.store = w.db;
  signedIn.user = w.fresh(user);
  signedIn.dir = w.dataDir;
};
async function html(w: World, user: User, page: keyof typeof PAGES, search: Record<string, string> = {}, month = DECEMBER): Promise<string> {
  as(w, user);
  const { default: Page } = (await PAGES[page]()) as { default: (p: object) => Promise<unknown> };
  return renderToStaticMarkup((await Page({ params: Promise.resolve({ month }), searchParams: Promise.resolve(search) })) as Parameters<typeof renderToStaticMarkup>[0]);
}
const words = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/[\u2068\u2069]/g, "").replace(/\s+/g, " ").trim();
const read = async (...a: Parameters<typeof html>) => words(await html(...a));
/** The part of a page under this heading, up to the next one. */
const under = (page: string, title: string) => words(page.split(/<h[23][^>]*>/).find((s) => words(s).startsWith(title)) ?? "");
const form = (over: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(over)) f.set(k, v);
  return f;
};
const capa = (w: World, title = "Broken tablets") => openCapa(w.db, w.controller, {
  title, details: "Found by a complaint, and put right here.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "other", sourceRef: "Walk of the store", foundOn: cairoDay(), priority: "major",
  priorityReason: "A patient may be touched.", psmfNote: false, different: true, number: "",
} as Parameters<typeof openCapa>[2], cairoDay());
const ceoOf = (w: World, password: boolean) => {
  const u = createUser(w.db, actorOf(w.admin), { hrId: "T-20", name: "Farida Mansy", jobTitle: "Chief Executive Officer" }, "Account for the test suite.");
  if (password) w.db.prepare("UPDATE users SET password_hash = 'set before the test' WHERE id = ?").run(u.id);
  return getUser(w.db, u.id)!;
};
async function sign(w: World, note = "") {
  await givePassword(w, w.approver);
  await signed(w.db, w.fresh(w.approver), PASSWORD, () => signMonth(w.db, w.fresh(w.approver), DECEMBER, { note, shown: printOf(pageOf(w.db, DECEMBER)!.figures ?? figuresOf(w.db, DECEMBER)) }));
}

describe("MN the page of the month on the screen", () => {
  it("MN-01 MN-02 each figure opens the very list it was counted from, and harm stands first", async () => {
    const w = await makeWorld();
    nextHolidays(w);
    capa(w);
    clock(MADE);
    settleMonths(w.db);
    const page = await html(w, w.controller, "month");
    expect(words(page)).toContain("No harm, and no recall. Nothing is late.");
    // What came in after the month is on it too, so the day it was counted stands beside its name.
    expect(words(page)).toContain("December 2026, counted on 03 Jan 2027");
    expect(words(page)).toContain("It waits for the Quality Approver, who signs it by 10 Jan 2027.");
    const heads = [...page.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/g)].map((m) => words(m[1]).replace(/ \d+$/, ""));
    expect(heads.indexOf("Harm and recalls")).toBeLessThan(heads.indexOf("Late, and with whom"));
    for (const list of ["open", "late", "closed", "training"]) expect(page).toContain(`href="/month/2026-12?list=${list}#list"`);
    const open = await html(w, w.controller, "month", { list: "open" });
    expect(under(open, "Every record that is open")).toContain("Broken tablets");
    expect(open).toContain('href="/navigator/capa/CAPA-2026-001"');
    expect(under(await html(w, w.controller, "month", { list: "closed" }), "Every record closed in December")).toContain("There is none.");
    expect(under(await html(w, w.controller, "month", { list: "anything" }), "Every record")).toBe("");
    // The month that is running is counted the same way, and nobody signs it.
    const running = await read(w, w.approver, "months");
    expect(running).toContain("January 2027, so far");
    expect(running).toContain("No training of January is done or past its day yet");
    expect(running).toContain("December 2026 waits for its signature.");
    expect(running).not.toContain("Sign that you read it");
  });

  it("MN-03 only the Quality Approver is asked to sign, and is asked for a word when something is late", async () => {
    const w = await makeWorld();
    nextHolidays(w);
    capa(w);
    clock(MADE);
    settleMonths(w.db);
    expect(await read(w, w.controller, "month")).not.toContain("Sign that you read it");
    const quiet = await html(w, w.approver, "month");
    expect(words(quiet)).toContain("Sign that you read it");
    expect(quiet).not.toMatch(/<textarea[^>]*required/);
    clock(addDays(TODAY, 40));
    expect(await html(w, w.approver, "month")).toMatch(/<textarea[^>]*required/);
    await givePassword(w, w.approver);
    as(w, w.approver);
    const shown = printOf(figuresOf(w.db, DECEMBER));
    expect(await months.signMonthAction(DECEMBER, null, form({ note: "", shown, password: PASSWORD }))).toMatchObject({ ok: false });
    expect(await months.signMonthAction(DECEMBER, null, form({ note: "The CAPA has its plan this week.", shown }))).toMatchObject({ ok: false, message: "Enter your own password to sign." });
    expect(await months.signMonthAction(DECEMBER, null, form({ note: "The CAPA has its plan this week.", shown, password: PASSWORD }))).toMatchObject({ ok: true, message: "Signed. The Chief Executive Officer cannot sign in to AEGIS: print the page of December 2026, give it to them, and write how." });
    const signed = await read(w, w.approver, "month");
    expect(signed).toContain("Read and signed by Youssef Kamal on");
    expect(signed).toContain("The CAPA has its plan this week.");
    expect(signed).not.toContain("Sign that you read it");
  });

  it("MN-03 TR-20 overdue training on the SOP of one of its logs is said above the password", async () => {
    const w = await makeWorld();
    nextHolidays(w);
    for (let n = 1; n <= 5; n++) documentInReview(w, { title: `Quality SOP ${n}` });
    const sop = documentInReview(w, { title: "Deviations" });
    expect(sop.document.code).toBe("QAS006");
    w.db.prepare("INSERT INTO training (user_id, document_id, issue_id, kind, title, assigned_at, due_on, status) VALUES (?, ?, ?, 'issue', 'Deviations', ?, '2026-12-20', 'open')").run(w.approver.id, sop.document.id, sop.issue.id, `${TODAY}T08:00:00.000Z`);
    clock(MADE);
    settleMonths(w.db);
    expect(await read(w, w.approver, "month")).toContain("You cannot sign this until your overdue training is done: Deviations, due 20 Dec 2026.");
  });

  it("MN-04 MN-05 the Chief Executive Officer reads it on Home, in English, with no link into a record, and nothing before it reaches them", async () => {
    const w = await makeWorld();
    nextHolidays(w);
    const ceo = ceoOf(w, true);
    capa(w);
    clock(MADE);
    settleMonths(w.db);
    await expect(html(w, ceo, "month")).rejects.toThrow(/404/);
    expect(await read(w, ceo, "home")).not.toContain("No harm");
    clock("2027-01-11");
    settleMonths(w.db);
    const unread = await html(w, ceo, "home");
    expect(words(unread)).toContain("Not reviewed yet. Nobody signed it in 5 working days, so you have it as it stood on");
    expect(words(unread)).toContain("1 record is open");
    const open = await html(w, ceo, "month", { list: "open" });
    expect(under(open, "Every record that is open")).toContain("Broken tablets");
    expect(unread + open).not.toContain("/navigator/capa");
    expect(unread).toContain('lang="en" dir="ltr"');
    await sign(w, "Read late.");
    const home = await read(w, ceo, "home");
    expect(home).toContain("Read and signed by Youssef Kamal");
    expect(home).toContain("when its last day had passed without a signature");
    expect(home).toContain("Nothing to approve.");
    expect(home).not.toContain("Not reviewed yet");
    // The list of every month is Quality's; they are led to their own page.
    await expect(html(w, ceo, "months")).rejects.toMatchObject({ digest: expect.stringContaining("/month/2026-12") });
    await expect(html(w, w.rep, "months")).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    for (const u of [w.rep, w.inspector, w.dm]) await expect(html(w, u, "month"), u.name).rejects.toThrow(/404/);
  });

  it("MN-04 the browser of the Chief Executive Officer says that they opened it, and Quality writes how it was given by hand", async () => {
    const w = await makeWorld();
    nextHolidays(w);
    const ceo = ceoOf(w, false);
    clock(MADE);
    settleMonths(w.db);
    await sign(w);
    expect(await read(w, w.controller, "month")).toContain("They cannot sign in to AEGIS. Print the page, give it to them, and write how.");
    as(w, w.controller);
    await months.openMonthAction(DECEMBER);
    expect(reachedCeo(w.db, DECEMBER)).toEqual([]);
    expect(await months.giveMonthAction(DECEMBER, null, form({ how: "On paper, in the meeting" }))).toMatchObject({ ok: true });
    expect(await read(w, w.controller, "month")).toContain("Mona Adel gave it by hand: On paper, in the meeting");
    await months.printMonthAction(DECEMBER);
    expect(searchAudit(w.db, { action: "Page of the month printed" })).toHaveLength(1);
    // Nobody who may not read it is written as having printed it.
    as(w, w.rep);
    await months.printMonthAction(DECEMBER);
    expect(searchAudit(w.db, { action: "Page of the month printed" })).toHaveLength(1);
    as(w, ceo);
    await months.openMonthAction(DECEMBER);
    expect(reachedCeo(w.db, DECEMBER).map((c) => c.way)).toEqual(["by_hand", "opened"]);
    signedIn.user = null;
    await months.openMonthAction(DECEMBER);
    await months.printMonthAction(DECEMBER);
    expect(searchAudit(w.db, { action: "Page of the month printed" })).toHaveLength(1);
  });

  it("MN-04 every page that reached the Chief Executive Officer is on their Home, and one they have not opened says so", async () => {
    const w = await makeWorld();
    nextHolidays(w);
    const ceo = ceoOf(w, true);
    clock(MADE);
    settleMonths(w.db);
    clock("2027-02-01");
    settleMonths(w.db);
    clock("2027-02-20");
    settleMonths(w.db);
    const home = await html(w, ceo, "home");
    expect(words(home)).toContain("January 2027, counted on 20 Feb 2027");
    expect(under(home, "The other months")).toContain("December 2026 Not opened yet Not reviewed yet");
    expect(home).toContain('href="/month/2026-12"');
    as(w, ceo);
    await months.openMonthAction(DECEMBER);
    expect(under(await html(w, ceo, "home"), "The other months")).not.toContain("Not opened yet");
    expect(under(await html(w, w.controller, "month"), "The other months")).toBe("");
  });

  it("MN-01 what ended says when, and with nobody who may decide the page says so", async () => {
    const w = await makeWorld();
    nextHolidays(w);
    const id = openReport(w.db, w.rep, {
      stage: "falsified", product: "Satocal", strength: "500 mg", maker: "Delta Pharma", failed: "The hologram is another one.", against: "Packaging", placed: "locked", releaseNumber: "", links: "", foundAt: cairoMinute(nowIso()), title: "A pack with another hologram", ownerId: w.controller.id, number: "", ownRef: "",
      issueId: null, stock: [{ batch: "2612A", quantity: "1", unit: "pack", expiry: "11/2028" }],
    } as Parameters<typeof openReport>[2]);
    clock(MADE);
    settleMonths(w.db);
    expect(under(await html(w, w.controller, "month"), "Harm and recalls")).toMatch(/A pack with another hologram Late Stock that may be falsified\. Next: .* With Ahmed Samir, open for 20 days/);
    expect(await read(w, w.controller, "month")).not.toContain("Nobody holds the role of Quality Approver.");
    stripProtection(w.db, "qa_records");
    w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = '2026-12-28T09:00:00.000Z', closed_on = '2026-12-28', closed_by = ?, conclusion = 'Destroyed.' WHERE id = ?").run(w.approver.id, id);
    w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(w.approver.id);
    const page = await html(w, w.controller, "month");
    expect(under(page, "Harm and recalls")).toContain("Stock that may be falsified. It ended on 28 Dec 2026");
    expect(under(page, "What waits for a decision")).toContain("Nobody holds the role of Quality Approver. Nothing that waits here can be decided until somebody does.");
  });
});

describe("GP what is missing, on the screen", () => {
  it("GP-01 GP-03 each line leads to where it is mended, and only whoever can mend it may say that it is intended", async () => {
    const w = await makeWorld();
    expect(await read(w, w.admin, "gaps")).toContain("Not looked for yet.");
    lookForGaps(w.db);
    const mine = await html(w, w.admin, "gaps"), other = await html(w, w.controller, "gaps");
    expect(under(mine, "Roles with no stand-in")).toContain("Document Controller: only Mona Adel");
    expect(under(mine, "Roles with no stand-in")).toContain("This is intended");
    expect(under(other, "Roles with no stand-in")).toContain("Document Controller: only Mona Adel");
    expect(under(other, "Roles with no stand-in")).not.toContain("This is intended");
    expect(under(other, "Job titles with no training")).toContain("Choose what it reads");
    const g = openGaps(w.db).find((x) => x.ref === "document_controller")!;
    as(w, w.controller);
    expect(await gapAction(g.id, true, null, form({ reason: "One person is enough." }))).toMatchObject({ ok: false });
    as(w, w.admin);
    expect(await gapAction(g.id, true, null, form({ reason: "One person is enough." }))).toMatchObject({ ok: true });
    const after = await read(w, w.admin, "gaps");
    expect(after).toMatch(/Said to be intended \(1\) Document Controller: only Mona Adel One person is enough\. Hana Mostafa/);
    expect(gapsOf(w.db, "open").filter((x) => x.intended)).toHaveLength(1);
    for (const u of [w.rep, w.inspector]) await expect(html(w, u, "gaps"), u.name).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
  });
});

describe("IN the file for an inspection, on the screen", () => {
  const kept = (w: World, person: User) => keepFile(w.db, w.fresh(w.controller), nextFileNumber(w.db, cairoDay()), { ...dossierOf(w.db, w.fresh(w.controller), { person: person.id })!, papers: [] }, { sha256: storePdf(w, `file ${person.id}`), pages: 4 });

  it("IN-01 IN-02 one document on one page: what is missing first, then each part with where it is read", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    const page = await html(w, w.controller, "inspection", { doc: String(document.id) });
    expect(words(page)).toContain(`${document.code} Cleaning of the store Issue 01, in use.`);
    expect(words(page)).toMatch(/Two things are missing\. The scan of its signed request Anybody who was asked to read it What/);
    expect(page).toContain(`href="/documents/${document.code}/copies"`);
    expect(words(page)).toContain("Print it as one file");
    expect(await read(w, w.controller, "inspection", { doc: "99999" })).toContain("There is nothing of that name to show.");
    expect(await read(w, w.controller, "inspection", { doc: "1 OR 1=1" })).not.toContain("There is nothing of that name to show.");
    const { document: draft } = documentInReview(w, { title: "Never in use" });
    expect(await read(w, w.controller, "inspection", { doc: String(draft.id) })).toContain("There is nothing of that name to show.");
    for (const u of [w.rep, w.dm, w.reviewer]) await expect(html(w, u, "inspection"), u.name).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
  });

  it("IN-01 IN-04 the Inspector chooses on their Home, makes nothing, and sees a file only once it was given", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Cleaning of the store" });
    const f = kept(w, w.rep);
    const home = await html(w, w.inspector, "home");
    expect(home).toContain('name="doc"');
    expect(words(home)).toContain("Quality has not given you a file yet.");
    expect(home).not.toContain(f.number);
    const shown = await read(w, w.inspector, "inspection", { doc: String(document.id) });
    expect(shown).toContain("Issue 01, in use.");
    expect(shown).not.toContain("Print it as one file");
    as(w, w.inspector);
    expect(await giveFileAction(f.number, true, null, form({}))).toMatchObject({ ok: false });
    as(w, w.controller);
    expect(await giveFileAction(f.number, true, null, form({}))).toMatchObject({ ok: true });
    expect(await html(w, w.inspector, "home")).toContain(`href="/files/inspection/${f.number}"`);
    expect(await read(w, w.controller, "inspection")).toContain("The Inspector has it");
  });

  it("IN-04 the paper itself opens for Quality, and for the Inspector once it was given; every opening is kept", async () => {
    const w = await makeWorld();
    const f = kept(w, w.rep);
    const { GET } = await import("../app/files/inspection/[number]/route.ts");
    const open = (u: User | null, number = f.number) => {
      if (u) as(w, u);
      else signedIn.user = null;
      return GET(new Request(`http://localhost:3200/files/inspection/${number}`), { params: Promise.resolve({ number }) });
    };
    const mine = await open(w.controller);
    expect([mine.status, mine.headers.get("content-type"), mine.headers.get("cache-control")]).toEqual([200, "application/pdf", "no-store"]);
    expect([(await open(w.inspector)).status, (await open(w.rep)).status, (await open(w.controller, "IF-2026-900")).status]).toEqual([404, 404, 404]);
    giveFile(w.db, w.fresh(w.controller), f.number, true);
    expect((await open(w.inspector)).status).toBe(200);
    expect(searchAudit(w.db, { action: "Inspection file opened" }).map((e) => e.actor_name)).toEqual(["Sherif Nabil", "Mona Adel"]);
    const out = await open(null);
    expect([out.status, out.headers.get("location")]).toEqual([303, `/sign-in?open=${encodeURIComponent(`/files/inspection/${f.number}`)}`]);
    expect(fileFor(w.db, w.fresh(w.inspector), f.number)?.given?.by).toBe("Mona Adel");
  });
});
