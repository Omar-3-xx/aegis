import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rich } from "../src/lib/rich.ts";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";
import type { Keeper, Offered, Where } from "../src/ui/writing/keep.ts";

/**
 * DC-36, on the side of the browser: no typed word is lost. The page's own keeper (src/ui/writing/keep.ts) runs here
 * against the real address it writes to, in a browser made for the test: its windows, its store, its connection and its
 * clock. What is cut in the middle here is what is cut in life: the network, the session, the power, the other window.
 */
const server = vi.hoisted(() => ({ store: null as unknown as Db, user: null as User | null }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("../src/server/context.ts", () => ({ db: () => server.store, currentUser: async () => server.user }));

const { POST } = await import("../app/(app)/documents/[code]/write/words/route.ts");
const { createWithForms, requestSigned } = await import("../src/lib/pack.ts");
const { asRich, EMPTY_SOP_TEXT, plainOf, readRich, richFrom } = await import("../src/lib/rich.ts");
const { getIssue } = await import("../src/lib/documents.ts");
const { hold, keepWords, leave, openText, SILENT_MINUTES, takeOver, unsavedWords } = await import("../src/lib/sop-writing.ts");
const { makeWorld, TODAY } = await import("./helpers.ts");

type Win = {
  user: User; session: Map<string, string>; on: Record<string, ((e: unknown) => void)[]>; names: string[];
  text: Rich; where: Where; said: string[]; offered: Offered | null; loads: number; keeper: Keeper;
};
const SITE = "https://aegis.test";
let local: Map<string, string>, held: Set<string>, windows: Win[], opening: Win, sent: string[];
/** The connection: "gone" loses the question, "deaf" loses the answer. */
let net: "on" | "gone" | "deaf", signedOut: boolean;

const storage = (of: () => Map<string, string>) => ({
  getItem: (k: string) => of().get(k) ?? null, setItem: (k: string, v: string) => void of().set(k, v), removeItem: (k: string) => void of().delete(k),
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date(`${TODAY}T10:00:00+02:00`));
  local = new Map();
  held = new Set();
  windows = [];
  sent = [];
  net = "on";
  signedOut = false;
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("localStorage", storage(() => local));
  vi.stubGlobal("sessionStorage", storage(() => opening.session));
  const listen = (type: string, f: (e: unknown) => void) => void (opening.on[type] ??= []).push(f), stop = (type: string, f: unknown) => {
    for (const w of windows) w.on[type] = (w.on[type] ?? []).filter((x) => x !== f);
  };
  vi.stubGlobal("addEventListener", listen);
  vi.stubGlobal("removeEventListener", stop);
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: listen, removeEventListener: stop });
  vi.stubGlobal("navigator", { locks: { request: async (name: string, _o: object, f: (lock: object | null) => unknown) => {
    if (held.has(name)) return f(null);
    held.add(name);
    opening.names.push(name);
    return f({ name });
  } } });
  vi.stubGlobal("fetch", async (path: string, init: { headers: Record<string, string>; body: string }) => {
    const url = new URL(path, SITE), what = url.searchParams.get("do")!, tab = (JSON.parse(init.body) as { tab?: string }).tab;
    if (net === "gone") throw new TypeError("Failed to fetch");
    sent.push(what);
    server.user = signedOut ? null : (windows.find((w) => w.session.get("aegis:window") === tab)?.user ?? null);
    const answer = await POST(new Request(url, { method: "POST", headers: { ...init.headers, origin: SITE, "x-forwarded-host": "aegis.test" }, body: init.body }), { params: Promise.resolve({ code: url.pathname.split("/")[2] }) });
    if (net === "deaf") throw new TypeError("Failed to fetch");
    return answer;
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const saying = (words: string): Rich => asRich(richFrom({ ...EMPTY_SOP_TEXT, purpose: words }, "SOP"));
const purpose = (t: Rich | undefined) => (t ? plainOf(readRich(t, "SOP")).purpose : undefined);

async function sop() {
  const w = await makeWorld();
  server.store = w.db;
  const { document, issue } = createWithForms(w.db, w.controller, {
    type: "SOP", department: "QA", title: "Cold storage of samples", processOwner: "Quality Manager", retention: "standard", authorId: w.author.id, requestRef: requestSigned(TODAY, TODAY),
  }, []);
  const id = issue.id, author = w.author;
  /** What AEGIS has: the words nobody saved yet, else the saved ones. */
  const has = () => purpose(openText(w.db, author, id).text);
  /** Opens the page in a window, as the browser does: again in the same one, or in a new one. */
  async function open(user = author, session = new Map<string, string>()): Promise<Win> {
    const opened = openText(w.db, user, id);
    const win = (opening = { user, session, on: {}, names: [], text: opened.text, said: [], offered: null, loads: 0 } as unknown as Win);
    windows.push(win);
    vi.resetModules(); // each window runs its own copy of the page
    const { openKeeper } = await import("../src/ui/writing/keep.ts");
    win.keeper = openKeeper({
      code: document.code, title: document.title, issueId: id, userId: user.id, kind: "SOP", status: getIssue(w.db, id)!.status as "draft", opened,
      text: () => win.text, load: (t) => ((win.text = t), (win.loads += 1)), tell: (now) => (win.where = now), say: (t) => win.said.push(t), offer: (o) => (win.offered = o),
    });
    await pass(1);
    return win;
  }
  return { w, id, author, code: document.code, has, open };
}
const type = (win: Win, words: string) => {
  win.text = saying(words);
  win.keeper.touch();
};
const event = (win: Win, name: string, e: object = {}) => (win.on[name] ?? []).forEach((f) => f(e));
/** The page is gone: its last message is sent, then its clocks and its names go with it. */
async function goes(win: Win, how: "closed" | "killed" = "closed") {
  if (how === "closed") event(win, "pagehide");
  vi.clearAllTimers();
  await pass(0);
  win.names.forEach((n) => held.delete(n));
  windows = windows.filter((x) => x !== win);
}

describe("no typed word is lost, on the side of the browser (DC-36)", () => {
  it("DC-36 this browser has the words at once, and AEGIS three seconds after the last key, or fifteen at the latest", async () => {
    const s = await sop(), a = await s.open();
    expect(a.where).toMatchObject({ mode: "writing", words: "none", ahead: false });
    type(a, "To keep the samples cold.");
    expect(a.where).toMatchObject({ words: "typing", ahead: true });
    await pass(400);
    expect(purpose((JSON.parse([...local.values()][0]) as { text: Rich }).text)).toBe("To keep the samples cold.");
    expect(s.has()).toBe("");
    await pass(2700);
    expect(s.has()).toBe("To keep the samples cold.");
    expect([a.where.words, local.size]).toEqual(["kept", 0]);
    // Somebody who never stops typing is not kept waiting for a pause.
    for (let i = 1; i <= 16; i++) {
      type(a, `Word ${i}`);
      await pass(1000);
    }
    expect(s.has()).toBe("Word 15");
    await pass(3000);
    expect(s.has()).toBe("Word 16");
  });

  it("DC-36 a computer that stops in the middle loses nothing: the words are back when the page opens again, and reach AEGIS", async () => {
    const s = await sop(), a = await s.open();
    net = "gone";
    type(a, "Written while the connection was gone.");
    await pass(3100);
    expect(a.where).toMatchObject({ mode: "writing", words: "offline" });
    await goes(a, "killed");
    expect(s.has()).toBe("");
    net = "on";
    const b = await s.open(s.author, a.session);
    expect(purpose(b.text)).toBe("Written while the connection was gone.");
    expect(b.said).toEqual(["The last words you typed here are back."]);
    await pass(10);
    expect(s.has()).toBe("Written while the connection was gone.");
    expect(local.size).toBe(0);
  });

  it("DC-36 a connection that comes back takes the words by itself, and what was typed after an answer that got lost stays", async () => {
    const s = await sop(), a = await s.open();
    net = "deaf"; // AEGIS keeps the words, and this window never hears it
    type(a, "First.");
    await pass(3100);
    expect([s.has(), a.where.words]).toEqual(["First.", "offline"]);
    net = "gone";
    type(a, "First. Second.");
    await pass(20_000);
    expect(s.has()).toBe("First.");
    net = "on";
    await pass(60_000);
    expect([s.has(), purpose(a.text), a.where.words, a.loads, a.offered]).toEqual(["First. Second.", "First. Second.", "kept", 0, null]);
    // The same when it is the author who presses Save, before this window has tried again.
    net = "deaf";
    type(a, "First. Second. Third.");
    await pass(3100);
    type(a, "First. Second. Third. Fourth.");
    net = "on";
    expect(await a.keeper.save()).toMatchObject({ saved: true });
    expect([s.has(), purpose(a.text), a.where.words, a.where.ahead, a.loads, a.offered]).toEqual(["First. Second. Third. Fourth.", "First. Second. Third. Fourth.", "kept", false, 0, null]);
  });

  it("DC-36 a page closed on its last letter sends it with its goodbye, and the text is free at once", async () => {
    const s = await sop(), a = await s.open();
    type(a, "The last letter");
    await goes(a);
    expect(s.has()).toBe("The last letter");
    expect((s.w.db.prepare("SELECT tab FROM sop_drafts").get() as { tab: string | null }).tab).toBeNull();
    // The page of the document reads it before it shows itself: going back inside AEGIS waits for the same words.
    const b = await s.open(s.author, a.session);
    type(b, "Before going back");
    await b.keeper.flush();
    expect(s.has()).toBe("Before going back");
  });

  it("DC-36 words of a window that was left behind are offered to their author, and never written over somebody else's", async () => {
    const s = await sop(), a = await s.open(), other = "another-window-0000";
    net = "gone";
    type(a, "Mine, on the way home.");
    await pass(3100);
    vi.setSystemTime(Date.now() + SILENT_MINUTES * 60_000);
    const mona = s.w.controller, { revision } = takeOver(s.w.db, mona, s.id, other);
    keepWords(s.w.db, mona, s.id, { tab: other, revision, text: saying("Mona's.") });
    net = "on";
    event(a, "focus");
    await pass(10);
    expect(a.where).toMatchObject({ mode: "reading", by: { name: mona.name, mine: false } });
    expect(s.has()).toBe("Mona's.");
    leave(s.w.db, mona, s.id, { tab: other });
    event(a, "focus");
    await pass(10);
    expect(a.where.mode).toBe("writing");
    expect([purpose(a.text), purpose(a.offered?.text), s.has()]).toEqual(["Mona's.", "Mine, on the way home.", "Mona's."]);
    expect(a.said).toContain("The text is free. You can write here now.");
    // They stay in this browser until their author puts them back or leaves them out.
    await pass(30_000);
    expect(s.has()).toBe("Mona's.");
    expect(local.size).toBe(1);
    a.keeper.leaveOut();
    expect([local.size, a.offered]).toEqual([0, null]);
  });

  it("DC-36 when the session ends the words stay here and are sent after the next sign-in", async () => {
    const s = await sop(), a = await s.open();
    signedOut = true;
    type(a, "Typed after the session ended.");
    await pass(3100);
    expect(a.where).toMatchObject({ mode: "writing", words: "signedOut" });
    type(a, "Typed after the session ended. And on.");
    await pass(400);
    expect(a.where.words).toBe("signedOut");
    await expect(a.keeper.save()).rejects.toThrow("Your session has ended");
    signedOut = false;
    a.keeper.again();
    await pass(300);
    expect([s.has(), a.where.words]).toEqual(["Typed after the session ended. And on.", "kept"]);
  });

  it("DC-36 a second window reads, takes the text over when its author says so, and the first one is told", async () => {
    const s = await sop(), a = await s.open();
    type(a, "In the first window.");
    await pass(3100);
    // A window made by copying the first one carries its name; it takes another before it asks.
    const b = await s.open(s.author, new Map(a.session));
    expect(b.session.get("aegis:window")).not.toBe(a.session.get("aegis:window"));
    expect(b.where).toMatchObject({ mode: "reading", by: { mine: true } });
    await b.keeper.take();
    await pass(10);
    expect([b.where.mode, purpose(b.text)]).toEqual(["writing", "In the first window."]);
    type(a, "A word too late.");
    await pass(3100);
    expect(a.where).toMatchObject({ mode: "reading", words: "browser", note: `You went on writing ${s.code} in another window.` });
    expect(s.has()).toBe("In the first window.");
    // The same window, loaded again, keeps its name and goes on writing.
    const name = b.session.get("aegis:window");
    await goes(b);
    const c = await s.open(s.author, b.session);
    expect([c.session.get("aegis:window"), c.where.mode]).toEqual([name, "writing"]);
  });

  it("DC-36 a window that was away asks who writes before a word is typed in it", async () => {
    const s = await sop(), a = await s.open();
    sent.length = 0;
    await pass(5000);
    event(a, "focus");
    await pass(10);
    expect(sent).toEqual([]);
    leave(s.w.db, s.author, s.id, { tab: a.session.get("aegis:window") });
    const mona = "another-window-0000", o = hold(s.w.db, s.w.controller, s.id, mona, {});
    keepWords(s.w.db, s.w.controller, s.id, { tab: mona, revision: o.revision, text: saying("Mona's.") });
    await pass(20_000);
    event(a, "visibilitychange");
    await pass(10);
    expect(sent).toEqual(["hold"]);
    expect([a.where.mode, purpose(a.text)]).toEqual(["reading", "Mona's."]);
  });

  it("DC-36 what the boxes of before kept in this browser is offered on the new page, word for word", async () => {
    const s = await sop();
    local.set(`aegis:sop-text:${s.id}`, JSON.stringify({ at: Date.now(), text: { purpose: "From the boxes.", references: [] }, refs: "QAS001\nQAS002" }));
    const a = await s.open();
    expect(plainOf(readRich(a.offered!.text, "SOP"))).toMatchObject({ purpose: "From the boxes.", references: ["QAS001", "QAS002"] });
    expect(s.has()).toBe("");
  });

  it("DC-31 DC-36 under review nothing goes to AEGIS on the way: a change waits in this browser until it is saved", async () => {
    const s = await sop();
    s.w.db.prepare("UPDATE issues SET status = 'in_review' WHERE id = ?").run(s.id);
    const a = await s.open();
    expect(a.where.mode).toBe("review");
    a.keeper.change();
    sent.length = 0;
    type(a, "A change under review.");
    await pass(60_000);
    expect([sent, a.where.words, a.where.ahead]).toEqual([[], "browser", true]);
    // Typing keeps the session alive (AC-06), at most once in four minutes, and says nothing of the words.
    await pass(4 * 60_000);
    type(a, "A change under review, longer.");
    await pass(10);
    expect([sent, s.has()]).toEqual([["hold"], ""]);
    await goes(a);
    const b = await s.open(s.author, a.session);
    expect([b.where.mode, purpose(b.text), purpose(b.offered?.text)]).toEqual(["review", "", "A change under review, longer."]);
  });

  it("DC-36 AEGIS answers only its own page, and only somebody who may write the text", async () => {
    const s = await sop();
    const ask = async (user: User | null, origin: string | null, issue = s.id) => {
      server.user = user;
      const r = await POST(new Request(`${SITE}/documents/${s.code}/write/words?issue=${issue}&do=keep`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-host": "aegis.test", ...(origin ? { origin } : {}) }, body: JSON.stringify({ tab: "window-one-0000000", revision: 0, text: saying("Written from elsewhere.") }),
      }), { params: Promise.resolve({ code: s.code }) });
      return [r.status, ((await r.json()) as { why?: string }).why];
    };
    expect(await ask(s.author, "https://elsewhere.test")).toEqual([403, "refused"]);
    expect(await ask(s.author, null)).toEqual([403, "refused"]);
    expect(await ask(null, SITE)).toEqual([401, "signedOut"]);
    expect(await ask(s.w.rep, SITE)).toEqual([409, "moved"]);
    expect(await ask(s.author, SITE, s.id + 1)).toEqual([409, "moved"]);
    expect(s.has()).toBe("");
    expect(await ask(s.author, SITE)).toEqual([200, undefined]);
    expect(s.has()).toBe("Written from elsewhere.");
  });
});
