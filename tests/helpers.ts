import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDocument, getIssue, jobTitlesOf, recordApproval, recordReview, reviewsOf, sendForReview, attachDraftFile, type DocType, type Retention } from "../src/lib/documents.ts";
import { confirmSignature, decideEffect, signatureToConfirm, unsigned } from "../src/lib/effect-day.ts";
import { filesDir, storeFile } from "../src/lib/files.ts";
import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { addHoliday } from "../src/lib/holidays.ts";
import { prepareStore } from "../src/lib/setup.ts";
import { MESSAGES } from "../src/lib/store/message-schema.ts";
import { NOTES } from "../src/lib/store/note-schema.ts";
import { MONTHS_AND_FILES } from "../src/lib/store/month-schema.ts";
import { REQUESTS } from "../src/lib/store/request-schema.ts";
import { TEST_WRITERS } from "../src/lib/store/writer-schema.ts";
import { PV_ROLES, REPORTS } from "../src/lib/store/report-schema.ts";
import { PASSES } from "../src/lib/store/pass-schema.ts";
import { SMALL_PATH } from "../src/lib/store/small-path-schema.ts";
import { WRITING } from "../src/lib/store/writing-schema.ts";
import { ISSUE_MANAGER, ISSUE_NUMBERS } from "../src/lib/store/issue-schema.ts";
import { ACCESS_REVIEWS } from "../src/lib/store/access-review-schema.ts";
import { CALENDAR } from "../src/lib/store/calendar-schema.ts";
import { AUDITS } from "../src/lib/store/audit-schema.ts";
import { QUALITY_RECORDS, QUALITY_RECORDS_11, QUALITY_RECORDS_12, QUALITY_RECORDS_14, QUALITY_RECORDS_15, QUALITY_RECORDS_9 } from "../src/lib/store/quality-schema.ts";
import { COMPLAINTS } from "../src/lib/store/complaint-schema.ts";
import { COPIES } from "../src/lib/store/copy-schema.ts";
import { DEVIATIONS } from "../src/lib/store/deviation-schema.ts";
import { HANDS } from "../src/lib/store/hands-schema.ts";
import { RECALLS } from "../src/lib/store/recall-schema.ts";
import { RELEASES } from "../src/lib/store/release-schema.ts";
import { SEALS } from "../src/lib/store/seal-schema.ts";
import { TRAINING_TESTS } from "../src/lib/store/test-schema.ts";
import { openDb, type Db } from "../src/lib/store/db.ts";
import { NAVIGATOR, REVIEWED_IS_APPROVED, TRAINING_PLAN_RULES, TRAINING_PLANS } from "../src/lib/store/schema.ts";
import { addDays, cairoDay } from "../src/lib/time.ts";
import { allWorkOf, todoFor } from "../src/lib/todo.ts";
import { zipRead } from "../src/lib/word.ts";
import { codeAt, newSecret } from "../src/lib/auth/totp.ts";
import { actorOf, bootstrapAdmin, createUser, getUser, grantRole, issueSetupCode, listUsers, secondFactorNeed, setPasswordWithCode, type Role, type User } from "../src/lib/users.ts";

/** The schema as it was before 33: no page of a month, nothing kept of what is missing, and no inspection file (MN, GP, IN). */
export function beforeSchema33(sql: string): string {
  const out = sql.replace(MONTHS_AND_FILES, "");
  if (out.includes("month_pages") || out.includes("gaps_found") || out.includes("inspection_files")) throw new Error("beforeSchema33 left part of schema 33 behind.");
  return out;
}

/** The schema as it was before 32: nobody asked for an SOP in AEGIS, and no action was tied to one (DC-44 to DC-49, CA-10, CA-11). */
export function beforeSchema32(sql: string): string {
  const out = beforeSchema33(sql).replace(REQUESTS, "");
  if (out.includes("sop_requests") || out.includes("capa_counts")) throw new Error("beforeSchema32 left part of schema 32 behind.");
  return out;
}

/** The schema as it was before 31: only the last person to save a question of a training test was kept (TR-14, TR-15). */
export function beforeSchema31(sql: string): string {
  const out = beforeSchema32(sql).replace(TEST_WRITERS, "");
  if (out.includes("tt_writers")) throw new Error("beforeSchema31 left part of schema 31 behind.");
  return out;
}

/** The schema as it was before 30: nobody answered whether a deviation repeats another, and no quantity was kept with a disposition (DV-14, RL-13). */
export function beforeSchema30(sql: string): string {
  const out = beforeSchema31(sql).replace(SMALL_PATH, "");
  if (out.includes("dv_repeats") || out.includes("nc_carried")) throw new Error("beforeSchema30 left part of schema 30 behind.");
  return out;
}

/** The schema as it was before 29: a comment was on the whole document, never on a line of it (DC-40 to DC-43). */
export function beforeSchema29(sql: string): string {
  const out = beforeSchema30(sql).replace(NOTES, "");
  if (out.includes("review_note")) throw new Error("beforeSchema29 left part of schema 29 behind.");
  return out;
}

/** The schema as it was before 28: no reports and no questions to Pharmacovigilance (RP-01 to RP-07), and neither of its two roles. */
export function beforeSchema28(sql: string): string {
  const out = beforeSchema29(sql).replace(REPORTS, "").replace(PV_ROLES.map((r) => `,'${r}'`).join(""), "");
  if (/\b(TABLE reports|report_notes|report_sorts|safety_questions|safety_steps|safety_answers|qppv_deputy)\b/.test(out)) throw new Error("beforeSchema28 left part of schema 28 behind.");
  return out;
}

/** The schema as it was before 27: nothing was told inside Phoenix (MS-01 to MS-05), and nobody came from it (AC-17). */
export function beforeSchema27(sql: string): string {
  const out = beforeSchema28(sql).replace(MESSAGES, "");
  if (out.includes("phoenix_link") || out.includes("message_steps") || out.includes("training_leaves")) throw new Error("beforeSchema27 left part of schema 27 behind.");
  return out;
}

/** The schema as it was before 26: work passed to another person was not kept (GEN-14, GEN-15). */
export function beforeSchema26(sql: string): string {
  const out = beforeSchema27(sql).replace(PASSES, "");
  if (out.includes("work_passes")) throw new Error("beforeSchema26 left part of schema 26 behind.");
  return out;
}

/** The schema as it was before 25: no working copy of a text and no pictures of its own (DC-36 to DC-39). */
export function beforeSchema25(sql: string): string {
  const out = beforeSchema26(sql).replace(WRITING, "");
  if (out.includes("sop_drafts") || out.includes("sop_pictures")) throw new Error("beforeSchema25 left part of schema 25 behind.");
  return out;
}

/** The schema as it was before 24: a document could change after its review and still be approved (DC-31 to DC-35). */
export function beforeSchema24(sql: string): string {
  const out = beforeSchema25(sql).replace(REVIEWED_IS_APPROVED, "");
  if (out.includes("read_sha256") || out.includes("review_ends") || out.includes("issue_decisions")) throw new Error("beforeSchema24 left part of schema 24 behind.");
  return out;
}

/** The schema as it was before 23: no official holidays (GEN-13). */
export function beforeSchema23(sql: string): string {
  const out = beforeSchema24(sql).replace(CALENDAR, "");
  if (out.includes("holidays")) throw new Error("beforeSchema23 left part of schema 23 behind.");
  return out;
}

/** The schema as it was before 22: no access review (AC-13 to AC-15). */
export function beforeSchema22(sql: string): string {
  const out = beforeSchema23(sql).replace(ACCESS_REVIEWS, "");
  if (out.includes("ar_reviews") || out.includes("ar_lines")) throw new Error("beforeSchema22 left part of schema 22 behind.");
  return out;
}

/** The schema as it was before 21: an issue had no number of its own, only its id (the ease-of-use audit of 19 December 2026). */
export function beforeSchema21(sql: string): string {
  const out = beforeSchema22(sql).replace(ISSUE_NUMBERS, "");
  if (out.includes("im_issues_numbered") || out.includes("ADD COLUMN number")) throw new Error("beforeSchema21 left part of schema 21 behind.");
  return out;
}

/** The schema as it was before 18: no seals of locked records (B4), and an answered review locked by the screen only (B5). */
export function beforeSchema18(sql: string): string {
  const out = beforeSchema21(sql).replace(SEALS, "");
  if (out.includes("record_seals") || out.includes("reviews_answered_locked")) throw new Error("beforeSchema18 left part of schema 18 behind.");
  return out;
}

/** The schema as it was before 17: nobody's hand in a quality record was kept (AC-08). */
export function beforeSchema17(sql: string): string {
  const out = beforeSchema18(sql).replace(HANDS, "");
  if (out.includes("qa_hands_no_delete") || out.includes("CREATE TABLE qa_hands")) throw new Error("beforeSchema17 left part of schema 17 behind.");
  return out;
}

/** The schema as it was before 16: no deviations (DV-01 to DV-12). */
export function beforeSchema16(sql: string): string {
  const out = beforeSchema17(sql).replace(DEVIATIONS, "").replace(QUALITY_RECORDS, () => QUALITY_RECORDS_15);
  if (out.includes("dv_") || out.includes("'deviation')")) throw new Error("beforeSchema16 left part of schema 16 behind.");
  return out;
}

/** The schema as it was before 15: no batch release or non-conformance (RL-01 to RL-12). */
export function beforeSchema15(sql: string): string {
  const out = beforeSchema16(sql).replace(RELEASES, "").replace(QUALITY_RECORDS_15, () => QUALITY_RECORDS_14);
  if (out.includes("br_") || out.includes("nc_") || out.includes("'nonconformance'")) throw new Error("beforeSchema15 left part of schema 15 behind.");
  return out;
}

/** The schema as it was before 14: no internal audit (AU-01 to AU-12). */
export function beforeSchema14(sql: string): string {
  const out = beforeSchema15(sql).replace(AUDITS, "").replace(QUALITY_RECORDS_14, () => QUALITY_RECORDS_12);
  if (out.includes("au_") || out.includes("'audit')")) throw new Error("beforeSchema14 left part of schema 14 behind.");
  return out;
}

/** The schema as it was before 13: no numbered printed copies (PC-01 to PC-09). */
export function beforeSchema13(sql: string): string {
  const out = beforeSchema14(sql).replace(COPIES, "");
  if (out.includes("pc_")) throw new Error("beforeSchema13 left part of schema 13 behind.");
  return out;
}

/** The schema as it was before 12: no complaints (CP-01 to CP-09). */
export function beforeSchema12(sql: string): string {
  const out = beforeSchema13(sql).replace(COMPLAINTS, "").replace(QUALITY_RECORDS_12, () => QUALITY_RECORDS_11);
  if (out.includes("cp_") || out.includes("'complaint')")) throw new Error("beforeSchema12 left part of schema 12 behind.");
  return out;
}

/** The schema as it was before 11: no recalls (RC-01 to RC-10), and a quality record is a CAPA or a change only. */
export function beforeSchema11(sql: string): string {
  const out = beforeSchema12(sql).replace(RECALLS, "").replace(QUALITY_RECORDS_11, () => QUALITY_RECORDS_9);
  if (out.includes("rc_") || out.includes("no_recall")) throw new Error("beforeSchema11 left part of schema 11 behind.");
  return out;
}

/** Everything a store is made of. A table that was rebuilt and renamed keeps its name in quotes, and is otherwise the same. */
export function shapeOf(db: Db) {
  const rows = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all() as { type: string; name: string; sql: string }[];
  return rows.map((r) => ({ ...r, sql: r.sql.replace(/^CREATE TABLE "(\w+)"/, "CREATE TABLE $1") }));
}

/** The schema as it was before 10: no training tests and no certificates (TR-14 to TR-19). */
export function beforeSchema10(sql: string): string {
  const out = beforeSchema11(sql).replace(TRAINING_TESTS, "");
  if (out.includes("tt_tests")) throw new Error("beforeSchema10 left part of schema 10 behind.");
  return out;
}

/** The schema as it was before 9: no CAPA and no change control (CA-01 to CA-08, CC-01 to CC-09). */
export function beforeSchema9(sql: string): string {
  const out = beforeSchema10(sql).replace(QUALITY_RECORDS_9, "");
  if (out.includes("qa_records")) throw new Error("beforeSchema9 left part of schema 9 behind.");
  return out;
}

/** The schema as it was before 8: no Issue Manager (IM-01 to IM-11). */
export function beforeSchema8(sql: string): string {
  const out = beforeSchema9(sql).replace(ISSUE_MANAGER, "");
  if (out.includes("im_issues")) throw new Error("beforeSchema8 left part of schema 8 behind.");
  return out;
}

/** The schema as it was before 7: no Navigator (NV-01 to NV-10). */
export function beforeSchema7(sql: string): string {
  const out = beforeSchema8(sql).replace(NAVIGATOR, "");
  if (out.includes("nav_folders")) throw new Error("beforeSchema7 left part of schema 7 behind.");
  return out;
}

/** The schema as it was before 6 (DC-19, the Effective copy): no column, no copy rule, the lock without it. */
export function beforeSchema6(sql: string): string {
  const out = beforeSchema7(sql)
    .replace(/\n  effective_sha256 TEXT REFERENCES files\(sha256\),/, "")
    .replace(/\n-- DC-19: its Effective copy[^\n]*/, "")
    .replace(/\n  OR \(OLD\.effective_sha256 IS NOT NULL AND NEW\.effective_sha256 IS NOT OLD\.effective_sha256\)/, "")
    .replace(/CREATE TRIGGER issues_effective_copy_after_approval[\s\S]*?END;/, "");
  if (out.includes("effective_sha256")) throw new Error("beforeSchema6 left part of schema 6 behind.");
  return out;
}

/** An older store's schema: today's schema without what schema 5 added (the Annual Training Plan, TR-12). */
export function beforeSchema5(sql: string): string {
  const out = beforeSchema6(sql)
    .replace(TRAINING_PLANS, "")
    .replace(TRAINING_PLAN_RULES, "")
    .replace(", 'correction', 'plan')", ", 'correction')")
    .replace(",\n  plan_item_id INTEGER REFERENCES plan_items(id)", "")
    .replace(/\nCREATE INDEX training_by_plan_item[^\n]*/, "");
  if (out.includes("plan_item") || out.includes("training_plans")) throw new Error("beforeSchema5 left part of schema 5 behind.");
  return out;
}

/** A test value only: no real account uses it. */
export const PASSWORD = "test-only passphrase 2026";
export const TODAY = "2026-12-14"; // a Monday

export type World = Awaited<ReturnType<typeof makeWorld>>;

/** A fresh store with one person in each role. Every test builds its own and shares nothing. */
export async function makeWorld() {
  const db = openDb(":memory:");
  prepareStore(db);
  const dataDir = mkdtempSync(join(tmpdir(), "aegis-test-"));
  const admin = bootstrapAdmin(db, { hrId: "T-01", name: "Hana Mostafa", jobTitle: "IT Manager", email: "hana@example.test" });
  const person = (hrId: string, name: string, jobTitle: string, roles: Role[] = [], managerHrId: string | null = null): User => {
    const u = createUser(db, actorOf(admin), { hrId, name, jobTitle, managerHrId, joinedOn: "2025-01-05" }, "Account for the test suite.");
    for (const r of roles) grantRole(db, admin, u.id, r, "Role for the test suite.");
    return getUser(db, u.id)!;
  };
  const admin2 = person("T-02", "Tarek Selim", "IT Officer", ["system_admin"]);
  const controller = person("T-03", "Mona Adel", "QA Specialist", ["document_controller"]);
  const approver = person("T-04", "Youssef Kamal", "Quality Manager", ["quality_approver"]);
  const reviewer = person("T-05", "Salma Hegazy", "Pharmacovigilance Officer", ["reviewer"]);
  const author = person("T-06", "Dina Lotfy", "HR Specialist", ["reviewer"]);
  const dm = person("T-07", "Laila Mansour", "District Manager");
  const rep = person("T-08", "Ahmed Samir", "Medical Representative", [], "T-07");
  const rep2 = person("T-09", "Rania Fathy", "Medical Representative", [], "T-07");
  const inspector = person("T-10", "Sherif Nabil", "Internal Auditor", ["inspector"]);
  // DC-32: only someone who can sign in is asked to review. These have a password; a test that signs in sets its own.
  for (const u of [controller, approver, reviewer, author]) db.prepare("UPDATE users SET password_hash = 'set before the test' WHERE id = ?").run(u.id);
  const fresh = (u: User) => getUser(db, u.id)!;
  return { db, dataDir, admin: fresh(admin), admin2, controller: fresh(controller), approver: fresh(approver), reviewer: fresh(reviewer), author: fresh(author), dm, rep, rep2, inspector, fresh };
}

/** Gives a password with a set-up code; a privileged role sets up an authenticator with it (AC-04), whose key is returned. */
export async function givePassword(w: World, user: User, password = PASSWORD, now = Date.now(), by = w.admin) {
  const code = issueSetupCode(w.db, by, user.id, now);
  const secret = secondFactorNeed(w.fresh(user)) === "enrol" ? newSecret() : null;
  const factor = secret ? { code: codeAt(secret, now / 1000), secret } : undefined;
  const saved = await setPasswordWithCode(w.db, user.hr_id, code, password, now, factor);
  return Object.assign(saved, { authenticatorKey: secret });
}

export function pdfBytes(text: string): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);
}

export function storePdf(w: World, text: string): string {
  return storeFile(w.db, filesDir(w.dataDir), `${text}.pdf`, "application/pdf", pdfBytes(text));
}

type DocOptions = { type?: DocType; department?: string; parentCode?: string; title?: string; retention?: Retention; author?: User };

/** A new document taken to In Review with one review recorded, ready for its approval. */
export function documentInReview(w: World, opts: DocOptions = {}, today = TODAY) {
  const author = opts.author ?? w.author;
  const { document, issue } = createDocument(w.db, w.controller, {
    type: opts.type ?? "SOP", department: opts.department ?? "QA", parentCode: opts.parentCode, title: opts.title ?? "Preparation and control of SOPs",
    processOwner: "Quality Assurance", retention: opts.retention ?? "standard", authorId: author.id, requestRef: "QAS001-F01 request 2026-001",
  });
  attachDraftFile(w.db, w.controller, issue.id, storePdf(w, `${document.code} draft ${issue.issue_no} ${Math.random()}`));
  sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], today);
  const review = reviewsOf(w.db, issue.id)[0];
  recordReview(w.db, w.reviewer, review.id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
  return { document, issue: getIssue(w.db, issue.id)! };
}

/** A job title nobody holds: a document is for somebody (DC-34), and a test about something else assigns nobody. */
export const NOBODYS_JOB = "Archivist";

/** Four days before the effective date, or the day of the last review when the clock of the test puts it after that (DC-07). */
function signedOn(w: World, issueId: number, effectiveDate: string, today: string): string {
  const reviewed = reviewsOf(w.db, issueId).flatMap((r) => (r.responded_at ? [cairoDay(r.responded_at)] : [])).filter((d) => d <= today);
  return [addDays(effectiveDate, -4), ...reviewed].sort().at(-1)!;
}

/**
 * Records the wet-ink approval; with the default dates the issue becomes Effective on TODAY. Whoever has not signed yet
 * does not hold it: the Quality Approver lets it take effect (DC-35), and confirms a signature its author recorded (AC-08).
 */
export function approve(w: World, issueId: number, effectiveDate = TODAY, signed?: string, today = TODAY) {
  const approvedOn = signed ?? signedOn(w, issueId, effectiveDate, today);
  const scan = storePdf(w, `signed original ${issueId} ${Math.random()}`);
  recordApproval(w.db, w.controller, issueId, { approverId: w.approver.id, approvedOn, scanHash: scan, effectiveDate, jobTitles: jobTitlesOf(w.db, getIssue(w.db, issueId)!.document_id).length ? [] : [NOBODYS_JOB] }, today);
  if (signatureToConfirm(w.db, issueId)) confirmSignature(w.db, w.approver, issueId, today);
  if (effectiveDate <= today && unsigned(w.db, issueId, today).length) decideEffect(w.db, w.approver, issueId, "go", "They are trained on the day itself.", today);
  return getIssue(w.db, issueId)!;
}

export function effectiveDocument(w: World, opts: DocOptions = {}) {
  const { document, issue } = documentInReview(w, opts);
  return { document, issue: approve(w, issue.id) };
}

/** The official holidays of 2027 are written, so nothing of the store itself is late in January. The day is far from every date of a test. */
export const nextHolidays = (w: World) => void addHoliday(w.db, w.admin, { from: "2027-12-24", to: "", name: "A day of the test suite" }, TODAY);

export function auditActions(db: Db): string[] {
  return (db.prepare("SELECT action FROM audit_events ORDER BY seq").all() as { action: string }[]).map((r) => r.action);
}

export function lastAudit(db: Db) {
  return db.prepare("SELECT * FROM audit_events ORDER BY seq DESC LIMIT 1").get() as Record<string, unknown>;
}

/** The last record of one kind of action: a correction under review is followed by "Review asked again" (DC-31). */
export function lastAuditOf(db: Db, action: string) {
  return db.prepare("SELECT * FROM audit_events WHERE action = ? ORDER BY seq DESC LIMIT 1").get(action) as Record<string, unknown>;
}

/** One part of a Word file (word/document.xml, word/header1.xml ...) as text; "" when the file has no such part. */
export function docxPart(docx: Buffer, name: string): string {
  return zipRead(docx).find((e) => e.name === name)?.data.toString("utf8") ?? "";
}

/** Removes the record-protecting triggers, as someone editing the database file directly could. */
export function stripProtection(db: Db, table?: string) {
  const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND (? IS NULL OR tbl_name = ?)").all(table ?? null, table ?? null) as { name: string }[];
  for (const t of triggers) db.exec(`DROP TRIGGER ${t.name}`);
}

/**
 * GEN-14: what is wrong with the lists of everyone, read together. Everything a person may do is still somewhere on their
 * list; what several may do is one person's to do, and never nobody's; and whoever a line names has that work.
 */
export function wrongHands(db: Db, today = cairoDay()): string[] {
  const everyone = listUsers(db).filter((u) => u.status === "active").map((u) => ({ u, may: allWorkOf(db, u, today), list: todoFor(db, u, today) }));
  const wrong: string[] = [];
  const has = (id: number, key: string) => everyone.find((p) => p.u.id === id)?.list.some((i) => i.group === "incoming" && i.key === key) ?? false;
  const shared = new Map<string, string[]>();
  for (const { u, may, list } of everyone) {
    for (const i of may) {
      const now = list.filter((x) => x.key === i.key);
      if (now.length !== 1) wrong.push(`${u.name} has "${i.detail}" (${i.key}) ${now.length} times`);
      else if (now[0].group !== i.group && !(i.group === "incoming" && now[0].group === "outgoing" && now[0].with)) wrong.push(`${u.name}: ${i.key} moved from ${i.group} to ${now[0].group} and names nobody`);
      if (i.group === "incoming" && i.hands) shared.set(i.key, [...(shared.get(i.key) ?? []), ...(now[0]?.group === "incoming" ? [u.name] : [])]);
    }
    for (const i of list.filter((x) => x.with)) {
      const key = i.asks?.key ?? i.key;
      const theirs = i.hands ? has(i.with!.id, key) : everyone.find((p) => p.u.id === i.with!.id)?.list.some((x) => x.key.startsWith("back:") && x.title.startsWith(`${u.name}: `));
      if (!theirs) wrong.push(`${u.name} reads that ${i.with!.name} has "${i.title}" (${key}), who does not`);
    }
  }
  for (const [key, who] of shared) {
    const harm = everyone.flatMap((p) => p.may).find((i) => i.key === key)!.first === 0;
    if (!who.length || (who.length > 1 && !harm)) wrong.push(`${key} is with ${who.length ? who.join(" and ") : "nobody"}`);
  }
  return wrong;
}

/**
 * What the pages closed in release 1.77.0 (step 11 of the approved design) wrote before it, put into the store the way
 * they wrote it. Nothing in AEGIS writes these rows any more; what was written is still read, so the tests of reading
 * take their rows from here.
 */
export const written = {
  /** `under` is a department (dept:QA), another of these folders (own:7), or "" for the top of the tree. */
  folder(db: Db, under: string, name: string, access: { roles: Role[]; jobTitles: string[] } = { roles: [], jobTitles: [] }): number {
    const own = /^own:(\d+)$/.exec(under), dept = /^dept:([A-Z]{2})$/.exec(under);
    const id = Number(db.prepare("INSERT INTO nav_folders (parent_id, department, name, created_at) VALUES (?, ?, ?, ?)").run(own ? Number(own[1]) : null, dept ? dept[1] : null, name, new Date().toISOString()).lastInsertRowid);
    const put = db.prepare("INSERT INTO nav_folder_access (folder_id, kind, value) VALUES (?, ?, ?)");
    for (const role of access.roles) put.run(id, "role", role);
    for (const title of access.jobTitles) put.run(id, "job_title", title);
    return id;
  },
  link(db: Db, folderId: number, code: string) {
    const made = db.prepare("INSERT INTO nav_links (folder_id, document_id, added_at) SELECT ?, id, ? FROM documents WHERE code = ? COLLATE NOCASE").run(folderId, new Date().toISOString(), code);
    if (!made.changes) throw new Error(`No document ${code} to link.`);
  },
  quickLinkForEveryone(db: Db, target: string) {
    db.prepare("INSERT INTO nav_quick_links (user_id, target, added_at) VALUES (NULL, ?, ?)").run(target, new Date().toISOString());
  },
  reminder(db: Db, user: Pick<User, "id">, title: string, note: string, dueOn: string): number {
    return Number(db.prepare("INSERT INTO reminders (user_id, title, note, due_on, created_at) VALUES (?, ?, ?, ?, ?)").run(user.id, title, note, dueOn, new Date().toISOString()).lastInsertRowid);
  },
  broadcast(db: Db, by: Pick<User, "id">, message: string, from: string, to: string): number {
    return Number(db.prepare("INSERT INTO broadcasts (message, show_from, show_to, set_by, set_at) VALUES (?, ?, ?, ?, ?)").run(message, from, to, by.id, new Date().toISOString()).lastInsertRowid);
  },
};
