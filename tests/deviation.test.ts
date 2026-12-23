import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { cancelCapa, openCapa } from "../src/lib/capa.ts";
import {
  blocksRelease, CLASS_MEANS, deviationsOnBatch, dvLine, investigationMissing, isOverdue, keptUntil, lastReview, listDeviations, repeatsOf, reviewDue, trendOf, type DvLine,
} from "../src/lib/deviation.ts";
import {
  classify, closeDeviation, coverByCapa, decideBatch, editDeviation, extendDue, finishInvestigation, holdBatch, nameLead, openDeviation, recordStep, refusePlanned, reviewLog, saveBatch, saveInvestigation, strikeStep,
  withdrawDeviation, type ClassInput, type DeviationInput,
} from "../src/lib/deviation-work.ts";
import { checkReceipt, decideRelease, finishChecklist, intoStock, openRelease, recordStep as releaseStep, saveChecklist } from "../src/lib/release-work.ts";
import { CHECK_KEYS, RECEIPT_KEYS } from "../src/lib/release.ts";
import { changeOwner, getRecord, journalOfRecord, seenRecord } from "../src/lib/quality-record.ts";
import { runReport } from "../src/lib/reports.ts";
import { todoFor } from "../src/lib/todo.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addHours, cairoDay, cairoMinute, endOfCairoDay } from "../src/lib/time.ts";
import { getUser, type User } from "../src/lib/users.ts";
import { beforeSchema16, beforeSchema17, beforeSchema21, makeWorld, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));

const input = (w: World, over: Partial<DeviationInput> = {}): DeviationInput => ({
  planned: false, title: "Store temperature above 25 °C overnight", details: "The data logger in the store read up to 29 °C between 01:00 and 05:00.", department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
  origin: "internal", type: "procedure", foundAt: typed(0), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The air conditioner was restarted and the stock checked.", registered: "no", maker: "", extRef: "",
  lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "",
  batches: [{ product: "Satocal", batch: "2612A", quantity: "40 packs", expiry: "11/2028" }], ...over,
});
const report = (w: World, over: Partial<DeviationInput> = {}, by: User = w.rep, hours = 0) => openDeviation(w.db, by, input(w, over), h(hours));
const planned = (w: World, over: Partial<DeviationInput> = {}) => report(w, {
  planned: true, title: "Use the second store for one week", details: "The main store is being repainted.", reason: "The main store is being repainted for a week.", startsAt: typed(48), lasts: "One week",
  controls: "The second store is mapped and monitored every hour.", immediate: "", batches: [], ...over,
}, w.controller, 1);
const dv = (w: World, id: number, hours = 0): DvLine => dvLine(w.db, getRecord(w.db, id)!, h(hours));
const classInput = (w: World, over: Partial<ClassInput> = {}): ClassInput => ({
  class: "minor", reason: "No product left the store.", impact: "None: the stability data cover 30 °C.", others: "Only this store.", falsified: false, safety: false, authority: false, leadId: w.rep2.id, ...over,
});
const classed = (w: World, id: number, over: Partial<ClassInput> = {}, hours = 2, by: User = w.approver) => classify(w.db, by, id, classInput(w, over), h(hours));
const holdAll = (w: World, id: number, hours = 2) => { for (const b of dv(w, id, hours).batches) if (!b.hold) holdBatch(w.db, w.controller, id, b.id, { hold: "held", note: "Quarantine shelf Q2, 40 packs" }, h(hours)); };
const answers = { cause: "The air conditioner's timer was reset by a power cut.", category: "equipment", correction: "The timer was set again and locked.", method: "Five whys", evidence: "The logger record and the electrician's note.", others: "The second store was checked: in range." };
const investigate = (w: World, id: number, hours = 3, more: Record<string, string> = {}, by: User = w.rep2) => saveInvestigation(w.db, by, id, { ...answers, ...more }, h(hours));
const finish = (w: World, id: number, hours = 4, by: User = w.rep2) => finishInvestigation(w.db, by, id, { at: typed(hours), document: null }, h(hours));
const step = (w: World, id: number, kind: string, hours: number, by: User = w.controller, over: Partial<Parameters<typeof recordStep>[3]> = {}) =>
  recordStep(w.db, by, id, { kind, at: typed(hours), ref: kind === "authority" ? "EDA 2026/771" : kind === "maker_report" ? "EGPI-INV-12" : "", detail: "As the record says.", document: kind === "maker_report" ? { title: "Report", sha256: storePdf(w, `maker ${hours}`) } : null, ...over }, h(hours));
const decide = (w: World, id: number, decision = "release", hours = 6) => { for (const b of dv(w, id, hours).batches) decideBatch(w.db, w.approver, id, b.id, { decision, reason: "The stability data cover the excursion.", at: typed(hours) }, h(hours)); };
/** A minor deviation, held, investigated and corrected: what is left is its CAPA, its batches and the check. */
function corrected(w: World, over: Partial<DeviationInput> = {}) {
  const id = report(w, over);
  classed(w, id);
  holdAll(w, id);
  investigate(w, id);
  finish(w, id);
  step(w, id, "corrected", 5, w.rep2);
  return id;
}
const stateOf = (w: World, id: number) => getRecord(w.db, id)!.state;
const keys = (w: World, id: number, hours = 0, open = true) => dv(w, id, hours).duties.filter((d) => !open || !d.done).map((d) => d.key);

describe("DV-01 the report", () => {
  it("DV-01 anybody reports a deviation the day it is found, numbered at once, and it waits for its class", async () => {
    const w = await makeWorld();
    const id = report(w, { number: "DEV-2026-050" });
    // A paper number is kept only by Quality.
    expect(getRecord(w.db, id)).toMatchObject({ kind: "deviation", number: "DEV-2026-001", state: "classify", owner: "Mona Adel", opener: "Ahmed Samir", department: "PU" });
    const kept = report(w, { number: "DEV-2026-050" }, w.controller);
    expect(getRecord(w.db, kept)!.number).toBe("DEV-2026-050");
    expect(() => report(w, { number: "DEV-2026-050" }, w.controller)).toThrow(/never used twice/);
    expect(() => report(w, { ownerId: w.rep2.id })).toThrow(/not in Quality/);
    // GEN-06: nor is it given to somebody outside Quality afterwards.
    expect(() => changeOwner(w.db, w.controller, "deviation", kept, w.rep2.id, "Sales follows it now.")).toThrow(`${w.rep2.name} is not in Quality. Please choose the person of Quality who follows it.`);
    expect(() => report(w, {}, w.inspector)).toThrow(/reads only/);
    expect(() => report(w, { foundAt: typed(5) })).toThrow(/has not come yet/);
    expect(() => report(w, { happenedOn: "2026-12-15" })).toThrow(/on or before the day it was found/);
    expect(() => report(w, { immediate: "" })).toThrow(/done at once/);
    expect(() => report(w, { batches: [{ product: "Satocal", batch: "2612A", quantity: "", expiry: "" }, { product: "satocal", batch: "2612a", quantity: "", expiry: "" }] })).toThrow(/listed once/);
    expect(() => report(w, { batches: [{ product: "Satocal", batch: "2612A", quantity: "", expiry: "2028-11" }] })).toThrow(/as on the pack/);
    // The reporter sees what they reported; somebody else not involved does not.
    expect(seenRecord(w.db, w.rep, "deviation", id)).not.toBeNull();
    expect(seenRecord(w.db, w.dm, "deviation", id)).toBeNull();
    expect(journalOfRecord(w.db, id)[0]).toMatchObject({ comment: "Deviation reported", by_name: "Ahmed Samir" });
  });

  it("DV-01 a deviation found just after midnight in Cairo is reported for that day, though it is still the day before in UTC", async () => {
    const w = await makeWorld();
    // 00:30 on Tuesday 15 December in Cairo is 22:30 on Monday 14 December in UTC.
    const found = h(14.5);
    expect([cairoMinute(found), found.slice(0, 10)]).toEqual(["2026-12-15T00:30", "2026-12-14"]);
    const id = report(w, { foundAt: typed(14.5) }, w.rep, 15);
    const said = report(w, { foundAt: typed(14.5), happenedOn: "2026-12-15", title: "The same store, said in full" }, w.rep, 15);
    for (const one of [id, said]) expect(w.db.prepare("SELECT found_at, happened_on FROM dv_deviations WHERE record_id = ?").get(one)).toEqual({ found_at: found, happened_on: "2026-12-15" });
    // The next Cairo day is still refused, by the screen's rule and by the store's own.
    expect(() => report(w, { foundAt: typed(14.5), happenedOn: "2026-12-16" }, w.rep, 15)).toThrow(/on or before the day it was found/);
    expect(() => w.db.prepare("UPDATE dv_deviations SET happened_on = '2026-12-16' WHERE record_id = ?").run(id)).toThrow(/CHECK/);
  });

  it("DV-01 a number typed in from the paper log never pushes up the numbers AEGIS gives, and a number taken is skipped", async () => {
    const w = await makeWorld();
    const numbers = (...ids: number[]) => ids.map((id) => getRecord(w.db, id)!.number);
    const first = report(w);
    const paper = report(w, { number: "DEV-2026-003" }, w.controller);
    const [second, fourth] = [report(w), report(w)];
    const far = report(w, { number: "DEV-2026-900" }, w.controller);
    expect(numbers(first, paper, second, fourth, far, report(w))).toEqual(["DEV-2026-001", "DEV-2026-003", "DEV-2026-002", "DEV-2026-004", "DEV-2026-900", "DEV-2026-005"]);
  });

  it("DV-01 a deviation at a manufacturer, in pharmacovigilance or of temperature says what QAS006 asks of it", async () => {
    const w = await makeWorld();
    expect(() => report(w, { origin: "external" })).toThrow(/names it, with its own reference/);
    expect(() => report(w, { origin: "pv" })).toThrow(/case number/);
    expect(() => report(w, { type: "excursion" })).toThrow(/highest reading/);
    expect(() => report(w, { type: "excursion", highest: "24", lowest: "29", lasted: "4 hours", condition: "Store below 25 °C" })).toThrow(/not below the lowest/);
    const id = report(w, { type: "excursion", highest: "29", lowest: "22", lasted: "4 hours", condition: "Store below 25 °C", origin: "external", maker: "EGPI", extRef: "EGPI-DEV-88" });
    expect(dv(w, id).dev).toMatchObject({ type: "excursion", highest: 29, lowest: 22, maker: "EGPI", ext_ref: "EGPI-DEV-88" });
    // The store's own rule stands without the screen.
    expect(() => w.db.prepare("UPDATE dv_deviations SET maker = '' WHERE record_id = ?").run(id)).toThrow(/CHECK/);
  });

  it("DV-01 Part A is corrected with a reason until it is classified, then never", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(() => editDeviation(w.db, w.rep, id, input(w), "Typo.", h(1))).toThrow(/Nothing was changed/);
    expect(() => editDeviation(w.db, w.rep2, id, input(w, { against: "QAS015" }), "Typo fixed.", h(1))).toThrow(/not in your list/);
    nameLead(w.db, w.approver, id, w.rep2.id, "", h(1));
    expect(() => editDeviation(w.db, w.rep2, id, input(w, { against: "QAS015" }), "Typo fixed.", h(1))).toThrow(/Only whoever reported it/);
    editDeviation(w.db, w.rep, id, input(w, { against: "QAS015, Storage, step 4" }), "The step was missing.", h(1));
    expect(dv(w, id).dev.against).toBe("QAS015, Storage, step 4");
    classed(w, id);
    expect(() => editDeviation(w.db, w.controller, id, input(w, { against: "QAS015" }), "Shorter.", h(3))).toThrow(/never rewritten/);
    expect(() => w.db.prepare("UPDATE dv_deviations SET against = 'Something else' WHERE record_id = ?").run(id)).toThrow(/never rewritten/);
    expect(() => w.db.prepare("DELETE FROM dv_deviations WHERE record_id = ?").run(id)).toThrow(/never deleted/);
  });
});

describe("DV-02 the batches and their hold", () => {
  it("DV-02 every batch is listed and held once, by name, and its hold is never taken back", async () => {
    const w = await makeWorld();
    const id = report(w);
    const [b] = dv(w, id).batches;
    expect(() => holdBatch(w.db, w.dm, id, b.id, { hold: "held", note: "Shelf Q2" }, h(1))).toThrow(/not in your list/);
    // A System Administrator holds Quality's rights (AC-07); the Inspector, who sees every record, holds none.
    expect(() => holdBatch(w.db, w.inspector, id, b.id, { hold: "held", note: "Shelf Q2" }, h(1))).toThrow(/reads only/);
    holdBatch(w.db, w.rep, id, b.id, { hold: "held", note: "Quarantine shelf Q2, 40 packs" }, h(1));
    expect(() => holdBatch(w.db, w.rep, id, b.id, { hold: "elsewhere", note: "Sold" }, h(1))).toThrow(/already written/);
    expect(() => w.db.prepare("UPDATE dv_batches SET hold_note = 'Gone' WHERE id = ?").run(b.id)).toThrow(/hold is never taken back/);
    saveBatch(w.db, w.rep, id, null, { product: "Satocal", batch: "2612B", quantity: "", expiry: "" }, "", h(1));
    expect(() => saveBatch(w.db, w.rep, id, null, { product: "SATOCAL", batch: "2612b", quantity: "", expiry: "" }, "", h(1))).toThrow(/already listed/);
    const added = dv(w, id).batches[1];
    expect(() => saveBatch(w.db, w.rep, id, added.id, { product: "Satocal", batch: "2612C", quantity: "", expiry: "" }, "", h(1))).toThrow(/reason/i);
    saveBatch(w.db, w.rep, id, added.id, { product: "Satocal", batch: "2612C", quantity: "", expiry: "" }, "The label was misread.", h(1));
    expect(dv(w, id).batches.map((x) => x.batch)).toEqual(["2612A", "2612C"]);
    // Once classified, each batch owes its hold by the end of that day.
    classed(w, id);
    expect(dv(w, id, 2).duties.find((d) => d.key === `hold:${added.id}`)).toMatchObject({ part: "store", due: endOfCairoDay(TODAY), done: null });
    holdBatch(w.db, w.rep, id, added.id, { hold: "elsewhere", note: "Sold to the market on 10 December" }, h(3));
    expect(dv(w, id, 3).batches[1]).toMatchObject({ hold: "elsewhere", holder: "Ahmed Samir" });
  });

  it("DV-02 a batch is held at once: its hold is owed from the moment it is named, before any class", async () => {
    const w = await makeWorld();
    const id = report(w);
    const [b] = dv(w, id).batches;
    const hold = (bid: number, hours: number) => dv(w, id, hours).duties.find((d) => d.key === `hold:${bid}`);
    expect(dv(w, id).class).toBeNull();
    expect(hold(b.id, 0)).toMatchObject({ part: "store", due: endOfCairoDay(TODAY), done: null, late: false });
    // A batch named the next day owes its hold by the end of that day; one left unheld past its day is late, class or none.
    saveBatch(w.db, w.rep, id, null, { product: "Satocal", batch: "2612B", quantity: "", expiry: "" }, "", h(24));
    const later = dv(w, id, 24).batches[1];
    expect(hold(later.id, 24)).toMatchObject({ due: endOfCairoDay("2026-12-15"), done: null });
    expect(hold(b.id, 24)).toMatchObject({ late: true });
    classed(w, id, {}, 26);
    expect(hold(later.id, 26)).toMatchObject({ due: endOfCairoDay("2026-12-15") });
    // A planned deviation touches its batches once it is approved.
    const plan = planned(w, { batches: [{ product: "Satocal", batch: "2612C", quantity: "", expiry: "" }] });
    expect(dv(w, plan, 1).duties.some((d) => d.key.startsWith("hold:"))).toBe(false);
  });
});

describe("DV-03 the class", () => {
  it("DV-03 a Quality Approver who does not own it classifies it within a working day, with the lead named", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(dv(w, id).duties.find((d) => d.key === "classify")).toMatchObject({ due: endOfCairoDay("2026-12-15"), part: "approver" });
    expect(() => classed(w, id, {}, 2, w.controller)).toThrow();
    expect(() => classed(w, id, { leadId: null })).toThrow(/who leads the investigation/);
    expect(() => classed(w, id, { class: "major", falsified: true })).toThrow(/falsified is critical/);
    classed(w, id);
    expect(dv(w, id, 2)).toMatchObject({ state: "investigate", dueOn: "2026-12-29", class: { class: "minor", by: "Youssef Kamal" }, dev: { lead: "Rania Fathy" } });
    expect(() => classed(w, id)).toThrow(/already has that class/);
    // A later class is added, and changes the time it has.
    classed(w, id, { class: "major", reason: "A second store showed the same." }, 3);
    expect(dv(w, id, 3)).toMatchObject({ dueOn: "2027-01-13", classes: [{ class: "minor" }, { class: "major" }] });
    expect(() => w.db.prepare("UPDATE dv_classes SET class = 'minor' WHERE record_id = ?").run(id)).toThrow(/never changed/);
    // The owner, even an approver, never classifies their own.
    const own = report(w, { ownerId: w.approver.id });
    expect(() => classed(w, own)).toThrow(/You own/);
    expect(() => w.db.prepare("INSERT INTO dv_classes (record_id, no, class, reason, impact, others, at, by_id, recorded_at) VALUES (?, 1, 'minor', 'A reason', 'An impact', 'None', ?, ?, ?)").run(own, h(2), w.approver.id, h(2))).toThrow(/classified by a Quality Approver/);
    // The lead is the investigation's own: the lead sees it, and the record opens on its due.
    expect(seenRecord(w.db, w.rep2, "deviation", id)).not.toBeNull();
    expect(Object.keys(CLASS_MEANS)).toEqual(["critical", "major", "minor"]);
  });

  it("DV-03 the lead is named by an approver and changed with a reason until the investigation is finished", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(() => nameLead(w.db, w.controller, id, w.rep2.id, "", h(1))).toThrow();
    nameLead(w.db, w.approver, id, w.rep2.id, "", h(1));
    expect(() => nameLead(w.db, w.approver, id, w.dm.id, "", h(1))).toThrow(/reason/i);
    nameLead(w.db, w.approver, id, w.dm.id, "Rania is on leave.", h(1));
    classed(w, id, { leadId: null });
    expect(dv(w, id, 2).dev.lead).toBe("Laila Mansour");
  });
});

describe("DV-04 a planned deviation", () => {
  it("DV-04 is approved before it starts, carried out, and its batches decided", async () => {
    const w = await makeWorld();
    expect(() => report(w, { planned: true, reason: "Repaint.", startsAt: typed(0), lasts: "A week", controls: "Mapped and monitored." }, w.controller, 1)).toThrow(/starts later than now/);
    expect(() => planned(w, { registered: "yes" })).toThrow(/change control/);
    const id = planned(w, { batches: [{ product: "Satocal", batch: "2612A", quantity: "", expiry: "" }] });
    expect(dv(w, id, 1)).toMatchObject({ state: "approval", dev: { planned: 1 } });
    expect(dv(w, id, 1).duties.map((d) => d.key)).toEqual(["approve"]);
    classed(w, id, { leadId: null }, 2);
    expect(stateOf(w, id)).toBe("underway");
    expect(journalOfRecord(w.db, id)[0].comment).toBe("Approved as minor");
    expect(() => saveInvestigation(w.db, w.controller, id, answers, h(3))).toThrow(/approved, not investigated/);
    expect(() => step(w, id, "corrected", 3)).toThrow(/does not belong/);
    expect(() => step(w, id, "carried_out", 30)).toThrow(/cannot be before/);
    holdAll(w, id, 3);
    step(w, id, "carried_out", 60);
    expect(stateOf(w, id)).toBe("decide");
    decide(w, id, "release", 61);
    expect(keys(w, id, 61)).toEqual(["checked"]);
    step(w, id, "checked", 62);
    expect(stateOf(w, id)).toBe("close");
    closeDeviation(w.db, w.approver, id, "Carried out as approved; the stock was released.", h(63));
    expect(stateOf(w, id)).toBe("closed");
  });

  it("DV-04 once it has started it is too late to approve it, and a refused one is not approved", async () => {
    const w = await makeWorld();
    const id = planned(w);
    expect(() => classed(w, id, { leadId: null }, 49)).toThrow(/can no longer be approved beforehand/);
    expect(() => w.db.prepare("INSERT INTO dv_classes (record_id, no, class, reason, impact, others, at, by_id, recorded_at) VALUES (?, 1, 'minor', 'A reason', 'An impact', 'None', ?, ?, ?)").run(id, h(49), w.approver.id, h(49))).toThrow(/before it happens/);
    expect(() => withdrawDeviation(w.db, w.approver, id, "Never a deviation.", h(3))).toThrow(/refused before it is approved/);
    refusePlanned(w.db, w.approver, id, "Repaint after the inspection instead.", h(3));
    expect(getRecord(w.db, id)).toMatchObject({ state: "rejected" });
    expect(journalOfRecord(w.db, id)[0]).toMatchObject({ comment: "Not approved", state: "Not approved" });
  });
});

describe("DV-05 the investigation", () => {
  it("DV-05 is written after the class, in proportion to it, and locked when finished", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(() => investigate(w, id, 1, {}, w.controller)).toThrow(/classified first/);
    classed(w, id);
    expect(() => investigate(w, id, 3, {}, w.dm)).toThrow(/not in your list/);
    expect(() => investigate(w, id, 3, {}, w.inspector)).toThrow(/reads only/);
    saveInvestigation(w.db, w.rep2, id, { cause: "The timer was reset.", category: "people", correction: "Set again." }, h(3));
    expect(() => finish(w, id)).toThrow(/Why the error was possible/);
    expect(() => w.db.prepare("INSERT INTO dv_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'report', ?, ?, ?, (SELECT MAX(id) FROM qa_journal))").run(id, h(4), w.rep2.id, h(4))).toThrow(/Human error is never a root cause on its own/);
    expect(() => investigate(w, id, 3, { repeat: "DEV-2026-007" })).toThrow(/raised to major first|raises it to major first/);
    investigate(w, id, 3);
    expect(investigationMissing(dv(w, id, 3))).toEqual([]);
    // A major one asks for the method, the evidence and what else was checked.
    classed(w, id, { class: "major", reason: "It repeats." }, 3);
    saveInvestigation(w.db, w.rep2, id, { cause: answers.cause, category: "equipment", correction: answers.correction, repeat: "DEV-2026-007" }, h(3));
    expect(investigationMissing(dv(w, id, 3)).length).toBe(3);
    expect(() => classed(w, id, { class: "minor", reason: "Not so bad after all." }, 3)).toThrow(/never minor/);
    investigate(w, id, 4, { repeat: "DEV-2026-007" });
    finish(w, id, 4);
    expect(stateOf(w, id)).toBe("decide");
    expect(() => investigate(w, id, 5)).toThrow(/locked/);
    expect(() => w.db.prepare("UPDATE dv_deviations SET investigation = '{}' WHERE record_id = ?").run(id)).toThrow(/locked once it is finished/);
    expect(() => nameLead(w.db, w.approver, id, w.dm.id, "Too late.", h(5))).toThrow(/lead stays/);
  });

  it("DV-05 a deviation at a manufacturer waits for the manufacturer's own report", async () => {
    const w = await makeWorld();
    const id = report(w, { origin: "external", maker: "EGPI", extRef: "EGPI-DEV-88" });
    classed(w, id);
    investigate(w, id);
    expect(() => finish(w, id)).toThrow(/manufacturer's own investigation report/);
    expect(() => step(w, id, "maker_report", 3, w.controller, { document: null })).toThrow(/manufacturer's report/);
    step(w, id, "maker_report", 3);
    finish(w, id);
    expect(() => strikeStep(w.db, w.controller, id, dv(w, id, 5).step("maker_report")!.id, "Wrong file attached.", h(5))).toThrow(/stands on it/);
  });
});

describe("DV-06 a critical deviation and who must be told", () => {
  it("DV-06 tells the Chief Executive Officer in 24 hours, the QA Manager in 7 days, the QPPV and the Authority", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(() => step(w, id, "ceo_told", 1)).toThrow(/classified first/);
    classed(w, id, { class: "critical", safety: true, authority: true, reason: "Stock left the store outside its condition." });
    const line = dv(w, id, 2);
    expect(line.dueOn).toBe("2027-01-13");
    expect(line.duties.find((d) => d.key === "ceo_told")).toMatchObject({ due: addHours(h(2), 24) });
    expect(line.duties.find((d) => d.key === "interim")).toMatchObject({ due: endOfCairoDay("2026-12-21"), part: "lead" });
    expect(line.duties.find((d) => d.key === "qppv_told")).toMatchObject({ due: endOfCairoDay(TODAY) });
    expect(keys(w, id, 2)).toEqual([`hold:${line.batches[0].id}`, "ceo_told", "interim", "recall", "qppv_told", "authority", "report", "corrected"]);
    expect(() => step(w, id, "recall", 3)).toThrow(/Quality Approver/);
    step(w, id, "ceo_told", 30);
    expect(dv(w, id, 30).duties.find((d) => d.key === "ceo_told")).toMatchObject({ late: true });
    expect(() => withdrawDeviation(w.db, w.approver, id, "Not one after all.", h(31))).toThrow(/critical deviation goes on/);
  });
});

describe("DV-07 the batches decided, and batch release", () => {
  it("DV-07 each batch is decided by an approver once the investigation is finished, and a batch released stays so", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id);
    const [b] = dv(w, id, 2).batches;
    investigate(w, id);
    finish(w, id);
    expect(() => decideBatch(w.db, w.approver, id, b.id, { decision: "release", reason: "Covered by stability.", at: typed(5) }, h(5))).toThrow(/held first/);
    expect(() => w.db.prepare("INSERT INTO dv_decisions (record_id, batch_id, no, decision, reason, at, by_id, recorded_at) VALUES (?, ?, 1, 'release', 'Covered by stability', ?, ?, ?)").run(id, b.id, h(5), w.approver.id, h(5))).toThrow(/once it is held/);
    holdAll(w, id, 5);
    expect(() => decideBatch(w.db, w.controller, id, b.id, { decision: "release", reason: "Covered by stability.", at: typed(5) }, h(5))).toThrow();
    decideBatch(w.db, w.approver, id, b.id, { decision: "hold", reason: "Waiting for the stability report.", at: typed(5) }, h(5));
    decideBatch(w.db, w.approver, id, b.id, { decision: "release", reason: "The stability report covers it.", at: typed(6) }, h(6));
    expect(() => decideBatch(w.db, w.approver, id, b.id, { decision: "destroy", reason: "Changed my mind.", at: typed(7) }, h(7))).toThrow(/That stays/);
    expect(() => w.db.prepare("UPDATE dv_batches SET batch = '9999' WHERE id = ?").run(b.id)).toThrow(/decided on stays/);
    expect(() => strikeStep(w.db, w.controller, id, dv(w, id, 7).step("report")!.id, "Written too soon.", h(7))).toThrow(/decided on it/);
    expect(dv(w, id, 7).batches[0].decisions.map((d) => d.decision)).toEqual(["hold", "release"]);
  });

  it("DV-07 a batch an open deviation touches is never released until the deviation's decision is to release it", async () => {
    const w = await makeWorld();
    const release = openRelease(w.db, w.rep, {
      product: "Satocal", strength: "500 mg", form: "Film-coated tablets", pack: "3 x 10", maker: "EGPI", batch: "2612A", quantity: "1200", unit: "packs", madeOn: "11/2026", expiry: "11/2028",
      arrivedAt: typed(0), deliveryRef: "DN 4471", ownerId: w.controller.id, number: "", ownRef: "",
    }, h(0));
    checkReceipt(w.db, w.rep, release, { answers: Object.fromEntries(RECEIPT_KEYS.map((k) => [k, { answer: "yes", note: "" }])), at: typed(1) }, h(1));
    for (const kind of ["registration", "file_complete"]) releaseStep(w.db, w.controller, release, { kind, at: typed(2), ref: "", detail: "As the file shows.", document: kind === "file_complete" ? { title: "File", sha256: storePdf(w, "file") } : null }, h(2));
    saveChecklist(w.db, w.controller, release, Object.fromEntries(CHECK_KEYS.map((k) => [k, { answer: "yes", evidence: "CoA 2612A, page 2", note: "" }])), h(3));
    finishChecklist(w.db, w.controller, release, h(3));
    const id = report(w, { batches: [{ product: "SATOCAL", batch: "2612a", quantity: "", expiry: "" }] }, w.rep, 3);
    expect(deviationsOnBatch(w.db, "Satocal", "2612A")).toEqual([{ id, number: "DEV-2026-001", state: "classify", decision: null }]);
    expect(blocksRelease(w.db, "Satocal", "2612A")).toEqual(["DEV-2026-001"]);
    expect(() => decideRelease(w.db, w.approver, release, { decision: "released", reason: "Every check is in order.", waitingFor: "", at: typed(4) }, h(4))).toThrow(/DEV-2026-001/);
    classed(w, id, {}, 4);
    holdAll(w, id, 4);
    investigate(w, id, 4);
    finish(w, id, 4);
    decide(w, id, "release", 5);
    expect(blocksRelease(w.db, "Satocal", "2612A")).toEqual([]);
    decideRelease(w.db, w.approver, release, { decision: "released", reason: "Every check is in order.", waitingFor: "", at: typed(6) }, h(6));
    expect(getRecord(w.db, release)!.state).toBe("stock");
  });
});

describe("DV-08 the time to close", () => {
  it("DV-08 is 15 days for a minor deviation, 30 for the others, extended only by an approver before it passes", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(() => extendDue(w.db, w.approver, id, { toDue: "2027-01-31", reason: "The stability study is long." }, h(1))).toThrow(/classified first/);
    classed(w, id);
    expect(() => extendDue(w.db, w.controller, id, { toDue: "2027-01-31", reason: "The stability study is long." }, h(3))).toThrow();
    expect(() => extendDue(w.db, w.approver, id, { toDue: "2026-12-20", reason: "The stability study is long." }, h(3))).toThrow(/later than/);
    extendDue(w.db, w.approver, id, { toDue: "2027-01-31", reason: "The stability study is long." }, h(3));
    expect(dv(w, id, 3)).toMatchObject({ dueOn: "2027-01-31", extensions: [{ from_due: "2026-12-29", to_due: "2027-01-31", by: "Youssef Kamal" }] });
    expect(() => w.db.prepare("INSERT INTO dv_extensions (record_id, no, from_due, to_due, reason, on_day, at, by_id) VALUES (?, 2, '2026-12-29', '2027-03-01', 'Longer still.', ?, ?, ?)").run(id, TODAY, h(4), w.approver.id)).toThrow(/before it passes/);
    // Once it has passed, it stays overdue in the log.
    expect(() => extendDue(w.db, w.approver, id, { toDue: "2027-03-01", reason: "Longer still." }, h(24 * 49))).toThrow(/before it passes/);
    expect(listDeviations(w.db, w.approver, { view: "late" }, h(24 * 49)).map((r) => r.id)).toEqual([id]);
  });

  it("DV-08 a class lowered from major to minor never brings its due date forward", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id, { class: "major" });
    expect(dv(w, id, 2).dueOn).toBe("2027-01-13");
    classed(w, id, { class: "minor", reason: "The stability data cover the excursion after all." }, 3);
    const line = dv(w, id, 24 * 20);
    expect(line).toMatchObject({ class: { class: "minor" }, dueOn: "2027-01-13" });
    expect(isOverdue(line, "2027-01-03")).toBe(false);
    // A minor one from the start keeps its 15 days.
    const other = report(w);
    classed(w, other);
    expect(dv(w, other, 2).dueOn).toBe("2026-12-29");
  });
});

describe("DV-09 the close", () => {
  it("DV-09 closes once its batches are decided, its CAPA is settled and a second person of Quality checked it", async () => {
    const w = await makeWorld();
    const id = corrected(w);
    // DV-14: whether a minor one needs a CAPA is part of its one decision, once it was checked, so nobody is asked for it before.
    expect(keys(w, id, 5)).toEqual([`decide:${dv(w, id).batches[0].id}`]);
    expect(() => closeDeviation(w.db, w.approver, id, "All done.", h(5))).toThrow(/Still missing: Decide on batch/);
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_by = ? WHERE id = ?").run(w.approver.id, id)).toThrow(/second person of Quality checked it/);
    // A CAPA that names the deviation settles it, and takes its own number.
    const capa = openCapa(w.db, w.controller, {
      title: "Power cuts reset the store's air conditioner", details: "Found by a deviation.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.controller.id, issueId: null,
      source: "deviation", sourceRef: "DEV-2026-001", foundOn: TODAY, priority: "minor", priorityReason: "A minor deviation.", number: "", psmfNote: false, different: true,
    }, TODAY);
    expect(getRecord(w.db, capa)!.number).toBe("CAPA-2026-001");
    expect(dv(w, id, 6)).toMatchObject({ capas: ["CAPA-2026-001"], capaSettled: true });
    decide(w, id);
    expect(() => step(w, id, "checked", 7, w.rep2)).toThrow();
    step(w, id, "checked", 7, w.approver);
    expect(() => closeDeviation(w.db, w.approver, id, "All done.", h(8))).toThrow(/You checked it/);
    strikeStep(w.db, w.controller, id, dv(w, id, 8).step("checked")!.id, "Checked by the closer.", h(8));
    step(w, id, "checked", 8);
    closeDeviation(w.db, w.approver, id, "Corrected; the CAPA stops the timer resetting.", h(9));
    expect(getRecord(w.db, id)).toMatchObject({ state: "closed", closed_on: TODAY });
    expect(keptUntil(dv(w, id, 9))).toBe("2031-12-14");
    expect(() => step(w, id, "ceo_told", 10)).toThrow();
    expect(() => w.db.prepare("UPDATE dv_events SET struck_at = ?, struck_by = ?, struck_reason = 'Too late now.' WHERE record_id = ? AND kind = 'checked' AND struck_at IS NULL").run(h(10), w.approver.id, id)).toThrow(/closed record is never changed/);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("DV-09 a minor one may need no CAPA, or be covered by one already open, on an approver's word", async () => {
    const w = await makeWorld();
    const id = corrected(w);
    expect(() => step(w, id, "no_capa", 6)).toThrow(/Quality Approver/);
    step(w, id, "no_capa", 6, w.approver, { detail: "A one-off power cut; the timer is now locked." });
    expect(dv(w, id, 6).capaSettled).toBe(true);
    const other = corrected(w);
    classed(w, other, { class: "major", reason: "It touches two stores." }, 6);
    expect(() => step(w, other, "no_capa", 6, w.approver, { detail: "None needed." })).toThrow(/does not belong/);
    // Raised from minor, its investigation is opened again (DV-05), and is finished again before its CAPA is settled.
    expect(() => coverByCapa(w.db, w.approver, other, "CAPA-2026-009", "The same cause.", h(6))).toThrow(/investigation is finished/);
    finish(w, other, 6);
    expect(() => coverByCapa(w.db, w.approver, other, "CAPA-2026-009", "The same cause.", h(6))).toThrow(/number of a CAPA/);
  });
});

describe("DV-10 not a deviation", () => {
  it("DV-10 a report raised in error is closed as not a deviation, before it is investigated", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(() => withdrawDeviation(w.db, w.controller, id, "The logger was in the wrong room.", h(1))).toThrow();
    withdrawDeviation(w.db, w.approver, id, "The logger was in the wrong room.", h(1));
    expect(journalOfRecord(w.db, id)[0]).toMatchObject({ comment: "Not a deviation", state: "Not a deviation" });
    const done = corrected(w);
    expect(() => withdrawDeviation(w.db, w.approver, done, "Never was one.", h(6))).toThrow(/investigated/);
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'withdrawn', closed_by = ? WHERE id = ?").run(w.approver.id, done)).toThrow(/raised in error/);
  });
});

describe("DV-12 the Deviation Log, its trends and its review", () => {
  it("DV-12 shows what is open, overdue and repeated, by class, department and cause, and keeps each monthly review", async () => {
    const w = await makeWorld();
    const a = corrected(w);
    const b = report(w, { foundAt: typed(1), title: "The store ran warm again" }, w.rep, 1);
    classed(w, b, { class: "major" });
    investigate(w, b, 3, { repeat: "DEV-2026-001" });
    expect(repeatsOf(w.db, dv(w, b, 3))).toEqual(["DEV-2026-001"]);
    const c = report(w, { department: "SA", title: "Samples kept in a car overnight" });
    classed(w, c);
    investigate(w, c, 3);
    const t = trendOf(listDeviations(w.db, w.approver, { view: "all" }, h(4)), "2026-12-01", "2026-12-31", TODAY);
    expect(t).toMatchObject({ opened: 3, byClass: { minor: 2, major: 1 }, byDepartment: { Purchasing: 2, Sales: 1 }, byCause: { equipment: 3 }, repeats: ["DEV-2026-002 (after DEV-2026-001)"] });
    expect(t.spread).toEqual([{ cause: "equipment", departments: ["Purchasing", "Sales"] }]);
    expect(listDeviations(w.db, w.approver, { class: "major" }, h(4)).map((r) => r.id)).toEqual([b]);
    expect(listDeviations(w.db, w.rep2, { view: "mine" }, h(4)).map((r) => r.id).sort()).toEqual([a, b, c].sort());
    expect(reviewDue(w.db)).toBe("2027-01-14");
    expect(() => reviewLog(w.db, w.controller, "Two open, none overdue.", h(5))).toThrow();
    reviewLog(w.db, w.approver, "Two open, none overdue. The air conditioning is the common cause.", h(5));
    expect(lastReview(w.db)).toMatchObject({ on: TODAY, by: "Youssef Kamal", due: "2027-01-14" });
  });

  it("DV-12 the log and its figures are in Reports, and each person's part waits in their To Do", async () => {
    const w = await makeWorld();
    const a = corrected(w);
    const b = report(w, { title: "The store ran warm again" }, w.rep, 1);
    classed(w, b, { class: "major" });
    // QAS006-F02: one line for each deviation, in number order, with its batches and their decisions.
    const log = runReport(w.db, w.controller, "deviation-log", "", TODAY);
    expect(log?.rows.map((r) => r.cells[0])).toEqual(["DEV-2026-001", "DEV-2026-002"]);
    expect(log?.rows[0].cells).toEqual([
      "DEV-2026-001", "Reported 14 Dec 2026. classified 14 Dec 2026. due 29 Dec 2026", "Purchasing", "Store temperature above 25 °C overnight", "Unplanned. Internal. Minor", "Satocal 2612A: not decided", "Equipment and systems", "Corrected", "Open",
    ]);
    expect(runReport(w.db, w.rep, "deviation-log", "", TODAY)).toBeNull();
    const figures = Object.fromEntries(runReport(w.db, w.controller, "deviation-figures", "", TODAY)!.rows.map((r) => [r.cells[0], r.cells[1]]));
    expect(figures).toMatchObject({ Reported: "2", Minor: "1", Major: "1", "Batches touched": "2", "Open now": "2", "Classified in time": "2 of 2", "Department: Purchasing": "2" });
    // The lead finishes the investigation, the owner sees it waiting, and the store holds the batch.
    const items = (u: User) => todoFor(w.db, u, TODAY).filter((t) => t.module === "Deviations").map((t) => `${t.group} ${t.title.split(" ")[0]} ${t.detail}`);
    // While nobody of the store is named, the lead holds the batch.
    expect(items(w.rep2)).toEqual(expect.arrayContaining(["incoming DEV-2026-002 Hold batch 2612A of Satocal, or say where it is", "incoming DEV-2026-002 Finish the investigation"]));
    expect(items(w.controller)).toEqual(expect.arrayContaining(["outgoing DEV-2026-002 With Rania Fathy: finish the investigation"]));
    expect(items(w.controller).some((x) => x.startsWith("incoming DEV-2026-001"))).toBe(false);
    expect(items(w.approver)).toEqual(expect.arrayContaining(["incoming DEV-2026-001 Decide on batch 2612A of Satocal"]));
    // Once a month the log is to be read, by those who manage the issues.
    expect(todoFor(w.db, w.controller, "2027-01-14").some((t) => t.key === "dv-review:2027-01-14")).toBe(true);
    expect(todoFor(w.db, w.rep, "2027-01-14").some((t) => t.key.startsWith("dv-review"))).toBe(false);
    expect(dv(w, a).capas).toEqual([]);
  });
});

describe("DV the store itself refuses what the screens refuse, one rule at a time", () => {
  /** Runs a change and undoes it: null when the store took it, else the store's reason for refusing it. */
  const tried = (w: World, run: () => void): string | null => {
    w.db.exec("SAVEPOINT tried");
    try { run(); return null; } catch (e) { return (e as Error).message; } finally { w.db.exec("ROLLBACK TO tried"); w.db.exec("RELEASE tried"); }
  };
  const addClass = (w: World, id: number, by: User, over: { no?: number; class?: string; falsified?: number; hours?: number } = {}) => w.db.prepare(
    "INSERT INTO dv_classes (record_id, no, class, reason, impact, others, falsified, at, by_id, recorded_at) VALUES (?, ?, ?, 'A reason', 'An impact', 'None', ?, ?, ?, ?)",
  ).run(id, over.no ?? 1, over.class ?? "minor", over.falsified ?? 0, h(over.hours ?? 2), by.id, h(over.hours ?? 2));
  const addEvent = (w: World, id: number, kind: string, by: User, hours = 5) => w.db.prepare(
    "INSERT INTO dv_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, ?, ?, ?, ?, (SELECT MAX(id) FROM qa_journal))",
  ).run(id, kind, h(hours), by.id, h(hours));
  const addDecision = (w: World, id: number, batchId: number, by: User, no = 1, hours = 6) => w.db.prepare(
    "INSERT INTO dv_decisions (record_id, batch_id, no, decision, reason, at, by_id, recorded_at) VALUES (?, ?, ?, 'release', 'Covered by stability', ?, ?, ?)",
  ).run(id, batchId, no, h(hours), by.id, h(hours));
  const addExtension = (w: World, id: number, by: User, from: string, onDay: string, at: string) => w.db.prepare(
    "INSERT INTO dv_extensions (record_id, no, from_due, to_due, reason, on_day, at, by_id) VALUES (?, 1, ?, '2027-06-30', 'The study is long.', ?, ?, ?)",
  ).run(id, from, onDay, at, by.id);
  const strike = (w: World, id: number, kind: string) => w.db.prepare(
    "UPDATE dv_events SET struck_at = ?, struck_by = ?, struck_reason = 'Written by mistake.' WHERE record_id = ? AND kind = ? AND struck_at IS NULL",
  ).run(h(20), w.approver.id, id, kind);
  const end = (w: World, id: number, state: string, by: User) => w.db.prepare(
    "UPDATE qa_records SET state = ?, closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'As the record shows.' WHERE id = ?",
  ).run(state, h(21), TODAY, by.id, id);
  const makeApprover = (w: World, u: User) => w.db.prepare("INSERT INTO user_roles (user_id, role, granted_at) VALUES (?, 'quality_approver', ?)").run(u.id, h(0));
  const setLead = (w: World, id: number, u: User) => w.db.prepare("UPDATE dv_deviations SET lead_id = ? WHERE record_id = ?").run(u.id, id);

  it("DV-03 a class comes from an approver who does not own it, with the lead named; falsified is critical; a repeat is never minor", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(tried(w, () => addClass(w, id, w.approver))).toMatch(/investigation lead named/);
    setLead(w, id, w.rep2);
    expect(tried(w, () => addClass(w, id, w.approver))).toBeNull();
    expect(tried(w, () => addClass(w, id, w.controller))).toMatch(/classified by a Quality Approver/);
    makeApprover(w, w.controller);
    expect(tried(w, () => addClass(w, id, w.controller))).toMatch(/does not own it/);
    expect(tried(w, () => addClass(w, id, w.approver, { class: "major", falsified: 1 }))).toMatch(/CHECK/);
    expect(tried(w, () => addClass(w, id, w.approver, { class: "critical", falsified: 1 }))).toBeNull();
    // A repeat found by the investigation: the class it is finished on is never lowered to minor.
    classed(w, id, { class: "major", leadId: null });
    investigate(w, id, 3, { repeat: "DEV-2026-007" });
    finish(w, id);
    expect(tried(w, () => addClass(w, id, w.approver, { no: 2, class: "major", hours: 5 }))).toBeNull();
    expect(tried(w, () => addClass(w, id, w.approver, { no: 2, class: "minor", hours: 5 }))).toMatch(/never as minor/);
    // The lead stays once the investigation is finished.
    expect(tried(w, () => setLead(w, id, w.dm))).toMatch(/named until the investigation is finished/);
    const other = report(w);
    classed(w, other);
    expect(tried(w, () => setLead(w, other, w.dm))).toBeNull();
  });

  it("DV-04 a planned deviation is Sato's own, never on a registered detail, and is refused only before it is approved", async () => {
    const w = await makeWorld();
    const id = planned(w);
    expect(tried(w, () => w.db.prepare("UPDATE dv_deviations SET registered = 1 WHERE record_id = ?").run(id))).toMatch(/CHECK/);
    expect(tried(w, () => end(w, id, "rejected", w.approver))).toBeNull();
    classed(w, id, { leadId: null });
    expect(tried(w, () => end(w, id, "rejected", w.approver))).toMatch(/Only a planned deviation is refused/);
  });

  it("DV-05 a report finishes only on the answers its class asks for, and a manufacturer's own report", async () => {
    const w = await makeWorld();
    const id = report(w, { origin: "external", maker: "EGPI", extRef: "EGPI-DEV-88" });
    classed(w, id, { class: "major" });
    saveInvestigation(w.db, w.rep2, id, { cause: answers.cause, category: "equipment", correction: answers.correction }, h(3));
    step(w, id, "maker_report", 3);
    expect(tried(w, () => addEvent(w, id, "report", w.rep2))).toMatch(/every answer its class asks for/);
    investigate(w, id);
    expect(tried(w, () => addEvent(w, id, "report", w.rep2))).toBeNull();
    strike(w, id, "maker_report");
    expect(tried(w, () => addEvent(w, id, "report", w.rep2))).toMatch(/every answer its class asks for/);
  });

  it("DV-06 a step belongs to its class, and is never rewritten", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id);
    for (const kind of ["interim", "recall", "ceo_told"]) expect(tried(w, () => addEvent(w, id, kind, w.approver, 3)), kind).toMatch(/does not belong/);
    classed(w, id, { class: "critical", reason: "Stock left the store outside its condition." }, 3);
    for (const kind of ["interim", "recall", "ceo_told"]) expect(tried(w, () => addEvent(w, id, kind, w.approver, 3)), kind).toBeNull();
    step(w, id, "ceo_told", 4);
    expect(tried(w, () => w.db.prepare("UPDATE dv_events SET struck_at = ?, struck_by = ?, struck_reason = 'Written by mistake.', detail = 'Told later.' WHERE record_id = ? AND kind = 'ceo_told'").run(h(5), w.approver.id, id))).toMatch(/never changed/);
    expect(tried(w, () => strike(w, id, "ceo_told"))).toBeNull();
  });

  it("DV-07 a batch is decided by an approver who does not own it, after the investigation; the report it stands on stays", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id);
    holdAll(w, id);
    const [b] = dv(w, id, 2).batches;
    expect(tried(w, () => addDecision(w, id, b.id, w.approver))).toMatch(/investigation is finished/);
    investigate(w, id);
    finish(w, id);
    expect(tried(w, () => addDecision(w, id, b.id, w.approver))).toBeNull();
    makeApprover(w, w.controller);
    expect(tried(w, () => addDecision(w, id, b.id, w.controller))).toMatch(/does not own the deviation/);
    // Only a Quality Approver decides: a no-CAPA word on a major one never stands.
    step(w, id, "corrected", 5, w.rep2);
    expect(tried(w, () => addEvent(w, id, "no_capa", w.approver))).toBeNull();
    classed(w, id, { class: "major", reason: "A second store showed the same." }, 5);
    expect(tried(w, () => addEvent(w, id, "no_capa", w.approver, 6))).toMatch(/does not belong/);
    // Raised from minor, the investigation is opened again, and a batch is decided again only once it is finished again (DV-05).
    expect(tried(w, () => addDecision(w, id, b.id, w.approver))).toMatch(/investigation is finished/);
    finish(w, id, 6);
    addDecision(w, id, b.id, w.approver);
    expect(tried(w, () => strike(w, id, "report"))).toMatch(/decided on it/);
    expect(tried(w, () => strike(w, id, "corrected"))).toBeNull();
  });

  it("DV-07 batch release itself refuses a batch an open deviation touches", async () => {
    const w = await makeWorld();
    const release = openRelease(w.db, w.rep, {
      product: "Satocal", strength: "500 mg", form: "Film-coated tablets", pack: "3 x 10", maker: "EGPI", batch: "2612A", quantity: "1200", unit: "packs", madeOn: "11/2026", expiry: "11/2028",
      arrivedAt: typed(0), deliveryRef: "DN 4471", ownerId: w.controller.id, number: "", ownRef: "",
    }, h(0));
    checkReceipt(w.db, w.rep, release, { answers: Object.fromEntries(RECEIPT_KEYS.map((k) => [k, { answer: "yes", note: "" }])), at: typed(1) }, h(1));
    for (const kind of ["registration", "file_complete"]) releaseStep(w.db, w.controller, release, { kind, at: typed(2), ref: "", detail: "As the file shows.", document: kind === "file_complete" ? { title: "File", sha256: storePdf(w, "file") } : null }, h(2));
    saveChecklist(w.db, w.controller, release, Object.fromEntries(CHECK_KEYS.map((k) => [k, { answer: "yes", evidence: "CoA 2612A, page 2", note: "" }])), h(3));
    finishChecklist(w.db, w.controller, release, h(3));
    const signed = () => w.db.prepare("INSERT INTO br_decisions (record_id, no, check_no, decision, reason, at, by_id, recorded_at) VALUES (?, 1, 1, 'released', 'Every check is in order.', ?, ?, ?)").run(release, h(4), w.approver.id, h(4));
    expect(tried(w, signed)).toBeNull();
    const id = report(w, { batches: [{ product: "SATOCAL", batch: "2612a", quantity: "", expiry: "" }] }, w.rep, 3);
    expect(tried(w, signed)).toMatch(/open deviation touches this batch/);
    classed(w, id, {}, 4);
    holdAll(w, id, 4);
    investigate(w, id, 4);
    finish(w, id, 4);
    decide(w, id, "hold", 5);
    expect(tried(w, signed)).toMatch(/open deviation touches this batch/);
  });

  it("DV-08 a due date is extended by an approver who does not own it, before it passes, from the due date the screens show", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id, { class: "major" });
    const due = dv(w, id, 2).dueOn!;
    expect(due).toBe("2027-01-13");
    expect(tried(w, () => addExtension(w, id, w.approver, due, TODAY, h(3)))).toBeNull();
    expect(tried(w, () => addExtension(w, id, w.rep2, due, TODAY, h(3)))).toMatch(/extended by a Quality Approver/);
    makeApprover(w, w.controller);
    expect(tried(w, () => addExtension(w, id, w.controller, due, TODAY, h(3)))).toMatch(/does not own the deviation/);
    const late = addHours(endOfCairoDay(due), 1);
    expect(tried(w, () => addExtension(w, id, w.approver, due, cairoDay(late), late))).toMatch(/CHECK/);
    expect(() => extendDue(w.db, w.approver, id, { toDue: "2027-07-14", reason: "The stability study is long." }, h(3))).toThrow(/six months at most/);
    extendDue(w.db, w.approver, id, { toDue: "2027-07-13", reason: "The stability study is long." }, h(3));
  });

  it("DV-09 the store closes a deviation only when every condition stands, and a closed one takes nothing more", async () => {
    const w = await makeWorld();
    const id = report(w, { registered: "yes" });
    classed(w, id, { class: "critical", safety: true, authority: true, reason: "Stock left the store outside its condition." });
    holdAll(w, id);
    investigate(w, id);
    step(w, id, "ceo_told", 3);
    step(w, id, "interim", 3);
    finish(w, id);
    for (const [kind, hours, by] of [["corrected", 5, w.rep2], ["recall", 6, w.approver], ["qppv_told", 5, w.controller], ["authority", 6, w.controller], ["ra_consulted", 6, w.controller]] as const) step(w, id, kind, hours, by);
    const capa = openCapa(w.db, w.controller, {
      title: "Power cuts reset the store's air conditioner", details: "Found by another deviation.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.controller.id, issueId: null,
      source: "deviation", sourceRef: "DEV-2026-099", foundOn: TODAY, priority: "major", priorityReason: "A critical deviation.", number: "", psmfNote: false, different: true,
    }, TODAY);
    coverByCapa(w.db, w.approver, id, getRecord(w.db, capa)!.number, "The same cause, already being dealt with.", h(7));
    decide(w, id, "release", 7);
    step(w, id, "checked", 8);
    expect(dv(w, id, 8).state).toBe("close");
    const close = (by: User = w.approver) => end(w, id, "closed", by);
    expect(tried(w, close)).toBeNull();
    for (const kind of ["checked", "corrected", "ceo_told", "interim", "recall", "qppv_told", "authority", "ra_consulted", "covered"]) {
      expect(tried(w, () => { strike(w, id, kind); close(); }), kind).toMatch(/second person of Quality checked it/);
    }
    expect(tried(w, () => { w.db.prepare("INSERT INTO dv_batches (record_id, product, batch, added_at, added_by) VALUES (?, 'Satocal', '2612B', ?, ?)").run(id, h(8), w.controller.id); close(); })).toMatch(/second person of Quality checked it/);
    expect(tried(w, () => { makeApprover(w, w.controller); close(w.controller); })).toMatch(/second person of Quality checked it/);
    close();
    expect(() => addEvent(w, id, "corrected", w.rep2, 22)).toThrow(/closed record is never changed/);
    // A planned deviation closes once it is carried out.
    const p = planned(w);
    classed(w, p, { leadId: null }, 2);
    step(w, p, "carried_out", 60);
    step(w, p, "checked", 62);
    expect(tried(w, () => end(w, p, "closed", w.approver))).toBeNull();
    expect(tried(w, () => { strike(w, p, "carried_out"); end(w, p, "closed", w.approver); })).toMatch(/second person of Quality checked it/);
  });

  it("DV-07 a batch whose records may have been falsified is never released on the deviation", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id, { class: "critical", falsified: true, reason: "The logger file was edited." });
    holdAll(w, id);
    investigate(w, id);
    finish(w, id);
    const [b] = dv(w, id, 5).batches;
    expect(() => decideBatch(w.db, w.approver, id, b.id, { decision: "release", reason: "The data look fine.", at: typed(6) }, h(6))).toThrow(/never released on this deviation/);
    decideBatch(w.db, w.approver, id, b.id, { decision: "destroy", reason: "Its quality cannot be shown.", at: typed(6) }, h(6));
  });

  it("DV-10 a report raised in error is withdrawn only by an approver who does not own it", async () => {
    const w = await makeWorld();
    const id = report(w);
    expect(tried(w, () => end(w, id, "withdrawn", w.approver))).toBeNull();
    makeApprover(w, w.controller);
    expect(tried(w, () => end(w, id, "withdrawn", w.controller))).toMatch(/raised in error/);
  });
});

describe("DV the limits the screens measure", () => {
  it("DV-01 a deviation in pharmacovigilance reaches Quality within a working day, any other the same day", async () => {
    const w = await makeWorld();
    const pv = report(w, { origin: "pv", extRef: "PV-2026-0412" });
    expect(dv(w, pv).duties.find((d) => d.key === "reported")).toMatchObject({ due: endOfCairoDay("2026-12-15") });
    const own = report(w);
    expect(dv(w, own).duties.find((d) => d.key === "reported")).toMatchObject({ due: endOfCairoDay(TODAY) });
  });

  it("DV-01 one found on a Friday or a Saturday is reported the same working day: by the end of Sunday", async () => {
    const w = await makeWorld();
    const due = (id: number) => dv(w, id, 24 * 5).duties.find((d) => d.key === "reported");
    // Thursday 17, Friday 18 and Saturday 19 December 2026, at 10:00 Cairo time.
    const [thursday, friday, saturday] = [72, 96, 120].map((hours) => report(w, { foundAt: typed(hours) }, w.rep, 24 * 5));
    expect(due(thursday)).toMatchObject({ due: endOfCairoDay("2026-12-17"), late: true });
    expect(due(friday)).toMatchObject({ due: endOfCairoDay("2026-12-20"), late: false });
    expect(due(saturday)).toMatchObject({ due: endOfCairoDay("2026-12-20"), late: false });
  });

  it("DV-05 the deviations an investigation reads for a repeat are those of the twelve months before, in the same department and cause", async () => {
    const w = await makeWorld();
    const earlier = report(w, { foundAt: cairoMinute("2025-12-20T08:00:00.000Z"), title: "The store ran warm" });
    const older = report(w, { foundAt: cairoMinute("2025-11-20T08:00:00.000Z"), title: "The store ran warm before" });
    const now = report(w);
    for (const id of [earlier, older, now]) { classed(w, id); investigate(w, id); }
    expect(repeatsOf(w.db, dv(w, now, 3))).toEqual([getRecord(w.db, earlier)!.number]);
  });

  it("DV-09 only an open CAPA covers a deviation", async () => {
    const w = await makeWorld();
    const id = corrected(w);
    const capa = openCapa(w.db, w.controller, {
      title: "Power cuts reset the store's air conditioner", details: "Found by another deviation.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.controller.id, issueId: null,
      source: "deviation", sourceRef: "DEV-2026-099", foundOn: TODAY, priority: "minor", priorityReason: "A minor deviation.", number: "", psmfNote: false, different: true,
    }, TODAY);
    cancelCapa(w.db, w.approver, capa, "Raised twice by mistake.", TODAY);
    expect(() => coverByCapa(w.db, w.approver, id, getRecord(w.db, capa)!.number, "The same cause.", h(6))).toThrow(/Only an open CAPA covers/);
  });
});

describe("DV-11 the step from schema 15 to 16", () => {
  it("DV-11 a store of schema 15 takes deviations, loses nothing, and ends as a new one begins", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema15-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema16(SCHEMA));
    old.exec("PRAGMA user_version = 15");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES ('T-01', 'Mona Adel', 'Quality', 'active', ?)").run(TODAY);
    const record = old.prepare("INSERT INTO qa_records (id, kind, number, title, details, department, state, owner_id, opened_by, opened_at, opened_on) VALUES (?, ?, ?, 'A title', 'Some details', 'QA', ?, 1, 1, ?, ?)");
    record.run(4, "capa", "CAPA-2026-004", "plan", T0, TODAY);
    record.run(8, "nonconformance", "NCR-2026-001", "assess", T0, TODAY);
    old.prepare("INSERT INTO qa_journal (record_id, no, comment, detail, by_id, by_name, at, state) VALUES (8, 1, 'Non-conformance reported', '', 1, 'Mona Adel', ?, 'Being assessed')").run(T0);
    expect(() => record.run(9, "deviation", "DEV-2026-001", "classify", T0, TODAY)).toThrow(/CHECK/);
    const rows = (d: typeof old) => ["qa_records", "qa_journal"].map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
    const was = rows(old);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number).at(-1)).toBe(SCHEMA_VERSION);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(rows(db)).toEqual(was);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'dv_*' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(["dv_batches", "dv_classes", "dv_decisions", "dv_deviations", "dv_events", "dv_extensions", "dv_repeats"]);
    expect(() => db.prepare("UPDATE qa_records SET number = 'NCR-2026-009' WHERE id = 8").run()).toThrow(/never change/);
    db.close();
  });

  it("AC-08 a store of schema 16 keeps who owned and led its records from the start, and ends as a new one begins", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema16-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema17(SCHEMA));
    old.exec("PRAGMA user_version = 16");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    for (const [hr, name] of [["T-01", "Mona Adel"], ["T-02", "Rania Fathy"]]) old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES (?, ?, 'Quality', 'active', ?)").run(hr, name, TODAY);
    old.prepare("INSERT INTO qa_records (id, kind, number, title, details, department, state, owner_id, opened_by, opened_at, opened_on) VALUES (9, 'deviation', 'DEV-2026-001', 'A title', 'Some details', 'QA', 'investigate', 1, 1, ?, ?)").run(T0, TODAY);
    old.prepare("INSERT INTO dv_deviations (record_id, planned, origin, type, found_at, happened_on, finder, against, immediate, registered, lead_id) VALUES (9, 0, 'internal', 'procedure', ?, ?, 'Ahmed Samir', 'QAS015', 'Stock checked.', 0, 2)").run(T0, TODAY);
    const rows = (d: typeof old) => ["qa_records", "dv_deviations"].map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
    const was = rows(old);
    old.close();
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(rows(db)).toEqual(was);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    expect(db.prepare("SELECT record_id, user_id, part FROM qa_hands ORDER BY user_id").all()).toEqual([{ record_id: 9, user_id: 1, part: "owner" }, { record_id: 9, user_id: 2, part: "lead" }]);
    // From now on, each new owner is kept too, and none is ever forgotten.
    db.prepare("UPDATE qa_records SET owner_id = 2 WHERE id = 9").run();
    expect(db.prepare("SELECT part FROM qa_hands WHERE user_id = 2 ORDER BY part").all()).toEqual([{ part: "lead" }, { part: "owner" }]);
    expect(() => db.prepare("DELETE FROM qa_hands").run()).toThrow(/never forgotten/);
    db.close();
  });
});

/** Part A as it was before 20: the day it happened compared with the UTC date it was found. */
const CAIRO_CHECK = "CHECK (happened_on <= date(found_at, '+3 hours') OR planned = 1)";
const UTC_CHECK = "CHECK (happened_on <= substr(found_at, 1, 10) OR planned = 1)";
function beforeSchema20(sql: string): string {
  const out = beforeSchema21(sql).replace(CAIRO_CHECK, UTC_CHECK);
  if (out.includes(CAIRO_CHECK) || !out.includes(UTC_CHECK)) throw new Error("beforeSchema20 left part of schema 20 behind.");
  return out;
}

describe("DV-01 the step from schema 19 to 20", () => {
  it("DV-01 a store of schema 19 takes a deviation found after midnight in Cairo, keeps every row and rule, and ends as a new one begins", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema19-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema20(SCHEMA));
    old.exec("PRAGMA user_version = 19");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    for (const [hr, name] of [["T-01", "Mona Adel"], ["T-02", "Rania Fathy"], ["T-03", "Omar Saleh"]]) old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES (?, ?, 'Quality', 'active', ?)").run(hr, name, TODAY);
    const record = old.prepare("INSERT INTO qa_records (id, kind, number, title, details, department, state, owner_id, opened_by, opened_at, opened_on) VALUES (?, 'deviation', ?, 'A title', 'Some details', 'QA', 'investigate', 1, 1, ?, ?)");
    const partA = old.prepare("INSERT INTO dv_deviations (record_id, planned, origin, type, found_at, happened_on, finder, against, immediate, registered, lead_id) VALUES (?, 0, 'internal', 'procedure', ?, ?, 'Ahmed Samir', 'QAS015', 'Stock checked.', 0, 2)");
    record.run(9, "DEV-2026-001", T0, TODAY);
    partA.run(9, T0, TODAY);
    // Found at 00:30 on 15 December in Cairo: schema 19 refused it.
    const afterMidnight = "2026-12-14T22:30:00.000Z";
    record.run(10, "DEV-2026-002", afterMidnight, "2026-12-15");
    expect(() => partA.run(10, afterMidnight, "2026-12-15")).toThrow(/CHECK/);
    const rows = (d: typeof old) => ["qa_records", "dv_deviations", "qa_hands"].map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
    const was = rows(old);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number).at(-1)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(20);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(rows(db)).toEqual(was);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    db.prepare("INSERT INTO dv_deviations (record_id, planned, origin, type, found_at, happened_on, finder, against, immediate, registered, lead_id) VALUES (10, 0, 'internal', 'procedure', ?, '2026-12-15', 'Ahmed Samir', 'QAS015', 'Stock checked.', 0, 2)").run(afterMidnight);
    expect(() => db.prepare("UPDATE dv_deviations SET happened_on = '2026-12-16' WHERE record_id = 10").run()).toThrow(/CHECK/);
    // The rules that name Part A came back: it is never deleted, and a new lead is kept among those who had a hand in it.
    expect(() => db.prepare("DELETE FROM dv_deviations WHERE record_id = 9").run()).toThrow(/never deleted/);
    db.prepare("UPDATE dv_deviations SET lead_id = 3 WHERE record_id = 9").run();
    expect(db.prepare("SELECT user_id, part FROM qa_hands WHERE record_id = 9 ORDER BY user_id").all()).toEqual([{ user_id: 1, part: "owner" }, { user_id: 2, part: "lead" }, { user_id: 3, part: "lead" }]);
    db.close();
  });
});

describe("DV-05 DV-07 DV-09 AC-08 what the audit of 18 December 2026 found", () => {
  /** Satocal 2612A, received, checked and released by the QA Manager at hour 4: it waits for the store. */
  function releasedBatch(w: World) {
    const release = openRelease(w.db, w.rep, {
      product: "Satocal", strength: "500 mg", form: "Film-coated tablets", pack: "3 x 10", maker: "EGPI", batch: "2612A", quantity: "1200", unit: "packs", madeOn: "11/2026", expiry: "11/2028",
      arrivedAt: typed(0), deliveryRef: "DN 4471", ownerId: w.controller.id, number: "", ownRef: "",
    }, h(0));
    checkReceipt(w.db, w.rep, release, { answers: Object.fromEntries(RECEIPT_KEYS.map((k) => [k, { answer: "yes", note: "" }])), at: typed(1) }, h(1));
    for (const kind of ["registration", "file_complete"]) releaseStep(w.db, w.controller, release, { kind, at: typed(2), ref: "", detail: "As the file shows.", document: kind === "file_complete" ? { title: "File", sha256: storePdf(w, "file") } : null }, h(2));
    saveChecklist(w.db, w.controller, release, Object.fromEntries(CHECK_KEYS.map((k) => [k, { answer: "yes", evidence: "CoA 2612A, page 2", note: "" }])), h(3));
    finishChecklist(w.db, w.controller, release, h(3));
    decideRelease(w.db, w.approver, release, { decision: "released", reason: "Every check is in order.", waitingFor: "", at: typed(4) }, h(4));
    return release;
  }
  const stock = (w: World, release: number, hours: number) => intoStock(w.db, w.rep, release, { quantity: "1200", ref: "Stock card 88", at: typed(hours) }, h(hours));
  const stockInStore = (w: World, release: number, hours: number) => w.db.prepare("UPDATE br_releases SET stocked_at = ?, stocked_by = ?, stocked_qty = 1200, stock_ref = 'Stock card 88' WHERE record_id = ?").run(h(hours), w.rep.id, release);
  const tried = (w: World, run: () => void): string | null => {
    w.db.exec("SAVEPOINT tried");
    try {
      run();
      return null;
    } catch (e) {
      return (e as Error).message;
    } finally {
      w.db.exec("ROLLBACK TO tried; RELEASE tried");
    }
  };

  it("DV-07 a deviation found after a batch was released keeps it out of saleable stock until the deviation releases it (A1)", async () => {
    const w = await makeWorld();
    const release = releasedBatch(w);
    const id = report(w, { batches: [{ product: "SATOCAL", batch: "2612a", quantity: "", expiry: "" }] }, w.rep, 5);
    expect(() => stock(w, release, 6)).toThrow(/DEV-2026-001 touches this batch/);
    expect(tried(w, () => stockInStore(w, release, 6))).toMatch(/open deviation touches this batch/);
    classed(w, id, {}, 6);
    holdAll(w, id, 6);
    investigate(w, id, 6);
    finish(w, id, 6);
    decide(w, id, "release", 7);
    stock(w, release, 8);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("DV-07 DV-09 a batch kept on hold keeps its deviation open, and one it destroyed stays out for good (A5)", async () => {
    const w = await makeWorld();
    const id = corrected(w);
    step(w, id, "no_capa", 6, w.approver, { detail: "A one-off power cut; the timer is now locked." });
    decide(w, id, "hold", 6);
    expect(keys(w, id, 7)).toEqual([`decide:${dv(w, id).batches[0].id}`]);
    expect(() => step(w, id, "checked", 7)).toThrow(/once everything else is done/);
    expect(() => closeDeviation(w.db, w.approver, id, "All done.", h(8))).toThrow(/kept on hold/);
    // In the store, with the check written by hand: the hold alone keeps it open.
    const forced = () => {
      w.db.prepare("INSERT INTO dv_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'checked', ?, ?, ?, (SELECT MAX(id) FROM qa_journal))").run(id, h(8), w.controller.id, h(8));
      w.db.prepare("UPDATE qa_records SET state = 'closed', closed_by = ?, closed_at = ?, closed_on = ?, conclusion = 'The stock is destroyed.' WHERE id = ?").run(w.approver.id, h(8), TODAY, id);
    };
    expect(tried(w, forced)).toMatch(/none is still on hold/);
    decide(w, id, "destroy", 8);
    expect(tried(w, forced)).toBeNull();
    step(w, id, "checked", 8);
    closeDeviation(w.db, w.approver, id, "The stock is destroyed; the timer is locked.", h(9));
    expect(getRecord(w.db, id)!.state).toBe("closed");
    expect(blocksRelease(w.db, "Satocal", "2612A")).toEqual(["DEV-2026-001"]);
  });

  it("DV-04 the interim report of a critical deviation is written until it closes, even once the investigation is finished (A6)", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id, { class: "critical", safety: true, authority: true, reason: "Stock left the store outside its condition." });
    holdAll(w, id, 2);
    investigate(w, id, 3);
    finish(w, id, 4);
    expect(dv(w, id, 5).duties.find((d) => d.key === "interim")).toMatchObject({ done: null });
    step(w, id, "interim", 5, w.rep2);
    expect(dv(w, id, 5).duties.find((d) => d.key === "interim")?.done).toBeTruthy();
  });

  it("DV-05 DV-09 a class raised from minor opens the investigation again, and its 'no CAPA' stops counting (A7)", async () => {
    const w = await makeWorld();
    const id = corrected(w);
    step(w, id, "no_capa", 6, w.approver, { detail: "A one-off power cut; the timer is now locked." });
    expect(dv(w, id, 6).capaSettled).toBe(true);
    classed(w, id, { class: "major", reason: "A second store showed the same." }, 7);
    const line = dv(w, id, 7);
    expect(line.capaSettled).toBe(false);
    expect(line.step("report")).toBeUndefined();
    expect(keys(w, id, 7)).toContain("report");
    expect(journalOfRecord(w.db, id).map((j) => j.comment)).toContain("Investigation opened again");
    finish(w, id, 8);
    expect(keys(w, id, 8)).toContain("capa");
    expect(() => closeDeviation(w.db, w.approver, id, "All done.", h(8))).toThrow(/Still missing/);
  });

  it("AC-08 whoever led the investigation, or owned the deviation before, never decides its batches or closes it (C1)", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id);
    holdAll(w, id);
    investigate(w, id);
    finish(w, id);
    const [b] = dv(w, id, 4).batches;
    // The lead becomes a Quality Approver: still never the one who decides.
    w.db.prepare("INSERT INTO user_roles (user_id, role, granted_at) VALUES (?, 'quality_approver', ?)").run(w.rep2.id, h(0));
    const lead = getUser(w.db, w.rep2.id)!;
    expect(() => decideBatch(w.db, lead, id, b.id, { decision: "release", reason: "Covered by stability.", at: typed(5) }, h(5))).toThrow(/You led the investigation of DEV-2026-001/);
    expect(tried(w, () => w.db.prepare("INSERT INTO dv_decisions (record_id, batch_id, no, decision, reason, at, by_id, recorded_at) VALUES (?, ?, 1, 'release', 'Covered by stability', ?, ?, ?)").run(id, b.id, h(5), w.rep2.id, h(5)))).toMatch(/never owned or led it/);
    // Passed to the QA Manager and back: the QA Manager owned it, so another approver decides.
    changeOwner(w.db, w.controller, "deviation", id, w.approver.id, "The QA Manager takes it over.");
    changeOwner(w.db, w.approver, "deviation", id, w.controller.id, "Back to Document Control.");
    expect(() => decideBatch(w.db, w.approver, id, b.id, { decision: "release", reason: "Covered by stability.", at: typed(5) }, h(5))).toThrow(/You owned DEV-2026-001 before/);
    expect(tried(w, () => w.db.prepare("INSERT INTO dv_decisions (record_id, batch_id, no, decision, reason, at, by_id, recorded_at) VALUES (?, ?, 1, 'release', 'Covered by stability', ?, ?, ?)").run(id, b.id, h(5), w.approver.id, h(5)))).toMatch(/never owned or led it/);
    expect(() => w.db.prepare("DELETE FROM qa_hands WHERE record_id = ?").run(id)).toThrow(/never forgotten/);
  });
});
