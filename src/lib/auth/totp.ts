import { createHmac, randomBytes } from "node:crypto";

/**
 * The second factor for privileged roles (AC-04): a six-digit code from an authenticator application,
 * RFC 6238 (TOTP, SHA-1, 30-second steps), the scheme every authenticator app reads.
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=-]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const index = ALPHABET.indexOf(ch);
    if (index < 0) throw new Error("Not a base32 key.");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function newSecret(): string {
  return base32Encode(randomBytes(20));
}

export function codeAt(secret: string, unixSeconds: number): string {
  const counter = Math.floor(unixSeconds / 30);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const offset = mac[mac.length - 1] & 15;
  const bin = ((mac[offset] & 127) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}

/** The 30-second step a code belongs to (this step or the one either side, for clocks a little apart), or null. */
export function matchStep(secret: string, code: string, now: number = Date.now()): number | null {
  const clean = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const t = Math.floor(now / 1000);
  for (const shift of [-30, 0, 30]) if (codeAt(secret, t + shift) === clean) return Math.floor((t + shift) / 30);
  return null;
}

export function checkCode(secret: string, code: string, now: number = Date.now()): boolean {
  return matchStep(secret, code, now) !== null;
}

export function otpauthUri(secret: string, account: string): string {
  return `otpauth://totp/${encodeURIComponent(`AEGIS:${account}`)}?secret=${secret}&issuer=AEGIS&algorithm=SHA1&digits=6&period=30`;
}
