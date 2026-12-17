import { mayWrite } from "./issue-manager.ts";
import { APPROVER, isEnded, isQuality, listRecords, QUALITY, runs, type Next, type QaRecord, type RecordFilter } from "./quality-record.ts";
import type { Db } from "./store/db.ts";
import { addCairoDays, addHours, addMonths, cairoDay, endOfCairoDay, nowIso } from "./time.ts";
import { has, type User } from "./users.ts";

/**
 * Recall and rapid alert (RC-01 to RC-10), as QAS010 describes them after the Authority's guideline. Quality opens the
 * record; the hazard is assessed; a Quality Approver decides with the Chief Executive Officer; supply stops, and
 * everyone who received the batch is told, within the hours of its class; every pack is counted; the stock is destroyed;
 * and the recall closes. Each step is written with the time it was really taken, and is measured against its limit.
 *
 * This file says what a recall is, how it stands and what its clocks say. What changes one is in recall-work.ts.
 */
export const TYPES = { voluntary: "Voluntary recall", statutory: "Statutory recall", falsified: "Falsified product alert", mock: "Mock recall" } as const;
export type RecallType = keyof typeof TYPES;
export const SOURCES = {
  complaint: "A complaint", deviation: "A deviation or a failed test", stability: "A stability result", safety: "Pharmacovigilance", manufacturer: "A manufacturer's notice", abroad: "An action in another country",
  authority: "The Authority's letter", exercise: "The yearly exercise", other: "Another source",
} as const;
export const CLASSES = { I: "Class I", II: "Class II", III: "Class III" } as const;
export type RecallClass = keyof typeof CLASSES;
export const CLASS_MEANS: Record<RecallClass, string> = {
  I: "Dangerous or defective: it can cause serious health problems or death.", II: "It may cause a temporary health problem, or a minor threat of a serious nature.", III: "Not likely to cause a health problem, but it breaks labelling or manufacturing rules.",
};
export const LEVELS = { distributors: "Distributors", retail: "Distributors, pharmacies and hospital pharmacies", consumers: "Down to patients, doctors and hospitals, with a public announcement" } as const;
export type Level = keyof typeof LEVELS;
/** What each class asks (the guideline, sections 6, 10.1 and 10.3). The Authority may set other limits. */
export const LIMITS: Record<RecallClass, { level: Level; tell: number; atMost: number; done: number }> = {
  I: { level: "consumers", tell: 24, atMost: 48, done: 14 }, II: { level: "retail", tell: 72, atMost: 72, done: 21 }, III: { level: "distributors", tell: 120, atMost: 120, done: 30 },
};
export const FALSIFIED = { tell: 24, atMost: 72 };
export const STOP_HOURS = 24;
export const MOCK_HOURS = 24;
export const APPEAL_DAYS = 14;
export const GRIEVANCE_DAYS = 60;
export const DESTROY_MONTHS = 3;

export const PARTS = { quality: "Quality", maker: "Toll Manufacturing", regulatory: "Regulatory Affairs", store: "The store", sales: "Sales and marketing", pv: "Pharmacovigilance" } as const;
export type Part = keyof typeof PARTS;
export const CUSTOMERS = { store: "Sato's store", distributor: "Distributor", pharmacy: "Pharmacy", hospital: "Hospital", field: "Field force samples" } as const;
export type CustomerKind = keyof typeof CUSTOMERS;

/** What the guideline asks to be weighed before a recall is decided (section 9.2.1). */
export const HAZARD = {
  nature: "The risk: what it is, how urgent and how likely", detect: "Could a patient or a doctor notice it?", spec: "Does the batch meet its specification?", reports: "Related reports and complaints",
  spread: "When and how widely it went out, and the stock still held", others: "Other batches or products that may be affected", alternatives: "The risk to patients if no alternative exists",
} as const;
export type HazardKey = keyof typeof HAZARD;
export const HAZARD_KEYS = Object.keys(HAZARD) as HazardKey[];
export type Hazard = Partial<Record<HazardKey, string>>;

// ── The steps (RC-03, RC-04, RC-06) ──

type Step = {
  label: string;
  /** Whose part it is. The coordinator and Quality write any step. */
  part: Part;
  types: RecallType[];
  /** Taken with each customer of these kinds, instead of once for the recall. */
  with?: CustomerKind[];
  ref?: string;
  detail?: string;
  /** Its detail is needed, or its document. */
  asks?: boolean;
  proof?: boolean;
  many?: boolean;
  /** It may give a later day for the destruction. */
  until?: boolean;
  /** It may come before the decision. */
  early?: boolean;
  after?: string;
};
const REAL: RecallType[] = ["voluntary", "statutory"];
const ALERTS: RecallType[] = [...REAL, "falsified"];
export const EVERYONE = Object.keys(CUSTOMERS) as CustomerKind[];
export const STOPS: CustomerKind[] = ["store", "distributor"];
const ALL = {
  stopped: { label: "Told to stop supply and hold the stock", part: "store", with: STOPS, types: REAL, early: true },
  told: { label: "Notified of the recall", part: "quality", with: EVERYONE, types: ALERTS },
  passed: { label: "Its own customers and branches notified", part: "quality", with: ["distributor"], types: ALERTS, detail: "How many, and how it confirmed it" },
  replied: { label: "Reply slip received", part: "quality", with: EVERYONE, types: ALERTS, detail: "What it says it holds" },
  reached: { label: "Recall contact reached", part: "quality", with: EVERYONE, types: ["mock"] },
  maker_told: { label: "The manufacturer was told", part: "maker", types: ALERTS, early: true },
  pv_told: { label: "Pharmacovigilance was told", part: "quality", types: ALERTS, early: true },
  promotion: { label: "Promotion of the batch stopped, and the samples counted", part: "sales", types: REAL, early: true },
  authority: { label: "Recall request sent to the Authority", part: "regulatory", types: ["voluntary"], ref: "The reference of the request" },
  public: { label: "Public announcement made, as agreed with the Authority", part: "regulatory", types: REAL, detail: "Where it was published" },
  doctors: { label: "Letter to doctors sent, as agreed with the Authority", part: "pv", types: ALERTS, detail: "To whom it was sent" },
  daily: { label: "Daily statement of quantities given to the Authority", part: "store", types: REAL, many: true },
  weekly: { label: "Weekly progress report sent to the Authority", part: "regulatory", types: REAL, many: true },
  investigation: { label: "The manufacturer's investigation finished", part: "maker", types: ALERTS, detail: "The cause, and the other batches and products checked", asks: true },
  final: { label: "Final report sent to the Authority", part: "regulatory", types: REAL, ref: "The reference of the report", after: "reconciled" },
  appeal: { label: "Appeal sent to the Authority", part: "regulatory", types: ["statutory"], detail: "The technical evidence", asks: true },
  appeal_answer: { label: "The Authority answered the appeal", part: "regulatory", types: ["statutory"], detail: "What it answered", asks: true, after: "appeal" },
  grievance: { label: "Grievance sent to the committee", part: "regulatory", types: ["statutory"], detail: "What it says", asks: true, after: "appeal_answer" },
  grievance_answer: { label: "The committee ruled", part: "regulatory", types: ["statutory"], detail: "What it ruled", asks: true, after: "grievance" },
  disposal_request: { label: "Request to destroy the stock sent to the Authority", part: "store", types: ALERTS, ref: "The reference of the request" },
  disposal_answer: { label: "The Authority answered the request to destroy", part: "regulatory", types: ALERTS, detail: "What it answered", asks: true, until: true, after: "disposal_request" },
  destroyed: { label: "The stock was destroyed", part: "store", types: ALERTS, detail: "Who attended, the site and the quantities", asks: true, proof: true, after: "disposal_answer" },
  mock_done: { label: "The batch was traced", part: "quality", types: ["mock"], detail: "The gaps found. Left empty, there was none" },
} satisfies Record<string, Step>;
export type StepKind = keyof typeof ALL;
export const STEPS: Record<StepKind, Step> = ALL;
export type EventKind = StepKind | "reconciled";
export const stepLabel = (kind: EventKind) => (kind === "reconciled" ? "Quantities reconciled" : STEPS[kind].label);
/** The steps that belong to this type of recall. */
export const stepsOf = (type: RecallType) => (Object.keys(STEPS) as StepKind[]).filter((k) => STEPS[k].types.includes(type));

// ── What is written in one ──

export type Recall = {
  type: RecallType; source: keyof typeof SOURCES; source_ref: string; found_on: string; product: string; strength: string; form: string; pack: string; maker: string; letter_ref: string; letter_at: string | null; started_at: string | null; hazard: Hazard;
};
export type Batch = { id: number; batch: string; expiry: string; made_on: string; made: number | null; released: number | null };
export type Member = { id: number; part: Part; user_id: number; name: string; active: number };
export type Decision = { no: number; recall: 0 | 1; class: RecallClass | null; level: Level | null; tell_hours: number | null; done_days: number | null; reason: string; ceo: string; by_authority: 0 | 1; ref: string; at: string; by: string };
export type Customer = { id: number; name: string; kind: CustomerKind; person: string | null; phone: string | null; email: string | null };
export type Count = { id: number; customer_id: number; batch_id: number; sent: number; sent_on: string; recovered: number; held: number; used: number; note: string; by: string; at: string };
export type RecallEvent = { id: number; customer_id: number | null; kind: EventKind; at: string; ref: string; detail: string; until_on: string | null; by: string; struck_at: string | null; struck_by: string | null; struck_reason: string | null };

export function recallOf(db: Db, id: number): Recall {
  const row = db.prepare("SELECT * FROM rc_recalls WHERE record_id = ?").get(id) as Omit<Recall, "hazard"> & { hazard: string };
  return { ...row, hazard: JSON.parse(row.hazard) as Hazard };
}
const batchesOf = (db: Db, id: number) => db.prepare("SELECT id, batch, expiry, made_on, made, released FROM rc_batches WHERE record_id = ? ORDER BY id").all(id) as Batch[];
const teamOf = (db: Db, id: number) => db.prepare(
  "SELECT t.id, t.part, t.user_id, u.name, u.status = 'active' AS active FROM rc_team t JOIN users u ON u.id = t.user_id WHERE t.record_id = ? AND t.removed_at IS NULL ORDER BY t.id",
).all(id) as Member[];
export const decisionsOf = (db: Db, id: number) => db.prepare(
  "SELECT d.no, d.recall, d.class, d.level, d.tell_hours, d.done_days, d.reason, d.ceo, d.by_authority, d.ref, d.at, u.name AS by FROM rc_decisions d JOIN users u ON u.id = d.by_id WHERE d.record_id = ? ORDER BY d.no",
).all(id) as Decision[];
const customersOf = (db: Db, id: number) => db.prepare("SELECT c.id, c.name, c.kind, k.person, k.phone, k.email FROM rc_customers c LEFT JOIN rc_contacts k ON k.id = c.contact_id WHERE c.record_id = ? ORDER BY c.id").all(id) as Customer[];

/** Every count ever written, or only the last one of each batch at each customer, which says how it stands. */
export function countsOf(db: Db, id: number, all = false): Count[] {
  return db.prepare(
    `SELECT c.id, c.customer_id, c.batch_id, c.sent, c.sent_on, c.recovered, c.held, c.used, c.note, u.name AS by, c.at FROM rc_counts c JOIN users u ON u.id = c.by_id WHERE c.record_id = ?
     ${all ? "" : "AND c.id = (SELECT MAX(x.id) FROM rc_counts x WHERE x.customer_id = c.customer_id AND x.batch_id = c.batch_id)"} ORDER BY c.id`,
  ).all(id) as Count[];
}

const eventsOf = (db: Db, id: number) => db.prepare(
  `SELECT e.id, e.customer_id, e.kind, e.at, e.ref, e.detail, e.until_on, u.name AS by, e.struck_at, s.name AS struck_by, e.struck_reason
   FROM rc_events e JOIN users u ON u.id = e.by_id LEFT JOIN users s ON s.id = e.struck_by WHERE e.record_id = ? ORDER BY e.at, e.id`,
).all(id) as RecallEvent[];

/** The CAPAs that name this recall as their source. A cancelled one puts nothing right. */
const capasOf = (db: Db, number: string) => (db.prepare(
  "SELECT q.number FROM ca_capas a JOIN qa_records q ON q.id = a.record_id WHERE a.source = 'recall' AND q.state <> 'cancelled' AND instr(upper(a.source_ref), upper(?)) > 0 ORDER BY q.id",
).all(number) as { number: string }[]).map((r) => r.number);

/** One batch, added up: what was released, where it went, and what cannot be accounted for. */
export type Balance = { batch: Batch; sent: number; recovered: number; held: number; used: number; unknown: number; /** Released, and not found with anybody. Null until the packs released are written. */ untraced: number | null };
const balanceOf = (batches: Batch[], counts: Count[]): Balance[] => batches.map((batch) => {
  const of = counts.filter((c) => c.batch_id === batch.id);
  const sum = (k: "sent" | "recovered" | "held" | "used") => of.reduce((n, c) => n + c[k], 0);
  const [sent, recovered, held, used] = [sum("sent"), sum("recovered"), sum("held"), sum("used")];
  return { batch, sent, recovered, held, used, unknown: sent - recovered - held - used, untraced: batch.released === null ? null : batch.released - sent };
});

/** One thing the recall still owes, or has done: by when, when it was done, and whether that was in time. */
export type Duty = {
  key: string; what: string; part: Part | "approver"; due: string | null;
  /** The latest the guideline allows, when that is later. */
  atMost: string | null;
  done: string | null; late: boolean; tab: string;
};

export type RecallLine = QaRecord & {
  recall: Recall; batches: Batch[]; team: Member[]; decisions: Decision[]; decision: Decision | null; customers: Customer[]; counts: Count[]; balance: Balance[]; events: RecallEvent[]; capas: string[];
  /** When its clock began: the decision, the Authority's letter or the start of the exercise. */
  start: string | null;
  /** The step that stands, with one customer or for the whole recall. */
  step: (kind: EventKind, customer?: number | null) => RecallEvent | undefined;
  appealOpen: boolean;
  /** The packs recovered or still held. */
  toDestroy: number;
  duties: Duty[]; next: Next | null; overdue: never[]; actions: never[];
};

export function recallLine(db: Db, r: QaRecord, now = nowIso()): RecallLine {
  const recall = recallOf(db, r.id);
  const batches = batchesOf(db, r.id);
  const decisions = decisionsOf(db, r.id);
  const counts = countsOf(db, r.id);
  const events = eventsOf(db, r.id);
  const standing = events.filter((e) => !e.struck_at);
  const step: RecallLine["step"] = (kind, customer = null) => standing.findLast((e) => e.kind === kind && e.customer_id === customer);
  const balance = balanceOf(batches, counts);
  const line: RecallLine = {
    ...r, recall, batches, decisions, counts, events, balance, step, team: teamOf(db, r.id), decision: decisions.at(-1) ?? null, customers: customersOf(db, r.id), capas: capasOf(db, r.number),
    start: recall.type === "falsified" ? recall.letter_at : recall.type === "mock" ? recall.started_at : decisions[0]?.recall ? decisions[0].at : null,
    appealOpen: (!!step("appeal") && !step("appeal_answer")) || (!!step("grievance") && !step("grievance_answer")),
    toDestroy: balance.reduce((n, b) => n + b.recovered + b.held, 0), duties: [], next: null, overdue: [], actions: [],
  };
  line.duties = dutiesOf(line, r.closed_at ?? now);
  if (!isEnded(r)) line.next = nextOf(line);
  return line;
}

// ── What is still missing ──

/** What has to be there before anybody decides (RC-02). */
export function decisionMissing(line: Pick<RecallLine, "recall" | "batches" | "team">): string[] {
  const out = HAZARD_KEYS.filter((k) => !line.recall.hazard[k]).map((k) => `The hazard: ${HAZARD[k].charAt(0).toLowerCase()}${HAZARD[k].slice(1)}`);
  if (!line.batches.length) out.push("The batch or batches it is about");
  if (!line.team.some((m) => m.part === "pv")) out.push("Somebody from Pharmacovigilance in the team, who assesses the hazard with you");
  return out;
}

/** What the balance still needs before it can be approved (RC-05). */
export function reconcileMissing(line: Pick<RecallLine, "batches" | "customers" | "counts">): string[] {
  const out: string[] = [];
  if (!line.batches.length) out.push("The batches");
  if (!line.customers.length) out.push("Everyone who received the batch");
  for (const b of line.batches) if (b.made === null || b.released === null) out.push(`Batch ${b.batch}: the packs made and the packs released`);
  for (const c of line.customers) if (!line.counts.some((x) => x.customer_id === c.id)) out.push(`The count of ${c.name}`);
  return out;
}

const packs = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "pack" : "packs"}`;
/** What a balance leaves open, and somebody has to explain. An exercise leaves the stock where it is. */
export const gapsOf = (line: Pick<RecallLine, "balance" | "recall">) => line.balance.flatMap((b) => [
  ...(b.unknown ? [`Batch ${b.batch.batch}: ${packs(b.unknown)}, nobody knows where`] : []),
  ...(b.held && line.recall.type !== "mock" ? [`Batch ${b.batch.batch}: ${packs(b.held)} still held by customers`] : []),
  ...(b.untraced ? [`Batch ${b.batch.batch}: ${packs(b.untraced)} released, and not counted with anybody`] : []),
]);

/** What is still to be done before the recall closes (RC-07). The CAPA stands apart: it is opened while the rest goes on. */
export function closeMissing(line: RecallLine): { steps: string[]; capa: string | null } {
  const out: string[] = [];
  const { type } = line.recall;
  const capa = (why: string) => (line.capas.length ? null : `A CAPA for ${why}, with ${line.number} as its reference`);
  if (type === "mock") {
    const done = line.step("mock_done");
    return done ? { steps: [], capa: done.detail ? capa("the gaps found") : null } : { steps: ["The batch traced, with the time it took"], capa: null };
  }
  if (!line.customers.length) out.push("Everyone who received the batch");
  const not = (kind: StepKind, kinds: CustomerKind[]) => line.customers.filter((c) => kinds.includes(c.kind) && !line.step(kind, c.id)).map((c) => c.name).join(", ");
  const ask = (what: string, names: string) => (names ? out.push(`${what}: ${names}`) : 0);
  if (type !== "falsified") ask("Supply stopped", not("stopped", STOPS));
  ask("Notified of the recall", not("told", EVERYONE));
  if (line.decision?.level !== "distributors") ask("Their own customers notified", not("passed", ["distributor"]));
  const once: EventKind[] = type === "falsified" ? ["maker_told", "pv_told", "investigation"] : [
    "maker_told", "pv_told", "promotion", ...(type === "voluntary" ? (["authority"] as const) : []), ...(line.decision?.level === "consumers" ? (["public"] as const) : []), "reconciled", "investigation", "final", ...(line.toDestroy ? (["destroyed"] as const) : []),
  ];
  for (const kind of once) if (!line.step(kind)) out.push(stepLabel(kind));
  if (line.appealOpen) out.push("The answer to the appeal");
  return { steps: out, capa: type === "falsified" ? null : capa("what went wrong") };
}

// ── The clocks (RC-03) ──

/** Who a duty waits for: the people of that part, or Quality while nobody is named. */
export function dutyWith(line: Pick<RecallLine, "team">, d: Pick<Duty, "part">): { who: string; ids: number[] } {
  if (d.part === "approver") return { who: APPROVER, ids: [] };
  const people = line.team.filter((m) => m.part === d.part && m.active);
  return people.length ? { who: people.map((m) => m.name).join(", "), ids: people.map((m) => m.user_id) } : { who: QUALITY, ids: [] };
}

/** Whether a duty is this person's: by their part, or by the role it waits for. */
export function isMine(user: User, line: Pick<RecallLine, "team" | "owner_id">, d: Pick<Duty, "part">): boolean {
  if (!mayWrite(user)) return false;
  if (d.part === "approver") return has(user, "quality_approver") && line.owner_id !== user.id;
  const { ids } = dutyWith(line, d);
  return ids.length ? ids.includes(user.id) : isQuality(user);
}

/** The coordinator and Quality write every step; a member of the team writes the steps of their own part. */
export const mayRecord = (user: User, line: Pick<RecallLine, "owner_id" | "team">, ...parts: Part[]) =>
  runs(user, line) || (mayWrite(user) && line.team.some((m) => m.user_id === user.id && (!parts.length || parts.includes(m.part))));

function nextOf(line: RecallLine): Next | null {
  // What has a limit comes first, the nearest of them before the others.
  const d = line.duties.filter((x) => !x.done).sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"))[0];
  if (!d) return null;
  const { who, ids } = dutyWith(line, d);
  return { what: d.what, who, whoId: ids[0] ?? null, due: d.due ? cairoDay(d.due) : null, late: d.late, tab: d.tab };
}

function dutiesOf(line: RecallLine, now: string): Duty[] {
  const { recall: c, decision: d, start, step, customers } = line;
  const out: Duty[] = [];
  const add = (key: string, what: string, part: Duty["part"], due: string | null, done: string | null | undefined, tab: string, atMost: string | null = null) =>
    out.push({ key, what, part, due, atMost: atMost !== due ? atMost : null, done: done ?? null, late: due !== null && (done ?? now) > due, tab });
  const once = (key: string, what: string, part: Part, due: string | null, kind: EventKind, atMost: string | null = null) => add(key, what, part, due, step(kind)?.at, kind === "reconciled" ? "quantities" : "steps", atMost);
  /** One duty for a step taken with each of them: done when the last one is, and until then it says how many are. */
  const each = (kind: StepKind, what: string, part: Part, kinds: CustomerKind[], due: string, atMost: string | null = null) => {
    const of = customers.filter((x) => kinds.includes(x.kind)).map((x) => step(kind, x.id)?.at ?? "");
    if (!of.length) return;
    const n = of.filter(Boolean).length;
    add(kind, n < of.length && of.length > 1 ? `${what} (${n} of ${of.length})` : what, part, due, n === of.length ? of.sort().at(-1) : null, "customers", atMost);
  };
  const ready = () => {
    const missing = closeMissing(line);
    if (missing.capa) add("capa", `Open ${missing.capa.charAt(0).toLowerCase()}${missing.capa.slice(1)}`, "quality", null, null, "closure");
    if (!missing.steps.length && !missing.capa && line.state === "close") add("close", "Read it and close it", "approver", null, null, "closure");
  };

  if (c.type === "voluntary" && !d) {
    const due = endOfCairoDay(line.opened_on);
    if (decisionMissing(line).length) add("hazard", "Assess the hazard", "quality", due, null, "decision");
    else add("decide", "Decide whether to recall, with the Chief Executive Officer", "approver", due, null, "decision");
    return isEnded(line) ? [] : out;
  }
  if (!start) return out;

  if (c.type === "mock") {
    const due = addHours(start, MOCK_HOURS);
    if (!customers.length) add("list", "List everyone who received the batch", "quality", due, null, "customers");
    each("reached", "Reach every recall contact", "quality", EVERYONE, due);
    once("trace", "Trace the whole batch", "quality", due, "mock_done");
    if (step("mock_done")) ready();
    return out;
  }

  const real = c.type !== "falsified";
  // The Authority's letter starts the clock again: what it sets counts from it.
  const clock = d?.at ?? start;
  const tellBy = addHours(clock, d?.tell_hours ?? FALSIFIED.tell);
  const atMost = addHours(clock, d?.class ? (d.by_authority ? (d.tell_hours as number) : LIMITS[d.class].atMost) : FALSIFIED.atMost);
  const stopBy = addHours(start, STOP_HOURS);
  if (!customers.length) add("list", "List everyone who received the batch", "store", stopBy, null, "customers");
  if (real) {
    each("stopped", "Stop supply at the store and every distributor", "store", STOPS, stopBy);
    if (c.type === "voluntary") once("authority", "Send the recall request to the Authority, right after the decision", "regulatory", endOfCairoDay(cairoDay(start)), "authority");
  }
  each("told", "Notify every customer", "quality", EVERYONE, tellBy, atMost);
  if (d?.level !== "distributors") each("passed", "Have each distributor notify its own customers", "quality", ["distributor"], tellBy, atMost);
  if (d?.level === "consumers") once("public", "Make the public announcement agreed with the Authority", "regulatory", tellBy, "public", atMost);
  once("maker_told", "Tell the manufacturer", "maker", null, "maker_told");
  once("pv_told", "Tell Pharmacovigilance", "quality", null, "pv_told");
  if (real) {
    once("promotion", "Stop promotion of the batch, and count the samples", "sales", null, "promotion");
    const reconciled = step("reconciled");
    if (!reconciled && !isEnded(line)) {
      const after = (kind: StepKind, days: number) => endOfCairoDay(cairoDay(addCairoDays(step(kind)?.at ?? start, days)));
      add("daily", "Give the Authority the statement of quantities, every day", "store", after("daily", 1), null, "steps");
      add("weekly", "Send the Authority the progress report, every week", "regulatory", after("weekly", 7), null, "steps");
    }
    const counted = !reconcileMissing(line).length;
    add("reconciled", reconciled ? "Recover and count every pack" : counted ? "Finish the recall: approve the reconciliation" : "Finish the recall: recover and count every pack", counted ? "approver" : "store", addCairoDays(clock, d?.done_days as number), reconciled?.at, "quantities");
  }
  once("investigation", "Finish the investigation with the manufacturer", "maker", null, "investigation");
  if (real && step("reconciled")) {
    once("final", "Send the final report to the Authority", "regulatory", null, "final");
    if (line.toDestroy) {
      once("disposal_request", "Ask the Authority to destroy the stock", "store", null, "disposal_request");
      const answer = step("disposal_answer");
      // The months are counted from the Authority's letter or, for a voluntary recall, from its request to the Authority.
      const from = c.letter_at ?? step("authority")?.at ?? start;
      const last = endOfCairoDay(answer?.until_on ?? addMonths(cairoDay(from), DESTROY_MONTHS));
      if (answer) once("destroyed", "Destroy the stock, before the Authority's auditors", "store", last, "destroyed");
      else once("disposal_answer", "Have the Authority's answer, and destroy the stock", "regulatory", last, "disposal_answer");
    }
  }
  if (line.appealOpen) add("appeal", "Have the answer to the appeal", "regulatory", null, null, "steps");
  ready();
  return out;
}

/** Until when its papers are kept: a year after its batches expire, and never under five years after it closes (QAS010, Records). */
export function keptUntil(line: Pick<RecallLine, "closed_on" | "batches">): string | null {
  if (!line.closed_on) return null;
  // A pack expires at the end of its month, so the year is counted from the first day of the next one.
  const expiry = line.batches.flatMap((b) => (b.expiry ? [addMonths(`${b.expiry.slice(3)}-${b.expiry.slice(0, 2)}-01`, 13)] : []));
  return [addMonths(line.closed_on, 60), ...expiry].sort().at(-1) as string;
}

// ── The Recall Log (RC-10) ──

export type RecallFilter = RecordFilter & { class?: RecallClass };

export function listRecalls(db: Db, user: User, f: RecallFilter, now = nowIso()): RecallLine[] {
  const rows = listRecords(db, user, "recall", f).map((r) => recallLine(db, r, now));
  return rows.filter((r) => (!f.class || r.decision?.class === f.class) && (f.view !== "late" || r.duties.some((d) => !d.done && d.late)) && (f.view !== "mine" || r.owner_id === user.id || r.duties.some((d) => !d.done && isMine(user, r, d))));
}

/** The last exercise that traced its batch, and the day the next one is due: once a year (RC-08). */
export function lastMock(db: Db): { on: string; number: string; due: string } | null {
  const row = db.prepare("SELECT e.at, q.number FROM rc_events e JOIN qa_records q ON q.id = e.record_id WHERE e.kind = 'mock_done' AND e.struck_at IS NULL AND q.state <> 'cancelled' ORDER BY e.at DESC LIMIT 1").get() as { at: string; number: string } | undefined;
  return row ? { on: cairoDay(row.at), number: row.number, due: addMonths(cairoDay(row.at), 12) } : null;
}

// ── Its four forms on paper (RC-10) ──

export const PAPERS = {
  record: { name: "Recall Record", code: "QAS010-F01" }, notice: { name: "Withdrawal Notice", code: "QAS010-F02" }, reconciliation: { name: "Recall Reconciliation", code: "QAS010-F03" }, mock: { name: "Mock Recall Report", code: "QAS010-F04" },
} as const;
export type PaperForm = keyof typeof PAPERS;
/** The papers of this type of recall: an exercise has its report, and nothing to give to a customer. */
export const papersOf = (line: Pick<RecallLine, "recall" | "start">): PaperForm[] => (line.recall.type === "mock" ? ["mock"] : line.recall.type === "falsified" ? ["record", "notice"] : line.start ? ["record", "notice", "reconciliation"] : ["record"]);
