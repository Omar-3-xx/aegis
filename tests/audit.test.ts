import { describe, expect, it } from "vitest";
import { auditCsv, cairoDayStartUtc, recordAuditReview, searchAudit, verifyChain } from "../src/lib/audit.ts";
import { addWorkingDays, cairoDay, showTime } from "../src/lib/time.ts";
import { actorOf, disableUser, grantRole } from "../src/lib/users.ts";
import { SYSTEM } from "../src/lib/audit.ts";
import { lastAudit, makeWorld, stripProtection } from "./helpers.ts";

describe("audit trail", () => {
  it("AT-01 AT-04 a change writes one record with who, what, when, the old value, the new value and the reason", async () => {
    const w = await makeWorld();
    grantRole(w.db, w.admin, w.rep.id, "reviewer", "Reviews field SOPs from January.");
    const row = lastAudit(w.db);
    expect(row.actor_name).toBe("Hana Mostafa");
    expect(row.action).toBe("Role granted");
    expect(row.entity_ref).toBe("Ahmed Samir");
    expect(JSON.parse(String(row.before_json))).toEqual({ roles: ["employee"] });
    expect(JSON.parse(String(row.after_json))).toEqual({ roles: ["employee", "reviewer"] });
    expect(row.reason).toBe("Reviews field SOPs from January.");
    expect(String(row.at)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("AT-01 the change and its audit record are one: a refused change leaves no record", async () => {
    const w = await makeWorld();
    const before = (w.db.prepare("SELECT COUNT(*) AS n FROM audit_events").get() as { n: number }).n;
    expect(() => grantRole(w.db, w.admin, w.admin2.id, "quality_approver", "Trying to break segregation.")).toThrow();
    expect((w.db.prepare("SELECT COUNT(*) AS n FROM audit_events").get() as { n: number }).n).toBe(before);
  });

  it("AT-02 no one can change or delete an audit record, even directly in the database", async () => {
    const w = await makeWorld();
    expect(() => w.db.prepare("UPDATE audit_events SET summary = 'nothing happened' WHERE seq = 1").run()).toThrow(/never be changed/);
    expect(() => w.db.prepare("DELETE FROM audit_events WHERE seq = 1").run()).toThrow(/never be deleted/);
    expect(() => w.db.prepare("DELETE FROM audit_events").run()).toThrow(/never be deleted/);
  });

  it("AT-03 the chain verifies, and finds a record altered with the protection removed", async () => {
    const w = await makeWorld();
    const good = verifyChain(w.db);
    expect(good.ok).toBe(true);
    stripProtection(w.db);
    w.db.prepare("UPDATE audit_events SET actor_name = 'Someone Else' WHERE seq = 5").run();
    const bad = verifyChain(w.db);
    expect(bad).toMatchObject({ ok: false, brokenAt: 5 });
  });

  it("AT-03 the chain finds a deleted record, and an anchor finds records cut off the end", async () => {
    const w = await makeWorld();
    const head = verifyChain(w.db);
    if (!head.ok) throw new Error("chain should start intact");
    stripProtection(w.db);
    w.db.prepare(`DELETE FROM audit_events WHERE seq = ${head.headSeq}`).run();
    expect(verifyChain(w.db).ok).toBe(true); // a cut-off tail still chains...
    expect(verifyChain(w.db, { seq: head.headSeq, hash: head.head })).toMatchObject({ ok: false, brokenAt: head.headSeq }); // ...the anchor sees it
    w.db.prepare("DELETE FROM audit_events WHERE seq = 3").run();
    expect(verifyChain(w.db)).toMatchObject({ ok: false, brokenAt: 3 });
  });

  it("AT-04 a role change without a reason is refused", async () => {
    const w = await makeWorld();
    expect(() => grantRole(w.db, w.admin, w.rep.id, "reviewer", "")).toThrow(/reason/);
    expect(() => grantRole(w.db, w.admin, w.rep.id, "reviewer", "ok")).toThrow(/reason/);
  });

  it("AT-05 audit records stay, attributed by name, after the person who made them leaves", async () => {
    const w = await makeWorld();
    const mine = (w.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE actor_id = ?").get(w.admin2.id) as { n: number }).n;
    grantRole(w.db, w.admin2, w.rep.id, "reviewer", "Given by the second administrator.");
    disableUser(w.db, SYSTEM, w.admin2.id, "2026-12-14", "Leaver from the Phoenix staff list.");
    const rows = w.db.prepare("SELECT actor_name FROM audit_events WHERE actor_id = ?").all(w.admin2.id) as { actor_name: string }[];
    expect(rows.length).toBe(mine + 1);
    expect(rows.every((r) => r.actor_name === "Tarek Selim")).toBe(true);
  });

  it("AT-06 the trail is searched by person, record, action and period, exported, and each review is recorded", async () => {
    const w = await makeWorld();
    grantRole(w.db, w.admin, w.rep.id, "reviewer", "Reviews field SOPs from January.");
    const today = cairoDay();
    expect(searchAudit(w.db, { person: "Hana" }).length).toBeGreaterThan(0);
    expect(searchAudit(w.db, { ref: "Ahmed Samir", action: "Role granted" })).toHaveLength(1);
    expect(searchAudit(w.db, { from: today, to: today }).length).toBeGreaterThan(0);
    expect(searchAudit(w.db, { from: "2020-01-01", to: "2020-01-31" })).toHaveLength(0);
    const csv = auditCsv(searchAudit(w.db, {}), showTime);
    expect(csv.split("\r\n")[0]).toContain("Time (Cairo time)");
    expect(csv).toContain("Cairo time");
    recordAuditReview(w.db, actorOf(w.approver), "2026-12-01", "2026-12-14", "No unexplained changes found.");
    expect(w.db.prepare("SELECT outcome FROM audit_reviews").get()).toEqual({ outcome: "No unexplained changes found." });
    expect(() => w.db.prepare("UPDATE audit_reviews SET outcome = 'x'").run()).toThrow(/never be changed/);
  });

  it("AT-06 NF-05 an exported cell can never run as a spreadsheet formula", () => {
    const csv = auditCsv([{ seq: 1, at: "2026-12-14T08:00:00.000Z", actor_id: null, actor_name: "=HYPERLINK(\"x\")", action: "+1", entity: "-2", entity_ref: "@3", summary: "ok", before_json: null, after_json: null, reason: null, prev_hash: "", hash: "h" }], showTime);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"'+1"`);
    expect(csv).toContain(`"'@3"`);
  });

  it("AT-07 every record reads as a plain sentence", async () => {
    const w = await makeWorld();
    const rows = w.db.prepare("SELECT summary FROM audit_events").all() as { summary: string }[];
    for (const r of rows) expect(r.summary).toMatch(/^[A-Z].*\.$/);
  });
});

describe("time", () => {
  it("GEN-03 instants are stored in UTC and shown in Cairo time, summer time included", () => {
    expect(showTime("2026-12-14T10:00:00.000Z")).toBe("14 Dec 2026, 12:00 Cairo time");
    expect(showTime("2026-07-01T10:00:00.000Z")).toBe("01 Jul 2026, 13:00 Cairo time");
    expect(cairoDay("2026-12-13T22:30:00.000Z")).toBe("2026-12-14");
    expect(cairoDayStartUtc("2026-12-14")).toBe("2026-12-13T22:00:00.000Z");
    expect(cairoDayStartUtc("2026-07-01")).toBe("2026-06-30T21:00:00.000Z");
  });

  it("DC-06 working days run Sunday to Thursday", () => {
    expect(addWorkingDays("2026-12-10", 1)).toBe("2026-12-13"); // Thursday to Sunday
    expect(addWorkingDays("2026-12-10", 5)).toBe("2026-12-17");
    expect(addWorkingDays("2026-12-14", 5)).toBe("2026-12-21"); // Monday to the next Monday
  });
});
