import { AegisError, requireReason } from "./audit.ts";
import { readyDocument, type DocumentInput } from "./issue-manager.ts";
import { lines, oneOf, wholeNumber, words, worker } from "./issue-setup.ts";
import {
  addRecord, approverOf, checkRecord, endRecord, getRecord, inState, isEnded, keepEvidence, keptNumber, nextNumber, openRecordFor, runs, setState, tell, tellIssue, type QaRecord, type RecordInput, type State,
} from "./quality-record.ts";
import { contacts } from "./recall-contacts.ts";
import {
  CLASSES, closeMissing, CUSTOMERS, decisionMissing, decisionsOf, gapsOf, HAZARD, HAZARD_KEYS, LEVELS, LIMITS, mayRecord, PARTS, recallLine, recallOf, reconcileMissing, SOURCES, stepLabel, STEPS, TYPES, type CustomerKind, type Hazard, type Level,
  type RecallClass, type RecallLine, type StepKind,
} from "./recall.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, cairoMinute, fromCairo, isDay, nowIso, showDate, showTime } from "./time.ts";
import { actorOf, assertCan, type User } from "./users.ts";

/** Everything that changes a recall (RC-01 to RC-08). Each checks the person, the stage and the time, then writes the journal and the audit record with the change. */

/** The recall, when this person may work on it now. */
function open(db: Db, user: User, id: number, now: string): { r: QaRecord; line: RecallLine } {
  const r = openRecordFor(db, user, "recall", id);
  return { r, line: recallLine(db, r, now) };
}

/** A moment typed in Cairo time. It has happened: never later than now, and never before what it follows. */
function moment(local: string, what: string, now: string, from?: string | null): string {
  const at = fromCairo(local);
  if (!at) throw new AegisError(`Please give the day and the time of ${what}, in Cairo time.`);
  if (at > now) throw new AegisError(`The time of ${what} has not come yet.`);
  // A form writes whole minutes, so the minute something happened in is not before it.
  if (from && cairoMinute(at) < cairoMinute(from)) throw new AegisError(`The time of ${what} cannot be before ${showTime(from)}.`);
  return at;
}
const dayStart = (day: string) => fromCairo(`${day}T00:00`) ?? fromCairo(`${day}T01:00`);
const short = (v: string, what: string, max = 200) => (v.trim() ? words(v, what, 1, max) : "");
const isReal = (line: Pick<RecallLine, "recall">) => line.recall.type === "voluntary" || line.recall.type === "statutory";
const unlocked = (line: RecallLine) => {
  if (line.step("reconciled")) throw new AegisError("The quantities are reconciled, so they are locked.");
};

// ── Opening one (RC-01) ──

export type LimitInput = { class: string; level: string; tellHours: string; doneDays: string };
export type RecallInput = RecordInput & LimitInput & {
  type: string; source: string; sourceRef: string; foundOn: string; product: string; strength: string; form: string; pack: string; maker: string; letterRef: string; letterAt: string; startedAt: string; number: string;
};
const LABELS = { details: "what is wrong, or what is rehearsed", owner: "who coordinates it" };

function checkRecall(input: RecallInput, today: string) {
  if (!isDay(input.foundOn) || input.foundOn > today) throw new AegisError("Please give the day it was found, today or earlier.");
  return {
    source: oneOf(input.source, SOURCES, "where it comes from"), sourceRef: short(input.sourceRef, "its reference"), foundOn: input.foundOn, product: words(input.product, "the product", 2, 200), strength: short(input.strength, "the strength"),
    form: short(input.form, "the form"), pack: short(input.pack, "the pack size"), maker: short(input.maker, "the manufacturer"),
  };
}

type Limits = { cls: RecallClass; level: Level; tell: number; done: number };
/** The class with its level and limits: those of the guideline, or the others the Authority set. */
function limitsOf(input: LimitInput, byAuthority: boolean): Limits {
  const cls = oneOf(input.class, CLASSES, "its class");
  const std = LIMITS[cls];
  const level = input.level ? oneOf(input.level, LEVELS, "how far it reaches") : std.level;
  const order = Object.keys(LEVELS);
  if (!byAuthority && order.indexOf(level) < order.indexOf(std.level)) throw new AegisError(`A recall of ${CLASSES[cls]} reaches further than that. Only the Authority sets less.`);
  return {
    cls, level, tell: byAuthority && input.tellHours.trim() ? wholeNumber(input.tellHours, "The hours to tell the customers", 1, 240) : std.tell, done: byAuthority && input.doneDays.trim() ? wholeNumber(input.doneDays, "The days to finish the recall", 1, 180) : std.done,
  };
}
const limitText = (s: Limits) => `It reaches: ${LEVELS[s.level].charAt(0).toLowerCase()}${LEVELS[s.level].slice(1)}. Customers are told within ${s.tell} hours, and the recall is done within ${s.done} days.`;
const limitFacts = (s: Limits) => ({ class: CLASSES[s.cls], level: LEVELS[s.level], tellWithinHours: s.tell, doneWithinDays: s.done });

function addDecision(db: Db, user: User, id: number, set: Limits | null, d: { reason: string; ceo?: string; ref?: string; byAuthority?: boolean; at: string }, now: string) {
  db.prepare("INSERT INTO rc_decisions (record_id, no, recall, class, level, tell_hours, done_days, reason, ceo, by_authority, ref, at, by_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, decisionsOf(db, id).length + 1, set ? 1 : 0, set?.cls ?? null, set?.level ?? null, set?.tell ?? null, set?.done ?? null, d.reason, d.ceo ?? "", d.byAuthority ? 1 : 0, d.ref ?? "", d.at, user.id, now,
  );
}

export function openRecall(db: Db, user: User, input: RecallInput, now = nowIso()): number {
  assertCan(user, "manageIssues");
  const today = cairoDay(now);
  const type = oneOf(input.type, TYPES, "what kind of recall it is");
  const row = checkRecord(db, user, input, LABELS);
  const c = checkRecall(input, today);
  const byLetter = type === "statutory" || type === "falsified";
  const letterRef = byLetter ? words(input.letterRef, "the reference of the Authority's letter", 2, 200) : "";
  const letterAt = byLetter ? moment(input.letterAt, "the Authority's letter", now) : null;
  const startedAt = type === "mock" ? moment(input.startedAt, "the start of the exercise", now) : null;
  const set = type === "statutory" ? limitsOf(input, true) : null;
  const number = input.number.trim() ? keptNumber(db, input.number, /^RCL-\d{4}-(0[1-9]|1[0-2])-\d{2}$/, "RCL-2026-12-01") : nextNumber(db, "recall", today);
  return tx(db, () => {
    const id = addRecord(db, user, "recall", number, type === "voluntary" ? "hazard" : "recalling", row, today, now);
    db.prepare("INSERT INTO rc_recalls (record_id, type, source, source_ref, found_on, product, strength, form, pack, maker, letter_ref, letter_at, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id, type, c.source, c.sourceRef, c.foundOn, c.product, c.strength, c.form, c.pack, c.maker, letterRef, letterAt, startedAt,
    );
    tell(db, actorOf(user), id, `${TYPES[type]} opened`, `${c.product}. ${row.title}`, {
      after: {
        title: row.title, type: TYPES[type], ...productFacts(c), source: SOURCES[c.source], reference: c.sourceRef, found: c.foundOn, details: row.details, coordinator: row.owner.name, ...(letterAt ? { letter: letterRef, letterAt } : {}), ...(startedAt ? { startedAt } : {}),
      },
    }, now);
    if (set && letterAt) {
      addDecision(db, user, id, set, { reason: "The Authority directed this recall in its letter.", ref: letterRef, byAuthority: true, at: letterAt }, now);
      tell(db, actorOf(user), id, `The Authority set ${CLASSES[set.cls]}`, `${letterRef}, ${showTime(letterAt)}. ${limitText(set)}`, { after: { ...limitFacts(set), letter: letterRef } }, now);
    }
    tellIssue(db, user, row.issueId, `${number} opened for this issue`, now);
    return id;
  });
}

const productFacts = (x: { product: string; strength: string; form: string; pack: string; maker: string }) => ({ product: [x.product, x.strength, x.form, x.pack].filter(Boolean).join(", "), manufacturer: x.maker });

/** Corrects what the record says until it is decided on. What a decision stood on is never rewritten. */
export function editRecall(db: Db, user: User, id: number, input: RecallInput, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  if (!runs(user, r)) throw new AegisError("Only its coordinator, or Quality, corrects the facts.");
  if (line.decisions.length) throw new AegisError("It was decided on these facts, so they are never rewritten. Write what is new in the journal.");
  const why = requireReason(reason);
  const row = checkRecord(db, user, { ...input, ownerId: r.owner_id }, LABELS, r);
  const c = checkRecall(input, cairoDay(now));
  const old = recallOf(db, id);
  tx(db, () => {
    db.prepare("UPDATE qa_records SET title = ?, details = ?, touches = ?, department = ?, site = ?, own_ref = ? WHERE id = ?").run(row.title, row.details, row.touches, row.department, row.site, row.ownRef, id);
    db.prepare("UPDATE rc_recalls SET source = ?, source_ref = ?, found_on = ?, product = ?, strength = ?, form = ?, pack = ?, maker = ? WHERE record_id = ?").run(c.source, c.sourceRef, c.foundOn, c.product, c.strength, c.form, c.pack, c.maker, id);
    tell(db, actorOf(user), id, "Facts corrected", why, {
      before: { title: r.title, details: r.details, ...productFacts(old), source: SOURCES[old.source], reference: old.source_ref, found: old.found_on }, after: { title: row.title, details: row.details, ...productFacts(c), source: SOURCES[c.source], reference: c.sourceRef, found: c.foundOn }, reason: why,
    }, now);
  });
}

// ── Its batches, its team and who received it (RC-01, RC-04) ──

export type BatchInput = { batch: string; expiry: string; madeOn: string; made: string; released: string };
const packsOf = (v: string, what: string) => (v.trim() ? wholeNumber(v, what, 0, 100_000_000) : null);

export function saveBatch(db: Db, user: User, id: number, batchId: number | null, input: BatchInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayRecord(user, line, "maker", "store")) throw new AegisError("Only its coordinator, Quality, Toll Manufacturing or the store writes its batches.");
  unlocked(line);
  const old = batchId ? line.batches.find((b) => b.id === batchId) : null;
  if (batchId && !old) throw new AegisError("That batch is not in this recall.");
  const batch = old?.batch ?? words(input.batch, "the batch number", 1, 60);
  if (!old && line.batches.some((b) => b.batch.toLowerCase() === batch.toLowerCase())) throw new AegisError(`Batch ${batch} is already in this recall.`);
  const expiry = input.expiry.trim();
  if (expiry && !/^(0[1-9]|1[0-2])\/20\d{2}$/.test(expiry)) throw new AegisError("The expiry is written as on the pack, such as 06/2028.");
  if (input.madeOn && (!isDay(input.madeOn) || input.madeOn > cairoDay(now))) throw new AegisError("Please give the day it was made, or leave it empty.");
  const made = packsOf(input.made, "The packs made");
  const released = packsOf(input.released, "The packs released");
  if (made !== null && released !== null && released > made) throw new AegisError("More packs cannot be released than were made.");
  const sent = line.balance.find((b) => b.batch.id === batchId)?.sent ?? 0;
  if (sent && (released === null || released < sent)) throw new AegisError(`${sent.toLocaleString("en")} packs of it are already counted as sent, so at least as many were released.`);
  tx(db, () => {
    if (old) db.prepare("UPDATE rc_batches SET expiry = ?, made_on = ?, made = ?, released = ? WHERE id = ?").run(expiry, input.madeOn, made, released, old.id);
    else db.prepare("INSERT INTO rc_batches (record_id, batch, expiry, made_on, made, released) VALUES (?, ?, ?, ?, ?, ?)").run(id, batch, expiry, input.madeOn, made, released);
    const said = [expiry && `Expiry ${expiry}`, made !== null && `${made.toLocaleString("en")} made`, released !== null && `${released.toLocaleString("en")} released`].filter(Boolean).join(", ");
    tell(db, actorOf(user), id, old ? `Batch ${batch} corrected` : `Batch ${batch} added`, said ? `${said}.` : "", {
      before: old ? { expiry: old.expiry, madeOn: old.made_on, made: old.made, released: old.released } : undefined, after: { batch, expiry, madeOn: input.madeOn, made, released },
    }, now);
  });
}

export function joinTeam(db: Db, user: User, id: number, part: string, userId: number, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  if (!runs(user, r)) throw new AegisError("Only its coordinator, or Quality, chooses the team.");
  const which = oneOf(part, PARTS, "their part");
  const person = worker(db, userId, "a person");
  if (line.team.some((m) => m.part === which && m.user_id === person.id)) throw new AegisError(`${person.name} already does that part.`);
  tx(db, () => {
    db.prepare("INSERT INTO rc_team (record_id, part, user_id, added_at) VALUES (?, ?, ?, ?)").run(id, which, person.id, now);
    tell(db, actorOf(user), id, `${person.name} joined the recall`, `${PARTS[which]}.`, { after: { part: PARTS[which], person: person.name } }, now);
  });
}

export function leaveTeam(db: Db, user: User, id: number, memberId: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  if (!runs(user, r)) throw new AegisError("Only its coordinator, or Quality, chooses the team.");
  const m = line.team.find((x) => x.id === memberId);
  if (!m) throw new AegisError("That person is not in the team.");
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE rc_team SET removed_at = ? WHERE id = ?").run(now, m.id);
    tell(db, actorOf(user), id, `${m.name} left the recall`, `${PARTS[m.part]}. ${why}`, { before: { part: PARTS[m.part], person: m.name }, reason: why }, now);
  });
}

/** Everyone Sato itself sent the batch to, from the contact list or by name. A distributor answers for its own customers. */
export function addCustomers(db: Db, user: User, id: number, input: { contacts: number[]; name: string; kind: string }, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayRecord(user, line)) throw new AegisError("Only its coordinator, Quality or its team writes who received it.");
  unlocked(line);
  if (line.step("mock_done")) throw new AegisError("The batch is already traced. Strike that step out first.");
  const add: { name: string; kind: CustomerKind; contact: number | null }[] = contacts(db).flatMap((k) => (input.contacts.includes(k.id) && Object.hasOwn(CUSTOMERS, k.kind) ? [{ name: k.name, kind: k.kind as CustomerKind, contact: k.id }] : []));
  if (input.name.trim()) add.push({ name: words(input.name, "the name", 2, 200), kind: oneOf(input.kind, CUSTOMERS, "what kind of customer it is"), contact: null });
  if (!add.length) throw new AegisError("Please choose who received the batch, or write a name.");
  const there = new Set(line.customers.map((c) => c.name.toLowerCase()));
  for (const a of add) {
    if (there.has(a.name.toLowerCase())) throw new AegisError(`${a.name} is already in the list.`);
    there.add(a.name.toLowerCase());
  }
  tx(db, () => {
    for (const a of add) db.prepare("INSERT INTO rc_customers (record_id, name, kind, contact_id, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, a.name, a.kind, a.contact, user.id, now);
    tell(db, actorOf(user), id, add.length === 1 ? "A customer added" : `${add.length} customers added`, `${add.map((a) => `${a.name} (${CUSTOMERS[a.kind].toLowerCase()})`).join(", ")}.`, { after: { customers: add.map((a) => a.name) } }, now);
    settle(db, id, now);
  });
}

// ── The hazard and the decision (RC-02) ──

export function saveHazard(db: Db, user: User, id: number, answers: Record<string, string>, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  inState(r, "hazard");
  if (!mayRecord(user, line, "pv", "maker")) throw new AegisError("The hazard is assessed by its coordinator, Quality, Pharmacovigilance and Toll Manufacturing.");
  const next: Hazard = {};
  for (const key of HAZARD_KEYS) if (answers[key]?.trim()) next[key] = lines(answers[key], `the answer to "${HAZARD[key]}"`, 2, 2000);
  if (JSON.stringify(next) === JSON.stringify(line.recall.hazard)) throw new AegisError("Nothing was changed.");
  tx(db, () => {
    db.prepare("UPDATE rc_recalls SET hazard = ? WHERE record_id = ?").run(JSON.stringify(next), id);
    const left = HAZARD_KEYS.length - Object.keys(next).length;
    tell(db, actorOf(user), id, "Hazard assessment written", left ? `${left} of its ${HAZARD_KEYS.length} questions still to answer.` : "Every question is answered.", { before: line.recall.hazard, after: next }, now);
  });
}

export type DecideInput = { recall: string; class: string; level: string; reason: string; ceo: string; at: string };

export function decideRecall(db: Db, user: User, id: number, input: DecideInput, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  inState(r, "hazard");
  approverOf(user, r, "decides it");
  const missing = decisionMissing(line);
  if (missing.length) throw new AegisError(`Before it is decided: ${missing.join("; ")}.`);
  if (input.recall !== "yes" && input.recall !== "no") throw new AegisError("Please say whether the batch is recalled.");
  const set = input.recall === "yes" ? limitsOf({ class: input.class, level: input.level, tellHours: "", doneDays: "" }, false) : null;
  const why = lines(input.reason, "why", 5, 4000);
  const ceo = words(input.ceo, "the name of the Chief Executive Officer, who decides it with you", 3, 100);
  const at = moment(input.at, "the decision", now, dayStart(line.recall.found_on));
  const said = `${why} Decided with ${ceo}, ${showTime(at)}.`;
  tx(db, () => {
    addDecision(db, user, id, set, { reason: why, ceo, at }, now);
    const after = { recall: !!set, ...(set ? limitFacts(set) : {}), decidedAt: at, with: ceo };
    if (!set) {
      tell(db, actorOf(user), id, "Decided: no recall", said, { state: "no_recall", after, reason: why }, now);
      endRecord(db, user, r, "no_recall", why, cairoDay(now), now);
      tellIssue(db, user, r.issue_id, `${r.number}: decided, no recall`, now);
      return;
    }
    setState(db, id, "recalling");
    tell(db, actorOf(user), id, `Recall decided: ${CLASSES[set.cls]}`, `${said} ${limitText(set)}`, { after, reason: why }, now);
  });
}

/** In the end the Authority sets the class, the level and the limits. Its letter starts the clock again. */
export function recordAuthorityClass(db: Db, user: User, id: number, input: LimitInput & { ref: string; at: string; reason: string }, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  if (!mayRecord(user, line, "regulatory")) throw new AegisError("Only its coordinator, Quality or Regulatory Affairs records the Authority's letter.");
  if (!isReal(line)) throw new AegisError("The Authority gives a class to a recall, not to an alert or an exercise.");
  inState(r, "recalling");
  const set = limitsOf(input, true);
  const ref = words(input.ref, "the reference of the Authority's letter", 2, 200);
  const at = moment(input.at, "the Authority's letter", now, line.decision?.at);
  const why = lines(input.reason, "what the letter says", 5, 2000);
  tx(db, () => {
    addDecision(db, user, id, set, { reason: why, ref, byAuthority: true, at }, now);
    tell(db, actorOf(user), id, `The Authority set ${CLASSES[set.cls]}`, `${ref}, ${showTime(at)}. ${why} ${limitText(set)}`, { before: { class: line.decision?.class, level: line.decision?.level }, after: { ...limitFacts(set), letter: ref }, reason: why }, now);
    settle(db, id, now);
  });
}

// ── Writing a step (RC-03, RC-04, RC-06) ──

export type StepInput = { kind: string; customers: number[]; at: string; ref: string; detail: string; untilOn: string; document: DocumentInput | null };

export function recordStep(db: Db, user: User, id: number, input: StepInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  const kind = oneOf(input.kind, STEPS, "what was done") as StepKind;
  const s = STEPS[kind];
  if (!s.types.includes(line.recall.type)) throw new AegisError(`That step does not belong to a ${TYPES[line.recall.type].toLowerCase()}.`);
  if (!mayRecord(user, line, s.part)) throw new AegisError(`That step is written by its coordinator, Quality or ${PARTS[s.part]}.`);
  if (!line.start && !s.early) throw new AegisError("The recall is not decided yet, so this has not started.");
  const after = s.after as StepKind | "reconciled" | undefined;
  if (after && !line.step(after)) throw new AegisError(`Something comes before it: ${stepLabel(after).charAt(0).toLowerCase()}${stepLabel(after).slice(1)}.`);
  if (kind === "disposal_request" && isReal(line) && !line.step("reconciled")) throw new AegisError("First the quantities are reconciled.");
  if (kind === "destroyed" && line.appealOpen) throw new AegisError("An appeal waits for its answer. The stock stays held until then.");
  if (kind === "mock_done" && !line.customers.length) throw new AegisError("First write everyone who received the batch.");
  const who = s.with ? line.customers.filter((c) => input.customers.includes(c.id)) : [null];
  if (!who.length) throw new AegisError("Please choose who.");
  for (const c of who) {
    if (c && !s.with?.includes(c.kind)) throw new AegisError(`That step is not taken with ${c.name}.`);
    if (!s.many && line.step(kind, c?.id ?? null)) throw new AegisError(`${c ? `For ${c.name}, that` : "That"} is already written. If it is wrong, strike it out first, with the reason.`);
  }
  const at = moment(input.at, "this step", now, after ? line.step(after)?.at : s.early ? dayStart(line.recall.found_on) : line.start);
  const ref = s.ref ? words(input.ref, s.ref.charAt(0).toLowerCase() + s.ref.slice(1), 2, 200) : "";
  const detail = s.detail && (s.asks || input.detail.trim()) ? lines(input.detail, s.detail.charAt(0).toLowerCase() + s.detail.slice(1), 2, 4000) : "";
  const until = s.until && input.untilOn ? input.untilOn : null;
  if (until && (!isDay(until) || until < cairoDay(at))) throw new AegisError("Please give the later day the Authority agreed to, or leave it empty.");
  if (s.proof && !input.document) throw new AegisError("Please attach its certificate.");
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  tx(db, () => {
    const names = who.flatMap((c) => (c ? [c.name] : []));
    const entry = tell(db, actorOf(user), id, s.label, `${[names.join(", "), showTime(at), ref, detail, until ? `To be destroyed by ${showDate(until)}` : ""].filter(Boolean).join(". ")}`, {
      after: { at, ...(names.length ? { customers: names } : {}), ...(ref ? { reference: ref } : {}), ...(detail ? { detail } : {}), ...(until ? { until } : {}), ...(doc ? { document: doc.title } : {}) },
    }, now);
    // Its document is kept before the step: the store refuses a recall closed on a destruction without its certificate.
    if (doc) keepEvidence(db, user, id, null, doc, entry, now);
    for (const c of who) addEvent(db, user, id, { customer: c?.id ?? null, kind, at, ref, detail, until }, entry, now);
    settle(db, id, now);
  });
}

function addEvent(db: Db, user: User, id: number, e: { customer: number | null; kind: string; at: string; ref: string; detail: string; until: string | null }, entry: number, now: string) {
  db.prepare("INSERT INTO rc_events (record_id, customer_id, kind, at, ref, detail, until_on, by_id, recorded_at, journal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, e.customer, e.kind, e.at, e.ref, e.detail, e.until, user.id, now, entry);
}

/** A step written by mistake is struck out and stays in sight. What stands on it goes first. */
export function strikeStep(db: Db, user: User, id: number, eventId: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  const e = line.events.find((x) => x.id === eventId);
  if (!e || e.struck_at) throw new AegisError("That step is not in the record, or is already struck out.");
  if (e.kind === "reconciled") approverOf(user, r, "takes the reconciliation back");
  else if (!runs(user, r)) throw new AegisError("Only its coordinator, or Quality, strikes out a step.");
  const stands = (Object.keys(STEPS) as StepKind[]).find((k) => (STEPS[k].after === e.kind || (k === "disposal_request" && e.kind === "reconciled")) && line.step(k));
  if (stands) throw new AegisError(`"${STEPS[stands].label}" stands on it. Strike that out first.`);
  const why = requireReason(reason);
  tx(db, () => {
    db.prepare("UPDATE rc_events SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE id = ?").run(now, user.id, why, e.id);
    const whom = line.customers.find((c) => c.id === e.customer_id)?.name;
    tell(db, actorOf(user), id, "Step struck out", `${stepLabel(e.kind)}${whom ? `, ${whom}` : ""}, ${showTime(e.at)}. ${why}`, { before: { step: stepLabel(e.kind), at: e.at }, reason: why }, now);
    settle(db, id, now);
  });
}

// ── The quantities (RC-05) ──

export type CountInput = { customer: number; batch: number; sent: string; sentOn: string; recovered: string; held: string; used: string; note: string };

export function saveCount(db: Db, user: User, id: number, input: CountInput, now = nowIso()) {
  const { line } = open(db, user, id, now);
  if (!mayRecord(user, line, "store", "sales", "quality")) throw new AegisError("The quantities are written by its coordinator, Quality, the store and the sales lines.");
  unlocked(line);
  const customer = line.customers.find((c) => c.id === input.customer);
  const batch = line.batches.find((b) => b.id === input.batch);
  if (!customer || !batch) throw new AegisError("Please choose who received it, and which batch.");
  const n = (v: string, what: string, min = 0) => wholeNumber(v.trim() || "0", what, min, 100_000_000);
  const sent = n(input.sent, "The packs sent", 1);
  const [recovered, held, used] = [n(input.recovered, "The packs recovered"), n(input.held, "The packs still held"), n(input.used, "The packs sold or used")];
  if (recovered + held + used > sent) throw new AegisError(`Recovered, still held, and sold or used come to ${(recovered + held + used).toLocaleString("en")}, more than the ${sent.toLocaleString("en")} packs sent.`);
  if (line.recall.type === "mock" && recovered) throw new AegisError("A mock recall takes no stock back.");
  const others = line.counts.filter((c) => c.batch_id === batch.id && c.customer_id !== customer.id).reduce((s, c) => s + c.sent, 0);
  if (batch.released !== null && others + sent > batch.released) throw new AegisError(`Only ${batch.released.toLocaleString("en")} packs of ${batch.batch} were released, and ${others.toLocaleString("en")} are already counted elsewhere.`);
  if (input.sentOn && (!isDay(input.sentOn) || input.sentOn > cairoDay(now))) throw new AegisError("Please give the day it was sent, or leave it empty.");
  const note = input.note.trim() ? lines(input.note, "the note", 2, 1000) : "";
  const old = line.counts.find((c) => c.customer_id === customer.id && c.batch_id === batch.id);
  if (old && old.sent === sent && old.recovered === recovered && old.held === held && old.used === used && old.note === note && old.sent_on === input.sentOn) throw new AegisError("Nothing was changed.");
  const unknown = sent - recovered - held - used;
  tx(db, () => {
    db.prepare("INSERT INTO rc_counts (record_id, customer_id, batch_id, sent, sent_on, recovered, held, used, note, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, customer.id, batch.id, sent, input.sentOn, recovered, held, used, note, user.id, now);
    tell(db, actorOf(user), id, `${customer.name}: batch ${batch.batch} counted`, `${sent} sent, ${recovered} recovered, ${held} still held, ${used} sold or used, ${unknown} not known.${note ? ` ${note}` : ""}`, {
      before: old ? { sent: old.sent, recovered: old.recovered, held: old.held, used: old.used } : undefined, after: { sent, recovered, held, used, unknown },
    }, now);
  });
}

export function reconcile(db: Db, user: User, id: number, explanation: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "approves the reconciliation");
  if (!isReal(line)) throw new AegisError("Only a recall that takes stock back is reconciled.");
  inState(r, "recalling");
  const missing = reconcileMissing(line);
  if (missing.length) throw new AegisError(`The balance still needs: ${missing.join("; ")}.`);
  const gaps = gapsOf(line);
  const text = gaps.length || explanation.trim() ? lines(explanation, `what explains this. ${gaps.join(". ")}`, 5, 4000) : "";
  tx(db, () => {
    const entry = tell(db, actorOf(user), id, "Quantities reconciled", [...gaps, text || "Every pack is accounted for."].join(". "), {
      after: { balance: line.balance.map((b) => ({ batch: b.batch.batch, made: b.batch.made, released: b.batch.released, sent: b.sent, recovered: b.recovered, held: b.held, used: b.used, unknown: b.unknown, untraced: b.untraced })) },
    }, now);
    addEvent(db, user, id, { customer: null, kind: "reconciled", at: now, ref: "", detail: text, until: null }, entry, now);
    settle(db, id, now);
  });
}

// ── How far it has come, and closing it (RC-07) ──

/** The stage follows what is written, both ways: a step struck out takes the recall back to where it is. */
function settle(db: Db, id: number, now: string) {
  const r = getRecord(db, id) as QaRecord;
  if (r.state === "hazard" || isEnded(r)) return;
  const line = recallLine(db, r, now);
  const to: State = !closeMissing(line).steps.length ? "close" : line.step("reconciled") ? "disposal" : "recalling";
  if (to !== r.state) setState(db, id, to);
}

export function closeRecall(db: Db, user: User, id: number, conclusion: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "closes it");
  const { steps, capa } = closeMissing(line);
  const missing = [...steps, ...(capa ? [capa] : [])];
  if (missing.length) throw new AegisError(`Still missing: ${missing.join("; ")}.`);
  inState(r, "close");
  const text = lines(conclusion, "its conclusion, with what was learned", 5, 4000);
  tx(db, () => {
    tell(db, actorOf(user), id, "Recall closed", text, { state: "closed", after: { conclusion: text } }, now);
    endRecord(db, user, r, "closed", text, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} is closed`, now);
  });
}

/** A record opened by mistake is cancelled while nobody outside was told. It keeps its number and its reason. */
export function cancelRecall(db: Db, user: User, id: number, reason: string, now = nowIso()) {
  const { r, line } = open(db, user, id, now);
  approverOf(user, r, "cancels it");
  if (wasTold(line)) throw new AegisError("Somebody was already told of it, so it goes on to its end.");
  const why = requireReason(reason);
  tx(db, () => {
    tell(db, actorOf(user), id, "Recall cancelled", why, { state: "cancelled", reason: why }, now);
    endRecord(db, user, r, "cancelled", why, cairoDay(now), now);
    tellIssue(db, user, r.issue_id, `${r.number} was cancelled`, now);
  });
}
/** Whether a customer, the Authority or the public already heard of it. */
export const wasTold = (line: Pick<RecallLine, "events">) => line.events.some((e) => !e.struck_at && ["stopped", "told", "reached", "authority", "public", "doctors"].includes(e.kind));
