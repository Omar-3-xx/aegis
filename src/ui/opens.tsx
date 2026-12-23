"use client";

import { useEffect, useRef } from "react";

/**
 * RP-05: tells AEGIS that the person has this page before them. It is said by the browser once the page is on the screen,
 * never while the page is made: a link that is only prepared in advance has not been read by anybody.
 */
export function Opens({ tell }: { tell: () => Promise<void> }) {
  const told = useRef(false);
  useEffect(() => {
    if (told.current) return;
    told.current = true;
    tell().catch(() => {
      // Nothing is written then, so the clock still runs, and the next opening tells it again.
    });
  }, [tell]);
  return null;
}
