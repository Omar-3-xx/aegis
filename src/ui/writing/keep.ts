import { asRich, richFrom, type Rich, type RichKind } from "@/lib/rich";
import { beforeText, type KeptBefore } from "./before";
import type { TextSource, TextVersion } from "@/lib/sop-text";
import type { Held, Opened } from "@/lib/sop-writing";

/**
 * DC-36: no typed word is ever lost. While an author types, the words go to AEGIS three seconds after the last key, and to
 * this browser at once. This window asks to write, and says when it is closed; whoever opens the text meanwhile reads it.
 * There is nothing of the screen here: writing-page.tsx shows what this file tells it.
 */
export type Where = {
  /** "review": under review, open for reading until its writer asks to change it. "closed": it can no longer be written here. */
  mode: "opening" | "writing" | "reading" | "review" | "closed";
  by: Held | null;
  /** Where the last words typed are. */
  words: "none" | "typing" | "kept" | "browser" | "offline" | "signedOut" | "refused";
  /** What AEGIS answered, when it did not take them. */
  note: string;
  /** Something is written that no saved version has. */
  ahead: boolean;
  saving: boolean;
};
export type Offered = { at: number; text: Rich };
export type Saved = { saved: boolean; missing: string[]; version: number; versions: TextVersion[]; paper: string };
type Setup = {
  code: string;
  title: string;
  issueId: number;
  userId: number;
  kind: RichKind;
  status: "draft" | "in_review";
  opened: Pick<Opened, "revision" | "base" | "from" | "unsaved">;
  text: () => Rich;
  /** Shows a text that is newer than the one on the page. */
  load: (text: Rich) => void;
  tell: (where: Where) => void;
  say: (text: string) => void;
  /** Words this browser has and AEGIS has not, to be put back or left out by their author. */
  offer: (words: Offered | null) => void;
};
export type Keeper = {
  touch: () => void;
  /** Saves a version. It throws a sentence when it cannot, and gives nothing when there is no connection, which it has said. */
  save: (source?: TextSource) => Promise<Saved | null>;
  version: (no: number) => Promise<Rich>;
  sendPicture: (picture: Blob) => Promise<{ sha: string; width: number; height: number }>;
  /** Goes on writing here in place of another window, or of a person who stopped. */
  take: () => Promise<void>;
  /** Under review: the author means to change the text. */
  change: () => void;
  /** Asks AEGIS again: a session came back, or a connection. */
  again: () => void;
  /** Sends the last words now, before the page is left. */
  flush: () => Promise<void>;
  leaveOut: () => void;
  close: () => void;
};

/** How long after the last key, and at the latest, the words go to AEGIS; and to this browser. */
const QUIET = 3000, LATEST = 15_000, NEAR = 300;
/** Under review nothing is kept on the way, so the session is told at most this often that somebody types (AC-06). */
const PING = 4 * 60_000;
/** Away longer than this, another window or another person may be writing by now, so this one asks before a word is typed. */
const AWAY = 20_000;
/** What a browser still sends while its page closes. */
const LAST_WORDS = 60_000;

class Refused extends Error {
  readonly why: string;
  readonly by: Held | null;
  constructor(why: string, message: string, by: Held | null) {
    super(message);
    this.why = why;
    this.by = by;
  }
}

// ── The name of this window: the same after a reload, never the same in two windows ──

const TAB = "aegis:window";
let mine: Promise<string> | null = null;
const thisWindow = () => (mine ??= (async () => {
  const fresh = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  const own = (id: string) => new Promise<boolean>((ok) => {
    if (!navigator.locks) return ok(true);
    // Held for as long as this window is open: a window made by copying this one finds the name taken.
    navigator.locks.request(`aegis-window-${id}`, { ifAvailable: true }, (lock) => (ok(!!lock), lock ? new Promise<void>(() => undefined) : undefined)).catch(() => ok(true));
  });
  let id = "";
  try {
    id = sessionStorage.getItem(TAB) ?? "";
  } catch {
    // A browser that keeps nothing gives this window a new name each time.
  }
  if (!id || !(await own(id))) {
    id = fresh();
    await own(id);
    try {
      sessionStorage.setItem(TAB, id);
    } catch {
      // As above.
    }
  }
  return id;
})());

export function openKeeper(s: Setup): Keeper {
  const at = `/documents/${encodeURIComponent(s.code)}/write/words?issue=${s.issueId}&do=`;
  const near = `aegis:words:${s.issueId}:${s.userId}`, before = `aegis:sop-text:${s.issueId}`;
  const draft = s.status === "draft";
  let { revision, base } = s.opened, tab = "";
  let where: Where = { mode: "opening", by: null, words: "none", note: "", ahead: !!s.opened.unsaved || s.opened.from === "previous", saving: false };
  let dirty = false, busy: Promise<void> | null = null, asking: Promise<void> | null = null, sent = "", since = 0, fails = 0, asked = 0, closed = false, noStore = false, looked = false;
  let timer = 0, quick = 0;

  const tell = (now: Partial<Where>) => {
    where = { ...where, ...now };
    if (!closed) s.tell(where);
  };
  async function send<T>(what: string, body: object | Blob, keepalive = false): Promise<T> {
    const raw = body instanceof Blob;
    const r = await fetch(at + what, { method: "POST", headers: raw ? {} : { "Content-Type": "application/json" }, body: raw ? body : JSON.stringify(body), keepalive });
    const answer = await r.json().catch(() => null) as (T & { why?: string; message?: string; by?: Held }) | null;
    if (r.ok && answer) return answer;
    if (!answer?.why) throw new TypeError("no answer");
    throw new Refused(answer.why, answer.message ?? "AEGIS could not keep this.", answer.by ?? null);
  }

  // ── This browser's own copy ──
  type Near = { at: number; revision: number; base: string | null; text: Rich };
  const store = <T>(work: () => T, or: T): T => {
    try {
      return work();
    } catch {
      return or;
    }
  };
  const read = <T>(key: string) => store(() => JSON.parse(localStorage.getItem(key) ?? "null") as T | null, null);
  const forget = (key = near) => store(() => localStorage.removeItem(key), undefined);
  function jot() {
    clearTimeout(quick);
    quick = 0;
    if (!dirty) return;
    // Pictures are kept as they are put in, so a text is its words alone and always fits.
    noStore = !store(() => (localStorage.setItem(near, JSON.stringify({ at: Date.now(), revision, base, text: s.text() } satisfies Near)), true), false);
  }
  /** Words of last time that never reached AEGIS: put back when nothing else was written since, else offered. */
  function look() {
    looked = true;
    const now = JSON.stringify(s.text()), kept = read<Near>(near);
    if (kept?.text) {
      if (JSON.stringify(kept.text) === now) return forget();
      if (draft && kept.revision === revision && kept.base === base) {
        s.load(kept.text);
        dirty = true;
        tell({ ahead: true, words: "typing" });
        s.say("The last words you typed here are back.");
        return void keep();
      }
      return s.offer(kept);
    }
    const old = read<KeptBefore>(before);
    if (!old?.text) return;
    const text = store(() => asRich(richFrom(beforeText(old), s.kind, s.title)), null);
    if (text && JSON.stringify(text) !== now) s.offer({ at: old.at, text });
    else forget(before);
  }

  // ── The words go to AEGIS ──
  const later = (ms: number) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void keep(), ms);
  };
  function keep(): Promise<void> {
    clearTimeout(timer);
    if (busy) return busy.then(() => (dirty ? keep() : undefined));
    if (!dirty || !draft || where.mode !== "writing" || closed) return Promise.resolve();
    // The last message may have arrived and its answer not. AEGIS is asked what it has before more is sent.
    if (where.words === "offline") return ask().then(() => (where.words === "offline" ? undefined : keep()));
    dirty = false;
    since = 0;
    const text = s.text();
    sent = JSON.stringify(text);
    busy = send<{ revision: number }>("keep", { tab, revision, text }).then((r) => {
      revision = r.revision;
      asked = Date.now();
      fails = 0;
      if (dirty) jot();
      else {
        forget();
        noStore = false;
        tell({ words: "kept", note: "" });
      }
    }, (error) => {
      dirty = true;
      jot();
      wrong(error);
    }).finally(() => (busy = null));
    return busy;
  }
  function wrong(error: unknown) {
    if (!(error instanceof Refused)) {
      tell({ words: "offline", note: "" });
      later(Math.min(30_000, 5000 * 2 ** fails++));
    } else if (error.why === "held") tell({ mode: "reading", by: error.by, words: "browser", note: error.message });
    else if (error.why === "behind") void ask();
    else if (error.why === "moved") tell({ mode: "closed", words: dirty ? "browser" : where.words, note: error.message });
    else tell({ words: error.why === "signedOut" ? "signedOut" : "refused", note: error.message });
  }

  // ── Who writes ──
  function ask(): Promise<void> {
    return (asking ??= (async () => {
      try {
        tab ||= await thisWindow();
        await busy;
        const r = await send<{ held: Held | null; revision: number; status: string; latest: Opened | null }>("hold", { tab, revision, base });
        if (closed) return;
        asked = Date.now();
        fails = 0;
        if (r.status !== s.status) return wrong(new Refused("moved", `${s.code} moved on while this page was open. Load the page again.`, null));
        const was = where.mode;
        if (r.latest) {
          const same = JSON.stringify(r.latest.text);
          // An answer that never reached this window: AEGIS has the words this window sent last.
          const own = same === sent;
          if (!own && dirty) {
            jot();
            dirty = false;
            looked = false;
          }
          revision = r.latest.revision;
          base = r.latest.base;
          if (!own && same !== JSON.stringify(s.text())) s.load(r.latest.text);
          tell({ ahead: !!r.latest.unsaved || r.latest.from === "previous" || dirty });
        }
        tell({ mode: r.held ? "reading" : draft ? "writing" : was === "writing" ? "writing" : "review", by: r.held, note: "", words: dirty ? "typing" : where.words === "none" ? "none" : draft ? "kept" : where.words });
        if (was === "reading" && !r.held) s.say("The text is free. You can write here now.");
        if (!r.held && !looked) look();
        if (dirty) later(200);
      } catch (error) {
        if (closed) return;
        wrong(error);
        // Nobody could be asked, so nothing is written over anybody: the page is read until AEGIS answers.
        if (where.mode === "opening") {
          tell({ mode: "reading", by: null });
          timer = window.setTimeout(() => void ask(), 5000);
        }
      }
    })().finally(() => (asking = null)));
  }
  const back = () => {
    if (closed || document.visibilityState === "hidden") return;
    if (where.mode === "reading" || where.words === "offline" || where.words === "signedOut" || Date.now() - asked > AWAY) void ask();
  };
  /** The page closes: the last words go with the message that says so, when they are few enough for a browser to send. */
  const bye = () => {
    if (closed) return;
    jot();
    if (!draft || where.mode !== "writing") return;
    const body = JSON.stringify(dirty ? { tab, revision, text: s.text() } : { tab });
    const small = new Blob([body]).size < LAST_WORDS;
    void fetch(`${at}leave`, { method: "POST", headers: { "Content-Type": "application/json" }, body: small ? body : JSON.stringify({ tab }), keepalive: true }).catch(() => undefined);
  };
  const shown = (e: PageTransitionEvent) => {
    if (e.persisted) void ask();
  };
  const warn = (e: BeforeUnloadEvent) => {
    if (dirty && (jot(), noStore)) e.preventDefault();
  };
  addEventListener("focus", back);
  document.addEventListener("visibilitychange", back);
  addEventListener("pagehide", bye);
  addEventListener("pageshow", shown);
  addEventListener("beforeunload", warn);
  void ask();

  return {
    touch() {
      dirty = true;
      since ||= Date.now();
      quick ||= window.setTimeout(jot, NEAR);
      // What keeps the words from AEGIS stays on the screen until it is over.
      const cut = where.words === "offline" || where.words === "signedOut";
      if (!where.ahead || (!cut && where.words !== "typing")) tell(cut ? { ahead: true } : { words: draft ? "typing" : "browser", ahead: true, note: "" });
      if (draft) {
        if (where.words !== "offline") later(Math.max(0, Math.min(QUIET, since + LATEST - Date.now())));
      } else if (Date.now() - asked > PING) void ask();
    },
    async save(source) {
      tell({ saving: true });
      try {
        await busy;
        clearTimeout(timer);
        if (where.words === "offline") {
          await ask();
          if ((where as Where).words === "offline") throw new TypeError("no answer");
          clearTimeout(timer);
        }
        const text = s.text();
        dirty = false;
        sent = JSON.stringify(text);
        const r = await send<Saved & { sha256: string; revision: number }>("save", { tab, revision, base, text, source });
        revision = r.revision;
        base = r.sha256;
        asked = Date.now();
        if (dirty) later(QUIET);
        else forget();
        forget(before);
        tell({ words: dirty ? "typing" : "kept", ahead: dirty, note: "" });
        return r;
      } catch (error) {
        dirty = true;
        jot();
        if (draft && !(error instanceof Refused)) {
          wrong(error);
          s.say("No version was saved: there is no connection. Press Save again when it is back.");
          return null;
        }
        if (error instanceof Refused && error.why !== "refused") wrong(error);
        else if (draft) later(QUIET);
        throw new Error(error instanceof Refused ? error.message : "This could not be saved just now: AEGIS did not answer. What you wrote is kept in this browser.");
      } finally {
        tell({ saving: false });
      }
    },
    async version(no) {
      return (await send<{ text: Rich }>("version", { no })).text;
    },
    async sendPicture(picture) {
      try {
        return await send("picture", picture);
      } catch (error) {
        throw new Error(error instanceof Refused ? error.message : "The picture did not reach AEGIS. Check the connection and put it in again.");
      }
    },
    async take() {
      try {
        await send("take", { tab });
        await ask();
      } catch (error) {
        if (error instanceof Refused && error.why === "held") tell({ by: error.by });
        s.say(error instanceof Refused ? error.message : "AEGIS did not answer. Try again in a moment.");
      }
    },
    change() {
      if (where.mode === "review") tell({ mode: "writing" });
    },
    again: () => void ask(),
    flush: () => keep(),
    leaveOut() {
      forget();
      forget(before);
      s.offer(null);
    },
    close() {
      const last = dirty && draft && where.mode === "writing" ? s.text() : null, writing = draft && where.mode === "writing";
      jot();
      closed = true;
      clearTimeout(timer);
      removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
      removeEventListener("pagehide", bye);
      removeEventListener("pageshow", shown);
      removeEventListener("beforeunload", warn);
      if (writing) void (async () => {
        await busy;
        try {
          if (last) {
            await send("keep", { tab, revision, text: last });
            forget();
          }
        } catch {
          // They stay in this browser, and are put back when the page opens again.
        }
        await send("leave", { tab }).catch(() => undefined);
      })();
    },
  };
}
