import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { audit, GENESIS, hashOf, recordAuditReview, SYSTEM, verifyChain, verifyChainAgainst, type AuditRow } from "../src/lib/audit.ts";
import { backup, backupAnchors } from "../src/lib/backup.ts";
import { checkOffHostAnchor } from "../src/lib/backup-copy.ts";
import { getIssue, reviewsOf } from "../src/lib/documents.ts";
import { checkSeals, lockedNow, runSealCheck, sealLocked } from "../src/lib/seals.ts";
import { addDepartment, getParam, setParam } from "../src/lib/settings.ts";
import { openDb, tx } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { actorOf, createUser, disableUser, getUser } from "../src/lib/users.ts";
import { approve, beforeSchema18, documentInReview, lastAudit, makeWorld, shapeOf, stripProtection, TODAY, type World } from "./helpers.ts";

/** Makes the next audit record fail, as a full disk or a crash between two steps would. */
function failNextAudit(w: World) {
  w.db.exec("CREATE TEMP TRIGGER audit_fails BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'The disk is full.'); END;");
}
const auditCount = (w: World) => (w.db.prepare("SELECT COUNT(*) AS n FROM audit_events").get() as { n: number }).n;
/** Who was told, by account. AT-08: both System Administrators and the Quality Approver, who is not one. */
const told = (w: World, subject: string) => (w.db.prepare("SELECT to_user_id AS id FROM outbox WHERE subject = ? ORDER BY to_user_id").all(subject) as { id: number }[]).map((r) => r.id);
const adminsAndApprover = (w: World) => [w.admin.id, w.admin2.id, w.approver.id].sort((a, b) => a - b);

/** Rewrites one audit record and recomputes every hash after it, as someone holding the database file could. */
function rebuildChainFrom(w: World, seq: number, summary: string) {
  stripProtection(w.db);
  w.db.prepare("UPDATE audit_events SET summary = ? WHERE seq = ?").run(summary, seq);
  const rows = w.db.prepare("SELECT * FROM audit_events ORDER BY seq").all() as AuditRow[];
  let prev = GENESIS;
  for (const row of rows) {
    const hash = hashOf(prev, row);
    w.db.prepare("UPDATE audit_events SET prev_hash = ?, hash = ? WHERE seq = ?").run(prev, hash, row.seq);
    prev = hash;
  }
}

describe("B1 a change and its audit record are saved together or not at all (AT-01, Part 11 11.10(e))", () => {
  it("B1 an audit record is refused outside the transaction of its change", async () => {
    const w = await makeWorld();
    expect(() => audit(w.db, SYSTEM, { action: "Loose record", entity: "test", ref: "x", summary: "Written on its own." })).toThrow(/outside the transaction of its change/);
    expect(tx(w.db, () => audit(w.db, SYSTEM, { action: "Bound record", entity: "test", ref: "x", summary: "Written with its change." })).action).toBe("Bound record");
  });

  it("B1 when the audit record cannot be written, the setting, the department, the account, its disabling and the review are not saved either", async () => {
    const w = await makeWorld();
    const before = getParam(w.db, "P-01");
    failNextAudit(w);
    expect(() => setParam(w.db, w.approver, "P-01", "7", "The reviewers asked for more time.")).toThrow(/disk is full/);
    expect(getParam(w.db, "P-01")).toBe(before);

    expect(() => addDepartment(w.db, w.approver, "ZZ", "Zeta Department", "A new department for the test.")).toThrow(/disk is full/);
    expect(w.db.prepare("SELECT 1 FROM departments WHERE code = 'ZZ'").get()).toBeUndefined();

    expect(() => createUser(w.db, actorOf(w.admin), { hrId: "T-77", name: "Nour Hassan", jobTitle: "QA Specialist" }, "Joined Quality.")).toThrow(/disk is full/);
    expect(w.db.prepare("SELECT 1 FROM users WHERE hr_id = 'T-77'").get()).toBeUndefined();

    expect(() => disableUser(w.db, actorOf(w.admin), w.rep2.id, TODAY, "Left the company.")).toThrow(/disk is full/);
    expect(getUser(w.db, w.rep2.id)!.status).toBe("active");

    expect(() => recordAuditReview(w.db, { id: w.approver.id, name: w.approver.name }, "2026-12-01", "2026-12-13", "Nothing out of the ordinary was found.")).toThrow(/disk is full/);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM audit_reviews").get()).toEqual({ n: 0 });
    w.db.exec("DROP TRIGGER temp.audit_fails");
  });
});

describe("B2 B3 the chain is checked against heads kept elsewhere (AT-03)", () => {
  it("B2 records cut off the end of the chain are found against the head of a backup", async () => {
    const w = await makeWorld();
    const m = backup(w.db, w.dataDir);
    expect(verifyChainAgainst(w.db, backupAnchors(w.dataDir))).toMatchObject({ ok: true });
    const head = m.chainHead!.seq;
    stripProtection(w.db);
    w.db.prepare("DELETE FROM audit_events WHERE seq >= ?").run(head - 1);
    // The chain alone still looks whole: what is left links up end to end.
    expect(verifyChain(w.db)).toMatchObject({ ok: true });
    expect(verifyChainAgainst(w.db, backupAnchors(w.dataDir))).toMatchObject({ ok: false, brokenAt: head, problem: expect.stringMatching(/missing, but backup .* holds them/) });
  });

  it("B3 a chain rebuilt on the host no longer reaches the head of the copy away from the host, and the System Administrators and the Quality Approver are told", async () => {
    const w = await makeWorld();
    const head = verifyChain(w.db);
    if (!head.ok) throw new Error("chain");
    const ok = checkOffHostAnchor(w.db, head.headSeq, head.head, "the laptop");
    expect(ok.ok).toBe(true);
    expect(lastAudit(w.db)).toMatchObject({ action: "Audit chain checked against the copy away from the host", entity_ref: `record ${head.headSeq}` });

    rebuildChainFrom(w, 3, "An account that was never created.");
    expect(verifyChain(w.db)).toMatchObject({ ok: true });
    const bad = checkOffHostAnchor(w.db, head.headSeq, head.head, "the laptop");
    expect(bad).toMatchObject({ ok: false, message: expect.stringMatching(/chain was rebuilt/) });
    expect(lastAudit(w.db)).toMatchObject({ action: "Audit chain differs from the copy away from the host" });
    expect(told(w, "The audit chain differs from the copy away from the host")).toEqual(adminsAndApprover(w));
    expect(() => checkOffHostAnchor(w.db, 0, "x", "the laptop")).toThrow(/record number and a SHA-256/);
  });
});

describe("B4 the seals of locked records", () => {
  it("B4 every locked record is sealed once, and a night with nothing changed finds every seal unchanged", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    approve(w, issue.id);
    const first = runSealCheck(w.db);
    expect(first).toMatch(/^0 seals checked, every one unchanged; \d+ records newly sealed$/);
    const sealed = (w.db.prepare("SELECT kind FROM record_seals").all() as { kind: string }[]).map((s) => s.kind);
    expect(sealed).toEqual(expect.arrayContaining(["issues approved", "reviews answered", "files"]));
    expect(lastAudit(w.db)).toMatchObject({ action: "Locked records sealed" });
    expect(runSealCheck(w.db)).toMatch(new RegExp(`^${sealed.length} seals checked, every one unchanged; 0 records newly sealed$`));
    expect(sealLocked(w.db)).toBe(0);
    // What the lock leaves free may still move on: the issue turned Effective without breaking its seal.
    expect(getIssue(w.db, issue.id)!.status).toBe("effective");
    expect(checkSeals(w.db)).toMatchObject({ changed: [], missing: [], forged: [] });
  });

  it("B4 an approved issue changed in the file behind AEGIS's back is found, recorded and told to the System Administrators and the Quality Approver", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    approve(w, issue.id);
    sealLocked(w.db);
    stripProtection(w.db);
    w.db.prepare("UPDATE issues SET approver_id = ? WHERE id = ?").run(w.admin.id, issue.id);
    const before = auditCount(w);
    expect(() => runSealCheck(w.db)).toThrow(/1 locked records no longer match their seals: issues \[\d+\] changed \(issues approved\)/);
    expect(auditCount(w)).toBe(before + 1);
    expect(lastAudit(w.db)).toMatchObject({ action: "Locked record changed outside AEGIS" });
    expect(told(w, "A locked record was changed outside AEGIS")).toEqual(adminsAndApprover(w));
  });

  it("B4 a sealed record deleted, and a seal rewritten to match, are both found", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    approve(w, issue.id);
    sealLocked(w.db);
    stripProtection(w.db);
    const review = reviewsOf(w.db, issue.id)[0];
    w.db.prepare("DELETE FROM reviews WHERE id = ?").run(review.id);
    expect(checkSeals(w.db).missing.map((s) => s.kind)).toEqual(["reviews answered"]);
    // Change the approver, then give the seal the new fingerprint, as someone covering their tracks would.
    w.db.prepare("UPDATE issues SET approver_id = ? WHERE id = ?").run(w.admin.id, issue.id);
    const fresh = lockedNow(w.db).find((s) => s.kind === "issues approved")!;
    w.db.prepare("UPDATE record_seals SET hash = ? WHERE kind = 'issues approved'").run(fresh.hash);
    const check = checkSeals(w.db);
    expect(check.changed).toEqual([]);
    expect(check.forged).toEqual([expect.stringMatching(/the seals of audit record \d+ do not match it/)]);
  });

  it("B4 a seal is never changed or deleted", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    approve(w, issue.id);
    sealLocked(w.db);
    expect(() => w.db.prepare("UPDATE record_seals SET hash = 'x'").run()).toThrow(/A seal is never changed/);
    expect(() => w.db.prepare("DELETE FROM record_seals").run()).toThrow(/A seal is never deleted/);
  });
});

describe("B5 an answered review is locked by the database (DC-06)", () => {
  it("B5 its answer, date and comments are never changed, even by a direct edit", async () => {
    const w = await makeWorld();
    const { issue } = documentInReview(w);
    const review = reviewsOf(w.db, issue.id)[0];
    expect(review.responded_at).not.toBeNull();
    for (const sql of ["UPDATE reviews SET outcome = 'comments', comments = 'Rewritten.' WHERE id = ?", "UPDATE reviews SET responded_at = NULL WHERE id = ?", "UPDATE reviews SET due_on = '2027-01-01' WHERE id = ?"]) {
      expect(() => w.db.prepare(sql).run(review.id)).toThrow(/A review, once answered, is never changed/);
    }
  });
});

describe("the store at schema 18", () => {
  it("B4 B5 a store of schema 17 gains the seals and the lock of an answered review, and keeps every record", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema17-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema18(SCHEMA));
    old.exec("PRAGMA user_version = 17");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    for (const [hr, name] of [["T-01", "Mona Adel"], ["T-02", "Rania Fathy"]]) old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES (?, ?, 'Quality', 'active', ?)").run(hr, name, TODAY);
    old.prepare("INSERT INTO documents (code, title, type, department, seq, process_owner, retention_class, created_at) VALUES ('QAS001', 'SOP of SOPs', 'SOP', 'QA', 1, 'Quality', 'standard', ?)").run(TODAY);
    old.prepare("INSERT INTO issues (document_id, issue_no, status, author_id, change_summary, created_at) VALUES (1, 1, 'in_review', 1, 'First issue.', ?)").run(TODAY);
    old.prepare("INSERT INTO reviews (issue_id, round, reviewer_id, assigned_at, due_on, responded_at, outcome) VALUES (1, 1, 2, ?, ?, ?, 'no_comments')").run(TODAY, TODAY, TODAY);
    const rows = (d: typeof old) => ["documents", "issues", "reviews"].map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
    const was = rows(old);
    // Before 18 only the screen kept an answered review as it was.
    old.prepare("UPDATE reviews SET comments = NULL WHERE id = 1").run();
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number).at(-1)).toBe(SCHEMA_VERSION);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    // Schema 24 gives an answer a place for what it was given on: empty for an answer already given (DC-31).
    expect(rows(db)).toEqual([was[0], was[1], was[2].map((r) => ({ ...r, read_sha256: null }))]);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    expect(db.prepare("SELECT COUNT(*) AS n FROM record_seals").get()).toEqual({ n: 0 });
    expect(() => db.prepare("UPDATE reviews SET outcome = 'comments' WHERE id = 1").run()).toThrow(/never changed/);
    db.close();
  });
});
