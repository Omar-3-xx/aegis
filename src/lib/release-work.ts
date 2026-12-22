import { signature } from "./signature.ts";
import { AegisError, audit, requireReason } from "./audit.ts";
import { draftedAfter, draftedSaid } from "./claude-draft.ts";
import { mayWrite, readyDocument, type DocumentInput } from "./issue-manager.ts";
import { lines, oneOf, words, worker } from "./issue-setup.ts";
import { blocksRelease } from "./deviation.ts";
import { raiseFromRelease } from "./nonconformance-work.ts";
import {
  addRecord, checkRecord, endRecord, getRecord, isEnded, isQuality, keepEvidence, mayDeputise, keptNumber, nextNumber, openRecordFor, recordFor, runs, setState, tell, type QaRecord,
} from "./quality-record.ts";
import { expiryOf, moment, PARTS, short } from "./quality-steps.ts";
import {
  allClear, ANSWERS, batchName, CHECK_KEYS, CHECKS, checklistMissing, DECISIONS, decisionsOf, isDelegate, listReleases, mayStore, mayWriteStep, monthOfReleases, RECEIPT, RECEIPT_KEYS,
  releaseLine, sameBatch, stepLabel, stepOpen, STEPS, type Batch, type Checklist, type Receipt, type ReleaseLine, type StepKind,
} from "./release.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, nowIso, showDate, showTime } from "./time.ts";
import { actorOf, assertCan, has, type User } from "./users.ts";

/** Everything that changes a batch release (RL-01 to RL-08). Each checks the person, the stage and the time, then writes the journal and the audit record with the change. */

function open(db: Db, user: User, id: number, now: string): { r: QaRecord; line: ReleaseLine } {
  const r = openRecordFor(db, user, "release", id);
  return { r, line: releaseLine(db, r, now) };
}

/** A released batch may be closed already. What happens to its stock then is kept in the audit trail, as its journal is closed. */
function say(db: Db, user: User, r: QaRecord, comment: string, detail: string, values: { before?: unknown; after?: unknown; reason?: string }, now: string) {
  if (!isEnded(getRecord(db, r.id) as QaRecord)) tell(db, actorOf(user), r.id, comment, detail, values, now);
  else audit(db, actorOf(user), { action: comment, entity: "release", ref: r.number, summary: `${r.number}: ${comment}. ${detail}`, ...values }, now);
}

// ── Into quarantine (RL-01) ──

export type BatchInput = { product: string; strength: string; form: string; pack: string; maker: string; batch: string; quantity: string; unit: string; madeOn: string; expiry: string; arrivedAt: string; deliveryRef: string };
export type ReleaseInput = BatchInput & { ownerId: number; number: string; ownRef: string };

/** A quantity as people read it: 2,400. */
const count = (n: number) => n.toLocaleString("en");
const MONTH = /^(0[1-9]|1[0-2])\/20\d{2}$/;
function checkBatch(input: BatchInput, now: string, arrivedFrom?: string) {
  const expiry = expiryOf(input.expiry);
  if (!expiry) throw new AegisError("Please give the expiry, as on the pack, such as 06/2028.");
  const quantity = Number(input.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new AegisError("Please give the quantity received, in whole units.");
  const madeOn = input.madeOn.trim();
  if (madeOn && !MONTH.test(madeOn)) throw new AegisError("The manufacturing date is written as on the pack, such as 06/2026.");
  const arrivedAt = moment(input.arrivedAt, "its arrival", now, arrivedFrom);
  const month = (mmyyyy: string) => `${mmyyyy.slice(3)}-${mmyyyy.slice(0, 2)}`;
  if (month(expiry) < arrivedAt.slice(0, 7)) throw new AegisError("A product is never received after its expiry date. Report it on a non-conformance report instead.");
  if (madeOn && month(madeOn) > month(expiry)) throw new AegisError("It cannot expire before it was made.");
  return {
    product: words(input.product, "the product", 2, 200), strength: short(input.strength, "the strength"), form: short(input.form, "the dosage form"), pack: short(input.pack, "the pack size"),
    maker: words(input.maker, "the manufacturer", 2, 200), batch: words(input.batch, "the batch number", 1, 120), quantity, unit: words(input.unit, "the unit, such as packs", 2, 40), madeOn, expiry, arrivedAt,
    deliveryRef: short(input.deliveryRef, "the delivery note"),
  };
}
type Checked = ReturnType<typeof checkBatch>;
const batchSaid = (b: Checked) => ({
  product: [b.product, b.strength, b.form, b.pack].filter(Boolean).join(", "), manufacturer: b.maker, batch: b.batch, quantity: `${count(b.quantity)} ${b.unit}`, made: b.madeOn, expiry: b.expiry, arrived: b.arrivedAt, deliveryNote: b.deliveryRef,
});
const oldBatch = (b: Batch): Checked => ({ product: b.product, strength: b.strength, form: b.form, pack: b.pack, maker: b.maker, batch: b.batch, quantity: b.quantity, unit: b.unit, madeOn: b.made_on, expiry: b.expiry, arrivedAt: b.arrived_at, deliveryRef: b.delivery_ref });
const recordOf = (db: Db, user: User, b: Checked, ownerId: number, ownRef: string, old: QaRecord | null = null) => checkRecord(db, user, {
  title: batchName(b), details: `${count(b.quantity)} ${b.unit} from ${b.maker}, received into quarantine on ${showTime(b.arrivedAt)}.`, touches: "", department: "QA", site: "", ownRef, ownerId, issueId: old?.issue_id ?? null,
}, { details: "what arrived", owner: "who follows it for Quality" }, old);

/** The store or Quality enters a delivery as it arrives. It is in quarantine, with its number, until Quality releases it. */
export function openRelease(db: Db, user: User, input: ReleaseInput, now = nowIso()): number {
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  const b = checkBatch(input, now);
  const owner = worker(db, input.ownerId, "who follows it for Quality");
  if (!isQuality(owner)) throw new AegisError(`${owner.name} is not in Quality. Please choose the person of Quality who follows it.`);
  const row = recordOf(db, user, b, owner.id, input.ownRef);
  const twin = sameBatch(db, b.product, b.batch);
  if (twin) throw new AegisError(`Batch ${b.batch} of ${b.product} is already in the register as ${twin.number}.`);
  const number = isQuality(user) && input.number.trim() ? keptNumber(db, input.number, /^BR-\d{4}-\d{3}$/, "BR-2026-001") : nextNumber(db, "release", cairoDay(now));
  return tx(db, () => {
    const id = addRecord(db, user, "release", number, "quarantine", row, cairoDay(now), now);
    db.prepare(
      `INSERT INTO br_releases (record_id, product, strength, form, pack, maker, batch, quantity, unit, made_on, expiry, arrived_at, delivery_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, b.product, b.strength, b.form, b.pack, b.maker, b.batch, b.quantity, b.unit, b.madeOn, b.expiry, b.arrivedAt, b.deliveryRef);
    tell(db, actorOf(user), id, "Received into quarantine", `${batchName(b)}: ${count(b.quantity)} ${b.unit} from ${b.maker}, ${showTime(b.arrivedAt)}. ${owner.name} follows it for Quality.`, {
      after: { ...batchSaid(b), owner: owner.name },
    }, now);
    return id;
  });
}

/** Corrects what the batch is, until its checklist is finished. What a decision stood on is never rewritten. */
export function editBatch(db: Db, user: User, id: number, input: BatchInput & { ownRef: string }, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  if (!runs(user, r) && !mayStore(user, line)) throw new AegisError("Only its owner, the store or Quality corrects the batch.");
  if (line.batch.checked_at || line.decision) throw new AegisError("The checklist stands on what the batch is, so that is never rewritten. Write what is new in the journal.");
  const why = requireReason(reason);
  const b = checkBatch(input, now);
  const row = recordOf(db, user, b, r.owner_id, input.ownRef, r);
  const before = { ...batchSaid(oldBatch(line.batch)), reference: r.own_ref };
  const after = { ...batchSaid(b), reference: row.ownRef };
  if (JSON.stringify(before) === JSON.stringify(after)) throw new AegisError("Nothing was changed.");
  const twin = sameBatch(db, b.product, b.batch);
  if (twin && twin.number !== r.number) throw new AegisError(`Batch ${b.batch} of ${b.product} is already in the register as ${twin.number}.`);
  tx(db, () => {
    db.prepare("UPDATE qa_records SET title = ?, details = ?, own_ref = ? WHERE id = ?").run(row.title, row.details, row.ownRef, id);
    db.prepare("UPDATE br_releases SET product = ?, strength = ?, form = ?, pack = ?, maker = ?, batch = ?, quantity = ?, unit = ?, made_on = ?, expiry = ?, arrived_at = ?, delivery_ref = ? WHERE record_id = ?").run(
      b.product, b.strength, b.form, b.pack, b.maker, b.batch, b.quantity, b.unit, b.madeOn, b.expiry, b.arrivedAt, b.deliveryRef, id,
    );
    tell(db, actorOf(user), id, "Batch corrected", why, { before, after, reason: why }, now);
  });
}

// ── The receipt (RL-02) ──

export type ReceiptInput = { answers: Record<string, { answer: string; note: string }>; at: string };

/** The store checks the delivery against the order and the delivery note, once. A no is reported on a non-conformance report. */
export function checkReceipt(db: Db, user: User, id: number, input: ReceiptInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayStore(user, line)) throw new AegisError("The receipt is checked by the store, whoever entered the batch, its owner or Quality.");
  if (line.batch.receipt_at) throw new AegisError("The receipt is already checked.");
  const receipt: Receipt = {};
  for (const key of RECEIPT_KEYS) {
    const a = input.answers[key];
    if (a?.answer !== "yes" && a?.answer !== "no") throw new AegisError(`Please answer: ${RECEIPT[key].toLowerCase()}.`);
    receipt[key] = { answer: a.answer, note: a.answer === "no" ? lines(a.note, `what is wrong: ${RECEIPT[key].toLowerCase()}`, 5, 1000) : short(a.note, "the note", 1000) };
  }
  const at = moment(input.at, "the check", now, line.batch.arrived_at);
  const failed = RECEIPT_KEYS.filter((k) => receipt[k]?.answer === "no");
  tx(db, () => {
    db.prepare("UPDATE br_releases SET receipt = ?, receipt_at = ?, receipt_by = ? WHERE record_id = ?").run(JSON.stringify(receipt), at, user.id, id);
    tell(db, actorOf(user), id, failed.length ? "Receipt checked: something failed" : "Receipt checked", failed.length ? `${failed.map((k) => `${RECEIPT[k]}: no. ${receipt[k]?.note}`).join(" ")} It is reported on a non-conformance report the same working day.` : `Every check passed, ${showTime(at)}.`, {
      after: { at, ...Object.fromEntries(RECEIPT_KEYS.map((k) => [RECEIPT[k], receipt[k]?.answer === "yes" ? "Yes" : `No: ${receipt[k]?.note}`])) },
    }, now);
    settle(db, id, now);
  });
}

// ── The batch file (RL-03) and the manager's review (RL-05) ──

export type StepInput = { kind: string; at: string; ref: string; detail: string; document: DocumentInput | null };

export function recordStep(db: Db, user: User, id: number, input: StepInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  const kind = oneOf(input.kind, STEPS, "what was done") as StepKind;
  const s = STEPS[kind];
  if (!mayWriteStep(user, line, kind)) throw new AegisError(s.part === "approver" ? "The QA Manager, a Quality Approver who did not sign the release, reviews it." : `That step is written by its owner, Quality or ${PARTS[s.part]}.`);
  if (!stepOpen(line, kind)) {
    if (!s.many && line.step(kind)) throw new AegisError("That is already written. If it is wrong, strike it out first, with the reason.");
    throw new AegisError(s.after && !line.step(s.after) ? `Something comes before it: ${stepLabel(s.after).charAt(0).toLowerCase()}${stepLabel(s.after).slice(1)}.` : "That step cannot be written at this stage.");
  }
  const from = kind === "manager_review" ? line.decision?.at : (s.after && line.step(s.after)?.at) || line.batch.arrived_at;
  const at = moment(input.at, "this step", now, from);
  const detail = lines(input.detail, s.detail.charAt(0).toLowerCase() + s.detail.slice(1), 2, 4000);
  const ref = short(input.ref, "the reference");
  if (s.evidence && !input.document) throw new AegisError("Please add the batch file, or a list of what it holds, as evidence.");
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, s.label, [showTime(at), ref, detail].filter(Boolean).join(". "), { after: { at, ...(ref ? { reference: ref } : {}), detail, ...(doc ? { document: doc.title } : {}) } }, now);
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    db.prepare("INSERT INTO br_events (record_id, kind, at, ref, detail, by_id, recorded_at, journal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, kind, at, ref, detail, user.id, now, entry);
    settle(db, id, now, user);
  });
}

/** A step written by mistake is struck out and stays in sight. The checklist stands on the file, so after it the file stays. */
export function strikeStep(db: Db, user: User, id: number, eventId: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  const e = line.events.find((x) => x.id === eventId);
  if (!e || e.struck_at) throw new AegisError("That step is not in the record, or is already struck out.");
  if (e.kind === "manager_review" ? !has(user, "quality_approver") : !runs(user, r)) throw new AegisError("Only its owner, or Quality, strikes out a step.");
  if ((e.kind === "file_complete" || e.kind === "registration") && line.batch.checked_at) throw new AegisError("The checklist stands on that step, so it stays.");
  if (e.kind === "registration" && line.step("file_complete")) throw new AegisError(`"${stepLabel("file_complete")}" stands on it. Strike that out first.`);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE br_events SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE id = ?").run(now, user.id, why, e.id);
    tell(db, actorOf(user), id, "Step struck out", `${stepLabel(e.kind)}, ${showTime(e.at)}. ${why}`, { before: { step: stepLabel(e.kind), at: e.at }, reason: why }, now);
    settle(db, id, now);
  });
}

// ── The checklist, Part A (RL-04) ──

/** Quality answers the nine checks, each with its evidence; a no, and a check that does not apply, say why. */
export function saveChecklist(db: Db, user: User, id: number, answers: Record<string, { answer: string; evidence: string; note: string }>, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!isQuality(user)) throw new AegisError("The checklist is completed by Quality.");
  if (line.state !== "review" && line.state !== "held") throw new AegisError(line.batch.checked_at ? "The checklist is finished, so it is locked." : "The checklist is completed once the receipt is checked and the batch file is complete.");
  const next: Checklist = {};
  for (const key of CHECK_KEYS) {
    const a = answers[key];
    if (!a?.answer) continue;
    const answer = oneOf(a.answer, ANSWERS, `the answer to "${CHECKS[key].label}"`);
    const evidence = answer === "na" ? short(a.evidence, "the evidence", 1000) : words(a.evidence, `the evidence for "${CHECKS[key].label}"`, 2, 1000);
    const note = answer === "yes" ? short(a.note, "the note", 2000) : lines(a.note, answer === "no" ? `why "${CHECKS[key].label}" is no` : `why "${CHECKS[key].label}" does not apply`, 5, 2000);
    next[key] = { answer, evidence, note };
  }
  if (JSON.stringify(next) === JSON.stringify(line.batch.checklist)) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE br_releases SET checklist = ? WHERE record_id = ?").run(JSON.stringify(next), id);
    const left = checklistMissing(next).length;
    tell(db, actorOf(user), id, "Checklist written", left ? `${left} of its ${CHECK_KEYS.length} checks still to answer.` : "Every check is answered.", { before: line.batch.checklist, after: next }, now);
  });
}

/** The checklist is finished: it is locked, and the days to decide begin. */
export function finishChecklist(db: Db, user: User, id: number, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!isQuality(user)) throw new AegisError("The checklist is completed by Quality.");
  if (line.state !== "review" && line.state !== "held") throw new AegisError(line.batch.checked_at ? "The checklist is already finished." : "The checklist is finished once the receipt is checked and the batch file is complete.");
  const missing = checklistMissing(line.batch.checklist);
  if (missing.length) throw new AegisError(`Still to answer: ${missing.join("; ")}.`);
  const clear = allClear(line.batch.checklist);
  tx(db, () => {
    db.prepare("UPDATE br_releases SET checked_at = ?, checked_by = ?, check_no = check_no + 1 WHERE record_id = ?").run(now, user.id, id);
    tell(db, actorOf(user), id, line.batch.check_no ? "Checklist finished again" : "Checklist finished", clear ? "Every check is yes or not applicable." : `Answered no: ${CHECK_KEYS.filter((k) => line.batch.checklist[k]?.answer === "no").map((k) => CHECKS[k].label).join(", ")}.`, {
      after: Object.fromEntries(CHECK_KEYS.map((k) => [CHECKS[k].label, ANSWERS[line.batch.checklist[k]?.answer as keyof typeof ANSWERS]])),
    }, now);
    settle(db, id, now);
  });
}

// ── The decision, Part B (RL-05, RL-07) ──

export type DecideInput = { decision: string; reason: string; waitingFor: string; at: string };

/** Whether this person decides as the QA Manager, as the QA delegate, or not at all, and why not. */
export function decidesAs(db: Db, user: User, line: Pick<ReleaseLine, "batch">): { delegate: boolean } | { stop: string } {
  if (!mayWrite(user)) return { stop: "The Inspector role reads only." };
  if (line.batch.receipt_by_id === user.id) return { stop: "You checked its receipt, so somebody else decides on it." };
  if (has(user, "quality_approver") && line.batch.checked_by_id !== user.id) return { delegate: false };
  // Asked again on the day, as when they were named: a role taken away since, or given, ends it.
  if (isDelegate(db, user.id) && mayDeputise(user)) return { delegate: true };
  return { stop: line.batch.checked_by_id === user.id && has(user, "quality_approver") ? "You completed its checklist, so another Quality Approver, or the QA delegate, decides on it." : "A batch is decided by the QA Manager, or by the QA delegate named in writing." };
}

export function decideRelease(db: Db, user: User, id: number, input: DecideInput, now = nowIso()) {
  const sign = signature(db, user);
  const { r, line } = open(db, user, id, now);
  sign(r.kind, r.number, `batch release decision, ${r.number}`);
  if (line.state !== "decide") throw new AegisError("It is decided once its checklist is finished.");
  const as = decidesAs(db, user, line);
  if ("stop" in as) throw new AegisError(as.stop);
  const decision = oneOf(input.decision, DECISIONS, "the decision");
  if (decision === "released" && !allClear(line.batch.checklist)) throw new AegisError("A batch is released only when every check is yes or not applicable. There is no conditional release.");
  const deviations = decision === "released" ? blocksRelease(db, line.batch.product, line.batch.batch) : [];
  if (deviations.length) throw new AegisError(`${deviations.join(", ")} touches this batch, and the QA Manager has not decided to release it. The batch is released once that is decided.`);
  const why = lines(input.reason, "why", 5, 4000);
  const waiting = decision === "held" ? lines(input.waitingFor, "the information it waits for", 5, 1000) : "";
  const at = moment(input.at, "the decision", now, line.batch.checked_at);
  const no = decisionsOf(db, id).length + 1;
  const signer = `${user.name}${as.delegate ? ", QA delegate" : ""}`;
  tx(db, () => {
    db.prepare("INSERT INTO br_decisions (record_id, no, check_no, decision, reason, waiting_for, delegate, at, by_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, no, line.batch.check_no, decision, why, waiting, as.delegate ? 1 : 0, at, user.id, now);
    tell(db, actorOf(user), id, `${DECISIONS[decision].split(" ")[0]} by ${signer}`, `${why}${waiting ? ` It waits for: ${waiting}` : ""} ${showTime(at)}.`, {
      after: { decision: DECISIONS[decision], by: signer, at, ...(waiting ? { waitingFor: waiting } : {}) }, reason: why,
    }, now);
    if (decision === "held") {
      // A hold opens Part A again: the checklist is completed once more when what it waits for arrives.
      db.prepare("UPDATE br_releases SET checked_at = NULL, checked_by = NULL WHERE record_id = ?").run(id);
      settle(db, id, now);
    } else if (decision === "rejected") {
      const b = line.batch;
      const ncr = raiseFromRelease(db, user, r, { product: b.product, strength: b.strength, maker: b.maker, batch: b.batch, quantity: b.quantity, unit: b.unit, expiry: b.expiry, failed: why }, now);
      const conclusion = `${why} The stock is under ${ncr}.${as.delegate ? ` Signed by ${user.name} as the QA delegate.` : ""}`;
      tell(db, actorOf(user), id, "Release ended: rejected", conclusion, { state: "rejected", after: { nonconformance: ncr } }, now);
      endRecord(db, user, r, "rejected", conclusion, cairoDay(now), now);
    } else settle(db, id, now, user);
  });
}

// ── Into saleable stock, Part C (RL-07) ──

export type StockInput = { quantity: string; ref: string; at: string };

/** The store moves a released batch into saleable stock, on a copy of the signed certificate. The release then closes. */
export function intoStock(db: Db, user: User, id: number, input: StockInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayStore(user, line)) throw new AegisError("The batch is moved into stock by the store, whoever entered it, its owner or Quality.");
  if (line.decision?.decision !== "released") throw new AegisError("A batch goes into saleable stock only after its release is signed.");
  if (line.batch.stocked_at) throw new AegisError("It is already in saleable stock.");
  if (line.hold) throw new AegisError("The batch is on hold. It waits for Quality's decision.");
  // DV-07: a deviation that touches the batch keeps it out until the QA Manager decides to release it, even after the release.
  const deviations = blocksRelease(db, line.batch.product, line.batch.batch);
  if (deviations.length) throw new AegisError(`${deviations.join(", ")} touches this batch, and the QA Manager has not decided to release it. It goes into stock once that is decided.`);
  // RL-08, RL-11: so does a non-conformance report on it, until that report releases the stock.
  if (line.setApart.length) throw new AegisError(`${line.setApart.join(", ")} has this stock set apart. It goes into stock once that report releases it.`);
  const quantity = Number(input.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new AegisError("Please give the quantity moved, in whole units.");
  if (quantity > line.batch.quantity) throw new AegisError(`Only ${count(line.batch.quantity)} ${line.batch.unit} were received.`);
  const ref = short(input.ref, "the stock record");
  const at = moment(input.at, "the move", now, line.decision.at);
  tx(db, () => {
    db.prepare("UPDATE br_releases SET stocked_at = ?, stocked_by = ?, stocked_qty = ?, stock_ref = ? WHERE record_id = ?").run(at, user.id, quantity, ref, id);
    tell(db, actorOf(user), id, "Moved into saleable stock", `${count(quantity)} ${line.batch.unit}${quantity < line.batch.quantity ? ` of the ${count(line.batch.quantity)} received` : ""}, ${showTime(at)}.${ref ? ` ${ref}.` : ""}`, { after: { quantity, at, ...(ref ? { stockRecord: ref } : {}) } }, now);
    settle(db, id, now, user);
  });
}

/** The stage follows what is written. A release closes itself once it is in stock and, for a delegate's release, reviewed. */
function settle(db: Db, id: number, now: string, by?: User) {
  const r = getRecord(db, id) as QaRecord;
  if (isEnded(r)) return;
  const line = releaseLine(db, r, now);
  if (line.state !== r.state) setState(db, id, line.state);
  const d = line.decision;
  if (by && d?.decision === "released" && line.batch.stocked_at && (!d.delegate || line.step("manager_review"))) {
    const conclusion = `Released by ${d.by}${d.delegate ? ", QA delegate, and reviewed by the QA Manager" : ""} on ${showDate(cairoDay(d.at))}. ${count(line.batch.stocked_qty ?? 0)} ${line.batch.unit} in saleable stock since ${showTime(line.batch.stocked_at)}.`;
    tell(db, actorOf(by), id, "Release closed", conclusion, { state: "closed" }, now);
    endRecord(db, by, { ...r, state: line.state }, "closed", conclusion, cairoDay(now), now);
  }
}

// ── Holds of released stock (RL-08) ──

/** Anybody who may write puts released stock on hold, at once, with the reason and where it came from. */
export function putHold(db: Db, user: User, id: number, input: { reason: string; sourceRef: string }, now = nowIso()) {
  if (!mayWrite(user)) throw new AegisError("The Inspector role reads only.");
  const r = recordFor(db, user, "release", id);
  const line = releaseLine(db, r, now);
  if (line.decision?.decision !== "released") throw new AegisError("Only a released batch is put on hold. Until then it is in quarantine.");
  if (line.hold) throw new AegisError(`It is already on hold since ${showTime(line.hold.at)}.`);
  const why = lines(input.reason, "why its quality is in doubt", 5, 2000);
  const source = short(input.sourceRef, "the deviation, complaint, recall or information it comes from");
  tx(db, () => {
    db.prepare("INSERT INTO br_holds (record_id, at, by_id, reason, source_ref, recorded_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, now, user.id, why, source, now);
    say(db, user, r, "Released stock put on hold", `${why}${source ? ` From ${source}.` : ""} It waits for Quality's decision.`, { after: { reason: why, ...(source ? { from: source } : {}) } }, now);
  });
}

/** A Quality Approver lifts a hold, with the reason. A hold that finds a fault is taken by a non-conformance report instead. */
export function liftHold(db: Db, user: User, id: number, reason: string, now = nowIso()) {
  assertCan(user, "approveQuality");
  const r = recordFor(db, user, "release", id);
  const line = releaseLine(db, r, now);
  const hold = line.hold;
  if (!hold) throw new AegisError("It is not on hold.");
  const why = lines(reason, "why its quality is no longer in doubt", 5, 2000);
  tx(db, () => {
    db.prepare("UPDATE br_holds SET lifted_at = ?, lifted_by = ?, lift_reason = ? WHERE id = ?").run(now, user.id, why, hold.id);
    say(db, user, r, "Hold lifted", why, { before: { held: hold.reason }, reason: why }, now);
  });
}

// ── Withdrawn from the register (RL-01) ──

export function withdrawRelease(db: Db, user: User, id: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  assertCan(user, "approveQuality");
  if (line.decisions.length) throw new AegisError("It was decided on, so it goes on to its end.");
  const why = requireReason(reason);
  tx(db, () => {
    tell(db, actorOf(user), id, "Withdrawn from the register", why, { state: "withdrawn", reason: why }, now);
    endRecord(db, user, r, "withdrawn", why, cairoDay(now), now);
  });
}

// ── QA delegates (RL-06) ──

/** The QA Manager names in writing who releases batches in his absence. */
export function nameDelegate(db: Db, user: User, userId: number, letter: string, now = nowIso()) {
  assertCan(user, "approveQuality");
  const person = worker(db, userId, "the QA delegate");
  if (!isQuality(person)) throw new AegisError(`${person.name} is not in Quality. A QA delegate is a person of Quality, trained in QAS012.`);
  if (!mayDeputise(person)) throw new AegisError(`${person.name} is a System Administrator, and a QA delegate decides batches in the QA Manager's place: never a System Administrator.`);
  if (person.id === user.id) throw new AegisError("Somebody else is named as your delegate.");
  if (isDelegate(db, person.id)) throw new AegisError(`${person.name} is already a QA delegate.`);
  const text = lines(letter, "the letter that names them: its reference, and when they may sign", 3, 2000);
  tx(db, () => {
    db.prepare("INSERT INTO br_delegates (user_id, letter, named_at, named_by) VALUES (?, ?, ?, ?)").run(person.id, text, now, user.id);
    audit(db, actorOf(user), { action: "QA delegate named", entity: "release-delegate", ref: person.name, summary: `${user.name} named ${person.name} QA delegate, to release batches in the QA Manager's absence. ${text}`, after: { delegate: person.name, letter: text } }, now);
  });
}

export function endDelegate(db: Db, user: User, delegateId: number, reason: string, now = nowIso()) {
  assertCan(user, "approveQuality");
  const g = db.prepare("SELECT g.id, u.name FROM br_delegates g JOIN users u ON u.id = g.user_id WHERE g.id = ? AND g.ended_at IS NULL").get(delegateId) as { id: number; name: string } | undefined;
  if (!g) throw new AegisError("That person is not a QA delegate now.");
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE br_delegates SET ended_at = ?, ended_by = ?, ended_reason = ? WHERE id = ?").run(now, user.id, why, g.id);
    audit(db, actorOf(user), { action: "QA delegate ended", entity: "release-delegate", ref: g.name, summary: `${user.name} ended ${g.name}'s naming as QA delegate. ${why}`, reason: why }, now);
  });
}

// ── The month's report, reviewed (RL-12) ──

/** Every month Quality reads the report of releases and non-conformances. What it showed that day is kept with the review. */
/** `drafted` is the model when Claude drafted the note (GEN-11). */
export function reviewReport(db: Db, user: User, note: string, extra: Record<string, unknown>, now = nowIso(), drafted: string | null = null) {
  assertCan(user, "manageIssues");
  const text = lines(note, "what the review found, and what is done about it", 5, 4000);
  const month = cairoDay(now).slice(0, 7);
  const found = monthOfReleases(listReleases(db, user, { view: "all" }, now), month);
  tx(db, () => audit(db, actorOf(user), {
    action: "Release report reviewed", entity: "release-register", ref: month,
    summary: `${user.name} reviewed the release report: ${found.released.length} released, ${found.rejected.length} rejected, ${found.held.length} held this month; ${found.open} open, ${found.late.length} late. ${text}${drafted ? ` ${draftedSaid(drafted, user, "the note")}` : ""}`, after: { ...found, ...extra, note: text, ...draftedAfter(drafted) },
  }, now));
}

/** What a decision says in words, for the screens. */
export const decisionSaid = (d: { decision: keyof typeof DECISIONS; delegate: 0 | 1; by: string }) => `${DECISIONS[d.decision]}, by ${d.by}${d.delegate ? ", QA delegate" : ""}`;
