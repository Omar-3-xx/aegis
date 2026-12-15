"use client";

import { useRouter } from "next/navigation";
import { useActionState, type ReactNode } from "react";
import type { ActState } from "@/server/act";
import { Icon } from "./icons";

type Action = (state: ActState, form: FormData) => Promise<ActState>;

/** A form whose action answers with one plain sentence, shown beside it. Fields lock while it runs. */
export function ActionForm({ action, children, className = "f", confirm }: { action: Action; children: ReactNode; className?: string; confirm?: string }) {
  const [state, run, pending] = useActionState(action, null);
  return (
    <form
      action={run}
      className={className}
      onSubmit={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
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

/** The round arrow of a section head: reads the screen again. */
export function RefreshButton() {
  const router = useRouter();
  return (
    <button type="button" onClick={() => router.refresh()} aria-label="Read this again" title="Refresh">
      <Icon name="refresh" size={18} />
    </button>
  );
}
