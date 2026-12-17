import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { searchAudit, verifyChain } from "../src/lib/audit.ts";
import {
  addAuditor, addProcesses, approvePlan, areas, auditedBy, auditors, auditsOfPlan, changesOf, choices, figuresOf, lastAuditOf, moveAudit, openFindingsOf, planMissing, planOf, processesLeft, programmeDuties, rateArea, ratingsOf, removeAuditor, retireArea, saveArea, savePlanText, saveTraining,
  startPlan, summaryOf, uncovered, writeSummary, type RatingInput,
} from "../src/lib/audit-plan.ts";
import {
  auditLine, closeMissing, findingState, findingStops, GRADES, isMine, keptUntil, lastReview, listAudits, listFindings, mayAnswer, noticeDue, openingMissing, readsFindings, readsPrepared, reviewDue, reviewOf, stageOf, stepOpen, STEPS, type AuditLine, type Grade, type StepKind,
} from "../src/lib/audit-record.ts";
import {
  addFinding, answerFinding, approveReport, closeAudit, closeFinding, confirmIndependent, coverByCapa, editFinding, finishReport, INDEPENDENT, joinAudit, leaveAudit, mayCheck, openAudit, recordStep, returnReport, reviewLog, savePreparation, saveReport, strikeFinding, strikeStep, withdrawAudit,
  type AuditInput, type PrepareInput, type StepInput,
} from "../src/lib/audit-work.ts";
import { cancelCapa, openCapa } from "../src/lib/capa.ts";
import { changeOwner, evidenceOf, getRecord, journalOfRecord, listRecords, recordByNumber, seenRecord, weightOf } from "../src/lib/quality-record.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addCairoDays, addHours, cairoDay, cairoMinute, workingDaysBefore } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import type { User } from "../src/lib/users.ts";
import { beforeSchema14, makeWorld, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));
/** 10:00 in Cairo on another day. */
const on = (day: string) => addCairoDays(T0, (Date.parse(day) - Date.parse(TODAY)) / 86_400_000);

const area = (w: World, name: string) => areas(w.db).find((a) => a.name === name)!.id;
const auditor = (w: World, name: string) => auditors(w.db).find((a) => a.name === name)!.id;
const line = (w: World, id: number, hours = 0): AuditLine => auditLine(w.db, getRecord(w.db, id)!, h(hours));
const state = (w: World, id: number, hours = 0) => line(w, id, hours).state;
const duty = (w: World, id: number, key: string, hours = 0) => line(w, id, hours).duties.find((d) => d.key === key);
const keys = (w: World, id: number, hours = 0) => line(w, id, hours).duties.filter((d) => !d.done).map((d) => d.key);
const numberOf = (w: World, id: number) => getRecord(w.db, id)!.number;

/** The twenty processes, a third party, two auditors of ours and one from outside. */
async function makeProgramme(): Promise<World> {
  const w = await makeWorld();
  addProcesses(w.db, w.controller, T0);
  saveArea(w.db, w.controller, null, { name: "Delta Pharma", kind: "third", department: "", pv: false }, "", T0);
  for (const u of [w.author, w.dm]) addAuditor(w.db, w.controller, { userId: u.id, name: "", firm: "", training: "QAS011 and audit technique, 2 December 2026." }, T0);
  addAuditor(w.db, w.controller, { userId: 0, name: "Karim Fouad", firm: "Audit House", training: "Lead auditor certificate, 2024." }, T0);
  return w;
}
const PREPARED = { risks: "Records written late.", sampling: "Ten records of the last year.", agenda: "09:00 opening, 15:00 closing.", checklist: "Is each record complete, and in time?" };
const auditInput = (w: World, over: Partial<AuditInput> = {}): AuditInput => ({
  type: "for_cause", areaId: area(w, "Storage and distribution (the store)"), year: 0, month: 0, followsId: 0, cause: "Two complaints about warm stock in one month.", objectives: "To see whether the store keeps its temperature.", criteria: "GSDP section 15; the store procedures.",
  leadId: auditor(w, "Laila Mansour"), ownerId: 0, auditeeId: w.rep2.id, contact: "", startsOn: "2026-12-16", endsOn: "", number: "", ownRef: "", issueId: null, reason: "", ...over,
});
const start = (w: World, over: Partial<AuditInput> = {}, now = T0, by: User = w.controller) => openAudit(w.db, by, auditInput(w, over), now);
const prepareInput = (w: World, id: number, over: Partial<PrepareInput> = {}): PrepareInput => {
  const a = line(w, id).audit;
  return { objectives: a.objectives, criteria: a.criteria, auditeeId: a.auditee_id ?? 0, contact: a.contact, startsOn: a.starts_on ?? "", endsOn: a.ends_on ?? "", ...PREPARED, ...over };
};
const prepare = (w: World, id: number, over: Partial<PrepareInput> = {}, hours = 1, by: User = w.controller, reason = "") => savePreparation(w.db, by, id, prepareInput(w, id, over), reason, h(hours));
const step = (w: World, id: number, kind: StepKind, hours: number, over: Partial<StepInput> = {}, by: User = w.controller) =>
  recordStep(w.db, by, id, { kind, at: typed(hours), ref: STEPS[kind].ref ? "Letter 118" : "", detail: STEPS[kind].asks ? "As the record says." : "", findingId: 0, document: null, ...over }, h(hours));
const finding = (w: World, id: number, grade: Grade, hours = 50, over: Record<string, string> = {}) =>
  addFinding(w.db, w.controller, id, { grade, text: `A ${grade} gap in the records.`, evidence: "Record 12 of 3 December, read with the storekeeper.", requirement: "GSDP 15.2", disagreed: "", at: typed(hours), ...over }, h(hours));
const report = (w: World, id: number, hours = 56) => {
  saveReport(w.db, w.controller, id, { sampled: `Ten records of 2026 and two freezers, as of hour ${hours}.`, outcome: "The store follows its procedures, with the gaps below." }, h(hours));
  finishReport(w.db, w.controller, id, { at: typed(hours), ref: "EDA 44/2026", untilOn: "2027-01-20", document: null }, h(hours));
};
const capa = (w: World, ref: string, over: Partial<Parameters<typeof openCapa>[2]> = {}) => openCapa(w.db, w.controller, {
  title: "Warm stock", details: "Found by an audit, and put right here.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.rep2.id, issueId: null, source: "internal_audit", sourceRef: ref, foundOn: TODAY, priority: "major", priorityReason: "The audit graded it so.", number: "", psmfNote: false, different: true, ...over,
}, TODAY);
/** Puts a CAPA at its end, as its own module does after the check of its effect. */
const endCapa = (w: World, id: number) => {
  w.db.exec("DROP TRIGGER IF EXISTS qa_records_capa_done");
  for (const t of w.db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'qa_records' AND sql LIKE '%''capa''%closed%'").all() as { name: string; sql: string }[]) w.db.exec(`DROP TRIGGER ${t.name}`);
  w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'It worked.' WHERE id = ?").run(h(90), cairoDay(h(90)), w.approver.id, id);
};

/** A for-cause audit at each of its stages: opened on the second day, closed the same afternoon. */
function begun(w: World, over: Partial<AuditInput> = {}) {
  const id = start(w, over);
  prepare(w, id);
  confirmIndependent(w.db, w.dm, id, line(w, id).team[0].id, "", null, h(1));
  step(w, id, "notice", 2);
  step(w, id, "opening", 47);
  return id;
}
function held(w: World, grades: Grade[], over: Partial<AuditInput> = {}) {
  const id = begun(w, over);
  for (const g of grades) {
    const f = finding(w, id, g);
    if (g === "critical") step(w, id, "critical_told", 51, { findingId: f });
  }
  step(w, id, "closing", 54);
  return id;
}
function sent(w: World, grades: Grade[], over: Partial<AuditInput> = {}) {
  const id = held(w, grades, over);
  report(w, id);
  approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
  step(w, id, "sent", 58);
  return id;
}
const answered = (w: World, id: number, hours = 60, by: User = w.rep2) => {
  for (const f of line(w, id).standing) answerFinding(w.db, by, id, f.id, { cause: "Nobody looked at the thermometer at weekends.", impact: "Every weekend since June.", at: typed(hours) }, "", h(hours));
};
const findingIds = (w: World, id: number) => line(w, id).standing.map((f) => f.id);

const rating = (over: Partial<RatingInput> = {}): RatingInput => ({ level: "low", why: "Stable, with no change since.", lastOn: "", openFindings: "", year: 2029, ...over });
const planned = (w: World, over: Partial<AuditInput> = {}, now = T0, by: User = w.controller) => start(w, { type: "planned", areaId: area(w, "Pharmacovigilance"), year: 2027, month: 3, cause: "", auditeeId: w.reviewer.id, startsOn: "", ...over }, now, by);
/** A plan of 2027, with every area rated and one audit of pharmacovigilance in March. */
function writtenPlan(w: World) {
  startPlan(w.db, w.controller, 2027, T0);
  savePlanText(w.db, w.controller, 2027, { strategy: "Pharmacovigilance every year, the rest by 2029.", room: "Two weeks in June and two in November.", qppv: "The QPPV asked for March, by e-mail of 10 December." }, T0);
  for (const a of areas(w.db)) rateArea(w.db, w.controller, 2027, a.id, a.pv ? rating({ level: "high", why: "Patients depend on it.", year: 2027 }) : rating(), T0);
  return planned(w);
}
const signed = { ceo: "Amr Adel", ceoOn: TODAY };

describe("AU-01 the approved auditors", () => {
  it("AU-01 Quality keeps the list: ours by their account, others with their firm, and each with their training", async () => {
    const w = await makeProgramme();
    expect(auditors(w.db).map((a) => [a.name, a.firm])).toEqual([["Dina Lotfy", ""], ["Laila Mansour", ""], ["Karim Fouad", "Audit House"]]);
    expect(() => addAuditor(w.db, w.rep, { userId: w.rep2.id, name: "", firm: "", training: "QAS011." }, T0)).toThrow();
    expect(() => addAuditor(w.db, w.controller, { userId: w.author.id, name: "", firm: "", training: "QAS011." }, T0)).toThrow("Dina Lotfy is already in the list.");
    expect(() => addAuditor(w.db, w.controller, { userId: w.inspector.id, name: "", firm: "", training: "QAS011." }, T0)).toThrow("not an Inspector");
    expect(() => addAuditor(w.db, w.controller, { userId: 0, name: "Hoda Saad", firm: "", training: "QAS011." }, T0)).toThrow("the firm");
    expect(() => addAuditor(w.db, w.controller, { userId: w.rep.id, name: "", firm: "", training: "" }, T0)).toThrow("how they were trained");
    saveTraining(w.db, w.controller, auditor(w, "Dina Lotfy"), "QAS011 again, 10 December 2026.", h(1));
    expect(auditors(w.db)[0].training).toBe("QAS011 again, 10 December 2026.");
    expect(searchAudit(w.db, { action: "Training of an auditor written" })[0].summary).toContain("Dina Lotfy");
  });

  it("AU-01 one leaves the list with a reason, never in the middle of an audit, and stays in sight", async () => {
    const w = await makeProgramme();
    const id = start(w);
    const laila = auditor(w, "Laila Mansour");
    expect(() => removeAuditor(w.db, w.controller, laila, "Left the team of auditors.", h(1))).toThrow(`in the team of ${numberOf(w, id)}`);
    const dina = auditor(w, "Dina Lotfy");
    expect(() => removeAuditor(w.db, w.controller, dina, "", h(1))).toThrow();
    removeAuditor(w.db, w.controller, dina, "Moved to another job.", h(1));
    expect(auditors(w.db).some((a) => a.id === dina)).toBe(false);
    expect(auditors(w.db, true).find((a) => a.id === dina)?.removed_reason).toBe("Moved to another job.");
    expect(() => start(w, { leadId: dina })).toThrow("approved auditors");
    expect(() => w.db.prepare("UPDATE au_auditors SET name = 'Somebody else' WHERE id = ?").run(laila)).toThrow("never renamed");
    expect(() => w.db.prepare("DELETE FROM au_auditors WHERE id = ?").run(laila)).toThrow("never deleted");
  });
});

describe("AU-02 what is audited, and its risk", () => {
  it("AU-02 the processes of the Quality Manual are there with one press, once, and a third party beside them", async () => {
    const w = await makeProgramme();
    expect(areas(w.db)).toHaveLength(21);
    expect(areas(w.db).filter((a) => a.pv).map((a) => a.name)).toEqual(["Pharmacovigilance"]);
    expect(processesLeft(w.db)).toEqual([]);
    expect(() => addProcesses(w.db, w.controller, T0)).toThrow("already in the list");
    expect(() => saveArea(w.db, w.controller, null, { name: "delta pharma", kind: "third", department: "", pv: false }, "", T0)).toThrow("already in the list");
    expect(() => saveArea(w.db, w.rep, null, { name: "The car park", kind: "process", department: "", pv: false }, "", T0)).toThrow();
    const store = area(w, "Storage and distribution (the store)");
    saveArea(w.db, w.controller, store, { name: "", kind: "", department: "TO", pv: false }, "The store now reports there.", T0);
    expect(areas(w.db).find((a) => a.id === store)?.department).toBe("TO");
  });

  it("AU-02 an area leaves the list with a reason, and not while an audit of it is open", async () => {
    const w = await makeProgramme();
    const id = start(w, { areaId: area(w, "Delta Pharma") });
    expect(() => retireArea(w.db, w.controller, area(w, "Delta Pharma"), "The contract ended.", h(1))).toThrow(`${numberOf(w, id)} is still open`);
    withdrawAudit(w.db, w.approver, id, "The contract ended.", h(1));
    retireArea(w.db, w.controller, area(w, "Delta Pharma"), "The contract ended.", h(2));
    expect(areas(w.db)).toHaveLength(20);
    expect(areas(w.db, true).at(-1)?.retired_reason).toBe("The contract ended.");
  });

  it("AU-02 no area waits longer than its risk allows, counted from its last audit", async () => {
    const w = await makeProgramme();
    startPlan(w.db, w.controller, 2027, T0);
    const store = area(w, "Storage and distribution (the store)");
    expect([auditedBy("high", 2027, null), auditedBy("medium", 2027, null), auditedBy("low", 2027, null), auditedBy("low", 2027, "2025-05-01"), auditedBy("medium", 2027, "2022-05-01")]).toEqual([2027, 2028, 2029, 2028, 2027]);
    expect(() => rateArea(w.db, w.controller, 2027, store, rating({ level: "high", year: 2028 }), T0)).toThrow("audited by 2027");
    expect(() => rateArea(w.db, w.controller, 2027, store, rating({ lastOn: "2025-05-01" }), T0)).toThrow("its last audit was in 2025");
    expect(() => rateArea(w.db, w.controller, 2027, store, rating({ why: "" }), T0)).toThrow("why it has this risk");
    rateArea(w.db, w.controller, 2027, store, rating({ lastOn: "2025-05-01", year: 2028 }), T0);
    expect(ratingsOf(w.db, planOf(w.db, 2027)!.id)).toMatchObject([{ area_id: store, level: "low", year: 2028, last_on: "2025-05-01" }]);
    expect(() => w.db.prepare("UPDATE au_ratings SET level = 'high' WHERE area_id = ?").run(store)).toThrow("wait longer than its risk allows");
  });

  it("AU-02 the rating reads the last audit and the findings still open from AEGIS", async () => {
    const w = await makeProgramme();
    const id = held(w, ["major"]);
    const store = area(w, "Storage and distribution (the store)");
    expect(lastAuditOf(w.db, store)).toEqual({ on: "2026-12-16", number: numberOf(w, id) });
    expect(openFindingsOf(w.db, store)).toBe(`${numberOf(w, id)}/F01, major`);
    startPlan(w.db, w.controller, 2027, h(60));
    expect(() => rateArea(w.db, w.controller, 2027, store, rating(), h(60))).toThrow(`${numberOf(w, id)} audited it on 16 Dec 2026`);
  });
});

describe("AU-03 the Yearly Audit Plan", () => {
  it("AU-03 it names what it still needs, and is approved by a Quality Approver with the signature of the Chief Executive Officer", async () => {
    const w = await makeProgramme();
    startPlan(w.db, w.controller, 2027, T0);
    expect(() => startPlan(w.db, w.controller, 2027, T0)).toThrow("already started");
    expect(() => startPlan(w.db, w.controller, 2030, T0)).toThrow();
    expect(planMissing(w.db, planOf(w.db, 2027)!, TODAY)).toEqual(["the risk of 21 areas", "the three-year strategy", "the room kept for follow-up and for-cause audits", "what the QPPV said of the pharmacovigilance audits"]);
    for (const a of areas(w.db)) rateArea(w.db, w.controller, 2027, a.id, a.pv ? rating({ level: "high", year: 2027 }) : rating(), T0);
    expect(planMissing(w.db, planOf(w.db, 2027)!, TODAY)[0]).toBe("an audit of Pharmacovigilance");
    const id = planned(w, { leadId: 0 });
    savePlanText(w.db, w.controller, 2027, { strategy: "The whole system by 2029.", room: "Two weeks in June.", qppv: "Asked on 10 December." }, T0);
    expect(planMissing(w.db, planOf(w.db, 2027)!, TODAY)).toEqual(["the lead auditor of AUD-2027-01"]);
    expect(() => approvePlan(w.db, w.approver, 2027, signed, h(1))).toThrow("the lead auditor of AUD-2027-01");
    joinAudit(w.db, w.controller, id, auditor(w, "Laila Mansour"), true, T0);
    expect(() => approvePlan(w.db, w.controller, 2027, signed, h(1))).toThrow();
    expect(() => approvePlan(w.db, w.approver, 2027, { ceo: "", ceoOn: TODAY }, h(1))).toThrow("Chief Executive Officer");
    expect(() => approvePlan(w.db, w.approver, 2027, { ceo: "Amr Adel", ceoOn: "2026-12-20" }, h(1))).toThrow("signed it");
    expect(state(w, id)).toBe("planned");
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    expect(planOf(w.db, 2027)).toMatchObject({ approver: "Youssef Kamal", ceo: "Amr Adel", ceo_on: TODAY });
    expect(getRecord(w.db, id)!.state).toBe("prepare");
    expect(journalOfRecord(w.db, id)[0].comment).toBe("The plan of 2027 was approved");
  });

  it("AU-03 nothing of an audit begins before its plan is approved", async () => {
    const w = await makeProgramme();
    const id = writtenPlan(w);
    expect(keys(w, id)).toEqual(["plan"]);
    expect(stepOpen(line(w, id), "notice")).toBe(false);
    expect(() => step(w, id, "notice", 1)).toThrow("approval of the plan of 2027");
    expect(() => w.db.prepare("UPDATE au_plans SET approved_at = ?, approved_by = ?, ceo = 'Amr Adel', ceo_on = ? WHERE year = 2027").run(T0, w.controller.id, TODAY)).toThrow("approved by a Quality Approver");
  });

  it("AU-03 an approved plan is never rewritten: an audit is added, moved or taken out by a Quality Approver, with the reason", async () => {
    const w = await makeProgramme();
    const id = writtenPlan(w);
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    const plan = planOf(w.db, 2027)!;
    const store = area(w, "Storage and distribution (the store)");
    expect(() => savePlanText(w.db, w.controller, 2027, { strategy: "Another one.", room: "None at all.", qppv: "" }, h(2))).toThrow("never rewritten");
    expect(() => rateArea(w.db, w.controller, 2027, store, rating({ why: "Another reason." }), h(2))).toThrow("never rewritten");
    expect(() => w.db.prepare("UPDATE au_plans SET strategy = 'Another one.' WHERE id = ?").run(plan.id)).toThrow("never rewritten");
    expect(() => w.db.prepare("UPDATE au_ratings SET why = 'Another reason.' WHERE plan_id = ?").run(plan.id)).toThrow("never rewritten");
    expect(() => planned(w, { areaId: store, month: 5, auditeeId: w.rep2.id }, h(2))).toThrow();
    expect(() => planned(w, { areaId: store, month: 5, auditeeId: w.rep2.id }, h(2), w.approver)).toThrow();
    const more = planned(w, { areaId: store, month: 5, auditeeId: w.rep2.id, reason: "The store moved to a new building." }, h(2), w.approver);
    expect(numberOf(w, more)).toBe("AUD-2027-02");
    expect(() => w.db.prepare("UPDATE au_audits SET month = 9 WHERE record_id = ?").run(id)).toThrow("moves only by a change of the plan");
    expect(() => moveAudit(w.db, w.controller, id, 4, "The QPPV is away.", h(3))).toThrow();
    expect(() => moveAudit(w.db, w.approver, id, 4, "", h(3))).toThrow();
    moveAudit(w.db, w.approver, id, 4, "The QPPV is away in March.", h(3));
    withdrawAudit(w.db, w.approver, more, "The move was put off to 2028.", h(4));
    expect(changesOf(w.db, plan.id).map((c) => [c.what, c.by])).toEqual([
      ["AUD-2027-02, Storage and distribution (the store): added, for May 2027", "Youssef Kamal"], ["AUD-2027-01, Pharmacovigilance: moved from March to April 2027", "Youssef Kamal"], ["AUD-2027-02, Storage and distribution (the store): taken out of the plan", "Youssef Kamal"],
    ]);
    expect(() => w.db.prepare("UPDATE au_changes SET reason = 'No reason at all'").run()).toThrow("never rewritten");
  });

  it("AU-03 taking the only audit of an area that is due leaves it on the list of what the plan owes", async () => {
    const w = await makeProgramme();
    const id = writtenPlan(w);
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    expect(uncovered(w.db, planOf(w.db, 2027)!)).toEqual([]);
    withdrawAudit(w.db, w.approver, id, "The auditor fell ill.", h(2));
    expect(uncovered(w.db, planOf(w.db, 2027)!).map((g) => g.area)).toEqual(["Pharmacovigilance"]);
    expect(programmeDuties(w.db, "2027-02-01").map((d) => d.what)).toContain("An audit of Pharmacovigilance");
    expect(todoFor(w.db, w.approver, "2027-02-01").map((t) => t.title)).toContain("An audit of Pharmacovigilance");
  });
});

describe("AU-04 opening an audit, and who leads it", () => {
  it("AU-04 each kind takes the next number of its year, a paper number is kept, and none is used twice", async () => {
    const w = await makeProgramme();
    const first = start(w);
    expect(getRecord(w.db, first)).toMatchObject({ number: "AUD-2026-01", title: "For-cause audit of Storage and distribution (the store)", owner: "Laila Mansour" });
    expect(numberOf(w, start(w, { number: "aud-2026-07" }))).toBe("AUD-2026-07");
    expect(numberOf(w, start(w))).toBe("AUD-2026-08");
    expect(() => start(w, { number: "AUD-2026-07" })).toThrow("never used twice");
    expect(() => start(w, { number: "AUD-7" })).toThrow("AUD-2026-01");
    expect(() => start(w, { cause: "" })).toThrow("what calls for it");
    expect(() => start(w, {}, T0, w.rep)).toThrow();
    writtenPlan(w);
    expect(listRecords(w.db, w.controller, "audit").map((r) => r.number)).toContain("AUD-2027-01");
    expect(() => w.db.prepare("UPDATE qa_records SET number = 'AUD-2026-99' WHERE id = ?").run(first)).toThrow();
  });

  it("AU-04 nobody audits their own work: not its head, not who works there or for its head, and Quality never audits Quality", async () => {
    const w = await makeProgramme();
    const store = area(w, "Storage and distribution (the store)");
    expect(() => start(w, { auditeeId: w.dm.id })).toThrow("Laila Mansour heads the work that is audited.");
    addAuditor(w.db, w.controller, { userId: w.rep.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    expect(() => start(w, { auditeeId: w.dm.id, leadId: auditor(w, "Ahmed Samir") })).toThrow("works for Laila Mansour");
    addAuditor(w.db, w.controller, { userId: w.controller.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    expect(() => start(w, { areaId: area(w, "Deviations"), leadId: auditor(w, "Mona Adel") })).toThrow("somebody else audits Quality's own work");
    w.db.prepare("UPDATE users SET department = 'Human Resources' WHERE id = ?").run(w.author.id);
    expect(() => start(w, { areaId: area(w, "Organisation, job descriptions and personnel files"), leadId: auditor(w, "Dina Lotfy") })).toThrow("works in that department");
    expect(choices(w.db, { area_department: "QA", auditee_id: null }).filter((x) => x.stop).map((x) => x.name)).toEqual(["Mona Adel"]);
    const id = start(w, { areaId: store });
    expect(() => prepare(w, id, { auditeeId: w.dm.id })).toThrow("Nobody audits their own work.");
    expect(() => w.db.prepare("UPDATE au_audits SET auditee_id = ? WHERE record_id = ?").run(w.dm.id, id)).toThrow("Nobody audits their own work.");
    const quality = start(w, { areaId: area(w, "Deviations") });
    expect(() => w.db.prepare("INSERT INTO au_team (record_id, auditor_id, lead, added_at) VALUES (?, ?, 0, ?)").run(quality, auditor(w, "Mona Adel"), T0)).toThrow("Nobody audits their own work.");
  });

  it("AU-04 each auditor says that they are independent: ours themselves, one from outside in writing", async () => {
    const w = await makeProgramme();
    const id = start(w);
    joinAudit(w.db, w.controller, id, auditor(w, "Karim Fouad"), false, h(1));
    expect(() => joinAudit(w.db, w.controller, id, auditor(w, "Karim Fouad"), false, h(1))).toThrow("already in the team");
    const [laila, karim] = line(w, id).team;
    expect(() => confirmIndependent(w.db, w.controller, id, laila.id, "She said so.", null, h(1))).toThrow("with their own account");
    confirmIndependent(w.db, w.dm, id, laila.id, "", null, h(1));
    expect(() => confirmIndependent(w.db, w.dm, id, laila.id, "", null, h(1))).toThrow("already confirmed");
    expect(() => confirmIndependent(w.db, w.controller, id, karim.id, "", null, h(1))).toThrow("in writing");
    confirmIndependent(w.db, w.controller, id, karim.id, "His letter of 12 December 2026.", { title: "Letter of independence", sha256: storePdf(w, "Independent"), url: "", code: "" }, h(1));
    expect(line(w, id).team.map((t) => t.confirmed)).toEqual([INDEPENDENT, "His letter of 12 December 2026."]);
    expect(evidenceOf(w.db, id)).toHaveLength(1);
  });

  it("AU-04 another lead auditor takes it over, and one who leaves the team does so with a reason", async () => {
    const w = await makeProgramme();
    const id = start(w);
    const laila = line(w, id).team[0].id;
    expect(() => leaveAudit(w.db, w.controller, id, laila, "On leave.", h(1))).toThrow("another lead auditor first");
    expect(() => joinAudit(w.db, w.dm, id, auditor(w, "Dina Lotfy"), true, h(1))).toThrow("Quality names the lead auditor");
    joinAudit(w.db, w.controller, id, auditor(w, "Dina Lotfy"), true, h(1));
    expect(line(w, id)).toMatchObject({ owner: "Dina Lotfy", lead: { name: "Dina Lotfy" } });
    expect(() => leaveAudit(w.db, w.controller, id, laila, "", h(1))).toThrow();
    leaveAudit(w.db, w.controller, id, laila, "On leave.", h(1));
    expect(line(w, id).team.map((t) => t.name)).toEqual(["Dina Lotfy"]);
    expect((w.db.prepare("SELECT removed_reason AS r FROM au_team WHERE id = ?").get(laila) as { r: string }).r).toBe("On leave.");
  });

  it("AU-04 one that is not needed is withdrawn by a Quality Approver before it begins, and keeps its number", async () => {
    const w = await makeProgramme();
    const id = start(w);
    expect(() => withdrawAudit(w.db, w.controller, id, "The cause was found.", h(1))).toThrow("Quality Approver");
    withdrawAudit(w.db, w.approver, id, "The cause was found.", h(1));
    expect(getRecord(w.db, id)).toMatchObject({ state: "withdrawn", number: "AUD-2026-01" });
    expect(line(w, id).duties, "nothing is asked of anybody after it").toEqual([]);
    expect(numberOf(w, start(w))).toBe("AUD-2026-02");
    const going = begun(w);
    expect(() => withdrawAudit(w.db, w.approver, going, "Not needed any more.", h(48))).toThrow("goes on to its end");
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'withdrawn', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'No need.' WHERE id = ?").run(h(48), TODAY, w.approver.id, going)).toThrow("before its opening meeting");
  });
});

describe("AU-05 the notice and the preparation", () => {
  it("AU-05 the auditee is told ten working days before, and a for-cause audit may come sooner", async () => {
    const w = await makeProgramme();
    const id = writtenPlan(w);
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    expect(noticeDue(line(w, id).audit)).toBe("2027-03-17");
    prepare(w, id, { startsOn: "2027-03-14", endsOn: "2027-03-16" });
    // Sunday 14 March: ten working days before it, over two weekends, is Sunday 28 February.
    expect(noticeDue(line(w, id).audit)).toBe("2027-02-28");
    expect(workingDaysBefore("2027-03-14", 10)).toBe("2027-02-28");
    const late = auditLine(w.db, getRecord(w.db, id)!, on("2027-03-01"));
    expect(late.duties.find((d) => d.key === "notice")).toMatchObject({ late: true, who: "Laila Mansour" });
    expect(() => prepare(w, id, { startsOn: "2027-04-14", endsOn: "" })).toThrow("planned for March 2027");
    expect(noticeDue(line(w, start(w)).audit)).toBeNull();
  });

  it("AU-05 it opens only when it is announced, prepared and led by somebody independent, and is then locked", async () => {
    const w = await makeProgramme();
    const id = start(w);
    expect(openingMissing(line(w, id))).toEqual(["Laila Mansour's word that they are independent", "the risks of the area", "what is sampled, and how", "the agenda", "the checklist", "the notice"]);
    expect(() => step(w, id, "opening", 1)).toThrow("the checklist");
    expect(() => prepare(w, id, {}, 1, w.rep)).toThrow();
    prepare(w, id, { checklist: "" }, 1, w.dm);
    step(w, id, "notice", 2, {}, w.dm);
    expect(() => step(w, id, "opening", 3)).toThrow("the checklist");
    expect(() => prepare(w, id, { startsOn: "2026-12-17", endsOn: "" }, 3)).toThrow();
    prepare(w, id, { startsOn: "2026-12-15", endsOn: "" }, 3, w.controller, "The store is closed on Wednesday.");
    expect(() => w.db.prepare("INSERT INTO au_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'opening', ?, ?, ?, 1)").run(id, h(4), w.controller.id, h(4))).toThrow("every auditor is independent");
    confirmIndependent(w.db, w.dm, id, line(w, id).team[0].id, "", null, h(3));
    step(w, id, "opening", 4);
    expect(state(w, id)).toBe("audit");
    expect(() => prepare(w, id, { risks: "Other risks altogether." }, 5)).toThrow("never rewritten");
    expect(() => w.db.prepare("UPDATE au_audits SET checklist = 'Another list' WHERE record_id = ?").run(id)).toThrow("never rewritten");
  });

  it("AU-05 a step keeps its own time, is never rewritten, and is struck out with a reason when it is wrong", async () => {
    const w = await makeProgramme();
    const id = begun(w);
    expect(() => step(w, id, "closing", 60, { at: typed(61) })).toThrow("has not come yet");
    expect(() => step(w, id, "closing", 60, { at: typed(40) })).toThrow("cannot be before");
    const opening = line(w, id).step("opening")!;
    const notice = line(w, id).step("notice")!;
    expect(() => strikeStep(w.db, w.controller, id, notice.id, "Wrong day written.", h(48))).toThrow("stands on it");
    expect(() => w.db.prepare("UPDATE au_events SET at = ? WHERE id = ?").run(h(46), opening.id)).toThrow("never changed");
    strikeStep(w.db, w.controller, id, opening.id, "Wrong day written.", h(48));
    expect(state(w, id)).toBe("prepare");
    expect(line(w, id).events.find((e) => e.id === opening.id)).toMatchObject({ struck_by: "Mona Adel", struck_reason: "Wrong day written." });
    step(w, id, "opening", 46.5, { at: typed(46) });
    finding(w, id, "minor");
    expect(() => strikeStep(w.db, w.controller, id, line(w, id).step("opening")!.id, "Wrong again, sorry.", h(51))).toThrow("Findings were written");
  });

  it("AU-05 the QPPV is told of every audit of pharmacovigilance", async () => {
    const w = await makeProgramme();
    const pv = start(w, { areaId: area(w, "Pharmacovigilance"), auditeeId: w.reviewer.id });
    expect(keys(w, pv)).toContain("qppv_told");
    step(w, pv, "qppv_told", 1);
    expect(duty(w, pv, "qppv_told")?.done).toBe(h(1));
    expect(keys(w, start(w))).not.toContain("qppv_told");
  });
});

describe("AU-06 the findings", () => {
  it("AU-06 each has its grade, its evidence and the requirement it breaks; a recommendation breaks none", async () => {
    const w = await makeProgramme();
    const early = start(w);
    expect(() => finding(w, early, "minor", 1)).toThrow("before the audit begins");
    const id = begun(w);
    expect(() => finding(w, id, "major", 50, { evidence: "" })).toThrow("the evidence");
    expect(() => finding(w, id, "major", 50, { requirement: "" })).toThrow("the requirement it breaks");
    expect(() => finding(w, id, "serious" as Grade)).toThrow("its grade");
    finding(w, id, "recommendation", 50, { requirement: "" });
    finding(w, id, "major");
    expect(line(w, id).standing.map((f) => [f.no, f.grade])).toEqual([[1, "recommendation"], [2, "major"]]);
    expect(weightOf(w.db, { id, kind: "audit" })).toBe("major");
    expect(() => addFinding(w.db, w.rep2, id, { grade: "minor", text: "Nothing at all.", evidence: "None at all.", requirement: "None", disagreed: "", at: typed(50) }, h(50))).toThrow("written by its auditors");
  });

  it("AU-06 the QA Manager and the Chief Executive Officer are told of a critical finding the same day", async () => {
    const w = await makeProgramme();
    const id = begun(w);
    const f = finding(w, id, "critical");
    expect(duty(w, id, "critical_told:F01", 50)).toMatchObject({ due: "2026-12-16T21:59:00.000Z", late: false });
    expect(duty(w, id, "critical_told:F01", 70)?.late).toBe(true);
    step(w, id, "closing", 54);
    saveReport(w.db, w.controller, id, { sampled: "Ten records.", outcome: "One critical gap." }, h(55));
    expect(() => finishReport(w.db, w.controller, id, { at: typed(55), ref: "", untilOn: "", document: null }, h(55))).toThrow("were told of F01");
    expect(() => step(w, id, "critical_told", 56, { detail: "", findingId: f })).toThrow("What is done at once".toLowerCase().slice(0, 12));
    step(w, id, "critical_told", 56, { findingId: f });
    expect(() => step(w, id, "critical_told", 57, { findingId: f })).toThrow();
    expect(duty(w, id, "critical_told:F01", 57)?.done).toBe(h(56));
  });

  it("AU-06 it is corrected or struck out with a reason until the report is finished, and its number is never used again", async () => {
    const w = await makeProgramme();
    const id = begun(w);
    const f = finding(w, id, "minor");
    const next = { grade: "major", text: "A minor gap in the records.", evidence: "Record 12 of 3 December, read with the storekeeper.", requirement: "GSDP 15.2", disagreed: "The storekeeper says it was one day only." };
    expect(() => editFinding(w.db, w.controller, id, f, next, "", h(51))).toThrow();
    editFinding(w.db, w.controller, id, f, next, "It came back three times.", h(51));
    expect(line(w, id).standing[0]).toMatchObject({ grade: "major", disagreed: "The storekeeper says it was one day only." });
    expect(journalOfRecord(w.db, id)[0].comment).toBe("F01 graded again: major");
    strikeFinding(w.db, w.controller, id, f, "The record was found.", h(52));
    expect(line(w, id).standing).toEqual([]);
    expect(line(w, id).findings[0]).toMatchObject({ struck_by: "Mona Adel", struck_reason: "The record was found." });
    finding(w, id, "minor", 53);
    expect(line(w, id).standing[0].no).toBe(2);
    expect(() => w.db.prepare("DELETE FROM au_findings").run()).toThrow("never deleted");
  });
});

describe("AU-07 the report", () => {
  it("AU-07 it is finished within ten working days of the closing meeting, with what was sampled and the conclusion", async () => {
    const w = await makeProgramme();
    const id = held(w, ["minor"]);
    // The closing meeting was on Wednesday 16 December: ten working days later is Wednesday 30 December.
    expect(duty(w, id, "report", 54)?.due).toBe("2026-12-30T21:59:00.000Z");
    expect(() => finishReport(w.db, w.controller, id, { at: typed(55), ref: "", untilOn: "", document: null }, h(55))).toThrow("what was sampled; the conclusion");
    report(w, id);
    expect(state(w, id)).toBe("approval");
    expect(() => finding(w, id, "major", 50)).toThrow("The report is finished");
    expect(() => saveReport(w.db, w.controller, id, { sampled: "Nothing at all.", outcome: "All is well." }, h(57))).toThrow("The report is finished");
    expect(() => w.db.prepare("UPDATE au_audits SET outcome = 'All is well.' WHERE record_id = ?").run(id)).toThrow("never rewritten");
  });

  it("AU-07 a Quality Approver who did not audit approves it, or returns it with the reason", async () => {
    const w = await makeProgramme();
    const id = held(w, ["minor"]);
    report(w, id);
    expect(() => approveReport(w.db, w.controller, id, { ceo: "" }, h(57))).toThrow();
    returnReport(w.db, w.approver, id, "F01 does not say which freezer.", h(57));
    expect(state(w, id)).toBe("report");
    expect(journalOfRecord(w.db, id)[0]).toMatchObject({ comment: "Report returned", detail: "F01 does not say which freezer." });
    report(w, id, 58);
    addAuditor(w.db, w.controller, { userId: w.approver.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    const own = start(w, { leadId: auditor(w, "Youssef Kamal") });
    expect(() => approveReport(w.db, w.approver, own, { ceo: "" }, h(58))).toThrow("Another Quality Approver");
    approveReport(w.db, w.approver, id, { ceo: "" }, h(59));
    expect(line(w, id).step("approved")).toMatchObject({ by: "Youssef Kamal" });
    expect(() => returnReport(w.db, w.approver, id, "One more thing.", h(60))).toThrow("no report waiting");
    expect(() => w.db.prepare("UPDATE au_findings SET grade = 'recommendation' WHERE record_id = ?").run(id)).toThrow("never rewritten");
    expect(() => w.db.prepare("UPDATE au_events SET struck_at = ?, struck_by = ?, struck_reason = 'A mistake.' WHERE kind = 'approved'").run(h(60), w.approver.id)).toThrow("so it stays");
  });

  it("AU-07 the team approves nothing, even one who joined it late", async () => {
    const w = await makeProgramme();
    addAuditor(w.db, w.controller, { userId: w.approver.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    const id = held(w, ["minor"]);
    joinAudit(w.db, w.controller, id, auditor(w, "Youssef Kamal"), false, h(55));
    expect(() => report(w, id)).toThrow("Youssef Kamal's word that they are independent");
    confirmIndependent(w.db, w.approver, id, line(w, id).team[1].id, "", null, h(56));
    report(w, id, 57);
    expect(() => approveReport(w.db, w.approver, id, { ceo: "" }, h(58))).toThrow("You audited it.");
    expect(() => w.db.prepare("INSERT INTO au_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'approved', ?, ?, ?, 1)").run(id, h(58), w.approver.id, h(58))).toThrow("did not audit");
  });

  it("AU-07 an audit of Quality itself is accepted by the Chief Executive Officer too", async () => {
    const w = await makeProgramme();
    const id = held(w, ["minor"], { areaId: area(w, "Deviations"), auditeeId: w.controller.id });
    report(w, id);
    expect(() => approveReport(w.db, w.approver, id, { ceo: "" }, h(57))).toThrow("Chief Executive Officer");
    approveReport(w.db, w.approver, id, { ceo: "Amr Adel" }, h(57));
    expect(line(w, id).step("approved")?.ref).toBe("Amr Adel");
  });

  it("AU-07 it goes to everybody who must have it: the QPPV for pharmacovigilance, and a third party with Toll Manufacturing", async () => {
    const w = await makeProgramme();
    const pv = held(w, [], { areaId: area(w, "Pharmacovigilance"), auditeeId: w.reviewer.id });
    expect(() => step(w, pv, "sent", 56)).toThrow("Something comes before it: report approved.");
    report(w, pv);
    approveReport(w.db, w.approver, pv, { ceo: "" }, h(57));
    expect(keys(w, pv, 57)).toEqual(["qppv_told", "sent", "qppv_report"]);
    const maker = held(w, [], { areaId: area(w, "Delta Pharma") });
    report(w, maker);
    approveReport(w.db, w.approver, maker, { ceo: "" }, h(57));
    expect(keys(w, maker, 57)).toEqual(["sent", "maker_report"]);
    step(w, maker, "sent", 58);
    step(w, maker, "maker_report", 58);
    expect(state(w, maker, 58)).toBe("close");
  });
});

describe("AU-08 the answers", () => {
  it("AU-08 the auditee answers each finding within thirty days of the report, and a CAPA of its weight names it", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major", "recommendation"]);
    const [major] = findingIds(w, id);
    expect(duty(w, id, "answer:F01", 58)).toMatchObject({ due: "2027-01-15T21:59:00.000Z", who: "Rania Fathy" });
    expect(keys(w, id, 58)).toEqual(["answer:F01", "capa:F01", "answer:F02"]);
    expect(() => answerFinding(w.db, w.rep, id, major, { cause: "Nobody looked.", impact: "Every weekend.", at: typed(60) }, "", h(60))).toThrow();
    expect(() => answerFinding(w.db, w.rep2, id, major, { cause: "Nobody looked.", impact: "", at: typed(60) }, "", h(60))).toThrow("what else it may affect");
    answered(w, id);
    expect(line(w, id).standing[0]).toMatchObject({ answered_by: "Rania Fathy", impact: "Every weekend since June." });
    expect(findingState(line(w, id), line(w, id).standing[0])).toBe("capa");
    const ref = `${numberOf(w, id)}/F01`;
    const light = capa(w, ref, { priority: "minor" });
    expect(duty(w, id, "capa:F01", 60)?.what).toContain("Raise the priority");
    cancelCapa(w.db, w.approver, light, "Opened with the wrong priority.", TODAY);
    expect(keys(w, id, 60)).toEqual(["capa:F01", "check:F02"]);
    const right = capa(w, ref);
    expect(line(w, id).standing[0].capas.map((c) => c.number)).toEqual([numberOf(w, right)]);
    expect(keys(w, id, 60)).toEqual(["wait:F01", "check:F02"]);
    expect(state(w, id, 60)).toBe("doing");
  });

  it("AU-08 an answer is written again with a reason, and Quality may write one that came on paper", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["minor"]);
    const [f] = findingIds(w, id);
    answerFinding(w.db, w.controller, id, f, { cause: "The form has no place for it.", impact: "Two other forms.", at: typed(60) }, "", h(60));
    expect(journalOfRecord(w.db, id)[0].detail).toContain("For Rania Fathy.");
    expect(() => answerFinding(w.db, w.rep2, id, f, { cause: "Another cause altogether.", impact: "Two other forms.", at: "" }, "", h(61))).toThrow();
    answerFinding(w.db, w.rep2, id, f, { cause: "Another cause altogether.", impact: "Two other forms.", at: "" }, "The first was not the root.", h(61));
    expect(line(w, id).standing[0]).toMatchObject({ cause: "Another cause altogether.", answered_by: "Rania Fathy", answered_at: h(60) });
    expect(() => strikeStep(w.db, w.controller, id, line(w, id).step("sent")!.id, "Not sent at all.", h(62))).toThrow("Findings were answered");
    expect(mayAnswer(w.inspector, line(w, id))).toBe(false);
  });

  it("AU-08 a Quality Approver may say that an open CAPA of at least the same weight covers a finding, and why", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major"]);
    const [f] = findingIds(w, id);
    const minor = capa(w, "CMP-2026-001", { source: "other", priority: "minor" });
    const major = capa(w, "CMP-2026-002", { source: "other" });
    expect(() => coverByCapa(w.db, w.controller, id, f, numberOf(w, major), "The same cause.", h(60))).toThrow();
    expect(() => coverByCapa(w.db, w.approver, id, f, "CAPA-2026-099", "The same cause.", h(60))).toThrow("the number of a CAPA");
    expect(() => coverByCapa(w.db, w.approver, id, f, numberOf(w, minor), "The same cause.", h(60))).toThrow("never the lighter of the two");
    coverByCapa(w.db, w.approver, id, f, numberOf(w, major), "The same cause.", h(60));
    expect(line(w, id).standing[0].capas).toMatchObject([{ number: numberOf(w, major), covers: true }]);
    expect(journalOfRecord(w.db, major)[0].comment).toBe(`It covers ${numberOf(w, id)}/F01 too`);
    expect(() => w.db.prepare("UPDATE au_findings SET covered_by = 'CAPA-2026-001', covered_id = ? WHERE id = ?").run(w.controller.id, f)).toThrow("A Quality Approver says");
  });

  it("AU-08 the QPPV has a copy of the CAPA plans of an audit of pharmacovigilance", async () => {
    const w = await makeProgramme();
    const id = held(w, ["minor"], { areaId: area(w, "Pharmacovigilance"), auditeeId: w.reviewer.id });
    report(w, id);
    approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
    for (const k of ["qppv_told", "sent", "qppv_report"] as StepKind[]) step(w, id, k, 58);
    expect(keys(w, id, 58)).toContain("qppv_plan");
  });
});

describe("AU-09 checking the evidence, and the end", () => {
  it("AU-09 a finding closes when its CAPA is closed, on evidence, and never by who answered it or heads the work", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major"]);
    const [f] = findingIds(w, id);
    const note = { note: "The weekend log of January, complete.", document: null };
    expect(() => closeFinding(w.db, w.controller, id, f, note, h(60))).toThrow("not answered yet");
    answered(w, id, 60, w.controller);
    expect(() => closeFinding(w.db, w.controller, id, f, note, h(61))).toThrow("no CAPA");
    const c = capa(w, `${numberOf(w, id)}/F01`);
    expect(() => closeFinding(w.db, w.dm, id, f, note, h(61))).toThrow(`${numberOf(w, c)} is still open`);
    expect(() => w.db.prepare("UPDATE au_findings SET closed_at = ?, closed_by = ?, closed_note = 'All is well.' WHERE id = ?").run(h(61), w.dm.id, f)).toThrow("when its CAPA is closed");
    endCapa(w, c);
    expect(keys(w, id, 91)).toEqual(["check:F01"]);
    expect(mayCheck(w.controller, line(w, id), line(w, id).standing[0])).toBe(false);
    expect(() => closeFinding(w.db, w.controller, id, f, note, h(91))).toThrow("You answered it");
    expect(() => closeFinding(w.db, w.dm, id, f, { note: "", document: null }, h(91))).toThrow("the evidence");
    closeFinding(w.db, w.dm, id, f, note, h(91));
    expect(line(w, id).standing[0]).toMatchObject({ closed_by: "Laila Mansour", closed_note: "The weekend log of January, complete." });
    expect(() => answerFinding(w.db, w.rep2, id, f, { cause: "Something else again.", impact: "None at all.", at: "" }, "Late thought.", h(92))).toThrow("is closed");
    expect(state(w, id, 92)).toBe("close");
  });

  it("AU-09 a critical finding also waits for a follow-up audit with an approved report", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["critical"]);
    const [f] = findingIds(w, id);
    answered(w, id);
    endCapa(w, capa(w, `${numberOf(w, id)}/F01`, { priority: "critical" }));
    expect(findingStops(line(w, id), line(w, id).standing[0])).toContain("follow-up audit");
    expect(keys(w, id, 91)).toEqual(["follow"]);
    expect(() => closeFinding(w.db, w.dm, id, f, { note: "It looks right now.", document: null }, h(91))).toThrow("follow-up audit");
    expect(() => w.db.prepare("UPDATE au_findings SET closed_at = ?, closed_by = ?, closed_note = 'All is well.' WHERE id = ?").run(h(91), w.dm.id, f)).toThrow("a follow-up audit has checked it");
    const second = held(w, [], { type: "follow_up", followsId: id, cause: "" });
    expect(getRecord(w.db, second)?.title).toBe("Follow-up audit of Storage and distribution (the store)");
    report(w, second);
    expect(duty(w, id, "follow", 91)?.what).toContain(numberOf(w, second));
    approveReport(w.db, w.approver, second, { ceo: "" }, h(92));
    closeFinding(w.db, w.dm, id, f, { note: "Seen again at the follow-up.", document: null }, h(93));
    expect(state(w, id, 93)).toBe("close");
  });

  it("AU-09 a follow-up names the audit whose report was approved", async () => {
    const w = await makeProgramme();
    const id = held(w, ["critical"]);
    expect(() => start(w, { type: "follow_up", followsId: id })).toThrow("Its report is approved first");
    expect(() => start(w, { type: "follow_up", followsId: 0 })).toThrow("choose the audit");
  });

  it("AU-09 a Quality Approver who did not audit closes it when nothing is left, and it never changes again", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["recommendation"]);
    expect(() => closeAudit(w.db, w.approver, id, "All is done.", h(59))).toThrow("Answer F01");
    expect(closeMissing(line(w, id, 59))).toHaveLength(1);
    answered(w, id);
    closeFinding(w.db, w.dm, id, findingIds(w, id)[0], { note: "The new label is on the shelf.", document: null }, h(61));
    expect(() => closeAudit(w.db, w.controller, id, "All is done.", h(62))).toThrow();
    closeAudit(w.db, w.approver, id, "The store follows its procedures.", h(62));
    expect(getRecord(w.db, id)).toMatchObject({ state: "closed", conclusion: "The store follows its procedures.", closer: "Youssef Kamal" });
    expect(keptUntil(getRecord(w.db, id)!)).toBe("2031-12-17");
    expect(() => step(w, id, "feedback", 63)).toThrow("never changed");
    expect(() => w.db.prepare("UPDATE au_audits SET outcome = 'Other' WHERE record_id = ?").run(id)).toThrow("never");
    expect(() => w.db.prepare("INSERT INTO au_findings (record_id, no, grade, text, evidence, requirement, found_at, by_id, recorded_at) VALUES (?, 9, 'minor', 'Found late.', 'Seen late.', 'None', ?, ?, ?)").run(id, h(63), w.controller.id, h(63))).toThrow("never");
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("AU-09 an audit with no findings closes once its report is sent", async () => {
    const w = await makeProgramme();
    const id = held(w, []);
    report(w, id);
    approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'All is well.' WHERE id = ?").run(h(58), TODAY, w.approver.id, id)).toThrow("approved and sent");
    step(w, id, "sent", 58);
    expect(stageOf(line(w, id, 58))).toBe("close");
    closeAudit(w.db, w.approver, id, "Nothing was found.", h(59));
    expect(state(w, id, 59)).toBe("closed");
  });
});

describe("AU-10 the logs, the review and the year", () => {
  it("AU-10 the log of findings holds every finding of every audit, with its CAPA and its state", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major", "minor"]);
    const c = capa(w, `${numberOf(w, id)}/F01`);
    const rows = listFindings(w.db, w.controller, h(60));
    expect(rows.map(({ r, f }) => [r.number, f.no, f.grade, f.capas.map((x) => x.number), findingState(r, f)])).toEqual([[numberOf(w, id), 1, "major", [numberOf(w, c)], "answer"], [numberOf(w, id), 2, "minor", [], "answer"]]);
    expect(Object.keys(GRADES)).toHaveLength(4);
  });

  it("AU-10 Quality reviews the log every month, and what it showed is kept", async () => {
    const w = await makeProgramme();
    expect(reviewDue(w.db)).toBeNull();
    const id = sent(w, ["major"]);
    expect(reviewDue(w.db)).toBe("2027-01-16");
    expect(todoFor(w.db, w.controller, "2027-01-16").some((t) => t.title.includes("Audit Finding and CAPA Log"))).toBe(true);
    expect(reviewOf(w.db, listAudits(w.db, w.controller, { view: "all" }, on("2027-01-20")), "2027-01-20")).toMatchObject({ open: 1, findings: 1, late: [numberOf(w, id)] });
    expect(() => reviewLog(w.db, w.rep, "All is well.", h(70))).toThrow();
    reviewLog(w.db, w.controller, "One finding waits for its answer.", on("2027-01-16"));
    expect(lastReview(w.db)).toMatchObject({ on: "2027-01-16", by: "Mona Adel", due: "2027-02-16" });
    expect(searchAudit(w.db, { action: "Audit Log reviewed" })[0].summary).toContain("1 findings open in 1 audits");
  });

  it("AU-10 the figures of a year count what was planned, done and found, and what kept to its time", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major", "recommendation"]);
    answered(w, id);
    start(w);
    const f = figuresOf(w.db, 2026, h(61));
    expect(f).toMatchObject({ planned: 0, forCause: 2, findings: { critical: 0, major: 1, minor: 0, recommendation: 1 }, report: [1, 1], answers: [2, 2] });
    expect(f.byArea).toEqual([{ area: "Storage and distribution (the store)", audits: 2, findings: 2, open: 2 }]);
  });

  it("AU-10 the summary of a year is written once it ends, before the next plan is approved, and is never rewritten", async () => {
    const w = await makeProgramme();
    const id = writtenPlan(w);
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    const text = { text: "One audit was planned and it was not held.", ceo: "Amr Adel", ceoOn: "2028-01-10" };
    expect(() => writeSummary(w.db, w.controller, 2027, text, on("2027-12-30"))).toThrow("not ended");
    expect(programmeDuties(w.db, "2027-12-05").map((d) => [d.key, d.due])).toEqual([["plan:2028", "2028-01-31"]]);
    expect(programmeDuties(w.db, "2028-01-02").map((d) => d.key)).toEqual(["plan:2028", "summary:2027"]);
    startPlan(w.db, w.controller, 2028, on("2028-01-02"));
    expect(planMissing(w.db, planOf(w.db, 2028)!, "2028-01-02")).toContain("the summary of 2027");
    writeSummary(w.db, w.controller, 2027, text, on("2028-01-10"));
    expect(summaryOf(w.db, 2027)).toMatchObject({ ceo: "Amr Adel", figures: { planned: 1, done: 0, notDone: [numberOf(w, id)] } });
    expect(() => writeSummary(w.db, w.controller, 2027, text, on("2028-01-11"))).toThrow("already written");
    expect(() => w.db.prepare("UPDATE au_summaries SET text = 'Everything was done.'").run()).toThrow("never rewritten");
  });

  it("AU-10 nothing is asked of anybody before the first plan is started", async () => {
    const w = await makeProgramme();
    expect(programmeDuties(w.db, "2027-02-01")).toEqual([]);
    startPlan(w.db, w.controller, 2027, T0);
    expect(programmeDuties(w.db, TODAY).map((d) => [d.key, d.who])).toEqual([["plan:2027", "Quality"]]);
    expect(todoFor(w.db, w.controller, TODAY).find((t) => t.title === "The Yearly Audit Plan of 2027")).toMatchObject({ due: "2027-01-31", group: "incoming" });
  });

  it("AU-10 each duty is in the To Do of the person who owes it", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major"]);
    const titles = (u: User) => todoFor(w.db, u, cairoDay(h(60))).filter((t) => t.module === "Audits").map((t) => [t.group, t.detail]);
    expect(titles(w.rep2)).toEqual([["incoming", "Answer F01: its cause, and what else it may affect"]]);
    expect(titles(w.controller)).toEqual([["incoming", `Open a CAPA for F01, with ${numberOf(w, id)}/F01 as its reference`]]);
    expect(titles(w.dm).map(([g]) => g)).toEqual(["outgoing", "outgoing"]);
    expect(isMine(w.rep2, line(w, id, 60), duty(w, id, "answer:F01", 60)!)).toBe(true);
    expect(titles(w.rep)).toEqual([]);
  });
});

describe("AU-11 who sees an audit", () => {
  it("AU-11 only the people it involves and the roles that read every issue see it", async () => {
    const w = await makeProgramme();
    const id = start(w);
    for (const u of [w.controller, w.approver, w.inspector, w.admin, w.dm, w.rep2]) expect(seenRecord(w.db, u, "audit", id)?.id).toBe(id);
    for (const u of [w.rep, w.author, w.reviewer]) expect(seenRecord(w.db, u, "audit", id)).toBeNull();
    joinAudit(w.db, w.controller, id, auditor(w, "Dina Lotfy"), false, h(1));
    expect(seenRecord(w.db, w.author, "audit", id)?.id).toBe(id);
    changeOwner(w.db, w.controller, "audit", id, w.rep.id, "Laila is on leave.");
    expect(seenRecord(w.db, w.rep, "audit", id)?.id).toBe(id);
    expect(() => prepare(w, id, {}, 1, w.inspector)).toThrow("reads only");
  });

  it("AU-11 the auditee reads the checklist once the audit has begun, and the findings after the closing meeting", async () => {
    const w = await makeProgramme();
    const id = start(w);
    expect([readsPrepared(w.rep2, line(w, id)), readsFindings(w.rep2, line(w, id))]).toEqual([false, false]);
    expect([readsPrepared(w.dm, line(w, id)), readsFindings(w.inspector, line(w, id))]).toEqual([true, true]);
    const going = begun(w);
    finding(w, going, "major");
    expect([readsPrepared(w.rep2, line(w, going)), readsFindings(w.rep2, line(w, going))]).toEqual([true, false]);
    expect(listFindings(w.db, w.rep2, h(51))).toEqual([]);
    step(w, going, "closing", 54);
    expect(listFindings(w.db, w.rep2, h(55))).toHaveLength(1);
  });
});

describe("AU-12 an inspection by the Authority", () => {
  const inspection = (w: World, over: Partial<AuditInput> = {}) => start(w, { type: "inspection", leadId: 0, ownerId: w.controller.id, cause: "", contact: "Two inspectors of the Authority", ...over });

  it("AU-12 it is in the same log, has no auditors of ours, and begins whether we are ready or not", async () => {
    const w = await makeProgramme();
    const id = inspection(w);
    expect(getRecord(w.db, id)).toMatchObject({ number: "AUD-2026-01", title: "Inspection: Storage and distribution (the store)", owner: "Mona Adel" });
    expect(line(w, id).team).toEqual([]);
    expect(() => joinAudit(w.db, w.controller, id, auditor(w, "Laila Mansour"), true, h(1))).toThrow("no auditors of ours");
    expect(() => step(w, id, "notice", 1)).toThrow();
    expect(keys(w, id)).toContain("host");
    step(w, id, "opening", 2);
    step(w, id, "asked", 3, { detail: "The temperature log of June. Copy given to the first inspector." });
    step(w, id, "asked", 4, { detail: "Who reads the alarm at night?" });
    step(w, id, "day_end", 8, { detail: "The calibration certificate of freezer 2." });
    expect(line(w, id).events).toHaveLength(4);
    const ours = begun(w);
    expect(() => step(w, ours, "asked", 48)).toThrow();
  });

  it("AU-12 its report is answered by the day the Authority set, and it closes only with the answer sent", async () => {
    const w = await makeProgramme();
    const id = inspection(w);
    step(w, id, "opening", 2);
    step(w, id, "closing", 8);
    finding(w, id, "recommendation", 8);
    saveReport(w.db, w.controller, id, { sampled: "The store and its logs.", outcome: "One recommendation, as heard." }, h(9));
    expect(() => finishReport(w.db, w.controller, id, { at: typed(20), ref: "", untilOn: "2027-01-20", document: null }, h(20))).toThrow("reference of the Authority's report");
    expect(() => finishReport(w.db, w.controller, id, { at: typed(20), ref: "EDA 44/2026", untilOn: "", document: null }, h(20))).toThrow("the Authority asks for the answer");
    finishReport(w.db, w.controller, id, { at: typed(20), ref: "EDA 44/2026", untilOn: "2027-01-20", document: null }, h(20));
    approveReport(w.db, w.approver, id, { ceo: "" }, h(21));
    step(w, id, "sent", 22);
    expect(duty(w, id, "authority_answer", 22)?.due).toBe("2027-01-20T21:59:00.000Z");
    expect(() => step(w, id, "authority_answer", 23)).toThrow("Every finding is answered first.");
    answered(w, id, 24);
    closeFinding(w.db, w.controller, id, findingIds(w, id)[0], { note: "The shelf label was changed.", document: null }, h(25));
    expect(() => closeAudit(w.db, w.approver, id, "All is answered.", h(26))).toThrow("Send the answer to the Authority");
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'All is well.' WHERE id = ?").run(h(26), TODAY, w.approver.id, id)).toThrow("approved and sent");
    step(w, id, "authority_answer", 26);
    closeAudit(w.db, w.approver, id, "The Authority has our answer.", h(27));
    expect(recordByNumber(w.db, "AUD-2026-01")?.state).toBe("closed");
  });
});

describe("AU-11 the step from schema 13 to 14", () => {
  it("AU-11 a store of schema 13 takes the audits, loses nothing, and ends as a new one begins", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema13-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema14(SCHEMA));
    old.exec("PRAGMA user_version = 13");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES ('T-01', 'Mona Adel', 'Quality', 'active', ?)").run(TODAY);
    const record = old.prepare("INSERT INTO qa_records (id, kind, number, title, details, department, state, owner_id, opened_by, opened_at, opened_on) VALUES (?, ?, ?, 'A title', 'Some details', 'QA', ?, 1, 1, ?, ?)");
    record.run(4, "capa", "CAPA-2026-004", "plan", T0, TODAY);
    record.run(8, "complaint", "CMP-2026-001", "received", T0, TODAY);
    old.prepare("INSERT INTO qa_journal (record_id, no, comment, detail, by_id, by_name, at, state) VALUES (8, 1, 'Complaint opened', '', 1, 'Mona Adel', ?, 'Received')").run(T0);
    expect(() => record.run(9, "audit", "AUD-2026-01", "prepare", T0, TODAY)).toThrow(/CHECK/);
    const rows = (d: typeof old) => ["qa_records", "qa_journal"].map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
    const was = rows(old);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number)).toContain(14);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(rows(db)).toEqual(was);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    expect(() => db.prepare("UPDATE qa_records SET number = 'CMP-2026-009' WHERE id = 8").run()).toThrow(/never change/);
    db.close();
  });
});
