import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";

/**
 * AC-06: what a link to a file, a paper or a download answers once the session has ended. Each link is run as the
 * browser opens it, with nobody signed in: the store is given by the test, and the browser sends no session cookie.
 */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as User | null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../src/server/context.ts", async (original) => ({
  ...(await original<typeof import("../src/server/context.ts")>()),
  db: () => signedIn.store,
  currentUser: async () => signedIn.user,
}));

const { afterSignIn, returnPath, signInFirst } = await import("../src/server/sign-in-first.ts");
const { makeWorld } = await import("./helpers.ts");

type Link = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const LINKS: [string, () => Promise<{ GET: unknown }>, Record<string, string>][] = [
  ["/files/3/file", () => import("../app/files/[issueId]/[what]/route.ts"), { issueId: "3", what: "file" }],
  ["/files/attached/4", () => import("../app/files/attached/[id]/route.ts"), { id: "4" }],
  ["/files/copies/5-6", () => import("../app/files/copies/[ids]/route.ts"), { ids: "5-6" }],
  ["/files/inspection/IF-2026-001", () => import("../app/files/inspection/[number]/route.ts"), { number: "IF-2026-001" }],
  ["/files/request/REQ-2026-001", () => import("../app/files/request/[number]/route.ts"), { number: "REQ-2026-001" }],
  ["/files/guide/employee?download=1", () => import("../app/files/guide/[id]/route.ts"), { id: "employee" }],
  ["/files/evidence/7", () => import("../app/files/evidence/[id]/route.ts"), { id: "7" }],
  [`/files/report/${"a".repeat(64)}`, () => import("../app/files/report/[sha]/route.ts"), { sha: "a".repeat(64) }],
  ["/documents/QAS006/paper", () => import("../app/(app)/documents/[code]/paper/route.ts"), { code: "QAS006" }],
  ["/navigator/reports/register/csv?dept=QA&from=2026-12-01", () => import("../app/(app)/navigator/reports/[id]/csv/route.ts"), { id: "register" }],
  ["/word/issue/8", () => import("../app/word/issue/[issueId]/route.ts"), { issueId: "8" }],
  ["/word/list/audit-trail?person=Nour%20El-Din&from=2026-12-01", () => import("../app/word/list/[kind]/route.ts"), { kind: "audit-trail" }],
  ["/audit-export?ref=QAS006", () => import("../app/audit-export/route.ts"), {}],
];

describe("a link opened after the session ended", () => {
  it("AC-06 a file, a paper or a download opened with no session leads to sign-in, which carries the link, never a bare 401 page", async () => {
    signedIn.store = (await makeWorld()).db;
    signedIn.user = null;
    for (const [path, route, params] of LINKS) {
      const GET = (await route()).GET as Link;
      const answer = await GET(new Request(`http://localhost:3200${path}`), { params: Promise.resolve(params) });
      expect(answer.status, path).toBe(303);
      expect(answer.headers.get("location"), path).toBe(`/sign-in?open=${encodeURIComponent(path)}`);
    }
  });

  it("AC-06 sign-in goes back only to a link of AEGIS that answers with a file, never to an address given from outside", () => {
    for (const path of [
      "/files/3/file", "/files/3/scan", "/files/3/approved", "/files/attached/4", "/files/evidence/7", `/files/report/${"a1".repeat(32)}`, "/files/copies/5-6", "/files/inspection/IF-2026-001", "/files/guide/quality-approver", "/files/guide/employee?download=1", "/documents/QAS006-F01/paper",
      "/navigator/reports/register/csv?dept=QA", "/word/issue/8", "/word/list/master-list", "/audit-export?from=2026-12-01&to=2026-12-19",
    ]) expect(returnPath(path), path).toBe(path);
    for (const path of [
      "", "/", "/navigator", "/documents/QAS006", "//evil.example/files/3/file", "https://evil.example/files/3/file", "/\\evil.example", " /files/3/file",
      "/files/3/file?then=https://evil.example", "/files/3/../../sign-in", "/files/0/file", "/files/report/7", "/files/inspection/7", "/files/guide/employee?download=1&then=//evil.example", "/files/guide/../3/file", "/files/3/file#top", "/word/list/master-list?q=<script>",
    ]) expect(returnPath(path), path).toBeNull();
    expect(returnPath(undefined)).toBeNull();

    const answer = signInFirst(new Request("http://localhost:3200/files/3/file"));
    expect(answer.status).toBe(303);
    expect(answer.headers.get("location")).toBe("/sign-in?open=%2Ffiles%2F3%2Ffile");
    expect(signInFirst(new Request("http://localhost:3200/files/3/other")).headers.get("location")).toBe("/sign-in");

    // PC-04: a scanned printed copy goes first; a link goes through the Opening page, so the browser opens it once.
    expect(afterSignIn("12", "/files/3/file")).toBe("/documents/copies/12");
    expect(afterSignIn("", "/files/3/file")).toBe("/opening?link=%2Ffiles%2F3%2Ffile");
    expect(afterSignIn("", "https://evil.example")).toBe("/");
    expect(afterSignIn("", "")).toBe("/");
  });

  it("AC-06 the sign-in page says the session ended and keeps the link, and the Opening page opens it for the person signed in", async () => {
    const { default: SignIn } = await import("../app/sign-in/page.tsx");
    const signInPage = async (q: Record<string, string>) => renderToStaticMarkup(await SignIn({ searchParams: Promise.resolve(q) }));
    const ended = await signInPage({ open: "/files/3/file" });
    expect(ended).toContain("Your session ended, so this did not open. Sign in again and it opens.");
    expect(ended).toContain('<input type="hidden" name="open" value="/files/3/file"/>');
    const others: Record<string, string>[] = [{ open: "https://evil.example" }, {}, { copy: "12", open: "/files/3/file" }];
    for (const q of others) {
      const html = await signInPage(q);
      expect(html).not.toContain("Your session ended");
      expect(html).not.toContain('name="open"');
    }

    const { default: Opening } = await import("../app/opening/page.tsx");
    const w = await makeWorld();
    signedIn.store = w.db;
    signedIn.user = w.author;
    const opening = renderToStaticMarkup(await Opening({ searchParams: Promise.resolve({ link: "/files/3/file" }) }));
    expect(opening).toContain("You are signed in again. What you opened is opening now.");
    expect(opening).toContain('href="/files/3/file"');
    // Nobody signed in goes to sign-in with the link; a link from outside AEGIS goes home.
    signedIn.user = null;
    await expect(Opening({ searchParams: Promise.resolve({ link: "/files/3/file" }) })).rejects.toMatchObject({ digest: expect.stringContaining(";/sign-in?open=%2Ffiles%2F3%2Ffile;") });
    signedIn.user = w.author;
    await expect(Opening({ searchParams: Promise.resolve({ link: "https://evil.example" }) })).rejects.toMatchObject({ digest: expect.stringContaining(";/;") });
  });
});
