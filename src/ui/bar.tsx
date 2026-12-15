import type { ReactNode } from "react";

/** A section of the Navigator: its title in the middle of a bar, its count on the left, its tools on the right. */
export function Section({ title, count, tools, children }: { title: ReactNode; count?: ReactNode; tools?: ReactNode; children: ReactNode }) {
  return (
    <section className="sec">
      <div className="sh">
        <h2 className="ttl">{title}</h2>
        {count !== undefined ? <span className="count">{count}</span> : null}
        {tools ? <span className="tools">{tools}</span> : null}
      </div>
      {children}
    </section>
  );
}
