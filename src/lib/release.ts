import { mayWrite } from "./issue-manager.ts";
import { readAgainBy } from "./month-days.ts";
import { APPROVER, isEnded, isQuality, listRecords, QUALITY, runs, type Next, type QaRecord, type RecordFilter, type State } from "./quality-record.ts";
import { keptFor, mayRecord, teamOf, type Duty, type Member, type Part } from "./quality-steps.ts";
import type { Db } from "./store/db.ts";
import { addWorkingDays, cairoDay, daysBetween, endOfCairoDay, nowIso } from "./time.ts";
import { has, type User } from "./users.ts";

/**
 * Batch release (RL-01 to RL-08), as QAS012 describes it. Every batch a contract manufacturer delivers goes into quarantine
 * on arrival and is checked by the store the same working day. Toll Manufacturing obtains its batch file and Regulatory
 * Affairs confirms its registration; Quality completes the nine checks of the Batch Release Checklist; the QA Manager, or
 * the QA delegate named in writing, releases, rejects or holds it; the store moves a released batch into saleable stock.
 *
 * This file says what a release is, how it stands and what its clocks say. What changes one is in release-work.ts. A
 * product that fails a requirement is a non-conformance report (nonconformance.ts).
 */

/** What the store checks on the receiving form, against the order and the delivery note (QAS012, step 2). */
export const RECEIPT = {
  order: "It matches the order and the delivery note",
  product: "The product name and strength are right",
  batch: "The batch numbers, and the quantity of each, are right",
  dates: "The manufacturing and expiry dates are right",
  packs: "The packs and seals are sound",
  transport: "The transport temperature data are within the label conditions",
} as const;
export type ReceiptKey = keyof typeof RECEIPT;
export const RECEIPT_KEYS = Object.keys(RECEIPT) as ReceiptKey[];

/** The nine checks of the Batch Release Checklist, Part A (QAS012, step 4). */
export const CHECKS = {
  registration: { label: "Product and registration", confirms: "The product, strength, form and pack size match the registration; the registration is in force; the batch was made at the site registered for it." },
  manufacturer: { label: "Manufacturer", confirms: "The manufacturer is on Sato's approved list and its quality agreement is in force." },
  coa: { label: "Certificate of analysis", confirms: "Signed by the manufacturer's quality unit; every test of the registered specification reported and within its limits; batch number and dates match the packs." },
  maker_release: { label: "Manufacturer's release", confirms: "The manufacturer has released the batch under its own quality system, as the quality agreement requires." },
  packs: { label: "Packs and labels", confirms: "A sample of packs examined: the approved artwork and leaflet; batch number and expiry date printed and legible; no damage." },
  changes: { label: "Deviations and changes", confirms: "No open deviation touches the batch; every change that touches it is approved, and where needed by the Authority." },
  complaints: { label: "Complaints and recalls", confirms: "No open complaint or recall touches the batch or its manufacturing run." },
  receipt: { label: "Receipt", confirms: "The receiving record shows the right quantity, sound packs and seals, and transport temperatures within the label conditions." },
  authority: { label: "The Authority", confirms: "Any testing or approval of the batch that its registration or the Authority requires is on file." },
} as const;
export type CheckKey = keyof typeof CHECKS;
export const CHECK_KEYS = Object.keys(CHECKS) as CheckKey[];
export const ANSWERS = { yes: "Yes", no: "No", na: "Not applicable" } as const;
export type Answer = keyof typeof ANSWERS;
export type CheckLine = { answer: Answer; evidence: string; note: string };
export type Checklist = Partial<Record<CheckKey, CheckLine>>;
export type Receipt = Partial<Record<ReceiptKey, { answer: "yes" | "no"; note: string }>>;

export const DECISIONS = { released: "Released", rejected: "Rejected", held: "Held until named information arrives" } as const;
export type DecisionKind = keyof typeof DECISIONS;

/** The times of QAS012, which are Sato's own proposal. */
export const DAYS = { checklist: 3, decide: 2 } as const;

/** Who works on a release, beside its owner. */
export const RELEASE_PARTS: Part[] = ["quality", "maker", "regulatory", "store"];

// ── The steps (RL-03, RL-05) ──

type Step = {
  label: string;
  part: Part | "approver";
  ref?: string; detail: string;
  many?: boolean;
  /** It needs a document. */
  evidence?: boolean;
  after?: StepKind;
};
const ALL = {
  registration: { label: "Regulatory Affairs confirmed the registration", part: "regulatory", detail: "The registered specification and the approved artwork in force, and that the registration is valid" },
  file_complete: { label: "The batch file is complete", part: "maker", detail: "What it holds: the certificate of analysis, the manufacturer's release, and any deviation, out-of-specification result or change that touched the batch, with its outcome", evidence: true, after: "registration" },
  chased: { label: "The batch file was chased", part: "maker", detail: "What is missing, and whom it was asked of", many: true },
  manager_review: { label: "The QA Manager reviewed the delegate's release", part: "approver", detail: "What the review found" },
} satisfies Record<string, Omit<Step, "after"> & { after?: string }>;
export type StepKind = keyof typeof ALL;
export const STEPS: Record<StepKind, Step> = ALL as Record<StepKind, Step>;
export const stepLabel = (kind: StepKind) => STEPS[kind].label;

// ── What is written in one ──

export type Batch = {
  product: string; strength: string; form: string; pack: string; maker: string; batch: string; quantity: number; unit: string; made_on: string; expiry: string; arrived_at: string; delivery_ref: string;
  receipt: Receipt; receipt_at: string | null; receipt_by_id: number | null; receipt_by: string | null;
  checklist: Checklist; check_no: number; checked_at: string | null; checked_by_id: number | null; checked_by: string | null;
  stocked_at: string | null; stocked_by: string | null; stocked_qty: number | null; stock_ref: string;
};
export type Decision = { no: number; check_no: number; decision: DecisionKind; reason: string; waiting_for: string; delegate: 0 | 1; at: string; by_id: number; by: string };
export type ReleaseEvent = { id: number; kind: StepKind; at: string; ref: string; detail: string; by: string; struck_at: string | null; struck_by: string | null; struck_reason: string | null };
export type Hold = { id: number; at: string; by: string; reason: string; source_ref: string; lifted_at: string | null; lifted_by: string | null; lift_reason: string | null; ncr: string | null };

export function batchOf(db: Db, id: number): Batch {
  const row = db.prepare(
    `SELECT b.*, b.receipt_by AS receipt_by_id, r.name AS receipt_by, b.checked_by AS checked_by_id, c.name AS checked_by, s.name AS stocked_by
     FROM br_releases b LEFT JOIN users r ON r.id = b.receipt_by LEFT JOIN users c ON c.id = b.checked_by LEFT JOIN users s ON s.id = b.stocked_by WHERE b.record_id = ?`,
  ).get(id) as Omit<Batch, "receipt" | "checklist"> & { receipt: string; checklist: string };
  return { ...row, receipt: JSON.parse(row.receipt) as Receipt, checklist: JSON.parse(row.checklist) as Checklist };
}
export const decisionsOf = (db: Db, id: number) => db.prepare(
  "SELECT d.no, d.check_no, d.decision, d.reason, d.waiting_for, d.delegate, d.at, d.by_id, u.name AS by FROM br_decisions d JOIN users u ON u.id = d.by_id WHERE d.record_id = ? ORDER BY d.no",
).all(id) as Decision[];
const eventsOf = (db: Db, id: number) => db.prepare(
  `SELECT e.id, e.kind, e.at, e.ref, e.detail, u.name AS by, e.struck_at, s.name AS struck_by, e.struck_reason
   FROM br_events e JOIN users u ON u.id = e.by_id LEFT JOIN users s ON s.id = e.struck_by WHERE e.record_id = ? ORDER BY e.at, e.id`,
).all(id) as ReleaseEvent[];
export const holdsOf = (db: Db, id: number) => db.prepare(
  `SELECT h.id, h.at, u.name AS by, h.reason, h.source_ref, h.lifted_at, l.name AS lifted_by, h.lift_reason, n.number AS ncr
   FROM br_holds h JOIN users u ON u.id = h.by_id LEFT JOIN users l ON l.id = h.lifted_by LEFT JOIN qa_records n ON n.id = h.ncr_id WHERE h.record_id = ? ORDER BY h.id`,
).all(id) as Hold[];
/** Released stock on hold now, which waits for a Quality Approver to lift the hold or a non-conformance report to take it (RL-08). */
export const holdsStanding = (db: Db) => db.prepare(
  `SELECT q.id, q.number, q.title, h.at, h.reason, u.name AS by FROM br_holds h JOIN qa_records q ON q.id = h.record_id JOIN users u ON u.id = h.by_id
   WHERE h.lifted_at IS NULL AND h.ncr_id IS NULL ORDER BY h.at, h.id`,
).all() as { id: number; number: string; title: string; at: string; reason: string; by: string }[];
/** The non-conformance reports that name this batch. */
export const reportsOn = (db: Db, id: number) => db.prepare(
  `SELECT q.id, q.number, q.state, q.opened_at, n.stage,
     (SELECT d.disposition FROM nc_dispositions d WHERE d.record_id = q.id ORDER BY d.no DESC LIMIT 1) AS disposition
   FROM nc_reports n JOIN qa_records q ON q.id = n.record_id WHERE n.release_id = ? ORDER BY q.id`,
).all(id) as { id: number; number: string; state: State; opened_at: string; stage: string; disposition: string | null }[];
/**
 * The non-conformance reports that keep this batch out of saleable stock: every one not withdrawn that is still open, or
 * that ended on anything but "release" (RL-08, RL-11).
 */
export const reportsStopping = (reports: ReturnType<typeof reportsOn>) => reports.filter((n) => n.state !== "withdrawn" && (n.state !== "closed" || n.disposition !== "release"));

// ── QA delegates (RL-06) ──

export type Delegate = { id: number; user_id: number; name: string; letter: string; named_at: string; named_by: string; ended_at: string | null; ended_by: string | null; ended_reason: string | null };
export const delegatesOf = (db: Db) => db.prepare(
  `SELECT g.id, g.user_id, u.name, g.letter, g.named_at, n.name AS named_by, g.ended_at, e.name AS ended_by, g.ended_reason
   FROM br_delegates g JOIN users u ON u.id = g.user_id JOIN users n ON n.id = g.named_by LEFT JOIN users e ON e.id = g.ended_by ORDER BY g.ended_at IS NOT NULL, g.named_at DESC`,
).all() as Delegate[];
export const isDelegate = (db: Db, userId: number) => !!db.prepare("SELECT 1 FROM br_delegates WHERE user_id = ? AND ended_at IS NULL").get(userId);

export type ReleaseLine = QaRecord & {
  batch: Batch; decisions: Decision[]; decision: Decision | null; events: ReleaseEvent[]; team: Member[]; holds: Hold[];
  /** The hold that stands now, if any: one no report has taken yet, waiting for a Quality Approver. */
  hold: Hold | null;
  reports: ReturnType<typeof reportsOn>;
  /** A released batch whose stock non-conformance reports set apart: their numbers, until each releases the stock (RL-08, RL-11). */
  setApart: string[];
  step: (kind: StepKind) => ReleaseEvent | undefined;
  /** The receipt found something wrong. */
  receiptFailed: ReceiptKey[];
  duties: Duty[]; next: Next | null; overdue: never[]; actions: never[];
};

export function releaseLine(db: Db, r: QaRecord, now = nowIso()): ReleaseLine {
  const batch = batchOf(db, r.id);
  const decisions = decisionsOf(db, r.id);
  const events = eventsOf(db, r.id);
  const standing = events.filter((e) => !e.struck_at);
  const holds = holdsOf(db, r.id);
  const reports = reportsOn(db, r.id);
  const line: ReleaseLine = {
    ...r, batch, decisions, decision: decisions.at(-1) ?? null, events, team: teamOf(db, r.id), holds, hold: holds.find((h) => !h.lifted_at && !h.ncr) ?? null, reports,
    // A hold a report took is no longer the hold that waits, but the stock stays out as long as that report keeps it out.
    setApart: decisions.at(-1)?.decision === "released" ? reportsStopping(reports).map((n) => n.number) : [],
    step: (kind) => standing.findLast((e) => e.kind === kind),
    receiptFailed: RECEIPT_KEYS.filter((k) => batch.receipt[k]?.answer === "no"),
    duties: [], next: null, overdue: [], actions: [],
  };
  line.duties = dutiesOf(line, r.closed_at ?? now);
  if (!isEnded(r)) {
    line.state = stageOf(line);
    line.next = nextOf(line);
  }
  return line;
}

/** The decision on the checklist that stands now, if it was decided. */
export const decisionOnCheck = (line: Pick<ReleaseLine, "decision" | "batch">) => (line.decision && line.decision.check_no === line.batch.check_no ? line.decision : null);

export function stageOf(line: ReleaseLine): State {
  if (line.decision?.decision === "released") return "stock";
  if (line.batch.checked_at && !decisionOnCheck(line)) return "decide";
  if (line.decision?.decision === "held") return "held";
  if (!line.batch.receipt_at || !line.step("file_complete")) return "quarantine";
  return "review";
}

/** What Part A still has to answer before it is finished. */
export function checklistMissing(c: Checklist): string[] {
  return CHECK_KEYS.filter((k) => !c[k]).map((k) => CHECKS[k].label);
}
/** Whether every check is yes or not applicable: the only way a batch is released (RL-05). */
export const allClear = (c: Checklist) => CHECK_KEYS.every((k) => c[k]?.answer === "yes" || c[k]?.answer === "na");

/** Whether this step can be written now. */
export function stepOpen(line: ReleaseLine, kind: StepKind): boolean {
  const s = STEPS[kind];
  if (isEnded(line) || (s.after && !line.step(s.after)) || (!s.many && line.step(kind))) return false;
  if (kind === "manager_review") return line.decision?.decision === "released" && !!line.decision.delegate;
  if (kind === "chased" || kind === "registration") return !line.step("file_complete");
  return !line.batch.checked_at;
}

/** The owner and Quality write every step; a member of the team the steps of their part; the manager's review is a Quality Approver's. */
export function mayWriteStep(user: User, line: ReleaseLine, kind: StepKind): boolean {
  const part = STEPS[kind].part;
  if (part === "approver") return has(user, "quality_approver") && line.decision?.by_id !== user.id;
  return mayRecord(user, line, part);
}
/** The store checks the receipt and moves the batch: its team, whoever entered the batch, or Quality. */
export const mayStore = (user: User, line: Pick<ReleaseLine, "owner_id" | "team" | "opened_by">) => mayRecord(user, line, "store") || (mayWrite(user) && line.opened_by === user.id);

// ── The clocks (RL-02 to RL-07) ──

/** Who a duty waits for: the people of that part, or the owner while nobody is named. */
export function dutyWith(line: Pick<ReleaseLine, "team" | "owner" | "owner_id" | "owner_active" | "opener" | "opened_by">, d: Pick<Duty, "part">): { who: string; ids: number[] } {
  if (d.part === "approver") return { who: APPROVER, ids: [] };
  const people = d.part === "quality" ? [] : line.team.filter((m) => m.part === d.part && m.active);
  if (people.length) return { who: people.map((m) => m.name).join(", "), ids: people.map((m) => m.user_id) };
  // While nobody of the store is named, what the store does waits for whoever entered the delivery.
  if (d.part === "store") return { who: line.opener, ids: [line.opened_by] };
  return line.owner_active ? { who: line.owner, ids: [line.owner_id] } : { who: QUALITY, ids: [] };
}

/** Whether a duty is this person's: by name, or by the role it waits for. The QA delegate decides too. */
export function isMine(user: User, line: Parameters<typeof dutyWith>[0] & { delegates?: number[] }, d: Pick<Duty, "part" | "key">): boolean {
  if (!mayWrite(user)) return false;
  if (d.part === "approver") return has(user, "quality_approver") || (d.key === "decide" && !!line.delegates?.includes(user.id));
  const { ids } = dutyWith(line, d);
  return ids.length ? ids.includes(user.id) : isQuality(user);
}

function nextOf(line: ReleaseLine): Next | null {
  const d = line.duties.filter((x) => !x.done).sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"))[0];
  if (!d) return null;
  const { who, ids } = dutyWith(line, d);
  return { what: d.what, who, whoId: ids[0] ?? null, due: d.due ? cairoDay(d.due) : null, late: d.late, tab: d.tab };
}

const dayEnd = (at: string) => endOfCairoDay(cairoDay(at));
const workingDays = (at: string, days: number) => endOfCairoDay(addWorkingDays(cairoDay(at), days));

function dutiesOf(line: ReleaseLine, now: string): Duty[] {
  const { batch: b, step, decision: d } = line;
  const out: Duty[] = [];
  const add = (key: string, what: string, part: Duty["part"], due: string | null, done: string | null | undefined, tab: string) => out.push({ key, what, part, due, atMost: null, done: done ?? null, late: due !== null && (done ?? now) > due, tab });

  add("receipt", "Check the delivery on the receiving form", "store", dayEnd(b.arrived_at), b.receipt_at, "receipt");
  if (line.receiptFailed.length) add("receipt_ncr", "Report what failed at receipt on a non-conformance report", "store", dayEnd(b.receipt_at as string), line.reports[0]?.opened_at, "receipt");
  const file = step("file_complete");
  add("registration", "Confirm the registration, the specification and the artwork", "regulatory", null, step("registration")?.at, "file");
  if (!file && now > dayEnd(b.arrived_at)) add("chased", "Chase the batch file", "maker", dayEnd(b.arrived_at), line.events.find((e) => e.kind === "chased" && !e.struck_at)?.at, "file");
  add("file_complete", "Have the complete batch file", "maker", null, file?.at, "file");
  if (!file || !b.receipt_at) return out;

  // The first checklist is due three working days after the file is complete. One reopened by a hold waits for what was named.
  const held = line.decisions.findLast((x) => x.decision === "held");
  const start = held && held.check_no === b.check_no ? null : cairoDay(file.at) > cairoDay(b.receipt_at) ? file.at : b.receipt_at;
  add("checklist", held && !b.checked_at ? `Complete the checklist again, with ${held.waiting_for.charAt(0).toLowerCase()}${held.waiting_for.slice(1)}` : "Complete the checklist", "quality", start ? workingDays(start, DAYS.checklist) : null, b.checked_at, "checklist");
  if (!b.checked_at) return out;
  add("decide", "Release, reject or hold the batch", "approver", workingDays(b.checked_at, DAYS.decide), decisionOnCheck(line)?.at, "decision");
  if (d?.decision !== "released") return out;
  if (d.delegate) add("manager_review", "Review the delegate's release", "approver", null, step("manager_review")?.at, "decision");
  add("stock", "Move the batch into saleable stock, on the signed certificate", "store", null, b.stocked_at, "stock");
  return out;
}

/** Until when its papers are kept: a year after the batch expires, and never under five years after its release (QAS012, Records). */
export function keptUntil(line: Pick<ReleaseLine, "closed_on" | "batch" | "decision">): string | null {
  const from = line.decision ? cairoDay(line.decision.at) : line.closed_on;
  return line.closed_on && from ? keptFor(from, [line.batch.expiry]) : null;
}

/** What the batch is, in one line. */
export const batchName = (b: Pick<Batch, "product" | "strength" | "batch">) => `${[b.product, b.strength].filter(Boolean).join(" ")}, batch ${b.batch}`;

// ── The release register (RL-12) ──

export type ReleaseFilter = RecordFilter & { decision?: DecisionKind | "open" };

export function listReleases(db: Db, user: User, f: ReleaseFilter = {}, now = nowIso()): ReleaseLine[] {
  const delegates = (db.prepare("SELECT user_id FROM br_delegates WHERE ended_at IS NULL").all() as { user_id: number }[]).map((r) => r.user_id);
  const rows = listRecords(db, user, "release", f).map((r) => releaseLine(db, r, now));
  return rows.filter((r) => (!f.decision || (f.decision === "open" ? !r.decision : r.decision?.decision === f.decision))
    && (f.view !== "late" || r.duties.some((d) => !d.done && d.late))
    && (f.view !== "mine" || r.owner_id === user.id || r.duties.some((d) => !d.done && isMine(user, { ...r, delegates }, d))));
}

/** The batch already in the register under this product and batch number, unless it was withdrawn. */
export const sameBatch = (db: Db, product: string, batch: string) => db.prepare(
  "SELECT q.number FROM br_releases b JOIN qa_records q ON q.id = b.record_id WHERE b.product = ? AND b.batch = ? AND q.state <> 'withdrawn'",
).get(product, batch) as { number: string } | undefined;

/** The products and manufacturers already in AEGIS, so that the same one is written the same way. */
export const productsKnown = (db: Db) => (db.prepare(
  "SELECT MIN(p) AS name FROM (SELECT product AS p FROM br_releases UNION ALL SELECT product FROM nc_reports UNION ALL SELECT product FROM cp_complaints UNION ALL SELECT product FROM rc_recalls) GROUP BY p COLLATE NOCASE ORDER BY p COLLATE NOCASE",
).all() as { name: string }[]).map((r) => r.name);
export const makersKnown = (db: Db) => (db.prepare(
  "SELECT MIN(m) AS name FROM (SELECT maker AS m FROM br_releases UNION ALL SELECT maker FROM nc_reports WHERE maker <> '') GROUP BY m COLLATE NOCASE ORDER BY m COLLATE NOCASE",
).all() as { name: string }[]).map((r) => r.name);

// ── The month's report, and its review (RL-12) ──

export type MonthReport = {
  month: string; released: string[]; rejected: string[]; held: string[];
  /** Calendar days from arrival to the decision, of each batch released or rejected that month. */
  times: { number: string; days: number }[];
  open: number; late: string[];
};

/** What Quality reports every month on releases (QAS012, step 10). Non-conformance reports add their part (nonconformance.ts). */
export function monthOfReleases(rows: ReleaseLine[], month: string): MonthReport {
  const decided = rows.flatMap((r) => r.decisions.filter((d) => cairoDay(d.at).startsWith(month)).map((d) => ({ r, d })));
  const first = (kind: DecisionKind) => [...new Set(decided.filter((x) => x.d.decision === kind).map((x) => x.r.number))];
  const open = rows.filter((r) => !isEnded(r));
  return {
    month, released: first("released"), rejected: first("rejected"), held: first("held"),
    times: decided.filter((x) => x.d.decision !== "held").map((x) => ({ number: x.r.number, days: daysBetween(cairoDay(x.r.batch.arrived_at), cairoDay(x.d.at)) })).sort((a, b) => a.number.localeCompare(b.number)),
    open: open.length, late: open.filter((r) => r.duties.some((d) => !d.done && d.late)).map((r) => r.number),
  };
}

/** The last review of the month's report, and the day the next one is due. */
export function lastReview(db: Db): { on: string; by: string; due: string } | null {
  const row = db.prepare("SELECT at, actor_name FROM audit_events WHERE entity = 'release-register' AND action = 'Release report reviewed' ORDER BY seq DESC LIMIT 1").get() as { at: string; actor_name: string } | undefined;
  return row ? { on: cairoDay(row.at), by: row.actor_name, due: readAgainBy(db, cairoDay(row.at)) } : null;
}
export function reviewDue(db: Db): string | null {
  const last = lastReview(db);
  if (last) return last.due;
  const { first } = db.prepare("SELECT MIN(opened_on) AS first FROM qa_records WHERE kind IN ('release', 'nonconformance')").get() as { first: string | null };
  return first ? readAgainBy(db, first) : null;
}

/** Whether this person may enter a batch, or record what the store does: anybody who may write. */
export const mayEnter = (user: User) => mayWrite(user);
/** Whether the owner or Quality runs it. */
export const runsRelease = (user: User, r: Pick<QaRecord, "owner_id">) => runs(user, r);

// ── Its form on paper ──
export const PAPER = { name: "Batch Release Checklist and Certificate", code: "QAS012-F01/V01" } as const;
