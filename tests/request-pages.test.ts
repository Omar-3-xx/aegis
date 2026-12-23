import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";

/** DC-44 to DC-49, CC-12: the pages of a request for an SOP, rendered as the person who opens them. The mocks are those of record-page.test.ts. */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as unknown as User, dir: "" }));
vi.mock("../src/server/context.ts", async (original) => ({ ...(await original<typeof import("../src/server/context.ts")>()), db: () => signedIn.store, requireUser: async () => signedIn.user, currentUser: async () => signedIn.user }));
vi.mock("../src/lib/store/db.ts", async (original) => ({ ...(await original<typeof import("../src/lib/store/db.ts")>()), dataDir: () => signedIn.dir }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../src/ui/refresh.tsx", () => ({ RefreshButton: () => null }));

const { effectiveDocument, makeWorld, storePdf, TODAY } = await import("./helpers.ts");
const { answerPeriodic, ask, decideRequest, startRequest, startWith } = await import("../src/lib/sop-requests.ts");
const { effectiveIssue } = await import("../src/lib/documents.ts");
const { proposeChange } = await import("../src/lib/change-control.ts");
const { getRecord } = await import("../src/lib/quality-record.ts");
const { addDays, cairoDay } = await import("../src/lib/time.ts");
type World = Awaited<ReturnType<typeof makeWorld>>;

const PAGES = {
  request: () => import("../app/(app)/documents/requests/[number]/page.tsx"),
  paper: () => import("../app/(app)/documents/requests/[number]/paper/page.tsx"),
  document: () => import("../app/(app)/documents/[code]/page.tsx"),
  change: () => import("../app/(app)/navigator/change-control/[number]/page.tsx"),
};
async function html(w: World, user: User, page: keyof typeof PAGES, name: string, search: Record<string, string> = {}): Promise<string> {
  signedIn.store = w.db;
  signedIn.user = w.fresh(user);
  const { default: Page } = (await PAGES[page]()) as { default: (p: object) => Promise<unknown> };
  return renderToStaticMarkup((await Page({ params: Promise.resolve({ number: name, code: name }), searchParams: Promise.resolve(search) })) as Parameters<typeof renderToStaticMarkup>[0]);
}
const words = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/[\u2068\u2069]/g, "").replace(/\s+/g, " ").trim();
const read = async (...a: Parameters<typeof html>) => words(await html(...a));
const paper = (w: World) => ({ signedOn: cairoDay(), scan: storePdf(w, `signed request ${Math.random()}`) });
const wants = (over: object) => ({ kind: "change" as const, title: "", code: "", why: "The telephone number of the safety desk changed.", who: [], soon: "normal" as const, none: false, shown: [], ...over });

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(`${TODAY}T10:00:00.000+02:00`)); });
afterEach(() => { vi.useRealTimers(); });

describe("DC-44 the page of a request", () => {
  it("DC-44 DC-45 whoever asked is thanked, in Arabic all through; whoever decides it reads the request, also when it is their own", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const mine = ask(w.db, w.rep, wants({ code: document.code }));
    const thanked = await read(w, w.rep, "request", mine.number, { sent: "1" });
    for (const said of ["شكرًا.", "طلبك عند الجودة.", "طباعة نموذج QAS001-F01", `الوثيقة ${document.code}`]) expect(thanked, said).toContain(said);
    expect(thanked).not.toMatch(/, |Print form/);

    const own = ask(w.db, w.approver, wants({ code: document.code }));
    const decides = await read(w, w.approver, "request", own.number, { sent: "1" });
    expect(decides).toContain("Waiting for the decision.");
    expect(decides).toContain("Your decision");
    expect(decides).not.toMatch(/Thank you|reads your reason|reads these words/);
    const theirs = await read(w, w.approver, "request", mine.number);
    expect(theirs).toContain(`${w.rep.name} reads your reason`);
  });

  it("DC-44 a new one is read with its subject, and its paper has the head of every other form", async () => {
    const w = await makeWorld();
    const r = ask(w.db, w.dm, wants({ kind: "new", title: "Receiving stock at night", who: ["*"] }));
    expect(await read(w, w.dm, "request", r.number, { sent: "1" })).toContain("Receiving stock at night");
    const form = await html(w, w.approver, "paper", r.number);
    expect(form).toContain('<dl class="block">');
    for (const said of ["QAS001-F01", r.number, "Requested by", "QA manager"]) expect(words(form), said).toContain(said);
  });

  it("DC-46 DC-47 Document Control finds one button to print it, and reads which issue it is added to", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const make = () => ask(w.db, w.rep, wants({ code: document.code }));
    const [first, second] = [make(), make()];
    for (const r of [first, second]) decideRequest(w.db, w.approver, r.id, { yes: true, reason: "", paper: paper(w) });
    expect(await read(w, w.controller, "request", first.number)).toContain(`Open the next issue of ${document.code}`);
    const s = startWith(w.db, w.controller, first);
    startRequest(w.db, w.controller, first.id, { title: s.title, department: s.department, owner: s.owner, retention: s.retention, authorId: w.author.id, forms: [], line: s.line, paper: null });
    expect(await read(w, w.controller, "request", first.number)).toContain(`${document.code} issue 02 was opened for ${w.author.name} to write`);
    const waiting = await read(w, w.controller, "request", second.number);
    expect(waiting).toContain(`Add it to issue 02 of ${document.code}`);
    expect(waiting).not.toContain(`Open the next issue of ${document.code}`);
    expect(waiting.split("Print form QAS001-F01")).toHaveLength(2);
  });

  it("DC-49 one that ends a document says so in one line", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const r = ask(w.db, w.approver, wants({ kind: "cancel", code: document.code, why: "The company SOP replaces it." }));
    decideRequest(w.db, w.approver, r.id, { yes: true, reason: "", paper: paper(w) });
    const done = await read(w, w.approver, "request", r.number);
    expect(done).toMatch(new RegExp(`${document.code} was cancelled ?, ${w.approver.name}`));
    expect(done).not.toContain("Agreed");
  });
});

describe("DC-45 AC-07 who reads a request", () => {
  it("DC-45 AC-07 its page, its form and the scan of it open for whoever reads the request, and for nobody else", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const r = ask(w.db, w.rep, wants({ code: document.code }));
    decideRequest(w.db, w.approver, r.id, { yes: true, reason: "", paper: paper(w) });
    for (const page of ["request", "paper"] as const) {
      expect(await read(w, w.rep, page, r.number)).toContain(document.code);
      await expect(html(w, w.rep2, page, r.number), page).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
    }
    const { GET } = await import("../app/files/request/[number]/route.ts");
    const scan = async (user: User) => {
      Object.assign(signedIn, { user: w.fresh(user), dir: w.dataDir });
      return (await GET(new Request("http://localhost/"), { params: Promise.resolve({ number: r.number }) })).status;
    };
    expect([await scan(w.rep), await scan(w.approver), await scan(w.rep2)]).toEqual([200, 200, 404]);
  });
});

describe("DC-48 the review on the page of the document", () => {
  it("DC-48 the owner of the work has the question, and reads their own answer after it", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    w.db.prepare("UPDATE documents SET process_owner = ? WHERE id = ?").run(w.dm.job_title, document.id);
    const issue = effectiveIssue(w.db, document.id)!;
    w.db.prepare("UPDATE issues SET next_review_date = ? WHERE id = ?").run(addDays(TODAY, 50), issue.id);
    expect(await html(w, w.dm, "document", document.code)).toContain('id="review"');
    answerPeriodic(w.db, w.fresh(w.dm), issue.id, true, "Read against the last six orders.");
    const after = await html(w, w.dm, "document", document.code);
    expect(after).toMatch(/<p class="note" id="review">[^<]*(You said on|أجبت يوم)/);
    // Nobody else reads it as theirs.
    expect(await html(w, w.rep, "document", document.code)).not.toContain('id="review"');
  });
});

describe("CC-12 the page of a change that is not sorted yet", () => {
  it("CC-12 CC-13 whoever classifies it can also say that it is no change, or only a document", async () => {
    const w = await makeWorld();
    const id = proposeChange(w.db, w.rep, {
      title: "Order samples once a month", details: "One order a month for each district.", touches: "", department: "PU", site: "", ownerId: w.controller.id, ownRef: "", issueId: null, number: "",
      type: "process", todayIs: "An order every week.", reason: "Most orders are for one box.", external: false, wantedOn: "",
    } as Parameters<typeof proposeChange>[2], TODAY);
    const page = await html(w, w.approver, "change", getRecord(w.db, id)!.number);
    const turn = page.slice(page.indexOf('<section class="first turn"'), page.indexOf('class="rec-parts"'));
    for (const said of ["Classify It, and Choose Who Assesses It", "It is a change: classify it, and ask these people", "It is not a change, or only a document changes"]) expect(words(turn), said).toContain(said);
    const below = page.slice(page.indexOf('class="rec-parts"'));
    expect(below).toContain('id="part-request"');
    for (const said of ["What is done today", "Screen It: Is It a Change?", "Which document?"]) expect(words(below), said).toContain(said);
    // Its form stands on the page once.
    expect(below).not.toContain('id="part-impact"');
    expect(page.split("It is a change: classify it, and ask these people</button>")).toHaveLength(2);
  });
});
