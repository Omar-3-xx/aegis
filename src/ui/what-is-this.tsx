"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { HARM_FIRST, harmSaid } from "@/lib/harm-words";
import type { WhatState } from "@/server/claude-draft";

const KEY = "aegis.carry";
/** Words carried from Home wait half an hour for their form, and no longer. */
const KEEP_MS = 30 * 60_000;
type Carry = { to: string; title: string; details: string; at: number };
type Box = HTMLInputElement | HTMLTextAreaElement;

function put(c: Box, value: string) {
  const proto = c instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(c, value);
  c.dispatchEvent(new Event("input", { bubbles: true }));
  c.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * GEN-12: "What is this?" on Home. The person says what happened; AEGIS warns at once of harm to a patient, and Claude
 * says which log it belongs in. Choosing a log opens its form with their own words in it; nothing is reported until they
 * send that form.
 */
export function WhatIsThis({ action, claude }: { action: (words: string) => Promise<WhatState>; claude: boolean }) {
  const router = useRouter();
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<WhatState>(null);
  const harm = harmSaid(words) || (state?.ok && state.safety);

  async function ask() {
    setBusy(true);
    try {
      setState(await action(words));
    } catch {
      setState({ ok: false, message: "Claude could not answer just now. Check the connection and try again.", at: Date.now() });
    } finally {
      setBusy(false);
    }
  }

  function go(href: string) {
    if (!state?.ok) return;
    const carry: Carry = { to: href, title: state.title, details: state.details, at: Date.now() };
    sessionStorage.setItem(KEY, JSON.stringify(carry));
    router.push(href);
  }

  return (
    <details className="fold what-is-this noprint">
      <summary>Not sure where it goes? Say what happened</summary>
      <label className="fld">
        <span>What happened, in your own words</span>
        <textarea value={words} onChange={(e) => setWords(e.target.value)} rows={3} maxLength={4000} />
        <small>What, where, and to what product or batch. Never a patient&apos;s name or contact.</small>
      </label>
      {harm ? (
        <p className="msg err" role="alert">
          {HARM_FIRST}
        </p>
      ) : null}
      {claude ? (
        <div className="acts">
          <button type="button" className="btn ghost small" onClick={ask} disabled={busy || words.trim().length < 15} aria-busy={busy}>
            {busy ? "Reading…" : "What is this?"}
          </button>
        </div>
      ) : (
        <p className="muted">Claude&apos;s key is not on this server, so AEGIS cannot suggest the log. The buttons below say what each one is for.</p>
      )}
      {state ? (
        state.ok ? (
          state.choices.length ? (
            <div className="fill-said" role="status" key={state.at}>
              <p>
                It reads like {state.choices[0].name}. {state.why}
              </p>
              <div className="acts">
                {state.choices.map((c, n) => (
                  <button key={c.href} type="button" className={n ? "btn ghost small" : "btn small"} onClick={() => go(c.href)}>
                    Report it as {c.name}
                  </button>
                ))}
              </div>
              <small>Your words go into its form as you wrote them, and Claude&apos;s title is marked until you change it. Nothing is reported until you send that form.</small>
            </div>
          ) : (
            <p className="muted" role="status" key={state.at}>
              Claude could not tell which log it belongs in. Choose one below.
            </p>
          )
        ) : (
          <p className="msg err" role="alert" key={state.at}>
            {state.message}
          </p>
        )
      ) : null}
    </details>
  );
}

/**
 * GEN-12: in a new record's form, the words carried from Home: the person's own words in its details box, and Claude's
 * title in its title box, marked until they change it. The form then carries "drafted" with the title's name, so the
 * record can say Claude suggested it. A form opened any other way is untouched.
 */
export function CarryIn({ title = "title", details = "details" }: { title?: string; details?: string }) {
  const here = useRef<HTMLSpanElement>(null);
  const [carried, setCarried] = useState(false);
  const [drafted, setDrafted] = useState(false);

  useEffect(() => {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return;
    let c: Carry;
    try {
      c = JSON.parse(raw) as Carry;
    } catch {
      sessionStorage.removeItem(KEY);
      return;
    }
    if (Date.now() - c.at > KEEP_MS) return sessionStorage.removeItem(KEY);
    if (c.to !== window.location.pathname) return;
    const form = here.current?.closest("form");
    const box = (name: string) => {
      const el = form?.elements.namedItem(name);
      return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el : null;
    };
    const t = box(title);
    const d = box(details);
    // On a page with no such boxes yet (the kind of problem is chosen first), the words wait.
    if (!t && !d) return;
    sessionStorage.removeItem(KEY);
    if (d && !d.value.trim()) put(d, c.details);
    if (t && !t.value.trim() && c.title) {
      put(t, c.title.slice(0, t.maxLength > 0 ? t.maxLength : 200));
      t.setAttribute("data-filled", "claude");
      setDrafted(true);
      t.addEventListener("input", () => (t.removeAttribute("data-filled"), setDrafted(false)), { once: true });
    }
    setCarried(true);
  }, [title, details]);

  return (
    <span ref={here} className="noprint">
      {drafted ? <input type="hidden" name="drafted" value={title} /> : null}
      {carried ? (
        <small className="carried" role="status">
          Your words from Home are in the form{drafted ? ", and the title Claude suggested is marked until you change it" : ""}. Read every box before you send it.
        </small>
      ) : null}
    </span>
  );
}
