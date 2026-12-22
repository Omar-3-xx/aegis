"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { placeOf, type Place } from "@/lib/places";

type Way = { href: string; label: string };

/** GEN-16: the places of AEGIS in the bar, the one this screen belongs to marked. */
export function Places({ places }: { places: Place[] }) {
  const path = usePathname();
  const at = path === "/report" ? null : placeOf(places, path);
  return places.map((p) => (
    <Link key={p.id} href={p.href} aria-current={p.id === at ? "page" : undefined}>
      {p.label}
    </Link>
  ));
}

/** The door every problem comes through. */
export function ReportDoor({ way, className }: { way: Way; className: string }) {
  return (
    <Link className={className} href={way.href} aria-current={usePathname() === way.href ? "page" : undefined}>
      {way.label}
    </Link>
  );
}

/** On a phone the same places stand under the thumb: five at the most, the others behind the last one. */
export function ThumbBar({ places, report, more, label }: { places: Place[]; report: Way | null; more: string; label: string }) {
  const path = usePathname();
  const fold = useRef<HTMLDetailsElement>(null);
  const at = path === "/report" ? "report" : placeOf(places, path);
  const all: (Way & { id: string })[] = [places[0], ...(report ? [{ ...report, id: "report" }] : []), ...places.slice(1)];
  const shown = all.length > 5 ? all.slice(0, 4) : all;
  const rest = all.slice(shown.length);
  // The list closes when a place is chosen, when anything outside it is pressed, and with Escape.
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
  const tab = (w: Way & { id: string }) => (
    <Link key={w.id} href={w.href} className={w.id === "report" ? "r" : undefined} aria-current={w.id === at ? "page" : undefined}>
      {w.label}
    </Link>
  );
  return (
    <nav className="thumbbar noprint" aria-label={label}>
      {shown.map(tab)}
      {rest.length ? (
        <details ref={fold}>
          <summary className={rest.some((w) => w.id === at) ? "here" : undefined}>{more}</summary>
          <ul>
            {rest.map((w) => (
              <li key={w.id}>{tab(w)}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </nav>
  );
}
