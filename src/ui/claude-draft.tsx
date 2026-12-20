"use client";

import { useEffect, useRef, useState } from "react";
import type { DraftState } from "@/server/claude-draft";

type Box = HTMLInputElement | HTMLTextAreaElement;

const words = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
/** The label a person sees for a box: its own label's heading, or its aria-label. */
const labelOf = (c: Box) => words(c.closest("label")?.querySelector(":scope > span")?.textContent) || words(c.getAttribute("aria-label")) || c.name;

/** Sets a value the way typing would, so the screen sees the change. */
function put(c: Box, value: string) {
  const proto = c instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(c, value);
  c.dispatchEvent(new Event("input", { bubbles: true }));
  c.dispatchEvent(new Event("change", { bubbles: true }));
  c.setAttribute("data-filled", "claude");
  c.addEventListener("input", () => c.removeAttribute("data-filled"), { once: true });
}

/**
 * GEN-10: "Draft with Claude" beside the boxes of a form. Claude's words go only into the boxes of the form this sits in
 * that are still empty, each marked until the person changes it; a box the person already wrote in is never written over
 * unless they ask. Nothing is saved: the person reads, edits and presses the form's own button, and the form then carries
 * which boxes Claude drafted ("drafted"), so the record can say so. A box emptied again is no longer Claude's.
 */
export function ClaudeDraft({ action, label = "Draft with Claude", intro }: { action: () => Promise<DraftState>; label?: string; intro: string }) {
  const here = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<DraftState>(null);
  const [busy, setBusy] = useState(false);
  const [used, setUsed] = useState<string[]>([]);
  const [kept, setKept] = useState<{ name: string; label: string; value: string }[]>([]);

  const boxOf = (name: string): Box | null => {
    const el = here.current?.closest("form")?.elements.namedItem(name);
    return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === "text") ? el : null;
  };

  // A box Claude drafted and the person then emptied is theirs again.
  useEffect(() => {
    const form = here.current?.closest("form");
    if (!form || !used.length) return;
    const watch = (e: Event) => {
      const t = e.target;
      if ((t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement) && used.includes(t.name) && !t.value.trim()) setUsed((u) => u.filter((n) => n !== t.name));
    };
    form.addEventListener("input", watch);
    return () => form.removeEventListener("input", watch);
  }, [used]);

  async function run() {
    setBusy(true);
    try {
      const answer = await action();
      setState(answer);
      if (!answer?.ok) return;
      const filled: string[] = [];
      const waiting: typeof kept = [];
      for (const [name, value] of Object.entries(answer.values)) {
        const box = boxOf(name);
        if (!box || !value.trim()) continue;
        if (box.value.trim()) waiting.push({ name, label: labelOf(box), value });
        else {
          put(box, value);
          filled.push(name);
        }
      }
      setUsed((u) => [...new Set([...u, ...filled])]);
      setKept(waiting);
    } catch {
      setState({ ok: false, message: "Claude could not draft just now. Check the connection and try again.", at: Date.now() });
    } finally {
      setBusy(false);
    }
  }

  function replace() {
    if (!window.confirm(`Replace your own words in ${kept.map((k) => k.label).join(", ")} with Claude's draft?`)) return;
    const done: string[] = [];
    for (const k of kept) {
      const box = boxOf(k.name);
      if (!box) continue;
      put(box, k.value);
      done.push(k.name);
    }
    setUsed((u) => [...new Set([...u, ...done])]);
    setKept([]);
  }

  const names = state?.ok ? Object.keys(state.values).filter((n) => used.includes(n)).map((n) => { const b = boxOf(n); return b ? labelOf(b) : n; }) : [];
  return (
    <div ref={here} className="fill-file claude-draft noprint">
      {used.map((n) => (
        <input key={n} type="hidden" name="drafted" value={n} />
      ))}
      <button type="button" className="btn ghost small" onClick={run} disabled={busy} aria-busy={busy}>
        {busy ? "Drafting…" : state?.ok ? `${label} again` : label}
      </button>
      {!busy && !state ? <small>{intro} Nothing is saved until you press the form&apos;s own button, and what you save is yours.</small> : null}
      {state ? (
        state.ok ? (
          <div className="fill-said" role="status" key={state.at}>
            {names.length ? (
              <p>
                Claude drafted {names.join(", ")}. Each is marked until you change it. Read it against the record, correct it and make it yours, then save: the record will say Claude drafted it and you saved it.
              </p>
            ) : !kept.length ? (
              <p>Claude had nothing to draft from what is saved.</p>
            ) : null}
            {kept.length ? (
              <>
                <p>
                  {kept.map((k) => k.label).join(", ")} already {kept.length === 1 ? "has" : "have"} your own words, so Claude&apos;s draft was not put there.
                </p>
                <button type="button" className="btn ghost small" onClick={replace}>
                  Put Claude&apos;s draft in instead
                </button>
              </>
            ) : null}
            {state.notes.length ? (
              <ul>
                {state.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <p className="msg err" role="alert" key={state.at}>
            {state.message}
          </p>
        )
      ) : null}
    </div>
  );
}
