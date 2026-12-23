import { mayWrite } from "./issue-manager.ts";
import { readAgainBy } from "./month-days.ts";
import { APPROVER, isEnded, isQuality, listRecords, QUALITY, runs, type Next, type QaRecord, type RecordFilter, type State } from "./quality-record.ts";
import { capasNaming, keptFor, mayRecord, teamOf, type Duty, type Member, type Part } from "./quality-steps.ts";
import { pvPeople, pvSignsIn, questionOnComplaint, questionsKeptWith, waits, type Question } from "./safety.ts";
import type { Db } from "./store/db.ts";
import { addAuthorityDays, addDays, addHours, addMonths, addWorkingDays, cairoDay, endOfCairoDay, nowIso, showDate } from "./time.ts";
import { can, has, isPv, type User } from "./users.ts";

/**
 * Complaint handling (CP-01 to CP-09), as QAS009 describes it. Whoever hears a complaint passes it to Quality the same
 * day. Quality logs it and answers the complainant; a Quality Approver classifies it by its risk; those who must know are
 * told, within the time of its class; it is investigated with the manufacturer or the distributor; it is decided, answered
 * and closed. Each step is written with the time it was really taken, and is measured against its limit.
 *
 * This file says what a complaint is, how it stands and what its clocks say. What changes one is in complaint-work.ts.
 */
export const COMPLAINERS = {
  patient: "A patient", doctor: "A doctor", pharmacy: "A pharmacy", hospital: "A hospital", distributor: "A distributor", representative: "A medical representative", manufacturer: "A manufacturer", authority: "The Authority", pv: "Pharmacovigilance", other: "Somebody else",
} as const;
export const CHANNELS = { person: "In person", phone: "By phone", message: "By message", email: "By e-mail", letter: "By letter", report: "In a report" } as const;
export const SAFETY = { none: "No", harm: "Yes, somebody was harmed", no_effect: "Yes, the product did not work", error: "Yes, a medication error", misuse: "Yes, misuse" } as const;
export const SAMPLES = { here: "Yes, we have it", coming: "It will be collected", none: "No" } as const;

export const KINDS = { quality: "Quality complaint", distribution: "Distribution complaint", falsified: "Suspected falsified product" } as const;
export type ComplaintKind = keyof typeof KINDS;
/** What is wrong, as the scope of QAS009 lists it. The defect gives the kind, and two of the same one open a CAPA. */
export const DEFECTS = {
  contents: { kind: "quality", label: "Wrong product, substance or strength in the pack" }, foreign: { kind: "quality", label: "Foreign matter or contamination" }, look: { kind: "quality", label: "Its look, colour or smell" },
  broken: { kind: "quality", label: "Broken or damaged units" }, count: { kind: "quality", label: "Missing or extra units" }, label: { kind: "quality", label: "Wrong or missing label" }, leaflet: { kind: "quality", label: "Wrong or missing leaflet" },
  pack: { kind: "quality", label: "Open or damaged pack" }, code: { kind: "quality", label: "Batch number or expiry missing or unreadable" }, effect: { kind: "quality", label: "Lack of effect, thought to come from its quality" }, quality_other: { kind: "quality", label: "Another quality defect" },
  delivered: { kind: "distribution", label: "Wrong product, batch or quantity delivered" }, transit: { kind: "distribution", label: "Damage in transit" }, storage: { kind: "distribution", label: "A break in the storage conditions" }, expiry: { kind: "distribution", label: "Short expiry on delivery" },
  distribution_other: { kind: "distribution", label: "Another distribution problem" }, falsified: { kind: "falsified", label: "Its identity, composition or source seems false" },
} as const satisfies Record<string, { kind: ComplaintKind; label: string }>;
export type Defect = keyof typeof DEFECTS;

export const CLASSES = { critical: "Critical", moderate: "Moderate", low: "Low" } as const;
export type ComplaintClass = keyof typeof CLASSES;
export const CLASS_MEANS: Record<ComplaintClass, { means: string; such: string }> = {
  critical: { means: "Could be life-threatening, or a serious risk to health. Every suspected falsified product.", such: "A wrong active substance or strength in the pack; a label that does not match the contents; contamination of an injection." },
  moderate: { means: "Could cause illness or wrong treatment, with consequences that are not serious.", such: "Broken tablets; a missing or wrong leaflet; a wrong count; a product kept outside its conditions; a lack of effect thought to come from quality." },
  low: { means: "Not likely to be a hazard to health.", such: "A damaged outer carton with sound contents; faint printing; a cosmetic mark." },
};
/** The times of QAS009. Those of the Authority are the latest it allows (recall guideline, section 8.3). */
export const DAYS = { log: 1, classify: 1, ack: 2, authorityCritical: 2, authorityOther: 15, maker: 1, findings: 5, report: 30, decide: 5, reply: 5 } as const;
export const RECALL_HOURS = 24;
export const REPEAT_MONTHS = 12;

export const STOCK = { none: "No stock is held", release: "Release it", keep: "Keep it held", return: "Return it to the manufacturer", destroy: "Destroy it" } as const;
export const RECALLING = { not_needed: "Not needed: the product on the market meets its registration", considered: "Considered, and not recalled", recall: "Recall it" } as const;

/** What the investigation answers, in Part C of the Complaint Record. */
export const FINDINGS = {
  examined: "What was examined, and by whom", sample: "The complaint sample against the retained sample, or why there was none", records: "The records read: the batch and its tests, storage, transport and delivery", others: "Other batches and products that may be affected",
  earlier: "Earlier complaints about the product", cause: "The root cause, and how it was found", hazard: "The risk to patients", result: "Whether it confirms the complaint",
} as const;
export type FindingKey = keyof typeof FINDINGS;
export const FINDING_KEYS = Object.keys(FINDINGS) as FindingKey[];
export type Findings = Partial<Record<FindingKey, string>>;

/** Who works on a complaint, beside its owner. */
export const COMPLAINT_PARTS: Part[] = ["quality", "maker", "regulatory", "store", "pv"];

// ── The steps (CP-02, CP-04, CP-05, CP-07) ──

type Step = {
  label: string;
  /** Whose part it is. The owner and Quality write any step. */
  part: Part;
  /** The person who received the complaint may write it too. */
  receiver?: boolean;
  /** How far the complaint must have come. */
  from: "start" | "log" | "class" | "report" | "decision";
  ref?: string; detail?: string;
  /** Its detail is needed. */
  asks?: boolean;
  many?: boolean;
  /** It gives a new date. */
  until?: boolean;
  after?: StepKind;
};
const ALL = {
  pv_told: { label: "Pharmacovigilance was told", part: "quality", receiver: true, from: "start" },
  pv_answer: { label: "Pharmacovigilance answered", part: "pv", from: "start", detail: "Whether it is a safety case, and an emerging safety issue", asks: true, after: "pv_told" },
  held: { label: "Stock held", part: "store", from: "start", detail: "Where, how many packs, and which distributors were asked to stop", asks: true },
  ack: { label: "Receipt acknowledged to the complainant", part: "quality", receiver: true, from: "log", detail: "How, and when an answer was promised" },
  history: { label: "History of the batch read", part: "quality", from: "log", detail: "What its release record, deviations, changes, earlier complaints and stock show", asks: true },
  sample_received: { label: "Sample received", part: "store", receiver: true, from: "start", detail: "What was received, and where it is kept", asks: true },
  sample_none: { label: "No sample can be had", part: "quality", receiver: true, from: "start", detail: "Why", asks: true },
  sample_sent: { label: "Sample sent to the manufacturer", part: "store", from: "log", detail: "How it was sent, and what was kept", after: "sample_received" },
  ceo_told: { label: "The Chief Executive Officer was told", part: "quality", from: "class" },
  authority: { label: "Defect report sent to the Authority", part: "regulatory", from: "class", ref: "The reference of the report" },
  maker_told: { label: "The manufacturer was told, and asked to investigate", part: "maker", from: "class" },
  findings: { label: "First findings received", part: "maker", from: "class", detail: "What they say", asks: true },
  delay: { label: "The investigation is late", part: "quality", from: "class", detail: "Why it is late", asks: true, many: true, until: true },
  authority_final: { label: "Follow-up report sent to the Authority", part: "regulatory", from: "report", ref: "The reference of the report", after: "authority" },
  replied: { label: "The complainant was answered", part: "quality", receiver: true, from: "decision", detail: "How the answer was sent, and what it says", asks: true },
  shared: { label: "The result was shared with those who took part", part: "quality", from: "decision", detail: "With the manufacturer, the distributor and the Authority, as far as they took part", asks: true },
  sample_ended: { label: "Sample returned or destroyed", part: "store", from: "decision", detail: "Which of the two, with its record", asks: true, after: "sample_received" },
} satisfies Record<string, Omit<Step, "after"> & { after?: string }>;
export type StepKind = keyof typeof ALL;
export const STEPS: Record<StepKind, Step> = ALL as Record<StepKind, Step>;
export type EventKind = StepKind | "report" | "covered";
export const stepLabel = (kind: EventKind) => (kind === "report" ? "Investigation finished" : kind === "covered" ? "An open CAPA covers it" : STEPS[kind].label);

// ── What is written in one ──

export type Complaint = {
  received_at: string; receiver_id: number; receiver: string; passed_at: string; channel: keyof typeof CHANNELS; from_kind: keyof typeof COMPLAINERS; from_name: string; from_contact: string; product: string; strength: string; batch: string; expiry: string;
  maker: string; found: string; safety: keyof typeof SAFETY; safety_detail: string; sample: keyof typeof SAMPLES; urgent: 0 | 1; logged_at: string | null; logger: string | null; findings: Findings;
};
export type ClassLine = { no: number; kind: ComplaintKind; defect: Defect; class: ComplaintClass; reason: string; hold: 0 | 1; authority: 0 | 1; authority_why: string; at: string; by: string };
export type Decision = { no: number; justified: 0 | 1; reason: string; stock: keyof typeof STOCK; recall: keyof typeof RECALLING; ceo: string; at: string; by: string };
export type ComplaintEvent = { id: number; kind: EventKind; at: string; ref: string; detail: string; until_on: string | null; by: string; struck_at: string | null; struck_by: string | null; struck_reason: string | null };

export function complaintOf(db: Db, id: number): Complaint {
  const row = db.prepare("SELECT c.*, u.name AS receiver, l.name AS logger FROM cp_complaints c JOIN users u ON u.id = c.receiver_id LEFT JOIN users l ON l.id = c.logged_by WHERE c.record_id = ?").get(id) as Omit<Complaint, "findings"> & { findings: string };
  return { ...row, findings: JSON.parse(row.findings) as Findings };
}
export const classesOf = (db: Db, id: number) => db.prepare(
  "SELECT c.no, c.kind, c.defect, c.class, c.reason, c.hold, c.authority, c.authority_why, c.at, u.name AS by FROM cp_classes c JOIN users u ON u.id = c.by_id WHERE c.record_id = ? ORDER BY c.no",
).all(id) as ClassLine[];
export const decisionsOf = (db: Db, id: number) => db.prepare(
  "SELECT d.no, d.justified, d.reason, d.stock, d.recall, d.ceo, d.at, u.name AS by FROM cp_decisions d JOIN users u ON u.id = d.by_id WHERE d.record_id = ? ORDER BY d.no",
).all(id) as Decision[];
const eventsOf = (db: Db, id: number) => db.prepare(
  `SELECT e.id, e.kind, e.at, e.ref, e.detail, e.until_on, u.name AS by, e.struck_at, s.name AS struck_by, e.struck_reason
   FROM cp_events e JOIN users u ON u.id = e.by_id LEFT JOIN users s ON s.id = e.struck_by WHERE e.record_id = ? ORDER BY e.at, e.id`,
).all(id) as ComplaintEvent[];

/** The recall that names this complaint as its source. */
const recallsNaming = (db: Db, number: string) => db.prepare(
  "SELECT q.number, q.opened_at FROM rc_recalls a JOIN qa_records q ON q.id = a.record_id WHERE a.source = 'complaint' AND q.state <> 'cancelled' AND instr(upper(a.source_ref), upper(?)) > 0 ORDER BY q.id",
).all(number) as { number: string; opened_at: string }[];

/** Earlier complaints of the same defect on the same product, within twelve months before this one (QAS009, step 8). */
function repeatsOf(db: Db, id: number, c: Complaint, defect: Defect): string[] {
  const from = addMonths(cairoDay(c.received_at), -REPEAT_MONTHS);
  return (db.prepare(
    `SELECT q.number, x.received_at FROM cp_complaints x JOIN qa_records q ON q.id = x.record_id
     WHERE x.product = ? AND q.id <> ? AND q.state <> 'withdrawn' AND (x.received_at < ? OR (x.received_at = ? AND q.id < ?))
       AND (SELECT k.defect FROM cp_classes k WHERE k.record_id = q.id ORDER BY k.no DESC LIMIT 1) = ? ORDER BY x.received_at`,
  ).all(c.product, id, c.received_at, c.received_at, id, defect) as { number: string; received_at: string }[]).filter((r) => cairoDay(r.received_at) >= from).map((r) => r.number);
}

export type ComplaintLine = QaRecord & {
  complaint: Complaint; classes: ClassLine[]; class: ClassLine | null; decisions: Decision[]; decision: Decision | null; events: ComplaintEvent[]; team: Member[];
  /** The step that stands, the last one of its kind. */
  step: (kind: EventKind) => ComplaintEvent | undefined;
  /** RP-05: AEGIS asked Pharmacovigilance itself, so nobody of Quality has to. Null for a complaint from before that, and for one with no harm. */
  asked: Question | null;
  /** What Pharmacovigilance still has to answer about the reports that are kept with the one it came from, by their numbers. */
  askedMore: string[];
  /** RP-06: somebody of Pharmacovigilance can sign in, so the answer is theirs alone to write. */
  pvAnswers: boolean;
  /** Whether stock waits for the decision. */
  held: boolean;
  repeats: string[];
  /** Why it needs a CAPA. Null when it does not, or not yet. */
  capaFor: string | null;
  capas: string[]; recalls: string[]; duties: Duty[]; next: Next | null; overdue: never[]; actions: never[];
};

export function complaintLine(db: Db, r: QaRecord, now = nowIso()): ComplaintLine {
  const complaint = complaintOf(db, r.id);
  const classes = classesOf(db, r.id);
  const decisions = decisionsOf(db, r.id);
  const events = eventsOf(db, r.id);
  const standing = events.filter((e) => !e.struck_at);
  const step: ComplaintLine["step"] = (kind) => standing.findLast((e) => e.kind === kind);
  const last = classes.at(-1) ?? null;
  const decision = decisions.at(-1) ?? null;
  const repeats = last ? repeatsOf(db, r.id, complaint, last.defect) : [];
  const capas = capasNaming(db, "complaint", r.number);
  const recalls = recallsNaming(db, r.number);
  const asked = questionOnComplaint(db, r.id);
  const line: ComplaintLine = {
    ...r, complaint, classes, class: last, decisions, decision, events, step, team: teamOf(db, r.id), asked, askedMore: asked?.report_id ? questionsKeptWith(db, r.id).filter(waits).map((q) => q.ref) : [], pvAnswers: !!asked && pvSignsIn(pvPeople(db)), held: !!last?.hold || !!step("held"), repeats,
    capaFor: !decision ? null : repeats.length ? `the same defect again, after ${repeats.join(", ")}` : decision.justified ? "what went wrong" : null,
    capas: capas.map((c) => c.number), recalls: recalls.map((c) => c.number), duties: [], next: null, overdue: [], actions: [],
  };
  line.duties = dutiesOf(line, r.closed_at ?? now, capas[0]?.opened_at, recalls[0]?.opened_at);
  if (!isEnded(r)) {
    // The stage follows what is written. A CAPA or a recall opened elsewhere may be the last thing it waited for.
    line.state = stageOf(line);
    if (line.state === "close") line.duties.push({ key: "close", what: "Read it and close it", part: "approver", due: null, atMost: null, done: null, late: false, tab: "decision" });
    line.next = nextOf(line);
  }
  return line;
}

export function stageOf(line: ComplaintLine): State {
  if (!line.complaint.logged_at) return "received";
  if (!line.class) return "classify";
  if (!line.step("report")) return "investigate";
  if (!line.decision) return "decide";
  return closeMissing(line).length ? "reply" : "close";
}

/** The CAPA it needs, in the words the screens and the rules say. */
export const capaText = (line: Pick<ComplaintLine, "capaFor" | "number">) => `A CAPA for ${line.capaFor}, with ${line.number} as its reference`;

/** What the investigation still has to answer before it is finished. */
export const findingsMissing = (c: Pick<Complaint, "findings">) => FINDING_KEYS.filter((k) => !c.findings[k]).map((k) => FINDINGS[k]);
/** What is still to be done before it closes (CP-07). */
export const closeMissing = (line: Pick<ComplaintLine, "duties">) => line.duties.filter((d) => !d.done && d.key !== "close").map((d) => d.what);

/** Whether Pharmacovigilance has a part in it: it tells of harm, or they were asked about it. */
export const asksPv = (line: Pick<ComplaintLine, "complaint" | "asked">) => line.complaint.safety !== "none" || !!line.asked;
/**
 * RP-02: who reads whom to call and what happened to the person: its owner, whoever passed it on or received it, Quality, the
 * Inspector and Pharmacovigilance. The others on its team work on the product.
 */
export const readsPerson = (user: User, line: Pick<ComplaintLine, "owner_id" | "opened_by" | "complaint" | "team">): boolean =>
  [line.owner_id, line.opened_by, line.complaint.receiver_id].includes(user.id) || can(user, "readEveryIssue") || isPv(user) || line.team.some((m) => m.part === "pv" && m.active && m.user_id === user.id);

/** Their answer was written, and harm was told after it: the next answer takes its place. */
export const answersAgain = (line: Pick<ComplaintLine, "asked">, kind: StepKind) => kind === "pv_answer" && !!line.asked && waits(line.asked);

/** Whether this step can be written now. */
export function stepOpen(line: ComplaintLine, kind: StepKind): boolean {
  const s = STEPS[kind];
  const reached = { start: true, log: !!line.complaint.logged_at, class: !!line.class, report: !!line.step("report"), decision: !!line.decision }[s.from];
  if (!reached || isEnded(line) || (s.after && !line.step(s.after)) || (!s.many && line.step(kind) && !answersAgain(line, kind))) return false;
  if (kind === "sample_ended") return !!line.step("replied");
  if (kind === "sample_none") return !line.step("sample_received");
  if (kind === "findings" || kind === "delay") return !line.step("report");
  return kind !== "maker_told" || line.class?.kind !== "distribution";
}
export const mayWriteStep = (user: User, line: Pick<ComplaintLine, "owner_id" | "team" | "complaint">, kind: StepKind) =>
  mayRecord(user, line, STEPS[kind].part, ...(kind === "findings" ? (["store"] as const) : [])) || (!!STEPS[kind].receiver && mayWrite(user) && line.complaint.receiver_id === user.id);

// ── The clocks (CP-02 to CP-07) ──

/**
 * RP-05: once AEGIS asked, opening and answering are the work of Pharmacovigilance, before whom the question stands. While
 * nobody of theirs can sign in, Quality calls them, and has their answer to write.
 */
export const withPv = (line: Pick<ComplaintLine, "asked" | "pvAnswers">, d: Pick<Duty, "key">) => !!line.asked && (d.key === "pv_told" || d.key.startsWith("pv_more") || (d.key === "pv_answer" && line.pvAnswers));

/** Who a duty waits for: the people of that part, or the owner while nobody is named. Before it is logged, Quality. */
export function dutyWith(line: Pick<ComplaintLine, "team" | "owner" | "owner_id" | "owner_active" | "complaint" | "asked" | "pvAnswers">, d: Pick<Duty, "part" | "key">): { who: string; ids: number[] } {
  if (d.part === "approver") return { who: APPROVER, ids: [] };
  if (withPv(line, d)) return { who: "Pharmacovigilance", ids: [] };
  if (!line.complaint.logged_at) return { who: QUALITY, ids: [] };
  const people = d.part === "quality" ? [] : line.team.filter((m) => m.part === d.part && m.active);
  if (people.length) return { who: people.map((m) => m.name).join(", "), ids: people.map((m) => m.user_id) };
  return line.owner_active ? { who: line.owner, ids: [line.owner_id] } : { who: QUALITY, ids: [] };
}

/** Whether a duty is this person's: by name, or by the role it waits for. */
export function isMine(user: User, line: Parameters<typeof dutyWith>[0], d: Pick<Duty, "part" | "key">): boolean {
  if (!mayWrite(user) || withPv(line, d)) return false;
  if (d.part === "approver") return has(user, "quality_approver") && line.owner_id !== user.id;
  const { ids } = dutyWith(line, d);
  return ids.length ? ids.includes(user.id) : isQuality(user);
}

function nextOf(line: ComplaintLine): Next | null {
  // What has a limit comes first, the nearest of them before the others.
  const d = line.duties.filter((x) => !x.done).sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"))[0];
  if (!d) return null;
  const { who, ids } = dutyWith(line, d);
  return { what: d.what, who, whoId: ids[0] ?? null, due: d.due ? cairoDay(d.due) : null, late: d.late, tab: d.tab };
}

/** When it became critical: at its receipt when it was so from the first, or when it was raised to it. */
export function criticalFrom(line: Pick<ComplaintLine, "classes" | "complaint">): { clock: string; said: string } | null {
  if (line.classes.at(-1)?.class !== "critical") return null;
  const n = line.classes.findLastIndex((c) => c.class !== "critical") + 1;
  return { clock: n === 0 ? line.complaint.received_at : line.classes[n].at, said: line.classes[n].at };
}

const dayEnd = (at: string) => endOfCairoDay(cairoDay(at));
const workingDays = (at: string, days: number) => endOfCairoDay(addWorkingDays(cairoDay(at), days));
const calendarDays = (at: string, days: number) => endOfCairoDay(addDays(cairoDay(at), days));
/** The day the investigation is due. A new date given later never moves it. */
export const reportDue = (c: Pick<Complaint, "received_at">) => calendarDays(c.received_at, DAYS.report);

function dutiesOf(line: ComplaintLine, now: string, capaAt?: string, recallAt?: string): Duty[] {
  const { complaint: c, class: k, classes, decision: d, step } = line;
  const out: Duty[] = [];
  const add = (key: string, what: string, part: Duty["part"], due: string | null, done: string | null | undefined, tab: string) => out.push({ key, what, part, due, atMost: null, done: done ?? null, late: due !== null && (done ?? now) > due, tab });
  const once = (key: StepKind, what: string, due: string | null, part: Part = STEPS[key].part) => add(key, what, part, due, step(key)?.at, "steps");

  add("passed", "Pass it to Quality", "quality", dayEnd(c.received_at), c.passed_at, "facts");
  // Harm that its report told of later needs them as well, and harm told after their answer needs another one.
  if (asksPv(line)) {
    once("pv_told", line.asked ? "Pharmacovigilance opens it: AEGIS asked them" : "Tell Pharmacovigilance", dayEnd(c.safety === "none" ? line.asked!.asked_at : c.received_at));
    if (step("pv_told")) add("pv_answer", "Have the answer of Pharmacovigilance: a safety case or not", "pv", null, line.asked && !line.closed_at && waits(line.asked) ? null : step("pv_answer")?.at, "steps");
    // Each report that is kept with it told of its own person, and its question is answered by itself.
    if (!line.closed_at) for (const ref of line.askedMore) add(`pv_more:${ref}`, `Have the answer of Pharmacovigilance about ${ref}, which is kept with it`, "pv", null, null, "steps");
  }
  add("log", "Log it, and name its owner", "quality", workingDays(c.received_at, DAYS.log), c.logged_at, "facts");
  if (!c.logged_at) return out;
  add("classify", "Classify it by its risk", "approver", c.urgent ? dayEnd(c.received_at) : workingDays(c.received_at, DAYS.classify), classes[0]?.at, "class");
  once("ack", "Acknowledge it to the complainant", workingDays(c.received_at, DAYS.ack));
  once("history", "Read the history of the batch", null);
  const sample = step("sample_received");
  if (c.sample !== "none" || sample) add("sample", "Have the sample, and write where it is kept", "store", null, (sample ?? step("sample_none"))?.at, "steps");
  if (!k) return out;

  const critical = criticalFrom(line);
  const said = classes[0].at;
  if (critical) once("ceo_told", "Tell the Chief Executive Officer", dayEnd(critical.said));
  if (k.hold) once("held", "Hold the stock, and ask the distributors to stop", dayEnd((classes.slice(classes.findLastIndex((x) => !x.hold) + 1)[0]).at));
  if (k.authority || step("authority")) once("authority", "Send the defect report to the Authority", critical ? endOfCairoDay(addAuthorityDays(cairoDay(critical.clock), DAYS.authorityCritical)) : calendarDays(c.received_at, DAYS.authorityOther));
  if (k.kind !== "distribution") once("maker_told", "Tell the manufacturer, and ask for its investigation", critical ? dayEnd(critical.said) : workingDays(said, DAYS.maker));
  const investigator: Part = k.kind === "distribution" ? "store" : "maker";
  if (critical) once("findings", "Have the first findings", workingDays(critical.clock, DAYS.findings), investigator);
  const report = step("report");
  const late = step("delay");
  const until = !report && late?.until_on && late.until_on >= cairoDay(now) ? late.until_on : null;
  add("report", until ? `Finish the investigation. New date: ${showDate(until)}` : "Finish the investigation", investigator, reportDue(c), report?.at, "investigation");
  if (!report) {
    if (now > reportDue(c) && !until && !line.closed_at) add("delay", "Write why the investigation is late, with a new date", "quality", reportDue(c), null, "steps");
    return out;
  }
  if (step("authority")) once("authority_final", "Send the follow-up report to the Authority", null);
  add("decide", "Decide it: justified or not, the stock and a recall", "approver", workingDays(report.at, DAYS.decide), d?.at, "decision");
  if (!d) return out;

  if (d.recall === "recall") add("recall", `Open the recall, with ${line.number} as its reference`, "quality", addHours(d.at, RECALL_HOURS), recallAt, "decision");
  if (line.capaFor) add("capa", `Open a CAPA for ${line.capaFor}, with ${line.number} as its reference`, "quality", null, capaAt ?? step("covered")?.at, "decision");
  once("replied", "Answer the complainant", workingDays(d.at, DAYS.reply));
  once("shared", "Share the result with those who took part", null);
  if (sample && step("replied")) once("sample_ended", "Return the sample to the manufacturer, or destroy it", null);
  return out;
}

export const keptUntil = (line: Pick<ComplaintLine, "closed_on" | "complaint">) => keptFor(line.closed_on, [line.complaint.expiry]);

/** Whether the owner, Quality or this person's part works on the investigation. */
export const mayInvestigate = (user: User, line: Pick<ComplaintLine, "owner_id" | "team">) => runs(user, line) || mayRecord(user, line, "maker", "store", "pv");

// ── The Complaint Log (CP-09) ──

export type ComplaintFilter = RecordFilter & { class?: ComplaintClass };

export function listComplaints(db: Db, user: User, f: ComplaintFilter = {}, now = nowIso()): ComplaintLine[] {
  const rows = listRecords(db, user, "complaint", f).map((r) => complaintLine(db, r, now));
  return rows.filter((r) => (!f.class || r.class?.class === f.class) && (f.view !== "late" || r.duties.some((d) => !d.done && d.late)) && (f.view !== "mine" || r.owner_id === user.id || r.duties.some((d) => !d.done && isMine(user, r, d))));
}

/** The products complaints, recalls and the Issue Manager already name, so that the same one is written the same way. */
export const productsKnown = (db: Db) => (db.prepare(
  "SELECT MIN(p) AS name FROM (SELECT product AS p FROM cp_complaints UNION ALL SELECT product FROM rc_recalls UNION ALL SELECT title FROM im_lists WHERE kind = 'product' AND retired = 0) GROUP BY p COLLATE NOCASE ORDER BY p COLLATE NOCASE",
).all() as { name: string }[]).map((r) => r.name);

// ── The review of the log, every month (CP-08) ──

/** The last review of the log, and the day the next one is due. */
export function lastReview(db: Db): { on: string; by: string; due: string } | null {
  const row = db.prepare("SELECT at, actor_name FROM audit_events WHERE entity = 'complaint-log' AND action = 'Complaint Log reviewed' ORDER BY seq DESC LIMIT 1").get() as { at: string; actor_name: string } | undefined;
  return row ? { on: cairoDay(row.at), by: row.actor_name, due: readAgainBy(db, cairoDay(row.at)) } : null;
}

/** When the log is to be read next: with the page of the month its last review is in, or its first complaint (MN-03). */
export function reviewDue(db: Db): string | null {
  const last = lastReview(db);
  if (last) return last.due;
  const { first } = db.prepare("SELECT MIN(opened_on) AS first FROM qa_records WHERE kind = 'complaint'").get() as { first: string | null };
  return first ? readAgainBy(db, first) : null;
}

/** What the review of the log reads: what is open, what is late, and what came back (QAS009, step 8). */
export function reviewOf(rows: ComplaintLine[]): { open: number; late: string[]; overThirty: string[]; repeated: string[] } {
  const open = rows.filter((r) => !isEnded(r));
  return {
    open: open.length, late: open.filter((r) => r.duties.some((d) => !d.done && d.late)).map((r) => r.number), overThirty: open.filter((r) => r.duties.some((d) => d.key === "report" && !d.done && d.late)).map((r) => r.number),
    repeated: open.filter((r) => r.repeats.length).map((r) => `${r.number} (after ${r.repeats.join(", ")})`),
  };
}

// ── Its form on paper (CP-09) ──
export const PAPER = { name: "Complaint Record", code: "QAS009-F01" } as const;
export const LOG_PAPER = { name: "Complaint Log", code: "QAS009-F02" } as const;
