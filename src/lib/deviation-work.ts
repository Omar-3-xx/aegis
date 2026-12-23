import { signature } from "./signature.ts";
import { AegisError, audit, requireReason } from "./audit.ts";
import { draftedAfter, draftedSaid, withDrafted } from "./claude-draft.ts";
import {
  batchesSaid, batchOpen, CAUSES, CLASSES, DECISIONS, deviationOf, dvLine, INVESTIGATION, INVESTIGATION_KEYS, investigationMissing, listDeviations, mayHold, mayInvestigate,
  mayWriteStep, ORIGINS, stepLabel, stepOpen, STEPS, trendOf, TYPES, BATCH_ROWS, type DvLine, type Investigation, type StepKind,
} from "./deviation.ts";
import { mayWrite, readyDocument, type DocumentInput } from "./issue-manager.ts";
import { lines, oneOf, words, worker } from "./issue-setup.ts";
import {
  addRecord, approverOf, checkRecord, endRecord, getRecord, isEnded, isQuality, keepEvidence, keptNumber, nextNumber, openRecordFor, recordByNumber, runs, setState, STATES, tell, tellIssue, type FromReport, type QaRecord,
} from "./quality-record.ts";
import { expiryOf, moment, PARTS, short } from "./quality-steps.ts";
import { saidThere } from "./report.ts";
import { tx, type Db } from "./store/db.ts";
import { addMonths, cairoDay, fromCairo, isDay, nowIso, showDate, showTime } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";

/** Everything that changes a deviation (DV-01 to DV-12). Each checks the person, the stage and the time, then writes the journal and the audit record with the change. */

function open(db: Db, user: User, id: number, now: string): { r: QaRecord; line: DvLine } {
  const r = openRecordFor(db, user, "deviation", id);
  return { r, line: dvLine(db, r, now) };
}

// ── Part A: the report (DV-01, DV-02) ──

export type BatchInput = { product: string; batch: string; quantity: string; expiry: string };
export type FactsInput = {
  origin: string; type: string; foundAt: string; happenedOn: string; finder: string; against: string; immediate: string; registered: string; maker: string; extRef: string;
  lasted: string; highest: string; lowest: string; condition: string; reason: string; startsAt: string; lasts: string; controls: string;
};
export type DeviationInput = FactsInput & { planned: boolean; title: string; details: string; department: string; ownerId: number; number: string; ownRef: string; issueId: number | null; batches: BatchInput[] };

const reading = (v: string, what: string) => {
  const n = Number(v.trim());
  if (!v.trim() || !Number.isFinite(n)) throw new AegisError(`Please give ${what}, as a number.`);
  return n;
};

function checkFacts(input: FactsInput, planned: boolean, now: string, old: { found_at: string } | null = null, from: FromReport | null = null) {
  const origin = oneOf(input.origin, ORIGINS, "where it happened");
  const type = oneOf(input.type, TYPES, "what kind of deviation it is");
  if (input.registered !== "yes" && input.registered !== "no") throw new AegisError("Please say whether it touches a registered detail of a product.");
  const registered = input.registered === "yes";
  const finder = words(input.finder, planned ? "who asks for it" : "who found it", 2, 120);
  const against = words(input.against, "the procedure, specification or standard it departs from", 2, 500);
  const maker = short(input.maker, "the manufacturer or supplier");
  const extRef = short(input.extRef, origin === "pv" ? "the case number in the safety database" : "the other party's reference");
  if (origin === "external" && (maker.length < 2 || !extRef)) throw new AegisError("A deviation at a manufacturer or supplier names it, with its own reference.");
  if (origin === "pv" && !extRef) throw new AegisError("A deviation in pharmacovigilance names the case number in the safety database.");
  let excursion = { lasted: "", highest: null as number | null, lowest: null as number | null, condition: "" };
  if (type === "excursion") {
    const highest = reading(input.highest, "the highest reading");
    const lowest = reading(input.lowest, "the lowest reading");
    if (highest < lowest) throw new AegisError("The highest reading is not below the lowest.");
    excursion = { lasted: words(input.lasted, "how long it lasted", 1, 120), highest, lowest, condition: words(input.condition, "the labelled storage condition, such as 'Store below 25 °C'", 2, 200) };
  }
  if (planned) {
    if (origin !== "internal") throw new AegisError("A planned deviation is one Sato itself asks for.");
    if (registered) throw new AegisError("A registered detail is never departed from by a planned deviation. That is a change, through change control.");
    const startsAt = fromCairo(input.startsAt);
    if (!startsAt) throw new AegisError("Please give the day and the time it is to start, in Cairo time.");
    if (!old && startsAt <= now) throw new AegisError("A planned deviation is approved before it happens, so it starts later than now.");
    const controls = lines(input.controls, "the controls that keep it safe while it lasts", 5, 4000);
    return {
      origin, type, registered, finder, against, maker, extRef, ...excursion, foundAt: old?.found_at ?? now, happenedOn: cairoDay(startsAt), immediate: controls,
      reason: lines(input.reason, "why it is needed", 5, 4000), startsAt, lasts: words(input.lasts, "how long it lasts, or which batches it covers", 1, 200), controls,
    };
  }
  const foundAt = from?.at ?? moment(input.foundAt, "when it was found", now);
  const happenedOn = input.happenedOn.trim() || cairoDay(foundAt);
  if (!isDay(happenedOn)) throw new AegisError("Please give the day it happened.");
  if (happenedOn > cairoDay(foundAt)) throw new AegisError("It happened on or before the day it was found.");
  return {
    origin, type, registered, finder, against, maker, extRef, ...excursion, foundAt, happenedOn, immediate: lines(input.immediate, "what was done at once to make it safe", 2, 4000),
    reason: "", startsAt: null as string | null, lasts: "", controls: "",
  };
}
type Facts = ReturnType<typeof checkFacts>;
const factsSaid = (f: Facts) => ({
  where: ORIGINS[f.origin], kind: TYPES[f.type], found: f.foundAt, happened: f.happenedOn, by: f.finder, against: f.against, immediately: f.immediate, registered: f.registered ? "Yes" : "No",
  ...(f.maker ? { manufacturer: f.maker } : {}), ...(f.extRef ? { reference: f.extRef } : {}),
  ...(f.lasted ? { lasted: f.lasted, highest: f.highest, lowest: f.lowest, condition: f.condition } : {}),
  ...(f.startsAt ? { why: f.reason, starts: f.startsAt, lasts: f.lasts, controls: f.controls } : {}),
});
function oldFacts(db: Db, id: number): Facts {
  const d = deviationOf(db, id);
  return {
    origin: d.origin, type: d.type, registered: !!d.registered, finder: d.finder, against: d.against, maker: d.maker, extRef: d.ext_ref, lasted: d.lasted, highest: d.highest, lowest: d.lowest, condition: d.condition,
    foundAt: d.found_at, happenedOn: d.happened_on, immediate: d.immediate, reason: d.reason, startsAt: d.starts_at, lasts: d.lasts, controls: d.controls,
  };
}

function checkBatch(input: BatchInput) {
  return { product: words(input.product, "the product", 2, 200), batch: words(input.batch, "the batch number", 1, 120), quantity: short(input.quantity, "the quantity", 120), expiry: expiryOf(input.expiry) };
}
const sameBatch = (a: { product: string; batch: string }, b: { product: string; batch: string }) => a.product.toUpperCase() === b.product.toUpperCase() && a.batch.toUpperCase() === b.batch.toUpperCase();

const LABELS = { details: "what happened", owner: "who follows it for Quality" };
function ownerOf(db: Db, id: number) {
  const owner = worker(db, id, LABELS.owner);
  if (!isQuality(owner)) throw new AegisError(`${owner.name} is not in Quality. Please choose the person of Quality who follows it.`);
  return owner;
}
const recordInput = (input: Pick<DeviationInput, "title" | "details" | "department" | "ownRef">, ownerId: number, issueId: number | null) =>
  ({ title: input.title, details: input.details, touches: "", department: input.department, site: "", ownRef: input.ownRef, ownerId, issueId });

/**
 * Whoever finds it reports it the same day, with what was done at once and the batches it touches. A planned one is asked for
 * before it happens. One that Quality sorts out of a report (`from`) was found by whoever reported it (RP-04).
 */
export function openDeviation(db: Db, user: User, input: DeviationInput, now = nowIso(), from: FromReport | null = null): number {
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  const owner = ownerOf(db, input.ownerId);
  const row = checkRecord(db, user, recordInput(input, owner.id, isQuality(user) ? input.issueId : null), LABELS);
  const planned = !!input.planned && !from;
  const f = checkFacts(input, planned, now, null, from);
  const openedAt = from?.at ?? now;
  const listed = input.batches.filter((b) => b.product.trim() || b.batch.trim() || b.quantity.trim() || b.expiry.trim());
  if (listed.length > BATCH_ROWS * 5) throw new AegisError("Please list the batches in groups. More are added on the deviation itself.");
  const batches = listed.map(checkBatch);
  if (batches.some((b, i) => batches.findIndex((x) => sameBatch(x, b)) !== i)) throw new AegisError("Each batch is listed once.");
  const number = isQuality(user) && input.number.trim() ? keptNumber(db, input.number, /^DEV-\d{4}-\d{3}$/, "DEV-2026-001") : nextNumber(db, "deviation", cairoDay(openedAt));
  return tx(db, () => {
    const id = addRecord(db, from?.by ?? user, "deviation", number, planned ? "approval" : "classify", row, cairoDay(openedAt), openedAt);
    db.prepare(
      `INSERT INTO dv_deviations (record_id, planned, origin, type, found_at, happened_on, finder, against, immediate, registered, maker, ext_ref, lasted, highest, lowest, condition, reason, starts_at, lasts, controls)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, planned ? 1 : 0, f.origin, f.type, f.foundAt, f.happenedOn, f.finder, f.against, f.immediate, f.registered ? 1 : 0, f.maker, f.extRef, f.lasted, f.highest, f.lowest, f.condition, f.reason, f.startsAt, f.lasts, f.controls);
    for (const b of batches) db.prepare("INSERT INTO dv_batches (record_id, product, batch, quantity, expiry, added_at, added_by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, b.product, b.batch, b.quantity, b.expiry, now, user.id);
    tell(db, actorOf(user), id, planned ? "Planned deviation asked for" : "Deviation reported", `${row.title}. ${planned ? `It is to start on ${showTime(f.startsAt)}.` : f.immediate}${batches.length ? ` Batches: ${batchesSaid(batches)}.` : ""}`, {
      after: { title: row.title, details: from ? `As ${from.number} says.` : row.details, department: row.department, ...factsSaid(f), batches: batchesSaid(batches), owner: row.owner.name, ...(from ? { report: from.number } : {}) },
    }, now);
    tellIssue(db, user, row.issueId, `${number} opened for this issue`, now);
    return id;
  });
}

/** Corrects Part A until a Quality Approver classifies it: it is classified on what it says. */
export function editDeviation(db: Db, user: User, id: number, input: FactsInput & { title: string; details: string; department: string; ownRef: string }, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  if (!runs(user, r) && !(mayWrite(user) && r.opened_by === user.id)) throw new AegisError("Only whoever reported it, its owner or Quality corrects Part A.");
  if (line.classes.length) throw new AegisError("It was classified on what Part A says, so that is never rewritten. Write what is new in the journal.");
  const why = requireReason(reason);
  const row = checkRecord(db, user, recordInput(input, r.owner_id, r.issue_id), LABELS, r);
  const was = oldFacts(db, id);
  const f = checkFacts(input, !!line.dev.planned, now, { found_at: was.foundAt });
  if (line.dev.planned && f.startsAt !== was.startsAt && (f.startsAt as string) <= now) throw new AegisError("A planned deviation is approved before it happens, so it starts later than now.");
  const before = { title: r.title, details: r.details, department: r.department, ...factsSaid(was) };
  const after = { title: row.title, details: row.details, department: row.department, ...factsSaid(f) };
  if (JSON.stringify(before) === JSON.stringify(after)) throw new AegisError("Nothing was changed.");
  const there = saidThere(db, id);
  tx(db, () => {
    db.prepare("UPDATE qa_records SET title = ?, details = ?, department = ?, own_ref = ? WHERE id = ?").run(row.title, row.details, row.department, row.ownRef, id);
    db.prepare(
      `UPDATE dv_deviations SET origin = ?, type = ?, found_at = ?, happened_on = ?, finder = ?, against = ?, immediate = ?, registered = ?, maker = ?, ext_ref = ?, lasted = ?, highest = ?, lowest = ?, condition = ?,
       reason = ?, starts_at = ?, lasts = ?, controls = ? WHERE record_id = ?`,
    ).run(f.origin, f.type, f.foundAt, f.happenedOn, f.finder, f.against, f.immediate, f.registered ? 1 : 0, f.maker, f.extRef, f.lasted, f.highest, f.lowest, f.condition, f.reason, f.startsAt, f.lasts, f.controls, id);
    tell(db, actorOf(user), id, "Part A corrected", why, { before: { ...before, details: there(before.details) }, after: { ...after, details: there(after.details) }, reason: why }, now);
  });
}

// ── The batches and their hold (DV-02, DV-07) ──

/** A batch is added or corrected until it is decided on. A batch is never removed. */
export function saveBatch(db: Db, user: User, id: number, batchId: number | null, input: BatchInput, reason = "", now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayHold(user, line)) throw new AegisError("The batches are listed by the store, the investigation lead, whoever reported it, its owner or Quality.");
  const was = batchId ? line.batches.find((b) => b.id === batchId) : undefined;
  if (batchId && !was) throw new AegisError("That batch is not on the deviation.");
  if (!batchOpen(line, was)) throw new AegisError(was ? "That batch is decided on, so it stays as it was." : "The deviation is ended.");
  const b = checkBatch(input);
  if (line.batches.some((x) => x.id !== batchId && sameBatch(x, b))) throw new AegisError(`Batch ${b.batch} of ${b.product} is already listed.`);
  const why = was ? requireReason(reason) : "";
  tx(db, () => {
    if (was) {
      db.prepare("UPDATE dv_batches SET product = ?, batch = ?, quantity = ?, expiry = ? WHERE id = ?").run(b.product, b.batch, b.quantity, b.expiry, was.id);
      tell(db, actorOf(user), id, "Batch corrected", `${batchesSaid([was])} to ${batchesSaid([b])}. ${why}`, { before: { product: was.product, batch: was.batch, quantity: was.quantity, expiry: was.expiry }, after: b, reason: why }, now);
    } else {
      db.prepare("INSERT INTO dv_batches (record_id, product, batch, quantity, expiry, added_at, added_by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, b.product, b.batch, b.quantity, b.expiry, now, user.id);
      tell(db, actorOf(user), id, "Batch added", batchesSaid([b]), { after: b }, now);
    }
    settle(db, id, now);
  });
}

export const HOLDS = { held: "Held in quarantine, labelled and set apart", elsewhere: "Not in Sato's hands" } as const;

/** Every batch it touches is held at once, or said to be beyond Sato's reach, with where it is. Written once. */
export function holdBatch(db: Db, user: User, id: number, batchId: number, input: { hold: string; note: string }, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayHold(user, line)) throw new AegisError("A batch is held by the store, the investigation lead, whoever reported it, its owner or Quality.");
  const b = line.batches.find((x) => x.id === batchId);
  if (!b) throw new AegisError("That batch is not on the deviation.");
  if (b.hold) throw new AegisError("Its hold is already written, and stays.");
  if (isEnded(line)) throw new AegisError("The deviation is ended.");
  const hold = oneOf(input.hold, HOLDS, "whether it is held");
  const note = words(input.note, hold === "held" ? "where it is held, and the quantity" : "where it is, such as sold to the market or at the manufacturer", 2, 500);
  tx(db, () => {
    db.prepare("UPDATE dv_batches SET hold = ?, hold_note = ?, hold_at = ?, hold_by = ? WHERE id = ?").run(hold, note, now, user.id, b.id);
    tell(db, actorOf(user), id, hold === "held" ? `Batch ${b.batch} held` : `Batch ${b.batch} is not in Sato's hands`, `${b.product}, batch ${b.batch}. ${note}`, { after: { batch: `${b.product}, ${b.batch}`, hold: HOLDS[hold], where: note } }, now);
    settle(db, id, now);
  });
}

// ── Part B: the class and the lead (DV-03, DV-05) ──

/** A Quality Approver names who leads the investigation, and may name another until it is finished. */
export function nameLead(db: Db, user: User, id: number, leadId: number, reason = "", now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "names its lead");
  if (line.step("report")) throw new AegisError("The investigation is finished, so its lead stays.");
  const lead = worker(db, leadId, "the investigation lead");
  if (lead.id === line.dev.lead_id) throw new AegisError("Nothing was changed.");
  const why = line.dev.lead_id ? requireReason(reason) : "";
  tx(db, () => setLead(db, user, id, line, lead, why, now));
}
function setLead(db: Db, user: User, id: number, line: DvLine, lead: User, why: string, now: string) {
  db.prepare("UPDATE dv_deviations SET lead_id = ? WHERE record_id = ?").run(lead.id, id);
  tell(db, actorOf(user), id, line.dev.lead_id ? "Investigation lead changed" : "Investigation lead named", line.dev.lead_id ? `${line.dev.lead} to ${lead.name}. ${why}` : lead.name,
    { before: line.dev.lead_id ? { lead: line.dev.lead } : undefined, after: { lead: lead.name }, ...(why ? { reason: why } : {}) }, now);
}

export type ClassInput = { class: string; reason: string; impact: string; others: string; falsified: boolean; safety: boolean; authority: boolean; leadId: number | null };

/**
 * A Quality Approver who does not own it classifies it by its risk, within one working day of the report, and names the lead.
 * Approving a planned deviation is giving it its class, before it starts. A later class is added, never written over.
 */
export function classify(db: Db, user: User, id: number, input: ClassInput, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, line.dev.planned && !line.classes.length ? "approves it" : "classifies it");
  const c = oneOf(input.class, CLASSES, "its class");
  if (input.falsified && c !== "critical") throw new AegisError("A record that may have been falsified is critical.");
  if (line.dev.planned && !line.classes.length && now > (line.dev.starts_at as string)) throw new AegisError("It has started, so it can no longer be approved beforehand. Report it as a deviation that happened.");
  if (c === "minor" && line.dev.investigation.repeat?.trim()) throw new AegisError(`It repeats ${line.dev.investigation.repeat.trim()}, so it is raised one class and is never minor.`);
  const last = line.class;
  if (last && last.class === c && !!last.falsified === input.falsified && !!last.safety === input.safety && !!last.authority === input.authority) throw new AegisError("It already has that class.");
  const lead = !line.dev.lead_id && input.leadId ? worker(db, input.leadId, "the investigation lead") : null;
  if (!line.dev.planned && !line.dev.lead_id && !lead) throw new AegisError("Please name who leads the investigation.");
  const reason = lines(input.reason, last ? "why the class changes" : "why it has this class", 5, 4000);
  const impact = lines(input.impact, "its possible impact on product quality, patient safety and data", 5, 4000);
  const others = lines(input.others, "whether other batches, products or processes could be affected", 2, 4000);
  const flags = { falsified: input.falsified ? 1 : 0, safety: input.safety ? 1 : 0, authority: input.authority ? 1 : 0 };
  // DV-05: an investigation finished while it was minor is opened again when the class is raised, for the answers the higher
  // class asks for; so is the check that it was complete.
  const reopen = last?.class === "minor" && c !== "minor" && !line.dev.planned ? [line.step("report"), line.step("checked")].filter((e) => !!e) : [];
  const said = [input.falsified && "a record may have been falsified", input.safety && "patient safety may be touched: the QPPV is told", input.authority && "the Authority is to be told"].filter(Boolean).join("; ");
  tx(db, () => {
    if (lead) setLead(db, user, id, line, lead, "", now);
    db.prepare("INSERT INTO dv_classes (record_id, no, class, reason, impact, others, falsified, safety, authority, at, by_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id, line.classes.length + 1, c, reason, impact, others, flags.falsified, flags.safety, flags.authority, now, user.id, now,
    );
    const title = line.dev.planned && !last ? `Approved as ${CLASSES[c].toLowerCase()}` : last ? `Class changed to ${CLASSES[c].toLowerCase()}` : `Classified ${CLASSES[c].toLowerCase()}`;
    tell(db, actorOf(user), id, title, `${reason}${said ? ` (${said}.)` : ""}`, {
      before: last ? { class: CLASSES[last.class] } : undefined, after: { class: CLASSES[c], impact, others, ...flags }, reason,
    }, now);
    if (reopen.length) {
      const why = `The class was raised to ${CLASSES[c].toLowerCase()}, so the investigation is finished again on the answers that class asks for.`;
      for (const e of reopen) db.prepare("UPDATE dv_events SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE id = ?").run(now, user.id, why, e.id);
      tell(db, actorOf(user), id, "Investigation opened again", why, { before: { steps: reopen.map((e) => stepLabel(e.kind)) }, reason: why }, now);
    }
    settle(db, id, now);
  });
}

/** A planned deviation that is not approved ends before it starts. */
export function refusePlanned(db: Db, user: User, id: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "refuses it");
  if (!line.dev.planned) throw new AegisError("Only a planned deviation is refused. A deviation that happened is closed as not a deviation, when it is not one.");
  if (line.classes.length) throw new AegisError("It is already approved.");
  const why = lines(reason, "why it is not approved", 5, 4000);
  tx(db, () => {
    tell(db, actorOf(user), id, "Not approved", why, { state: "rejected", reason: why }, now);
    endRecord(db, user, r, "rejected", why, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} was not approved`, now);
  });
}

// ── The steps (DV-04 to DV-06) ──

export type StepInput = { kind: string; at: string; ref: string; detail: string; document: DocumentInput | null };

export function recordStep(db: Db, user: User, id: number, input: StepInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  const kind = oneOf(input.kind, STEPS, "what was done") as StepKind;
  const s = STEPS[kind];
  if (!mayWriteStep(user, line, kind)) {
    if (s.part === "approver") throw new AegisError("A Quality Approver who does not own it writes that.");
    if (s.part === "lead") throw new AegisError("That step is written by the investigation lead, its owner or Quality.");
    throw new AegisError(`That step is written by its owner, Quality or ${PARTS[s.part]}.`);
  }
  if (!stepOpen(line, kind)) {
    if (line.step(kind)) throw new AegisError("That is already written. If it is wrong, strike it out first, with the reason.");
    if (!line.class) throw new AegisError("It is classified first.");
    if (kind === "checked") throw new AegisError("It is checked once everything else is done.");
    throw new AegisError("That step does not belong to this deviation at this stage.");
  }
  const from = kind === "carried_out" ? line.dev.starts_at : kind === "checked" ? line.class?.at : line.dev.planned ? line.classes[0].at : line.dev.found_at;
  const at = moment(input.at, "this step", now, from);
  const ref = s.ref ? words(input.ref, s.ref.charAt(0).toLowerCase() + s.ref.slice(1), 2, 200) : "";
  const detail = s.asks || input.detail.trim() ? lines(input.detail, s.detail.charAt(0).toLowerCase() + s.detail.slice(1), 2, 4000) : "";
  if (s.evidence && !input.document) throw new AegisError("Please add the manufacturer's report.");
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, s.label, [showTime(at), ref, detail].filter(Boolean).join(". "), { after: { at, ...(ref ? { reference: ref } : {}), ...(detail ? { detail } : {}), ...(doc ? { document: doc.title } : {}) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    addEvent(db, user, id, { kind, at, ref, detail }, entry, now);
    settle(db, id, now);
  });
}

function addEvent(db: Db, user: User, id: number, e: { kind: string; at: string; ref?: string; detail?: string }, entry: number, now: string) {
  db.prepare("INSERT INTO dv_events (record_id, kind, at, ref, detail, by_id, recorded_at, journal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, e.kind, e.at, e.ref ?? "", e.detail ?? "", user.id, now, entry);
}

/** A step written by mistake is struck out and stays in sight. What stands on it goes first. */
export function strikeStep(db: Db, user: User, id: number, eventId: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  const e = line.events.find((x) => x.id === eventId);
  if (!e || e.struck_at) throw new AegisError("That step is not in the record, or is already struck out.");
  if (e.kind === "covered" || e.kind === "no_capa" || e.kind === "recall") approverOf(user, r, "takes that back");
  else if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, strikes out a step.");
  if ((e.kind === "report" || e.kind === "carried_out") && line.batches.some((b) => b.decisions.length)) throw new AegisError("The batches were decided on it, so it stays.");
  if (e.kind === "report" && (line.step("covered") || line.step("no_capa"))) throw new AegisError(`"${stepLabel(line.step("covered") ? "covered" : "no_capa")}" stands on it. Strike that out first.`);
  if (e.kind === "maker_report" && line.step("report")) throw new AegisError(`"${stepLabel("report")}" stands on it. Strike that out first.`);
  if (e.kind !== "checked" && line.step("checked")) throw new AegisError(`"${stepLabel("checked")}" stands on it. Strike that out first.`);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE dv_events SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE id = ?").run(now, user.id, why, e.id);
    tell(db, actorOf(user), id, "Step struck out", `${stepLabel(e.kind)}, ${showTime(e.at)}. ${why}`, { before: { step: stepLabel(e.kind), at: e.at }, reason: why }, now);
    settle(db, id, now);
  });
}

// ── Part C: the investigation (DV-05, DV-06) ──

/** `drafted` is the model when Claude drafted the questions of "How it was investigated" (DV-13). */
export function saveInvestigation(db: Db, user: User, id: number, answers: Record<string, string>, now = nowIso(), drafted: string | null = null) {
  const { line } = open(db, user, id, now);
  if (!mayInvestigate(user, line)) throw new AegisError("The investigation is written by its lead, its owner, Quality, Toll Manufacturing and pharmacovigilance.");
  if (line.dev.planned) throw new AegisError("A planned deviation is approved, not investigated.");
  if (!line.class) throw new AegisError("It is classified first, so that the investigation is in proportion to its risk.");
  if (line.step("report")) throw new AegisError("The investigation is finished, so it is locked.");
  const next: Investigation = {};
  for (const key of INVESTIGATION_KEYS) {
    if (!answers[key]?.trim()) continue;
    next[key] = key === "category" ? oneOf(answers[key].trim(), CAUSES, "the category of the root cause") : lines(answers[key], `the answer to "${INVESTIGATION[key]}"`, 2, 4000);
  }
  if (next.repeat && line.class.class === "minor") throw new AegisError("A repeat deviation is raised one class. A Quality Approver raises it to major first.");
  if (JSON.stringify(next) === JSON.stringify(line.dev.investigation)) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE dv_deviations SET investigation = ? WHERE record_id = ?").run(JSON.stringify(next), id);
    const left = investigationMissing({ dev: { ...line.dev, investigation: next }, class: line.class }).length;
    tell(db, actorOf(user), id, "Investigation written", withDrafted(left ? `${left} of the answers its class asks for still to write.` : "Every answer its class asks for is written.", next.method ? drafted : null, user, "the method"), { before: line.dev.investigation, after: { ...next, ...draftedAfter(next.method ? drafted : null) } }, now);
  });
}

export function finishInvestigation(db: Db, user: User, id: number, input: { at: string; document: DocumentInput | null }, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayInvestigate(user, line)) throw new AegisError("The investigation is written by its lead, its owner, Quality, Toll Manufacturing and pharmacovigilance.");
  if (line.dev.planned) throw new AegisError("A planned deviation is approved, not investigated.");
  if (!line.class) throw new AegisError("It is classified first.");
  if (line.step("report")) throw new AegisError("The investigation is already finished.");
  const missing = investigationMissing(line);
  if (missing.length) throw new AegisError(`The investigation still needs: ${missing.join("; ")}.`);
  if (line.dev.origin === "external" && !line.step("maker_report")) throw new AegisError("The manufacturer's own investigation report is received first.");
  const at = moment(input.at, "the end of the investigation", now, line.classes[0].at);
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, stepLabel("report"), `${showTime(at)}. ${line.dev.investigation.cause}`, { after: { at, ...line.dev.investigation, ...(doc ? { document: doc.title } : {}) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    addEvent(db, user, id, { kind: "report", at }, entry, now);
    settle(db, id, now);
  });
}

/** A CAPA already open for the same root cause may cover this deviation too. A Quality Approver says so, and why. */
export function coverByCapa(db: Db, user: User, id: number, number: string, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "says so");
  if (line.dev.planned) throw new AegisError("A planned deviation needs no CAPA.");
  if (!line.step("report")) throw new AegisError("Its CAPA is settled once the investigation is finished.");
  if (line.capaSettled) throw new AegisError("Its CAPA is already settled.");
  const capa = number.trim() ? recordByNumber(db, number) : null;
  if (!capa || capa.kind !== "capa") throw new AegisError("Please write the number of a CAPA in the log, such as CAPA-2026-001.");
  if (isEnded(capa)) throw new AegisError(`${capa.number} is ${STATES[capa.state].toLowerCase()}. Only an open CAPA covers another deviation.`);
  const why = lines(reason, "why it covers this deviation", 5, 2000);
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, `${capa.number} covers it`, why, { after: { capa: capa.number }, reason: why }, now);
    addEvent(db, user, id, { kind: "covered", at: now, ref: capa.number, detail: why }, entry, now);
    tell(db, actorOf(user), capa.id, `It covers ${r.number} too`, why, { after: { deviation: r.number } }, now);
    settle(db, id, now);
  });
}

// ── Part D: the batches decided, the due date and the close (DV-07 to DV-10) ──

/** A Quality Approver decides on each batch once the investigation is finished. A batch kept on hold is decided again later. */
export function decideBatch(db: Db, user: User, id: number, batchId: number, input: { decision: string; reason: string; at: string }, now = nowIso()) {
  const sign = signature(db, user);
  const { r, line } = open(db, user, id, now);
  sign(r.kind, r.number, `decision on a batch named in ${r.number}`);
  approverOf(user, r, "decides on its batches");
  const b = line.batches.find((x) => x.id === batchId);
  if (!b) throw new AegisError("That batch is not on the deviation.");
  const done = line.dev.planned ? line.step("carried_out") : line.step("report");
  if (!done) throw new AegisError(line.dev.planned ? "Its batches are decided on once it is carried out." : "Its batches are decided on once its investigation is finished.");
  if (!b.hold) throw new AegisError("The batch is held first, or said to be beyond Sato's reach.");
  if (b.decision && b.decision.decision !== "hold") throw new AegisError(`It was decided: ${DECISIONS[b.decision.decision].label.toLowerCase()}. That stays.`);
  const d = oneOf(input.decision, DECISIONS, "what happens to the batch");
  if (b.decision?.decision === "hold" && d === "hold") throw new AegisError("It is already kept on hold.");
  if (d === "release" && line.classes.some((c) => c.falsified)) throw new AegisError("A batch whose records may have been falsified is never released on this deviation.");
  const why = lines(input.reason, d === "release" ? "the evidence that the batch is not affected" : "why", 5, 4000);
  const at = moment(input.at, "the decision", now, done.at);
  tx(db, () => {
    db.prepare("INSERT INTO dv_decisions (record_id, batch_id, no, decision, reason, at, by_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, b.id, b.decisions.length + 1, d, why, at, user.id, now);
    tell(db, actorOf(user), id, `Batch ${b.batch}: ${DECISIONS[d].label.toLowerCase()}`, `${b.product}, batch ${b.batch}. ${why} ${showTime(at)}.`, {
      before: b.decision ? { decision: DECISIONS[b.decision.decision].label } : undefined, after: { batch: `${b.product}, ${b.batch}`, decision: DECISIONS[d].label, at }, reason: why,
    }, now);
    settle(db, id, now);
  });
}

/** Only the QA Manager extends the time to close, in writing, before it passes. */
export function extendDue(db: Db, user: User, id: number, input: { toDue: string; reason: string }, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "extends it");
  if (!line.dueOn) throw new AegisError("It is classified first: its class sets the time it has.");
  const today = cairoDay(now);
  if (today > line.dueOn) throw new AegisError(`It was due on ${showDate(line.dueOn)}. A due date is extended before it passes. It stays overdue in the log.`);
  const to = input.toDue.trim();
  if (!isDay(to) || to <= line.dueOn) throw new AegisError(`Please give a day later than ${showDate(line.dueOn)}.`);
  if (to > addMonths(line.dueOn, 6)) throw new AegisError("A due date is extended by six months at most at a time.");
  const why = lines(input.reason, "why it needs more time", 5, 2000);
  tx(db, () => {
    db.prepare("INSERT INTO dv_extensions (record_id, no, from_due, to_due, reason, on_day, at, by_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, line.extensions.length + 1, line.dueOn, to, why, today, now, user.id);
    tell(db, actorOf(user), id, "Due date extended", `From ${showDate(line.dueOn)} to ${showDate(to)}. ${why}`, { before: { due: line.dueOn }, after: { due: to }, reason: why }, now);
  });
}

/** The stage follows what is written, both ways. */
function settle(db: Db, id: number, now: string) {
  const r = getRecord(db, id) as QaRecord;
  if (isEnded(r)) return;
  const { state } = dvLine(db, r, now);
  if (state !== r.state) setState(db, id, state);
}

/** A Quality Approver closes it once everything is done and a second person of Quality checked it. */
/** `drafted` is the model when Claude drafted the conclusion (GEN-11). */
export function closeDeviation(db: Db, user: User, id: number, conclusion: string, now = nowIso(), drafted: string | null = null) {
  const sign = signature(db, user);
  const { r, line } = open(db, user, id, now);
  sign(r.kind, r.number, `closure of ${r.number}`);
  approverOf(user, r, "closes it");
  if (line.state !== "close") throw new AegisError(`Still missing: ${line.duties.filter((d) => !d.done && d.key !== "close").map((d) => d.what).join("; ")}.`);
  if (line.step("checked")?.by_id === user.id) throw new AegisError("You checked it, so another Quality Approver closes it.");
  const text = lines(conclusion, "its conclusion", 5, 4000);
  tx(db, () => {
    tell(db, actorOf(user), id, "Deviation closed", withDrafted(text, drafted, user, "the conclusion"), { state: "closed", after: { conclusion: text, ...draftedAfter(drafted) } }, now);
    endRecord(db, user, r, "closed", text, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} is closed`, now);
  });
}

/** Why it can no longer be closed as not a deviation, or null. */
export function withdrawStops(line: Pick<DvLine, "dev" | "classes" | "batches" | "step">): string | null {
  if (line.dev.planned) return "A planned deviation is refused before it is approved, not closed as not a deviation.";
  if (line.classes.some((c) => c.class === "critical")) return "A critical deviation goes on to its end.";
  if (line.step("report")) return "It was investigated, so it goes on to its end.";
  if (line.batches.some((b) => b.decisions.length)) return "Its batches were decided on, so it goes on to its end.";
  return null;
}
/** A report raised in error, of something that departs from nothing, is closed by a Quality Approver as not a deviation. */
export function withdrawDeviation(db: Db, user: User, id: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "closes it as not a deviation");
  const stop = withdrawStops(line);
  if (stop) throw new AegisError(stop);
  const why = lines(reason, "why it is not a deviation", 5, 4000);
  tx(db, () => {
    tell(db, actorOf(user), id, "Not a deviation", why, { state: "withdrawn", reason: why }, now);
    endRecord(db, user, r, "withdrawn", why, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} is not a deviation`, now);
  });
}

// ── The review of the log (DV-12) ──

/** Every month the QA Manager reads the Deviation Log: what is open, what is overdue, what repeats. What it showed is kept with the review. */
/** `drafted` is the model when Claude drafted the note (GEN-11). */
export function reviewLog(db: Db, user: User, note: string, now = nowIso(), drafted: string | null = null) {
  assertCan(user, "approveQuality");
  const text = lines(note, "what the review found, and what is done about it", 5, 4000);
  const today = cairoDay(now);
  const t = trendOf(listDeviations(db, user, { view: "all" }, now), addMonths(today, -1), today, today);
  tx(db, () => audit(db, actorOf(user), {
    action: "Deviation Log reviewed", entity: "deviation-log", ref: today,
    summary: `${user.name} reviewed the Deviation Log: ${t.open.length} open, ${t.overdue.length} overdue, ${t.repeats.length} repeats in the month. ${text}${drafted ? ` ${draftedSaid(drafted, user, "the note")}` : ""}`, after: { ...t, note: text, ...draftedAfter(drafted) },
  }, now));
}

