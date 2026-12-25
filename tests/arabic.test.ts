import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";

/**
 * GEN-16: the pages an employee works on, read in Arabic as they are sent. What a person wrote, a name, a code and the
 * statement they sign stay as they were written, each marked for what it is; every other word is Arabic.
 */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as unknown as User, lang: undefined as string | undefined, kept: [] as unknown[][] }));
vi.mock("../src/server/context.ts", async (original) => ({
  ...(await original<typeof import("../src/server/context.ts")>()),
  db: () => signedIn.store,
  requireUser: async () => signedIn.user,
  currentUser: async () => signedIn.user,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "aegis_lang" && signedIn.lang ? { value: signedIn.lang } : undefined), set: (...a: unknown[]) => void signedIn.kept.push(a) }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("../src/ui/refresh.tsx", () => ({ RefreshButton: () => null }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => undefined }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));

const { hasArabic } = await import("../src/lib/users.ts");
const { issueCopy, recordCopyPrint } = await import("../src/lib/copy-work.ts");
const { attachDraftFile, createDocument, sendForReview } = await import("../src/lib/documents.ts");
const { openDeviation } = await import("../src/lib/deviation-work.ts");
const { ask, decideRequest } = await import("../src/lib/sop-requests.ts");
const { cairoDay, cairoMinute } = await import("../src/lib/time.ts");
const { sendReport } = await import("../src/lib/report.ts");
const { sortReport } = await import("../src/lib/report-sort.ts");
const { todoFor } = await import("../src/lib/todo.ts");
const { addToMatrix, confirmRead, trainingOf } = await import("../src/lib/training.ts");
const { effectiveDocument, givePassword, makeWorld, PASSWORD, storePdf, stripProtection, TODAY, written: writtenBefore } = await import("./helpers.ts");
type World = Awaited<ReturnType<typeof makeWorld>>;

/** What became of the four reports each of them sent, in this order; whoever sent none opens those of the representative. */
const SENT = ["Unread", "Answered", "Looked into", "Finished"] as const;
const reportOf = (w: World, u: User, which: (typeof SENT)[number]) => {
  const all = (id: number) => w.db.prepare("SELECT number FROM reports WHERE by_id = ? ORDER BY id").all(id) as { number: string }[];
  const own = all(u.id);
  return { number: (own.length ? own : all(w.rep.id))[SENT.indexOf(which)].number };
};

/** The three requests of each of them: one that waits, one that was agreed and one that was not needed; whoever asked for none opens those of the representative. */
const requestOf = (w: World, u: User, n: 0 | 1 | 2) => {
  const all = (id: number) => w.db.prepare("SELECT number FROM sop_requests WHERE asked_by = ? ORDER BY id").all(id) as { number: string }[];
  const own = all(u.id);
  return (own.length ? own : all(w.rep.id))[n].number;
};

type Page = { default: (props: never) => Promise<unknown> };
/** The pages an employee works on, each opened as its links open it. */
const PAGES: Record<string, [() => Promise<Page>, (w: World, u: User) => { params?: Record<string, string>; searchParams?: Record<string, string> }]> = {
  Home: [() => import("../app/(app)/page.tsx") as Promise<Page>, () => ({})],
  "To Do": [() => import("../app/(app)/navigator/to-do/page.tsx") as Promise<Page>, () => ({})],
  Report: [() => import("../app/(app)/report/page.tsx") as Promise<Page>, () => ({})],
  "A report just sent": [() => import("../app/(app)/report/[number]/page.tsx") as Promise<Page>, (w, u) => ({ params: reportOf(w, u, "Unread"), searchParams: { sent: "1" } })],
  "A report nobody read yet": [() => import("../app/(app)/report/[number]/page.tsx") as Promise<Page>, (w, u) => ({ params: reportOf(w, u, "Unread") })],
  "A report that was answered": [() => import("../app/(app)/report/[number]/page.tsx") as Promise<Page>, (w, u) => ({ params: reportOf(w, u, "Answered") })],
  "A report somebody looks into": [() => import("../app/(app)/report/[number]/page.tsx") as Promise<Page>, (w, u) => ({ params: reportOf(w, u, "Looked into") })],
  "A report that is finished": [() => import("../app/(app)/report/[number]/page.tsx") as Promise<Page>, (w, u) => ({ params: reportOf(w, u, "Finished") })],
  "Add to a report": [() => import("../app/(app)/report/[number]/add/page.tsx") as Promise<Page>, (w, u) => ({ params: reportOf(w, u, "Unread") })],
  "Not mine": [() => import("../app/(app)/not-mine/page.tsx") as Promise<Page>, (w, u) => ({ searchParams: { item: todoFor(w.db, u, TODAY).find((i) => i.group === "incoming")?.key ?? "none" } })],
  Training: [() => import("../app/(app)/training/page.tsx") as Promise<Page>, () => ({})],
  Certificates: [() => import("../app/(app)/training/certificates/page.tsx") as Promise<Page>, () => ({})],
  Documents: [() => import("../app/(app)/documents/page.tsx") as Promise<Page>, () => ({})],
  "A document": [() => import("../app/(app)/documents/[code]/page.tsx") as Promise<Page>, () => ({ params: { code: "QAS001" } })],
  "Ask for an SOP": [() => import("../app/(app)/documents/ask/page.tsx") as Promise<Page>, () => ({})],
  "Ask for a change": [() => import("../app/(app)/documents/ask/page.tsx") as Promise<Page>, () => ({ searchParams: { code: "QAS001" } })],
  "Ask for the end of a document": [() => import("../app/(app)/documents/ask/page.tsx") as Promise<Page>, () => ({ searchParams: { code: "QAS001", end: "1" } })],
  "What was asked for": [() => import("../app/(app)/documents/requests/page.tsx") as Promise<Page>, () => ({ searchParams: { all: "1" } })],
  "A request just sent": [() => import("../app/(app)/documents/requests/[number]/page.tsx") as Promise<Page>, (w, u) => ({ params: { number: requestOf(w, u, 0) }, searchParams: { sent: "1" } })],
  "A request that was agreed": [() => import("../app/(app)/documents/requests/[number]/page.tsx") as Promise<Page>, (w, u) => ({ params: { number: requestOf(w, u, 1) } })],
  "A request that was refused": [() => import("../app/(app)/documents/requests/[number]/page.tsx") as Promise<Page>, (w, u) => ({ params: { number: requestOf(w, u, 2) } })],
  Copies: [() => import("../app/(app)/documents/copies/page.tsx") as Promise<Page>, () => ({})],
  Account: [() => import("../app/(app)/account/page.tsx") as Promise<Page>, () => ({})],
  "How to": [() => import("../app/(app)/how-to/page.tsx") as Promise<Page>, () => ({})],
  "The guide of an employee": [() => import("../app/(app)/guide/[id]/page.tsx") as Promise<Page>, () => ({ params: { id: "employee" } })],
};

async function open(w: World, u: User, page: string, lang?: "en" | "ar"): Promise<string> {
  const [load, ask] = PAGES[page];
  Object.assign(signedIn, { store: w.db, user: w.fresh(u), lang });
  const { params = {}, searchParams = {} } = ask(w, w.fresh(u));
  const { default: Screen } = await load();
  return renderToStaticMarkup((await Screen({ params: Promise.resolve(params), searchParams: Promise.resolve(searchParams) } as never)) as Parameters<typeof renderToStaticMarkup>[0]);
}

/** What a page says that is not marked as English, as somebody's own words, or as one choice of a list. What is marked as Arabic is read wherever it stands. */
function said(html: string): string {
  const alone = /^(br|hr|img|input|meta|link|path|circle|rect|line|use|col|wbr)$/;
  const stack: boolean[] = [];
  let out = "";
  let at = 0;
  for (const m of html.matchAll(/<(\/?)([a-z0-9]+)\b([^>]*?)(\/?)>/gi)) {
    if (!stack.at(-1)) out += `${html.slice(at, m.index)} `;
    at = m.index + m[0].length;
    if (m[1]) stack.pop();
    else if (!m[4] && !alone.test(m[2])) stack.push(/^(bdi|option|style|script)$/.test(m[2]) || /\slang="en"/.test(m[3]) || (!/\slang="ar"/.test(m[3]) && !!stack.at(-1)));
  }
  // A code (QAS001, QAS001-F02) is no word: it is read as it is printed.
  return (stack.at(-1) ? out : out + html.slice(at)).replace(/\b[A-Z]{3}\d{3}[A-Z\d-]*/g, " ").replace(/\u2068[^\u2069]*\u2069/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
}
/** The English words left in what an Arabic page says: the names of AEGIS, of its kinds of paper and of codes are not words. */
const english = (html: string) => [...new Set((said(html).match(/[A-Za-z][A-Za-z'-]*[A-Za-z]/g) ?? []).filter((x) => !/^(AEGIS|Phoenix|SOP|SOPs|CAPA|PDF|Word)$/.test(x)))];
const ARABIC = /[\u0600-\u06ff]/;

/** Work of every kind an employee has: a document to read, a draft to review, a copy to sign for, a record of their own, a reminder. */
async function busy() {
  const w = await makeWorld();
  const { document, issue } = effectiveDocument(w);
  for (const title of ["Medical Representative", "Pharmacovigilance Officer"]) addToMatrix(w.db, w.approver, title, document.id, "Needed for the job.", TODAY);
  await givePassword(w, w.rep);
  const copy = issueCopy(w.db, w.controller, issue.id, { department: "QA", place: "Van 4", holderId: w.rep.id });
  recordCopyPrint(w.db, w.controller, copy.id, "");
  const draft = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Control of samples", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
  attachDraftFile(w.db, w.author, draft.issue.id, storePdf(w, "draft"));
  sendForReview(w.db, w.controller, draft.issue.id, [w.reviewer.id], TODAY);
  openDeviation(w.db, w.rep, {
    planned: false, title: "The fridge was left open", details: "It stood open for an hour.", department: "SA", ownerId: w.controller.id, number: "", ownRef: "", issueId: null, origin: "internal", type: "procedure", foundAt: cairoMinute(`${TODAY}T08:00:00.000Z`),
    happenedOn: "", finder: "Ahmed Samir, Medical Representative", against: "QAS015, Storage", immediate: "The door was closed.", registered: "no", maker: "", extRef: "", lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "", batches: [],
  }, `${TODAY}T09:00:00.000Z`);
  // A reminder written before release 1.77.0: none is written any more, and it stays until its owner removes it.
  writtenBefore.reminder(w.db, w.rep, "Ask about QAS001", "", TODAY);
  // Four reports of each of them: one of harm nobody read yet, one answered, one somebody looks into, and one whose record is closed.
  for (const u of [w.rep, w.reviewer, w.dm]) {
    const [, answered, looked, ended] = SENT.map((name, n) => {
      const sent = sendReport(w.db, u, {
        draft: `draft-of-${u.hr_id}-${n}`, words: "الشريط وصل مفتوحًا.", harm: n ? "no" : "yes", sure: false, again: true, who: n ? "" : "سيدة في الأربعين", phone: n ? "" : "0100 555 0199", product: "Satocal", batch: n === 1 ? "" : "2611A", noProduct: false, happenedOn: "", place: "الجيزة", photo: null,
      }, `${TODAY}T0${n + 6}:00:00.000Z`);
      if (sent.kind !== "sent") throw new Error(`${name}: ${sent.kind}`);
      return sent.number;
    });
    const sort = (number: string, way: string, words: string) => sortReport(w.db, w.controller, number, {
      way, level: "major", words, joined: "", seen: 0, title: "Open foil of a blister", ownerId: w.controller.id, product: "Satocal", batch: "2611A", fromKind: "pharmacy", sample: "coming", safety: "none", against: "", department: "", registered: "", type: "", hold: "", holdNote: "", lasted: "", highest: "", lowest: "", condition: "", stage: "", placed: "", quantity: "", unit: "",
    }, `${TODAY}T10:00:00.000Z`).record;
    sort(answered, "answer", "الموزع يستلمها كل شهر.");
    sort(looked, "complaint", "An open foil can let damp in.");
    const closed = sort(ended, "complaint", "An open foil can let damp in.")!;
    stripProtection(w.db);
    w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'It was one pack.' WHERE id = ?").run(`${TODAY}T11:00:00.000Z`, TODAY, w.approver.id, closed.id);
  }
  // Three requests of each of them for a change to an SOP (DC-44).
  for (const u of [w.rep, w.reviewer, w.dm]) {
    const [, agreed, refused] = ["Step 4 names an old form.", "الخطوة الثالثة لم تعد تُنفَّذ.", "The fridge has a new number."].map((why) =>
      ask(w.db, w.fresh(u), { kind: "change", title: "", code: document.code, why, who: [], soon: "normal", none: false, shown: [] }));
    for (const [r, yes] of [[agreed, true], [refused, false]] as const) decideRequest(w.db, w.approver, r.id, { yes, reason: yes ? "" : "رقم الثلاجة موجود في الملحق.", paper: { signedOn: cairoDay(), scan: storePdf(w, `request ${r.number}`) } });
  }
  return w;
}

describe("GEN-16 an employee's own pages are in Arabic", () => {
  it.each(Object.keys(PAGES))("GEN-16 GEN-06 %s is in Arabic for an employee and a reviewer, with no English word left in it", async (page) => {
    const w = await busy();
    for (const u of [w.rep, w.reviewer, w.dm]) {
      const html = await open(w, u, page);
      expect(html, u.name).toMatch(/^<div lang="ar" dir="rtl"/);
      expect(said(html), u.name).toMatch(ARABIC);
      expect(english(html), `${page}, ${u.name}`).toEqual([]);
      // What a screen reader says is Arabic too: the name of a button or a box is a word of the page.
      const spoken = [...html.matchAll(/ (?:aria-label|placeholder|title|alt)="([^"]*[A-Za-z]{2}[^"]*)"/g)].map((m) => m[1]);
      expect(spoken.filter((s) => !ARABIC.test(s)), `${page}, ${u.name}`).toEqual([]);
    }
  });

  it.each(Object.keys(PAGES).filter((p) => p !== "How to"))("GEN-16 %s is all in English for whoever chose it, and for Quality whatever this device kept", async (page) => {
    const w = await busy();
    for (const [u, lang] of [[w.rep, "en"], [w.controller, "ar"], [w.approver, undefined], [w.admin, "ar"]] as const) {
      const html = await open(w, u, page, lang);
      // What a person wrote in Arabic stands in Arabic, in its own <bdi>: the page round it is English.
      expect(html.replaceAll('<bdi lang="ar"', "<bdi"), u.name).not.toMatch(/lang="ar"|dir="rtl"/);
      expect(ARABIC.test(said(html)), `${page}, ${u.name}: ${/[\u0600-\u06ff ]+/.exec(said(html))?.[0]}`).toBe(false);
    }
  });

  it("GEN-16 SL-07 AC-17 TR-09 what a line manager is told of the team is in Arabic, each name as it is written", async () => {
    const w = await makeWorld();
    const { applyFeed } = await import("../src/lib/staff-link.ts");
    const { prepareOverdueNotices } = await import("../src/lib/late-training.ts");
    const { notice } = await import("../src/lib/notices.ts");
    const { listUsers } = await import("../src/lib/users.ts");
    const feed = (over: Record<string, object> = {}, more: object[] = []) => ({ generatedAt: "2026-12-14T00:30:00.000Z", employees: [...listUsers(w.db).map((u) => ({ hrId: u.hr_id, fullName: u.name, workEmail: u.email, jobTitle: u.job_title, department: u.department, managerHrId: u.manager_hr_id, status: "active", joiningDate: u.joined_on ?? "2025-01-05", leavingDate: null, ...over[u.hr_id] })), ...more] }) as Parameters<typeof applyFeed>[1];
    applyFeed(w.db, feed(), "Phoenix", TODAY);
    const { document } = effectiveDocument(w);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Needed for the job.", TODAY);
    applyFeed(w.db, feed({ "T-08": { jobTitle: "Senior Medical Representative", department: "Sales" }, "T-09": { leavingDate: "2026-12-31" } }, [{ hrId: "T-20", fullName: "Nour Hassan", workEmail: null, jobTitle: "Medical Representative", department: "Sales", managerHrId: "T-07", status: "active", joiningDate: TODAY, leavingDate: null }]), "Phoenix", TODAY);
    prepareOverdueNotices(w.db, "2027-01-20");
    notice(w.db, w.dm.id, "A password was set from Phoenix: Ahmed Samir", "Ahmed Samir chose their AEGIS password from Phoenix on 14 Dec 2026, 10:00. If that looks wrong to you, tell Quality at once.");
    const read = async (page: string) => {
      const html = await open(w, w.dm, page);
      expect(english(html), page).toEqual([]);
      return html.replace(/<[^>]+>|[\u2068\u2069]/g, "");
    };
    const plain = await read("To Do");
    // What AEGIS calls its own news is in Arabic on Home too, never only its words.
    for (const title of ["كلمة مرور جديدة من Phoenix: Ahmed Samir", "تدريب متأخر في فريقك", "تغييرات في فريقك"]) expect(await read("Home"), title).toContain(title);
    for (const line of ["انضمام Nour Hassan إلى فريقك", "انتقال Ahmed Samir. الوظيفة: من Medical Representative إلى Senior Medical Representative.", "آخر يوم عمل: Rania Fathy، 31 Dec 2026.", "كلمة مرور جديدة من Phoenix: Ahmed Samir", "تدريب متأخر في فريقك", "تغييرات في فريقك"]) expect(plain).toContain(line);
  });

  it("GEN-16 what a person wrote and what a document is called are shown as they were written", async () => {
    const w = await busy();
    const home = await open(w, w.rep, "Home");
    for (const own of ["The fridge was left open", "Ask about QAS001"]) expect(home).toContain(`<bdi>${own}</bdi>`);
    expect(home).toContain("Preparation and control of SOPs</bdi>");
  });

  it("NV-10 NV-05 a message for everyone and a reminder written before release 1.77.0 are still shown, and no page offers to write another", async () => {
    const w = await busy();
    writtenBefore.broadcast(w.db, w.controller, "The audit is on Sunday.", "2026-01-01", "2999-12-31");
    for (const u of [w.rep, w.controller, w.approver]) expect(await open(w, u, "Home", "en"), u.name).toContain("The audit is on Sunday.");
    for (const page of ["Home", "To Do"]) {
      const html = await open(w, w.rep, page, "en");
      expect(html, page).toContain("Ask about QAS001");
      expect(html, page).not.toMatch(/navigator\/to-do\/reminder|navigator\/tools\/broadcasts|New reminder/);
    }
  });

  it("GEN-16 GEN-14 who has a piece of work and the day it is due are read as two things, never one run of words", async () => {
    const w = await busy();
    const [t] = trainingOf(w.db, w.rep.id);
    const { notMine } = await import("../src/lib/not-mine.ts");
    notMine(w.db, w.fresh(w.rep), { item: `training:${t.id}`, reason: "I left that job." }, TODAY);
    expect((await open(w, w.rep, "Home")).replace(/<[^>]+>/g, "")).toMatch(/عند غيرك.*عند \S*Mona Adel\S* قراءة الوثيقة ثم التوقيع عليها · قبل /);
  });

  it("GEN-16 what stands at the start of a line stands at its start in both languages", () => {
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    // The certificate is one sheet of paper, always in English: its marks keep their places.
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, name]) => !/cert-/.test(name));
    const oneSided = rules.filter(([, name, body]) => {
      if (/(padding|margin|border)-(left|right)\b|(^|\n)\s*(left|right):/.test(body)) return !/ident|\.sheet/.test(name);
      return [...body.matchAll(/(?:padding|margin): (\S+) (\S+) (\S+) (\S+);/g)].some(([, , right, , left]) => right !== left);
    });
    expect(oneSided.map(([, name]) => name.trim())).toEqual([]);
  });

  it("GEN-16 the statement a person signs stays in the words the record keeps", async () => {
    const w = await busy();
    const [t] = trainingOf(w.db, w.rep.id);
    await confirmRead(w.db, w.fresh(w.rep), t.id, PASSWORD);
    const html = await open(w, w.rep, "Training");
    expect(html).toContain('<div class="small muted" lang="en"><bdi>I have read and understood QAS001 issue 01.');
    expect(english(html)).toEqual([]);
  });
});

describe("GEN-16 a review in Arabic, from the first reading to the signature (DC-40, DC-42)", () => {
  const text = {
    purpose: "To keep the samples cold.", scope: "Every sample fridge.", definitions: [], abbreviations: [], references: [], appendices: [], responsibilities: [{ role: "QA Specialist", duties: "- Reads the fridge" }],
    procedure: [{ heading: "Reading", text: "7.1.1. Read the fridge at 9:00.\n7.1.2. Write the reading in the log.\n7.1.3. Close the door.\n| Time | Reading |\n| 9:00 | 4 C |" }],
  };
  /** An SOP and its form with two reviewers. */
  async function review() {
    const w = await makeWorld();
    const { grantRole } = await import("../src/lib/users.ts");
    grantRole(w.db, w.admin, w.dm.id, "reviewer", "Reviews for the test suite.");
    await givePassword(w, w.dm);
    const { createWithForms, recordPackReview, requestSigned, sendBack, sendPack } = await import("../src/lib/pack.ts");
    const { answerNote, pagesOf, readLines, writeNote } = await import("../src/lib/review-notes.ts");
    const { latestRound, openIssue } = await import("../src/lib/documents.ts");
    const { reviewedTogether, whatIsReadTogether } = await import("../src/lib/review-round.ts");
    const { makeSopPdf, saveSopText } = await import("../src/lib/sop-text.ts");
    const { cairoDay } = await import("../src/lib/time.ts");
    const { pdfBytes } = await import("./helpers.ts");
    const made = createWithForms(w.db, w.controller, { type: "SOP", department: "QA", title: "Cold storage of samples", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY) }, ["Fridge log"]);
    const id = made.issue.id, form = openIssue(w.db, made.forms[0].id)!, ids = [w.reviewer.id, w.dm.id];
    const papers = async (by: User) => {
      for (const i of [id, form.id]) await makeSopPdf(w.db, by, i, w.dataDir, () => "paper", async () => pdfBytes(`paper ${Math.random()}`), ids);
    };
    saveSopText(w.db, w.author, id, text as Parameters<typeof saveSopText>[3]);
    saveSopText(w.db, w.author, form.id, { ...text, purpose: "", scope: "", responsibilities: [], procedure: [], appendices: [{ title: "Reading", text: "Date\nReading" }] } as Parameters<typeof saveSopText>[3]);
    await papers(w.controller);
    sendPack(w.db, w.controller, id, ids, cairoDay());
    const code = made.document.code;
    return {
      w, code, form: made.forms[0].code,
      note(words: string, comment: string) {
        const item = reviewedTogether(w.db, id)[0], page = pagesOf(w.db, item)!, line = readLines(page.text).lines.find((l) => l.text.includes(words))!;
        return writeNote(w.db, w.reviewer, id, { text: page.sha256, from: line.from + 1, to: line.from + 1, comment });
      },
      says: (by: User, outcome: "comments" | "no_comments") => recordPackReview(w.db, by, latestRound(w.db, id).find((r) => r.reviewer_id === by.id)!.id, outcome, "", whatIsReadTogether(w.db, id)),
      write: (procedure: string) => saveSopText(w.db, w.author, id, { ...text, procedure: [{ heading: "Reading", text: procedure }] } as Parameters<typeof saveSopText>[3]),
      answer: (n: number, kind: "changed" | "no_change", words: string) => answerNote(w.db, w.author, n, kind, words),
      async back() {
        await papers(w.author);
        sendBack(w.db, w.author, id, "", cairoDay());
      },
      async read(screen: "document" | "review", at = code) {
        Object.assign(signedIn, { store: w.db, user: w.fresh(w.reviewer), lang: undefined });
        const { default: Screen } = (await (screen === "review" ? import("../app/(app)/documents/[code]/review/page.tsx") : import("../app/(app)/documents/[code]/page.tsx"))) as unknown as Page;
        const html = renderToStaticMarkup((await Screen({ params: Promise.resolve({ code: at }), searchParams: Promise.resolve({}) } as never)) as Parameters<typeof renderToStaticMarkup>[0]);
        // A name and a comment are read in the words they were written in.
        const own = [...listed(w), "It is read at 8:00.", "Name the log.", "It is named in section 5."].reduce((s, x) => s.replaceAll(`>${x}<`, "><"), html);
        expect(english(own), `${screen} ${at}`).toEqual([]);
        const spoken = [...own.matchAll(/ (?:aria-label|placeholder)="([^"]*[A-Za-z]{2}[^"]*)"/g)].map((m) => m[1]);
        expect(spoken.filter((s) => !ARABIC.test(s)), `${screen} ${at}`).toEqual([]);
        return html.replace(/<[^>]+>/g, " ").replace(/[\u2068\u2069]/g, "").replace(/\s+/g, " ");
      },
    };
  }
  const listed = (w: World) => (w.db.prepare("SELECT name FROM users").all() as { name: string }[]).map((u) => u.name);

  it("GEN-16 DC-40 DC-42 no English word is left in the first reading, in the second, or in where the document stands between them and after", async () => {
    const r = await review();
    expect(await r.read("review")).toContain("اضغط على أي سطر لكتابة ملاحظة عليه");
    const a = r.note("9:00.", "It is read at 8:00."), b = r.note("log", "Name the log.");
    r.says(r.w.reviewer, "comments");
    expect(await r.read("document")).toContain(`في انتظار رد ${r.w.dm.name}`);
    expect(await r.read("document", r.form)).toContain(`تمر بخطواتها مع ${r.code}`);
    r.says(r.w.dm, "no_comments");
    r.write("7.1.1. Read the fridge at 8:00.\n7.1.2. Write the reading in the log.\n7.1.4. Lock the door.\n| Time | Reading | |\n| 9:00 | 4 C | |");
    r.answer(a.id, "changed", "");
    r.answer(b.id, "no_change", "It is named in section 5.");
    await r.back();
    const second = await r.read("review");
    for (const said of ["ملاحظاتك (2)، وما تم فيها", "تم التعديل", "بلا تعديل", "السطر قبل وبعد:", "السطر كما كان:", "تغيّر", "في الجدول الآن 3 أعمدة. كان العدد 2."]) expect(second).toContain(said);
    r.says(r.w.reviewer, "no_comments");
    r.says(r.w.dm, "no_comments");
    expect(await r.read("document")).toContain("انتهت مراجعتها، والخطوة التالية هي التوقيع");
  });

  it("GEN-16 DC-42 what changed beside the lines is said in Arabic too, with the words of the document as they are", async () => {
    const { arabicOf } = await import("../src/lib/arabic.ts");
    const said = (en: string) => arabicOf(en)?.replace(/[\u2068\u2069]/g, "");
    expect(said("Its title was “Cold rooms”. It is “Cold storage” now.")).toBe("كان عنوانها «Cold rooms»، وأصبح «Cold storage».");
    expect(said("Its line in the change history was “First issue.”. It is “First issue of it.” now.")).toBe("كان سطرها في سجل التغييرات «First issue.»، وأصبح «First issue of it.».");
    // Every fixed sentence of that list, read from where it is written.
    const written = readFileSync(new URL("../src/lib/compare.ts", import.meta.url), "utf8");
    const fixed = [...written.matchAll(/also: \["([^"]+)"\]|also\.push\("([^"]+)"\)|why: a && b \? null : "([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    expect(fixed).toHaveLength(3);
    expect(fixed.map(said).filter((ar) => !ar || !ARABIC.test(ar))).toEqual([]);
  });
});

describe("GEN-16 the button that turns the language", () => {
  it("GEN-16 the bar offers it to an employee only, says it in the other language, and names the places in the person's own", async () => {
    const w = await makeWorld();
    const { default: Layout } = await import("../app/(app)/layout.tsx");
    const bar = async (u: User, lang?: string) => {
      Object.assign(signedIn, { store: w.db, user: w.fresh(u), lang });
      return renderToStaticMarkup((await Layout({ children: null })) as Parameters<typeof renderToStaticMarkup>[0]);
    };
    const arabic = await bar(w.rep);
    expect(arabic).toContain('<header class="bar" lang="ar" dir="rtl">');
    for (const word of ["الرئيسية", "الوثائق", "إبلاغ", "خروج"]) expect(arabic).toContain(word);
    expect(arabic).toMatch(/<input type="hidden" name="lang" value="en"\/><button class="link" type="submit" lang="en">English<\/button>/);
    // The page inside keeps its own language: only a page that says it is Arabic is.
    expect(arabic).toContain('<main class="main" lang="en" dir="ltr">');
    const turned = await bar(w.rep, "en");
    expect(turned).toContain('<header class="bar" lang="en" dir="ltr">');
    expect(turned).toMatch(/name="lang" value="ar"\/><button class="link" type="submit" lang="ar">العربية<\/button>/);
    // A step with no Arabic is left out: who has it is enough, and no line is half in each language.
    const { arabicOf } = await import("../src/lib/arabic.ts");
    expect(arabicOf("With Nadia Samir: log it, and name its owner")).toBe("عند \u2068Nadia Samir\u2069");
    expect(arabicOf("With Nadia Samir: tell Pharmacovigilance")).toBe("عند \u2068Nadia Samir\u2069: إبلاغ اليقظة الدوائية");
    // What a line manager is told of a team that is late: one line for each person.
    const late = "Salma Nabil: Induction, including pharmacovigilance awareness, due 2026-12-20\nTarek Zaki: QAS001 issue 01: Control of SOPs, due 2026-12-21";
    expect(arabicOf(late)).toBe("\u2068Salma Nabil\u2069: التدريب التعريفي، ومعه التوعية باليقظة الدوائية، كان موعده 20 ديسمبر 2026\n\u2068Tarek Zaki\u2069: \u2068QAS001 issue 01: Control of SOPs\u2069، كان موعده 21 ديسمبر 2026");
    for (const u of [w.controller, w.approver, w.admin, w.inspector]) {
      expect(hasArabic(u), u.name).toBe(false);
      expect(await bar(u, "ar"), u.name).not.toMatch(/name="lang"|[\u0600-\u06ff]/);
    }
  });

  it("RP-04 RP-07 a report that is kept with one nobody sorted yet sends Quality to that one, and never says that it came back", async () => {
    const w = await busy();
    const [first, second] = [reportOf(w, w.rep, "Unread").number, reportOf(w, w.dm, "Unread").number];
    const page = async (u: User) => {
      Object.assign(signedIn, { store: w.db, user: w.fresh(u), lang: undefined });
      const { default: Screen } = (await import("../app/(app)/report/[number]/page.tsx")) as Page;
      return renderToStaticMarkup((await Screen({ params: Promise.resolve({ number: second }), searchParams: Promise.resolve({}) } as never)) as Parameters<typeof renderToStaticMarkup>[0]);
    };
    expect(await page(w.controller)).toContain(`href="/report/${second}/sort"`);
    sortReport(w.db, w.controller, second, { way: "joined", joined: first, words: "", seen: 0 } as Parameters<typeof sortReport>[3], `${TODAY}T10:00:00.000Z`);
    const html = await page(w.controller);
    expect(html).toContain(`<h2>It is kept with ${first}</h2>`);
    expect(html).toContain(`href="/report/${first}/sort">Sort ${first}</a>`);
    expect(html).not.toMatch(new RegExp(`waits for you again|/report/${second}/sort`));
    // Whoever reported it reads the same as before: Quality is reading it.
    expect(await page(w.dm)).not.toContain("/sort");
  });

  it("GEN-16 the choice is kept on the device for a year, and nothing but the two languages is ever kept", async () => {
    const w = await makeWorld();
    const { languageAction } = await import("../src/server/lang-actions.ts");
    Object.assign(signedIn, { store: w.db, user: w.rep, kept: [] });
    for (const lang of ["en", "ar", "<script>"]) {
      const form = new FormData();
      form.set("lang", lang);
      await languageAction(form);
    }
    expect(signedIn.kept.map(([name, value, how]) => [name, value, (how as { maxAge: number }).maxAge])).toEqual([["aegis_lang", "en", 31_536_000], ["aegis_lang", "ar", 31_536_000], ["aegis_lang", "ar", 31_536_000]]);
    signedIn.kept = [];
    signedIn.user = null as unknown as User;
    await languageAction(new FormData());
    expect(signedIn.kept).toEqual([]);
  });
});
