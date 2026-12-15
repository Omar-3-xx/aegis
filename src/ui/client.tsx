"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import type { ActState } from "@/server/act";

type Action = (state: ActState, form: FormData) => Promise<ActState>;

/**
 * A form whose action answers with one plain sentence, shown beside it. Fields lock while it runs. A refusal leaves what
 * was typed where it is, to be corrected; the form is emptied only when its change was made.
 */
export function ActionForm({ action, children, className = "f", confirm }: { action: Action; children: ReactNode; className?: string; confirm?: string }) {
  const [state, run, pending] = useActionState(action, null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) form.current?.reset();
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
        <p className={state.ok ? "msg" : "msg err"} role={state.ok ? "status" : "alert"} key={state.at}>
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

export function NavLinks({ links }: { links: { href: string; label: string }[] }) {
  const path = usePathname();
  return (
    <>
      {links.map((l) => {
        const here = l.href === "/" ? path === "/" : path === l.href || path.startsWith(`${l.href}/`);
        return (
          <Link key={l.href} href={l.href} aria-current={here ? "page" : undefined}>
            {l.label}
          </Link>
        );
      })}
    </>
  );
}
