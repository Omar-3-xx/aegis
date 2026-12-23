import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { cancelCapa, openCapa } from "../src/lib/capa.ts";
import {
  closeComplaint, classify, coverByCapa, decideComplaint, editComplaint, finishReport, logComplaint, openComplaint, recordStep, reviewLog, saveFindings, strikeStep, withdrawComplaint, withdrawStops, type ClassifyInput, type ComplaintInput, type DecideInput, type StepInput,
} from "../src/lib/complaint-work.ts";
import { closeMissing, complaintLine, dutyWith, FINDING_KEYS, isMine, keptUntil, lastReview, listComplaints, productsKnown, reviewOf, stepOpen, STEPS, type ComplaintLine, type StepKind } from "../src/lib/complaint.ts";
import { addHoliday } from "../src/lib/holidays.ts";
import { changeOwner, evidenceOf, getRecord, journalOfRecord, listRecords, seenRecord, weightOf, writeNote } from "../src/lib/quality-record.ts";
import { joinTeam, leaveTeam } from "../src/lib/quality-steps.ts";
import { cancelRecall, openRecall } from "../src/lib/recall-work.ts";
import { exportReport, runReport } from "../src/lib/reports.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addDays, addHours, cairoDay, cairoMinute, endOfCairoDay, useHolidays } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { grantRole, type User } from "../src/lib/users.ts";
import { beforeSchema12, makeWorld, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));

const complaintInput = (w: World, over: Partial<ComplaintInput> = {}): ComplaintInput => ({
  title: "Tablets broken in the blister", details: "Six of the thirty tablets were in pieces.", ownRef: "", ownerId: w.dm.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000",
  product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "On opening the pack, in Giza", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: typed(0), receiverId: 0, passedAt: "", number: "", ...over,
});
const start = (w: World, over: Partial<ComplaintInput> = {}, now = T0, by: User = w.controller) => openComplaint(w.db, by, complaintInput(w, over), now);
const line = (w: World, id: number, hours = 0): ComplaintLine => complaintLine(w.db, getRecord(w.db, id)!, h(hours));
const state = (w: World, id: number, hours = 0) => line(w, id, hours).state;
const duty = (w: World, id: number, key: string, hours = 0) => line(w, id, hours).duties.find((d) => d.key === key);
const keys = (w: World, id: number, hours = 0) => line(w, id, hours).duties.map((d) => d.key);

const classInput = (over: Partial<ClassifyInput> = {}): ClassifyInput => ({ defect: "broken", class: "moderate", reason: "Wrong dose is possible, not serious.", hold: "no", authority: "no", authorityWhy: "One pack, and its batch meets its tests.", at: typed(1), ...over });
const CRITICAL: Partial<ClassifyInput> = { defect: "contents", class: "critical", reason: "The wrong strength is in the pack.", hold: "yes", authority: "yes", authorityWhy: "" };
const sorted = (w: World, id: number, over: Partial<ClassifyInput> = {}, hours = 1) => classify(w.db, w.approver, id, classInput({ at: typed(hours), ...over }), h(hours));
const step = (w: World, id: number, kind: StepKind, hours: number, over: Partial<StepInput> = {}, by: User = w.controller) =>
  recordStep(w.db, by, id, { kind, at: typed(hours), ref: STEPS[kind].ref ? "Letter 118" : "", detail: STEPS[kind].asks ? "As the record says." : "", untilOn: "", document: null, answer: "case", ...over }, h(hours));
const answers = () => Object.fromEntries(FINDING_KEYS.map((k) => [k, `Looked at: ${k}.`]));
const report = (w: World, id: number, hours: number) => {
  saveFindings(w.db, w.controller, id, answers(), h(hours));
  finishReport(w.db, w.controller, id, { at: typed(hours), document: null }, h(hours));
};
const decision = (over: Partial<DecideInput> = {}): DecideInput => ({ justified: "yes", reason: "The blister machine broke them.", stock: "none", recall: "not_needed", ceo: "", at: typed(50), ...over });
const decided = (w: World, id: number, over: Partial<DecideInput> = {}, hours = 50) => decideComplaint(w.db, w.approver, id, decision({ at: typed(hours), ...over }), h(hours));
const capa = (w: World, ref: string, over: Partial<Parameters<typeof openCapa>[2]> = {}) => openCapa(w.db, w.controller, {
  title: "Broken tablets", details: "Found by a complaint, and put right here.", touches: ref, department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "complaint", sourceRef: ref, foundOn: TODAY, priority: "major", priorityReason: "A complaint confirmed it.", number: "", psmfNote: false, different: true, ...over,
}, TODAY);
const recallOf = (w: World, ref: string) => openRecall(w.db, w.controller, {
  title: "Wrong strength", details: "Found by a complaint.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, type: "voluntary", source: "complaint", sourceRef: ref, foundOn: TODAY, product: "Satocal", strength: "", form: "", pack: "", maker: "", letterRef: "", letterAt: "", startedAt: "", number: "", class: "", level: "", tellHours: "", doneDays: "",
}, h(60));
const numberOf = (w: World, id: number) => getRecord(w.db, id)!.number;

/** A moderate complaint investigated, two days in. */
function investigated(w: World, over: Partial<ComplaintInput> = {}, cls: Partial<ClassifyInput> = {}) {
  const id = start(w, over);
  sorted(w, id, cls);
  report(w, id, 48);
  return id;
}
/** Everything done but the closing. */
function ready(w: World) {
  const id = investigated(w);
  decided(w, id);
  step(w, id, "ack", 2);
  step(w, id, "history", 3);
  step(w, id, "maker_told", 5);
  step(w, id, "replied", 55);
  step(w, id, "shared", 56);
  capa(w, numberOf(w, id));
  return id;
}

describe("CP-01 CP-02 passing a complaint on, and logging it", () => {
  it("CP-01 anybody passes one on and follows it, and Quality logs it and names its owner", async () => {
    const w = await makeWorld();
    const id = start(w, { number: "CMP-2026-050", receivedAt: typed(-2), passedAt: typed(-1), ownerId: w.dm.id }, T0, w.rep);
    // What only Quality sets is taken from nobody else.
    expect(getRecord(w.db, id)).toMatchObject({ kind: "complaint", number: "CMP-2026-001", state: "received", owner: "Ahmed Samir", opener: "Ahmed Samir", department: "QA" });
    expect(line(w, id).complaint).toMatchObject({ receiver: "Ahmed Samir", passed_at: T0, logged_at: null });
    expect(dutyWith(line(w, id), { part: "quality", key: "log" })).toEqual({ who: "Quality", ids: [] });
    expect(seenRecord(w.db, w.rep2, "complaint", id)).toBeNull();
    expect(() => classify(w.db, w.approver, id, classInput(), h(1))).toThrow(/not logged it yet/);
    expect(() => step(w, id, "ack", 1, {}, w.rep)).toThrow(/at this stage/);
    expect(() => editComplaint(w.db, w.rep, id, complaintInput(w), "A wrong word.", h(1))).toThrow(/not logged it yet/);
    expect(() => logComplaint(w.db, w.rep, id, complaintInput(w), h(1))).toThrow(/role does not allow/);
    logComplaint(w.db, w.controller, id, complaintInput(w, { batch: "2611B" }), h(2));
    expect(getRecord(w.db, id)).toMatchObject({ state: "classify", owner: "Laila Mansour" });
    expect(line(w, id, 2).complaint).toMatchObject({ batch: "2611B", logged_at: h(2), logger: "Mona Adel" });
    expect(() => logComplaint(w.db, w.controller, id, complaintInput(w), h(3))).toThrow(/already logged/);
    // The one who heard it still sees it, and may carry the answer back.
    expect(seenRecord(w.db, w.rep, "complaint", id)).not.toBeNull();
    expect(journalOfRecord(w.db, id).map((e) => e.comment)).toEqual(["Complaint logged", "Complaint passed to Quality"]);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("CP-01 Quality logs its own at once, keeps the number of the paper log, never gives one twice, and a paper number never pushes up the next", async () => {
    const w = await makeWorld();
    const id = start(w, { receiverId: w.rep.id, receivedAt: typed(-30), passedAt: typed(-5) });
    expect(getRecord(w.db, id)).toMatchObject({ number: "CMP-2026-001", state: "classify", owner: "Laila Mansour" });
    expect(line(w, id).complaint).toMatchObject({ receiver: "Ahmed Samir", received_at: h(-30), passed_at: h(-5), logged_at: T0 });
    // Heard on the 13th, with Quality on the 14th: it was not passed on the same day.
    expect(duty(w, id, "passed")).toMatchObject({ done: h(-5), late: true });
    expect(numberOf(w, start(w, { number: "cmp-2026-007" }))).toBe("CMP-2026-007");
    expect(numberOf(w, start(w))).toBe("CMP-2026-002");
    expect(numberOf(w, start(w, {}, "2027-01-03T08:00:00.000Z"))).toBe("CMP-2027-001");
    expect(() => start(w, { number: "CMP-2026-007" })).toThrow(/never used twice/);
    expect(() => start(w, { number: "CMP-26-7" })).toThrow(/written like/);
    expect(() => start(w, { passedAt: typed(-1) })).toThrow(/cannot be before/);
    expect(() => start(w, { receivedAt: typed(1) })).toThrow(/has not come yet/);
    expect(() => start(w, { expiry: "2028-06" })).toThrow(/as on the pack/);
    expect(() => start(w, {}, T0, w.inspector)).toThrow(/reads only/);
  });

  it("CP-01 the facts are corrected with a reason until the decision, and never after it", async () => {
    const w = await makeWorld();
    const id = start(w);
    editComplaint(w.db, w.dm, id, complaintInput(w, { batch: "2611C" }), "Read again on the pack.", h(1));
    expect(line(w, id).complaint.batch).toBe("2611C");
    expect(() => editComplaint(w.db, w.dm, id, complaintInput(w, { batch: "2611C" }), "Read again on the pack.", h(1))).toThrow(/Nothing was changed/);
    joinTeam(w.db, w.controller, id, "maker", w.rep2.id, T0);
    expect(() => editComplaint(w.db, w.rep2, id, complaintInput(w), "A wrong word.", h(1))).toThrow(/Only its owner/);
    sorted(w, id);
    report(w, id, 48);
    decided(w, id);
    expect(() => editComplaint(w.db, w.dm, id, complaintInput(w), "A wrong word.", h(51))).toThrow(/decided on these facts/);
    expect(() => w.db.prepare("UPDATE cp_complaints SET batch = 'X' WHERE record_id = ?").run(id)).toThrow(/never rewritten/);
    expect(() => w.db.prepare("UPDATE cp_complaints SET received_at = ? WHERE record_id = ?").run(h(5), id)).toThrow(/never rewritten/);
    expect(() => w.db.prepare("UPDATE cp_complaints SET logged_at = ? WHERE record_id = ?").run(h(5), id)).toThrow(/never rewritten/);
    expect(() => w.db.prepare("DELETE FROM cp_complaints WHERE record_id = ?").run(id)).toThrow(/never deleted/);
  });

  it("CP-01 only the people it involves see it, and it is found by its product or its batch", async () => {
    const w = await makeWorld();
    const id = start(w, { receiverId: w.rep.id });
    const sees = (u: User) => seenRecord(w.db, u, "complaint", id) !== null;
    expect([w.controller, w.approver, w.inspector, w.admin, w.dm, w.rep].map(sees)).toEqual([true, true, true, true, true, true]);
    expect([w.rep2, w.author, w.reviewer].map(sees)).toEqual([false, false, false]);
    joinTeam(w.db, w.dm, id, "pv", w.reviewer.id, T0);
    expect(sees(w.reviewer)).toBe(true);
    leaveTeam(w.db, w.dm, id, line(w, id).team[0].id, "It is no safety case.", T0);
    expect(sees(w.reviewer)).toBe(false);
    expect(() => joinTeam(w.db, w.rep, id, "store", w.rep2.id, T0)).toThrow(/Only its owner, or Quality/);
    for (const q of ["satocal", "2611a", "CMP-2026", "broken"]) expect(listRecords(w.db, w.approver, "complaint", { q })).toHaveLength(1);
    expect(listRecords(w.db, w.approver, "complaint", { q: "Royamol" })).toHaveLength(0);
    expect(listRecords(w.db, w.rep2, "complaint", { view: "all" })).toHaveLength(0);
    expect(productsKnown(w.db)).toContain("Satocal");
    expect(productsKnown(w.db).filter((p) => p.toLowerCase() === "satocal")).toHaveLength(1);
  });
});

describe("CP-02 CP-04 the clocks", () => {
  it("CP-02 each time counts from the receipt, in working days", async () => {
    const w = await makeWorld();
    // Received on Thursday 10 December at 10:00: Friday and Saturday are no working days.
    const id = start(w, { receivedAt: typed(-96), passedAt: typed(-96) });
    expect(duty(w, id, "passed")).toMatchObject({ due: endOfCairoDay("2026-12-10"), late: false });
    expect(duty(w, id, "log")).toMatchObject({ due: endOfCairoDay("2026-12-13"), done: T0, late: true });
    expect(duty(w, id, "classify")).toMatchObject({ due: endOfCairoDay("2026-12-13"), part: "approver", done: null, late: true });
    expect(duty(w, id, "ack")).toMatchObject({ due: endOfCairoDay("2026-12-14"), late: false });
    expect(duty(w, id, "pv_told")).toBeUndefined();
    sorted(w, id);
    expect(duty(w, id, "report")).toMatchObject({ due: endOfCairoDay("2027-01-09"), part: "maker" });
    expect(duty(w, id, "maker_told")).toMatchObject({ due: endOfCairoDay("2026-12-15") });
    // One that may be critical is classified the same day.
    expect(duty(w, start(w, { urgent: true }), "classify")).toMatchObject({ due: endOfCairoDay(TODAY) });
  });

  it("CP-02 the decision has five working days from the investigation, and the answer five from the decision", async () => {
    const w = await makeWorld();
    const id = investigated(w); // the investigation finished on Wednesday 16 December
    // Thursday 17, then Sunday 20 to Wednesday 23: Friday and Saturday are no working days.
    expect(duty(w, id, "decide")).toMatchObject({ due: endOfCairoDay("2026-12-23"), part: "approver", done: null, late: false });
    expect(duty(w, id, "decide", 240)).toMatchObject({ done: null, late: true });
    expect(keys(w, id)).not.toContain("replied");

    decided(w, id, {}, 100); // Friday 18 December
    expect(duty(w, id, "decide", 240)).toMatchObject({ done: h(100), late: false });
    expect(duty(w, id, "replied", 100)).toMatchObject({ due: endOfCairoDay("2026-12-24"), done: null, late: false });
    expect(duty(w, id, "replied", 260)).toMatchObject({ done: null, late: true });
    // Answered after its day, it stays shown as late.
    step(w, id, "replied", 260);
    expect(duty(w, id, "replied", 300)).toMatchObject({ late: true });
    expect(duty(w, id, "replied", 300)!.done).not.toBeNull();
  });

  it("CP-04 a critical one tells the Authority in two working days, and the manufacturer and the Chief Executive Officer the same day", async () => {
    const w = await makeWorld();
    const id = start(w);
    sorted(w, id, CRITICAL);
    expect(duty(w, id, "authority")).toMatchObject({ due: endOfCairoDay("2026-12-16"), part: "regulatory" });
    for (const key of ["maker_told", "ceo_told", "held"]) expect(duty(w, id, key)).toMatchObject({ due: endOfCairoDay(TODAY), done: null });
    expect(duty(w, id, "findings")).toMatchObject({ due: endOfCairoDay("2026-12-21"), part: "maker" });
    // A moderate one has fifteen calendar days when it is reported, and nothing when it is not, with the reason.
    const other = start(w);
    sorted(w, other, { authority: "yes", authorityWhy: "" });
    expect(duty(w, other, "authority")).toMatchObject({ due: endOfCairoDay("2026-12-29") });
    const none = start(w);
    sorted(w, none);
    expect(keys(w, none)).not.toContain("authority");
    expect(keys(w, none)).not.toContain("ceo_told");
    expect(keys(w, none)).not.toContain("findings");
    // What was reported to the Authority is followed up with what the investigation found, and holds the closing until then.
    step(w, other, "authority", 3);
    expect(keys(w, other)).not.toContain("authority_final");
    report(w, other, 48);
    report(w, none, 48);
    expect(duty(w, other, "authority_final")).toMatchObject({ part: "regulatory", done: null });
    expect(closeMissing(line(w, other))).toContain("Send the follow-up report to the Authority");
    expect(keys(w, none)).not.toContain("authority_final");
    step(w, other, "authority_final", 49);
    expect(closeMissing(line(w, other))).not.toContain("Send the follow-up report to the Authority");
  });

  it("GEN-13 CP-04 an official holiday gives a complaint one more day, and never the two days of the Authority", async () => {
    const w = await makeWorld();
    try {
      addHoliday(w.db, w.admin, { from: "2026-12-16", to: "", name: "A day the Cabinet gave" }, "2026-12-10");
      const id = start(w);
      sorted(w, id, CRITICAL);
      expect(duty(w, id, "findings")).toMatchObject({ due: endOfCairoDay("2026-12-22") });
      expect(duty(w, id, "authority")).toMatchObject({ due: endOfCairoDay("2026-12-16") });
    } finally {
      useHolidays([]); // the calendar is one for the whole process
    }
  });

  it("CP-03 CP-04 one raised to critical later has its days from the day it was raised", async () => {
    const w = await makeWorld();
    const id = start(w);
    sorted(w, id);
    sorted(w, id, CRITICAL, 72);
    expect(duty(w, id, "authority")).toMatchObject({ due: endOfCairoDay("2026-12-21") });
    expect(duty(w, id, "ceo_told")).toMatchObject({ due: endOfCairoDay("2026-12-17") });
    expect(duty(w, id, "held")).toMatchObject({ due: endOfCairoDay("2026-12-17") });
    // Written again as critical, its clock does not start again.
    sorted(w, id, { ...CRITICAL, defect: "foreign" }, 100);
    expect(duty(w, id, "authority")).toMatchObject({ due: endOfCairoDay("2026-12-21") });
    expect(duty(w, id, "held")).toMatchObject({ due: endOfCairoDay("2026-12-17") });
    expect(line(w, id).classes.map((c) => c.class)).toEqual(["moderate", "critical", "critical"]);
  });

  it("CP-04 harm, or a product that did not work, goes to Pharmacovigilance the same day", async () => {
    const w = await makeWorld();
    expect(() => start(w, { safety: "harm" })).toThrow(/what happened to the person/);
    const id = start(w, { safety: "harm", safetyDetail: "A rash for two days.", receiverId: w.rep.id });
    expect(duty(w, id, "pv_told")).toMatchObject({ due: endOfCairoDay(TODAY), done: null });
    expect(() => step(w, id, "pv_answer", 1)).toThrow(/comes before it: pharmacovigilance was told/);
    step(w, id, "pv_told", 2, {}, w.rep);
    expect(duty(w, id, "pv_told")).toMatchObject({ done: h(2), late: false });
    expect(duty(w, id, "pv_answer", 3)).toMatchObject({ part: "pv", due: null });
    expect(() => editComplaint(w.db, w.dm, id, complaintInput(w), "Nobody was harmed.", h(3))).toThrow(/Write its answer instead/);
    joinTeam(w.db, w.controller, id, "pv", w.reviewer.id, T0);
    expect(() => step(w, id, "pv_answer", 4, { answer: "" }, w.reviewer)).toThrow("Please choose what Pharmacovigilance answered.");
    expect(() => step(w, id, "pv_answer", 4, { detail: "" }, w.reviewer)).toThrow(/safety case/);
    step(w, id, "pv_answer", 4, { detail: "A safety case, not an emerging safety issue." }, w.reviewer);
    expect(() => step(w, id, "ack", 5, {}, w.reviewer)).toThrow(/written by its owner, Quality or Quality|written by its owner/);
  });

  it("CP-05 an investigation past its 30 days asks for the reason and a new date, and stays late", async () => {
    const w = await makeWorld();
    const id = start(w);
    sorted(w, id);
    const past = 31 * 24;
    expect(keys(w, id, 24 * 29)).not.toContain("delay");
    expect(duty(w, id, "delay", past)).toMatchObject({ late: true });
    expect(() => step(w, id, "delay", past, { untilOn: cairoDay(h(past)) })).toThrow(/after today/);
    step(w, id, "delay", past, { untilOn: "2027-01-31", detail: "The manufacturer waits for its retained sample." });
    expect(keys(w, id, past)).not.toContain("delay");
    expect(duty(w, id, "report", past)).toMatchObject({ due: endOfCairoDay("2027-01-13"), late: true, what: "Finish the investigation. New date: 31 Jan 2027" });
    // The new date passes too: it asks again.
    expect(keys(w, id, 24 * 50)).toContain("delay");
    report(w, id, 24 * 51);
    expect(keys(w, id, 24 * 51)).not.toContain("delay");
    expect(duty(w, id, "report", 24 * 51)).toMatchObject({ late: true, what: "Finish the investigation" });
  });
});

describe("CP-03 its class", () => {
  it("CP-03 a Quality Approver who does not own it classifies it, and the defect gives its kind", async () => {
    const w = await makeWorld();
    const id = start(w);
    expect(() => classify(w.db, w.controller, id, classInput(), h(1))).toThrow(/role does not allow/);
    const own = start(w, { ownerId: w.approver.id });
    expect(() => sorted(w, own)).toThrow(/You own CMP-2026-002/);
    expect(() => sorted(w, id, { defect: "falsified" })).toThrow(/falsified product is critical/);
    expect(() => sorted(w, id, { class: "critical" })).toThrow(/told of every critical/);
    expect(() => sorted(w, id, { authorityWhy: "" })).toThrow(/why the Authority is not told/);
    expect(() => sorted(w, id, { hold: "" })).toThrow(/whether stock is held/);
    expect(() => sorted(w, id, { authority: "" })).toThrow(/whether the Authority is told/);
    expect(() => sorted(w, id, { at: typed(2) })).toThrow(/has not come yet/);
    expect(() => sorted(w, id, { at: typed(-1) })).toThrow(/cannot be before/);
    sorted(w, id, { defect: "storage" });
    expect(line(w, id).class).toMatchObject({ no: 1, kind: "distribution", class: "moderate", by: "Youssef Kamal", at: h(1) });
    expect(weightOf(w.db, { id, kind: "complaint" })).toBe("major");
    // The store looks into a distribution complaint, and no manufacturer is asked.
    expect(duty(w, id, "report")).toMatchObject({ part: "store" });
    expect(keys(w, id)).not.toContain("maker_told");
    expect(stepOpen(line(w, id), "maker_told")).toBe(false);
  });

  it("CP-03 the store refuses a class by its owner, without the role, before the log or after the decision, and never changes one", async () => {
    const w = await makeWorld();
    const id = start(w, {}, T0, w.rep);
    const put = (record: number, by: number, cls = "low", authority = 1, kind = "quality") =>
      w.db.prepare("INSERT INTO cp_classes (record_id, no, kind, defect, class, reason, hold, authority, at, by_id, recorded_at) VALUES (?, 9, ?, 'look', ?, 'A cosmetic mark.', 0, ?, ?, ?, ?)").run(record, kind, cls, authority, T0, by, T0);
    expect(() => put(id, w.approver.id)).toThrow(/classified by a Quality Approver/);
    logComplaint(w.db, w.controller, id, complaintInput(w), h(1));
    expect(() => put(id, w.controller.id)).toThrow(/classified by a Quality Approver/);
    expect(() => put(id, w.approver.id, "low", 1, "falsified")).toThrow(/CHECK/);
    expect(() => put(id, w.approver.id, "critical", 0)).toThrow(/CHECK/);
    // A second Quality Approver who runs it never classifies it, and keeps that hand once it goes back (AC-08).
    grantRole(w.db, w.admin, w.reviewer.id, "quality_approver", "Named a Quality Approver.");
    changeOwner(w.db, w.controller, "complaint", id, w.reviewer.id, "She runs it now.");
    expect(() => put(id, w.reviewer.id)).toThrow(/classified by a Quality Approver/);
    changeOwner(w.db, w.controller, "complaint", id, w.dm.id, "Back to its owner.");
    sorted(w, id);
    expect(() => w.db.prepare("UPDATE cp_classes SET class = 'low' WHERE record_id = ?").run(id)).toThrow(/never changed/);
    report(w, id, 48);
    decided(w, id);
    expect(() => sorted(w, id, {}, 60)).toThrow(/decided, so its class stays/);
    expect(() => put(id, w.approver.id)).toThrow(/before it is decided/);
  });
});

describe("CP-04 the steps", () => {
  it("CP-04 a step keeps the time it was taken and its document, is written once, and is struck out with a reason", async () => {
    const w = await makeWorld();
    const id = start(w, { sample: "coming" });
    sorted(w, id);
    expect(() => step(w, id, "ack", 3, { at: typed(4) })).toThrow(/has not come yet/);
    expect(() => step(w, id, "ack", 3, { at: typed(-1) })).toThrow(/cannot be before/);
    step(w, id, "ack", 3, { detail: "By phone; an answer by 20 January" }, w.dm);
    expect(() => step(w, id, "ack", 4)).toThrow(/already written/);
    expect(() => step(w, id, "history", 4, {}, w.rep2)).toThrow(/not in your list/);
    const doc = { title: "The report sent", sha256: storePdf(w, "report") };
    step(w, id, "authority", 6, { ref: "EDA 12", document: doc });
    expect(evidenceOf(w.db, id)).toHaveLength(1);
    const e = line(w, id).step("ack")!;
    expect(() => strikeStep(w.db, w.dm, id, e.id, "no", h(6))).toThrow(/reason/);
    strikeStep(w.db, w.dm, id, e.id, "It was another complaint.", h(6));
    expect(duty(w, id, "ack")).toMatchObject({ done: null });
    expect(line(w, id).events.find((x) => x.id === e.id)).toMatchObject({ struck_by: "Laila Mansour", struck_reason: "It was another complaint." });
    expect(() => strikeStep(w.db, w.dm, id, e.id, "It was another complaint.", h(6))).toThrow(/already struck out/);
    expect(() => w.db.prepare("UPDATE cp_events SET at = ? WHERE id = ?").run(T0, line(w, id).step("authority")!.id)).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE cp_events SET struck_at = NULL WHERE id = ?").run(e.id)).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE cp_events SET struck_at = ?, struck_by = 1, struck_reason = 'Another reason' WHERE id = ?").run(h(7), e.id)).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM cp_events WHERE id = ?").run(e.id)).toThrow(/never deleted/);
  });

  it("CP-04 each part writes its own steps, and the sample is kept until the answer", async () => {
    const w = await makeWorld();
    const id = start(w, { sample: "coming", receiverId: w.rep.id });
    joinTeam(w.db, w.dm, id, "store", w.rep2.id, T0);
    joinTeam(w.db, w.dm, id, "regulatory", w.author.id, T0);
    sorted(w, id, { hold: "yes" });
    step(w, id, "held", 2, { detail: "600 packs in the store; two distributors asked to stop." }, w.rep2);
    expect(() => step(w, id, "authority", 3, {}, w.rep2)).toThrow(/Regulatory Affairs/);
    step(w, id, "authority", 3, {}, w.author);
    // The person who heard it brings the sample and carries the answer back, and writes nothing else.
    step(w, id, "sample_received", 4, { detail: "24 tablets, in the sample cupboard" }, w.rep);
    expect(() => step(w, id, "history", 4, {}, w.rep)).toThrow(/written by its owner/);
    expect(stepOpen(line(w, id), "sample_none")).toBe(false);
    expect(() => step(w, id, "sample_ended", 5)).toThrow(/at this stage/);
    report(w, id, 48);
    expect(() => step(w, id, "replied", 49, {}, w.rep)).toThrow(/at this stage/);
    decided(w, id, { stock: "destroy" });
    expect(() => step(w, id, "sample_ended", 51)).toThrow(/at this stage/);
    step(w, id, "replied", 52, { detail: "A letter, handed over." }, w.rep);
    expect(keys(w, id)).toContain("sample_ended");
    step(w, id, "sample_ended", 53, { detail: "Destroyed, with its record." });
    const replied = line(w, id).step("replied")!.id;
    expect(() => strikeStep(w.db, w.dm, id, replied, "It did not arrive.", h(54))).toThrow(/stands on it/);
    const journal = journalOfRecord(w.db, id)[0].id;
    const raw = (record: number, kind: string) => w.db.prepare("INSERT INTO cp_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, ?, ?, ?, ?, ?)").run(record, kind, T0, w.dm.id, T0, journal);
    const bare = start(w);
    expect(() => raw(bare, "replied")).toThrow(/after the decision/);
    expect(() => raw(bare, "sample_ended")).toThrow(/kept until the answer/);
  });
});

describe("CP-05 the investigation", () => {
  it("CP-05 every part is written before it is finished, and then it is locked", async () => {
    const w = await makeWorld();
    const id = start(w);
    expect(() => saveFindings(w.db, w.dm, id, answers(), h(1))).toThrow(/classified first/);
    sorted(w, id);
    joinTeam(w.db, w.dm, id, "regulatory", w.author.id, T0);
    expect(() => saveFindings(w.db, w.author, id, answers(), h(2))).toThrow(/Toll Manufacturing, the store/);
    joinTeam(w.db, w.dm, id, "maker", w.rep2.id, T0);
    saveFindings(w.db, w.rep2, id, { cause: "The blister machine." }, h(2));
    expect(journalOfRecord(w.db, id)[0].detail).toBe("7 of its 8 parts still to write.");
    expect(() => finishReport(w.db, w.rep2, id, { at: typed(3), document: null }, h(3))).toThrow(/still needs: What was examined/);
    saveFindings(w.db, w.rep2, id, answers(), h(3));
    expect(() => saveFindings(w.db, w.rep2, id, answers(), h(3))).toThrow(/Nothing was changed/);
    expect(state(w, id)).toBe("investigate");
    finishReport(w.db, w.rep2, id, { at: typed(4), document: { title: "The manufacturer's report", sha256: storePdf(w, "maker") } }, h(4));
    expect(state(w, id)).toBe("decide");
    expect(() => saveFindings(w.db, w.rep2, id, { cause: "Another." }, h(5))).toThrow(/locked/);
    expect(() => finishReport(w.db, w.rep2, id, { at: typed(5), document: null }, h(5))).toThrow(/already finished/);
    expect(() => w.db.prepare("UPDATE cp_complaints SET findings = '{}' WHERE record_id = ?").run(id)).toThrow(/locked/);
    expect(duty(w, id, "decide")).toMatchObject({ due: endOfCairoDay("2026-12-21"), part: "approver" });
    // Struck out before the decision, it opens again. After it, the report stays.
    strikeStep(w.db, w.dm, id, line(w, id).step("report")!.id, "The wrong batch was read.", h(5));
    expect(state(w, id)).toBe("investigate");
    finishReport(w.db, w.dm, id, { at: typed(6), document: null }, h(6));
    decided(w, id);
    const rep = line(w, id).step("report")!.id;
    expect(() => strikeStep(w.db, w.dm, id, rep, "The wrong batch was read.", h(51))).toThrow(/the report stays/);
    expect(() => w.db.prepare("UPDATE cp_events SET struck_at = ?, struck_by = 1, struck_reason = 'Because of this' WHERE id = ?").run(h(51), rep)).toThrow(/stands on that report/);
  });
});

describe("CP-06 the decision", () => {
  it("CP-06 a Quality Approver who does not own it decides, on the finished investigation, and again only until the answer", async () => {
    const w = await makeWorld();
    const id = start(w);
    sorted(w, id);
    expect(() => decided(w, id)).toThrow(/when its investigation is finished/);
    report(w, id, 48);
    expect(() => decideComplaint(w.db, w.controller, id, decision(), h(50))).toThrow(/role does not allow/);
    expect(() => decided(w, id, { at: typed(40) })).toThrow(/cannot be before/);
    expect(() => decided(w, id, { justified: "" })).toThrow(/whether the complaint is justified/);
    expect(() => decided(w, id, { stock: "release" })).toThrow(/No stock is held/);
    expect(() => decided(w, id, { recall: "considered" })).toThrow(/Chief Executive Officer/);
    expect(() => decided(w, id, { justified: "no", recall: "recall", ceo: "Dr. Adel Fouad" })).toThrow(/stands on a complaint that is justified/);
    decided(w, id, { justified: "no", reason: "The retained sample is sound." });
    expect(line(w, id)).toMatchObject({ state: "reply", capaFor: null, decision: { justified: 0, no: 1 } });
    decided(w, id, {}, 52);
    expect(line(w, id)).toMatchObject({ capaFor: "what went wrong", decision: { justified: 1, no: 2 } });
    expect(duty(w, id, "replied")).toMatchObject({ due: endOfCairoDay("2026-12-23") });
    step(w, id, "replied", 55);
    expect(() => decided(w, id, {}, 56)).toThrow(/already answered/);
    const put = (record: number, by: number, stock = "none", recall = "not_needed", ceo = "") =>
      w.db.prepare("INSERT INTO cp_decisions (record_id, no, justified, reason, stock, recall, ceo, at, by_id, recorded_at) VALUES (?, 9, 1, 'It is so.', ?, ?, ?, ?, ?, ?)").run(record, stock, recall, ceo, T0, by, T0);
    expect(() => put(id, w.approver.id)).toThrow(/decided by a Quality Approver/);
    const other = investigated(w);
    expect(() => put(other, w.controller.id)).toThrow(/decided by a Quality Approver/);
    expect(() => put(other, w.approver.id, "none", "considered")).toThrow(/CHECK/);
    expect(() => put(other, w.approver.id, "release", "recall", "Dr. Adel Fouad")).toThrow(/CHECK/);
    expect(() => w.db.prepare("UPDATE cp_decisions SET justified = 0").run()).toThrow(/never changed/);
    const unread = start(w);
    sorted(w, unread);
    expect(() => put(unread, w.approver.id)).toThrow(/finished investigation/);
    changeOwner(w.db, w.controller, "complaint", other, w.approver.id, "He runs it now.");
    expect(() => decided(w, other)).toThrow(/You own/);
    expect(() => put(other, w.approver.id)).toThrow(/decided by a Quality Approver/);
  });

  it("CP-06 held stock is decided on, a falsified product is never released, and a critical one has its recall considered", async () => {
    const w = await makeWorld();
    const fake = investigated(w, {}, { ...CRITICAL, defect: "falsified" });
    expect(() => decided(w, fake)).toThrow(/Stock is held/);
    expect(() => decided(w, fake, { stock: "release", recall: "considered", ceo: "Dr. Adel Fouad" })).toThrow(/never returns to the market/);
    expect(() => decided(w, fake, { stock: "destroy" })).toThrow(/a recall is considered/);
    const put = (stock: string, recall: string) => w.db.prepare("INSERT INTO cp_decisions (record_id, no, justified, reason, stock, recall, ceo, at, by_id, recorded_at) VALUES (?, 9, 1, 'It is so.', ?, ?, 'Dr. Adel Fouad', ?, ?, ?)").run(fake, stock, recall, T0, w.approver.id, T0);
    expect(() => put("release", "considered")).toThrow(/never released/);
    expect(() => put("destroy", "not_needed")).toThrow(/recall considered/);
    decided(w, fake, { stock: "destroy", recall: "considered", ceo: "Dr. Adel Fouad" });
    expect(keys(w, fake)).not.toContain("recall");
    // One that is not confirmed needs no recall, and its stock goes back.
    const sound = investigated(w, {}, CRITICAL);
    decided(w, sound, { justified: "no", stock: "release" });
    expect(line(w, sound).decision).toMatchObject({ stock: "release", recall: "not_needed" });
    // Stock that a department head held before any class waits for the decision too.
    const early = start(w);
    step(w, early, "held", 1, {}, w.dm);
    expect(line(w, early).held).toBe(true);
  });

  it("CP-06 CP-07 a recall decided here is opened within 24 hours, and names the complaint", async () => {
    const w = await makeWorld();
    const id = investigated(w, {}, CRITICAL);
    expect(() => decided(w, id, { stock: "release", recall: "recall", ceo: "Dr. Adel Fouad" })).toThrow(/not released while/);
    decided(w, id, { stock: "keep", recall: "recall", ceo: "Dr. Adel Fouad" });
    expect(duty(w, id, "recall")).toMatchObject({ due: h(74), done: null });
    const recall = recallOf(w, numberOf(w, id));
    expect(line(w, id, 61)).toMatchObject({ recalls: ["RCL-2026-12-01"] });
    expect(duty(w, id, "recall", 61)).toMatchObject({ done: h(60), late: false });
    cancelRecall(w.db, w.approver, recall, "Opened twice.", h(62));
    expect(duty(w, id, "recall", 63)).toMatchObject({ done: null });
  });
});

describe("CP-07 CP-08 its CAPA and its end", () => {
  it("CP-07 closes only when nothing is missing, by a Quality Approver who does not own it, and is then locked", async () => {
    const w = await makeWorld();
    const id = investigated(w);
    decided(w, id);
    expect(closeMissing(line(w, id))).toEqual(["Acknowledge it to the complainant", "Read the history of the batch", "Tell the manufacturer, and ask for its investigation", `Open a CAPA for what went wrong, with ${numberOf(w, id)} as its reference`, "Answer the complainant", "Share the result with those who took part"]);
    expect(() => closeComplaint(w.db, w.approver, id, "Answered, and put right.", h(51))).toThrow(/Still missing: Acknowledge/);
    for (const kind of ["ack", "history", "maker_told"] as const) step(w, id, kind, 51);
    step(w, id, "replied", 55);
    step(w, id, "shared", 56);
    expect(state(w, id, 56)).toBe("reply");
    const c = capa(w, numberOf(w, id));
    expect(line(w, id, 57)).toMatchObject({ state: "close", capas: ["CAPA-2026-001"], next: { what: "Read it and close it", who: "Quality Approver" } });
    expect(() => closeComplaint(w.db, w.controller, id, "Answered, and put right.", h(57))).toThrow(/role does not allow/);
    cancelCapa(w.db, w.approver, c, "Opened twice.", TODAY);
    expect(() => closeComplaint(w.db, w.approver, id, "Answered, and put right.", h(57))).toThrow(/Open a CAPA/);
    capa(w, `Complaint ${numberOf(w, id).toLowerCase()}`);
    closeComplaint(w.db, w.approver, id, "Answered, and put right.", h(58));
    expect(getRecord(w.db, id)).toMatchObject({ state: "closed", closer: "Youssef Kamal", conclusion: "Answered, and put right." });
    expect(line(w, id).next).toBeNull();
    expect(() => writeNote(w.db, w.controller, "complaint", id, { comment: "Late", detail: "" })).toThrow(/never changed/);
    expect(() => step(w, id, "history", 60)).toThrow(/never changed/);
    const journal = journalOfRecord(w.db, id)[0].id;
    expect(() => w.db.prepare("INSERT INTO cp_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'ack', ?, 1, ?, ?)").run(id, T0, T0, journal)).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE cp_complaints SET maker = 'X' WHERE record_id = ?").run(id)).toThrow(/never/);
    expect(() => w.db.prepare("INSERT INTO rc_team (record_id, part, user_id, added_at) VALUES (?, 'pv', 1, ?)").run(id, T0)).toThrow(/never changed/);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("CP-07 the store itself refuses to close one that is not finished, whatever the screen says", async () => {
    const w = await makeWorld();
    const shut = (id: number, by = w.approver.id) => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'Finished.' WHERE id = ?").run(h(60), TODAY, by, id);
    const undo = (id: number, kind: string) => {
      w.db.exec("SAVEPOINT t");
      w.db.prepare("UPDATE cp_events SET struck_at = ?, struck_by = 1, struck_reason = 'For this test' WHERE record_id = ? AND kind = ?").run(h(60), id, kind);
      try { return shut.bind(null, id); } finally { /* The caller rolls back. */ }
    };
    const back = () => w.db.exec("ROLLBACK TO t; RELEASE t");
    const refused = /closes only when it is investigated/;
    const id = ready(w);
    for (const kind of ["replied", "maker_told"]) {
      expect(undo(id, kind)).toThrow(refused);
      back();
    }
    expect(() => shut(id, w.controller.id)).toThrow(/Quality Approver who does not own it/);
    const bare = start(w);
    expect(() => shut(bare)).toThrow(refused);
    // A critical one with harm: without the Authority, the Chief Executive Officer or Pharmacovigilance, it does not close.
    const hard = investigated(w, { product: "Royamol", safety: "harm", safetyDetail: "A rash for two days." }, CRITICAL);
    decided(w, hard, { stock: "keep", recall: "recall", ceo: "Dr. Adel Fouad" });
    for (const kind of ["pv_told", "authority", "maker_told", "ceo_told"] as const) step(w, hard, kind, 51);
    step(w, hard, "replied", 52);
    expect(() => shut(hard)).toThrow(refused);
    capa(w, numberOf(w, hard));
    expect(() => shut(hard)).toThrow(refused);
    recallOf(w, numberOf(w, hard));
    for (const kind of ["pv_told", "authority", "ceo_told"]) {
      expect(undo(hard, kind)).toThrow(refused);
      back();
    }
    expect(() => shut(hard)).not.toThrow();
  });

  it("CP-08 the same defect on one product within twelve months needs a CAPA, even when none is justified", async () => {
    const w = await makeWorld();
    const year = 24 * 366;
    const first = start(w, { receivedAt: typed(-year), passedAt: typed(-year) });
    sorted(w, first, { at: typed(1) });
    const second = start(w, { product: "SATOCAL", receivedAt: typed(-100), passedAt: typed(-100) });
    sorted(w, second);
    const third = start(w);
    sorted(w, third);
    // The first came a year and two days before the third, and within the year before the second.
    expect([first, second, third].map((x) => line(w, x).repeats)).toEqual([[], [numberOf(w, first)], [numberOf(w, second)]]);
    const other = start(w);
    sorted(w, other, { defect: "count" });
    expect(line(w, other).repeats).toEqual([]);
    expect(line(w, third).capaFor).toBeNull();
    report(w, third, 48);
    decided(w, third, { justified: "no", reason: "The retained sample is sound." });
    expect(line(w, third).capaFor).toBe(`the same defect again, after ${numberOf(w, second)}`);
    expect(duty(w, third, "capa")).toMatchObject({ done: null });
    // Withdrawn, the earlier one counts no more.
    withdrawComplaint(w.db, w.approver, second, "It was passed on twice.", h(60));
    expect(line(w, third).repeats).toEqual([]);
  });

  it("CP-08 a Quality Approver may say that an open CAPA covers it, and both records name each other", async () => {
    const w = await makeWorld();
    const id = investigated(w);
    const old = capa(w, "CMP-2026-900");
    const cover = (number: string, by: User = w.approver) => coverByCapa(w.db, by, id, number, "The same machine, put right there.", h(52));
    expect(() => cover("CAPA-2026-001")).toThrow(/needs no CAPA/);
    decided(w, id);
    expect(() => cover("CAPA-2026-001", w.controller)).toThrow(/role does not allow/);
    expect(() => cover("CAPA-2026-009")).toThrow(/number of a CAPA in the log/);
    expect(() => cover(numberOf(w, id))).toThrow(/number of a CAPA in the log/);
    const gone = capa(w, "Another");
    cancelCapa(w.db, w.approver, gone, "Opened twice.", TODAY);
    expect(() => cover("CAPA-2026-002")).toThrow(/Only an open CAPA/);
    cover("capa-2026-001");
    expect(duty(w, id, "capa")).toMatchObject({ done: h(52) });
    expect(journalOfRecord(w.db, old)[0]).toMatchObject({ comment: `It covers ${numberOf(w, id)} too` });
    expect(() => cover("CAPA-2026-001")).toThrow(/already there/);
    const e = line(w, id).step("covered")!.id;
    expect(() => strikeStep(w.db, w.controller, id, e, "Another machine.", h(53))).toThrow(/role does not allow/);
    strikeStep(w.db, w.approver, id, e, "Another machine.", h(53));
    expect(duty(w, id, "capa")).toMatchObject({ done: null });
  });

  it("CP-07 one that is none, or came twice, is withdrawn by Quality with its reason, and never a critical one or one told outside", async () => {
    const w = await makeWorld();
    const id = start(w);
    expect(() => withdrawComplaint(w.db, w.controller, id, "It was passed on twice.", h(1))).toThrow(/role does not allow/);
    expect(() => withdrawComplaint(w.db, w.approver, id, "", h(1))).toThrow(/reason/);
    withdrawComplaint(w.db, w.approver, id, "It was passed on twice.", h(1));
    expect(getRecord(w.db, id)).toMatchObject({ state: "withdrawn", number: "CMP-2026-001", conclusion: "It was passed on twice." });
    expect(numberOf(w, start(w))).toBe("CMP-2026-002");
    const gone = (x: number) => w.db.prepare("UPDATE qa_records SET state = 'withdrawn', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'Not one.' WHERE id = ?").run(h(60), TODAY, w.approver.id, x);
    const stops = (x: number, why: RegExp) => {
      expect(withdrawStops(line(w, x))).toMatch(why);
      expect(() => withdrawComplaint(w.db, w.approver, x, "It was passed on twice.", h(9))).toThrow(why);
      expect(() => gone(x)).toThrow(/goes on to its end/);
    };
    const critical = start(w);
    sorted(w, critical, CRITICAL);
    stops(critical, /critical complaint goes on/);
    const told = start(w);
    sorted(w, told);
    step(w, told, "maker_told", 3);
    stops(told, /outside was already told/);
    const sent = start(w);
    sorted(w, sent);
    step(w, sent, "authority", 3);
    stops(sent, /outside was already told/);
    const harmed = start(w, { safety: "harm", safetyDetail: "A rash for two days." });
    stops(harmed, /First tell Pharmacovigilance/);
    step(w, harmed, "pv_told", 3);
    withdrawComplaint(w.db, w.approver, harmed, "It is another company's product.", h(4));
    expect(getRecord(w.db, harmed)!.state).toBe("withdrawn");
  });

  it("CP-09 its papers are kept for a year after the batch expires, and never under five years after it closes", async () => {
    const w = await makeWorld();
    const id = ready(w);
    expect(keptUntil(line(w, id))).toBeNull();
    closeComplaint(w.db, w.approver, id, "Answered, and put right.", h(58));
    expect(keptUntil(line(w, id))).toBe("2031-12-16");
    expect(keptUntil({ closed_on: "2026-12-16", complaint: { ...line(w, id).complaint, expiry: "03/2031" } })).toBe("2032-04-01");
  });
});

describe("CP-08 CP-09 the log, its review and To Do", () => {
  it("CP-09 the log is filtered by its class, what is late and what is with me", async () => {
    const w = await makeWorld();
    const low = start(w, { ownerId: w.rep.id, receivedAt: typed(-96), passedAt: typed(-96) });
    sorted(w, low, { class: "low" });
    const hard = start(w);
    sorted(w, hard, CRITICAL);
    const ids = (f: Parameters<typeof listComplaints>[2], u: User = w.approver, hours = 1) => listComplaints(w.db, u, f, h(hours)).map((r) => r.id);
    expect(ids({})).toEqual([hard, low]);
    expect(ids({ class: "critical" })).toEqual([hard]);
    expect(ids({ view: "late" }, w.approver, 14)).toEqual([hard, low]);
    expect(ids({ view: "late" })).toEqual([]);
    expect(ids({ view: "mine" }, w.rep)).toEqual([low]);
    expect(ids({ view: "mine" }, w.approver)).toEqual([]);
    const approval = { part: "approver", key: "class" } as const;
    expect(isMine(w.approver, line(w, low), approval)).toBe(true);
    // Nobody is asked to decide the one they own, and nothing waits for a person who only reads.
    expect(isMine(w.approver, { ...line(w, low), owner_id: w.approver.id }, approval)).toBe(false);
    expect(isMine({ ...w.approver, roles: [...w.approver.roles, "inspector"] }, line(w, low), approval)).toBe(false);
  });

  it("CP-08 Quality reviews the log every month, and what it showed is kept with the review", async () => {
    const w = await makeWorld();
    const id = start(w);
    sorted(w, id);
    const again = start(w);
    sorted(w, again);
    expect(lastReview(w.db)).toBeNull();
    const due = (day: string) => todoFor(w.db, w.fresh(w.controller), day).find((t) => t.key.startsWith("cp-review"));
    expect(due(addDays(TODAY, 20))).toBeUndefined();
    expect(due(addDays(TODAY, 32))).toMatchObject({ module: "Complaints", due: "2027-01-14" });
    expect(() => reviewLog(w.db, w.rep, "All read.", h(2))).toThrow(/role does not allow/);
    expect(() => reviewLog(w.db, w.controller, "", h(2))).toThrow(/what the review found/);
    const found = reviewOf(listComplaints(w.db, w.controller, { view: "all" }, h(31 * 24)));
    expect(found).toEqual({ open: 2, late: ["CMP-2026-002", "CMP-2026-001"], overThirty: ["CMP-2026-002", "CMP-2026-001"], repeated: ["CMP-2026-002 (after CMP-2026-001)"] });
    reviewLog(w.db, w.controller, "Broken tablets came back. A CAPA follows.", h(31 * 24));
    expect(lastReview(w.db)).toEqual({ on: "2027-01-14", by: "Mona Adel", due: "2027-02-14" });
    expect(due("2027-02-13")).toBeUndefined();
    expect(due("2027-02-14")).toMatchObject({ due: "2027-02-14" });
  });

  it("CP-04 CP-09 a duty is in the list of the person whose part it is, and Quality logs what nobody logged", async () => {
    const w = await makeWorld();
    const listed = (u: User, group: "incoming" | "outgoing" | "notifications", day = TODAY) => todoFor(w.db, w.fresh(u), day).filter((t) => t.module === "Complaints" && t.group === group).map((t) => t.detail);
    const id = start(w, {}, T0, w.rep);
    expect(listed(w.controller, "incoming")).toContain("Log it, and name its owner");
    expect(listed(w.rep, "incoming")).toEqual([]);
    logComplaint(w.db, w.controller, id, complaintInput(w), h(1));
    expect(listed(w.controller, "incoming")).toEqual([]);
    expect(listed(w.approver, "incoming")).toContain("Classify it by its risk");
    expect(listed(w.dm, "incoming")).toContain("Acknowledge it to the complainant");
    step(w, id, "ack", 1);
    expect(listed(w.dm, "incoming")).not.toContain("Acknowledge it to the complainant");
    sorted(w, id, {}, 2);
    expect(listed(w.dm, "incoming")).toContain("Tell the manufacturer, and ask for its investigation");
    joinTeam(w.db, w.dm, id, "maker", w.rep2.id, h(2));
    expect(listed(w.rep2, "incoming")).toContain("Tell the manufacturer, and ask for its investigation");
    expect(listed(w.dm, "incoming")).not.toContain("Tell the manufacturer, and ask for its investigation");
    expect(listed(w.dm, "outgoing")).toContain("With Rania Fathy: tell the manufacturer, and ask for its investigation");
    withdrawComplaint(w.db, w.approver, id, "It was passed on twice.", h(3));
    expect(listed(w.rep, "notifications")).toEqual(["Withdrawn by Youssef Kamal. It was passed on twice."]);
    expect(listed(w.dm, "notifications")).toEqual(["Withdrawn by Youssef Kamal. It was passed on twice."]);
  });

  it("CP-09 the log and its figures print for those who read every record", async () => {
    const w = await makeWorld();
    const id = ready(w);
    closeComplaint(w.db, w.approver, id, "Answered, and put right.", h(58));
    const second = start(w, { product: "Royamol", maker: "Nile Pharma", safety: "no_effect", safetyDetail: "The fever stayed." });
    sorted(w, second, CRITICAL);
    const log = runReport(w.db, w.approver, "complaint-log", undefined, TODAY)!;
    expect(log.columns).toEqual(["Number", "Received", "Product and batch", "Kind and class", "Notices", "Result", "Actions", "Stage", "Next step"]);
    expect(log.rows).toHaveLength(2);
    const row = log.rows.find((r) => r.cells[0] === numberOf(w, id))!.cells;
    expect(row[5]).toContain("Justified");
    expect(row[6]).toContain("CAPA-2026-001");
    const figures = runReport(w.db, w.approver, "complaint-figures", undefined, TODAY)!.rows.map((r) => r.cells);
    const of = (name: string) => figures.find((r) => r[0] === name)?.[1];
    expect(of("Received")).toBe("2");
    expect(of("Critical")).toBe("1");
    expect(of("Justified")).toBe("1 of 1");
    expect(runReport(w.db, w.rep, "complaint-log", undefined, TODAY)).toBeNull();
    expect(exportReport(w.db, w.approver, "complaint-log", undefined, TODAY)).not.toBeNull();
  });

  it("CP-09 in the figures, a limit that passed with nothing done is missed, and a withdrawn complaint is counted apart", async () => {
    const w = await makeWorld();
    const old = { receivedAt: typed(-240), passedAt: typed(-240) };
    step(w, start(w, old), "ack", 0);
    start(w, old);
    const twice = start(w, old);
    step(w, start(w, { receivedAt: typed(-1), passedAt: typed(-1) }), "ack", 0);
    withdrawComplaint(w.db, w.approver, twice, "It was passed on twice.", h(1));
    const figures = runReport(w.db, w.approver, "complaint-figures", undefined, TODAY)!.rows.map((r) => r.cells);
    const row = (name: string) => figures.find((r) => r[0] === name)!;
    expect(row("Received")[1]).toBe("3");
    expect(row("Received")[2]).toContain("1 more withdrawn");
    // One was acknowledged in time, one late, and one not at all.
    expect(row("Acknowledged in time")[1]).toBe("1 of 3");
  });
});

describe("complaints in an older store", () => {
  it("CP-01 RT-02 a store of schema 11 gains complaints, and its recalls, CAPAs and changes keep every row, number and lock", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema11-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema12(SCHEMA));
    old.exec("PRAGMA user_version = 11");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES ('T-01', 'Mona Adel', 'Quality', 'active', ?)").run(TODAY);
    const record = old.prepare("INSERT INTO qa_records (id, kind, number, title, details, department, state, owner_id, opened_by, opened_at, opened_on) VALUES (?, ?, ?, 'A title', 'Some details', 'QA', ?, 1, 1, ?, ?)");
    record.run(4, "capa", "CAPA-2026-004", "plan", T0, TODAY);
    record.run(8, "recall", "RCL-2026-12-01", "hazard", T0, TODAY);
    old.prepare("INSERT INTO rc_recalls (record_id, type, source, found_on, product) VALUES (8, 'voluntary', 'complaint', ?, 'Satocal')").run(TODAY);
    old.prepare("INSERT INTO rc_batches (record_id, batch) VALUES (8, '2611A')").run();
    old.prepare("INSERT INTO qa_journal (record_id, no, comment, detail, by_id, by_name, at, state) VALUES (8, 1, 'Voluntary recall opened', '', 1, 'Mona Adel', ?, 'Hazard being assessed')").run(T0);
    expect(() => record.run(9, "complaint", "CMP-2026-001", "received", T0, TODAY)).toThrow(/CHECK/);
    const rows = (d: typeof old) => ["qa_records", "qa_journal", "rc_recalls", "rc_batches"].map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
    const was = rows(old);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number)).toContain(12);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(rows(db)).toEqual(was);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    expect(() => db.prepare("DELETE FROM rc_recalls WHERE record_id = 8").run()).toThrow(/never deleted/);
    expect(() => db.prepare("UPDATE rc_recalls SET type = 'mock' WHERE record_id = 8").run()).toThrow(/never rewritten/);
    expect(() => db.prepare("UPDATE qa_records SET number = 'RCL-2026-12-09' WHERE id = 8").run()).toThrow(/never change/);
    expect(() => db.prepare("UPDATE qa_records SET state = 'recalling' WHERE id = 8").run()).toThrow(/as it was decided/);
    db.close();
  });
});
