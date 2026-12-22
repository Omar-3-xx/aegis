import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { cancelCapa, openCapa } from "../src/lib/capa.ts";
import { changeOwner, evidenceOf, getRecord, journalOfRecord, seenRecord, writeNote } from "../src/lib/quality-record.ts";
import { joinTeam, leaveTeam, type Part } from "../src/lib/quality-steps.ts";
import { checkContact, checkDue, checksDue, contacts, retireContact, saveContact, type ContactInput } from "../src/lib/recall-contacts.ts";
import {
  addCustomers, cancelRecall, closeRecall, decideRecall, editRecall, openRecall, reconcile, recordAuthorityClass, recordStep, saveBatch, saveCount, saveHazard, strikeStep, type CountInput, type DecideInput, type RecallInput, type StepInput,
} from "../src/lib/recall-work.ts";
import { closeMissing, countsOf, gapsOf, HAZARD_KEYS, isMine, keptUntil, lastMock, LIMITS, listRecalls, recallLine, type CustomerKind, type RecallLine, type StepKind } from "../src/lib/recall.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addCairoDays, addDays, addHours, cairoDay, cairoMinute, endOfCairoDay, fromCairo } from "../src/lib/time.ts";
import { exportReport, runReport } from "../src/lib/reports.ts";
import { allWorkOf, todoFor } from "../src/lib/todo.ts";
import type { User } from "../src/lib/users.ts";
import { beforeSchema11, lastAudit, makeWorld, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));

const recallInput = (w: World, over: Partial<RecallInput> = {}): RecallInput => ({
  title: "Tablets that do not dissolve", details: "Twelve-month stability: 61 per cent dissolved against a limit of 80.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
  type: "voluntary", source: "stability", sourceRef: "Stability report 12 of 2026", foundOn: TODAY, product: "Satocal", strength: "500 mg", form: "Tablet", pack: "30 tablets", maker: "Delta Pharma", letterRef: "", letterAt: "", startedAt: "", number: "",
  class: "", level: "", tellHours: "", doneDays: "", ...over,
});
const start = (w: World, over: Partial<RecallInput> = {}, now = T0, by: User = w.controller) => openRecall(w.db, by, recallInput(w, over), now);
const mock = (w: World, at = 0) => start(w, { type: "mock", source: "exercise", startedAt: typed(at) }, h(at));
const line = (w: World, id: number, hours = 0): RecallLine => recallLine(w.db, getRecord(w.db, id)!, h(hours));
const state = (w: World, id: number) => getRecord(w.db, id)!.state;
const duty = (w: World, id: number, key: string, hours = 0) => line(w, id, hours).duties.find((d) => d.key === key);
const contact = (w: World, name: string, kind: string, over: Partial<ContactInput> = {}, now = T0) =>
  saveContact(w.db, w.controller, null, { name, kind, person: "Karim Nabil", phone: "0100 000 0000", email: "", note: "", ...over }, "", now);

const decision = (over: Partial<DecideInput> = {}): DecideInput => ({ recall: "yes", class: "II", level: "", reason: "It may not work as it should.", ceo: "Dr. Adel Fouad", at: typed(1), ...over });
const PV: Part = "pv";
/** The hazard assessed, the batch written and Pharmacovigilance in the team: ready to be decided. */
function assessed(w: World, over: Partial<RecallInput> = {}) {
  const id = start(w, over);
  saveBatch(w.db, w.controller, id, null, { batch: "2611A", expiry: "06/2028", madeOn: "2026-06-01", made: "10000", released: "9900" }, T0);
  joinTeam(w.db, w.controller, id, PV, w.reviewer.id, T0);
  saveHazard(w.db, w.reviewer, id, Object.fromEntries(HAZARD_KEYS.map((k) => [k, "Looked at, and written in the report."])), T0);
  return id;
}
const add = (w: World, id: number, name: string, kind: CustomerKind, hours = 1) => {
  addCustomers(w.db, w.controller, id, { contacts: [], name, kind }, h(hours));
  return line(w, id, hours).customers.find((c) => c.name === name)!.id;
};
/** A recall of class II decided at 11:00, for Sato's store, one distributor and one hospital. */
function decided(w: World, over: Partial<DecideInput> = {}) {
  const id = assessed(w);
  decideRecall(w.db, w.approver, id, decision(over), h(1));
  const [store, dist, hosp] = [add(w, id, "Sato's store", "store"), add(w, id, "United Distribution", "distributor"), add(w, id, "Cairo Hospital", "hospital")];
  return { id, store, dist, hosp, all: [store, dist, hosp], batch: line(w, id).batches[0].id };
}
const step = (w: World, id: number, kind: StepKind, hours: number, over: Partial<StepInput> = {}, by: User = w.controller) =>
  recordStep(w.db, by, id, { kind, customers: [], at: typed(hours), ref: "", detail: "", untilOn: "", document: null, ...over }, h(hours));
const count = (w: World, id: number, customer: number, batch: number, n: [number, number, number, number], hours = 60, by: User = w.controller) =>
  saveCount(w.db, by, id, { customer, batch, sent: String(n[0]), sentOn: "", recovered: String(n[1]), held: String(n[2]), used: String(n[3]), note: "" } satisfies CountInput, h(hours));
const capa = (w: World, ref: string) => openCapa(w.db, w.controller, {
  title: "Dissolution below its limit", details: "Found by the recall, and put right here.", touches: ref, department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "recall", sourceRef: ref, foundOn: TODAY, priority: "major", priorityReason: "A product was recalled.", number: "", psmfNote: false, different: true,
}, TODAY);

/** Everyone told, every pack counted and the balance approved, four days in. */
function reconciled(w: World) {
  const x = decided(w);
  step(w, x.id, "stopped", 3, { customers: [x.store, x.dist] });
  step(w, x.id, "told", 5, { customers: x.all });
  step(w, x.id, "passed", 20, { customers: [x.dist], detail: "41 pharmacies, by its signed list" });
  step(w, x.id, "authority", 4, { ref: "Request 118" });
  for (const kind of ["maker_told", "pv_told", "promotion"] as const) step(w, x.id, kind, 6);
  count(w, x.id, x.store, x.batch, [900, 900, 0, 0]);
  count(w, x.id, x.dist, x.batch, [8000, 6000, 500, 1400]);
  count(w, x.id, x.hosp, x.batch, [1000, 200, 0, 800]);
  reconcile(w.db, w.approver, x.id, "The distributor lost 100 packs in a fire; its police report is kept.", h(96));
  return x;
}
/** Destroyed, reported and with its CAPA: only the closing is left. */
function ready(w: World) {
  const x = reconciled(w);
  step(w, x.id, "investigation", 100, { detail: "The granules were dried too long. No other batch." });
  step(w, x.id, "final", 110, { ref: "Report 12" });
  step(w, x.id, "disposal_request", 111, { ref: "Request 140" });
  step(w, x.id, "disposal_answer", 200, { detail: "Agreed, before its auditors" });
  step(w, x.id, "destroyed", 300, { detail: "Burned at the licensed site: 7,600 packs", document: { title: "Destruction certificate", sha256: storePdf(w, "certificate") } });
  capa(w, getRecord(w.db, x.id)!.number);
  return x;
}

describe("RC-01 opening a recall", () => {
  it("RC-01 takes the next number of its month, or keeps the paper one, and writes who opened it", async () => {
    const w = await makeWorld();
    const id = start(w);
    expect(getRecord(w.db, id)).toMatchObject({ kind: "recall", number: "RCL-2026-12-01", state: "hazard", owner: "Laila Mansour", opener: "Mona Adel" });
    expect(getRecord(w.db, start(w))!.number).toBe("RCL-2026-12-02");
    expect(getRecord(w.db, start(w, {}, "2027-01-03T08:00:00.000Z"))!.number).toBe("RCL-2027-01-01");
    expect(getRecord(w.db, start(w, { number: "rcl-2026-12-07" }))!.number).toBe("RCL-2026-12-07");
    expect(getRecord(w.db, start(w))!.number).toBe("RCL-2026-12-03");
    expect(() => start(w, { number: "RCL-2026-12-07" })).toThrow(/never used twice/);
    expect(() => start(w, { number: "RCL-2026-13-01" })).toThrow(/written like/);
    expect(() => start(w, {}, T0, w.rep)).toThrow(/role does not allow/);
    expect(() => start(w, { foundOn: addDays(TODAY, 1) })).toThrow(/today or earlier/);
    expect(journalOfRecord(w.db, id).map((e) => e.comment)).toEqual(["Voluntary recall opened"]);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("RC-01 RC-03 a statutory recall starts its clock at the Authority's letter, with the limits that letter sets", async () => {
    const w = await makeWorld();
    const letter = { type: "statutory", source: "authority", letterRef: "EDA 4471", letterAt: typed(-5), class: "III" };
    expect(() => start(w, { ...letter, letterAt: typed(2) })).toThrow(/has not come yet/);
    expect(() => start(w, { ...letter, letterRef: "" })).toThrow(/reference/);
    const id = start(w, { ...letter, tellHours: "48", level: "retail" });
    expect(state(w, id)).toBe("recalling");
    expect(line(w, id)).toMatchObject({ start: h(-5), decision: { class: "III", level: "retail", tell_hours: 48, done_days: 30, by_authority: 1, ref: "EDA 4471" } });
    add(w, id, "United Distribution", "distributor");
    expect(duty(w, id, "told")).toMatchObject({ due: h(43), late: false });
    expect(duty(w, id, "authority")).toBeUndefined();
  });

  it("RC-01 the facts are corrected with a reason until the decision, and never after it", async () => {
    const w = await makeWorld();
    const id = assessed(w);
    editRecall(w.db, w.dm, id, recallInput(w, { product: "Satocal Plus" }), "The name on the pack.", T0);
    expect(line(w, id).recall.product).toBe("Satocal Plus");
    expect(() => editRecall(w.db, w.reviewer, id, recallInput(w), "The name on the pack.", T0)).toThrow(/Only its coordinator/);
    decideRecall(w.db, w.approver, id, decision(), h(1));
    expect(() => editRecall(w.db, w.dm, id, recallInput(w), "The name on the pack.", h(2))).toThrow(/decided on these facts/);
    expect(() => w.db.prepare("UPDATE rc_recalls SET product = 'Other' WHERE record_id = ?").run(id)).toThrow(/never rewritten/);
  });

  it("RC-01 only the people of a recall and the Quality roles see it, and an Inspector writes nothing", async () => {
    const w = await makeWorld();
    const id = assessed(w);
    const sees = (u: User) => !!seenRecord(w.db, u, "recall", id);
    expect([w.dm, w.controller, w.approver, w.reviewer, w.inspector].map(sees)).toEqual([true, true, true, true, true]);
    expect([w.rep, w.rep2].map(sees)).toEqual([false, false]);
    joinTeam(w.db, w.dm, id, "store", w.rep.id, T0);
    expect(sees(w.rep)).toBe(true);
    const m = line(w, id).team.find((t) => t.user_id === w.rep.id)!;
    expect(() => joinTeam(w.db, w.dm, id, "store", w.rep.id, T0)).toThrow(/already does that part/);
    expect(() => leaveTeam(w.db, w.rep, id, m.id, "On leave this week.", T0)).toThrow(/chooses the team/);
    leaveTeam(w.db, w.dm, id, m.id, "On leave this week.", T0);
    expect(sees(w.rep)).toBe(false);
    expect(() => writeNote(w.db, w.inspector, "recall", id, { comment: "Seen", detail: "" })).toThrow(/reads only/);
    expect(() => saveBatch(w.db, w.inspector, id, null, { batch: "X", expiry: "", madeOn: "", made: "", released: "" }, T0)).toThrow(/reads only/);
  });
});

describe("RC-02 the hazard and the decision", () => {
  it("RC-02 waits for every answer, the batch and Pharmacovigilance", async () => {
    const w = await makeWorld();
    const id = start(w);
    expect(() => decideRecall(w.db, w.approver, id, decision(), h(1))).toThrow(/Before it is decided.*batch.*Pharmacovigilance/);
    expect(line(w, id).next).toMatchObject({ what: "Assess the hazard", due: TODAY });
    expect(() => saveHazard(w.db, w.rep, id, { nature: "Less effect" }, T0)).toThrow(/not in your list/);
    const done = assessed(w);
    expect(line(w, done).next).toMatchObject({ what: "Decide whether to recall, with the Chief Executive Officer", who: "Quality Approver", late: false });
    expect(line(w, done, 14).next).toMatchObject({ late: true });
  });

  it("RC-02 is taken by a Quality Approver who does not coordinate it, with the Chief Executive Officer", async () => {
    const w = await makeWorld();
    const id = assessed(w);
    expect(() => decideRecall(w.db, w.controller, id, decision(), h(1))).toThrow(/role does not allow/);
    expect(() => decideRecall(w.db, w.approver, id, decision({ ceo: "" }), h(1))).toThrow(/Chief Executive Officer/);
    expect(() => decideRecall(w.db, w.approver, id, decision({ at: typed(2) }), h(1))).toThrow(/has not come yet/);
    expect(() => decideRecall(w.db, w.approver, id, decision({ level: "distributors" }), h(1))).toThrow(/Only the Authority sets less/);
    changeOwner(w.db, w.controller, "recall", id, w.approver.id, "Youssef coordinates it.");
    expect(() => decideRecall(w.db, w.approver, id, decision(), h(1))).toThrow(/You own RCL/);
    expect(() => w.db.prepare("INSERT INTO rc_decisions (record_id, no, recall, class, level, reason, ceo, at, by_id, recorded_at) VALUES (?, 1, 1, 'I', 'consumers', 'Directly', 'Somebody', ?, ?, ?)").run(id, T0, w.approver.id, T0)).toThrow(/does not coordinate/);
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'recalling' WHERE id = ?").run(id)).toThrow(/only as it was decided/);
  });

  it("RC-02 RC-03 before the decision only what cannot wait is written: the Authority is told of a recall once it is one", async () => {
    const w = await makeWorld();
    const id = assessed(w);
    expect(() => step(w, id, "authority", 1, { ref: "Request 118" })).toThrow(/not decided yet/);
    step(w, id, "promotion", 1);
    expect(line(w, id).step("promotion")).toBeTruthy();
    expect(state(w, id)).toBe("hazard");
  });

  it("RC-02 a decision of no recall ends the record with its reason", async () => {
    const w = await makeWorld();
    const id = assessed(w);
    decideRecall(w.db, w.approver, id, decision({ recall: "no", class: "", reason: "The result was a laboratory error." }), h(1));
    expect(getRecord(w.db, id)).toMatchObject({ state: "no_recall", closer: "Youssef Kamal", conclusion: "The result was a laboratory error." });
    expect(line(w, id).duties).toEqual([]);
    expect(() => saveBatch(w.db, w.controller, id, null, { batch: "2612", expiry: "", madeOn: "", made: "", released: "" }, h(2))).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE rc_batches SET made = 1 WHERE record_id = ?").run(id)).toThrow(/never changed/);
  });

  it("RC-02 RC-03 each class has the level and the hours of the guideline, and the Authority's letter starts the clock again", async () => {
    const w = await makeWorld();
    expect(LIMITS).toEqual({ I: { level: "consumers", tell: 24, atMost: 48, done: 14 }, II: { level: "retail", tell: 72, atMost: 72, done: 21 }, III: { level: "distributors", tell: 120, atMost: 120, done: 30 } });
    const { id } = decided(w);
    expect(duty(w, id, "told")).toMatchObject({ due: h(73) });
    expect(duty(w, id, "reconciled")).toMatchObject({ due: addCairoDays(h(1), 21) });
    expect(duty(w, id, "public")).toBeUndefined();
    const letter = { class: "I", level: "", tellHours: "", doneDays: "", ref: "EDA 5001", at: typed(30), reason: "It sets class I." };
    expect(() => recordAuthorityClass(w.db, w.controller, id, { ...letter, at: typed(0) }, h(30))).toThrow(/cannot be before/);
    recordAuthorityClass(w.db, w.controller, id, letter, h(30));
    expect(line(w, id).decisions.map((d) => [d.no, d.class, d.by_authority])).toEqual([[1, "II", 0], [2, "I", 1]]);
    expect(duty(w, id, "told")).toMatchObject({ due: h(54) });
    expect(duty(w, id, "public")).toMatchObject({ due: h(54), part: "regulatory" });
    // The supply was to stop from the first decision, whatever comes later.
    expect(duty(w, id, "stopped")).toMatchObject({ due: h(25) });
    expect(() => w.db.prepare("UPDATE rc_decisions SET class = 'III' WHERE record_id = ?").run(id)).toThrow(/never changed/);
  });
});

describe("RC-03 and RC-04 the steps, their times and the customers", () => {
  it("RC-03 a step is measured by the time it was taken, not the time it was written", async () => {
    const w = await makeWorld();
    const x = decided(w);
    recordStep(w.db, w.controller, x.id, { kind: "stopped", customers: [x.store, x.dist], at: typed(20), ref: "", detail: "", untilOn: "", document: null }, h(50));
    expect(duty(w, x.id, "stopped", 50)).toMatchObject({ done: h(20), late: false });
    step(w, x.id, "told", 70, { customers: [x.store, x.dist] });
    expect(duty(w, x.id, "told", 70)).toMatchObject({ what: "Notify every customer (2 of 3)", done: null, late: false });
    expect(duty(w, x.id, "told", 74)).toMatchObject({ late: true });
    step(w, x.id, "told", 80, { customers: [x.hosp] });
    expect(duty(w, x.id, "told", 81)).toMatchObject({ what: "Notify every customer", done: h(80), late: true });
    expect(() => step(w, x.id, "replied", 0, { customers: [x.store] })).toThrow(/cannot be before/);
    expect(() => step(w, x.id, "told", 82, { customers: [x.hosp] })).toThrow(/already written/);
    expect(() => step(w, x.id, "stopped", 82, { customers: [x.hosp] })).toThrow(/not taken with Cairo Hospital/);
    expect(() => step(w, x.id, "told", 82)).toThrow(/choose who/);
    expect(() => step(w, x.id, "appeal", 82, { detail: "New evidence" })).toThrow(/does not belong to a voluntary recall/);
  });

  it("RC-03 a wrong step is struck out and stays in sight; nothing is rewritten or deleted", async () => {
    const w = await makeWorld();
    const x = decided(w);
    step(w, x.id, "told", 5, { customers: [x.store] });
    const e = line(w, x.id).events.find((v) => v.kind === "told")!;
    expect(() => strikeStep(w.db, w.reviewer, x.id, e.id, "It was another customer.", h(6))).toThrow(/strikes out a step/);
    expect(() => strikeStep(w.db, w.dm, x.id, e.id, "no", h(6))).toThrow();
    strikeStep(w.db, w.dm, x.id, e.id, "It was another customer.", h(6));
    expect(line(w, x.id).events.find((v) => v.id === e.id)).toMatchObject({ struck_by: "Laila Mansour", struck_reason: "It was another customer." });
    expect(duty(w, x.id, "told", 6)).toMatchObject({ what: "Notify every customer (0 of 3)" });
    step(w, x.id, "told", 7, { customers: [x.store] });
    expect(() => w.db.prepare("UPDATE rc_events SET at = ? WHERE kind = 'told' AND struck_at IS NULL").run(T0)).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM rc_events").run()).toThrow(/never deleted/);
    expect(() => w.db.prepare("DELETE FROM rc_customers").run()).toThrow(/never deleted/);
  });

  it("RC-04 customers come from the contact list or by name, once each, and a member writes only their own part", async () => {
    const w = await makeWorld();
    const x = decided(w);
    const k = contact(w, "Pharma Overseas", "distributor");
    const maker = contact(w, "Delta Pharma", "maker");
    addCustomers(w.db, w.reviewer, x.id, { contacts: [k, maker], name: "", kind: "" }, h(2));
    expect(line(w, x.id).customers.at(-1)).toMatchObject({ name: "Pharma Overseas", kind: "distributor", phone: "0100 000 0000" });
    expect(() => addCustomers(w.db, w.controller, x.id, { contacts: [k], name: "", kind: "" }, h(2))).toThrow(/already in the list/);
    expect(() => addCustomers(w.db, w.controller, x.id, { contacts: [], name: "cairo hospital", kind: "hospital" }, h(2))).toThrow(/already in the list/);
    expect(() => addCustomers(w.db, w.controller, x.id, { contacts: [], name: "", kind: "" }, h(2))).toThrow(/choose who received/);
    joinTeam(w.db, w.dm, x.id, "store", w.rep.id, h(2));
    step(w, x.id, "stopped", 3, { customers: [x.store] }, w.rep);
    expect(() => step(w, x.id, "told", 3, { customers: [x.store] }, w.rep)).toThrow(/coordinator, Quality or Quality/);
    expect(() => step(w, x.id, "pv_told", 3, {}, w.rep2)).toThrow(/not in your list/);
  });

  it("RC-03 the daily and weekly reports come round again until the quantities are reconciled", async () => {
    const w = await makeWorld();
    const x = decided(w);
    expect(duty(w, x.id, "daily", 2)).toMatchObject({ due: endOfCairoDay("2026-12-15"), late: false });
    step(w, x.id, "daily", 26);
    step(w, x.id, "daily", 50);
    expect(duty(w, x.id, "daily", 50)).toMatchObject({ due: endOfCairoDay("2026-12-17") });
    expect(duty(w, x.id, "weekly", 50)).toMatchObject({ due: endOfCairoDay("2026-12-21") });
  });
});

describe("RC-05 the quantities", () => {
  it("RC-05 adds up every batch, refuses what cannot be, and keeps each earlier count", async () => {
    const w = await makeWorld();
    const x = decided(w);
    count(w, x.id, x.store, x.batch, [900, 900, 0, 0]);
    count(w, x.id, x.dist, x.batch, [8000, 5000, 500, 1400]);
    count(w, x.id, x.dist, x.batch, [8000, 6000, 500, 1400], 70);
    expect(line(w, x.id).balance[0]).toMatchObject({ sent: 8900, recovered: 6900, held: 500, used: 1400, unknown: 100, untraced: 1000 });
    expect(countsOf(w.db, x.id, true)).toHaveLength(3);
    expect(() => count(w, x.id, x.dist, x.batch, [8000, 6000, 500, 1400], 71)).toThrow(/Nothing was changed/);
    expect(() => count(w, x.id, x.hosp, x.batch, [1000, 900, 200, 0])).toThrow(/more than the 1,000 packs sent/);
    expect(() => count(w, x.id, x.hosp, x.batch, [1001, 0, 0, 0])).toThrow(/Only 9,900 packs/);
    expect(() => saveBatch(w.db, w.controller, x.id, x.batch, { batch: "", expiry: "06/2028", madeOn: "", made: "10000", released: "8000" }, h(70))).toThrow(/already counted as sent/);
    expect(() => saveBatch(w.db, w.controller, x.id, null, { batch: "2612", expiry: "", madeOn: "", made: "10", released: "20" }, h(70))).toThrow(/than were made/);
    expect(() => saveBatch(w.db, w.controller, x.id, null, { batch: "2611a", expiry: "", madeOn: "", made: "", released: "" }, h(70))).toThrow(/already in this recall/);
    expect(() => w.db.prepare("UPDATE rc_counts SET sent = 1").run()).toThrow(/never changed/);
  });

  it("RC-05 a Quality Approver approves the balance, explains what is missing, and the quantities lock", async () => {
    const w = await makeWorld();
    const x = decided(w);
    count(w, x.id, x.store, x.batch, [900, 900, 0, 0]);
    expect(() => reconcile(w.db, w.approver, x.id, "", h(90))).toThrow(/count of United Distribution; The count of Cairo Hospital/);
    count(w, x.id, x.dist, x.batch, [8000, 6000, 500, 1400]);
    count(w, x.id, x.hosp, x.batch, [1000, 200, 0, 800]);
    expect(() => reconcile(w.db, w.controller, x.id, "The distributor lost 100.", h(90))).toThrow(/role does not allow/);
    expect(() => reconcile(w.db, w.approver, x.id, "", h(90))).toThrow(/100 packs, nobody knows where/);
    expect(gapsOf(line(w, x.id))).toEqual(["Batch 2611A: 100 packs, nobody knows where", "Batch 2611A: 500 packs still held by customers"]);
    expect(duty(w, x.id, "reconciled", 90)).toMatchObject({ part: "approver" });
    reconcile(w.db, w.approver, x.id, "The distributor lost 100.", h(90));
    expect(state(w, x.id)).toBe("disposal");
    expect(() => count(w, x.id, x.hosp, x.batch, [1000, 300, 0, 700], 91)).toThrow(/locked/);
    expect(() => add(w, x.id, "Giza Pharmacy", "pharmacy", 91)).toThrow(/locked/);
    expect(() => w.db.prepare("INSERT INTO rc_counts (record_id, customer_id, batch_id, sent, recovered, held, used, by_id, at) VALUES (?, ?, ?, 5, 0, 0, 0, ?, ?)").run(x.id, x.hosp, x.batch, w.controller.id, T0)).toThrow(/locked/);
    const e = line(w, x.id).step("reconciled")!;
    expect(() => strikeStep(w.db, w.controller, x.id, e.id, "A box was found.", h(92))).toThrow(/role does not allow/);
    strikeStep(w.db, w.approver, x.id, e.id, "A box was found.", h(92));
    expect(state(w, x.id)).toBe("recalling");
    count(w, x.id, x.hosp, x.batch, [1000, 300, 0, 700], 93);
  });
});

describe("RC-06 the Authority and the destruction", () => {
  it("RC-06 stock is destroyed after the reconciliation and the Authority's answer, with a certificate, within three months", async () => {
    const w = await makeWorld();
    const early = decided(w);
    expect(() => step(w, early.id, "disposal_request", 5, { ref: "Request 140" })).toThrow(/quantities are reconciled/);
    expect(() => step(w, early.id, "final", 5, { ref: "Report 12" })).toThrow(/comes before it: quantities reconciled/);
    const x = reconciled(w);
    expect(() => step(w, x.id, "destroyed", 100, { detail: "Burned" })).toThrow(/comes before it: the Authority answered/);
    expect(() => w.db.prepare("INSERT INTO rc_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'destroyed', ?, ?, ?, 1)").run(x.id, h(100), w.controller.id, h(100))).toThrow(/reconciliation and the Authority's answer/);
    step(w, x.id, "disposal_request", 100, { ref: "Request 140" });
    expect(duty(w, x.id, "disposal_answer", 100)).toMatchObject({ due: endOfCairoDay("2027-03-14") });
    step(w, x.id, "disposal_answer", 200, { detail: "Agreed, by the end of April", untilOn: "2027-04-30" });
    expect(duty(w, x.id, "destroyed", 200)).toMatchObject({ due: endOfCairoDay("2027-04-30") });
    expect(() => step(w, x.id, "destroyed", 300, { detail: "Burned at the licensed site" })).toThrow(/certificate/);
    step(w, x.id, "destroyed", 300, { detail: "Burned at the licensed site", document: { title: "Destruction certificate", sha256: storePdf(w, "certificate") } });
    expect(evidenceOf(w.db, x.id).map((d) => d.title)).toEqual(["Destruction certificate"]);
  });

  it("RC-06 nothing is destroyed while an appeal or a grievance waits for its answer", async () => {
    const w = await makeWorld();
    const id = start(w, { type: "statutory", source: "authority", letterRef: "EDA 4471", letterAt: typed(0), class: "II" });
    saveBatch(w.db, w.controller, id, null, { batch: "2611A", expiry: "06/2028", madeOn: "", made: "500", released: "500" }, T0);
    const c = add(w, id, "Sato's store", "store");
    count(w, id, c, line(w, id).batches[0].id, [500, 500, 0, 0]);
    reconcile(w.db, w.approver, id, "", h(70));
    step(w, id, "disposal_request", 71, { ref: "Request 1" });
    step(w, id, "disposal_answer", 72, { detail: "Agreed" });
    step(w, id, "appeal", 73, { detail: "A second laboratory passed it" });
    const burn = { detail: "Burned", document: { title: "Certificate", sha256: storePdf(w, "c2") } };
    expect(() => step(w, id, "destroyed", 74, burn)).toThrow(/An appeal waits/);
    expect(() => w.db.prepare("INSERT INTO rc_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'destroyed', ?, ?, ?, 1)").run(id, T0, w.controller.id, T0)).toThrow(/never during an appeal/);
    step(w, id, "appeal_answer", 80, { detail: "Refused" });
    step(w, id, "grievance", 81, { detail: "To the committee" });
    expect(() => step(w, id, "destroyed", 82, burn)).toThrow(/An appeal waits/);
    step(w, id, "grievance_answer", 90, { detail: "Upheld the recall" });
    step(w, id, "destroyed", 91, burn);
    expect(line(w, id).appealOpen).toBe(false);
  });
});

describe("RC-07 closing a recall", () => {
  it("RC-07 says everything that is missing, and the stage follows the steps both ways", async () => {
    const w = await makeWorld();
    const x = reconciled(w);
    expect(closeMissing(line(w, x.id))).toEqual({
      steps: ["The manufacturer's investigation finished", "Final report sent to the Authority", "The stock was destroyed"], capa: "A CAPA for what went wrong, with RCL-2026-12-01 as its reference",
    });
    expect(() => closeRecall(w.db, w.approver, x.id, "Every pack accounted for.", h(97))).toThrow(/Still missing.*investigation.*destroyed.*CAPA/);
    const told = line(w, x.id).events.find((v) => v.kind === "told" && v.customer_id === x.hosp)!;
    strikeStep(w.db, w.dm, x.id, told.id, "It was another hospital.", h(98));
    expect(closeMissing(line(w, x.id)).steps).toContain("Notified of the recall: Cairo Hospital");
    const y = ready(await makeWorld().then((v) => Object.assign(w, v)));
    expect(state(w, y.id)).toBe("close");
    // What another step stands on is struck out only after that one.
    for (const kind of ["disposal_answer", "disposal_request"] as const)
      expect(() => strikeStep(w.db, w.dm, y.id, line(w, y.id).step(kind)!.id, "It was another request.", h(301))).toThrow(/stands on it/);
    expect(() => strikeStep(w.db, w.approver, y.id, line(w, y.id).step("reconciled")!.id, "A box was found.", h(301))).toThrow(/stands on it/);
    const e = line(w, y.id).step("investigation")!;
    strikeStep(w.db, w.dm, y.id, e.id, "The report was a draft.", h(301));
    expect(state(w, y.id)).toBe("disposal");
  });

  it("RC-07 is closed by a Quality Approver who does not coordinate it, and is then locked for good", async () => {
    const w = await makeWorld();
    const x = ready(w);
    expect(line(w, x.id, 301).next).toMatchObject({ what: "Read it and close it", who: "Quality Approver" });
    expect(() => closeRecall(w.db, w.controller, x.id, "Every pack accounted for.", h(301))).toThrow(/role does not allow/);
    closeRecall(w.db, w.approver, x.id, "Every pack accounted for. The drying time is now checked.", h(301));
    expect(getRecord(w.db, x.id)).toMatchObject({ state: "closed", closed_on: cairoDay(h(301)), closer: "Youssef Kamal" });
    expect(() => step(w, x.id, "daily", 302)).toThrow(/never changed/);
    expect(() => w.db.prepare("INSERT INTO rc_team (record_id, part, user_id, added_at) VALUES (?, 'pv', ?, ?)").run(x.id, w.rep.id, T0)).toThrow(/never changed/);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("RC-07 a cancelled CAPA puts nothing right, so it does not let a recall close", async () => {
    const w = await makeWorld();
    const x = ready(w);
    const { capas } = line(w, x.id);
    expect(capas).toHaveLength(1);
    cancelCapa(w.db, w.approver, (w.db.prepare("SELECT id FROM qa_records WHERE number = ?").get(capas[0]) as { id: number }).id, "Opened twice.", TODAY);
    expect(line(w, x.id).capas).toEqual([]);
    expect(() => closeRecall(w.db, w.approver, x.id, "Every pack accounted for.", h(301))).toThrow(/Still missing.*CAPA/);
  });

  it("RC-07 the store itself refuses to close one with a customer not told or no CAPA", async () => {
    const w = await makeWorld();
    const close = (id: number) => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'Closed directly.' WHERE id = ?").run(T0, TODAY, w.approver.id, id);
    const x = reconciled(w);
    expect(() => close(x.id)).toThrow(/closes only when every customer was told/);
    step(w, x.id, "investigation", 100, { detail: "The granules were dried too long." });
    step(w, x.id, "final", 110, { ref: "Report 12" });
    step(w, x.id, "disposal_request", 111, { ref: "Request 140" });
    step(w, x.id, "disposal_answer", 200, { detail: "Agreed" });
    step(w, x.id, "destroyed", 300, { detail: "Burned", document: { title: "Certificate", sha256: storePdf(w, "c") } });
    expect(() => close(x.id)).toThrow(/closes only when/);
    capa(w, "RCL-2026-12-01");
    const told = line(w, x.id).events.find((v) => v.kind === "told" && v.customer_id === x.hosp)!;
    strikeStep(w.db, w.dm, x.id, told.id, "It was another hospital.", h(301));
    expect(() => close(x.id)).toThrow(/closes only when every customer was told/);
    step(w, x.id, "told", 302, { customers: [x.hosp] });
    close(x.id);
    expect(state(w, x.id)).toBe("closed");
  });

  it("RC-07 does not close before the manufacturer and Pharmacovigilance were told, and promotion stopped", async () => {
    const w = await makeWorld();
    const x = ready(w);
    for (const [kind, what] of [["maker_told", /The manufacturer was told/], ["pv_told", /Pharmacovigilance was told/], ["promotion", /Promotion of the batch stopped/]] as const) {
      strikeStep(w.db, w.dm, x.id, line(w, x.id).step(kind)!.id, "It was another recall.", h(301));
      expect(() => closeRecall(w.db, w.approver, x.id, "Every pack accounted for.", h(302))).toThrow(what);
      step(w, x.id, kind, 302);
    }
    expect(state(w, x.id)).toBe("close");
  });

  it("RC-07 one opened by mistake is cancelled while nobody was told, and never after", async () => {
    const w = await makeWorld();
    const id = start(w);
    cancelRecall(w.db, w.approver, id, "Opened twice.", h(1));
    expect(getRecord(w.db, id)).toMatchObject({ state: "cancelled", number: "RCL-2026-12-01" });
    const x = decided(w);
    step(w, x.id, "told", 5, { customers: [x.store] });
    expect(() => cancelRecall(w.db, w.approver, x.id, "Opened twice.", h(6))).toThrow(/already told/);
  });

  it("RC-07 its papers are kept five years after it closes, or a year after the batch expires when that is later", () => {
    const batch = { id: 1, batch: "A", expiry: "06/2028", made_on: "", made: null, released: null };
    expect(keptUntil({ closed_on: "2027-01-10", batches: [batch] })).toBe("2032-01-10");
    expect(keptUntil({ closed_on: "2027-01-10", batches: [{ ...batch, expiry: "12/2031" }] })).toBe("2033-01-01");
    expect(keptUntil({ closed_on: null, batches: [batch] })).toBeNull();
  });
});

describe("RC-08 the mock recall", () => {
  it("RC-08 traces a batch within 24 hours, takes nothing back, and needs a CAPA only for a gap", async () => {
    const w = await makeWorld();
    const id = mock(w);
    expect(state(w, id)).toBe("recalling");
    saveBatch(w.db, w.controller, id, null, { batch: "2610", expiry: "", madeOn: "", made: "100", released: "100" }, T0);
    expect(() => step(w, id, "mock_done", 1)).toThrow(/everyone who received/);
    const c = add(w, id, "United Distribution", "distributor");
    expect(() => count(w, id, c, line(w, id).batches[0].id, [100, 10, 0, 0], 2)).toThrow(/takes no stock back/);
    count(w, id, c, line(w, id).batches[0].id, [100, 0, 60, 40], 2);
    // An exercise leaves the stock where it is: packs found at a customer are traced, not missing.
    expect(gapsOf(line(w, id, 2))).toEqual([]);
    expect(duty(w, id, "trace", 25)).toMatchObject({ due: h(24), late: true });
    step(w, id, "reached", 3, { customers: [c] });
    step(w, id, "mock_done", 23, { detail: "One phone number was old." });
    expect(duty(w, id, "trace", 30)).toMatchObject({ done: h(23), late: false });
    expect(() => closeRecall(w.db, w.approver, id, "Traced in 23 hours.", h(24))).toThrow(/CAPA for the gaps found/);
    expect(line(w, id, 24).next).toMatchObject({ what: "Open a CAPA for the gaps found, with RCL-2026-12-01 as its reference" });
    capa(w, "RCL-2026-12-01");
    closeRecall(w.db, w.approver, id, "Traced in 23 hours.", h(24));
    expect(lastMock(w.db)).toEqual({ on: "2026-12-15", number: "RCL-2026-12-01", due: "2027-12-15" });
    // An exercise whose end was struck out was not finished, so it does not count as the last one.
    const unfinished = mock(w, 30);
    add(w, unfinished, "United Distribution", "distributor", 31);
    step(w, unfinished, "mock_done", 32);
    expect(lastMock(w.db)!.number).toBe("RCL-2026-12-02");
    strikeStep(w.db, w.dm, unfinished, line(w, unfinished).step("mock_done")!.id, "The batch was not traced.", h(33));
    expect(lastMock(w.db)!.number).toBe("RCL-2026-12-01");
    const clean = mock(w, 40);
    add(w, clean, "United Distribution", "distributor", 41);
    step(w, clean, "mock_done", 42);
    closeRecall(w.db, w.approver, clean, "Traced in two hours.", h(43));
    expect(state(w, clean)).toBe("closed");
  });
});

describe("RC-01 RC-04 a falsified product alert", () => {
  it("RC-03 RC-04 tells every customer within 24 hours of the Authority's alert, and closes without a balance", async () => {
    const w = await makeWorld();
    const id = start(w, { type: "falsified", source: "authority", letterRef: "EDA alert 9", letterAt: typed(0) });
    const c = add(w, id, "United Distribution", "distributor");
    expect(duty(w, id, "told")).toMatchObject({ due: h(24), atMost: h(72) });
    expect(duty(w, id, "reconciled")).toBeUndefined();
    step(w, id, "told", 10, { customers: [c] });
    expect(() => closeRecall(w.db, w.approver, id, "Everyone was told.", h(50))).toThrow(/own customers notified: United Distribution/);
    step(w, id, "passed", 12, { customers: [c] });
    step(w, id, "maker_told", 12);
    step(w, id, "pv_told", 12);
    step(w, id, "investigation", 40, { detail: "Not our product: the batch number never existed" });
    closeRecall(w.db, w.approver, id, "Everyone was told.", h(50));
    expect(state(w, id)).toBe("closed");
  });
});

describe("RC-09 the contact list", () => {
  it("RC-09 keeps who to call, asks for a yearly check, and never loses an old number", async () => {
    const w = await makeWorld();
    const id = contact(w, "United Distribution", "distributor");
    expect(() => contact(w, "united distribution", "distributor")).toThrow(/already in the list/);
    contact(w, "Sato Pharma", "sato");
    contact(w, "Sato Pharma", "sato", { person: "Nadia Samy" });
    expect(() => contact(w, "Giza Pharmacy", "pharmacy", { email: "no" })).toThrow(/not complete/);
    expect(() => saveContact(w.db, w.rep, null, { name: "X Y", kind: "store", person: "Ali Ali", phone: "0100", email: "", note: "" })).toThrow(/role does not allow/);
    const c = () => contacts(w.db, true).find((x) => x.id === id)!;
    expect(checkDue(c())).toBe("2027-12-14");
    expect(checksDue(w.db, "2027-12-13")).toEqual([]);
    expect(checksDue(w.db, "2027-12-14")).toHaveLength(3);
    expect(() => checkContact(w.db, w.controller, id, T0)).toThrow(/already checked today/);
    checkContact(w.db, w.controller, id, "2027-06-01T08:00:00.000Z");
    expect(c()).toMatchObject({ checked_on: "2027-06-01", checker: "Mona Adel" });
    expect(() => saveContact(w.db, w.controller, id, { ...c(), phone: "0111 111 1111" }, "")).toThrow();
    saveContact(w.db, w.controller, id, { ...c(), phone: "0111 111 1111" }, "A new number.");
    const audit = w.db.prepare("SELECT before_json AS b FROM audit_events WHERE action = 'Recall contact changed'").get() as { b: string };
    expect(audit.b).toContain("0100 000 0000");
    retireContact(w.db, w.controller, id, true, "It no longer works with us.");
    expect(contacts(w.db).some((x) => x.id === id)).toBe(false);
    expect(() => w.db.prepare("DELETE FROM rc_contacts").run()).toThrow(/never deleted/);
  });
});

describe("RC-10 the Recall Log", () => {
  it("RC-10 lists open, late and closed recalls, by class and by whose they are", async () => {
    const w = await makeWorld();
    const x = decided(w);
    const other = start(w);
    const ids = (u: User, f: Parameters<typeof listRecalls>[2], hours = 2) => listRecalls(w.db, u, f, h(hours)).map((r) => r.id);
    expect(ids(w.controller, {})).toEqual([other, x.id]);
    expect(ids(w.controller, { class: "II" })).toEqual([x.id]);
    expect(ids(w.controller, { view: "late" }, 2)).toEqual([]);
    expect(ids(w.controller, { view: "late" }, 30)).toEqual([other, x.id]);
    expect(ids(w.reviewer, { view: "all" })).toEqual([x.id]);
    expect(ids(w.rep, { view: "all" })).toEqual([]);
    expect(ids(w.reviewer, { view: "mine" })).toEqual([]);
    // Nobody is named for the store yet, so Quality does what it owes.
    expect(ids(w.approver, { view: "mine" })).toEqual([other, x.id]);
    cancelRecall(w.db, w.approver, other, "Opened twice.", h(3));
    expect(ids(w.controller, { view: "closed" })).toEqual([other]);
    // The product and the batch on the pack both find it.
    expect(ids(w.controller, { view: "all", q: "Satocal" })).toEqual([other, x.id]);
    expect(ids(w.controller, { view: "all", q: "2611a" })).toEqual([x.id]);
    expect(ids(w.controller, { view: "all", q: "Nothing like it" })).toEqual([]);
  });
});

describe("Cairo time in a recall", () => {
  it("RC-03 GEN-03 a typed time is Cairo time, in summer and in winter, and a day has its own length", () => {
    expect(fromCairo("2026-12-14T10:00")).toBe(T0);
    expect(fromCairo("2026-07-14T10:00")).toBe("2026-07-14T07:00:00.000Z");
    // The clock goes forward at midnight on 24 April 2026 and back at midnight on 29 October.
    expect(fromCairo("2026-04-24T00:30")).toBeNull();
    expect(fromCairo("2026-12-14 10:00")).toBeNull();
    expect(fromCairo("2026-02-30T10:00")).toBeNull();
    expect(cairoMinute("2026-07-14T07:05:00.000Z")).toBe("2026-07-14T10:05");
    expect(cairoMinute(addCairoDays(fromCairo("2026-10-20T10:00")!, 14))).toBe("2026-11-03T10:00");
    expect(cairoMinute(endOfCairoDay("2026-10-29"))).toBe("2026-10-29T23:59");
  });
});

describe("recalls in an older store", () => {
  it("RC-01 RT-02 a store of schema 10 gains recalls, and its CAPAs and changes keep every row, number and lock", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema10-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema11(SCHEMA));
    old.exec("PRAGMA user_version = 10");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    const user = old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES (?, ?, 'Quality', 'active', ?)");
    user.run("T-01", "Mona Adel", TODAY);
    const record = old.prepare("INSERT INTO qa_records (id, kind, number, title, details, department, state, owner_id, opened_by, opened_at, opened_on) VALUES (?, ?, ?, 'A title', 'Some details', 'QA', ?, 1, 1, ?, ?)");
    record.run(4, "capa", "CAPA-2026-004", "plan", T0, TODAY);
    record.run(7, "change", "CC-2026-001", "screen", T0, TODAY);
    old.prepare("INSERT INTO qa_journal (record_id, no, comment, detail, by_id, by_name, at, state) VALUES (4, 1, 'CAPA opened', '', 1, 'Mona Adel', ?, 'Plan being written')").run(T0);
    expect(() => record.run(8, "recall", "RCL-2026-12-01", "hazard", T0, TODAY)).toThrow(/CHECK/);
    const rows = (d: typeof old) => [d.prepare("SELECT * FROM qa_records ORDER BY id").all(), d.prepare("SELECT * FROM qa_journal ORDER BY id").all()];
    const was = rows(old);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number)).toContain(11);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(rows(db)).toEqual(was);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    expect(() => db.prepare("DELETE FROM qa_records WHERE id = 4").run()).toThrow(/never deleted/);
    expect(() => db.prepare("UPDATE qa_records SET number = 'CAPA-2026-009' WHERE id = 4").run()).toThrow(/never change/);
    expect(() => db.prepare("INSERT INTO qa_journal (record_id, no, comment, detail, by_id, by_name, at, state) VALUES (99, 1, 'A note', '', 1, 'Mona Adel', ?, 'Closed')").run(T0)).toThrow(/FOREIGN KEY/);
    db.close();
  });
});

describe("RC-03 RC-09 what a recall asks of each person, in To Do", () => {
  const listed = (w: World, u: User, group: "incoming" | "outgoing" | "notifications", day: string) =>
    todoFor(w.db, w.fresh(u), day).filter((t) => t.module === "Recalls" && t.group === group).map((t) => t.detail);

  it("RC-03 a duty is in the list of the person whose part it is, and Quality does it while nobody is named", async () => {
    const w = await makeWorld();
    const x = decided(w);
    const stop = "Stop supply at the store and every distributor (0 of 2)";
    expect(listed(w, w.controller, "incoming", TODAY)).toContain(stop);
    joinTeam(w.db, w.controller, x.id, "store", w.rep.id, h(1));
    expect(listed(w, w.controller, "incoming", TODAY)).not.toContain(stop);
    expect(listed(w, w.rep, "incoming", TODAY)).toContain(stop);
    expect(listed(w, w.dm, "outgoing", TODAY)).toContain("With Ahmed Samir: stop supply at the store and every distributor (0 of 2)");
    step(w, x.id, "stopped", 3, { customers: [x.store, x.dist] });
    expect(listed(w, w.rep, "incoming", TODAY).some((d) => d.startsWith("Stop supply"))).toBe(false);
    // The statement of every day comes on its day, and a day without it is late.
    const daily = "Give the Authority the statement of quantities, every day";
    expect(listed(w, w.rep, "incoming", TODAY)).not.toContain(daily);
    expect(listed(w, w.rep, "incoming", addDays(TODAY, 1))).toContain(daily);
    expect(todoFor(w.db, w.fresh(w.rep), addDays(TODAY, 3)).find((t) => t.detail === daily)).toMatchObject({ urgent: true, due: addDays(TODAY, 1) });
    // What waits for a Quality Approver is not for the one who coordinates the recall.
    const approve = (owner: number) => isMine(w.approver, { team: [], owner_id: owner }, { part: "approver" });
    expect([approve(w.dm.id), approve(w.approver.id)]).toEqual([true, false]);
    const { team } = line(w, x.id);
    expect(isMine(w.inspector, { team: team.map((m) => ({ ...m, user_id: w.inspector.id })), owner_id: w.dm.id }, { part: "store" })).toBe(false);
    // An inspector reads, and is asked for nothing.
    expect(listed(w, w.inspector, "incoming", addDays(TODAY, 3))).toEqual([]);
  });

  it("RC-03 those who opened or coordinated it are told how it ended, and not the person who ended it", async () => {
    const w = await makeWorld();
    const id = start(w);
    cancelRecall(w.db, w.approver, id, "Opened twice.", h(1));
    expect(listed(w, w.controller, "notifications", TODAY)).toEqual(["Cancelled by Youssef Kamal. Opened twice."]);
    expect(listed(w, w.dm, "notifications", TODAY)).toEqual(["Cancelled by Youssef Kamal. Opened twice."]);
    expect(listed(w, w.approver, "notifications", TODAY)).toEqual([]);
    expect(listed(w, w.controller, "notifications", addDays(TODAY, 15))).toEqual([]);
  });

  it("RC-08 RC-09 Quality is told when a contact is to be called, and a month before the yearly exercise is due", async () => {
    const w = await makeWorld();
    contact(w, "United Distribution", "distributor");
    expect(listed(w, w.controller, "incoming", "2027-12-13")).toEqual([]);
    expect(listed(w, w.controller, "incoming", "2027-12-14")).toEqual(["Call Karim Nabil on 0100 000 0000: its recall contact is checked once a year"]);
    expect(listed(w, w.rep, "incoming", "2027-12-14")).toEqual([]);
    const id = mock(w);
    const store = add(w, id, "Sato's store", "store");
    step(w, id, "reached", 2, { customers: [store] });
    step(w, id, "mock_done", 3);
    closeRecall(w.db, w.approver, id, "Traced in three hours.", h(4));
    // Any of Quality may start it; that it stands before one of them alone is GEN-14.
    const due = () => ["2027-11-14", "2027-11-13"].flatMap((day) => allWorkOf(w.db, w.fresh(w.controller), day).filter((t) => t.module === "Recalls" && t.group === "incoming").map((t) => t.detail));
    expect(due()).toEqual(["The last was RCL-2026-12-01, on 14 Dec 2026. Start the next one"]);
    start(w, { type: "mock", source: "exercise", startedAt: typed(5) }, h(5));
    expect(due().some((d) => d.startsWith("The last was"))).toBe(false);
  });
});

describe("RC-10 the reports of the recalls", () => {
  it("RC-10 says how many kept to their limits, and how much came back", async () => {
    const w = await makeWorld();
    const x = reconciled(w);
    const figure = (name: string) => runReport(w.db, w.controller, "recall-figures", "", TODAY)!.rows.find((r) => r.cells[0] === name)!.cells;
    expect(figure("Opened")).toEqual(["Opened", "1", "Voluntary recall: 1"]);
    expect(figure("Class II")[1]).toBe("1");
    expect(figure("Class I")[1]).toBe("0");
    expect(figure("Supply stopped within 24 hours")[1]).toBe("1 of 1");
    expect(figure("Customers told within their limit")[1]).toBe("1 of 1");
    expect(figure("Finished within their limit")[1]).toBe("1 of 1");
    expect(figure("Packs recovered").slice(1)).toEqual(["72%", "7,100 of 9,900 packs sent"]);
    expect(figure("Every pack accounted for")[1]).toBe("0 of 1");
    expect(figure("Mock recall traced within 24 hours").slice(1)).toEqual(["None yet", "No mock recall is recorded yet"]);
    expect(runReport(w.db, w.controller, "recall-log", "", TODAY)!.rows[0].cells.slice(0, 5)).toEqual(["RCL-2026-12-01", "Tablets that do not dissolve", "Satocal: 2611A", "Voluntary recall", "Class II"]);
    // A recall told late is counted as late.
    const late = decided(w);
    step(w, late.id, "told", 80, { customers: late.all });
    expect(figure("Customers told within their limit")[1]).toBe("1 of 2");
    // One still not done after its limit is counted as missed, not left out.
    expect(figure("Supply stopped within 24 hours")[1]).toBe("1 of 2");
    expect(runReport(w.db, w.controller, "recall-figures", "", TODAY, { from: addDays(TODAY, 1), to: "" })!.rows[0].cells[1]).toBe("0");
    expect(runReport(w.db, w.rep, "recall-log")).toBeNull();
    expect(exportReport(w.db, w.controller, "recall-log", "", TODAY).csv).toContain(getRecord(w.db, x.id)!.number);
  });
});

describe("RC-01 AT-04 a batch corrected (the audit of 18 December 2026, B6)", () => {
  it("RC-01 AT-04 a correction to what a batch made and released asks why, and the journal keeps the reason with the before and after", async () => {
    const w = await makeWorld();
    const id = start(w);
    const facts = { batch: "2611A", expiry: "06/2028", madeOn: "2026-06-01", made: "10000", released: "9900" };
    saveBatch(w.db, w.controller, id, null, facts, T0);
    expect(lastAudit(w.db)).toMatchObject({ action: "Batch 2611A added", reason: null });
    const b = line(w, id).batches[0];
    expect(() => saveBatch(w.db, w.controller, id, b.id, { ...facts, released: "9000" }, h(1))).toThrow(/give a reason/);
    expect(() => saveBatch(w.db, w.controller, id, b.id, { ...facts, released: "9000", reason: "  " }, h(1))).toThrow(/give a reason/);
    expect(line(w, id).batches[0].released).toBe(9900);
    saveBatch(w.db, w.controller, id, b.id, { ...facts, released: "9000", reason: "The store counted 900 packs that never left." }, h(1));
    expect(line(w, id).batches[0].released).toBe(9000);
    const a = lastAudit(w.db);
    expect(a).toMatchObject({ action: "Batch 2611A corrected", reason: "The store counted 900 packs that never left." });
    expect(JSON.parse(a.before_json as string)).toMatchObject({ released: 9900 });
    expect(JSON.parse(a.after_json as string)).toMatchObject({ released: 9000 });
  });
});
