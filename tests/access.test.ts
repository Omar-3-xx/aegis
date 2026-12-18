import { afterEach, describe, expect, it } from "vitest";
import { AegisError, SYSTEM } from "../src/lib/audit.ts";
import { codeAt, matchStep } from "../src/lib/auth/totp.ts";
import { createDocument, recordApproval } from "../src/lib/documents.ts";
import { publicMessage } from "../src/lib/errors.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { countOf } from "../src/lib/words.ts";
import {
  accessReport, actorOf, bootstrapAdmin, changeJobTitle, checkSetupCode, createSession, createUser, getUser, grantRole, issueSetupCode,
  reportExpiredSetupCodes, revokeRole, sessionUser, setPasswordWithCode, signIn, startEnrolment, unlockUser,
} from "../src/lib/users.ts";
import { openDb } from "../src/lib/store/db.ts";
import { auditActions, documentInReview, givePassword, lastAudit, makeWorld, PASSWORD, storePdf, TODAY } from "./helpers.ts";

afterEach(() => {
  delete process.env.AEGIS_BUILDER_HR_ID;
});

/** A six-digit code the authenticator does not show at that moment, nor in the step either side. */
function wrongCode(secret: string, now: number): string {
  for (let n = 0; ; n += 1) {
    const candidate = String(n).padStart(6, "0");
    if (matchStep(secret, candidate, now) === null) return candidate;
  }
}

describe("accounts and access", () => {
  it("AC-02 a System Administrator changes a job title only with a reason, and the change is audited", async () => {
    const w = await makeWorld();
    const person = createUser(w.db, actorOf(w.admin), { hrId: "ext-9", name: "Consultant Nine", jobTitle: "QA Manager (external Quality consultant)" }, "A consultant who is not in Phoenix.");
    expect(() => changeJobTitle(w.db, w.admin, person.id, "Quality Consultant", "")).toThrow(/reason/);
    expect(() => changeJobTitle(w.db, w.approver, person.id, "Quality Consultant", "His title is Quality Consultant.")).toThrow(AegisError);
    expect(() => changeJobTitle(w.db, w.admin, person.id, "   ", "His title is Quality Consultant.")).toThrow(/cannot be empty/);
    expect(getUser(w.db, person.id)!.job_title).toBe("QA Manager (external Quality consultant)");
    changeJobTitle(w.db, w.admin, person.id, "  Quality Consultant ", "His title is Quality Consultant.");
    expect(getUser(w.db, person.id)!.job_title).toBe("Quality Consultant");
    expect(auditActions(w.db)).toContain("Job title changed");
    const before = auditActions(w.db).length;
    changeJobTitle(w.db, w.admin, person.id, "Quality Consultant", "Saved again with the same title.");
    expect(auditActions(w.db).length).toBe(before);
  });

  it("AC-01 one personal account per person: an HR id or e-mail is never used twice", async () => {
    const w = await makeWorld();
    expect(() => createUser(w.db, actorOf(w.admin), { hrId: "t-08", name: "Copy of Ahmed", jobTitle: "Medical Representative" }, "Trying a second account.")).toThrow(/already has an account/);
    expect(() => createUser(w.db, actorOf(w.admin), { hrId: "T-99", name: "Generic", jobTitle: "Shared", email: "HANA@example.test" }, "Trying a shared address.")).toThrow(/another account/);
  });

  it("AC-02 an account made by an administrator needs a recorded reason", async () => {
    const w = await makeWorld();
    expect(() => createUser(w.db, actorOf(w.admin), { hrId: "T-50", name: "New Person", jobTitle: "Accountant" }, "")).toThrow(/reason/);
    const u = createUser(w.db, actorOf(w.admin), { hrId: "T-50", name: "New Person", jobTitle: "Accountant" }, "Consultant on a fixed contract.");
    expect(u.roles).toEqual(["employee"]);
  });

  it("AC-03 passwords are at least 12 characters, kept only as salted hashes and set with a one-time code", async () => {
    const w = await makeWorld();
    const code = issueSetupCode(w.db, w.admin, w.rep.id, Date.parse("2026-12-14T08:00:00Z"));
    await expect(setPasswordWithCode(w.db, "T-08", code, "short pass", Date.parse("2026-12-14T09:00:00Z"))).rejects.toThrow(/12 characters/);
    await expect(setPasswordWithCode(w.db, "T-08", code, PASSWORD, Date.parse("2026-12-17T09:00:00Z"))).rejects.toThrow(/expired/);
    await setPasswordWithCode(w.db, "T-08", code, PASSWORD, Date.parse("2026-12-14T09:00:00Z"));
    const row = w.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(w.rep.id) as { password_hash: string };
    expect(row.password_hash.startsWith("scrypt$")).toBe(true);
    expect(row.password_hash).not.toContain(PASSWORD);
    await expect(setPasswordWithCode(w.db, "T-08", code, PASSWORD)).rejects.toThrow(); // the code works once
    const stored = w.db.prepare("SELECT code_hash FROM setup_codes").all();
    expect(JSON.stringify(stored)).not.toContain(code.replace(/-/g, ""));
  });

  it("AC-03 every refused set-up code is recorded with why, while the person is told only that it does not match", async () => {
    const w = await makeWorld();
    const t0 = Date.parse("2026-12-14T08:00:00Z");
    const refusals = () => (w.db.prepare("SELECT entity_ref, summary FROM audit_events WHERE action = 'Set-up code refused' ORDER BY seq").all() as { entity_ref: string; summary: string }[]);
    const first = issueSetupCode(w.db, w.admin, w.rep.id, t0);
    const second = issueSetupCode(w.db, w.admin, w.rep.id, t0 + 60_000);
    const refused = /do not match/;
    expect(() => checkSetupCode(w.db, "T-08", first, t0 + 120_000)).toThrow(refused); // the older code, replaced
    expect(() => checkSetupCode(w.db, "T-08", second, Date.parse("2026-12-18T09:00:00Z"))).toThrow(refused); // expired
    expect(() => checkSetupCode(w.db, "NO-SUCH-ID", second, t0)).toThrow(refused);
    await setPasswordWithCode(w.db, "T-08", second, PASSWORD, t0 + 120_000);
    await expect(setPasswordWithCode(w.db, "T-08", second, PASSWORD, t0 + 180_000)).rejects.toThrow(refused); // already used
    const name = w.rep.name;
    expect(refusals()).toEqual([
      { entity_ref: name, summary: `Set-up code refused for ${name}: the code is not the latest one issued (a new code replaces the one before it).` },
      { entity_ref: name, summary: `Set-up code refused for ${name}: the code had expired.` },
      { entity_ref: "NO-SUCH-ID", summary: "Set-up code refused: no account has this HR id." },
      { entity_ref: name, summary: `Set-up code refused for ${name}: no set-up code is waiting (it was already used, or withdrawn).` },
    ]);
  });

  it("AC-03 a set-up code that expires unused is reported once to every System Administrator, and a new one that expires is reported again", async () => {
    const w = await makeWorld();
    const t0 = Date.parse("2026-12-14T08:00:00Z");
    const day = 86_400_000;
    const notices = () => w.db.prepare("SELECT subject, body FROM outbox WHERE to_user_id = ? AND subject LIKE 'A set-up code expired%' ORDER BY id").all(w.admin.id) as { subject: string; body: string }[];
    issueSetupCode(w.db, w.admin, w.rep.id, t0);
    await givePassword(w, w.controller, PASSWORD, t0); // a code that was used
    expect(reportExpiredSetupCodes(w.db, t0 + 2 * day)).toBe(0); // still within its 72 hours
    expect(reportExpiredSetupCodes(w.db, t0 + 4 * day)).toBe(1); // the representative's; the used code is gone
    expect(reportExpiredSetupCodes(w.db, t0 + 5 * day)).toBe(0); // once only
    const name = w.rep.name;
    expect(notices()).toEqual([{ subject: `A set-up code expired unused: ${name}`, body: expect.stringMatching(/expired on 17 Dec 2026, 10:00 Cairo time without being used\. .* has never set a password, so they cannot sign in to AEGIS\. .*under People/) }]);
    expect(lastAudit(w.db)).toMatchObject({ action: "Set-up code expired unused", entity_ref: name, actor_name: SYSTEM.name });
    issueSetupCode(w.db, w.admin, w.rep.id, t0 + 5 * day); // a new code, also left unused
    expect(reportExpiredSetupCodes(w.db, t0 + 9 * day)).toBe(1);
    expect(notices()).toHaveLength(2);
  });

  it("AC-04 privileged roles give an authenticator code when they set a new password, never at sign-in, and a code cannot be used twice", async () => {
    const w = await makeWorld();
    const t0 = Date.parse("2026-12-14T08:00:00Z");
    const hashOf = () => (w.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(w.controller.id) as { password_hash: string | null }).password_hash;

    // A role without the second factor sets its password with the set-up code alone.
    expect(checkSetupCode(w.db, "T-08", issueSetupCode(w.db, w.admin, w.rep.id, t0), t0).secondFactor).toBe("none");

    // First password of a privileged role: the authenticator is set up with it, and nothing is kept without a right code.
    const first = issueSetupCode(w.db, w.admin, w.controller.id, t0);
    expect(checkSetupCode(w.db, "T-03", first, t0).secondFactor).toBe("enrol");
    const secret = startEnrolment();
    await expect(setPasswordWithCode(w.db, "T-03", first, PASSWORD, t0)).rejects.toThrow(/authenticator code is not right/);
    await expect(setPasswordWithCode(w.db, "T-03", first, PASSWORD, t0, { code: wrongCode(secret, t0), secret })).rejects.toThrow(/authenticator code is not right/);
    expect(hashOf()).toBeNull();
    await setPasswordWithCode(w.db, "T-03", first, PASSWORD, t0, { code: codeAt(secret, t0 / 1000), secret });
    expect(w.fresh(w.controller).has_second_factor).toBe(1);

    // Signing in asks for the password only, the privileged role included: a full session at once.
    const signedIn = await signIn(w.db, "T-03", PASSWORD, t0 + 60_000);
    expect(signedIn).toEqual({ ok: true, user: expect.objectContaining({ hr_id: "T-03" }) });

    // A forgotten password: a new set-up code, and the authenticator already set up gives its code.
    const later = t0 + 10 * 60_000;
    const forgot = issueSetupCode(w.db, w.admin, w.controller.id, later);
    expect(checkSetupCode(w.db, "T-03", forgot, later).secondFactor).toBe("enter");
    const before = hashOf();
    await expect(setPasswordWithCode(w.db, "T-03", forgot, "another passphrase 2026", later)).rejects.toThrow(/authenticator code is not right/);
    expect(hashOf()).toBe(before);
    const code = codeAt(secret, later / 1000);
    await setPasswordWithCode(w.db, "T-03", forgot, "another passphrase 2026", later, { code });
    expect(hashOf()).not.toBe(before);
    const again = issueSetupCode(w.db, w.admin, w.controller.id, later);
    await expect(setPasswordWithCode(w.db, "T-03", again, "a third passphrase 2026", later, { code })).rejects.toThrow(/already used/); // replayed
    expect(auditActions(w.db)).toEqual(expect.arrayContaining(["Second factor set up", "Failed second factor", "Password set"]));
  });

  it("AC-04 AC-05 five wrong authenticator codes while setting a password lock the account and withdraw the set-up code", async () => {
    const w = await makeWorld();
    const t0 = Date.parse("2026-12-14T08:00:00Z");
    const { authenticatorKey } = await givePassword(w, w.controller, PASSWORD, t0);
    const later = t0 + 10 * 60_000;
    const code = issueSetupCode(w.db, w.admin, w.controller.id, later);
    for (let i = 0; i < 4; i += 1) {
      await expect(setPasswordWithCode(w.db, "T-03", code, "another passphrase 2026", later, { code: wrongCode(authenticatorKey!, later) })).rejects.toThrow(/not right/);
    }
    await expect(setPasswordWithCode(w.db, "T-03", code, "another passphrase 2026", later, { code: wrongCode(authenticatorKey!, later) })).rejects.toThrow(/locked/);
    await expect(setPasswordWithCode(w.db, "T-03", code, "another passphrase 2026", later, { code: codeAt(authenticatorKey!, later / 1000) })).rejects.toThrow(/do not match/);
    expect(await signIn(w.db, "T-03", PASSWORD, later)).toMatchObject({ ok: false, message: expect.stringMatching(/locked/) });
    expect(auditActions(w.db)).toContain("Account locked");
  });

  it("AC-05 five wrong passwords lock the account until an administrator unlocks it, and both are recorded", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    for (let i = 0; i < 4; i += 1) expect((await signIn(w.db, "T-08", "wrong password here")).ok).toBe(false);
    expect(await signIn(w.db, "T-08", "wrong password here")).toMatchObject({ ok: false, message: expect.stringMatching(/locked/) });
    expect(await signIn(w.db, "T-08", PASSWORD)).toMatchObject({ ok: false, message: expect.stringMatching(/locked/) });
    expect(() => unlockUser(w.db, w.controller, w.rep.id, "Asked by phone.")).toThrow(/role/);
    unlockUser(w.db, w.admin, w.rep.id, "Identity confirmed in person.");
    expect((await signIn(w.db, "T-08", PASSWORD)).ok).toBe(true);
    expect(auditActions(w.db)).toEqual(expect.arrayContaining(["Account locked", "Account unlocked", "Failed sign-in"]));
  });

  it("AC-06 a session ends after 15 minutes without activity", async () => {
    const w = await makeWorld();
    const t0 = Date.parse("2026-12-14T08:00:00Z");
    const token = createSession(w.db, w.rep.id, "full", t0);
    expect(sessionUser(w.db, token, t0 + 14 * 60_000)?.name).toBe("Ahmed Samir");
    expect(sessionUser(w.db, token, t0 + 28 * 60_000)?.name).toBe("Ahmed Samir"); // activity at 14 minutes kept it alive
    expect(sessionUser(w.db, token, t0 + 44 * 60_000)).toBeNull();
    expect(sessionUser(w.db, token, t0 + 45 * 60_000)).toBeNull(); // and it stays ended
    const half = createSession(w.db, w.controller.id, "password", t0);
    expect(sessionUser(w.db, half, t0 + 1000)).toBeNull(); // a password-only session is not a signed-in one
  });

  it("AC-07 CM-02 every action checks the role in the system itself; the Inspector can change nothing", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    const tries: [string, () => unknown][] = [
      ["create a document", () => createDocument(w.db, w.inspector, { type: "SOP", department: "QA", title: "Inspector SOP", processOwner: "QA", retention: "standard", authorId: w.inspector.id, requestRef: "x" })],
      ["record an approval", () => recordApproval(w.db, w.inspector, issue.id, { approverId: w.approver.id, approvedOn: "2026-12-10", scanHash: storePdf(w, "scan"), effectiveDate: TODAY }, TODAY)],
      ["grant a role", () => grantRole(w.db, w.inspector, w.rep.id, "reviewer", "Inspector trying.")],
      ["change the matrix", () => addToMatrix(w.db, w.inspector, "Medical Representative", issue.document_id, "Inspector trying.")],
      ["approve as a reviewer", () => recordApproval(w.db, w.reviewer, issue.id, { approverId: w.approver.id, approvedOn: "2026-12-10", scanHash: storePdf(w, "scan2"), effectiveDate: TODAY }, TODAY)],
    ];
    for (const [, attempt] of tries) expect(attempt).toThrow(/role does not allow/);
  });

  it("AC-08 the author never reviews or approves, an administrator never approves, and the builder holds only Inspector", async () => {
    const w = await makeWorld();
    expect(() => grantRole(w.db, w.admin, w.admin2.id, "quality_approver", "Trying.")).toThrow(/cannot also be/);
    expect(() => w.db.prepare("INSERT INTO user_roles (user_id, role, granted_at) VALUES (?, 'quality_approver', 'x')").run(w.admin.id)).toThrow(/cannot also be/);
    expect(() => grantRole(w.db, w.admin, w.approver.id, "system_admin", "Trying.")).toThrow(/cannot also be/);

    const { issue } = documentInReview(w, { author: w.approver });
    expect(() => recordApproval(w.db, w.controller, issue.id, { approverId: w.approver.id, approvedOn: "2026-12-10", scanHash: storePdf(w, "s"), effectiveDate: TODAY }, TODAY)).toThrow(/author/);
    expect(() => w.db.prepare("INSERT INTO reviews (issue_id, round, reviewer_id, assigned_at, due_on) VALUES (?, 9, ?, 'x', 'y')").run(issue.id, w.approver.id)).toThrow(/author/);

    process.env.AEGIS_BUILDER_HR_ID = "t-05";
    expect(() => grantRole(w.db, w.admin, w.reviewer.id, "document_controller", "Trying.")).toThrow(/builder/);
    grantRole(w.db, w.admin, w.reviewer.id, "inspector", "Read-only access for the builder, allowed by Quality.");
    expect(getUser(w.db, w.reviewer.id)!.roles).toContain("inspector");
  });

  it("AC-08 AC-09 the first administrator can be made after the staff link made everyone's account, never twice and never the builder", () => {
    const db = openDb(":memory:");
    createUser(db, SYSTEM, { hrId: "T-21", name: "Mona Saleh", jobTitle: "IT Specialist", email: null }, "Joiner from the staff link.");
    createUser(db, SYSTEM, { hrId: "T-22", name: "Sherif Adel", jobTitle: "HR Manager", email: null }, "Joiner from the staff link.");
    process.env.AEGIS_BUILDER_HR_ID = "t-22";
    expect(() => bootstrapAdmin(db, { hrId: "T-22", name: "Sherif Adel", jobTitle: "HR Manager", email: null })).toThrow(/builder/);
    const admin = bootstrapAdmin(db, { hrId: "T-21", name: "Mona Saleh", jobTitle: "IT Specialist", email: null });
    expect(admin.roles).toEqual(expect.arrayContaining(["employee", "system_admin"]));
    expect((db.prepare("SELECT COUNT(*) AS n FROM users WHERE hr_id = 'T-21'").get() as { n: number }).n).toBe(1);
    expect(() => bootstrapAdmin(db, { hrId: "T-23", name: "Another Person", jobTitle: "IT", email: null })).toThrow(/already has a System Administrator/);
    expect(auditActions(db)).toContain("Role granted");
  });

  it("AC-09 only an administrator changes roles, with a reason, and two administrators always remain", async () => {
    const w = await makeWorld();
    expect(() => grantRole(w.db, w.controller, w.rep.id, "reviewer", "Not an administrator.")).toThrow(/role does not allow/);
    expect(() => revokeRole(w.db, w.admin, w.admin2.id, "system_admin", "Leaving IT.")).toThrow(/two System Administrators/);
    const third = createUser(w.db, actorOf(w.admin), { hrId: "T-60", name: "Nadia Farouk", jobTitle: "IT Officer" }, "Second IT officer joined.");
    grantRole(w.db, w.admin, third.id, "system_admin", "Third administrator before a handover.");
    revokeRole(w.db, w.admin, w.admin2.id, "system_admin", "Handed over to Nadia Farouk.");
    expect(getUser(w.db, w.admin2.id)!.roles).not.toContain("system_admin");
  });

  it("AC-11 the access report lists every user, role, status and last sign-in", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    await signIn(w.db, "T-08", PASSWORD);
    const report = accessReport(w.db);
    expect(report).toHaveLength(10);
    const ahmed = report.find((r) => r.name === "Ahmed Samir")!;
    expect(ahmed).toMatchObject({ status: "active", roles: ["Employee"] });
    expect(ahmed.lastSignIn).toBeTruthy();
    expect(report.find((r) => r.name === "Mona Adel")!.roles).toContain("Document Controller");
  });

  it("NF-05 a count reads as plain English: 1 record, 2 records, 1 person, 40 people", () => {
    expect([countOf(1, "record"), countOf(2, "record"), countOf(0, "document")]).toEqual(["1 record", "2 records", "0 documents"]);
    expect([countOf(1, "person", "people"), countOf(40, "person", "people")]).toEqual(["1 person", "40 people"]);
  });

  it("NF-05 people see plain messages, never internal details, and a refused sign-in says nothing about the account", async () => {
    const w = await makeWorld();
    expect(publicMessage(new AegisError("Please give the date."))).toBe("Please give the date.");
    const original = console.error;
    console.error = () => {};
    try {
      expect(publicMessage(new Error("SQLITE_CONSTRAINT: UNIQUE constraint failed: users.hr_id"))).toMatch(/^Something went wrong/);
    } finally {
      console.error = original;
    }
    const unknown = await signIn(w.db, "NOBODY", PASSWORD);
    const wrong = await signIn(w.db, "T-08", PASSWORD); // has no password yet
    expect(unknown).toEqual(wrong);
    expect(auditActions(w.db).filter((a) => a === "Failed sign-in")).toHaveLength(2);
  });
});
