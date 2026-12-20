"use client";

import Link from "next/link";
import { useState } from "react";
import type { AdviceState } from "@/server/claude-advice";

/**
 * One button that asks for a check (DC-29, TR-21, CA-09, GEN-09) and the list it gives back: what AEGIS found itself,
 * then what Claude points at. Advice only: nothing is saved, and the person decides what to change.
 */
export function ClaudeCheck({ action, label, intro, none = "Nothing to point out." }: { action: () => Promise<AdviceState>; label: string; intro: string; none?: string }) {
  const [state, setState] = useState<AdviceState>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      setState(await action());
    } catch {
      setState({ ok: false, message: "The check could not run just now. Check the connection and try again.", at: Date.now() });
    } finally {
      setBusy(false);
    }
  }

  const own = state?.ok ? state.points.filter((p) => p.by === "AEGIS") : [];
  const claude = state?.ok ? state.points.filter((p) => p.by === "Claude") : [];
  return (
    <div className="fill-file claude-check noprint">
      <button type="button" className="btn ghost small" onClick={run} disabled={busy} aria-busy={busy}>
        {busy ? "Checking…" : state ? `${label} again` : label}
      </button>
      {!busy && !state ? <small>{intro} Advice only: nothing is saved or changed.</small> : null}
      {state ? (
        state.ok ? (
          <div className="fill-said" role="status" key={state.at}>
            {!state.points.length ? <p>{none}</p> : null}
            {own.length ? <List title="AEGIS found" points={own} /> : null}
            {claude.length ? <List title="Claude points at" points={claude} /> : null}
            {state.note ? <p className="small muted">{state.note}</p> : null}
            <p className="small muted">Advice only: nothing was saved or changed. What to do about each point is yours to decide.</p>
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

function List({ title, points }: { title: string; points: { where: string; text: string; href?: string }[] }) {
  return (
    <>
      <p>
        <b>{title}</b>
      </p>
      <ul>
        {points.map((p, i) => (
          <li key={i}>
            {p.href ? <Link href={p.href}>{p.where}</Link> : <b>{p.where}</b>}: {p.text}
          </li>
        ))}
      </ul>
    </>
  );
}
