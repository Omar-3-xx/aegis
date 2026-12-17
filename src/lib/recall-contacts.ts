import { AegisError, audit, requireReason } from "./audit.ts";
import { oneOf, words } from "./issue-setup.ts";
import { CUSTOMERS } from "./recall.ts";
import { tx, type Db } from "./store/db.ts";
import { addMonths, cairoDay, nowIso } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";

/** RC-09: who to call at any hour, at the store, each distributor, each manufacturer and Sato itself. Quality keeps the list and checks it every year. */
export const CONTACT_KINDS = { ...CUSTOMERS, maker: "Manufacturer", sato: "Sato Pharma" } as const;
export type ContactKind = keyof typeof CONTACT_KINDS;
export type RecallContact = { id: number; name: string; kind: ContactKind; person: string; phone: string; email: string; note: string; checked_on: string | null; checker: string | null; retired: number };

export const contacts = (db: Db, withRetired = false) => db.prepare(
  `SELECT c.id, c.name, c.kind, c.person, c.phone, c.email, c.note, c.checked_on, u.name AS checker, c.retired FROM rc_contacts c LEFT JOIN users u ON u.id = c.checked_by ${withRetired ? "" : "WHERE c.retired = 0"} ORDER BY c.retired, c.kind, c.name, c.id`,
).all() as RecallContact[];

/** A number is checked once a year. */
export const checkDue = (c: Pick<RecallContact, "checked_on">): string => addMonths(c.checked_on as string, 12);
export const checksDue = (db: Db, today: string) => contacts(db).filter((c) => checkDue(c) <= today);

export type ContactInput = { name: string; kind: string; person: string; phone: string; email: string; note: string };
const short = (v: string, what: string, max: number) => (v.trim() ? words(v, what, 1, max) : "");

export function saveContact(db: Db, user: User, contactId: number | null, input: ContactInput, reason = "", now = nowIso()): number {
  assertCan(user, "manageIssues");
  const all = contacts(db, true);
  const old = contactId ? all.find((c) => c.id === contactId) : null;
  if (contactId && !old) throw new AegisError("That contact is not in the list.");
  const c = {
    name: words(input.name, "the name", 2, 200), kind: oneOf(input.kind, CONTACT_KINDS, "what kind of contact it is"), person: words(input.person, "the person to call", 2, 200), phone: words(input.phone, "the number that is answered at any hour", 4, 60),
    email: short(input.email, "the e-mail", 200), note: short(input.note, "the note", 500),
  };
  if (c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)) throw new AegisError("That e-mail address is not complete.");
  // Sato Pharma has several people to call; every other company is there once, so a recall finds one of it.
  if (c.kind !== "sato" && all.some((x) => x.id !== old?.id && !x.retired && x.kind === c.kind && x.name.toLowerCase() === c.name.toLowerCase())) throw new AegisError(`${c.name} is already in the list.`);
  const why = old ? requireReason(reason) : null;
  return tx(db, () => {
    const id = old?.id ?? Number(db.prepare("INSERT INTO rc_contacts (name, kind, person, phone, added_at) VALUES (?, ?, ?, ?, ?)").run(c.name, c.kind, c.person, c.phone, now).lastInsertRowid);
    // A number somebody has just written down was just checked.
    db.prepare("UPDATE rc_contacts SET name = ?, kind = ?, person = ?, phone = ?, email = ?, note = ?, checked_on = ?, checked_by = ? WHERE id = ?").run(c.name, c.kind, c.person, c.phone, c.email, c.note, cairoDay(now), user.id, id);
    const facts = (x: ContactInput) => ({ name: x.name, kind: CONTACT_KINDS[x.kind as ContactKind], person: x.person, phone: x.phone, email: x.email, note: x.note });
    audit(db, actorOf(user), { action: old ? "Recall contact changed" : "Recall contact added", entity: "recall contacts", ref: c.name, summary: `${c.name}: ${c.person}, ${c.phone}.`, before: old ? facts(old) : undefined, after: facts(c), reason: why }, now);
    return id;
  });
}

/** Somebody called the number, and the person answered. */
export function checkContact(db: Db, user: User, contactId: number, now = nowIso()) {
  assertCan(user, "manageIssues");
  const c = contacts(db).find((x) => x.id === contactId);
  if (!c) throw new AegisError("That contact is not in the list.");
  const today = cairoDay(now);
  if (c.checked_on === today) throw new AegisError("It was already checked today.");
  tx(db, () => {
    db.prepare("UPDATE rc_contacts SET checked_on = ?, checked_by = ? WHERE id = ?").run(today, user.id, c.id);
    audit(db, actorOf(user), { action: "Recall contact checked", entity: "recall contacts", ref: c.name, summary: `${c.name}: ${c.person} answered on ${c.phone}.`, before: { checked: c.checked_on }, after: { checked: today } }, now);
  });
}

export function retireContact(db: Db, user: User, contactId: number, retire: boolean, reason: string, now = nowIso()) {
  assertCan(user, "manageIssues");
  const c = contacts(db, true).find((x) => x.id === contactId);
  if (!c || !!c.retired === retire) throw new AegisError("Nothing was changed.");
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE rc_contacts SET retired = ? WHERE id = ?").run(retire ? 1 : 0, c.id);
    audit(db, actorOf(user), { action: retire ? "Recall contact taken out of use" : "Recall contact brought back", entity: "recall contacts", ref: c.name, summary: `${c.name}: ${c.person}.`, reason: why }, now);
  });
}
