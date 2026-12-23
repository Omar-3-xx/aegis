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

const { documentInReview, effectiveDocument, makeWorld, storePdf, stripProtection, TODAY } = await import("./helpers.ts");
const { answerPeriodic, ask, decideRequest, getRequest, startRequest, startWith } = await import("../src/lib/sop-requests.ts");
const { effectiveIssue, getIssue, openIssue } = await import("../src/lib/documents.ts");
const { saveSopAction } = await import("../src/lib/action-links.ts");
const { approvePlan, openCapa, savePlan, submitPlan } = await import("../src/lib/capa.ts");
const { requestOfAction } = await import("../src/lib/sop-requests.ts");
const { setParam } = await import("../src/lib/settings.ts");
const { ProblemCounts } = await import("../src/ui/problem-counts.tsx");
const { openDeviation } = await import("../src/lib/deviation-work.ts");
const { proposeChange } = await import("../src/lib/change-control.ts");
const { getRecord } = await import("../src/lib/quality-record.ts");
const { addDays, cairoDay } = await import("../src/lib/time.ts");
type World = Awaited<ReturnType<typeof makeWorld>>;

const PAGES = {
  request: () => import("../app/(app)/documents/requests/[number]/page.tsx"),
  paper: () => import("../app/(app)/documents/requests/[number]/paper/page.tsx"),
  document: () => import("../app/(app)/documents/[code]/page.tsx"),
  capa: () => import("../app/(app)/navigator/capa/[number]/page.tsx"),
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

/** Document Control starts what was agreed, for this author. */
function begin(w: World, id: number, authorId: number, over: object = {}) {
  const s = startWith(w.db, w.controller, getRequest(w.db, id)!);
  return startRequest(w.db, w.controller, id, { title: s.title, department: s.department || "SA", owner: s.owner, retention: s.retention, authorId, forms: [], line: s.line, paper: null, ...over });
}
/** A CAPA whose one action, of the representative, changes this document. Its plan is approved. */
function capaFor(w: World, code: string) {
  const id = openCapa(w.db, w.controller, {
    title: "Samples kept in a warm van", details: "Two vans read above 25 degrees.", touches: "", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, number: "", source: "internal_audit", sourceRef: "Audit report 4 of 2026", foundOn: TODAY, priority: "major",
    priorityReason: "Product quality may be touched.", psmfNote: false, different: true,
  }, TODAY);
  savePlan(w.db, w.dm, id, {
    method: "Five whys", evidence: "The van log", cause: "No rule says where samples stay.", category: "procedure", whyPossible: "", elsewhere: "no", elsewhereWhere: "", pv: false, registration: false, maker: false, measure: "Readings above 25 degrees", effectiveWhen: "None in three months",
    checkerId: w.reviewer.id,
  });
  const a = saveSopAction(w.db, w.dm, "capa", id, null, { kind: "corrective", text: "Say where samples stay in summer", proof: "The approved SOP", changeRef: "", ownerId: w.rep.id, dueOn: addDays(TODAY, 60) }, "", { code, newTitle: "" });
  submitPlan(w.db, w.dm, id, TODAY);
  approvePlan(w.db, w.approver, id, { priority: "major", priorityReason: "Product quality may be touched.", consulted: "", longReason: "" }, TODAY);
  return { id, a, number: getRecord(w.db, id)!.number, request: requestOfAction(w.db, a)! };
}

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

  it("DC-47 while the issue on its way is under review, Document Control reads why nothing is started", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const [first, second] = [0, 1].map(() => ask(w.db, w.rep, wants({ code: document.code })));
    for (const r of [first, second]) decideRequest(w.db, w.approver, r.id, { yes: true, reason: "", paper: paper(w) });
    const { issue } = begin(w, first.id, w.author.id);
    stripProtection(w.db);
    w.db.prepare("UPDATE issues SET status = 'in_review' WHERE id = ?").run(issue.id);
    const held = await read(w, w.controller, "request", second.number);
    expect(held).toContain(`${document.code} issue 02 is under review, and nothing is added to what its reviewers read.`);
    expect(held).not.toContain("Add it to");
    // Whoever asked reads the same in their own words.
    expect(await read(w, w.rep, "request", second.number)).toContain("هناك إصدار آخر قيد المراجعة، ويبدأ هذا بعده.");
  });

  it("DC-45 once decisions are signed in AEGIS, Document Control has no decision to record", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const r = ask(w.db, w.rep, wants({ code: document.code }));
    expect(await read(w, w.controller, "request", r.number)).toContain("Record what was decided on the paper");
    setParam(w.db, w.approver, "P-11", "1", "Quality signs its requests in AEGIS.");
    const after = await read(w, w.controller, "request", r.number);
    expect(after).toContain("With the Quality Approver");
    expect(after).not.toContain("Record what was decided on the paper");
  });

  it("DC-44 its paper names the issue that was opened from it, and for a cancellation the last one that was in use", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const r = ask(w.db, w.rep, wants({ code: document.code }));
    decideRequest(w.db, w.approver, r.id, { yes: true, reason: "", paper: paper(w) });
    const { issue } = begin(w, r.id, w.author.id);
    stripProtection(w.db);
    w.db.prepare("UPDATE issues SET status = 'obsolete' WHERE document_id = ? AND status = 'effective'").run(document.id);
    w.db.prepare("UPDATE issues SET status = 'effective' WHERE id = ?").run(issue.id);
    expect(await read(w, w.approver, "paper", r.number)).toMatch(/Issue No\. 02/);
    const end = ask(w.db, w.approver, wants({ kind: "cancel", code: document.code, why: "The company SOP replaces it." }));
    decideRequest(w.db, w.approver, end.id, { yes: true, reason: "", paper: paper(w) });
    expect(await read(w, w.approver, "paper", end.number)).toMatch(/Issue No\. 02/);
  });

  it("DC-49 before the decision, the approver reads what AEGIS could not read, and is offered only documents in use", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const form = effectiveDocument(w, { type: "Form", parentCode: document.code, title: "Fridge log" }).document;
    const { document: draft, issue } = documentInReview(w, { title: "Samples on the road" });
    const scan = effectiveDocument(w, { title: "Samples of the hospitals" }).document;
    w.db.prepare("INSERT OR REPLACE INTO file_texts (sha256, content, made_at) VALUES (?, ?, '2026-12-14')").run(getIssue(w.db, issue.id)!.file_sha256, `Write it on ${form.code}.`);
    const r = ask(w.db, w.approver, wants({ kind: "cancel", code: document.code, why: "The company SOP replaces it." }));
    const page = await html(w, w.approver, "request", r.number);
    expect(words(page)).toContain(`AEGIS could not read the words of ${scan.code} Samples of the hospitals.`);
    expect(words(page)).toContain(`${draft.code} also names it. It stays only for a document that is in use.`);
    expect(page).not.toContain(`<option value="${draft.code}"`);
    expect(page).toContain(`<select name="form:${form.code}"><option value="" selected="">Choose</option>`);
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

describe("CA-10 CA-11 what a CAPA says of others", () => {
  it("DC-47 AC-07 the number of the CAPA behind an issue is for whoever may open it; anybody else reads that it was a CAPA", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const c = capaFor(w, document.code);
    begin(w, c.request.id, w.author.id, { paper: paper(w), line: "Where samples stay in summer." });
    expect(await read(w, w.controller, "document", document.code)).toContain(`for ${c.number}/C1`);
    const page = await read(w, w.author, "document", document.code);
    expect(page).toMatch(/for a CAPA/);
    expect(page).not.toContain(c.number);
    expect(await read(w, w.author, "request", c.request.number)).not.toContain(c.number);
    expect(await read(w, w.author, "paper", c.request.number)).not.toContain(c.number);
  });

  it("CA-10 whoever wrote the SOP of an action has no button to verify it, and somebody else of Quality has", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { title: "Keeping of samples" });
    const c = capaFor(w, document.code);
    begin(w, c.request.id, w.controller.id, { paper: paper(w) });
    expect(openIssue(w.db, document.id)!.author_id).toBe(w.controller.id);
    w.db.prepare("UPDATE qa_actions SET status = 'reported', report = 'It is in use', reported_on = ? WHERE id = ?").run(TODAY, c.a);
    expect(await read(w, w.approver, "capa", c.number)).toContain("To Verify: C1");
    expect(await read(w, w.controller, "capa", c.number)).not.toContain("To Verify: C1");
  });

  it("CA-11 what has no cause yet stands beside the count, and a record somebody may not open is counted and not named", async () => {
    const w = await makeWorld();
    const at = `${TODAY}T08:00:00.000Z`;
    const id = openDeviation(w.db, w.controller, {
      title: "Warm store", details: "The logger read 29 degrees.", department: "PU", ownRef: "", issueId: null, number: "", planned: false, ownerId: w.controller.id, origin: "internal", type: "procedure", foundAt: `${TODAY}T10:00`, happenedOn: "", finder: "Mona Adel",
      against: "QAS015, Storage", immediate: "The cooler was restarted.", registered: "no", maker: "", extRef: "", lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "", batches: [],
    }, at);
    const number = getRecord(w.db, id)!.number;
    const count = { days: 30, counted: "Deviations of Purchasing whose cause is equipment", lacking: "No cause yet", before: { from: TODAY, to: TODAY, numbers: [], open: [] }, after: { from: TODAY, to: TODAY, numbers: [number], open: [number] } };
    const seen = (user: User) => words(renderToStaticMarkup(ProblemCounts({ store: w.db, user: w.fresh(user), count }) as Parameters<typeof renderToStaticMarkup>[0]));
    expect(seen(w.approver)).toMatch(new RegExp(`No cause yet: 1 more after its last action\\. The count may still rise\\. ${number}`));
    expect(seen(w.rep2)).toContain("1 record you do not read");
    expect(seen(w.rep2)).not.toContain(number);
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
