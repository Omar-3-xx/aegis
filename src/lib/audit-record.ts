import { mayWrite } from "./issue-manager.ts";
import { readAgainBy } from "./month-days.ts";
import { APPROVER, getRecord, isEnded, isQuality, listRecords, QUALITY, runs, setState, STATES, type Next, type QaRecord, type RecordFilter, type State } from "./quality-record.ts";
import type { Duty } from "./quality-steps.ts";
import type { Db } from "./store/db.ts";
import { addDays, addMonths, addWorkingDays, cairoDay, endOfCairoDay, MONTHS, nowIso, showDate, workingDaysBefore } from "./time.ts";
import { can, getUser, has, type User } from "./users.ts";

/**
 * Internal audit (AU-01 to AU-12), as QAS011 describes it. Quality rates every process and third party by risk and plans
 * the year; an auditor who has no part in the work leads each audit; the auditee is told ten working days before; each
 * finding is graded, answered with its cause and a CAPA, and closed on evidence. An inspection of Sato by the Authority is
 * kept in the same log, because its findings are followed the same way.
 *
 * This file says what an audit is, how it stands and what its clocks say. What changes one is in audit-work.ts, and the
 * auditors, the areas and the plan of the year are in audit-plan.ts.
 */
export const TYPES = { planned: "Planned audit", for_cause: "For-cause audit", follow_up: "Follow-up audit", inspection: "Inspection by the Authority" } as const;
export type AuditType = keyof typeof TYPES;
/** The grades of QAS011, part 6, and what each one means. */
export const GRADES = { critical: "Critical", major: "Major", minor: "Minor", recommendation: "Recommendation" } as const;
export type Grade = keyof typeof GRADES;
export const GRADE_MEANS: Record<Grade, string> = {
  critical: "A fundamental weakness that harms the whole system or the safety of patients, a serious breach of the law, a pattern of major findings, or any falsified data.",
  major: "A significant weakness that could harm a whole process, patients or public health, a breach of the law that is not serious, or a pattern of minor findings.",
  minor: "A weakness in part of a process, not expected to harm the system or patients, or too little information to grade it higher.",
  recommendation: "No requirement is broken, but the process could be better. It is answered, and needs no CAPA.",
};
/** The times of QAS011. The notice is counted back from the first day of the audit. */
export const DAYS = { notice: 10, report: 10, answer: 30 } as const;
const WEIGHT: Record<Grade, number> = { critical: 3, major: 2, minor: 1, recommendation: 0 };

// ── The steps (AU-05 to AU-09) ──

type Step = {
  label: string;
  /** The same step, in the words of an inspection. */
  inspection?: string;
  /** Only an audit of ours has it, or only an inspection. */
  only?: "audit" | "inspection";
  ref?: string; detail?: string;
  /** Its detail is needed. */
  asks?: boolean;
  many?: boolean;
  /** It belongs to one finding. */
  finding?: boolean;
  after?: StepKind | "approved";
};
const ALL = {
  qppv_told: { label: "The QPPV was told of the audit", inspection: "The QPPV was told of the inspection" },
  notice: { label: "Notice sent to the auditee", only: "audit", detail: "The records asked for, and how the notice was sent", asks: true },
  opening: { label: "Opening meeting held", inspection: "The inspection began", detail: "Who was there" },
  asked: { label: "Question asked, or document handed over", only: "inspection", detail: "The question and its answer, or the document and to whom it was given", asks: true, many: true, after: "opening" },
  day_end: { label: "End of the day: what is still owed", only: "inspection", detail: "What the team still owes the inspectors", asks: true, many: true, after: "opening" },
  closing: { label: "Closing meeting held", inspection: "The inspection ended", detail: "Who was there, and what was said", after: "opening" },
  critical_told: { label: "The QA Manager and the Chief Executive Officer were told", detail: "What is done at once, such as holding stock (QAS006) or considering a recall (QAS010)", asks: true, finding: true, after: "opening" },
  sent: { label: "Report sent to the auditee's head, the management responsible and the Chief Executive Officer", inspection: "The Authority's report given to the head of the area and the Chief Executive Officer", detail: "How it was sent", after: "approved" },
  qppv_report: { label: "Report sent to the QPPV", after: "approved" },
  maker_report: { label: "Report sent to the third party and to Toll Manufacturing", after: "approved" },
  qppv_plan: { label: "The CAPA plans were copied to the QPPV", after: "sent" },
  authority_answer: { label: "The answer was sent to the Authority", only: "inspection", ref: "The reference of the answer", after: "sent" },
  feedback: { label: "What the auditee said of the audit itself", only: "audit", detail: "What went well, and what did not", asks: true, many: true, after: "sent" },
} satisfies Record<string, Omit<Step, "after"> & { after?: string }>;
export type StepKind = keyof typeof ALL;
export const STEPS: Record<StepKind, Step> = ALL as Record<StepKind, Step>;
export type EventKind = StepKind | "report" | "approved";
export function stepLabel(kind: EventKind, type: AuditType): string {
  if (kind === "report") return type === "inspection" ? "The Authority's report received" : "Report finished";
  if (kind === "approved") return type === "inspection" ? "The findings confirmed as the Authority wrote them" : "Report approved";
  return (type === "inspection" && STEPS[kind].inspection) || STEPS[kind].label;
}

// ── What is written in one ──

export type Audit = {
  type: AuditType; area_id: number; area: string; area_kind: "process" | "third"; area_department: string | null; pv: 0 | 1; plan_id: number | null; plan_year: number | null; plan_approved: string | null; month: number | null;
  follows_id: number | null; follows: string | null; cause: string; objectives: string; criteria: string; auditee_id: number | null; auditee: string | null; auditee_active: number | null; contact: string; starts_on: string | null; ends_on: string | null;
  risks: string; sampling: string; agenda: string; checklist: string; sampled: string; outcome: string;
};
export type TeamLine = { id: number; auditor_id: number; user_id: number | null; name: string; firm: string; active: number; lead: 0 | 1; confirmed_at: string | null; confirmed: string };
export type FindingCapa = {
  number: string; state: State; priority: "critical" | "major" | "minor"; opened_at: string; owner: string; owner_id: number;
  /** Quality said that it covers the finding. It was opened for something else. */
  covers: boolean;
};
export type Finding = {
  id: number; no: number; grade: Grade; text: string; evidence: string; requirement: string; disagreed: string; found_at: string; by: string; struck_at: string | null; struck_by: string | null; struck_reason: string | null;
  cause: string; impact: string; answered_at: string | null; answered_id: number | null; answered_by: string | null; covered_by: string | null; covered_why: string; closed_at: string | null; closed_by: string | null; closed_note: string;
  capas: FindingCapa[];
  /** What the head of the area offers to do about it, as it stands now; and what the auditor said of it (AU-15). */
  offers: Offer[]; accepted: Reply | null; sentBack: Reply | null;
};
export type Offer = { id: number; finding_id: number; round: number; text: string; proof: string; owner_id: number; owner: string; due_on: string };
export type Reply = { finding_id: number; accepted: 0 | 1; reason: string; capa: string | null; at: string; by: string };
/** To whom AEGIS gave the papers of an audit, in what part, and when that person opened them (AU-14). */
export const GIVEN = { notice: "The notice", report: "The report", plans: "The CAPA plans" } as const;
export const PART_OF = { head: "Head of what was audited", management: "The management responsible", ceo: "Chief Executive Officer", qppv: "QPPV" } as const;
export type Given = { id: number; what: keyof typeof GIVEN; user_id: number | null; name: string; part: keyof typeof PART_OF; at: string; opened_at: string | null; /** How it was given by hand. */ note: string };
export type AuditEvent = { id: number; kind: EventKind; finding_id: number | null; at: string; ref: string; detail: string; until_on: string | null; by: string; struck_at: string | null; struck_by: string | null; struck_reason: string | null };

export function auditOf(db: Db, id: number): Audit {
  return db.prepare(
    `SELECT a.*, x.name AS area, x.kind AS area_kind, x.department AS area_department, x.pv, p.year AS plan_year, p.approved_at AS plan_approved, f.number AS follows, u.name AS auditee, u.status = 'active' AS auditee_active
     FROM au_audits a JOIN au_areas x ON x.id = a.area_id LEFT JOIN au_plans p ON p.id = a.plan_id LEFT JOIN qa_records f ON f.id = a.follows_id LEFT JOIN users u ON u.id = a.auditee_id WHERE a.record_id = ?`,
  ).get(id) as Audit;
}
export const auditTeam = (db: Db, id: number) => db.prepare(
  `SELECT t.id, t.auditor_id, p.user_id, p.name, p.firm, COALESCE(u.status = 'active', 1) AS active, t.lead, t.confirmed_at, t.confirmed
   FROM au_team t JOIN au_auditors p ON p.id = t.auditor_id LEFT JOIN users u ON u.id = p.user_id WHERE t.record_id = ? AND t.removed_at IS NULL ORDER BY t.lead DESC, t.id`,
).all(id) as TeamLine[];
const eventsOf = (db: Db, id: number) => db.prepare(
  `SELECT e.id, e.kind, e.finding_id, e.at, e.ref, e.detail, e.until_on, u.name AS by, e.struck_at, s.name AS struck_by, e.struck_reason
   FROM au_events e JOIN users u ON u.id = e.by_id LEFT JOIN users s ON s.id = e.struck_by WHERE e.record_id = ? ORDER BY e.at, e.id`,
).all(id) as AuditEvent[];

export const shortName = (f: Pick<Finding, "no">) => `F${String(f.no).padStart(2, "0")}`;
/** AUD-2027-01/F01, as QAS011 writes it. */
export const findingName = (number: string, f: Pick<Finding, "no">) => `${number}/${shortName(f)}`;

/** The CAPAs that answer a finding: those that name it as their source, and the one Quality said covers it. A cancelled one puts nothing right. */
const capasOf = (db: Db, number: string, f: Pick<Finding, "no" | "covered_by">): FindingCapa[] => (db.prepare(
  `SELECT q.number, q.state, a.priority, q.opened_at, o.name AS owner, q.owner_id FROM ca_capas a JOIN qa_records q ON q.id = a.record_id JOIN users o ON o.id = q.owner_id
   WHERE q.state <> 'cancelled' AND (q.number IS ? OR (a.source IN ('internal_audit', 'supplier_audit', 'inspection', 'pv') AND instr(upper(a.source_ref), upper(?)) > 0)) ORDER BY q.id`,
).all(f.covered_by, findingName(number, f)) as Omit<FindingCapa, "covers">[]).map((c) => ({ ...c, covers: c.number === f.covered_by }));

export function findingsOf(db: Db, id: number, number: string): Finding[] {
  const rows = db.prepare(
    `SELECT f.id, f.no, f.grade, f.text, f.evidence, f.requirement, f.disagreed, f.found_at, b.name AS by, f.struck_at, s.name AS struck_by, f.struck_reason, f.cause, f.impact, f.answered_at, f.answered_by AS answered_id, w.name AS answered_by,
       f.covered_by, f.covered_why, f.closed_at, c.name AS closed_by, f.closed_note
     FROM au_findings f JOIN users b ON b.id = f.by_id LEFT JOIN users s ON s.id = f.struck_by LEFT JOIN users w ON w.id = f.answered_by LEFT JOIN users c ON c.id = f.closed_by WHERE f.record_id = ? ORDER BY f.no`,
  ).all(id) as Omit<Finding, "capas" | "offers" | "accepted" | "sentBack">[];
  if (!rows.length) return [];
  const offers = db.prepare("SELECT o.id, o.finding_id, o.round, o.text, o.proof, o.owner_id, u.name AS owner, o.due_on FROM au_offers o JOIN au_findings f ON f.id = o.finding_id JOIN users u ON u.id = o.owner_id WHERE f.record_id = ? ORDER BY o.id").all(id) as Offer[];
  const replies = db.prepare("SELECT r.finding_id, r.accepted, r.reason, q.number AS capa, r.at, u.name AS by FROM au_replies r JOIN au_findings f ON f.id = r.finding_id JOIN users u ON u.id = r.by_id LEFT JOIN qa_records q ON q.id = r.capa_id WHERE f.record_id = ? ORDER BY r.id").all(id) as Reply[];
  return rows.map((f) => {
    const offered = offers.filter((o) => o.finding_id === f.id);
    const said = replies.findLast((r) => r.finding_id === f.id) ?? null;
    return {
      ...f, capas: f.struck_at || f.grade === "recommendation" ? [] : capasOf(db, number, f),
      offers: offered.filter((o) => o.round === offered.at(-1)?.round), accepted: said?.accepted ? said : null, sentBack: said && !said.accepted && !f.answered_at ? said : null,
    };
  });
}

const givenOf = (db: Db, id: number) => db.prepare("SELECT g.id, g.what, g.user_id, COALESCE(u.name, 'The Chief Executive Officer') AS name, g.part, g.at, g.opened_at, g.note FROM au_given g LEFT JOIN users u ON u.id = g.user_id WHERE g.record_id = ? ORDER BY g.id").all(id) as Given[];
/** The answer says what is done, and its auditor has said nothing of it yet. */
export const toAccept = (f: Pick<Finding, "answered_at" | "closed_at" | "offers" | "accepted" | "grade" | "capas">) => !!f.answered_at && !f.closed_at && f.grade !== "recommendation" && f.offers.length > 0 && !f.accepted && !capaReady(f);

/** The priorities of a CAPA and the grades of a finding are the same three words, so the CAPA is never the lighter of the two. */
export const tooLight = (f: Pick<Finding, "grade">, c: Pick<FindingCapa, "priority">) => WEIGHT[c.priority] < WEIGHT[f.grade];
export const capaReady = (f: Pick<Finding, "grade" | "capas">) => f.capas.some((c) => !tooLight(f, c));
const capaDone = (f: Finding) => f.grade === "recommendation" || (f.capas.length > 0 && f.capas.every((c) => c.state === "closed"));

export type FollowUp = { number: string; state: State; opened_at: string; approved_at: string | null };
const followUpsOf = (db: Db, id: number) => db.prepare(
  `SELECT q.number, q.state, q.opened_at, (SELECT e.at FROM au_events e WHERE e.record_id = q.id AND e.kind = 'approved' AND e.struck_at IS NULL) AS approved_at
   FROM au_audits a JOIN qa_records q ON q.id = a.record_id WHERE a.follows_id = ? AND q.state <> 'withdrawn' ORDER BY q.id`,
).all(id) as FollowUp[];

/** One thing an audit still owes, and the people who owe it. */
export type AuditDuty = Duty & {
  who: string; ids: number[];
  /** Waited for by a role, while nobody is named. */
  role: "approver" | "quality" | null;
  /** It is work on another record, and stands in the list of that one. */
  elsewhere?: boolean;
};

export type AuditLine = QaRecord & {
  audit: Audit; team: TeamLine[]; lead: TeamLine | null;
  /** Every finding, those struck out among them, and the ones that stand. */
  findings: Finding[]; standing: Finding[]; events: AuditEvent[];
  /** The step that stands, the last one of its kind. */
  step: (kind: EventKind, findingId?: number) => AuditEvent | undefined;
  followUps: FollowUp[]; given: Given[]; duties: AuditDuty[]; next: Next | null; overdue: never[]; actions: never[];
};

export function auditLine(db: Db, r: QaRecord, now = nowIso()): AuditLine {
  const events = eventsOf(db, r.id);
  const live = events.filter((e) => !e.struck_at);
  const findings = findingsOf(db, r.id, r.number);
  const team = auditTeam(db, r.id);
  const line: AuditLine = {
    ...r, audit: auditOf(db, r.id), team, lead: team.find((t) => t.lead) ?? null, findings, standing: findings.filter((f) => !f.struck_at), events,
    step: (kind, findingId) => live.findLast((e) => e.kind === kind && (!findingId || e.finding_id === findingId)), followUps: followUpsOf(db, r.id), given: givenOf(db, r.id), duties: [], next: null, overdue: [], actions: [],
  };
  line.duties = dutiesOf(line, r.closed_at ?? now);
  // What was not done when it was withdrawn is asked of nobody.
  if (r.state === "withdrawn") line.duties = line.duties.filter((d) => d.done);
  if (!isEnded(r)) {
    // The stage follows what is written. The approval of the plan or a CAPA closed elsewhere may be the last thing it waited for.
    line.state = stageOf(line);
    if (line.state === "close") line.duties.push(duty(line, { key: "close", what: "Read it and close it", to: "approver", due: null, tab: "end" }, now));
    line.next = nextOf(line);
  }
  return line;
}

export const isInspection = (line: Pick<AuditLine, "audit">) => line.audit.type === "inspection";

/** What is left once every finding is answered and has its CAPA. */
const AFTER_ANSWER = /^(follow$|wait:|check:)/;
export function stageOf(line: AuditLine): State {
  const { step, audit } = line;
  if (audit.plan_id && !audit.plan_approved) return "planned";
  if (!step("opening")) return "prepare";
  if (!step("closing")) return "audit";
  if (!step("report")) return "report";
  if (!step("approved")) return "approval";
  const left = line.duties.filter((d) => !d.done && d.key !== "close");
  if (!left.length) return "close";
  return left.every((d) => AFTER_ANSWER.test(d.key)) ? "doing" : "answer";
}

/** What is still to be done before it closes (AU-09). */
export const closeMissing = (line: Pick<AuditLine, "duties">) => line.duties.filter((d) => !d.done && d.key !== "close").map((d) => d.what);

/** What the notice needs: who leads, who is audited and when. */
export function noticeMissing(line: Pick<AuditLine, "audit" | "lead">): string[] {
  const { audit: a, lead } = line;
  const inspection = a.type === "inspection";
  return [lead || inspection ? "" : "the lead auditor", a.auditee_id ? "" : inspection ? "the head of the area inspected" : "the auditee's head", a.starts_on ? "" : "its dates"].filter(Boolean);
}
/** What an opening meeting needs (AU-05). An inspection begins whether we are ready or not. */
export function openingMissing(line: Pick<AuditLine, "audit" | "lead" | "team" | "step">): string[] {
  const { audit: a, team, step } = line;
  if (a.type === "inspection") return a.auditee_id ? [] : ["the head of the area inspected"];
  const part = (text: string, what: string) => (text.trim() ? "" : what);
  return [
    ...noticeMissing(line), ...team.filter((t) => !t.confirmed_at).map((t) => `${t.name}'s word that they are independent`),
    part(a.risks, "the risks of the area"), part(a.sampling, "what is sampled, and how"), part(a.agenda, "the agenda"), part(a.checklist, "the checklist"), step("notice") ? "" : "the notice",
  ].filter(Boolean);
}
/** AU-14: the lead auditor says that they are independent as they send the notice, so until then it is no step of its own. */
export const wordWithNotice = ({ lead, step }: Pick<AuditLine, "lead" | "step">) => (lead?.user_id && !lead.confirmed_at && !step("notice") ? `${lead.name}'s word that they are independent` : null);
/** What the report needs (AU-07). */
export function reportMissing(line: Pick<AuditLine, "audit" | "team" | "standing" | "step">): string[] {
  const { audit: a, team, standing, step } = line;
  const told = standing.filter((f) => f.grade === "critical" && !step("critical_told", f.id)).map((f) => `the day the QA Manager and the Chief Executive Officer were told of ${shortName(f)}`);
  return [a.sampled.trim() ? "" : a.type === "inspection" ? "what the inspectors looked at" : "what was sampled", a.outcome.trim() ? "" : "the conclusion", ...team.filter((t) => !t.confirmed_at).map((t) => `${t.name}'s word that they are independent`), ...told].filter(Boolean);
}

/** Why a finding cannot be closed yet, or null (AU-09). */
export function findingStops(line: Pick<AuditLine, "followUps">, f: Finding): string | null {
  if (!f.answered_at) return "It is not answered yet.";
  if (f.grade !== "recommendation" && !capaReady(f)) return "It has no CAPA of its weight yet.";
  if (!capaDone(f)) return `${listed(f.capas.filter((c) => c.state !== "closed").map((c) => c.number))} is still open.`;
  if (f.grade === "critical" && !line.followUps.some((u) => u.approved_at)) return "A critical finding is checked by a follow-up audit, and none has an approved report yet.";
  return null;
}
export const FINDING_STATES = { found: "Found", answer: "To be answered", capa: "Needs its CAPA", doing: "Actions under way", follow: "Waits for a follow-up audit", check: "To be checked", closed: "Closed", struck: "Struck out" } as const;
export function findingState(line: Pick<AuditLine, "step" | "followUps">, f: Finding): keyof typeof FINDING_STATES {
  if (f.struck_at) return "struck";
  if (f.closed_at) return "closed";
  if (!line.step("approved")) return "found";
  if (!f.answered_at) return "answer";
  if (f.grade !== "recommendation" && !capaReady(f)) return "capa";
  if (!capaDone(f)) return "doing";
  return findingStops(line, f) ? "follow" : "check";
}

// ── Nobody audits their own work (AU-04) ──

/** The department of a person is written by hand or comes from the staff list, so its name and its code both count. */
function sameDepartment(db: Db, said: string | null, code: string | null): boolean {
  if (!said?.trim() || !code) return false;
  const name = (db.prepare("SELECT name FROM departments WHERE code = ?").get(code) as { name: string } | undefined)?.name ?? code;
  const clean = (v: string) => v.toLowerCase().replace(/&/g, " and ").replace(/\b(department|dept|team)\b/g, "").replace(/[^\p{L}\d]+/gu, " ").trim();
  return clean(said) === clean(code) || clean(said) === clean(name);
}

/** Why this person may not audit it, or null. An outside auditor has no account: their written word is asked for instead. */
export function notIndependent(db: Db, userId: number | null, a: { area_department: string | null; auditee_id: number | null }): string | null {
  const user = userId ? getUser(db, userId) : null;
  if (!user) return null;
  if (a.auditee_id === user.id) return `${user.name} heads the work that is audited.`;
  if (a.area_department === "QA" && has(user, "document_controller", "quality_approver")) return `${user.name} works for Quality, so somebody else audits Quality's own work.`;
  if (sameDepartment(db, user.department, a.area_department)) return `${user.name} works in that department.`;
  const head = a.auditee_id ? getUser(db, a.auditee_id) : null;
  const seen = new Set<string>();
  for (let boss = user.manager_hr_id; head && boss && !seen.has(boss); ) {
    if (boss === head.hr_id) return `${user.name} works for ${head.name}, who heads the work that is audited.`;
    seen.add(boss);
    boss = (db.prepare("SELECT manager_hr_id AS m FROM users WHERE hr_id = ?").get(boss) as { m: string | null } | undefined)?.m ?? null;
  }
  return null;
}

// ── Who does what ──

const inTeam = (user: User, line: Pick<AuditLine, "team">) => line.team.some((t) => t.user_id === user.id);
/** The owner, Quality and the auditors of the team write an audit. */
export const mayAudit = (user: User, line: Pick<AuditLine, "owner_id" | "team">) => runs(user, line) || (mayWrite(user) && inTeam(user, line));
/**
 * Who writes what was found, the report and the check of the evidence (AU-04): the auditors of the team, or the owner
 * and Quality, who write what the auditors found, as long as they have no part in the work audited. On an audit of
 * Quality's own work, Quality's people never touch its findings. What an inspector of the Authority found is written by
 * the owner and Quality, as before.
 */
export function mayFind(db: Db, user: User, line: Pick<AuditLine, "owner_id" | "team" | "audit">): boolean {
  if (!mayWrite(user)) return false;
  if (isInspection(line)) return runs(user, line);
  return inTeam(user, line) || (runs(user, line) && !notIndependent(db, user.id, line.audit));
}
/** A Quality Approver who neither owns it nor audited. */
export const mayApprove = (user: User, line: Pick<AuditLine, "owner_id" | "team">) => has(user, "quality_approver") && line.owner_id !== user.id && !inTeam(user, line);
/** The head of what was audited answers. While paper is the record, Quality may write the answer that came on paper. */
export const mayAnswer = (user: User, line: Pick<AuditLine, "audit">) => mayWrite(user) && (line.audit.auditee_id === user.id || isQuality(user));
type Read = Pick<AuditLine, "owner_id" | "team" | "step" | "audit" | "given">;
const readsAll = (user: User, line: Pick<AuditLine, "owner_id" | "team">) => can(user, "readEveryIssue") || line.owner_id === user.id || inTeam(user, line);
/** AU-14: whoever is here only because AEGIS gave them the report reads it once it was given, and never before its approval. */
const onlyGiven = (user: User, line: Read) => line.audit.auditee_id !== user.id && line.given.some((g) => g.user_id === user.id);
const reportGiven = (user: User, line: Read) => line.given.some((g) => g.user_id === user.id && g.what !== "notice");
/** The auditee reads what is sampled and asked once the audit has opened, and what was found once it was said at the closing meeting. */
export const readsPrepared = (user: User, line: Read) => readsAll(user, line) || (onlyGiven(user, line) ? reportGiven(user, line) : !!line.step("opening"));
export const readsFindings = (user: User, line: Read) => readsAll(user, line) || (onlyGiven(user, line) ? reportGiven(user, line) : !!line.step("closing"));
/** The programme: the auditors, the areas and the plan of the year. */
export const readsProgramme = (user: User) => can(user, "readEveryIssue");

/** Whether this step can be written now. */
export function stepOpen(line: AuditLine, kind: StepKind, findingId?: number): boolean {
  const s = STEPS[kind];
  const { audit: a, step } = line;
  if (isEnded(line) || line.state === "planned") return false;
  if (s.only && (s.only === "inspection") !== isInspection(line)) return false;
  if (s.after && !step(s.after)) return false;
  if (!s.many && !s.finding && step(kind)) return false;
  const toCorrect = line.standing.some((f) => f.grade !== "recommendation");
  switch (kind) {
    case "qppv_told": case "qppv_report": return !!a.pv;
    case "qppv_plan": return !!a.pv && toCorrect;
    case "maker_report": return a.area_kind === "third";
    case "notice": return !step("opening") && !noticeMissing(line).length;
    case "opening": return !openingMissing(line).length;
    case "critical_told": return line.standing.some((f) => f.grade === "critical" && (!findingId || f.id === findingId) && !step("critical_told", f.id));
    case "asked": case "day_end": return !step("closing");
    case "authority_answer": return line.standing.length > 0 && line.standing.every((f) => f.answered_at);
    default: return true;
  }
}

/** AEGIS gave the report to those it knows, and the Chief Executive Officer has no account in it. */
export const ceoLeft = (line: Pick<AuditLine, "given">) => {
  const report = line.given.filter((g) => g.what === "report");
  return report.length > 0 && !report.some((g) => g.part === "ceo");
};

// ── The clocks (AU-03 to AU-09) ──

const dayEnd = (at: string) => endOfCairoDay(cairoDay(at));
const workingDays = (at: string, days: number) => endOfCairoDay(addWorkingDays(cairoDay(at), days));
const monthEnd = (year: number, month: number) => addDays(addMonths(`${year}-${String(month).padStart(2, "0")}-01`, 1), -1);
export const monthName = (month: number | null) => (month ? MONTHS[month - 1] : "");

/** The last day to tell the auditee: ten working days before the first day, or before its month ends while no day is set. A for-cause audit may come without one. */
export function noticeDue({ audit: a, opened_on }: Pick<AuditLine, "opened_on"> & { audit: Pick<Audit, "type" | "starts_on" | "month" | "plan_year"> }): string | null {
  if (a.type === "for_cause" || a.type === "inspection") return null;
  const first = a.starts_on ?? (a.month && a.plan_year ? monthEnd(a.plan_year, a.month) : null);
  return first ? workingDaysBefore(first, DAYS.notice, opened_on) : null;
}
/** Until when the findings are answered: thirty days from the report, or the day the Authority set. */
export function answerDue(line: Pick<AuditLine, "step" | "audit">): string | null {
  if (isInspection(line)) return line.step("report")?.until_on ?? null;
  const sent = line.step("sent");
  return sent ? addDays(cairoDay(sent.at), DAYS.answer) : null;
}

type To = "lead" | "auditee" | "approver" | "quality";
type Asked = { key: string; what: string; to: To; due: string | null; done?: string | null; tab: string; /** Somebody who does it in another record. */ whom?: { who: string; id: number } };
function duty(line: AuditLine, d: Asked, now: string): AuditDuty {
  const { audit: a } = line;
  const done = d.done ?? null;
  const named = d.whom ?? (d.to === "lead" && line.owner_active ? { who: line.owner, id: line.owner_id } : d.to === "auditee" && a.auditee_id && a.auditee_active ? { who: a.auditee as string, id: a.auditee_id } : null);
  return {
    key: d.key, what: d.what, part: d.to === "approver" ? "approver" : "quality", due: d.due, atMost: null, done, late: d.due !== null && (done ?? now) > d.due, tab: d.tab,
    who: named?.who ?? (d.to === "approver" ? APPROVER : QUALITY), ids: named ? [named.id] : [], role: named ? null : d.to === "approver" ? "approver" : "quality", ...(d.whom ? { elsewhere: true } : {}),
  };
}

function dutiesOf(line: AuditLine, now: string): AuditDuty[] {
  const { audit: a, step, standing } = line;
  const inspection = isInspection(line);
  const out: AuditDuty[] = [];
  const add = (key: string, what: string, to: To, due: string | null, done: string | null | undefined, tab: string, whom?: Asked["whom"]) => out.push(duty(line, { key, what, to, due, done, tab, whom }, now));
  const once = (key: StepKind, what: string, due: string | null) => add(key, what, "lead", due, step(key)?.at, "steps");

  if (a.plan_id && !a.plan_approved) {
    add("plan", `Have the plan of ${a.plan_year} finished and approved`, "quality", null, null, "clock");
    return out;
  }
  const opening = step("opening");
  const notice = noticeDue(line);
  const noticeEnd = notice ? endOfCairoDay(notice) : null;
  const firstDay = a.starts_on ? endOfCairoDay(a.starts_on) : null;
  if (!opening) {
    const before = noticeMissing(line);
    const missing = openingMissing(line).filter((m) => m !== "the notice" && m !== wordWithNotice(line) && !before.includes(m));
    if (before.length) add("prepare", `Choose ${listed(before)}${a.month && !a.starts_on ? `. It is planned for ${monthName(a.month)}` : ""}`, "lead", noticeEnd, null, "prepare");
    else if (missing.length) add("write", `Write ${listed(missing)}`, "lead", firstDay, null, "prepare");
    if (inspection && !a.agenda.trim()) add("host", "Write who hosts it, who takes notes, and the room", "lead", firstDay, null, "prepare");
  }
  if (a.pv) once("qppv_told", inspection ? "Tell the QPPV of the inspection" : "Tell the QPPV of the audit", inspection ? firstDay : noticeEnd);
  if (!inspection) once("notice", "Send the notice to the auditee", noticeEnd);
  once("opening", inspection ? "Write when the inspection began" : "Hold the opening meeting", firstDay);
  if (!opening) return out;

  const closing = step("closing");
  for (const f of standing.filter((x) => x.grade === "critical")) add(`critical_told:${shortName(f)}`, `Tell the QA Manager and the Chief Executive Officer of ${shortName(f)}`, "lead", dayEnd(f.found_at), step("critical_told", f.id)?.at, "steps");
  once("closing", inspection ? "Write when the inspection ended" : "Hold the closing meeting", a.ends_on ? endOfCairoDay(a.ends_on) : firstDay);
  if (!closing) return out;

  const report = step("report");
  const approved = step("approved");
  const reportBy = inspection ? null : workingDays(closing.at, DAYS.report);
  add("report", inspection ? "Write the Authority's report, with the day its answer is due" : "Finish the report", "lead", reportBy, report?.at, "report");
  if (!report) return out;
  add("approve", inspection ? "Confirm that the findings are those of the Authority's report" : "Read the report and approve it", "approver", reportBy, approved?.at, "report");
  if (!approved) return out;
  once("sent", inspection ? "Give the report to the head of the area and the Chief Executive Officer" : "Send the report to the auditee's head, the management responsible and the Chief Executive Officer", reportBy);
  // AU-14: AEGIS gave it at the approval to everyone who has an account. Nobody holds this office in AEGIS, so somebody gives it by hand.
  const byHand = line.given.find((g) => g.what === "report" && g.user_id === null);
  if (step("sent") && (byHand || ceoLeft(line))) add("ceo_report", "Give the report to the Chief Executive Officer, who has no account in AEGIS", "lead", reportBy, byHand?.at, "report");
  if (a.pv) once("qppv_report", "Send the report to the QPPV", reportBy);
  if (a.area_kind === "third") once("maker_report", "Send the report to the third party and to Toll Manufacturing", reportBy);
  if (!step("sent") || !standing.length) return out;

  const answerBy = answerDue(line);
  const due = answerBy ? endOfCairoDay(answerBy) : null;
  for (const f of standing) {
    const name = shortName(f);
    add(`answer:${name}`, `Answer ${name}: its cause, and what else it may affect`, "auditee", due, f.answered_at, "findings");
    if (f.grade === "recommendation") continue;
    // AU-15: an answer that says what is done waits for its auditor, whose word opens the CAPA. Quality opens one by hand only for an answer that came without it.
    if (toAccept(f)) {
      add(`accept:${name}`, `Read the answer to ${name}: accept it, or send it back`, f.answered_id === line.owner_id ? "quality" : "lead", due, null, "findings");
      continue;
    }
    if (!f.answered_at && !f.capas.length) continue;
    const light = !capaReady(f) ? f.capas[0] : undefined;
    const first = f.capas.filter((c) => !tooLight(f, c)).map((c) => c.opened_at).sort()[0];
    add(`capa:${name}`, light ? `Raise the priority of ${light.number} to that of ${name}, which is ${GRADES[f.grade].toLowerCase()}` : `Open a CAPA for ${name}, with ${findingName(line.number, f)} as its reference`, "quality", due, first, "findings");
  }
  if (a.pv && standing.some((f) => f.grade !== "recommendation")) once("qppv_plan", "Copy the CAPA plans to the QPPV", null);
  if (inspection) once("authority_answer", "Send the answer to the Authority", due);
  if (standing.some((f) => f.grade === "critical")) {
    const done = line.followUps.find((u) => u.approved_at);
    const open = line.followUps[0];
    add("follow", done || !open ? "Have its critical findings checked by a follow-up audit" : `Finish ${open.number}, its follow-up audit`, "quality", null, done?.approved_at, "findings");
  }
  for (const f of standing) {
    const open = f.answered_at && capaReady(f) ? f.capas.find((c) => c.state !== "closed") : undefined;
    if (open) add(`wait:${shortName(f)}`, `Finish ${open.number}, the CAPA of ${shortName(f)} (${STATES[open.state].toLowerCase()})`, "quality", null, null, "findings", { who: open.owner, id: open.owner_id });
    else if (f.closed_at || !findingStops(line, f)) add(`check:${shortName(f)}`, `Check the evidence of ${shortName(f)} and close it`, "lead", null, f.closed_at, "findings");
  }
  return out;
}

/** "a", "a and b", "a, b and c". */
export const listed = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Whether a duty is this person's: by name, or by the role it waits for. */
export function isMine(user: User, line: Pick<AuditLine, "owner_id" | "team">, d: AuditDuty): boolean {
  if (!mayWrite(user) || d.elsewhere) return false;
  if (d.role === "approver") return mayApprove(user, line);
  return d.role === "quality" ? isQuality(user) : d.ids.includes(user.id);
}

function nextOf(line: AuditLine): Next | null {
  // What has a limit comes first, the nearest of them before the others.
  const d = line.duties.filter((x) => !x.done).sort((x, y) => (x.due ?? "9").localeCompare(y.due ?? "9"))[0];
  return d ? { what: d.what, who: d.who, whoId: d.ids[0] ?? null, due: d.due ? cairoDay(d.due) : null, late: d.late, tab: d.tab } : null;
}

/** Until when its papers are kept: five years after it closes (QAS011, Records). */
export const keptUntil = (line: Pick<AuditLine, "closed_on">) => (line.closed_on ? addMonths(line.closed_on, 60) : null);

// ── The log, and the log of findings (AU-10) ──

export type AuditFilter = RecordFilter & { type?: AuditType };
export function listAudits(db: Db, user: User, f: AuditFilter = {}, now = nowIso()): AuditLine[] {
  const rows = listRecords(db, user, "audit", f).map((r) => auditLine(db, r, now));
  return rows.filter((r) => (!f.type || r.audit.type === f.type) && (f.view !== "late" || r.duties.some((d) => !d.done && d.late)) && (f.view !== "mine" || r.owner_id === user.id || r.duties.some((d) => !d.done && isMine(user, r, d))));
}
/** Every finding of every audit and inspection this person reads. */
export const listFindings = (db: Db, user: User, now = nowIso()) => listAudits(db, user, { view: "all" }, now).filter((r) => r.state !== "withdrawn" && readsFindings(user, r)).flatMap((r) => r.standing.map((f) => ({ r, f })));

// ── The review of the log, every month (AU-10) ──

export function lastReview(db: Db): { on: string; by: string; due: string } | null {
  const row = db.prepare("SELECT at, actor_name FROM audit_events WHERE entity = 'audit-log' AND action = 'Audit Log reviewed' ORDER BY seq DESC LIMIT 1").get() as { at: string; actor_name: string } | undefined;
  return row ? { on: cairoDay(row.at), by: row.actor_name, due: readAgainBy(db, cairoDay(row.at)) } : null;
}
/** When the log is read next: with the page of the month its last review is in, or its first report (MN-03). */
export function reviewDue(db: Db): string | null {
  const last = lastReview(db);
  if (last) return last.due;
  const { first } = db.prepare("SELECT MIN(at) AS first FROM au_events WHERE kind = 'approved'").get() as { first: string | null };
  return first ? readAgainBy(db, cairoDay(first)) : null;
}
/** What the review reads: the findings that are open, and what is late on them and on their CAPAs. */
export function reviewOf(db: Db, rows: AuditLine[], today: string): { open: number; findings: number; late: string[]; overdueActions: string[] } {
  const open = rows.filter((r) => !isEnded(r));
  const findings = open.filter((r) => r.step("approved")).flatMap((r) => r.standing.filter((f) => !f.closed_at));
  const capas = [...new Set(findings.flatMap((f) => f.capas.map((c) => c.number)))];
  return { open: open.length, findings: findings.length, late: open.filter((r) => r.duties.some((d) => !d.done && d.late)).map((r) => r.number), overdueActions: capas.flatMap((n) => overdueOf(db, n, today)) };
}
/** The overdue actions of a CAPA, such as CAPA-2027-001/C2. */
export const overdueOf = (db: Db, capa: string, today: string) => (db.prepare(
  "SELECT a.no FROM qa_actions a JOIN qa_records q ON q.id = a.record_id WHERE q.number = ? AND a.status = 'open' AND a.due_on < ? ORDER BY a.no",
).all(capa, today) as { no: number }[]).map((a) => `${capa}/C${a.no}`);

/** Of the duties that were done, or whose limit has passed, how many were in time, and how many there were. */
export function inTime(rows: Pick<AuditLine, "duties">[], which: (d: AuditDuty) => boolean): [number, number] {
  const all = rows.flatMap((r) => r.duties.filter((d) => which(d) && d.due && (d.done || d.late)));
  return [all.filter((d) => !d.late).length, all.length];
}

/** What a person reads in a list: the type, and when it is. */
export const aboutAudit = (line: Pick<AuditLine, "audit">) => [TYPES[line.audit.type], line.audit.starts_on ? showDate(line.audit.starts_on) : line.audit.month ? `${monthName(line.audit.month)} ${line.audit.plan_year}` : ""].filter(Boolean).join(", ");

// ── Its forms on paper (AU-11) ──
export const PLAN_PAPER = { name: "Yearly Audit Plan", code: "QAS011-F01" } as const;
export const PAPER = { name: "Audit Report", code: "QAS011-F02" } as const;
export const LOG_PAPER = { name: "Audit Finding and CAPA Log", code: "QAS011-F03" } as const;

/** The stage follows what is written, both ways: a step struck out takes the audit back to where it is. */
export function settleAudit(db: Db, id: number, now: string) {
  const r = getRecord(db, id) as QaRecord;
  if (isEnded(r)) return;
  const { state } = auditLine(db, r, now);
  if (state !== r.state) setState(db, id, state);
}
