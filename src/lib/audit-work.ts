import { signature } from "./signature.ts";
import { AegisError, audit, requireReason } from "./audit.ts";
import { draftedAfter, draftedSaid, withDrafted } from "./claude-draft.ts";
import { areaFor, auditorFor, monthFor, planOf, writeChange, type Area } from "./audit-plan.ts";
import {
  auditLine, capaReady, closeMissing, findingStops, GRADES, isInspection, listAudits, listed, mayAnswer, mayApprove, mayAudit, mayFind, monthName, noticeMissing, notIndependent, openingMissing, reportMissing, reviewOf, settleAudit, shortName, stepLabel, stepOpen, STEPS, tooLight, TYPES,
  type Audit, type AuditLine, type AuditType, type EventKind, type Finding, type StepKind, type TeamLine,
} from "./audit-record.ts";
import { readyDocument, type DocumentInput } from "./issue-manager.ts";
import { lines, oneOf, words, worker } from "./issue-setup.ts";
import { moment, short } from "./quality-steps.ts";
import { addRecord, approverOf, checkRecord, endRecord, isEnded, isQuality, keepEvidence, keptNumber, nextNumber, openRecordFor, recordByNumber, runs, STATES, tell, tellIssue, type QaRecord } from "./quality-record.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, isDay, nowIso, showDate, showTime } from "./time.ts";
import { actorOf, assertCan, can, getUser, type User } from "./users.ts";

/** Everything that changes an audit (AU-04 to AU-10). Each checks the person, the stage and the time, then writes the journal and the audit record with the change. */

/** The audit, when this person may work on it now. */
export function open(db: Db, user: User, id: number, now: string): { r: QaRecord; line: AuditLine } {
  const r = openRecordFor(db, user, "audit", id);
  return { r, line: auditLine(db, r, now) };
}
/** The same, for the owner, Quality and the auditors of the team. */
export function auditing(db: Db, user: User, id: number, now: string) {
  const o = open(db, user, id, now);
  if (!mayAudit(user, o.line)) throw new AegisError("An audit is written by its auditors and Quality.");
  return o;
}
/** The same, for whoever writes what was found and the report: the team, or an owner who could audit that work (AU-04). */
function finding(db: Db, user: User, id: number, now: string) {
  const o = open(db, user, id, now);
  if (!mayFind(db, user, o.line)) throw new AegisError("What was found is written by its auditors, and by its owner or Quality only when they have no part in the work audited.");
  return o;
}
/** What was reported is fixed. It is returned to be corrected, and only until it is approved. */
function notReported(line: AuditLine) {
  if (line.step("approved")) throw new AegisError("The report is approved, so it is never rewritten.");
  if (line.step("report")) throw new AegisError("The report is finished. It is returned first, with the reason.");
}
const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// ── Opening one (AU-04, AU-05) ──

export type AuditInput = {
  type: string; areaId: number; year: number; month: number | string; followsId: number; cause: string; objectives: string; criteria: string; leadId: number; ownerId: number; auditeeId: number; contact: string; startsOn: string; endsOn: string;
  number: string; ownRef: string; issueId: number | null; /** Why it is added to a plan that is already approved. */ reason: string;
};
const TITLE: Record<AuditType, string> = { planned: "Audit of", for_cause: "For-cause audit of", follow_up: "Follow-up audit of", inspection: "Inspection:" };
export const titleOf = (type: AuditType, area: string) => `${TITLE[type]} ${area}`;

/** Its days. Those of a planned audit are in its month; another month is a change of the plan. */
function checkDates(startsOn: string, endsOn: string, planned: { year: number; month: number } | null): { starts: string | null; ends: string | null } {
  if (!startsOn && !endsOn) return { starts: null, ends: null };
  if (!isDay(startsOn)) throw new AegisError("Please give the first day.");
  const ends = endsOn || startsOn;
  if (!isDay(ends) || ends < startsOn) throw new AegisError("The last day cannot be before the first.");
  if (planned && startsOn.slice(0, 7) !== `${planned.year}-${String(planned.month).padStart(2, "0")}`) throw new AegisError(`It is planned for ${monthName(planned.month)} ${planned.year}. To hold it in another month, move it in the plan first.`);
  return { starts: startsOn, ends };
}
function independent(db: Db, userId: number | null, area: Pick<Area, "department">, auditeeId: number | null) {
  const stop = notIndependent(db, userId, { area_department: area.department, auditee_id: auditeeId });
  if (stop) throw new AegisError(`${stop} Nobody audits their own work.`);
}

export function openAudit(db: Db, user: User, input: AuditInput, now = nowIso()): number {
  assertCan(user, "manageIssues");
  const type = oneOf(input.type, TYPES, "what kind of audit it is");
  const inspection = type === "inspection";
  const follows = type === "follow_up" ? auditedBefore(db, user, input.followsId, now) : null;
  const area = areaFor(db, follows?.audit.area_id ?? input.areaId);
  const paper = input.number.trim();
  const plan = type === "planned" ? planOf(db, Number(input.year)) : null;
  if (type === "planned" && !plan) throw new AegisError("Please choose the plan of its year. Start that plan first.");
  // An audit that a paper log already holds may be one of a month that has passed.
  const month = plan ? (paper && Number(input.month) >= 1 && Number(input.month) <= 12 ? Number(input.month) : monthFor(input.month, plan.year, now)) : null;
  if (plan?.approved_at) assertCan(user, "approveQuality");
  const why = plan?.approved_at ? requireReason(input.reason) : null;
  const cause = type === "for_cause" || input.cause.trim() ? lines(input.cause, type === "for_cause" ? "what calls for it" : "what it is for", 5, 2000) : "";
  const objectives = lines(input.objectives, inspection ? "what the inspection covers" : "its scope and objectives", 5, 3000);
  const criteria = lines(input.criteria, "what it is measured against: the procedures, the agreements and the law", 5, 3000);
  const auditee = input.auditeeId ? worker(db, input.auditeeId, inspection ? "the head of the area inspected" : "the auditee's head") : null;
  const lead = !inspection && input.leadId ? auditorFor(db, input.leadId) : null;
  if (lead) independent(db, lead.user_id, area, auditee?.id ?? null);
  const dates = checkDates(input.startsOn, input.endsOn, plan && month ? { year: plan.year, month } : null);
  // The lead auditor follows it to its end. Somebody from outside has no account, so a person of ours does.
  const row = checkRecord(db, user, { title: titleOf(type, area.name), details: cause || objectives, touches: "", department: "QA", site: "", ownRef: input.ownRef, ownerId: lead?.user_id ?? (input.ownerId || user.id), issueId: input.issueId }, { details: "what it is for", owner: "who follows it to its end" });
  const today = cairoDay(now);
  const year = String(plan?.year ?? today.slice(0, 4));
  const number = paper ? keptNumber(db, paper, plan ? new RegExp(`^AUD-${year}-\\d{2}$`) : /^AUD-20\d{2}-\d{2}$/, `AUD-${year}-01`) : nextNumber(db, "audit", `${year}-01-01`);
  return tx(db, () => {
    const id = addRecord(db, user, "audit", number, plan && !plan.approved_at ? "planned" : "prepare", row, today, now);
    db.prepare(
      "INSERT INTO au_audits (record_id, type, area_id, plan_id, month, follows_id, cause, objectives, criteria, auditee_id, contact, starts_on, ends_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, type, area.id, plan?.id ?? null, month, follows?.id ?? null, cause, objectives, criteria, auditee?.id ?? null, short(input.contact, "who else is told", 500), dates.starts, dates.ends);
    if (lead) db.prepare("INSERT INTO au_team (record_id, auditor_id, lead, added_at) VALUES (?, ?, 1, ?)").run(id, lead.id, now);
    const when = plan && month ? `${monthName(month)} ${plan.year}` : "";
    tell(db, actorOf(user), id, inspection ? "Inspection opened" : "Audit opened", [TYPES[type], area.name, when, lead ? `Lead auditor: ${lead.name}` : "", cause].filter(Boolean).join(". "), {
      after: { type: TYPES[type], area: area.name, ...(when ? { planned: when } : {}), ...(follows ? { follows: follows.number } : {}), ...(cause ? { cause } : {}), objectives, criteria, lead: lead?.name ?? null, auditee: auditee?.name ?? null, starts: dates.starts, ends: dates.ends }, reason: why,
    }, now);
    if (why && plan) writeChange(db, user, plan.id, `${number}, ${area.name}: added, for ${when}`, why, now);
    if (follows) tell(db, actorOf(user), follows.id, `Follow-up audit ${number} opened`, "", { after: { followUp: number } }, now);
    tellIssue(db, user, row.issueId, `${number} opened for this issue`, now);
    settleAudit(db, id, now);
    return id;
  });
}

/** A follow-up looks again at an audit whose report was approved. */
function auditedBefore(db: Db, user: User, id: number, now: string): AuditLine {
  const r = id ? listAudits(db, user, { view: "all" }, now).find((x) => x.id === id) : null;
  if (!r || !r.step("approved")) throw new AegisError("Please choose the audit whose findings it checks. Its report is approved first.");
  return r;
}

// ── Preparing it: Part A (AU-05) ──

export type PrepareInput = { objectives: string; criteria: string; auditeeId: number; contact: string; startsOn: string; endsOn: string; risks: string; sampling: string; agenda: string; checklist: string };
const prepared = (a: Pick<Audit, "objectives" | "criteria" | "auditee" | "contact" | "starts_on" | "ends_on" | "risks" | "sampling" | "agenda" | "checklist">) => ({
  objectives: a.objectives, criteria: a.criteria, auditee: a.auditee, contact: a.contact, starts: a.starts_on, ends: a.ends_on, risks: a.risks, sampling: a.sampling, agenda: a.agenda, checklist: a.checklist,
});

/** `drafted` is the model when Claude drafted the checklist (AU-13). */
export function savePreparation(db: Db, user: User, id: number, input: PrepareInput, reason: string, now = nowIso(), drafted: string | null = null) {
  const { line } = auditing(db, user, id, now);
  const a = line.audit;
  if (line.step("opening")) throw new AegisError("It has begun, so its preparation is never rewritten.");
  const inspection = isInspection(line);
  const part = (v: string, what: string) => (v.trim() ? lines(v, what, 5, 10_000) : "");
  const auditee = input.auditeeId === a.auditee_id ? { id: a.auditee_id, name: a.auditee } : input.auditeeId ? worker(db, input.auditeeId, inspection ? "the head of the area inspected" : "the auditee's head") : { id: null, name: null };
  const dates = checkDates(input.startsOn, input.endsOn, a.plan_year && a.month ? { year: a.plan_year, month: a.month } : null);
  const next = {
    objectives: lines(input.objectives, inspection ? "what the inspection covers" : "its scope and objectives", 5, 3000), criteria: lines(input.criteria, "what it is measured against: the procedures, the agreements and the law", 5, 3000), auditee_id: auditee.id, auditee: auditee.name,
    contact: short(input.contact, "who else is told", 500), starts_on: dates.starts, ends_on: dates.ends, risks: part(input.risks, "the risks of the area"), sampling: part(input.sampling, "what is sampled, and how"), agenda: part(input.agenda, "the agenda"), checklist: part(input.checklist, "the checklist"),
  };
  const [before, after] = [prepared(a), prepared(next)];
  if (JSON.stringify(before) === JSON.stringify(after)) throw new AegisError("Nothing was changed.");
  if (auditee.id !== a.auditee_id) for (const t of line.team) independent(db, t.user_id, { department: a.area_department }, auditee.id);
  const told = line.step("notice");
  if (told && noticeMissing({ audit: { ...a, ...next }, lead: line.lead }).length) throw new AegisError("The notice was sent, so the auditee's head and the dates stay filled in.");
  const toldMore = told && (["objectives", "criteria", "auditee", "starts", "ends"] as const).some((k) => before[k] !== after[k]);
  const why = toldMore ? requireReason(reason) : reason.trim() || null;
  tx(db, () => {
    db.prepare("UPDATE au_audits SET objectives = ?, criteria = ?, auditee_id = ?, contact = ?, starts_on = ?, ends_on = ?, risks = ?, sampling = ?, agenda = ?, checklist = ? WHERE record_id = ?").run(
      next.objectives, next.criteria, next.auditee_id, next.contact, next.starts_on, next.ends_on, next.risks, next.sampling, next.agenda, next.checklist, id,
    );
    const missing = openingMissing(auditLine(db, line, now));
    const listDrafted = next.checklist && next.checklist !== a.checklist ? drafted : null;
    tell(db, actorOf(user), id, "Preparation written", withDrafted([why, missing.length ? `Still to do before it opens: ${missing.join("; ")}.` : "It is ready to open."].filter(Boolean).join(" "), listDrafted, user, "the checklist"), { before, after: { ...after, ...draftedAfter(listDrafted) }, reason: why }, now);
    settleAudit(db, id, now);
  });
}

// ── Its auditors (AU-04) ──

const member = (line: AuditLine, id: number): TeamLine => {
  const m = line.team.find((t) => t.id === id);
  if (!m) throw new AegisError("That auditor is not in the team.");
  return m;
};

/** Quality names the lead auditor, and with them who else audits. The lead auditor owns the audit. */
export function joinAudit(db: Db, user: User, id: number, auditorId: number, asLead: boolean, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  if (isInspection(line)) throw new AegisError("The inspectors are named in the preparation. An inspection has no auditors of ours.");
  if (asLead ? !isQuality(user) : !runs(user, r)) throw new AegisError(asLead ? "Quality names the lead auditor." : "Only the lead auditor, or Quality, chooses the team.");
  notReported(line);
  const auditor = auditorFor(db, auditorId);
  const there = line.team.find((t) => t.auditor_id === auditor.id);
  if (there && (!asLead || there.lead)) throw new AegisError(`${auditor.name} is already ${there.lead ? "the lead auditor" : "in the team"}.`);
  if (!there) independent(db, auditor.user_id, { department: line.audit.area_department }, line.audit.auditee_id);
  const owner = asLead && auditor.user_id ? getUser(db, auditor.user_id) : null;
  tx(db, () => {
    if (asLead && line.lead) db.prepare("UPDATE au_team SET lead = 0 WHERE id = ?").run(line.lead.id);
    if (there) db.prepare("UPDATE au_team SET lead = 1 WHERE id = ?").run(there.id);
    else db.prepare("INSERT INTO au_team (record_id, auditor_id, lead, added_at) VALUES (?, ?, ?, ?)").run(id, auditor.id, asLead ? 1 : 0, now);
    if (owner && owner.id !== r.owner_id) db.prepare("UPDATE qa_records SET owner_id = ? WHERE id = ?").run(owner.id, id);
    tell(db, actorOf(user), id, asLead ? `${auditor.name} leads the audit` : `${auditor.name} joined the team`, auditor.firm || (owner && owner.id !== r.owner_id ? "And follows it to its end." : ""), {
      before: asLead ? { lead: line.lead?.name ?? null, owner: r.owner } : undefined, after: asLead ? { lead: auditor.name, owner: owner?.name ?? r.owner } : { joined: auditor.name },
    }, now);
    settleAudit(db, id, now);
  });
}

export function leaveAudit(db: Db, user: User, id: number, memberId: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  if (!runs(user, r)) throw new AegisError("Only the lead auditor, or Quality, chooses the team.");
  notReported(line);
  const m = member(line, memberId);
  if (m.lead) throw new AegisError("Name another lead auditor first.");
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE au_team SET removed_at = ?, removed_reason = ? WHERE id = ?").run(now, why, m.id);
    tell(db, actorOf(user), id, `${m.name} left the team`, why, { before: { team: line.team.map((t) => t.name) }, after: { team: line.team.filter((t) => t.id !== m.id).map((t) => t.name) }, reason: why }, now);
    settleAudit(db, id, now);
  });
}

export const INDEPENDENT = "I have no part in the work that is audited, and I do not work for the person who heads it.";
/** One of ours says it themselves. Somebody from outside wrote it: Quality, or the owner, writes where that letter is. */
export function confirmIndependent(db: Db, user: User, id: number, memberId: number, written: string, document: DocumentInput | null = null, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  const m = member(line, memberId);
  if (m.confirmed_at) throw new AegisError(`${m.name} has already confirmed it.`);
  if (m.user_id ? m.user_id !== user.id : !runs(user, r)) throw new AegisError(m.user_id ? `${m.name} confirms it, with their own account.` : "Only the owner, or Quality, writes it for an outside auditor.");
  if (m.user_id) independent(db, m.user_id, { department: line.audit.area_department }, line.audit.auditee_id);
  const text = m.user_id ? INDEPENDENT : lines(written, "how they confirmed it in writing, such as their letter and its date", 5, 1000);
  const doc = document ? readyDocument(db, user, document) : null;
  tx(db, () => {
    db.prepare("UPDATE au_team SET confirmed_at = ?, confirmed = ? WHERE id = ?").run(now, text, m.id);
    const entry = tell(db, actorOf(user), id, `${m.name} confirmed that they are independent`, text, { after: { auditor: m.name, confirmed: text, ...(doc ? { document: doc.title } : {}) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    settleAudit(db, id, now);
  });
}

// ── The steps (AU-05, AU-06, AU-08, AU-11) ──

export type StepInput = { kind: string; at: string; ref: string; detail: string; findingId: number; document: DocumentInput | null };

export function recordStep(db: Db, user: User, id: number, input: StepInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  const kind = oneOf(input.kind, STEPS, "what was done") as StepKind;
  const s = STEPS[kind];
  const label = stepLabel(kind, line.audit.type);
  // The auditee says what they thought of the audit themselves.
  if (!mayAudit(user, line) && !(kind === "feedback" && mayAnswer(user, line))) throw new AegisError("That step is written by its auditors and Quality.");
  const f = s.finding ? line.standing.find((x) => x.id === input.findingId) : undefined;
  if (s.finding && !f) throw new AegisError("Please choose the critical finding they were told of.");
  if (!stepOpen(line, kind, f?.id)) throw new AegisError(whyNotNow(line, kind));
  const at = moment(input.at, "this step", now, f?.found_at ?? (s.after && line.step(s.after)?.at) ?? (kind === "opening" ? line.step("notice")?.at : undefined));
  const ref = s.ref ? words(input.ref, low(s.ref), 2, 200) : "";
  const detail = s.detail && (s.asks || input.detail.trim()) ? lines(input.detail, low(s.detail), 2, 4000) : "";
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, f ? `${label} of ${shortName(f)}` : label, [showTime(at), ref, detail].filter(Boolean).join(". "), { after: { at, ...(f ? { finding: shortName(f) } : {}), ...(ref ? { reference: ref } : {}), ...(detail ? { detail } : {}), ...(doc ? { document: doc.title } : {}) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    addEvent(db, user, id, { kind, at, ref, detail, findingId: f?.id }, entry, now);
    settleAudit(db, id, now);
  });
}

/** Why a step cannot be written now, in the words of what comes before it. */
function whyNotNow(line: AuditLine, kind: StepKind): string {
  const s = STEPS[kind];
  if (line.state === "planned") return `It waits for the approval of the plan of ${line.audit.plan_year}.`;
  if (kind === "notice" && !line.step("opening") && noticeMissing(line).length) return `First choose ${listed(noticeMissing(line))}.`;
  if (kind === "opening" && !line.step("opening")) return `Before it opens: ${openingMissing(line).join("; ")}.`;
  if (!s.many && line.step(kind)) return "That is already written. If it is wrong, strike it out first, with the reason.";
  if (s.after && !line.step(s.after)) return `Something comes before it: ${low(stepLabel(s.after, line.audit.type))}.`;
  if (kind === "authority_answer") return "Every finding is answered first.";
  return "That step cannot be written at this stage.";
}

export function addEvent(db: Db, user: User, id: number, e: { kind: EventKind; at: string; ref?: string; detail?: string; until?: string | null; findingId?: number }, entry: number, now: string) {
  db.prepare("INSERT INTO au_events (record_id, kind, finding_id, at, ref, detail, until_on, by_id, recorded_at, journal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, e.kind, e.findingId ?? null, e.at, e.ref ?? "", e.detail ?? "", e.until ?? null, user.id, now, entry);
}
const strikeEvent = (db: Db, user: User, eventId: number, why: string, now: string) => db.prepare("UPDATE au_events SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE id = ?").run(now, user.id, why, eventId);

/** What stands on a step, so that it cannot be struck out alone. */
function standsOn(line: AuditLine, kind: EventKind): string | null {
  if (kind === "opening" && line.standing.length) return "Findings were written since then. Strike them out first.";
  if (kind === "sent" && line.standing.some((f) => f.answered_at)) return "Findings were answered on it, so it stays.";
  if (kind === "closing" && line.step("report")) return "The report was finished after it. Return the report first.";
  const next: EventKind | undefined = kind === "notice" && line.step("opening") ? "opening" : (Object.keys(STEPS) as StepKind[]).find((k) => STEPS[k].after === kind && line.step(k));
  return next ? `"${stepLabel(next, line.audit.type)}" stands on it. Strike that out first.` : null;
}
/** A step written by mistake is struck out and stays in sight. What stands on it goes first. */
export function strikeStep(db: Db, user: User, id: number, eventId: number, reason: string, now = nowIso()) {
  const { line } = auditing(db, user, id, now);
  const e = line.events.find((x) => x.id === eventId);
  if (!e || e.struck_at) throw new AegisError("That step is not in the record, or is already struck out.");
  if (e.kind === "approved") throw new AegisError("An approval is never taken back.");
  if (e.kind === "report") throw new AegisError("A report is returned, with the reason. It is not struck out.");
  if ((e.kind === "opening" || e.kind === "closing") && line.step("approved")) throw new AegisError("The report was approved on it, so it stays.");
  const stands = standsOn(line, e.kind);
  if (stands) throw new AegisError(stands);
  const why = requireReason(reason);
  tx(db, () => {
    strikeEvent(db, user, e.id, why, now);
    const label = stepLabel(e.kind, line.audit.type);
    tell(db, actorOf(user), id, "Step struck out", `${label}, ${showTime(e.at)}. ${why}`, { before: { step: label, at: e.at }, reason: why }, now);
    settleAudit(db, id, now);
  });
}

// ── The findings (AU-06) ──

export type FindingInput = { grade: string; text: string; evidence: string; requirement: string; disagreed: string };
function checkFinding(input: FindingInput) {
  const grade = oneOf(input.grade, GRADES, "its grade");
  return {
    grade, text: lines(input.text, "what was found", 5, 4000), evidence: lines(input.evidence, "the evidence: the record, the person or the place, and what was seen", 5, 4000),
    requirement: grade === "recommendation" && !input.requirement.trim() ? "" : lines(input.requirement, "the requirement it breaks", 3, 1000), disagreed: input.disagreed.trim() ? lines(input.disagreed, "what the auditee does not agree with", 5, 2000) : "",
  };
}
const findingSaid = (f: ReturnType<typeof checkFinding>) => ({ grade: GRADES[f.grade], finding: f.text, evidence: f.evidence, requirement: f.requirement, disagreed: f.disagreed });
export const standing = (line: AuditLine, id: number): Finding => {
  const f = line.standing.find((x) => x.id === id);
  if (!f) throw new AegisError("That finding is not in the record, or is struck out.");
  return f;
};

export function addFinding(db: Db, user: User, id: number, input: FindingInput & { at: string }, now = nowIso()): number {
  const { line } = finding(db, user, id, now);
  const opening = line.step("opening");
  if (!opening) throw new AegisError("Nothing is found before the audit begins.");
  notReported(line);
  const f = checkFinding(input);
  const at = moment(input.at, "the finding", now, opening.at);
  const no = Math.max(0, ...line.findings.map((x) => x.no)) + 1;
  if (no > 99) throw new AegisError("An audit holds at most 99 findings. Open another one.");
  return tx(db, () => {
    const findingId = Number(db.prepare("INSERT INTO au_findings (record_id, no, grade, text, evidence, requirement, disagreed, found_at, by_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, no, f.grade, f.text, f.evidence, f.requirement, f.disagreed, at, user.id, now).lastInsertRowid);
    tell(db, actorOf(user), id, `${shortName({ no })} found: ${GRADES[f.grade].toLowerCase()}`, `${f.text}${f.grade === "critical" ? " The QA Manager and the Chief Executive Officer are told the same day." : ""}`, { after: { at, ...findingSaid(f) } }, now);
    settleAudit(db, id, now);
    return findingId;
  });
}

export function editFinding(db: Db, user: User, id: number, findingId: number, input: FindingInput, reason: string, now = nowIso()) {
  const { line } = finding(db, user, id, now);
  notReported(line);
  const old = standing(line, findingId);
  const f = checkFinding(input);
  const [before, after] = [findingSaid(old), findingSaid(f)];
  if (JSON.stringify(before) === JSON.stringify(after)) throw new AegisError("Nothing was changed.");
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE au_findings SET grade = ?, text = ?, evidence = ?, requirement = ?, disagreed = ? WHERE id = ?").run(f.grade, f.text, f.evidence, f.requirement, f.disagreed, old.id);
    tell(db, actorOf(user), id, f.grade === old.grade ? `${shortName(old)} corrected` : `${shortName(old)} graded again: ${GRADES[f.grade].toLowerCase()}`, why, { before, after, reason: why }, now);
    settleAudit(db, id, now);
  });
}

/** It keeps its number, and stays in sight with the reason. */
export function strikeFinding(db: Db, user: User, id: number, findingId: number, reason: string, now = nowIso()) {
  const { line } = finding(db, user, id, now);
  notReported(line);
  const f = standing(line, findingId);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE au_findings SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE id = ?").run(now, user.id, why, f.id);
    tell(db, actorOf(user), id, `${shortName(f)} struck out`, why, { before: findingSaid(f), reason: why }, now);
    settleAudit(db, id, now);
  });
}

// ── The report: Part B (AU-07) ──

export function saveReport(db: Db, user: User, id: number, input: { sampled: string; outcome: string }, now = nowIso()) {
  const { line } = finding(db, user, id, now);
  if (!line.step("opening")) throw new AegisError("The report is written once the audit has begun.");
  notReported(line);
  const part = (v: string, what: string) => (v.trim() ? lines(v, what, 5, 10_000) : "");
  const next = { sampled: part(input.sampled, isInspection(line) ? "what the inspectors looked at" : "what was sampled"), outcome: part(input.outcome, "the conclusion") };
  const before = { sampled: line.audit.sampled, outcome: line.audit.outcome };
  if (JSON.stringify(before) === JSON.stringify(next)) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE au_audits SET sampled = ?, outcome = ? WHERE record_id = ?").run(next.sampled, next.outcome, id);
    tell(db, actorOf(user), id, "Report written", "", { before, after: next }, now);
  });
}

/** The auditors finish it, and it is locked. Of an inspection, the Authority's own report has come, with the day its answer is due. */
export function finishReport(db: Db, user: User, id: number, input: { at: string; ref: string; untilOn: string; document: DocumentInput | null }, now = nowIso()) {
  const { line } = finding(db, user, id, now);
  const closing = line.step("closing");
  if (!closing) throw new AegisError("The report is finished after the closing meeting.");
  notReported(line);
  const missing = reportMissing(line);
  if (missing.length) throw new AegisError(`The report still needs: ${missing.join("; ")}.`);
  const inspection = isInspection(line);
  const at = moment(input.at, "the report", now, closing.at);
  const ref = inspection ? words(input.ref, "the reference of the Authority's report", 2, 200) : "";
  const until = inspection ? input.untilOn : null;
  if (inspection && (!isDay(input.untilOn) || input.untilOn < cairoDay(at))) throw new AegisError("Please give the day the Authority asks for the answer, after its report.");
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  const count = line.standing.length;
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, stepLabel("report", line.audit.type), [showTime(at), ref, count ? `${count} finding${count === 1 ? "" : "s"}` : "No findings", until ? `The answer is due ${showDate(until)}` : ""].filter(Boolean).join(". "), {
      after: { at, ...(ref ? { reference: ref } : {}), ...(until ? { answerDue: until } : {}), sampled: line.audit.sampled, conclusion: line.audit.outcome, findings: line.standing.map((f) => `${shortName(f)}, ${GRADES[f.grade].toLowerCase()}`), ...(doc ? { document: doc.title } : {}) },
    }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    addEvent(db, user, id, { kind: "report", at, ref, until }, entry, now);
    settleAudit(db, id, now);
  });
}

/** It goes back to be corrected. The report that was returned stays in sight, struck out. */
export function returnReport(db: Db, user: User, id: number, reason: string, now = nowIso()) {
  const { line } = open(db, user, id, now);
  const report = line.step("report");
  if (!report || line.step("approved")) throw new AegisError("There is no report waiting for approval.");
  if (!mayApprove(user, line) && !mayAudit(user, line)) throw new AegisError("It is returned by a Quality Approver, or taken back by its auditors.");
  const why = requireReason(reason);
  tx(db, () => {
    strikeEvent(db, user, report.id, why, now);
    tell(db, actorOf(user), id, "Report returned", why, { reason: why }, now);
    settleAudit(db, id, now);
  });
}

const approving = (user: User, line: AuditLine, what: string) => {
  approverOf(user, line, what);
  if (!mayApprove(user, line)) throw new AegisError(`You audited it. Another Quality Approver ${what}.`);
};
/** Quality's own processes are audited for the Chief Executive Officer, who accepts the report (QAS011, part 3). */
export const needsCeo = (a: Pick<Audit, "type" | "area_department">) => a.type !== "inspection" && a.area_department === "QA";

export function approveReport(db: Db, user: User, id: number, input: { ceo: string }, now = nowIso()) {
  const sign = signature(db, user);
  const { r, line } = open(db, user, id, now);
  sign(r.kind, r.number, `approval of the report of ${r.number}`);
  approving(user, line, "approves the report");
  if (!line.step("report") || line.step("approved")) throw new AegisError("There is no report waiting for approval.");
  const ceo = needsCeo(line.audit) ? words(input.ceo, "the name of the Chief Executive Officer, who accepts an audit of Quality itself", 3, 100) : "";
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, stepLabel("approved", line.audit.type), ceo ? `Accepted by ${ceo}, Chief Executive Officer.` : "", { after: { findings: line.standing.map((f) => `${shortName(f)}, ${GRADES[f.grade].toLowerCase()}`), ...(ceo ? { acceptedBy: ceo } : {}) } }, now);
    addEvent(db, user, id, { kind: "approved", at: now, ref: ceo }, entry, now);
    settleAudit(db, id, now);
    // A follow-up audit that is approved may be what the first audit waited for.
    const first = line.audit.follows_id;
    if (first) {
      tell(db, actorOf(user), first, `The report of follow-up audit ${line.number} was approved`, "", {}, now);
      settleAudit(db, first, now);
    }
  });
}

// ── The answers: Part C (AU-08) ──

export type AnswerInput = { cause: string; impact: string; at: string };
export function answerFinding(db: Db, user: User, id: number, findingId: number, input: AnswerInput, reason = "", now = nowIso()) {
  const { line } = open(db, user, id, now);
  const f = standing(line, findingId);
  if (!mayAnswer(user, line)) throw new AegisError(`${line.audit.auditee ?? "The head of the area"} answers it, or Quality writes the answer that came on paper.`);
  const sent = line.step("sent");
  if (!sent) throw new AegisError("It is answered once the report is approved and sent.");
  if (f.closed_at) throw new AegisError("That finding is closed, so its answer stays.");
  if (f.accepted) throw new AegisError(`The answer was accepted, and is the plan of ${f.accepted.capa}. It is changed there.`);
  const advice = f.grade === "recommendation";
  const next = { cause: lines(input.cause, advice ? "what is done about it, or why nothing is" : "its root cause", 5, 4000), impact: advice && !input.impact.trim() ? "" : lines(input.impact, "what else it may affect", 2, 4000) };
  if (f.answered_at && next.cause === f.cause && next.impact === f.impact) throw new AegisError("Nothing was changed.");
  const at = f.answered_at ?? moment(input.at, "the answer", now, sent.at);
  const why = f.answered_at ? requireReason(reason) : null;
  tx(db, () => {
    db.prepare("UPDATE au_findings SET cause = ?, impact = ?, answered_at = ?, answered_by = ? WHERE id = ?").run(next.cause, next.impact, at, user.id, f.id);
    const of = line.audit.auditee && line.audit.auditee_id !== user.id ? `For ${line.audit.auditee}. ` : "";
    tell(db, actorOf(user), id, `${shortName(f)} ${f.answered_at ? "answered again" : "answered"}`, `${of}${next.cause}${why ? ` ${why}` : ""}`, { before: f.answered_at ? { cause: f.cause, impact: f.impact } : undefined, after: { at, ...next }, reason: why }, now);
    settleAudit(db, id, now);
  });
}

/** A CAPA that is already open for the same cause may cover a finding too. A Quality Approver says so, and why. */
export function coverByCapa(db: Db, user: User, id: number, findingId: number, number: string, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approving(user, line, "says so");
  const f = standing(line, findingId);
  if (!line.step("approved")) throw new AegisError("The report is approved first.");
  if (f.closed_at || f.grade === "recommendation") throw new AegisError("It needs no CAPA.");
  if (capaReady(f)) throw new AegisError("Its CAPA is already there.");
  const capa = number.trim() ? recordByNumber(db, number) : null;
  if (!capa || capa.kind !== "capa") throw new AegisError("Please write the number of a CAPA in the log, such as CAPA-2027-001.");
  if (isEnded(capa)) throw new AegisError(`${capa.number} is ${STATES[capa.state].toLowerCase()}. Only an open CAPA covers another finding.`);
  const { priority } = db.prepare("SELECT priority FROM ca_capas WHERE record_id = ?").get(capa.id) as { priority: "critical" | "major" | "minor" };
  if (tooLight(f, { priority })) throw new AegisError(`${capa.number} is ${priority}, and ${shortName(f)} is ${GRADES[f.grade].toLowerCase()}. The CAPA is never the lighter of the two.`);
  const why = lines(reason, "why it covers this finding", 5, 2000);
  tx(db, () => {
    db.prepare("UPDATE au_findings SET covered_by = ?, covered_id = ?, covered_why = ? WHERE id = ?").run(capa.number, user.id, why, f.id);
    tell(db, actorOf(user), id, `${capa.number} covers ${shortName(f)}`, why, { after: { finding: shortName(f), capa: capa.number }, reason: why }, now);
    tell(db, actorOf(user), capa.id, `It covers ${r.number}/${shortName(f)} too`, why, { after: { finding: `${r.number}/${shortName(f)}` } }, now);
    settleAudit(db, id, now);
  });
}

// ── The end: Part D (AU-09) ──

/** Who may check the evidence of a finding: an auditor or Quality, and never the person who answered it, nor the head of what was audited. */
export const mayCheck = (db: Db, user: User, line: AuditLine, f: Pick<Finding, "answered_id">) => mayFind(db, user, line) && f.answered_id !== user.id && line.audit.auditee_id !== user.id;

export function closeFinding(db: Db, user: User, id: number, findingId: number, input: { note: string; document: DocumentInput | null }, now = nowIso()) {
  const sign = signature(db, user);
  const { r, line } = auditing(db, user, id, now);
  sign(r.kind, r.number, `closure of a finding of ${r.number}, its evidence checked`);
  const f = standing(line, findingId);
  if (f.closed_at) throw new AegisError(`${shortName(f)} is already closed.`);
  const stop = findingStops(line, f);
  if (stop) throw new AegisError(stop);
  if (!mayCheck(db, user, line, f)) throw new AegisError("You answered it, or head what was audited. Somebody else checks the evidence.");
  const note = lines(input.note, "the evidence that was checked, and what it shows", 5, 4000);
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    db.prepare("UPDATE au_findings SET closed_at = ?, closed_by = ?, closed_note = ? WHERE id = ?").run(now, user.id, note, f.id);
    const entry = tell(db, actorOf(user), id, `${shortName(f)} closed`, note, { after: { evidence: note, capas: f.capas.map((c) => c.number), ...(doc ? { document: doc.title } : {}) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    settleAudit(db, id, now);
  });
}

export function closeAudit(db: Db, user: User, id: number, conclusion: string, now = nowIso()) {
  const sign = signature(db, user);
  const { r, line } = open(db, user, id, now);
  sign(r.kind, r.number, `closure of ${r.number}`);
  approving(user, line, "closes it");
  const missing = closeMissing(line);
  if (line.state !== "close") throw new AegisError(`Still to do: ${missing.join("; ")}.`);
  const text = lines(conclusion, "its conclusion", 5, 4000);
  const what = isInspection(line) ? "Inspection closed" : "Audit closed";
  tx(db, () => {
    tell(db, actorOf(user), id, what, text, { state: "closed", after: { conclusion: text } }, now);
    endRecord(db, user, r, "closed", text, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} is closed`, now);
  });
}

/** Before it begins, an audit can be withdrawn. Out of an approved plan, it is a change of the plan. */
export function withdrawAudit(db: Db, user: User, id: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  const { plan_id: planId, plan_approved: approved, area } = line.audit;
  if (line.step("opening")) throw new AegisError("It has begun, so it goes on to its end.");
  if (planId && !approved) assertCan(user, "manageIssues");
  else if (!can(user, "approveQuality")) throw new AegisError("Only a Quality Approver withdraws it.");
  const why = requireReason(reason);
  tx(db, () => {
    if (planId && approved) writeChange(db, user, planId, `${r.number}, ${area}: taken out of the plan`, why, now);
    tell(db, actorOf(user), id, "Withdrawn", why, { state: "withdrawn", reason: why }, now);
    endRecord(db, user, r, "withdrawn", why, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} was withdrawn`, now);
  });
}

// ── The review of the log (AU-10) ──

/** Every month Quality reads the log of findings and their CAPAs. What it showed that day is kept with the review. */
/** `drafted` is the model when Claude drafted the note (GEN-11). */
export function reviewLog(db: Db, user: User, note: string, now = nowIso(), drafted: string | null = null) {
  assertCan(user, "manageIssues");
  const text = lines(note, "what the review found, and what is done about it", 5, 4000);
  const found = reviewOf(db, listAudits(db, user, { view: "all" }, now), cairoDay(now));
  tx(db, () => audit(db, actorOf(user), {
    action: "Audit Log reviewed", entity: "audit-log", ref: cairoDay(now), summary: `${user.name} reviewed the Audit Finding and CAPA Log: ${found.findings} findings open in ${found.open} audits, ${found.late.length} audits with something late, ${found.overdueActions.length} overdue actions. ${text}${drafted ? ` ${draftedSaid(drafted, user, "the note")}` : ""}`, after: { ...found, note: text, ...draftedAfter(drafted) },
  }, now));
}
