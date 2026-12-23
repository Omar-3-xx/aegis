import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { classify, logComplaint, openComplaint } from "../src/lib/complaint-work.ts";
import { chooseWho, EVERYONE, forPhoenix, goesTo, howTheyGo, lookOnce, morningText, openMessage, prepareMorning, QUALITY_TEAM, reached, teamOf, teams, tellNow, type Message } from "../src/lib/messages.ts";
import { notice } from "../src/lib/notices.ts";
import { addHoliday } from "../src/lib/holidays.ts";
import { joinTeam } from "../src/lib/quality-steps.ts";
import { addCustomers, decideRecall, openRecall, recordStep, saveBatch, saveHazard } from "../src/lib/recall-work.ts";
import { HAZARD_KEYS } from "../src/lib/recall.ts";
import type { Db } from "../src/lib/store/db.ts";
import { addDays, cairoDay, cairoMinute, isWorkingDay, useHolidays } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { onLeave } from "../src/lib/late-training.ts";
import { addToMatrix, confirmRead, trainingOf } from "../src/lib/training.ts";
import { disableUser, actorOf, type User } from "../src/lib/users.ts";
import { messageClock } from "../src/server/message-clock.ts";
import { returnPath } from "../src/server/sign-in-first.ts";
import { effectiveDocument, givePassword, lastAuditOf, makeWorld, PASSWORD, TODAY, type World } from "./helpers.ts";

/** What a browser would bring: who is signed in, and nothing else. */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as User | null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../src/server/context.ts", async (original) => ({
  ...(await original<typeof import("../src/server/context.ts")>()),
  db: () => signedIn.store,
  currentUser: async () => signedIn.user,
}));

/** People whose list cannot be read, as after a fault in one record. */
const broken = vi.hoisted(() => new Set<number>());
vi.mock("../src/lib/todo.ts", async (original) => {
  const real = await original<typeof import("../src/lib/todo.ts")>();
  return { ...real, todoFor: (...of: Parameters<typeof real.todoFor>) => { if (broken.has(of[1].id)) throw new Error("this record cannot be read"); return real.todoFor(...of); } };
});
afterEach(() => { broken.clear(); useHolidays([]); });

/** An hour in Cairo, in winter: two hours ahead of UTC. */
const cairo = (time: string, day = TODAY) => Date.parse(`${day}T${time}:00.000+02:00`);
const NINE = cairo("09:00");
const all = (w: World) => w.db.prepare("SELECT * FROM messages ORDER BY id").all() as Message[];
const of = (w: World, u: User) => all(w).filter((m) => m.user_id === u.id);
/** A morning as it is when Phoenix answers: prepared, and read a minute later. */
const morning = async (w: World, at: number) => {
  const written = await prepareMorning(w.db, at);
  forPhoenix(w.db, at + 60_000);
  return written;
};
const notes = (w: World, u: User, start: string) => (w.db.prepare("SELECT subject, body FROM outbox WHERE to_user_id = ? AND subject LIKE ? ORDER BY id").all(u.id, `${start}%`) as { subject: string; body: string }[]);
/** The next working day after a day, at this hour. */
const nextMorning = (day: string, time = "09:00") => {
  let d = addDays(day, 1);
  while (!isWorkingDay(d)) d = addDays(d, 1);
  return cairo(time, d);
};

/** An SOP two representatives must read, due in thirty days. */
async function withTraining() {
  const w = await makeWorld();
  const { document } = effectiveDocument(w, { title: "Handling of adverse event reports" });
  addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Every rep reports adverse events.", TODAY);
  chooseWho(w.db, w.admin, [teamOf(w.dm.hr_id)]);
  return w;
}

const told = (w: World, at: number, over: Partial<Parameters<typeof openComplaint>[2]> = {}) => {
  const iso = new Date(at).toISOString();
  return openComplaint(w.db, w.rep, {
    title: "Rash after the second tablet", details: "The patient stopped taking it.", ownRef: "", ownerId: 0, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000",
    product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "In Giza", safety: "harm", safetyDetail: "A rash on both arms.", sample: "none", urgent: false, receivedAt: cairoMinute(iso), receiverId: 0, passedAt: "", number: "", ...over,
  }, iso);
};

/** The facts of a complaint as Quality logs it, received that day. */
const logged = (w: World, day: string, time = "10:00", safety: "none" | "harm" = "none") => {
  const at = `${day}T${time}`;
  return {
    title: "As it was logged", details: "Seen at the pharmacy.", ownRef: "", ownerId: w.controller.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000", product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028",
    maker: "Delta Pharma", found: "In Giza", safety, safetyDetail: safety === "harm" ? "A rash on both arms." : "", sample: "none", urgent: false, receivedAt: at, receiverId: w.rep.id, passedAt: at, number: "",
  } as Parameters<typeof logComplaint>[3];
};

describe("one message in the morning, and only when there is something to say (MS-01, MS-02)", () => {
  it("MS-02 a person is told once of what waits for them, once more when its day is near, and never the same thing twice", async () => {
    const w = await withTraining();
    expect(await lookOnce(w.db, NINE)).toEqual({ now: 0, morning: 2 });
    expect(of(w, w.rep)).toHaveLength(1);
    expect(of(w, w.rep)[0]).toMatchObject({ kind: "daily", day: TODAY, title: "AEGIS", opened_at: null });
    expect(forPhoenix(w.db, NINE + 30_000).messages).toHaveLength(2);
    // The rest of the day, and the mornings after it, say nothing: nothing is new.
    expect(await lookOnce(w.db, cairo("09:01"))).toEqual({ now: 0, morning: 0 });
    expect(await prepareMorning(w.db, cairo("11:00"))).toBe(0);
    for (let day = nextMorning(TODAY); day < cairo("09:00", "2027-01-08"); day = nextMorning(cairoDay(day))) expect(await morning(w, day), cairoDay(day)).toBe(0);
    // Due on 13 January: three days before it they are told once more, and not again.
    const [item] = trainingOf(w.db, w.rep.id);
    expect(item.due_on).toBe("2027-01-13");
    expect(await morning(w, cairo("09:00", "2027-01-10"))).toBe(2);
    expect(await morning(w, cairo("09:00", "2027-01-11"))).toBe(0);
    // Something new comes: told on the next working morning, with everything that waits counted.
    const { document } = effectiveDocument(w, { title: "Field coaching" });
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Every rep is coached.", "2027-01-11");
    expect(await morning(w, cairo("09:00", "2027-01-12"))).toBe(2);
    expect(of(w, w.rep).map((m) => m.day)).toEqual([TODAY, "2027-01-10", "2027-01-12"]);
    // Its manager said that one of them is on leave (TR-25): the day moved, so when the new one is near it is told again.
    onLeave(w.db, w.fresh(w.dm), w.rep.id, "2027-01-20", "2027-01-12");
    expect(await morning(w, cairo("09:00", "2027-01-13"))).toBe(0);
    expect(await morning(w, cairo("09:00", "2027-01-17"))).toBe(1);
    expect(of(w, w.rep).at(-1)!.day).toBe("2027-01-17");
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("MS-02 GEN-13 nothing is told before nine, in the evening, on a Friday or on an official holiday", async () => {
    const w = await withTraining();
    for (const at of [cairo("08:59"), cairo("20:00"), cairo("23:30"), cairo("10:00", "2026-12-18"), cairo("10:00", "2026-12-19")]) expect(await lookOnce(w.db, at), new Date(at).toISOString()).toEqual({ now: 0, morning: 0 });
    expect(all(w)).toEqual([]);
    // A morning the server was down is caught up later the same day.
    expect((await lookOnce(w.db, cairo("14:20"))).morning).toBe(2);
  });

  it("MS-01 it says how many and by when, in the person's language, and never about whom or what", async () => {
    const w = await withTraining();
    const soon = trainingOf(w.db, w.rep.id)[0];
    await prepareMorning(w.db, NINE);
    const [m] = of(w, w.rep);
    expect(m.body).toBe("وثيقة واحدة تنتظر قراءتك وتوقيعك، قبل 13 يناير 2027.");
    expect(m.href).toBe(`/training#t${soon.id}`);
    for (const said of all(w)) for (const secret of ["QAS001", "adverse", "Ahmed", "Rania", "Satocal"]) expect(said.body).not.toContain(secret);

    const day = (over: Partial<Parameters<typeof morningText>[1]>) => ({ now: [], others: 0, news: [], ...over });
    const work = todoFor(w.db, w.fresh(w.rep), TODAY).filter((i) => i.key.startsWith("training:"));
    const other = { ...work[0], key: "cp:1:x", detail: "Classify the complaint" };
    expect(morningText("en", day({ now: work }), TODAY).body).toBe("1 document to read and sign, by 13 Jan 2027.");
    expect(morningText("en", day({ now: [...work, other] }), TODAY).body).toBe("Two things to do. The soonest: by 13 Jan 2027.");
    // The same words for two as for eleven, and for what is late as for what is near.
    const both = (due: string) => day({ now: [...work, other].map((i) => ({ ...i, due })) });
    expect(morningText("ar", day({ now: [...work, other] }), TODAY).body).toBe("أمامك شيئان. أقرب موعد: قبل 13 يناير 2027.");
    expect(morningText("ar", both(TODAY), TODAY).body).toBe("أمامك شيئان. أقرب موعد: اليوم.");
    expect(morningText("ar", both(addDays(TODAY, -4)), TODAY).body).toBe("أمامك شيئان. أكثر تأخير: 4 أيام.");
    expect(morningText("en", both(addDays(TODAY, -4)), TODAY).body).toBe("Two things to do. The oldest is 4 days late.");
    expect(morningText("ar", day({ now: work.map((i) => ({ ...i, due: addDays(TODAY, -4) })) }), TODAY).body).toBe("وثيقة واحدة تنتظر قراءتك وتوقيعك، تأخرت 4 أيام.");
    expect(morningText("ar", day({ now: [{ ...other, due: addDays(TODAY, -4) }] }), TODAY).body).toBe("أمامك شيء واحد، تأخر 4 أيام.");
    expect(morningText("en", day({ others: 1 }), TODAY).body).toBe("1 piece of work with others is late, and you can give it to someone else.");
    expect(morningText("en", day({ others: 3 }), TODAY).body).toBe("3 pieces of work with others are late, and you can give them to someone else.");
    expect(morningText("ar", day({ others: 1 }), TODAY).body).toBe("عمل عند غيرك تأخر، ويمكنك أن تعطيه لشخص آخر.");
  });

  it("MS-02 GEN-14 work that is late with someone is told once to whoever can give it to another", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [QUALITY_TEAM]);
    for (const u of [w.admin, w.admin2]) await givePassword(w, u);
    const at = cairo("10:00");
    // A complaint waits for Quality to log it. Two of Quality may; it is with one of them.
    const id = told(w, at, { safety: "none", safetyDetail: "", title: "Broken in the blister" });
    await morning(w, cairo("10:30"));
    const late = nextMorning(addDays(TODAY, 6));
    const holder = [w.controller, w.approver, w.admin, w.admin2].find((u) => todoFor(w.db, w.fresh(u), cairoDay(late)).some((i) => i.key.startsWith(`cp:${id}:`) && i.group === "incoming"))!;
    await morning(w, late);
    const others = all(w).filter((m) => m.day === cairoDay(late) && /with others/.test(m.body));
    expect(others).toHaveLength(1);
    expect(others[0].user_id).not.toBe(holder.id);
    expect(others[0].body).toContain("1 piece of work with others is late, and you can give it to someone else.");
    await morning(w, nextMorning(cairoDay(late)));
    expect(all(w).filter((m) => /with others/.test(m.body))).toHaveLength(1);
  });

  it("MS-02 what AEGIS told a person on their Home is in the message of the next morning, for three days and not after", async () => {
    const w = await withTraining();
    await morning(w, NINE);
    notice(w.db, w.dm.id, "Staff changes, 2026-12-15", "Nour Hassan joined as Medical Representative. Training given: 1.", new Date(cairo("03:00", "2026-12-15")).toISOString());
    await morning(w, cairo("09:00", "2026-12-15"));
    expect(of(w, w.dm).map((m) => m.body)).toEqual(["هناك تغيير في الموظفين."]);
    // Old news is on Home, and is not told as if it were new.
    notice(w.db, w.rep.id, "Something of last month", "It is on Home.", new Date(cairo("03:00", "2026-11-15")).toISOString());
    await morning(w, cairo("09:00", "2026-12-16"));
    expect(of(w, w.rep)).toHaveLength(1);
    // Nothing was prepared or read for six days: what was told meanwhile is still told, and nothing of a month ago.
    notice(w.db, w.dm.id, "Staff changes, 2026-12-17", "Somebody joined.", new Date(cairo("03:00", "2026-12-17")).toISOString());
    await morning(w, cairo("09:00", "2026-12-22"));
    expect(of(w, w.dm).map((m) => m.day)).toEqual(["2026-12-15", "2026-12-22"]);
    expect(of(w, w.rep)).toHaveLength(1);
  });

  it("MS-02 what Phoenix never took was told to nobody: the next morning says it again, and only the newest is given", async () => {
    const w = await withTraining();
    expect(await prepareMorning(w.db, NINE)).toBe(2);
    expect(await prepareMorning(w.db, cairo("09:00", "2026-12-15"))).toBe(2);
    expect(of(w, w.rep)).toHaveLength(2);
    const given = forPhoenix(w.db, cairo("09:05", "2026-12-15")).messages;
    expect(given.map((m) => [m.hrId, m.at.slice(0, 10)])).toEqual([["T-08", "2026-12-15"], ["T-09", "2026-12-15"]]);
    expect(of(w, w.rep).map((m) => m.handed_at)).toEqual([null, new Date(cairo("09:05", "2026-12-15")).toISOString()]);
    expect(await prepareMorning(w.db, cairo("09:00", "2026-12-16"))).toBe(0);
  });

  it("MS-02 GEN-13 what is due inside a long holiday is told on the last working morning before it", async () => {
    const w = await withTraining();
    await morning(w, NINE);
    // The training is due on Wednesday 13 January; Sunday to Thursday of that week are given as a holiday.
    addHoliday(w.db, w.admin, { from: "2027-01-10", to: "2027-01-14", name: "Days the Cabinet gave" }, "2026-12-20");
    expect(await morning(w, cairo("09:00", "2027-01-06"))).toBe(0);
    expect(await morning(w, cairo("09:00", "2027-01-07"))).toBe(2);
  });
});

describe("what never waits for the morning (MS-03)", () => {
  it("MS-03 harm to a patient reaches whoever has it in the minute it is told, at night, whoever the messages go to, once", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [teamOf(w.dm.hr_id)]);
    const night = cairo("23:40");
    await lookOnce(w.db, night);
    told(w, night);
    expect(await lookOnce(w.db, cairo("23:41"))).toEqual({ now: 2, morning: 0 });
    // It is with the document controller, and Pharmacovigilance is called by the approver, because nobody of theirs signs in (RP-05): neither is one of the team the messages go to.
    expect(all(w).map((m) => [m.user_id, m.kind, m.title, m.body])).toEqual([w.controller, w.approver].map((u) => [u.id, "harm", "AEGIS: urgent", "A report that may tell of harm to a patient waits for you now."]));
    expect(forPhoenix(w.db, cairo("23:42")).messages).toMatchObject([{ hrId: "T-03", urgent: true, path: "/m/1" }, { hrId: "T-04", urgent: true, path: "/m/2" }]);
    expect(await lookOnce(w.db, cairo("23:43"))).toEqual({ now: 0, morning: 0 });
    // The morning does not say it again.
    chooseWho(w.db, w.admin, [EVERYONE]);
    openMessage(w.db, w.controller, 1, cairo("23:50"));
    openMessage(w.db, w.approver, 2, cairo("23:50"));
    await lookOnce(w.db, cairo("09:00", "2026-12-15"));
    expect(of(w, w.approver).map((m) => m.kind)).toEqual(["harm"]);
    // Whoever may give it to somebody else is told that the call is late, and nothing of their own again.
    expect(of(w, w.controller).map((m) => [m.kind, m.body]).slice(1)).toEqual([["daily", "One thing to do, due today. 1 piece of work with others is late, and you can give it to someone else."]]);
    expect(lastAuditOf(w.db, "Told at once")).toMatchObject({ summary: expect.stringContaining("Youssef Kamal will read in Phoenix") });
  });

  it("MS-03 a recall is told at once, and an ordinary complaint waits for the morning", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [EVERYONE]);
    const at = cairo("21:00");
    told(w, at, { safety: "none", safetyDetail: "", title: "Broken in the blister" });
    expect((await lookOnce(w.db, cairo("21:01"))).now).toBe(0);
    openRecall(w.db, w.controller, {
      title: "Tablets that do not dissolve", details: "Twelve-month stability: 61 per cent against 80.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, type: "voluntary", source: "stability", sourceRef: "Report 12",
      foundOn: TODAY, product: "Satocal", strength: "500 mg", form: "Tablet", pack: "30 tablets", maker: "Delta Pharma", letterRef: "", letterAt: "", startedAt: "", number: "", class: "", level: "", tellHours: "", doneDays: "",
    }, new Date(cairo("21:05")).toISOString());
    expect((await lookOnce(w.db, cairo("21:06"))).now).toBeGreaterThan(0);
    expect(new Set(all(w).map((m) => m.kind))).toEqual(new Set(["recall"]));
  });

  it("MS-03 the last day of what goes to the Authority is told that morning, a Friday too, and not before it", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [EVERYONE]);
    // Received on Thursday 3 December: fifteen days later is Friday 18 December.
    const id = told(w, cairo("10:00", "2026-12-03"), { safety: "none", safetyDetail: "", title: "Two strengths in one pack" });
    const at = new Date(cairo("11:00", "2026-12-03")).toISOString();
    const input = { title: "Two strengths in one pack", details: "Seen at the pharmacy.", ownRef: "", ownerId: w.controller.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000", product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "In Giza", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: cairoMinute(new Date(cairo("10:00", "2026-12-03")).toISOString()), receiverId: w.rep.id, passedAt: cairoMinute(new Date(cairo("10:00", "2026-12-03")).toISOString()), number: "" } as Parameters<typeof logComplaint>[3];
    logComplaint(w.db, w.controller, id, input, at);
    classify(w.db, w.approver, id, { defect: "broken", class: "moderate", reason: "Wrong dose is possible.", hold: "no", authority: "yes", authorityWhy: "", at: cairoMinute(at) }, at);
    const due = [w.controller, w.approver].flatMap((u) => todoFor(w.db, u, "2026-12-04")).find((i) => /to the Authority/.test(i.detail))!.due!;
    expect(isWorkingDay(due)).toBe(false);
    await tellNow(w.db, cairo("10:00", addDays(due, -1)));
    expect(all(w).filter((m) => m.kind === "authority")).toEqual([]);
    expect((await lookOnce(w.db, cairo("08:00", due))).now).toBe(0);
    expect(await tellNow(w.db, cairo("08:01", due))).toBe(0);
    expect(await lookOnce(w.db, cairo("09:00", due))).toEqual({ now: 2, morning: 0 });
    // Whoever sends it, and a Quality Approver with them (QR-01), each once.
    expect(all(w).filter((m) => m.kind === "authority")).toMatchObject(Array(2).fill({ day: due, body: "Today is the last day for what goes to the Authority." }));
    expect(new Set(all(w).filter((m) => m.kind === "authority").map((m) => m.user_id))).toEqual(new Set([w.controller.id, w.approver.id]));
    expect(await lookOnce(w.db, cairo("09:05", due))).toEqual({ now: 0, morning: 0 });
    // The next day it is late, and that was said.
    expect((await lookOnce(w.db, cairo("09:00", addDays(due, 1)))).now).toBe(0);
  });

  it("MS-03 a last day that passed while the server was down is told as passed", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [EVERYONE]);
    const at = new Date(cairo("11:00", "2026-12-03")).toISOString();
    const id = told(w, cairo("10:00", "2026-12-03"), { safety: "none", safetyDetail: "", title: "Two strengths in one pack" });
    logComplaint(w.db, w.controller, id, logged(w, "2026-12-03"), at);
    classify(w.db, w.approver, id, { defect: "broken", class: "moderate", reason: "Wrong dose is possible.", hold: "no", authority: "yes", authorityWhy: "", at: cairoMinute(at) }, at);
    expect((await lookOnce(w.db, cairo("10:00", "2026-12-21"))).now).toBe(2);
    expect(all(w).filter((m) => m.kind === "authority")).toMatchObject(Array(2).fill({ body: "The last day for what goes to the Authority has passed, and nothing says that it was sent." }));
  });

  it("MS-03 of a critical complaint only the steps that protect a patient are told at once; the others wait for the morning", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [EVERYONE]);
    const at = cairo("21:00");
    const id = told(w, at, { safety: "none", safetyDetail: "", title: "Glass in a bottle" });
    logComplaint(w.db, w.controller, id, logged(w, TODAY, "21:00"), new Date(at + 60_000).toISOString());
    classify(w.db, w.approver, id, { defect: "broken", class: "critical", reason: "Glass can harm.", hold: "yes", authority: "yes", authorityWhy: "", at: cairoMinute(new Date(at + 120_000).toISOString()) }, new Date(at + 120_000).toISOString());
    await lookOnce(w.db, cairo("21:05"));
    const [now] = of(w, w.controller);
    const work = JSON.parse(now.work) as string[];
    expect(now.kind).toBe("harm");
    expect(work).toEqual(expect.arrayContaining([`cp:${id}:ceo_told`, `cp:${id}:held`]));
    const waits = todoFor(w.db, w.fresh(w.controller), TODAY).filter((i) => i.tells === "wait").map((i) => i.key);
    expect(waits).toEqual(expect.arrayContaining([`cp:${id}:ack`, `cp:${id}:history`]));
    expect(work.filter((k) => waits.includes(k))).toEqual([]);
    // The work it is about is AEGIS's own note, and is never given to Phoenix.
    expect(JSON.stringify(forPhoenix(w.db, cairo("21:06")))).not.toContain("ceo_told");
    await lookOnce(w.db, cairo("09:00", "2026-12-15"));
    expect(of(w, w.controller).map((m) => m.kind)).toContain("daily");
  });

  it("MS-03 the statement of every day of a recall is told on the morning of its day, and again on the next one", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [EVERYONE]);
    const iso = (time: string, day = TODAY) => new Date(cairo(time, day)).toISOString();
    const id = openRecall(w.db, w.controller, {
      title: "Tablets that do not dissolve", details: "Twelve-month stability: 61 per cent against 80.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, type: "voluntary", source: "stability", sourceRef: "Report 12",
      foundOn: TODAY, product: "Satocal", strength: "500 mg", form: "Tablet", pack: "30 tablets", maker: "Delta Pharma", letterRef: "", letterAt: "", startedAt: "", number: "", class: "", level: "", tellHours: "", doneDays: "",
    }, iso("10:00"));
    saveBatch(w.db, w.controller, id, null, { batch: "2611A", expiry: "06/2028", madeOn: "2026-06-01", made: "10000", released: "9900" }, iso("10:00"));
    joinTeam(w.db, w.controller, id, "pv", w.reviewer.id, iso("10:00"));
    saveHazard(w.db, w.reviewer, id, Object.fromEntries(HAZARD_KEYS.map((k) => [k, "Looked at, and written in the report."])), iso("10:00"));
    decideRecall(w.db, w.approver, id, { recall: "yes", class: "II", level: "", reason: "It may not work as it should.", ceo: "Dr. Adel Fouad", at: `${TODAY}T11:00` }, iso("11:00"));
    addCustomers(w.db, w.controller, id, { contacts: [], name: "Sato's store", kind: "store" }, iso("11:00"));
    const statement = (day: string) => all(w).filter((m) => m.kind === "recall" && m.day === day && (JSON.parse(m.work) as string[]).includes(`rc:${id}:daily`));
    await lookOnce(w.db, cairo("11:05"));
    expect(statement(TODAY)).toEqual([]);
    // Its day begins at midnight, and nobody is woken for it.
    recordStep(w.db, w.controller, id, { kind: "pv_told", customers: [], at: `${TODAY}T11:10`, ref: "", detail: "", untilOn: "", document: null }, iso("00:10", "2026-12-15"));
    await lookOnce(w.db, cairo("00:11", "2026-12-15"));
    expect(statement("2026-12-15")).toEqual([]);
    await lookOnce(w.db, cairo("09:00", "2026-12-15"));
    expect(statement("2026-12-15")).toHaveLength(1);
    recordStep(w.db, w.controller, id, { kind: "daily", customers: [], at: "2026-12-15T12:00", ref: "", detail: "", untilOn: "", document: null }, iso("12:00", "2026-12-15"));
    await lookOnce(w.db, cairo("12:01", "2026-12-15"));
    expect(statement("2026-12-15")).toHaveLength(1);
    await lookOnce(w.db, cairo("09:00", "2026-12-16"));
    expect(statement("2026-12-16")).toHaveLength(1);
  });

  it("MS-03 MS-05 an urgent message that nobody opened for two hours, with its work still waiting, is told to the administrators once, in the day, and on the phone names nobody", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [teamOf(w.dm.hr_id)]);
    const at = cairo("16:40");
    const id = told(w, at);
    await lookOnce(w.db, cairo("16:41"));
    // Whoever calls Pharmacovigilance opened theirs.
    openMessage(w.db, w.approver, of(w, w.approver)[0].id, cairo("16:43"));
    const chased = (u: User) => of(w, u).filter((m) => m.kind === "admin");
    await lookOnce(w.db, cairo("18:35"));
    expect(chased(w.admin)).toEqual([]);
    await lookOnce(w.db, cairo("18:45"));
    for (const a of [w.admin, w.admin2]) expect(chased(a), a.name).toMatchObject([{ body: "Somebody has not opened an urgent message for two hours, and the work still waits. The name is in AEGIS.", href: "/" }]);
    expect(notes(w, w.admin, "An urgent message was not opened: Mona Adel")).toHaveLength(1);
    expect(notes(w, w.admin, "An urgent message")[0].body).toBe("Mona Adel was told in Phoenix of a report that may tell of harm to a patient at 16:41 on 14 Dec 2026, has not opened it, and the work still waits. Call them, or let somebody else take the step.");
    expect(forPhoenix(w.db, cairo("18:46")).messages.filter((m) => m.hrId === "T-01")).toMatchObject([{ urgent: true }]);
    await lookOnce(w.db, cairo("18:55"));
    expect(chased(w.admin)).toHaveLength(1);
    // Done meanwhile, or in the night: nobody is called for nothing, and nobody at night.
    const second = told(w, cairo("19:00"));
    await lookOnce(w.db, cairo("19:01"));
    openMessage(w.db, w.approver, of(w, w.approver)[1].id, cairo("19:03"));
    await lookOnce(w.db, cairo("22:00"));
    expect(chased(w.admin)).toHaveLength(1);
    logComplaint(w.db, w.controller, second, logged(w, TODAY, "19:00"), new Date(cairo("22:10")).toISOString());
    openMessage(w.db, w.controller, of(w, w.controller)[0].id, cairo("22:11"));
    await lookOnce(w.db, cairo("09:10", "2026-12-15"));
    // Quality logged the second report at night and found no harm in it, so what its message was about does not wait any more.
    expect(notes(w, w.admin, "An urgent message was not opened: Mona Adel")).toHaveLength(1);
    expect(id).not.toBe(second);
  });

  it("MS-03 what was urgent while Phoenix was down is given when it is back, for two weeks, unless its work was done meanwhile", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [EVERYONE]);
    told(w, cairo("11:00"));
    await lookOnce(w.db, cairo("11:01"));
    const harm = (x: World) => of(x, x.controller).filter((m) => m.kind === "harm");
    expect(harm(w)).toHaveLength(1);
    const back = cairo("11:00", "2026-12-20");
    const given = (x: World, at: number) => forPhoenix(x.db, at).messages.filter((m) => m.hrId === "T-03").map((m) => m.path);
    // The morning's of six days ago is not given: the next one says it better.
    expect(given(w, back)).toEqual([`/m/${harm(w)[0].id}`]);
    expect(harm(w)[0].handed_at).toBe(new Date(back).toISOString());
    // Taken once, it was told: nothing is given of it six days after it was written.
    expect(given(w, back + 60_000)).toEqual([]);

    const other = await makeWorld();
    chooseWho(other.db, other.admin, [EVERYONE]);
    const done = told(other, cairo("11:00"));
    await lookOnce(other.db, cairo("11:01"));
    logComplaint(other.db, other.controller, done, logged(other, TODAY, "11:00"), new Date(cairo("12:00")).toISOString());
    expect(given(other, back)).toEqual([]);
    expect(harm(other)).toMatchObject([{ handed_at: null }]);
    // Fifteen days later nobody is told of it: what waits so long is late, and is said by the morning.
    const third = await makeWorld();
    chooseWho(third.db, third.admin, [EVERYONE]);
    told(third, cairo("11:00"));
    await lookOnce(third.db, cairo("11:01"));
    expect(given(third, cairo("11:02", "2026-12-28"))).toEqual([]);
    expect(given(third, cairo("11:00", "2026-12-28"))).toHaveLength(1);
  });
});

describe("whom they go to, and how they are doing (MS-04, MS-05)", () => {
  it("MS-04 nobody is told until a System Administrator chooses a team, and the choice is in the audit trail", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Every rep.", TODAY);
    told(w, NINE);
    expect(goesTo(w.db)).toEqual([]);
    expect(await lookOnce(w.db, NINE)).toEqual({ now: 0, morning: 0 });
    expect(forPhoenix(w.db, NINE)).toMatchObject({ people: [], messages: [] });
    expect(teams(w.db)).toEqual([{ key: "team:t-07", name: "Laila Mansour", people: 2 }]);
    expect(() => chooseWho(w.db, w.approver, [EVERYONE])).toThrow(/role does not allow/);
    expect(() => chooseWho(w.db, w.admin, ["team:t-99"])).toThrow(/not on the list/);
    expect(chooseWho(w.db, w.admin, ["team:t-07"])).toBe(3);
    expect(lastAuditOf(w.db, "Messages in Phoenix")).toMatchObject({ actor_name: "Hana Mostafa", summary: "The messages of AEGIS inside Phoenix now go to the team of Laila Mansour. Before: nobody." });
    expect(reached(w.db, [QUALITY_TEAM])).toBe(7);
    expect(reached(w.db, [EVERYONE])).toBe(10);
    await prepareMorning(w.db, NINE);
    expect(new Set(all(w).map((m) => m.user_id))).toEqual(new Set([w.rep.id, w.rep2.id]));
    // Taken back: what was prepared is not given to Phoenix any more.
    chooseWho(w.db, w.admin, []);
    expect(forPhoenix(w.db, NINE).messages).toEqual([]);
  });

  it("MS-04 a person who left is told nothing, and the page says who opens nothing", async () => {
    const w = await withTraining();
    await morning(w, NINE);
    w.db.prepare("INSERT INTO messages (user_id, kind, day, title, body, href, made_at) VALUES (?, 'harm', ?, 'AEGIS: urgent', 'A report waits for you now.', '/', ?)").run(w.rep2.id, TODAY, new Date(NINE).toISOString());
    expect(forPhoenix(w.db, NINE).messages.map((m) => m.hrId)).toEqual(["T-08", "T-09", "T-09"]);
    disableUser(w.db, actorOf(w.admin), w.rep2.id, TODAY, "Left the company.");
    // Not the message of the morning, and not even an urgent one.
    expect(forPhoenix(w.db, NINE).messages.map((m) => m.hrId)).toEqual(["T-08"]);
    notice(w.db, w.rep.id, "News", "Something new for this person.", new Date(cairo("03:00", "2026-12-15")).toISOString());
    await prepareMorning(w.db, cairo("09:00", "2026-12-15"));
    expect(howTheyGo(w.db, "2026-12-15")).toMatchObject({ days: [{ day: "2026-12-15", sent: 1, handed: 0, opened: 0 }, { day: TODAY, sent: 3, handed: 3, opened: 0 }], silent: [] });
    forPhoenix(w.db, cairo("09:05", "2026-12-15"));
    expect(howTheyGo(w.db, "2026-12-15")).toMatchObject({ days: [{ day: "2026-12-15", sent: 1, handed: 1, opened: 0 }, { day: TODAY, sent: 3, handed: 3, opened: 0 }], silent: [{ user: { name: "Ahmed Samir" }, sent: 2 }] });
    openMessage(w.db, w.rep, of(w, w.rep)[0].id);
    expect(howTheyGo(w.db, "2026-12-15").silent).toEqual([]);
  });

  it("MS-05 the administrators are told once a day when Phoenix has not read the messages for an hour", async () => {
    const w = await withTraining();
    const quiet = (u: User) => (w.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE to_user_id = ? AND subject LIKE 'Phoenix does not read%'").get(u.id) as { n: number }).n;
    forPhoenix(w.db, cairo("08:58"));
    await lookOnce(w.db, NINE);
    expect(quiet(w.admin)).toBe(0);
    await lookOnce(w.db, cairo("09:00", "2026-12-15"));
    await lookOnce(w.db, cairo("09:01", "2026-12-15"));
    expect([quiet(w.admin), quiet(w.admin2), quiet(w.approver)]).toEqual([1, 1, 0]);
    expect(todoFor(w.db, w.fresh(w.admin), "2026-12-15").find((i) => i.title.startsWith("Phoenix does not"))!.module).toBe("Staff link");
    // The morning was cut after that line was written and runs again: the line is not written again.
    w.db.exec("UPDATE phoenix_link SET prepared_on = NULL");
    await lookOnce(w.db, cairo("09:10", "2026-12-15"));
    expect(quiet(w.admin)).toBe(1);
  });

  it("MS-05 a list that cannot be read keeps nobody else from being told, and the administrators read whose it is, once a day", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Every rep.", TODAY);
    chooseWho(w.db, w.admin, [EVERYONE]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    broken.add(w.rep.id);
    told(w, cairo("02:00"));
    // At night the harm is told, and whose list failed waits for the day; it is tried again every minute.
    expect((await lookOnce(w.db, cairo("02:01"))).now).toBe(2);
    expect((await lookOnce(w.db, cairo("02:02"))).now).toBe(0);
    expect(notes(w, w.admin, "AEGIS could not read")).toEqual([]);
    for (const u of [w.controller, w.approver]) openMessage(w.db, u, of(w, u)[0].id, cairo("02:10"));
    await lookOnce(w.db, NINE);
    await lookOnce(w.db, cairo("09:01"));
    expect(of(w, w.rep2).map((m) => m.kind)).toEqual(["daily"]);
    expect(of(w, w.rep)).toEqual([]);
    for (const a of [w.admin, w.admin2]) expect(notes(w, a, "AEGIS could not read"), a.name).toMatchObject([{ body: expect.stringContaining("The work that waits for Ahmed Samir could not be read") }]);
    expect(of(w, w.admin).filter((m) => m.kind === "admin")).toHaveLength(1);
    expect(of(w, w.admin).find((m) => m.kind === "admin")!.body).not.toContain("Ahmed");
    broken.clear();
    told(w, cairo("10:00"), { title: "A second report" });
    await lookOnce(w.db, cairo("10:01"));
    expect(w.db.prepare("SELECT looked_on FROM phoenix_link").get()).toEqual({ looked_on: TODAY });
    vi.restoreAllMocks();
  });

  it("MS-05 AEGIS says when it last looked, chosen or not, so that Phoenix knows when it answers and has stopped looking", async () => {
    const w = await makeWorld();
    const said = (at: number) => forPhoenix(w.db, at).lookedAt;
    expect(said(NINE)).toBeNull();
    await lookOnce(w.db, NINE);
    expect(said(NINE + 1000)).toBe(new Date(NINE).toISOString());
    // Not written every minute: once in four.
    await lookOnce(w.db, cairo("09:02"));
    expect(said(cairo("09:02"))).toBe(new Date(NINE).toISOString());
    await lookOnce(w.db, cairo("09:04"));
    expect(said(cairo("09:04"))).toBe(new Date(cairo("09:04")).toISOString());
  });

  it("MS-01 the clock looks once at a time, and a look that failed is written down and tried again", async () => {
    const w = await withTraining();
    const log = { log: vi.fn(), error: vi.fn() };
    let down = true;
    const look = messageClock(() => {
      if (down) throw new Error("the disk is full");
      return w.db;
    }, log);
    await look(NINE);
    expect(log.error).toHaveBeenCalledTimes(1);
    down = false;
    await Promise.all([look(NINE), look(NINE)]);
    expect(all(w)).toHaveLength(2);
    expect(log.log).toHaveBeenCalledWith("Messages: 2 prepared for the morning.");
  });
});

describe("reading them in Phoenix, and opening one (MS-01)", () => {
  it("MS-01 AC-06 only Phoenix reads them, with its own token, and is given no name, no document and no address outside AEGIS", async () => {
    const w = await withTraining();
    await prepareMorning(w.db, NINE);
    signedIn.store = w.db;
    const { GET } = await import("../app/api/phoenix/messages/route.ts");
    const ask = (authorization?: string) => GET(new Request("http://localhost:3200/api/phoenix/messages", authorization ? { headers: { authorization } } : {}));
    const token = "a-token-of-the-tests-0123456789-abcdef";
    vi.stubEnv("AEGIS_MESSAGES_TOKEN", "");
    expect(ask(`Bearer ${token}`).status).toBe(401);
    // A short token is as good as none.
    vi.stubEnv("AEGIS_MESSAGES_TOKEN", "short-token-of-tests-1");
    expect(ask("Bearer short-token-of-tests-1").status).toBe(401);
    vi.stubEnv("AEGIS_MESSAGES_TOKEN", token);
    for (const wrong of [undefined, token, `Bearer ${token}x`, `bearer ${token}`, "Bearer "]) expect(ask(wrong).status, wrong).toBe(401);
    vi.setSystemTime(NINE + 60_000);
    const answer = ask(`Bearer ${token}`);
    expect([answer.status, answer.headers.get("cache-control")]).toEqual([200, "no-store"]);
    const said = (await answer.json()) as ReturnType<typeof forPhoenix>;
    expect(said.people.sort((a, b) => a.hrId.localeCompare(b.hrId))).toEqual(["T-07", "T-08", "T-09"].map((hrId) => ({ hrId, signsIn: false, mayChoose: true })));
    expect(said.messages.map((m) => [m.hrId, m.urgent, m.path])).toEqual([["T-08", false, "/m/1"], ["T-09", false, "/m/2"]]);
    expect(said.admins).toEqual(["T-01", "T-02"]);
    expect(JSON.stringify(said)).not.toMatch(/Ahmed|Rania|Laila|QAS|example\.test/);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("MS-01 a message leads to the one thing it is about; someone else's leads Home; and what was told is never changed", async () => {
    const w = await withTraining();
    await prepareMorning(w.db, NINE);
    const [mine] = of(w, w.rep);
    expect(openMessage(w.db, w.rep2, mine.id)).toBeNull();
    expect(openMessage(w.db, w.rep, 999)).toBeNull();
    expect(of(w, w.rep)[0].opened_at).toBeNull();
    expect(openMessage(w.db, w.rep, mine.id, NINE + 1000)).toBe(mine.href);
    openMessage(w.db, w.rep, mine.id, NINE + 9000);
    expect(of(w, w.rep)[0].opened_at).toBe(new Date(NINE + 1000).toISOString());
    // Opened, it is not given again.
    expect(forPhoenix(w.db, NINE + 9000).messages.map((m) => m.hrId)).toEqual(["T-09"]);
    expect(forPhoenix(w.db, NINE + 49 * 3_600_000).messages).toEqual([]);
    for (const sql of ["UPDATE messages SET body = 'Another thing'", "UPDATE messages SET opened_at = NULL", "UPDATE messages SET user_id = 1 WHERE opened_at IS NULL"]) expect(() => w.db.exec(sql), sql).toThrow(/never changed/);
    expect(() => w.db.exec("DELETE FROM messages")).toThrow(/never deleted/);
    for (const href of ["https://evil.example/", "//evil.example", "/\\evil.example"]) expect(() => w.db.prepare("INSERT INTO messages (user_id, kind, day, title, body, href, made_at) VALUES (1, 'harm', '2026-12-14', 'AEGIS', 'Something', ?, 'x')").run(href), href).toThrow(/CHECK/);
  });

  it("MS-01 AC-06 opened from Phoenix, it goes on without a second sign-in, or asks for one and comes back", async () => {
    const w = await withTraining();
    await prepareMorning(w.db, NINE);
    signedIn.store = w.db;
    const { GET } = await import("../app/m/[id]/route.ts");
    const open = async (path: string) => {
      const id = /^\/m\/([^?]+)/.exec(path)![1];
      try {
        const r = await GET(new Request(`http://localhost:3200${path}`), { params: Promise.resolve({ id }) });
        return { status: r.status, body: await r.text(), to: null };
      } catch (error) {
        return { status: 307, body: "", to: String((error as { digest?: string }).digest).split(";")[2] };
      }
    };
    const [mine] = of(w, w.rep);
    signedIn.user = null;
    // A click in another site brings no session: AEGIS asks once more from its own page before it says "sign in".
    expect((await open(`/m/${mine.id}`)).body).toContain(`content="0;url=/m/${mine.id}?here=1"`);
    expect((await open(`/m/${mine.id}?here=1`)).to).toBe(`/sign-in?open=${encodeURIComponent(`/m/${mine.id}`)}`);
    expect(returnPath(`/m/${mine.id}`)).toBe(`/m/${mine.id}`);
    for (const bad of ["/m/0", "/m/1/x", "/m/1?then=https://evil.example", "/m/x"]) expect(returnPath(bad), bad).toBeNull();
    signedIn.user = w.fresh(w.rep);
    expect((await open(`/m/${mine.id}?here=1`)).to).toBe(mine.href);
    signedIn.user = w.fresh(w.rep2);
    expect((await open(`/m/${mine.id}`)).to).toBe("/");
    expect((await open("/m/x%22%3E%3Cscript%3E")).to).toBe("/");
  });

  it("MS-02 TR-07 what was done is not told, and a message read late still leads somewhere", async () => {
    const w = await withTraining();
    for (const u of [w.rep, w.rep2]) await givePassword(w, u);
    await confirmRead(w.db, w.fresh(w.rep2), trainingOf(w.db, w.rep2.id)[0].id, PASSWORD);
    await prepareMorning(w.db, NINE);
    expect(of(w, w.rep)[0].body).toContain("وثيقة واحدة");
    // The set-up of the password is news of this person; what they signed is not asked again.
    for (const m of of(w, w.rep2)) expect(m.body).not.toContain("وثيقة واحدة");
  });
});

