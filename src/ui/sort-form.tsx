"use client";

import { useRef, useState, type ReactNode } from "react";
import type { ActState } from "@/server/act";
import type { WhatState } from "@/server/claude-draft";
import { ActionForm } from "./client";

type Choice = { value: string; name: string; means: string };
type Opened = "complaint" | "deviation" | "nonconformance";
const OPENS: Opened[] = ["complaint", "deviation", "nonconformance"];

function Picks({ name, list, value, onChange, className = "pick" }: { name: string; list: Choice[]; value: string; onChange: (value: string) => void; className?: string }) {
  return (
    <div className={className} role="radiogroup">
      {list.map((c) => (
        <label key={c.value}>
          <input type="radio" name={name} value={c.value} checked={value === c.value} onChange={() => onChange(c.value)} required />
          {c.name}
          <small>{c.means}</small>
        </label>
      ))}
    </div>
  );
}

function Q({ no, title, hint, children }: { no: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="qq">
      <span className="no" aria-hidden="true">
        {no}
      </span>
      <div>
        <h2>{title}</h2>
        {hint ? <p className="h">{hint}</p> : null}
        {children}
      </div>
    </section>
  );
}

/**
 * RP-04, GEN-12: what it is, how serious, and who follows it. Only the boxes of the way that is chosen are asked, and only
 * those are sent. Claude may say what it looks like and suggest the title, marked until Quality changes it; it chooses nothing.
 */
export function SortForm({ action, seen, suggest, ways, levels, guess, title, boxes, joined }: {
  action: (state: ActState, form: FormData) => Promise<ActState>;
  /** How many additions stand on this page. */
  seen: number;
  /** Nothing when Claude's key is not on this server. */
  suggest: (() => Promise<WhatState>) | null;
  ways: Choice[]; levels: Choice[]; guess: string; title: string; boxes: Record<Opened, ReactNode>; joined: ReactNode;
}) {
  const [way, setWay] = useState("");
  const [level, setLevel] = useState("");
  const [name, setName] = useState(title);
  const [drafted, setDrafted] = useState(false);
  const [state, setState] = useState<WhatState>(null);
  const [busy, setBusy] = useState(false);
  const touched = useRef(false);
  const opens = OPENS.find((o) => o === way);

  async function ask() {
    if (!suggest) return;
    setBusy(true);
    try {
      const answer = await suggest();
      setState(answer);
      // A title Quality has already written is theirs.
      if (answer?.ok && answer.title && !touched.current) {
        setName(answer.title);
        setDrafted(true);
      }
    } catch {
      setState({ ok: false, message: "Claude could not answer just now. Check the connection and try again.", at: Date.now() });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ActionForm action={action} className="ask">
      <input type="hidden" name="seen" value={seen} />
      <div className="qs">
        <Q no={1} title="What is it?" hint={guess}>
          <Picks name="way" list={ways} value={way} onChange={setWay} />
          {suggest ? (
            <div className="acts" style={{ marginTop: 12 }}>
              <button type="button" className="btn ghost small" onClick={ask} disabled={busy} aria-busy={busy}>
                {busy ? "Reading…" : "Ask Claude what it looks like"}
              </button>
              {state && !state.ok ? (
                <span className="msg err" role="alert">
                  {state.message}
                </span>
              ) : null}
            </div>
          ) : null}
          {state?.ok ? (
            <p className="fill-said" role="status" key={state.at}>
              {state.way ? (
                <>
                  Claude reads it as <b>{state.name.toLowerCase()}</b>: {state.why}
                </>
              ) : (
                "Claude could not tell what it is."
              )}
              {state.safety ? <b className="late"> It says or suggests that somebody was harmed.</b> : null} You decide.
            </p>
          ) : null}
        </Q>
        {way === "answer" ? (
          <Q no={2} title="What do you answer?" hint="Whoever reported it reads these words on their Home, and it ends there.">
            <label className="fld">
              <span>The answer</span>
              <textarea name="words" rows={3} minLength={5} maxLength={2000} dir="auto" required />
            </label>
          </Q>
        ) : null}
        {way === "joined" ? (
          <Q no={2} title="Which one is it the same as?" hint="It is kept with that one, and whoever reported it follows that one to its end.">
            {joined}
            <label className="fld" style={{ marginTop: 12 }}>
              <span>Why it is the same, if it is not plain</span>
              <textarea name="words" rows={2} maxLength={1000} dir="auto" />
            </label>
          </Q>
        ) : null}
        {opens ? (
          <>
            <Q no={2} title="How serious?">
              <Picks name="level" list={levels} value={level} onChange={setLevel} />
              <label className="fld" style={{ marginTop: 14 }}>
                <span>Why, in one line. An inspector asks</span>
                <textarea name="words" rows={2} minLength={5} maxLength={1000} dir="auto" required />
              </label>
            </Q>
            <Q no={3} title="Who follows it to its end?" hint="One person. The record opens itself with everything above already in it. Below is what it still needs.">
              <div className="f wide">
                <label className="fld">
                  <span>Its title</span>
                  <input
                    name="title" value={name} maxLength={200} minLength={3} dir="auto" data-filled={drafted ? "claude" : undefined} required
                    onChange={(e) => {
                      touched.current = true;
                      setDrafted(false);
                      setName(e.target.value);
                    }}
                  />
                  <small>{drafted ? "Suggested by Claude, and marked until you change it. The record says so." : "What happened, to what, in a few words. Never a patient's name."}</small>
                </label>
                {drafted ? <input type="hidden" name="drafted" value="title" /> : null}
              </div>
              {OPENS.map((o) => (
                <fieldset key={o} className="slot" disabled={o !== opens} hidden={o !== opens}>
                  {boxes[o]}
                </fieldset>
              ))}
            </Q>
          </>
        ) : null}
      </div>
      {way ? (
        <div className="send">
          <button className="btn" type="submit">
            {way === "answer" ? "Answer it" : way === "joined" ? "Keep them together" : "Open its record"}
          </button>
          <p className="aft">{way === "answer" ? "They read your answer on Home." : way === "joined" ? "Nothing new is opened." : "Whoever follows it gets it at once. Whoever reported it sees who has it."}</p>
        </div>
      ) : null}
    </ActionForm>
  );
}
