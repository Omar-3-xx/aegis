import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { AegisError } from "../audit.ts";

/** AC-03: passwords are kept only as salted scrypt hashes, never in clear text, never shown or sent. */
const PARAMS = { N: 16384, r: 8, p: 1, keyLength: 64 } as const;
export const MIN_PASSWORD = 12;

function derive(password: string, salt: Buffer, options: ScryptOptions, keyLength: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keyLength, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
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

/** Used when the account is unknown or has no password yet, so a miss takes as long as a wrong password. */
export const DUMMY_HASH =
  "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";
