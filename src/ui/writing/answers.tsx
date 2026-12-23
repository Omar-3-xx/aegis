"use client";

import { useEffect, useRef, useState } from "react";
import type { Span } from "@/lib/lines";
import type { Note } from "@/lib/review-notes";
import { answerNoteAction } from "../../../app/(app)/documents/[code]/review/actions";
import { By, type Card } from "./cards";
import type { Mark } from "./marks";

/**
 * DC-41: the comments that came back, each beside its line on the page its author changes. One press says it is changed;
 * a comment that is not followed is answered with the reason. The document goes back once every one is answered.
 */
export type Placed = Note & { at: Span | null };
export type CameBack = {
  notes: Placed[];
  /** What a reviewer wrote about the whole of it in the box of their answer. */
  boxes: { id: number; by: string; words: string }[];
  /** The other documents that travel with it, with the comments still to answer in each. */
  others: { code: string; href: string; left: number }[];
  /** Who reads it again. */
  names: string;
  /** Sending back is done once, from the document the others travel with. */
  back: { code: string; issueId: number; needsReply: boolean } | null;
  /** Where it is sent from, when it is not here. */
  from: string | null;
};
type Kind = "changed" | "no_change";
const keyOf = (id: number) => `n${id}`;
const kept = (id: number) => `aegis:answer:${id}`;

export function useAnswers(came: CameBack | null, now: (key: string) => string | null, tell: (text: string) => void) {
  const [notes, setNotes] = useState(came?.notes ?? []), [on, choose] = useState<string | null>(null);
  const [writing, setWriting] = useState<{ id: number; kind: Kind; ask: string } | null>(null), [busy, setBusy] = useState(0), [bad, setBad] = useState<{ id: number; why: string } | null>(null);
  const left = notes.filter((n) => !n.answer);

  async function answer(n: Placed, kind: Kind, words: string): Promise<void> {
    setBusy(n.id);
    setBad(null);
    try {
      const r = await answerNoteAction(n.id, kind, words);
      if (!r.ok) return setBad({ id: n.id, why: r.message });
      setNotes((all) => all.map((x) => (x.id === n.id ? { ...x, answer: r.value.answer } : x)));
      setWriting(null);
      forget(n.id);
      if (left.length === 1 && left[0].id === n.id) tell("Every comment here is answered.");
    } catch {
      setBad({ id: n.id, why: "AEGIS did not answer, so this is not saved yet. Press it again in a moment." });
    } finally {
      setBusy(0);
    }
  }
  /** A line that still says what it said is not a change a reviewer can find, so its author says where the change is. */
  function changed(n: Placed) {
    const says = n.at ? now(keyOf(n.id)) : null;
    if (says !== null && says === n.said) return setWriting({ id: n.id, kind: "changed", ask: "This line still says what it said. Where is the change?" });
    void answer(n, "changed", n.answer?.kind === "changed" ? n.answer.words : "");
  }

  const cards: Card[] = [
    ...(came?.boxes ?? []).map((b): Card => ({
      id: `b${b.id}`, tone: "done",
      node: <><By name={b.by} state="On the whole document" /><p className="nt-words" dir="auto">{b.words}</p></>,
    })),
    ...notes.map((n): Card => ({
      id: keyOf(n.id), tone: n.answer ? "done" : "open",
      node: (
        <One
          n={n} on={on === keyOf(n.id)} busy={busy === n.id} bad={bad?.id === n.id ? bad.why : ""} writing={writing?.id === n.id ? writing : null}
          changed={() => changed(n)} write={(kind, ask) => setWriting({ id: n.id, kind, ask })} stop={() => setWriting(null)} answer={(kind, words) => void answer(n, kind, words)}
        />
      ),
    })),
  ];
  const marks: Mark[] = notes.flatMap((n) => (n.at ? [{ id: keyOf(n.id), ...n.at }] : []));
  return { cards, marks, on, choose, left: left.map((n) => keyOf(n.id)), count: notes.length };
}

function One({ n, on, busy, bad, writing, changed, write, stop, answer }: {
  n: Placed; on: boolean; busy: boolean; bad: string; writing: { kind: Kind; ask: string } | null;
  changed: () => void; write: (kind: Kind, ask: string) => void; stop: () => void; answer: (kind: Kind, words: string) => void;
}) {
  const because = () => write("no_change", "Why it is not changed");
  return (
    <>
      <By name={n.reviewer} state={n.answer ? (n.answer.kind === "changed" ? "Changed" : "Not changed") : <i className="to">To answer</i>} />
      <p className="nt-said">{n.place ? `${n.place}: ${n.said}` : "On the whole document"}</p>
      <p className="nt-words" dir="auto" tabIndex={0}>{n.comment}</p>
      {writing ? (
        <Because key={writing.kind} id={n.id} ask={writing.ask} first={n.answer?.kind === writing.kind ? n.answer.words : ""} must={writing.kind === "no_change" || writing.ask.includes("Where")} busy={busy} save={(words) => answer(writing.kind, words)} stop={stop} />
      ) : n.answer ? (
        <>
          {n.answer.words ? (
            <div className="nt-answer">
              <By name={n.answer.by} />
              <p className="nt-words" dir="auto">{n.answer.words}</p>
            </div>
          ) : null}
          {on ? (
            <p className="nt-acts">
              {n.answer.kind === "changed" ? (
                <>
                  <button type="button" className="wp-act" onClick={() => write("changed", "What you changed")}>{n.answer.words ? "Change these words" : "Say what you changed"}</button>
                  <button type="button" className="wp-act" onClick={because}>No change, because…</button>
                </>
              ) : (
                <>
                  <button type="button" className="wp-act" onClick={because}>Change the reason</button>
                  <button type="button" className="wp-act" disabled={busy} onClick={changed}>Changed</button>
                </>
              )}
            </p>
          ) : null}
        </>
      ) : (
        <p className="nt-acts">
          <button type="button" className="wp-act wp-go" disabled={busy} aria-busy={busy} onClick={changed}>{busy ? "Saving…" : "Changed"}</button>
          <button type="button" className="wp-act" disabled={busy} onClick={because}>No change, because…</button>
        </p>
      )}
      {bad ? <p className="nt-bad" role="alert">{bad}</p> : null}
    </>
  );
}

const forget = (id: number) => {
  try {
    localStorage.removeItem(kept(id));
  } catch {
    // This browser keeps nothing.
  }
};
/** The author's words beside a comment. This browser keeps them until they are saved. */
function Because({ id, ask, first, must, busy, save, stop }: { id: number; ask: string; first: string; must: boolean; busy: boolean; save: (words: string) => void; stop: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [words, setWords] = useState(() => {
    try {
      return localStorage.getItem(kept(id)) ?? first;
    } catch {
      return first;
    }
  });
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
  }, []);
  const write = (now: string) => {
    setWords(now);
    try {
      localStorage.setItem(kept(id), now);
    } catch {
      // The words are on the page until they are saved.
    }
  };
  const can = !busy && (!must || words.trim().length >= 5);
  return (
    <div className="nt-answer">
      <label>
        <span>{ask}</span>
        <textarea
          ref={box} rows={2} maxLength={4000} dir="auto" value={words} onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && can) (e.preventDefault(), save(words.trim()));
            else if (e.key === "Escape") (e.preventDefault(), stop());
          }}
        />
      </label>
      <p className="nt-acts">
        <button type="button" className="wp-act wp-go" disabled={!can} aria-busy={busy} onClick={() => save(words.trim())}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className="wp-act" onClick={() => (forget(id), stop())}>Leave it</button>
      </p>
    </div>
  );
}
