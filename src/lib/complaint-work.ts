import { signature } from "./signature.ts";
import { AegisError, audit, requireReason } from "./audit.ts";
import { draftedAfter, draftedSaid, withDrafted } from "./claude-draft.ts";
import {
  answersAgain, asksPv, CHANNELS, CLASSES, classesOf, closeMissing, COMPLAINERS, complaintLine, decisionsOf, DEFECTS, FINDING_KEYS, FINDINGS, findingsMissing, KINDS, listComplaints, mayInvestigate, mayWriteStep, RECALLING, reviewOf, SAFETY, SAMPLES, stepLabel, stepOpen, STEPS, STOCK,
  type Complaint, type ComplaintEvent, type ComplaintLine, type Findings, type StepKind,
} from "./complaint.ts";
import { mayWrite, readyDocument, type DocumentInput } from "./issue-manager.ts";
import { lines, oneOf, words, worker } from "./issue-setup.ts";
import { PARTS, expiryOf, moment, short } from "./quality-steps.ts";
import {
  addRecord, approverOf, checkRecord, endRecord, getRecord, isEnded, isQuality, keepEvidence, keptNumber, nextNumber, openRecordFor, recordByNumber, runs, setState, STATES, tell, tellIssue, type FromReport, type QaRecord, type RecordInput,
} from "./quality-record.ts";
import { saidThere } from "./report.ts";
import { ANSWERS, answersOf, askSafety, pvPeople, pvSignsIn, writeStep } from "./safety.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, isDay, nowIso, showDate, showTime } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";

/** Everything that changes a complaint (CP-01 to CP-08). Each checks the person, the stage and the time, then writes the journal and the audit record with the change. */

/** The complaint, when this person may work on it now. */
function open(db: Db, user: User, id: number, now: string): { r: QaRecord; line: ComplaintLine } {
  const r = openRecordFor(db, user, "complaint", id);
  return { r, line: complaintLine(db, r, now) };
}
const logged = (line: ComplaintLine) => {
  if (!line.complaint.logged_at) throw new AegisError("Quality has not logged it yet.");
};

// ── Passing one on, and logging it (CP-01, CP-02) ──

export type FactsInput = {
  channel: string; fromKind: string; fromName: string; fromContact: string; product: string; strength: string; batch: string; expiry: string; maker: string; found: string; safety: string; safetyDetail: string; sample: string; urgent: boolean;
};
/** When it was received and by whom. Quality writes one that somebody else heard, or that a paper log already holds. */
export type ComplaintInput = Omit<RecordInput, "touches" | "department" | "site"> & FactsInput & { receivedAt: string; receiverId: number; passedAt: string; number: string };
const LABELS = { details: "the problem, in their words", owner: "who follows it to its end" };

function checkFacts(input: FactsInput) {
  const safety = oneOf(input.safety, SAFETY, "whether anybody was harmed, or the product did not work");
  return {
    channel: oneOf(input.channel, CHANNELS, "how it reached you"), from: oneOf(input.fromKind, COMPLAINERS, "who complains"), name: short(input.fromName, "their name"), contact: short(input.fromContact, "how to reach them"), product: words(input.product, "the product", 2, 200),
    strength: short(input.strength, "the strength"), batch: short(input.batch, "the batch number", 120), expiry: expiryOf(input.expiry), maker: short(input.maker, "the manufacturer"), found: short(input.found, "where and when it was found", 500),
    safety, safetyDetail: safety === "none" ? "" : lines(input.safetyDetail, "what happened to the person, without their name", 5, 2000), sample: oneOf(input.sample, SAMPLES, "whether there is a sample"), urgent: input.urgent ? 1 : 0,
  };
}
type Facts = ReturnType<typeof checkFacts>;
const factsSaid = (c: Facts) => ({
  product: [c.product, c.strength].filter(Boolean).join(", "), batch: c.batch, expiry: c.expiry, manufacturer: c.maker, from: COMPLAINERS[c.from], name: c.name, contact: c.contact, channel: CHANNELS[c.channel], found: c.found, safety: SAFETY[c.safety], safetyDetail: c.safetyDetail,
  sample: SAMPLES[c.sample], urgent: !!c.urgent,
});
/** RP-02: what the report holds of the person is not said a second time in the audit trail. */
const quiet = <T extends { details: string; contact: string; safetyDetail: string }>(x: T, there: (text: string) => string): T => ({ ...x, details: there(x.details), contact: there(x.contact), safetyDetail: there(x.safetyDetail) });
const oldFacts = (c: Complaint): Facts => ({
  channel: c.channel, from: c.from_kind, name: c.from_name, contact: c.from_contact, product: c.product, strength: c.strength, batch: c.batch, expiry: c.expiry, maker: c.maker, found: c.found, safety: c.safety, safetyDetail: c.safety_detail, sample: c.sample, urgent: c.urgent,
});
const asRecord = (input: Pick<ComplaintInput, "title" | "details" | "ownRef" | "ownerId" | "issueId">): RecordInput => ({ ...input, touches: "", department: "QA", site: "" });

/**
 * Anybody who works at Sato passes a complaint on, and owns it until Quality logs it. Quality logs its own at once. One that
 * Quality sorts out of a report (`from`) was received by whoever reported it, when they sent it (RP-04).
 */
export function openComplaint(db: Db, user: User, input: ComplaintInput, now = nowIso(), from: FromReport | null = null): number {
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  const quality = isQuality(user);
  const row = checkRecord(db, user, asRecord({ ...input, ownerId: quality ? input.ownerId : user.id, issueId: quality ? input.issueId : null }), LABELS);
  const c = checkFacts(input);
  const receivedAt = from?.at ?? moment(input.receivedAt, "its receipt", now);
  const receiver = from?.by ?? (quality && input.receiverId && input.receiverId !== user.id ? worker(db, input.receiverId, "who received it") : user);
  const passedAt = from?.at ?? (quality && input.passedAt ? moment(input.passedAt, "its arrival at Quality", now, receivedAt) : now);
  const openedAt = from?.at ?? now;
  const number = quality && input.number.trim() ? keptNumber(db, input.number, /^CMP-\d{4}-\d{3}$/, "CMP-2026-001") : nextNumber(db, "complaint", cairoDay(openedAt));
  return tx(db, () => {
    const id = addRecord(db, from?.by ?? user, "complaint", number, quality ? "classify" : "received", row, cairoDay(openedAt), openedAt);
    db.prepare(
      `INSERT INTO cp_complaints (record_id, received_at, receiver_id, passed_at, channel, from_kind, from_name, from_contact, product, strength, batch, expiry, maker, found, safety, safety_detail, sample, urgent, logged_at, logged_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, receivedAt, receiver.id, passedAt > receivedAt ? passedAt : receivedAt, c.channel, c.from, c.name, c.contact, c.product, c.strength, c.batch, c.expiry, c.maker, c.found, c.safety, c.safetyDetail, c.sample, c.urgent, quality ? now : null, quality ? user.id : null,
    );
    tell(db, actorOf(user), id, quality ? "Complaint logged" : "Complaint passed to Quality", `${c.product}. ${row.title}. Received by ${receiver.name}, ${showTime(receivedAt)}.`, {
      after: { ...quiet({ title: row.title, details: row.details, receivedAt, receivedBy: receiver.name, ...factsSaid(c) }, (text) => (from && text ? `As ${from.number} says.` : text)), ...(quality ? { owner: row.owner.name } : {}), ...(from ? { report: from.number } : {}) },
    }, now);
    // One that a report became is asked about there, when it is sorted.
    if (c.safety !== "none" && !from) askSafety(db, { record: id }, number, "complaint", now);
    tellIssue(db, user, row.issueId, `${number} opened for this issue`, now);
    return id;
  });
}

function saveFacts(db: Db, id: number, row: ReturnType<typeof checkRecord>, c: Facts) {
  db.prepare("UPDATE qa_records SET title = ?, details = ?, own_ref = ? WHERE id = ?").run(row.title, row.details, row.ownRef, id);
  db.prepare("UPDATE cp_complaints SET channel = ?, from_kind = ?, from_name = ?, from_contact = ?, product = ?, strength = ?, batch = ?, expiry = ?, maker = ?, found = ?, safety = ?, safety_detail = ?, sample = ?, urgent = ? WHERE record_id = ?").run(
    c.channel, c.from, c.name, c.contact, c.product, c.strength, c.batch, c.expiry, c.maker, c.found, c.safety, c.safetyDetail, c.sample, c.urgent, id,
  );
}
type EditInput = Pick<ComplaintInput, "title" | "details" | "ownRef" | "ownerId"> & FactsInput;

/** CP-02: Quality reads what was passed on, completes it, and names who follows it to its end. */
export function logComplaint(db: Db, user: User, id: number, input: EditInput, now = nowIso()) {
  assertCan(user, "manageIssues");
  const { r, line } = open(db, user, id, now);
  if (line.complaint.logged_at) throw new AegisError(`${r.number} is already logged.`);
  const row = checkRecord(db, user, asRecord({ ...input, issueId: r.issue_id }), LABELS);
  const c = checkFacts(input);
  tx(db, () => {
    saveFacts(db, id, row, c);
    db.prepare("UPDATE cp_complaints SET logged_at = ?, logged_by = ? WHERE record_id = ?").run(now, user.id, id);
    db.prepare("UPDATE qa_records SET owner_id = ? WHERE id = ?").run(row.owner.id, id);
    tell(db, actorOf(user), id, "Complaint logged", `${row.owner.name} follows it to its end.`, { state: "classify", before: { title: r.title, details: r.details, ...factsSaid(oldFacts(line.complaint)) }, after: { title: row.title, details: row.details, ...factsSaid(c), owner: row.owner.name } }, now);
    if (c.safety !== "none") askSafety(db, { record: id }, r.number, "complaint", now);
    settle(db, id, now);
  });
}

/** Corrects what it says until it is decided on. What a decision stood on is never rewritten. */
export function editComplaint(db: Db, user: User, id: number, input: EditInput, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  logged(line);
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, corrects the facts.");
  if (line.decision) throw new AegisError("It was decided on these facts, so they are never rewritten. Write what is new in the journal.");
  const why = requireReason(reason);
  const row = checkRecord(db, user, asRecord({ ...input, ownerId: r.owner_id, issueId: r.issue_id }), LABELS, r);
  const c = checkFacts(input);
  const before = { title: r.title, details: r.details, reference: r.own_ref, ...factsSaid(oldFacts(line.complaint)) };
  const after = { title: row.title, details: row.details, reference: row.ownRef, ...factsSaid(c) };
  if (JSON.stringify(before) === JSON.stringify(after)) throw new AegisError("Nothing was changed.");
  const there = saidThere(db, id);
  if (line.complaint.safety !== "none" && c.safety === "none" && line.step("pv_told")) throw new AegisError("Pharmacovigilance was already told of it. Write its answer instead.");
  tx(db, () => {
    saveFacts(db, id, row, c);
    tell(db, actorOf(user), id, "Facts corrected", why, { before: quiet(before, there), after: quiet(after, there), reason: why }, now);
    if (c.safety !== "none") askSafety(db, { record: id }, r.number, "complaint", now);
    settle(db, id, now);
  });
}

// ── Its class (CP-03) ──

export type ClassifyInput = { defect: string; class: string; reason: string; hold: string; authority: string; authorityWhy: string; at: string };

export function classify(db: Db, user: User, id: number, input: ClassifyInput, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  logged(line);
  approverOf(user, r, "classifies it");
  if (line.decision) throw new AegisError("It is decided, so its class stays as it is.");
  const defect = oneOf(input.defect, DEFECTS, "what is wrong");
  const kind = DEFECTS[defect].kind;
  const cls = oneOf(input.class, CLASSES, "its class");
  if (kind === "falsified" && cls !== "critical") throw new AegisError("Every suspected falsified product is critical.");
  const why = lines(input.reason, "why it is in this class", 5, 2000);
  const yes = (v: string, what: string) => {
    if (v !== "yes" && v !== "no") throw new AegisError(`Please say ${what}.`);
    return v === "yes";
  };
  const hold = yes(input.hold, "whether stock is held");
  const authority = yes(input.authority, "whether the Authority is told");
  if (!authority && cls === "critical") throw new AegisError("The Authority is told of every critical complaint.");
  const authorityWhy = authority ? "" : lines(input.authorityWhy, "why the Authority is not told", 5, 1000);
  const at = moment(input.at, "the classification", now, line.class?.at ?? line.complaint.received_at);
  const was = line.class;
  tx(db, () => {
    db.prepare("INSERT INTO cp_classes (record_id, no, kind, defect, class, reason, hold, authority, authority_why, at, by_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, classesOf(db, id).length + 1, kind, defect, cls, why, hold ? 1 : 0, authority ? 1 : 0, authorityWhy, at, user.id, now);
    const said = (x: { kind: keyof typeof KINDS; defect: keyof typeof DEFECTS; class: keyof typeof CLASSES; hold: unknown; authority: unknown }) => ({ kind: KINDS[x.kind], defect: DEFECTS[x.defect].label, class: CLASSES[x.class], stockHeld: !!x.hold, authorityTold: !!x.authority });
    tell(db, actorOf(user), id, was ? `Classified again: ${CLASSES[cls]}` : `Classified: ${CLASSES[cls]}`, `${KINDS[kind]}: ${DEFECTS[defect].label.toLowerCase()}. ${why} ${hold ? "Stock is held." : "No stock is held."} ${authority ? "The Authority is told." : `The Authority is not told: ${authorityWhy}`}`, {
      before: was ? said(was) : undefined, after: { ...said({ kind, defect, class: cls, hold, authority }), at }, reason: why,
    }, now);
    settle(db, id, now);
  });
}

// ── The steps (CP-04) ──

/**
 * `drafted` is the model when Claude drafted what the answer to the complainant says (GEN-11). `answer` is which of the three
 * answers Pharmacovigilance gave, when Quality writes it for them (RP-06).
 */
export type StepInput = { kind: string; at: string; ref: string; detail: string; untilOn: string; document: DocumentInput | null; drafted?: string | null; answer?: string };

export function recordStep(db: Db, user: User, id: number, input: StepInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  const kind = oneOf(input.kind, STEPS, "what was done") as StepKind;
  const s = STEPS[kind];
  if (!mayWriteStep(user, line, kind)) throw new AegisError(`That step is written by its owner, Quality or ${PARTS[s.part]}.`);
  if (!stepOpen(line, kind)) {
    if (!s.many && line.step(kind)) throw new AegisError("That is already written. If it is wrong, strike it out first, with the reason.");
    throw new AegisError(s.after && !line.step(s.after) ? `Something comes before it: ${stepLabel(s.after).charAt(0).toLowerCase()}${stepLabel(s.after).slice(1)}.` : "That step cannot be written at this stage.");
  }
  // RP-06: the answer is theirs alone. Quality writes it for them only while nobody of Pharmacovigilance can sign in.
  if (kind === "pv_answer" && line.asked && pvSignsIn(pvPeople(db))) throw new AegisError("AEGIS asked Pharmacovigilance, and only Pharmacovigilance answers. The answer is written here by itself.");
  const before = { start: line.complaint.received_at, log: line.complaint.received_at, class: line.complaint.received_at, report: line.step("report")?.at, decision: line.decision?.at }[s.from];
  // Their answer stands for all the harm that was told, so it comes after the last of it.
  const told = s.after ? line.step(s.after)?.at : undefined;
  const at = moment(input.at, "this step", now, (kind === "pv_answer" && line.asked && [told ?? "", line.asked.harm_at].sort()[1]) || told || before);
  const ref = kind === "pv_answer" && line.asked ? ANSWERS[oneOf(input.answer ?? "", ANSWERS, "what Pharmacovigilance answered")] : s.ref ? words(input.ref, s.ref.charAt(0).toLowerCase() + s.ref.slice(1), 2, 200) : "";
  const detail = s.detail && (s.asks || input.detail.trim()) ? lines(input.detail, s.detail.charAt(0).toLowerCase() + s.detail.slice(1), 2, 4000) : "";
  if (s.until && (!isDay(input.untilOn) || input.untilOn <= cairoDay(now))) throw new AegisError("Please give the new date, after today.");
  const until = s.until ? input.untilOn : null;
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    const drafted = kind === "replied" && detail ? input.drafted ?? null : null;
    const entry = tell(db, actorOf(user), id, s.label, withDrafted([showTime(at), ref, detail, until ? `New date: ${showDate(until)}` : ""].filter(Boolean).join(". "), drafted, user, "what the answer says"), { after: { at, ...(ref ? { reference: ref } : {}), ...(detail ? { detail } : {}), ...(until ? { until } : {}), ...(doc ? { document: doc.title } : {}), ...draftedAfter(drafted) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    if (answersAgain(line, kind)) strikeAnswer(db, user, id, now);
    addEvent(db, user, id, { kind, at, ref, detail, until }, entry, now);
    // They were told by somebody, so nobody has to call them about it again. A form writes whole minutes: it stands to the end of that minute.
    if (kind === "pv_told" && line.asked?.unheard_at) writeStep(db, line.asked.id, "called", user.id, nowIso(Math.min(Date.parse(at) + 59_999, Date.parse(now))), "Pharmacovigilance");
    settle(db, id, now);
  });
}

/**
 * RP-06: what Pharmacovigilance did on its own question is written on the complaint too, inside that change: that it was
 * told, and what it answered. A later answer strikes the earlier one out, which stays in sight. An ended complaint keeps
 * what it said; the question itself has the rest.
 */
export function writePvStep(db: Db, user: User, id: number, kind: "pv_told" | "pv_answer", at: string, detail: string, now: string, ref = "") {
  const r = getRecord(db, id) as QaRecord;
  if (r.kind !== "complaint" || isEnded(r)) return;
  const had = db.prepare("SELECT id, at FROM cp_events WHERE record_id = ? AND kind = ? AND struck_at IS NULL").all(id, kind) as { id: number; at: string }[];
  if (kind === "pv_told" && had.length) return;
  if (kind === "pv_answer") writePvStep(db, user, id, "pv_told", at, "", now);
  if (kind === "pv_answer") strikeAnswer(db, user, id, now);
  const entry = tell(db, actorOf(user), id, STEPS[kind].label, [showTime(at), ref, detail].filter(Boolean).join(". "), { after: { at, ...(ref ? { answer: ref } : {}), ...(detail ? { detail } : {}) } }, now);
  addEvent(db, user, id, { kind, at, ref, detail }, entry, now);
  settle(db, id, now);
}

const strikeAnswer = (db: Db, user: User, id: number, now: string) =>
  db.prepare("UPDATE cp_events SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE record_id = ? AND kind = 'pv_answer' AND struck_at IS NULL").run(now, user.id, "Pharmacovigilance answered again.", id);

function addEvent(db: Db, user: User, id: number, e: { kind: string; at: string; ref?: string; detail?: string; until?: string | null }, entry: number, now: string) {
  db.prepare("INSERT INTO cp_events (record_id, kind, at, ref, detail, until_on, by_id, recorded_at, journal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, e.kind, e.at, e.ref ?? "", e.detail ?? "", e.until ?? null, user.id, now, entry);
}

/**
 * RP-06: once AEGIS asked Pharmacovigilance, that they were told and what they signed stand on their own question, and a
 * complaint never says otherwise. Why such a step is not struck out, or null.
 */
export function pvStays(db: Db, line: Pick<ComplaintLine, "asked">, e: Pick<ComplaintEvent, "kind" | "at">): string | null {
  if (line.asked && e.kind === "pv_told") return "AEGIS asked Pharmacovigilance, and that they were told stands on their question. It stays here too.";
  if (line.asked && e.kind === "pv_answer" && answersOf(db, line.asked.id).some((a) => a.at === e.at)) return "Pharmacovigilance signed that answer, so it stays. Only they answer again.";
  return null;
}

/** A step written by mistake is struck out and stays in sight. What stands on it goes first. */
export function strikeStep(db: Db, user: User, id: number, eventId: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  const e = line.events.find((x) => x.id === eventId);
  if (!e || e.struck_at) throw new AegisError("That step is not in the record, or is already struck out.");
  if (e.kind === "covered") approverOf(user, r, "takes that back");
  else if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, strikes out a step.");
  if (e.kind === "report" && line.decision) throw new AegisError("It was decided on that report, so the report stays.");
  const stays = pvStays(db, line, e);
  if (stays) throw new AegisError(stays);
  const stands = (Object.keys(STEPS) as StepKind[]).find((k) => (STEPS[k].after === e.kind || (e.kind === "replied" && k === "sample_ended") || (e.kind === "report" && STEPS[k].from === "report")) && line.step(k));
  if (stands) throw new AegisError(`"${STEPS[stands].label}" stands on it. Strike that out first.`);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE cp_events SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE id = ?").run(now, user.id, why, e.id);
    tell(db, actorOf(user), id, "Step struck out", `${stepLabel(e.kind)}, ${showTime(e.at)}. ${why}`, { before: { step: stepLabel(e.kind), at: e.at }, reason: why }, now);
    settle(db, id, now);
  });
}

// ── The investigation (CP-05) ──

export function saveFindings(db: Db, user: User, id: number, answers: Record<string, string>, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayInvestigate(user, line)) throw new AegisError("The investigation is written by its owner, Quality, Toll Manufacturing, the store and Pharmacovigilance.");
  if (!line.class) throw new AegisError("It is classified first.");
  if (line.step("report")) throw new AegisError("The investigation is finished, so it is locked.");
  const next: Findings = {};
  for (const key of FINDING_KEYS) if (answers[key]?.trim()) next[key] = lines(answers[key], `the answer to "${FINDINGS[key]}"`, 2, 4000);
  if (JSON.stringify(next) === JSON.stringify(line.complaint.findings)) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE cp_complaints SET findings = ? WHERE record_id = ?").run(JSON.stringify(next), id);
    const left = FINDING_KEYS.length - Object.keys(next).length;
    tell(db, actorOf(user), id, "Investigation written", left ? `${left} of its ${FINDING_KEYS.length} parts still to write.` : "Every part is written.", { before: line.complaint.findings, after: next }, now);
  });
}

/** The report is finished: it is locked, and the days to decide begin. */
export function finishReport(db: Db, user: User, id: number, input: { at: string; document: DocumentInput | null }, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayInvestigate(user, line)) throw new AegisError("The investigation is written by its owner, Quality, Toll Manufacturing, the store and Pharmacovigilance.");
  if (!line.class) throw new AegisError("It is classified first.");
  if (line.step("report")) throw new AegisError("The investigation is already finished.");
  const missing = findingsMissing(line.complaint);
  if (missing.length) throw new AegisError(`The investigation still needs: ${missing.join("; ")}.`);
  const at = moment(input.at, "the report", now, line.complaint.received_at);
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, stepLabel("report"), `${showTime(at)}. ${line.complaint.findings.cause}`, { after: { at, ...line.complaint.findings, ...(doc ? { document: doc.title } : {}) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    addEvent(db, user, id, { kind: "report", at }, entry, now);
    settle(db, id, now);
  });
}

// ── The decision and the end (CP-06, CP-07) ──

export type DecideInput = { justified: string; reason: string; stock: string; recall: string; ceo: string; at: string };

export function decideComplaint(db: Db, user: User, id: number, input: DecideInput, now = nowIso()) {
  const sign = signature(db, user);
  const { r, line } = open(db, user, id, now);
  sign(r.kind, r.number, `decision on the complaint ${r.number}`);
  approverOf(user, r, "decides it");
  const report = line.step("report");
  if (!report || !line.class) throw new AegisError("It is decided when its investigation is finished.");
  if (line.step("replied")) throw new AegisError("The complainant was already answered, so the decision stays.");
  if (input.justified !== "yes" && input.justified !== "no") throw new AegisError("Please say whether the complaint is justified.");
  const justified = input.justified === "yes";
  const why = lines(input.reason, "why", 5, 4000);
  const stock = oneOf(input.stock, STOCK, "what happens to the stock");
  if (line.held && stock === "none") throw new AegisError("Stock is held. Please decide what happens to it.");
  if (!line.held && stock !== "none") throw new AegisError("No stock is held for this complaint, so there is none to decide on.");
  if (justified && line.class.kind === "falsified" && stock === "release") throw new AegisError("A falsified product never returns to the market.");
  const recall = oneOf(input.recall, RECALLING, "whether it is recalled");
  if (justified && line.class.class === "critical" && recall === "not_needed") throw new AegisError("For a critical complaint that is justified, a recall is considered with the Chief Executive Officer.");
  if (recall === "recall" && !justified) throw new AegisError("A recall stands on a complaint that is justified.");
  if (recall === "recall" && stock === "release") throw new AegisError("Stock is not released while its batch is recalled.");
  const ceo = recall === "not_needed" ? "" : words(input.ceo, "the name of the Chief Executive Officer, who decides on a recall with you", 3, 100);
  const at = moment(input.at, "the decision", now, line.decision?.at ?? report.at);
  const was = line.decision;
  tx(db, () => {
    db.prepare("INSERT INTO cp_decisions (record_id, no, justified, reason, stock, recall, ceo, at, by_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, decisionsOf(db, id).length + 1, justified ? 1 : 0, why, stock, recall, ceo, at, user.id, now);
    tell(db, actorOf(user), id, `Decided${was ? " again" : ""}: ${justified ? "justified" : "not justified"}`, `${why} ${stock === "none" ? "" : `The held stock: ${STOCK[stock].toLowerCase()}. `}${recall === "not_needed" ? "" : `A recall: ${recall === "recall" ? "yes" : "considered, and not needed"}, with ${ceo}. `}${showTime(at)}.`, {
      before: was ? { justified: !!was.justified, stock: STOCK[was.stock], recall: RECALLING[was.recall] } : undefined, after: { justified, stock: STOCK[stock], recall: RECALLING[recall], ...(ceo ? { with: ceo } : {}), at }, reason: why,
    }, now);
    settle(db, id, now);
  });
}

/** A CAPA that is already open for the same cause may cover this complaint too. A Quality Approver says so, and why. */
export function coverByCapa(db: Db, user: User, id: number, number: string, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "says so");
  if (!line.capaFor) throw new AegisError("It needs no CAPA.");
  if (line.capas.length || line.step("covered")) throw new AegisError("Its CAPA is already there.");
  const capa = number.trim() ? recordByNumber(db, number) : null;
  if (!capa || capa.kind !== "capa") throw new AegisError("Please write the number of a CAPA in the log, such as CAPA-2026-001.");
  if (isEnded(capa)) throw new AegisError(`${capa.number} is ${STATES[capa.state].toLowerCase()}. Only an open CAPA covers another complaint.`);
  const why = lines(reason, "why it covers this complaint", 5, 2000);
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, `${capa.number} covers it`, why, { after: { capa: capa.number }, reason: why }, now);
    addEvent(db, user, id, { kind: "covered", at: now, ref: capa.number, detail: why }, entry, now);
    tell(db, actorOf(user), capa.id, `It covers ${r.number} too`, why, { after: { complaint: r.number } }, now);
    settle(db, id, now);
  });
}

/** The stage follows what is written, both ways: a step struck out takes the complaint back to where it is. */
function settle(db: Db, id: number, now: string) {
  const r = getRecord(db, id) as QaRecord;
  if (isEnded(r)) return;
  const { state } = complaintLine(db, r, now);
  if (state !== r.state) setState(db, id, state);
}

/** `drafted` is the model when Claude drafted the conclusion (GEN-11). */
export function closeComplaint(db: Db, user: User, id: number, conclusion: string, now = nowIso(), drafted: string | null = null) {
  const sign = signature(db, user);
  const { r, line } = open(db, user, id, now);
  sign(r.kind, r.number, `closure of ${r.number}`);
  approverOf(user, r, "closes it");
  const missing = closeMissing(line);
  if (missing.length || !line.decision) throw new AegisError(`Still missing: ${missing.join("; ")}.`);
  const text = lines(conclusion, "its conclusion", 5, 4000);
  tx(db, () => {
    tell(db, actorOf(user), id, "Complaint closed", withDrafted(text, drafted, user, "the conclusion"), { state: "closed", after: { conclusion: text, ...draftedAfter(drafted) } }, now);
    endRecord(db, user, r, "closed", text, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} is closed`, now);
  });
}

/** Why it can no longer be withdrawn, or null. */
export function withdrawStops(line: Pick<ComplaintLine, "class" | "step" | "complaint" | "asked">): string | null {
  if (line.class?.class === "critical") return "A critical complaint goes on to its end.";
  if (line.step("authority") || line.step("maker_told")) return "Somebody outside was already told of it, so it goes on to its end.";
  if (asksPv(line) && !line.step("pv_told")) return "It tells of harm, or of a product that did not work. First tell Pharmacovigilance.";
  return null;
}
/** A complaint passed on twice, or that is none, is withdrawn by Quality. It keeps its number and its reason. */
export function withdrawComplaint(db: Db, user: User, id: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "withdraws it");
  const stop = withdrawStops(line);
  if (stop) throw new AegisError(stop);
  const why = requireReason(reason);
  tx(db, () => {
    tell(db, actorOf(user), id, "Complaint withdrawn", why, { state: "withdrawn", reason: why }, now);
    endRecord(db, user, r, "withdrawn", why, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} was withdrawn`, now);
  });
}

// ── The review of the log (CP-08) ──

/** Every month Quality reads the log. What it showed that day is kept with the review. */
/** `drafted` is the model when Claude drafted the note (GEN-11). */
export function reviewLog(db: Db, user: User, note: string, now = nowIso(), drafted: string | null = null) {
  assertCan(user, "manageIssues");
  const text = lines(note, "what the review found, and what is done about it", 5, 4000);
  const found = reviewOf(listComplaints(db, user, { view: "all" }, now));
  tx(db, () => audit(db, actorOf(user), {
    action: "Complaint Log reviewed", entity: "complaint-log", ref: cairoDay(now), summary: `${user.name} reviewed the Complaint Log: ${found.open} open, ${found.late.length} with something late, ${found.repeated.length} that came back. ${text}${drafted ? ` ${draftedSaid(drafted, user, "the note")}` : ""}`, after: { ...found, note: text, ...draftedAfter(drafted) },
  }, now));
}
