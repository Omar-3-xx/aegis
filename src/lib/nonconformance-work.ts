import { signature } from "./signature.ts";
import { AegisError, requireReason } from "./audit.ts";
import { draftedAfter, withDrafted } from "./claude-draft.ts";
import { mayWrite, readyDocument, type DocumentInput } from "./issue-manager.ts";
import { lines, oneOf, words, worker } from "./issue-setup.ts";
import {
  DISPOSITIONS, dispositionsOf, INVESTIGATION, INVESTIGATION_KEYS, investigationMissing, mayInvestigate, mayStock, mayWriteStep, ncLine, PLACES, STAGES, stepLabel, stepOpen, STEPS, stockOpen, stockSaid,
  type Investigation, type NcLine, type Report, type StepKind,
} from "./nonconformance.ts";
import {
  addRecord, approverOf, checkRecord, endRecord, getRecord, isEnded, isQuality, keepEvidence, keptNumber, nextNumber, openRecordFor, recordByNumber, runs, setState, STATES, tell, tellIssue, type FromReport, type QaRecord,
} from "./quality-record.ts";
import { expiryOf, moment, PARTS, short } from "./quality-steps.ts";
import { saidThere } from "./report.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, nowIso, showTime } from "./time.ts";
import { actorOf, type User } from "./users.ts";

/** Everything that changes a non-conformance report (RL-09 to RL-12). Each checks the person, the stage and the time, then writes the journal and the audit record with the change. */

function open(db: Db, user: User, id: number, now: string): { r: QaRecord; line: NcLine } {
  const r = openRecordFor(db, user, "nonconformance", id);
  return { r, line: ncLine(db, r, now) };
}

// ── Part A: the report (RL-09) ──

export type StockInput = { batch: string; quantity: string; unit: string; expiry: string };
export type FactsInput = { stage: string; product: string; strength: string; maker: string; failed: string; against: string; placed: string; releaseNumber: string; links: string };
export type ReportInput = FactsInput & { foundAt: string; title: string; ownerId: number; number: string; ownRef: string; issueId: number | null; stock: StockInput[] };

function checkFacts(db: Db, input: FactsInput) {
  const stage = oneOf(input.stage, STAGES, "where it was found");
  const placed = oneOf(input.placed, PLACES, "where the stock was put");
  if (stage === "falsified" && placed !== "locked") throw new AegisError("A suspected falsified product is locked away, open only to authorised people.");
  const number = input.releaseNumber.trim();
  const release = number ? recordByNumber(db, number) : null;
  if (number && release?.kind !== "release") throw new AegisError("Please write the number of a batch in the release register, such as BR-2026-001, or leave it empty.");
  return {
    stage, placed, releaseId: release?.id ?? null, release: release?.number ?? "", product: words(input.product, "the product", 2, 200), strength: short(input.strength, "the strength"), maker: short(input.maker, "the manufacturer"),
    failed: lines(input.failed, "what failed", 5, 4000), against: words(input.against, "the requirement it fails: its specification, registration, packaging, storage conditions, documents or the quality agreement", 2, 500),
    links: short(input.links, "the deviation, complaint or recall it is linked to", 500),
  };
}
type Facts = ReturnType<typeof checkFacts>;
const factsSaid = (f: Facts) => ({ found: STAGES[f.stage], product: [f.product, f.strength].filter(Boolean).join(", "), manufacturer: f.maker, failed: f.failed, against: f.against, placed: PLACES[f.placed], release: f.release, linked: f.links });
const oldFacts = (r: Report): Facts => ({ stage: r.stage, placed: r.placed, releaseId: r.release_id, release: r.release ?? "", product: r.product, strength: r.strength, maker: r.maker, failed: r.failed, against: r.against, links: r.links });

function checkStock(input: StockInput) {
  const quantity = Number(input.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new AegisError("Please give the quantity set apart, in whole units.");
  return { batch: words(input.batch, "the batch number", 1, 120), quantity, unit: words(input.unit, "the unit, such as packs", 2, 40), expiry: expiryOf(input.expiry) };
}

const LABELS = { details: "what failed", owner: "who follows it for Quality" };
function ownerOf(db: Db, id: number) {
  const owner = worker(db, id, LABELS.owner);
  if (!isQuality(owner)) throw new AegisError(`${owner.name} is not in Quality. Please choose the person of Quality who follows it.`);
  return owner;
}

/** Adds the report and its stock, and lets it take a hold that stands on the same batch. */
function addReport(db: Db, user: User, number: string, row: ReturnType<typeof checkRecord>, f: Facts, foundAt: string, stock: ReturnType<typeof checkStock>[], now: string, from: FromReport | null = null): number {
  const openedAt = from?.at ?? now;
  const id = addRecord(db, from?.by ?? user, "nonconformance", number, "assess", row, cairoDay(openedAt), openedAt);
  db.prepare("INSERT INTO nc_reports (record_id, found_at, finder_id, stage, product, strength, maker, failed, against, placed, release_id, links) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, foundAt, from?.by.id ?? user.id, f.stage, f.product, f.strength, f.maker, f.failed, f.against, f.placed, f.releaseId, f.links,
  );
  for (const s of stock) db.prepare("INSERT INTO nc_lines (record_id, batch, quantity, unit, expiry, added_at, added_by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, s.batch, s.quantity, s.unit, s.expiry, now, user.id);
  // RP-02: the words of a report stay on it and on this record. The audit trail says where they are.
  const failed = from ? `As ${from.number} says.` : f.failed;
  tell(db, actorOf(user), id, "Non-conformance reported", `${STAGES[f.stage]}: ${f.product}. ${failed} Set apart: ${stockSaid(stock)}. ${PLACES[f.placed]}.`, {
    after: { ...factsSaid({ ...f, failed }), stock: stockSaid(stock), foundAt, owner: row.owner.name, ...(from ? { report: from.number } : {}) },
  }, now);
  if (f.releaseId) {
    const hold = db.prepare("SELECT id FROM br_holds WHERE record_id = ? AND lifted_at IS NULL AND ncr_id IS NULL").get(f.releaseId) as { id: number } | undefined;
    if (hold) db.prepare("UPDATE br_holds SET ncr_id = ? WHERE id = ?").run(id, hold.id);
  }
  return id;
}

/**
 * Whoever finds it reports it the same working day, with the stock it sets apart. Quality may keep a paper number. One that
 * Quality sorts out of a report (`from`) was found by whoever reported it (RP-04).
 */
export function openReport(db: Db, user: User, input: ReportInput, now = nowIso(), from: FromReport | null = null): number {
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  const owner = ownerOf(db, input.ownerId);
  const row = checkRecord(db, user, { title: input.title, details: input.failed, touches: "", department: "QA", site: "", ownRef: input.ownRef, ownerId: owner.id, issueId: isQuality(user) ? input.issueId : null }, LABELS);
  const f = checkFacts(db, input);
  const foundAt = from?.at ?? moment(input.foundAt, "when it was found", now);
  if (!input.stock.length) throw new AegisError("Please list the stock it sets apart: each batch and its quantity.");
  const stock = input.stock.map(checkStock);
  if (new Set(stock.map((s) => s.batch.toUpperCase())).size < stock.length) throw new AegisError("Each batch is listed once.");
  const number = isQuality(user) && input.number.trim() ? keptNumber(db, input.number, /^NCR-\d{4}-\d{3}$/, "NCR-2026-001") : nextNumber(db, "nonconformance", cairoDay(from?.at ?? now));
  return tx(db, () => {
    const id = addReport(db, user, number, row, f, foundAt, stock, now, from);
    tellIssue(db, user, row.issueId, `${number} opened for this issue`, now);
    return id;
  });
}

/** A batch rejected at release gets its report at once (QAS012, step 5). Called inside the decision. */
export function raiseFromRelease(db: Db, user: User, release: QaRecord, b: { product: string; strength: string; maker: string; batch: string; quantity: number; unit: string; expiry: string; failed: string }, now: string): string {
  const number = nextNumber(db, "nonconformance", cairoDay(now));
  const row = checkRecord(db, user, { title: `${b.product}, batch ${b.batch}: rejected at release`, details: b.failed, touches: "", department: "QA", site: "", ownRef: "", ownerId: release.owner_id, issueId: null }, LABELS);
  const f: Facts = { stage: "release", placed: "quarantine", releaseId: release.id, release: release.number, product: b.product, strength: b.strength, maker: b.maker, failed: b.failed, against: "The Batch Release Checklist (QAS012-F01)", links: "" };
  addReport(db, user, number, row, f, now, [{ batch: b.batch, quantity: b.quantity, unit: b.unit, expiry: b.expiry }], now);
  return number;
}

/** Corrects what was reported, until it is assessed. */
export function editReport(db: Db, user: User, id: number, input: FactsInput & { title: string; ownRef: string; foundAt: string }, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, corrects the report.");
  if (line.report.assessed_at) throw new AegisError("It was assessed on what it says, so that is never rewritten. Write what is new in the journal.");
  if (line.report.stage === "release" && line.report.release_id && line.report.release && (getRecord(db, line.report.release_id) as QaRecord).state === "rejected") throw new AegisError("It is the report of a rejected batch, so what it says stays.");
  const why = requireReason(reason);
  const row = checkRecord(db, user, { title: input.title, details: input.failed, touches: "", department: "QA", site: "", ownRef: input.ownRef, ownerId: r.owner_id, issueId: r.issue_id }, LABELS, r);
  const f = checkFacts(db, input);
  if (f.releaseId !== line.report.release_id && db.prepare("SELECT 1 FROM br_holds WHERE ncr_id = ?").get(id)) throw new AegisError(`It took over the hold on ${line.report.release}, so it stays the report of that batch.`);
  const foundAt = moment(input.foundAt, "when it was found", now);
  const before = { title: r.title, ...factsSaid(oldFacts(line.report)), foundAt: line.report.found_at };
  const after = { title: row.title, ...factsSaid(f), foundAt };
  if (JSON.stringify(before) === JSON.stringify(after)) throw new AegisError("Nothing was changed.");
  const there = saidThere(db, id);
  tx(db, () => {
    db.prepare("UPDATE qa_records SET title = ?, details = ?, own_ref = ? WHERE id = ?").run(row.title, row.details, row.ownRef, id);
    db.prepare("UPDATE nc_reports SET found_at = ?, stage = ?, product = ?, strength = ?, maker = ?, failed = ?, against = ?, placed = ?, release_id = ?, links = ? WHERE record_id = ?").run(
      foundAt, f.stage, f.product, f.strength, f.maker, f.failed, f.against, f.placed, f.releaseId, f.links, id,
    );
    tell(db, actorOf(user), id, "Report corrected", why, { before: { ...before, failed: there(before.failed) }, after: { ...after, failed: there(after.failed) }, reason: why }, now);
  });
}

/**
 * The stock it sets apart: a batch added until the stock is decided on, and corrected only until the report is assessed
 * (RL-10: what the report says is then fixed). A line is never removed.
 */
export function saveStock(db: Db, user: User, id: number, lineId: number | null, input: StockInput, reason = "", now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayStock(user, line)) throw new AegisError("The stock is listed by the store, whoever found it, its owner or Quality.");
  if (!stockOpen(line)) throw new AegisError("The stock is decided on, so its list is locked.");
  const s = checkStock(input);
  const was = lineId ? line.stock.find((l) => l.id === lineId) : null;
  if (lineId && !was) throw new AegisError("That batch is not in the report.");
  if (was && line.report.assessed_at) throw new AegisError("The report was assessed on this stock, so its line is never corrected. Add any stock found later as a new batch.");
  if (line.stock.some((l) => l.id !== lineId && l.batch.toUpperCase() === s.batch.toUpperCase())) throw new AegisError(`Batch ${s.batch} is already listed.`);
  const why = was ? requireReason(reason) : "";
  tx(db, () => {
    if (was) {
      db.prepare("UPDATE nc_lines SET batch = ?, quantity = ?, unit = ?, expiry = ? WHERE id = ?").run(s.batch, s.quantity, s.unit, s.expiry, was.id);
      tell(db, actorOf(user), id, "Stock corrected", `${stockSaid([was])} to ${stockSaid([s])}. ${why}`, { before: was, after: s, reason: why }, now);
    } else {
      db.prepare("INSERT INTO nc_lines (record_id, batch, quantity, unit, expiry, added_at, added_by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, s.batch, s.quantity, s.unit, s.expiry, now, user.id);
      tell(db, actorOf(user), id, "Stock added", stockSaid([s]), { after: s }, now);
    }
  });
}

// ── Part B: the assessment (RL-10) ──

export type AssessInput = { risk: string; others: string; othersHeld: string; told: string };

export function assessReport(db: Db, user: User, id: number, input: AssessInput, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "assesses it");
  if (line.report.assessed_at) throw new AegisError("It is already assessed.");
  if (!line.stock.length) throw new AegisError("Please list the stock it sets apart first.");
  if (input.othersHeld !== "yes" && input.othersHeld !== "no") throw new AegisError("Please say whether other stock is held.");
  const risk = lines(input.risk, "the risk to patients", 5, 4000);
  const others = lines(input.others, "whether other batches, products or stock could be affected the same way", 2, 4000);
  const held = input.othersHeld === "yes";
  const told = lines(input.told, "who must be told", 2, 2000);
  tx(db, () => {
    db.prepare("UPDATE nc_reports SET risk = ?, others = ?, others_held = ?, told = ?, assessed_at = ?, assessed_by = ? WHERE record_id = ?").run(risk, others, held ? 1 : 0, told, now, user.id, id);
    tell(db, actorOf(user), id, "Assessed", `${risk} Other stock: ${others}${held ? " It is held at once." : ""} To be told: ${told}`, { after: { risk, others, otherStockHeld: held, told } }, now);
    settle(db, id, now);
  });
}

// ── The steps ──

export type StepInput = {
  kind: string; at: string; ref: string; detail: string; document: DocumentInput | null;
  /** RL-13: how many of each batch the disposition was carried out on, by the number of its line. */
  quantities?: Record<number, string>;
};

export function recordStep(db: Db, user: User, id: number, input: StepInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  const kind = oneOf(input.kind, STEPS, "what was done") as StepKind;
  const s = STEPS[kind];
  if (!mayWriteStep(user, line, kind) && !(s.part === "store" && mayStock(user, line))) throw new AegisError(s.part === "approver" ? "A Quality Approver who does not own it writes that." : `That step is written by its owner, Quality or ${PARTS[s.part]}.`);
  if (!stepOpen(line, kind)) {
    if (line.step(kind)) throw new AegisError("That is already written. If it is wrong, strike it out first, with the reason.");
    if (kind === "done" && line.disposition?.disposition === "destroy") throw new AegisError("Stock is destroyed only through the Authority. First apply for its destruction.");
    throw new AegisError("That step cannot be written at this stage.");
  }
  const from = { start: line.report.found_at, assessed: line.report.assessed_at, report: line.step("report")?.at, disposition: line.disposition?.at }[s.from];
  const at = moment(input.at, "this step", now, (s.after && line.step(s.after)?.at) || from);
  const ref = s.ref ? words(input.ref, s.ref.charAt(0).toLowerCase() + s.ref.slice(1), 2, 200) : "";
  const detail = s.asks || input.detail.trim() ? lines(input.detail, s.detail.charAt(0).toLowerCase() + s.detail.slice(1), 2, 4000) : "";
  if (s.evidence && !input.document) throw new AegisError("Please add the evidence that it was done: the Authority's record, the return note or the release.");
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  const carried = kind === "done" ? line.stock.map((l) => ({ line: l, quantity: whole(input.quantities?.[l.id] ?? "", l.batch) })) : [];
  const counted = carried.map((c) => `Batch ${c.line.batch}: ${c.quantity.toLocaleString("en")} of ${c.line.quantity.toLocaleString("en")} ${c.line.unit}`).join("; ");
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, s.label, [showTime(at), ref, detail, counted].filter(Boolean).join(". "), { after: { at, ...(ref ? { reference: ref } : {}), ...(detail ? { detail } : {}), ...(doc ? { document: doc.title } : {}) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    const event = addEvent(db, user, id, { kind, at, ref, detail }, entry, now);
    for (const c of carried) db.prepare("INSERT INTO nc_carried (event_id, line_id, quantity) VALUES (?, ?, ?)").run(event, c.line.id, c.quantity);
    settle(db, id, now);
  });
}

/** A quantity as it was counted: a whole number, none among them. */
function whole(raw: string, batch: string): number {
  const v = raw.replace(/[,\s]/g, "");
  if (!/^\d{1,9}$/.test(v)) throw new AegisError(`Please write how many of batch ${batch}, as a whole number.`);
  return Number(v);
}

function addEvent(db: Db, user: User, id: number, e: { kind: string; at: string; ref?: string; detail?: string }, entry: number, now: string): number {
  return Number(db.prepare("INSERT INTO nc_events (record_id, kind, at, ref, detail, by_id, recorded_at, journal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, e.kind, e.at, e.ref ?? "", e.detail ?? "", user.id, now, entry).lastInsertRowid);
}

/** A step written by mistake is struck out and stays in sight. What stands on it goes first. */
export function strikeStep(db: Db, user: User, id: number, eventId: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  const e = line.events.find((x) => x.id === eventId);
  if (!e || e.struck_at) throw new AegisError("That step is not in the record, or is already struck out.");
  if (e.kind === "covered" || e.kind === "no_capa" || e.kind === "reconciled") approverOf(user, r, "takes that back");
  else if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, strikes out a step.");
  if (e.kind === "report" && line.disposition) throw new AegisError("The stock was decided on that report, so the report stays.");
  if (e.kind === "applied" && line.step("done")) throw new AegisError(`"${stepLabel("done")}" stands on it. Strike that out first.`);
  if (e.kind === "done" && line.step("reconciled")) throw new AegisError(`"${stepLabel("reconciled")}" stands on it. Strike that out first.`);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE nc_events SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE id = ?").run(now, user.id, why, e.id);
    tell(db, actorOf(user), id, "Step struck out", `${stepLabel(e.kind)}, ${showTime(e.at)}. ${why}`, { before: { step: stepLabel(e.kind), at: e.at }, reason: why }, now);
    settle(db, id, now);
  });
}

// ── Part C: the investigation (RL-10) ──

export function saveInvestigation(db: Db, user: User, id: number, answers: Record<string, string>, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayInvestigate(user, line)) throw new AegisError("The investigation is written by its owner, Quality, the store and Toll Manufacturing.");
  if (!line.report.assessed_at) throw new AegisError("It is assessed first.");
  if (line.step("report")) throw new AegisError("The investigation is finished, so it is locked.");
  const next: Investigation = {};
  for (const key of INVESTIGATION_KEYS) if (answers[key]?.trim()) next[key] = lines(answers[key], `the answer to "${INVESTIGATION[key]}"`, 2, 4000);
  if (JSON.stringify(next) === JSON.stringify(line.report.investigation)) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE nc_reports SET investigation = ? WHERE record_id = ?").run(JSON.stringify(next), id);
    const left = INVESTIGATION_KEYS.length - Object.keys(next).length;
    tell(db, actorOf(user), id, "Investigation written", left ? `${left} of its ${INVESTIGATION_KEYS.length} parts still to write.` : "Every part is written.", { before: line.report.investigation, after: next }, now);
  });
}

export function finishInvestigation(db: Db, user: User, id: number, input: { at: string; document: DocumentInput | null }, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayInvestigate(user, line)) throw new AegisError("The investigation is written by its owner, Quality, the store and Toll Manufacturing.");
  if (!line.report.assessed_at) throw new AegisError("It is assessed first.");
  if (line.step("report")) throw new AegisError("The investigation is already finished.");
  const missing = investigationMissing(line.report);
  if (missing.length) throw new AegisError(`The investigation still needs: ${missing.join("; ")}.`);
  const at = moment(input.at, "the end of the investigation", now, line.report.assessed_at);
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, stepLabel("report"), `${showTime(at)}. ${line.report.investigation.cause}`, { after: { at, ...line.report.investigation, ...(doc ? { document: doc.title } : {}) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    addEvent(db, user, id, { kind: "report", at }, entry, now);
    settle(db, id, now);
  });
}

/** A CAPA already open for the same cause may cover this report too. A Quality Approver says so, and why. */
export function coverByCapa(db: Db, user: User, id: number, number: string, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "says so");
  if (!line.step("report")) throw new AegisError("Its CAPA is settled once the investigation is finished.");
  if (line.capaSettled) throw new AegisError("Its CAPA is already settled.");
  const capa = number.trim() ? recordByNumber(db, number) : null;
  if (!capa || capa.kind !== "capa") throw new AegisError("Please write the number of a CAPA in the log, such as CAPA-2026-001.");
  if (isEnded(capa)) throw new AegisError(`${capa.number} is ${STATES[capa.state].toLowerCase()}. Only an open CAPA covers another report.`);
  const why = lines(reason, "why it covers this report", 5, 2000);
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, `${capa.number} covers it`, why, { after: { capa: capa.number }, reason: why }, now);
    addEvent(db, user, id, { kind: "covered", at: now, ref: capa.number, detail: why }, entry, now);
    tell(db, actorOf(user), capa.id, `It covers ${r.number} too`, why, { after: { nonconformance: r.number } }, now);
    settle(db, id, now);
  });
}

// ── Part D: the disposition and the close (RL-11, RL-12) ──

export function dispose(db: Db, user: User, id: number, input: { disposition: string; reason: string; at: string }, now = nowIso()) {
  const sign = signature(db, user);
  const { r, line } = open(db, user, id, now);
  sign(r.kind, r.number, `decision on the stock of ${r.number}`);
  approverOf(user, r, "decides what happens to the stock");
  if (!line.step("report")) throw new AegisError("The stock is decided on once its investigation is finished.");
  if (line.step("done")) throw new AegisError("The disposition is carried out, so it stays.");
  const d = oneOf(input.disposition, DISPOSITIONS, "what happens to the stock");
  if (line.report.stage === "falsified" && d !== "authority") throw new AegisError("A suspected falsified product goes to the Authority, and never returns to the market.");
  if (d === "release" && !["receipt", "release", "return"].includes(line.report.stage)) throw new AegisError("Stock is released only while it is still under quarantine, or when it is a returned pack.");
  // RL-05, RL-11: a batch the QA Manager rejected is never released through its report.
  if (d === "release" && line.report.release_id && db.prepare("SELECT 1 FROM br_decisions WHERE record_id = ? AND decision = 'rejected'").get(line.report.release_id)) {
    throw new AegisError(`The QA Manager rejected ${line.report.release}, so this report never releases its stock.`);
  }
  const why = lines(input.reason, "why", 5, 4000);
  const at = moment(input.at, "the disposition", now, line.step("report")?.at);
  const was = line.disposition;
  tx(db, () => {
    db.prepare("INSERT INTO nc_dispositions (record_id, no, disposition, reason, at, by_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, dispositionsOf(db, id).length + 1, d, why, at, user.id, now);
    tell(db, actorOf(user), id, `${was ? "Decided again" : "Decided"}: ${DISPOSITIONS[d].label.toLowerCase()}`, `${why} ${showTime(at)}.`, { before: was ? { disposition: DISPOSITIONS[was.disposition].label } : undefined, after: { disposition: DISPOSITIONS[d].label, at }, reason: why }, now);
    settle(db, id, now);
  });
}

/** The stage follows what is written, both ways. */
function settle(db: Db, id: number, now: string) {
  const r = getRecord(db, id) as QaRecord;
  if (isEnded(r)) return;
  const { state } = ncLine(db, r, now);
  if (state !== r.state) setState(db, id, state);
}

/** `drafted` is the model when Claude drafted the conclusion (GEN-11). */
export function closeReport(db: Db, user: User, id: number, conclusion: string, now = nowIso(), drafted: string | null = null) {
  const sign = signature(db, user);
  const { r, line } = open(db, user, id, now);
  sign(r.kind, r.number, `closure of ${r.number}`);
  approverOf(user, r, "closes it");
  if (line.state !== "close") throw new AegisError(`Still missing: ${line.duties.filter((d) => !d.done && d.key !== "close").map((d) => d.what).join("; ")}.`);
  const text = lines(conclusion, "its conclusion", 5, 4000);
  tx(db, () => {
    // RL-13: the quantities agree, so whoever closes it signs that as well, and nobody writes it as a step of its own.
    if (!line.step("reconciled")) {
      const equal = `Counted by AEGIS: ${line.stock.map((l) => `batch ${l.batch}, ${l.quantity.toLocaleString("en")} set apart and ${(l.carried as number).toLocaleString("en")} carried out`).join("; ")}.`;
      addEvent(db, user, id, { kind: "reconciled", at: now, detail: equal }, tell(db, actorOf(user), id, STEPS.reconciled.label, equal, {}, now), now);
    }
    tell(db, actorOf(user), id, "Report closed", withDrafted(text, drafted, user, "the conclusion"), { state: "closed", after: { conclusion: text, ...draftedAfter(drafted) } }, now);
    endRecord(db, user, r, "closed", text, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} is closed`, now);
  });
}

/** Why it can no longer be withdrawn, or null. */
export function withdrawStops(db: Db, line: Pick<NcLine, "report" | "dispositions">): string | null {
  if (line.report.stage === "falsified") return "A suspected falsified product goes on to its end.";
  if (line.dispositions.length) return "The stock was decided on, so it goes on to its end.";
  if (line.report.release_id && (getRecord(db, line.report.release_id) as QaRecord).state === "rejected") return "It holds a rejected batch, so it goes on to its end.";
  return null;
}
/** A report made twice, or of something that does not fail a requirement, is withdrawn by a Quality Approver. */
export function withdrawReport(db: Db, user: User, id: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "withdraws it");
  const stop = withdrawStops(db, line);
  if (stop) throw new AegisError(stop);
  const why = requireReason(reason);
  tx(db, () => {
    tell(db, actorOf(user), id, "Report withdrawn", why, { state: "withdrawn", reason: why }, now);
    endRecord(db, user, r, "withdrawn", why, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} was withdrawn`, now);
  });
}
