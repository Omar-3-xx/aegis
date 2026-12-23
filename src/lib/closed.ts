/**
 * Step 11 of the approved design: eight pages that nobody used are closed. Each old address opens the place its work went
 * to, so no bookmark breaks. Nothing behind them was deleted: what was written through them stays where it was read, and
 * nothing more is written. Counted on the live system before they were closed (23 December 2026): no folder, no link, no
 * quick link for everyone, no message for everyone and no reminder had ever been written.
 *
 * The design named eleven. The three where Quality sets up the Issue Manager (its types, workflows and lists) stay open, by
 * the owner's decision of 23 December 2026: without them it could never be given a type again.
 */
export const CLOSED = {
  "/navigator/tools": "/navigator/tools/batch",
  "/navigator/tools/broadcasts": "/",
  "/navigator/tools/presets": "/navigator",
  "/navigator/folder": "/navigator",
  "/navigator/link": "/navigator",
  "/navigator/to-do/reminder": "/navigator/to-do",
  "/navigator/issues/reports": "/navigator/reports",
  "/navigator/issues/reports/[id]": "/navigator/reports/[id]",
} as const;
export type ClosedPage = keyof typeof CLOSED;

/** Where a closed address leads. An address with a name in it keeps the name; whatever else was asked with it is left behind. */
export function opensNow(page: ClosedPage, id?: string): string {
  const to: string = CLOSED[page];
  return to.includes("[id]") ? to.replace("[id]", encodeURIComponent(id ?? "")) : to;
}

/** Whether an address is one of the closed pages, whatever was asked with it after the "?". */
export function leadsToClosed(href: string): boolean {
  const path = href.split(/[?#]/)[0].replace(/\/$/, "");
  return path in CLOSED || /^\/navigator\/issues\/reports\/[^/]+$/.test(path);
}
