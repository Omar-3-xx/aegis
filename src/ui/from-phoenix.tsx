"use client";

import { useEffect, useRef, useState } from "react";
import type { ActState } from "@/server/act";

/**
 * AC-17: the ticket comes in the part of the address after "#", which a browser never sends to a server and no log keeps. It
 * is read once, taken out of the address, and spent.
 */
export function FromPhoenix({ enter }: { enter: (ticket: string) => Promise<ActState> }) {
  const read = useRef(false);
  const [ended, setEnded] = useState<string | null>(null);
  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const ticket = /^#t=([\w.-]{20,800})$/.exec(window.location.hash)?.[1];
    window.history.replaceState(null, "", window.location.pathname);
    if (!ticket) {
      setEnded("This way in has ended. Open AEGIS again from Phoenix.");
      return;
    }
    enter(ticket).then((said) => said && setEnded(said.message), () => setEnded("AEGIS did not answer. Open it again from Phoenix."));
  }, [enter]);
  return ended ? (
    <>
      <p className="msg err" role="alert">
        {ended}
      </p>
      <p className="msg err" lang="ar" dir="rtl">
        افتح AEGIS مرة أخرى من Phoenix. إن تكرر ذلك، فتواصل مع مسؤول النظام.
      </p>
    </>
  ) : (
    <p className="msg" role="status">
      One moment. <span lang="ar" dir="rtl">لحظة واحدة.</span>
    </p>
  );
}
