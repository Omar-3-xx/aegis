import { createHash } from "node:crypto";
import { AegisError, audit, recordEvent, SYSTEM } from "./audit.ts";
import { lines } from "./issue-setup.ts";
import { madeOn, monthAfter, monthOf, monthSaid, SIGN_DAYS } from "./month-days.ts";
import { figuresOf, type MonthFigures } from "./month-figures.ts";
import { ceoSignsIn, isMonth, pageOf, pages, type MonthPage } from "./month-pages.ts";
import { APPROVER } from "./quality-record.ts";
import { signature } from "./signature.ts";
import { tx, type Db } from "./store/db.ts";
import { addWorkingDays, cairoDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";
import { countOf, inWords } from "./words.ts";

/**
 * MN-01 to MN-05: the page of the month. On its first working day AEGIS makes one page of the month before, always: harm and
 * recalls first, then what is late and with whom, what came back, what waits for a decision and what comes next
 * (month-figures.ts). A Quality Approver signs that they read it, and that signature is the monthly review of the logs of
 * complaints, deviations, audits and releases, each with its own figures. Not signed in five working days, it goes to the
 * Chief Executive Officer as it stands, and says so. What was kept is never changed.
 */

/** MN-03: whether the figures ask for a word on what is done about them. */
export const asksForWord = (f: Pick<MonthFigures, "danger" | "late" | "cameBack">): boolean => f.danger.length + f.late.length + f.cameBack.length > 0;
/** The two halves of the headline: harm and recalls first, then what is late. What ended since the month began is said as well: it did happen. */
export function headlineOf(f: Pick<MonthFigures, "danger" | "late">): [string, string] {
  const open = f.danger.filter((d) => !d.ended), n = open.length, late = open.filter((d) => d.late).length, over = f.danger.length - n;
  if (!f.danger.length) return ["No harm, and no recall.", f.late.length ? `${inWords(f.late.length, "thing is", "things are")} late.` : "Nothing is late."];
  if (!n) return [`${inWords(over, "thing was", "things were")} dangerous.`, over === 1 ? "It is over." : "They are over."];
  return [`${inWords(n, "thing is", "things are")} dangerous.`, !late ? (n === 1 ? "It is open, and on time." : "They are open, and on time.") : n === 1 ? "It is late." : `${inWords(late, "of them is", "of them are")} late.`];
}
/** What the signer saw, so that a page that moved since is read again before it is signed. */
export const printOf = (f: MonthFigures): string => createHash("sha256").update(JSON.stringify(f)).digest("hex");

// ── Making it, and signing it ──

/** The first day AEGIS wrote anything: there is no page of a month before it. */
const began = (db: Db): string | null => {
  const { at } = db.prepare("SELECT MIN(at) AS at FROM audit_events").get() as { at: string | null };
  return at ? cairoDay(at) : null;
};

/**
 * MN-01, MN-04: makes the page of every month that ended and has none, on its first working day or on the first night after
 * it, and passes on to the Chief Executive Officer what nobody signed in time. It works from what the store holds, so doing it
 * twice does nothing twice, and nights that were missed skip no month.
 */
export function settleMonths(db: Db, now = nowIso()): { made: string[]; passed: string[] } {
  const today = cairoDay(now), last = monthAfter(monthOf(today), -1);
  return tx(db, () => {
    const start = began(db), newest = pages(db)[0]?.month, made: string[] = [];
    for (let month = newest ? monthAfter(newest) : start ? monthOf(start) : monthAfter(last); month <= last && today >= madeOn(month); month = monthAfter(month)) {
      db.prepare("INSERT INTO month_pages (month, made_on, made_at, due_on) VALUES (?, ?, ?, ?)").run(month, today, now, addWorkingDays(today, SIGN_DAYS));
      made.push(month);
      recordEvent(db, SYSTEM, { action: "Page of the month made", entity: "month", ref: month, summary: `The page of ${monthSaid(month)} is made, for a ${APPROVER} to read and sign by ${showDate(pageOf(db, month)!.due_on)}.` }, now);
    }
    const passed = pages(db).filter((p) => !p.figures && p.due_on < today).map((p) => {
      db.prepare("UPDATE month_pages SET passed_at = ?, figures = ?, frozen_at = ? WHERE month = ?").run(now, JSON.stringify(figuresOf(db, p.month, now)), now, p.month);
      recordEvent(db, SYSTEM, {
        action: "Page of the month passed on unsigned", entity: "month", ref: p.month,
        summary: `Nobody signed the page of ${monthSaid(p.month)} by ${showDate(p.due_on)}. It goes to the Chief Executive Officer as it stands, and says that it was not reviewed yet.${ceoSignsIn(db) ? "" : " They cannot sign in to AEGIS, so somebody of Quality gives it to them by hand."}`,
      }, now);
      return p.month;
    });
    return { made, passed };
  });
}

/** MN-03: the signature. It is the review of the four logs too, each kept with its own figures as its own review keeps them. */
export function signMonth(db: Db, user: User, month: string, input: { note: string; shown: string }, now = nowIso()): MonthPage {
  const sign = signature(db, user);
  assertCan(user, "approveQuality");
  const page = pageOf(db, month);
  if (!page) throw new AegisError(isMonth(month) ? `The page of ${monthSaid(month)} is not made yet. It is made on the first working day after it.` : "There is no page of that month.");
  if (page.signed_at) throw new AegisError(`${page.signer} signed this page already.`);
  const f = page.figures ?? figuresOf(db, month, now);
  if (input.shown !== printOf(f)) throw new AegisError("Something changed since you opened this page. Read it again, then sign it.");
  const typed = input.note.trim();
  const note = typed || asksForWord(f) ? lines(typed, "what is done about what the page shows", 5, 4000) : "";
  const said = monthSaid(month);
  tx(db, () => {
    sign("month", month, `the page of ${said} was read, with the logs of complaints, deviations, audits and releases`);
    db.prepare("UPDATE month_pages SET signed_by = ?, signed_at = ?, note = ?, figures = ?, frozen_at = ? WHERE month = ?").run(user.id, now, note, JSON.stringify(f), page.frozen_at ?? now, month);
    const by = actorOf(user), with_ = `with the page of ${said}`;
    audit(db, by, {
      action: "Page of the month signed", entity: "month", ref: month,
      summary: `${user.name} read and signed the page of ${said}: ${countOf(f.open.length, "record")} open, ${f.late.length} late, ${f.closed.length} closed in the month, ${countOf(f.cameBack.length, "thing")} that came back.${page.passed_at ? " It had gone to the Chief Executive Officer unsigned." : ""}${note ? ` ${note}` : ""}`,
      after: { month, figuresOf: f.readOn, open: f.open.length, late: f.late.length, closed: f.closed.length, training: f.training.onTimePct, note },
    }, now);
    const { complaints: c, deviations: d, audits: a, releases: r, nonconformance: n } = f.logs;
    const log = (action: string, entity: string, ref: string, summary: string, after: object) => audit(db, by, { action, entity, ref, summary: `${user.name} reviewed ${summary}${note ? ` ${note}` : ""}`, after: { ...after, note, page: month } }, now);
    const day = cairoDay(now);
    log("Complaint Log reviewed", "complaint-log", day, `the Complaint Log ${with_}: ${c.open} open, ${c.late.length} with something late, ${c.repeated.length} that came back.`, c);
    log("Deviation Log reviewed", "deviation-log", day, `the Deviation Log ${with_}: ${d.open.length} open, ${d.overdue.length} overdue, ${d.repeats.length} repeats in the month.`, d);
    log("Audit Log reviewed", "audit-log", day, `the Audit Finding and CAPA Log ${with_}: ${a.findings} findings open in ${a.open} audits, ${a.late.length} audits with something late, ${a.overdueActions.length} overdue actions.`, a);
    log("Release report reviewed", "release-register", month, `the release report ${with_}: ${r.released.length} released, ${r.rejected.length} rejected, ${r.held.length} held in the month; ${r.open} open, ${r.late.length} late.`, { ...r, nonconformance: n });
  });
  return pageOf(db, month)!;
}
