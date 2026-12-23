import { describe, expect, it } from "vitest";
import { arabicOf } from "../src/lib/arabic.ts";
import { verifyChain } from "../src/lib/audit.ts";
import { addAuditor, addProcesses, areas, auditors, saveArea } from "../src/lib/audit-plan.ts";
import {
  acceptAnswer, answerWithPlan, approveAndGive, capaTitle, endAudit, giveByHand, mayEnd, openGiven, papersFor, recipientsOf, recordDay, returnAnswer, sendNotice, sendReport, unread, type DayInput, type OfferInput,
} from "../src/lib/audit-path.ts";
import { auditLine, readsFindings, readsPrepared, shortName, toAccept, type AuditLine, type Grade } from "../src/lib/audit-record.ts";
import { answerFinding, openAudit, savePreparation, type AuditInput } from "../src/lib/audit-work.ts";
import { capaOf, openCapa, plansOf } from "../src/lib/capa.ts";
import { actionsOfRecord, getRecord, hadHand, journalOfRecord, recordByNumber, seenRecord } from "../src/lib/quality-record.ts";
import { closingSummary } from "../src/lib/record-summary.ts";
import { actorOf, createUser, getUser, grantRole, type Role, type User } from "../src/lib/users.ts";
import { addDays, addHours, cairoDay, cairoMinute } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { makeWorld, TODAY, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));

type Company = World & { head: User; boss: User; ceo: User; qppv: User };
const person = (w: World, hrId: string, name: string, jobTitle: string, roles: Role[] = [], manager: string | null = null): User => {
  const u = createUser(w.db, actorOf(w.admin), { hrId, name, jobTitle, managerHrId: manager, joinedOn: "2025-01-05" }, "Account for the test suite.");
  for (const r of roles) grantRole(w.db, w.admin, u.id, r, "Role for the test suite.");
  return getUser(w.db, u.id)!;
};
/** The people a report goes to: who heads the store, who that person answers to, the Chief Executive Officer and the QPPV. */
async function company(withCeo = true): Promise<Company> {
  const w = await makeWorld();
  const ceo = withCeo ? person(w, "T-20", "Amr Adel", "Chief Executive Officer") : w.dm;
  const boss = person(w, "T-21", "Heba Zaki", "Operations Director", [], withCeo ? "T-20" : null);
  const head = person(w, "T-22", "Sameh Nour", "Store Manager", [], "T-21");
  const qppv = person(w, "T-23", "Nadia Fikry", "QPPV", ["qppv"]);
  // The assistant of an office does not hold it.
  person(w, "T-24", "Lobna Said", "Assistant to the Chief Executive Officer");
  addProcesses(w.db, w.controller, T0);
  saveArea(w.db, w.controller, null, { name: "Delta Pharma", kind: "third", department: "", pv: false }, "", T0);
  for (const u of [w.author, w.dm]) addAuditor(w.db, w.controller, { userId: u.id, name: "", firm: "", training: "QAS011 and audit technique, 2 December 2026." }, T0);
  return { ...w, head, boss, ceo, qppv };
}
const STORE = "Storage and distribution (the store)";
const area = (w: World, name: string) => areas(w.db).find((a) => a.name === name)!.id;
const line = (w: World, id: number, hours = 0): AuditLine => auditLine(w.db, getRecord(w.db, id)!, h(hours));
const keys = (w: World, id: number, hours: number) => line(w, id, hours).duties.filter((d) => !d.done).map((d) => d.key);
/** An audit prepared, led by the District Manager, of what somebody else heads. */
function prepared(w: Company, over: Partial<AuditInput> = {}) {
  const id = openAudit(w.db, w.controller, {
    type: "for_cause", areaId: area(w, STORE), year: 0, month: 0, followsId: 0, cause: "Two complaints about warm stock in one month.", objectives: "To see whether the store keeps its temperature.", criteria: "GSDP section 15.",
    leadId: auditors(w.db).find((a) => a.name === "Dina Lotfy")!.id, ownerId: 0, auditeeId: w.head.id, contact: "", startsOn: "2026-12-16", endsOn: "", number: "", ownRef: "", issueId: null, reason: "", ...over,
  }, T0);
  const a = line(w, id).audit;
  savePreparation(w.db, w.controller, id, { objectives: a.objectives, criteria: a.criteria, auditeeId: a.auditee_id ?? 0, contact: "", startsOn: a.starts_on ?? "", endsOn: a.ends_on ?? "", risks: "Records written late.", sampling: "Ten records of the last year.", agenda: "09:00 opening, 15:00 closing.", checklist: "Is each record complete?" }, "", h(1));
  return id;
}
const notice = (w: World, id: number, by: User = w.author, over: Partial<Parameters<typeof sendNotice>[3]> = {}, hours = 2) => sendNotice(w.db, by, id, { papers: "The temperature records of the year", how: "", independent: true, ...over }, h(hours));
const found = (grade: Grade, text = `A ${grade} gap in the thermometer readings of the weekend.`) => ({ grade, text, evidence: "Record 12 of 3 December, read with the storekeeper.", requirement: grade === "recommendation" ? "" : "GSDP 15.2", disagreed: "" });
const day = (over: Partial<DayInput> = {}): DayInput => ({ began: typed(47), present: "Sameh Nour and the storekeepers", findings: [], at: "", ended: true, endedAt: typed(53), said: "Every finding was read out.", ...over });
/** Held in one day, and reported. */
function reported(w: Company, grades: Grade[], over: Partial<AuditInput> = {}) {
  const id = prepared(w, over);
  notice(w, id);
  recordDay(w.db, w.author, id, day({ findings: grades.map((g) => found(g)) }), h(54));
  sendReport(w.db, w.author, id, { sampled: "Ten records and two freezers.", outcome: "The store follows its procedures, with the gaps below.", at: "", ref: "", untilOn: "", document: null }, h(55));
  return id;
}
function approved(w: Company, grades: Grade[], over: Partial<AuditInput> = {}) {
  const id = reported(w, grades, over);
  approveAndGive(w.db, w.approver, id, { ceo: "" }, h(56));
  return id;
}
const offer = (w: Company, over: Partial<OfferInput> = {}): OfferInput => ({ text: "The logger sends an alarm at weekends.", proof: "The alarm test, signed.", ownerId: w.rep.id, dueOn: addDays(TODAY, 30), ...over });
const answer = (w: Company, id: number, n = 0, over: { cause?: string; offers?: OfferInput[] } = {}, by: User = w.head, hours = 60, reason = "") =>
  answerWithPlan(w.db, by, id, line(w, id, hours).standing[n].id, { cause: over.cause ?? "Nobody looked at the thermometer at weekends.", impact: "Every weekend since June.", at: typed(hours), offers: over.offers ?? [offer(w)] }, reason, h(hours));
const given = (w: World, id: number, what: string) => line(w, id, 99).given.filter((g) => g.what === what).map((g) => [g.name, g.part]);

describe("AU-14 the notice is ready, and one send does the rest", () => {
  it("AU-14 the auditor says that they are independent, the head of the area has the notice, and both stand in the record", async () => {
    const w = await company();
    const id = prepared(w);
    expect(() => notice(w, id, w.author, { independent: false })).toThrow("no part in the work");
    expect(line(w, id, 2).step("notice")).toBeUndefined();
    expect(() => notice(w, id, w.author, { papers: "" })).toThrow("the records asked for");
    expect(line(w, id, 2).team[0].confirmed_at).toBeNull();
    notice(w, id);
    expect(line(w, id, 2).team[0].confirmed_at).toBe(h(2));
    expect(line(w, id, 2).step("notice")?.detail).toBe("AEGIS gave it to Sameh Nour (head of what was audited).\nAsked for:\nThe temperature records of the year");
    expect(given(w, id, "notice")).toEqual([["Sameh Nour", "head"]]);
    const item = todoFor(w.db, w.head, TODAY).find((i) => i.key === `au-given:${id}:notice`);
    expect(item).toMatchObject({ group: "notifications", detail: "Your work is audited. Read what is asked for", due: "2026-12-16" });
    expect(arabicOf(item!.detail)).toBe("عملك سيخضع لتدقيق. اقرأ المطلوب تجهيزه");
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("AU-14 somebody without a part in it never sends it, and for a third party the auditor says how it reached them", async () => {
    const w = await company();
    const id = prepared(w);
    expect(() => notice(w, id, w.rep)).toThrow();
    const third = prepared(w, { areaId: area(w, "Delta Pharma") });
    expect(() => notice(w, third)).toThrow("how the notice was sent");
    notice(w, third, w.author, { how: "By e-mail to their quality manager." });
    expect(line(w, third, 2).step("notice")?.detail).toContain("By e-mail to their quality manager.");
  });

  it("AU-14 for pharmacovigilance the QPPV is told at the same moment", async () => {
    const w = await company();
    const id = prepared(w, { areaId: area(w, "Pharmacovigilance") });
    expect(keys(w, id, 1)).toContain("qppv_told");
    notice(w, id);
    expect(keys(w, id, 2)).not.toContain("qppv_told");
    expect(given(w, id, "notice")).toEqual([["Sameh Nour", "head"], ["Nadia Fikry", "qppv"]]);
    // The notice opens nothing of what the audit finds.
    recordDay(w.db, w.author, id, day({ findings: [found("major")] }), h(54));
    expect(readsFindings(w.qppv, line(w, id, 55))).toBe(false);
    expect(readsPrepared(w.qppv, line(w, id, 55))).toBe(false);
    expect(readsFindings(w.head, line(w, id, 55))).toBe(true);
  });

  it("AU-14 the list of papers starts from what AEGIS knows of the area", async () => {
    const w = await company();
    const first = approved(w, ["major"]);
    const again = prepared(w);
    expect(papersFor(w.db, line(w, again))).toContain(`What was done about the findings of ${line(w, first).number}`);
    expect(papersFor(w.db, line(w, prepared(w, { areaId: area(w, "Delta Pharma") })))).toContain("The agreement in force with them");
  });
});

describe("AU-14 one page for the day, and a report put together", () => {
  it("AU-14 the opening, every finding and the closing are written at once, or none of them", async () => {
    const w = await company();
    const id = prepared(w);
    notice(w, id);
    expect(() => recordDay(w.db, w.author, id, day({ findings: [found("major"), { ...found("minor"), evidence: "" }] }), h(54))).toThrow("the evidence");
    expect([line(w, id, 54).step("opening"), line(w, id, 54).findings.length]).toEqual([undefined, 0]);
    expect(recordDay(w.db, w.author, id, day({ findings: [found("major"), found("recommendation")] }), h(54))).toEqual({ findings: 2, critical: 0 });
    expect(line(w, id, 54).standing.map((f) => [shortName(f), f.grade])).toEqual([["F01", "major"], ["F02", "recommendation"]]);
    expect(keys(w, id, 54)).toEqual(["report"]);
    expect(() => recordDay(w.db, w.author, id, day(), h(55))).toThrow("its days are over");
    expect(() => recordDay(w.db, w.head, id, day(), h(55))).toThrow();
  });

  it("AU-14 an audit of two days has a page for each", async () => {
    const w = await company();
    const id = prepared(w, { endsOn: "2026-12-17" });
    notice(w, id);
    recordDay(w.db, w.author, id, day({ findings: [found("minor")], ended: false, endedAt: "", said: "" }), h(54));
    expect(line(w, id, 54).step("closing")).toBeUndefined();
    expect(() => recordDay(w.db, w.author, id, day({ ended: false }), h(70))).toThrow("Nothing was written yet");
    recordDay(w.db, w.author, id, day({ began: "", findings: [found("minor", "A second gap, found the next day.")], endedAt: typed(76) }), h(77));
    expect(line(w, id, 77).standing.length).toBe(2);
    expect(line(w, id, 77).step("closing")?.at).toBe(h(76));
  });

  it("AU-14 the report is written and sent in one act, and locked", async () => {
    const w = await company();
    const id = prepared(w);
    notice(w, id);
    recordDay(w.db, w.author, id, day({ findings: [found("major")] }), h(54));
    const send = (outcome: string) => sendReport(w.db, w.author, id, { sampled: "Ten records.", outcome, at: "", ref: "", untilOn: "", document: null }, h(55));
    expect(() => send("")).toThrow("the conclusion");
    expect(line(w, id, 55).audit.sampled).toBe("");
    send("The store follows its procedures, with one gap.");
    expect(keys(w, id, 55)).toEqual(["approve"]);
    expect(() => send("Another conclusion altogether.")).toThrow("finished");
  });
});

describe("AU-14 the approval sends the report, and AEGIS keeps who was given it and when they opened it", () => {
  it("AU-14 the head of the area, the management responsible and the Chief Executive Officer have it at the approval", async () => {
    const w = await company();
    const id = reported(w, ["major"]);
    for (const u of [w.ceo, w.boss]) expect(seenRecord(w.db, u, "audit", id), u.name).toBeNull();
    approveAndGive(w.db, w.approver, id, { ceo: "" }, h(56));
    expect(given(w, id, "report")).toEqual([["Sameh Nour", "head"], ["Amr Adel", "ceo"], ["Heba Zaki", "management"]]);
    for (const u of [w.ceo, w.boss, w.head]) {
      expect(seenRecord(w.db, u, "audit", id), u.name).not.toBeNull();
      expect(readsFindings(u, line(w, id, 57)), u.name).toBe(true);
    }
    // Nobody records that it was sent, and the thirty days of the answer run from that moment.
    expect(keys(w, id, 57)).toEqual(["answer:F01"]);
    expect(line(w, id, 57).step("sent")).toMatchObject({ at: h(56), by: "Youssef Kamal" });
    expect(seenRecord(w.db, w.rep2, "audit", id)).toBeNull();
    expect(() => w.db.prepare("DELETE FROM au_given").run()).toThrow(/never deleted/);
  });

  it("AU-14 it is written when each one opens it, once, and never changed", async () => {
    const w = await company();
    const id = approved(w, ["major"]);
    expect(unread(w.ceo, line(w, id, 57)).map((g) => g.what)).toEqual(["report"]);
    expect(todoFor(w.db, w.ceo, cairoDay(h(57))).some((i) => i.key === `au-given:${id}:report`)).toBe(true);
    expect(openGiven(w.db, w.ceo, id, h(58))).toBe(true);
    expect(openGiven(w.db, w.ceo, id, h(59))).toBe(false);
    expect(line(w, id, 60).given.map((g) => [g.name, g.what, g.opened_at])).toEqual([["Sameh Nour", "notice", null], ["Sameh Nour", "report", null], ["Amr Adel", "report", h(58)], ["Heba Zaki", "report", null]]);
    expect(todoFor(w.db, w.ceo, cairoDay(h(57))).some((i) => i.key === `au-given:${id}:report`)).toBe(false);
    expect(() => w.db.prepare("UPDATE au_given SET opened_at = ? WHERE user_id = ?").run(h(70), w.ceo.id)).toThrow(/never changed/);
    expect(openGiven(w.db, w.rep, id, h(58))).toBe(false);
  });

  it("AU-14 whoever has no account is not said to have it: the Chief Executive Officer is given it by hand", async () => {
    const w = await company(false);
    const id = reported(w, ["major"]);
    expect(recipientsOf(w.db, line(w, id, 56)).map((r) => r.part)).toEqual(["head", "management"]);
    approveAndGive(w.db, w.approver, id, { ceo: "" }, h(56));
    expect(keys(w, id, 57)).toEqual(["ceo_report", "answer:F01"]);
    expect(() => giveByHand(w.db, w.head, id, { at: typed(58), how: "Printed, and given in person." }, h(58))).toThrow();
    expect(() => giveByHand(w.db, w.author, id, { at: typed(58), how: "" }, h(58))).toThrow("how it was given");
    giveByHand(w.db, w.author, id, { at: typed(58), how: "Printed, and given in person." }, h(58));
    expect(keys(w, id, 58)).toEqual(["answer:F01"]);
    expect(line(w, id, 58).given.at(-1)).toMatchObject({ name: "The Chief Executive Officer", user_id: null, note: "Printed, and given in person.", opened_at: null });
    expect(() => giveByHand(w.db, w.author, id, { at: typed(59), how: "Printed again for them." }, h(59))).toThrow("given it already");
    // Nor can anybody write afterwards that they opened it.
    expect(() => w.db.prepare("UPDATE au_given SET opened_at = ? WHERE user_id IS NULL").run(h(60))).toThrow();
  });

  it("AU-14 one person in two parts, such as a QPPV who heads what is audited, is given it in both", async () => {
    const w = await company();
    const id = approved(w, ["major"], { areaId: area(w, "Pharmacovigilance"), auditeeId: w.qppv.id });
    expect(given(w, id, "notice")).toEqual([["Nadia Fikry", "head"], ["Nadia Fikry", "qppv"]]);
    expect(given(w, id, "report").filter(([name]) => name === "Nadia Fikry")).toEqual([["Nadia Fikry", "head"], ["Nadia Fikry", "qppv"]]);
    expect(todoFor(w.db, w.qppv, cairoDay(h(57))).filter((i) => i.key === `au-given:${id}:report`)).toHaveLength(1);
    openGiven(w.db, w.qppv, id, h(58));
    expect(unread(w.qppv, line(w, id, 59))).toEqual([]);
  });

  it("AU-14 for pharmacovigilance the QPPV has the report too, and the store gives it to nobody before its approval", async () => {
    const w = await company();
    const id = reported(w, ["major"], { areaId: area(w, "Pharmacovigilance") });
    expect(() => w.db.prepare("INSERT INTO au_given (record_id, what, user_id, part, at, by_id) VALUES (?, 'report', ?, 'ceo', ?, ?)").run(id, w.ceo.id, h(55), w.approver.id)).toThrow(/before it is approved/);
    approveAndGive(w.db, w.approver, id, { ceo: "" }, h(56));
    expect(given(w, id, "report").at(-1)).toEqual(["Nadia Fikry", "qppv"]);
    expect(readsFindings(w.qppv, line(w, id, 57))).toBe(true);
    expect(keys(w, id, 57)).toEqual(["answer:F01", "qppv_plan"]);
  });
});

describe("AU-15 an accepted answer is the plan of its CAPA", () => {
  it("AU-15 the head of the area says why, and what is done, by whom and by when", async () => {
    const w = await company();
    const id = approved(w, ["major", "recommendation"]);
    expect(() => answer(w, id, 0, { offers: [] })).toThrow("at least one action");
    expect(() => answer(w, id, 0, { offers: [offer(w, { dueOn: "2026-12-01" })] })).toThrow("from today on");
    expect(() => answer(w, id, 0, { offers: [offer(w, { ownerId: 0 })] })).toThrow("who does it");
    expect(line(w, id, 60).standing[0].answered_at).toBeNull();
    answer(w, id, 0, { offers: [offer(w), offer(w, { text: "The storekeepers are trained on it.", ownerId: w.rep2.id })] });
    // A recommendation is answered, and offers nothing it does not need.
    answer(w, id, 1, { offers: [] });
    expect(line(w, id, 60).standing[0].offers.map((o) => [o.text, o.owner])).toEqual([["The logger sends an alarm at weekends.", "Ahmed Samir"], ["The storekeepers are trained on it.", "Rania Fathy"]]);
    expect(keys(w, id, 60)).toEqual(["accept:F01", "check:F02"]);
    expect(todoFor(w.db, w.controller, cairoDay(h(60))).some((i) => i.detail.startsWith("Open a CAPA for"))).toBe(false);
  });

  it("AU-15 the auditor accepts it, and the CAPA opens with its cause and its actions; whoever answered wrote the plan, so never approves it", async () => {
    const w = await company();
    const id = approved(w, ["major"]);
    answer(w, id);
    const f = line(w, id, 60).standing[0];
    expect(toAccept(f)).toBe(true);
    for (const u of [w.head, w.rep, w.ceo]) expect(() => acceptAnswer(w.db, u, id, f.id, h(61)), u.name).toThrow();
    const { capa } = acceptAnswer(w.db, w.author, id, f.id, h(61));
    const c = recordByNumber(w.db, capa)!;
    expect(capaOf(w.db, c.id)).toMatchObject({ source: "internal_audit", source_ref: `${line(w, id).number}/F01`, priority: "major", found_on: cairoDay(f.found_at) });
    expect(c).toMatchObject({ owner: "Sameh Nour", state: "plan", department: line(w, id).audit.area_department ?? "QA" });
    expect(plansOf(w.db, c.id)[0].cause).toBe("Nobody looked at the thermometer at weekends.");
    expect(actionsOfRecord(w.db, c.id).map((a) => [a.no, a.kind, a.status, a.text, a.owner, a.due_on])).toEqual([[1, "corrective", "draft", "The logger sends an alarm at weekends.", "Ahmed Samir", addDays(TODAY, 30)]]);
    expect(hadHand(c, w.head.id)).toBe("plan");
    expect(line(w, id, 61).standing[0].accepted).toMatchObject({ by: "Dina Lotfy", capa });
    expect(keys(w, id, 61)).toEqual(["wait:F01"]);
    expect(() => acceptAnswer(w.db, w.author, id, f.id, h(62))).toThrow("accepted already");
    expect(() => answer(w, id, 0, { cause: "Another cause altogether." }, w.head, 63, "We looked again.")).toThrow(capa);
    expect(() => answerFinding(w.db, w.head, id, f.id, { cause: "Another cause altogether.", impact: "None.", at: typed(63) }, "We looked again.", h(63))).toThrow(capa);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("AU-15 it is sent back with why, waits for the head of the area again, and the day of the answer does not move", async () => {
    const w = await company();
    const id = approved(w, ["major"]);
    answer(w, id);
    const f = line(w, id, 60).standing[0];
    const due = line(w, id, 57).duties.find((d) => d.key === "answer:F01")!.due;
    expect(() => returnAnswer(w.db, w.author, id, f.id, "", h(61))).toThrow("what is missing");
    expect(() => returnAnswer(w.db, w.head, id, f.id, "It is fine.", h(61))).toThrow();
    returnAnswer(w.db, w.author, id, f.id, "Who looks at it on public holidays?", h(61));
    expect(line(w, id, 61).standing[0]).toMatchObject({ answered_at: null, cause: "Nobody looked at the thermometer at weekends.", sentBack: { reason: "Who looks at it on public holidays?", by: "Dina Lotfy" } });
    expect(line(w, id, 61).duties.find((d) => d.key === "answer:F01")).toMatchObject({ done: null, due, who: "Sameh Nour" });
    expect(() => acceptAnswer(w.db, w.author, id, f.id, h(62))).toThrow("not answered yet");
    answer(w, id, 0, { offers: [offer(w, { text: "The logger sends an alarm on every day off." })] }, w.head, 63);
    expect(line(w, id, 63).standing[0]).toMatchObject({ sentBack: null, offers: [{ round: 2, text: "The logger sends an alarm on every day off." }] });
    expect(keys(w, id, 63)).toEqual(["accept:F01"]);
  });

  it("AU-15 the store itself refuses an answer accepted by who wrote it, or one that offers nothing", async () => {
    const w = await company();
    const id = approved(w, ["major"]);
    const f = line(w, id, 57).standing[0];
    const accept = (by: User) => w.db.prepare("INSERT INTO au_replies (finding_id, accepted, capa_id, at, by_id) VALUES (?, 1, ?, ?, ?)").run(f.id, id, h(61), by.id);
    expect(() => accept(w.author)).toThrow(/did not write it/);
    answerFinding(w.db, w.head, id, f.id, { cause: "Nobody looked.", impact: "None.", at: typed(60) }, "", h(60));
    expect(() => accept(w.author)).toThrow(/says what is done/);
    // One that came without a plan still has its CAPA opened by Quality.
    expect(keys(w, id, 60)).toEqual(["capa:F01"]);
    answer(w, id, 0, {}, w.head, 61, "With what is done.");
    expect(() => accept(w.head)).toThrow(/did not write it/);
    expect(() => w.db.prepare("UPDATE au_offers SET text = 'Nothing at all.'").run()).toThrow(/never changed/);
  });

  it("AU-15 for pharmacovigilance the QPPV has the plans once the last answer is accepted", async () => {
    const w = await company();
    const id = approved(w, ["major", "minor"], { areaId: area(w, "Pharmacovigilance") });
    answer(w, id, 0);
    answer(w, id, 1);
    acceptAnswer(w.db, w.author, id, line(w, id, 60).standing[0].id, h(61));
    expect(keys(w, id, 61)).toContain("qppv_plan");
    // The second finding reads like the first, so the CAPA of the first is read before a second one is opened.
    acceptAnswer(w.db, w.author, id, line(w, id, 60).standing[1].id, h(62), ["CAPA-2026-001"]);
    expect(keys(w, id, 62)).not.toContain("qppv_plan");
    expect(given(w, id, "plans")).toEqual([["Nadia Fikry", "qppv"]]);
  });
});

describe("AU-15 CA-02 a CAPA that looks like the one of a finding", () => {
  const other = (w: Company, title: string) => getRecord(w.db, openCapa(w.db, w.controller, {
    title, details: "Found on a round of the store.", touches: "", department: "PU", site: "", ownRef: "", ownerId: w.rep2.id, issueId: null, source: "internal_audit", sourceRef: "Audit report 4 of 2026", foundOn: TODAY, priority: "minor", priorityReason: "Nothing left the store.", number: "", psmfNote: false, different: true,
  }, TODAY))!.number;

  it("AU-15 CA-02 is never named to an auditor who may not open it: the new CAPA says that there is one, for whoever approves its plan", async () => {
    const w = await company();
    const id = approved(w, ["major"]);
    answer(w, id);
    const f = line(w, id, 60).standing[0];
    const like = other(w, capaTitle(line(w, id, 60), f));
    const { capa } = acceptAnswer(w.db, w.author, id, f.id, h(61));
    const said = journalOfRecord(w.db, recordByNumber(w.db, capa)!.id).at(-1)!.detail;
    expect(said).toContain("It also looks like a CAPA that Dina Lotfy may not open");
    expect(said).not.toContain(like);
    expect(said).not.toContain("a different problem");
  });

  it("AU-15 CA-02 is read before the answer is accepted by somebody who may open it, and the answer stays open until it was", async () => {
    const w = await company();
    const id = approved(w, ["major"]);
    answer(w, id);
    const f = line(w, id, 60).standing[0];
    const like = other(w, capaTitle(line(w, id, 60), f));
    expect(() => acceptAnswer(w.db, w.controller, id, f.id, h(61))).toThrow(`This looks like ${like}`);
    expect(line(w, id, 61).standing[0].accepted).toBeNull();
    const { capa } = acceptAnswer(w.db, w.controller, id, f.id, h(61), [like]);
    expect(journalOfRecord(w.db, recordByNumber(w.db, capa)!.id).at(-1)!.detail).toContain(`Opened as a different problem from ${like}.`);
  });
});

describe("AU-09 the end in one act", () => {
  it("AU-09 when only the evidence is left, a Quality Approver with no part in it reads it and closes, and never before", async () => {
    const w = await company();
    const id = approved(w, ["major"]);
    answer(w, id);
    const { capa } = acceptAnswer(w.db, w.author, id, line(w, id, 60).standing[0].id, h(61));
    const f = line(w, id, 61).standing[0];
    const end = (notes: Record<number, string>, by = w.approver) => endAudit(w.db, by, id, { notes, conclusion: "Every finding was put right." }, h(95));
    expect(mayEnd(w.db, w.approver, line(w, id, 62))).toBe(false);
    expect(() => end({ [f.id]: "The alarm test of 3 January was read." })).toThrow("not only its evidence");
    // Put the CAPA at its end, as its own module does after the check of its effect.
    for (const t of w.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'qa_records' AND sql LIKE '%''capa''%closed%'").all() as { name: string }[]) w.db.exec(`DROP TRIGGER ${t.name}`);
    w.db.prepare("UPDATE qa_actions SET status = 'withdrawn', note = 'Done another way.' WHERE record_id = ?").run(recordByNumber(w.db, capa)!.id);
    w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'It worked.' WHERE number = ?").run(h(90), cairoDay(h(90)), w.approver.id, capa);
    expect(mayEnd(w.db, w.approver, line(w, id, 91))).toBe(true);
    expect(() => end({})).toThrow("the evidence that was checked");
    expect(getRecord(w.db, id)!.state).not.toBe("closed");
    expect(() => end({ [f.id]: "The alarm test was read." }, w.head)).toThrow();
    expect(() => endAudit(w.db, w.approver, id, { notes: { [f.id]: "The alarm test was read." }, conclusion: "" }, h(95))).toThrow("its conclusion");
    expect(line(w, id, 95).standing[0].closed_at).toBeNull();
    expect(Object.fromEntries(closingSummary(line(w, id, 91), h(91)))["Its findings"]).toBe(`F01, major: Nobody looked at the thermometer at weekends. ${capa}`);
    end({ [f.id]: "The alarm test of 3 January was read." });
    expect(getRecord(w.db, id)).toMatchObject({ state: "closed", conclusion: "Every finding was put right." });
    expect(line(w, id, 96).standing[0]).toMatchObject({ closed_by: "Youssef Kamal", closed_note: "The alarm test of 3 January was read." });
  });
});
