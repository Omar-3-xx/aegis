"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Spot } from "./marks";

/**
 * DC-40, DC-41: the comments beside the paper, each at the height of its line and joined to it, in the look of the design the
 * owner approved on 22 December 2026. They scroll with the paper. On a phone they are one list at the foot of the page.
 */
export type Card = { id: string; tone: "open" | "done"; node: ReactNode };
const GAP = 10, EDGE = 12;
/** A page narrower than this keeps its whole width for the paper. The same number stands in writing.css. */
export const NARROW = "(max-width: 860px)";
export const SIDE = 320;

export function Beside({ desk, head, tools, cards, spots, on, choose, show, hide }: {
  desk: RefObject<HTMLElement | null>; head: ReactNode; tools?: ReactNode; cards: Card[]; spots: Spot[]; on: string | null; choose: (id: string) => void; show: string; hide: string;
}) {
  const side = useRef<HTMLElement>(null), top = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), far = useRef<SVGSVGElement>(null), near = useRef<SVGSVGElement>(null);
  const [open, setOpen] = useState(false), [here, setHere] = useState({ on, y: 0 });
  // Where the reader was when this card was opened. One that is on no line, or not measured yet, is written there and not at the head of the first page.
  if (here.on !== on) setHere({ on, y: desk.current?.scrollTop ?? 0 });
  const at = new Map(spots.map((s) => [s.id, s]));
  // The comments on the whole document first, then each one in the order of the text.
  const order = cards.map((c, i) => ({ c, i, y: at.get(c.id)?.y ?? (c.id === on ? here.y : -1) })).sort((a, b) => a.y - b.y || a.i - b.i).map((x) => x.c);

  const place = useCallback(() => {
    const box = desk.current, aside = side.current;
    if (!box || !aside || !list.current || !top.current) return;
    const els = Array.from(list.current.children) as HTMLElement[], h = els.map((e) => e.offsetHeight), first = top.current.offsetHeight + EDGE;
    const spot = els.map((e) => at.get(e.dataset.card!)), tops: number[] = [];
    const want = spot.map((s, k) => (s ? Math.max(first, s.y - 28) : first + (els[k].dataset.card === on ? here.y : 0)));
    const down = (from: number) => {
      for (let i = from; i < els.length; i += 1) tops[i] = Math.max(want[i], i ? tops[i - 1] + h[i - 1] + GAP : first);
    };
    down(0);
    // The open one stands at its own line: those before it move up as far as there is room.
    const i = els.findIndex((e) => e.dataset.card === on);
    if (i > 0 && tops[i] > want[i]) {
      tops[i] = Math.max(want[i], first + h.slice(0, i).reduce((n, x) => n + x + GAP, 0));
      for (let j = i - 1; j >= 0; j -= 1) tops[j] = Math.min(tops[j], tops[j + 1] - GAP - h[j]);
      down(i + 1);
    }
    els.forEach((e, k) => (e.style.top = `${tops[k]}px`));
    aside.style.minHeight = els.length ? `${tops.at(-1)! + h.at(-1)! + EDGE * 2}px` : "";
    const left = aside.getBoundingClientRect().left - box.getBoundingClientRect().left + box.scrollLeft, out: string[] = [], into: string[] = [];
    spot.forEach((s, k) => {
      if (!s) return;
      out.push(`M${s.x} ${s.y - 1.5}H${left}`);
      into.push(`M0 ${s.y - 1.5}H5L16 ${Math.max(tops[k] + 10, Math.min(tops[k] + h[k] - 10, s.y - 1.5))}`);
    });
    far.current?.firstElementChild?.setAttribute("d", out.join(""));
    near.current?.firstElementChild?.setAttribute("d", into.join(""));
  }, [desk, spots, on, here, cards]);
  useLayoutEffect(place);
  // A card grows while somebody writes in it.
  const again = useRef(place);
  again.current = place;
  useEffect(() => {
    const watch = new ResizeObserver(() => again.current());
    for (const e of list.current!.children) watch.observe(e);
    return () => watch.disconnect();
  }, [cards.map((c) => c.id).join()]);
  useEffect(() => {
    if (!on) return;
    setOpen(true);
    // The whole of the card, its buttons too: the paper moves only as far as that needs.
    list.current?.querySelector(`[data-card="${CSS.escape(on)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [on, !!on && at.has(on)]);

  return (
    <>
      <svg className="nt-far" ref={far} aria-hidden="true"><path /></svg>
      <aside className="nt-side" ref={side} data-open={open ? "" : undefined}>
        <div className="nt-head" ref={top}>
          <h2 dir="auto">{head}</h2>
          {tools}
          <button type="button" className="wp-act nt-sheet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? hide : show}</button>
        </div>
        <svg className="nt-near" ref={near} aria-hidden="true"><path /></svg>
        <div className="nt-cards" ref={list}>
          {order.map((c) => (
            // A press anywhere on a card opens it; its words and buttons are reached with Tab. A press opens it only when it ends: opened when
            // it begins, the card above folds up, the button is gone from under the finger, and the next words go into the text.
            <div key={c.id} data-card={c.id} className={`nt-card ${c.tone}${c.id === on ? " on" : ""}${at.has(c.id) ? "" : " gone"}`} onFocus={(e) => c.id !== on && e.target.matches(":focus-visible") && choose(c.id)} onClick={() => c.id !== on && choose(c.id)}>
              {c.node}
            </div>
          ))}
        </div>
      </aside>
    </>
  );
}

/** Who wrote, and how it stands. */
export const By = ({ name, state }: { name: string; state?: ReactNode }) => (
  <p className="nt-by">
    <b dir="auto">{name}</b>
    {state ? <span dir="auto">{state}</span> : null}
  </p>
);
