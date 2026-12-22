import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { chooseWho, EVERYONE, forPhoenix, teamOf, type Message } from "../src/lib/messages.ts";
import { enterFromPhoenix, ENDED, holderOfPass, PASS_MINUTES, phoenixKey, readTicket, setPasswordFromPhoenix, type Ticket } from "../src/lib/phoenix-entry.ts";
import type { Db } from "../src/lib/store/db.ts";
import { todoFor } from "../src/lib/todo.ts";
import { actorOf, changeOwnPassword, createSession, disableUser, getUser, grantRole, issueSetupCode, sessionUser, signIn, type User } from "../src/lib/users.ts";
import { auditActions, givePassword, lastAuditOf, makeWorld, PASSWORD, TODAY, type World } from "./helpers.ts";

/** AC-17: the browser of the person who comes: its cookies, and where it is sent. */
const browser = vi.hoisted(() => ({ store: null as unknown as Db, jar: new Map<string, { value: string; path?: string; httpOnly?: boolean; sameSite?: string; maxAge?: number }>() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => browser.jar.get(name),
    set: (name: string, value: string, more: object) => void browser.jar.set(name, { value, ...more }),
    delete: (c: string | { name: string }) => void browser.jar.delete(typeof c === "string" ? c : c.name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("../src/server/context.ts", async (original) => ({ ...(await original<typeof import("../src/server/context.ts")>()), db: () => browser.store }));
const { fromPhoenixAction, phoenixPasswordAction } = await import("../src/server/auth-actions.ts");
const { PHOENIX_COOKIE, PHOENIX_PATH, SESSION_COOKIE } = await import("../src/server/context.ts");

const pair = generateKeyPairSync("ed25519");
const PUBLIC = pair.publicKey.export({ format: "jwk" }).x!;
const key = phoenixKey(PUBLIC)!;
const NOW = Date.parse("2026-12-14T08:00:00.000Z");
const NEW = "a passphrase chosen in Phoenix";
let n = 0;

/** A ticket as Phoenix writes it, with any part of it changed. */
function ticket(hr: string, over: Record<string, unknown> = {}, by: KeyObject = pair.privateKey, prefix = "aegis-entry.v1.") {
  const iat = Math.floor(NOW / 1000);
  const payload = Buffer.from(JSON.stringify({ aud: "aegis", hr, by: "password", iat, exp: iat + 120, jti: `ticket-of-the-tests-${(n += 1)}`, ...over })).toString("base64url");
  return `${payload}.${sign(null, Buffer.from(prefix + payload), by).toString("base64url")}`;
}

async function opened(): Promise<World> {
  const w = await makeWorld();
  chooseWho(w.db, w.admin, [teamOf(w.dm.hr_id)]);
  browser.store = w.db;
  return w;
}
const notices = (w: World, u: User) => (w.db.prepare("SELECT subject FROM outbox WHERE to_user_id = ? ORDER BY id").all(u.id) as { subject: string }[]).map((r) => r.subject);
const messages = (w: World, u: User) => w.db.prepare("SELECT * FROM messages WHERE user_id = ? ORDER BY id").all(u.id) as Message[];
/** Where an action sent the browser, or what it said. */
async function sent(run: Promise<{ message: string } | null>): Promise<string> {
  try {
    return (await run)?.message ?? "nothing";
  } catch (error) {
    return `to ${String((error as { digest?: string }).digest).split(";")[2]}`;
  }
}

beforeEach(() => browser.jar.clear());

describe("a password chosen from inside Phoenix (AC-17)", () => {
  it("AC-17 AC-03 an employee who confirmed who they are in Phoenix chooses a password, signs in with it, and no code is made", async () => {
    const w = await opened();
    const { user, pass } = enterFromPhoenix(w.db, ticket("t-08"), key, NOW);
    expect(user.name).toBe("Ahmed Samir");
    expect(holderOfPass(w.db, pass, NOW)!.user.id).toBe(w.rep.id);
    await setPasswordFromPhoenix(w.db, pass, NEW, NOW + 60_000);
    expect(await signIn(w.db, "T-08", NEW)).toMatchObject({ ok: true });
    expect((w.db.prepare("SELECT COUNT(*) AS n FROM setup_codes").get() as { n: number }).n).toBe(0);
    expect(lastAuditOf(w.db, "Came from Phoenix")).toMatchObject({ entity_ref: "Ahmed Samir", summary: "Ahmed Samir came from Phoenix to choose a password, and typed their Phoenix password again there." });
    expect(lastAuditOf(w.db, "Password set")).toMatchObject({ actor_name: "Ahmed Samir", summary: "Ahmed Samir chose their first password from Phoenix, having typed their Phoenix password again there." });
    // Neither the ticket nor the pass nor the password is kept anywhere: only their fingerprints.
    const kept = JSON.stringify([w.db.prepare("SELECT * FROM phoenix_entries").all(), w.db.prepare("SELECT * FROM audit_events").all(), w.db.prepare("SELECT * FROM outbox").all(), w.db.prepare("SELECT * FROM messages").all()]);
    for (const secret of [pass, NEW, `ticket-of-the-tests-${n}`]) expect(kept).not.toContain(secret);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("AC-17 the person and their line manager are told at once, on their Home and in Phoenix", async () => {
    const w = await opened();
    const { pass } = enterFromPhoenix(w.db, ticket("T-08"), key, NOW);
    await setPasswordFromPhoenix(w.db, pass, NEW, NOW);
    expect(notices(w, w.rep)).toEqual(["Your AEGIS password was set"]);
    expect(notices(w, w.dm)).toEqual(["A password was set from Phoenix: Ahmed Samir"]);
    expect(notices(w, w.admin)).toEqual([]);
    expect(messages(w, w.rep)).toMatchObject([{ kind: "password", href: "/account", body: "أُنشئت كلمة مرور لحسابك في AEGIS من Phoenix الساعة 10:00. إن لم تكن أنت من فعل ذلك، فأبلغ الجودة فورًا." }]);
    expect(messages(w, w.dm)).toMatchObject([{ kind: "team", href: "/" }]);
    // The name of the person is in AEGIS, and never in what goes out to Phoenix.
    expect(messages(w, w.dm)[0].body).not.toContain("Ahmed");
    expect(forPhoenix(w.db, NOW + 1000).messages.map((m) => [m.hrId, m.urgent])).toEqual([["T-08", true], ["T-07", false]]);
    // Whoever chose it may have opened both to hide them: they are given all the same.
    w.db.prepare("UPDATE messages SET opened_at = ?").run(new Date(NOW + 2000).toISOString());
    expect(forPhoenix(w.db, NOW + 3000).messages).toHaveLength(2);
    const lines = [w.rep, w.dm].map((u) => todoFor(w.db, w.fresh(u), TODAY).find((i) => /password/.test(i.title))!.module);
    expect(lines).toEqual(["Access", "Access"]);
  });

  it("AC-17 with no line manager here, the administrators are told instead", async () => {
    const w = await opened();
    await setPasswordFromPhoenix(w.db, enterFromPhoenix(w.db, ticket("T-07"), key, NOW).pass, NEW, NOW);
    for (const a of [w.admin, w.admin2]) expect(notices(w, a)).toContain("A password was set from Phoenix: Laila Mansour");
  });

  it("AC-17 a forgotten password is chosen again: every open session ends, and a code still waiting is withdrawn", async () => {
    const w = await opened();
    await givePassword(w, w.rep);
    const session = createSession(w.db, w.rep.id, "full", NOW);
    issueSetupCode(w.db, w.admin, w.rep.id, NOW);
    const { pass } = enterFromPhoenix(w.db, ticket("T-08"), key, NOW);
    // Coming in signs nobody in, and changes nothing yet.
    expect(sessionUser(w.db, session, NOW)!.id).toBe(w.rep.id);
    await setPasswordFromPhoenix(w.db, pass, NEW, NOW);
    expect(sessionUser(w.db, session, NOW)).toBeNull();
    expect(w.db.prepare("SELECT 1 FROM setup_codes WHERE user_id = ?").get(w.rep.id)).toBeUndefined();
    expect(await signIn(w.db, "T-08", PASSWORD)).toMatchObject({ ok: false });
    expect(lastAuditOf(w.db, "Password set").summary).toContain("chose a new password from Phoenix");
  });
});

describe("who may not come in this way (AC-17, AC-04)", () => {
  it("AC-17 only a ticket Phoenix signed is taken: not another key, not a changed one, not an old one, not one for something else", async () => {
    const w = await opened();
    const good = ticket("T-08");
    const [payload, signature] = good.split(".");
    const forged = Buffer.from(JSON.stringify({ ...(JSON.parse(Buffer.from(payload, "base64url").toString()) as Ticket), hr: "T-04" })).toString("base64url");
    const iat = Math.floor(NOW / 1000);
    const bad: [string, string][] = [
      ["another key", ticket("T-08", {}, generateKeyPairSync("ed25519").privateKey)], ["the name changed", `${forged}.${signature}`], ["no signature", payload], ["an empty one", ""], ["words", "let me in"],
      ["signed for something else", ticket("T-08", {}, pair.privateKey, "")], ["for another system", ticket("T-08", { aud: "pharos" })], ["ended", ticket("T-08", { iat: iat - 200, exp: iat - 80 })],
      ["good for too long", ticket("T-08", { exp: iat + 3600 })], ["not yet", ticket("T-08", { iat: iat + 90, exp: iat + 200 })], ["ends before it starts", ticket("T-08", { iat, exp: iat - 1 })],
      ["no mark of its own", ticket("T-08", { jti: "short" })], ["confirmed by nothing", ticket("T-08", { by: "session" })], ["confirmed by a passkey", ticket("T-08", { by: "passkey" })], ["no person", ticket("")], ["a list of people", ticket("T-08", { hr: ["T-08"] })],
    ];
    for (const [why, t] of bad) {
      expect(readTicket(t, key, NOW), why).toBeNull();
      expect(() => enterFromPhoenix(w.db, t, key, NOW), why).toThrow(ENDED);
    }
    expect(w.db.prepare("SELECT 1 FROM phoenix_entries").get()).toBeUndefined();
    // Anybody can send such a thing, so the trail keeps it once an hour and is not filled by it.
    const refused = () => auditActions(w.db).filter((a) => a === "Way in from Phoenix refused").length;
    expect(refused()).toBe(1);
    expect(() => enterFromPhoenix(w.db, "again", key, NOW + 3_700_000)).toThrow(ENDED);
    expect(refused()).toBe(2);
    expect(enterFromPhoenix(w.db, good, key, NOW).user.id).toBe(w.rep.id);
  });

  it("AC-17 until the key of Phoenix is set, the way is closed", async () => {
    const w = await opened();
    for (const v of ["", " ", "too short", `${PUBLIC}=`, `${PUBLIC}A`]) expect(phoenixKey(v), v).toBeNull();
    expect(() => enterFromPhoenix(w.db, ticket("T-08"), null, NOW)).toThrow(ENDED);
    expect(lastAuditOf(w.db, "Way in from Phoenix refused").summary).toContain("the key of Phoenix is not set");
  });

  it("AC-17 a ticket opens the way once, and its pass sets one password, within fifteen minutes", async () => {
    const w = await opened();
    const t = ticket("T-08");
    const { pass } = enterFromPhoenix(w.db, t, key, NOW);
    expect(() => enterFromPhoenix(w.db, t, key, NOW + 1000)).toThrow(ENDED);
    expect(lastAuditOf(w.db, "Way in from Phoenix refused")).toMatchObject({ entity_ref: "Ahmed Samir", summary: "A way in from Phoenix was refused: the ticket was already used." });
    await expect(setPasswordFromPhoenix(w.db, pass, "short", NOW)).rejects.toThrow(/at least/);
    // Two requests with one pass: one of them sets the password.
    const both = await Promise.allSettled([setPasswordFromPhoenix(w.db, pass, NEW, NOW), setPasswordFromPhoenix(w.db, pass, `${NEW} of someone else`, NOW)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(auditActions(w.db).filter((a) => a === "Password set")).toHaveLength(1);
    expect(holderOfPass(w.db, pass, NOW)).toBeNull();
    const second = enterFromPhoenix(w.db, ticket("T-08"), key, NOW).pass;
    expect(holderOfPass(w.db, second, NOW + PASS_MINUTES * 60_000 + 1)).toBeNull();
    await expect(setPasswordFromPhoenix(w.db, second, NEW, NOW + PASS_MINUTES * 60_000 + 1)).rejects.toThrow(ENDED);
    expect(() => w.db.exec("UPDATE phoenix_entries SET used_at = NULL")).toThrow(/never changed/);
    expect(() => w.db.exec("DELETE FROM phoenix_entries")).toThrow(/never deleted/);
  });

  it("AC-17 AC-04 whoever approves, controls documents or administers AEGIS never comes in this way, even with a pass already in hand", async () => {
    const w = await opened();
    chooseWho(w.db, w.admin, [EVERYONE]);
    for (const u of [w.admin, w.admin2, w.controller, w.approver]) expect(() => enterFromPhoenix(w.db, ticket(u.hr_id), key, NOW), u.name).toThrow(/set-up code from a System Administrator and an authenticator/);
    // The Inspector reads every record, and a QA delegate decides batches: a code, not Phoenix.
    w.db.prepare("INSERT INTO br_delegates (user_id, letter, named_at, named_by) VALUES (?, 'Letter QA-7 of December', ?, ?)").run(w.reviewer.id, new Date(NOW).toISOString(), w.approver.id);
    for (const u of [w.inspector, w.reviewer]) expect(() => enterFromPhoenix(w.db, ticket(u.hr_id), key, NOW), u.name).toThrow("Your role sets its password with a set-up code from a System Administrator, not from Phoenix.");
    expect(forPhoenix(w.db, NOW).people.filter((p) => !p.mayChoose).map((p) => p.hrId).sort()).toEqual(["T-01", "T-02", "T-03", "T-04", "T-05", "T-10"]);
    const { pass } = enterFromPhoenix(w.db, ticket("T-08"), key, NOW);
    grantRole(w.db, w.admin, w.rep.id, "quality_approver", "Promoted meanwhile.");
    expect(holderOfPass(w.db, pass, NOW)).toBeNull();
    await expect(setPasswordFromPhoenix(w.db, pass, NEW, NOW)).rejects.toThrow(ENDED);
    expect(getUser(w.db, w.rep.id)!.has_password).toBeFalsy();
  });

  it("AC-17 MS-04 not someone AEGIS is not open to, nor a locked account, nor one that is closed, nor someone AEGIS does not know", async () => {
    const w = await opened();
    expect(() => enterFromPhoenix(w.db, ticket("T-06"), key, NOW)).toThrow("AEGIS is not open to you from Phoenix yet.");
    w.db.prepare("UPDATE users SET locked = 1 WHERE id = ?").run(w.rep.id);
    expect(() => enterFromPhoenix(w.db, ticket("T-08"), key, NOW)).toThrow(/locked after wrong passwords/);
    const { pass } = enterFromPhoenix(w.db, ticket("T-09"), key, NOW);
    // The administrator closes AEGIS to that team while the page is open, then opens it again.
    chooseWho(w.db, w.admin, []);
    expect(holderOfPass(w.db, pass, NOW)).toBeNull();
    chooseWho(w.db, w.admin, [teamOf(w.dm.hr_id)]);
    expect(holderOfPass(w.db, pass, NOW)!.user.id).toBe(w.rep2.id);
    disableUser(w.db, actorOf(w.admin), w.rep2.id, TODAY, "Left the company.");
    expect(holderOfPass(w.db, pass, NOW)).toBeNull();
    // Both of these say the same thing: nobody learns from it which HR ids exist.
    expect(() => enterFromPhoenix(w.db, ticket("T-09"), key, NOW)).toThrow(ENDED);
    expect(() => enterFromPhoenix(w.db, ticket("T-99"), key, NOW)).toThrow(ENDED);
    // A ticket Phoenix signed for someone AEGIS has not read yet has a line of its own, and no refusal is written twice in an hour.
    expect(lastAuditOf(w.db, "Way in from Phoenix refused")).toMatchObject({ entity: "security", entity_ref: "T-99", summary: "A way in from Phoenix was refused: Phoenix signed it, and no account in AEGIS has this HR id. Read the staff list." });
    const refused = () => auditActions(w.db).filter((a) => a === "Way in from Phoenix refused").length;
    const before = refused();
    for (let i = 0; i < 5; i += 1) for (const hr of ["T-99", "T-06"]) expect(() => enterFromPhoenix(w.db, ticket(hr), key, NOW + i * 1000)).toThrow();
    expect(refused()).toBe(before);
    expect(() => enterFromPhoenix(w.db, ticket("T-06", { iat: Math.floor(NOW / 1000) + 3700, exp: Math.floor(NOW / 1000) + 3800 }), key, NOW + 3_700_000)).toThrow(/not open to you/);
    expect(refused()).toBe(before + 1);
  });

  it("AC-17 a password that was set, however it was, closes every ticket still open for the person", async () => {
    const w = await opened();
    const [first, second] = [1, 2].map(() => enterFromPhoenix(w.db, ticket("T-08"), key, NOW).pass);
    await setPasswordFromPhoenix(w.db, first, NEW, NOW);
    expect(holderOfPass(w.db, second, NOW)).toBeNull();
    const third = enterFromPhoenix(w.db, ticket("T-08"), key, NOW).pass;
    await givePassword(w, w.rep, PASSWORD, NOW);
    expect(holderOfPass(w.db, third, NOW)).toBeNull();
    const fourth = enterFromPhoenix(w.db, ticket("T-08"), key, NOW).pass;
    await changeOwnPassword(w.db, w.fresh(w.rep), PASSWORD, "another passphrase of my own", "a session of the test", NOW);
    expect(holderOfPass(w.db, fourth, NOW)).toBeNull();
  });
});

describe("the pages of it (AC-17)", () => {
  it("AC-17 the ticket is spent by the page, a pass no script can read takes its place, and the password signs nobody in", async () => {
    const w = await opened();
    vi.stubEnv("AEGIS_PHOENIX_KEY", PUBLIC);
    const iat = Math.floor(Date.now() / 1000);
    expect(await sent(fromPhoenixAction("nothing of Phoenix"))).toBe(ENDED);
    expect(await sent(fromPhoenixAction(undefined as unknown as string))).toBe(ENDED);
    // What it says in Arabic is what it says in English: Quality is not sent back to Phoenix.
    for (const [who, ar] of [["T-08x", "انتهت صلاحية هذه الصفحة. افتح AEGIS مرة أخرى من Phoenix."], [w.controller.hr_id, "صلاحيتك تحتاج رمزًا من مسؤول النظام وتطبيق المصادقة، وليس من Phoenix."]]) expect(await fromPhoenixAction(ticket(who, { iat, exp: iat + 60 }))).toMatchObject({ ar });
    expect(browser.jar.size).toBe(0);
    expect(await sent(fromPhoenixAction(ticket("T-08", { iat, exp: iat + 60 })))).toBe(`to ${PHOENIX_PATH}/password`);
    expect(browser.jar.get(PHOENIX_COOKIE)).toMatchObject({ httpOnly: true, sameSite: "strict", path: PHOENIX_PATH, maxAge: PASS_MINUTES * 60 });
    expect(browser.jar.has(SESSION_COOKIE)).toBe(false);

    const { default: Page } = await import("../app/set-up/phoenix/password/page.tsx");
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain("Ahmed Samir");
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("كلمة المرور هذه لـ AEGIS وحده، وهي توقيعك على ما تقرؤه.");

    const form = (password: string, again: string) => Object.entries({ password, again }).reduce((f, [k, v]) => (f.set(k, v), f), new FormData());
    expect(await sent(phoenixPasswordAction(null, form(NEW, `${NEW}!`)))).toBe("كلمتا المرور غير متطابقتين.");
    // Somebody else was signed in on this browser: their session does not go on under the new password.
    browser.jar.set(SESSION_COOKIE, { value: createSession(w.db, w.dm.id, "full") });
    expect(await sent(phoenixPasswordAction(null, form(NEW, NEW)))).toBe("to /sign-in?ready=1");
    expect(browser.jar.has(PHOENIX_COOKIE)).toBe(false);
    expect(browser.jar.has(SESSION_COOKIE)).toBe(false);
    expect(auditActions(w.db)).not.toContain("Signed in");
    const { default: SignIn } = await import("../app/sign-in/page.tsx");
    const next = renderToStaticMarkup(await SignIn({ searchParams: Promise.resolve({ ready: "1" }) } as never));
    expect(next).toContain("كلمة مرورك جاهزة. سجّل الدخول بها الآن.");
    expect(await signIn(w.db, "T-08", NEW)).toMatchObject({ ok: true });
    vi.unstubAllEnvs();
  });

  it("AC-17 with no pass the page of the password leads back, and the action refuses", async () => {
    await opened();
    const { default: Page } = await import("../app/set-up/phoenix/password/page.tsx");
    expect(await sent(Page() as never)).toBe(`to ${PHOENIX_PATH}`);
    browser.jar.set(PHOENIX_COOKIE, { value: "made up" });
    expect(await sent(Page() as never)).toBe(`to ${PHOENIX_PATH}`);
    expect(await sent(phoenixPasswordAction(null, new FormData()))).toBe(ENDED);
  });

  it("AC-17 sign-in sends an employee to Phoenix once it is open there, and only to an address the host set", async () => {
    await opened();
    const { default: SignIn } = await import("../app/sign-in/page.tsx");
    const page = async (over: Record<string, string> = {}) => renderToStaticMarkup(await SignIn({ searchParams: Promise.resolve(over) } as never));
    vi.stubEnv("AEGIS_PHOENIX_URL", "");
    expect(await page()).toContain("Ask a System Administrator for a one-time set-up code");
    vi.stubEnv("AEGIS_PHOENIX_URL", "http://not-safe.example/aegis");
    expect(await page()).not.toContain("not-safe");
    vi.stubEnv("AEGIS_PHOENIX_URL", "https://phoenix.example.test/aegis");
    const html = await page();
    expect(html).toContain('href="https://phoenix.example.test/aegis"');
    expect(html).toContain("افتح AEGIS من Phoenix");
    expect(html).toContain('href="/set-up"');
    // A message read in Phoenix: nothing of the person's had ended.
    expect(await page({ open: "/m/7" })).toContain("what waits for you opens");
    expect(await page({ open: "/files/3/file" })).toContain("Your session ended");
    vi.unstubAllEnvs();
  });
});
