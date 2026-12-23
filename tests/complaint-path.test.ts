import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { capaOf, openCapa } from "../src/lib/capa.ts";
import { classifyAndRead, decideWithCapa, earlierFound, handedOf, handNumber, historyFound, replyAndShare, sendFindings, type CapaHow } from "../src/lib/complaint-path.ts";
import { openComplaint, recordStep, type ClassifyInput, type ComplaintInput, type DecideInput } from "../src/lib/complaint-work.ts";
import { complaintLine, FINDING_KEYS, type ComplaintLine } from "../src/lib/complaint.ts";
import { getRecord, journalOfRecord, listRecords } from "../src/lib/quality-record.ts";
import { asText, makerLetter } from "../src/lib/record-summary.ts";
import { sortReport, type SortInput } from "../src/lib/report-sort.ts";
import { notesOf, reportByNumber, sendReport, type Report } from "../src/lib/report.ts";
import { addHours, cairoDay, cairoMinute } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { grantRole, type User } from "../src/lib/users.ts";
import { auditActions, makeWorld, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo, and forty seconds: nobody presses a button on a whole minute. */
const T0 = "2026-12-14T08:00:40.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));

const complaint = (w: World, over: Partial<ComplaintInput> = {}, hours = 0) => openComplaint(w.db, w.controller, {
  title: "Tablets broken in the blister", details: "Six of the thirty tablets were in pieces.", ownRef: "", ownerId: w.dm.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000",
  product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "On opening the pack, in Giza", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: typed(hours), receiverId: 0, passedAt: "", number: "", ...over,
}, h(hours));
const line = (w: World, id: number, hours = 0): ComplaintLine => complaintLine(w.db, getRecord(w.db, id)!, h(hours));
const classed = (over: Partial<ClassifyInput & { history: string }> = {}, hours = 1) => ({ defect: "broken", class: "moderate", reason: "A wrong dose is possible, not serious.", hold: "no", authority: "no", authorityWhy: "One pack, and its batch meets its tests.", at: typed(hours), history: "Nothing else on the batch.", ...over });
const FOUND = () => Object.fromEntries(FINDING_KEYS.map((k) => [k, k === "cause" ? "The blister machine pressed too hard." : `Looked at: ${k}.`]));
const decision = (over: Partial<DecideInput> = {}, hours = 50): DecideInput => ({ justified: "yes", reason: "The blister machine broke them.", stock: "none", recall: "not_needed", ceo: "", at: typed(hours), ...over });
const capa = (w: World, over: Partial<CapaHow> = {}): CapaHow => ({ how: "open", ownerId: w.dm.id, priority: "major", capa: "", ...over });
const capas = (w: World) => listRecords(w.db, w.controller, "capa", { view: "all" });

/** Classified and investigated on the short path. */
function ready(w: World, over: Partial<ComplaintInput> = {}) {
  const id = complaint(w, over);
  classifyAndRead(w.db, w.approver, id, classed(), h(1));
  sendFindings(w.db, w.controller, id, FOUND(), { at: typed(48), document: null }, h(48));
  return id;
}

let drafts = 0;
function report(w: World, user: User, words = "The foil of one blister was open, and the pharmacist kept it for us."): Report {
  const sent = sendReport(w.db, user, { draft: `draft-of-the-number-${++drafts}`, words, harm: "no", sure: false, again: false, who: "", phone: "", product: "Satocal", batch: "2611A", noProduct: false, happenedOn: "", place: "A pharmacy in Giza", photo: null }, h(0));
  if (sent.kind !== "sent") throw new Error(`Not sent: ${sent.kind}`);
  return reportByNumber(w.db, sent.number)!;
}
const sort = (w: World, p: Report, over: Partial<SortInput> = {}, hours = 2) => sortReport(w.db, w.controller, p.number, {
  way: "complaint", level: "major", words: "An open foil can let damp in.", joined: "", seen: notesOf(w.db, p.id).length, title: "Open foil of a blister", ownerId: w.controller.id, product: "Satocal", batch: "2611A", fromKind: "pharmacy", sample: "coming", safety: "none",
  against: "The approved pack", department: "SA", registered: "no", type: "procedure", hold: "", holdNote: "", lasted: "", highest: "", lowest: "", condition: "", stage: "storage", placed: "quarantine", quantity: "3", unit: "packs", ...over,
}, h(hours)).record!;

describe("CP-10 the class and the history of the batch are one act", () => {
  it("CP-10 AEGIS writes what the other records say of the batch and the medicine, and it is kept with the class as it was corrected", async () => {
    const w = await makeWorld();
    const first = complaint(w, { title: "Broken tablets, the first time" });
    const other = complaint(w, { batch: "9999Z", title: "Faded print" });
    const id = complaint(w);
    const found = historyFound(w.db, w.approver, line(w, id));
    expect(found).toContain(`On batch 2611A:\n${getRecord(w.db, first)!.number}, complaint, open: Broken tablets, the first time`);
    expect(found).toContain(`On Satocal, in twelve months:\n${getRecord(w.db, other)!.number}, complaint, open: Faded print`);
    expect(historyFound(w.db, w.approver, line(w, other))).toContain("No other record names batch 9999Z.");
    classifyAndRead(w.db, w.approver, id, classed({ history: `${found}\nReleased on 1 December.` }), h(1));
    expect(line(w, id, 1).class).toMatchObject({ class: "moderate", defect: "broken" });
    expect(line(w, id, 1).step("history")?.detail).toMatch(/Released on 1 December\.$/);
    // Classified again, its history is not written twice, and one with none written keeps it as a step of its own.
    classifyAndRead(w.db, w.approver, id, classed({ class: "low", reason: "One pack only.", at: typed(2), history: "Another text." }, 2), h(2));
    expect(line(w, id, 2).events.filter((e) => e.kind === "history")).toHaveLength(1);
    classifyAndRead(w.db, w.approver, first, classed({ history: "  " }), h(1));
    expect(line(w, first, 1).step("history")).toBeFalsy();
    expect(line(w, first, 1).duties.find((d) => d.key === "history")).toMatchObject({ done: null });
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("CP-10 the other complaints about the medicine are written for whoever investigates, and somebody who may not open them is never told that there is none", async () => {
    const w = await makeWorld();
    const [first, other, id] = [complaint(w, { title: "Broken tablets, the first time" }), complaint(w, { batch: "9999Z", title: "Faded print" }), complaint(w)];
    expect(earlierFound(w.db, w.controller, line(w, id))).toBe(`${getRecord(w.db, first)!.number}, the same batch, open: Broken tablets, the first time\n${getRecord(w.db, other)!.number}, another batch, open: Faded print`);
    expect(earlierFound(w.db, w.controller, line(w, complaint(w, { product: "Satovit", batch: "77B" })))).toBe("No other complaint about Satovit in twelve months.");
    expect(earlierFound(w.db, w.dm, line(w, id))).toBe("");
  });

  it("CP-10 a class that is refused keeps no history, and a person who may not classify writes neither", async () => {
    const w = await makeWorld();
    const id = complaint(w);
    expect(() => classifyAndRead(w.db, w.controller, id, classed(), h(1))).toThrow("Your role does not allow this.");
    expect(() => classifyAndRead(w.db, w.approver, id, classed({ history: "x" }), h(1))).toThrow("Please write what its release record");
    expect(line(w, id, 1).class).toBeNull();
    expect(line(w, id, 1).events).toHaveLength(0);
  });
});

describe("CP-10 the findings and their end are one send", () => {
  it("CP-10 every answer and the end go together, and one that is missing leaves nothing behind", async () => {
    const w = await makeWorld();
    const id = complaint(w);
    classifyAndRead(w.db, w.approver, id, classed(), h(1));
    const { cause, ...rest } = FOUND();
    expect(() => sendFindings(w.db, w.controller, id, rest, { at: typed(20), document: null }, h(20))).toThrow(/still needs/);
    expect(line(w, id, 20).complaint.findings).toEqual({});
    sendFindings(w.db, w.controller, id, { ...rest, cause }, { at: "", document: null }, h(24));
    expect(line(w, id, 24)).toMatchObject({ state: "decide" });
    expect(line(w, id, 24).step("report")!.at.slice(0, 16)).toBe(h(24).slice(0, 16));
    expect(() => sendFindings(w.db, w.controller, id, { ...rest, cause }, { at: typed(25), document: null }, h(25))).toThrow(/already finished/);
  });

  it("CP-10 answers that were saved earlier are finished as they stand, and one taken out of the form is taken out", async () => {
    const w = await makeWorld();
    const [one, two] = [complaint(w), complaint(w)];
    for (const id of [one, two]) classifyAndRead(w.db, w.approver, id, classed(), h(1));
    const { saveFindings } = await import("../src/lib/complaint-work.ts");
    for (const id of [one, two]) saveFindings(w.db, w.controller, id, FOUND(), h(10));
    sendFindings(w.db, w.controller, one, FOUND(), { at: typed(12), document: null }, h(12));
    expect(line(w, one, 12).state).toBe("decide");
    expect(() => sendFindings(w.db, w.controller, two, { ...FOUND(), cause: "" }, { at: typed(12), document: null }, h(12))).toThrow(/still needs/);
    expect(line(w, two, 12).complaint.findings.cause).toBe("The blister machine pressed too hard.");
  });
});

describe("CP-10 one decision, and its CAPA with it", () => {
  it("CP-10 the CAPA opens with the problem and the cause of the complaint, and names it as its source", async () => {
    const w = await makeWorld();
    const id = ready(w);
    const { said } = decideWithCapa(w.db, w.approver, id, decision(), capa(w), h(50));
    const [made] = capas(w);
    expect(said).toBe(`The decision is recorded, and ${made!.number} is open. The complainant is now answered.`);
    expect(made).toMatchObject({ title: "Tablets broken in the blister", owner_id: w.dm.id });
    expect(made!.details).toBe("Six of the thirty tablets were in pieces.\n\nRoot cause: The blister machine pressed too hard.");
    expect(made!.touches).toBe("Satocal, 500 mg, batch 2611A");
    expect(capaOf(w.db, made!.id)).toMatchObject({ source: "complaint", source_ref: getRecord(w.db, id)!.number, found_on: cairoDay(T0), priority: "major", priority_reason: "The blister machine broke them." });
    expect(line(w, id, 50)).toMatchObject({ capas: [made!.number], state: "reply" });
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("CP-10 a justified complaint is never decided without saying which CAPA, and what is refused leaves nothing decided", async () => {
    const w = await makeWorld();
    const id = ready(w);
    expect(() => decideWithCapa(w.db, w.approver, id, decision(), capa(w, { how: "" }), h(50))).toThrow(/It needs a CAPA, for .+ Please say how/);
    expect(() => decideWithCapa(w.db, w.approver, id, decision(), capa(w, { ownerId: 0 }), h(50))).toThrow();
    expect(() => decideWithCapa(w.db, w.approver, id, decision(), capa(w, { how: "covered", capa: "CAPA-2026-099" }), h(50))).toThrow(/number of a CAPA in the log/);
    expect(line(w, id, 50)).toMatchObject({ decision: null, state: "decide" });
    expect(capas(w)).toHaveLength(0);
    // Whoever is not a Quality Approver decides nothing on this way either.
    expect(() => decideWithCapa(w.db, w.controller, id, decision(), capa(w), h(50))).toThrow("Your role does not allow this.");
  });

  it("CP-10 CA-02 a CAPA that looks like it is read before the decision: one that was not shown stops it, and nothing is said in the name of whoever signs", async () => {
    const w = await makeWorld();
    const id = ready(w);
    const like = getRecord(w.db, openCapa(w.db, w.controller, {
      title: "Tablets broken in the carton", details: "A carton was dropped in the store.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "complaint", sourceRef: "An earlier complaint", foundOn: "2026-12-10", priority: "major", priorityReason: "It may come back.", number: "", psmfNote: false, different: false,
    }, "2026-12-14"))!.number;
    expect(() => decideWithCapa(w.db, w.approver, id, decision(), capa(w), h(50))).toThrow(`This looks like ${like}, Tablets broken in the carton.`);
    expect(line(w, id, 50).decision).toBeNull();
    decideWithCapa(w.db, w.approver, id, decision(), capa(w, { alike: [like] }), h(50));
    const made = capas(w).find((c) => c.number !== like)!;
    expect(journalOfRecord(w.db, made.id).at(-1)!.detail).toContain(`Opened as a different problem from ${like}.`);
  });

  it("CP-10 an open CAPA may cover it, Quality may open it afterwards, and one that is not justified needs none", async () => {
    const w = await makeWorld();
    const [covered, later, none] = [ready(w), ready(w, { product: "Satovit", batch: "77B" }), ready(w, { product: "Satoflam", batch: "88C" })];
    const open = openCapa(w.db, w.controller, {
      title: "Pressure of the blister machine", details: "It presses too hard after its service.", touches: "Line 2", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "complaint", sourceRef: "An earlier complaint", foundOn: "2026-12-10", priority: "major", priorityReason: "Two medicines run on the line.", number: "", psmfNote: false, different: true,
    }, "2026-12-14");
    const number = getRecord(w.db, open)!.number;
    expect(decideWithCapa(w.db, w.approver, covered, decision(), capa(w, { how: "covered", capa: ` ${number.toLowerCase()} ` }), h(50)).said).toBe(`The decision is recorded, and ${number} covers it. The complainant is now answered.`);
    expect(line(w, covered, 50).step("covered")).toMatchObject({ ref: number, detail: "The blister machine broke them." });
    expect(decideWithCapa(w.db, w.approver, later, decision(), capa(w, { how: "later" }), h(50)).said).toMatch(/Quality opens its CAPA/);
    expect(line(w, later, 50).duties.find((d) => d.key === "capa")).toMatchObject({ done: null });
    expect(decideWithCapa(w.db, w.approver, none, decision({ justified: "no", reason: "The pack was dropped after it was sold." }), capa(w, { how: "" }), h(50)).said).toBe("The decision is recorded. The complainant is now answered.");
    expect(line(w, none, 50).capaFor).toBeFalsy();
    expect(capas(w)).toHaveLength(1);
  });
});

describe("CP-10 the answer to the complainant carries the result for the others", () => {
  it("CP-10 both are written with one send, and nothing is written about the others when nothing was said", async () => {
    const w = await makeWorld();
    const [told, alone] = [ready(w), ready(w, { batch: "77B" })];
    for (const id of [told, alone]) {
      decideWithCapa(w.db, w.approver, id, decision(), capa(w, { how: "later" }), h(50));
      const answer = { kind: "replied", at: typed(55), ref: "By telephone", detail: "We replaced the pack, and corrected the machine.", untilOn: "", document: null };
      replyAndShare(w.db, w.controller, id, answer, id === told ? "The manufacturer, by e-mail" : " ", h(55));
    }
    expect(line(w, told, 55).step("shared")).toMatchObject({ detail: "The manufacturer, by e-mail" });
    expect(line(w, alone, 55).step("replied")).toBeTruthy();
    expect(line(w, alone, 55).step("shared")).toBeFalsy();
    // Refused as an answer, nothing says that the others were told.
    const id = ready(w, { batch: "88C" });
    expect(() => replyAndShare(w.db, w.controller, id, { kind: "replied", at: typed(55), ref: "", detail: "Answered.", untilOn: "", document: null }, "The manufacturer", h(55))).toThrow();
    expect(line(w, id, 55).step("shared")).toBeFalsy();
  });

  it("CP-10 the letter to the manufacturer is filled from the complaint, and leaves out who complained and what was told of harm", async () => {
    const w = await makeWorld();
    const id = complaint(w, { safety: "harm", safetyDetail: "Mrs Nadia Fouad felt dizzy.", found: "In Giza" });
    classifyAndRead(w.db, w.approver, id, classed(), h(1));
    const said = asText(makerLetter(line(w, id, 1)));
    expect(said).toContain(getRecord(w.db, id)!.number);
    expect(said).toContain("Satocal, 500 mg, batch 2611A, expiry 06/2028");
    expect(said).toContain("Six of the thirty tablets were in pieces.");
    expect(said).toContain("The review of the batch record and its tests");
    for (const private_ of ["El Nour Pharmacy", "0100 000 0000", "Nadia", "dizzy"]) expect(said).not.toContain(private_);
  });
});

describe("CP-10 the number that was given is the acknowledgement", () => {
  it("CP-10 given before the complaint is opened, it stands on it as the acknowledgement, at the time it was given and by whoever gave it", async () => {
    const w = await makeWorld();
    const p = report(w, w.rep);
    handNumber(w.db, w.rep, p.number, h(0));
    expect(handedOf(w.db, p.id)).toMatchObject({ at: h(0), by_id: w.rep.id });
    const r = sort(w, p);
    const ack = line(w, r.id, 2).step("ack")!;
    expect(ack).toMatchObject({ by: "Ahmed Samir", detail: `They were given the number ${p.number}.` });
    expect(cairoMinute(ack.at)).toBe(typed(0));
    expect(line(w, r.id, 2).duties.find((d) => d.key === "ack")).toMatchObject({ late: false });
    expect(todoFor(w.db, w.fresh(w.controller), cairoDay(h(2)), h(2)).some((t) => /acknowledge/i.test(t.title) && t.href.includes(r.number))).toBe(false);
    expect(journalOfRecord(w.db, r.id).some((e) => e.comment === "Receipt acknowledged to the complainant" && e.by_name === "Ahmed Samir")).toBe(true);
    expect(auditActions(w.db)).toContain("Number given to the complainant");
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("CP-10 given after it is opened, it stands there too, once, and only whoever sent the report writes it", async () => {
    const w = await makeWorld();
    const p = report(w, w.rep);
    const r = sort(w, p);
    expect(line(w, r.id, 2).step("ack")).toBeFalsy();
    expect(() => handNumber(w.db, w.controller, p.number, h(3))).toThrow("Only whoever sent the report writes that.");
    expect(() => handNumber(w.db, w.rep2, p.number, h(3))).toThrow();
    handNumber(w.db, w.rep, p.number, h(3));
    handNumber(w.db, w.rep, p.number, h(4));
    expect(line(w, r.id, 4).events.filter((e) => e.kind === "ack")).toHaveLength(1);
    expect(handedOf(w.db, p.id)!.at).toBe(h(3));
    // Written by hand first, the number that is given afterwards adds no second acknowledgement.
    const q = report(w, w.rep, "Two tablets of the strip were broken.");
    const s = sort(w, q);
    recordStep(w.db, w.controller, s.id, { kind: "ack", at: typed(3), ref: "", detail: "By telephone.", untilOn: "", document: null }, h(3));
    handNumber(w.db, w.rep, q.number, h(5));
    expect(line(w, s.id, 5).events.filter((e) => e.kind === "ack")).toHaveLength(1);
  });

  it("CP-10 a report kept with an earlier one acknowledges nothing to the first person, and other records take no acknowledgement", async () => {
    const w = await makeWorld();
    const [first, second] = [report(w, w.rep), report(w, w.rep, "Another pharmacy found the same open foil.")];
    const r = sort(w, first);
    sort(w, second, { way: "joined", joined: first.number, words: "The same foil of the same batch." });
    handNumber(w.db, w.rep, second.number, h(3));
    expect(handedOf(w.db, second.id)).not.toBeNull();
    expect(line(w, r.id, 3).step("ack")).toBeFalsy();
    const p = report(w, w.rep, "The store door was left open all night.");
    handNumber(w.db, w.rep, p.number, h(1));
    expect(sort(w, p, { way: "deviation" })).toMatchObject({ kind: "deviation" });
  });

  it("CP-10 a person who left since stops nobody from sorting the report", async () => {
    const w = await makeWorld();
    const p = report(w, w.rep);
    handNumber(w.db, w.rep, p.number, h(0));
    w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(w.rep.id);
    const r = sort(w, p);
    expect(line(w, r.id, 2).step("ack")).toBeFalsy();
    // Somebody who only reads now, as an inspector does, writes nothing either, and stops nobody.
    const q = report(w, w.rep2);
    handNumber(w.db, w.rep2, q.number, h(0));
    grantRole(w.db, w.admin, w.rep2.id, "inspector", "They only read from now on.");
    const s = sort(w, q);
    expect(line(w, s.id, 2).step("ack")).toBeFalsy();
  });

  it("CP-10 the store keeps when it was given, takes it from nobody but its sender, and never lets go of it", async () => {
    const w = await makeWorld();
    const p = report(w, w.rep);
    const put = (by: number) => w.db.prepare("INSERT INTO report_handed (report_id, at, by_id) VALUES (?, ?, ?)").run(p.id, h(1), by);
    expect(() => put(w.controller.id)).toThrow(/Only whoever sent the report/);
    put(w.rep.id);
    expect(() => w.db.prepare("INSERT OR REPLACE INTO report_handed (report_id, at, by_id) VALUES (?, ?, ?)").run(p.id, h(9), w.rep.id)).toThrow(/once/);
    expect(() => w.db.prepare("UPDATE report_handed SET at = ?").run(h(2))).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM report_handed").run()).toThrow(/never deleted/);
  });
});
