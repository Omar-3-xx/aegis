import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";

/**
 * Screens rendered as the person who opens them: the page itself is run, with the store and the person signed in
 * given by the test instead of the browser's cookie, and the words it would send are read. This checks what a screen
 * shows, where the tests of src/lib check only the functions it calls.
 */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as unknown as User, lang: "en" }));
vi.mock("../src/server/context.ts", async (original) => ({
  ...(await original<typeof import("../src/server/context.ts")>()),
  db: () => signedIn.store,
  requireUser: async () => signedIn.user,
  // A screen kept to some roles asks for one by name; it is refused here as the real one sends the person home.
  requireCan: async (what: string) => {
    const { can } = await import("../src/lib/users.ts");
    if (!can(signedIn.user, what as never)) throw new Error(`${signedIn.user.name} may not ${what}.`);
    return signedIn.user;
  },
  requireAny: async (...what: string[]) => {
    const { can } = await import("../src/lib/users.ts");
    if (!what.some((w) => can(signedIn.user, w as never))) throw new Error(`${signedIn.user.name} may not ${what.join(" or ")}.`);
    return signedIn.user;
  },
}));

// An employee's own pages are in Arabic until they choose English (GEN-16); the words read here are the English ones, and
// the tests of the Arabic pages choose Arabic.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "aegis_lang" ? { value: signedIn.lang } : undefined) }), headers: async () => new Headers() }));
// The refresh button of a log asks the browser's router, which a page rendered here has not got.
vi.mock("../src/ui/refresh.tsx", () => ({ RefreshButton: () => null }));
// So does the reader of a document, which asks it to refresh once the file is shown; redirects stay the real ones.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const { attachExternal } = await import("../src/lib/training.ts");
const { listWordCopy } = await import("../src/lib/exports.ts");
const { modulesFor } = await import("../src/server/modules.ts");
const { docxPart, documentInReview, effectiveDocument, makeWorld, TODAY } = await import("./helpers.ts");
const { openCapa } = await import("../src/lib/capa.ts");
const { recordEvent } = await import("../src/lib/audit.ts");
const { actorOf } = await import("../src/lib/users.ts");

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

/**
 * The boxes a person meets before opening anything: every named box outside a closed fold, and outside a part that
 * only one answer shows (class "if-…", hidden by the style sheet until that answer is chosen). A box hidden from
 * everyone (type="hidden") is not a box. Each name is counted once: two radio buttons are one question.
 */
function boxesAtFirst(html: string): string[] {
  const hidden: boolean[] = [];
  let out = "";
  let at = 0;
  for (const m of html.matchAll(/<(\/?)(details|div)\b([^>]*)>/g)) {
    if (!hidden.includes(true)) out += html.slice(at, m.index);
    at = m.index + m[0].length;
    if (m[1]) hidden.pop();
    else hidden.push((m[2] === "details" && !/\sopen=""/.test(m[3])) || /class="[^"]*\bif-/.test(m[3]));
  }
  out += html.slice(at);
  const names = [...out.matchAll(/<(input|select|textarea)\b([^>]*)>/g)].filter((m) => !/type="hidden"/.test(m[2])).map((m) => /name="([^"]+)"/.exec(m[2])?.[1] ?? "");
  return [...new Set(names.filter(Boolean))];
}

describe("the screens", () => {
  it("CA-08 a CAPA past its date is called late in the CAPA Log, in words as well as in red, and one in time is not", async () => {
    const w = await makeWorld();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));
    try {
      const opened = (title: string, foundOn: string) => openCapa(w.db, w.controller, {
        title, details: "The sample fridge read 11 degrees for nine hours.", touches: "", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
        source: "internal_audit", sourceRef: "Audit report 4 of 2026", foundOn, priority: "major", priorityReason: "Product quality may be touched.", number: "", psmfNote: false, different: false,
      }, TODAY);
      // Its plan is due 30 days after it was found: 1 December, which has passed, and 13 January, which has not.
      opened("A plan already late", "2026-11-01");
      opened("A plan still in time", TODAY);
      const { default: Capas } = await import("../app/(app)/navigator/capa/page.tsx");
      const log = await screen(w.db, w.approver, Capas, { searchParams: Promise.resolve({}) });
      expect(cell(log, "A plan already late", "Due")).toBe("01 Dec 2026 Late");
      expect(cell(log, "A plan still in time", "Due")).toBe("13 Jan 2027");
    } finally {
      vi.useRealTimers();
    }
  });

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
    const { statement } = w.db.prepare("SELECT statement FROM training WHERE title = ?").get("First aid, summer course") as { statement: string };
    expect(statement).toBe("Held outside AEGIS on 2026-07-15.");
    const { default: Training } = await import("../app/(app)/training/page.tsx");
    const { default: Record } = await import("../app/(app)/training/record/[hrId]/page.tsx");
    const mine = await screen(w.db, w.rep, Training);
    const record = await screen(w.db, w.rep, Record, { params: Promise.resolve({ hrId: w.rep.hr_id }) });
    expect(cell(mine, "First aid, summer course", "Training")).toContain("Held outside AEGIS on 15 Jul 2026.");
    expect(cell(record, "First aid, summer course", "Training")).toContain("Held outside AEGIS on 15 Jul 2026.");
    for (const html of [mine, record]) expect(words(html)).not.toContain("2026-07-15");
    const word = docxPart(listWordCopy(w.db, w.approver, { kind: "training-record", hrId: w.rep.hr_id }).bytes, "word/document.xml");
    expect(word).toContain("Held outside AEGIS on 15 Jul 2026.");
    expect(word).not.toContain("2026-07-15");
  });

  it("AT-06 the audit trail is read fifty records at a time, keeps its search from page to page, and the review is recorded at the top", async () => {
    const w = await makeWorld();
    for (let n = 1; n <= 120; n++) recordEvent(w.db, actorOf(w.admin), { action: "Shelf checked", entity: "test", ref: `Shelf ${n}`, summary: `Shelf ${n} was checked.` });
    const { default: Audit } = await import("../app/(app)/audit/page.tsx");
    const open = (q: Record<string, string>) => screen(w.db, w.approver, Audit, { searchParams: Promise.resolve(q) });
    const shown = (html: string) => (words(html).match(/Shelf \d+ was checked\./g) ?? []).length;
    const all = (w.db.prepare("SELECT COUNT(*) AS n FROM audit_events").get() as { n: number }).n;

    const first = await open({});
    expect(words(first)).toContain(`Latest records 1 to 50 of ${all}, the newest first`);
    expect(shown(first)).toBe(50);
    expect(words(first)).toContain("Shelf 120 was checked.");
    expect(first).toContain('href="/audit?page=2"');
    expect(words(first)).not.toContain("Newer records");
    // The review is recorded above the trail, not under it.
    expect(words(first).indexOf("Record a review")).toBeLessThan(words(first).indexOf("Latest records"));

    // A search stays on every page, and a page past the end shows the last one.
    const last = await open({ action: "Shelf checked", page: "99" });
    expect(words(last)).toContain("Latest records 101 to 120 of 120, the newest first");
    expect(shown(last)).toBe(20);
    expect(words(last)).toContain("Shelf 1 was checked.");
    expect(words(last)).toContain("Page 3 of 3");
    expect(last).toContain('href="/audit?action=Shelf+checked&amp;page=2"');
    expect(words(last)).not.toContain("Older records");
    // The export and the Word copy still carry the whole search, not the page.
    expect(last).toContain('href="/audit-export?action=Shelf+checked"');
  });

  it("NV-01 GEN-16 every part has the same menu for everyone, the documents by department are open to everyone, and a document opens on its own page", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    // One application, not two: Document Control's menus are everyone's, with the links of its own work added.
    for (const u of [w.rep, w.approver, w.reviewer, w.inspector, w.controller]) {
      const documents = modulesFor(w.db, u, []).find((m) => m.name === "Documents")!;
      expect(documents.paths, u.name).toEqual(expect.arrayContaining(["/navigator", "/navigator/search", "/navigator/changes"]));
      expect(documents.menu.map((l) => l.label), u.name).toEqual(expect.arrayContaining(["Documents", "By department", "Search", "Document Changes", "Printed Copies"]));
    }

    // The tree opens for everyone with what they may see, a document goes to its own page, and a folder still opens.
    const { default: Navigator } = await import("../app/(app)/navigator/page.tsx");
    const sent = (u: User, q: Record<string, string>) => screen(w.db, u, Navigator, { searchParams: Promise.resolve(q) }).then(() => "", (e: { digest?: string }) => e.digest ?? String(e));
    for (const u of [w.rep, w.controller]) expect(words(await screen(w.db, u, Navigator, { searchParams: Promise.resolve({}) })), u.name).toContain("Every document, by department. AEGIS Navigator");
    expect(await sent(w.approver, { doc: document.code.toLowerCase() })).toContain(`;/documents/${document.code}?read=1#read;`);
    expect(await sent(w.rep, { folder: "nothing-here" })).toBe("");

    // Search leads everyone to the document's page, Document Control too.
    const { default: Search } = await import("../app/(app)/navigator/search/page.tsx");
    const found = (u: User) => screen(w.db, u, Search, { searchParams: Promise.resolve({ q: document.code }) });
    expect(await found(w.rep)).toContain(`href="/documents/${document.code}"`);
    expect(await found(w.controller)).toContain(`href="/documents/${document.code}"`);
    expect(await found(w.controller)).not.toContain("/navigator?doc=");

    // Feedback, given before from the Navigator's preview, is given from the document's own page; never by the Inspector.
    const { default: DocumentPage } = await import("../app/(app)/documents/[code]/page.tsx");
    const page = (u: User) => screen(w.db, u, DocumentPage, { params: Promise.resolve({ code: document.code }) });
    expect(await page(w.rep)).toContain(`href="/navigator/feedback?doc=${document.code}"`);
    expect(await page(w.inspector)).not.toContain("/navigator/feedback");
  });

  it("NV-03 DC-08 DC-11 a document has one page: it is read there, says who sees it, and the Navigator's preview and record lead to it", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    const sent = (e: { digest?: string }) => e.digest ?? String(e);

    // The Navigator's preview opens the document on its page, read there, for Document Control and for everyone else.
    const { default: Navigator } = await import("../app/(app)/navigator/page.tsx");
    for (const u of [w.controller, w.approver, w.rep]) {
      const went = await screen(w.db, u, Navigator, { searchParams: Promise.resolve({ doc: document.code.toLowerCase() }) }).then(() => "", sent);
      expect(went, u.name).toContain(`;/documents/${document.code}?read=1#read;`);
    }
    // The Navigator's second record of the document leads to its page too, so an old link still opens it.
    const { default: Record } = await import("../app/(app)/navigator/document/[code]/page.tsx");
    expect(await screen(w.db, w.approver, Record, { params: Promise.resolve({ code: document.code.toLowerCase() }) }).then(() => "", sent)).toContain(`;/documents/${document.code};`);

    // The page offers the reading, and reads the issue in use on the page itself when asked.
    const { default: DocumentPage } = await import("../app/(app)/documents/[code]/page.tsx");
    const page = (u: User, read = "") => screen(w.db, u, DocumentPage, { params: Promise.resolve({ code: document.code }), searchParams: Promise.resolve(read ? { read } : {}) });
    const plain = await page(w.rep);
    expect(plain).toContain(`href="/documents/${document.code}?read=1#read"`);
    expect(words(plain)).toContain("Add to Favourites");
    expect(plain).not.toContain("Close the document");
    const reading = await page(w.rep, "1");
    expect(reading).toContain('id="read"');
    expect(words(reading)).toContain("Issue 01, Effective Close the document Save a copy Print, or open in its own window");
    expect(reading).toContain(`href="/files/${issue.id}/file?download=1"`);
    expect(reading).not.toContain(`href="/documents/${document.code}?read=1#read"`);

    // Who sees it, once kept on a tab of the Navigator's record, is on the page; the job titles and folders for Quality.
    expect(words(plain)).toContain("Who sees it The Effective issue Every person with an AEGIS account.");
    expect(words(plain)).not.toContain("Job titles that need it");
    expect(words(await page(w.approver))).toContain("Job titles that need it");
    expect(words(await page(w.approver))).toContain("Limited folders that link to it None");

    // Read on its page, the opening is a read in the audit trail, never a print, and the journal of changes leaves it out.
    const { openingOf, readHref } = await import("../src/lib/openings.ts");
    const { recordPrint, getDocument } = await import("../src/lib/documents.ts");
    const { journalOf } = await import("../src/lib/journal.ts");
    const asked = (href: string) => new URL(href, "http://aegis").searchParams;
    expect(openingOf("file", asked(readHref(issue.id)))).toBe("read");
    expect(openingOf("file", asked(`/files/${issue.id}/file`))).toBe("file");
    expect(openingOf("file", asked(`${readHref(issue.id)}&download=1`))).toBe("file");
    expect(openingOf("scan", asked(readHref(issue.id)))).toBe("scan");
    recordPrint(w.db, w.rep, getDocument(w.db, document.code)!, issue, "read");
    const last = w.db.prepare("SELECT action, summary FROM audit_events ORDER BY seq DESC LIMIT 1").get() as { action: string; summary: string };
    expect(last.action).toBe("Document read on its page");
    expect(last.summary).toMatch(/^Ahmed Samir read .* \(Effective\) on its page in AEGIS\.$/);
    expect(journalOf(w.db, document.code).map((e) => e.comment)).not.toContain("Document read on its page");

    // Every report row, To Do line and list leads to the one page, never to the Navigator's record.
    const { runReport } = await import("../src/lib/reports.ts");
    const hrefs = (runReport(w.db, w.approver, "register", "", TODAY)?.rows ?? []).map((r) => r.href);
    expect(hrefs).toContain(`/documents/${document.code}`);
    expect(hrefs.join(" ")).not.toContain("/navigator/document/");
  });

  it("DC-22 DC-24 a draft's page offers to correct its title and to delete it in plain view, with no section to open first", async () => {
    const w = await makeWorld();
    const { createDocument, openRevision } = await import("../src/lib/documents.ts");
    const { default: DocumentPage } = await import("../app/(app)/documents/[code]/page.tsx");
    const page = (u: User, code: string) => screen(w.db, u, DocumentPage, { params: Promise.resolve({ code }), searchParams: Promise.resolve({}) });
    /** How many closed sections stand between the reader and this option: 0 is in plain view, null is not on the page. */
    const behind = (html: string, option: string) => {
      const [before, ...more] = html.split(`<summary>${option}</summary>`);
      expect(more.length, `${option} is on the page once at most`).toBeLessThan(2);
      return more.length ? before.split("<details").length - before.split("</details>").length - 1 : null;
    };
    const seen = async (u: User, code: string) => {
      const html = await page(u, code);
      return [behind(html, "Correct the title"), behind(html, "Delete this draft")];
    };

    const { document } = createDocument(w.db, w.controller, {
      type: "SOP", department: "QA", title: "Handling of returned goods", processOwner: "Quality Assurance", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01 request 2026-002",
    });
    // Document Control and its author have both; the Quality Approver deletes, and does not correct a title.
    expect(await seen(w.controller, document.code)).toEqual([0, 0]);
    expect(await seen(w.author, document.code)).toEqual([0, 0]);
    expect(await seen(w.approver, document.code)).toEqual([null, 0]);
    // The Inspector does not open a draft at all.
    await expect(page(w.inspector, document.code)).rejects.toThrow("404");
    // They stand right under the next step, before everything that is folded away.
    const html = await page(w.controller, document.code);
    const at = ['class="next"', "<summary>Correct the title</summary>", "<summary>Delete this draft</summary>", 'class="fold"'].map((x) => html.indexOf(x));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));

    // Under review the title is still corrected; the draft is opened for changes before it is deleted.
    const review = documentInReview(w, { title: "Cleaning of the sample store" });
    expect(await seen(w.controller, review.document.code)).toEqual([0, null]);
    expect(await seen(w.reviewer, review.document.code)).toEqual([null, null]);
    // Approved once, its title is on a signed paper and it is never deleted, also while a later issue is a draft.
    const live = effectiveDocument(w, { title: "Keeping of samples" });
    openRevision(w.db, w.controller, live.document.code, w.author.id, "The summer rule is added.");
    expect(await seen(w.controller, live.document.code)).toEqual([null, null]);
  });

  it("PC-01 PC-04 a printed copy is named with its issue: copy 01 of the old issue and copy 01 of the new one are told apart on the same page", async () => {
    const w = await makeWorld();
    const { approve, givePassword, PASSWORD, storePdf } = await import("./helpers.ts");
    const { issueCopy, recordCopyPrint, receiveCopy } = await import("../src/lib/copy-work.ts");
    const { attachDraftFile, openRevision, recordReview, reviewsOf, sendForReview } = await import("../src/lib/documents.ts");
    const { document, issue } = effectiveDocument(w);
    await givePassword(w, w.rep);
    const T0 = "2026-12-14T08:00:00.000Z";
    const first = issueCopy(w.db, w.controller, issue.id, { department: "QA", place: "Quality office", holderId: w.rep.id }, T0);
    recordCopyPrint(w.db, w.controller, first.id, "", T0);
    await receiveCopy(w.db, w.fresh(w.rep), first.id, PASSWORD, T0);
    // Issue 02 takes its place, and its own copy 01 goes to another place.
    const next = openRevision(w.db, w.controller, document.code, w.author.id, "Adds a step.");
    attachDraftFile(w.db, w.controller, next.id, storePdf(w, `${document.code} issue 02`));
    sendForReview(w.db, w.controller, next.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, next.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, next.id));
    approve(w, next.id, TODAY, "2026-12-13", TODAY);
    issueCopy(w.db, w.controller, next.id, { department: "QA", place: "Stores", holderId: w.dm.id }, T0);

    const { default: Copies } = await import("../app/(app)/documents/[code]/copies/page.tsx");
    const page = words(await screen(w.db, w.controller, Copies, { params: Promise.resolve({ code: document.code }) }));
    expect(page).toContain("Copy 01, issue 01");
    expect(page).toContain("Copy 01, issue 02");
    // The number is never shown without its issue.
    expect(page.match(/Copy 01(?!, issue)/g)).toBeNull();
  });

  it("PC-05 PC-10 AC-07 a System Administrator reads every printed copy, and is offered nothing there that only Quality records", async () => {
    const w = await makeWorld();
    const { approve, givePassword, PASSWORD, storePdf } = await import("./helpers.ts");
    const { issueCopy, recordCopyPrint, receiveCopy, returnCopies } = await import("../src/lib/copy-work.ts");
    const { attachDraftFile, openRevision, recordReview, reviewsOf, sendForReview } = await import("../src/lib/documents.ts");
    const { document, issue } = effectiveDocument(w);
    await givePassword(w, w.rep);
    const T0 = "2026-12-14T08:00:00.000Z";
    const inUse = async (place: string) => {
      const c = issueCopy(w.db, w.controller, issue.id, { department: "QA", place, holderId: w.rep.id }, T0);
      recordCopyPrint(w.db, w.controller, c.id, "", T0);
      return receiveCopy(w.db, w.fresh(w.rep), c.id, PASSWORD, T0);
    };
    const [out, back] = [await inUse("Stores"), await inUse("Lab")];
    const next = openRevision(w.db, w.controller, document.code, w.author.id, "Adds a step.");
    attachDraftFile(w.db, w.controller, next.id, storePdf(w, `${document.code} issue 02`));
    sendForReview(w.db, w.controller, next.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, next.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, next.id));
    approve(w, next.id, TODAY, "2026-12-13", TODAY);
    returnCopies(w.db, w.controller, [back.id], TODAY, "", T0);

    const { default: Copies } = await import("../app/(app)/documents/[code]/copies/page.tsx");
    const { default: OneCopy } = await import("../app/(app)/documents/copies/[id]/page.tsx");
    const shown = async (u: User) => {
      const list = await screen(w.db, u, Copies, { params: Promise.resolve({ code: document.code }) });
      const ones = [await screen(w.db, u, OneCopy, { params: Promise.resolve({ id: String(out.id) }) }), await screen(w.db, u, OneCopy, { params: Promise.resolve({ id: String(back.id) }) })];
      return { list, ones, all: [list, ...ones].join(" ") };
    };
    const theirs = ["Record that they are back", "Record that they are destroyed", "Record that it is back", "Report it lost", "Record that it is destroyed"];
    for (const u of [w.controller, w.approver]) {
      const { list, all } = await shown(u);
      for (const act of theirs) expect(words(all), `${u.name}: ${act}`).toContain(act);
      expect(list).toContain('href="/documents/copies/scan"');
      expect(list).toContain('href="/documents/copies/scan?mode=destroy"');
    }
    const { list, ones, all } = await shown(w.admin);
    for (const act of theirs) expect(words(all), act).not.toContain(act);
    expect(all).not.toContain("/documents/copies/scan");
    // Still to read: the copy that is out, who keeps it, and the one that came back.
    expect(words(list)).toContain("Collect the old copies");
    expect(words(list)).toContain("Ahmed Samir");
    expect(ones.map((html) => words(html).includes("Kept by Ahmed Samir"))).toEqual([true, true]);
  });

  it("RL-12 AC-07 the statement of non-conforming stock is offered on the register to those who may open it, and to nobody else", async () => {
    const w = await makeWorld();
    const { default: Register } = await import("../app/(app)/navigator/nonconformance/page.tsx");
    const { reportsFor } = await import("../src/lib/reports.ts");
    const offered = async (u: User) => (await screen(w.db, u, Register, { searchParams: Promise.resolve({}) })).includes('href="/navigator/reports/nonconforming-stock"');
    for (const u of [w.controller, w.approver, w.inspector, w.admin]) expect([u.name, await offered(u), reportsFor(w.db, u).some((r) => r.id === "nonconforming-stock")]).toEqual([u.name, true, true]);
    for (const u of [w.rep, w.dm, w.reviewer]) expect([u.name, await offered(u), reportsFor(w.db, u).some((r) => r.id === "nonconforming-stock")]).toEqual([u.name, false, false]);
  });

  it("PC-10 the scan page adds each paper to the pile, says what is recorded and what is still out, and opens to Quality only", async () => {
    const w = await makeWorld();
    const { approve, givePassword, PASSWORD, storePdf } = await import("./helpers.ts");
    const { issueCopy, recordCopyPrint, receiveCopy } = await import("../src/lib/copy-work.ts");
    const { attachDraftFile, openRevision, recordReview, reviewsOf, sendForReview } = await import("../src/lib/documents.ts");
    const { document, issue } = effectiveDocument(w);
    for (const u of [w.rep, w.dm, w.controller]) await givePassword(w, u);
    const T0 = "2026-12-14T08:00:00.000Z";
    const inUse = async (place: string, holder: User) => {
      const c = issueCopy(w.db, w.controller, issue.id, { department: "QA", place, holderId: holder.id }, T0);
      recordCopyPrint(w.db, w.controller, c.id, "", T0);
      return receiveCopy(w.db, w.fresh(holder), c.id, PASSWORD, T0);
    };
    const [a, b, own, out] = [await inUse("Stores", w.rep), await inUse("Lab", w.dm), await inUse("Quality office", w.controller), await inUse("Archive", w.rep)];
    const next = openRevision(w.db, w.controller, document.code, w.author.id, "Adds a step.");
    attachDraftFile(w.db, w.controller, next.id, storePdf(w, `${document.code} issue 02`));
    sendForReview(w.db, w.controller, next.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, next.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, next.id));
    approve(w, next.id, TODAY, "2026-12-13", TODAY);

    const { default: Scan } = await import("../app/(app)/documents/copies/scan/page.tsx");
    const open = (u: User, q: Record<string, string>) => screen(w.db, u, Scan, { searchParams: Promise.resolve(q) });
    const sent = (u: User, q: Record<string, string>) => open(u, q).then(() => "", (e: { digest?: string }) => e.digest ?? String(e));
    // A good scan joins the pile through the address, so reloading the page adds nothing twice.
    expect(await sent(w.controller, { pile: `${a.id}`, scan: `https://aegis.example/c/${b.id}` })).toContain(`;/documents/copies/scan?mode=back&pile=${a.id}%2C${b.id};`);
    expect(await sent(w.controller, { mode: "destroy", scan: `/c/${a.id}` })).toContain(`;/documents/copies/scan?mode=destroy&pile=${a.id};`);
    for (const u of [w.rep, w.reviewer, w.inspector, w.admin]) expect(await sent(u, {}), u.name).toMatch(/NEXT_HTTP_ERROR_FALLBACK;404/);

    const html = await open(w.controller, { pile: `${a.id},${b.id},${own.id}`, scan: "hello" });
    const page = words(html);
    expect(page).toContain("That is not the code of a printed copy.");
    expect(cell(html, "Ahmed Samir Stores", "Recorded now")).toBe("Yes. A copy of an old issue. It comes back. Take it out of the pile");
    expect(cell(html, "Mona Adel Quality office", "Recorded now")).toBe("No. You keep this copy. Another person in Quality records that you handed it back. Take it out of the pile");
    expect(page).toContain("Record 2 copies handed back");
    // Only the copies that may be recorded go to the form.
    const sentCopies = [...html.matchAll(/name="copy" value="(\d+)"/g)].map((m) => Number(m[1]));
    expect(sentCopies).toEqual([a.id, b.id]);
    // A paper scanned by mistake is taken out of the pile, and the others stay.
    expect(html).toContain(`href="/documents/copies/scan?mode=back&amp;pile=${a.id}%2C${own.id}">Take it out of the pile</a>`);
    expect(page).toContain("Still out, of the same issues");
    expect(cell(html, "Archive", "Kept by")).toBe("Ahmed Samir");
    expect(html).toContain(`href="/documents/copies/${out.id}"`);
    expect(words(await open(w.controller, { pile: `${a.id},${own.id}` }))).toContain("Copy 03, issue 01 of QAS001 is in the pile. You keep this copy.");

    const none = words(await open(w.controller, { mode: "destroy", pile: `${a.id}` }));
    expect(none).toContain("No. To collect. Only a copy that was handed back is destroyed");
    expect(none).toContain("Nothing in the pile can be recorded as destroyed now.");
    expect(none).not.toContain("Record 1 copy destroyed");

    const { default: Register } = await import("../app/(app)/documents/copies/page.tsx");
    expect(words(await screen(w.db, w.controller, Register, { searchParams: Promise.resolve({}) }))).toContain("Scan papers that came back");
    expect(words(await screen(w.db, w.rep, Register, { searchParams: Promise.resolve({}) }))).not.toContain("Scan papers");
  });

  it("IM-01 IM-02 IM-03 the Issue Manager offers only problems with no log of their own, points to the logs, and names each issue by its number", async () => {
    const w = await makeWorld();
    const { loadStart, issueTypes, fieldsOf } = await import("../src/lib/issue-setup.ts");
    const { raiseIssue } = await import("../src/lib/issue-workflow.ts");
    loadStart(w.db, w.approver, w.controller.id);
    // A store from before may still hold a type named for a complaint.
    w.db.prepare("INSERT INTO im_types (name, about, target_days, follow_days, handler_id, priority, company, raised_by, clears, added_at) VALUES ('Complaint', 'A customer is not satisfied.', 30, 10, ?, 'high', 'no', 'everyone', 'approver', ?)").run(w.controller.id, TODAY);
    const old = issueTypes(w.db).find((t) => t.name === "Complaint")!;

    const { default: NewIssue } = await import("../app/(app)/navigator/issues/new/page.tsx");
    const choose = await screen(w.db, w.rep, NewIssue, { searchParams: Promise.resolve({}) });
    expect(words(choose)).toContain("Quality problem");
    expect(words(choose)).toContain("Supplier or service problem");
    expect(choose).not.toContain(`?type=${old.id}"`);
    // RP-01: what went wrong has one door, whatever kind of problem it is.
    expect(choose).toContain('href="/report"');
    // Asked for by its address, the old type is not offered either: the list of types comes back.
    expect(words(await screen(w.db, w.rep, NewIssue, { searchParams: Promise.resolve({ type: String(old.id) }) }))).toContain("What kind of problem is it?");

    const { default: Types } = await import("../app/(app)/navigator/issues/types/page.tsx");
    const types = await screen(w.db, w.approver, Types, { searchParams: Promise.resolve({}) });
    expect(cell(types, "Complaint", "Issue type")).toContain("Has a log of its own: not raised here");
    expect(cell(types, "Quality problem", "Issue type")).not.toContain("log of its own");
    expect(words(await screen(w.db, w.approver, Types, { searchParams: Promise.resolve({ id: String(old.id) }) }))).toContain("A complaint has a log of its own, the complaint log. The Issue Manager is for a problem that has none. Nobody raises an issue of this type: take it out of use.");

    const problem = issueTypes(w.db).find((t) => t.name === "Quality problem")!;
    const found = fieldsOf(w.db, problem.id).find((f) => f.kind === "date")!;
    const id = raiseIssue(w.db, w.rep, { typeId: problem.id, subject: "Logger stopped overnight", details: "No reading after 18:00.", companyId: null, contactId: null, severityId: null, categoryId: null, productId: null, values: { [found.id]: TODAY } }, TODAY);
    const { default: IssuePage } = await import("../app/(app)/navigator/issues/[id]/page.tsx");
    const issue = (u: User, n: number) => screen(w.db, u, IssuePage, { params: Promise.resolve({ id: String(n) }), searchParams: Promise.resolve({}) });
    const shown = await issue(w.approver, id);
    expect(words(shown)).toContain("ISS-2026-001 Logger stopped overnight");
    expect(words(shown)).not.toMatch(/Issue 1\b/);
    expect(words(shown)).toContain("Open a complaint from it");
    // GEN-06: its tabs are named in the reader's words, the journal as on every other record (the ease-of-use audit of 19 December 2026).
    const tabOf = (html: string, tab: string) => html.match(new RegExp(`href="/navigator/issues/${id}\\?tab=${tab}"[^>]*>([^<]+)<`))?.[1];
    expect([tabOf(shown, "journal"), tabOf(shown, "areas")]).toEqual(["Journal", "Departments"]);
    const tabPage = (tab: string) => screen(w.db, w.approver, IssuePage, { params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({ tab }) });
    for (const tab of ["journal", "areas", "privacy"]) {
      const html = words(await tabPage(tab));
      expect(html, tab).not.toContain("Journals List");
      expect(html, tab).not.toContain("Organisational Area");
    }
    expect(words(await tabPage("areas"))).toContain("Departments that see it");
    // An issue raised under the old type is never offered a complaint of its own again.
    w.db.prepare("INSERT INTO im_issues (number, type_id, subject, details, priority, raised_by, raised_at, handler_id, target_on, follow_up_on) VALUES ('ISS-2026-002', ?, 'Cartons torn', 'Two cartons arrived torn.', 'high', ?, ?, ?, ?, ?)").run(old.id, w.rep.id, "2026-12-14T08:00:00.000Z", w.controller.id, TODAY, TODAY);
    const complained = await issue(w.approver, id + 1);
    expect(words(complained)).toContain("ISS-2026-002 Cartons torn");
    expect(words(complained)).not.toContain("Open a complaint from it");
    expect(words(complained)).toContain("Open a recall from it");
    // The list names each issue by its number too, never a bare id.
    const { default: Issues } = await import("../app/(app)/navigator/issues/page.tsx");
    const list = await screen(w.db, w.approver, Issues, { searchParams: Promise.resolve({ view: "all" }) });
    expect(cell(list, "Logger stopped overnight", "No.")).toBe("ISS-2026-001");
    expect(cell(list, "Cartons torn", "No.")).toBe("ISS-2026-002");
  });

  it("DV-04 GEN-06 a planned deviation is approved or refused in one place, which is the turn of the approver on its own page", async () => {
    const w = await makeWorld();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T08:00:00.000Z"));
    try {
      const { openDeviation } = await import("../src/lib/deviation-work.ts");
      const { cairoMinute } = await import("../src/lib/time.ts");
      const id = openDeviation(w.db, w.controller, {
        planned: true, title: "Use the second store for one week", details: "The main store is being repainted.", department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
        origin: "internal", type: "procedure", foundAt: "", happenedOn: "", finder: "Mona Adel, QA Specialist", against: "QAS015, Storage", immediate: "", registered: "no", maker: "", extRef: "",
        lasted: "", highest: "", lowest: "", condition: "", reason: "The main store is being repainted for a week.", startsAt: cairoMinute("2026-12-16T08:00:00.000Z"), lasts: "One week",
        controls: "The second store is mapped and monitored every hour.", batches: [],
      }, "2026-12-14T08:00:00.000Z");
      const { getRecord } = await import("../src/lib/quality-record.ts");
      const number = getRecord(w.db, id)!.number;
      const { default: DeviationPage } = await import("../app/(app)/navigator/deviations/[number]/page.tsx");
      const page = (u: User, tab: string) => screen(w.db, u, DeviationPage, { params: Promise.resolve({ number }), searchParams: Promise.resolve({ tab }) });

      const approval = await page(w.approver, "class");
      expect(words(approval)).toContain("Approve or Refuse It");
      // Both halves of the one decision, on the same tab, one under the other.
      const approve = approval.indexOf(">Approve it</button>");
      const refuse = approval.indexOf(">Refuse it</button>");
      expect(approve).toBeGreaterThan(0);
      expect(refuse).toBeGreaterThan(approve);
      // It is the approver's turn, open in the middle of the page whatever part was asked for, and it stands there once.
      expect(words(approval)).toContain("Your turn: Approve it before it happens, or refuse it");
      expect(words(await page(w.approver, "clock"))).toContain("Your turn: Approve it before it happens, or refuse it");
      expect(approval.split(">Refuse it</button>")).toHaveLength(2);
      // Its owner reads who decides instead.
      const owner = await page(w.controller, "class");
      expect(words(owner)).toContain("approves or refuses it");
      expect(owner).toContain("<summary>Approval</summary>");
    } finally {
      vi.useRealTimers();
    }
  });

  it("GEN-06 DV-01 RL-09 CP-01 a new report asks first for what it needs: the rest is folded under the names it holds, a box for one answer comes with that answer, and batches are added one at a time", async () => {
    const w = await makeWorld();
    const { default: NewDeviation } = await import("../app/(app)/navigator/deviations/new/page.tsx");
    const { default: NewReport } = await import("../app/(app)/navigator/nonconformance/new/page.tsx");
    const { default: NewComplaint } = await import("../app/(app)/navigator/complaints/new/page.tsx");
    const deviation = await screen(w.db, w.approver, NewDeviation, { searchParams: Promise.resolve({}) });
    // 32 boxes before, with four rows of batches: now the ones it cannot be saved without, the batch held and who follows it.
    // GEN-08: the file a report may start from comes first.
    expect(boxesAtFirst(deviation)).toEqual(["source", "title", "details", "department", "type", "against", "registered", "origin", "foundAt", "finder", "immediate", "owner", "product_0", "batch_0", "quantity_0", "expiry_0"]);
    // Each answer reads on its own beside its question; one fold, named for what it holds, where there were two of the same name.
    expect(words(deviation)).toContain("No, it touches no registered detail");
    expect(words(deviation)).toContain("Yes, it touches a registered detail");
    expect(words(deviation).match(/More details, if you have them/g)).toHaveLength(1);
    expect(words(deviation)).toContain("More details, if you have them : the day it happened, another reference");
    // The excursion's readings come with an excursion, the supplier's names with a supplier; nothing of them is lost.
    for (const name of ["lasted", "highest", "lowest", "condition", "maker", "extRef", "happenedOn", "ownRef", "product_3", "batch_3", "quantity_3", "expiry_3"]) expect(deviation).toContain(`name="${name}"`);
    expect(deviation.match(/<details class="add-row"><summary>Add another batch<\/summary>/g)).toHaveLength(3);

    const report = await screen(w.db, w.approver, NewReport, { searchParams: Promise.resolve({}) });
    expect(boxesAtFirst(report)).toEqual(["source", "title", "stage", "placed", "product", "foundAt", "failed", "against", "owner", "batch_0", "quantity_0", "unit_0", "expiry_0"]);
    expect(words(report)).toContain("More details, if you have them : strength, manufacturer, its batch release, linked records, another reference");
    expect(report.match(/<details class="add-row">/g)).toHaveLength(3);

    const complaint = await screen(w.db, w.approver, NewComplaint, { searchParams: Promise.resolve({}) });
    expect(boxesAtFirst(complaint)).toEqual(["source", "title", "product", "batch", "details", "fromKind", "fromName", "fromContact", "safety", "sample", "channel", "receivedAt", "owner", "urgent"]);
    expect(words(complaint)).toContain("More details, if you have them : strength, expiry, where it was found, the manufacturer, their reference, who received it");
    // What happened to the person is asked with a yes, never before.
    expect(complaint).toMatch(/<div class="if-harm"><label class="fld"><span>What happened to the person<\/span><textarea name="safetyDetail"/);
    // RP-01: these are the pages of Quality. Everyone else is sent to the one door, whichever of them they open.
    const sentTo = async (Page: Parameters<typeof screen>[2], asked: Record<string, string> = {}) => {
      try {
        await screen(w.db, w.rep, Page, { searchParams: Promise.resolve(asked) });
        return "shown";
      } catch (e) {
        return (e as { digest?: string }).digest?.split(";")[2] ?? String(e);
      }
    };
    for (const Page of [NewDeviation, NewReport, NewComplaint]) expect(await sentTo(Page as Parameters<typeof screen>[2])).toBe("/report");
    // What is asked for before it happens is still everyone's (DV-04).
    expect(await sentTo(NewDeviation as Parameters<typeof screen>[2], { planned: "1" })).toBe("shown");

    // The style sheet shows each of those boxes only with its answer.
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(css).toContain('form:has(select[name="safety"] option:is([value=""], [value="none"]):checked) .if-harm');
    expect(css).toContain('form:has(select[name="type"] option:not([value="excursion"]):checked) .if-excursion');
    expect(css).toContain('form:has(select[name="origin"] option[value="internal"]:checked) .if-outside');
    expect(css).toContain("details.add-row[open] > summary {\n  display: none;");
  });

  it("GEN-06 RL-06 DV-01 RL-09 a list of people offers only those whose role may hold the step, each under their department", async () => {
    const w = await makeWorld();
    const { OwnerForm } = await import("../src/ui/quality-forms.tsx");
    const { default: Delegates } = await import("../app/(app)/navigator/release/delegates/page.tsx");
    const { default: NewComplaint } = await import("../app/(app)/navigator/complaints/new/page.tsx");
    w.db.prepare("UPDATE users SET department = 'Quality Assurance' WHERE id IN (?, ?)").run(w.approver.id, w.controller.id);
    w.db.prepare("UPDATE users SET department = 'Sales' WHERE id IN (?, ?, ?)").run(w.rep.id, w.rep2.id, w.dm.id);
    w.db.prepare("UPDATE users SET department = 'Human Resources' WHERE id = ?").run(w.reviewer.id);
    /** The names a list offers, each with the group it is shown under. */
    const offered = (html: string, name: string) => {
      const select = html.match(new RegExp(`<select name="${name}"[^>]*>(.*?)</select>`))?.[1] ?? "";
      return [...select.matchAll(/<optgroup label="([^"]+)">(.*?)<\/optgroup>/g)].flatMap((g) => [...g[2].matchAll(/<option value="\d+">([^<]+)</g)].map((o) => `${g[1]}: ${o[1].split(",")[0]}`));
    };
    const quality = [`Quality Assurance: ${w.controller.name}`].sort();

    // A QA delegate signs in the QA Manager's place: only Quality is offered, never the manager naming them.
    signedIn.user = w.approver;
    expect(offered(await screen(w.db, w.approver, Delegates, {}), "person")).toEqual(quality);

    // A deviation, a non-conformance report and a batch release stay with Quality when given to another owner; a complaint may go to anybody.
    const record = (kind: "deviation" | "complaint") => ({ kind, id: 0, owner_id: w.approver.id, state: "open" }) as never;
    const owners = (kind: "deviation" | "complaint") => offered(renderToStaticMarkup(OwnerForm({ store: w.db, user: w.approver, r: record(kind) }) as never), "owner");
    // AC-07: a System Administrator may follow one for Quality, but is never named QA delegate (above).
    expect(owners("deviation")).toEqual([...quality, `No department: ${w.admin.name}`, `No department: ${w.admin2.name}`]);
    expect(owners("complaint")).toContain(`Sales: ${w.dm.name}`);
    expect(owners("complaint")).toContain(`Human Resources: ${w.reviewer.name}`);
    // The groups come in the order of their names, and everybody without a department last.
    const groups = [...new Set(owners("complaint").map((o) => o.split(":")[0]))];
    expect(groups).toEqual(["Human Resources", "Quality Assurance", "Sales", "No department"]);
    const complaint = await screen(w.db, w.approver, NewComplaint, { searchParams: Promise.resolve({}) });
    expect(offered(complaint, "owner")).toContain(`Sales: ${w.rep.name}`);
    expect(offered(complaint, "receiver")).toContain(`Quality Assurance: ${w.approver.name}`);
  });

  it("CM-02 GEN-06 GEN-15 the Inspector's Home shows their own training above what they may read; an employee says why work is not theirs and is shown no names", async () => {
    const w = await makeWorld();
    const { default: Home } = await import("../app/(app)/page.tsx");
    const { default: NotMine } = await import("../app/(app)/not-mine/page.tsx");
    const { addToMatrix } = await import("../src/lib/training.ts");
    const { todoFor } = await import("../src/lib/todo.ts");
    const home = (u: User) => screen(w.db, u, Home, { searchParams: Promise.resolve({}) });
    expect(words(await home(w.inspector))).toContain("What would you like to read?");
    const { document } = effectiveDocument(w);
    for (const title of ["Internal Auditor", "Medical Representative"]) addToMatrix(w.db, w.approver, title, document.id, "Needed for the job.", TODAY);
    const his = await home(w.inspector);
    expect(his).toContain('class="starts"');
    expect(his).toMatch(/<section class="first[^>]*>[^]*?Preparation and control of SOPs[^]*?<\/section>/);
    expect(his).not.toContain("/not-mine");
    const item = todoFor(w.db, w.rep, TODAY).find((i) => i.key.startsWith("training:"))!.key;
    const page = await screen(w.db, w.rep, NotMine, { searchParams: Promise.resolve({ item }) });
    expect(page).not.toContain("<select");
    for (const other of ["Dina Lotfy", "Laila Mansour", "HR Specialist"]) expect(words(page), other).not.toContain(other);
    expect(page).toContain("Mona Adel");
    // GEN-16: what they write in Arabic stands apart from the English around it, on the page of whoever it goes to and on their Home.
    const { notMine } = await import("../src/lib/not-mine.ts");
    const why = "نُقلت إلى فريق آخر.";
    notMine(w.db, w.fresh(w.rep), { item, reason: why }, TODAY);
    const back = todoFor(w.db, w.controller, TODAY).find((i) => i.key.startsWith("back:"))!;
    expect(await screen(w.db, w.controller, NotMine, { searchParams: Promise.resolve({ item: back.key }) })).toContain(`<p class="said"><bdi lang="ar">${why}</bdi></p>`);
    expect(await home(w.controller)).toContain(`<bdi lang="ar">${why}</bdi>`);
  });

  it("GEN-06 AEGIS has one help, How to: a contents list over the tasks and every part, the Navigator's help folded into it", async () => {
    const w = await makeWorld();
    const { default: HowTo } = await import("../app/(app)/how-to/page.tsx");
    const { HELP } = await import("../src/lib/help.ts");
    const help = (u: User, open?: string) => screen(w.db, u, HowTo, { searchParams: Promise.resolve(open ? { open } : {}) });

    // The contents list names every task of the role and every part, each opening its fold.
    const rep = await help(w.rep);
    const contents = rep.match(/<nav class="help-contents"[^>]*>(.*?)<\/nav>/)?.[1] ?? "";
    for (const id of ["read", "find", "report", "forgot", "planned", "documents", "training", "reports", "deviations", "nonconformance", "complaints", "batch-release"]) {
      expect(contents, id).toContain(`href="/how-to?open=${id}#${id}"`);
      expect(rep, id).toContain(`id="${id}"`);
    }
    // The parts the Navigator's help left out are there, and what it said wrongly is gone.
    for (const title of ["Documents", "Training", "Reports", "Deviations", "Non-conformance"]) expect(words(contents)).toContain(title);
    // RP-06: the questions to Pharmacovigilance are explained to them and to whoever reads every record.
    expect(contents).not.toContain("safety-questions");
    expect(await help(w.controller)).toContain('id="safety-questions"');
    expect(rep).not.toContain("speech mark");
    expect(rep).not.toContain("Press Quality, then Report a problem");
    expect(words(rep)).toContain("press Give feedback to tell Document Control");
    // The list by department is open to everyone, and so is its help; the batch upload is Document Control's.
    expect(words(contents)).toContain("Documents by department");
    expect(words(rep)).not.toContain("Several draft files at once");
    expect(words(await help(w.controller))).toContain("Several draft files at once");
    // NV-02 NV-05 NV-10: what was closed in release 1.77.0 is explained to nobody, for nobody can do it any more.
    for (const u of [w.rep, w.controller, w.approver, w.admin]) for (const gone of ["A folder of your own", "broadcast", "reminder"]) expect(words(await help(u)), `${gone}, ${u.name}`).not.toContain(gone);

    // A part asked for is drawn open, and only it; with none asked for, the first task is open.
    const opened = (html: string) => [...html.matchAll(/<details id="([^"]+)" class="fold" open="">/g)].map((m) => m[1]);
    expect(opened(await help(w.rep, "deviations"))).toEqual(["deviations"]);
    expect(opened(rep)).toEqual(["read"]);
    expect(opened(await help(w.rep, "nothing-here"))).toEqual(["read"]);
    expect(opened(await help(w.controller, "navigator"))).toEqual(["navigator"]);

    // Every word in «» is a word on a screen.
    const { globSync, readFileSync } = await import("node:fs");
    const screens = globSync("{app,src}/**/*.{ts,tsx}").filter((f) => !f.endsWith("help.ts") && !f.endsWith("how-to.ts") && !f.endsWith("guides.ts")).map((f) => readFileSync(f, "utf8")).join("\n");
    for (const word of HELP.flatMap((p) => p.lines.flatMap((l) => [...l.text.matchAll(/«([^»]+)»/g)].map((m) => m[1])))) expect(screens.includes(word), word).toBe(true);

    // The Navigator's help sends to its part of How to, and the foot of every screen links there.
    const { default: NavigatorHelp } = await import("../app/(app)/navigator/help/page.tsx");
    let sent = "";
    try {
      NavigatorHelp();
    } catch (e) {
      sent = (e as { digest?: string }).digest ?? String(e);
    }
    expect(sent).toContain(";/how-to?open=navigator#navigator;");
    expect(readFileSync("app/(app)/layout.tsx", "utf8")).toContain('<Link href="/how-to">');
    expect(screens).not.toContain('"/navigator/help"');
  });

  it("TR-01 GEN-06 the training matrix is one grid of job titles by documents, kept with one reason for all its changes", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    const { addToMatrix } = await import("../src/lib/training.ts");
    addToMatrix(w.db, w.approver, "District Manager", document.id, "Managers follow this SOP.");
    const { default: Matrix } = await import("../app/(app)/training/matrix/page.tsx");
    const page = await screen(w.db, w.approver, Matrix, {});
    const grid = page.match(/<div class="matrix-grid">(.*?)<\/div>/)?.[1] ?? "";
    // A column for each job title, a row for each document, a box at each crossing, ticked where the matrix names it.
    expect(grid).toContain('<th scope="col" class="jt"><span>District Manager</span></th>');
    expect(grid).toContain('<th scope="col" class="jt"><span>Medical Representative</span></th>');
    expect(grid).toMatch(new RegExp(`<input type="checkbox" aria-label="QAS001 for District Manager" name="cell" checked="" value="${document.id}:\\d+"/>`));
    expect(grid).toMatch(new RegExp(`<input type="checkbox" aria-label="QAS001 for Medical Representative" name="cell" value="${document.id}:\\d+"/>`));
    // One reason for the grid and one for the add form: no reason box, and no Remove, on any row.
    expect(page.match(/name="reason"/g)).toHaveLength(2);
    expect(grid).not.toContain("Remove");
    expect(words(page)).toContain("Save the changes");
    // A job title is chosen, or written only when it is not listed.
    expect(page).toContain('<option value="new">A job title not listed</option>');
    expect(page).toMatch(/<div class="if-new-title"><label class="fld"><span>The new job title<\/span><input name="newTitle"/);
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(css).toContain('form:has(select[name="jobTitle"] option:not([value="new"]):checked) .if-new-title');
    // Who may only read it sees the same grid, marked, with nothing to tick.
    const read = await screen(w.db, w.inspector, Matrix, {});
    expect(read).toContain('aria-label="District Manager reads QAS001">■</span>');
    expect(read).not.toContain('type="checkbox"');
    expect(read).not.toContain('name="reason"');
  });

  it("GEN-06 the quick fixes of the ease-of-use audit: How to opens the draft that waits, a paper address cut short asks which paper, the account shows its sign-ins, disabling is folded, the backups are in one place", async () => {
    const w = await makeWorld();
    const { createDocument, attachDraftFile, sendForReview } = await import("../src/lib/documents.ts");
    const { storePdf } = await import("./helpers.ts");

    // How to: «Go there» of Review a draft opens the draft that waits for this reviewer, named; with none, it goes Home.
    const { default: HowTo } = await import("../app/(app)/how-to/page.tsx");
    const goThere = async (u: User) => (await screen(w.db, u, HowTo, { searchParams: Promise.resolve({ open: "review" }) })).match(/<details id="review"[^]*?<\/details>/)?.[0] ?? "";
    expect(await goThere(w.reviewer)).toContain('href="/"');
    const { document, issue } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Handling of returned goods", processOwner: "Quality Assurance", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01 request 2026-009" });
    attachDraftFile(w.db, w.controller, issue.id, storePdf(w, `${document.code} draft`));
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    const review = await goThere(w.reviewer);
    expect(review).toContain(`href="/documents/${document.code}/review"`);
    expect(words(review)).toContain("Handling of returned goods");

    // A paper address with no year asks which plan, and lists the plans; a year with no plan is still not here.
    const { startPlan } = await import("../src/lib/audit-plan.ts");
    const { default: PlanPaper } = await import("../app/(app)/navigator/audits/plan/paper/page.tsx");
    const plan = (year?: string) => screen(w.db, w.approver, PlanPaper, { searchParams: Promise.resolve(year ? { year } : {}) });
    expect(words(await plan())).toContain("There is no plan to print yet.");
    startPlan(w.db, w.controller, 2027, "2026-12-14T08:00:00.000Z");
    const which = await plan();
    expect(words(which)).toContain("Which plan do you want to print?");
    expect(which).toContain("/navigator/audits/plan/paper?year=2027");
    await expect(plan("2031")).rejects.toThrow();
    // So does a recall paper with no form: it lists the papers of this recall, and a form it has not got is not here.
    const { openRecall } = await import("../src/lib/recall-work.ts");
    const { getRecord } = await import("../src/lib/quality-record.ts");
    const recallId = openRecall(w.db, w.controller, {
      title: "Tablets that do not dissolve", details: "Twelve-month stability: 61 per cent dissolved.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
      type: "voluntary", source: "stability", sourceRef: "Stability report 12 of 2026", foundOn: TODAY, product: "Satocal", strength: "500 mg", form: "Tablet", pack: "30 tablets", maker: "Delta Pharma", letterRef: "", letterAt: "", startedAt: "", number: "",
      class: "", level: "", tellHours: "", doneDays: "",
    }, "2026-12-14T08:00:00.000Z");
    const { number } = getRecord(w.db, recallId)!;
    const { default: RecallPaper } = await import("../app/(app)/navigator/recall/[number]/paper/page.tsx");
    const recall = (form?: string) => screen(w.db, w.controller, RecallPaper, { params: Promise.resolve({ number }), searchParams: Promise.resolve(form ? { form } : {}) });
    const papers = await recall();
    expect(words(papers)).toContain("Which paper do you want to print?");
    expect(papers).toContain("/paper?form=record");
    expect(words(papers)).toContain("Recall Record");
    await expect(recall("mock")).rejects.toThrow();

    // The account names the latest sign-in and the ones before it.
    const { completeSignIn } = await import("../src/lib/users.ts");
    for (const at of ["2026-12-12T07:00:00.000Z", "2026-12-13T07:00:00.000Z", "2026-12-14T07:00:00.000Z"]) completeSignIn(w.db, w.rep, Date.parse(at));
    const { default: Account } = await import("../app/(app)/account/page.tsx");
    const account = words(await screen(w.db, w.fresh(w.rep), Account));
    expect(account).toContain("Latest sign-in 14 Dec 2026");
    expect(account).toContain("The ones before 13 Dec 2026");
    expect(account).toContain("Not you at one of those times?");
    // Every box for a password has its Show button: the account, the sign-in.
    expect((await screen(w.db, w.fresh(w.rep), Account)).match(/aria-label="Show the password"/g)).toHaveLength(3);
    const { default: SignIn } = await import("../app/sign-in/page.tsx");
    expect(await screen(w.db, w.rep, SignIn, { searchParams: Promise.resolve({}) })).toContain('aria-label="Show the password"');

    // Disabling an account is folded and asked once more.
    const { default: Person } = await import("../app/(app)/people/[id]/page.tsx");
    const person = await screen(w.db, w.admin, Person, { params: Promise.resolve({ id: String(w.rep.id) }) });
    expect(person).toMatch(/<details class="fold"><summary>Disable the account<\/summary>/);

    // The backups of the host are on the Backup screen, for a System Administrator only.
    const { default: Backup } = await import("../app/(app)/backup/page.tsx");
    expect(words(await screen(w.db, w.admin, Backup))).toContain("Backups on the host");
    expect(words(await screen(w.db, w.rep, Backup))).not.toContain("Backups on the host");
  });

  it("GEN-13 BR-07 System shows the official holidays, with who wrote each, and how the last night ended", async () => {
    const w = await makeWorld();
    const { default: System } = await import("../app/(app)/system/page.tsx");
    const { addHoliday } = await import("../src/lib/holidays.ts");
    const { runNight } = await import("../src/lib/night.ts");
    const { addDays, cairoDay, showDate } = await import("../src/lib/time.ts");
    expect(words(await screen(w.db, w.admin, System))).toContain("No official holiday is written yet, so a public holiday counts as a working day.");
    const day = addDays(cairoDay(), 20);
    addHoliday(w.db, w.admin, { from: day, to: "", name: "Coptic Christmas" });
    const quiet = { log: () => undefined, error: () => undefined };
    await runNight(w.db, w.dataDir, cairoDay(), [{ name: "Backup", work: () => { throw new Error("the disk is full"); } }], quiet);
    const bad = await screen(w.db, w.admin, System);
    expect(cell(bad, "Coptic Christmas", "Day")).toContain(showDate(day));
    expect(words(bad)).toContain(w.admin.name);
    expect(bad).toMatch(/<p class="bad">The nightly run of [^<]*1 step of 1 failed \(Backup\)/);
    await runNight(w.db, w.dataDir, addDays(cairoDay(), 1), [{ name: "Backup", work: () => "done" }], quiet);
    const good = await screen(w.db, w.admin, System);
    expect(good).toMatch(/<p>The nightly run of [^<]*all 1 steps passed/);
  });

  it("GEN-05 GEN-06 the last two of the ease-of-use audit: a Quality log opens under the AEGIS head with its menu in plain words, and on a phone the head of a screen is one short band", async () => {
    const w = await makeWorld();
    // Each log of Quality opens as every other screen of AEGIS does: what it is, then what to do on it.
    const { default: Capas } = await import("../app/(app)/navigator/capa/page.tsx");
    const log = (await screen(w.db, w.approver, Capas, { searchParams: Promise.resolve({}) })).replace(/<!-- -->/g, "");
    expect(log).toContain(`<header class="ph"><p class="eyebrow">Quality · CAPA Log</p><h1>Every CAPA, <em>and who acts next.</em></h1>`);
    expect(words(log)).toContain("Each one says what it waits for, from whom and by when. Open it to take the next step.");
    // Their menus say what they do in plain words, as the rest of AEGIS does; a log keeps the name of its paper.
    const labels = modulesFor(w.db, w.approver, []).flatMap((m) => m.menu.map((l) => l.label));
    expect(labels).toEqual(expect.arrayContaining(["New complaint", "Report a deviation", "Ask for a planned deviation", "Receive a batch", "Report a non-conformance", "Propose a change", "New recall", "New audit", "QA delegates", "Complaint Log"]));
    expect(labels.filter((l) => /^(New|Report a|Receive a|Propose a|Ask for a) [a-z-]*[A-Z](?!APA)/.test(l))).toEqual([]);

    // On a phone the head is one line, the mark and the person, and the places stand under the thumb, in rows a finger can hit.
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const phone = css.slice(css.indexOf("/* GEN-05: on a phone, and on a tablet held upright, the head"));
    const narrow = phone.slice(phone.indexOf("@media (max-width: 900px) {"), phone.indexOf("@media (max-width: 560px) {"));
    expect(narrow).toContain(".bar-in {\n    padding: 0 14px;\n    min-height: 52px;");
    expect(narrow).toContain(".brand-sub,\n  .bar .nav,\n  .who .rep,\n  .who .out {\n    display: none;");
    expect(narrow).toContain(".thumbbar {\n    display: flex;\n    position: fixed;");
    expect(narrow).toContain("min-height: 56px;");
    // Where the places stand in the bar, the mark keeps the room for its name on two lines, and a long name of a person is cut short
    // instead: with the five places of Quality, a tablet held upright showed AEGIS as a column of letters (1.78.1).
    expect(css).toContain(".bar .brand {\n  flex-shrink: 100000;\n  min-width: 170px;\n}");
    expect(css).toMatch(/\n\.who \{[^}]*min-width: 0;/);
    expect(css).toMatch(/\n\.who \.me \{[^}]*min-width: 0;/);
    expect(css).toMatch(/\n\.who \.me b \{[^}]*text-overflow: ellipsis;/);
    expect(narrow).toContain(".bar .brand {\n    flex: none;\n    min-width: 0;\n  }");
    // And the name of a copy breaks only between the copy and its issue, never inside either, rather than push the page sideways.
    expect(phone).toContain(".id {\n    white-space: normal;");
    const { createElement } = await import("react");
    const { CopyLink } = await import("../src/ui/copy-parts.tsx");
    const copy = renderToStaticMarkup(createElement(CopyLink, { c: { id: 7, copy_no: 2, issue_no: 2 } as never }));
    expect(copy).toBe('<a class="id" href="/documents/copies/7"><span class="nobr">Copy 02,</span> <span class="nobr">issue 02</span></a>');
  });

  it("AC-13 AC-14 AC-15 the access review: a line manager sees and confirms only their own staff, with their password; a System Administrator sees every account and starts the next", async () => {
    const w = await makeWorld();
    w.db.exec("UPDATE users SET password_hash = NULL"); // as in a new company: nobody has set a password yet
    const { startAccessReview } = await import("../src/lib/access-review.ts");
    const { default: Reviews } = await import("../app/(app)/people/access-review/page.tsx");
    const { default: Review } = await import("../app/(app)/people/access-review/[id]/page.tsx");
    const { default: People } = await import("../app/(app)/people/page.tsx");
    // People leads to the reviews, and a System Administrator starts one there.
    expect(await screen(w.db, w.admin, People, { searchParams: Promise.resolve({}) })).toContain('href="/people/access-review"');
    const before = words(await screen(w.db, w.admin, Reviews));
    expect(before).toContain("No access review has been held in AEGIS yet.");
    expect(before).toContain("Start the access review");
    // Who would confirm, and who cannot sign yet, before it starts.
    expect(before).toContain("0 of 2 confirmers can sign today. 2 have not set a password yet, so cannot sign until they do: 10 people wait on them.");
    expect(before).toContain("Laila Mansour, 2 people to confirm");
    // Home says it too, on the start of the review.
    const { default: Home } = await import("../app/(app)/page.tsx");
    expect(words(await screen(w.db, w.admin, Home, { searchParams: Promise.resolve({}) }))).toContain("None of the 2 confirmers can sign yet. Start it once they have set a password");
    expect(words(await screen(w.db, w.inspector, Reviews))).not.toContain("Start the access review");
    const r = startAccessReview(w.db, w.admin, TODAY);
    // The line manager: only their two staff, each answered right or change, and one signature for all.
    const mine = await screen(w.db, w.dm, Review, { params: Promise.resolve({ id: String(r.id) }) });
    expect(words(mine)).toContain("Confirm their access 2 people");
    expect(words(mine)).toContain("Ahmed Samir");
    expect(words(mine)).toContain("Rania Fathy");
    expect(words(mine)).not.toContain("Youssef Kamal");
    expect(mine.match(/type="radio"[^>]*value="right"/g)).toHaveLength(2);
    expect(mine).toContain('name="password"');
    expect(words(mine)).toContain("Sign: confirm 2 people");
    // A System Administrator reads every account and has nobody to confirm; nobody reads their own line to confirm it.
    const all = words(await screen(w.db, w.admin, Review, { params: Promise.resolve({ id: String(r.id) }) }));
    expect(all).toContain("Every account");
    expect(all).toContain("Youssef Kamal");
    expect(all).not.toContain("Confirm their access");
    expect(all).toContain("Print the review");
    expect(words(await screen(w.db, w.admin, Reviews))).toContain(`${r.number} is open.`);
    // A person added by hand has their line manager set on their page; one in the Phoenix staff list does not.
    const { default: Person } = await import("../app/(app)/people/[id]/page.tsx");
    const byHand = await screen(w.db, w.admin, Person, { params: Promise.resolve({ id: String(w.approver.id) }) });
    expect(words(byHand)).toContain("Change the line manager");
    expect(byHand).toMatch(/<option value=""( selected="")?>No line manager in AEGIS<\/option>/);
    w.db.prepare("INSERT INTO staff_snapshot (hr_key, record) VALUES (?, ?)").run("t-08", "{}");
    expect(words(await screen(w.db, w.admin, Person, { params: Promise.resolve({ id: String(w.rep.id) }) }))).not.toContain("Change the line manager");
  });
});

describe("signing with training overdue", () => {
  it("TR-20 a CAPA waiting for approval names the approver's overdue training on QAS007 above the password, and says nothing on its due day", async () => {
    const w = await makeWorld();
    const { documentInReview } = await import("./helpers.ts");
    const { addToMatrix, trainingOf } = await import("../src/lib/training.ts");
    const { savePlan, submitPlan } = await import("../src/lib/capa.ts");
    const { saveAction } = await import("../src/lib/quality-record.ts");
    const { addDays, showDate } = await import("../src/lib/time.ts");
    for (let n = 1; n <= 6; n += 1) documentInReview(w, { title: `Quality SOP ${n}` });
    const sop = effectiveDocument(w, { title: "Corrective and preventive action" });
    expect(sop.document.code).toBe("QAS007");
    addToMatrix(w.db, w.approver, "Quality Manager", sop.document.id, "The Quality Manager approves every CAPA.", TODAY);
    const [item] = trainingOf(w.db, w.approver.id).filter((t) => t.document_id === sop.document.id);
    const id = openCapa(w.db, w.controller, {
      title: "Cold samples stored above 8 degrees", details: "The sample fridge read 11 degrees for nine hours.", touches: "Insulin samples, batch 2611", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
      source: "internal_audit", sourceRef: "Audit report 4 of 2026", foundOn: TODAY, priority: "major", priorityReason: "Product quality may be touched.", number: "", psmfNote: false, different: false,
    }, TODAY);
    savePlan(w.db, w.dm, id, {
      method: "Five whys with the team", evidence: "Temperature log, 12 December", cause: "Nobody is named to read the alarm at night.", category: "procedure", whyPossible: "", elsewhere: "no", elsewhereWhere: "", pv: false, registration: false, maker: false,
      measure: "Readings above 8 degrees in the log", effectiveWhen: "None in three months", checkerId: w.reviewer.id,
    });
    saveAction(w.db, w.dm, "capa", id, null, { kind: "corrective", text: "Name the person on call for the alarm", proof: "The signed rota", changeRef: "", ownerId: w.rep.id, dueOn: addDays(TODAY, 20) });
    submitPlan(w.db, w.dm, id, TODAY);
    const { default: Capa } = await import("../app/(app)/navigator/capa/[number]/page.tsx");
    const open = (day: string) => {
      vi.setSystemTime(new Date(`${day}T10:00:00.000Z`));
      return screen(w.db, w.fresh(w.approver), Capa, { params: Promise.resolve({ number: "CAPA-2026-001" }), searchParams: Promise.resolve({ tab: "plan" }) });
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const late = words(await open(addDays(item.due_on, 1)));
      expect(late).toContain("Your password, to sign");
      expect(late).toContain(`You cannot sign this until your overdue training is done: ${item.title}, due ${showDate(item.due_on)}. Complete it under Training, then sign.`);
      const onTime = words(await open(item.due_on));
      expect(onTime).toContain("Your password, to sign");
      expect(onTime).not.toContain("overdue training");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what a browser gives back", () => {
  it("GEN-06 RP-02 DC-36 an effect gives React nothing back but its own clean-up: a browser answers a scroll with a promise, and the page would break the moment that part is taken away", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const files = ["src", "app"].flatMap((d) => readdirSync(d, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => `${d}/${f}`));
    expect(files.length).toBeGreaterThan(100);
    const effects = files.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/use(?:Layout)?Effect\(\(\) =>\s*(.)/g)].map((m) => ({ f, opens: m[1] })));
    expect(effects.length).toBeGreaterThan(20);
    expect(effects.filter((e) => e.opens !== "{").map((e) => e.f)).toEqual([]);
  });

  it("RP-02 AC-07 RP-06 a complaint and its paper name the person to whoever answers them, never to the team that works on the product, and ask Quality which of the three answers was given", async () => {
    const w = await makeWorld();
    const { openComplaint, recordStep } = await import("../src/lib/complaint-work.ts");
    const { joinTeam } = await import("../src/lib/quality-steps.ts");
    const { getRecord } = await import("../src/lib/quality-record.ts");
    const { addHours, cairoMinute, nowIso } = await import("../src/lib/time.ts");
    const { default: Complaint } = await import("../app/(app)/navigator/complaints/[number]/page.tsx");
    const { default: Paper } = await import("../app/(app)/navigator/complaints/[number]/paper/page.tsx");
    const at = addHours(nowIso(), -5);
    const id = openComplaint(w.db, w.controller, {
      title: "Dizzy after a tablet", details: "The patient called us.", ownRef: "", ownerId: w.author.id, issueId: null, channel: "phone", fromKind: "patient", fromName: "Huda Naguib", fromContact: "0100 555 0199", product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "",
      found: "", safety: "harm", safetyDetail: "Dizzy for a day.", sample: "none", urgent: false, receivedAt: cairoMinute(at), receiverId: 0, passedAt: "", number: "",
    }, at);
    joinTeam(w.db, w.controller, id, "regulatory", w.rep2.id, at);
    const { number } = getRecord(w.db, id)!;
    const shown = async (page: Parameters<typeof screen>[2], u: User, tab = "facts") => words(await screen(w.db, u, page, { params: Promise.resolve({ number }), searchParams: Promise.resolve({ tab }) }));
    const PERSON = ["Huda Naguib", "0100 555 0199", "Dizzy for a day."];
    for (const page of [Complaint, Paper]) {
      for (const u of [w.controller, w.inspector, w.author]) for (const said of PERSON) expect(await shown(page, u), `${u.name}: ${said}`).toContain(said);
      const team = await shown(page, w.rep2);
      for (const said of PERSON) expect(team, said).not.toContain(said);
      // What kind of harm it was is no secret of the person's: it is why the product is looked at.
      expect(team).toContain("Dizzy after a tablet");
    }
    // Nobody of Pharmacovigilance can sign in here, so Quality writes their answer, in one of its three words.
    recordStep(w.db, w.controller, id, { kind: "pv_told", at: cairoMinute(addHours(at, 1)), ref: "", detail: "", untilOn: "", document: null }, addHours(at, 1));
    const steps = await shown(Complaint, w.controller, "steps");
    for (const answer of ["A safety case, and serious", "A safety case, not serious", "Not a safety case"]) expect(steps).toContain(answer);
  });

  it("GEN-06 RP-04 what a screen hides is hidden, whatever the layout of its box says: the boxes of a deviation never stand under a complaint", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("app/globals.css", "utf8").replace(/\r\n/g, "\n")).toContain("\n[hidden] {\n  display: none !important;\n}\n");
  });
});

describe("comparing two issues on the screen", () => {
  it("DC-28 the comparison shows what was taken out and put in under its section, the document page links to it, and a reader of the issue in use only is offered nothing", async () => {
    const w = await makeWorld();
    const { createDocument, openRevision, recordReview, reviewsOf, sendForReview } = await import("../src/lib/documents.ts");
    const { makeSopPdf, saveSopText } = await import("../src/lib/sop-text.ts");
    const { sopPaperHtml } = await import("../src/paper/paper.ts");
    const { approve, pdfBytes } = await import("./helpers.ts");
    const text = {
      purpose: "To keep the sample fridge cold.", scope: "Every sample fridge.", definitions: [], abbreviations: [], responsibilities: [{ role: "Office manager", duties: "Reads the fridge every morning." }],
      procedure: [{ heading: "Reading the fridge", text: "Read the thermometer every morning." }], references: [], appendices: [],
    };
    const { document, issue } = createDocument(w.db, w.controller, {
      type: "SOP", department: "QA", title: "Sample fridge temperature", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01 request 2026-009",
    });
    saveSopText(w.db, w.author, issue.id, text);
    await makeSopPdf(w.db, w.controller, issue.id, w.dataDir, (f, t, at) => sopPaperHtml(f, t, at), async (html) => pdfBytes(`paper ${html.length}`), [w.reviewer.id]);
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    approve(w, issue.id);
    const second = openRevision(w.db, w.controller, document.code, w.author.id, "Evening reading added.");
    saveSopText(w.db, w.author, second.id, { ...text, procedure: [{ heading: "Reading the fridge", text: "Read the thermometer every morning and evening." }] });

    const { default: Compare } = await import("../app/(app)/documents/[code]/compare/page.tsx");
    const props = (q: Record<string, string> = {}) => ({ params: Promise.resolve({ code: document.code }), searchParams: Promise.resolve(q) });
    const html = await screen(w.db, w.controller, Compare, props());
    expect(words(html)).toContain("What changed from issue 01 (Effective) to issue 02 (Draft).");
    expect(words(html)).toContain("1 paragraph changed");
    expect(words(html)).toContain("Issue 01 is read from the text written in AEGIS, issue 02 from the text written in AEGIS.");
    expect(html).toContain("<del>morning.</del><ins>morning and evening.</ins>");
    // Only the change is listed, under the section it is in; the whole text lists the rest too.
    expect(words(html)).toContain("Changed 7.1 Reading the fridge Read the thermometer every");
    expect(words(html)).not.toContain("To keep the sample fridge cold.");
    expect(words(await screen(w.db, w.controller, Compare, props({ all: "1" })))).toContain("To keep the sample fridge cold.");

    const { default: DocumentPage } = await import("../app/(app)/documents/[code]/page.tsx");
    const page = await screen(w.db, w.controller, DocumentPage, { params: Promise.resolve({ code: document.code }), searchParams: Promise.resolve({}) });
    expect(page).toContain(`href="/documents/${document.code}/compare?from=1&amp;to=2"`);
    expect(words(page)).toContain("see what changed from issue 01");
    expect(words(page)).toContain("With issue 01");

    // A representative reads the issue in use only: there is nothing to compare, and the draft is never named.
    const rep = words(await screen(w.db, w.rep, Compare, props({ from: "1", to: "2" })));
    expect(rep).toContain("There is only one issue of this document that you may read, so there is nothing to compare yet.");
    expect(rep).not.toContain("morning and evening");
  });
});
