import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linesOf, startAccessReview } from "../src/lib/access-review.ts";
import { audit, searchAudit } from "../src/lib/audit.ts";
import { addAuditor, addProcesses, areas, auditors } from "../src/lib/audit-plan.ts";
import { openAudit } from "../src/lib/audit-work.ts";
import { openCapa } from "../src/lib/capa.ts";
import { classify, openComplaint, type ClassifyInput, type ComplaintInput } from "../src/lib/complaint-work.ts";
import { reviewDue as complaintsDue } from "../src/lib/complaint.ts";
import { openDeviation } from "../src/lib/deviation-work.ts";
import { fieldsOf, issueTypes, loadStart } from "../src/lib/issue-setup.ts";
import { raiseIssue } from "../src/lib/issue-workflow.ts";
import { headlineOf, printOf, settleMonths, signMonth } from "../src/lib/month.ts";
import { madeOn, readAgainBy, signBy } from "../src/lib/month-days.ts";
import { figuresOf, type MonthFigures } from "../src/lib/month-figures.ts";
import { ceoSignsIn, giveMonthByHand, hasReached, openMonth, pageOf, pages, pagesForCeo, printsMonth, reachedCeo, toGiveByHand } from "../src/lib/month-pages.ts";
import { assessReport, openReport, recordStep } from "../src/lib/nonconformance-work.ts";
import { getRecord } from "../src/lib/quality-record.ts";
import { openRecall } from "../src/lib/recall-work.ts";
import { sendReport } from "../src/lib/report.ts";
import { allQuestions, waitingQuestions } from "../src/lib/safety.ts";
import { answerSafety, openSafety } from "../src/lib/safety-work.ts";
import { ask, EVERYONE } from "../src/lib/sop-requests.ts";
import { tx } from "../src/lib/store/db.ts";
import { addDays, cairoDay, cairoMinute, nowIso } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { actorOf, createUser, getUser, grantRole, type User } from "../src/lib/users.ts";
import { documentInReview, makeWorld, nextHolidays, stripProtection, TODAY, type World } from "./helpers.ts";

/** MN-01 to MN-04: what the page of a month says is true, whole, and with the right person. */
const clock = (day: string, time = "10:00") => vi.setSystemTime(new Date(`${day}T${time}:00.000+02:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(TODAY);
});
afterEach(() => vi.useRealTimers());

const DECEMBER = "2026-12", MADE = "2027-01-03", LAST = "2027-01-10";
const figures = (w: World, month = DECEMBER) => figuresOf(w.db, month);
const now = () => cairoMinute(nowIso());

const complaint = (w: World, over: Partial<ComplaintInput> = {}) => openComplaint(w.db, w.controller, {
  title: "Tablets broken in the blister", details: "Six of the thirty tablets were in pieces.", ownRef: "", ownerId: w.dm.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000",
  product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "On opening the pack, in Giza", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: now(), receiverId: 0, passedAt: "", number: "", ...over,
});
const classed = (w: World, id: number, over: Partial<ClassifyInput> = {}) => classify(w.db, w.approver, id, {
  defect: "broken", class: "moderate", reason: "Wrong dose is possible, not serious.", hold: "no", authority: "no", authorityWhy: "One pack, and its batch meets its tests.", at: now(), kind: "quality", ...over,
} as ClassifyInput);
const CRITICAL = { defect: "contents", class: "critical", hold: "yes", authority: "yes", authorityWhy: "" } as Partial<ClassifyInput>;
const capaFor = (w: World, source: string, sourceRef: string, ownerId = w.dm.id, title = "Broken tablets") => openCapa(w.db, w.controller, {
  title, details: "Found by a complaint, and put right here.", touches: "", department: "QA", site: "", ownRef: "", ownerId, issueId: null, source, sourceRef, foundOn: cairoDay(), priority: "major", priorityReason: "A patient may be touched.", psmfNote: false, different: true, number: "",
} as Parameters<typeof openCapa>[2], cairoDay());
const recall = (w: World, over: object = {}) => openRecall(w.db, w.controller, {
  title: "Tablets that do not dissolve", details: "Twelve-month stability: 61 per cent dissolved.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, type: "voluntary", source: "stability", sourceRef: "Stability report 12", foundOn: cairoDay(),
  product: "Satocal", strength: "500 mg", form: "Tablet", pack: "30 tablets", maker: "Delta Pharma", letterRef: "", letterAt: "", startedAt: "", class: "", level: "", tellHours: "", doneDays: "", number: "", ...over,
} as Parameters<typeof openRecall>[2]);
const stock = (w: World, over: object = {}, by: User = w.rep) => openReport(w.db, by, {
  stage: "storage", product: "Satocal", strength: "500 mg", maker: "Delta Pharma", failed: "Twelve packs were crushed by a fallen pallet.", against: "Packaging", placed: "damaged", releaseNumber: "", links: "", foundAt: now(), title: "Crushed packs in the store", ownerId: w.controller.id, number: "", ownRef: "",
  issueId: null, stock: [{ batch: "2612A", quantity: "12", unit: "packs", expiry: "11/2028" }], ...over,
} as Parameters<typeof openReport>[2]);
const deviation = (w: World, title: string, over: object = {}) => openDeviation(w.db, w.controller, {
  planned: false, title, details: "The data logger in the store read up to 29 °C.", department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null, origin: "internal", type: "procedure", foundAt: now(), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The stock was checked.",
  registered: "no", maker: "", extRef: "", lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "", batches: [{ product: "Satocal", batch: "2612A", quantity: "40 packs", expiry: "11/2028" }], ...over,
} as Parameters<typeof openDeviation>[2]);
/** A record ended, as its own screens end it: how is proven in the tests of its module. */
const ended = (w: World, id: number, day: string, state = "closed") => {
  stripProtection(w.db, "qa_records");
  w.db.prepare("UPDATE qa_records SET state = ?, closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'Done.' WHERE id = ?").run(state, `${day}T09:00:00.000Z`, day, w.approver.id, id);
};
const report = (w: World, harm: "yes" | "no" = "yes") => sendReport(w.db, w.rep, { draft: `a-draft-of-this-test-${harm}`, words: "A patient felt unwell after the tablet.", harm, product: "Satocal", batch: "", noProduct: false, happenedOn: cairoDay(), place: "Giza", who: "", phone: "", photo: null, sure: true, again: false });
const person = (w: World, hrId: string, name: string, role: Parameters<typeof grantRole>[3] | null, jobTitle = "Quality Officer", password = true) => {
  const u = createUser(w.db, actorOf(w.admin), { hrId, name, jobTitle, joinedOn: "2025-01-05" }, "Account for the test suite.");
  if (role) grantRole(w.db, w.admin, u.id, role, "Role for the test suite.");
  if (password) w.db.prepare("UPDATE users SET password_hash = 'set before the test' WHERE id = ?").run(u.id);
  return getUser(w.db, u.id)!;
};
const late = (w: World, start: string, month = DECEMBER) => figures(w, month).late.find((l) => l.what.startsWith(start));

describe("MN-01 harm and recalls are said while they are open and in the month they ended", () => {
  it("MN-01 a harm Pharmacovigilance confirmed stays on the page, with who still has to be told", async () => {
    const w = await makeWorld();
    const pv = person(w, "T-11", "Nadine Wahba", "qppv", "Pharmacovigilance");
    report(w);
    const [q] = waitingQuestions(w.db);
    openSafety(w.db, pv, q.id);
    answerSafety(w.db, pv, q.id, { answer: "yes", serious: "yes", reason: "", caseNo: "EG-2026-1", seen: 0 });
    const f = figures(w);
    expect(f.danger).toHaveLength(1);
    expect(f.danger[0]).toMatchObject({ what: `${q.ref} It is a safety case`, about: "A safety case, and serious. The Chief Executive Officer is not told yet", late: false, ended: null });
    expect(headlineOf(f)[0]).toBe("One thing is dangerous.");
    clock(addDays(TODAY, 2));
    expect(figures(w).danger[0].late).toBe(true);
    expect(late(w, `${q.ref} A safety case`)).toMatchObject({ about: "The Chief Executive Officer is not told yet", who: "Youssef Kamal, Quality Approver", days: 2 });
  });

  it("MN-01 a question answered with no safety case is no danger, and one answered before the month is not told again", async () => {
    const w = await makeWorld();
    const pv = person(w, "T-11", "Nadine Wahba", "qppv", "Pharmacovigilance");
    report(w);
    const [q] = waitingQuestions(w.db);
    openSafety(w.db, pv, q.id);
    answerSafety(w.db, pv, q.id, { answer: "yes", serious: "no", reason: "", caseNo: "EG-2026-1", seen: 0 });
    expect(figures(w).danger).toMatchObject([{ about: "A safety case, not serious", ended: TODAY }]);
    expect(headlineOf(figures(w))).toEqual(["One thing was dangerous.", "It is over."]);
    clock("2027-02-10");
    expect(figures(w, "2027-02").danger).toEqual([]);
    answerSafety(w.db, pv, q.id, { answer: "no", serious: "no", reason: "The patient had not taken it.", caseNo: "", seen: 0 });
    expect(allQuestions(w.db)[0].safety_case).toBe(0);
    expect(figures(w, "2027-02").danger).toEqual([]);
  });

  it("MN-01 a recall, and what was classed critical, are told in the month they ended, and say that they are over", async () => {
    const w = await makeWorld();
    const r = recall(w), c = complaint(w, { title: "The wrong strength in the pack" }), quiet = complaint(w, { product: "Other", title: "A torn carton" });
    classed(w, c, CRITICAL);
    classed(w, quiet);
    ended(w, r, "2026-12-28");
    ended(w, c, "2027-01-02");
    ended(w, quiet, "2026-12-28");
    clock(MADE);
    const f = figures(w);
    expect(f.danger.map((d) => [d.what.slice(0, 3), d.ended])).toEqual([["RCL", "2026-12-28"], ["CMP", "2027-01-02"]].map(([p, day]) => [getRecord(w.db, p === "RCL" ? r : c)!.number.slice(0, 3), day]));
    expect(headlineOf(f)).toEqual(["Two things were dangerous.", "They are over."]);
    // The signer writes what was done about it.
    settleMonths(w.db);
    expect(() => signMonth(w.db, w.fresh(w.approver), DECEMBER, { note: "", shown: printOf(f) })).toThrow(/what is done about what the page shows/);
    // One that was decided against was no recall, and one that ended before the month is not of it.
    expect(figures(w, "2027-02").danger).toEqual([]);
    ended(w, r, "2026-12-28", "no_recall");
    expect(figures(w).danger).toHaveLength(1);
  });

  it("MN-01 stock that may be falsified is dangerous, and a recall nobody decided yet is told as being considered", async () => {
    const w = await makeWorld();
    stock(w, { stage: "falsified", placed: "locked", title: "A pack with another hologram" });
    stock(w);
    recall(w);
    expect(figures(w).danger.map((d) => d.about.split(". Next")[0])).toEqual(["A recall is being considered, and is not decided", "Stock that may be falsified"]);
    expect(headlineOf(figures(w))[1]).toBe("They are open, and on time.");
  });

  it("MN-01 one event is told once: a recall with the complaint it came from, and a complaint with the report and the question on it", async () => {
    const w = await makeWorld();
    const c = complaint(w, { title: "A rash after the second tablet", safety: "harm", safetyDetail: "A rash on both arms, gone in two days." });
    classed(w, c, CRITICAL);
    const number = getRecord(w.db, c)!.number;
    expect(figures(w).danger).toHaveLength(1);
    recall(w, { source: "complaint", sourceRef: `Complaint ${number}` });
    const { danger } = figures(w);
    expect(danger).toHaveLength(1);
    expect(danger[0].what).toContain("Tablets that do not dissolve");
    expect(danger[0].about).toMatch(new RegExp(`The same event: .*${number}`));
    // Another complaint stands alone.
    classed(w, complaint(w, { product: "Other", title: "The wrong strength in the pack" }), CRITICAL);
    expect(figures(w).danger).toHaveLength(2);
  });

  it("MN-01 the packs of a recall are counted as they are: back, held, used, and not found yet", async () => {
    const w = await makeWorld();
    const id = recall(w);
    stripProtection(w.db);
    w.db.prepare("INSERT INTO rc_batches (record_id, batch, released) VALUES (?, '2611A', 400)").run(id);
    w.db.prepare("INSERT INTO rc_decisions (record_id, no, recall, class, level, tell_hours, done_days, reason, ceo, at, by_id, recorded_at) VALUES (?, 1, 1, 'II', 'retail', 48, 30, 'It may not work.', 'The CEO', ?, ?, ?)").run(id, nowIso(), w.approver.id, nowIso());
    expect(figures(w).danger[0].about).toMatch(/^A recall\. How many packs went out is not written yet/);
  });
});

describe("MN-02 what is late is whole", () => {
  it("MN-02 overdue training is one line, with whose it is and since when", async () => {
    const w = await makeWorld();
    const add = (u: User, due: string, title: string) => w.db.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (?, 'refresher', ?, '2026-10-01T08:00:00.000Z', ?, 'open')").run(u.id, title, due);
    add(w.rep, "2026-10-31", "Yearly refresher");
    add(w.rep, "2026-11-30", "Storage");
    add(w.rep2, "2026-12-01", "Storage");
    add(w.dm, TODAY, "Storage");
    const lines = figures(w).late;
    expect(lines).toEqual([{ what: "The training of 2 people", about: "3 trainings past their day. The oldest is Yearly refresher", who: "Ahmed Samir and Rania Fathy", days: 44, href: "/training" }]);
    expect(headlineOf(figures(w))[1]).toBe("One thing is late.");
  });

  it("MN-02 the mock recall, a report nobody sorted and a request past its day are late with whoever has them", async () => {
    const w = await makeWorld();
    report(w, "no");
    const r = ask(w.db, w.dm, { kind: "new", title: "Return of samples", code: "", why: "Each representative does it in their own way.", who: [EVERYONE], soon: "normal", none: true, shown: [] });
    const mock = recall(w, { type: "mock", source: "exercise", startedAt: now(), title: "The yearly exercise" });
    stripProtection(w.db);
    w.db.prepare("INSERT INTO rc_events (record_id, kind, at, ref, detail, by_id, recorded_at, journal_id) VALUES (?, 'mock_done', '2025-10-01T08:00:00.000Z', '', 'Done.', ?, ?, (SELECT MIN(id) FROM qa_journal))").run(mock, w.controller.id, nowIso());
    ended(w, mock, "2025-10-01");
    clock(addDays(TODAY, 40));
    const all = figures(w).late;
    const own = (key: string) => [w.controller, w.approver, w.admin].flatMap((u) => todoFor(w.db, w.fresh(u))).find((i) => i.key.startsWith(key) && i.group === "incoming")!;
    expect(own("rc-mock").title).toBe("The yearly mock recall");
    expect(all.find((l) => l.what === "The yearly mock recall")).toMatchObject({ days: 114, who: expect.stringMatching(/Mona Adel|Youssef Kamal/) });
    expect(all.find((l) => l.what === own("report-sort").title)).toMatchObject({ who: "Youssef Kamal" });
    expect(all.find((l) => l.about === own("req-decide").detail && l.what.includes(r.number))).toMatchObject({ who: "Youssef Kamal" });
  });

  it("MN-02 a question about harm that waits since another day is late, whether or not it was opened", async () => {
    const w = await makeWorld();
    const pv = person(w, "T-11", "Nadine Wahba", "qppv", "Pharmacovigilance");
    report(w);
    const [q] = waitingQuestions(w.db);
    expect(figures(w).late).toEqual([]);
    clock(addDays(TODAY, 3));
    // One line, whatever else Quality has to do about it.
    expect(figures(w).late.filter((l) => l.href.startsWith(`/safety/${q.id}`))).toHaveLength(1);
    expect(late(w, `${q.ref} Is`)).toMatchObject({ what: `${q.ref} Is this a safety case?`, about: "Nobody of Pharmacovigilance has opened it", who: "Nadine Wahba", days: 3 });
    openSafety(w.db, pv, q.id);
    expect(late(w, `${q.ref} Is`)).toMatchObject({ about: "It was opened, and still needs its answer", who: "Nadine Wahba" });
    expect(figures(w).danger[0].late).toBe(true);
  });

  it("MN-02 an action of the Issue Manager past its day is late with the person who owes it", async () => {
    const w = await makeWorld();
    loadStart(w.db, w.approver, w.controller.id);
    const type = issueTypes(w.db).find((t) => t.name === "Quality problem")!;
    const id = raiseIssue(w.db, w.rep, { typeId: type.id, subject: "Sample fridge left open", details: "The fridge was found open at 08:30.", companyId: null, contactId: null, severityId: null, categoryId: null, productId: null, values: Object.fromEntries(fieldsOf(w.db, type.id, true).filter((f) => f.kind === "date").map((f) => [f.id, TODAY])) } as Parameters<typeof raiseIssue>[2], TODAY);
    const [a] = w.db.prepare("SELECT title, due_on, owner_id FROM im_actions WHERE issue_id = ? AND status = 'issued' ORDER BY due_on").all(id) as { title: string; due_on: string; owner_id: number }[];
    clock(addDays(a.due_on, 5));
    expect(figures(w).late.find((l) => l.href === `/navigator/issues/${id}`)).toMatchObject({ what: expect.stringContaining("Sample fridge left open"), about: expect.stringMatching(new RegExp(`^${a.title}`)), who: expect.stringContaining(getUser(w.db, a.owner_id)!.name), days: 5 });
  });

  it("MN-02 an access review past its day names who has not confirmed, and before the first one no day is invented", async () => {
    const w = await makeWorld();
    clock(MADE);
    expect(figures(w).ahead).toEqual([]);
    clock(TODAY);
    const r = startAccessReview(w.db, w.admin, TODAY);
    clock(addDays(r.due_on, 2));
    const left = linesOf(w.db, r.id).filter((l) => !l.answer).length;
    expect(late(w, r.number)).toMatchObject({ about: `The access of ${left} people is not confirmed yet`, who: "Laila Mansour and Quality", days: 2 });
  });

  it("MN-02 an audit whose day passed and was not held is the first line, and one still to come is no open record", async () => {
    const w = await makeWorld();
    addProcesses(w.db, w.controller, nowIso());
    for (const u of [w.author, w.dm]) addAuditor(w.db, w.controller, { userId: u.id, name: "", firm: "", training: "QAS011 and audit technique, 2 December 2026." }, nowIso());
    const id = openAudit(w.db, w.controller, {
      type: "for_cause", areaId: areas(w.db).find((a) => a.name.startsWith("Storage"))!.id, year: 0, month: 0, followsId: 0, cause: "Two complaints about warm stock in one month.", objectives: "To see whether the store keeps its temperature.", criteria: "GSDP section 15.",
      leadId: auditors(w.db).find((a) => a.name === "Laila Mansour")!.id, ownerId: 0, auditeeId: w.rep2.id, contact: "", startsOn: addDays(TODAY, 40), endsOn: "", number: "", ownRef: "", issueId: null, reason: "",
    } as Parameters<typeof openAudit>[2], nowIso());
    const number = getRecord(w.db, id)!.number;
    expect(figures(w).open.some((r) => r.what.startsWith(number))).toBe(false);
    complaint(w);
    clock(addDays(TODAY, 45));
    const f = figures(w);
    expect(f.open.some((r) => r.what.startsWith(number))).toBe(true);
    expect(f.late[0]).toMatchObject({ what: expect.stringContaining(number), about: `Its day, ${"23 Jan 2027"}, passed and it was not held`, days: 5 });
    expect(f.late[1].days).toBeGreaterThan(5);
    expect(f.late.filter((l) => l.what.startsWith(number))).toHaveLength(1);
  });
});

describe("MN-02 with the right person", () => {
  it("MN-02 a step nobody can take yet is not said to be late with whoever takes it after: what it waits for is", async () => {
    const w = await makeWorld();
    const id = stock(w);
    assessReport(w.db, w.approver, id, { risk: "None to patients: the packs never left the store.", others: "None: one pallet.", othersHeld: "no", told: "The store." });
    recordStep(w.db, w.rep, id, { kind: "set_apart", at: now(), ref: "", detail: "On the damaged shelf.", document: null });
    clock(addDays(TODAY, 40));
    const l = late(w, getRecord(w.db, id)!.number)!;
    expect(l.about).toBe("Finish the investigation");
    expect(l.who).not.toContain("Quality Approver");
  });

  it("MN-02 whoever left is said to have left, and an approver never has a step on a record they follow", async () => {
    const w = await makeWorld();
    capaFor(w, "other", "Walk of the store", w.dm.id);
    const own = complaint(w, { ownerId: w.approver.id });
    clock(addDays(TODAY, 40));
    w.db.prepare("UPDATE users SET status = 'disabled', left_on = ? WHERE id = ?").run(cairoDay(), w.dm.id);
    expect(late(w, "CAPA-")!.who).toBe("Laila Mansour, who left");
    const nobody = "Nobody yet. It needs a Quality Approver who has no other part in it";
    expect(late(w, getRecord(w.db, own)!.number)!.who).toContain(nobody);
    expect(figures(w).decisions.find((d) => d.what.startsWith(getRecord(w.db, own)!.number))).toMatchObject({ who: nobody });
    // A second one may take it, and is the one named.
    person(w, "T-12", "Hossam Zaki", "quality_approver");
    expect(late(w, getRecord(w.db, own)!.number)!.who).toContain("Hossam Zaki, Quality Approver");
    expect(figures(w).decisions.find((d) => d.what.startsWith(getRecord(w.db, own)!.number))).toMatchObject({ who: "Hossam Zaki" });
  });

  it("MN-01 with nobody who may decide, what waits for a decision is still on the page, and it says so", async () => {
    const w = await makeWorld();
    const { document } = documentInReview(w, { title: "Cleaning of the store" });
    complaint(w);
    const before = figures(w);
    expect(before).toMatchObject({ deciders: 1 });
    w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(w.approver.id);
    const f = figures(w);
    expect(f.deciders).toBe(0);
    expect(f.decisions.map((d) => d.what)).toEqual(before.decisions.map((d) => d.what));
    expect(f.decisions.some((d) => d.what.startsWith(document.code))).toBe(true);
    expect(new Set(f.decisions.map((d) => d.who.split(".")[0]))).toEqual(new Set(["Nobody yet"]));
  });

  it("MN-01 telling the Chief Executive Officer is no decision", async () => {
    const w = await makeWorld();
    const pv = person(w, "T-11", "Nadine Wahba", "qppv", "Pharmacovigilance");
    report(w);
    const [q] = waitingQuestions(w.db);
    openSafety(w.db, pv, q.id);
    answerSafety(w.db, pv, q.id, { answer: "yes", serious: "yes", reason: "", caseNo: "EG-2026-1", seen: 0 });
    expect(todoFor(w.db, w.fresh(w.approver)).some((i) => i.key.startsWith("safety-ceo"))).toBe(true);
    expect(figures(w).decisions).toEqual([]);
  });
});

describe("MN-01 what came back", () => {
  const cause = (w: World, id: number, category: string) => {
    stripProtection(w.db, "dv_deviations");
    w.db.prepare("UPDATE dv_deviations SET investigation = json_set(investigation, '$.category', ?) WHERE record_id = ?").run(category, id);
  };
  it("MN-01 it names what is common, and every CAPA of any of them", async () => {
    const w = await makeWorld();
    const ids = [0, 1, 2].map((i) => {
      clock(addDays(TODAY, i));
      const id = complaint(w, { title: `Broken, number ${i}` });
      classed(w, id);
      return id;
    });
    const numbers = ids.map((id) => getRecord(w.db, id)!.number);
    capaFor(w, "complaint", numbers[1]);
    expect(figures(w).cameBack).toEqual([{ what: "Broken or damaged units: Satocal", href: `/navigator/complaints/${numbers[2]}`, times: 3, numbers, about: `CAPA-2026-001 was opened for ${numbers[1]}` }]);
  });

  it("MN-01 a deviation the Quality Approver said does not repeat an earlier one did not come back", async () => {
    const w = await makeWorld();
    const first = deviation(w, "Timer reset");
    clock(addDays(TODAY, 1));
    const second = deviation(w, "Door seal torn");
    for (const id of [first, second]) cause(w, id, "equipment");
    const numbers = [first, second].map((id) => getRecord(w.db, id)!.number);
    expect(figures(w).cameBack).toMatchObject([{ what: "A deviation in Purchasing caused by equipment and systems", times: 2, numbers, about: "No CAPA was opened for any of them" }]);
    const say = (same: 0 | 1, reason: string) => w.db.prepare("INSERT INTO dv_repeats (record_id, earlier, same, reason, at, by_id) VALUES (?, ?, ?, ?, ?, ?)").run(second, numbers[0], same, reason, nowIso(), w.approver.id);
    say(0, "This one was a door left open.");
    expect(figures(w).cameBack).toEqual([]);
    say(1, "Read again: it is the same timer.");
    expect(figures(w).cameBack).toHaveLength(1);
  });
});

describe("MN-01 no month is skipped, and no log is late for a page that never was", () => {
  it("MN-01 nights that did not run for a month skip no month: each has its page, once", async () => {
    const w = await makeWorld();
    clock("2027-02-10");
    expect(settleMonths(w.db).made).toEqual([DECEMBER, "2027-01"]);
    expect(settleMonths(w.db).made).toEqual([]);
    expect(pages(w.db).map((p) => p.month)).toEqual(["2027-01", DECEMBER]);
    clock("2027-05-20");
    expect(settleMonths(w.db).made).toEqual(["2027-02", "2027-03", "2027-04"]);
  });

  it("MN-03 a log read before the first page there ever was is read again with that page", async () => {
    const w = await makeWorld();
    clock("2026-12-23");
    expect(readAgainBy(w.db, "2026-11-25")).toBe(signBy(DECEMBER));
    tx(w.db, () => audit(w.db, actorOf(w.controller), { action: "Complaint Log reviewed", entity: "complaint-log", ref: "2026-11-25", summary: "Mona Adel reviewed the Complaint Log." }, "2026-11-25T09:00:00.000Z"));
    complaint(w);
    expect(complaintsDue(w.db)).toBe(signBy(DECEMBER));
    // Before December's page is made, it is still the one that comes.
    clock("2027-01-02");
    expect(readAgainBy(w.db, "2026-11-25")).toBe(signBy(DECEMBER));
    clock(madeOn(DECEMBER));
    settleMonths(w.db);
    clock("2027-02-10");
    expect(readAgainBy(w.db, "2026-11-25")).toBe(signBy(DECEMBER));
    expect(readAgainBy(w.db, "2027-01-15")).toBe(signBy("2027-01"));
  });
});

describe("MN-04 the Chief Executive Officer who cannot sign in", () => {
  const shown = (f: MonthFigures) => printOf(f);
  it("MN-04 a page that went on unsigned is given by hand as well, and again once it is signed", async () => {
    const w = await makeWorld();
    const ceo = person(w, "T-20", "Farida Mansy", null, "Chief Executive Officer", false);
    clock(MADE);
    settleMonths(w.db);
    clock(addDays(LAST, 1));
    settleMonths(w.db);
    expect(ceoSignsIn(w.db)).toBe(false);
    expect(searchAudit(w.db, { action: "Page of the month passed on unsigned" })[0].summary).toMatch(/They cannot sign in to AEGIS, so somebody of Quality gives it to them by hand\.$/);
    expect(toGiveByHand(w.db).map((p) => p.month)).toEqual([DECEMBER]);
    const give = () => todoFor(w.db, w.fresh(w.controller)).concat(todoFor(w.db, w.fresh(w.approver))).filter((i) => i.key.startsWith("month-give") && i.group === "incoming").length;
    expect(give()).toBe(1);
    giveMonthByHand(w.db, w.fresh(w.controller), DECEMBER, "On paper, in the meeting of 12 January");
    expect(searchAudit(w.db, { action: "Page of the month given by hand" })[0].summary).toContain("which was not signed yet");
    expect([toGiveByHand(w.db), give(), hasReached(w.db, pageOf(w.db, DECEMBER)!)]).toEqual([[], 0, true]);
    signMonth(w.db, w.fresh(w.approver), DECEMBER, { note: "Read late.", shown: shown(pageOf(w.db, DECEMBER)!.figures!) });
    expect([toGiveByHand(w.db).length, give(), hasReached(w.db, pageOf(w.db, DECEMBER)!)]).toEqual([1, 1, false]);
    giveMonthByHand(w.db, w.fresh(w.controller), DECEMBER, "On paper, once it was signed");
    expect(reachedCeo(w.db, DECEMBER).map((c) => [c.way, c.signed])).toEqual([["by_hand", 0], ["by_hand", 1]]);
    // With a password it is before them on their Home, and nobody carries it.
    w.db.prepare("UPDATE users SET password_hash = 'set before the test' WHERE id = ?").run(ceo.id);
    expect(ceoSignsIn(w.db)).toBe(true);
  });

  it("MN-04 MN-05 only whoever may read the page prints it, and the store keeps who opened it and who gave it", async () => {
    const w = await makeWorld();
    const ceo = person(w, "T-20", "Farida Mansy", null, "Chief Executive Officer");
    nextHolidays(w);
    clock(MADE);
    settleMonths(w.db);
    const may = () => [w.controller, w.approver, w.admin, ceo, w.rep, w.inspector].map((u) => printsMonth(w.db, w.fresh(u), DECEMBER));
    expect(may()).toEqual([true, true, true, false, false, false]);
    signMonth(w.db, w.fresh(w.approver), DECEMBER, { note: "", shown: shown(figures(w)) });
    expect(may()).toEqual([true, true, true, true, false, false]);
    const straight = (way: string, by: number) => w.db.prepare("INSERT INTO month_ceo (month, way, signed, how, by_id, at) VALUES (?, ?, 1, 'On paper', ?, 'x')").run(DECEMBER, way, by);
    expect(() => straight("opened", w.approver.id)).toThrow(/opens the page of a month/);
    expect(() => straight("by_hand", w.rep.id)).toThrow(/somebody of Quality gives it/);
    expect(() => straight("by_hand", ceo.id)).toThrow(/somebody of Quality gives it/);
    expect(openMonth(w.db, ceo, DECEMBER)).toBe(true);
    expect(() => straight("opened", ceo.id)).toThrow(/never written over/);
    expect(pagesForCeo(w.db)).toHaveLength(1);
  });

  it("MN-03 the store never writes one page over another, and no word is on a page nobody signed", async () => {
    const w = await makeWorld();
    nextHolidays(w);
    clock(MADE);
    settleMonths(w.db);
    expect(() => w.db.prepare("UPDATE month_pages SET note = 'All is well.'").run()).toThrow(/CHECK/);
    signMonth(w.db, w.fresh(w.approver), DECEMBER, { note: "", shown: shown(figures(w)) });
    expect(() => w.db.prepare("INSERT OR REPLACE INTO month_pages (month, made_on, made_at, due_on) VALUES (?, ?, ?, ?)").run(DECEMBER, MADE, nowIso(), LAST)).toThrow(/never written over/);
    expect(pageOf(w.db, DECEMBER)!.signed_at).not.toBeNull();
  });
});
