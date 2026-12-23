import { AegisError, audit } from "./audit.ts";
import { ceosOf, isCeo } from "./heads.ts";
import { lines } from "./issue-setup.ts";
import { monthSaid } from "./month-days.ts";
import type { MonthFigures } from "./month-figures.ts";
import { signsIn } from "./one-owner.ts";
import { isQuality } from "./quality-record.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso } from "./time.ts";
import { actorOf, assertCan, listUsers, type User } from "./users.ts";

/** What the store holds of the page of each month, and how it reached the Chief Executive Officer (MN-04, MN-05). Its figures are counted in month.ts. */

export type MonthPage = {
  month: string; made_on: string; made_at: string; due_on: string; passed_at: string | null; figures: MonthFigures | null; frozen_at: string | null;
  signed_by: number | null; signer: string | null; signed_at: string | null; note: string;
};
const PAGES = "SELECT p.*, u.name AS signer FROM month_pages p LEFT JOIN users u ON u.id = p.signed_by";
const read = (row: unknown): MonthPage => {
  const r = row as MonthPage & { figures: string | null };
  return { ...r, figures: r.figures ? (JSON.parse(r.figures) as MonthFigures) : null };
};
export const pages = (db: Db): MonthPage[] => db.prepare(`${PAGES} ORDER BY p.month DESC`).all().map(read);
export function pageOf(db: Db, month: string): MonthPage | null {
  const row = db.prepare(`${PAGES} WHERE p.month = ?`).get(month);
  return row ? read(row) : null;
}
export const isMonth = (month: string): boolean => /^20\d\d-(0[1-9]|1[0-2])$/.test(month);

/** MN-05: Quality, and the Chief Executive Officer what reached them. The page opens no record that was closed to its reader. */
export const readsMonth = (user: User): boolean => isQuality(user);
/** What reached the Chief Executive Officer: the pages that were signed, and those whose last day passed without it. */
export const pagesForCeo = (db: Db): MonthPage[] => pages(db).filter((p) => p.figures);

// ── How it reached the Chief Executive Officer (MN-04) ──

export type CeoLine = { id: number; way: "opened" | "by_hand"; signed: 0 | 1; how: string; by: string; at: string };
export const reachedCeo = (db: Db, month: string) => db.prepare(
  "SELECT c.id, c.way, c.signed, c.how, u.name AS by, c.at FROM month_ceo c JOIN users u ON u.id = c.by_id WHERE c.month = ? ORDER BY c.id",
).all(month) as CeoLine[];

/** Whether the page that stands now reached them: a page they had unsigned reaches them again once it is signed. */
export const hasReached = (db: Db, p: MonthPage): boolean => reachedCeo(db, p.month).some((c) => !p.signed_at || !!c.signed);
/** Somebody holds the office in AEGIS and can sign in, so the page is before them on their Home. */
export const ceoSignsIn = (db: Db): boolean => ceosOf(listUsers(db)).some(signsIn);

/** They have it before them: the browser says so once the page is on the screen. */
export function openMonth(db: Db, user: User, month: string, now = nowIso()): boolean {
  const p = pageOf(db, month);
  if (!isCeo(user) || !p?.figures) return false;
  const signed = p.signed_at ? 1 : 0;
  return tx(db, () => {
    if (db.prepare("SELECT 1 FROM month_ceo WHERE month = ? AND way = 'opened' AND signed = ? AND by_id = ?").get(month, signed, user.id)) return false;
    db.prepare("INSERT INTO month_ceo (month, way, signed, by_id, at) VALUES (?, 'opened', ?, ?, ?)").run(month, signed, user.id, now);
    audit(db, actorOf(user), { action: "Page of the month opened", entity: "month", ref: month, summary: `${user.name} opened the page of ${monthSaid(month)}${signed ? "" : ", which was not signed yet"}.` }, now);
    return true;
  });
}

/** The pages nobody can open for the Chief Executive Officer, signed or gone on unsigned: no account of theirs signs in, so somebody of Quality gives them the paper. */
export const toGiveByHand = (db: Db): MonthPage[] => (ceoSignsIn(db) ? [] : pagesForCeo(db).filter((p) => !hasReached(db, p)));
export function giveMonthByHand(db: Db, user: User, month: string, how: string, now = nowIso()) {
  assertCan(user, "manageIssues");
  const page = toGiveByHand(db).find((p) => p.month === month);
  if (!page) throw new AegisError("This page has not gone to the Chief Executive Officer yet, or they have it already.");
  const said = lines(how, "how it was given to the Chief Executive Officer", 5, 500), signed = page.signed_at ? 1 : 0;
  tx(db, () => {
    db.prepare("INSERT INTO month_ceo (month, way, signed, how, by_id, at) VALUES (?, 'by_hand', ?, ?, ?, ?)").run(month, signed, said, user.id, now);
    audit(db, actorOf(user), { action: "Page of the month given by hand", entity: "month", ref: month, summary: `${user.name} gave the page of ${monthSaid(month)}${signed ? "" : ", which was not signed yet,"} to the Chief Executive Officer: ${said}` }, now);
  });
}

/** MN-05: who may print it: whoever may read it. */
export const printsMonth = (db: Db, user: User, month: string): boolean => readsMonth(user) || (isCeo(user) && !!pageOf(db, month)?.figures);
