/**
 * AC-06: a session ends after 15 minutes without activity, or after 12 hours. A link to a file, a paper or a download
 * opened after that goes to the sign-in page, and once the person has signed in, on to what the link asked for. It
 * used to answer a bare "401" page with no way on (Quality's first SOP, 19 December 2026).
 */

const QUERY = String.raw`(?:\?[A-Za-z0-9%+=&._~*'()!,:@/-]{0,800})?`;

/** The links of AEGIS that answer with a file and so cannot send a person to sign in themselves. */
const COMES_BACK = [
  /^\/files\/[1-9]\d{0,8}\/(?:file|scan|approved)$/,
  /^\/files\/(?:attached|evidence)\/[1-9]\d{0,8}$/,
  /^\/files\/report\/[0-9a-f]{64}$/,
  /^\/files\/request\/REQ-\d{4}-\d{3,6}$/,
  /^\/files\/inspection\/IF-\d{4}-\d{3,6}$/,
  /^\/files\/guide\/[a-z-]{2,30}(?:\?download=1)?$/,
  /^\/files\/copies\/\d{1,9}(?:-\d{1,9}){0,99}$/,
  /^\/documents\/[A-Za-z0-9-]{2,40}\/paper$/,
  new RegExp(String.raw`^/navigator/reports/[a-z0-9-]{1,40}/csv${QUERY}$`),
  /^\/word\/issue\/[1-9]\d{0,8}$/,
  new RegExp(String.raw`^/word/list/[a-z-]{1,40}${QUERY}$`),
  new RegExp(String.raw`^/audit-export${QUERY}$`),
  // MS-01: a message read in Phoenix, which leads to the work it is about.
  /^\/m\/[1-9]\d{0,8}$/,
];

/** One of those links, or nothing: an address given from outside AEGIS is never followed. */
export function returnPath(then: string | null | undefined): string | null {
  const path = then ?? "";
  return COMES_BACK.some((link) => link.test(path)) ? path : null;
}

/** The answer of such a link when nobody is signed in: the sign-in page, which comes back to it. */
export function signInFirst(request: Request): Response {
  const { pathname, search } = new URL(request.url);
  const then = returnPath(pathname + search);
  return new Response(null, {
    status: 303,
    headers: { Location: then ? `/sign-in?open=${encodeURIComponent(then)}` : "/sign-in", "Cache-Control": "no-store" },
  });
}

/**
 * Where sign-in leads: the printed copy that was scanned (PC-04), the Opening page of the link that was opened, or
 * home. The link itself is opened by the browser from that page, never by the sign-in: a redirect from a server action
 * is fetched by the server and again by the browser's router before the browser loads it, and every opening of a
 * file is recorded (DC-11), so one opening would be recorded two or three times.
 */
export function afterSignIn(copy: string, then: string): string {
  if (/^[1-9]\d{0,8}$/.test(copy)) return `/documents/copies/${copy}`;
  const path = returnPath(then);
  return path ? `/opening?link=${encodeURIComponent(path)}` : "/";
}
