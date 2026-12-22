import { codeWithVersion, getDocumentById, getIssue, pad, type DocType, type IssueRow, type IssueStatus } from "./documents.ts";
import type { Hands } from "./one-owner.ts";
import { num } from "./settings.ts";
import { needsEffectiveCopy } from "./sop-text.ts";
import type { Db } from "./store/db.ts";
import { addDays, addWorkingDays, cairoDay, showDate } from "./time.ts";
import { can, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * PC-01 to PC-09: numbered printed copies, as QAS001 7.3 asks for them. Document Control gives a copy of the Effective
 * issue a number, a place and a person who keeps it, prints it with the blue stamp, and has it signed for. When the issue
 * stops being Effective every copy of it is to be collected, at once and by itself: where a copy stands is worked out
 * from its own state and the status of its issue, never written down twice.
 *
 * This file reads; everything that changes a copy is in copy-work.ts.
 */
export type CopyState = "issued" | "received" | "returned" | "destroyed" | "lost" | "void";
export type CopyEventKind = "issued" | "printed" | "received" | "handed" | "reviewed" | "returned" | "lost" | "destroyed" | "void";

/** Where a copy stands, in the words of the screen. */
export const STANDS = {
  to_print: "To print",
  to_sign: "To be signed for",
  in_use: "In use",
  to_collect: "To collect",
  to_void: "Never printed",
  returned: "Handed back",
  destroyed: "Destroyed",
  lost: "Lost",
  void: "Not used",
} as const;
export type Stand = keyof typeof STANDS;

/** GEN-16: the same words on the page of the person who keeps the copy. */
export const STANDS_AR: Record<Stand, string> = {
  to_print: "لم تُطبع بعد", to_sign: "تنتظر توقيع الاستلام", in_use: "مستخدمة", to_collect: "مطلوب إعادتها", to_void: "لم تُطبع", returned: "أُعيدت", destroyed: "أُعدمت", lost: "مفقودة", void: "ملغاة",
};

/** The colour a stand is shown in: one of the tags AEGIS already has. */
export const STAND_TAG: Record<Stand, string> = {
  to_print: "draft", to_sign: "approved", in_use: "effective", to_collect: "overdue", to_void: "draft", returned: "open", destroyed: "obsolete", lost: "overdue", void: "cancelled",
};

export const COPY_EVENTS: Record<CopyEventKind, string> = {
  issued: "Number given", printed: "Printed", received: "Signed for", handed: "Given to another person", reviewed: "Stamped Reviewed",
  returned: "Handed back", lost: "Reported lost", destroyed: "Destroyed", void: "Not used",
};

export type CopyRow = {
  id: number;
  issue_id: number;
  copy_no: number;
  department: string;
  department_name: string;
  place: string;
  holder_id: number;
  holder: string;
  holder_active: boolean;
  replaces_id: number | null;
  state: CopyState;
  prints: number;
  /** The periodic review the paper carries: printed on it, or stamped on it by hand. */
  reviewed_on: string | null;
  issued_at: string;
  issued_by: number;
  issuer: string;
  code: string;
  title: string;
  type: DocType;
  document_id: number;
  issue_no: number;
  issue_status: IssueStatus;
  obsolete_on: string | null;
  last_reviewed_on: string | null;
  stand: Stand;
};

export type CopyEvent = { id: number; copy_id: number; kind: CopyEventKind; on_day: string; at: string; by_id: number; by: string; holder_id: number; holder: string; note: string };

const SELECT = `SELECT c.*, u.name AS holder, u.status AS holder_status, g.name AS issuer, p.name AS department_name, d.id AS document_id, d.code, d.title, d.type,
    i.issue_no, i.status AS issue_status, i.obsolete_on, i.last_reviewed_on
  FROM pc_copies c JOIN issues i ON i.id = c.issue_id JOIN documents d ON d.id = i.document_id JOIN users u ON u.id = c.holder_id
  JOIN users g ON g.id = c.issued_by JOIN departments p ON p.code = c.department`;

function standOf(c: Pick<CopyRow, "state" | "prints" | "issue_status">): Stand {
  if (c.state !== "issued" && c.state !== "received") return c.state;
  const inForce = c.issue_status === "effective";
  if (!c.prints) return inForce ? "to_print" : "to_void";
  return !inForce ? "to_collect" : c.state === "received" ? "in_use" : "to_sign";
}

function rows(db: Db, where = "", ...args: (string | number)[]): CopyRow[] {
  return (db.prepare(`${SELECT} ${where} ORDER BY d.code, i.issue_no DESC, c.copy_no`).all(...args) as (Omit<CopyRow, "stand" | "holder_active"> & { holder_status: string })[])
    .map(({ holder_status, ...c }) => ({ ...c, holder_active: holder_status === "active", stand: standOf(c) }));
}

export const allCopies = (db: Db): CopyRow[] => rows(db);
export const copiesOf = (db: Db, documentId: number): CopyRow[] => rows(db, "WHERE d.id = ?", documentId);
export const copiesOfIssue = (db: Db, issueId: number): CopyRow[] => rows(db, "WHERE c.issue_id = ?", issueId);
export const getCopy = (db: Db, id: number): CopyRow | null => rows(db, "WHERE c.id = ?", id)[0] ?? null;

/** PC-09: the copies a person keeps, or still has to hand back. */
export const copiesHeldBy = (db: Db, userId: number): CopyRow[] => rows(db, "WHERE c.holder_id = ? AND c.prints > 0 AND c.state IN ('issued', 'received')", userId);

export function eventsOf(db: Db, copyId: number): CopyEvent[] {
  return db.prepare('SELECT e.*, b.name AS "by", h.name AS holder FROM pc_events e JOIN users b ON b.id = e.by_id JOIN users h ON h.id = e.holder_id WHERE e.copy_id = ? ORDER BY e.id').all(copyId) as CopyEvent[];
}

export const lastEvent = (events: CopyEvent[], kind: CopyEventKind): CopyEvent | null => events.filter((e) => e.kind === kind).at(-1) ?? null;

/** PC-09: the roles that read every issue see every copy; a person sees the ones they keep. */
export const seesCopies = (user: User): boolean => can(user, "readAllIssues");
export const seesCopy = (user: User, c: Pick<CopyRow, "holder_id">): boolean => seesCopies(user) || c.holder_id === user.id;

export const copyNo = (c: Pick<CopyRow, "copy_no">): string => pad(c.copy_no, 2);
/**
 * A copy as the screens name it: its number with its issue, "Copy 01, issue 02". Each issue numbers its copies from 01 (PC-01),
 * so the number alone names two papers once a new issue starts (the ease-of-use audit of 19 December 2026).
 */
export const copyLabel = (c: Pick<CopyRow, "copy_no" | "issue_no">): string => `Copy ${copyNo(c)}, issue ${pad(c.issue_no, 2)}`;
/** GEN-16: the same name on the page of the person who keeps the copy. */
export const copyLabelAr = (c: Pick<CopyRow, "copy_no" | "issue_no">): string => `النسخة ${copyNo(c)}، الإصدار ${pad(c.issue_no, 2)}`;
const inWords = (c: Pick<CopyRow, "copy_no" | "issue_no">): string => `copy ${copyNo(c)}, issue ${pad(c.issue_no, 2)},`;
export const copyName = (c: Pick<CopyRow, "copy_no" | "code" | "type" | "issue_no">): string => `copy ${copyNo(c)} of ${codeWithVersion(c, c.issue_no)} issue ${pad(c.issue_no, 2)}`;

/** PC-04: the day by which every copy of a replaced issue is back. QAS001 gives none, so Quality sets it (P-09). */
export function collectBy(db: Db, c: Pick<CopyRow, "stand" | "obsolete_on">): string | null {
  return c.stand === "to_collect" && c.obsolete_on ? addWorkingDays(c.obsolete_on, num(db, "P-09")) : null;
}

/** PC-08: the issue was reviewed with no change since this paper was printed or stamped. */
export const needsReviewStamp = (c: CopyRow): boolean => (c.stand === "in_use" || c.stand === "to_sign") && !!c.last_reviewed_on && c.reviewed_on !== c.last_reviewed_on;

/** PC-01: why no copy of this issue may be given; null when one may. */
export function whyNotIssue(db: Db, issue: IssueRow | null): string | null {
  if (!issue || issue.status !== "effective") return "A numbered copy is given only of the issue in use.";
  if (!(issue.effective_sha256 ?? issue.file_sha256)) return "This issue has no file to print.";
  if (needsEffectiveCopy(db, issue)) return "Its paper still says Draft. Make the Effective copy first, on the page of the document.";
  return null;
}

const placeOf = (c: Pick<CopyRow, "department" | "place">) => `${c.department}|${c.place.toLowerCase()}`;

/** PC-01: the places that kept the issue before this one and have no copy of this one yet. */
export function placesBefore(db: Db, issueId: number): CopyRow[] {
  const issue = getIssue(db, issueId);
  if (!issue) return [];
  const all = copiesOf(db, issue.document_id);
  const before = all.filter((c) => c.issue_no < issue.issue_no && c.state !== "void");
  const last = Math.max(0, ...before.map((c) => c.issue_no));
  const served = new Set(all.filter((c) => c.issue_id === issueId && c.state !== "void").map(placeOf));
  const list = before.filter((c) => {
    if (c.issue_no !== last || served.has(placeOf(c))) return false;
    // A copy handed back while its issue was still in use was no longer needed there, unless another took its place.
    const back = lastEvent(eventsOf(db, c.id), "returned");
    return !(back && c.obsolete_on && back.on_day < c.obsolete_on);
  });
  return list.filter((c, i) => list.findLastIndex((x) => placeOf(x) === placeOf(c)) === i);
}

/** PC-02: why this copy cannot be printed now; null when it can. */
export function whyNotPrint(c: CopyRow): string | null {
  if (c.state === "received") return `Copy ${copyNo(c)} is signed for, so it is not printed again. If the paper is damaged, record that it was handed back and give a new copy.`;
  if (c.state !== "issued" || c.issue_status !== "effective") return "This copy is no longer given out, so it is not printed.";
  return null;
}

// ── The register (PC-09) ──

export const COPY_VIEWS = { out: "In use", collect: "To collect", destroy: "To destroy", ended: "Ended" } as const;
export type CopyView = keyof typeof COPY_VIEWS;
const IN_VIEW: Record<CopyView, Stand[]> = {
  out: ["to_print", "to_sign", "in_use"], collect: ["to_collect", "to_void"], destroy: ["returned"], ended: ["destroyed", "lost", "void"],
};
export const inView = (c: CopyRow, view: CopyView): boolean => IN_VIEW[view].includes(c.stand);

/** PC-04: what a person with the paper in their hand is told when they scan it: whether they may work from it. */
export function verdict(c: CopyRow): { good: boolean; says: string } {
  if (inView(c, "out")) return { good: true, says: "This is a copy of the issue in use." };
  if (inView(c, "collect")) return { good: false, says: "This is a copy of an old issue. Do not work from it. Hand it to Document Control." };
  if (c.stand === "lost") return { good: false, says: "This copy was reported lost. Do not work from it. Hand it to Document Control." };
  return { good: false, says: "This copy is not in use any more. Do not work from it. Hand it to Document Control." };
}

export type Distribution = { copy: CopyRow; received: CopyEvent | null; old: CopyRow | null; collected: CopyEvent | null };

/** QAS001-F02: who got each copy of an issue and signed for it, and the old copy taken back in its place. */
export function distributionOf(db: Db, issueId: number): Distribution[] {
  return copiesOfIssue(db, issueId).filter((c) => c.state !== "void").map((copy) => {
    const old = copy.replaces_id ? getCopy(db, copy.replaces_id) : null;
    const signed = lastEvent(eventsOf(db, copy.id), "received");
    // Signed for by the person who keeps it now: after it changed hands, the new person signs again.
    return { copy, received: signed && signed.holder_id === copy.holder_id ? signed : null, old, collected: old ? lastEvent(eventsOf(db, old.id), "returned") : null };
  });
}

export type CopyReportRow = { cells: string[]; href?: string; late?: boolean };
export const COPY_COLUMNS = ["Code", "Title", "Issue", "Copy", "Department", "Place", "Kept by", "Given on", "Signed for", "Handed back", "Stands"];

export function copyRows(db: Db, department: string, today: string): CopyReportRow[] {
  return allCopies(db).filter((c) => !department || c.department === department).map((c) => {
    const events = eventsOf(db, c.id);
    const due = collectBy(db, c);
    const day = (kind: CopyEventKind) => showDate(lastEvent(events, kind)?.on_day);
    return {
      href: `/documents/copies/${c.id}`, late: !!due && due < today,
      cells: [codeWithVersion(c, c.issue_no), c.title, pad(c.issue_no, 2), copyNo(c), c.department_name, c.place, c.holder, showDate(cairoDay(c.issued_at)), day("received"), day("returned"), STANDS[c.stand]],
    };
  });
}

/** QAS001-F04: the destruction record of the printed copies. */
export const DESTROYED_COLUMNS = ["Title", "Code", "Issue", "Copy", "Kind", "Became obsolete", "Destroyed on", "How", "Destroyed by"];

export function destroyedRows(db: Db, period: { from: string; to: string }): CopyReportRow[] {
  const ended = db.prepare("SELECT copy_id FROM pc_events WHERE kind = 'destroyed' AND (? = '' OR on_day >= ?) AND (? = '' OR on_day <= ?) ORDER BY on_day, id")
    .all(period.from, period.from, period.to, period.to) as { copy_id: number }[];
  return ended.map(({ copy_id }) => {
    const c = getCopy(db, copy_id)!;
    const e = lastEvent(eventsOf(db, copy_id), "destroyed")!;
    return { href: `/documents/copies/${c.id}`, cells: [c.title, codeWithVersion(c, c.issue_no), pad(c.issue_no, 2), copyNo(c), c.type, c.obsolete_on ? showDate(c.obsolete_on) : "Still in use", showDate(e.on_day), e.note, e.by] };
  });
}

// ── What waits for a person ──

export type CopyTask = { key: string; group: "incoming" | "outgoing" | "notifications"; title: string; detail: string; href: string; due: string | null; since: string; urgent?: boolean; clearable?: boolean; hands?: Hands; sender?: Hands; on?: [string, string] };

const DAYS_TOLD = 14;
const nameOf = (c: Pick<CopyRow, "code" | "type" | "issue_no" | "title">) => `${codeWithVersion(c, c.issue_no)} ${c.title}`;
const papers = (n: number) => countOf(n, "printed copy", "printed copies");
const names = (cs: CopyRow[]) => [...new Set(cs.map((c) => c.holder))].join(", ");

/** PC-03 to PC-08: to a person, each copy they sign for or hand back; to Document Control, one line for each issue. */
export function copyTasks(db: Db, user: User, today = cairoDay()): CopyTask[] {
  const out: CopyTask[] = [];
  for (const c of copiesHeldBy(db, user.id)) {
    const base = { title: nameOf(c), href: `/documents/copies/${c.id}`, on: ["document", c.code] as [string, string], sender: { right: "manageCopies", when: (u) => u.id !== user.id, on: ["document", c.code] } satisfies Hands };
    if (c.stand === "to_sign") out.push({ ...base, key: `pc-sign:${c.id}`, group: "incoming", detail: `Sign that you have printed ${inWords(c).slice(0, -1)}`, due: null, since: eventsOf(db, c.id).at(-1)!.at });
    if (c.stand === "to_collect") out.push({ ...base, key: `pc-back:${c.id}`, group: "incoming", detail: `Hand printed ${inWords(c)} back to Document Control. Do not work from it`, due: collectBy(db, c), since: `${c.obsolete_on}T00:00:00.000Z` });
  }
  if (!can(user, "takeBackCopies")) return out;

  const controller = can(user, "manageCopies");
  const all = allCopies(db);
  for (const issueId of new Set(all.map((c) => c.issue_id))) {
    const list = all.filter((c) => c.issue_id === issueId);
    const [first] = list;
    const of = (...stands: Stand[]) => list.filter((c) => stands.includes(c.stand));
    const add = (cs: CopyRow[], key: string, group: CopyTask["group"], detail: string, more: { due?: string | null; urgent?: boolean; hands?: Hands } = {}) => {
      if (!cs.length) return;
      const since = cs.map((c) => eventsOf(db, c.id).at(-1)!.at).sort()[0];
      out.push({ key: `${key}:${issueId}`, group, title: nameOf(first), detail, href: `/documents/${first.code}/copies`, due: null, since, ...(group === "incoming" ? { hands: { right: "manageCopies", on: ["document", first.code] } satisfies Hands } : {}), ...more });
    };
    const collect = of("to_collect").filter((c) => c.holder_id !== user.id);
    // Whoever keeps one of them reads the others only, so their line is their own.
    const takes = (cs: CopyRow[]): Hands => ({ right: "takeBackCopies", when: (u) => !cs.some((c) => c.holder_id === u.id), on: ["document", first.code] });
    add(collect, "pc-collect", "incoming", `Collect ${papers(collect.length)} of the old issue from ${names(collect)}`, { due: collect[0] && collectBy(db, collect[0]), hands: takes(of("to_collect")) });
    const back = of("returned");
    add(back, "pc-destroy", "incoming", `Destroy ${papers(back.length)} that came back, and record it`, { hands: takes([]) });
    if (!controller) continue;
    const print = of("to_print");
    add(print, "pc-print", "incoming", `Print ${countOf(print.length, "numbered copy", "numbered copies")}`);
    const never = of("to_void");
    add(never, "pc-void", "incoming", `${countOf(never.length, "copy was", "copies were")} never printed. Set ${never.length === 1 ? "its number" : "their numbers"} aside`);
    const sign = of("to_sign").filter((c) => c.holder_active && c.holder_id !== user.id);
    add(sign, "pc-wait", "outgoing", `${countOf(sign.length, "printed copy", "printed copies")} to be signed for by ${names(sign)}`);
    const stamp = list.filter(needsReviewStamp);
    add(stamp, "pc-stamp", "incoming", `Reviewed with no change. Stamp ${papers(stamp.length)}`);
    const left = of("to_print", "to_sign", "in_use").filter((c) => !c.holder_active);
    add(left, "pc-left", "incoming", `${names(left)} left and kept ${papers(left.length)}. Give ${left.length === 1 ? "it" : "them"} to another person`, { urgent: true });
  }

  if (controller) {
    const replaced = db.prepare(
      `SELECT DISTINCT e.id FROM issues e JOIN issues o ON o.document_id = e.document_id AND o.issue_no < e.issue_no JOIN pc_copies c ON c.issue_id = o.id WHERE e.status = 'effective'`,
    ).all() as { id: number }[];
    for (const { id } of replaced) {
      const places = placesBefore(db, id);
      if (!places.length) continue;
      const issue = getIssue(db, id)!;
      const doc = getDocumentById(db, issue.document_id)!;
      out.push({
        key: `pc-new:${id}`, group: "incoming", title: nameOf({ ...doc, issue_no: issue.issue_no }), detail: `Give the new issue to the ${countOf(places.length, "place", "places")} that kept a printed copy of the old one`,
        href: `/documents/${doc.code}/copies`, due: null, since: `${issue.effective_date}T00:00:00.000Z`, hands: { right: "manageCopies", on: ["document", doc.code] },
      });
    }
  }
  if (can(user, "approveQuality")) {
    for (const c of all.filter((x) => x.stand === "lost")) {
      const e = lastEvent(eventsOf(db, c.id), "lost")!;
      if (e.by_id === user.id || cairoDay(e.at) < addDays(today, -DAYS_TOLD)) continue;
      out.push({ key: `pc-lost:${e.id}`, group: "notifications", title: nameOf(c), detail: `Printed ${inWords(c)} kept by ${c.holder}, is lost. ${e.note}`, href: `/documents/copies/${c.id}`, due: null, since: e.at, clearable: true });
    }
  }
  return out;
}
