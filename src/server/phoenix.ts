import { createHash, timingSafeEqual } from "node:crypto";

/**
 * What the host tells AEGIS of Phoenix, all of it in the environment (operations.md, "Phoenix"): the page of AEGIS inside
 * Phoenix (AEGIS_PHOENIX_URL), the token Phoenix reads the messages with (AEGIS_MESSAGES_TOKEN), and the public half of the
 * key it signs tickets with (AEGIS_PHOENIX_KEY, src/lib/phoenix-entry.ts).
 */
export function phoenixAddress(value = process.env.AEGIS_PHOENIX_URL): string | null {
  try {
    const url = new URL(value?.trim() ?? "");
    return url.protocol === "https:" || url.hostname === "localhost" ? url.href : null;
  } catch {
    return null;
  }
}

const digest = (s: string) => createHash("sha256").update(s).digest();

/** MS-01: only Phoenix reads the messages, with its own token. Until the token is set, nobody does. */
export function isPhoenix(authorization: string | null, token = process.env.AEGIS_MESSAGES_TOKEN): boolean {
  const own = token?.trim() ?? "";
  const given = /^Bearer (\S{20,500})$/.exec(authorization ?? "")?.[1];
  // Both are hashed first, so the comparison takes the same time whatever was given.
  return own.length >= 32 && !!given && timingSafeEqual(digest(given), digest(own));
}
