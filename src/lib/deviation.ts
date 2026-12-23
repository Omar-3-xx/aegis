import { mayWrite } from "./issue-manager.ts";
import { readAgainBy } from "./month-days.ts";
import { APPROVER, isEnded, isQuality, listRecords, QUALITY, runs, type Next, type QaRecord, type RecordFilter, type State } from "./quality-record.ts";
import { capasNaming, keptFor, mayRecord, teamOf, type Duty, type Member, type Part } from "./quality-steps.ts";
import { CAUSE_KEYS } from "./store/deviation-schema.ts";
import type { Db } from "./store/db.ts";
import { addDays, addHours, addMonths, addWorkingDays, cairoDay, endOfCairoDay, nowIso, sameWorkingDay } from "./time.ts";
import { has, type User } from "./users.ts";

/**
 * Deviations (DV-01 to DV-12), as QAS006 describes them. Whoever finds a departure from an approved procedure or standard
 * makes it safe and reports it the same day; the department head writes Part A; a Quality Approver classifies it by its
 * risk within one working day and names the investigation lead; every batch it touches is held; it is investigated to its
 * root cause in proportion to that risk; it is corrected, its CAPA is settled, every batch is decided on, and it closes
 * within 15 or 30 calendar days. A planned deviation is approved before it happens.
 *
 * This file says what a deviation is, how it stands and what its clocks say. What changes one is in deviation-work.ts.
 */
export const ORIGINS = { internal: "In Sato's own work", external: "At a manufacturer, distributor or other supplier", pv: "In pharmacovigilance" } as const;
export type Origin = keyof typeof ORIGINS;
export const TYPES = {
  procedure: "A departure from a procedure, instruction or specification",
  excursion: "A temperature or humidity excursion, in storage or transport",
  stock: "A stock difference",
  data: "A data integrity issue",
  system: "A computerised-system incident that touches a record",
  other: "Another departure from GxP or a registered detail",
} as const;
export type DevType = keyof typeof TYPES;

export const CLASSES = { critical: "Critical", major: "Major", minor: "Minor" } as const;
export type DevClass = keyof typeof CLASSES;
export const CLASS_ORDER: DevClass[] = ["minor", "major", "critical"];
/** What each class means, with Sato's own examples, as QAS006 gives them (step 3). */
export const CLASS_MEANS: Record<DevClass, { means: string; such: string }> = {
  critical: {
    means: "Has harmed or could harm a patient; or a product that may not meet its registration has reached, or may reach, the market; or a record may have been falsified.",
    such: "A batch sold before Quality Assurance released it. Stock that left the store outside its labelled storage condition, with no stability data that cover the excursion. The wrong product or batch dispatched. A record found changed without a trace or a reason.",
  },
  major: {
    means: "Could affect product quality, patient safety or the integrity of data, or departs significantly from GxP or a registered detail, with no product shown to have reached a patient.",
    such: "An excursion in the store, the stock still in the store. A batch received without its certificate of analysis. A GxP task done by someone not yet trained on its SOP. A stock difference the store cannot explain. A serious adverse-reaction report sent after its deadline. A failed restore test that leaves a GxP record unreachable.",
  },
  minor: {
    means: "A departure with no effect on product quality, patient safety or the integrity of data.",
    such: "A missing signature date, found at review and confirmed from other records. A superseded form used where its content had not changed. A monitoring printout filed late, with no reading missing.",
  },
};
export const CAUSES: Record<(typeof CAUSE_KEYS)[number], string> = {
  people: "People", procedure: "Procedure", product: "Product and materials", equipment: "Equipment and systems", environment: "Environment", supplier: "Supplier",
};
export type Cause = keyof typeof CAUSES;

export const DECISIONS = {
  release: { label: "Release", when: "The evidence shows the batch is not affected. A batch is never released while this is in doubt." },
  hold: { label: "Keep on hold until more data come", when: "Stability data, the manufacturer's report or a test result are still awaited. It stays on hold, labelled and separated." },
  return: { label: "Return to the manufacturer", when: "The cause lies with the manufacturer, under its contract." },
  destroy: { label: "Destroy", when: "Its quality cannot be shown. Through the Authority's disposal procedure." },
} as const;
export type Decision = keyof typeof DECISIONS;

/** The limits of QAS006, in days: classified in one working day, closed in 15 or 30 calendar days, an interim report in 7. */
export const DAYS = { classify: 1, minor: 15, other: 30, interim: 7, pv: 1 } as const;
/** A repeat deviation has the same root cause, in the same process, within 12 months of an earlier one. */
export const REPEAT_MONTHS = 12;
/** How many batches the new report asks for at once; more are added on the deviation itself. */
export const BATCH_ROWS = 4;

/** What Part C answers. A minor deviation needs the cause, its category and the correction; a major or critical one the rest too. */
export const INVESTIGATION = {
  method: "How it was investigated: the tool used, such as five whys or a cause-and-effect diagram",
  evidence: "The evidence examined: the records, the audit trail, interviews",
  cause: "The root cause",
  category: "Its category, for trending",
  why: "Why the error was possible: an unclear procedure, missing training, the design of a form or screen, the workload",
  others: "Other batches, products, periods or sites checked, and what was found",
  correction: "The correction: what puts the deviation itself right",
  repeat: "A repeat of: the earlier deviation with the same root cause in the same process, within 12 months",
  change: "Whether change control is needed, and its number",
} as const;
export type InvestigationKey = keyof typeof INVESTIGATION;
export const INVESTIGATION_KEYS = Object.keys(INVESTIGATION) as InvestigationKey[];
export type Investigation = Partial<Record<InvestigationKey, string>>;
const ALWAYS: InvestigationKey[] = ["cause", "category", "correction"];
const DEEPER: InvestigationKey[] = ["method", "evidence", "others"];

/** Who works on a deviation, beside its owner and its investigation lead. */
export const DEVIATION_PARTS: Part[] = ["quality", "store", "maker", "regulatory", "pv"];

// ── The steps ──

type Step = {
  label: string;
  part: Part | "approver" | "lead";
  ref?: string; detail: string;
  asks?: boolean; evidence?: boolean;
};
const ALL = {
  ra_consulted: { label: "Regulatory Affairs consulted", part: "regulatory", detail: "What they said: does it touch the registration, and is a notice or a variation needed", asks: true },
  ceo_told: { label: "The Chief Executive Officer was told", part: "quality", detail: "How, and what was said" },
  qppv_told: { label: "The QPPV was told", part: "quality", detail: "How, and what the QPPV advised" },
  interim: { label: "Interim report given to the QA Manager", part: "lead", detail: "What the investigation has found so far", asks: true },
  recall: { label: "Decided whether to recall", part: "approver", detail: "The decision taken with the Chief Executive Officer, and why. Name the recall, such as RCL-2026-12-01, when there is one", asks: true },
  authority: { label: "Notice sent to the Authority", part: "regulatory", ref: "The reference of the notice", detail: "What was sent, once the QA Manager approved it" },
  maker_report: { label: "The manufacturer's investigation report received", part: "maker", ref: "The manufacturer's reference", detail: "What it found", asks: true, evidence: true },
  corrected: { label: "The correction is done", part: "lead", detail: "What was put right, and how", asks: true },
  carried_out: { label: "Carried out as approved", part: "quality", detail: "What was done, for how long or on which batches, and anything that did not go as planned", asks: true },
  no_capa: { label: "No CAPA is needed", part: "approver", detail: "Why this minor deviation needs no corrective or preventive action", asks: true },
  checked: { label: "Checked complete", part: "quality", detail: "What was checked" },
} satisfies Record<string, Step>;
export type StepKind = keyof typeof ALL;
export const STEPS: Record<StepKind, Step> = ALL;
export type EventKind = StepKind | "report" | "covered";
export const stepLabel = (kind: EventKind) => (kind === "report" ? "Investigation finished" : kind === "covered" ? "An open CAPA covers it" : STEPS[kind].label);

// ── What is written in one ──

export type Deviation = {
  planned: 0 | 1; origin: Origin; type: DevType; found_at: string; happened_on: string; finder: string; against: string; immediate: string; registered: 0 | 1; maker: string; ext_ref: string;
  lasted: string; highest: number | null; lowest: number | null; condition: string; reason: string; starts_at: string | null; lasts: string; controls: string;
  lead_id: number | null; lead: string | null; lead_active: number | null; investigation: Investigation;
};
export type ClassLine = { no: number; class: DevClass; reason: string; impact: string; others: string; falsified: 0 | 1; safety: 0 | 1; authority: 0 | 1; at: string; by: string };
export type DecisionLine = { no: number; decision: Decision; reason: string; at: string; by: string };
export type BatchLine = {
  id: number; product: string; batch: string; quantity: string; expiry: string; added_at: string; by: string;
  hold: "held" | "elsewhere" | null; hold_note: string; hold_at: string | null; holder: string | null; decisions: DecisionLine[]; decision: DecisionLine | null;
};
export type Extension = { no: number; from_due: string; to_due: string; reason: string; at: string; by: string };
export type DvEvent = { id: number; kind: EventKind; at: string; ref: string; detail: string; by: string; by_id: number; struck_at: string | null; struck_by: string | null; struck_reason: string | null };

export function deviationOf(db: Db, id: number): Deviation {
  const row = db.prepare(
    "SELECT d.*, l.name AS lead, l.status = 'active' AS lead_active FROM dv_deviations d LEFT JOIN users l ON l.id = d.lead_id WHERE d.record_id = ?",
  ).get(id) as Omit<Deviation, "investigation"> & { investigation: string };
  return { ...row, investigation: JSON.parse(row.investigation) as Investigation };
}
export const classesOf = (db: Db, id: number) => db.prepare(
  "SELECT c.no, c.class, c.reason, c.impact, c.others, c.falsified, c.safety, c.authority, c.at, u.name AS by FROM dv_classes c JOIN users u ON u.id = c.by_id WHERE c.record_id = ? ORDER BY c.no",
).all(id) as ClassLine[];
export function batchesOf(db: Db, id: number): BatchLine[] {
  const rows = db.prepare(
    "SELECT b.id, b.product, b.batch, b.quantity, b.expiry, b.added_at, u.name AS by, b.hold, b.hold_note, b.hold_at, h.name AS holder FROM dv_batches b JOIN users u ON u.id = b.added_by LEFT JOIN users h ON h.id = b.hold_by WHERE b.record_id = ? ORDER BY b.id",
  ).all(id) as Omit<BatchLine, "decisions" | "decision">[];
  const decisions = db.prepare("SELECT d.batch_id, d.no, d.decision, d.reason, d.at, u.name AS by FROM dv_decisions d JOIN users u ON u.id = d.by_id WHERE d.record_id = ? ORDER BY d.batch_id, d.no").all(id) as (DecisionLine & { batch_id: number })[];
  return rows.map((b) => {
    const mine = decisions.filter((d) => d.batch_id === b.id).map(({ batch_id: _b, ...d }) => d);
    return { ...b, decisions: mine, decision: mine.at(-1) ?? null };
  });
}
export const extensionsOf = (db: Db, id: number) => db.prepare(
  "SELECT x.no, x.from_due, x.to_due, x.reason, x.at, u.name AS by FROM dv_extensions x JOIN users u ON u.id = x.by_id WHERE x.record_id = ? ORDER BY x.no",
).all(id) as Extension[];
const eventsOf = (db: Db, id: number) => db.prepare(
  `SELECT e.id, e.kind, e.at, e.ref, e.detail, u.name AS by, e.by_id, e.struck_at, s.name AS struck_by, e.struck_reason
   FROM dv_events e JOIN users u ON u.id = e.by_id LEFT JOIN users s ON s.id = e.struck_by WHERE e.record_id = ? ORDER BY e.at, e.id`,
).all(id) as DvEvent[];

export type RepeatAnswer = { earlier: string; same: 0 | 1; reason: string; at: string; by: string };
const repeatAnswersOf = (db: Db, id: number) => db.prepare(
  "SELECT x.earlier, x.same, x.reason, x.at, u.name AS by FROM dv_repeats x JOIN users u ON u.id = x.by_id WHERE x.record_id = ? ORDER BY x.id",
).all(id) as RepeatAnswer[];
/** The earlier deviations nobody answered for yet: a new one found since the last answer is asked about again. */
export const repeatsAsked = (line: Pick<DvLine, "repeats" | "repeatAnswers" | "dev">): string[] => {
  const said = `${line.dev.investigation.repeat ?? ""}, ${line.repeatAnswers.map((a) => a.earlier).join(", ")}`;
  return line.repeats.filter((n) => !said.includes(n));
};

export type DvLine = QaRecord & {
  dev: Deviation; classes: ClassLine[]; class: ClassLine | null; batches: BatchLine[]; extensions: Extension[]; events: DvEvent[]; team: Member[];
  step: (kind: EventKind) => DvEvent | undefined;
  /** The day it is due to close, once it is classified. */
  dueOn: string | null;
  /** DV-14: earlier deviations of its department with the same kind of cause, and what a Quality Approver said of them, the last answer last. */
  repeats: string[]; repeatAnswers: RepeatAnswer[];
  capas: string[];
  /** Whether its CAPA is settled: opened, covered by an open one, or, for a minor one, not needed. */
  capaSettled: boolean;
  /** Whether patient safety, or a notice to the Authority, was ever said to be in play. */
  safety: boolean; authority: boolean;
  duties: Duty[]; next: Next | null; overdue: never[]; actions: never[];
};

export function dvLine(db: Db, r: QaRecord, now = nowIso()): DvLine {
  const dev = deviationOf(db, r.id);
  const classes = classesOf(db, r.id);
  const extensions = extensionsOf(db, r.id);
  const events = eventsOf(db, r.id);
  const standing = events.filter((e) => !e.struck_at);
  const step: DvLine["step"] = (kind) => standing.findLast((e) => e.kind === kind);
  const capas = capasNaming(db, "deviation", r.number);
  const last = classes.at(-1) ?? null;
  const line: DvLine = {
    ...r, dev, classes, class: last, batches: batchesOf(db, r.id), extensions, events, team: teamOf(db, r.id), step, dueOn: dueOf(r, classes, extensions), repeats: dev.planned ? [] : repeatsOf(db, { ...r, dev }), repeatAnswers: repeatAnswersOf(db, r.id), capas: capas.map((c) => c.number),
    capaSettled: !!capas.length || !!step("covered") || (!!step("no_capa") && last?.class === "minor"), safety: classes.some((c) => c.safety), authority: classes.some((c) => c.authority),
    duties: [], next: null, overdue: [], actions: [],
  };
  line.duties = dutiesOf(line, r.closed_at ?? now, capas[0]?.opened_at);
  if (!isEnded(r)) {
    line.state = stageOf(line);
    if (line.state === "close") line.duties.push({ key: "close", what: "Approve its closure", part: "approver", due: line.dueOn ? endOfCairoDay(line.dueOn) : null, atMost: null, done: null, late: !!line.dueOn && now > endOfCairoDay(line.dueOn), tab: "closure" });
    line.next = nextOf(line);
  }
  return line;
}

/**
 * 15 calendar days from the report for a minor deviation, 30 for a major or critical one, or the day it was extended to.
 * A due date once given never moves earlier (DV-08): a class lowered from major to minor keeps the 30 days it had.
 */
export function dueOf(r: Pick<QaRecord, "opened_on">, classes: Pick<ClassLine, "class">[], extensions: Pick<Extension, "to_due">[]): string | null {
  if (!classes.length) return null;
  const base = addDays(r.opened_on, classes.every((c) => c.class === "minor") ? DAYS.minor : DAYS.other);
  const extended = extensions.at(-1)?.to_due ?? "";
  return extended > base ? extended : base;
}

export function stageOf(line: DvLine): State {
  if (!line.class) return line.dev.planned ? "approval" : "classify";
  if (line.dev.planned ? !line.step("carried_out") : !line.step("report")) return line.dev.planned ? "underway" : "investigate";
  return closeMissing(line).length ? "decide" : "close";
}

/** What Part C still needs, for its class. Human error never stands alone, and a repeat deviation is never minor. */
export function investigationMissing(line: Pick<DvLine, "dev" | "class">): string[] {
  const i = line.dev.investigation;
  const keys = [...ALWAYS, ...(line.class?.class === "minor" ? [] : DEEPER), ...(i.category === "people" ? ["why" as const] : [])];
  const out: string[] = INVESTIGATION_KEYS.filter((k) => keys.includes(k) && !i[k]?.trim()).map((k) => INVESTIGATION[k]);
  if (i.repeat?.trim() && line.class?.class === "minor") out.push("A repeat deviation is raised one class: raise it to major first");
  return out;
}
export const closeMissing = (line: Pick<DvLine, "duties">) => line.duties.filter((d) => !d.done && d.key !== "close").map((d) => d.what);
/** Whether a batch may still be added or corrected: until it is decided on. */
export const batchOpen = (line: Pick<DvLine, "state">, b?: Pick<BatchLine, "decisions">) => !isEnded(line) && !(b && b.decisions.length);

/** Whether this step can be written now. */
export function stepOpen(line: DvLine, kind: StepKind): boolean {
  if (!line.class || isEnded(line) || line.step(kind)) return false;
  const { dev } = line;
  const critical = line.classes.some((c) => c.class === "critical");
  if (kind === "ra_consulted") return !!dev.registered;
  if (kind === "ceo_told" || kind === "recall") return critical;
  if (kind === "interim") return critical && !dev.planned;
  if (kind === "qppv_told") return line.safety;
  if (kind === "authority") return line.authority;
  if (kind === "maker_report") return dev.origin === "external";
  if (kind === "corrected") return !dev.planned;
  if (kind === "carried_out") return !!dev.planned;
  if (kind === "no_capa") return !dev.planned && !!line.step("report") && line.class.class === "minor" && !line.capaSettled;
  if (kind === "checked") return line.duties.some((d) => d.key === "checked");
  return true;
}

/** The lead and the people of the record. Whoever leads the investigation writes its steps; an approver's step is a Quality Approver's who does not own it. */
export const isLead = (user: User, line: Pick<DvLine, "dev">) => mayWrite(user) && line.dev.lead_id === user.id;
export function mayWriteStep(user: User, line: Pick<DvLine, "owner_id" | "team" | "dev">, kind: StepKind): boolean {
  const part = STEPS[kind].part;
  if (part === "approver") return has(user, "quality_approver") && line.owner_id !== user.id;
  if (kind === "checked") return mayWrite(user) && isQuality(user);
  if (part === "lead") return isLead(user, line) || runs(user, line);
  return mayRecord(user, line, part) || (part === "quality" && isLead(user, line) && kind === "carried_out");
}
/** The batches are listed and held by the store, the lead, whoever reported it, its owner or Quality. */
export const mayHold = (user: User, line: Pick<DvLine, "owner_id" | "team" | "dev" | "opened_by">) => mayRecord(user, line, "store") || isLead(user, line) || (mayWrite(user) && line.opened_by === user.id);
/** The investigation is written by its lead, its owner, Quality, Toll Manufacturing and pharmacovigilance. */
export const mayInvestigate = (user: User, line: Pick<DvLine, "owner_id" | "team" | "dev">) => runs(user, line) || isLead(user, line) || mayRecord(user, line, "maker", "pv");

// ── The clocks ──

export function dutyWith(line: Pick<DvLine, "team" | "owner" | "owner_id" | "owner_active" | "opener" | "opened_by" | "dev">, d: Pick<Duty, "part">): { who: string; ids: number[] } {
  if (d.part === "approver") return { who: APPROVER, ids: [] };
  if (d.part === ("lead" as Part) && line.dev.lead_id && line.dev.lead_active) return { who: line.dev.lead as string, ids: [line.dev.lead_id] };
  const people = d.part === "quality" || d.part === ("lead" as Part) ? [] : line.team.filter((m) => m.part === d.part && m.active);
  if (people.length) return { who: people.map((m) => m.name).join(", "), ids: people.map((m) => m.user_id) };
  // While nobody of the store is named, the lead holds the batches, or whoever reported it.
  if (d.part === "store") return line.dev.lead_id && line.dev.lead_active ? { who: line.dev.lead as string, ids: [line.dev.lead_id] } : { who: line.opener, ids: [line.opened_by] };
  return line.owner_active ? { who: line.owner, ids: [line.owner_id] } : { who: QUALITY, ids: [] };
}

export function isMine(user: User, line: Parameters<typeof dutyWith>[0], d: Pick<Duty, "part">): boolean {
  if (!mayWrite(user)) return false;
  if (d.part === "approver") return has(user, "quality_approver") && line.owner_id !== user.id;
  const { ids } = dutyWith(line, d);
  return ids.length ? ids.includes(user.id) : isQuality(user);
}

function nextOf(line: DvLine): Next | null {
  const d = line.duties.filter((x) => !x.done).sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"))[0];
  if (!d) return null;
  const { who, ids } = dutyWith(line, d);
  return { what: d.what, who, whoId: ids[0] ?? null, due: d.due ? cairoDay(d.due) : null, late: d.late, tab: d.tab };
}

const dayEnd = (at: string) => endOfCairoDay(cairoDay(at));
/** The end of the working day it happened on, or of the next working day when it happened on a Friday or a Saturday. */
const workingDayEnd = (at: string) => endOfCairoDay(sameWorkingDay(cairoDay(at)));
const workingDays = (at: string, days: number) => endOfCairoDay(addWorkingDays(cairoDay(at), days));

/** When it became critical, the last time: the Chief Executive Officer is told within 24 hours of that. */
export function criticalSince(classes: ClassLine[]): string | null {
  if (classes.at(-1)?.class !== "critical") {
    const first = classes.find((c) => c.class === "critical");
    return first?.at ?? null;
  }
  const n = classes.findLastIndex((c) => c.class !== "critical") + 1;
  return classes[n].at;
}

function dutiesOf(line: DvLine, now: string, capaAt?: string): Duty[] {
  const { dev, step, classes } = line;
  const out: Duty[] = [];
  const add = (key: string, what: string, part: Duty["part"] | "lead", due: string | null, done: string | null | undefined, tab: string) =>
    out.push({ key, what, part: part as Duty["part"], due, atMost: null, done: done ?? null, late: due !== null && (done ?? now) > due, tab });
  const once = (key: StepKind, what: string, due: string | null, tab = "steps") => add(key, what, STEPS[key].part, due, step(key)?.at, tab);
  const close = line.dueOn ? endOfCairoDay(line.dueOn) : null;

  if (dev.planned) add("approve", "Approve it before it happens, or refuse it", "approver", dev.starts_at, classes[0]?.at, "class");
  else {
    // QAS006: reported "the same working day", so one found on a Friday or a Saturday is due at the end of Sunday (DV-01).
    add("reported", "Report it to Quality: Part A", "quality", dev.origin === "pv" ? workingDays(dev.found_at, DAYS.pv) : workingDayEnd(dev.found_at), line.opened_at, "report");
    add("classify", "Classify it by its risk, and name the investigation lead", "approver", workingDays(line.opened_at, DAYS.classify), classes[0]?.at, "class");
  }
  // DV-02: a batch is held at once, from the moment it is named, whatever its class. QAS006 gives the hold no working-day
  // allowance, so it is due by the end of that calendar day. A planned deviation touches its batches only once approved.
  const holdFrom = dev.planned ? classes[0]?.at : "";
  if (holdFrom !== undefined) for (const b of line.batches) add(`hold:${b.id}`, `Hold batch ${b.batch} of ${b.product}, or say where it is`, "store", dayEnd(b.added_at > holdFrom ? b.added_at : holdFrom), b.hold_at, "batches");
  if (!line.class) return out;
  if (dev.registered) once("ra_consulted", "Consult Regulatory Affairs on the registered detail", null);
  const critical = criticalSince(classes);
  if (critical) {
    once("ceo_told", "Tell the Chief Executive Officer", addHours(critical, 24));
    if (!dev.planned) {
      const interim = endOfCairoDay(addDays(line.opened_on, DAYS.interim));
      once("interim", "Give the QA Manager an interim report", interim > dayEnd(critical) ? interim : dayEnd(critical));
    }
    once("recall", "Decide, with the Chief Executive Officer, whether to recall", close);
  }
  const safe = classes.find((c) => c.safety);
  if (safe) once("qppv_told", "Tell the QPPV", dayEnd(safe.at));
  if (line.authority) once("authority", "Send the notice to the Authority", close);
  if (dev.origin === "external") once("maker_report", "Obtain the manufacturer's investigation report", close);
  if (dev.planned) once("carried_out", "Record how it was carried out", close);
  else {
    add("report", "Finish the investigation", "lead", close, step("report")?.at, "investigation");
    once("corrected", "Do the correction", close);
  }
  const investigated = dev.planned ? step("carried_out") : step("report");
  if (!investigated) return out;
  // DV-14: a minor one is decided and closed in one act, so its CAPA and whether it repeats another wait for a Quality Approver
  // together, once a person of Quality checked that the report is complete and the correction done (QAS006, step 8).
  const small = line.class.class === "minor" && !dev.planned;
  // "No CAPA needed" stands only while the deviation is minor (DV-09): raised to major, it needs its CAPA.
  const capa = capaAt ?? (step("covered") ?? (small ? step("no_capa") : undefined))?.at;
  if (!dev.planned && !small) add("capa", `Open a CAPA naming ${line.number}`, "quality", close, capa, "closure");
  // A batch kept on hold is not decided yet: the deviation waits for the data and a final decision (DV-07).
  for (const b of line.batches) add(`decide:${b.id}`, b.decision?.decision === "hold" ? `Decide on batch ${b.batch} of ${b.product}: it is kept on hold` : `Decide on batch ${b.batch} of ${b.product}`, "approver", close, b.decision?.decision === "hold" ? null : b.decision?.at, "batches");
  // QAS006, step 3: a repeat is raised one class. AEGIS finds the earlier ones; whether the cause is the same is a person's answer.
  const asked = dev.planned ? [] : repeatsAsked(line), answered = line.repeatAnswers.at(-1);
  const repeat = () => asked.length ? add("repeat", `Say whether it repeats ${asked.join(", ")}`, "approver", close, null, "closure") : answered && add("repeat", `Said whether it repeats ${answered.earlier}`, "approver", close, answered.at, "closure");
  if (!small || line.capaSettled) repeat();
  if (small && line.capaSettled) add("capa", "Say whether it needs a CAPA", "approver", close, capa, "closure");
  if (out.every((d) => d.done)) once("checked", "Check that it is complete", close, "closure");
  if (small && !line.capaSettled && step("checked")) add("capa", `Decide whether it needs a CAPA${asked.length ? `, whether it repeats ${asked.join(", ")}` : ""}, and close it`, "approver", close, null, "closure");
  return out;
}

/** Until when its papers are kept: a year after the last batch it touches expires, and never under five years after it closes. */
export const keptUntil = (line: Pick<DvLine, "closed_on" | "batches">) => keptFor(line.closed_on, line.batches.map((b) => b.expiry));

/** The batches it touches, in one line. */
export const batchesSaid = (batches: Pick<BatchLine, "product" | "batch" | "quantity">[]) => batches.map((b) => `${b.product}, batch ${b.batch}${b.quantity ? ` (${b.quantity})` : ""}`).join("; ");

// ── The Deviation Log, and its trends (DV-12) ──

export type DvFilter = RecordFilter & { class?: DevClass };

export function listDeviations(db: Db, user: User, f: DvFilter = {}, now = nowIso()): DvLine[] {
  const rows = listRecords(db, user, "deviation", f).map((r) => dvLine(db, r, now));
  return rows.filter((r) => (!f.class || r.class?.class === f.class) && (f.view !== "late" || r.duties.some((d) => !d.done && d.late))
    && (f.view !== "mine" || r.owner_id === user.id || r.dev.lead_id === user.id || r.duties.some((d) => !d.done && isMine(user, r, d))));
}

/** Whether it is open beyond its due date: reported at the monthly review (QAS006, step 8). */
export const isOverdue = (line: Pick<DvLine, "dueOn" | "state">, today: string) => !isEnded(line) && !!line.dueOn && line.dueOn < today;

/**
 * Earlier deviations of the same department with the same category of root cause, in the twelve months before it was found:
 * the ones the investigation must read before it says whether this is a repeat.
 */
export function repeatsOf(db: Db, line: Pick<DvLine, "id" | "department" | "dev">): string[] {
  const category = line.dev.investigation.category;
  if (!category) return [];
  const from = addMonths(cairoDay(line.dev.found_at), -REPEAT_MONTHS);
  return (db.prepare(
    `SELECT q.number, d.found_at FROM dv_deviations d JOIN qa_records q ON q.id = d.record_id WHERE q.department = ? AND q.id <> ? AND q.state NOT IN ('withdrawn', 'rejected')
     AND json_extract(d.investigation, '$.category') = ? AND d.found_at < ? ORDER BY d.found_at`,
  ).all(line.department, line.id, category, line.dev.found_at) as { number: string; found_at: string }[]).filter((r) => cairoDay(r.found_at) >= from).map((r) => r.number);
}

export type Trend = {
  opened: number; open: string[]; overdue: string[]; repeats: string[];
  byClass: Partial<Record<DevClass, number>>; byDepartment: Record<string, number>; byCause: Partial<Record<Cause, number>>;
  /** A cause that appears in more than one department: raised as a preventive action (QAS006, step 13). */
  spread: { cause: Cause; departments: string[] }[];
};

/** What the monthly review and the quarterly summary read: from the first day to the last, both included. */
export function trendOf(rows: DvLine[], from: string, to: string, today = cairoDay()): Trend {
  const opened = rows.filter((r) => r.opened_on >= from && r.opened_on <= to && r.state !== "withdrawn" && r.state !== "rejected");
  const t: Trend = { opened: opened.length, open: [], overdue: [], repeats: [], byClass: {}, byDepartment: {}, byCause: {}, spread: [] };
  const where = new Map<Cause, Set<string>>();
  for (const r of opened) {
    if (r.class) t.byClass[r.class.class] = (t.byClass[r.class.class] ?? 0) + 1;
    t.byDepartment[r.department_name] = (t.byDepartment[r.department_name] ?? 0) + 1;
    const c = r.dev.investigation.category as Cause | undefined;
    if (c && CAUSES[c]) {
      t.byCause[c] = (t.byCause[c] ?? 0) + 1;
      where.set(c, (where.get(c) ?? new Set()).add(r.department_name));
    }
    if (r.dev.investigation.repeat?.trim()) t.repeats.push(`${r.number} (after ${r.dev.investigation.repeat.trim()})`);
  }
  const open = rows.filter((r) => !isEnded(r));
  t.open = open.map((r) => r.number);
  t.overdue = open.filter((r) => isOverdue(r, today)).map((r) => r.number);
  t.spread = [...where].filter(([, d]) => d.size > 1).map(([cause, d]) => ({ cause, departments: [...d].sort() }));
  return t;
}

/** The last review of the log, and the day the next one is due: with the page of the month it is in, or the first deviation (MN-03). */
export function lastReview(db: Db): { on: string; by: string; due: string } | null {
  const row = db.prepare("SELECT at, actor_name FROM audit_events WHERE entity = 'deviation-log' AND action = 'Deviation Log reviewed' ORDER BY seq DESC LIMIT 1").get() as { at: string; actor_name: string } | undefined;
  return row ? { on: cairoDay(row.at), by: row.actor_name, due: readAgainBy(db, cairoDay(row.at)) } : null;
}
export function reviewDue(db: Db): string | null {
  const last = lastReview(db);
  if (last) return last.due;
  const { first } = db.prepare("SELECT MIN(opened_on) AS first FROM qa_records WHERE kind = 'deviation'").get() as { first: string | null };
  return first ? readAgainBy(db, first) : null;
}

/**
 * The deviations that touch a batch, open or closed, and what was last decided on it: what batch release reads (DV-07).
 * One withdrawn as not a deviation, or a planned one refused, is left out.
 */
export function deviationsOnBatch(db: Db, product: string, batch: string): { id: number; number: string; state: State; decision: Decision | null }[] {
  return db.prepare(
    `SELECT q.id, q.number, q.state, (SELECT d.decision FROM dv_decisions d WHERE d.batch_id = b.id ORDER BY d.no DESC LIMIT 1) AS decision
     FROM dv_batches b JOIN qa_records q ON q.id = b.record_id WHERE q.state NOT IN ('rejected', 'withdrawn') AND b.product = ? AND b.batch = ? ORDER BY q.id`,
  ).all(product, batch) as { id: number; number: string; state: State; decision: Decision | null }[];
}
/**
 * The deviations that still stand in the way of releasing the batch, or moving it into saleable stock: every one whose
 * last decision on it is not to release it. One that closed on "destroy" or "return" keeps it out for good.
 */
export const blocksRelease = (db: Db, product: string, batch: string) => deviationsOnBatch(db, product, batch).filter((d) => d.decision !== "release").map((d) => d.number);

/** The products AEGIS already names, so that the same one is written the same way. */
export const productsKnown = (db: Db) => (db.prepare(
  "SELECT MIN(p) AS name FROM (SELECT product AS p FROM dv_batches UNION ALL SELECT product FROM br_releases UNION ALL SELECT product FROM nc_reports UNION ALL SELECT product FROM cp_complaints UNION ALL SELECT title FROM im_lists WHERE kind = 'product' AND retired = 0) GROUP BY p COLLATE NOCASE ORDER BY p COLLATE NOCASE",
).all() as { name: string }[]).map((r) => r.name);

// ── Its forms on paper ──
export const PAPER = { name: "Deviation Report", code: "QAS006-F01/V01" } as const;
export const LOG_PAPER = { name: "Deviation Log", code: "QAS006-F02/V01" } as const;
