import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { newSecret } from "../src/lib/auth/totp.ts";
import { CLOSED, leadsToClosed, opensNow, type ClosedPage } from "../src/lib/closed.ts";
import { effectiveIssue, getDocument, latestRound, openIssue } from "../src/lib/documents.ts";
import { GUIDES } from "../src/lib/guides.ts";
import { chooseWho, EVERYONE } from "../src/lib/messages.ts";
import { enterFromPhoenix } from "../src/lib/phoenix-entry.ts";
import { reportsFor } from "../src/lib/reports.ts";
import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { getDb } from "../src/lib/store/db.ts";
import { addDays, cairoDay } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { createSession, issueSetupCode, listUsers, revokeRole, type User } from "../src/lib/users.ts";
import { wrongHands } from "./helpers.ts";

/**
 * Every screen of AEGIS, opened as every person of the demonstration company, on a store that holds a record at each of
 * its stages (scripts/seed-demo.ts). The session is a real one, so the real role checks answer. A screen may send a
 * person away or say that there is nothing of that name for them; it may never break, never shows a gap in a sentence, and
 * never offers a person a link to an address that has nothing for them.
 * A new screen is found by itself, and fails here until the test is told which records it opens.
 */
const session = vi.hoisted(() => ({ token: "", setUp: "", lang: "", pass: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = { aegis_session: session.token, aegis_setup: session.setUp, aegis_lang: session.lang, aegis_from_phoenix: session.pass }[name];
      return value ? { value } : undefined;
    },
    set: () => undefined, delete: () => undefined,
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
// The router lives in the browser. Sending a person away, and "nothing of that name", stay the real ones.
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));

const ROOT = resolve(import.meta.dirname, "../app");
const screens = (dir = ""): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? screens(dir ? `${dir}/${e.name}` : e.name) : e.name === "page.tsx" ? [dir] : []);
const PAGES = screens().sort();

/** The records each screen with a name in its address opens: every one the store holds. */
const recordsOf = (kind: string) => `SELECT number AS v FROM qa_records WHERE kind = '${kind}'`;
const RECORDS: Record<string, string> = {
  "documents/copies/[id]": "SELECT id AS v FROM pc_copies",
  "guide/[id]": `SELECT value AS v FROM json_each('${JSON.stringify(GUIDES.map((g) => g.id))}')`,
  "documents/[code]": "SELECT code AS v FROM documents",
  "documents/requests/[number]": "SELECT number AS v FROM sop_requests",
  "navigator/audits/[number]": recordsOf("audit"), "navigator/capa/[number]": recordsOf("capa"), "navigator/change-control/[number]": recordsOf("change"), "navigator/complaints/[number]": recordsOf("complaint"),
  "navigator/deviations/[number]": recordsOf("deviation"), "navigator/nonconformance/[number]": recordsOf("nonconformance"), "navigator/recall/[number]": recordsOf("recall"), "navigator/release/[number]": recordsOf("release"),
  "navigator/document/[code]": "SELECT code AS v FROM documents",
  "navigator/issues/[id]": "SELECT id AS v FROM im_issues",
  "month/[month]": "SELECT month AS v FROM month_pages", "report/[number]": "SELECT number AS v FROM reports", "safety/[id]": "SELECT id AS v FROM safety_questions",
  "people/access-review/[id]": "SELECT id AS v FROM ar_reviews",
  "people/[id]": "SELECT id AS v FROM users",
  "training/attempt/[id]": "SELECT id AS v FROM tt_attempts", "training/certificate/[number]": "SELECT number AS v FROM tt_certificates", "training/plan/[id]": "SELECT id AS v FROM training_plans",
  "training/record/[hrId]": "SELECT hr_id AS v FROM users", "training/test/[trainingId]": "SELECT id AS v FROM training WHERE status = 'open'", "training/tests/[id]": "SELECT id AS v FROM tt_tests",
};

/** A screen that opens nothing by itself is opened with what its links write after the "?" too. */
const ASKED: Record<string, string> = {
  "navigator/feedback": "SELECT 'doc=' || code AS v FROM documents UNION ALL SELECT 'id=' || id FROM feedback",
  "documents/ask": "SELECT 'code=' || code AS v FROM documents UNION ALL SELECT 'end=1&code=' || code FROM documents",
  "documents/requests": "SELECT 'all=1' AS v",
  "month": "SELECT 'list=' || value AS v FROM json_each('[\"open\",\"late\",\"closed\",\"training\"]')",
  "inspection": "SELECT 'doc=' || id AS v FROM documents UNION ALL SELECT 'person=' || id FROM users UNION ALL SELECT 'file=' || number FROM inspection_files",
  "opening": "SELECT 'link=/documents/' || code || '/paper' AS v FROM documents LIMIT 1",
};
/** Old addresses that only lead to the screen that took their place, so nobody is ever shown them: the pages closed in release 1.77.0 among them. */
const LEAD_ON = ["navigator/document/[code]", "navigator/help", ...Object.keys(CLOSED).map((address) => address.slice(1))];
/** Every door the screens showed to the person who has them open, as it stands in what is sent to the browser, and the first screen that showed it. */
const doors = new Map<string, string>();

/** A report is not a record: the list is the one the Reports screen offers. */
const REPORTS = ["navigator/issues/reports/[id]", "navigator/reports/[id]"];

/**
 * What a screen hands to the parts that run in the browser travels there as plain data, and React refuses anything else:
 * the person sees an error instead of the screen. The pages above are drawn here without that journey, so it is checked
 * by itself: the same rule, on every value handed over (react-server-dom, renderModelDestructive).
 */
const UI = resolve(import.meta.dirname, "../src/ui");
const inBrowser = new Set<unknown>();
const BUILT_IN = [Date, Map, Set, Promise, Error, FormData];
function refused(value: unknown, at: string): string[] {
  if (typeof value !== "object" || value === null || isValidElement(value) || BUILT_IN.some((kind) => value instanceof kind)) return [];
  if (Array.isArray(value)) return value.flatMap((v, i) => refused(v, `${at}[${i}]`));
  const proto = Object.getPrototypeOf(value) as object | null;
  if (proto === null || (proto !== Object.prototype && Object.getPrototypeOf(proto) !== null)) return [at];
  return Object.entries(value).flatMap(([key, v]) => refused(v, `${at}.${key}`));
}
/** Follows a screen the way the server does, down to each part that runs in the browser. */
function handedOver(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(handedOver);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const { type, props } = node;
  if (typeof type === "function" && !inBrowser.has(type)) return handedOver((type as (p: unknown) => unknown)(props));
  const wrong = inBrowser.has(type) ? Object.entries(props).flatMap(([key, v]) => refused(v, `${(type as { name: string }).name} ${key}`)) : [];
  return [...wrong, ...Object.values(props).flatMap(handedOver)];
}

const place = (page: string) => page.replace(/^\(app\)\/?/, "");
const nameIn = (page: string) => /\[(\w+)\]/.exec(page)?.[1];
/** The part of an address up to and with the name in it. */
const upTo = (page: string) => place(page).replace(/(\]).*$/, "$1");

type Opened = "shown" | "sent away" | "nothing there";
let ids: Map<string, string[]>;
let asked: Map<string, string[]>;
let people: User[];

async function open(page: string, value: string | null, query = ""): Promise<Opened> {
  const { default: Page } = (await import(pathToFileURL(join(ROOT, page, "page.tsx")).href)) as { default: (props: unknown) => Promise<ReactElement> };
  try {
    const screen = await Page({ params: Promise.resolve(value === null ? {} : { [nameIn(page)!]: value }), searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(query))) });
    const [wrong] = handedOver(screen);
    if (wrong) throw new Error(`It hands the browser something that is not plain data: ${wrong}.`);
    const html = renderToStaticMarkup(screen);
    for (const [, href] of html.matchAll(/ href="([^"]+)"/g)) {
      const door = href.replaceAll("&amp;", "&");
      if (!doors.has(door)) doors.set(door, addressOf(page, value));
    }
    const words = html.replace(/<(script|style|textarea)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ");
    const gap = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date/.exec(words);
    if (gap) throw new Error(`It shows "${words.slice(Math.max(0, gap.index - 60), gap.index + 40).replace(/\s+/g, " ")}".`);
    return "shown";
  } catch (error) {
    const digest = String((error as { digest?: unknown }).digest ?? "");
    if (digest.startsWith("NEXT_REDIRECT")) return "sent away";
    if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return "nothing there";
    throw error;
  }
}

/** What the person met at each address they opened, without what is asked after the "?". */
const met = new Map<string, Opened>();
const addressOf = (page: string, value: string | null) => `/${value === null ? place(page) : place(page).replace(/\[\w+\]/, encodeURIComponent(value))}`;
/** The screen an address opens, as the server finds it: a name written in the address of a screen comes before one it may take. */
const byName = [...PAGES].sort((a, b) => (place(a).replaceAll("[", "~") < place(b).replaceAll("[", "~") ? -1 : 1));
function screenAt(path: string): { page: string; value: string | null } | null {
  for (const page of byName) {
    const m = new RegExp(`^/${place(page).replace(/\[\w+\]/, "([^/]+)")}$`).exec(path);
    if (m) return { page, value: m[1] === undefined ? null : decodeURIComponent(m[1]) };
  }
  return null; // a file, or a list to download: not a screen
}
/** The doors that open on nothing for this person. One that did not open bare is tried with what its link asks for. */
async function shut(): Promise<string[]> {
  const nothing: string[] = [];
  for (const [href, from] of [...doors].filter(([h]) => h.startsWith("/") && !h.startsWith("//"))) {
    const [path, query = ""] = href.split("#")[0].split("?");
    const at = screenAt(path);
    if (!at || ["shown", "sent away"].includes(met.get(addressOf(at.page, at.value)) ?? "")) continue;
    if ((await open(at.page, at.value, query)) === "nothing there") nothing.push(`${href}, shown on ${from}`);
  }
  return nothing;
}

/** Opens these screens, and every record behind them, as one person. Returns what each answered, and what broke. */
async function openAll(pages: string[]) {
  const answered = new Map<string, Opened[]>();
  const broken: string[] = [];
  for (const page of pages) {
    const visits: [string | null, string][] = nameIn(page) ? ids.get(upTo(page))!.map((value) => [value, ""]) : ["", ...(asked.get(place(page)) ?? [])].map((query) => [null, query]);
    for (const [value, query] of visits) {
      try {
        const how = await open(page, value, query);
        if (!query) met.set(addressOf(page, value), how);
        answered.set(place(page), [...(answered.get(place(page)) ?? []), how]);
      } catch (error) {
        broken.push(`/${place(page)}${value || query ? ` (${value ?? query})` : ""}: ${(error as Error).message.slice(0, 300)}`);
      }
    }
  }
  return { answered, broken };
}

beforeAll(async () => {
  for (const file of readdirSync(UI, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && readFileSync(join(UI, f), "utf8").startsWith('"use client"'))) {
    for (const part of Object.values((await import(pathToFileURL(join(UI, file)).href)) as object)) inBrowser.add(part);
  }
  const dir = mkdtempSync(join(tmpdir(), "aegis-demo-"));
  execFileSync(process.execPath, ["--no-warnings", "scripts/seed-demo.ts"], { cwd: resolve(import.meta.dirname, ".."), env: { ...process.env, AEGIS_DATA_DIR: dir }, stdio: ["ignore", "ignore", "inherit"] });
  vi.stubEnv("AEGIS_DATA_DIR", dir);
  const db = getDb();
  const read = (list: Record<string, string>) => new Map(Object.entries(list).map(([page, sql]) => [page, (db.prepare(sql).all() as { v: string | number }[]).map((r) => String(r.v))]));
  [ids, asked] = [read(RECORDS), read(ASKED)];
  people = listUsers(db).filter((u) => u.status === "active");
  const reports = [...new Set(people.flatMap((u) => reportsFor(db, u).map((r) => r.id)))];
  for (const page of REPORTS) ids.set(page, reports);
}, 180_000);
afterAll(() => vi.unstubAllEnvs());

const who = (name: string) => {
  const user = people.find((u) => u.name === name)!;
  session.token = createSession(getDb(), user.id, "full");
};

describe("every screen, as every person", () => {
  it("GEN-01 AC-07 the test knows which records a screen with a name in its address opens", () => {
    expect(PAGES.length).toBeGreaterThanOrEqual(100);
    expect(inBrowser.size).toBeGreaterThanOrEqual(16);
    expect(PAGES.filter((p) => nameIn(p) && !ids.has(upTo(p)))).toEqual([]);
  });

  // One of each role, and the two sides of a line: a representative and the district manager.
  it.each(["Mariam Adel", "Nadia Samir", "Hossam Ibrahim", "Laila Mansour", "Youssef Hamdy", "Salma Nabil", "Rania Fouad", "Ahmed Lotfy", "Dina Hegazy"])("GEN-01 AC-07 no screen breaks for %s", async (name) => {
    who(name);
    // An employee's own pages are in Arabic until they choose English (GEN-16): one of them has chosen it.
    session.lang = name === "Ahmed Lotfy" ? "en" : "";
    doors.clear();
    met.clear();
    const { answered, broken } = await openAll(PAGES);
    session.lang = "";
    expect(broken).toEqual([]);
    // NV-02 NV-04 NV-05 NV-10 IM-11: of all the doors their screens show them, none leads to a page closed in release 1.77.0.
    expect(doors.size, "the doors of the screens were read").toBeGreaterThan(10);
    expect([...doors.keys()].filter(leadsToClosed)).toEqual([]);
    // And each of them opens: no screen offers a person an address that answers "nothing of that name" to them (1.78.1).
    expect(await shut()).toEqual([]);
    // Signed in, everyone has Home, their training, their account and the help.
    for (const page of ["", "training", "account", "navigator/to-do", "how-to"]) expect([page, answered.get(page)]).toEqual([page, ["shown"]]);
  }, 180_000);

  it("GEN-14 NV-05 every piece of work of a company in the middle of its work stands before one person, and nothing fell out of any list", () => {
    const db = getDb();
    for (const day of [cairoDay(), addDays(cairoDay(), 45)]) expect(wrongHands(db, day)).toEqual([]);
    // There is work to hold: a company with nothing to do would prove nothing.
    expect(people.flatMap((u) => todoFor(db, u).filter((i) => i.group === "incoming")).length).toBeGreaterThan(20);
  });

  it("GEN-01 AC-07 somebody opens each screen, so none is dead", async () => {
    const shown = new Set<string>();
    for (const name of ["Hossam Ibrahim", "Nadia Samir", "Mariam Adel", "Salma Nabil", "Tarek Zaki", "Laila Mansour", "Youssef Hamdy"]) {
      who(name);
      const { answered } = await openAll(PAGES.filter((p) => !shown.has(place(p))));
      for (const [page, how] of answered) if (how.includes("shown")) shown.add(page);
    }
    // The second screen of setting a password opens on a code that was not used yet.
    const user = people[0];
    session.setUp = Buffer.from(JSON.stringify({ hrId: user.hr_id, code: issueSetupCode(getDb(), people.find((u) => u.roles.includes("system_admin"))!, user.id), secret: newSecret() })).toString("base64url");
    session.token = "";
    // And the page of the password opens on a pass from Phoenix (AC-17).
    chooseWho(getDb(), people.find((u) => u.roles.includes("system_admin"))!, [EVERYONE]);
    const phoenix = generateKeyPairSync("ed25519"), iat = Math.floor(Date.now() / 1000);
    const says = Buffer.from(JSON.stringify({ aud: "aegis", hr: people.find((u) => u.status === "active" && !u.locked && u.roles.every((r) => r === "employee"))!.hr_id, by: "password", iat, exp: iat + 60, jti: "a-ticket-of-this-test" })).toString("base64url");
    session.pass = enterFromPhoenix(getDb(), `${says}.${sign(null, Buffer.from(`aegis-entry.v1.${says}`), phoenix.privateKey).toString("base64url")}`, phoenix.publicKey).pass;
    const { answered } = await openAll(PAGES.filter((p) => !p.startsWith("(app)")));
    session.setUp = session.pass = "";
    for (const [page, how] of answered) if (how.includes("shown")) shown.add(page);
    // These need a step this store has not taken; their own tests open them.
    const own = [...ids].filter(([, values]) => !values.length).map(([page]) => page);
    expect(PAGES.map(place).filter((p) => !shown.has(p) && !own.includes(upTo(p)) && !LEAD_ON.includes(p))).toEqual([]);
  }, 180_000);

  it("NV-02 NV-04 NV-05 NV-10 IM-11 each closed address sends whoever opens it to the place its work went to", async () => {
    const report = ids.get("navigator/reports/[id]")![0];
    // Written here by hand, and not read from the list of the closed pages: a wrong place in that list is found.
    const leads: Record<ClosedPage, string> = {
      "/navigator/tools": "/navigator/tools/batch", "/navigator/tools/broadcasts": "/", "/navigator/tools/presets": "/navigator", "/navigator/folder": "/navigator", "/navigator/link": "/navigator",
      "/navigator/to-do/reminder": "/navigator/to-do", "/navigator/issues/reports": "/navigator/reports", "/navigator/issues/reports/[id]": `/navigator/reports/${report}`,
    };
    expect(Object.keys(leads).sort()).toEqual(Object.keys(CLOSED).sort());
    for (const name of ["Mariam Adel", "Nadia Samir", "Salma Nabil", ""]) {
      if (name) who(name); else session.token = "";
      for (const address of Object.keys(CLOSED) as ClosedPage[]) {
        const { default: Page } = (await import(pathToFileURL(join(ROOT, "(app)", address, "page.tsx")).href)) as { default: (props: unknown) => unknown };
        let to = "it was shown";
        try {
          await Page({ params: Promise.resolve(address.includes("[id]") ? { id: report } : {}), searchParams: Promise.resolve({ folder: "1" }) });
        } catch (error) {
          const digest = String((error as { digest?: unknown }).digest ?? "").split(";");
          if (digest[0] !== "NEXT_REDIRECT") throw error;
          to = digest.slice(2, -2).join(";");
        }
        expect([address, to], name).toEqual([address, leads[address]]);
        expect(opensNow(address, report)).toBe(to);
        // Where it leads is a screen that is there, and is not closed itself.
        expect([to, leadsToClosed(to), PAGES.map((p) => `/${place(p)}`).includes(to.replace(report, "[id]"))]).toEqual([to, false, true]);
      }
    }
    // Whatever name is asked for, it is kept as a name and never becomes part of the address.
    expect(opensNow("/navigator/issues/reports/[id]", "../../people?x=1")).toBe("/navigator/reports/..%2F..%2Fpeople%3Fx%3D1");
  });

  it("AC-01 not signed in, every screen of AEGIS sends the person to sign in", async () => {
    session.token = "";
    const inside = PAGES.filter((p) => p.startsWith("(app)") && !nameIn(p));
    const { answered, broken } = await openAll(inside);
    expect(broken).toEqual([]);
    expect([...answered].filter(([, how]) => how[0] !== "sent away").map(([page]) => page)).toEqual([]);
  }, 60_000);

  // Last, because it changes the store the screens above were opened on.
  it("DC-09 DC-33 a reviewer whose comments send a first issue back is told so on Home, never that the document is not theirs", async () => {
    const db = getDb(), document = getDocument(db, "PVS002")!, issue = openIssue(db, document.id)!;
    const [own, ...others] = latestRound(db, issue.id).filter((r) => !r.responded_at);
    expect([effectiveIssue(db, document.id), issue.status, others]).toEqual([null, "in_review", []]);
    who(people.find((u) => u.id === own.reviewer_id)!.name);
    const { saveNoteAction, sendReviewAction } = await import("../app/(app)/documents/[code]/review/actions.ts");
    expect(await saveNoteAction(issue.id, null, { comment: "Say how many days the search covers." })).toMatchObject({ ok: true });
    expect(await sendReviewAction("PVS002", own.id, "comments", whatIsReadTogether(db, issue.id))).toMatchObject({ ok: true, to: "/?reviewed=PVS002" });
    expect(openIssue(db, document.id)!.status).toBe("draft");
    expect(await open("(app)/documents/[code]", "PVS002")).toBe("nothing there");
    const { default: Home } = (await import("../app/(app)/page.tsx")) as { default: (props: unknown) => Promise<ReactElement> };
    const home = async () => renderToStaticMarkup(await Home({ searchParams: Promise.resolve({ reviewed: "PVS002" }) }));
    const inEnglish = "Your review of PVS002 Weekly Search of the Medical Literature is recorded.";
    // Pharmacovigilance reads English, whatever was chosen; an employee reads it in Arabic, and in English once they choose it (GEN-16).
    expect((await home()).replace(/<[^>]+>/g, "")).toContain(inEnglish);
    revokeRole(db, people.find((u) => u.roles.includes("system_admin"))!, own.reviewer_id, "qppv_deputy", "Another person is the deputy now.");
    expect(await home()).toContain("تم تسجيل مراجعتك للوثيقة <bdi>PVS002 Weekly Search of the Medical Literature</bdi>.");
    session.lang = "en";
    expect((await home()).replace(/<[^>]+>/g, "")).toContain(inEnglish);
    who("Salma Nabil"); // she never reviewed it, so its name is not hers to read
    expect(await home()).not.toContain("PVS002");
  }, 60_000);
});
