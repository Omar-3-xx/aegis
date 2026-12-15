"use client";

import { useRouter } from "next/navigation";
import { Icon } from "./icons";

/** The round arrow of a section head: reads the screen again. */
export function RefreshButton() {
  const router = useRouter();
  return (
    <button type="button" onClick={() => router.refresh()} aria-label="Read this again" title="Refresh">
      <Icon name="refresh" size={18} />
    </button>
  );
}
