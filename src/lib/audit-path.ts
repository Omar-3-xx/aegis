import { AegisError, audit } from "./audit.ts";
import { capaReady, ceoLeft, findingName, GRADES, isInspection, PART_OF, settleAudit, shortName, toAccept, type AuditLine, type Finding, type Given } from "./audit-record.ts";
import { addEvent, addFinding, answerFinding, approveReport, auditing, closeAudit, closeFinding, confirmIndependent, finishReport, mayCheck, open, recordStep, saveReport, standing, type AnswerInput, type FindingInput } from "./audit-work.ts";
import { openAnsweredCapa, type Source } from "./capa.ts";
import type { DocumentInput } from "./issue-manager.ts";
import { lines, worker } from "./issue-setup.ts";
import { getRecord, tell } from "./quality-record.ts";
import { moment } from "./quality-steps.ts";
import { pvPeople } from "./safety.ts";
import { signature } from "./signature.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, cairoMinute, isDay, nowIso, showDate } from "./time.ts";
import { actorOf, getUser, listUsers, type User } from "./users.ts";

/**
 * The short path of an audit (AU-14, AU-15), step 7 of the design of 22 December 2026: the notice is ready to send, what was
 * found in a day is one page, the report goes to everyone it is for at its approval, and an answer that is accepted is the
 * plan of its CAPA. As in small-path.ts, nothing here is a rule of its own about who may do what: each function takes the
 * steps that were forms of their own and makes them in one change, through the functions of the long way.
 */

// ── Who is told (AU-14) ──

type Part = Given["part"];
export type Recipient = { user: User; part: Part };
/** The title exactly, so that nobody of that office is taken for the person who holds it. */
const CEO = /^(chief executive officer|ceo|c\.e\.o\.?|chief executive officer \(ceo\))$/i;
const active = (u: User | null): u is User => !!u && u.status === "active";

/** Everyone the papers of an audit are for, by the accounts AEGIS has. Who heads the area, who that person answers to, the Chief Executive Officer and, for pharmacovigilance, the QPPV. */
export function recipientsOf(db: Db, line: Pick<AuditLine, "audit">): Recipient[] {
  const { audit: a } = line;
  const head = a.auditee_id ? getUser(db, a.auditee_id) : null;
  const ceo = listUsers(db).filter((u) => active(u) && CEO.test(u.job_title.trim()));
  const boss = head?.manager_hr_id ? (db.prepare("SELECT id FROM users WHERE hr_id = ?").get(head.manager_hr_id) as { id: number } | undefined) : undefined;
  const management = boss ? getUser(db, boss.id) : null;
  return [
    ...(active(head) ? [{ user: head, part: "head" as const }] : []),
    ...ceo.map((user) => ({ user, part: "ceo" as const })),
    ...(active(management) && !ceo.some((c) => c.id === management.id) ? [{ user: management, part: "management" as const }] : []),
    ...(a.pv ? qppvOf(db).map((user) => ({ user, part: "qppv" as const })) : []),
  ];
}
/** The QPPV, or the deputy while nobody is. */
const qppvOf = (db: Db): User[] => {
  const pv = pvPeople(db);
  return pv.qppv.length ? pv.qppv : pv.deputy;
};
const named = (to: Recipient[]) => to.map((r) => `${r.user.name} (${PART_OF[r.part].charAt(0) === "Q" || r.part === "ceo" ? PART_OF[r.part] : PART_OF[r.part].toLowerCase()})`).join(", ");

function give(db: Db, by: User, id: number, what: Given["what"], to: Recipient[], now: string) {
  for (const { user, part } of to) db.prepare("INSERT INTO au_given (record_id, what, user_id, part, at, by_id) VALUES (?, ?, ?, ?, ?, ?)").run(id, what, user.id, part, now, by.id);
}
/** AU-14: the Chief Executive Officer has no account, so somebody gives them the report, and writes how. AEGIS never says that they opened it. */
export function giveByHand(db: Db, user: User, id: number, input: { at: string; how: string }, now = nowIso()) {
  const { line } = auditing(db, user, id, now);
  if (!line.step("sent") || !ceoLeft(line)) throw new AegisError("The Chief Executive Officer was given it already, or it is not approved and sent yet.");
  const at = moment(input.at, "giving the report", now, line.step("sent")!.at);
  const how = lines(input.how, "how it was given to the Chief Executive Officer", 5, 500);
  tx(db, () => {
    db.prepare("INSERT INTO au_given (record_id, what, user_id, part, at, note, by_id) VALUES (?, 'report', NULL, 'ceo', ?, ?, ?)").run(id, at, how, user.id);
    tell(db, actorOf(user), id, "The report was given to the Chief Executive Officer by hand", how, { after: { at, how } }, now);
    settleAudit(db, id, now);
  });
}
/** The step it makes, written by whoever took the step that gave it. */
function step(db: Db, user: User, id: number, kind: "qppv_told" | "sent" | "qppv_report" | "qppv_plan", said: string, comment: string, now: string) {
  const entry = tell(db, actorOf(user), id, comment, said, { after: { at: now, given: said } }, now);
  addEvent(db, user, id, { kind, at: now, detail: said }, entry, now);
}

/** What this person was given of this audit and has not opened yet. */
export const unread = (user: User, line: Pick<AuditLine, "given">) => line.given.filter((g) => g.user_id === user.id && !g.opened_at);
/** They have it before them: the browser says so once the page is on the screen. */
export function openGiven(db: Db, user: User, id: number, now = nowIso()): boolean {
  return tx(db, () => {
    const { changes } = db.prepare("UPDATE au_given SET opened_at = ? WHERE record_id = ? AND user_id = ? AND opened_at IS NULL AND at <= ?").run(now, id, user.id, now);
    if (!changes) return false;
    const r = getRecord(db, id)!;
    audit(db, actorOf(user), { action: "Papers of an audit opened", entity: "audit", ref: r.number, summary: `${user.name} opened what they were given of ${r.number}.` }, now);
    return true;
  });
}

// ── The notice (AU-05) ──

/** The papers an auditor asks for, from what AEGIS knows of the area: its procedures in force, its open CAPAs and what its last audit found. The auditor changes the list as they wish. */
export function papersFor(db: Db, line: Pick<AuditLine, "audit" | "id">): string {
  const { audit: a } = line;
  const sops = a.area_department ? (db.prepare(
    "SELECT d.code, d.title FROM documents d JOIN issues i ON i.document_id = d.id AND i.status = 'effective' WHERE d.department = ? AND d.cancelled = 0 AND d.type = 'SOP' ORDER BY d.code LIMIT 12",
  ).all(a.area_department) as { code: string; title: string }[]) : [];
  const capas = a.area_department ? (db.prepare("SELECT number FROM qa_records WHERE kind = 'capa' AND department = ? AND closed_at IS NULL ORDER BY id LIMIT 12").all(a.area_department) as { number: string }[]) : [];
  const last = db.prepare(
    "SELECT q.number FROM au_audits x JOIN qa_records q ON q.id = x.record_id WHERE x.area_id = ? AND x.record_id <> ? AND EXISTS (SELECT 1 FROM au_events e WHERE e.record_id = x.record_id AND e.kind = 'approved' AND e.struck_at IS NULL) ORDER BY q.id DESC LIMIT 1",
  ).get(a.area_id, line.id) as { number: string } | undefined;
  return [
    ...sops.map((d) => `The records kept under ${d.code}, ${d.title}`),
    capas.length ? `The evidence of the CAPAs still open: ${capas.map((c) => c.number).join(", ")}` : "",
    last ? `What was done about the findings of ${last.number}` : "",
    a.area_kind === "third" ? "The agreement in force with them" : "The training records and the job descriptions of the people who do the work",
  ].filter(Boolean).join("\n");
}

export type NoticeInput = { papers: string; /** How it reached somebody who has no account, such as a third party. */ how: string; independent: boolean };
/**
 * One send: the auditor says that they have no part in the work, the auditee's head has the notice and the list of papers in
 * their own list, and the QPPV is told when it is an audit of pharmacovigilance.
 */
export function sendNotice(db: Db, user: User, id: number, input: NoticeInput, now = nowIso()): { given: string } {
  const { line } = auditing(db, user, id, now);
  if (isInspection(line)) throw new AegisError("The Authority announces an inspection itself.");
  const me = line.team.find((t) => t.user_id === user.id && !t.confirmed_at);
  if (me && !input.independent) throw new AegisError("Please say that you have no part in the work that is audited.");
  const papers = lines(input.papers, "the records asked for", 5, 3000);
  const to = recipientsOf(db, line);
  const head = to.filter((r) => r.part === "head");
  const outside = line.audit.area_kind === "third" || !head.length;
  const how = outside || input.how.trim() ? lines(input.how, "how the notice was sent to them", 5, 500) : "";
  return tx(db, () => {
    if (me) confirmIndependent(db, user, id, me.id, "", null, now);
    const given = head.length ? `AEGIS gave it to ${named(head)}.` : "";
    recordStep(db, user, id, { kind: "notice", at: cairoMinute(now), ref: "", detail: [given, how, `Asked for:\n${papers}`].filter(Boolean).join("\n"), findingId: 0, document: null }, now);
    give(db, user, id, "notice", head, now);
    const pv = to.filter((r) => r.part === "qppv");
    if (pv.length && !line.step("qppv_told")) {
      give(db, user, id, "notice", pv, now);
      step(db, user, id, "qppv_told", `AEGIS told ${named(pv)}.`, "The QPPV was told of the audit", now);
    }
    return { given: named([...head, ...pv]) };
  });
}

// ── What was found in a day (AU-06) ──

export type DayInput = { began: string; present: string; findings: FindingInput[]; at: string; /** It ended that day, or it goes on. */ ended: boolean; endedAt: string; said: string };
/** One page for the day: the opening meeting, every finding and the closing meeting. An audit of several days has a page for each. */
export function recordDay(db: Db, user: User, id: number, input: DayInput, now = nowIso()): { findings: number; critical: number } {
  const { line } = auditing(db, user, id, now);
  const begins = !line.step("opening");
  if (line.step("closing")) throw new AegisError("The closing meeting was held, so its days are over. A finding is written under Findings until the report is finished.");
  if (!begins && !input.findings.length && !input.ended) throw new AegisError("Nothing was written yet: a finding, or that it ended.");
  return tx(db, () => {
    if (begins) recordStep(db, user, id, { kind: "opening", at: input.began, ref: "", detail: input.present, findingId: 0, document: null }, now);
    for (const f of input.findings) addFinding(db, user, id, { ...f, at: input.at || (input.ended ? input.endedAt : cairoMinute(now)) }, now);
    if (input.ended) recordStep(db, user, id, { kind: "closing", at: input.endedAt, ref: "", detail: input.said, findingId: 0, document: null }, now);
    return { findings: input.findings.length, critical: input.findings.filter((f) => f.grade === "critical").length };
  });
}

// ── The report (AU-07) ──

/** What the report says before anybody writes a line: AEGIS puts it together from what was recorded. */
export function reportFacts(line: AuditLine): [string, string][] {
  const { audit: a, team, standing: found, step: at } = line;
  const day = (kind: "notice" | "opening" | "closing") => (at(kind) ? showDate(cairoDay(at(kind)!.at)) : "Not yet");
  const grades = (Object.keys(GRADES) as (keyof typeof GRADES)[]).map((g) => [g, found.filter((f) => f.grade === g)] as const).filter(([, f]) => f.length);
  return [
    ["Audited", a.area],
    ["Scope and objectives", a.objectives],
    ["Measured against", a.criteria],
    ...(team.length ? [["Audited by", team.map((t) => `${t.name}${t.lead ? ", who led it" : ""}`).join("; ")] as [string, string]] : []),
    ["Notice, first day, last day", [...(isInspection(line) ? [] : [day("notice")]), day("opening"), day("closing")].join("; ")],
    ["Findings", grades.length ? grades.map(([g, f]) => `${f.length} ${GRADES[g].toLowerCase()} (${f.map(shortName).join(", ")})`).join("; ") : "None"],
  ];
}

export type ReportInput = { sampled: string; outcome: string; at: string; ref: string; untilOn: string; document: DocumentInput | null };
/** The auditor writes the conclusion and sends it: the report is written, finished and locked at once, and waits for a Quality Approver. */
export function sendReport(db: Db, user: User, id: number, input: ReportInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  tx(db, () => {
    if (input.sampled.trim() !== line.audit.sampled.trim() || input.outcome.trim() !== line.audit.outcome.trim()) saveReport(db, user, id, { sampled: input.sampled, outcome: input.outcome }, now);
    finishReport(db, user, id, { at: input.at || cairoMinute(now), ref: input.ref, untilOn: input.untilOn, document: input.document }, now);
  });
}

/**
 * The approval sends it (AU-14). At that moment the auditee's head, the management responsible, the Chief Executive Officer
 * and, for pharmacovigilance, the QPPV each have the report in AEGIS, and AEGIS keeps who was given it and when they opened
 * it. Whoever has no account in AEGIS is still told by hand, and the audit says so.
 */
export function approveAndGive(db: Db, user: User, id: number, input: { ceo: string }, now = nowIso()): { given: string } {
  return tx(db, () => {
    approveReport(db, user, id, input, now);
    const { line } = open(db, user, id, now);
    const to = recipientsOf(db, line);
    if (!to.some((r) => r.part === "head")) return { given: "" };
    give(db, user, id, "report", to, now);
    const pv = to.filter((r) => r.part === "qppv");
    step(db, user, id, "sent", `AEGIS gave it to ${named(to.filter((r) => r.part !== "qppv"))} when it was approved.`, "The report was given to those it is for", now);
    if (pv.length) step(db, user, id, "qppv_report", `AEGIS gave it to ${named(pv)} when it was approved.`, "The report was given to the QPPV", now);
    return { given: named(to) };
  });
}

// ── The answer, and its plan (AU-08, AU-15) ──

export type OfferInput = { text: string; proof: string; ownerId: number; dueOn: string };
/** The head of the area answers once: the cause, what else it may affect, and what is done, by whom and by when. */
export function answerWithPlan(db: Db, user: User, id: number, findingId: number, input: AnswerInput & { offers: OfferInput[] }, reason = "", now = nowIso()) {
  const { line } = open(db, user, id, now);
  const f = standing(line, findingId);
  if (f.accepted) throw new AegisError(`The answer was accepted, and is the plan of ${f.accepted.capa}. It is changed there.`);
  const today = cairoDay(now);
  if (f.grade !== "recommendation" && !capaReady(f) && !input.offers.length) throw new AegisError("Please say what is done about it: at least one action, who does it and by when.");
  const offers = input.offers.map((o) => {
    const text = lines(o.text, "what is done", 5, 1000);
    if (!isDay(o.dueOn) || o.dueOn < today) throw new AegisError(`Please give the day by which it is done, from today on: ${text.slice(0, 60)}`);
    return { text, proof: lines(o.proof, "what will show that it was done", 3, 500), owner: worker(db, o.ownerId, "who does it"), dueOn: o.dueOn };
  });
  const same = !!f.answered_at && input.cause.trim() === f.cause && input.impact.trim() === f.impact;
  const as = (o: { text: string; proof: string; owner: string; due: string }[]) => JSON.stringify(o);
  if (same && as(offers.map((o) => ({ text: o.text, proof: o.proof, owner: o.owner.name, due: o.dueOn }))) === as(f.offers.map((o) => ({ text: o.text, proof: o.proof, owner: o.owner, due: o.due_on })))) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    if (!same) answerFinding(db, user, id, findingId, { ...input, at: input.at || cairoMinute(now) }, reason, now);
    if (!offers.length) return;
    const { n } = db.prepare("SELECT COALESCE(MAX(round), 0) + 1 AS n FROM au_offers WHERE finding_id = ?").get(f.id) as { n: number };
    for (const o of offers) db.prepare("INSERT INTO au_offers (finding_id, round, text, proof, owner_id, due_on, at, by_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(f.id, n, o.text, o.proof, o.owner.id, o.dueOn, now, user.id);
    tell(db, actorOf(user), id, `What is done about ${shortName(f)}`, offers.map((o) => `${o.text} ${o.owner.name}, by ${showDate(o.dueOn)}.`).join(" "), { after: { finding: shortName(f), actions: offers.map((o) => ({ action: o.text, evidence: o.proof, owner: o.owner.name, due: o.dueOn })) } }, now);
  });
}

function judging(db: Db, user: User, id: number, findingId: number, now: string): { line: AuditLine; f: Finding } {
  const { line } = open(db, user, id, now);
  const f = standing(line, findingId);
  if (!mayCheck(db, user, line, f)) throw new AegisError("An answer is read by the auditors, or by Quality when they have no part in the work. Whoever wrote it, or heads what was audited, never accepts it.");
  if (!toAccept(f)) throw new AegisError(f.accepted ? "That answer is accepted already." : !f.answered_at ? "It is not answered yet." : "No answer that says what is done waits for you there.");
  return { line, f };
}

/** It goes back to the head of the area, who reads why. What was answered stays in the journal, and its day does not move. */
export function returnAnswer(db: Db, user: User, id: number, findingId: number, reason: string, now = nowIso()) {
  const { f } = judging(db, user, id, findingId, now);
  const why = lines(reason, "what is missing in it", 5, 2000);
  tx(db, () => {
    db.prepare("INSERT INTO au_replies (finding_id, accepted, reason, at, by_id) VALUES (?, 0, ?, ?, ?)").run(f.id, why, now, user.id);
    db.prepare("UPDATE au_findings SET answered_at = NULL, answered_by = NULL WHERE id = ?").run(f.id);
    tell(db, actorOf(user), id, `The answer to ${shortName(f)} was sent back`, why, { before: { cause: f.cause, impact: f.impact, answeredBy: f.answered_by }, reason: why }, now);
  });
}

const sourceOf = (line: AuditLine): Source => (isInspection(line) ? "inspection" : line.audit.pv ? "pv" : line.audit.area_kind === "third" ? "supplier_audit" : "internal_audit");
/** What the CAPA of a finding is called: the ones that look like it are found by the same words before it is opened. */
export const capaTitle = (line: AuditLine, f: Finding) => (f.text.length <= 200 && !f.text.includes("\n") ? f.text : `Finding ${findingName(line.number, f)}: ${line.audit.area}`.slice(0, 200));
/** The auditor accepts it, and that opens its CAPA with the cause and the actions of the answer. A Quality Approver still approves the plan. */
export function acceptAnswer(db: Db, user: User, id: number, findingId: number, now = nowIso(), alike: readonly string[] = []): { capa: string } {
  const { line, f } = judging(db, user, id, findingId, now);
  const { audit: a } = line;
  const ref = findingName(line.number, f);
  const wrote = getUser(db, f.answered_id!)!;
  const head = a.auditee_id ? getUser(db, a.auditee_id) : null;
  return tx(db, () => {
    const capaId = openAnsweredCapa(db, user, {
      title: capaTitle(line, f), details: [f.text, `Evidence: ${f.evidence}`, f.requirement ? `It breaks: ${f.requirement}` : "", f.impact ? `What else it may affect: ${f.impact}` : ""].filter(Boolean).join("\n\n"),
      touches: "", department: a.area_department ?? line.department, site: line.site, ownRef: "", ownerId: active(head) ? head.id : f.offers[0].owner_id, issueId: null, source: sourceOf(line), sourceRef: ref, foundOn: cairoDay(f.found_at),
      priority: f.grade, priorityReason: `The finding is ${GRADES[f.grade].toLowerCase()}, and its CAPA is never the lighter of the two.`, number: "", psmfNote: !!a.pv && f.grade !== "minor", different: alike,
    }, { cause: f.cause, by: { id: wrote.id, name: wrote.name }, ref, actions: f.offers }, cairoDay(now));
    const capa = getRecord(db, capaId)!.number;
    db.prepare("INSERT INTO au_replies (finding_id, accepted, capa_id, at, by_id) VALUES (?, 1, ?, ?, ?)").run(f.id, capaId, now, user.id);
    tell(db, actorOf(user), id, `The answer to ${shortName(f)} was accepted`, `${capa} is opened with its cause and its actions.`, { after: { finding: shortName(f), capa } }, now);
    const after = open(db, user, id, now).line;
    const pv = a.pv && !after.step("qppv_plan") && after.step("sent") && after.standing.every((x) => x.grade === "recommendation" || capaReady(x)) ? qppvOf(db).map((u) => ({ user: u, part: "qppv" as const })) : [];
    if (pv.length) {
      give(db, user, id, "plans", pv, now);
      step(db, user, id, "qppv_plan", `AEGIS gave ${named(pv)} every answer that was accepted, with its CAPA.`, "The CAPA plans were given to the QPPV", now);
    }
    return { capa };
  });
}

// ── The end (AU-09) ──

/** What is left is only to read the evidence: a Quality Approver who had no part may do it and close, with one signature. */
export const mayEnd = (db: Db, user: User, line: AuditLine) => {
  const left = line.duties.filter((d) => !d.done && d.key !== "close");
  return left.length > 0 && left.every((d) => d.key.startsWith("check:")) && line.standing.filter((f) => !f.closed_at).every((f) => mayCheck(db, user, line, f));
};
export function endAudit(db: Db, user: User, id: number, input: { notes: Record<number, string>; conclusion: string }, now = nowIso()) {
  const sign = signature(db, user);
  const { line } = open(db, user, id, now);
  if (!mayEnd(db, user, line)) throw new AegisError("It is not only its evidence that is left, or you answered it or head what was audited.");
  tx(db, () => {
    for (const f of line.standing.filter((x) => !x.closed_at)) closeFinding(db, user, id, f.id, { note: input.notes[f.id] ?? "", document: null }, now);
    closeAudit(db, user, id, input.conclusion, now);
    sign("audit", line.number, `the evidence of its findings checked, and closure of ${line.number}`);
  });
}
