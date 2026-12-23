import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { runEffectiveSwitch } from "../src/lib/effect-day.ts";
import { randomBytes, scryptSync } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AegisError, SYSTEM } from "../src/lib/audit.ts";
import { DUMMY_HASH, MAX_HASHES_AT_ONCE, needsRehash, peakHashes, verifyPassword } from "../src/lib/auth/password.ts";
import { codeAt, matchStep } from "../src/lib/auth/totp.ts";
import { attachDraftFile, canSeeIssue, createDocument, getIssue, openRevision, recordApproval, recordReview, reviewsOf, sendForReview } from "../src/lib/documents.ts";
import { noticesFor } from "../src/lib/notices.ts";
import { publicMessage } from "../src/lib/errors.ts";
import { nameDelegate } from "../src/lib/release-work.ts";
import { canWriteSop } from "../src/lib/sop-text.ts";
import { addToMatrix, canSeeRecordOf } from "../src/lib/training.ts";
import { countOf } from "../src/lib/words.ts";
import {
  accessReport, actorOf, bootstrapAdmin, can, changeJobTitle, changeOwnPassword, checkSetupCode, createSession, createUser, disableUser, enableUser, getUser,
  grantRole, issueSetupCode, LOCK_AFTER, reportExpiredSetupCodes, revokeRole, sessionUser, setPasswordWithCode, signIn, startEnrolment, systemAdminCount, unlockUser,
} from "../src/lib/users.ts";
import { openDb } from "../src/lib/store/db.ts";
import { approve, auditActions, documentInReview, effectiveDocument, givePassword, lastAudit, makeWorld, PASSWORD, storePdf, TODAY, type World } from "./helpers.ts";

afterEach(() => {
  delete process.env.AEGIS_BUILDER_HR_ID;
});

/** The audit records of one action, oldest first. */
function recordsOf(w: World, action: string) {
  return w.db.prepare("SELECT entity_ref, summary, before_json, after_json, reason FROM audit_events WHERE action = ? ORDER BY seq").all(action) as {
    entity_ref: string; summary: string; before_json: string | null; after_json: string | null; reason: string | null;
  }[];
}

const storedHash = (w: World, userId: number) => (w.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(userId) as { password_hash: string }).password_hash;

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
    w.db.prepare("UPDATE users SET password_hash = NULL WHERE id = ?").run(w.controller.id); // no password yet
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

  it("AC-05 an account whose password was never set is not locked by wrong sign-ins, and each is recorded", async () => {
    const w = await makeWorld();
    for (let i = 0; i < LOCK_AFTER + 2; i += 1) expect(await signIn(w.db, "T-08", "a guess of somebody")).toEqual({ ok: false, message: "That HR id or password is not right." });
    expect(getUser(w.db, w.rep.id)).toMatchObject({ locked: 0, failed_attempts: 0 });
    expect(lastAudit(w.db)).toMatchObject({ action: "Failed sign-in", entity: "user", summary: "Sign-in refused: Ahmed Samir has not set a password yet." });
  });

  it("AC-04 AC-17 the first role that approves, controls or administers ends the password chosen without an authenticator, with its sessions; a second one does not", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    const session = createSession(w.db, w.rep.id, "full");
    grantRole(w.db, w.admin, w.rep.id, "reviewer", "Reviews field SOPs.");
    expect(sessionUser(w.db, session)?.id).toBe(w.rep.id);
    grantRole(w.db, w.admin, w.rep.id, "document_controller", "Joins Document Control.");
    expect(sessionUser(w.db, session)).toBeNull();
    expect(getUser(w.db, w.rep.id)!.has_password).toBeFalsy();
    expect(lastAudit(w.db)).toMatchObject({ action: "Role granted", summary: "Document Controller given to Ahmed Samir. Their password was ended: they set a new one with a set-up code and an authenticator." });
    expect((await signIn(w.db, "T-08", PASSWORD)).ok).toBe(false);
    // Set again with the authenticator, it stays when another such role comes.
    await givePassword(w, w.fresh(w.rep));
    grantRole(w.db, w.admin, w.rep.id, "quality_approver", "Approves as well.");
    expect((await signIn(w.db, "T-08", PASSWORD)).ok).toBe(true);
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

  it("AC-07 AC-08 a System Administrator holds every right of Document Control and Quality except approving, and printed copies stay with Document Control", async () => {
    const w = await makeWorld();
    for (const right of ["manageDocuments", "manageTraining", "readTraining", "manageIssues", "seeOverdue", "manageUsers", "runOperations"] as const) expect(can(w.admin, right), right).toBe(true);
    for (const right of ["approveQuality", "reviewAudit", "manageSettings", "manageCopies", "takeBackCopies"] as const) expect(can(w.admin, right), right).toBe(false);

    // The administrator creates a document and writes its draft, as Document Control does (DC-19, DC-26).
    const { document, issue } = createDocument(w.db, w.admin, { type: "SOP", department: "QA", title: "Written by the administrator", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01-2026-099" });
    expect(canWriteSop(w.db, w.admin, issue.id)).toBe(true);
    addToMatrix(w.db, w.admin, "Medical Representative", document.id, "The administrator runs training too.");
    // Whoever runs training opens the record of whom it is for; a colleague still opens nobody's but their own.
    expect([w.admin, w.controller, w.approver, w.inspector, w.dm, w.rep].map((u) => canSeeRecordOf(w.db, u, w.rep))).toEqual([true, true, true, true, true, true]);
    expect([w.rep2, w.reviewer].map((u) => canSeeRecordOf(w.db, u, w.rep))).toEqual([false, false]);

    // Never as the approver: the approver holds the Quality Approver role, which an administrator never holds.
    const review = documentInReview(w);
    expect(() => recordApproval(w.db, w.controller, review.issue.id, { approverId: w.admin.id, approvedOn: "2026-12-10", scanHash: storePdf(w, "scan"), effectiveDate: TODAY }, TODAY)).toThrow(/Quality Approver/);
    expect(() => grantRole(w.db, w.admin2, w.admin.id, "quality_approver", "Trying.")).toThrow(/cannot also be/);
    // Nor as the QA delegate who decides batches in the QA Manager's place (RL-06).
    expect(() => nameDelegate(w.db, w.approver, w.admin2.id, "Letter QA-2026-07, signed by the QA Manager.")).toThrow(/never a System Administrator/);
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
  it("AC-09 a locked System Administrator does not count toward the two that must remain", async () => {
    const w = await makeWorld();
    const third = createUser(w.db, actorOf(w.admin), { hrId: "T-60", name: "Nadia Farouk", jobTitle: "IT Officer" }, "Second IT officer joined.");
    grantRole(w.db, w.admin, third.id, "system_admin", "Third administrator before a handover.");
    expect(systemAdminCount(w.db)).toBe(3);
    w.db.prepare("UPDATE users SET locked = 1 WHERE id = ?").run(w.admin2.id); // five wrong passwords, say
    expect(systemAdminCount(w.db)).toBe(2);
    expect(() => revokeRole(w.db, w.admin, third.id, "system_admin", "Handover done.")).toThrow(/two System Administrators/);
    expect(() => disableUser(w.db, actorOf(w.admin), third.id, null, "Left the company.")).toThrow(/two System Administrators/);
    expect(getUser(w.db, third.id)).toMatchObject({ status: "active", roles: expect.arrayContaining(["system_admin"]) });
    unlockUser(w.db, w.admin, w.admin2.id, "Identity confirmed in person.");
    revokeRole(w.db, w.admin, third.id, "system_admin", "Handover done.");
    expect(getUser(w.db, third.id)!.roles).not.toContain("system_admin");
  });

  it("NF-05 AC-05 only the right password learns that an account is disabled or locked, and every refusal is recorded", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    await givePassword(w, w.rep2);
    w.db.prepare("UPDATE users SET locked = 1 WHERE id = ?").run(w.rep.id);
    disableUser(w.db, actorOf(w.admin), w.rep2.id, null, "Left the company.");
    const generic = await signIn(w.db, "NOBODY", PASSWORD);
    expect(generic).toEqual({ ok: false, message: "That HR id or password is not right." });
    expect(await signIn(w.db, "T-08", "a wrong passphrase 2026")).toEqual(generic); // locked, wrong password
    expect(await signIn(w.db, "T-09", "a wrong passphrase 2026")).toEqual(generic); // disabled, wrong password
    expect(await signIn(w.db, "T-08", PASSWORD)).toEqual({ ok: false, message: "This account is locked. Ask a System Administrator to unlock it." });
    expect(await signIn(w.db, "T-09", PASSWORD)).toEqual({ ok: false, message: "This account is disabled." });
    expect(recordsOf(w, "Failed sign-in").map((r) => r.summary)).toEqual([
      "Sign-in refused: unknown account.",
      "Sign-in refused: the account of Ahmed Samir is locked (and the password was wrong).",
      "Sign-in refused: the account of Rania Fathy is disabled (and the password was wrong).",
      "Sign-in refused: the account of Ahmed Samir is locked.",
      "Sign-in refused: the account of Rania Fathy is disabled.",
    ]);
  });

  it("AC-03 AC-05 five wrong set-up codes in a row lock the account, which then takes no code; unlocked, the same code works, and a new code starts the count again", async () => {
    const w = await makeWorld();
    const t0 = Date.parse("2026-12-14T08:00:00Z");
    const code = issueSetupCode(w.db, w.admin, w.rep.id, t0);
    const wrong = "WRNG-CODE-0000";
    for (let i = 1; i < LOCK_AFTER; i += 1) {
      expect(() => checkSetupCode(w.db, "T-08", wrong, t0)).toThrow(/do not match/);
      expect(w.fresh(w.rep)).toMatchObject({ failed_attempts: i, locked: 0 });
    }
    expect(checkSetupCode(w.db, "T-08", code, t0).user.name).toBe("Ahmed Samir"); // four wrong: the right one still works
    await expect(setPasswordWithCode(w.db, "T-08", wrong, PASSWORD, t0)).rejects.toThrow(/do not match/); // the fifth
    expect(w.fresh(w.rep)).toMatchObject({ failed_attempts: LOCK_AFTER, locked: 1 });
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM setup_codes WHERE user_id = ?").get(w.rep.id)).toEqual({ n: 1 }); // kept
    expect(() => checkSetupCode(w.db, "T-08", code, t0)).toThrow(/do not match/); // locked: not even the right code works
    expect(w.fresh(w.rep)).toMatchObject({ failed_attempts: LOCK_AFTER, locked: 1 }); // and guessing counts no further
    expect(recordsOf(w, "Set-up code refused").at(-1)!.summary).toBe("Set-up code refused for Ahmed Samir: the account is locked.");
    expect(recordsOf(w, "Account locked").map((r) => r.summary)).toEqual([`The account of Ahmed Samir was locked after ${LOCK_AFTER} wrong codes or passwords in a row. Its set-up code works again once the account is unlocked.`]);
    unlockUser(w.db, w.admin, w.rep.id, "Identity confirmed in person.");
    expect(checkSetupCode(w.db, "T-08", code, t0).user.name).toBe("Ahmed Samir"); // unlocked: the same code works again
    const fresh = issueSetupCode(w.db, w.admin, w.rep.id, t0);
    expect(() => checkSetupCode(w.db, "T-08", wrong, t0)).toThrow(/do not match/);
    expect(w.fresh(w.rep)).toMatchObject({ failed_attempts: 1, locked: 0 });
    await setPasswordWithCode(w.db, "T-08", fresh, PASSWORD, t0);
    expect(w.fresh(w.rep)).toMatchObject({ failed_attempts: 0, locked: 0, has_password: 1 });
    // Four wrong passwords since: a code handed over in person starts the count again, so one slip does not withdraw it.
    w.db.prepare("UPDATE users SET failed_attempts = 4 WHERE id = ?").run(w.rep.id);
    issueSetupCode(w.db, w.admin, w.rep.id, t0);
    expect(() => checkSetupCode(w.db, "T-08", wrong, t0)).toThrow(/do not match/);
    expect(w.fresh(w.rep)).toMatchObject({ failed_attempts: 1, locked: 0 });
  });

  it("AC-06 a session ends after 12 hours however active it is", async () => {
    const w = await makeWorld();
    const t0 = Date.parse("2026-12-14T06:00:00Z");
    const token = createSession(w.db, w.rep.id, "full", t0);
    let t = t0;
    for (; t <= t0 + 12 * 3_600_000; t += 10 * 60_000) expect(sessionUser(w.db, token, t)?.name).toBe("Ahmed Samir"); // busy all day
    expect(sessionUser(w.db, token, t0 + 12 * 3_600_000 + 60_000)).toBeNull();
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(w.rep.id)).toEqual({ n: 0 });
  });

  it("AC-09 AC-10 a disabled account loses every role but Employee, each removal recorded, and turning it on again gives none back", async () => {
    const w = await makeWorld();
    grantRole(w.db, w.admin, w.controller.id, "reviewer", "Reviews QA SOPs.");
    disableUser(w.db, actorOf(w.admin), w.controller.id, "2026-12-14", "Left the company.");
    expect(getUser(w.db, w.controller.id)).toMatchObject({ status: "disabled", roles: ["employee"] });
    expect(recordsOf(w, "Role removed").map((r) => [r.entity_ref, r.summary, JSON.parse(r.before_json!), JSON.parse(r.after_json!), r.reason])).toEqual([
      ["Mona Adel", "Document Controller removed from Mona Adel with the account.", { roles: ["document_controller", "employee", "reviewer"] }, { roles: ["employee", "reviewer"] }, "Left the company."],
      ["Mona Adel", "Reviewer removed from Mona Adel with the account.", { roles: ["employee", "reviewer"] }, { roles: ["employee"] }, "Left the company."],
    ]);
    enableUser(w.db, w.admin, w.controller.id, "Came back to Quality.");
    const back = getUser(w.db, w.controller.id)!;
    expect(back).toMatchObject({ status: "active", roles: ["employee"] });
    expect(can(back, "manageDocuments")).toBe(false);
    grantRole(w.db, w.admin, w.controller.id, "document_controller", "Document Controller again from today.");
    expect(can(getUser(w.db, w.controller.id), "manageDocuments")).toBe(true);
  });

  it("AC-03 AC-05 a person changes their own password with their present one; their other sessions end and it is recorded", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    const here = createSession(w.db, w.rep.id, "full");
    const elsewhere = createSession(w.db, w.rep.id, "full");
    const other = createSession(w.db, w.rep2.id, "full");
    const NEW = "my own new passphrase 2026";
    await expect(changeOwnPassword(w.db, w.rep, "a wrong passphrase 2026", NEW, here)).rejects.toThrow("Your present password is not right. Nothing was changed.");
    expect(w.fresh(w.rep).failed_attempts).toBe(1);
    expect(lastAudit(w.db)).toMatchObject({ action: "Wrong password at signing", summary: "Wrong password for Ahmed Samir at the change of their own password (1 in a row)." });
    await expect(changeOwnPassword(w.db, w.rep, PASSWORD, "too short", here)).rejects.toThrow(/12 characters/);
    await expect(changeOwnPassword(w.db, w.rep, PASSWORD, PASSWORD, here)).rejects.toThrow(/same as the present one/);
    const before = storedHash(w, w.rep.id);
    await changeOwnPassword(w.db, w.rep, PASSWORD, NEW, here);
    expect(storedHash(w, w.rep.id)).not.toBe(before);
    expect(storedHash(w, w.rep.id)).not.toContain(NEW);
    expect(w.fresh(w.rep).failed_attempts).toBe(0);
    expect(sessionUser(w.db, here)?.name).toBe("Ahmed Samir");
    expect(sessionUser(w.db, elsewhere)).toBeNull();
    expect(sessionUser(w.db, other)?.name).toBe("Rania Fathy"); // nobody else is signed out
    expect(lastAudit(w.db)).toMatchObject({ action: "Password changed", actor_name: "Ahmed Samir", summary: "Ahmed Samir changed their own password. Every other session of theirs was ended." });
    expect(noticesFor(w.db, w.rep.id)[0]).toMatchObject({ subject: "Your AEGIS password was changed" });
    expect((await signIn(w.db, "T-08", PASSWORD)).ok).toBe(false);
    expect((await signIn(w.db, "T-08", NEW)).ok).toBe(true);
  });

  it("AC-03 passwords are hashed at today's cost, and a hash of an older cost is made again at the next good sign-in", async () => {
    const w = await makeWorld();
    await givePassword(w, w.rep);
    expect(storedHash(w, w.rep.id)).toMatch(/^scrypt\$131072\$8\$1\$/);
    expect(DUMMY_HASH).toMatch(/^scrypt\$131072\$8\$1\$/); // an unknown account costs as much as a known one
    expect(needsRehash(DUMMY_HASH)).toBe(false);
    // A hash made before release 1.21.0, with N = 16384.
    const salt = randomBytes(16);
    const old = ["scrypt", 16384, 8, 1, salt.toString("base64"), scryptSync(PASSWORD.normalize("NFKC"), salt, 64, { N: 16384, r: 8, p: 1 }).toString("base64")].join("$");
    w.db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(old, w.rep.id);
    expect(needsRehash(old)).toBe(true);
    expect((await signIn(w.db, "T-08", "a wrong passphrase 2026")).ok).toBe(false);
    expect(storedHash(w, w.rep.id)).toBe(old); // a wrong password changes nothing
    expect((await signIn(w.db, "T-08", PASSWORD)).ok).toBe(true); // the older hash still verifies
    const renewed = storedHash(w, w.rep.id);
    expect(renewed).toMatch(/^scrypt\$131072\$8\$1\$/);
    expect(await verifyPassword(PASSWORD, renewed)).toBe(true);
    expect(auditActions(w.db).slice(-2)).toEqual(["Signed in", "Password hash renewed"]);
    expect((await signIn(w.db, "T-08", PASSWORD)).ok).toBe(true);
    expect(auditActions(w.db).filter((a) => a === "Password hash renewed")).toHaveLength(1); // once only
  });

  it("AC-03 the right password still signs in when its older hash cannot be made again, and the failure is recorded", async () => {
    const w = await makeWorld();
    // A hash made under an older rule, for a password shorter than today's twelve characters: it cannot be made again.
    const short = "short-pw9";
    const salt = randomBytes(16);
    const old = ["scrypt", 16384, 8, 1, salt.toString("base64"), scryptSync(short, salt, 64, { N: 16384, r: 8, p: 1 }).toString("base64")].join("$");
    w.db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(old, w.rep.id);
    expect((await signIn(w.db, "T-08", short)).ok).toBe(true);
    expect(storedHash(w, w.rep.id)).toBe(old); // kept as it was
    expect(recordsOf(w, "Password hash not renewed").map((r) => r.summary)).toEqual(["The stored password hash of Ahmed Samir was kept as it was at sign-in: A password needs at least 12 characters."]);
    expect(auditActions(w.db)).toContain("Signed in");
  });

  it("NF-05 no more than two password hashes are made at once, however many sign-ins arrive together", async () => {
    peakHashes();
    const results = await Promise.all(Array.from({ length: 5 }, () => verifyPassword(PASSWORD, null)));
    expect(results).toEqual([false, false, false, false, false]);
    expect(MAX_HASHES_AT_ONCE).toBe(2);
    expect(peakHashes()).toBe(MAX_HASHES_AT_ONCE);
  });

  it("CM-02 DC-09 AC-07 the Inspector reads Effective and Obsolete issues only, never one in Draft, In Review or Approved", async () => {
    const w = await makeWorld();
    const canSee = (who: typeof w.inspector, issueId: number) => canSeeIssue(w.fresh(who), getIssue(w.db, issueId)!);
    const draft = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "A draft SOP", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" }).issue;
    const inReview = documentInReview(w, { title: "An SOP in review" }).issue;
    const first = effectiveDocument(w, { title: "An Effective SOP" });
    const rev = openRevision(w.db, w.controller, first.document.code, w.author.id, "Adds a step.");
    attachDraftFile(w.db, w.controller, rev.id, storePdf(w, "issue 2"));
    sendForReview(w.db, w.controller, rev.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, rev.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, rev.id));
    approve(w, rev.id, "2026-12-20", TODAY);
    expect([draft, inReview, rev].map((i) => getIssue(w.db, i.id)!.status)).toEqual(["draft", "in_review", "approved"]);
    for (const issue of [draft, inReview, rev]) {
      expect(canSee(w.inspector, issue.id)).toBe(false);
      expect(canSee(w.controller, issue.id)).toBe(true);
      expect(canSee(w.approver, issue.id)).toBe(true);
    }
    expect(canSee(w.inspector, first.issue.id)).toBe(true); // Effective
    runEffectiveSwitch(w.db, "2026-12-20");
    expect(getIssue(w.db, first.issue.id)!.status).toBe("obsolete");
    expect(canSee(w.inspector, first.issue.id)).toBe(true); // Obsolete
    expect(canSee(w.rep, first.issue.id)).toBe(false);
  });
});
