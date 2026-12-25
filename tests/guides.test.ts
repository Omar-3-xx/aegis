import { globSync, readdirSync, readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";

/**
 * GEN-06: the guide of each role a person holds. It stands on their Home, is read in AEGIS, and is kept as a PDF that was
 * printed from the very words AEGIS shows.
 */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as User | null, lang: undefined as string | undefined }));
vi.mock("../src/server/context.ts", async (original) => ({
  ...(await original<typeof import("../src/server/context.ts")>()),
  db: () => signedIn.store,
  requireUser: async () => signedIn.user,
  currentUser: async () => signedIn.user,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "aegis_lang" && signedIn.lang ? { value: signedIn.lang } : undefined) }), headers: async () => new Headers() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const { OPEN_HOURS, DEPUTY_HOURS } = await import("../src/lib/safety.ts");
const { CONFIRM_WORKING_DAYS } = await import("../src/lib/access-review.ts");
const { fingerprintOf, guideFile, GUIDES, guidesFor, WORDS, YOU } = await import("../src/lib/guides.ts");
const { PARAMETERS } = await import("../src/lib/settings.ts");
const { grantRole, LOCK_AFTER, ROLE_LABELS } = await import("../src/lib/users.ts");
const { addToMatrix, isManagerOfAnyone } = await import("../src/lib/training.ts");
const { effectiveDocument, makeWorld, stripProtection, TODAY } = await import("./helpers.ts");
type World = Awaited<ReturnType<typeof makeWorld>>;

const as = (w: World, user: User | null, lang?: string) => Object.assign(signedIn, { store: w.db, user: user && w.fresh(user), lang });
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
async function home(w: World, user: User, lang?: string) {
  as(w, user, lang);
  const { default: Home } = await import("../app/(app)/page.tsx");
  return renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) }));
}
/** The page of a guide, or the word of the page that is not there. */
async function read(w: World, user: User, id: string, lang?: string): Promise<string> {
  as(w, user, lang);
  const { default: Page } = await import("../app/(app)/guide/[id]/page.tsx");
  try {
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ id }) }));
  } catch (error) {
    if (String((error as { digest?: unknown }).digest).startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return "nothing there";
    throw error;
  }
}
async function file(w: World, user: User | null, id: string, asked = "", lang?: string) {
  as(w, user, lang);
  const { GET } = await import("../app/files/guide/[id]/route.ts");
  return GET(new Request(`http://localhost:3200/files/guide/${id}${asked}`), { params: Promise.resolve({ id }) });
}
const bytes = (name: string) => readFileSync(`src/guides/${name}`);
/** Each guide in each language it is written in. */
const EDITIONS = GUIDES.flatMap((g) => (g.inArabic ? (["en", "ar"] as const) : (["en"] as const)).map((lang) => ({ g, lang, pages: lang === "ar" ? g.inArabic! : g.pages })));

describe("the guide of each role (GEN-06)", () => {
  it("GEN-06 AC-07 every role of AEGIS has its guide, and a person is given those of the roles they hold and no other", async () => {
    const w = await makeWorld();
    expect(GUIDES.map((g) => g.of).sort()).toEqual([...Object.keys(ROLE_LABELS), "line manager"].sort());
    const ids = (u: User) => guidesFor(w.fresh(u), isManagerOfAnyone(w.db, u)).map((g) => g.id);
    expect(ids(w.rep)).toEqual(["employee"]);
    expect(ids(w.dm)).toEqual(["line-manager", "employee"]);
    expect(ids(w.reviewer)).toEqual(["reviewer", "employee"]);
    expect(ids(w.controller)).toEqual(["document-controller", "employee"]);
    expect(ids(w.approver)).toEqual(["quality-approver", "employee"]);
    expect(ids(w.admin2)).toEqual(["system-administrator", "employee"]);
    expect(ids(w.inspector)).toEqual(["inspector"]);
    grantRole(w.db, w.admin, w.reviewer.id, "qppv", "The Qualified Person for Pharmacovigilance.");
    grantRole(w.db, w.admin, w.author.id, "qppv_deputy", "The deputy of the Qualified Person.");
    expect(ids(w.reviewer)).toEqual(["qppv", "reviewer", "employee"]);
    expect(ids(w.author)).toEqual(["deputy-qppv", "reviewer", "employee"]);
    expect(guidesFor({ ...w.fresh(w.rep), status: "disabled" }, false)).toEqual([]);
  });

  it("GEN-06 GEN-16 everyone finds their guides under the greeting of their Home, each to open and to download, in their own language", async () => {
    const w = await makeWorld();
    w.db.prepare("UPDATE users SET job_title = 'Chief Executive Officer' WHERE id = ?").run(w.rep2.id);
    for (const u of [w.rep, w.rep2, w.dm, w.reviewer, w.controller, w.approver, w.admin, w.inspector]) {
      const html = await home(w, u, "en");
      const band = /<section class="guides".*?<\/section>/.exec(html)?.[0] ?? "";
      const theirs = guidesFor(w.fresh(u), isManagerOfAnyone(w.db, u));
      expect(html.match(/class="guides"/g), u.name).toHaveLength(1);
      expect([...band.matchAll(/ href="([^"]+)"/g)].map((m) => m[1]), u.name).toEqual(theirs.flatMap((g) => [`/guide/${g.id}`, `/files/guide/${g.id}?download=1`]));
      expect(plain(band), u.name).toBe(`Your work in AEGIS, step by step ${theirs.map((g) => `${g.name} Open Download`).join(" ")}`);
      // Under the greeting, and above the work itself.
      expect(html.indexOf("</h1>"), u.name).toBeLessThan(html.indexOf('class="guides"'));
      for (const work of ['class="first', 'class="work"', 'class="door"', 'class="starts"']) if (html.includes(work)) expect(html.indexOf('class="guides"'), `${u.name}, ${work}`).toBeLessThan(html.indexOf(work));
    }
    expect(plain(/<section class="guides".*?<\/section>/.exec(await home(w, w.dm))![0])).toBe("عملك في AEGIS خطوة بخطوة المدير المباشر فتح تنزيل كل موظف فتح تنزيل");
  });

  it("GEN-06 AC-07 GEN-16 a guide is read in AEGIS with every step it has, and nobody opens one that is not theirs", async () => {
    const w = await makeWorld();
    grantRole(w.db, w.admin, w.author.id, "qppv", "The Qualified Person for Pharmacovigilance.");
    grantRole(w.db, w.admin, w.author.id, "qppv_deputy", "The deputy of the Qualified Person.");
    const holder: Record<string, User> = { employee: w.rep, "line-manager": w.dm, reviewer: w.reviewer, "document-controller": w.controller, "quality-approver": w.approver, qppv: w.author, "deputy-qppv": w.author, "system-administrator": w.admin, inspector: w.inspector };
    for (const { g, lang, pages } of EDITIONS) {
      const html = await read(w, holder[g.id], g.id, lang);
      const steps = pages.flatMap((p) => p.rows.flatMap((r) => r.steps.map((s) => s.split("|"))));
      expect(html, g.id).toMatch(lang === "ar" ? /^<div lang="ar" dir="rtl"/ : /^<div lang="en" dir="ltr"/);
      const boxes = [...html.matchAll(/<li( class="you")?><b>(.*?)<\/b><span>(.*?)<\/span><\/li>/g)];
      expect(boxes.map((m) => [m[2], plain(m[3]).replace(/ (?=[.,،؟?])/g, "")]), `${g.id} ${lang}`).toEqual(steps.map(([who, does]) => [who, does.replace(/[«»]/g, "").replace(/\s+/g, " ")]));
      // The reader's own steps, and only those, are the red ones.
      expect(boxes.map((m) => !!m[1]), g.id).toEqual(steps.map(([who]) => who === YOU[lang]));
      for (const r of pages.flatMap((p) => p.rows)) expect(plain(html), r.t).toContain(r.t);
      expect(html.match(/<dt/g), g.id).toHaveLength(WORDS.length);
      expect(html).toContain(`href="/files/guide/${g.id}?download=1"`);
      expect(html).not.toMatch(/\*\*|[«»]/);
    }
    for (const id of ["quality-approver", "inspector", "line-manager", "nobody"]) expect(await read(w, w.rep, id), id).toBe("nothing there");
    expect(await read(w, w.inspector, "employee")).toBe("nothing there");
  });

  it("GEN-06 AC-06 AC-07 the PDF is given to whoever holds the role, in the language they read, to open or to keep; with no session it asks them to sign in first", async () => {
    const w = await makeWorld();
    const kept = await file(w, w.rep, "employee", "?download=1");
    expect([kept.status, kept.headers.get("content-type"), kept.headers.get("content-disposition")]).toEqual([200, "application/pdf", 'attachment; filename="AEGIS - Workflow - Employee - Arabic.pdf"']);
    expect(Buffer.from(await kept.arrayBuffer()).equals(bytes("employee.ar.pdf"))).toBe(true);
    const opened = await file(w, w.rep, "employee", "", "en");
    expect(opened.headers.get("content-disposition")).toBe('inline; filename="AEGIS - Workflow - Employee.pdf"');
    expect(Buffer.from(await opened.arrayBuffer()).equals(bytes("employee.pdf"))).toBe(true);
    // Quality reads English, whatever this device kept.
    expect((await file(w, w.approver, "quality-approver", "?download=1", "ar")).headers.get("content-disposition")).toBe('attachment; filename="AEGIS - Workflow - Quality Approver.pdf"');
    for (const id of ["quality-approver", "line-manager", "..%2Femployee", "nobody"]) expect((await file(w, w.rep, id)).status, id).toBe(404);
    const nobody = await file(w, null, "employee", "?download=1");
    expect([nobody.status, nobody.headers.get("location")]).toEqual([303, "/sign-in?open=%2Ffiles%2Fguide%2Femployee%3Fdownload%3D1"]);
  });

  it("GEN-06 every PDF was printed from the words AEGIS shows now, one for each guide in each language", async () => {
    expect(readdirSync("src/guides").sort()).toEqual(EDITIONS.map(({ g, lang }) => guideFile(g, lang)).sort());
    for (const { g, lang, pages } of EDITIONS) {
      const pdf = await PDFDocument.load(bytes(guideFile(g, lang)), { updateMetadata: false });
      expect(pdf.getKeywords(), `${guideFile(g, lang)} was printed before its words changed: print it again`).toBe(fingerprintOf(g, lang));
      expect(pdf.getPageCount(), g.id).toBe(pages.length + 1);
    }
  });

  it("GEN-06 every button a guide names is on a screen, by the same name", () => {
    const screens = globSync("{app,src}/**/*.{ts,tsx}").filter((f) => !/(help|how-to|guides|version)\.ts$/.test(f)).map((f) => readFileSync(f, "utf8")).join("\n");
    const named = [...new Set(EDITIONS.flatMap(({ pages }) => pages.flatMap((p) => p.rows.flatMap((r) => [...r.steps, r.say]))).flatMap((s) => [...s.matchAll(/«([^»]+)»/g)].map((m) => m[1])))];
    expect(named.length).toBeGreaterThan(20);
    expect(named.filter((word) => !screens.includes(word))).toEqual([]);
  });

  it("GEN-06 GEN-16 TR-25 everyone finds each thing where their guide sends them, by the doors they have", async () => {
    const w = await makeWorld();
    addToMatrix(w.db, w.approver, "Medical Representative", effectiveDocument(w).document.id, "Needed for the job.", TODAY);
    stripProtection(w.db);
    w.db.prepare("UPDATE training SET due_on = '2026-01-04'").run();
    const page = async (user: User, lang: string, load: () => Promise<{ default: unknown }>) => {
      as(w, user, lang);
      return renderToStaticMarkup(await ((await load()).default as (p: unknown) => Promise<never>)({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }));
    };
    for (const [lang, late, own, leave] of [["en", "Late training in your team", "Your training", "Somebody is on leave"], ["ar", "تدريب متأخر في فريقك", "تدريبك", "أحد أعضاء الفريق في إجازة"]] as const) {
      const guide = JSON.stringify(GUIDES.find((g) => g.id === "line-manager")![lang === "ar" ? "inArabic" : "pages"]);
      for (const word of [late, own, leave]) expect(guide).toContain(`«${word}»`);
      expect(await home(w, w.dm, lang)).toContain(`<summary>${late} (`);
      expect(await page(w.dm, lang, () => import("../app/(app)/account/page.tsx"))).toMatch(new RegExp(`href="/training"[^>]*>(?:<[^>]+>)*${own}`));
      expect(await page(w.dm, lang, () => import("../app/(app)/training/page.tsx"))).toContain(`<summary>${leave}</summary>`);
    }
    // What is asked for before it happens stands behind «Report it», and a change to a document on the document.
    for (const [lang, report, ...names] of [["en", "Report it", "Ask to do it differently once", "Propose a change"], ["ar", "إبلاغ", "طلب استثناء مؤقت", "اقتراح تغيير"]] as const) {
      const guide = JSON.stringify(GUIDES.find((g) => g.id === "employee")![lang === "ar" ? "inArabic" : "pages"]);
      const behind = await page(w.rep, lang, () => import("../app/(app)/report/page.tsx"));
      for (const name of names) {
        expect(guide).toMatch(new RegExp(`«${report}»[^«]*«${name}»`));
        expect(behind, name).toContain(name);
      }
    }
    as(w, w.admin);
    const { default: Administration } = await import("../app/(app)/administration/page.tsx");
    expect(JSON.stringify(GUIDES.find((g) => g.id === "system-administrator"))).toContain("open «Administration», then «Backup»");
    expect(renderToStaticMarkup(await Administration())).toMatch(/href="\/backup"[^>]*>(?:<[^>]+>)*Backup/);
    // The Inspector chooses and reads on their own Home, with no help from Quality.
    expect(JSON.stringify(GUIDES.find((g) => g.id === "inspector"))).toContain("On your Home, choose a document or a person");
    expect(await home(w, w.inspector)).toContain('<button class="btn" type="submit">Show it</button>');
  });

  it("GEN-06 GEN-16 a guide is written the same way in both languages: as many situations and steps, with the same steps for the reader", () => {
    for (const g of GUIDES.filter((x) => x.inArabic)) {
      const shape = (pages: typeof g.pages, lang: "en" | "ar") => pages.map((p) => p.rows.map((r) => r.steps.map((s) => s.split("|")[0] === YOU[lang])));
      expect(shape(g.inArabic!, "ar"), g.id).toEqual(shape(g.pages, "en"));
    }
    // Whoever reads AEGIS in Arabic finds each of their guides in Arabic.
    expect(GUIDES.filter((g) => g.inArabic).map((g) => g.id)).toEqual(["reviewer", "line-manager", "employee"]);
    for (const { pages, lang } of EDITIONS) for (const r of pages.flatMap((p) => p.rows)) {
      expect(r.steps.length, r.t).toBeGreaterThanOrEqual(3);
      expect(r.steps.length, r.t).toBeLessThanOrEqual(5);
      for (const s of r.steps) expect(s, r.t).toMatch(/^[^|]+\|[^|]+$/);
      expect(r.steps.some((s) => s.startsWith(`${YOU[lang]}|`)), r.t).toBe(true);
    }
  });

  it("GEN-06 the days a guide gives are the days AEGIS counts", () => {
    const says = (id: string, words: string) => expect(JSON.stringify(GUIDES.find((g) => g.id === id)), `${id}: ${words}`).toContain(words);
    says("reviewer", `You have ${PARAMETERS["P-01"].value} working days.`);
    says("reviewer", `أمامك ${PARAMETERS["P-01"].value} أيام عمل.`);
    expect(PARAMETERS["P-03"].value).toBe(36);
    says("quality-approver", "Every three years");
    says("document-controller", `${PARAMETERS["P-07"].value}% is a pass`);
    says("document-controller", `within ${PARAMETERS["P-09"].value} working days`);
    expect(PARAMETERS["P-10"].value).toBe(6);
    says("system-administrator", "Twice a year");
    says("system-administrator", `in ${CONFIRM_WORKING_DAYS} working days`);
    says("line-manager", `You have ${CONFIRM_WORKING_DAYS} working days.`);
    says("line-manager", `أمامك ${CONFIRM_WORKING_DAYS} أيام عمل.`);
    expect(LOCK_AFTER).toBe(5);
    says("system-administrator", "after five wrong passwords");
    says("qppv", `did not open it for ${OPEN_HOURS} hours`);
    says("deputy-qppv", `${DEPUTY_HOURS} hours after it was sent`);
  });
});
