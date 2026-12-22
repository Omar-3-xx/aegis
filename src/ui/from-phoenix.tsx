"use client";

import { useEffect, useRef, useState } from "react";
import type { NotOpened } from "@/server/auth-actions";

/**
 * AC-17: the ticket comes in the part of the address after "#", which a browser never sends to a server and no log keeps. It
 * is read once, taken out of the address, and spent.
 */
export function FromPhoenix({ enter, ended }: { enter: (ticket: string) => Promise<NotOpened>; ended: NotOpened }) {
  const read = useRef(false);
  const [not, setNot] = useState<NotOpened | null>(null);
  // A new ticket opened where this page already stands changes the address and loads nothing: the page starts again for it.
  useEffect(() => {
    const again = () => window.location.reload();
    window.addEventListener("hashchange", again);
    return () => window.removeEventListener("hashchange", again);
  }, []);
  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const ticket = /^#t=([\w.-]{20,800})$/.exec(window.location.hash)?.[1];
    window.history.replaceState(null, "", window.location.pathname);
    if (!ticket) {
      setNot(ended);
      return;
    }
    enter(ticket).then((said) => said && setNot(said), () => setNot({ message: "AEGIS did not answer. Open it again from Phoenix.", ar: "لم يرد AEGIS. افتحه مرة أخرى من Phoenix." }));
  }, [enter, ended]);
  return not ? (
    <p className="msg err" role="alert">
      {not.message}
      <span lang="ar" dir="rtl">{not.ar}</span>
    </p>
  ) : (
    <p className="msg" role="status">
      One moment. <span lang="ar" dir="rtl">لحظة واحدة.</span>
    </p>
  );
}
