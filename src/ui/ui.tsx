import type { ReactNode } from "react";
import type { Lang } from "@/lib/arabic";
import { showTime } from "@/lib/time";

/** The shared parts of every screen. Server components: no script reaches the browser from here. */

/** GEN-16: one of the pages an employee reads in Arabic or English. Every other screen is English, as the frame says. */
export function InLang({ lang, className, children }: { lang: Lang; className?: string; children: ReactNode }) {
  return (
    <div lang={lang} dir={lang === "ar" ? "rtl" : "ltr"} className={className}>
      {children}
    </div>
  );
}

export function PageHead({ eyebrow, title, code, lead, children }: { eyebrow: ReactNode; title: ReactNode; code?: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="ph">
      <p className="eyebrow">{eyebrow}</p>
      <h1>
        {code ? <span className="code">{code}</span> : null}
        {title}
      </h1>
      {lead ? <p className="lead">{lead}</p> : null}
      {children}
    </header>
  );
}

export function Section({ title, count, children, id }: { title: string; count?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="sec" id={id}>
      <h2 className="sh">
        {title}
        {count !== undefined ? <span className="count">{count}</span> : null}
      </h2>
      {children}
    </section>
  );
}

export type Column<T> = { label: string; head?: ReactNode; width?: string; cell: (row: T) => ReactNode };

/** A table that reads as cards on a phone: each cell carries its column's name (GEN-05). */
export function Table<T>({ columns, rows, keyOf, empty, dim }: { columns: Column<T>[]; rows: T[]; keyOf: (row: T) => string | number; empty: string; dim?: (row: T) => boolean }) {
  if (!rows.length) return <p className="empty">{empty}</p>;
  return (
    <div className="tw">
      <table className="t">
        <colgroup>
          {columns.map((c) => (
            <col key={c.label} style={c.width ? { width: c.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.label} scope="col">
                {c.head ?? c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={keyOf(row)} className={dim?.(row) ? "dim" : undefined}>
              {columns.map((c) => (
                <td key={c.label} data-label={c.label}>
                  {/* One block per cell: on a phone a cell of several lines stays beside its label. */}
                  <div>{c.cell(row)}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Tag({ kind, children }: { kind: string; children: ReactNode }) {
  return <span className={`tag ${kind}`}>{children}</span>;
}

export function Facts({ items, none = "Not set" }: { items: [string, ReactNode][]; none?: string }) {
  return (
    <dl className="facts">
      {items.map(([label, value]) => (
        <FactRow key={label} label={label} value={value} none={none} />
      ))}
    </dl>
  );
}

function FactRow({ label, value, none }: { label: string; value: ReactNode; none: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value === null || value === undefined || value === "" ? <span className="muted">{none}</span> : value}</dd>
    </>
  );
}

/** GEN-03: every print states who printed it, when, and in which time zone. Shown only on paper. */
export function PrintHead({ title, by }: { title: string; by: string }) {
  return (
    <div className="printhead" aria-hidden="true" lang="en" dir="ltr">
      <span>AEGIS · Sato Pharma · {title}</span>
      <span>
        Printed by {by} on {showTime(new Date().toISOString())}
      </span>
    </div>
  );
}

export { ShieldMark } from "./shield";

/** The millimetre scale across the head of every screen: the measuring mark of the AEGIS identity. */
export function Scale() {
  const ticks: string[] = [];
  for (let i = 0; i <= 200; i += 2) {
    const h = i % 50 === 0 ? 9 : i % 10 === 0 ? 6 : 3;
    ticks.push(`M${i} 0V${h}`);
  }
  return (
    <svg className="scale" viewBox="0 0 200 9" preserveAspectRatio="none" aria-hidden="true">
      <path d={ticks.join("")} stroke="currentColor" strokeWidth="0.25" vectorEffect="non-scaling-stroke" fill="none" />
    </svg>
  );
}

export function Stamp() {
  return (
    <span className="stamp" aria-hidden="true">
      <span>Sato Pharma</span>
      <b>AEGIS</b>
      <span>Quality Management System</span>
      <span>Inspection-ready</span>
    </span>
  );
}
