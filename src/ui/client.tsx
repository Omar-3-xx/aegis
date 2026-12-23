"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import type { ActState } from "@/server/act";

type Action = (state: ActState, form: FormData) => Promise<ActState>;

/**
 * A form whose action answers with one plain sentence, shown beside it. Fields lock while it runs. A refusal leaves what
 * was typed where it is, to be corrected; the form is emptied only when its change was made.
 */
export function ActionForm({ action, children, className = "f", confirm }: { action: Action; children: ReactNode; className?: string; confirm?: string }) {
  const [state, run, pending] = useActionState(action, null);
  const form = useRef<HTMLFormElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state?.ok) form.current?.reset();
    // On a phone a refusal would otherwise be written under the bar at the foot, and the button would seem dead.
    else if (state) said.current?.scrollIntoView({ block: "nearest" });
  }, [state]);
  return (
    <form
      ref={form}
      action={run}
      className={className}
      onSubmit={(event) => {
        // Sent from here, because a form sent by React itself is emptied even when the change was refused.
        event.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const data = new FormData(event.currentTarget);
        startTransition(() => run(data));
      }}
    >
      <fieldset className="plain" disabled={pending}>
        {children}
      </fieldset>
      {state ? (
        <p ref={said} className={state.ok ? "msg" : "msg err"} role={state.ok ? "status" : "alert"} key={state.at}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

/** Prints the page after recording that it was printed (AT-01). */
export function PrintButton({ record, label = "Print" }: { record: () => Promise<void>; label?: string }) {
  return (
    <button
      type="button"
      className="btn ghost noprint"
      onClick={async () => {
        await record();
        window.print();
      }}
    >
      {label}
    </button>
  );
}

/**
 * AC-06: opens, once, the link a person had opened when the session ended. React runs an effect twice while it is being
 * developed, and each opening of a file is recorded, so a ref keeps it to one.
 */
export function OpenOnce({ href }: { href: string }) {
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    window.location.replace(href);
  }, [href]);
  return (
    <>
      <p className="msg" role="status">You are signed in again. What you opened is opening now.</p>
      <p className="note small">
        If it does not open, <a href={href}>open it here</a>. A Word copy or a CSV goes to your downloads; <Link href="/">back to AEGIS</Link>.
      </p>
    </>
  );
}

/** Puts words in the reader's own clipboard. Where the browser refuses, it says so, and the words can still be marked by hand. */
export function Copy({ text, label }: { text: string; label: string }) {
  const [said, setSaid] = useState("");
  return (
    <p className="acts noprint">
      <button type="button" className="btn ghost small" onClick={() => navigator.clipboard.writeText(text).then(() => setSaid("Copied"), () => setSaid("Your browser does not allow it. Mark the words and copy them"))}>{label}</button>
      <span className="small muted" role="status">{said}</span>
    </p>
  );
}

/** The same few boxes again, one time for each thing written: another is shown when it is asked for, and an empty one is not read. */
export function Repeat({ blocks, first = 1, add, less }: { blocks: ReactNode[]; first?: number; add: string; less: string }) {
  const least = Math.min(Math.max(1, first), blocks.length);
  const [shown, setShown] = useState(least);
  return (
    <>
      {blocks.slice(0, shown)}
      <div className="acts">
        {shown < blocks.length ? <button type="button" className="btn ghost small" onClick={() => setShown(shown + 1)}>{add}</button> : null}
        {shown > least ? <button type="button" className="btn ghost small" onClick={() => setShown(shown - 1)}>{less}</button> : null}
      </div>
    </>
  );
}

/** Brings the part of a page that a link asked for into sight. Read without a script, it is open all the same. */
export function Reveal({ id }: { id: string }) {
  useEffect(() => {
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [id]);
  return null;
}
