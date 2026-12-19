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

type NavLink = { href: string; label: string; owns?: string[] };

/** GEN-06: the four everyday screens, and every other one under More. */
export function NavLinks({ main, more }: { main: NavLink[]; more: NavLink[] }) {
  const path = usePathname();
  const fold = useRef<HTMLDetailsElement>(null);
  const under = (href: string) => path === href || path.startsWith(`${href}/`);
  const here = (l: NavLink) => (l.href === "/" ? path === "/" : under(l.href) || !!l.owns?.some(under));
  const inMain = main.some(here);
  const open = inMain ? undefined : more.find(here);
  // The list closes when a screen is chosen, when anything outside it is pressed, and with Escape.
  useEffect(() => {
    const close = () => {
      if (fold.current) fold.current.open = false;
    };
    close();
    const press = (e: PointerEvent) => {
      if (!fold.current?.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", press);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("keydown", key);
    };
  }, [path]);
  return (
    <>
      {main.map((l) => (
        <Link key={l.href} href={l.href} aria-current={here(l) ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
      <details className="nav-more" ref={fold}>
        <summary className={open ? "here" : undefined}>More</summary>
        <ul>
          {more.map((l) => (
            <li key={l.href}>
              <Link href={l.href} aria-current={open === l ? "page" : undefined}>
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </>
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
