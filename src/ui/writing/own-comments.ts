import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { Say } from "@/lib/arabic";
import type { Note } from "@/lib/review-notes";
import { dropNoteAction, saveNoteAction } from "../../../app/(app)/documents/[code]/review/actions";
import { stillWritingAction } from "../../../app/(app)/documents/[code]/write/actions";
import type { Picked } from "./marks";

/**
 * DC-40: a reviewer's own comments while they write them. Each one is saved in AEGIS when its writer presses Save or goes on
 * to another line, and nobody else sees it before the review is sent. Until it is saved, this browser keeps its words, so a
 * lost connection or a closed page loses nothing.
 */
export type Mine = {
  key: string; id: number | null; from: number | null; to: number | null; place: string; said: string;
  /** What AEGIS has, and what is in the box now. */
  saved: string; words: string; busy: boolean; bad: string;
};
type Kept = Pick<Mine, "id" | "from" | "to" | "place" | "said" | "words"> & { text: string | null };
const PING = 4 * 60_000;

export function useMine({ issueId, userId, text, first, say }: { issueId: number; userId: number; text: string | null; first: Note[]; say: Say }) {
  const near = `aegis:comments:${issueId}:${userId}`;
  const list = useRef<Mine[] | null>(null), chains = useRef(new Map<string, Promise<boolean>>()), made = useRef(0), pinged = useRef(0);
  list.current ??= first.map((n) => ({ key: `s${n.id}`, id: n.id, from: n.from_pos, to: n.to_pos, place: n.place, said: n.said, saved: n.comment, words: n.comment, busy: false, bad: "" }));
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const [on, setOn] = useState<string | null>(null), open = useRef(on);
  open.current = on;

  const get = (key: string | null) => list.current!.find((m) => m.key === key);
  const dirty = (m: Mine) => !!m.words.trim() && m.words.trim() !== m.saved;
  const put = (next: Mine[]) => {
    list.current = next;
    try {
      const kept = next.filter(dirty).map((m): Kept => ({ id: m.id, from: m.from, to: m.to, place: m.place, said: m.said, words: m.words, text }));
      if (kept.length) localStorage.setItem(near, JSON.stringify(kept));
      else localStorage.removeItem(near);
    } catch {
      // A browser that keeps nothing: the words are on the page until they are saved.
    }
    draw();
  };
  const patch = (key: string, now: Partial<Mine>) => put(list.current!.map((m) => (m.key === key ? { ...m, ...now } : m)));
  const remove = (key: string) => put(list.current!.filter((m) => m.key !== key));

  async function send(key: string): Promise<boolean> {
    const m = get(key), words = m?.words.trim() ?? "";
    if (!m || (m.id !== null && words === m.saved)) return true;
    if (!words && m.id === null) return remove(key), true;
    if (words.length < 3) return patch(key, { bad: say("Write your comment first.", "اكتب ملاحظتك أولًا.") }), false;
    patch(key, { busy: true, bad: "" });
    try {
      const r = await saveNoteAction(issueId, m.id, { text, from: m.from, to: m.to, comment: words });
      if (!r.ok) return patch(key, { busy: false, bad: r.message }), false;
      patch(key, { id: r.value.id, from: r.value.from_pos, to: r.value.to_pos, place: r.value.place, said: r.value.said, saved: words, busy: false });
      // Something was typed while it was on its way.
      return (get(key)?.words.trim() ?? words) === words ? true : send(key);
    } catch {
      patch(key, { busy: false, bad: say("AEGIS did not answer. Your words are kept in this browser: press Save again in a moment.", "لا يوجد رد من AEGIS. كلامك محفوظ في هذا المتصفح: اضغط حفظ مرة أخرى بعد قليل.") });
      return false;
    }
  }
  /** One after the other for each comment, so a comment pressed twice is saved once. */
  const save = (key: string): Promise<boolean> => {
    const next = (chains.current.get(key) ?? Promise.resolve(true)).then(() => send(key));
    chains.current.set(key, next);
    return next;
  };
  /** Leaves the open comment: an empty one goes, one with new words is saved. */
  const settle = () => {
    const m = get(open.current);
    if (m) void save(m.key);
  };
  const choose = (key: string | null) => {
    if (key === open.current) return;
    settle();
    setOn(key);
  };
  const start = (at: Picked | null) => {
    const place = at ? { from: at.from, to: at.to, place: at.place, said: at.said } : { from: null, to: null, place: "", said: "" };
    const was = get(open.current);
    // Nothing is written in the open one yet: it goes to the place that was pressed now.
    if (was && was.id === null && !was.words.trim() && !was.busy) return patch(was.key, { ...place, bad: "" });
    const same = list.current!.find((m) => m.from === place.from && m.to === place.to && at);
    if (same) return choose(same.key);
    settle();
    const key = `n${(made.current += 1)}`;
    put([...list.current!, { key, id: null, ...place, saved: "", words: "", busy: false, bad: "" }]);
    setOn(key);
  };
  const write = (key: string, words: string) => {
    patch(key, { words, bad: "" });
    // Typing is activity: the session does not end in the middle of a long comment (AC-06).
    if (Date.now() - pinged.current > PING) {
      if (pinged.current) void stillWritingAction().catch(() => undefined);
      pinged.current = Date.now();
    }
  };
  const drop = async (key: string): Promise<string> => {
    await chains.current.get(key);
    const m = get(key);
    if (m?.id != null) {
      const r = await dropNoteAction(m.id).catch(() => null);
      if (!r?.ok) return r?.message ?? say("AEGIS did not answer, so it is not deleted. Try again in a moment.", "لا يوجد رد من AEGIS، فلم تُحذف الملاحظة. حاول مرة أخرى بعد قليل.");
    }
    if (open.current === key) setOn(null);
    remove(key);
    return "";
  };
  const flush = async (): Promise<boolean> => (await Promise.all(list.current!.map((m) => save(m.key)))).every(Boolean);
  const flushNow = useRef(flush);
  flushNow.current = flush;

  // Words of last time that never reached AEGIS come back, and are saved now.
  const restore = useCallback((): number => {
    let kept: Kept[] = [];
    try {
      kept = JSON.parse(localStorage.getItem(near) ?? "[]") as Kept[];
    } catch {
      // Nothing to read.
    }
    const next = [...list.current!];
    for (const k of kept) {
      const i = k.id === null ? -1 : next.findIndex((m) => m.id === k.id);
      if (i >= 0) next[i] = { ...next[i], words: k.words };
      else {
        // The text was changed since: the line may stand elsewhere, so the comment says itself where it was.
        const here = k.text === text || k.from === null;
        next.push({ key: `n${(made.current += 1)}`, id: null, from: here ? k.from : null, to: here ? k.to : null, place: here ? k.place : "", said: here ? k.said : "", saved: "", words: here ? k.words : `${k.place}, “${k.said}”: ${k.words}`, busy: false, bad: "" });
      }
    }
    if (kept.length) {
      put(next);
      void flushNow.current();
    }
    return kept.length;
  }, []);
  useEffect(() => () => void flushNow.current(), []);

  return { list: list.current, on, choose, start, write, save, drop, flush, restore };
}
