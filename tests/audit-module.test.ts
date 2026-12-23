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
  aboutAudit, auditLine, closeMissing, findingState, findingStops, GRADES, isMine, keptUntil, lastReview, listAudits, listFindings, mayAnswer, noticeDue, notIndependent, openingMissing, readsFindings, readsPrepared, readsProgramme, reviewDue, reviewOf, settleAudit, stageOf, stepOpen, STEPS, type AuditLine, type Grade, type StepKind,
} from "../src/lib/audit-record.ts";
import {
  addFinding, answerFinding, approveReport, closeAudit, closeFinding, confirmIndependent, coverByCapa, editFinding, finishReport, INDEPENDENT, joinAudit, leaveAudit, mayCheck, openAudit, recordStep, returnReport, reviewLog, savePreparation, saveReport, strikeFinding, strikeStep, withdrawAudit,
  type AuditInput, type PrepareInput, type StepInput,
} from "../src/lib/audit-work.ts";
import { cancelCapa, openCapa } from "../src/lib/capa.ts";
import { changeOwner, evidenceOf, getRecord, journalOfRecord, listRecords, recordByNumber, seenRecord, weightOf } from "../src/lib/quality-record.ts";
import { auditFigures, auditRows, findingRows } from "../src/lib/quality-reports.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addCairoDays, addHours, cairoDay, cairoMinute, showDate, workingDaysBefore } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { getUser, grantRole, type User } from "../src/lib/users.ts";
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
    expect(numberOf(w, start(w))).toBe("AUD-2026-02");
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
    expect(noticeDue(line(w, id))).toBe("2027-03-17");
    prepare(w, id, { startsOn: "2027-03-14", endsOn: "2027-03-16" });
    // Sunday 14 March: ten working days before it, over two weekends, is Sunday 28 February.
    expect(noticeDue(line(w, id))).toBe("2027-02-28");
    expect(workingDaysBefore("2027-03-14", 10, "2027-01-03")).toBe("2027-02-28");
    const late = auditLine(w.db, getRecord(w.db, id)!, on("2027-03-01"));
    expect(late.duties.find((d) => d.key === "notice")).toMatchObject({ late: true, who: "Laila Mansour" });
    expect(() => prepare(w, id, { startsOn: "2027-04-14", endsOn: "" })).toThrow("planned for March 2027");
    expect(noticeDue(line(w, start(w)))).toBeNull();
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
    const id = begun(w, { areaId: area(w, "Deviations"), auditeeId: w.controller.id });
    // Quality has a part in its own work, so the auditors of the team write what was found (AU-04, AU-06).
    const lead = w.dm;
    expect(() => finding(w, id, "minor")).toThrow("written by its auditors");
    addFinding(w.db, lead, id, { grade: "minor", text: "A minor gap in the records.", evidence: "Record 12 of 3 December.", requirement: "QAS006", disagreed: "", at: typed(50) }, h(50));
    step(w, id, "closing", 54);
    saveReport(w.db, lead, id, { sampled: "Ten deviations of 2026.", outcome: "Deviations are handled as QAS006 says, with the gap below." }, h(56));
    finishReport(w.db, lead, id, { at: typed(56), ref: "", untilOn: "2027-01-20", document: null }, h(56));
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
    // AU-15: a CAPA is not asked for before the answer it comes from.
    expect(keys(w, id, 58)).toEqual(["answer:F01", "answer:F02"]);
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
    expect(mayCheck(w.db, w.controller, line(w, id), line(w, id).standing[0])).toBe(false);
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
    // MN-03: it is read with the page of the month, so it has no line of its own in anybody's list.
    expect(reviewDue(w.db)).toBe("2027-01-10");
    expect(todoFor(w.db, w.controller, "2027-01-16").some((t) => t.title.includes("Audit Finding and CAPA Log"))).toBe(false);
    expect(reviewOf(w.db, listAudits(w.db, w.controller, { view: "all" }, on("2027-01-20")), "2027-01-20")).toMatchObject({ open: 1, findings: 1, late: [numberOf(w, id)] });
    expect(() => reviewLog(w.db, w.rep, "All is well.", h(70))).toThrow();
    reviewLog(w.db, w.controller, "One finding waits for its answer.", on("2027-01-16"));
    expect(lastReview(w.db)).toMatchObject({ on: "2027-01-16", by: "Mona Adel", due: "2027-02-08" });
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
    expect(titles(w.controller)).toEqual([]);
    expect(titles(w.dm).map(([g]) => g)).toEqual(["outgoing"]);
    expect(isMine(w.rep2, line(w, id, 60), duty(w, id, "answer:F01", 60)!)).toBe(true);
    // An answer that came without what is done has its CAPA opened by Quality (AU-15).
    answered(w, id);
    expect(titles(w.rep2)).toEqual([]);
    expect(titles(w.controller)).toEqual([["incoming", `Open a CAPA for F01, with ${numberOf(w, id)}/F01 as its reference`]]);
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

describe("AU-01 to AU-03 what the programme refuses", () => {
  const nobody = { userId: 0, name: "Hoda Saad", firm: "Audit House", training: "Lead auditor certificate." };

  it("AU-01 only Quality changes the list, and it refuses an auditor it does not have and a change that changes nothing", async () => {
    const w = await makeProgramme();
    const dina = auditor(w, "Dina Lotfy");
    expect(() => saveTraining(w.db, w.rep, dina, "QAS011 again.", T0)).toThrow();
    expect(() => saveTraining(w.db, w.controller, 999, "QAS011 again.", T0)).toThrow("not in the list");
    expect(() => saveTraining(w.db, w.controller, dina, "QAS011 and audit technique, 2 December 2026.", T0)).toThrow("Nothing was changed");
    expect(() => removeAuditor(w.db, w.rep, dina, "Moved to another job.", T0)).toThrow();
    expect(() => removeAuditor(w.db, w.controller, 999, "Moved to another job.", T0)).toThrow("not in the list");
    expect(() => addAuditor(w.db, w.controller, { ...nobody, name: "KARIM FOUAD", firm: "audit house" }, T0)).toThrow("already in the list");
    addAuditor(w.db, w.controller, { ...nobody, name: "Karim Fouad", firm: "Another House" }, T0);
    addAuditor(w.db, w.controller, nobody, T0);
    // Somebody from outside may carry the name of one of ours.
    addAuditor(w.db, w.controller, { ...nobody, name: "Dina Lotfy" }, T0);
    expect(auditors(w.db)).toHaveLength(6);
    expect(() => w.db.prepare("INSERT INTO au_auditors (user_id, name, training, added_at, added_by) VALUES (?, 'Dina Lotfy', 'Trained.', ?, ?)").run(w.author.id, T0, w.controller.id)).toThrow(/UNIQUE/);
    expect(() => w.db.prepare("UPDATE au_auditors SET removed_at = ?, removed_reason = 'No' WHERE id = ?").run(T0, dina)).toThrow("with a reason");
  });

  it("AU-01 an auditor whose account is closed audits nothing new, and the audit finishes without their name on a duty", async () => {
    const w = await makeProgramme();
    const id = start(w);
    w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(w.dm.id);
    expect(() => start(w)).toThrow("approved auditors");
    expect(choices(w.db, { area_department: null, auditee_id: null }).map((c) => c.name)).toEqual(["Dina Lotfy", "Karim Fouad"]);
    expect(duty(w, id, "notice")).toMatchObject({ who: "Quality", ids: [], role: "quality" });
    removeAuditor(w.db, w.controller, auditor(w, "Dina Lotfy"), "Moved to another job.", T0);
    removeAuditor(w.db, w.controller, auditor(w, "Karim Fouad"), "The contract ended.", T0);
    withdrawAudit(w.db, w.approver, id, "The cause was found.", h(1));
    // An audit that has ended holds nobody in the list.
    removeAuditor(w.db, w.controller, auditor(w, "Laila Mansour"), "Left the company.", h(2));
    expect(auditors(w.db)).toEqual([]);
  });

  it("AU-02 only Quality changes what is audited, with the reason, and a third party belongs to no department of ours", async () => {
    const w = await makeProgramme();
    const store = area(w, "Storage and distribution (the store)");
    const change = { name: "", kind: "", department: "TO", pv: false };
    const delta = { name: "", kind: "", department: "QA", pv: false };
    expect(() => addProcesses(w.db, w.rep, T0)).toThrow("does not allow");
    expect(() => retireArea(w.db, w.rep, store, "Closed for good.", T0)).toThrow("does not allow");
    expect(() => retireArea(w.db, w.controller, store, "", T0)).toThrow("reason");
    expect(() => saveArea(w.db, w.controller, 999, change, "It moved there.", T0)).toThrow("choose what is audited");
    expect(() => saveArea(w.db, w.controller, store, { ...change, department: "XX" }, "It moved there.", T0)).toThrow("choose the department");
    expect(() => saveArea(w.db, w.controller, store, change, "", T0)).toThrow("reason");
    expect(() => saveArea(w.db, w.controller, store, { ...change, department: "" }, "Nothing new at all.", T0)).toThrow("Nothing was changed");
    expect(() => saveArea(w.db, w.controller, area(w, "Delta Pharma"), delta, "It is ours now.", T0)).toThrow("Nothing was changed");
    saveArea(w.db, w.controller, store, { ...change, department: "", pv: true }, "It keeps the safety letters.", T0);
    expect(areas(w.db).find((a) => a.id === store)).toMatchObject({ pv: 1, department: null });
    saveArea(w.db, w.controller, store, { ...change, pv: true }, "It moved there.", T0);
    expect(areas(w.db).find((a) => a.id === store)).toMatchObject({ pv: 1, department: "TO" });
    retireArea(w.db, w.controller, store, "The store was given up.", T0);
    expect(processesLeft(w.db), "one that was taken off is not put back by itself").toEqual([]);
    expect(() => w.db.prepare("UPDATE au_areas SET name = 'Another name' WHERE id = ?").run(area(w, "Delta Pharma"))).toThrow("never renamed");
    expect(() => w.db.prepare("INSERT INTO au_areas (name, kind, added_at, added_by) VALUES ('DELTA PHARMA', 'third', ?, ?)").run(T0, w.controller.id)).toThrow(/UNIQUE/);
    saveArea(w.db, w.controller, null, { name: "Storage and distribution (the store)", kind: "process", department: "", pv: false }, "", T0);
    expect(areas(w.db)).toHaveLength(21);
  });

  it("AU-02 a rating takes a day that has passed, is written over while the plan is open, and reads only the last audit that counts", async () => {
    const w = await makeProgramme();
    const store = area(w, "Storage and distribution (the store)");
    const rate = (over: Partial<RatingInput>, by = w.controller, year = 2027) => rateArea(w.db, by, year, store, rating(over), h(100));
    expect(() => rate({})).toThrow("not started yet");
    startPlan(w.db, w.controller, 2027, T0);
    expect(() => rate({}, w.rep)).toThrow("does not allow");
    expect(() => rate({ level: "none" })).toThrow("its risk");
    expect(() => rate({ lastOn: "2026-12-40" })).toThrow("has passed");
    expect(() => rate({ lastOn: "2027-01-10" })).toThrow("has passed");
    expect(() => rate({ year: 2026 })).toThrow("audited next");
    rate({ lastOn: cairoDay(h(100)) });
    expect(() => rate({ lastOn: cairoDay(h(100)) })).toThrow("Nothing was changed");
    rate({ level: "medium", year: 2028, openFindings: "Two labels from 2025." });
    expect(ratingsOf(w.db, planOf(w.db, 2027)!.id)).toMatchObject([{ level: "medium", year: 2028, last_on: null, open_findings: "Two labels from 2025." }]);
    expect(() => w.db.prepare("UPDATE au_ratings SET year = 2026").run()).toThrow("wait longer");
    expect(() => w.db.prepare("UPDATE au_ratings SET year = 2029").run()).toThrow("wait longer");
    // Only a planned or a for-cause audit that reached its closing meeting counts, and its last one.
    const first = sent(w, ["minor", "major"]);
    const follow = held(w, [], { type: "follow_up", followsId: first, cause: "" });
    expect(lastAuditOf(w.db, store)?.number).toBe(numberOf(w, first));
    const later = begun(w);
    expect(lastAuditOf(w.db, store)?.number).toBe(numberOf(w, first));
    step(w, later, "closing", 72);
    expect(lastAuditOf(w.db, store)).toEqual({ on: "2026-12-17", number: numberOf(w, later) });
    strikeStep(w.db, w.controller, later, line(w, later).step("closing")!.id, "It was another meeting.", h(73));
    expect(lastAuditOf(w.db, store)?.number).toBe(numberOf(w, first));
    rate({ lastOn: "2026-12-16" });
    expect(() => rate({ lastOn: "2026-12-15" })).toThrow("cannot be before that");
    finding(w, follow, "minor", 53);
    strikeFinding(w.db, w.controller, follow, findingIds(w, follow)[0], "It was seen before.", h(60));
    expect(openFindingsOf(w.db, store)).toBe(`${numberOf(w, first)}/F01, minor; ${numberOf(w, first)}/F02, major`);
    expect(openFindingsOf(w.db, area(w, "Delta Pharma"))).toBe("");
  });

  it("AU-03 the plan is written by Quality, once for each year, and refuses a day of signature that cannot be", async () => {
    const w = await makeProgramme();
    const text = { strategy: "The whole system by 2029.", room: "Two weeks in June.", qppv: "" };
    expect(() => startPlan(w.db, w.rep, 2027, T0)).toThrow("does not allow");
    expect(() => savePlanText(w.db, w.controller, 2027, text, T0)).toThrow("not started yet");
    expect(() => approvePlan(w.db, w.approver, 2027, signed, T0)).toThrow("not started yet");
    startPlan(w.db, w.controller, 2026, T0);
    startPlan(w.db, w.controller, 2027, T0);
    expect(() => savePlanText(w.db, w.rep, 2027, text, T0)).toThrow("does not allow");
    savePlanText(w.db, w.controller, 2027, text, T0);
    expect(() => savePlanText(w.db, w.controller, 2027, text, T0)).toThrow("Nothing was changed");
    expect(() => w.db.prepare("INSERT INTO au_plans (year, written_at, written_by, approved_at, approved_by) VALUES (2028, ?, ?, ?, ?)").run(T0, w.controller.id, T0, w.approver.id)).toThrow("written first");
    // With three areas left it names them.
    for (const a of areas(w.db).slice(3)) if (!a.pv) rateArea(w.db, w.controller, 2027, a.id, rating(), T0);
    for (const a of areas(w.db)) if (a.pv) rateArea(w.db, w.controller, 2027, a.id, rating({ level: "high", year: 2027 }), T0);
    expect(planMissing(w.db, planOf(w.db, 2027)!, TODAY)[0]).toBe("the risk of Document control, Training and competence and Records and data integrity");
    for (const a of areas(w.db).slice(0, 3)) rateArea(w.db, w.controller, 2027, a.id, rating(), T0);
    planned(w);
    const gone = planned(w, { leadId: 0, month: 5 });
    withdrawAudit(w.db, w.controller, gone, "It is not needed.", h(1));
    expect(planMissing(w.db, planOf(w.db, 2027)!, TODAY)).toEqual(["what the QPPV said of the pharmacovigilance audits"]);
    savePlanText(w.db, w.controller, 2027, { ...text, qppv: "Asked for March." }, T0);
    expect(() => approvePlan(w.db, w.approver, 2027, { ceo: "Amr Adel", ceoOn: "2026-12-13" }, h(1))).toThrow("between the day it was started and today");
    expect(() => approvePlan(w.db, w.approver, 2027, { ceo: "Amr Adel", ceoOn: "13/12/2026" }, h(1))).toThrow("between the day it was started and today");
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    expect(() => approvePlan(w.db, w.approver, 2027, signed, h(2))).toThrow("already approved");
    expect(() => w.db.prepare("UPDATE au_plans SET year = 2031 WHERE year = 2026").run()).toThrow("never rewritten");
    expect(getRecord(w.db, gone)!.state, "the approval wakes no audit that was withdrawn").toBe("withdrawn");
  });

  it("AU-03 without an area of pharmacovigilance nobody asks for the word of the QPPV, and an area off the list is not rated", async () => {
    const w = await makeWorld();
    saveArea(w.db, w.controller, null, { name: "Delta Pharma", kind: "third", department: "", pv: false }, "", T0);
    saveArea(w.db, w.controller, null, { name: "The old store", kind: "process", department: "", pv: false }, "", T0);
    startPlan(w.db, w.controller, 2027, T0);
    savePlanText(w.db, w.controller, 2027, { strategy: "The whole system by 2029.", room: "Two weeks in June.", qppv: "" }, T0);
    rateArea(w.db, w.controller, 2027, area(w, "Delta Pharma"), rating(), T0);
    rateArea(w.db, w.controller, 2027, area(w, "The old store"), rating({ level: "high", year: 2027 }), T0);
    expect(planMissing(w.db, planOf(w.db, 2027)!, TODAY)).toEqual(["an audit of The old store"]);
    retireArea(w.db, w.controller, area(w, "The old store"), "It was given up.", T0);
    expect(planMissing(w.db, planOf(w.db, 2027)!, TODAY)).toEqual([]);
    const empty = await makeWorld();
    startPlan(empty.db, empty.controller, 2027, T0);
    expect(planMissing(empty.db, planOf(empty.db, 2027)!, TODAY)[0]).toBe("the list of what is audited");
  });

  it("AU-03 an audit moves to a month that has not passed, loses its days, and stays once it has begun", async () => {
    const w = await makeProgramme();
    const loose = start(w);
    expect(() => moveAudit(w.db, w.approver, loose, 4, "The QPPV is away.", h(1))).toThrow("not in a yearly plan");
    const id = writtenPlan(w);
    prepare(w, id, { startsOn: "2027-03-14", endsOn: "2027-03-16" });
    expect(() => moveAudit(w.db, w.rep, id, 4, "", h(2))).toThrow();
    expect(() => moveAudit(w.db, w.controller, id, 13, "", h(2))).toThrow("The month");
    expect(() => moveAudit(w.db, w.controller, id, 3, "", h(2))).toThrow("Nothing was changed");
    expect(() => moveAudit(w.db, w.controller, id, 1, "", on("2027-02-03"))).toThrow("January 2027 has passed");
    // While the plan is written, Quality moves it without a reason, and the plan keeps no line of it.
    moveAudit(w.db, w.controller, id, 2, "", on("2027-02-03"));
    expect(line(w, id).audit).toMatchObject({ month: 2, starts_on: null, ends_on: null });
    expect(changesOf(w.db, planOf(w.db, 2027)!.id)).toEqual([]);
    moveAudit(w.db, w.controller, id, 3, "", on("2027-02-03"));
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    expect(() => moveAudit(w.db, w.controller, id, 4, "The QPPV is away.", h(2))).toThrow("does not allow");
    prepare(w, id, { startsOn: "2027-03-14", endsOn: "2027-03-16" }, 2);
    const at = (day: string) => ({ kind: "", at: cairoMinute(on(day)), ref: "", detail: "As the record says.", findingId: 0, document: null });
    confirmIndependent(w.db, w.dm, id, line(w, id).team[0].id, "", null, h(3));
    recordStep(w.db, w.controller, id, { ...at("2027-02-20"), kind: "notice" }, on("2027-02-20"));
    recordStep(w.db, w.controller, id, { ...at("2027-03-14"), kind: "opening" }, on("2027-03-14"));
    expect(() => moveAudit(w.db, w.approver, id, 4, "The QPPV is away.", on("2027-03-14"))).toThrow("It has begun");
  });
});

describe("AU-04 and AU-05 what opening and preparing refuse", () => {
  it("AU-04 a planned audit needs its plan and its month; one that began on paper keeps a month that has passed", async () => {
    const w = await makeProgramme();
    expect(() => planned(w)).toThrow("Start that plan first");
    startPlan(w.db, w.controller, 2026, T0);
    expect(() => planned(w, { year: 2026, month: 0 })).toThrow("The month");
    expect(() => planned(w, { year: 2026, month: 3 })).toThrow("has passed");
    expect(() => planned(w, { year: 2026, month: 13, number: "AUD-2026-03" })).toThrow("The month");
    expect(() => planned(w, { year: 2026, month: 3, number: "AUD-2027-03" })).toThrow("AUD-2026-01");
    const id = planned(w, { year: 2026, month: 3, number: "AUD-2026-03", cause: "Moved from 2025." });
    expect(line(w, id).audit).toMatchObject({ month: 3, plan_year: 2026, cause: "Moved from 2025." });
    expect(line(w, planned(w, { year: 2026, month: 12 })).audit.month).toBe(12);
    expect(() => start(w, { type: "visit" })).toThrow("what kind of audit");
    expect(() => start(w, { startsOn: "", endsOn: "2026-12-20" })).toThrow("the first day");
    expect(() => start(w, { startsOn: "2026-12-20", endsOn: "2026-12-19" })).toThrow("cannot be before the first");
    expect(() => start(w, { startsOn: "2026-12-20", endsOn: "20/12/2026" })).toThrow("cannot be before the first");
    expect(line(w, start(w, { startsOn: "2026-12-20", endsOn: "2026-12-20" })).audit).toMatchObject({ starts_on: "2026-12-20", ends_on: "2026-12-20" });
  });

  it("AU-04 an outside lead auditor has no account, so a person of ours follows the audit to its end", async () => {
    const w = await makeProgramme();
    const karim = auditor(w, "Karim Fouad");
    expect(line(w, start(w, { leadId: karim })).owner).toBe("Mona Adel");
    const id = start(w, { leadId: karim, ownerId: w.author.id });
    expect(line(w, id)).toMatchObject({ owner: "Dina Lotfy", lead: { name: "Karim Fouad", firm: "Audit House" } });
    expect(duty(w, id, "notice")).toMatchObject({ who: "Dina Lotfy" });
    // The owner writes what an outside auditor confirmed. Somebody else does not.
    expect(() => confirmIndependent(w.db, w.rep, id, line(w, id).team[0].id, "His letter of 12 December.", null, h(1))).toThrow();
    expect(() => confirmIndependent(w.db, w.author, id, 999, "His letter of 12 December.", null, h(1))).toThrow("not in the team");
    confirmIndependent(w.db, w.author, id, line(w, id).team[0].id, "His letter of 12 December.", null, h(1));
    joinAudit(w.db, w.controller, id, auditor(w, "Laila Mansour"), true, h(2));
    expect(line(w, id)).toMatchObject({ owner: "Laila Mansour", team: [{ name: "Laila Mansour", lead: 1 }, { name: "Karim Fouad", lead: 0 }] });
    joinAudit(w.db, w.controller, id, karim, true, h(3));
    expect(line(w, id), "the owner stays when the lead is from outside").toMatchObject({ owner: "Laila Mansour", lead: { name: "Karim Fouad" } });
    expect(() => joinAudit(w.db, w.controller, id, karim, true, h(3))).toThrow("already the lead auditor");
  });

  it("AU-04 the team is chosen by the lead auditor or Quality, until the report is finished", async () => {
    const w = await makeProgramme();
    const id = begun(w);
    expect(() => joinAudit(w.db, w.rep2, id, auditor(w, "Dina Lotfy"), false, h(48))).toThrow("Only the lead auditor, or Quality");
    joinAudit(w.db, w.dm, id, auditor(w, "Dina Lotfy"), false, h(48));
    const dina = line(w, id).team[1].id;
    expect(() => leaveAudit(w.db, w.author, id, dina, "No time for it.", h(49))).toThrow("Only the lead auditor, or Quality");
    expect(() => leaveAudit(w.db, w.controller, id, 999, "No time for it.", h(49))).toThrow("not in the team");
    confirmIndependent(w.db, w.author, id, dina, "", null, h(49));
    expect(finding(w, id, "minor"), "one of the team writes too").toBeGreaterThan(0);
    expect(() => addFinding(w.db, w.author, id, { grade: "minor", text: "A label is missing.", evidence: "Shelf 4, seen today.", requirement: "GSDP 15.2", disagreed: "", at: typed(50) }, h(50))).not.toThrow();
    step(w, id, "closing", 54);
    report(w, id);
    expect(() => joinAudit(w.db, w.controller, id, auditor(w, "Karim Fouad"), false, h(57))).toThrow("The report is finished");
    expect(() => leaveAudit(w.db, w.controller, id, dina, "No time for it.", h(57))).toThrow("The report is finished");
    expect(() => w.db.prepare("UPDATE au_team SET removed_at = ?, removed_reason = 'No' WHERE id = ?").run(h(57), dina)).toThrow("with a reason");
    expect(() => w.db.prepare("UPDATE au_team SET added_at = ? WHERE id = ?").run(h(57), dina)).toThrow("with a reason");
  });

  it("AU-04 working two steps below the head of the work is working for them, and a department is known by its code or its name", async () => {
    const w = await makeProgramme();
    const set = (column: string, value: string | null, u: User) => w.db.prepare(`UPDATE users SET ${column} = ? WHERE id = ?`).run(value, u.id);
    const why = (u: User, department: string | null, auditee: User | null) => notIndependent(w.db, u.id, { area_department: department, auditee_id: auditee?.id ?? null });
    set("manager_hr_id", "T-08", w.author);
    expect(why(w.author, null, w.dm)).toBe("Dina Lotfy works for Laila Mansour, who heads the work that is audited.");
    expect(why(w.author, null, w.rep2)).toBeNull();
    expect(why(w.author, null, null)).toBeNull();
    // Two people who name each other as manager do not hold it up.
    set("manager_hr_id", "T-06", w.rep);
    expect(why(w.author, null, w.dm)).toBeNull();
    for (const said of ["HR", "hr department", "Human Resources", "Human Resources Dept", "The Human Resources"]) {
      set("department", said, w.author);
      expect(why(w.author, "HR", null), said).toBe(said === "The Human Resources" ? null : "Dina Lotfy works in that department.");
    }
    expect(why(w.author, null, null)).toBeNull();
    expect(why(w.controller, "HR", null)).toBeNull();
    expect(notIndependent(w.db, null, { area_department: "QA", auditee_id: null })).toBeNull();
    // It is asked again when they confirm: the person may have moved since they joined.
    const id = start(w);
    set("department", "QA", w.dm);
    w.db.prepare("UPDATE au_areas SET department = 'QA' WHERE id = ?").run(line(w, id).audit.area_id);
    expect(() => confirmIndependent(w.db, w.dm, id, line(w, id).team[0].id, "", null, h(1))).toThrow("works in that department");
  });

  it("AU-05 the preparation refuses days that cannot be, an auditee who led it, and a change that changes nothing", async () => {
    const w = await makeProgramme();
    const id = start(w);
    prepare(w, id);
    expect(() => prepare(w, id)).toThrow("Nothing was changed");
    expect(() => prepare(w, id, { objectives: "" })).toThrow("scope and objectives");
    expect(() => prepare(w, id, { startsOn: "", endsOn: "2026-12-17" })).toThrow("the first day");
    expect(() => prepare(w, id, { auditeeId: w.inspector.id })).toThrow("not an Inspector");
    prepare(w, id, { auditeeId: 0, startsOn: "", endsOn: "" });
    expect(line(w, id).audit).toMatchObject({ auditee_id: null, starts_on: null });
    expect(() => step(w, id, "notice", 2)).toThrow("First choose the auditee's head and its dates.");
    expect(duty(w, id, "prepare")?.what).toBe("Choose the auditee's head and its dates");
    prepare(w, id, { auditeeId: w.rep2.id, startsOn: "2026-12-16" });
    // AU-14: the lead auditor says that they are independent as they send the notice, so nothing else is left to write.
    expect(duty(w, id, "write")).toBeUndefined();
    step(w, id, "notice", 2);
    // Sent another way, their word is still asked for.
    expect(duty(w, id, "write")?.what).toBe("Write Laila Mansour's word that they are independent");
    expect(() => step(w, id, "notice", 3)).toThrow("already written");
    expect(() => prepare(w, id, { auditeeId: 0 }, 3, w.controller, "Nobody heads it now.")).toThrow("stay filled in");
    expect(() => prepare(w, id, { startsOn: "", endsOn: "" }, 3, w.controller, "No day is set now.")).toThrow("stay filled in");
    for (const over of [{ objectives: "Only the two freezers." }, { criteria: "GSDP section 15 alone." }, { auditeeId: w.rep.id }, { startsOn: "2026-12-15" }, { endsOn: "2026-12-17" }]) expect(() => prepare(w, id, over, 3)).toThrow("reason");
    // What the auditee was not told needs no reason.
    prepare(w, id, { checklist: "Is each record there?" }, 3);
    expect(line(w, id).audit.checklist).toBe("Is each record there?");
  });

  it("AU-05 the time of each step is after what it stands on, and nobody outside the audit writes one", async () => {
    const w = await makeProgramme();
    const id = start(w);
    prepare(w, id);
    confirmIndependent(w.db, w.dm, id, line(w, id).team[0].id, "", null, h(1));
    step(w, id, "notice", 10);
    expect(() => step(w, id, "opening", 12, { at: typed(9) })).toThrow("cannot be before");
    expect(() => step(w, id, "opening", 12, {}, w.rep2)).toThrow("auditors and Quality");
    expect(() => step(w, id, "lunch" as StepKind, 12, { detail: "", ref: "" })).toThrow();
    expect(() => step(w, id, "closing", 12)).toThrow("Something comes before it: opening meeting held.");
    expect(() => step(w, id, "day_end", 12)).toThrow("Something comes before it: opening meeting held.");
    step(w, id, "opening", 12);
    expect(() => step(w, id, "opening", 13)).toThrow("already written");
    expect(() => step(w, id, "notice", 13)).toThrow("already written");
    const f = finding(w, id, "critical", 14);
    expect(() => step(w, id, "critical_told", 15, { findingId: 0 })).toThrow("choose the critical finding");
    expect(() => step(w, id, "critical_told", 15, { findingId: f, at: typed(13) })).toThrow("cannot be before");
    const minor = finding(w, id, "minor", 14);
    expect(() => step(w, id, "critical_told", 15, { findingId: minor })).toThrow("at this stage");
    expect(() => step(w, id, "sent", 15)).toThrow("Something comes before it");
    step(w, id, "critical_told", 15, { findingId: f, document: { title: "E-mail of the afternoon", sha256: storePdf(w, "Told"), url: "", code: "" } });
    expect(evidenceOf(w.db, id).map((e) => e.title)).toEqual(["E-mail of the afternoon"]);
    expect(line(w, id).step("critical_told", f)?.finding_id).toBe(f);
    expect(line(w, id).step("critical_told", minor)).toBeUndefined();
  });

  it("AU-05 a step struck out is struck once, and a report or an approval is never struck out", async () => {
    const w = await makeProgramme();
    const id = held(w, ["minor"]);
    const of = (kind: StepKind | "report" | "approved") => line(w, id).step(kind)!.id;
    const strike = (event: number, reason = "Wrong day written.", by: User = w.controller) => strikeStep(w.db, by, id, event, reason, h(70));
    expect(() => strike(of("closing"), "Wrong day written.", w.rep2)).toThrow("auditors and Quality");
    expect(() => strike(of("closing"), "")).toThrow("reason");
    expect(() => strike(9999)).toThrow("not in the record");
    const closing = of("closing");
    strike(closing);
    expect(() => strike(closing)).toThrow("already struck out");
    step(w, id, "closing", 55);
    report(w, id);
    expect(() => strike(of("report"))).toThrow("A report is returned");
    expect(() => strike(of("closing"))).toThrow("Return the report first");
    approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
    expect(() => strike(of("approved"))).toThrow("never taken back");
    expect(() => strike(of("closing"))).toThrow("approved on it");
    expect(() => strike(of("opening"))).toThrow("approved on it");
    step(w, id, "sent", 58);
    step(w, id, "feedback", 59, {}, w.rep2);
    expect(() => strike(of("sent"))).toThrow("stands on it");
    strike(of("feedback"));
    strike(of("sent"));
    expect(line(w, id).step("sent")).toBeUndefined();
    expect(() => w.db.prepare("UPDATE au_events SET struck_at = ?, struck_by = ?, struck_reason = 'No' WHERE kind = 'notice'").run(h(71), w.controller.id)).toThrow("with a reason");
    expect(() => w.db.prepare("UPDATE au_events SET struck_at = ?, struck_by = ?, struck_reason = 'Wrong day.' WHERE kind = 'opening'").run(h(71), w.controller.id)).toThrow("so it stays");
  });
});

describe("AU-06 to AU-09 what the findings, the report and the end refuse", () => {
  const same = { grade: "minor", text: "A minor gap in the records.", evidence: "Record 12 of 3 December, read with the storekeeper.", requirement: "GSDP 15.2", disagreed: "" };

  it("AU-06 a finding is corrected only while it stands, by its auditors, and after the audit began", async () => {
    const w = await makeProgramme();
    const id = begun(w);
    expect(() => finding(w, id, "minor", 50, { at: typed(46) })).toThrow("cannot be before");
    const f = finding(w, id, "minor");
    expect(() => editFinding(w.db, w.controller, id, f, same, "Nothing new at all.", h(51))).toThrow("Nothing was changed");
    expect(() => editFinding(w.db, w.controller, id, 999, same, "A better text.", h(51))).toThrow("not in the record");
    expect(() => editFinding(w.db, w.rep2, id, f, { ...same, text: "Nothing at all." }, "A better text.", h(51))).toThrow("written by its auditors");
    editFinding(w.db, w.dm, id, f, { ...same, text: "Two gaps in the records." }, "A better text.", h(51));
    expect(journalOfRecord(w.db, id)[0].comment).toBe("F01 corrected");
    expect(() => strikeFinding(w.db, w.rep2, id, f, "It was found again.", h(52))).toThrow("written by its auditors");
    expect(() => strikeFinding(w.db, w.controller, id, f, "", h(52))).toThrow("reason");
    expect(() => w.db.prepare("UPDATE au_findings SET struck_at = ?, struck_by = ?, struck_reason = 'No' WHERE id = ?").run(h(52), w.controller.id, f)).toThrow();
    strikeFinding(w.db, w.controller, id, f, "It was found again.", h(52));
    expect(() => editFinding(w.db, w.controller, id, f, same, "A better text.", h(53))).toThrow("is struck out");
    expect(() => w.db.prepare("UPDATE au_findings SET text = 'Another text.' WHERE id = ?").run(f)).toThrow();
    expect(findingState(line(w, id), line(w, id).findings[0])).toBe("struck");
    const last = finding(w, id, "major");
    expect(findingState(line(w, id), line(w, id).standing[0])).toBe("found");
    w.db.prepare("INSERT INTO au_findings (record_id, no, grade, text, evidence, requirement, found_at, by_id, recorded_at) VALUES (?, 98, 'minor', 'Found late.', 'Seen late.', 'GSDP', ?, ?, ?)").run(id, h(50), w.controller.id, h(50));
    finding(w, id, "minor");
    expect(() => finding(w, id, "minor")).toThrow("at most 99");
    step(w, id, "closing", 54);
    report(w, id);
    expect(() => editFinding(w.db, w.controller, id, last, same, "A better text.", h(57))).toThrow("The report is finished");
    expect(() => strikeFinding(w.db, w.controller, id, last, "It was found again.", h(57))).toThrow("The report is finished");
    approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
    expect(() => finding(w, id, "minor", 58)).toThrow("The report is approved");
    expect(() => w.db.prepare("INSERT INTO au_findings (record_id, no, grade, text, evidence, requirement, found_at, by_id, recorded_at) VALUES (?, 97, 'minor', 'Found late.', 'Seen late.', 'GSDP', ?, ?, ?)").run(id, h(58), w.controller.id, h(58))).toThrow("never rewritten");
  });

  it("AU-07 the report is written after the opening, finished after the closing, and approved or returned only when there is one", async () => {
    const w = await makeProgramme();
    const text = { sampled: "Ten records.", outcome: "All in order." };
    const id = start(w);
    expect(() => saveReport(w.db, w.controller, id, text, h(1))).toThrow("once the audit has begun");
    const going = begun(w);
    const finish = (over: { at?: string; hours?: number; document?: { title: string; sha256: string; url: string; code: string } } = {}, by: User = w.controller) =>
      finishReport(w.db, by, going, { at: over.at ?? typed(over.hours ?? 55), ref: "", untilOn: "", document: over.document ?? null }, h(over.hours ?? 55));
    saveReport(w.db, w.dm, going, text, h(48));
    expect(() => saveReport(w.db, w.dm, going, text, h(48))).toThrow("Nothing was changed");
    expect(() => saveReport(w.db, w.rep2, going, { ...text, sampled: "Nothing at all." }, h(48))).toThrow("written by its auditors");
    expect(() => finish({ hours: 49 })).toThrow("after the closing meeting");
    expect(() => approveReport(w.db, w.approver, going, { ceo: "" }, h(49))).toThrow("no report waiting");
    expect(() => returnReport(w.db, w.approver, going, "It is too short.", h(49))).toThrow("no report waiting");
    step(w, going, "closing", 54);
    expect(() => finish({ at: typed(53) })).toThrow("cannot be before");
    expect(() => finish({}, w.rep2)).toThrow("written by its auditors");
    finish({ document: { title: "The report as it was sent", sha256: storePdf(w, "Report"), url: "", code: "" } });
    expect(evidenceOf(w.db, going)).toHaveLength(1);
    expect(() => finish()).toThrow("The report is finished");
    expect(() => returnReport(w.db, w.rep2, going, "It is too short.", h(56))).toThrow("returned by a Quality Approver");
    expect(() => returnReport(w.db, w.approver, going, "", h(56))).toThrow("reason");
    // Its own auditor may take it back.
    returnReport(w.db, w.dm, going, "It is too short.", h(56));
    expect(state(w, going)).toBe("report");
    finish({ hours: 57 });
    approveReport(w.db, w.approver, going, { ceo: "" }, h(58));
    expect(() => approveReport(w.db, w.approver, going, { ceo: "" }, h(59))).toThrow("no report waiting");
    expect(line(w, going).step("approved")?.ref).toBe("");
    expect(() => w.db.prepare("UPDATE au_findings SET cause = 'None.', answered_at = ? WHERE record_id = ?").run(h(59), id)).not.toThrow();
  });

  it("AU-08 it is answered once the report is sent, not before the day it was, and not twice with the same words", async () => {
    const w = await makeProgramme();
    const id = held(w, ["minor", "recommendation"]);
    const [f, advice] = findingIds(w, id);
    const words = { cause: "Nobody looked at it.", impact: "Every weekend.", at: typed(60) };
    expect(() => answerFinding(w.db, w.rep2, id, f, words, "", h(60))).toThrow("approved and sent");
    expect(() => w.db.prepare("UPDATE au_findings SET cause = 'Nobody looked.' WHERE id = ?").run(f)).toThrow("once its report is approved");
    report(w, id);
    approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
    expect(() => coverByCapa(w.db, w.approver, id, 999, "CAPA-2026-001", "The same cause.", h(57))).toThrow("not in the record");
    step(w, id, "sent", 58);
    expect(() => answerFinding(w.db, w.rep2, id, f, { ...words, at: typed(57) }, "", h(60))).toThrow("cannot be before");
    answerFinding(w.db, w.rep2, id, f, words, "", h(60));
    expect(() => answerFinding(w.db, w.rep2, id, f, words, "The same again.", h(61))).toThrow("Nothing was changed");
    answerFinding(w.db, w.rep2, id, f, { ...words, impact: "Two weekends." }, "It was looked at again.", h(61));
    answerFinding(w.db, w.rep2, id, f, { ...words, cause: "Nobody had the key.", impact: "Two weekends." }, "It was looked at again.", h(61));
    expect(journalOfRecord(w.db, id)[0]).toMatchObject({ comment: "F01 answered again" });
    expect(journalOfRecord(w.db, id)[0].detail).not.toContain("For Rania");
    answerFinding(w.db, w.rep2, id, advice, { ...words, impact: "" }, "", h(60));
    expect(() => coverByCapa(w.db, w.approver, id, advice, "CAPA-2026-001", "The same cause.", h(61))).toThrow("needs no CAPA");
  });

  it("AU-08 a CAPA answers a finding by its whole reference and its source, and an ended or an unknown one covers nothing", async () => {
    const w = await makeProgramme();
    const held1 = held(w, ["major"]);
    expect(() => coverByCapa(w.db, w.approver, held1, findingIds(w, held1)[0], "CAPA-2026-001", "The same cause.", h(56))).toThrow("approved first");
    const id = sent(w, ["major"]);
    const [f] = findingIds(w, id);
    const ref = `${numberOf(w, id)}/F01`;
    const other = capa(w, ref, { source: "other" });
    expect(line(w, id).standing[0].capas, "its source is not an audit").toEqual([]);
    const cancelled = capa(w, "CMP-2026-009", { source: "other" });
    cancelCapa(w.db, w.approver, cancelled, "It was opened twice.", TODAY);
    expect(() => coverByCapa(w.db, w.approver, id, f, numberOf(w, cancelled), "The same cause.", h(60))).toThrow("Only an open CAPA");
    expect(() => coverByCapa(w.db, w.approver, id, f, "", "The same cause.", h(60))).toThrow("the number of a CAPA");
    expect(() => coverByCapa(w.db, w.approver, id, f, numberOf(w, id), "The same cause.", h(60))).toThrow("the number of a CAPA");
    expect(() => coverByCapa(w.db, w.approver, id, f, numberOf(w, other), "", h(60))).toThrow("why it covers");
    capa(w, ref.toLowerCase());
    expect(line(w, id).standing[0].capas.map((c) => c.covers)).toEqual([false]);
    expect(() => coverByCapa(w.db, w.approver, id, f, numberOf(w, other), "The same cause.", h(60))).toThrow("already there");
  });

  it("AU-08 of two CAPAs both must close, and the day that counts is that of the first one of its weight", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major"]);
    const [f] = findingIds(w, id);
    answered(w, id);
    const ref = `${numberOf(w, id)}/F01`;
    const a = capa(w, ref);
    const b = capa(w, ref);
    // The store never lets this day change, so the test takes that lock away.
    for (const t of w.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%who opened it and when never change%'").all() as { name: string }[]) w.db.exec(`DROP TRIGGER ${t.name}`);
    w.db.prepare("UPDATE qa_records SET opened_at = ? WHERE id = ?").run(h(80), a);
    w.db.prepare("UPDATE qa_records SET opened_at = ? WHERE id = ?").run(h(70), b);
    expect(duty(w, id, "capa:F01", 90)?.done).toBe(h(70));
    expect(findingState(line(w, id), line(w, id).standing[0])).toBe("doing");
    endCapa(w, a);
    expect(() => closeFinding(w.db, w.dm, id, f, { note: "The log is complete.", document: null }, h(91))).toThrow(`${numberOf(w, b)} is still open`);
    expect(() => w.db.prepare("UPDATE au_findings SET closed_at = ?, closed_by = ?, closed_note = 'All is well.' WHERE id = ?").run(h(91), w.dm.id, f)).toThrow("when its CAPA is closed");
    expect(duty(w, id, "wait:F01", 91)).toMatchObject({ who: "Rania Fathy", elsewhere: true });
    expect(isMine(w.rep2, line(w, id, 91), duty(w, id, "wait:F01", 91)!), "it stands in the list of the CAPA").toBe(false);
    endCapa(w, b);
    expect(findingState(line(w, id), line(w, id).standing[0])).toBe("check");
    const close = (by: User, over = {}) => closeFinding(w.db, by, id, f, { note: "The log is complete.", document: { title: "The log of January", sha256: storePdf(w, "Log"), url: "", code: "" }, ...over }, h(92));
    expect(() => close(w.rep2)).toThrow("auditors and Quality");
    // The head of what was audited never checks it, even with a role in Quality.
    expect(mayCheck(w.db, { ...w.controller, id: w.rep2.id }, line(w, id), { answered_id: w.rep.id })).toBe(false);
    close(w.dm);
    expect(evidenceOf(w.db, id)).toHaveLength(1);
    expect(findingState(line(w, id), line(w, id).standing[0])).toBe("closed");
    expect(() => close(w.dm)).toThrow("already closed");
    expect(() => coverByCapa(w.db, w.approver, id, f, numberOf(w, b), "The same cause.", h(93))).toThrow("needs no CAPA");
  });

  it("AU-09 a follow-up that was withdrawn checks nothing, and the first audit hears when its report is approved", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["critical"]);
    answered(w, id);
    endCapa(w, capa(w, `${numberOf(w, id)}/F01`, { priority: "critical" }));
    const none = start(w, { type: "follow_up", followsId: id, cause: "" });
    expect(journalOfRecord(w.db, id)[0].comment).toBe(`Follow-up audit ${numberOf(w, none)} opened`);
    withdrawAudit(w.db, w.approver, none, "Another day is chosen.", h(85));
    expect(line(w, id).followUps).toEqual([]);
    expect(findingState(line(w, id), line(w, id).standing[0])).toBe("follow");
    expect(duty(w, id, "follow", 91)?.what).toBe("Have its critical findings checked by a follow-up audit");
    const second = held(w, [], { type: "follow_up", followsId: id, cause: "" });
    report(w, second);
    approveReport(w.db, w.approver, second, { ceo: "" }, h(92));
    expect(journalOfRecord(w.db, id)[0].comment).toBe(`The report of follow-up audit ${numberOf(w, second)} was approved`);
    expect(duty(w, id, "follow", 92)).toMatchObject({ done: h(92), what: "Have its critical findings checked by a follow-up audit" });
    expect(noticeDue(line(w, second))).toBe("2026-12-02");
  });

  it("AU-09 who audited does not close it, and a plan being written lets Quality take an audit out", async () => {
    const w = await makeProgramme();
    addAuditor(w.db, w.controller, { userId: w.approver.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    const id = begun(w);
    joinAudit(w.db, w.controller, id, auditor(w, "Youssef Kamal"), false, h(48));
    confirmIndependent(w.db, w.approver, id, line(w, id).team[1].id, "", null, h(48));
    expect(() => closeAudit(w.db, w.approver, id, "All is done.", h(50))).toThrow("You audited it");
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'All is well.' WHERE id = ?").run(h(58), TODAY, w.approver.id, id)).toThrow("approved and sent");
    const fine = sent(w, []);
    expect(() => closeAudit(w.db, w.approver, fine, "", h(60))).toThrow("its conclusion");
    startPlan(w.db, w.controller, 2027, T0);
    const inPlan = planned(w);
    expect(() => withdrawAudit(w.db, w.rep2, inPlan, "It is not needed.", h(2))).toThrow();
    expect(() => withdrawAudit(w.db, w.controller, inPlan, "", h(2))).toThrow("reason");
    withdrawAudit(w.db, w.controller, inPlan, "It is not needed.", h(2));
    expect(getRecord(w.db, inPlan)!.state).toBe("withdrawn");
    expect(changesOf(w.db, planOf(w.db, 2027)!.id)).toEqual([]);
    const loose = start(w);
    expect(() => w.db.prepare("UPDATE qa_records SET state = 'withdrawn', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'No need.' WHERE id = ?").run(h(3), TODAY, w.controller.id, loose)).toThrow("by a Quality Approver");
    withdrawAudit(w.db, w.approver, loose, "It is not needed.", h(3));
    expect(() => w.db.prepare("UPDATE au_audits SET risks = 'Other' WHERE record_id = ?").run(loose)).toThrow("never changed");
  });
});

describe("AU-10 and AU-11 the clocks, the lists and the reports", () => {
  it("AU-10 each step has its limit, and the next one is the nearest", async () => {
    const w = await makeProgramme();
    const id = start(w, { startsOn: "2026-12-16", endsOn: "2026-12-17" });
    const end = (day: string) => `${day}T21:59:00.000Z`;
    expect(line(w, id).duties.map((d) => [d.key, d.due, d.who])).toEqual([["write", end("2026-12-16"), "Laila Mansour"], ["notice", null, "Laila Mansour"], ["opening", end("2026-12-16"), "Laila Mansour"]]);
    expect(line(w, id).next).toMatchObject({ who: "Laila Mansour", whoId: w.dm.id, due: "2026-12-16", late: false, tab: "prepare" });
    expect(line(w, id, 70).next?.late).toBe(true);
    const going = begun(w, { endsOn: "2026-12-17" });
    expect(duty(w, going, "closing", 48)?.due).toBe(end("2026-12-17"));
    expect(duty(w, begun(w), "closing", 48)?.due).toBe(end("2026-12-16"));
    const done = sent(w, ["minor"], { areaId: area(w, "Delta Pharma") });
    for (const key of ["report", "approve", "sent", "maker_report"]) expect(duty(w, done, key, 58), key).toMatchObject({ due: end("2026-12-30") });
    expect(duty(w, done, "approve", 58)).toMatchObject({ done: h(57), late: false, who: "Quality Approver", part: "approver" });
    expect(duty(w, done, "answer:F01", 58)?.due).toBe(end("2027-01-15"));
    expect(line(w, done, 58).next?.what).toContain("Send the report to the third party");
    step(w, done, "maker_report", 59);
    expect(stageOf(line(w, done, 59))).toBe("answer");
    // An auditee whose account is closed answers through Quality.
    w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(w.rep2.id);
    expect(duty(w, done, "answer:F01", 59)).toMatchObject({ who: "Quality", role: "quality" });
    const next = await makeProgramme();
    const planning = writtenPlan(next);
    approvePlan(next.db, next.approver, 2027, signed, h(1));
    expect(duty(next, planning, "prepare", 60)).toMatchObject({ what: "Choose its dates. It is planned for March", due: end("2027-03-17") });
    expect(noticeDue(line(next, planning))).toBe("2027-03-17");
  });

  it("AU-10 the log is filtered by type, by what is late and by what is mine", async () => {
    const w = await makeProgramme();
    const late = start(w, { startsOn: "2026-12-15" });
    const calm = start(w, { startsOn: "2026-12-28", leadId: auditor(w, "Dina Lotfy") });
    const numbers = (u: User, f: Parameters<typeof listAudits>[2]) => listAudits(w.db, u, f, h(40)).map((r) => r.id);
    expect(numbers(w.controller, { view: "late" })).toEqual([late]);
    expect(numbers(w.controller, { type: "inspection" })).toEqual([]);
    expect(numbers(w.controller, { type: "for_cause" })).toEqual([calm, late]);
    expect(numbers(w.dm, { view: "mine" })).toEqual([late]);
    expect(numbers(w.controller, { view: "mine" })).toEqual([]);
    expect(numbers(w.rep2, { view: "mine" }), "the auditee owes nothing yet").toEqual([]);
    const told = sent(w, ["minor"]);
    expect(listAudits(w.db, w.rep2, { view: "mine" }, h(59)).map((r) => r.id)).toEqual([told]);
    answered(w, told, 59);
    expect(listAudits(w.db, w.approver, { view: "mine" }, h(59)).map((r) => r.id)).toEqual([told]);
    expect(aboutAudit(line(w, told))).toBe("For-cause audit, 16 Dec 2026");
    startPlan(w.db, w.controller, 2027, T0);
    expect(aboutAudit(line(w, planned(w)))).toBe("Planned audit, March 2027");
    withdrawAudit(w.db, w.approver, late, "It is not needed.", h(40));
    expect(listFindings(w.db, w.controller, h(60)).map(({ r }) => r.id)).toEqual([told]);
  });

  it("AU-10 the review counts what is open and late, with the overdue actions of the CAPAs", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major", "recommendation"]);
    held(w, ["minor"]);
    const c = capa(w, `${numberOf(w, id)}/F01`);
    const act = (no: number, due: string, status: string) => w.db.prepare(
      "INSERT INTO qa_actions (record_id, rev, no, kind, text, proof, owner_id, due_on, first_due_on, status) VALUES (?, 1, ?, 'corrective', 'Fit an alarm.', 'The photo.', ?, ?, ?, ?)").run(c, no, w.rep2.id, due, due, status);
    for (const [no, due, status] of [[1, "2026-12-20", "open"], [2, "2026-12-21", "open"], [3, "2026-12-01", "verified"]] as const) act(no, due, status);
    const review = () => reviewOf(w.db, listAudits(w.db, w.controller, { view: "all" }, h(60)), "2026-12-21");
    expect(review()).toEqual({ open: 2, findings: 2, late: [], overdueActions: [`${numberOf(w, c)}/C1`] });
    answered(w, id);
    closeFinding(w.db, w.dm, id, findingIds(w, id)[1], { note: "The label was changed.", document: null }, h(61));
    expect(review().findings).toBe(1);
    expect(() => reviewLog(w.db, w.controller, "", h(61))).toThrow("what the review found");
  });

  it("AU-10 the figures tell what was done from what was not, and count each CAPA once", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major", "minor"]);
    const c = capa(w, `${numberOf(w, id)}/F01 and ${numberOf(w, id)}/F02`);
    answered(w, id);
    step(w, id, "feedback", 61, {}, w.rep2);
    const gone = start(w);
    withdrawAudit(w.db, w.approver, gone, "The cause was found.", h(1));
    const held1 = held(w, [], { areaId: area(w, "Delta Pharma") });
    const f = (hours = 62) => figuresOf(w.db, 2026, h(hours));
    expect(f()).toMatchObject({ forCause: 2, withdrawn: [numberOf(w, gone)], capas: { open: 1, closed: 0 }, overdue: [], notice: [0, 0], report: [1, 1], answers: [2, 2], feedback: 1, changes: 0, closed: 0 });
    expect(f().byArea.map((a) => [a.area, a.audits, a.open])).toEqual([["Delta Pharma", 1, 0], ["Storage and distribution (the store)", 1, 2]]);
    endCapa(w, c);
    closeFinding(w.db, w.dm, id, findingIds(w, id)[1], { note: "The label was changed.", document: null }, h(91));
    expect(f(92)).toMatchObject({ closed: 1, capas: { open: 0, closed: 1 } });
    expect(f(92).byArea[1]).toMatchObject({ findings: 2, open: 1 });
    expect(f(500), "a report that is late counts against the time").toMatchObject({ report: [1, 2], overdue: [numberOf(w, held1)] });
    expect(figuresOf(w.db, 2027, h(62))).toMatchObject({ planned: 0, byArea: [] });
    const row = (first: string) => auditFigures(w.db, w.controller, { from: "", to: "" }).find((r) => r.cells[0] === first)?.cells;
    expect(row("For-cause audits")?.[1]).toBe("2");
    expect(row("Findings closed")?.[1]).toContain("1 of 2");
    expect(row("Areas by risk")).toBeUndefined();
  });

  it("AU-10 the reports show each audit and each finding in their days, with what is due and what is done", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major", "recommendation"]);
    const all = { from: "", to: "" };
    expect(auditRows(w.db, w.controller, all).map((r) => r.cells.slice(0, 7))).toEqual([[numberOf(w, id), "Storage and distribution (the store)", "For-cause audit", "16 Dec 2026", "Laila Mansour", "Major: 1. Recommendation: 1", "Findings being answered"]]);
    expect(auditRows(w.db, w.controller, { from: "2026-12-17", to: "" })).toEqual([]);
    expect(auditRows(w.db, w.controller, { from: "", to: "2026-12-15" })).toEqual([]);
    expect(auditRows(w.db, w.controller, { from: "2026-12-16", to: "2026-12-16" })).toHaveLength(1);
    const rows = (today = "2026-12-20") => findingRows(w.db, w.controller, all, today).map((r) => [r.cells[0], r.cells[3], r.cells[4], r.cells[5], r.cells[6], r.cells[8], r.late]);
    expect(rows()).toEqual([[`${numberOf(w, id)}/F01`, "Not yet", "Rania Fathy", "15 Jan 2027", "", "To be answered", false], [`${numberOf(w, id)}/F02`, "None is needed", "Rania Fathy", "15 Jan 2027", "", "To be answered", false]]);
    expect(rows("2027-01-15")[0].at(-1)).toBe(false);
    expect(rows("2027-01-16")[0].at(-1)).toBe(true);
    answered(w, id);
    const c = capa(w, `${numberOf(w, id)}/F01`, { ownerId: w.author.id });
    const act = (no: number, due: string, status: string, reported: string | null) => w.db.prepare(
      "INSERT INTO qa_actions (record_id, rev, no, kind, text, proof, owner_id, due_on, first_due_on, status, reported_on) VALUES (?, 1, ?, 'corrective', 'Fit an alarm.', 'The photo.', ?, ?, ?, ?, ?)").run(c, no, w.rep2.id, due, due, status, reported);
    act(1, "2026-12-22", "verified", "2026-12-21");
    act(2, "2026-12-28", "open", null);
    act(3, "2027-06-01", "withdrawn", null);
    expect(rows()).toEqual([[`${numberOf(w, id)}/F01`, numberOf(w, c), "Dina Lotfy", "28 Dec 2026", "", "Actions under way", false], [`${numberOf(w, id)}/F02`, "None is needed", "Rania Fathy", "15 Jan 2027", showDate(cairoDay(h(60))), "To be checked", false]]);
    w.db.prepare("UPDATE qa_actions SET status = 'reported', reported_on = '2026-12-27' WHERE record_id = ? AND no = 2").run(c);
    expect(rows("2027-02-01")[0].slice(3)).toEqual(["28 Dec 2026", "27 Dec 2026", "Actions under way", false]);
    expect(findingRows(w.db, w.controller, { from: "2026-12-17", to: "" }, TODAY)).toEqual([]);
    expect(findingRows(w.db, w.controller, { from: "", to: "2026-12-15" }, TODAY)).toEqual([]);
    const next = await makeProgramme();
    const plan = writtenPlan(next);
    approvePlan(next.db, next.approver, 2027, signed, h(1));
    expect(auditRows(next.db, next.controller, { from: "2027-03-01", to: "2027-03-01" }).map((r) => [r.cells[0], r.cells[3], r.cells[5]])).toEqual([[numberOf(next, plan), "March 2027", ""]]);
    const areasRow = auditFigures(next.db, next.controller, all).find((r) => r.cells[0] === "Areas by risk");
    expect(areasRow?.cells).toEqual(["Areas by risk", "21", "In the plan of 2027. High: 1. Medium: 0. Low: 20"]);
  });

  it("AU-10 a planned audit enters To Do a month before its notice is due, and each auditor is asked for their word", async () => {
    const w = await makeProgramme();
    const id = writtenPlan(w);
    joinAudit(w.db, w.controller, id, auditor(w, "Dina Lotfy"), false, T0);
    const titles = (u: User, day: string) => todoFor(w.db, u, day).filter((t) => t.module === "Audits").map((t) => t.key);
    expect(titles(w.author, "2027-03-01"), "nothing of a plan being written").toEqual([]);
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    // The notice of an audit in March with no day is due on 17 March, and thirty days before it is 15 February.
    expect(titles(w.author, "2027-02-14")).toEqual([]);
    expect(titles(w.author, "2027-02-15")).toEqual([`au-word:${line(w, id).team[1].id}`]);
    expect(titles(w.dm, "2027-02-14")).toEqual([]);
    // The lead auditor says it as they send the notice (AU-14), so has the preparation before them and no word of its own.
    expect(titles(w.dm, "2027-02-15").some((k) => k.startsWith("au:"))).toBe(true);
    expect(titles(w.dm, "2027-02-15").some((k) => k.startsWith("au-word:"))).toBe(false);
    confirmIndependent(w.db, w.author, id, line(w, id).team[1].id, "", null, h(2));
    expect(titles(w.author, "2027-02-15")).toEqual([]);
    expect(titles(w.inspector, "2027-02-15")).toEqual([]);
  });

  it("AU-10 the programme asks for the plan, the summary and the audits that are due, each in its time", async () => {
    const w = await makeProgramme();
    startPlan(w.db, w.controller, 2027, T0);
    expect(programmeDuties(w.db, "2026-12-31").map((d) => [d.key, d.detail]), "this year had none to ask for").toEqual([["plan:2027", "Finish writing it"]]);
    expect(programmeDuties(w.db, "2026-11-30")).toEqual([]);
    savePlanText(w.db, w.controller, 2027, { strategy: "Pharmacovigilance every year.", room: "Two weeks in June.", qppv: "Asked for March." }, T0);
    for (const a of areas(w.db)) rateArea(w.db, w.controller, 2027, a.id, a.pv ? rating({ level: "high", year: 2027 }) : rating(), T0);
    const id = planned(w);
    const [ready] = programmeDuties(w.db, TODAY);
    expect(ready).toMatchObject({ who: "Quality Approver", detail: "It is written. Approve it, with the signature of the Chief Executive Officer", due: "2027-01-31" });
    expect([ready.mine(w.approver), ready.mine(w.controller), ready.mine(w.rep)]).toEqual([true, false, false]);
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    expect(programmeDuties(w.db, "2027-11-30")).toEqual([]);
    expect(programmeDuties(w.db, "2027-12-01").map((d) => [d.key, d.detail])).toEqual([["plan:2028", "Start it, with the risk of each area"]]);
    expect(() => writeSummary(w.db, w.rep, 2027, { text: "One audit was planned and not held.", ceo: "Amr Adel", ceoOn: "2028-01-02" }, on("2028-01-02"))).toThrow("does not allow");
    expect(() => writeSummary(w.db, w.controller, 2026, { text: "One audit was planned and not held.", ceo: "Amr Adel", ceoOn: "2028-01-02" }, on("2028-01-02"))).toThrow("no approved plan");
    for (const ceoOn of ["2027-12-31", "2028-01-03", "soon"]) expect(() => writeSummary(w.db, w.controller, 2027, { text: "One audit was planned and not held.", ceo: "Amr Adel", ceoOn }, on("2028-01-02"))).toThrow("received it");
    writeSummary(w.db, w.controller, 2027, { text: "One audit was planned and not held.", ceo: "Amr Adel", ceoOn: "2028-01-01" }, on("2028-01-01"));
    expect(programmeDuties(w.db, "2028-01-02").map((d) => d.key)).toEqual(["plan:2028"]);
    expect(summaryOf(w.db, 2027)?.figures).toMatchObject({ planned: 1, notDone: [numberOf(w, id)] });
    startPlan(w.db, w.controller, 2028, on("2028-01-02"));
    expect(planOf(w.db, 2028)).toMatchObject({ strategy: "Pharmacovigilance every year.", room: "Two weeks in June.", qppv: "" });
  });

  it("AU-10 the review of the log is no duty of its own: it is read with the page of the month", async () => {
    const w = await makeProgramme();
    sent(w, []);
    expect(programmeDuties(w.db, "2027-01-20")).toEqual([]);
    expect(readsProgramme(w.inspector)).toBe(true);
    expect(readsProgramme(w.rep)).toBe(false);
  });

  it("AU-11 an auditor who left the team no longer sees the audit, and the auditee writes only their own part", async () => {
    const w = await makeProgramme();
    const id = start(w);
    joinAudit(w.db, w.controller, id, auditor(w, "Dina Lotfy"), false, h(1));
    expect(readsPrepared(w.author, line(w, id))).toBe(true);
    leaveAudit(w.db, w.controller, id, line(w, id).team[1].id, "No time for it.", h(1));
    expect(seenRecord(w.db, w.author, "audit", id)).toBeNull();
    const done = sent(w, ["minor"]);
    expect(() => step(w, done, "feedback", 59, {}, w.rep2)).not.toThrow();
    expect(() => step(w, done, "qppv_told", 59, {}, w.rep2)).toThrow("auditors and Quality");
    expect(() => step(w, done, "qppv_report", 59)).toThrow("at this stage");
    expect(() => step(w, done, "maker_report", 59)).toThrow("at this stage");
    expect(() => step(w, done, "qppv_plan", 59)).toThrow("at this stage");
  });
});

describe("AU-12 what an inspection asks", () => {
  it("AU-12 its host and the QPPV are asked for, its questions end with it, and it has no limit of ours", async () => {
    const w = await makeProgramme();
    const id = start(w, { type: "inspection", leadId: 0, ownerId: w.controller.id, cause: "", contact: "Two inspectors", areaId: area(w, "Pharmacovigilance"), auditeeId: 0, startsOn: "2026-12-15" });
    expect(line(w, id).duties.map((d) => d.key)).toEqual(["prepare", "host", "qppv_told", "opening"]);
    expect(duty(w, id, "prepare")?.what).toBe("Choose the head of the area inspected");
    expect(duty(w, id, "qppv_told")).toMatchObject({ what: "Tell the QPPV of the inspection", due: "2026-12-15T21:59:00.000Z" });
    expect(() => step(w, id, "opening", 2)).toThrow("Before it opens: the head of the area inspected.");
    prepare(w, id, { auditeeId: w.reviewer.id, agenda: "Salma hosts, Mona takes notes, room 2." });
    expect(line(w, id).duties.map((d) => d.key)).toEqual(["qppv_told", "opening"]);
    step(w, id, "opening", 2);
    step(w, id, "qppv_told", 3);
    step(w, id, "closing", 8);
    for (const kind of ["asked", "day_end", "feedback"] as StepKind[]) expect(() => step(w, id, kind, 9), kind).toThrow();
    expect(duty(w, id, "report", 9)).toMatchObject({ due: null, what: "Write the Authority's report, with the day its answer is due" });
    finding(w, id, "major", 8);
    saveReport(w.db, w.controller, id, { sampled: "The safety file.", outcome: "One finding, as heard." }, h(9));
    expect(() => finishReport(w.db, w.controller, id, { at: typed(20), ref: "EDA 44/2026", untilOn: "2026-12-14", document: null }, h(20))).toThrow("after its report");
    finishReport(w.db, w.controller, id, { at: typed(20), ref: "EDA 44/2026", untilOn: "2026-12-15", document: null }, h(20));
    expect(line(w, id).step("report")).toMatchObject({ ref: "EDA 44/2026", until_on: "2026-12-15" });
    approveReport(w.db, w.approver, id, { ceo: "" }, h(21));
    step(w, id, "sent", 22);
    expect(line(w, id, 22).duties.filter((d) => !d.done).map((d) => [d.key, d.due])).toEqual([
      ["qppv_report", null], ["answer:F01", "2026-12-15T21:59:00.000Z"], ["qppv_plan", null], ["authority_answer", "2026-12-15T21:59:00.000Z"],
    ]);
    const clean = start(w, { type: "inspection", leadId: 0, ownerId: w.controller.id, cause: "", contact: "", auditeeId: w.rep2.id });
    step(w, clean, "opening", 2);
    step(w, clean, "closing", 8);
    report(w, clean, 20);
    approveReport(w.db, w.approver, clean, { ceo: "" }, h(21));
    step(w, clean, "sent", 22);
    expect(() => step(w, clean, "authority_answer", 23), "nothing was found, so nothing is answered").toThrow("Every finding is answered first");
    expect(state(w, clean, 23)).toBe("close");
  });

  it("AU-12 an inspection of Quality needs no signature of the Chief Executive Officer", async () => {
    const w = await makeProgramme();
    const id = start(w, { type: "inspection", leadId: 0, ownerId: w.controller.id, cause: "", contact: "", areaId: area(w, "Deviations"), auditeeId: w.controller.id });
    step(w, id, "opening", 2);
    step(w, id, "closing", 8);
    report(w, id, 20);
    approveReport(w.db, w.approver, id, { ceo: "" }, h(21));
    expect(line(w, id).step("approved")?.ref).toBe("");
  });
});

describe("AU-01 to AU-12 the last words of each rule", () => {
  const ratedAll = (w: World, year: number, hours = 0) => { for (const a of areas(w.db)) rateArea(w.db, w.controller, year, a.id, a.pv ? rating({ level: "high", year }) : rating({ year: year + 2 }), h(hours)); };

  it("AU-02 an area without its name is asked for by what it is, and an audit that never closed audited nothing", async () => {
    const w = await makeProgramme();
    expect(() => saveArea(w.db, w.controller, null, { name: "", kind: "third", department: "", pv: false }, "", T0)).toThrow("the name of the third party");
    expect(() => saveArea(w.db, w.controller, null, { name: "", kind: "process", department: "", pv: false }, "", T0)).toThrow("the name of the process");
    const id = begun(w);
    expect(lastAuditOf(w.db, line(w, id).audit.area_id)).toBeNull();
  });

  it("AU-03 only a Quality Approver approves a plan, and then neither its words nor a rating changes", async () => {
    const w = await makeProgramme();
    const id = writtenPlan(w);
    expect(() => approvePlan(w.db, w.controller, 2027, signed, h(1))).toThrow("does not allow");
    expect(() => withdrawAudit(w.db, w.dm, id, "It is not needed.", h(1)), "its lead auditor does not take it out of the plan").toThrow("does not allow");
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    expect(searchAudit(w.db, { action: "Yearly Audit Plan approved" })[0].summary).toMatch(/It holds 1 audit\.$/);
    expect(() => savePlanText(w.db, w.controller, 2027, { strategy: "Another strategy.", room: "None at all.", qppv: "" }, h(2))).toThrow("An audit is added to it or moved, with the reason");
    expect(() => planned(w, { month: 6, reason: "The Authority asked for it." }, h(2))).toThrow("does not allow");
    const loose = start(w);
    expect(() => withdrawAudit(w.db, w.controller, loose, "It is not needed.", h(2))).toThrow("Only a Quality Approver withdraws it");
    const two = await makeProgramme();
    writtenPlan(two);
    planned(two, { month: 5 });
    approvePlan(two.db, two.approver, 2027, signed, h(1));
    expect(searchAudit(two.db, { action: "Yearly Audit Plan approved" })[0].summary).toMatch(/It holds 2 audits\.$/);
  });

  it("AU-03 the summary of the year before is missing from the first of January, and a plan being written asks for no audit", async () => {
    const w = await makeProgramme();
    startPlan(w.db, w.controller, 2026, T0);
    ratedAll(w, 2026);
    expect(uncovered(w.db, planOf(w.db, 2026)!).map((g) => g.area)).toEqual(["Pharmacovigilance"]);
    expect(programmeDuties(w.db, TODAY).map((d) => d.key)).toEqual(["plan:2026", "plan:2027"]);
    const x = await makeProgramme();
    writtenPlan(x);
    approvePlan(x.db, x.approver, 2027, signed, h(1));
    startPlan(x.db, x.controller, 2028, on("2027-12-20"));
    const summary = (today: string) => planMissing(x.db, planOf(x.db, 2028)!, today).includes("the summary of 2027");
    expect([summary("2027-12-31"), summary("2028-01-01")]).toEqual([false, true]);
  });

  it("AU-04 each way round the team, it is our own rule that refuses, and the history says who left and who follows it", async () => {
    const w = await makeProgramme();
    const id = start(w, { leadId: auditor(w, "Karim Fouad"), ownerId: w.author.id });
    expect(() => prepare(w, start(w), { auditeeId: w.dm.id })).toThrow("Laila Mansour heads the work that is audited.");
    joinAudit(w.db, w.controller, id, auditor(w, "Laila Mansour"), false, h(1));
    expect(journalOfRecord(w.db, id)[0]).toMatchObject({ comment: "Laila Mansour joined the team", detail: "" });
    leaveAudit(w.db, w.controller, id, line(w, id).team[1].id, "No time for it.", h(1));
    const left = searchAudit(w.db, { action: "left the team" })[0];
    expect([left.before_json, left.after_json].map((x) => JSON.parse(x as string).team)).toEqual([["Karim Fouad", "Laila Mansour"], ["Karim Fouad"]]);
    joinAudit(w.db, w.controller, id, auditor(w, "Dina Lotfy"), true, h(2));
    expect(journalOfRecord(w.db, id)[0], "they followed it already").toMatchObject({ comment: "Dina Lotfy leads the audit", detail: "" });
    joinAudit(w.db, w.controller, id, auditor(w, "Laila Mansour"), true, h(2));
    expect(journalOfRecord(w.db, id)[0]).toMatchObject({ comment: "Laila Mansour leads the audit", detail: "And follows it to its end." });
    w.db.prepare("UPDATE users SET department = 'Quality Assurance', manager_hr_id = NULL WHERE id = ?").run(w.author.id);
    const own = start(w, { areaId: area(w, "Deviations"), leadId: auditor(w, "Laila Mansour"), auditeeId: w.controller.id });
    const quality = (w.db.prepare("SELECT name FROM departments WHERE code = 'QA'").get() as { name: string }).name;
    w.db.prepare("UPDATE users SET department = ? WHERE id = ?").run(quality, w.author.id);
    expect(() => joinAudit(w.db, w.controller, own, auditor(w, "Dina Lotfy"), false, h(2))).toThrow("Dina Lotfy works in that department.");
  });

  it("AU-05 an audit of January that a paper log holds keeps its month, a reason that was given is kept, and a prepared audit that began is closed to changes", async () => {
    const w = await makeProgramme();
    startPlan(w.db, w.controller, 2026, T0);
    expect(line(w, planned(w, { year: 2026, month: 1, number: "AUD-2026-01" })).audit.month).toBe(1);
    const id = start(w);
    prepare(w, id, {}, 1, w.controller, "The checklist of last year was used.");
    expect(journalOfRecord(w.db, id)[0].detail).toContain("The checklist of last year was used.");
    const going = begun(w);
    expect(() => prepare(w, going, { risks: "Another risk." }, 48)).toThrow("so its preparation is never rewritten");
  });

  it("AU-07 the history counts the findings of a report in words", async () => {
    const w = await makeProgramme();
    const said = (id: number) => journalOfRecord(w.db, id).find((j) => j.comment === "Report finished")?.detail;
    expect(said(sent(w, ["minor"]))).toMatch(/1 finding$/);
    expect(said(sent(w, ["minor", "major"]))).toMatch(/2 findings$/);
    expect(said(sent(w, []))).toMatch(/No findings$/);
  });

  it("AU-08 only the auditee or Quality answers, and a CAPA is waited for once the finding is answered", async () => {
    const w = await makeProgramme();
    const id = sent(w, ["major"]);
    expect(() => answerFinding(w.db, w.dm, id, findingIds(w, id)[0], { cause: "Nobody looked at it.", impact: "Every weekend.", at: typed(60) }, "", h(60))).toThrow("Rania Fathy answers it, or Quality writes the answer");
    capa(w, `${numberOf(w, id)}/F01`);
    expect(keys(w, id, 60)).not.toContain("wait:F01");
    answered(w, id);
    expect(keys(w, id, 60)).toContain("wait:F01");
    const light = sent(w, ["major"]);
    capa(w, `${numberOf(w, light)}/F01`, { priority: "minor" });
    answered(w, light);
    expect(keys(w, light, 60)).toEqual(["capa:F01"]);
  });

  it("AU-08 the plans of the CAPAs go to the QPPV only when something is to be put right", async () => {
    const w = await makeProgramme();
    const pv = { areaId: area(w, "Pharmacovigilance"), auditeeId: w.reviewer.id };
    const audited = (grade: Grade) => {
      const id = start(w, pv);
      prepare(w, id);
      confirmIndependent(w.db, w.dm, id, line(w, id).team[0].id, "", null, h(1));
      step(w, id, "qppv_told", 2);
      step(w, id, "notice", 2);
      step(w, id, "opening", 47);
      finding(w, id, grade);
      step(w, id, "closing", 54);
      report(w, id);
      approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
      step(w, id, "sent", 58);
      return id;
    };
    const advice = audited("recommendation");
    const minor = audited("minor");
    expect([stepOpen(line(w, advice), "qppv_plan"), stepOpen(line(w, minor), "qppv_plan")]).toEqual([false, true]);
    expect([keys(w, advice, 59), keys(w, minor, 59)].map((k) => k.includes("qppv_plan"))).toEqual([false, true]);
  });

  it("AU-10 what is due today is late only once the day has ended", async () => {
    const w = await makeProgramme();
    const id = start(w);
    const late = (at: string) => auditLine(w.db, getRecord(w.db, id)!, at).duties.find((d) => d.key === "opening")?.late;
    expect([late("2026-12-16T21:59:00.000Z"), late("2026-12-16T21:59:00.001Z")]).toEqual([false, true]);
  });
});

describe("AU-01 to AU-09 what the store itself refuses, whatever the screen sends", () => {
  const run = (w: World, sql: string, ...args: (string | number | null)[]) => () => w.db.prepare(sql).run(...args);
  const journalOf = (w: World, id: number) => (w.db.prepare("SELECT MAX(id) AS j FROM qa_journal WHERE record_id = ?").get(id) as { j: number }).j;
  const event = (w: World, id: number, kind: string, by: User, hours = 47) =>
    run(w, "INSERT INTO au_events (record_id, kind, at, ref, by_id, recorded_at, journal_id) VALUES (?, ?, ?, '', ?, ?, ?)", id, kind, h(hours), by.id, h(hours), journalOf(w, id));
  /** Each column in turn takes another value: a number moves by a thousand, and a text gains a letter. */
  const eachMoved = (w: World, table: string, columns: string[], id: number, rule: string) => {
    for (const c of columns) expect(run(w, `UPDATE ${table} SET ${c} = CASE WHEN typeof(${c}) = 'integer' THEN ${c} + 1000 ELSE COALESCE(${c}, '') || 'x' END WHERE id = ?`, id), `${table}.${c}`).toThrow(rule);
  };

  it("AU-01 and AU-02 an auditor and an area keep their names and their history, and leave the list once", async () => {
    const w = await makeProgramme();
    const [dina, karim] = [auditor(w, "Dina Lotfy"), auditor(w, "Karim Fouad")];
    const ONE = "An auditor leaves the list with a reason";
    eachMoved(w, "au_auditors", ["user_id", "name", "firm", "added_at", "added_by"], karim, ONE);
    expect(run(w, "UPDATE au_auditors SET training = 'Trained again in 2027.' WHERE id = ?", karim)()).toMatchObject({ changes: 1 });
    removeAuditor(w.db, w.controller, dina, "Moved to another job.", T0);
    expect(run(w, "UPDATE au_auditors SET training = 'Trained again in 2027.' WHERE id = ?", dina)).toThrow(ONE);
    const store = area(w, "Storage and distribution (the store)");
    const AREA = "An area leaves the list with a reason";
    eachMoved(w, "au_areas", ["name", "kind", "added_at", "added_by"], store, AREA);
    expect(run(w, "UPDATE au_areas SET pv = 1 WHERE id = ?", store)()).toMatchObject({ changes: 1 });
    retireArea(w.db, w.controller, store, "The store was given up.", T0);
    expect(run(w, "UPDATE au_areas SET pv = 0 WHERE id = ?", store)).toThrow(AREA);
  });

  it("AU-03 the store approves a plan only for a Quality Approver, with the signature, the words and every area in it", async () => {
    const w = await makeProgramme();
    writtenPlan(w);
    const plan = planOf(w.db, 2027)!.id;
    const RULE = "A plan is approved by a Quality Approver and signed by the Chief Executive Officer";
    const approve = (by: User, ceo = "Amr Adel", ceoOn: string | null = TODAY) => run(w, "UPDATE au_plans SET approved_at = ?, approved_by = ?, ceo = ?, ceo_on = ? WHERE id = ?", h(1), by.id, ceo, ceoOn, plan);
    expect(approve(w.controller)).toThrow(RULE);
    expect(approve(w.approver, "Am")).toThrow(RULE);
    expect(approve(w.approver, "Amr Adel", null)).toThrow(RULE);
    for (const column of ["strategy", "room"]) {
      const was = (w.db.prepare(`SELECT ${column} AS v FROM au_plans WHERE id = ?`).get(plan) as { v: string }).v;
      w.db.prepare(`UPDATE au_plans SET ${column} = 'No' WHERE id = ?`).run(plan);
      expect(approve(w.approver), column).toThrow(RULE);
      w.db.prepare(`UPDATE au_plans SET ${column} = ? WHERE id = ?`).run(was, plan);
    }
    const added = saveArea(w.db, w.controller, null, { name: "The new store", kind: "process", department: "", pv: false }, "", T0);
    expect(approve(w.approver), "an area with no risk").toThrow(RULE);
    retireArea(w.db, w.controller, added, "It never opened.", T0);
    const [only] = auditsOfPlan(w.db, plan, T0);
    withdrawAudit(w.db, w.controller, only.id, "It is not needed.", T0);
    expect(approve(w.approver), "an area due with no audit").toThrow(RULE);
    planned(w);
    expect(approve(w.approver)()).toMatchObject({ changes: 1 });
  });

  it("AU-04 the store keeps out of the team an auditor who left, the auditee, and Quality from Quality's own work", async () => {
    const w = await makeProgramme();
    const id = start(w);
    const join = (record: number, auditorId: number) => run(w, "INSERT INTO au_team (record_id, auditor_id, lead, added_at) VALUES (?, ?, 0, ?)", record, auditorId, h(1));
    const OWN = "Nobody audits their own work.";
    const rania = addAuditor(w.db, w.controller, { userId: w.rep2.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    expect(join(id, rania)).toThrow(OWN);
    const karim = auditor(w, "Karim Fouad");
    removeAuditor(w.db, w.controller, karim, "The contract ended.", T0);
    expect(join(id, karim)).toThrow(OWN);
    const youssef = addAuditor(w.db, w.controller, { userId: w.approver.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    const quality = start(w, { areaId: area(w, "Deviations"), auditeeId: w.rep.id });
    expect(join(quality, youssef)).toThrow(OWN);
    join(id, youssef)();
    expect(join(id, youssef)).toThrow(/UNIQUE/);
    expect(run(w, "UPDATE au_audits SET auditee_id = ? WHERE record_id = ?", w.approver.id, id)).toThrow(OWN);
    const TEAM = "An auditor leaves the team with a reason";
    const member = line(w, id).team[1].id;
    eachMoved(w, "au_team", ["record_id", "auditor_id", "added_at"], member, TEAM);
    w.db.prepare("UPDATE au_team SET removed_at = ?, removed_reason = 'No time for it.' WHERE id = ?").run(h(2), member);
    expect(run(w, "UPDATE au_team SET confirmed = 'Too late.' WHERE id = ?", member)).toThrow(TEAM);
  });

  it("AU-05 the store opens an audit only with its lead, every word of independence, the notice, its head, its days and its Part A", async () => {
    const w = await makeProgramme();
    const id = start(w);
    prepare(w, id);
    confirmIndependent(w.db, w.dm, id, line(w, id).team[0].id, "", null, h(1));
    step(w, id, "notice", 2);
    const OPEN = "An audit opens when its plan is approved";
    const without = (table: string, column: string, value: string | number | null, where: string) => {
      const was = (w.db.prepare(`SELECT ${column} AS v FROM ${table} WHERE ${where}`).get(id) as { v: string | number | null }).v;
      w.db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${where}`).run(value, id);
      expect(event(w, id, "opening", w.controller), `${table}.${column}`).toThrow(OPEN);
      w.db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${where}`).run(was, id);
    };
    for (const column of ["risks", "sampling", "agenda", "checklist"]) without("au_audits", column, "No", "record_id = ?");
    without("au_audits", "auditee_id", null, "record_id = ?");
    w.db.prepare("UPDATE au_audits SET starts_on = NULL, ends_on = NULL WHERE record_id = ?").run(id);
    expect(event(w, id, "opening", w.controller), "no days").toThrow(OPEN);
    w.db.prepare("UPDATE au_audits SET starts_on = '2026-12-16', ends_on = '2026-12-16' WHERE record_id = ?").run(id);
    without("au_team", "confirmed_at", null, "record_id = ?");
    without("au_team", "lead", 0, "record_id = ?");
    w.db.prepare("UPDATE au_events SET struck_at = ?, struck_by = ?, struck_reason = 'Sent to the wrong person.' WHERE record_id = ? AND kind = 'notice'").run(h(3), w.controller.id, id);
    expect(event(w, id, "opening", w.controller)).toThrow(OPEN);
    // One of a plan opens once the plan is approved.
    const plan = writtenPlan(w);
    w.db.prepare("UPDATE au_audits SET starts_on = '2027-03-10', ends_on = '2027-03-10', risks = 'Late reports.', sampling = 'Ten reports.', agenda = 'All day.', checklist = 'Is each in time?' WHERE record_id = ?").run(plan);
    w.db.prepare("UPDATE au_team SET confirmed_at = ? WHERE record_id = ?").run(h(1), plan);
    event(w, plan, "notice", w.controller, 2)();
    expect(event(w, plan, "opening", w.controller)).toThrow(OPEN);
    approvePlan(w.db, w.approver, 2027, signed, h(3));
    expect(event(w, plan, "opening", w.controller)()).toMatchObject({ changes: 1 });
  });

  it("AU-05 a step is struck out once, with who and why, and nothing else of it ever changes", async () => {
    const w = await makeProgramme();
    const id = begun(w);
    const STEP = "A step is never changed";
    const opening = line(w, id).step("opening")!.id;
    eachMoved(w, "au_events", ["record_id", "kind", "finding_id", "at", "ref", "detail", "until_on", "by_id", "recorded_at", "journal_id"], opening, STEP);
    expect(run(w, "UPDATE au_events SET struck_reason = 'Wrong day written.' WHERE id = ?", opening)).toThrow(STEP);
    expect(run(w, "UPDATE au_events SET struck_at = ?, struck_reason = 'Wrong day written.' WHERE id = ?", h(48), opening)).toThrow(STEP);
    w.db.prepare("UPDATE au_events SET struck_at = ?, struck_by = ?, struck_reason = 'Wrong day written.' WHERE id = ?").run(h(48), w.controller.id, opening);
    expect(run(w, "UPDATE au_events SET struck_reason = 'Another day was meant.' WHERE id = ?", opening)).toThrow(STEP);
  });

  it("AU-06 a finding keeps its place, and once closed or struck out it never changes", async () => {
    const w = await makeProgramme();
    const id = begun(w);
    const [a, b] = [finding(w, id, "recommendation"), finding(w, id, "major")];
    eachMoved(w, "au_findings", ["record_id", "no", "found_at", "by_id", "recorded_at"], a, "never rewritten");
    expect(run(w, "UPDATE au_findings SET struck_at = ?, struck_reason = 'It was found again.' WHERE id = ?", h(51), a)).toThrow("never rewritten");
    expect(run(w, "UPDATE au_findings SET text = 'Two gaps in the records.' WHERE id = ?", a)()).toMatchObject({ changes: 1 });
    strikeFinding(w.db, w.controller, id, b, "It was found again.", h(52));
    expect(run(w, "UPDATE au_findings SET text = 'Two gaps in the records.' WHERE id = ?", b)).toThrow("never rewritten");
    step(w, id, "closing", 54);
    report(w, id);
    approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
    eachMoved(w, "au_findings", ["grade", "text", "evidence", "requirement", "disagreed"], a, "never rewritten");
    step(w, id, "sent", 58);
    answered(w, id);
    closeFinding(w.db, w.dm, id, a, { note: "The label was changed.", document: null }, h(61));
    expect(run(w, "UPDATE au_findings SET closed_note = 'Another note of it.' WHERE id = ?", a)).toThrow("never rewritten");
  });

  it("AU-07 the store takes an approval only after the report, from a Quality Approver who neither owns nor audited it", async () => {
    const w = await makeProgramme();
    const RULE = "A report is approved by a Quality Approver who did not audit";
    expect(event(w, held(w, []), "approved", w.approver, 57)).toThrow(RULE);
    const id = held(w, []);
    report(w, id);
    expect(event(w, id, "approved", w.controller, 57)).toThrow(RULE);
    const owner = getRecord(w.db, id)!.owner_id;
    w.db.prepare("UPDATE qa_records SET owner_id = ? WHERE id = ?").run(w.approver.id, id);
    expect(event(w, id, "approved", w.approver, 57)).toThrow(RULE);
    w.db.prepare("UPDATE qa_records SET owner_id = ? WHERE id = ?").run(owner, id);
    const youssef = addAuditor(w.db, w.controller, { userId: w.approver.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    const t = Number(w.db.prepare("INSERT INTO au_team (record_id, auditor_id, lead, added_at) VALUES (?, ?, 0, ?)").run(id, youssef, h(56)).lastInsertRowid);
    expect(event(w, id, "approved", w.approver, 57)).toThrow(RULE);
    w.db.prepare("UPDATE au_team SET removed_at = ?, removed_reason = 'Joined by mistake.' WHERE id = ?").run(h(56), t);
    // Taken off the team, or no longer its owner, the QA Manager still had a hand in it (AC-08), so another approver approves.
    expect(event(w, id, "approved", w.approver, 57)).toThrow(RULE);
    grantRole(w.db, w.admin, w.reviewer.id, "quality_approver", "Named a Quality Approver.");
    expect(event(w, id, "approved", w.reviewer, 57)()).toMatchObject({ changes: 1 });
  });

  it("AU-09 the store closes a finding only on its closed CAPA, and never by who answered it or heads the work", async () => {
    const w = await makeProgramme();
    const RULE = "A finding closes when its CAPA is closed";
    const close = (f: number, by: User) => run(w, "UPDATE au_findings SET closed_at = ?, closed_by = ?, closed_note = 'The log is complete.' WHERE id = ?", h(92), by.id, f);
    const bare = sent(w, ["major"]);
    answered(w, bare, 60, w.controller);
    expect(close(findingIds(w, bare)[0], w.dm), "no CAPA at all").toThrow(RULE);
    const id = sent(w, ["major"]);
    answered(w, id, 60, w.controller);
    endCapa(w, capa(w, `${numberOf(w, id)}/F01`));
    const [f] = findingIds(w, id);
    expect(close(f, w.controller), "who answered it").toThrow(RULE);
    expect(close(f, w.rep2), "the auditee").toThrow(RULE);
    expect(close(f, w.dm)()).toMatchObject({ changes: 1 });
    expect(openFindingsOf(w.db, line(w, id).audit.area_id)).not.toContain(`${numberOf(w, id)}/F01`);
  });

  it("AU-09 the store closes an audit once the QPPV and the third party have its report, and never by one of its auditors", async () => {
    const w = await makeProgramme();
    const RULE = "An audit closes when its report was approved and sent";
    const close = (id: number, by: User) => run(w, "UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'All is well.' WHERE id = ?", h(80), cairoDay(h(80)), by.id, id);
    const pv = sent(w, [], { areaId: area(w, "Pharmacovigilance"), auditeeId: w.reviewer.id });
    expect(close(pv, w.approver)).toThrow(RULE);
    step(w, pv, "qppv_report", 59);
    expect(close(pv, w.approver)()).toMatchObject({ changes: 1 });
    const third = sent(w, [], { areaId: area(w, "Delta Pharma") });
    expect(close(third, w.approver)).toThrow(RULE);
    step(w, third, "maker_report", 59);
    expect(close(third, w.dm), "its lead auditor").toThrow(RULE);
    expect(close(third, w.approver)()).toMatchObject({ changes: 1 });
  });
});

describe("AU-07 to AU-10 who is asked, and when", () => {
  it("AU-07 the report is asked for before its approval, and the close of a Quality Approver who did not audit", async () => {
    const w = await makeProgramme();
    expect(keys(w, held(w, []), 54)).toEqual(["report"]);
    const id = held(w, []);
    report(w, id);
    const approve = duty(w, id, "approve", 56)!;
    expect([w.approver, w.controller, w.dm].map((u) => isMine(u, line(w, id, 56), approve))).toEqual([true, false, false]);
    approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
    step(w, id, "sent", 58);
    const close = duty(w, id, "close", 59)!;
    expect(close).toMatchObject({ who: "Quality Approver", done: null });
    expect([w.approver, w.controller, w.dm].map((u) => isMine(u, line(w, id, 59), close))).toEqual([true, false, false]);
  });

  it("AU-05 nothing is written on an audit whose plan is being written, or that has ended", async () => {
    const w = await makeProgramme();
    const plan = writtenPlan(w);
    expect(stepOpen(line(w, plan), "qppv_told")).toBe(false);
    approvePlan(w.db, w.approver, 2027, signed, h(1));
    expect(stepOpen(line(w, plan, 1), "qppv_told")).toBe(true);
    const gone = start(w, { areaId: area(w, "Pharmacovigilance"), auditeeId: w.reviewer.id });
    expect(stepOpen(line(w, gone), "qppv_told")).toBe(true);
    withdrawAudit(w.db, w.approver, gone, "It is not needed.", h(2));
    expect(stepOpen(line(w, gone, 2), "qppv_told")).toBe(false);
    settleAudit(w.db, gone, h(3));
    expect(getRecord(w.db, gone)!.state).toBe("withdrawn");
  });

  it("AU-10 the next review is with the page of the month its last one is in", async () => {
    const w = await makeProgramme();
    sent(w, []);
    expect(reviewDue(w.db)).toBe("2027-01-10");
    reviewLog(w.db, w.controller, "Nothing open and nothing late.", on("2027-01-05"));
    expect(reviewDue(w.db)).toBe("2027-02-08");
  });
});

describe("AU-03 to AU-07 the last few rules", () => {
  it("AU-03 a paper log may bring in, after the year, an audit of December of that year", async () => {
    const w = await makeProgramme();
    startPlan(w.db, w.controller, 2026, T0);
    const id = planned(w, { year: 2026, month: 12, number: "AUD-2026-09" }, on("2027-02-01"));
    expect(line(w, id).audit).toMatchObject({ month: 12, plan_year: 2026 });
  });

  it("AU-04 an audit has one lead auditor at a time", async () => {
    const w = await makeProgramme();
    const id = start(w);
    joinAudit(w.db, w.controller, id, auditor(w, "Dina Lotfy"), false, h(1));
    expect(() => w.db.prepare("UPDATE au_team SET lead = 1 WHERE id = ?").run(line(w, id).team[1].id)).toThrow(/UNIQUE/);
  });

  it("AU-06 a critical finding says in the history that it is told the same day, and neither a struck finding nor a recommendation has a CAPA", async () => {
    const w = await makeProgramme();
    const id = begun(w);
    finding(w, id, "critical");
    expect(journalOfRecord(w.db, id)[0].detail).toContain("The QA Manager and the Chief Executive Officer are told the same day.");
    finding(w, id, "minor");
    expect(journalOfRecord(w.db, id)[0].detail).not.toContain("told the same day");
    const [, minor] = findingIds(w, id);
    const advice = finding(w, id, "recommendation");
    strikeFinding(w.db, w.controller, id, minor, "It was found again.", h(52));
    capa(w, `${numberOf(w, id)}/F02 and ${numberOf(w, id)}/F03`);
    expect(line(w, id).findings.filter((f) => f.id === minor || f.id === advice).map((f) => f.capas)).toEqual([[], []]);
  });

  it("AU-07 while the report waits for its approval, nothing after it is asked", async () => {
    const w = await makeProgramme();
    const id = held(w, ["minor"], { areaId: area(w, "Delta Pharma") });
    report(w, id);
    expect(keys(w, id, 56)).toEqual(["approve"]);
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

describe("AU-04 AU-06 AU-07 AC-08 what the audit of 18 December 2026 found", () => {
  it("AC-08 an auditor taken off the team before the report never approves it (C1)", async () => {
    const w = await makeProgramme();
    const id = begun(w);
    joinAudit(w.db, w.controller, id, auditor(w, "Dina Lotfy"), false, h(48));
    grantRole(w.db, w.admin, w.author.id, "quality_approver", "Named a Quality Approver.");
    const dina = getUser(w.db, w.author.id)!;
    leaveAudit(w.db, w.controller, id, line(w, id).team.find((t) => t.name === "Dina Lotfy")!.id, "Called to another site.", h(49));
    finding(w, id, "minor");
    step(w, id, "closing", 54);
    report(w, id);
    expect(() => approveReport(w.db, dina, id, { ceo: "" }, h(57))).toThrow("You audited it.");
    const approve = (by: User) => w.db.prepare("INSERT INTO au_events (record_id, kind, at, by_id, recorded_at, journal_id) VALUES (?, 'approved', ?, ?, ?, (SELECT MAX(id) FROM qa_journal))").run(id, h(57), by.id, h(57));
    expect(() => approve(dina)).toThrow(/never owned the audit or was in its team/);
    approveReport(w.db, w.approver, id, { ceo: "" }, h(57));
  });

  it("AU-04 AU-06 on an audit of Quality, Quality's own people never write or strike out what was found (C2)", async () => {
    const w = await makeProgramme();
    const id = begun(w, { areaId: area(w, "Deviations"), auditeeId: w.controller.id });
    const f = addFinding(w.db, w.dm, id, { grade: "major", text: "Three deviations were closed late.", evidence: "DEV-2026-004, 007 and 009.", requirement: "QAS006", disagreed: "", at: typed(50) }, h(50));
    expect(() => strikeFinding(w.db, w.approver, id, f, "It was not a finding.", h(51))).toThrow("written by its auditors");
    expect(() => editFinding(w.db, w.controller, id, f, { grade: "minor", text: "Three deviations were closed late.", evidence: "DEV-2026-004, 007 and 009.", requirement: "QAS006", disagreed: "" }, "Only minor.", h(51))).toThrow("written by its auditors");
    expect(() => saveReport(w.db, w.approver, id, { sampled: "Ten deviations.", outcome: "All is well." }, h(56))).toThrow("written by its auditors");
    // On an audit of another area, Quality still writes what its auditors found.
    const store = begun(w);
    finding(w, store, "minor");
    expect(line(w, store).standing).toHaveLength(1);
  });
});
