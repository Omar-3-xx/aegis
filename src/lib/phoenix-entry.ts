import { createHash, createPublicKey, randomBytes, verify, type KeyObject } from "node:crypto";
import { AegisError, audit, recordEvent, SYSTEM } from "./audit.ts";
import { checkPasswordRules, hashPassword } from "./auth/password.ts";
import { goesTo, tellOfPassword, whyNotFromPhoenix } from "./messages.ts";
import { alertAdmins, notice } from "./notices.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso, showTime } from "./time.ts";
import { actorOf, getUser, spendPasses, userByHrId, type User } from "./users.ts";

/**
 * AC-17: an employee chooses their AEGIS password from inside Phoenix, where they have signed in and just typed their
 * Phoenix password again. A passkey is not enough: whoever holds an open Phoenix session can add one. No code is sent to
 * anyone, and nobody hands one over.
 *
 * Phoenix signs a ticket that names the person, good for two minutes and one use. Only Phoenix can sign one: AEGIS holds the
 * public half of the key, which checks a ticket and can never make one. The ticket becomes a pass of fifteen minutes that
 * opens the page where the password is chosen, once. It never signs a person in, and never opens anything else.
 *
 * It is not for whoever controls documents, approves, or administers AEGIS, who set a password with a code and their
 * authenticator as before (AC-04), nor for the QA delegate or the Inspector; not for a locked or a closed account; and only
 * for the people a System Administrator opened AEGIS to in Phoenix (MS-04). The person and their line manager are told at once.
 */
export const TICKET_SECONDS = 120;
export const PASS_MINUTES = 15;
/** The two servers' clocks may differ by this much. */
const CLOCK_SECONDS = 30;
const PREFIX = "aegis-entry.v1.";
/** Tells a visitor nothing about why, or whether anyone has this HR id. */
export const ENDED = "This way in has ended. Open AEGIS again from Phoenix.";

export type Ticket = { hr: string; iat: number; exp: number; jti: string };

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** The public half of Phoenix's key, as its 32 bytes in base64url (AEGIS_PHOENIX_KEY), or nothing until it is set. */
export function phoenixKey(value = process.env.AEGIS_PHOENIX_KEY): KeyObject | null {
  const x = value?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(x)) return null;
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
}

/** What the ticket says, when Phoenix signed it and it is still good. Anything else is nothing. */
export function readTicket(ticket: string, key: KeyObject, now = Date.now()): Ticket | null {
  const parts = /^([A-Za-z0-9_-]{20,600})\.([A-Za-z0-9_-]{86})$/.exec(ticket);
  if (!parts) return null;
  const [, payload, signature] = parts;
  if (!verify(null, Buffer.from(PREFIX + payload), key, Buffer.from(signature, "base64url"))) return null;
  let t: Record<string, unknown>;
  try {
    t = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!t || t.aud !== "aegis" || typeof t.hr !== "string" || !t.hr.trim() || t.hr.length > 60 || t.by !== "password") return null;
  if (typeof t.iat !== "number" || typeof t.exp !== "number" || typeof t.jti !== "string" || t.jti.length < 16) return null;
  const seconds = now / 1000;
  if (t.exp - t.iat > TICKET_SECONDS || t.exp <= t.iat || t.exp + CLOCK_SECONDS < seconds || t.iat - CLOCK_SECONDS > seconds) return null;
  return { hr: t.hr.trim(), iat: t.iat, exp: t.exp, jti: t.jti };
}

const REFUSED = "Way in from Phoenix refused";
/** A refusal is kept in the audit trail. The same one, for the same person or for no one, is written once an hour at most, or anyone could fill the trail. */
function refuse(db: Db, ref: string, entity: "user" | "security", why: string, says: string, now: number): never {
  const summary = `A way in from Phoenix was refused: ${why}`;
  if (!db.prepare("SELECT 1 FROM audit_events WHERE action = ? AND entity = ? AND entity_ref = ? AND summary = ? AND at >= ? LIMIT 1").get(REFUSED, entity, ref, summary, nowIso(now - 3_600_000))) {
    recordEvent(db, SYSTEM, { action: REFUSED, entity, ref, summary }, nowIso(now));
  }
  throw new AegisError(says);
}

/** The first half: the ticket is spent, and a pass for the page of the password is given in its place. */
export function enterFromPhoenix(db: Db, ticket: string, key: KeyObject | null = phoenixKey(), now = Date.now()): { user: User; pass: string } {
  const t = key ? readTicket(ticket, key, now) : null;
  if (!t) refuse(db, "ticket", "security", key ? "the ticket was not signed by Phoenix, or its two minutes had passed." : "the key of Phoenix is not set.", ENDED, now);
  const user = userByHrId(db, t.hr);
  if (!user || user.status !== "active") refuse(db, user?.name ?? t.hr.slice(0, 60), user ? "user" : "security", user ? "the account is disabled." : "Phoenix signed it, and no account in AEGIS has this HR id. Read the staff list.", ENDED, now);
  const why = whyNotFromPhoenix(db, user, goesTo(db));
  if (why) refuse(db, user.name, "user", why, why, now);
  const pass = randomBytes(32).toString("base64url");
  const spent = tx(db, () => {
    // The ticket's own mark is unique in the store: two requests that carry one ticket cannot both pass.
    const done = db.prepare("INSERT OR IGNORE INTO phoenix_entries (ticket_sha256, user_id, pass_sha256, at, ends_at) VALUES (?, ?, ?, ?, ?)")
      .run(sha256(t.jti), user.id, sha256(pass), nowIso(now), now + PASS_MINUTES * 60_000);
    if (done.changes !== 1) return false;
    audit(db, SYSTEM, { action: "Came from Phoenix", entity: "user", ref: user.name, summary: `${user.name} came from Phoenix to choose a password, and typed their Phoenix password again there.` }, nowIso(now));
    return true;
  });
  if (!spent) refuse(db, user.name, "user", "the ticket was already used.", ENDED, now);
  return { user, pass };
}

type Entry = { id: number; user_id: number; ends_at: number; used_at: string | null };
const entryOf = (db: Db, pass: string) => db.prepare("SELECT id, user_id, ends_at, used_at FROM phoenix_entries WHERE pass_sha256 = ?").get(sha256(pass)) as Entry | undefined;

/** Whose page this pass opens, while it does. */
export function holderOfPass(db: Db, pass: string, now = Date.now()): { user: User; entry: Entry } | null {
  const entry = entryOf(db, pass);
  if (!entry || entry.used_at || entry.ends_at < now) return null;
  const user = getUser(db, entry.user_id);
  // Asked again each time: a role given, a lock or a leaving since the ticket closes the way (AEGIS reaches nobody who left).
  return user && !whyNotFromPhoenix(db, user, goesTo(db)) ? { user, entry } : null;
}

/** The second half: the password is kept, whoever was signed in as this person is signed out, and they are told. */
export async function setPasswordFromPhoenix(db: Db, pass: string, password: string, now = Date.now()): Promise<User> {
  if (!holderOfPass(db, pass, now)) throw new AegisError(ENDED);
  checkPasswordRules(password);
  const hash = await hashPassword(password);
  const at = nowIso(now);
  return tx(db, () => {
    // Read again inside the write: two requests with one pass cannot both set a password.
    const holder = holderOfPass(db, pass, now);
    if (!holder || db.prepare("UPDATE phoenix_entries SET used_at = ? WHERE id = ? AND used_at IS NULL").run(at, holder.entry.id).changes !== 1) throw new AegisError(ENDED);
    const { user } = holder;
    const first = !user.has_password;
    db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, failed_attempts = 0 WHERE id = ?").run(hash, user.id);
    // Another ticket or a code still waiting is not a second way in, and no older session goes on.
    spendPasses(db, user.id, at);
    db.prepare("DELETE FROM setup_codes WHERE user_id = ?").run(user.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    audit(db, actorOf(user), {
      action: "Password set", entity: "user", ref: user.name,
      summary: `${user.name} chose ${first ? "their first password" : "a new password"} from Phoenix, having typed their Phoenix password again there.`,
    }, at);
    const manager = user.manager_hr_id ? userByHrId(db, user.manager_hr_id) : null;
    const told = manager?.status === "active" && manager.id !== user.id ? manager : null;
    notice(db, user.id, "Your AEGIS password was set", `Your AEGIS password was set on ${showTime(at)} from Phoenix. Every other session of yours was ended. If you did not set it yourself, tell Quality at once.`, at);
    const subject = `A password was set from Phoenix: ${user.name}`;
    const body = `${user.name} chose their AEGIS password from Phoenix on ${showTime(at)}. If that looks wrong to you, tell Quality at once.`;
    if (told) notice(db, told.id, subject, body, at);
    else alertAdmins(db, subject, `${body} They have no line manager in AEGIS, so you are told instead.`);
    tellOfPassword(db, user, told, at);
    return getUser(db, user.id)!;
  });
}
