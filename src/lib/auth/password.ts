import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { AegisError } from "../audit.ts";

/**
 * AC-03: passwords are kept only as salted scrypt hashes, never in clear text, never shown or sent. The cost follows
 * today's advice for scrypt (N = 2^17, r = 8, p = 1, about 128 MB of memory for each hash). Every stored hash names
 * its own cost, so a hash made with an older, lower cost still verifies, and is made again at the next good sign-in.
 */
const PARAMS = { N: 2 ** 17, r: 8, p: 1, keyLength: 64 } as const;
/** Memory scrypt may use: 128 * N * r bytes for today's cost, with room to spare. Node's own limit is 32 MB. */
const MAX_MEMORY = 256 * 1024 * 1024;
export const MIN_PASSWORD = 12;

/**
 * NF-05: at most this many hashes are made at once, so a burst of sign-ins cannot take all the server's memory
 * (each hash holds about 128 MB while it runs). The rest wait their turn.
 */
export const MAX_HASHES_AT_ONCE = 2;
let running = 0;
let peak = 0;
const waiting: (() => void)[] = [];

/** The most hashes seen running at once since the last call; it starts the count again. */
export function peakHashes(): number {
  const seen = peak;
  peak = running;
  return seen;
}

async function derive(password: string, salt: Buffer, options: ScryptOptions, keyLength: number): Promise<Buffer> {
  if (running >= MAX_HASHES_AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  running += 1;
  peak = Math.max(peak, running);
  try {
    return await new Promise((resolve, reject) => {
      scrypt(password.normalize("NFKC"), salt, keyLength, { ...options, maxmem: MAX_MEMORY }, (error, key) => (error ? reject(error) : resolve(key)));
    });
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

export function checkPasswordRules(password: string) {
  if (password.length < MIN_PASSWORD) throw new AegisError(`A password needs at least ${MIN_PASSWORD} characters.`);
  if (password.length > 200) throw new AegisError("That password is too long.");
}

export async function hashPassword(password: string): Promise<string> {
  checkPasswordRules(password);
  const salt = randomBytes(16);
  const key = await derive(password, salt, { N: PARAMS.N, r: PARAMS.r, p: PARAMS.p }, PARAMS.keyLength);
  return ["scrypt", PARAMS.N, PARAMS.r, PARAMS.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = (stored ?? DUMMY_HASH).split("$");
  if (scheme !== "scrypt" || !n || !r || !p || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), { N: Number(n), r: Number(r), p: Number(p) }, expected.length);
  return stored !== null && actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** True for a stored hash made with a cost other than today's: it is made again at the next good sign-in (AC-03). */
export function needsRehash(stored: string | null): boolean {
  if (!stored) return false;
  const [scheme, n, r, p] = stored.split("$");
  return scheme !== "scrypt" || Number(n) !== PARAMS.N || Number(r) !== PARAMS.r || Number(p) !== PARAMS.p;
}

/** Used when the account is unknown or has no password yet, so a miss takes as long as a wrong password. */
export const DUMMY_HASH =
  "scrypt$131072$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";
