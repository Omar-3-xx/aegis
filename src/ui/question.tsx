import type { ReactNode } from "react";

/** One question of a form that asks a few: its number, its words, and what is missing said where the person looks. */
export function Question({ no, title, hint, miss, children }: { no: number; title: string; hint?: string; miss?: string; children: ReactNode }) {
  return (
    <section className={miss ? "qq bad" : "qq"} id={`q${no}`}>
      <span className="no" aria-hidden="true">
        {no}
      </span>
      <div>
        <h2>{title}</h2>
        {hint ? <p className="h">{hint}</p> : null}
        {children}
        {miss ? (
          <p className="miss" role="alert">
            {miss}
          </p>
        ) : null}
      </div>
    </section>
  );
}
