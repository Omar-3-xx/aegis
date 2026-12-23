import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { editComplaint, logComplaint, openComplaint, recordStep, strikeStep, withdrawComplaint, type ComplaintInput } from "../src/lib/complaint-work.ts";
import { closeMissing, complaintLine, isMine } from "../src/lib/complaint.ts";
import { chooseWho, lookOnce, teamOf, whyNotFromPhoenix, type Message } from "../src/lib/messages.ts";
import { getRecord, journalOfRecord, seenRecord } from "../src/lib/quality-record.ts";
import { addToReport, notesOf, reportByNumber, sendReport, waitingReports, type Report, type SendInput } from "../src/lib/report.ts";
import { sortReport, type SortInput } from "../src/lib/report-sort.ts";
import { answersOf, deputyFrom, pvPeople, questionById, questionOnComplaint, questionOnReport, readsSafety, stepsOf, toCall, waitingQuestions, waits, whoHasIt, type Question } from "../src/lib/safety.ts";
import { answerSafety, callPv, openSafety, saveCaseNumber, tellCeo, type AnswerInput } from "../src/lib/safety-work.ts";
import { signed } from "../src/lib/signature.ts";
import { addHours, cairoMinute, useHolidays } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { actorOf, CAN, createUser, getUser, grantRole, hasArabic, isPv, revokeRole, type Role, type User } from "../src/lib/users.ts";
import { auditActions, givePassword, lastAuditOf, makeWorld, PASSWORD, TODAY, wrongHands, type World } from "./helpers.ts";

// Its signature is half of the rule, so the stand-in of tests/setup.ts is taken away here.
vi.unmock("../src/lib/signature.ts");

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = `${TODAY}T08:00:00.000Z`;
const h = (hours: number) => addHours(T0, hours);
afterEach(() => useHolidays([]));

/** The world with its two people of Pharmacovigilance, who can sign in unless a test says otherwise. */
async function withPv(signs: { qppv?: boolean; deputy?: boolean } = {}) {
  const w = await makeWorld();
  const person = (hrId: string, name: string, role: Role, can: boolean) => {
    const u = createUser(w.db, actorOf(w.admin), { hrId, name, jobTitle: "Pharmacovigilance", joinedOn: "2025-01-05" }, "Account for the test suite.");
    grantRole(w.db, w.admin, u.id, role, "Pharmacovigilance of the test suite.");
    if (can) w.db.prepare("UPDATE users SET password_hash = 'set before the test' WHERE id = ?").run(u.id);
    return getUser(w.db, u.id)!;
  };
  const qppv = person("T-11", "Nadine Wahba", "qppv", signs.qppv ?? true);
  const deputy = person("T-12", "Karim Farid", "qppv_deputy", signs.deputy ?? true);
  return { ...w, qppv, deputy };
}
type PvWorld = Awaited<ReturnType<typeof withPv>>;

let drafts = 0;
function send(w: World, over: Partial<SendInput> = {}, at = h(0), user = w.rep): Report {
  const sent = sendReport(w.db, user, {
    draft: `draft-of-safety-${++drafts}`, words: "A patient was dizzy an hour after the tablet.", harm: "yes", sure: false, again: true, who: "A woman of forty", phone: "0100 555 0199", product: "Satocal", batch: "2611A", noProduct: false, happenedOn: "", place: "Giza", photo: null, ...over,
  }, at);
  if (sent.kind !== "sent") throw new Error(`Not sent: ${sent.kind}`);
  return reportByNumber(w.db, sent.number)!;
}
const sort = (w: World, p: Report, over: Partial<SortInput> = {}, at = h(1)) => sortReport(w.db, w.controller, p.number, {
  way: "complaint", level: "major", words: "A patient was unwell after it.", joined: "", seen: notesOf(w.db, p.id).length, title: "Dizzy after a tablet", ownerId: w.controller.id, product: "Satocal", batch: "2611A", fromKind: "patient", sample: "none", safety: "harm",
  against: "QAS015, step 4", department: "SA", registered: "no", type: "procedure", hold: "", holdNote: "", lasted: "", highest: "", lowest: "", condition: "", stage: "storage", placed: "quarantine", quantity: "3", unit: "packs", ...over,
}, at).record!;
const COMPLAINT = (w: World, over: Partial<ComplaintInput> = {}): ComplaintInput => ({
  title: "Dizzy after a tablet", details: "The patient called us.", ownRef: "", ownerId: w.controller.id, issueId: null, channel: "phone", fromKind: "patient", fromName: "", fromContact: "0100 555 0199", product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "",
  found: "", safety: "harm", safetyDetail: "Dizzy for a day.", sample: "none", urgent: false, receivedAt: cairoMinute(h(0)), receiverId: 0, passedAt: "", number: "", ...over,
});
const on = (w: World, p: Report) => questionOnReport(w.db, p.id)!;
const ANSWER: AnswerInput = { answer: "yes", serious: "no", reason: "", caseNo: "", seen: 0 };
/** Signed, as the screen signs it. */
const answer = (w: World, u: User, q: Question, over: Partial<AnswerInput> = {}, at = h(3), password = PASSWORD) => signed(w.db, u, password, () => answerSafety(w.db, u, q.id, { ...ANSWER, seen: q.report_id ? notesOf(w.db, q.report_id).length : 0, ...over }, at), Date.parse(at));
const lines = (w: World, u: User, at = h(1)) => todoFor(w.db, w.fresh(u), TODAY, at).filter((i) => i.module === "Safety").map((i) => [i.group, i.key, i.detail] as const);
const incoming = (w: World, u: User, at = h(1)) => lines(w, u, at).filter(([group]) => group === "incoming").map(([, key]) => key);

describe("Pharmacovigilance is asked in the moment somebody may have been hurt (RP-05)", () => {
  it("RP-05 a yes and a not sure ask in the same moment, before Quality has read it, and its clock starts when it was sent", async () => {
    const w = await withPv();
    const [yes, unsure, no] = [send(w), send(w, { harm: "unsure" }, h(0.5)), send(w, { harm: "no", words: "The foil was open." })];
    expect(on(w, yes)).toMatchObject({ because: "report", asked_at: h(0), opened_at: null, answered_at: null, ref: yes.number, complaint: null });
    expect(on(w, unsure)).toMatchObject({ because: "report", asked_at: h(0.5) });
    expect(questionOnReport(w.db, no.id)).toBeNull();
    expect(lastAuditOf(w.db, "Pharmacovigilance asked")).toMatchObject({ actor_name: "AEGIS (automatic)", entity: "safety", entity_ref: unsure.number, summary: `AEGIS asked Pharmacovigilance whether ${unsure.number} is a safety case.` });
    expect(incoming(w, w.qppv, h(0.6))).toEqual([`safety:${on(w, yes).id}`, `safety:${on(w, unsure).id}`]);
    const [line] = todoFor(w.db, w.fresh(w.qppv), TODAY, h(1));
    expect(line).toMatchObject({ title: `${yes.number} Is this a safety case?`, href: `/safety/${on(w, yes).id}`, first: 0, urgent: true, due: TODAY, since: h(0), detail: "Somebody may have been hurt. Open it, and answer" });
    // Quality does not wait for it: the report is sorted meanwhile, and its complaint carries the same question, never a second.
    const r = sort(w, yes);
    expect(questionOnComplaint(w.db, r.id)!.id).toBe(on(w, yes).id);
    expect(waitingQuestions(w.db)).toHaveLength(2);
    expect(auditActions(w.db).filter((a) => a === "Pharmacovigilance asked")).toHaveLength(2);
  });

  it("RP-05 CP-03 a complaint that nobody reported here asks them too: when it is passed on, when it is logged, and when harm is found in it later", async () => {
    const w = await withPv();
    const passed = openComplaint(w.db, w.rep, COMPLAINT(w), h(0));
    expect(questionOnComplaint(w.db, passed)).toMatchObject({ because: "complaint", asked_at: h(0), report_id: null });
    const plain = openComplaint(w.db, w.rep, COMPLAINT(w, { safety: "none", safetyDetail: "" }), h(0));
    expect(questionOnComplaint(w.db, plain)).toBeNull();
    logComplaint(w.db, w.controller, plain, COMPLAINT(w, { safety: "none", safetyDetail: "" }), h(1));
    editComplaint(w.db, w.controller, plain, COMPLAINT(w, { safety: "no_effect", safetyDetail: "It did nothing for her." }), "She called again.", h(2));
    expect(questionOnComplaint(w.db, plain)).toMatchObject({ asked_at: h(2) });
    // Asked once: correcting it again, or logging the first, asks nothing new.
    editComplaint(w.db, w.controller, plain, COMPLAINT(w, { safety: "harm", safetyDetail: "She was dizzy as well." }), "She called a third time.", h(3));
    logComplaint(w.db, w.controller, passed, COMPLAINT(w), h(3));
    expect(waitingQuestions(w.db)).toHaveLength(2);
    // The complaint itself says that it was asked: nobody of Quality has to tell them, and nobody of Quality answers.
    const line = complaintLine(w.db, getRecord(w.db, passed)!, h(3));
    expect(line).toMatchObject({ pvAnswers: true });
    const told = line.duties.find((d) => d.key === "pv_told")!;
    expect(told.what).toBe("Pharmacovigilance opens it: AEGIS asked them");
    for (const u of [w.controller, w.approver, w.qppv]) expect(isMine(u, line, told), u.name).toBe(false);
    // It is not withdrawn before Pharmacovigilance has it, and they still answer it after that.
    const withdraw = () => withdrawComplaint(w.db, w.approver, passed, "It was sent to us by mistake.", h(4));
    expect(withdraw).toThrow("First tell Pharmacovigilance.");
    openSafety(w.db, w.qppv, questionOnComplaint(w.db, passed)!.id, h(4));
    withdraw();
    expect(waits(questionOnComplaint(w.db, passed)!)).toBe(true);
  });

  it("RP-05 the QPPV has it from the first minute; the deputy as well from the end of the day or four hours, whichever is later; and at once when the QPPV cannot sign in", async () => {
    const w = await withPv();
    // Sent at 10:00, at 15:00, at 23:30 and just after midnight: five in the afternoon, or four hours, whichever comes later.
    for (const [at, from] of [["10:00", `${TODAY}T15:00:00.000Z`], ["15:00", `${TODAY}T17:00:00.000Z`], ["23:30", "2026-12-15T01:30:00.000Z"], ["00:10", `${TODAY}T15:00:00.000Z`]]) expect(deputyFrom(new Date(`${TODAY}T${at}:00.000+02:00`).toISOString()), at).toBe(from);
    const q = on(w, send(w));
    const has = (at: string) => whoHasIt(questionById(w.db, q.id)!, pvPeople(w.db), at).map((u) => u.name);
    expect([has(h(0)), has(h(6.99)), has(h(7))]).toEqual([["Nadine Wahba"], ["Nadine Wahba"], ["Nadine Wahba", "Karim Farid"]]);
    expect(incoming(w, w.deputy, h(6))).toEqual([]);
    expect(lines(w, w.deputy, h(6))[0]).toEqual(["outgoing", `safety-with:${q.id}`, "With Nadine Wahba, to say whether it is a safety case"]);
    // It never leaves the QPPV: both have it until one of them answers.
    expect([incoming(w, w.qppv, h(8)), incoming(w, w.deputy, h(8))]).toEqual([[`safety:${q.id}`], [`safety:${q.id}`]]);
    // Whoever cannot sign in is not waited for.
    w.db.prepare("UPDATE users SET locked = 1 WHERE id = ?").run(w.qppv.id);
    expect(has(h(0))).toEqual(["Nadine Wahba", "Karim Farid"]);
    // A person who left has it no more, and neither has one whose role was taken back.
    w.db.prepare("UPDATE users SET locked = 0 WHERE id = ?").run(w.qppv.id);
    revokeRole(w.db, w.admin, w.deputy.id, "qppv_deputy", "Another person is named.");
    expect(has(h(8))).toEqual(["Nadine Wahba"]);
  });

  it("RP-05 nobody opened it for two hours: Quality calls them, one of them has that call, and it is written once", async () => {
    const w = await withPv();
    const p = send(w);
    const q = on(w, p);
    const now = (at: string) => toCall(questionById(w.db, q.id)!, pvPeople(w.db), at);
    expect([now(h(1.99)), now(h(2))]).toEqual([false, true]);
    expect(() => callPv(w.db, w.controller, q.id, "Nadine Wahba", h(1))).toThrow("Pharmacovigilance still has time to open it.");
    expect(incoming(w, w.approver, h(1))).toEqual([]);
    // It is on the list of the Quality Approver, and the controller reads who has it.
    expect(incoming(w, w.approver, h(2))).toEqual([`safety-call:${q.id}`]);
    expect(lines(w, w.approver, h(2))[0][2]).toBe("Nadine Wahba and Karim Farid have not opened it. Call them, and write whom you spoke to");
    expect(todoFor(w.db, w.controller, TODAY, h(2)).find((i) => i.key === `safety-call:${q.id}`)).toMatchObject({ group: "outgoing", with: { name: "Youssef Kamal" } });
    for (const u of [w.rep, w.reviewer, w.qppv]) expect(() => callPv(w.db, u, q.id, "Nadine Wahba", h(2)), u.name).toThrow("Your role does not allow this.");
    expect(() => callPv(w.db, w.approver, q.id, "", h(2))).toThrow("Please give whom you spoke to.");
    callPv(w.db, w.approver, q.id, "Nadine Wahba", h(2.1));
    expect(questionById(w.db, q.id)).toMatchObject({ called: "Nadine Wahba", called_at: h(2.1), opened_at: null });
    expect(stepsOf(w.db, q.id)).toMatchObject([{ kind: "called", who: "Nadine Wahba", by: "Youssef Kamal", at: h(2.1) }]);
    expect(() => callPv(w.db, w.controller, q.id, "Karim Farid", h(2.2))).toThrow(/^Nadine Wahba was already called/);
    expect(incoming(w, w.approver, h(3))).toEqual([]);
    // The question itself stays with Pharmacovigilance.
    expect(incoming(w, w.qppv, h(3))).toEqual([`safety:${q.id}`]);
    // One that was opened is not called about, however long its answer takes.
    const second = on(w, send(w));
    openSafety(w.db, w.qppv, second.id, h(0.5));
    expect(toCall(questionById(w.db, second.id)!, pvPeople(w.db), h(30))).toBe(false);
    expect(() => callPv(w.db, w.approver, second.id, "Nadine Wahba", h(30))).toThrow(/^Nadine Wahba opened it, .+, so nobody has to be called\.$/);
  });

  it("RP-05 while nobody of Pharmacovigilance can sign in, Quality calls at once and the System Administrators read that a role is missing", async () => {
    const w = await makeWorld();
    const p = send(w);
    const q = on(w, p);
    expect(lines(w, w.approver, h(0))).toEqual([["incoming", `safety-call:${q.id}`, "Nobody has the role of QPPV, so nobody was asked. Call Pharmacovigilance, and write whom you spoke to"]]);
    const missing = () => [w.admin, w.admin2].flatMap((u) => todoFor(w.db, w.fresh(u), TODAY, h(0))).filter((i) => i.key.startsWith("safety-nobody"));
    expect(missing()[0]).toMatchObject({ title: "Nobody of Pharmacovigilance can sign in", href: "/people", urgent: true });
    expect(missing().filter((i) => i.group === "incoming")).toHaveLength(1);
    // The role alone is not enough: they must be able to sign in.
    grantRole(w.db, w.admin, w.dm.id, "qppv", "The Qualified Person for Pharmacovigilance.");
    expect(toCall(q, pvPeople(w.db), h(0))).toBe(true);
    w.db.prepare("UPDATE users SET password_hash = 'set before the test' WHERE id = ?").run(w.dm.id);
    expect(toCall(q, pvPeople(w.db), h(0))).toBe(false);
    expect(missing()).toEqual([]);
    expect(wrongHands(w.db, TODAY)).toEqual([]);
  });

  it("RP-05 MS-03 inside Phoenix the QPPV is told within the minute at any hour, the deputy when it comes to them, and Quality when it has to call", async () => {
    const w = await withPv();
    chooseWho(w.db, w.admin, [teamOf(w.dm.hr_id)]);
    const at = (time: string, day = "2026-12-18") => Date.parse(`${day}T${time}:00.000+02:00`); // a Friday
    const all = () => w.db.prepare("SELECT * FROM messages ORDER BY id").all() as Message[];
    const told = () => all().filter((m) => m.kind === "harm").map((m) => getUser(w.db, m.user_id)!.name);
    await lookOnce(w.db, at("23:00"));
    send(w, {}, new Date(at("23:10")).toISOString());
    await lookOnce(w.db, at("23:11"));
    // The report itself is Quality's to sort, and harm does not wait for the morning there either.
    expect(told().sort()).toEqual(["Nadine Wahba", "Youssef Kamal"]);
    for (const m of all()) for (const secret of ["Satocal", "dizzy", "2611A", "RPT-", "Ahmed", "forty"]) expect(`${m.title} ${m.body}`).not.toContain(secret);
    // Nothing is written after two hours, or after four: the hour alone brings it before somebody else.
    await lookOnce(w.db, at("01:09", "2026-12-19"));
    expect(told()).toHaveLength(2);
    await lookOnce(w.db, at("01:11", "2026-12-19"));
    expect(told()).toEqual(expect.arrayContaining(["Nadine Wahba", "Youssef Kamal"]));
    expect(told().filter((n) => n === "Youssef Kamal")).toHaveLength(2);
    await lookOnce(w.db, at("03:09", "2026-12-19"));
    expect(told()).not.toContain("Karim Farid");
    await lookOnce(w.db, at("03:11", "2026-12-19"));
    expect(told().filter((n) => n === "Karim Farid")).toHaveLength(1);
    // Each is told once.
    const before = told().length;
    for (const time of ["03:12", "05:00", "08:00"]) await lookOnce(w.db, at(time, "2026-12-19"));
    expect(told()).toHaveLength(before);
  });

  it("RP-05 more harm after the answer asks again, under a new line, and the first answer stays", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const p = send(w);
    const q = on(w, p);
    await answer(w, w.fresh(w.qppv), q, { answer: "no", serious: "", reason: "She had not eaten all day." });
    expect(waits(on(w, p))).toBe(false);
    expect(incoming(w, w.qppv, h(4))).toEqual([]);
    // Something that tells nothing of harm asks nothing again.
    addToReport(w.db, w.rep, p.number, { words: "She lives in Giza.", harm: false, sure: false, photo: null }, h(4));
    expect(waits(on(w, p))).toBe(false);
    addToReport(w.db, w.rep, p.number, { words: "She fell again today.", harm: true, sure: false, photo: null }, h(5));
    const again = on(w, p);
    expect(waits(again)).toBe(true);
    expect(incoming(w, w.qppv, h(5))).toEqual([`safety:${q.id}:${again.again_id}`]);
    expect(lines(w, w.qppv, h(5))[0][2]).toBe("It tells more of harm since your answer. Read it, and answer again");
    await expect(answer(w, w.fresh(w.qppv), again, {}, h(6))).rejects.toThrow("Please write why it is answered again.");
    await answer(w, w.fresh(w.qppv), again, { serious: "yes", reason: "She fell twice after two doses." }, h(6));
    expect(answersOf(w.db, q.id).map((a) => [a.no, a.safety_case, a.serious, a.reason])).toEqual([[1, 0, 0, "She had not eaten all day."], [2, 1, 1, "She fell twice after two doses."]]);
    expect(waits(on(w, p))).toBe(false);
  });

  it("RP-05 more harm that nobody opened for two hours is called about as well, though they had opened the first of it", async () => {
    const w = await withPv();
    const p = send(w);
    const id = on(w, p).id;
    expect(openSafety(w.db, w.qppv, id, h(0.5))).toBe(true);
    const call = (at: string) => toCall(questionById(w.db, id)!, pvPeople(w.db), at);
    expect(call(h(9))).toBe(false);
    addToReport(w.db, w.rep, p.number, { words: "She is in hospital now.", harm: true, sure: false, photo: null }, h(10));
    const first = questionById(w.db, id)!;
    expect(first).toMatchObject({ opened_at: null, unheard_at: h(10), harm_at: h(10), asked_at: h(0) });
    expect([call(h(11.9)), call(h(12))]).toEqual([false, true]);
    // A new line for it, in the list and in Phoenix: the old one may have been cleared.
    expect([incoming(w, w.approver, h(12)), incoming(w, w.qppv, h(12))]).toEqual([[`safety-call:${id}:${first.harm_id}`], [`safety:${id}:${first.harm_id}`]]);
    callPv(w.db, w.approver, id, "Nadine Wahba", h(12));
    expect(call(h(13))).toBe(false);
    // Harm that comes after the call is called about again, until one of them opens it.
    addToReport(w.db, w.rep, p.number, { words: "She cannot breathe well.", harm: true, sure: false, photo: null }, h(14));
    expect([call(h(15.9)), call(h(16))]).toEqual([false, true]);
    expect(openSafety(w.db, w.deputy, id, h(16))).toBe(true);
    expect(openSafety(w.db, w.qppv, id, h(16.1))).toBe(false);
    expect(call(h(30))).toBe(false);
    expect(stepsOf(w.db, id).map((s) => [s.kind, s.who || s.by, s.at])).toEqual([["opened", "Nadine Wahba", h(0.5)], ["called", "Nadine Wahba", h(12)], ["opened", "Karim Farid", h(16)]]);
    // Harm nobody opened before more of it was told keeps its own clock: two hours from the first.
    const q = on(w, send(w, {}, h(20)));
    addToReport(w.db, w.rep, q.ref, { words: "She fell again.", harm: true, sure: false, photo: null }, h(21.5));
    expect([21.9, 22].map((at) => toCall(questionById(w.db, q.id)!, pvPeople(w.db), h(at)))).toEqual([false, true]);
  });

  it("RP-05 CP-07 harm told after the complaint was opened needs their answer before it ends, and harm told after an answer needs another", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const p = send(w, { words: "The strip was crushed.", harm: "no", who: "", phone: "" });
    const r = sort(w, p, { safety: "none", title: "A crushed strip" });
    const line = (at: string) => complaintLine(w.db, getRecord(w.db, r.id)!, at);
    const pv = (at: string) => line(at).duties.filter((d) => d.key.startsWith("pv_")).map((d) => [d.key, d.done, d.due, d.late]);
    const more = (words: string, at: string) => addToReport(w.db, w.rep, p.number, { words, harm: true, sure: false, photo: null }, at);
    expect(pv(h(2))).toEqual([]);
    // Two days later: its clock is the one of that hour, not of the day the complaint came.
    more("One who took it has a rash.", h(49));
    expect(pv(h(50))).toEqual([["pv_told", null, "2026-12-16T21:59:00.000Z", false]]);
    expect(() => withdrawComplaint(w.db, w.approver, r.id, "It was passed on twice.", h(50))).toThrow("First tell Pharmacovigilance.");
    expect(openSafety(w.db, w.qppv, on(w, p).id, h(50))).toBe(true);
    const ANSWERED = "Have the answer of Pharmacovigilance: a safety case or not";
    expect(closeMissing(line(h(50)))).toContain(ANSWERED);
    await answer(w, w.fresh(w.qppv), on(w, p), { answer: "no", serious: "", reason: "The rash was there before." }, h(51));
    expect(on(w, p).by_hand).toBeNull();
    expect(closeMissing(line(h(51)))).not.toContain(ANSWERED);
    more("She is in hospital now.", h(52));
    expect(closeMissing(line(h(52)))).toContain(ANSWERED);

    // The same while nobody of theirs can sign in: Quality writes both answers, and the second strikes out the first.
    w.db.prepare("UPDATE users SET password_hash = NULL WHERE id IN (?, ?)").run(w.qppv.id, w.deputy.id);
    const byHand = (detail: string, at: string) => recordStep(w.db, w.controller, r.id, { kind: "pv_answer", at: cairoMinute(at), ref: "", detail, untilOn: "", document: null, answer: "case" }, at);
    byHand("They called: it is a case.", h(53));
    const answers = () => (w.db.prepare("SELECT detail, struck_reason FROM cp_events WHERE record_id = ? AND kind = 'pv_answer' ORDER BY id").all(r.id) as { detail: string; struck_reason: string | null }[]).map((e) => [e.detail, e.struck_reason]);
    expect(answers()).toEqual([["Not a safety case. The rash was there before.", "Pharmacovigilance answered again."], ["They called: it is a case.", null]]);
    // Theirs was the earlier one, so no screen shows it as the answer that stands.
    expect(on(w, p)).toMatchObject({ answerer: "Nadine Wahba", by_hand: new Date(`${cairoMinute(h(53))}:00.000+02:00`).toISOString(), again_id: null });
    expect(waits(on(w, p))).toBe(false);
  });

  it("RP-05 CP-07 harm told after an answer that Quality wrote for them asks again", async () => {
    const w = await withPv({ qppv: false, deputy: false });
    const p = send(w);
    const r = sort(w, p);
    const step = (kind: string, detail: string, at: string, answer = "case") => recordStep(w.db, w.controller, r.id, { kind, at: cairoMinute(at), ref: "", detail, untilOn: "", document: null, answer }, at);
    step("pv_told", "", h(2));
    expect(() => step("pv_answer", "They called.", h(3), "")).toThrow("Please choose what Pharmacovigilance answered.");
    step("pv_answer", "They called: it is no case.", h(3), "no");
    expect(waits(on(w, p))).toBe(false);
    expect(() => step("pv_answer", "They called again.", h(4))).toThrow("That is already written.");
    addToReport(w.db, w.rep, p.number, { words: "She fell again today.", harm: true, sure: false, photo: null }, h(5));
    expect(waits(on(w, p))).toBe(true);
    // An answer to it is never from before it.
    expect(() => recordStep(w.db, w.controller, r.id, { kind: "pv_answer", at: cairoMinute(h(4)), ref: "", detail: "They called again.", untilOn: "", document: null, answer: "case" }, h(6))).toThrow("cannot be before");
    step("pv_answer", "They called: it is a case.", h(6));
    expect(waits(on(w, p))).toBe(false);
    const line = complaintLine(w.db, getRecord(w.db, r.id)!, h(6));
    expect(line.events.filter((e) => e.kind === "pv_answer").map((e) => [e.detail, !!e.struck_at])).toEqual([["They called: it is no case.", true], ["They called: it is a case.", false]]);
  });
});

describe("only Pharmacovigilance answers (RP-06)", () => {
  it("RP-06 AC-12 the QPPV or the deputy answers and signs with their own password; nobody else can, whatever else they may do", async () => {
    const w = await withPv();
    for (const u of [w.qppv, w.deputy, w.approver]) await givePassword(w, u, PASSWORD, Date.parse(h(0)));
    const [first, second] = [send(w), send(w, { harm: "unsure" })];
    const q = on(w, first);
    expect(() => answerSafety(w.db, w.qppv, q.id, ANSWER, h(1))).toThrow("This step is signed. Enter your own password to sign it.");
    await expect(answer(w, w.fresh(w.qppv), q, {}, h(1), "another password")).rejects.toThrow("That password is not right. Nothing was signed.");
    // The database refuses it too, so an empty answer shows that they are stopped before anything is read or signed.
    for (const over of [{}, { answer: "" }]) await expect(answer(w, w.fresh(w.approver), q, over, h(1))).rejects.toThrow("Only Pharmacovigilance says whether it is a safety case.");
    // What is missing is asked for, and nothing is kept until it is there.
    await expect(answer(w, w.fresh(w.qppv), q, { answer: "" }, h(1))).rejects.toThrow("Please answer: is it a safety case?");
    await expect(answer(w, w.fresh(w.qppv), q, { serious: "" }, h(1))).rejects.toThrow("Please say whether it is serious.");
    await expect(answer(w, w.fresh(w.qppv), q, { answer: "no", serious: "" }, h(1))).rejects.toThrow("Please write why it is not a safety case.");
    expect(on(w, first)).toMatchObject({ answered_at: null, opened_at: null });

    await answer(w, w.fresh(w.qppv), q, { caseNo: "PV-2026-19" }, h(2));
    expect(on(w, first)).toMatchObject({ safety_case: 1, serious: 0, case_no: "PV-2026-19", answerer: "Nadine Wahba", answered_at: h(2), opened_at: h(2), opener: "Nadine Wahba" });
    expect(lastAuditOf(w.db, "Electronic signature")).toMatchObject({ entity: "safety", entity_ref: first.number, summary: `Nadine Wahba signed with their own password: a safety case, not serious, ${first.number}.` });
    expect(lastAuditOf(w.db, "Pharmacovigilance answered")).toMatchObject({ actor_name: "Nadine Wahba", summary: `${first.number}: A safety case, not serious.` });
    await expect(answer(w, w.fresh(w.deputy), on(w, first), { reason: "I agree with it." }, h(3))).rejects.toThrow("That is already the answer.");
    // The deputy answers as well as the QPPV, and the other hears of it no more.
    await answer(w, w.fresh(w.deputy), on(w, second), { answer: "no", serious: "yes", reason: "It was another company's tablet." }, h(3));
    expect(on(w, second)).toMatchObject({ safety_case: 0, serious: 0, answerer: "Karim Farid" });
    for (const u of [w.qppv, w.deputy]) expect(incoming(w, u, h(9)), u.name).toEqual([]);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("RP-06 what somebody adds while Pharmacovigilance reads it is read before it is answered, and nothing is signed until then", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const p = send(w);
    addToReport(w.db, w.rep, p.number, { words: "She is in hospital now.", harm: true, sure: false, photo: null }, h(1));
    await expect(answer(w, w.fresh(w.qppv), on(w, p), { answer: "no", serious: "", reason: "She had not eaten all day.", seen: 0 }, h(1.1))).rejects.toThrow(`Somebody added to ${p.number} while you were reading it. It is on this page now. Read it, then answer.`);
    expect([answersOf(w.db, on(w, p).id), auditActions(w.db).includes("Electronic signature")]).toEqual([[], false]);
    await answer(w, w.fresh(w.qppv), on(w, p), { serious: "yes", seen: 1 }, h(1.2));
    expect(waits(on(w, p))).toBe(false);
  });

  it("RP-06 RP-04 a report of harm does not end with an answer to whoever sent it before Pharmacovigilance has answered, and is not kept with one that ended so", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const [earlier, p] = [send(w), send(w, {}, h(0.5), w.rep2)];
    const end = (x: Report, at: string) => sort(w, x, { way: "answer", words: "She may take it with food." }, at);
    const REFUSED = `Pharmacovigilance has not answered about ${p.number} yet, so it does not end with an answer. Open its complaint now, or answer it after them.`;
    expect(() => end(p, h(1))).toThrow(REFUSED);
    openSafety(w.db, w.qppv, on(w, p).id, h(1));
    expect(() => end(p, h(1.1))).toThrow(REFUSED);
    // Kept with one that was answered it would end in the same way.
    await answer(w, w.fresh(w.qppv), on(w, earlier), { answer: "no", serious: "", reason: "She had not eaten all day." }, h(2));
    end(earlier, h(2.1));
    const join = (at: string) => sort(w, p, { way: "joined", joined: earlier.number, words: "" }, at);
    expect(() => join(h(2.2))).toThrow(`${earlier.number} was answered, and Pharmacovigilance has not answered about ${p.number} yet. Sort ${p.number} on its own.`);
    await answer(w, w.fresh(w.qppv), on(w, p), { answer: "no", serious: "", reason: "It is the same patient." }, h(3));
    join(h(3.1));
    expect(waitingQuestions(w.db)).toEqual([]);
  });

  it("RP-06 RP-04 a report ends with an answer only when Pharmacovigilance has answered about each report that is kept with it", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const [first, second] = [send(w), send(w, { words: "Another patient of the same doctor fell." }, h(0.1), w.rep2)];
    sort(w, second, { way: "joined", joined: first.number, words: "" }, h(1));
    const end = (at: string) => sort(w, first, { way: "answer", words: "She may take it with food." }, at);
    await answer(w, w.fresh(w.qppv), on(w, first), { answer: "no", serious: "", reason: "She had not eaten all day." }, h(2));
    expect(() => end(h(2.1))).toThrow(`Pharmacovigilance has not answered about ${second.number}, which is kept with it, yet, so it does not end with an answer. Open its complaint now, or answer it after them.`);
    await answer(w, w.fresh(w.qppv), on(w, second), { answer: "no", serious: "", reason: "It is the same patient." }, h(3));
    end(h(3.1));
    expect(waitingReports(w.db)).toEqual([]);
  });

  it("RP-06 CP-07 harm in a report that is kept with a complaint is answered before that complaint ends, and is never kept with one that says nobody was harmed", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const [first, second] = [send(w), send(w, { words: "Another patient of the same doctor fell." }, h(0.1), w.rep2)];
    const r = sort(w, first);
    sort(w, second, { way: "joined", joined: first.number, words: "" }, h(1.1));
    await answer(w, w.fresh(w.qppv), on(w, first), {}, h(2));
    const missing = (at: string) => closeMissing(complaintLine(w.db, getRecord(w.db, r.id)!, at));
    const MORE = `Have the answer of Pharmacovigilance about ${second.number}, which is kept with it`;
    expect(missing(h(3))).toContain(MORE);
    const line = complaintLine(w.db, getRecord(w.db, r.id)!, h(3));
    const more = line.duties.find((d) => d.key === `pv_more:${second.number}`)!;
    for (const u of [w.controller, w.approver, w.qppv]) expect(isMine(u, line, more), u.name).toBe(false);
    await answer(w, w.fresh(w.qppv), on(w, second), { answer: "no", serious: "", reason: "It is the same patient." }, h(4));
    expect(missing(h(4))).not.toContain(MORE);
    // The complaint about a pack says that nobody was harmed: a harm would be lost under it.
    const pack = send(w, { words: "The box was torn.", harm: "no", who: "", phone: "" }, h(5));
    const c = sort(w, pack, { safety: "none", title: "A torn box" }, h(5.1));
    addToReport(w.db, w.rep, pack.number, { words: "The one who opened it cut a finger.", harm: true, sure: false, photo: null }, h(5.2));
    const third = send(w, { words: "He cut his hand on the box." }, h(5.3), w.rep2);
    expect(() => sort(w, third, { way: "joined", joined: pack.number, words: "" }, h(6))).toThrow(`${third.number} tells of harm, and ${c.number} says that nobody was harmed. Correct that first, or sort ${third.number} on its own.`);
  });

  it("RP-06 what Pharmacovigilance signed is not struck out by Quality, nor that they were told; what Quality wrote for them is", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const p = send(w);
    const r = sort(w, p);
    await answer(w, w.fresh(w.qppv), on(w, p), {}, h(2));
    const strike = (kind: string, at: string) => {
      const e = complaintLine(w.db, getRecord(w.db, r.id)!, at).step(kind as "pv_told")!;
      strikeStep(w.db, w.controller, r.id, e.id, "It was written by mistake.", at);
    };
    expect(() => strike("pv_answer", h(3))).toThrow("Pharmacovigilance signed that answer, so it stays. Only they answer again.");
    expect(() => strike("pv_told", h(3))).toThrow("AEGIS asked Pharmacovigilance, and that they were told stands on their question. It stays here too.");
    w.db.prepare("UPDATE users SET password_hash = NULL WHERE id IN (?, ?)").run(w.qppv.id, w.deputy.id);
    addToReport(w.db, w.rep, p.number, { words: "She fell again today.", harm: true, sure: false, photo: null }, h(4));
    recordStep(w.db, w.controller, r.id, { kind: "pv_answer", at: cairoMinute(h(5)), ref: "", detail: "They called.", untilOn: "", document: null, answer: "no" }, h(5));
    expect(waits(on(w, p))).toBe(false);
    strike("pv_answer", h(6));
    expect(waits(on(w, p))).toBe(true);
  });

  it("RP-06 an answer that Quality wrote for Pharmacovigilance is one of the same three, and a serious one is told to the Chief Executive Officer too", async () => {
    const w = await withPv({ qppv: false, deputy: false });
    const p = send(w);
    const r = sort(w, p);
    const step = (kind: string, at: string, answer = "") => recordStep(w.db, w.controller, r.id, { kind, at: cairoMinute(at), ref: "", detail: kind === "pv_answer" ? "They called." : "", untilOn: "", document: null, answer }, at);
    step("pv_told", h(2));
    expect(() => tellCeo(w.db, w.approver, on(w, p).id, h(2.5))).toThrow("Pharmacovigilance has not called it serious.");
    step("pv_answer", h(3), "serious");
    expect(on(w, p)).toMatchObject({ by_hand_said: "A safety case, and serious", by_hand_detail: "They called.", serious: null });
    expect(lines(w, w.approver, h(4)).filter(([group]) => group === "incoming")).toEqual([["incoming", `safety-ceo:${on(w, p).id}`, "Pharmacovigilance says it is a safety case, and serious"]]);
    tellCeo(w.db, w.approver, on(w, p).id, h(4));
    expect(incoming(w, w.approver, h(5))).toEqual([]);
    // Withdrawn and sorted again: the next complaint has their answer too, while no more harm was told.
    withdrawComplaint(w.db, w.approver, r.id, "It is another product.", h(5));
    const again = sort(w, p, { product: "Satodine" }, h(6));
    expect(complaintLine(w.db, getRecord(w.db, again.id)!, h(6)).step("pv_answer")).toMatchObject({ ref: "A safety case, and serious", detail: `Written by Quality on an earlier complaint. They called.` });
  });

  it("RP-06 what they did is on the complaint by itself, before and after it was sorted, and a later answer strikes the earlier one out in sight", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const pv = () => w.fresh(w.qppv);
    const steps = (id: number) => (w.db.prepare("SELECT kind, at, detail, struck_at, struck_reason FROM cp_events WHERE record_id = ? ORDER BY id").all(id) as { kind: string; at: string; detail: string; struck_at: string | null; struck_reason: string | null }[]);
    // Answered before Quality sorted it: the complaint has both steps from its first moment.
    const early = send(w);
    openSafety(w.db, w.qppv, on(w, early).id, h(0.2));
    await answer(w, pv(), on(w, early), { caseNo: "PV-2026-19" }, h(0.5));
    const a = sort(w, early);
    expect(steps(a.id).map((s) => [s.kind, s.at, s.detail])).toEqual([["pv_told", h(0.2), "Nadine Wahba opened it in AEGIS."], ["pv_answer", h(0.5), "Nadine Wahba: A safety case, not serious. Its number is PV-2026-19."]]);
    // Answered after: opening it is that they were told, and the answer is written as it is signed.
    const late = send(w, { harm: "unsure" });
    const b = sort(w, late);
    expect(steps(b.id)).toEqual([]);
    expect(openSafety(w.db, w.qppv, on(w, late).id, h(1.5))).toBe(true);
    await answer(w, pv(), on(w, late), { answer: "no", serious: "", reason: "She had not eaten all day." }, h(2));
    await answer(w, pv(), on(w, late), { serious: "yes", reason: "Her doctor called us." }, h(5));
    expect(steps(b.id).map((s) => [s.kind, s.at, s.struck_at])).toEqual([["pv_told", h(1.5), null], ["pv_answer", h(2), h(5)], ["pv_answer", h(5), null]]);
    expect(steps(b.id)[1].struck_reason).toBe("Pharmacovigilance answered again.");
    // Quality never writes the answer for them while one of them can sign in, and writes it when nobody of theirs can.
    const byHand = { kind: "pv_answer", at: cairoMinute(h(6)), ref: "", detail: "They called: it is a case.", untilOn: "", document: null, answer: "case" };
    const third = send(w, { words: "Another patient was dizzy." });
    const c = sort(w, third);
    recordStep(w.db, w.controller, c.id, { ...byHand, kind: "pv_told", at: cairoMinute(h(2)), detail: "" }, h(3));
    // Told by hand is told: nobody calls them about it a second time.
    expect(on(w, third)).toMatchObject({ called: "Pharmacovigilance", unheard_at: null });
    expect(stepsOf(w.db, on(w, third).id)).toMatchObject([{ kind: "called", who: "Pharmacovigilance", by: "Mona Adel" }]);
    expect(() => recordStep(w.db, w.controller, c.id, byHand, h(7))).toThrow("AEGIS asked Pharmacovigilance, and only Pharmacovigilance answers. The answer is written here by itself.");
    w.db.prepare("UPDATE users SET password_hash = NULL WHERE id IN (?, ?)").run(w.qppv.id, w.deputy.id);
    recordStep(w.db, w.controller, c.id, byHand, h(7));
    expect(on(w, third)).toMatchObject({ by_hand: new Date(byHand.at + ":00.000+02:00").toISOString(), answered_at: null });
    expect(waits(on(w, third))).toBe(false);
  });

  it("RP-06 opening it is written once, by the first of Pharmacovigilance, and never by whoever only reads it", async () => {
    const w = await withPv();
    const q = on(w, send(w));
    for (const u of [w.controller, w.approver, w.inspector]) expect(openSafety(w.db, u, q.id, h(1)), u.name).toBe(false);
    for (const u of [w.rep, w.reviewer, w.dm]) expect(() => openSafety(w.db, u, q.id, h(1)), u.name).toThrow("That question is not in your list.");
    expect(on(w, reportByNumber(w.db, q.ref)!).opened_at).toBeNull();
    expect(openSafety(w.db, w.deputy, q.id, h(1))).toBe(true);
    expect(openSafety(w.db, w.qppv, q.id, h(2))).toBe(false);
    expect(questionById(w.db, q.id)).toMatchObject({ opened_at: h(1), opener: "Karim Farid", asked_at: h(0) });
    expect(auditActions(w.db).filter((a) => a === "Safety question opened")).toHaveLength(1);
    expect([w.qppv, w.deputy, w.controller, w.approver, w.admin, w.inspector, w.rep, w.reviewer].map((u) => readsSafety(u))).toEqual([true, true, true, true, true, true, false, false]);
  });

  it("RP-06 a serious case is told to the Chief Executive Officer the same day, by a Quality Approver, and its number is written once", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const p = send(w);
    const r = sort(w, p, { way: "deviation" });
    const q = on(w, p);
    expect(() => tellCeo(w.db, w.approver, q.id, h(1))).toThrow("Pharmacovigilance has not called it serious.");
    await answer(w, w.fresh(w.qppv), q, { serious: "yes" }, h(2));
    expect(incoming(w, w.approver, h(3))).toEqual([`safety-ceo:${q.id}`]);
    expect(todoFor(w.db, w.approver, TODAY, h(3)).find((i) => i.key === `safety-ceo:${q.id}`)).toMatchObject({ due: TODAY, first: 0, urgent: true, detail: "Nadine Wahba says it is a safety case, and serious" });
    for (const u of [w.controller, w.admin, w.qppv]) expect(() => tellCeo(w.db, u, q.id, h(3)), u.name).toThrow("Your role does not allow this.");
    tellCeo(w.db, w.approver, q.id, h(3));
    expect(questionById(w.db, q.id)).toMatchObject({ ceo_at: h(3), ceo_teller: "Youssef Kamal" });
    expect(() => tellCeo(w.db, w.approver, q.id, h(4))).toThrow(/^The Chief Executive Officer was already told/);
    expect(incoming(w, w.approver, h(4))).toEqual([]);
    // Its number may come later; it is asked of whoever answered, and then stands.
    expect(incoming(w, w.qppv, h(4))).toEqual([`safety-case:${q.id}`]);
    expect(() => saveCaseNumber(w.db, w.approver, q.id, "PV-1", h(4))).toThrow("Only Pharmacovigilance writes the number of the case.");
    saveCaseNumber(w.db, w.qppv, q.id, "PV-2026-20", h(4));
    expect(() => saveCaseNumber(w.db, w.deputy, q.id, "PV-2026-21", h(5))).toThrow("Its number is already PV-2026-20, and stays.");
    expect(incoming(w, w.qppv, h(5))).toEqual([]);
    // The record it became tells each of them, though it is no complaint.
    expect(journalOfRecord(w.db, r.id).map((e) => [e.comment, e.detail]).slice(0, 3)).toEqual([
      ["The safety case has its number", "PV-2026-20"], ["The Chief Executive Officer was told of the safety case", ""], ["Pharmacovigilance answered", `${p.number}. A safety case, and serious.`],
    ]);
    const other = on(w, send(w, { words: "He slept badly." }));
    await answer(w, w.fresh(w.qppv), other, { answer: "no", serious: "", reason: "He drinks coffee at night." }, h(5));
    expect(() => saveCaseNumber(w.db, w.qppv, other.id, "PV-3", h(6))).toThrow("It is not a safety case, so it has no number.");
  });

  it("RP-06 RP-04 whoever sorted it and whoever follows the record hear the answer, also when the report is kept with an earlier one", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const first = send(w);
    const r = sort(w, first, { ownerId: w.author.id });
    const second = send(w, { words: "Another patient of the same doctor fell." }, h(1), w.rep2);
    sort(w, second, { way: "joined", joined: first.number, words: "" }, h(2));
    await answer(w, w.fresh(w.qppv), on(w, second), {}, h(3));
    expect(journalOfRecord(w.db, r.id)[0]).toMatchObject({ comment: "Pharmacovigilance answered", detail: `${second.number}. A safety case, not serious.` });
    for (const u of [w.controller, w.author]) expect(lines(w, u, h(4)).filter(([group]) => group === "notifications").map(([, , detail]) => detail), u.name).toEqual(["Nadine Wahba: A safety case, not serious"]);
    expect(lines(w, w.qppv, h(4)).filter(([group]) => group === "notifications")).toEqual([]);
    // Whoever reported it hears from Quality, and nothing of what Pharmacovigilance answered.
    expect(lines(w, w.rep2, h(4))).toEqual([]);
  });

  it("RP-06 AC-07 AC-17 the two roles answer and nothing more: they read what they were asked about, in English, and no way in from Phoenix", async () => {
    const w = await withPv();
    const p = send(w);
    const r = sort(w, p);
    const other = openComplaint(w.db, w.controller, COMPLAINT(w, { safety: "none", safetyDetail: "" }), h(1));
    for (const u of [w.qppv, w.deputy]) {
      expect(isPv(u)).toBe(true);
      expect(Object.entries(CAN).filter(([, roles]) => roles.some((x) => u.roles.includes(x))).map(([right]) => right)).toEqual(["answerSafety"]);
      expect(seenRecord(w.db, u, "complaint", r.id)?.number).toBe(r.number);
      expect(seenRecord(w.db, u, "complaint", other)).toBeNull();
      expect(hasArabic(u)).toBe(false);
      expect(whyNotFromPhoenix(w.db, w.fresh(u), ["everyone"])).toBe("Your role sets its password with a set-up code from a System Administrator, not from Phoenix.");
    }
    expect([w.approver, w.controller, w.admin, w.reviewer].map((u) => isPv(u))).toEqual([false, false, false, false]);
  });

  it("RP-06 AT-08 the database itself refuses an answer from anybody else, a changed answer, and a clock that moves", async () => {
    const w = await withPv();
    await givePassword(w, w.qppv, PASSWORD, Date.parse(h(0)));
    const [p, serious] = [send(w), send(w)];
    const q = on(w, p);
    openSafety(w.db, w.qppv, q.id, h(1));
    await answer(w, w.fresh(w.qppv), on(w, serious), { serious: "yes" }, h(1));
    const run = (sql: string) => () => w.db.exec(sql);
    const raw = (over: Record<string, unknown> = {}) => () => {
      const row = { question_id: q.id, no: 1, safety_case: 1, serious: 0, reason: "", case_no: "", by_id: w.qppv.id, at: h(2), ...over };
      w.db.prepare(`INSERT INTO safety_answers (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...(Object.values(row) as never[]));
    };
    expect(raw({ by_id: w.approver.id })).toThrow("Only Pharmacovigilance says whether it is a safety case.");
    for (const over of [{ safety_case: 0 }, { safety_case: 0, serious: 1, reason: "It is not one." }, { safety_case: 0, reason: "It is not one.", case_no: "PV-1" }, { no: 2 }]) expect(raw(over), JSON.stringify(over)).toThrow(/CHECK constraint failed/);
    await answer(w, w.fresh(w.qppv), q, {}, h(2));
    for (const set of ["safety_case = 0", "serious = 1", "reason = 'Another one.'", `by_id = ${w.deputy.id}`, `at = '${h(9)}'`]) expect(run(`UPDATE safety_answers SET ${set}`), set).toThrow(/What Pharmacovigilance answered is never changed|CHECK constraint failed/);
    expect(run("DELETE FROM safety_answers")).toThrow("What Pharmacovigilance answered is never deleted.");
    // Its number is written once, then stands.
    w.db.exec("UPDATE safety_answers SET case_no = 'PV-1'");
    expect(run("UPDATE safety_answers SET case_no = 'PV-2'")).toThrow("What Pharmacovigilance answered is never changed.");
    tellCeo(w.db, w.approver, on(w, serious).id, h(3));
    for (const set of [`asked_at = '${h(1)}'`, "because = 'note'", `ceo_at = '${h(9)}'`]) expect(run(`UPDATE safety_questions SET ${set} WHERE report_id = ${serious.id}`), set).toThrow("When Pharmacovigilance was asked, and when the Chief Executive Officer was told, is written once.");
    // Each time it was opened and each time they were called stands as it was written, and only one of theirs opens it.
    expect(run("UPDATE safety_steps SET at = '2026-12-01T00:00:00.000Z'")).toThrow("When Pharmacovigilance opened a question, and when it was called, is never changed.");
    expect(run("DELETE FROM safety_steps")).toThrow("When Pharmacovigilance opened a question, and when it was called, is never deleted.");
    const step = (kind: string, who: string, by: number) => run(`INSERT INTO safety_steps (question_id, kind, who, by_id, at) VALUES (${q.id}, '${kind}', '${who}', ${by}, '${h(4)}')`);
    expect(step("opened", "", w.approver.id)).toThrow("Only Pharmacovigilance opens a question that is put to them.");
    for (const [kind, who] of [["called", ""], ["opened", "Nadine Wahba"], ["heard", ""]]) expect(step(kind, who, w.qppv.id), kind).toThrow(/CHECK constraint failed/);
    expect(run("DELETE FROM safety_questions")).toThrow("A question to Pharmacovigilance is never deleted.");
    // The role is asked of the person as they are now: one whose role was taken back answers nothing.
    revokeRole(w.db, w.admin, w.qppv.id, "qppv", "Another person is named.");
    expect(raw({ no: 2, reason: "It changed my mind." })).toThrow("Only Pharmacovigilance says whether it is a safety case.");
  });
});
