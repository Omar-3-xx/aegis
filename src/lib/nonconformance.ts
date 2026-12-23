import { mayWrite } from "./issue-manager.ts";
import { APPROVER, isEnded, isQuality, listRecords, QUALITY, runs, type Next, type QaRecord, type RecordFilter, type State } from "./quality-record.ts";
import { keptFor, mayRecord, teamOf, type Duty, type Member, type Part } from "./quality-steps.ts";
import type { Db } from "./store/db.ts";
import { addDays, addMonths, cairoDay, endOfCairoDay, nowIso } from "./time.ts";
import { has, type User } from "./users.ts";

/**
 * Non-conformance (RL-09 to RL-12), as QAS012 describes it. Whoever finds that a product, a batch or a delivery fails a
 * requirement, at any stage, sets it apart and reports it the same working day. A Quality Approver assesses the risk and
 * holds other stock it may touch; it is investigated in proportion to that risk; within thirty days the QA Manager decides
 * what happens to the stock; it is carried out, reconciled and closed.
 *
 * This file says what a report is, how it stands and what its clocks say. What changes one is in nonconformance-work.ts.
 */
export const STAGES = {
  receipt: "At receipt", release: "At release", storage: "In storage", return: "On return", recall: "On recall", falsified: "Suspected falsified",
} as const;
export type Stage = keyof typeof STAGES;
export const STAGE_EXAMPLES: Record<Stage, string> = {
  receipt: "Damaged or open packs; wrong product, batch or quantity; transport temperature out of range; missing documents; a past expiry date.",
  release: "A result out of specification; a batch file gap that cannot be closed; a pack that does not match the approved artwork.",
  storage: "Broken, damaged or expired packs; a storage temperature excursion; a stock discrepancy.",
  return: "Stock returned by a distributor or customer.",
  recall: "Recovered stock.",
  falsified: "A pack that does not match the genuine product.",
};
/** Where the stock was put: its area, as step 1 of QAS012 sets them. */
export const PLACES = {
  receiving: "The receiving area", quarantine: "The quarantine area", damaged: "The area for damaged or expired products", returned: "The area for returned products", recalled: "The area for recalled products", locked: "Locked away, open only to authorised people",
} as const;
export type Place = keyof typeof PLACES;

export const DISPOSITIONS = {
  release: { label: "Release", when: "Only for stock still under quarantine, or a returned pack, when the evidence shows its quality is intact. When in doubt, it is not released." },
  return: { label: "Return to the manufacturer", when: "A manufacturing or testing defect; the manufacturer's credit or replacement under its contract." },
  destroy: { label: "Destroy", when: "Rejected, damaged, expired or doubtful stock; returned stock whose quality cannot be confirmed. Through the Authority's disposal procedure." },
  authority: { label: "Report to the Authority", when: "A suspected falsified product, together with its secure storage; any other case the Authority's rules require." },
} as const;
export type Disposition = keyof typeof DISPOSITIONS;
/** A disposition is decided within thirty calendar days of the report, and damaged or expired stock is kept no more than a year. */
export const DAYS = { dispose: 30 } as const;
export const KEPT_MONTHS = 12;
/** How many batches the new report asks for at once; more are added on the report itself. */
export const STOCK_ROWS = 4;

/** What Part C answers: the investigation, in proportion to the risk. */
export const INVESTIGATION = {
  by: "Who investigated it, and how: the store, the manufacturer, or under the recall guideline",
  evidence: "The evidence examined",
  cause: "The root cause",
  impact: "The impact on other batches, runs and products",
} as const;
export type InvestigationKey = keyof typeof INVESTIGATION;
export const INVESTIGATION_KEYS = Object.keys(INVESTIGATION) as InvestigationKey[];
export type Investigation = Partial<Record<InvestigationKey, string>>;

/** Who works on a report, beside its owner. */
export const NONCONFORMANCE_PARTS: Part[] = ["quality", "store", "maker", "regulatory"];

// ── The steps (RL-09 to RL-12) ──

type Step = {
  label: string;
  part: Part | "approver";
  /** How far it must have come. */
  from: "start" | "assessed" | "report" | "disposition";
  ref?: string; detail: string;
  asks?: boolean; evidence?: boolean;
  after?: StepKind;
};
const ALL = {
  set_apart: { label: "Labelled Not for sale and moved to its area", part: "store", from: "start", detail: "Where it is now, and how it is labelled", asks: true },
  others_held: { label: "Other affected stock held", part: "quality", from: "assessed", detail: "Which batches and products, how many, and where", asks: true },
  maker_asked: { label: "The manufacturer was asked to investigate", part: "maker", from: "assessed", detail: "How, and what was sent to it" },
  suspended: { label: "Sale and distribution suspended", part: "quality", from: "start", detail: "Who was told to stop, and how", asks: true },
  authority: { label: "The Authority was told", part: "regulatory", from: "start", ref: "The reference of the notice", detail: "What was sent with it: the invoices, the storage records and what traces it" },
  declaration: { label: "Declared that it will not return to the market", part: "quality", from: "disposition", ref: "The reference of the declaration", detail: "To whom it was made" },
  applied: { label: "Destruction applied for to the Authority", part: "store", from: "disposition", ref: "The reference of the application", detail: "What was applied for" },
  done: { label: "Disposition carried out", part: "store", from: "disposition", detail: "What was done, by whom, and the quantities", asks: true, evidence: true },
  reconciled: { label: "Quantities reconciled", part: "approver", from: "disposition", detail: "The quantity set apart against the quantity disposed of", asks: true, after: "done" },
  no_capa: { label: "No CAPA is needed", part: "approver", from: "report", detail: "Why the root cause needs no action", asks: true },
} satisfies Record<string, Omit<Step, "after"> & { after?: string }>;
export type StepKind = keyof typeof ALL;
export const STEPS: Record<StepKind, Step> = ALL as Record<StepKind, Step>;
export type EventKind = StepKind | "report" | "covered";
export const stepLabel = (kind: EventKind) => (kind === "report" ? "Investigation finished" : kind === "covered" ? "An open CAPA covers it" : STEPS[kind].label);

// ── What is written in one ──

export type Report = {
  found_at: string; finder_id: number; finder: string; stage: Stage; product: string; strength: string; maker: string; failed: string; against: string; placed: Place; release_id: number | null; release: string | null; links: string;
  risk: string; others: string; others_held: 0 | 1 | null; told: string; assessed_at: string | null; assessor: string | null; investigation: Investigation;
};
export type StockLine = {
  id: number; batch: string; quantity: number; unit: string; expiry: string; added_at: string; by: string;
  /** RL-13: how many were really returned, destroyed or released; null until that is written. */
  carried: number | null;
};
export type DispositionLine = { no: number; disposition: Disposition; reason: string; at: string; by: string };
export type NcEvent = { id: number; kind: EventKind; at: string; ref: string; detail: string; by: string; struck_at: string | null; struck_by: string | null; struck_reason: string | null };

export function reportOf(db: Db, id: number): Report {
  const row = db.prepare(
    `SELECT n.*, f.name AS finder, a.name AS assessor, q.number AS release FROM nc_reports n JOIN users f ON f.id = n.finder_id LEFT JOIN users a ON a.id = n.assessed_by LEFT JOIN qa_records q ON q.id = n.release_id WHERE n.record_id = ?`,
  ).get(id) as Omit<Report, "investigation"> & { investigation: string };
  return { ...row, investigation: JSON.parse(row.investigation) as Investigation };
}
export const linesOf = (db: Db, id: number) => db.prepare(
  "SELECT l.id, l.batch, l.quantity, l.unit, l.expiry, l.added_at, u.name AS by, (SELECT c.quantity FROM nc_carried c JOIN nc_events e ON e.id = c.event_id WHERE c.line_id = l.id AND e.struck_at IS NULL) AS carried FROM nc_lines l JOIN users u ON u.id = l.added_by WHERE l.record_id = ? ORDER BY l.id",
).all(id) as StockLine[];
export const dispositionsOf = (db: Db, id: number) => db.prepare(
  "SELECT d.no, d.disposition, d.reason, d.at, u.name AS by FROM nc_dispositions d JOIN users u ON u.id = d.by_id WHERE d.record_id = ? ORDER BY d.no",
).all(id) as DispositionLine[];
const eventsOf = (db: Db, id: number) => db.prepare(
  `SELECT e.id, e.kind, e.at, e.ref, e.detail, u.name AS by, e.struck_at, s.name AS struck_by, e.struck_reason
   FROM nc_events e JOIN users u ON u.id = e.by_id LEFT JOIN users s ON s.id = e.struck_by WHERE e.record_id = ? ORDER BY e.at, e.id`,
).all(id) as NcEvent[];
/** The CAPAs that name this report, whatever source they give. */
const capasNaming = (db: Db, number: string) => db.prepare(
  "SELECT q.number, q.opened_at FROM ca_capas a JOIN qa_records q ON q.id = a.record_id WHERE q.state <> 'cancelled' AND instr(upper(a.source_ref), upper(?)) > 0 ORDER BY q.id",
).all(number) as { number: string; opened_at: string }[];

export type NcLine = QaRecord & {
  report: Report; stock: StockLine[]; dispositions: DispositionLine[]; disposition: DispositionLine | null; events: NcEvent[]; team: Member[];
  step: (kind: EventKind) => NcEvent | undefined;
  capas: string[];
  /** Whether its CAPA is settled: opened, covered by an open one, or not needed. */
  capaSettled: boolean;
  duties: Duty[]; next: Next | null; overdue: never[]; actions: never[];
};

export function ncLine(db: Db, r: QaRecord, now = nowIso()): NcLine {
  const report = reportOf(db, r.id);
  const dispositions = dispositionsOf(db, r.id);
  const events = eventsOf(db, r.id);
  const standing = events.filter((e) => !e.struck_at);
  const step: NcLine["step"] = (kind) => standing.findLast((e) => e.kind === kind);
  const capas = capasNaming(db, r.number);
  const line: NcLine = {
    ...r, report, stock: linesOf(db, r.id), dispositions, disposition: dispositions.at(-1) ?? null, events, team: teamOf(db, r.id), step, capas: capas.map((c) => c.number),
    capaSettled: !!capas.length || !!step("covered") || !!step("no_capa"), duties: [], next: null, overdue: [], actions: [],
  };
  line.duties = dutiesOf(line, r.closed_at ?? now, capas[0]?.opened_at);
  if (!isEnded(r)) {
    line.state = stageOf(line);
    if (line.state === "close") line.duties.push({ key: "close", what: "Read it and close it", part: "approver", due: null, atMost: null, done: null, late: false, tab: "disposition" });
    line.next = nextOf(line);
  }
  return line;
}

export function stageOf(line: NcLine): State {
  if (!line.report.assessed_at) return "assess";
  if (!line.step("report")) return "investigate";
  if (!line.disposition) return "decide";
  return closeMissing(line).length ? "disposal" : "close";
}

export const investigationMissing = (r: Pick<Report, "investigation">) => INVESTIGATION_KEYS.filter((k) => !r.investigation[k]).map((k) => INVESTIGATION[k]);
export const closeMissing = (line: Pick<NcLine, "duties">) => line.duties.filter((d) => !d.done && d.key !== "close").map((d) => d.what);
/** Whether the stock list may still change: until the stock is decided on. */
export const stockOpen = (line: Pick<NcLine, "dispositions" | "state">) => !line.dispositions.length && !isEnded(line);

/** Whether this step can be written now. */
export function stepOpen(line: NcLine, kind: StepKind): boolean {
  const s = STEPS[kind];
  const reached = { start: true, assessed: !!line.report.assessed_at, report: !!line.step("report"), disposition: !!line.disposition }[s.from];
  if (!reached || isEnded(line) || (s.after && !line.step(s.after)) || line.step(kind)) return false;
  const d = line.disposition?.disposition;
  if (kind === "others_held") return line.report.others_held === 1;
  if (kind === "suspended" || kind === "declaration") return line.report.stage === "falsified";
  if (kind === "applied") return d === "destroy";
  if (kind === "done") return !(d === "destroy" && !line.step("applied"));
  if (kind === "no_capa") return !line.capas.length && !line.step("covered");
  if (kind === "reconciled") return !quantitiesAgree(line);
  return true;
}

/** The owner and Quality write every step; a member of the team those of their part; an approver's step is a Quality Approver's who does not own it. */
export function mayWriteStep(user: User, line: Pick<NcLine, "owner_id" | "team">, kind: StepKind): boolean {
  const part = STEPS[kind].part;
  if (part === "approver") return has(user, "quality_approver") && line.owner_id !== user.id;
  return mayRecord(user, line, part);
}
/** The store sets the stock apart and lists it: its team, whoever found it, its owner or Quality. */
export const mayStock = (user: User, line: Pick<NcLine, "owner_id" | "team" | "report">) => mayRecord(user, line, "store") || (mayWrite(user) && line.report.finder_id === user.id);
/** Who investigates: the store, the manufacturer through Toll Manufacturing, its owner or Quality. */
export const mayInvestigate = (user: User, line: Pick<NcLine, "owner_id" | "team">) => runs(user, line) || mayRecord(user, line, "store", "maker");

// ── The clocks ──

export function dutyWith(line: Pick<NcLine, "team" | "owner" | "owner_id" | "owner_active" | "opener" | "opened_by">, d: Pick<Duty, "part">): { who: string; ids: number[] } {
  if (d.part === "approver") return { who: APPROVER, ids: [] };
  const people = d.part === "quality" ? [] : line.team.filter((m) => m.part === d.part && m.active);
  if (people.length) return { who: people.map((m) => m.name).join(", "), ids: people.map((m) => m.user_id) };
  // While nobody of the store is named, what the store does waits for whoever found it.
  if (d.part === "store") return { who: line.opener, ids: [line.opened_by] };
  return line.owner_active ? { who: line.owner, ids: [line.owner_id] } : { who: QUALITY, ids: [] };
}

export function isMine(user: User, line: Parameters<typeof dutyWith>[0], d: Pick<Duty, "part">): boolean {
  if (!mayWrite(user)) return false;
  if (d.part === "approver") return has(user, "quality_approver") && line.owner_id !== user.id;
  const { ids } = dutyWith(line, d);
  return ids.length ? ids.includes(user.id) : isQuality(user);
}

/** The stock is decided on what the investigation found: until it is finished, the decision has its day and is nobody's turn. */
export const canNow = (line: Pick<NcLine, "step">, d: Pick<Duty, "key">) => d.key !== "dispose" || !!line.step("report");

function nextOf(line: NcLine): Next | null {
  const left = line.duties.filter((x) => !x.done);
  const d = left.filter((x) => canNow(line, x)).sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"))[0];
  if (!d) return null;
  const { who, ids } = dutyWith(line, d);
  // The investigation has no day of its own: the day of the decision is the last one it can have.
  const by = d.key === "report" ? left.find((x) => x.key === "dispose") ?? d : d;
  return { what: d.what, who, whoId: ids[0] ?? null, due: by.due ? cairoDay(by.due) : null, late: by.late, tab: d.tab };
}

const dayEnd = (at: string) => endOfCairoDay(cairoDay(at));
export const disposeDue = (r: Pick<Report, "found_at">) => endOfCairoDay(addDays(cairoDay(r.found_at), DAYS.dispose));

/** RL-13: every batch was carried out in the quantity that was set apart. */
export const quantitiesAgree = (line: Pick<NcLine, "stock">) => line.stock.length > 0 && line.stock.every((l) => l.carried === l.quantity);
const differs = (line: Pick<NcLine, "stock">) => {
  const off = line.stock.filter((l) => l.carried !== null && l.carried !== l.quantity);
  return off.length ? `: ${off.map((l) => `batch ${l.batch}, ${l.quantity.toLocaleString("en")} set apart and ${(l.carried as number).toLocaleString("en")} carried out`).join("; ")}` : "";
};

function dutiesOf(line: NcLine, now: string, capaAt?: string): Duty[] {
  const { report: n, step, disposition: d } = line;
  const out: Duty[] = [];
  const add = (key: string, what: string, part: Duty["part"], due: string | null, done: string | null | undefined, tab: string) => out.push({ key, what, part, due, atMost: null, done: done ?? null, late: due !== null && (done ?? now) > due, tab });
  const once = (key: StepKind, what: string, due: string | null, part: Duty["part"] = STEPS[key].part, tab = "steps") => add(key, what, part, due, step(key)?.at, tab);
  const falsified = n.stage === "falsified";

  add("reported", "Report it to Quality", "quality", dayEnd(n.found_at), line.opened_at, "report");
  once("set_apart", "Label it Not for sale and move it to its area", dayEnd(n.found_at));
  if (falsified) {
    once("suspended", "Suspend its sale and distribution", dayEnd(n.found_at));
    once("authority", "Tell the Authority, directly and without delay", dayEnd(n.found_at));
  }
  add("assess", "Assess the risk, and hold other stock it may touch", "approver", null, n.assessed_at, "assessment");
  if (!n.assessed_at) return out;
  if (n.others_held) once("others_held", "Hold the other affected stock", dayEnd(n.assessed_at));
  const investigator: Part = n.stage === "release" ? "maker" : n.stage === "recall" || falsified ? "quality" : "store";
  add("report", "Finish the investigation", investigator, null, step("report")?.at, "investigation");
  add("dispose", "Decide what happens to the stock", "approver", disposeDue(n), line.dispositions[0]?.at, "disposition");
  if (!step("report")) return out;
  add("capa", `Open a CAPA naming ${line.number}, or say why none is needed`, "approver", null, capaAt ?? (step("covered") ?? step("no_capa"))?.at, "disposition");
  if (!d) return out;

  if (d.disposition === "destroy") once("applied", "Apply to the Authority for its destruction", null);
  if (d.disposition === "authority" && !falsified) once("authority", "Tell the Authority", null);
  if (falsified) once("declaration", "Declare that it will not return to the market", null);
  // Damaged or expired stock is kept no more than a year from the day the damage was noted (QAS012, step 9).
  const kept = d.disposition === "destroy" ? endOfCairoDay(addMonths(cairoDay(n.found_at), KEPT_MONTHS)) : null;
  once("done", "Carry out the disposition, with its evidence", kept);
  // RL-13: equal quantities agree by themselves; a difference waits for a Quality Approver to say why.
  const done = step("done");
  if (done) add("reconciled", quantitiesAgree(line) ? "The quantities agree" : `Reconcile the quantities${differs(line)}`, "approver", null, step("reconciled")?.at ?? (quantitiesAgree(line) ? done.at : null), "disposition");
  return out;
}

/** Until when its papers are kept: a year after the last batch it touches expires, and never under five years after it closes. */
export const keptUntil = (line: Pick<NcLine, "closed_on" | "stock">) => keptFor(line.closed_on, line.stock.map((l) => l.expiry));

/** What it sets apart, in one line. */
export const stockSaid = (stock: Pick<StockLine, "batch" | "quantity" | "unit">[]) => stock.map((l) => `${l.quantity.toLocaleString("en")} ${l.unit} of batch ${l.batch}`).join("; ");

// ── The non-conformance register, and the statement of non-conforming stock (RL-12) ──

export type NcFilter = RecordFilter & { stage?: Stage };

export function listReports(db: Db, user: User, f: NcFilter = {}, now = nowIso()): NcLine[] {
  const rows = listRecords(db, user, "nonconformance", f).map((r) => ncLine(db, r, now));
  return rows.filter((r) => (!f.stage || r.report.stage === f.stage) && (f.view !== "late" || r.duties.some((d) => !d.done && d.late))
    && (f.view !== "mine" || r.owner_id === user.id || r.duties.some((d) => !d.done && isMine(user, r, d))));
}

/** The month's part on non-conformance: reports by source and by product, and those still open (QAS012, step 10). */
export function monthOfReports(rows: NcLine[], month: string): { opened: number; byStage: Partial<Record<Stage, number>>; byProduct: Record<string, number>; open: string[]; late: string[] } {
  const opened = rows.filter((r) => r.opened_on.startsWith(month));
  const byStage: Partial<Record<Stage, number>> = {};
  const byProduct: Record<string, number> = {};
  for (const r of opened) {
    byStage[r.report.stage] = (byStage[r.report.stage] ?? 0) + 1;
    byProduct[r.report.product] = (byProduct[r.report.product] ?? 0) + 1;
  }
  const open = rows.filter((r) => !isEnded(r));
  return { opened: opened.length, byStage, byProduct, open: open.map((r) => r.number), late: open.filter((r) => r.duties.some((d) => !d.done && d.late)).map((r) => r.number) };
}

/** Earlier reports of the same manufacturer in the twelve months before: a repeat is raised with it (QAS012, step 10). */
export function repeatsOf(db: Db, line: Pick<NcLine, "id" | "report">): string[] {
  if (!line.report.maker) return [];
  const from = addMonths(cairoDay(line.report.found_at), -12);
  return (db.prepare(
    "SELECT q.number, n.found_at FROM nc_reports n JOIN qa_records q ON q.id = n.record_id WHERE n.maker = ? COLLATE NOCASE AND q.id <> ? AND q.state <> 'withdrawn' AND n.found_at < ? ORDER BY n.found_at",
  ).all(line.report.maker, line.id, line.report.found_at) as { number: string; found_at: string }[]).filter((r) => cairoDay(r.found_at) >= from).map((r) => r.number);
}

// ── Its form on paper ──
export const PAPER = { name: "Non-conformance Report", code: "QAS012-F02/V01" } as const;
