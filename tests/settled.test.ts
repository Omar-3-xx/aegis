import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { confirmAccess, startAccessReview, waitingOn, whyNotClose } from "../src/lib/access-review.ts";
import { codeAt, newSecret } from "../src/lib/auth/totp.ts";
import { csvCell } from "../src/lib/audit.ts";
import { checkCapaPlan } from "../src/lib/capa-check.ts";
import { openCapa } from "../src/lib/capa.ts";
import {
  approveEmergency, askAssessment, ASKED_FOR, assess, assessmentsOf, changeMissing, changeOf, classifyChange, confirmReady, decideChange, editChange, proposeChange, readyMissing, recordAuthority, recordCeoTold, saveRisk, screenChange, submitChange, takeEffect,
} from "../src/lib/change-control.ts";
import { cancelDocument, createDocument, getIssue, recordApproval } from "../src/lib/documents.ts";
import { openComplaint } from "../src/lib/complaint-work.ts";
import { beforeTheDay, confirmSignature, decideEffect, runEffectiveSwitch } from "../src/lib/effect-day.ts";
import { editReport, openReport } from "../src/lib/nonconformance-work.ts";
import { getRecord } from "../src/lib/quality-record.ts";
import { CHECK_KEYS, RECEIPT_KEYS } from "../src/lib/release.ts";
import { checkReceipt, decideRelease, finishChecklist, intoStock, openRelease, putHold, recordStep, saveChecklist } from "../src/lib/release-work.ts";
import { checkSeals, runSealCheck, sealHash, sealLocked } from "../src/lib/seals.ts";
import { similarRecords } from "../src/lib/similar-records.ts";
import { maskPeople } from "../src/lib/name-match.ts";
import { applyFeed, decideHeldRead, type Feed, type FeedPerson } from "../src/lib/staff-link.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addDays, addHours, cairoMinute } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { getTest, needFor, requirePassed, saveQuestion, sendTest, stopTest, whyNotApprove, writersOf, writeTest } from "../src/lib/training-tests.ts";
import { changeOwnPassword, checkSetupCode, disableUser, getUser, grantRole, issueSetupCode, listUsers, resetSecondFactor, setPasswordWithCode, userByHrId, type User } from "../src/lib/users.ts";
import { beforeSchema31, documentInReview, effectiveDocument, givePassword, lastAudit, makeWorld, NOBODYS_JOB, PASSWORD, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

/** Rules made clearer in December 2026, each on the record it protects. */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T10:00:00.000+02:00`));
});
afterEach(() => vi.useRealTimers());

const SYSTEM = { id: null, name: "AEGIS" };
const leaves = (w: World, u: User) => disableUser(w.db, SYSTEM, u.id, TODAY, "Leaver from the staff list.");
const approval = (w: World, more = {}) => ({ approverId: w.approver.id, approvedOn: TODAY, scanHash: storePdf(w, `signed ${Math.random()}`), effectiveDate: addDays(TODAY, 1), jobTitles: ["Medical Representative"], ...more });

describe("records and their seals", () => {
  /** An issue approved for tomorrow that waited two days for its readers. `night` runs while it is only approved. */
  async function waited(night: (w: World, id: number) => void) {
    const w = await makeWorld();
    const { document, issue } = documentInReview(w);
    recordApproval(w.db, w.controller, issue.id, approval(w), TODAY);
    night(w, issue.id);
    for (const d of [1, 2]) runEffectiveSwitch(w.db, addDays(TODAY, d));
    decideEffect(w.db, w.approver, issue.id, "go", "They are trained on the day itself.", addDays(TODAY, 3));
    expect(getIssue(w.db, issue.id)).toMatchObject({ status: "effective", effective_date: addDays(TODAY, 3) });
    return { w, id: issue.id, document };
  }

  it("B4 DC-35 an issue that waited past its date still matches its seal, and the day it took effect is sealed from then on", async () => {
    const { w, id } = await waited((x) => void runSealCheck(x.db));
    expect(runSealCheck(w.db)).toMatch(/every one unchanged/);
    w.db.exec("DROP TRIGGER issues_locked_after_approval");
    w.db.prepare("UPDATE issues SET effective_date = ? WHERE id = ?").run(addDays(TODAY, 9), id);
    expect(checkSeals(w.db).changed.map((s) => s.kind)).toEqual(["issues in effect"]);
  });

  it("B4 DC-35 a seal made with the planned date holds for the day the audit trail says, and for no other change", async () => {
    const { w, id } = await waited((x, issueId) => {
      const cols = ["file_sha256", "scan_sha256", "approver_id", "approved_on", "issue_date", "effective_date", "author_id", "issue_no", "document_id", "change_summary"];
      const key = JSON.stringify([issueId]);
      const hash = sealHash("issues approved", "issues", key, cols, getIssue(x.db, issueId) as unknown as Record<string, unknown>);
      x.db.prepare("INSERT INTO record_seals (kind, tbl, row_key, cols, hash, audit_seq) VALUES ('issues approved', 'issues', ?, ?, ?, 1)").run(key, JSON.stringify(cols), hash);
    });
    expect(checkSeals(w.db).changed).toEqual([]);
    sealLocked(w.db);
    w.db.exec("DROP TRIGGER issues_locked_after_approval");
    w.db.prepare("UPDATE issues SET effective_date = ? WHERE id = ?").run(addDays(TODAY, 9), id);
    expect(checkSeals(w.db).changed.map((s) => s.kind).sort()).toEqual(["issues approved", "issues in effect"]);
    w.db.prepare("UPDATE issues SET effective_date = ?, approver_id = ? WHERE id = ?").run(addDays(TODAY, 3), w.admin.id, id);
    expect(checkSeals(w.db).changed.map((s) => s.kind)).toEqual(["issues approved"]);
  });
});

describe("a report that took a hold", () => {
  it("RL-08 RL-09 it stays the report of that batch, and everything else in it can still be corrected", async () => {
    const w = await makeWorld();
    const h = (n: number) => addHours("2026-12-14T08:00:00.000Z", n), typed = (n: number) => cairoMinute(h(n));
    const id = openRelease(w.db, w.rep, { product: "Satocal", strength: "500 mg", form: "Tablets", pack: "3 x 10", maker: "EGPI", batch: "2612A", quantity: "1200", unit: "packs", madeOn: "11/2026", expiry: "11/2028", arrivedAt: typed(0), deliveryRef: "DN 4471", ownerId: w.controller.id, number: "", ownRef: "" }, h(0));
    checkReceipt(w.db, w.rep, id, { answers: Object.fromEntries(RECEIPT_KEYS.map((k) => [k, { answer: "yes", note: "" }])), at: typed(1) }, h(1));
    for (const kind of ["registration", "file_complete"]) recordStep(w.db, w.controller, id, { kind, at: typed(2), ref: "", detail: "As the file shows.", document: kind === "file_complete" ? { title: "Batch file", sha256: storePdf(w, "batch file") } : null }, h(2));
    saveChecklist(w.db, w.controller, id, Object.fromEntries(CHECK_KEYS.map((k) => [k, { answer: "yes", evidence: "CoA page 2", note: "" }])), h(3));
    finishChecklist(w.db, w.controller, id, h(3));
    decideRelease(w.db, w.approver, id, { decision: "released", reason: "Every check is in order.", waitingFor: "", at: typed(4) }, h(4));
    putHold(w.db, w.approver, id, { reason: "Broken seals found in the store.", sourceRef: "" }, h(5));
    const input = { stage: "storage", product: "Satocal", strength: "500 mg", maker: "EGPI", failed: "Twelve packs were crushed.", against: "Packaging", placed: "damaged", releaseNumber: getRecord(w.db, id)!.number, links: "", foundAt: typed(5), title: "Crushed packs", ownerId: w.controller.id, number: "", ownRef: "", issueId: null, stock: [{ batch: "2612A", quantity: "12", unit: "packs", expiry: "11/2028" }] };
    const report = openReport(w.db, w.rep, input, h(6));
    expect(() => editReport(w.db, w.controller, report, { ...input, releaseNumber: "" }, "Wrong number typed.", h(6))).toThrow(/took over the hold on BR-2026-001/);
    editReport(w.db, w.controller, report, { ...input, failed: "Fourteen packs were crushed." }, "Counted again.", h(6));
    expect(() => intoStock(w.db, w.rep, id, { quantity: "1200", ref: "Card 88", at: typed(7) }, h(7))).toThrow();
  });
});

describe("the staff list", () => {
  const listOf = (w: World): FeedPerson[] => listUsers(w.db).map((u) => ({ hrId: u.hr_id, fullName: u.name, workEmail: u.email, jobTitle: u.job_title, department: u.department, managerHrId: u.manager_hr_id, status: "active", joiningDate: "2025-01-05", leavingDate: null }));
  const feed = (employees: FeedPerson[]) => ({ generatedAt: "2026-12-14T00:00:00.000Z", employees }) as Feed;

  it("SL-03 an e-mail another account has is not taken: the person keeps theirs, it is told, and the rest of the read is applied", async () => {
    const w = await makeWorld(), base = listOf(w);
    applyFeed(w.db, feed(base), "file", TODAY);
    const next = base.map((p) => (p.hrId === "T-08" ? { ...p, workEmail: "HANA@example.test", managerHrId: "T-04" } : p.hrId === "T-09" ? { ...p, status: "left" as const, leavingDate: TODAY } : p));
    expect(applyFeed(w.db, feed(next), "file", TODAY)).toMatchObject({ result: "applied", leavers: 1 });
    expect(w.fresh(w.rep)).toMatchObject({ email: null, manager_hr_id: "T-04" });
    expect(w.fresh(w.rep2).status).toBe("disabled");
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE subject = 'The e-mail of Ahmed Samir was not changed'").get()).toEqual({ n: 2 });
    expect(w.db.prepare("SELECT 1 AS found FROM audit_events WHERE entity_ref = 'Ahmed Samir' AND summary LIKE '%belongs to the account of Hana Mostafa%'").get()).toEqual({ found: 1 });
  });

  it("SL-03 an e-mail handed on in one read is taken, a swap too, and one refused is told once and taken when it is free", async () => {
    const w = await makeWorld(), base = listOf(w);
    applyFeed(w.db, feed(base), "file", TODAY);
    const give = (mails: Record<string, string | null>) => applyFeed(w.db, feed(base.map((p) => (p.hrId in mails ? { ...p, workEmail: mails[p.hrId] } : p))), "file", TODAY).result;
    const mail = () => [w.fresh(w.admin).email, w.fresh(w.rep).email];
    const alerts = () => (w.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE subject LIKE 'The e-mail of%'").get() as { n: number }).n;
    give({ "T-08": "hana@example.test", "T-01": "new@example.test" });
    expect(mail()).toEqual(["new@example.test", "hana@example.test"]);
    give({ "T-08": "new@example.test", "T-01": "hana@example.test" });
    expect([mail(), alerts()]).toEqual([["hana@example.test", "new@example.test"], 0]);
    give({ "T-08": "Hana@example.test", "T-01": "hana@example.test" });
    expect([mail(), alerts()]).toEqual([["hana@example.test", "new@example.test"], 2]);
    expect(give({ "T-08": "Hana@example.test", "T-01": "hana@example.test" })).toBe("no_change");
    expect(alerts()).toBe(2);
    give({ "T-08": "Hana@example.test", "T-01": "third@example.test" });
    expect(mail()).toEqual(["third@example.test", "Hana@example.test"]);
  });

  it("SL-05 of two held lists the older may be released first, and the newer after it, never the other way round", async () => {
    for (const newestFirst of [false, true]) {
      const w = await makeWorld(), base = listOf(w), without = (...ids: string[]) => applyFeed(w.db, feed(base.filter((p) => !ids.includes(p.hrId))), "file", TODAY).readId;
      applyFeed(w.db, feed(base), "file", TODAY);
      const older = without("T-08", "T-09"), newer = without("T-07", "T-08", "T-09");
      decideHeldRead(w.db, w.admin, newestFirst ? newer : older, true, TODAY);
      const then = () => decideHeldRead(w.db, w.admin, newestFirst ? older : newer, true, TODAY);
      if (newestFirst) expect(then).toThrow(/newer staff list was applied/);
      else expect(then()).toMatchObject({ result: "applied", leavers: 1 });
    }
  });

  it("SL-05 a held list is released only while no newer one was applied, and can still be discarded", async () => {
    const w = await makeWorld(), base = listOf(w);
    applyFeed(w.db, feed(base), "file", TODAY);
    const held = applyFeed(w.db, feed(base.filter((p) => p.hrId !== "T-09" && p.hrId !== "T-08")), "file", TODAY);
    expect(held.result).toBe("held");
    const joiner: FeedPerson = { ...base[0], hrId: "T-31", fullName: "Nour Hassan", workEmail: null, jobTitle: "Clerk", managerHrId: null, joiningDate: TODAY };
    expect(applyFeed(w.db, feed([...base, joiner]), "file", TODAY).result).toBe("applied");
    expect(() => decideHeldRead(w.db, w.admin, held.readId, true, TODAY)).toThrow(/newer staff list was applied/);
    expect(userByHrId(w.db, "T-31")!.status).toBe("active");
    decideHeldRead(w.db, w.admin, held.readId, false, TODAY);
    expect(w.db.prepare("SELECT result FROM staff_reads WHERE id = ?").get(held.readId)).toEqual({ result: "discarded" });
  });
});

describe("change control", () => {
  const input = (w: World, type = "process") => ({ title: "Delivery notes checked on a tablet", details: "The keeper ticks each line on a tablet.", touches: "WHS003", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null, type, todayIs: "On paper.", reason: "Notes are lost.", external: false, wantedOn: "", number: "" });
  const answerAll = (w: World, id: number) => { for (const a of assessmentsOf(w.db, id)) if (!a.answered_on) assess(w.db, w.author, a.id, { effect: "no", answer: "Nothing here is changed." }, TODAY); };
  const classed = (w: World, id: number, cls: string) => {
    screenChange(w.db, w.controller, id, "", "", TODAY);
    classifyChange(w.db, w.approver, id, { class: cls, reason: "By what it touches.", asked: Object.fromEntries(ASKED_FOR.process.map((a) => [a, w.author.id])) }, TODAY);
  };

  it("CC-07 CC-06 an emergency that was decided is made only once it is ready, with the Authority's answer", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    const id = proposeChange(w.db, w.rep, input(w), TODAY), go = { on: TODAY, firstBatch: "Batch 2611" };
    approveEmergency(w.db, w.approver, id, "Patients could take a wrong dose.", true, TODAY);
    classed(w, id, "major");
    answerAll(w, id);
    saveRisk(w.db, w.dm, id, "A wrong dose.");
    submitChange(w.db, w.dm, id, TODAY);
    decideChange(w.db, w.approver, id, { decision: "approve", reason: "It is needed.", conditions: "", takesEffect: "Once approved", authority: "approval" }, TODAY);
    expect(() => takeEffect(w.db, w.dm, id, go, TODAY)).toThrow(/once Quality confirms that it is ready.*The Authority's approval/);
    recordAuthority(w.db, w.dm, id, "EDA 1180", TODAY, TODAY);
    recordCeoTold(w.db, w.controller, id, TODAY, TODAY);
    expect(readyMissing(w.db, id)).toEqual([]);
    expect(() => takeEffect(w.db, w.dm, id, go, TODAY)).toThrow(/once Quality confirms that it is ready/);
    confirmReady(w.db, w.controller, id, "Everything was checked.", TODAY);
    takeEffect(w.db, w.dm, id, go, TODAY);
    expect(changeOf(w.db, id).in_effect_on).toBe(TODAY);
  });

  it("CC-07 an emergency made before it was decided is recorded afterwards with its real day, and with no later one", async () => {
    const w = await makeWorld(), day = (n: number) => addDays(TODAY, n);
    const id = proposeChange(w.db, w.rep, input(w), TODAY);
    approveEmergency(w.db, w.approver, id, "Patients could take a wrong dose.", true, TODAY);
    classed(w, id, "minor");
    answerAll(w, id);
    submitChange(w.db, w.dm, id, day(2));
    decideChange(w.db, w.approver, id, { decision: "approve", reason: "It was needed.", conditions: "", takesEffect: "At once", authority: "approval" }, day(2));
    for (const on of ["", day(2), day(3)]) expect(() => takeEffect(w.db, w.dm, id, { on, firstBatch: "Batch 2611" }, day(3))).toThrow(/once Quality confirms that it is ready/);
    expect(() => takeEffect(w.db, w.dm, id, { on: day(-1), firstBatch: "Batch 2611" }, day(3))).toThrow(/the day it took effect/);
    takeEffect(w.db, w.dm, id, { on: TODAY, firstBatch: "Batch 2611" }, day(3));
    expect(changeOf(w.db, id).in_effect_on).toBe(TODAY);
    recordAuthority(w.db, w.dm, id, "EDA 1180", day(3), day(3));
    expect([getRecord(w.db, id)!.state, readyMissing(w.db, id)]).toEqual(["effect", []]);
  });

  it("CC-04 a change whose type was corrected still needs every assessment its type always asks for", async () => {
    const w = await makeWorld();
    for (const type of Object.keys(ASKED_FOR) as (keyof typeof ASKED_FOR)[]) {
      const id = proposeChange(w.db, w.rep, input(w), TODAY);
      classed(w, id, "minor");
      if (type !== "process") editChange(w.db, w.dm, id, input(w, type), "The type was wrong.", TODAY);
      answerAll(w, id);
      const more = ASKED_FOR[type].filter((a) => !ASKED_FOR.process.includes(a));
      expect(changeMissing(w.db, id), type).toHaveLength(more.length);
      if (more.length) expect(() => submitChange(w.db, w.dm, id, TODAY)).toThrow(/this type of change always needs/);
      for (const a of more) askAssessment(w.db, w.controller, id, a, w.author.id, "Its type needs it.", TODAY);
      answerAll(w, id);
      submitChange(w.db, w.dm, id, TODAY);
      expect(getRecord(w.db, id)!.state, type).toBe("approval");
    }
  });
});

describe("work whose person has left", () => {
  it("DC-34 AC-08 another Quality Approver confirms the signature once whoever signed no longer can, with a reason", async () => {
    const w = await makeWorld();
    grantRole(w.db, w.admin, w.author.id, "document_controller", "Covers Document Control.");
    grantRole(w.db, w.admin, w.dm.id, "quality_approver", "A second Quality Approver.");
    const other = w.fresh(w.dm), { issue } = documentInReview(w);
    recordApproval(w.db, w.fresh(w.author), issue.id, approval(w, { jobTitles: [NOBODYS_JOB] }), TODAY);
    const asked = (u: User) => todoFor(w.db, w.fresh(u), TODAY).filter((t) => t.key === `signature:${issue.id}`).length;
    expect(() => confirmSignature(w.db, other, issue.id, TODAY, "I know this signature well.")).toThrow(/Only Youssef Kamal/);
    expect([asked(w.approver), asked(other)]).toEqual([1, 0]);
    leaves(w, w.approver);
    expect(asked(other)).toBe(1);
    expect(beforeTheDay(w.db, TODAY)).toHaveLength(1);
    expect(() => confirmSignature(w.db, other, issue.id, TODAY)).toThrow(/reason/i);
    confirmSignature(w.db, other, issue.id, TODAY, "Compared with the signature on file.");
    expect(lastAudit(w.db)).toMatchObject({ action: "Signature confirmed", reason: "Compared with the signature on file." });
    runEffectiveSwitch(w.db, addDays(TODAY, 1));
    expect(getIssue(w.db, issue.id)!.status).toBe("effective");
  });

  it("AC-14 Quality confirms the staff of a line manager whose account was closed, and nobody else does", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    const r = startAccessReview(w.db, w.admin, TODAY);
    const waits = (u: User) => waitingOn(w.db, w.fresh(u), r.id).some((l) => l.user_id === w.rep.id);
    const answer = (u: User) => () => w.db.prepare("UPDATE ar_lines SET answer = 'right', answered_by = ?, answered_at = 'x' WHERE user_id = ?").run(u.id, w.rep.id);
    expect([waits(w.dm), waits(w.approver)]).toEqual([true, false]);
    expect(answer(w.approver)).toThrow(/Only the line manager/);
    leaves(w, w.dm);
    expect([waits(w.dm), waits(w.approver)]).toEqual([false, true]);
    expect(answer(w.controller)).toThrow(/Only the line manager/);
    expect(whyNotClose(w.db, r.id).join(" ")).not.toContain("Laila Mansour");
    const mine = waitingOn(w.db, w.fresh(w.approver), r.id);
    confirmAccess(w.db, w.fresh(w.approver), r.id, mine.map((l) => ({ lineId: l.id, answer: "right", change: "" })));
    expect(waits(w.approver)).toBe(false);
  });
});

describe("what Claude is given", () => {
  it("GEN-09 CA-09 the people AEGIS knows and telephone numbers are taken out of every free text", async () => {
    const w = await makeWorld();
    const capa = (details: string) => openCapa(w.db, w.controller, { title: "Seal torn, seen by Ahmed Samir", details, touches: "Told to Rania Fathy", department: "QA", site: "", ownRef: "", ownerId: w.controller.id, issueId: null, source: "other", sourceRef: "Report 12", foundOn: TODAY, priority: "major", priorityReason: "By its risk.", number: "", different: true } as unknown as Parameters<typeof openCapa>[2], TODAY);
    capa("Ahmed Samir tore the seal, phone 01001234567.");
    const id = capa("Ahmed Samir tore it again.");
    let sent = "";
    const ask = (reply: string) => async (x: { content: unknown }) => ((sent += JSON.stringify(x.content)), reply);
    await similarRecords(w.db, w.controller, id, ask('{"similar":[]}') as never, TODAY);
    expect(sent).toContain("CAPA-2026-001");
    w.db.prepare("UPDATE ca_plans SET cause = 'Laila Mansour was not told, see CAPA-2026-001.' WHERE record_id = ?").run(id);
    await checkCapaPlan(w.db, w.controller, id, ask('{"points":[]}') as never);
    expect(sent).toContain("The root cause: [a person] was not told");
    expect(sent).not.toMatch(/Ahmed Samir|Rania Fathy|Laila Mansour|01001234567/);
  });
});

describe("what Claude is given of figures and complainants", () => {
  it("CA-09 GEN-09 days and record numbers stay, and a telephone number beside them does not", () => {
    for (const text of ["No repeat in 3 batches by 31.03.2027.", "Under 2% until 2027-03-31 10:30", "See DEV-2026-001 12 packs", "TC-2026-0001 of 2026-12-14, then 14-12-2026"]) expect(maskPeople(text, [])).toBe(text);
    expect(maskPeople("On 2026-12-14 call +20 100 123 4567 or 01001234567 about CAPA-2026-001.", [])).toBe("On 2026-12-14 call [a telephone number] or [a telephone number] about CAPA-2026-001.");
    expect(maskPeople("a.2026-12-14@example.test, 2026-12-14@example.test", [])).toBe("[an e-mail address], [an e-mail address]");
  });

  it("GEN-09 a complainant's name in the title of a complaint is taken out", async () => {
    const w = await makeWorld();
    const complaint = openComplaint(w.db, w.controller, {
      title: "Torn blister reported by Karim Zaki", details: "The blister was torn.", ownRef: "", ownerId: w.controller.id, issueId: null, channel: "phone", fromKind: "patient", fromName: "Karim Zaki", fromContact: "",
      product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "At home", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: cairoMinute(`${TODAY}T08:00:00.000Z`), receiverId: 0, passedAt: "", number: "",
    }, `${TODAY}T08:00:00.000Z`);
    let sent = "";
    const ask = async (x: { content: unknown }) => ((sent += JSON.stringify(x.content)), '{"similar":[]}');
    const id = openCapa(w.db, w.controller, { title: "Seals torn", details: "Seals were torn.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.controller.id, issueId: null, source: "other", sourceRef: "Report 12", foundOn: TODAY, priority: "major", priorityReason: "By its risk.", number: "", different: true } as unknown as Parameters<typeof openCapa>[2], TODAY);
    for (const from of [id, complaint]) await similarRecords(w.db, w.controller, from, ask as never, TODAY);
    expect(sent.match(/Torn blister reported by \[a person\]/g)).toHaveLength(2);
    expect(sent).not.toContain("Karim Zaki");
  });
});

describe("the authenticator", () => {
  it("AC-04 AC-03 one that is lost is ended by another System Administrator, and a new one is set up with the next password", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    const old = issueSetupCode(w.db, w.admin, w.approver.id);
    expect(checkSetupCode(w.db, "T-04", old).secondFactor).toBe("enter");
    expect(() => resetSecondFactor(w.db, w.fresh(w.controller), w.approver.id, "The telephone was lost.")).toThrow(/role/);
    expect(() => resetSecondFactor(w.db, w.admin, w.admin.id, "The telephone was lost.")).toThrow(/Another System Administrator/);
    expect(() => resetSecondFactor(w.db, w.admin, w.approver.id, "")).toThrow(/reason/i);
    resetSecondFactor(w.db, w.admin, w.approver.id, "The telephone was lost.");
    expect(lastAudit(w.db)).toMatchObject({ action: "Second factor ended", reason: "The telephone was lost." });
    expect(w.fresh(w.approver)).toMatchObject({ has_password: 0, has_second_factor: 0 });
    expect(() => checkSetupCode(w.db, "T-04", old)).toThrow(/do not match/);
    expect(() => issueSetupCode(w.db, w.admin, w.approver.id)).toThrow(/another System Administrator issues/);
    const toldOf = (u: User) => w.db.prepare("SELECT 1 FROM outbox WHERE to_user_id = ? AND subject = 'The authenticator of Youssef Kamal was ended'").all(u.id).length;
    expect([w.controller, w.admin2, w.admin, w.approver].map(toldOf)).toEqual([1, 1, 0, 0]);
    expect(checkSetupCode(w.db, "T-04", issueSetupCode(w.db, w.admin2, w.approver.id)).secondFactor).toBe("enrol");
    expect((await givePassword(w, w.approver, PASSWORD, Date.now(), w.admin2)).authenticatorKey).toBeTruthy();
    // The person has set a password again: whoever ended the old authenticator issues a code like anybody else.
    expect(issueSetupCode(w.db, w.admin, w.approver.id)).toBeTruthy();
  });

  it("AC-04 of two System Administrators, the one left who can sign in still gives the other a code", async () => {
    const w = await makeWorld();
    await givePassword(w, w.admin2);
    resetSecondFactor(w.db, w.admin, w.admin2.id, "The telephone was lost.");
    expect(issueSetupCode(w.db, w.admin, w.admin2.id)).toBeTruthy();
    grantRole(w.db, w.admin, w.dm.id, "system_admin", "A third administrator.");
    await givePassword(w, w.dm);
    expect(() => issueSetupCode(w.db, w.admin, w.admin2.id)).toThrow(/another System Administrator issues/);
  });

  it("AC-04 AC-03 a password ended while its person changes it stays ended", async () => {
    for (const end of ["role", "authenticator"]) {
      const w = await makeWorld(), who = end === "role" ? w.rep : w.approver;
      await givePassword(w, who);
      const saving = changeOwnPassword(w.db, w.fresh(who), PASSWORD, "Another-Pass-9921!");
      if (end === "role") grantRole(w.db, w.admin, who.id, "quality_approver", "A new Quality Approver.");
      else resetSecondFactor(w.db, w.admin, who.id, "The telephone was lost.");
      await expect(saving, end).rejects.toThrow(/cannot change its password now/);
      expect(w.fresh(who).has_password, end).toBe(0);
    }
  });

  it("AC-04 a role given while a password is being set is met before the password is kept", async () => {
    const w = await makeWorld();
    const code = issueSetupCode(w.db, w.admin, w.rep.id);
    const saving = setPasswordWithCode(w.db, "T-08", code, PASSWORD);
    grantRole(w.db, w.admin, w.rep.id, "quality_approver", "A new Quality Approver.");
    await expect(saving).rejects.toThrow(/roles were changed/);
    expect(getUser(w.db, w.rep.id)!.has_password).toBe(0);
    const secret = newSecret(), now = Date.now();
    await setPasswordWithCode(w.db, "T-08", code, PASSWORD, now, { code: codeAt(secret, now / 1000), secret });
    expect(getUser(w.db, w.rep.id)).toMatchObject({ has_password: 1, has_second_factor: 1 });
  });
});

describe("the writers of a training test", () => {
  const q = (n: number, place = `Section ${n}`) => ({ text: `Question number ${n}?`, place, many: false, answers: [{ text: `Right ${n}`, right: true }, { text: `Wrong ${n}`, right: false }] });
  /** The approver writes the first question, a colleague the rest, and the colleague then corrects the first. */
  async function written() {
    const w = await makeWorld(), { issue } = effectiveDocument(w), id = writeTest(w.db, w.controller, issue.id);
    const first = saveQuestion(w.db, w.approver, id, null, q(1));
    for (let n = 2; n < 6; n++) saveQuestion(w.db, w.controller, id, null, q(n));
    saveQuestion(w.db, w.controller, id, first, q(1, "Section 1.1"));
    return { w, issue, id };
  }

  it("TR-14 TR-15 whoever wrote a question stays its writer after a colleague corrects it, and in the next version", async () => {
    const { w, issue, id } = await written();
    expect(whyNotApprove(w.db, w.approver, getTest(w.db, id)!)).toMatch(/wrote none of it/);
    stopTest(w.db, w.controller, id, "Started again.");
    const next = writeTest(w.db, w.controller, issue.id), test = getTest(w.db, next)!;
    expect(new Set(writersOf(w.db, test))).toEqual(new Set([w.controller.id, w.approver.id]));
    sendTest(w.db, w.controller, next, 5, "The same questions.");
    expect(() => w.db.prepare("UPDATE tt_tests SET status = 'approved', approved_by = ?, approved_at = 'x' WHERE id = ?").run(w.approver.id, next)).toThrow(/did not write it/);
    grantRole(w.db, w.admin, w.dm.id, "quality_approver", "A second Quality Approver.");
    w.db.prepare("UPDATE tt_tests SET status = 'approved', approved_by = ?, approved_at = 'x' WHERE id = ?").run(w.dm.id, next);
    expect(needFor(w.db, { user_id: w.approver.id, issue_id: issue.id, kind: "read" } as unknown as Parameters<typeof needFor>[1])).toMatchObject({ state: "knows", part: "wrote" });
    expect(() => w.db.prepare("DELETE FROM tt_writers").run()).toThrow(/never deleted/);
    expect(() => w.db.prepare("UPDATE tt_writers SET user_id = 1").run()).toThrow(/never changed/);
  });

  it("TR-15 a writer who passed the test all the same does not sign that they were not tested", async () => {
    const { w, issue, id } = await written();
    sendTest(w.db, w.controller, id, 5, "");
    grantRole(w.db, w.admin, w.dm.id, "quality_approver", "A second Quality Approver.");
    w.db.prepare("UPDATE tt_tests SET status = 'approved', approved_by = ?, approved_at = 'x' WHERE id = ?").run(w.dm.id, id);
    const says = (passed: number | null) => requirePassed(w.db, { user_id: w.approver.id, issue_id: issue.id, kind: "read", passed } as unknown as Parameters<typeof requirePassed>[1]);
    expect([says(null), says(1)]).toEqual([" I wrote its test, so I was not tested with it.", ""]);
  });

  it("TR-14 AC-14 a store of schema 30 gains every writer its audit trail names, and is then the same as a new one", async () => {
    const { w, issue, id } = await written();
    stopTest(w.db, w.controller, id, "Started again.");
    const next = writeTest(w.db, w.controller, issue.id);
    w.db.exec("DROP TABLE tt_writers; DROP TRIGGER tt_questions_writer_new; DROP TRIGGER tt_questions_writer_changed; DROP TRIGGER tt_tests_approval_writers;");
    w.db.exec(MIGRATIONS[31]);
    for (const t of [id, next]) expect(new Set(writersOf(w.db, getTest(w.db, t)!))).toEqual(new Set([w.controller.id, w.approver.id]));
    const sqlite = process.getBuiltinModule("node:sqlite"), old = new sqlite.DatabaseSync(":memory:");
    old.exec(beforeSchema31(SCHEMA));
    for (let v = 31; v <= SCHEMA_VERSION; v += 1) old.exec(MIGRATIONS[v]);
    expect(shapeOf(old)).toEqual(shapeOf(openDb(":memory:")));
  });
});

describe("a document and what belongs to it", () => {
  it("DC-14 DC-02 its forms are cancelled before it, and nothing new is written under a cancelled document", async () => {
    const w = await makeWorld(), { document } = effectiveDocument(w), form = effectiveDocument(w, { type: "Form", parentCode: document.code, title: "Fridge log" }).document;
    const cancel = (code: string) => cancelDocument(w.db, w.approver, code, "QAS001-F01 request 9", "No longer needed.", TODAY);
    expect(() => cancel(document.code)).toThrow(new RegExp(`Cancel what belongs to ${document.code} first: ${form.code}`));
    cancel(form.code);
    cancel(document.code);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM issues WHERE status = 'effective'").get()).toEqual({ n: 0 });
    expect(() => createDocument(w.db, w.controller, { type: "Form", department: "QA", parentCode: document.code, title: "Another log", processOwner: "Quality Assurance", retention: "standard", authorId: w.author.id, requestRef: "R-10" })).toThrow(/is cancelled/);
  });

  it("DC-07 the original is signed on the day of its last review or later", async () => {
    const w = await makeWorld(), { issue } = documentInReview(w);
    expect(() => recordApproval(w.db, w.controller, issue.id, approval(w, { approvedOn: addDays(TODAY, -1) }), TODAY)).toThrow(/last review was recorded on 14 Dec 2026/);
    recordApproval(w.db, w.controller, issue.id, approval(w), TODAY);
    expect(getIssue(w.db, issue.id)!.status).toBe("approved");
  });
});

it("AT-06 no cell of an export starts as a formula, whatever stands before it", () => {
  for (const c of ["=", "+", "-", "@", "\t", "\r"]) expect(csvCell(`${c}1+1`)).toBe(`"'${c}1+1"`);
  expect(csvCell("Plain words")).toBe('"Plain words"');
});
