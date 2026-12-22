import { describe, expect, it, vi } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { classify, openComplaint } from "../src/lib/complaint-work.ts";
import { chooseWho, EVERYONE, forPhoenix, goesTo, howTheyGo, lookOnce, morningText, openMessage, prepareMorning, QUALITY_TEAM, reached, teamOf, teams, tellNow, type Message } from "../src/lib/messages.ts";
import { notice } from "../src/lib/notices.ts";
import { openRecall } from "../src/lib/recall-work.ts";
import type { Db } from "../src/lib/store/db.ts";
import { addDays, cairoDay, cairoMinute, isWorkingDay } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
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

/** An hour in Cairo, in winter: two hours ahead of UTC. */
const cairo = (time: string, day = TODAY) => Date.parse(`${day}T${time}:00.000+02:00`);
const NINE = cairo("09:00");
const all = (w: World) => w.db.prepare("SELECT * FROM messages ORDER BY id").all() as Message[];
const of = (w: World, u: User) => all(w).filter((m) => m.user_id === u.id);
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

describe("one message in the morning, and only when there is something to say (MS-01, MS-02)", () => {
  it("MS-02 a person is told once of what waits for them, once more when its day is near, and never the same thing twice", async () => {
    const w = await withTraining();
    expect(await lookOnce(w.db, NINE)).toEqual({ now: 0, morning: 2 });
    expect(of(w, w.rep)).toHaveLength(1);
    expect(of(w, w.rep)[0]).toMatchObject({ kind: "daily", day: TODAY, title: "AEGIS", opened_at: null });
    // The rest of the day, and the mornings after it, say nothing: nothing is new.
    expect(await lookOnce(w.db, cairo("09:01"))).toEqual({ now: 0, morning: 0 });
    expect(await prepareMorning(w.db, cairo("11:00"))).toBe(0);
    for (let day = nextMorning(TODAY); day < cairo("09:00", "2027-01-08"); day = nextMorning(cairoDay(day))) expect(await prepareMorning(w.db, day), cairoDay(day)).toBe(0);
    // Due on 13 January: three days before it they are told once more, and not again.
    const [item] = trainingOf(w.db, w.rep.id);
    expect(item.due_on).toBe("2027-01-13");
    expect(await prepareMorning(w.db, cairo("09:00", "2027-01-10"))).toBe(2);
    expect(await prepareMorning(w.db, cairo("09:00", "2027-01-11"))).toBe(0);
    // Something new comes: told on the next working morning, with everything that waits counted.
    const { document } = effectiveDocument(w, { title: "Field coaching" });
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Every rep is coached.", "2027-01-11");
    expect(await prepareMorning(w.db, cairo("09:00", "2027-01-12"))).toBe(2);
    expect(of(w, w.rep).map((m) => m.day)).toEqual([TODAY, "2027-01-10", "2027-01-12"]);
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
    await prepareMorning(w.db, cairo("10:30"));
    const late = nextMorning(addDays(TODAY, 6));
    const holder = [w.controller, w.approver, w.admin, w.admin2].find((u) => todoFor(w.db, w.fresh(u), cairoDay(late)).some((i) => i.key.startsWith(`cp:${id}:`) && i.group === "incoming"))!;
    await prepareMorning(w.db, late);
    const others = all(w).filter((m) => m.day === cairoDay(late) && /with others/.test(m.body));
    expect(others).toHaveLength(1);
    expect(others[0].user_id).not.toBe(holder.id);
    expect(others[0].body).toContain("1 piece of work with others is late, and you can give it to someone else.");
    await prepareMorning(w.db, nextMorning(cairoDay(late)));
    expect(all(w).filter((m) => /with others/.test(m.body))).toHaveLength(1);
  });

  it("MS-02 what AEGIS told a person on their Home is in the message of the next morning, for three days and not after", async () => {
    const w = await withTraining();
    await prepareMorning(w.db, NINE);
    notice(w.db, w.dm.id, "Staff changes, 2026-12-15", "Nour Hassan joined as Medical Representative. Training given: 1.", new Date(cairo("03:00", "2026-12-15")).toISOString());
    await prepareMorning(w.db, cairo("09:00", "2026-12-15"));
    expect(of(w, w.dm).map((m) => m.body)).toEqual(["هناك تغيير في الموظفين."]);
    // Old news is on Home, and is not told as if it were new.
    notice(w.db, w.rep.id, "Something of last month", "It is on Home.", new Date(cairo("03:00", "2026-11-15")).toISOString());
    await prepareMorning(w.db, cairo("09:00", "2026-12-16"));
    expect(of(w, w.rep)).toHaveLength(1);
  });
});

describe("what never waits for the morning (MS-03)", () => {
  it("MS-03 harm to a patient reaches whoever has it in the minute it is told, at night, whoever the messages go to, once", async () => {
    const w = await makeWorld();
    chooseWho(w.db, w.admin, [teamOf(w.dm.hr_id)]);
    const night = cairo("23:40");
    await lookOnce(w.db, night);
    told(w, night);
    expect(await lookOnce(w.db, cairo("23:41"))).toEqual({ now: 1, morning: 0 });
    // It is with the document controller, who is not one of the team the messages go to.
    expect(all(w).map((m) => [m.user_id, m.kind, m.title, m.body])).toEqual([[w.controller.id, "harm", "AEGIS: urgent", "A report that may tell of harm to a patient waits for you now."]]);
    expect(forPhoenix(w.db, cairo("23:42")).messages).toMatchObject([{ hrId: "T-03", urgent: true, path: "/m/1" }]);
    expect(await lookOnce(w.db, cairo("23:43"))).toEqual({ now: 0, morning: 0 });
    // The morning does not say it again.
    chooseWho(w.db, w.admin, [EVERYONE]);
    await lookOnce(w.db, cairo("09:00", "2026-12-15"));
    expect(of(w, w.controller).map((m) => m.kind)).toEqual(["harm"]);
    expect(lastAuditOf(w.db, "Told at once")).toMatchObject({ summary: expect.stringContaining("Mona Adel will read in Phoenix") });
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
    const { logComplaint } = await import("../src/lib/complaint-work.ts");
    const input = { title: "Two strengths in one pack", details: "Seen at the pharmacy.", ownRef: "", ownerId: w.controller.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000", product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "In Giza", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: cairoMinute(new Date(cairo("10:00", "2026-12-03")).toISOString()), receiverId: w.rep.id, passedAt: cairoMinute(new Date(cairo("10:00", "2026-12-03")).toISOString()), number: "" } as Parameters<typeof logComplaint>[3];
    logComplaint(w.db, w.controller, id, input, at);
    classify(w.db, w.approver, id, { defect: "broken", class: "moderate", reason: "Wrong dose is possible.", hold: "no", authority: "yes", authorityWhy: "", at: cairoMinute(at) }, at);
    const due = [w.controller, w.approver].flatMap((u) => todoFor(w.db, u, "2026-12-04")).find((i) => /to the Authority/.test(i.detail))!.due!;
    expect(isWorkingDay(due)).toBe(false);
    await tellNow(w.db, cairo("10:00", addDays(due, -1)));
    expect(all(w).filter((m) => m.kind === "authority")).toEqual([]);
    expect((await lookOnce(w.db, cairo("08:00", due))).now).toBe(0);
    expect(await lookOnce(w.db, cairo("09:00", due))).toEqual({ now: 1, morning: 0 });
    expect(all(w).filter((m) => m.kind === "authority")).toMatchObject([{ day: due, body: "Today is the last day for what goes to the Authority." }]);
    expect(await lookOnce(w.db, cairo("09:05", due))).toEqual({ now: 0, morning: 0 });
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
    await prepareMorning(w.db, NINE);
    disableUser(w.db, actorOf(w.admin), w.rep2.id, TODAY, "Left the company.");
    expect(forPhoenix(w.db, NINE).messages.map((m) => m.hrId)).toEqual(["T-08"]);
    notice(w.db, w.rep.id, "News", "Something new for this person.", new Date(cairo("03:00", "2026-12-15")).toISOString());
    await prepareMorning(w.db, cairo("09:00", "2026-12-15"));
    expect(howTheyGo(w.db, "2026-12-15")).toMatchObject({ days: [{ day: "2026-12-15", sent: 1, opened: 0 }, { day: TODAY, sent: 2, opened: 0 }], silent: [{ user: { name: "Ahmed Samir" }, sent: 2 }] });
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

