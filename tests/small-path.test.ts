import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { capaOf } from "../src/lib/capa.ts";
import { AREAS, ASKED_FOR, changeLine, proposeChange, type Area, type ChangeInput } from "../src/lib/change-control.ts";
import { dvLine, repeatsAsked, type DvLine } from "../src/lib/deviation.ts";
import { classify, openDeviation, recordStep, type DeviationInput } from "../src/lib/deviation-work.ts";
import { ncLine, quantitiesAgree } from "../src/lib/nonconformance.ts";
import { closeReport, openReport, recordStep as ncStep, type ReportInput } from "../src/lib/nonconformance-work.ts";
import { getRecord, journalOfRecord } from "../src/lib/quality-record.ts";
import { causeAtSource, recordsLike } from "../src/lib/record-knows.ts";
import { asText, authorityNotice, closingSummary } from "../src/lib/record-summary.ts";
import { askedBack, decideMinor, decideStock, decisionWaits, endChange, isSmall, isSmallStock, sendMinor, sortChange, type DecisionInput, type MinorInput, type StockDecision } from "../src/lib/small-path.ts";
import { addHours, cairoDay, cairoMinute } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import type { User } from "../src/lib/users.ts";
import { makeWorld, storePdf, TODAY, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));

// ── A minor deviation ──

const report = (w: World, over: Partial<DeviationInput> = {}, by: User = w.rep, hours = 0) => openDeviation(w.db, by, {
  planned: false, title: "Store temperature above 25 °C overnight", details: "The data logger in the store read up to 29 °C between 01:00 and 05:00.", department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
  origin: "internal", type: "procedure", foundAt: typed(hours), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The air conditioner was restarted.", registered: "no", maker: "", extRef: "",
  lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "", batches: [], ...over,
}, h(hours));
const dv = (w: World, id: number, hours = 0): DvLine => dvLine(w.db, getRecord(w.db, id)!, h(hours));
const classed = (w: World, id: number, cls = "minor", over: Partial<Parameters<typeof classify>[3]> = {}, hours = 1) =>
  classify(w.db, w.approver, id, { class: cls, reason: "No product left the store.", impact: "None: the stability data cover 30 °C.", others: "Only this store.", falsified: false, safety: false, authority: false, leadId: w.rep2.id, ...over }, h(hours));
const minorInput = (over: Partial<MinorInput> = {}, hours = 2): MinorInput => ({ cause: "The timer was reset by a power cut.", category: "equipment", why: "", correction: "The timer was set again and locked.", at: typed(hours), document: null, checked: false, ...over });
const decision = (over: Partial<DecisionInput> = {}): DecisionInput => ({ outcome: "none", reason: "A one-off power cut, and the timer is locked now.", capa: "", capaOwnerId: 0, same: "", sameWhy: "", ...over });
const check = (w: World, id: number, hours: number, by: User = w.controller) => recordStep(w.db, by, id, { kind: "checked", at: typed(hours), ref: "", detail: "The report is complete.", document: null }, h(hours));
/** Reported, classified as minor, and sent on its one form. */
function sent(w: World, over: Partial<MinorInput> = {}, by: User = w.rep2, hours = 0) {
  const id = report(w, {}, w.rep, hours);
  classed(w, id, "minor", {}, hours + 1);
  sendMinor(w.db, by, id, minorInput(over, hours + 2), h(hours + 2));
  return id;
}

describe("DV-14 a minor deviation is written once and decided once", () => {
  it("DV-14 one form carries the cause, the correction and the end of the investigation, and the lead is asked nothing more", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id);
    expect(isSmall(dv(w, id))).toBe(true);
    expect(sendMinor(w.db, w.rep2, id, minorInput(), h(2))).toEqual({ checked: false });
    const r = dv(w, id, 2);
    expect(r.dev.investigation).toMatchObject({ cause: "The timer was reset by a power cut.", category: "equipment", correction: "The timer was set again and locked." });
    expect(["corrected", "report"].map((k) => !!r.step(k as "report"))).toEqual([true, true]);
    expect(r.duties.filter((d) => !d.done).map((d) => [d.key, d.part])).toEqual([["checked", "quality"]]);
    expect(() => sendMinor(w.db, w.rep2, id, minorInput(), h(3))).toThrow("It was sent already");
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("DV-14 when a person of Quality sends it, the check of QAS006 goes with it, and only when they say that they checked", async () => {
    const w = await makeWorld();
    const mine = sent(w, { checked: true }, w.controller);
    expect(dv(w, mine, 2).step("checked")).toMatchObject({ by_id: w.controller.id });
    // Somebody outside Quality cannot check their own report by ticking a box, and a box left empty checks nothing.
    expect(dv(w, sent(w, { checked: true }, w.rep2, 10), 12).step("checked")).toBeUndefined();
    expect(dv(w, sent(w, { checked: false }, w.controller, 20), 22).step("checked")).toBeUndefined();
  });

  it("DV-14 nothing of a refused form is kept", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id);
    expect(() => sendMinor(w.db, w.rep2, id, minorInput({ category: "people", why: "" }), h(2))).toThrow();
    expect(dv(w, id, 2).dev.investigation.cause ?? "").toBe("");
    expect(dv(w, id, 2).step("corrected")).toBeUndefined();
  });

  it("DV-14 a major one never takes the small path", async () => {
    const w = await makeWorld();
    const id = report(w);
    classed(w, id, "major");
    expect(() => sendMinor(w.db, w.rep2, id, minorInput(), h(2))).toThrow("Only a minor deviation");
    expect(() => decideMinor(w.db, w.approver, id, decision(), h(3))).toThrow("Only a minor deviation");
  });

  it("DV-14 one decision settles the CAPA and closes it: none, one that is open, or a new one with nothing typed twice", async () => {
    const w = await makeWorld();
    const none = sent(w);
    expect(decisionWaits(dv(w, none, 2)).length).toBe(1);
    expect(() => decideMinor(w.db, w.approver, none, decision(), h(3))).toThrow("Still missing");
    check(w, none, 3);
    expect(dv(w, none, 3).duties.filter((d) => !d.done).map((d) => [d.key, d.part])).toEqual([["capa", "approver"]]);
    expect(() => decideMinor(w.db, w.approver, none, decision({ reason: "" }), h(4))).toThrow("why no CAPA is needed");
    decideMinor(w.db, w.approver, none, decision(), h(4));
    expect(getRecord(w.db, none)).toMatchObject({ state: "closed", conclusion: "No CAPA is needed: A one-off power cut, and the timer is locked now." });

    const opens = sent(w, { category: "procedure" }, w.rep2, 10);
    check(w, opens, 13);
    const { said } = decideMinor(w.db, w.approver, opens, decision({ outcome: "capa", capaOwnerId: w.dm.id, reason: "It can come back at the next power cut." }), h(14));
    expect(said).toContain("CAPA-2026-001");
    const capa = w.db.prepare("SELECT id FROM qa_records WHERE number = 'CAPA-2026-001'").get() as { id: number };
    expect(capaOf(w.db, capa.id)).toMatchObject({ source: "deviation", source_ref: getRecord(w.db, opens)!.number, priority: "minor", priority_reason: "It can come back at the next power cut." });
    expect(getRecord(w.db, capa.id)!.details).toContain("Root cause: The timer was reset by a power cut.");

    // CA-02: the next one looks like it, so it is read before the decision, and only then called a different problem.
    const alike = sent(w, { category: "people", why: "The form is unclear." }, w.rep2, 15);
    check(w, alike, 18);
    const open = (shown: string[]) => decideMinor(w.db, w.approver, alike, decision({ outcome: "capa", capaOwnerId: w.dm.id, reason: "It is another cause.", alike: shown }), h(19));
    expect(() => open([])).toThrow("This looks like CAPA-2026-001, Store temperature above 25 °C overnight.");
    expect(getRecord(w.db, alike)!.state).not.toBe("closed");
    expect(open(["CAPA-2026-001"]).said).toContain("CAPA-2026-002");

    const covered = sent(w, { category: "environment" }, w.rep2, 20);
    check(w, covered, 23);
    expect(() => decideMinor(w.db, w.approver, covered, decision({ outcome: "covered", capa: "CAPA-2026-009" }), h(24))).toThrow();
    expect(getRecord(w.db, covered)!.state).not.toBe("closed");
    decideMinor(w.db, w.approver, covered, decision({ outcome: "covered", capa: "capa-2026-001", reason: "The same timer." }), h(24));
    expect(getRecord(w.db, covered)).toMatchObject({ state: "closed", conclusion: "CAPA-2026-001 covers it: The same timer." });
  });

  it("DV-14 whoever checked it, and whoever owns it, never decides it", async () => {
    const w = await makeWorld();
    const id = sent(w);
    check(w, id, 3, w.approver);
    expect(() => decideMinor(w.db, w.approver, id, decision(), h(4))).toThrow(/checked it/);
    // Refused as one: not even the word that it needs no CAPA is kept.
    expect(dv(w, id, 4).step("no_capa")).toBeUndefined();
    expect(getRecord(w.db, id)!.state).not.toBe("closed");
    expect(() => decideMinor(w.db, w.controller, id, decision(), h(4))).toThrow();
  });

  it("DV-14 it goes back with one question, opens for whoever wrote it, and keeps what was written", async () => {
    const w = await makeWorld();
    const id = sent(w);
    check(w, id, 3);
    expect(() => decideMinor(w.db, w.approver, id, decision({ outcome: "back", reason: "" }), h(4))).toThrow();
    decideMinor(w.db, w.approver, id, decision({ outcome: "back", reason: "Was the second store checked as well?" }), h(4));
    const r = dv(w, id, 4);
    expect(askedBack(r)).toMatchObject({ words: "Was the second store checked as well?", by: "Youssef Kamal" });
    expect(r.dev.investigation.cause).toBe("The timer was reset by a power cut.");
    expect([r.step("report"), r.step("checked"), r.state]).toEqual([undefined, undefined, "investigate"]);
    sendMinor(w.db, w.rep2, id, minorInput({ cause: "The timer was reset by a power cut, in both stores." }, 5), h(5));
    expect(askedBack(dv(w, id, 5))).toBeNull();
    expect(journalOfRecord(w.db, id).some((j) => j.comment === "Sent back with a question")).toBe(true);
  });

  it("DV-14 AEGIS counts the repeats by itself, and the approver says whether the cause is the same: a repeat is raised to major", async () => {
    const w = await makeWorld();
    const first = sent(w);
    check(w, first, 3);
    decideMinor(w.db, w.approver, first, decision(), h(4));
    const again = sent(w, {}, w.rep2, 24);
    const number = getRecord(w.db, first)!.number;
    expect(repeatsAsked(dv(w, again, 26))).toEqual([number]);
    check(w, again, 27);
    expect(() => decideMinor(w.db, w.approver, again, decision(), h(28))).toThrow(`the same cause as ${number}`);
    const { said } = decideMinor(w.db, w.approver, again, decision({ same: "yes", sameWhy: "The same timer, after another power cut." }), h(28));
    expect(said).toContain("raised to major");
    expect(dv(w, again, 28)).toMatchObject({ class: { class: "major" } });
    expect(getRecord(w.db, again)!.state).not.toBe("closed");
    expect(dv(w, again, 28).dev.investigation.repeat).toContain(number);

    const other = sent(w, {}, w.rep2, 48);
    check(w, other, 51);
    expect(() => decideMinor(w.db, w.approver, other, decision({ same: "no", sameWhy: "" }), h(52))).toThrow("how the cause differs");
    decideMinor(w.db, w.approver, other, decision({ same: "no", sameWhy: "This one was a door left open." }), h(52));
    expect(getRecord(w.db, other)!.state).toBe("closed");
    expect(dv(w, other, 52).repeatAnswers[0]).toMatchObject({ same: 0, reason: "This one was a door left open.", by: "Youssef Kamal" });
    expect(() => w.db.prepare("UPDATE dv_repeats SET same = 1").run()).toThrow(/never changed/);
    expect(() => w.db.prepare("INSERT INTO dv_repeats (record_id, earlier, same, reason, at, by_id) VALUES (?, 'DEV-2026-001', 0, 'Another cause.', ?, ?)").run(again, h(53), w.rep2.id)).toThrow(/Quality Approver/);
  });
});

// ── A small quantity that is not for sale ──

const stock = (w: World, over: Partial<ReportInput> = {}, hours = 0) => openReport(w.db, w.rep, {
  stage: "storage", product: "Satocal", strength: "500 mg", maker: "EGPI", failed: "Twelve packs were crushed by a fallen pallet.", against: "Packaging", placed: "damaged", releaseNumber: "", links: "",
  foundAt: typed(hours), title: "Crushed packs in the store", ownerId: w.controller.id, number: "", ownRef: "", issueId: null, stock: [{ batch: "2612A", quantity: "12", unit: "packs", expiry: "11/2028" }], ...over,
}, h(hours));
const nc = (w: World, id: number, hours = 0) => ncLine(w.db, getRecord(w.db, id)!, h(hours));
const stockDecision = (over: Partial<StockDecision> = {}): StockDecision => ({
  risk: "None to patients: the packs never left the store.", cause: "The pallet was stacked too high.", evidence: "The packs, and the photograph of the pallet.", disposition: "destroy", reason: "They cannot be sold.", needs: "none", capa: "", capaWhy: "A one-off: the height is marked now.", ...over,
});
const ncDo = (w: World, id: number, kind: string, hours: number, by: User = w.rep, over: Partial<Parameters<typeof ncStep>[3]> = {}) =>
  ncStep(w.db, by, id, { kind, at: typed(hours), ref: "EDA 77", detail: "As the record says.", document: kind === "done" ? { title: `Record ${hours}`, sha256: storePdf(w, `done ${hours}`) } : null, ...over }, h(hours));

describe("RL-13 a small quantity is decided at once, and its quantities agree by themselves", () => {
  it("RL-13 one decision: the risk, the cause, what happens to the stock, and its CAPA", async () => {
    const w = await makeWorld();
    const id = stock(w);
    expect(isSmallStock(nc(w, id))).toBe(true);
    expect(() => decideStock(w.db, w.controller, id, stockDecision(), h(1))).toThrow();
    expect(() => decideStock(w.db, w.approver, id, stockDecision({ capaWhy: "" }), h(1))).toThrow();
    expect(nc(w, id, 1).report.assessed_at).toBeNull();
    decideStock(w.db, w.approver, id, stockDecision(), h(1));
    expect(nc(w, id, 1)).toMatchObject({ state: "disposal", capaSettled: true, disposition: { disposition: "destroy" }, report: { risk: "None to patients: the packs never left the store." } });
    expect(() => decideStock(w.db, w.approver, id, stockDecision(), h(2))).toThrow("in its own parts");
  });

  it("RL-13 what may be falsified, comes from a recall or failed at release takes the long way", async () => {
    const w = await makeWorld();
    const id = stock(w, { stage: "falsified", placed: "locked", failed: "The hologram is missing and the print is blurred." });
    expect(isSmallStock(nc(w, id))).toBe(false);
    expect(() => decideStock(w.db, w.approver, id, stockDecision({ disposition: "authority" }), h(1))).toThrow("in its own parts");
  });

  it("RL-13 equal quantities are reconciled by the count, and signed by whoever closes it", async () => {
    const w = await makeWorld();
    const id = stock(w);
    decideStock(w.db, w.approver, id, stockDecision(), h(1));
    ncDo(w, id, "set_apart", 2);
    ncDo(w, id, "applied", 2);
    const row = nc(w, id, 2).stock[0].id;
    for (const wrong of ["", "twelve", "-1", "1.5"]) expect(() => ncDo(w, id, "done", 3, w.rep, { quantities: { [row]: wrong } }), wrong).toThrow("as a whole number");
    ncDo(w, id, "done", 3, w.rep, { quantities: { [row]: "12" } });
    expect(quantitiesAgree(nc(w, id, 3))).toBe(true);
    expect(nc(w, id, 3).duties.find((d) => d.key === "reconciled")?.done).toBeTruthy();
    closeReport(w.db, w.approver, id, "Destroyed through the Authority.", h(4));
    expect(nc(w, id, 4).step("reconciled")).toMatchObject({ by: "Youssef Kamal", detail: "Counted by AEGIS: batch 2612A, 12 set apart and 12 carried out." });
  });

  it("RL-13 a difference is never closed in silence: a Quality Approver says why", async () => {
    const w = await makeWorld();
    const id = stock(w);
    decideStock(w.db, w.approver, id, stockDecision(), h(1));
    ncDo(w, id, "set_apart", 2);
    ncDo(w, id, "applied", 2);
    ncDo(w, id, "done", 3, w.rep, { quantities: { [nc(w, id, 2).stock[0].id]: "11" } });
    expect(nc(w, id, 3).duties.find((d) => d.key === "reconciled")).toMatchObject({ done: null, what: "Reconcile the quantities: batch 2612A, 12 set apart and 11 carried out" });
    expect(() => closeReport(w.db, w.approver, id, "Destroyed.", h(4))).toThrow("Reconcile the quantities");
    ncDo(w, id, "reconciled", 4, w.approver, { detail: "One pack was kept as a sample." });
    closeReport(w.db, w.approver, id, "Destroyed; one pack is kept.", h(5));
    expect(getRecord(w.db, id)!.state).toBe("closed");
    expect(() => w.db.prepare("UPDATE nc_carried SET quantity = 12").run()).toThrow(/never changed/);
  });
});

// ── A change ──

const change = (w: World, over: Partial<ChangeInput> = {}) => proposeChange(w.db, w.rep, {
  title: "Delivery notes checked on a tablet", details: "The store keeper ticks each line on a tablet.", touches: "The delivery note, WHS003", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
  type: "process", todayIs: "Each line is ticked on paper.", reason: "Paper notes are lost.", external: false, wantedOn: "", number: "", ...over,
}, TODAY);
const nobody = Object.fromEntries((Object.keys(AREAS) as Area[]).map((a) => [a, null])) as Record<Area, number | null>;

describe("CC-11 a change is sorted at once", () => {
  it("CC-11 that it is a change, its class and who it touches are one answer, of a Quality Approver", async () => {
    const w = await makeWorld();
    const id = change(w);
    expect(getRecord(w.db, id)!.state).toBe("screen");
    const asked = { ...nobody, ...Object.fromEntries(ASKED_FOR.process.map((a) => [a, w.author.id])), documents: w.author.id };
    expect(() => sortChange(w.db, w.approver, id, { class: "minor", reason: "One shelf in one room.", asked: { ...nobody, documents: w.author.id } }, TODAY)).toThrow("somebody always assesses");
    expect(() => sortChange(w.db, w.controller, id, { class: "minor", reason: "One shelf in one room.", asked }, TODAY)).toThrow();
    expect(() => sortChange(w.db, w.approver, id, { class: "", reason: "One shelf in one room.", asked }, TODAY)).toThrow();
    // Refused as one: it is not screened either.
    expect(getRecord(w.db, id)!.state).toBe("screen");
    sortChange(w.db, w.approver, id, { class: "minor", reason: "One shelf in one room.", asked }, TODAY);
    expect(getRecord(w.db, id)!.state).toBe("assess");
    expect(changeLine(w.db, getRecord(w.db, id)!, TODAY).areas.some((a) => a.area === "documents" && a.assessor_id === w.author.id)).toBe(true);
    expect(() => endChange(w.db, w.approver, id, "It worked.", TODAY)).toThrow();
  });
});

// ── What a record knows, and what it says ──

describe("QR-01 what a record knows and says", () => {
  it("QR-01 other records of the same batch or medicine are shown, and only those the reader may open", async () => {
    const w = await makeWorld();
    const id = report(w, { batches: [{ product: "Satocal", batch: "2612A", quantity: "", expiry: "" }] });
    const other = stock(w);
    const like = (u: User) => recordsLike(w.db, u, { id }, [{ product: "Satocal", batch: "2612A" }], TODAY).map((x) => x.number);
    expect(like(w.controller)).toEqual([getRecord(w.db, other)!.number]);
    // The person who leads this deviation has no part in the other record, so never reads that it exists.
    expect(like(w.rep2)).toEqual([]);
    expect(like(w.rep)).toEqual([getRecord(w.db, other)!.number]);
  });

  it("QR-01 the plan of a CAPA starts from the cause its source found, for who may read that source", async () => {
    const w = await makeWorld();
    const id = sent(w);
    const number = getRecord(w.db, id)!.number;
    const from = (u: User, ref = `${number}, and the log`) => causeAtSource(w.db, u, { source: "deviation", source_ref: ref });
    expect(from(w.controller)).toMatchObject({ number, cause: "The timer was reset by a power cut.", category: "equipment" });
    expect(from(w.rep2)?.cause).toBe("The timer was reset by a power cut.");
    expect(from(w.dm)).toBeNull();
    expect(from(w.controller, "DEV-2026-099")).toBeNull();
    expect(from(w.controller, "A paper of 2025")).toBeNull();
  });

  it("QR-01 the notice to the Authority is filled from the record, and names nobody who complained", async () => {
    const w = await makeWorld();
    const id = report(w, { batches: [{ product: "Satocal", batch: "2612A", quantity: "40 packs", expiry: "11/2028" }] });
    classed(w, id, "critical", { authority: true });
    const text = asText(authorityNotice(dv(w, id, 1)));
    for (const said of ["DEV-2026-001", "29 °C", "Satocal, batch 2612A, expiry 11/2028, 40 packs", "Critical. No product left the store.", "It is being investigated"]) expect(text).toContain(said);
    expect(text).not.toContain("Ahmed Samir");
  });

  it("QR-01 whoever closes it reads the summary: why, what was done and how long it took", async () => {
    const w = await makeWorld();
    const id = sent(w);
    check(w, id, 3);
    const said = Object.fromEntries(closingSummary(dv(w, id, 75), h(75)));
    expect(said).toMatchObject({ "The cause": "The timer was reset by a power cut.", "What was done about it": "The timer was set again and locked." });
    expect(said["How long it took"]).toContain("3 days, since 14 Dec 2026");
  });

  it("QR-01 a Quality Approver has what is owed to the Authority from the day before its last one, and is told on the day", async () => {
    const w = await makeWorld();
    const id = report(w, { batches: [] });
    classed(w, id, "critical", { authority: true });
    const due = cairoDay(dv(w, id, 1).duties.find((d) => d.key === "authority")!.due!);
    const mine = (day: string) => todoFor(w.db, w.approver, day).find((i) => i.key === `to-authority:dv:${id}:authority`);
    const days = (n: number) => cairoDay(addHours(`${due}T10:00:00.000Z`, 24 * n));
    expect(mine(days(-2))).toBeUndefined();
    expect(mine(days(-1))).toMatchObject({ group: "incoming", authority: true, due, detail: expect.stringContaining("Tomorrow is its last day at the Authority") });
    expect(mine(due)?.detail).toContain("Today is its last day at the Authority");
    expect(mine(days(1))?.detail).toContain("has passed");
    // Whoever approves nothing is not told of it twice.
    expect(todoFor(w.db, w.rep2, due).some((i) => i.key.startsWith("to-authority"))).toBe(false);
    recordStep(w.db, w.controller, id, { kind: "authority", at: typed(2), ref: "EDA 2026/771", detail: "Sent.", document: null }, h(2));
    expect(mine(due)).toBeUndefined();
  });
});

