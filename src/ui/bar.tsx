import type { CSSProperties, ReactNode } from "react";
import { Scale } from "./ui";

/** A section of the Navigator: its title in the middle of a bar, its count on the left, its tools on the right. */
export function Section({ title, count, tools, quiet, children }: { title: ReactNode; count?: ReactNode; tools?: ReactNode; quiet?: boolean; children: ReactNode }) {
  return (
    <section className={quiet ? "sec quiet" : "sec"}>
      <div className="sh">
        <h2 className="ttl">{title}</h2>
        {count !== undefined ? <span className="count">{count}</span> : null}
        {tools ? <span className="tools">{tools}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** The title block of a document: what it is, at a glance, as on a drawing. */
export function TitleBlock({ cells }: { cells: [string, ReactNode][] }) {
  return (
    <dl className="block">
      {cells.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The number of a line in a register. */
export function No({ n }: { n: number }) {
  return <span className="no">{String(n).padStart(2, "0")}</span>;
}

export type Step = { label: string; line: ReactNode; state: "done" | "now" | "next" };

/** The road of an issue: a node for every state it passes through, the one it is in marked in red. */
export function Road({ steps }: { steps: Step[] }) {
  return (
    <ol className="road" style={{ "--n": steps.length } as CSSProperties}>
      {steps.map((s, n) => (
        <li key={n} className={s.state} aria-current={s.state === "now" ? "step" : undefined}>
          <b>{s.label}</b>
          <span>{s.line}</span>
        </li>
      ))}
    </ol>
  );
}

/** How far a count has come, on the scale of every AEGIS page. */
export function Gauge({ done, of, label }: { done: number; of: number; label: string }) {
  return (
    <div className="gauge" style={{ "--p": `${of ? (done / of) * 100 : 0}%` } as CSSProperties} role="img" aria-label={label}>
      <Scale />
    </div>
  );
}
