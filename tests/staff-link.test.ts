import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { applyFeed, decideHeldRead, diff, fetchFeed, parseFeed, staffReads, type Feed, type FeedPerson } from "../src/lib/staff-link.ts";
import { addToMatrix, trainingOf } from "../src/lib/training.ts";
import { actorOf, createUser, disableUser, getUser, grantRole, listUsers, userByHrId } from "../src/lib/users.ts";
import { issueCopy, recordCopyPrint } from "../src/lib/copy-work.ts";
import { headOf } from "../src/lib/staff-notices.ts";
import { auditActions, effectiveDocument, lastAuditOf, makeWorld, TODAY, type World } from "./helpers.ts";

afterEach(() => vi.unstubAllGlobals());

function feedOf(w: World, change: (people: FeedPerson[]) => FeedPerson[] = (p) => p): Feed {
  const people: FeedPerson[] = listUsers(w.db).map((u) => ({
    hrId: u.hr_id, fullName: u.name, workEmail: u.email, jobTitle: u.job_title, department: u.department, managerHrId: u.manager_hr_id,
    status: "active", joiningDate: u.joined_on ?? "2025-01-05", leavingDate: null,
  }));
  return { generatedAt: "2026-12-14T00:30:00.000Z", employees: change(people) };
}

const joiner: FeedPerson = {
  hrId: "T-20", fullName: "Nour Hassan", workEmail: "nour.hassan@example.test", jobTitle: "Medical Representative", department: "Sales",
  managerHrId: "T-07", status: "active", joiningDate: "2026-12-13", leavingDate: null,
};

describe("staff link", () => {
  it("SL-01 the feed is read one way, with its own token, and nothing is ever sent to Phoenix", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ generatedAt: "2026-12-14T00:30:00.000Z", employees: [] }), { status: 200 });
    });
    await fetchFeed("https://phoenix.example.test/api/integrations/aegis/staff", "feed-token-for-tests");
    expect(calls).toHaveLength(1);
    expect(calls[0].init.method ?? "GET").toBe("GET");
    expect(calls[0].init.body).toBeUndefined();
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer feed-token-for-tests");
    vi.stubGlobal("fetch", async () => new Response("no", { status: 401 }));
    await expect(fetchFeed("https://phoenix.example.test/x", "wrong")).rejects.toThrow(/401/);
  });

  it("SL-02 only the nine agreed fields are kept, and a malformed list is refused", () => {
    const feed = parseFeed({ generatedAt: "x", employees: [{ ...joiner, salary: 9000, nationalId: "29801010101010" }] });
    expect(Object.keys(feed.employees[0]).sort()).toEqual(["department", "fullName", "hrId", "jobTitle", "joiningDate", "leavingDate", "managerHrId", "status", "workEmail"]);
    expect(() => parseFeed({ employees: [] })).toThrow(/expected form/);
    expect(() => parseFeed({ generatedAt: "x", employees: [{ ...joiner, status: "maybe" }] })).toThrow(/status/);
    expect(() => parseFeed({ generatedAt: "x", employees: [joiner, { ...joiner, hrId: "t-20" }] })).toThrow(/twice/);
  });

  it("SL-03 each read is recorded with its time, counts and result", async () => {
    const w = await makeWorld();
    const r = applyFeed(w.db, feedOf(w, (p) => [...p, joiner]), "file", TODAY);
    expect(r).toMatchObject({ result: "applied", joiners: 1, movers: 0, leavers: 0 });
    expect(r.detail).toMatch(/ read: 1 joiner, 0 movers, 0 leavers\.$/);
    expect(applyFeed(w.db, feedOf(w), "file", TODAY)).toMatchObject({ result: "no_change" });
    expect(staffReads(w.db).map((s) => s.result)).toEqual(["no_change", "applied"]);
  });

  it("SL-04 AC-02 TR-03 a joiner gets an account, induction and the documents of the job title", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { department: "PV", title: "Handling of adverse event reports" });
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Every rep reports adverse events.", TODAY);
    applyFeed(w.db, feedOf(w, (p) => [...p, joiner]), "Phoenix", TODAY);
    const nour = userByHrId(w.db, "T-20")!;
    expect(nour).toMatchObject({ name: "Nour Hassan", status: "active", roles: ["employee"], joined_on: "2026-12-13" });
    const items = trainingOf(w.db, nour.id);
    expect(items.map((t) => [t.kind, t.due_on])).toEqual([["induction", "2027-01-12"], ["joiner", "2027-01-12"]]);
    expect(auditActions(w.db)).toEqual(expect.arrayContaining(["Account created", "Training assigned", "Staff list read"]));
  });

  it("SL-04 TR-04 a mover's change is recorded and the new title's documents are assigned", async () => {
    const w = await makeWorld();
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    const { document } = effectiveDocument(w, { title: "Field coaching" });
    addToMatrix(w.db, w.approver, "District Manager", document.id, "Managers coach.", TODAY);
    const r = applyFeed(w.db, feedOf(w, (p) => p.map((x) => (x.hrId === "T-08" ? { ...x, jobTitle: "District Manager", managerHrId: null } : x))), "Phoenix", TODAY);
    expect(r).toMatchObject({ result: "applied", movers: 1 });
    expect(getUser(w.db, w.rep.id)).toMatchObject({ job_title: "District Manager", manager_hr_id: null });
    expect(trainingOf(w.db, w.rep.id)).toHaveLength(1);
    const moved = w.db.prepare("SELECT before_json, after_json FROM audit_events WHERE action = 'Mover from the staff list'").get() as { before_json: string; after_json: string };
    expect(JSON.parse(moved.before_json).jobTitle).toBe("Medical Representative");
    expect(JSON.parse(moved.after_json).jobTitle).toBe("District Manager");
  });

  it("SL-04 AC-10 a leaver is disabled on the leaving date, not before", async () => {
    const w = await makeWorld();
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    const leaving = (date: string) => feedOf(w, (p) => p.map((x) => (x.hrId === "T-09" ? { ...x, leavingDate: date } : x)));
    expect(applyFeed(w.db, leaving("2026-12-31"), "Phoenix", TODAY)).toMatchObject({ leavers: 0 });
    expect(getUser(w.db, w.rep2.id)!.status).toBe("active");
    expect(applyFeed(w.db, leaving("2026-12-31"), "Phoenix", "2026-12-31")).toMatchObject({ result: "applied", leavers: 1 });
    expect(getUser(w.db, w.rep2.id)).toMatchObject({ status: "disabled", left_on: "2026-12-31" });
  });

  it("SL-04 someone missing from the list is a leaver with no date; a returner is never re-enabled by the link", async () => {
    const w = await makeWorld();
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    applyFeed(w.db, feedOf(w, (p) => p.filter((x) => x.hrId !== "T-09")), "Phoenix", TODAY);
    expect(getUser(w.db, w.rep2.id)).toMatchObject({ status: "disabled", left_on: null });
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY); // Rania is in the list again
    expect(getUser(w.db, w.rep2.id)!.status).toBe("disabled");
    expect(auditActions(w.db).filter((a) => a === "Returner in the staff list")).toHaveLength(1);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE subject LIKE 'Rania Fathy is back%'").get()).toEqual({ n: 2 });
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    expect(auditActions(w.db).filter((a) => a === "Returner in the staff list")).toHaveLength(1); // told once, not every night
  });

  it("SL-05 a failed or empty read changes nothing and alerts the administrators", async () => {
    const w = await makeWorld();
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    const before = listUsers(w.db).filter((u) => u.status === "active").length;
    expect(applyFeed(w.db, { generatedAt: "x", employees: [] }, "Phoenix", TODAY)).toMatchObject({ result: "failed" });
    expect(listUsers(w.db).filter((u) => u.status === "active")).toHaveLength(before);
    const alerts = w.db.prepare("SELECT u.name FROM outbox o JOIN users u ON u.id = o.to_user_id ORDER BY u.name").all();
    expect(alerts).toEqual([{ name: "Hana Mostafa" }, { name: "Tarek Selim" }]);
  });

  it("SL-05 a read that would disable more than the P-08 share is held until an administrator decides", async () => {
    const w = await makeWorld();
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    const cut = feedOf(w, (p) => p.filter((x) => !["T-08", "T-09"].includes(x.hrId)));
    const held = applyFeed(w.db, cut, "Phoenix", TODAY);
    expect(held).toMatchObject({ result: "held", leavers: 2 });
    expect(getUser(w.db, w.rep.id)!.status).toBe("active");
    expect(() => decideHeldRead(w.db, w.approver, held.readId, true, TODAY)).toThrow(/role does not allow/);
    const released = decideHeldRead(w.db, w.admin, held.readId, true, TODAY);
    expect(released).toMatchObject({ result: "applied", leavers: 2 });
    expect(getUser(w.db, w.rep.id)!.status).toBe("disabled");
    expect(staffReads(w.db)[1]).toMatchObject({ result: "released", decided_by_name: "Hana Mostafa" });
    expect(() => decideHeldRead(w.db, w.admin, held.readId, true, TODAY)).toThrow(/not waiting/);
  });

  it("SL-06 the HR id is the key: a new name keeps every earlier record", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w, { department: "PV", title: "Handling of adverse event reports" });
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Every rep reports adverse events.", TODAY);
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    const r = applyFeed(w.db, feedOf(w, (p) => p.map((x) => (x.hrId === "T-09" ? { ...x, hrId: "t-09", fullName: "Rania Fathy Ibrahim" } : x))), "Phoenix", TODAY);
    expect(r).toMatchObject({ joiners: 0, movers: 0, leavers: 0 });
    const rania = getUser(w.db, w.rep2.id)!;
    expect(rania.name).toBe("Rania Fathy Ibrahim");
    expect(trainingOf(w.db, rania.id)).toHaveLength(1);
    expect(auditActions(w.db)).toContain("Name changed from the staff list");
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("SL-04 the comparison itself reports joiners, movers and leavers without changing anything", async () => {
    const w = await makeWorld();
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    const changes = diff(w.db, feedOf(w, (p) => [...p.filter((x) => x.hrId !== "T-09").map((x) => (x.hrId === "T-08" ? { ...x, department: "Medical" } : x)), joiner]), TODAY);
    expect(changes.map((c) => c.kind).sort()).toEqual(["joiner", "leaver", "mover"]);
    expect(getUser(w.db, w.rep2.id)!.status).toBe("active");
  });
  it("AC-09 AC-10 SL-05 a leaver who is one of the last two System Administrators is held and the administrators told, while the rest of the read is applied", async () => {
    const w = await makeWorld();
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    const tarekLeaves = () => feedOf(w, (p) => [...p.map((x) => (x.hrId === "T-02" ? { ...x, status: "left" as const, leavingDate: TODAY } : x)), ...(p.some((x) => x.hrId === "T-20") ? [] : [joiner])]);
    const holds = () => staffReads(w.db).filter((r) => r.result === "held");
    const alerts = () => (w.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE to_user_id = ? AND subject = 'A leaver''s account is waiting for you: Tarek Selim'").get(w.admin.id) as { n: number }).n;

    const read = applyFeed(w.db, tarekLeaves(), "Phoenix", TODAY);
    expect(read).toMatchObject({ result: "applied", joiners: 1, leavers: 1 });
    expect(read.detail).toMatch(/1 System Administrator kept active and held for your decision\.$/);
    expect(getUser(w.db, w.admin2.id)).toMatchObject({ status: "active", roles: expect.arrayContaining(["system_admin"]) });
    expect(userByHrId(w.db, "T-20")!.status).toBe("active"); // the joiner in the same read
    expect(holds()).toHaveLength(1);
    expect(holds()[0].detail).toMatch(/^Tarek Selim is a leaver in the staff list \(left 2026-12-14\), but is a System Administrator/);
    expect(alerts()).toBe(1);
    expect(auditActions(w.db)).toContain("Leaver held");
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE to_user_id = ? AND subject LIKE 'A leaver''s account%'").get(w.admin2.id)).toEqual({ n: 0 }); // the leaver is not told
    expect(() => decideHeldRead(w.db, w.fresh(w.admin2), holds()[0].id, false, TODAY)).toThrow(/your own account/);
    expect(() => decideHeldRead(w.db, w.fresh(w.admin2), holds()[0].id, true, TODAY)).toThrow(/your own account/);
    expect(holds()).toHaveLength(1); // still waiting

    applyFeed(w.db, tarekLeaves(), "Phoenix", TODAY); // the next night
    expect(holds()).toHaveLength(1);
    expect(alerts()).toBe(1); // told once while it waits

    decideHeldRead(w.db, w.admin, holds()[0].id, false, TODAY); // discarded by another administrator: the account stays, and, still marked as left, it is held again at the next read
    expect(getUser(w.db, w.admin2.id)!.status).toBe("active");
    applyFeed(w.db, tarekLeaves(), "Phoenix", TODAY);
    expect(holds()).toHaveLength(1);
    expect(alerts()).toBe(2);

    expect(() => decideHeldRead(w.db, w.admin, holds()[0].id, true, TODAY)).toThrow(/two System Administrators/);
    expect(getUser(w.db, w.admin2.id)!.status).toBe("active");
    const nadia = createUser(w.db, actorOf(w.admin), { hrId: "T-60", name: "Nadia Farouk", jobTitle: "IT Officer" }, "Takes over from Tarek Selim.");
    grantRole(w.db, w.admin, nadia.id, "system_admin", "Takes over from Tarek Selim.");
    const heldId = holds()[0].id;
    expect(decideHeldRead(w.db, w.admin, heldId, true, TODAY)).toMatchObject({ result: "applied", leavers: 1 });
    expect(getUser(w.db, w.admin2.id)).toMatchObject({ status: "disabled", left_on: TODAY, roles: ["employee"] });
    expect(staffReads(w.db).find((r) => r.id === heldId)).toMatchObject({ result: "released", decided_by_name: "Hana Mostafa" });
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("AC-10 a leaver who is a System Administrator is disabled at once while two others can still act", async () => {
    const w = await makeWorld();
    const nadia = createUser(w.db, actorOf(w.admin), { hrId: "T-60", name: "Nadia Farouk", jobTitle: "IT Officer" }, "Third administrator.");
    grantRole(w.db, w.admin, nadia.id, "system_admin", "Third administrator.");
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    applyFeed(w.db, feedOf(w, (p) => p.map((x) => (x.hrId === "T-02" ? { ...x, status: "left" as const, leavingDate: TODAY } : x))), "Phoenix", TODAY);
    expect(getUser(w.db, w.admin2.id)).toMatchObject({ status: "disabled", roles: ["employee"] });
    expect(staffReads(w.db).filter((r) => r.result === "held")).toHaveLength(0);
  });
});

/** The company with Human Resources and Pharmacovigilance in it, each with a head and one more person. */
async function withOffices() {
  const w = await makeWorld();
  const place = (u: { id: number }, department: string, manager: string | null) => w.db.prepare("UPDATE users SET department = ?, manager_hr_id = ? WHERE id = ?").run(department, manager, u.id);
  place(w.author, "Human Resources", null);
  place(w.inspector, "Human Resources", "T-06");
  place(w.reviewer, "QPPV", "T-04");
  applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
  return w;
}
const letters = (w: World) => Object.fromEntries((w.db.prepare("SELECT u.name, o.subject, o.body FROM outbox o JOIN users u ON u.id = o.to_user_id ORDER BY o.id").all() as { name: string; subject: string; body: string }[]).map((o) => [o.name, `${o.subject}|${o.body}`]));
const clear = (w: World) => w.db.exec("DROP TRIGGER IF EXISTS outbox_no_delete; DELETE FROM outbox;");
const edit = (hrId: string, over: Partial<FeedPerson>) => (p: FeedPerson[]) => p.map((x) => (x.hrId === hrId ? { ...x, ...over } : x));

describe("who is told of a joiner, a mover and a leaver (SL-07)", () => {
  it("SL-07 the heads of Human Resources and Pharmacovigilance and the line manager are told of a joiner, in one notice each", async () => {
    const w = await withOffices();
    clear(w);
    applyFeed(w.db, feedOf(w, (p) => [...p, joiner, { ...joiner, hrId: "T-21", fullName: "Omnia Said", workEmail: null }]), "Phoenix", TODAY);
    const both = `Staff changes, ${TODAY}|Nour Hassan joined as Medical Representative. Training given: 1.\nOmnia Said joined as Medical Representative. Training given: 1.`;
    expect(letters(w)).toEqual({ "Laila Mansour": both, "Dina Lotfy": both, "Salma Hegazy": both });
    expect(lastAuditOf(w.db, "Staff changes told").summary).toBe("2 staff changes told to Laila Mansour, Dina Lotfy, Salma Hegazy.");
    expect(headOf(listUsers(w.db), "human resources")!.name).toBe("Dina Lotfy");
    // The same list read again changes nothing, so nobody is told again.
    clear(w);
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    expect(letters(w)).toEqual({});
  });

  it("SL-07 a mover is told to the old manager and the new one, and to the administrators when the person holds a role", async () => {
    const w = await withOffices();
    clear(w);
    grantRole(w.db, w.admin, w.rep.id, "reviewer", "Reviews field SOPs.");
    applyFeed(w.db, feedOf(w, edit("T-08", { jobTitle: "Regulatory Specialist", department: "Regulatory", managerHrId: "T-04" })), "Phoenix", TODAY);
    const said = letters(w);
    for (const name of ["Laila Mansour", "Youssef Kamal", "Dina Lotfy", "Salma Hegazy"]) expect(said[name], name).toContain("Ahmed Samir moved. Job: Medical Representative to Regulatory Specialist. Department: none to Regulatory. Line manager: Laila Mansour to Youssef Kamal.");
    for (const name of ["Hana Mostafa", "Tarek Selim"]) expect(said[name], name).toContain("Ahmed Samir moved and keeps these roles in AEGIS: Reviewer. Check whether the new job still needs them.");
    expect(said["Ahmed Samir"]).toBeUndefined();
    // A name written better is no move.
    clear(w);
    applyFeed(w.db, feedOf(w, edit("T-09", { fullName: "Rania M. Fathy" })), "Phoenix", TODAY);
    expect(letters(w)).toEqual({});
  });

  it("SL-07 a leaving day is told when it is written, with the printed copies the person still has, and again on the day", async () => {
    const w = await withOffices();
    const { issue } = effectiveDocument(w);
    const copy = issueCopy(w.db, w.controller, issue.id, { department: "QA", place: "Van 4", holderId: w.rep2.id });
    recordCopyPrint(w.db, w.controller, copy.id, "");
    clear(w);
    const leaving = (leavingDate: string | null) => feedOf(w, edit("T-09", { leavingDate }));
    applyFeed(w.db, leaving("2026-12-31"), "Phoenix", TODAY);
    expect(letters(w)["Laila Mansour"]).toMatch(/\|Rania Fathy leaves on 31 Dec 2026\. Printed copies to hand back: 1\.( Work still open in AEGIS: 1\.)?$/);
    // The two offices are told that they leave, and not what is in their hands.
    expect(letters(w)["Salma Hegazy"]).toBe(`Staff changes, ${TODAY}|Rania Fathy leaves on 31 Dec 2026.`);
    expect(getUser(w.db, w.rep2.id)!.status).toBe("active");
    clear(w);
    applyFeed(w.db, leaving("2026-12-31"), "Phoenix", "2026-12-15");
    expect(letters(w)).toEqual({});
    applyFeed(w.db, leaving(null), "Phoenix", "2026-12-16");
    expect(letters(w)["Laila Mansour"]).toContain("Rania Fathy is staying: the leaving day was taken back.");
    applyFeed(w.db, leaving("2026-12-31"), "Phoenix", "2026-12-17");
    clear(w);
    applyFeed(w.db, leaving("2026-12-31"), "Phoenix", "2026-12-31");
    expect(getUser(w.db, w.rep2.id)!.status).toBe("disabled");
    expect(letters(w)["Laila Mansour"]).toMatch(/^Staff changes, 2026-12-31\|Rania Fathy has left, on 31 Dec 2026\. The account is closed\. Printed copies to hand back: 1\./);
    expect(letters(w)["Dina Lotfy"]).toBe("Staff changes, 2026-12-31|Rania Fathy has left, on 31 Dec 2026. The account is closed.");
  });

  it("SL-07 when an office has nobody in AEGIS, the administrators are told that it was not told", async () => {
    const w = await makeWorld();
    applyFeed(w.db, feedOf(w), "Phoenix", TODAY);
    clear(w);
    applyFeed(w.db, feedOf(w, (p) => [...p, joiner]), "Phoenix", TODAY);
    expect(letters(w)["Hana Mostafa"]).toContain("Nobody of Human Resources or Pharmacovigilance could be told: the staff list does not show one head of that department. Tell them yourself.");
    expect(lastAuditOf(w.db, "Staff changes told").summary).toContain("Nobody of Human Resources or Pharmacovigilance could be told.");
  });

  it("SL-07 a head who left makes no heads of their team, of two the one who manages others is told, and a namesake still hears", async () => {
    const w = await withOffices();
    const head = () => headOf(listUsers(w.db), "Human Resources")?.name ?? null;
    // Two of the department have their manager outside it: the one who manages somebody there heads it.
    w.db.prepare("UPDATE users SET department = 'Human Resources' WHERE id IN (?, ?)").run(w.rep.id, w.rep2.id);
    expect(head()).toBe("Dina Lotfy");
    // Nobody there answers to the other two, and each answers to someone outside: nobody is guessed.
    w.db.prepare("UPDATE users SET department = 'Sales' WHERE id IN (?, ?)").run(w.author.id, w.inspector.id);
    expect(head()).toBeNull();
    w.db.prepare("UPDATE users SET department = NULL WHERE id IN (?, ?)").run(w.rep.id, w.rep2.id);
    w.db.prepare("UPDATE users SET department = 'Human Resources' WHERE id IN (?, ?)").run(w.author.id, w.inspector.id);
    // The head leaves. The people she managed do not become heads by it, and the administrators are told instead.
    disableUser(w.db, actorOf(w.admin), w.author.id, TODAY, "Left the company.");
    expect(head()).toBeNull();
    clear(w);
    // The new person has the name of the head of Pharmacovigilance: she is told of them all the same.
    applyFeed(w.db, feedOf(w, (p) => [...p.map((x) => (x.hrId === "T-06" ? { ...x, status: "left" as const, leavingDate: TODAY } : x)), { ...joiner, fullName: "Salma Hegazy" }]), "Phoenix", TODAY);
    expect(letters(w)["Hana Mostafa"]).toContain("Nobody of Human Resources could be told");
    const told = (w.db.prepare("SELECT body FROM outbox WHERE to_user_id = ?").all(w.reviewer.id) as { body: string }[]).map((o) => o.body).join("\n");
    expect(told).toContain("Salma Hegazy joined as Medical Representative.");
  });
});
