import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchAudit, verifyChain } from "../src/lib/audit.ts";
import { lastReview as auditsRead } from "../src/lib/audit-record.ts";
import { openCapa } from "../src/lib/capa.ts";
import { classify, openComplaint, type ClassifyInput, type ComplaintInput } from "../src/lib/complaint-work.ts";
import { lastReview as complaintsRead, listComplaints } from "../src/lib/complaint.ts";
import { lastReview as deviationsRead } from "../src/lib/deviation.ts";
import { classify as classifyDeviation, openDeviation } from "../src/lib/deviation-work.ts";
import { attachDraftFile, createDocument, sendForReview } from "../src/lib/documents.ts";
import { isCeo } from "../src/lib/heads.ts";
import { homeFor } from "../src/lib/home.ts";
import { prepareMorning, chooseWho, EVERYONE } from "../src/lib/messages.ts";
import { asksForWord, headlineOf, printOf, settleMonths, signMonth } from "../src/lib/month.ts";
import { figuresOf, type MonthFigures } from "../src/lib/month-figures.ts";
import { madeOn, monthAfter, monthSaid, readAgainBy, signBy } from "../src/lib/month-days.ts";
import { giveMonthByHand, isMonth, openMonth, pageOf, pages, pagesForCeo, reachedCeo, readsMonth, toGiveByHand } from "../src/lib/month-pages.ts";
import { nightSteps } from "../src/lib/night.ts";
import { getRecord, listRecords, type Kind } from "../src/lib/quality-record.ts";
import { joinTeam } from "../src/lib/quality-steps.ts";
import { HAZARD_KEYS } from "../src/lib/recall.ts";
import { addCustomers, decideRecall, openRecall, saveBatch, saveCount, saveHazard } from "../src/lib/recall-work.ts";
import { lastReview as releasesRead } from "../src/lib/release.ts";
import { sendReport } from "../src/lib/report.ts";
import { checkSeals, runSealCheck } from "../src/lib/seals.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA } from "../src/lib/store/schema.ts";
import { addDays, addWorkingDays, cairoDay, cairoMinute, nowIso } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { trainingCompliance, trainingOfMonth } from "../src/lib/training-compliance.ts";
import { actorOf, createUser, getUser, type User } from "../src/lib/users.ts";
import { beforeSchema33, documentInReview, makeWorld, nextHolidays, shapeOf, storePdf, stripProtection, TODAY, type World } from "./helpers.ts";

const clock = (day: string, time = "10:00") => vi.setSystemTime(new Date(`${day}T${time}:00.000+02:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(TODAY);
});
afterEach(() => vi.useRealTimers());

const DECEMBER = "2026-12";
/** The first working day of January 2027 is Sunday the 3rd, and the fifth one after it Sunday the 10th. */
const MADE = "2027-01-03", LAST = "2027-01-10";

const complaint = (w: World, over: Partial<ComplaintInput> = {}) => openComplaint(w.db, w.controller, {
  title: "Tablets broken in the blister", details: "Six of the thirty tablets were in pieces.", ownRef: "", ownerId: w.dm.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000",
  product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "On opening the pack, in Giza", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: cairoMinute(nowIso()), receiverId: 0, passedAt: "", number: "", ...over,
});
const classed = (w: World, id: number, over: Partial<ClassifyInput> = {}) => classify(w.db, w.approver, id, {
  defect: "broken", class: "moderate", reason: "Wrong dose is possible, not serious.", hold: "no", authority: "no", authorityWhy: "One pack, and its batch meets its tests.", at: cairoMinute(nowIso()), kind: "quality", ...over,
} as ClassifyInput);
const capa = (w: World, title = "Broken tablets") => openCapa(w.db, w.controller, {
  title, details: "Found by a complaint, and put right here.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, source: "other", sourceRef: "Walk of the store", foundOn: cairoDay(), priority: "major",
  priorityReason: "A patient may be touched.", psmfNote: false, different: true, number: "",
} as Parameters<typeof openCapa>[2], cairoDay());
/** A recall decided, with 400 packs sent and 150 of them back. */
function recall(w: World) {
  const id = openRecall(w.db, w.controller, {
    title: "Tablets that do not dissolve", details: "Twelve-month stability: 61 per cent dissolved.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, type: "voluntary", source: "stability", sourceRef: "Stability report 12", foundOn: cairoDay(),
    product: "Satocal", strength: "500 mg", form: "Tablet", pack: "30 tablets", maker: "Delta Pharma", letterRef: "", letterAt: "", startedAt: "", class: "", level: "", tellHours: "", doneDays: "", number: "",
  } as Parameters<typeof openRecall>[2]);
  saveBatch(w.db, w.controller, id, null, { batch: "2611A", expiry: "06/2028", madeOn: "2026-06-01", made: "500", released: "400" });
  joinTeam(w.db, w.controller, id, "pv", w.reviewer.id);
  saveHazard(w.db, w.reviewer, id, Object.fromEntries(HAZARD_KEYS.map((k) => [k, "Looked at, and written in the report."])));
  decideRecall(w.db, w.approver, id, { recall: "yes", class: "II", level: "", reason: "It may not work as it should.", ceo: "The CEO", at: cairoMinute(nowIso()) } as Parameters<typeof decideRecall>[3]);
  addCustomers(w.db, w.controller, id, { contacts: [], name: "United Distribution", kind: "distributor" });
  const { batch, customer } = w.db.prepare("SELECT (SELECT id FROM rc_batches WHERE record_id = ?) AS batch, (SELECT id FROM rc_customers WHERE record_id = ?) AS customer").get(id, id) as { batch: number; customer: number };
  saveCount(w.db, w.controller, id, { customer, batch, sent: "400", sentOn: "", recovered: "100", held: "30", used: "20", note: "" });
  return id;
}
const ceoOf = (w: World, password = false) => {
  const u = createUser(w.db, actorOf(w.admin), { hrId: "T-20", name: "Farida Mansy", jobTitle: "Chief Executive Officer" }, "Account for the test suite.");
  if (password) w.db.prepare("UPDATE users SET password_hash = 'set before the test' WHERE id = ?").run(u.id);
  return getUser(w.db, u.id)!;
};
const line = (w: World, u: User, key: string, day = cairoDay()) => todoFor(w.db, w.fresh(u), day).find((i) => i.key.startsWith(key));
/** The page of December, made on its day. That it is signed with a password is proven in signature.test.ts. */
async function made(before: (w: World) => void = () => {}) {
  const w = await makeWorld();
  nextHolidays(w);
  before(w);
  clock(MADE);
  settleMonths(w.db);
  return w;
}
const signs = (w: World, note = "", u: User = w.approver, shown = printOf(pageOf(w.db, DECEMBER)?.figures ?? figuresOf(w.db, DECEMBER))) => signMonth(w.db, w.fresh(u), DECEMBER, { note, shown });

describe("MN-01 the page of the month is made by itself", () => {
  it("MN-01 on the first working day after the month, once, also when nothing happened, and never of a month before AEGIS", async () => {
    const w = await makeWorld();
    expect(madeOn(DECEMBER)).toBe(MADE);
    expect(signBy(DECEMBER)).toBe(LAST);
    expect([monthAfter(DECEMBER), monthAfter(DECEMBER, -12), monthSaid(DECEMBER), readAgainBy(w.db, "2027-01-31")]).toEqual(["2027-01", "2025-12", "December 2026", signBy("2027-01")]);
    expect(settleMonths(w.db)).toEqual({ made: [], passed: [] });
    nextHolidays(w);
    // November is before the first line AEGIS wrote. The 1st and the 2nd of January are a weekend.
    clock("2027-01-02");
    expect(settleMonths(w.db).made).toEqual([]);
    clock(MADE);
    expect(settleMonths(w.db).made).toEqual([DECEMBER]);
    expect(settleMonths(w.db).made).toEqual([]);
    expect(pages(w.db)).toHaveLength(1);
    expect(pageOf(w.db, DECEMBER)).toMatchObject({ made_on: MADE, due_on: LAST, figures: null, signed_at: null, passed_at: null });
    expect(headlineOf(figuresOf(w.db, DECEMBER))).toEqual(["No harm, and no recall.", "Nothing is late."]);
    expect(searchAudit(w.db, { action: "Page of the month made" })[0]).toMatchObject({ actor_name: "AEGIS (automatic)", entity_ref: DECEMBER });
    expect([isMonth("2026-12"), isMonth("2026-13"), isMonth("26-12")]).toEqual([true, false, false]);
  });

  it("MN-01 a page that was not made on its day is made on the next night, with five working days from then", async () => {
    const w = await makeWorld();
    clock("2027-01-20");
    const night = nightSteps(w.db, w.dataDir, "2027-01-20").find((s) => s.name === "Page of the month")!;
    expect(await night.work()).toBe("2026-12 made, 0 passed on unsigned");
    expect(pageOf(w.db, DECEMBER)).toMatchObject({ made_on: "2027-01-20", due_on: addWorkingDays("2027-01-20", 5) });
    // A log is not late before the page it is read with.
    expect(readAgainBy(w.db, "2026-12-20")).toBe(addWorkingDays("2027-01-20", 5));
  });

  it("MN-01 harm and recalls come first: how many packs are out, what comes next, and whether it is late", async () => {
    const w = await makeWorld();
    const id = recall(w);
    const f = figuresOf(w.db, DECEMBER);
    expect(f.danger).toHaveLength(1);
    expect(f.danger[0]).toMatchObject({ what: `${getRecord(w.db, id)!.number} Tablets that do not dissolve`, late: false });
    expect(f.danger[0].about).toMatch(/^A recall\. 100 of 400 packs are back\. 30 are held by customers, 20 were used and 250 are not found yet\. Next: /);
    expect(headlineOf(f)).toEqual(["One thing is dangerous.", "It is open, and on time."]);
    clock(addDays(TODAY, 40));
    expect(headlineOf(figuresOf(w.db, DECEMBER))).toEqual(["One thing is dangerous.", "It is late."]);
    // The yearly rehearsal is no recall.
    stripProtection(w.db, "rc_recalls");
    w.db.prepare("UPDATE rc_recalls SET type = 'mock', started_at = ? WHERE record_id = ?").run(nowIso(), id);
    expect(figuresOf(w.db, DECEMBER).danger).toEqual([]);
  });

  it("MN-01 a question Pharmacovigilance has not answered, and a critical complaint, are dangerous, each told once", async () => {
    const w = await makeWorld();
    const sent = sendReport(w.db, w.rep, { draft: "a-draft-of-this-test", words: "A patient felt unwell after the tablet.", harm: "yes", product: "Satocal", batch: "", noProduct: false, happenedOn: cairoDay(), place: "Giza", who: "", phone: "", photo: null, sure: true, again: false });
    expect(sent.kind).toBe("sent");
    const low = complaint(w), hard = complaint(w, { product: "Other", title: "The wrong strength in the pack" });
    classed(w, low, { class: "low" });
    classed(w, hard, { defect: "contents", class: "critical", hold: "yes", authority: "yes", authorityWhy: "" });
    // Somebody was harmed by this one: its question is what is told, not the complaint as well.
    const both = complaint(w, { product: "Third", title: "A rash after the second tablet", safety: "harm", safetyDetail: "A rash on both arms, gone in two days." });
    classed(w, both, { class: "critical", hold: "yes", authority: "yes", authorityWhy: "" });
    const store = openDeviation(w.db, w.controller, {
      planned: false, title: "Store temperature above 25 °C overnight", details: "The data logger in the store read up to 29 °C.", department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null, origin: "internal", type: "procedure",
      foundAt: cairoMinute(nowIso()), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The stock was checked.", registered: "no", maker: "", extRef: "", lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "",
      lasts: "", controls: "", batches: [{ product: "Satocal", batch: "2612A", quantity: "40 packs", expiry: "11/2028" }],
    } as Parameters<typeof openDeviation>[2]);
    classifyDeviation(w.db, w.approver, store, {
      class: "critical", reason: "The stock may not work.", impact: "The stability data cover 30 °C only.", others: "Only this store.", falsified: false, safety: false, authority: false, leadId: w.rep2.id,
    } as Parameters<typeof classifyDeviation>[3]);
    const f = figuresOf(w.db, DECEMBER);
    expect(f.danger.map((d) => d.about.split(".")[0]).sort()).toEqual(["A critical complaint", "A critical deviation", "Pharmacovigilance has not answered it yet", "Pharmacovigilance has not answered it yet"]);
    expect(f.danger[0].about).toBe("Pharmacovigilance has not answered it yet");
    expect(headlineOf(f)[0]).toBe("Four things are dangerous.");
  });

  it("MN-01 what came back more than once is told once, by its last, with whether a CAPA was opened for it", async () => {
    const w = await makeWorld();
    for (let i = 0; i < 3; i++) {
      classed(w, complaint(w));
      clock(addDays(TODAY, i + 1));
    }
    const { cameBack } = figuresOf(w.db, DECEMBER);
    expect(cameBack).toEqual([{ what: "Broken or damaged units: Satocal", href: "/navigator/complaints/CMP-2026-003", times: 3, numbers: ["CMP-2026-001", "CMP-2026-002", "CMP-2026-003"], about: "No CAPA was opened for any of them" }]);
  });

  it("MN-01 what waits for a decision is what the Quality Approver's own list holds, and the page itself is no decision", async () => {
    const w = await made((x) => void complaint(x));
    const f = figuresOf(w.db, DECEMBER);
    expect(f.decisions.map((d) => [d.about, d.who])).toEqual([["Classify it by its risk, by 15 Dec 2026", "Youssef Kamal"]]);
    expect(line(w, w.approver, "month-sign")).toBeDefined();
  });
});

describe("MN-02 every figure is counted, and keeps what it was counted from", () => {
  it("MN-02 the open and the closed are those of the logs, record by record", async () => {
    const w = await makeWorld();
    complaint(w);
    capa(w);
    recall(w);
    const f = figuresOf(w.db, DECEMBER);
    const kinds: Kind[] = ["capa", "change", "recall", "complaint", "audit", "release", "nonconformance", "deviation"];
    const open = kinds.flatMap((k) => listRecords(w.db, w.approver, k)).map((r) => `${r.number} ${r.title}`);
    expect(f.open.map((r) => r.what).sort()).toEqual(open.sort());
    expect(f.open).toHaveLength(3);
    // One closed in the month, and one closed after it.
    stripProtection(w.db, "qa_records");
    w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = '2026-12-20T08:00:00.000Z', closed_on = '2026-12-20', closed_by = ?, conclusion = 'Done.' WHERE kind = 'capa'").run(w.approver.id);
    w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = '2027-01-02T08:00:00.000Z', closed_on = '2027-01-02', closed_by = ?, conclusion = 'Done.' WHERE kind = 'recall'").run(w.approver.id);
    const after = figuresOf(w.db, DECEMBER);
    expect(after.closed).toEqual([expect.objectContaining({ what: expect.stringContaining("Broken tablets"), about: "Closed on 20 Dec 2026", who: "Youssef Kamal" })]);
    expect(after.open).toHaveLength(1);
  });

  it("MN-02 what is late is what each log calls late, with whom and by how many days, and the documents on their way", async () => {
    const w = await makeWorld();
    const id = complaint(w);
    capa(w);
    const { document } = documentInReview(w, { title: "Cleaning of the store" });
    expect(figuresOf(w.db, DECEMBER).late).toEqual([]);
    clock(addDays(TODAY, 40));
    const f = figuresOf(w.db, DECEMBER);
    const complaints = listComplaints(w.db, w.approver, { view: "late" });
    expect(complaints.map((r) => r.id)).toEqual([id]);
    const mine = f.late.find((l) => l.what.startsWith("CMP-"))!;
    expect(mine.about).toMatch(/^Classify it by its risk, and \d+ more steps?$/);
    expect(mine.who).toContain("Youssef Kamal, Quality Approver");
    expect(mine.days).toBeGreaterThan(30);
    expect(f.late.find((l) => l.what.startsWith("CAPA-"))).toMatchObject({ who: "Laila Mansour" });
    expect(f.late.map((l) => l.days)).toEqual([...f.late.map((l) => l.days)].sort((a, b) => b! - a!));
    expect(f.late.some((l) => l.what.startsWith(document.code))).toBe(false);
    // Another one, whose reviewer does not answer in time.
    const slow = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Cleaning of the vans", processOwner: "Quality Assurance", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01 request 2026-002" });
    attachDraftFile(w.db, w.controller, slow.issue.id, storePdf(w, "vans"));
    sendForReview(w.db, w.controller, slow.issue.id, [w.reviewer.id], cairoDay());
    clock(addDays(cairoDay(), 30));
    expect(figuresOf(w.db, DECEMBER).late.find((l) => l.what.startsWith(slow.document.code))).toMatchObject({ about: "Its review", who: "Salma Hegazy", href: `/documents/${slow.document.code}` });
  });

  it("MN-02 the training of a month is counted by the same rule as the compliance of its year", async () => {
    const w = await makeWorld();
    const add = (u: User, due: string, done: string | null) => w.db.prepare(
      "INSERT INTO training (user_id, kind, title, assigned_at, due_on, status, done_at, statement) VALUES (?, 'refresher', 'Yearly refresher', '2026-11-20T08:00:00.000Z', ?, ?, ?, ?)",
    ).run(u.id, due, done ? "done" : "open", done, done ? "Read." : null);
    add(w.rep, "2026-12-10", "2026-12-09T08:00:00.000Z");
    add(w.rep2, "2026-12-10", "2026-12-12T08:00:00.000Z");
    add(w.dm, "2026-12-11", null);
    add(w.author, "2026-12-30", null);
    add(w.author, "2026-11-30", "2026-11-29T08:00:00.000Z");
    const t = trainingOfMonth(w.db, DECEMBER);
    expect(t).toMatchObject({ due: 3, done: 2, onTime: 1, onTimePct: 33.3 });
    expect(t.rows.map((r) => [r.who, r.done])).toEqual([["Ahmed Samir", "2026-12-09"], ["Rania Fathy", "2026-12-12"], ["Laila Mansour", null]]);
    expect(trainingCompliance(w.db, { year: 2026 }).overall).toMatchObject({ due: 4, onTime: 2 });
    expect(figuresOf(w.db, "2027-02").training.onTimePct).toBeNull();
  });
});

describe("MN-03 the signature", () => {
  it("MN-03 a Quality Approver signs with their password, the figures are kept, and nothing of it changes after", async () => {
    const w = await made((x) => void capa(x));
    expect(line(w, w.approver, "month-sign")).toMatchObject({ group: "incoming", due: LAST, title: "The month: December 2026", href: "/month/2026-12" });
    expect(homeFor(w.db, w.fresh(w.approver)).now.find((t) => t.key.startsWith("month-sign"))?.verb).toBe("Read and sign");
    expect(() => signs(w, "", w.controller)).toThrow(/role does not allow/);
    signs(w);
    const p = pageOf(w.db, DECEMBER)!;
    expect(p).toMatchObject({ signer: "Youssef Kamal", note: "", passed_at: null });
    expect(p.figures!.open).toHaveLength(1);
    expect(line(w, w.approver, "month-sign")).toBeUndefined();
    // What happens later does not reach a signed page.
    capa(w, "Another one");
    expect(pageOf(w.db, DECEMBER)!.figures!.open).toHaveLength(1);
    expect(() => signs(w)).toThrow("Youssef Kamal signed this page already.");
    for (const sql of ["UPDATE month_pages SET figures = '{}'", "UPDATE month_pages SET note = 'x'", "UPDATE month_pages SET signed_at = NULL, signed_by = NULL", "DELETE FROM month_pages"]) expect(() => w.db.exec(sql)).toThrow(/never/);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("MN-03 a page that moved since it was opened is read again before it is signed", async () => {
    const w = await made();
    const shown = printOf(figuresOf(w.db, DECEMBER));
    capa(w);
    expect(() => signs(w, "", w.approver, shown)).toThrow(/changed since you opened/);
    expect(pageOf(w.db, DECEMBER)!.signed_at).toBeNull();
    signs(w);
    expect(pageOf(w.db, DECEMBER)!.signed_at).not.toBeNull();
  });

  it("MN-03 when something is late, came back or may hurt a patient, the signer writes what is done about it", async () => {
    const w = await made((x) => void complaint(x));
    const f = figuresOf(w.db, DECEMBER);
    expect(f.late.length).toBeGreaterThan(0);
    expect(asksForWord(f)).toBe(true);
    expect(() => signs(w)).toThrow(/what is done about what the page shows/);
    signs(w, "The complaint is classified today.");
    expect(pageOf(w.db, DECEMBER)!.note).toBe("The complaint is classified today.");
    expect(asksForWord({ danger: [], late: [], cameBack: [] })).toBe(false);
    expect(asksForWord({ danger: [], late: [], cameBack: [{}] } as unknown as MonthFigures)).toBe(true);
    expect(asksForWord({ danger: [{}], late: [], cameBack: [] } as unknown as MonthFigures)).toBe(true);
  });

  it("MN-03 the signature is the review of the four logs too, each with its own figures, and none has a line of its own", async () => {
    const w = await made((x) => void classed(x, complaint(x)));
    expect([complaintsRead(w.db), deviationsRead(w.db), auditsRead(w.db), releasesRead(w.db)]).toEqual([null, null, null, null]);
    signs(w, "The complaint goes on with its investigation.");
    const read = { on: MADE, by: "Youssef Kamal", due: signBy("2027-01") };
    expect([complaintsRead(w.db), deviationsRead(w.db), auditsRead(w.db), releasesRead(w.db)]).toEqual([read, read, read, read]);
    const [log] = searchAudit(w.db, { action: "Complaint Log reviewed" });
    expect(JSON.parse(log.after_json!)).toMatchObject({ open: 1, page: DECEMBER, note: "The complaint goes on with its investigation." });
    expect(JSON.parse(searchAudit(w.db, { action: "Release report reviewed" })[0].after_json!)).toMatchObject({ month: DECEMBER, open: 0, nonconformance: { opened: 0 } });
    expect(todoFor(w.db, w.fresh(w.controller), "2027-03-30").some((i) => /^(cp|dv|br|au)-review/.test(i.key))).toBe(false);
  });

  it("MN-03 the store itself refuses the signature of anybody else, and a page that begins signed", async () => {
    const w = await made();
    const f = JSON.stringify(figuresOf(w.db, DECEMBER));
    expect(() => w.db.prepare("UPDATE month_pages SET signed_by = ?, signed_at = ?, figures = ?, frozen_at = ?").run(w.controller.id, nowIso(), f, nowIso())).toThrow(/Only a Quality Approver/);
    expect(() => w.db.prepare("INSERT INTO month_pages (month, made_on, made_at, due_on, signed_by, signed_at, figures, frozen_at) VALUES ('2026-11', '2026-12-01', ?, '2026-12-08', ?, ?, ?, ?)").run(nowIso(), w.approver.id, nowIso(), f, nowIso())).toThrow(/made first/);
    expect(() => w.db.prepare("UPDATE month_pages SET passed_at = ?, figures = ?, frozen_at = ?").run(nowIso(), f, nowIso())).toThrow(/after its last day/);
    expect(() => w.db.prepare("UPDATE month_pages SET due_on = '2027-06-01'").run()).toThrow(/never changed/);
  });

  it("MN-03 a signed page is sealed, and a change behind AEGIS is seen the next night", async () => {
    const w = await made();
    signs(w);
    runSealCheck(w.db);
    expect(checkSeals(w.db).changed).toEqual([]);
    stripProtection(w.db, "month_pages");
    w.db.exec("UPDATE month_pages SET note = 'Something else.'");
    expect(checkSeals(w.db).changed.map((s) => s.tbl)).toContain("month_pages");
  });

  it("MN-04 the figures of a page that went on unsigned are sealed as well, and signing it later breaks no seal", async () => {
    const w = await made();
    clock(addDays(LAST, 1));
    settleMonths(w.db);
    runSealCheck(w.db);
    signs(w);
    expect(checkSeals(w.db).changed).toEqual([]);
    stripProtection(w.db, "month_pages");
    w.db.exec("UPDATE month_pages SET figures = '{}', signed_at = NULL, signed_by = NULL");
    expect(checkSeals(w.db).changed.map((s) => s.tbl)).toContain("month_pages");
  });
});

describe("MN-04 the Chief Executive Officer", () => {
  it("MN-04 a page nobody signs in five working days goes on as it stands, says so, and is signed as it was kept", async () => {
    const w = await made((x) => void capa(x));
    const ceo = ceoOf(w, true);
    expect(isCeo(ceo)).toBe(true);
    clock(LAST);
    expect(settleMonths(w.db).passed).toEqual([]);
    expect(pagesForCeo(w.db)).toEqual([]);
    clock(addDays(LAST, 1), "00:40");
    expect(settleMonths(w.db).passed).toEqual([DECEMBER]);
    expect(settleMonths(w.db).passed).toEqual([]);
    const p = pageOf(w.db, DECEMBER)!;
    expect(p.signed_at).toBeNull();
    expect(p.figures!.open).toHaveLength(1);
    for (const sql of ["UPDATE month_pages SET figures = '{}'", "UPDATE month_pages SET passed_at = NULL, figures = NULL, frozen_at = NULL"]) expect(() => w.db.exec(sql)).toThrow(/never changed/);
    // While they can sign in it is on their Home, and nobody carries it.
    expect(toGiveByHand(w.db)).toEqual([]);
    w.db.prepare("UPDATE users SET password_hash = NULL WHERE id = ?").run(ceo.id);
    expect(toGiveByHand(w.db).map((p) => p.month)).toEqual([DECEMBER]);
    expect(line(w, w.approver, "month-sign")).toMatchObject({ urgent: true, detail: expect.stringContaining("It went on to the Chief Executive Officer unsigned") });
    expect(line(w, w.controller, "month-wait")).toMatchObject({ group: "outgoing", detail: "With Youssef Kamal, to read and sign it" });
    // Signed later, it is the page they already have, not another one.
    capa(w, "Another one");
    signs(w, "Read late. The CAPA is on time.");
    const after = pageOf(w.db, DECEMBER)!;
    expect(after.figures).toEqual(p.figures);
    expect(after.frozen_at).toBe(p.frozen_at);
    expect(after.passed_at).toBe(p.passed_at);
    expect(after.signer).toBe("Youssef Kamal");
  });

  it("MN-04 when they open it is kept once, for the page as it went to them and for the signed one", async () => {
    const w = await made();
    const ceo = ceoOf(w, true);
    expect(openMonth(w.db, ceo, DECEMBER)).toBe(false);
    const straight = (signed: number) => w.db.prepare("INSERT INTO month_ceo (month, way, signed, by_id, at) VALUES (?, 'opened', ?, ?, 'x')").run(DECEMBER, signed, ceo.id);
    expect(() => straight(0)).toThrow(/reaches the Chief Executive Officer only once/);
    clock(addDays(LAST, 1));
    settleMonths(w.db);
    expect([openMonth(w.db, ceo, DECEMBER), openMonth(w.db, ceo, DECEMBER), openMonth(w.db, w.approver, DECEMBER)]).toEqual([true, false, false]);
    signs(w);
    // They sign in, so nobody gives it to them by hand.
    expect(toGiveByHand(w.db)).toEqual([]);
    expect(() => straight(0)).toThrow(/reaches the Chief Executive Officer only once|never written over/);
    expect([openMonth(w.db, ceo, DECEMBER), openMonth(w.db, ceo, DECEMBER)]).toEqual([true, false]);
    expect(reachedCeo(w.db, DECEMBER).map((c) => [c.way, c.signed, c.by])).toEqual([["opened", 0, "Farida Mansy"], ["opened", 1, "Farida Mansy"]]);
    expect(toGiveByHand(w.db)).toEqual([]);
    expect(() => w.db.exec("UPDATE month_ceo SET at = 'x'")).toThrow(/never changed/);
  });

  it("MN-04 while they cannot sign in, Quality gives the signed page by hand and writes how, once", async () => {
    const w = await made();
    ceoOf(w);
    expect(toGiveByHand(w.db)).toEqual([]);
    expect(() => giveMonthByHand(w.db, w.controller, DECEMBER, "On paper, in the meeting")).toThrow(/has not gone to the Chief Executive Officer yet/);
    signs(w);
    expect(line(w, w.approver, "month-give")).toMatchObject({ group: "incoming", href: "/month/2026-12#ceo" });
    expect(line(w, w.controller, "month-give")).toMatchObject({ group: "outgoing", with: { name: "Youssef Kamal" } });
    expect(() => giveMonthByHand(w.db, w.rep, DECEMBER, "On paper, in the meeting")).toThrow(/role does not allow/);
    expect(() => giveMonthByHand(w.db, w.controller, DECEMBER, "Yes")).toThrow(/how it was given/);
    giveMonthByHand(w.db, w.controller, DECEMBER, "On paper, in the meeting of 5 January");
    expect(line(w, w.approver, "month-give")).toBeUndefined();
    expect(() => giveMonthByHand(w.db, w.controller, DECEMBER, "On paper, once more")).toThrow(/they have it already/);
    expect(searchAudit(w.db, { action: "Page of the month given by hand" })[0].summary).toContain("On paper, in the meeting of 5 January");
  });

  it("MN-05 Quality reads the month; the Chief Executive Officer what reached them; nobody else, the Inspector too", async () => {
    const w = await makeWorld();
    const ceo = ceoOf(w, true);
    expect([w.approver, w.controller, w.admin].map((u) => readsMonth(w.fresh(u)))).toEqual([true, true, true]);
    expect([ceo, w.inspector, w.rep, w.dm, w.reviewer].map((u) => readsMonth(w.fresh(u)))).toEqual([false, false, false, false, false]);
    expect(["CEO", "chief executive officer ", "Assistant to the CEO", "Office of the Chief Executive Officer"].map((job_title) => isCeo({ job_title, status: "active" }))).toEqual([true, true, false, false]);
    expect(isCeo({ job_title: "CEO", status: "disabled" })).toBe(false);
  });
});

describe("the store of the month", () => {
  it("MN-01 a store of schema 32 gains the six tables, keeps every row, and ends as a new one begins", async () => {
    const old = openDb(":memory:");
    const w = await makeWorld();
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const before = new DatabaseSync(":memory:");
    before.exec(beforeSchema33(SCHEMA));
    before.exec(MIGRATIONS[33]);
    expect(shapeOf(before)).toEqual(shapeOf(old));
    expect(shapeOf(w.db)).toEqual(shapeOf(old));
  });

  it("MN-01 no message in Phoenix names the month, and the page to sign is one more thing to do in it", async () => {
    const w = await made();
    chooseWho(w.db, w.fresh(w.admin), [EVERYONE]);
    clock(MADE, "09:30");
    await prepareMorning(w.db);
    const rows = w.db.prepare("SELECT body FROM messages WHERE user_id = ?").all(w.approver.id) as { body: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].body).not.toMatch(/December|month/i);
  });
});
