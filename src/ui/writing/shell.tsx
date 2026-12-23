"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Say } from "@/lib/arabic";
import type { Question, Seen } from "./editor";

/**
 * What the page a document is written on (DC-36) and the page it is reviewed on (DC-40) share: the whole window, its
 * messages, its questions, its list of sections and its foot.
 */

/** The rest of AEGIS waits behind this page: it takes no key and no press while the text is open. */
export function useWholeWindow(layer: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const others: HTMLElement[] = [], root = document.documentElement;
    for (let e: HTMLElement | null = layer.current; e && e !== document.body; e = e.parentElement)
      for (const s of e.parentElement!.children) if (s !== e && s instanceof HTMLElement && !s.inert && !["SCRIPT", "STYLE", "LINK"].includes(s.tagName)) others.push(s);
    for (const s of others) s.inert = true;
    root.classList.add("wp-open");
    return () => {
      for (const s of others) s.inert = false;
      root.classList.remove("wp-open");
    };
  }, [layer]);
}

/** One message at a time, for as long as it takes to read it. */
export function useToast(): [ReactNode, (text: string) => void] {
  const [toast, setToast] = useState("");
  const say = useCallback((text: string) => setToast(text), []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(""), Math.max(5200, toast.length * 75));
    return () => window.clearTimeout(t);
  }, [toast]);
  return [<div key="toast" className="wp-toast" role="status" dir="auto" hidden={!toast}>{toast}</div>, say];
}

/** A question over the page, with a box to write in when it asks for words. */
export type Asking = Question & { write?: { label: string; min: number } };
type Asked = Asking & { id: number; done: (yes: boolean, words: string) => void };
export function useAsk(): [ReactNode, (q: Question) => Promise<boolean>, (q: Asking) => Promise<string | null>] {
  const [asked, setAsked] = useState<Asked | null>(null), n = useRef(0);
  const ask = useCallback((q: Question) => new Promise<boolean>((done) => setAsked({ ...q, id: (n.current += 1), done })), []);
  const askWords = useCallback((q: Asking) => new Promise<string | null>((done) => setAsked({ ...q, id: (n.current += 1), done: (yes, words) => done(yes ? words : null) })), []);
  return [asked ? <Ask key={asked.id} q={asked} close={() => setAsked(null)} /> : null, ask, askWords];
}

/** Escape and the first button leave everything as it is; the dark button is the one that loses nothing. */
function Ask({ q, close }: { q: Asked; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [words, setWords] = useState("");
  useEffect(() => {
    if (!box.current?.open) box.current?.showModal();
  }, []);
  return (
    <dialog
      ref={box} className="wp-ask" aria-labelledby="wp-ask"
      onClose={() => {
        const yes = box.current?.returnValue === "yes";
        close();
        q.done(yes, words.trim());
      }}
    >
      <h2 id="wp-ask" dir="auto">{q.title}</h2>
      {q.text ? <p dir="auto">{q.text}</p> : null}
      {q.items?.length ? <ul>{q.items.map((t, i) => <li key={i} dir="auto">{t}</li>)}</ul> : null}
      {q.write ? (
        <label className="wp-field">
          <span dir="auto">{q.write.label}</span>
          <textarea rows={4} dir="auto" value={words} onChange={(e) => setWords(e.target.value)} />
        </label>
      ) : null}
      <div className="wp-row">
        {q.no ? <button type="button" className={q.go ? "wp-act" : "wp-act wp-go"} autoFocus={!q.write} onClick={() => box.current?.close("")}>{q.no}</button> : null}
        <button type="button" className={q.no && !q.go ? "wp-act" : "wp-act wp-go"} autoFocus={!q.no} disabled={!!q.write && words.trim().length < q.write.min} onClick={() => box.current?.close("yes")}>{q.yes}</button>
      </div>
    </dialog>
  );
}

/** The sections of the text, with the page each one starts on, or the comments that wait in it. */
export function Parts({ seen, label, go, counts }: { seen: Seen | null; label: string; go: (no: string) => void; counts?: Map<string, number> }) {
  return (
    <nav className="wp-parts" aria-label={label}>
      {seen?.parts.map((p) => {
        const n = counts?.get(p.no) ?? 0;
        return (
          <button key={`${p.no}${p.key}`} type="button" aria-current={p.no === seen.at ? "true" : undefined} onClick={() => go(p.no)}>
            <span className="n">{p.no}</span>
            <span>{p.name}</span>
            {n ? <b className="nt-n"><i aria-hidden="true" />{n}</b> : <span className="p">{p.page}</span>}
          </button>
        );
      })}
    </nav>
  );
}

/** The page the reader is on and its size, for as long as the pages are what is on the screen. */
export function Foot({ seen, zoom, say = (en) => en, children }: { seen: Seen | null; zoom: (by: 1 | -1 | 0) => void; say?: Say; children?: ReactNode }) {
  const smaller = say("Smaller", "تصغير"), larger = say("Larger", "تكبير");
  return (
    <footer className="wp-foot">
      {seen ? <span className="at" dir="auto">{say(`Page ${seen.page} of ${seen.pages}`, `صفحة ${seen.page} من ${seen.pages}`)}</span> : null}
      {children}
      <span className="sp" />
      {seen ? (
        <>
          <button type="button" aria-label={smaller} title={smaller} onClick={() => zoom(-1)}>−</button>
          <button type="button" title={say("Fit the page to the window", "ملء عرض الشاشة")} onClick={() => zoom(0)}>{`${seen.zoom}%`}</button>
          <button type="button" aria-label={larger} title={larger} onClick={() => zoom(1)}>+</button>
        </>
      ) : null}
    </footer>
  );
}
