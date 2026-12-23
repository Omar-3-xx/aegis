import { AegisError, audit, recordEvent, SYSTEM } from "./audit.ts";
import { lines } from "./issue-setup.ts";
import type { Hands } from "./one-owner.ts";
import { isQuality } from "./quality-record.ts";
import type { GAP_KINDS } from "./store/month-schema.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, cairoDay, nowIso, showDate } from "./time.ts";
import { matrixGaps } from "./training.ts";
import { actorOf, can, ROLE_LABELS, type Role, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * GP-01 to GP-03: what is missing in the system itself. Every Sunday AEGIS looks for a document in use that no job title is
 * given, a job title with no training, somebody with a role and no password, a role nobody stands in for, and a form whose SOP
 * is not in use. Each stands with whoever can mend it, one line for each kind, and nobody is sent a message about it. A line
 * leaves by itself once it is mended; one that is intended is said so once, with a reason, and does not come back.
 */
export type GapKind = (typeof GAP_KINDS)[number];
type Right = NonNullable<Hands["right"]>;

export const GAPS: Record<GapKind, { title: string; why: string; /** Who can mend it. */ right: Right; one: string; many: string; href: (ref: string) => string; mend: string }> = {
  sops: { title: "Documents no job title is given", why: "Nobody is asked to read them", right: "manageTraining", one: "document in use is given to no job title", many: "documents in use are given to no job title", href: () => "/training/matrix", mend: "Choose who reads it" },
  titles: { title: "Job titles with no training", why: "Whoever holds one is asked to read nothing", right: "manageTraining", one: "job title has no training", many: "job titles have no training", href: () => "/training/matrix", mend: "Choose what it reads" },
  passwords: { title: "Roles that cannot sign in", why: "Their work cannot be done in AEGIS", right: "manageUsers", one: "person holds a role and has no password", many: "people hold a role and have no password", href: (ref) => `/people/${ref}`, mend: "Open their account" },
  roles: { title: "Roles with no stand-in", why: "When one person is away, that work stops", right: "manageUsers", one: "role has nobody to stand in", many: "roles have nobody to stand in", href: () => "/people", mend: "See the people" },
  forms: { title: "Forms with no SOP in use", why: "Nothing says how they are filled in", right: "manageDocuments", one: "form has no SOP in use", many: "forms have no SOP in use", href: (ref) => `/documents/${ref}`, mend: "Open the form" },
};
export const GAP_ORDER = Object.keys(GAPS) as GapKind[];

/** What is missing at this moment: what it is, by a name that stays the same, and how it reads. */
type Now = { kind: GapKind; ref: string; says: string };
/** A role nobody holds is another thing than one with nobody to stand in for it: what was said of the second is no word on the first. */
const nobody = (role: Role): Now => ({ kind: "roles", ref: `${role}${NOBODY}`, says: `${ROLE_LABELS[role]}: nobody` });
const NOBODY = ":nobody";
const keyOf = (g: Pick<Now, "kind" | "ref">) => `${g.kind}\t${g.ref}`;

/** The roles of which one person is not enough. The Inspector is given for a visit; Pharmacovigilance has its deputy. */
const NEEDS_TWO: Role[] = ["system_admin", "document_controller", "quality_approver", "reviewer"];
const WORKS: Role[] = [...NEEDS_TWO, "qppv", "qppv_deputy"];

export function missingNow(db: Db): Now[] {
  const { titles, documents } = matrixGaps(db);
  const own = new Set((db.prepare("SELECT code FROM documents WHERE type IN ('SOP', 'Policy', 'Manual')").all() as { code: string }[]).map((r) => r.code));
  const holders = db.prepare(
    `SELECT r.role, u.id, u.name, u.password_hash IS NOT NULL AS signs FROM user_roles r JOIN users u ON u.id = r.user_id WHERE u.status = 'active' AND r.role IN (${WORKS.map(() => "?").join(", ")}) ORDER BY u.name`,
  ).all(...WORKS) as { role: Role; id: number; name: string; signs: 0 | 1 }[];
  const of = (role: Role) => holders.filter((h) => h.role === role);
  const forms = db.prepare(
    `SELECT f.code, f.title, h.code AS home FROM documents f JOIN issues i ON i.document_id = f.id AND i.status = 'effective'
     JOIN documents h ON h.id = COALESCE((SELECT k.for_id FROM forms_kept k WHERE k.form_id = f.id ORDER BY k.id DESC LIMIT 1), f.parent_id)
     WHERE f.cancelled = 0 AND f.type IN ('Form', 'Appendix') AND (h.cancelled = 1 OR NOT EXISTS (SELECT 1 FROM issues x WHERE x.document_id = h.id AND x.status = 'effective')) ORDER BY f.code`,
  ).all() as { code: string; title: string; home: string }[];
  return [
    ...documents.filter((d) => own.has(d.code)).map((d): Now => ({ kind: "sops", ref: d.code, says: `${d.code} ${d.title}` })),
    ...titles.map((t): Now => ({ kind: "titles", ref: t, says: t })),
    ...[...new Set(holders.filter((h) => !h.signs).map((h) => h.id))].map((id): Now => {
      const theirs = holders.filter((h) => h.id === id);
      return { kind: "passwords", ref: String(id), says: `${theirs[0].name}, ${theirs.map((h) => ROLE_LABELS[h.role]).join(", ")}` };
    }),
    ...WORKS.filter((r) => !of(r).length).map(nobody), ...NEEDS_TWO.filter((r) => of(r).length === 1).map((r): Now => ({ kind: "roles", ref: r, says: `${ROLE_LABELS[r]}: only ${of(r)[0].name}` })),
    ...forms.map((f): Now => ({ kind: "forms", ref: f.code, says: `${f.code} ${f.title}. ${f.home} is not in use` })),
  ];
}

export type Gap = {
  id: number; kind: GapKind; ref: string; says: string; found_at: string; mended_at: string | null;
  /** The last word on it: that it is intended, by whom and why. */
  intended: { reason: string; by: string; at: string } | null;
};
const LAST = `SELECT w.word, w.reason, u.name AS by, w.at FROM gap_words w JOIN gaps_found g ON g.id = w.gap_id JOIN users u ON u.id = w.by_id WHERE g.kind = ? AND g.ref = ? ORDER BY w.id DESC LIMIT 1`;

/** What was found, open or mended. The word on it holds for the same thing whenever it is found again (GP-03). */
export function gapsOf(db: Db, state: "open" | "mended"): Gap[] {
  const rows = db.prepare(`SELECT * FROM gaps_found WHERE mended_at IS ${state === "open" ? "NULL ORDER BY id" : "NOT NULL ORDER BY mended_at DESC, id DESC"}`).all() as Omit<Gap, "intended">[];
  const last = db.prepare(LAST);
  return rows.map((g) => {
    const w = last.get(g.kind, g.ref) as { word: string; reason: string; by: string; at: string } | undefined;
    return { ...g, intended: w?.word === "intended" ? { reason: w.reason, by: w.by, at: w.at } : null };
  });
}

/** What was found and is still so at this moment, in today's words. */
function standing(db: Db): Gap[] {
  const now = new Map(missingNow(db).map((g) => [keyOf(g), g.says]));
  return gapsOf(db, "open").filter((g) => now.has(keyOf(g))).map((g) => ({ ...g, says: now.get(keyOf(g))! }));
}
/** What waits to be mended now, and what is said to be intended. */
export const openGaps = (db: Db): Gap[] => standing(db).filter((g) => !g.intended);
export const intendedGaps = (db: Db): Gap[] => standing(db).filter((g) => g.intended);

const LOOKED = "What is missing was looked for";
/** The day of the last look. */
export function lastLook(db: Db): string | null {
  const row = db.prepare("SELECT at FROM audit_events WHERE entity = 'gaps' AND action = ? ORDER BY seq DESC LIMIT 1").get(LOOKED) as { at: string } | undefined;
  return row ? cairoDay(row.at) : null;
}
const isSunday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() === 0;

/**
 * GP-01, GP-02: each night, what was mended leaves the list with its day, and a role nobody holds any more is found. Each
 * Sunday, or when no look was made for seven days, everything that is missing is looked for and kept. Doing it twice does
 * nothing twice.
 */
export function lookForGaps(db: Db, now = nowIso()): { looked: boolean; found: number; mended: number } {
  const today = cairoDay(now), last = lastLook(db);
  const looked = last !== today && (isSunday(today) || !last || last <= addDays(today, -7));
  return tx(db, () => {
    const missing = missingNow(db);
    // A role that lost the last person who held it has still nobody to stand in: that line is not mended by it.
    const still = new Set(missing.flatMap((g) => [keyOf(g), keyOf({ ...g, ref: g.ref.replace(NOBODY, "") })]));
    const open = gapsOf(db, "open");
    const gone = open.filter((g) => !still.has(keyOf(g)));
    for (const g of gone) db.prepare("UPDATE gaps_found SET mended_at = ? WHERE id = ?").run(now, g.id);
    const known = new Set(open.map(keyOf));
    const fresh = missing.filter((g) => !known.has(keyOf(g)) && (looked || g.ref.endsWith(NOBODY)));
    for (const g of fresh) db.prepare("INSERT INTO gaps_found (kind, ref, says, found_at) VALUES (?, ?, ?, ?)").run(g.kind, g.ref, g.says, now);
    if (gone.length) recordEvent(db, SYSTEM, { action: "What was missing is mended", entity: "gaps", ref: today, summary: `Mended by ${showDate(today)}: ${gone.map((g) => g.says).join("; ")}.`, after: { mended: gone.map((g) => g.says) } }, now);
    if (!looked && fresh.length) recordEvent(db, SYSTEM, { action: "A role nobody holds was found", entity: "gaps", ref: today, summary: `Found on ${showDate(today)}: ${fresh.map((g) => g.says).join("; ")}.`, after: { found: fresh.map((g) => g.says) } }, now);
    if (looked) recordEvent(db, SYSTEM, { action: LOOKED, entity: "gaps", ref: today, summary: `AEGIS looked for what is missing: ${countOf(missing.length, "thing")}, ${fresh.length} of them new.`, after: { missing: missing.length, found: fresh.map((g) => g.says) } }, now);
    return { looked, found: fresh.length, mended: gone.length };
  });
}

/** GP-03: Quality reads what is missing; whoever may mend a line may say that it is intended. */
export const readsGaps = (user: User): boolean => isQuality(user);
export const mendsGap = (user: User, kind: GapKind): boolean => can(user, GAPS[kind].right);

/** Says that a line is intended, with a reason, or takes that back. */
export function sayOfGap(db: Db, user: User, gapId: number, intended: boolean, reason: string, now = nowIso()) {
  const gap = gapsOf(db, "open").find((g) => g.id === gapId);
  if (!gap) throw new AegisError("That line is mended already.");
  if (!mendsGap(user, gap.kind)) throw new AegisError("Somebody who can mend it says that it is intended.");
  if (!!gap.intended === intended) throw new AegisError(intended ? "It is said to be intended already." : "Nobody says that it is intended.");
  const why = lines(reason, intended ? "why it is intended" : "why it is looked for again", 5, 500);
  tx(db, () => {
    db.prepare("INSERT INTO gap_words (gap_id, word, reason, by_id, at) VALUES (?, ?, ?, ?, ?)").run(gap.id, intended ? "intended" : "again", why, user.id, now);
    audit(db, actorOf(user), { action: intended ? "A gap is intended" : "A gap is looked for again", entity: "gaps", ref: gap.ref, summary: `${user.name} says that this is ${intended ? "intended" : "not intended any more"}: ${gap.says}. ${why}`, after: { kind: gap.kind, ref: gap.ref, intended }, reason: why }, now);
  });
}
