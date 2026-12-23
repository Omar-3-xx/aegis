import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proveActions, saveSopAction, type SopChoice } from "../src/lib/action-links.ts";
import { verifyChain } from "../src/lib/audit.ts";
import { approvePlan, capaLine, capaOf, countOfCapa, openCapa, plansOf, putOffCheck, recordCheck, savePlan, submitPlan, waitOf, whyNotCheck, type PlanInput } from "../src/lib/capa.ts";
import { keptCount } from "../src/lib/capa-count.ts";
import { suggestedAssessors, sopsTouched, touchedSaid } from "../src/lib/change-names.ts";
import { proposeChange, screenChange, type ChangeInput } from "../src/lib/change-control.ts";
import { issueCopy, recordCopyPrint } from "../src/lib/copy-work.ts";
import { getCopy } from "../src/lib/copies.ts";
import { classify, openDeviation } from "../src/lib/deviation-work.ts";
import {
  attachDraftFile, effectiveIssue, getDocument, getDocumentById, getIssue, issuesOf, openIssue, recordApproval, recordPeriodicReview, recordReview, reviewsOf, sendForReview, worksWith, type DocumentRow,
} from "../src/lib/documents.ts";
import { nearTitles } from "../src/lib/near-titles.ts";
import { nightSteps } from "../src/lib/night.ts";
import { actionsOfRecord, evidenceOf, getRecord, journalOfRecord, reportAction, verifyAction, withdrawAction } from "../src/lib/quality-record.ts";
import { sopOfAction } from "../src/lib/request-links.ts";
import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { setParam } from "../src/lib/settings.ts";
import { sendMinor } from "../src/lib/small-path.ts";
import {
  answerPeriodic, ask, askAtReview, decideRequest, decides, getRequest, listRequests, ownerOf, periodicAnswer, requestLabel, requestOfAction, requestsOfIssue, reviewStands, startRequest, startWith, stateOf, titlesAskedFor, withdrawRequest,
  type AskInput, type SopRequest, type StartInput,
} from "../src/lib/sop-requests.ts";
import { addDays, addMonths, addWorkingDays, cairoDay, cairoMinute } from "../src/lib/time.ts";
import { allWorkOf, todoFor } from "../src/lib/todo.ts";
import { addToMatrix, trainingOf } from "../src/lib/training.ts";
import type { User } from "../src/lib/users.ts";
import { approve, documentInReview, effectiveDocument, lastAudit, lastAuditOf, makeWorld, stripProtection, storePdf, TODAY, type World } from "./helpers.ts";

const clock = (day: string, time = "10:00") => vi.setSystemTime(new Date(`${day}T${time}:00.000+02:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(TODAY);
});
afterEach(() => vi.useRealTimers());

/** The world of the tests, with everybody in a department: Laila Mansour leads the two representatives of Sales. */
async function staffed() {
  const w = await makeWorld();
  const set = (u: User, department: string) => w.db.prepare("UPDATE users SET department = ? WHERE id = ?").run(department, u.id);
  for (const u of [w.dm, w.rep, w.rep2]) set(u, "Sales");
  for (const u of [w.controller, w.approver]) set(u, "Quality Assurance");
  set(w.reviewer, "Pharmacovigilance");
  set(w.author, "Human Resources");
  w.db.prepare("UPDATE users SET manager_hr_id = ? WHERE id = ?").run(w.approver.hr_id, w.controller.id);
  return { ...w, dm: w.fresh(w.dm), rep: w.fresh(w.rep), rep2: w.fresh(w.rep2), controller: w.fresh(w.controller), approver: w.fresh(w.approver), author: w.fresh(w.author) };
}
const input = (over: Partial<AskInput> = {}): AskInput => ({ kind: "new", title: "Receiving stock at night", code: "", why: "The driver leaves the boxes at the gate.", who: ["Sales"], soon: "normal", none: false, shown: [], ...over });
const paper = (w: World, signedOn = cairoDay()) => ({ signedOn, scan: storePdf(w, `signed request ${Math.random()}`) });
const agree = (w: World, id: number) => decideRequest(w.db, w.approver, id, { yes: true, reason: "", paper: paper(w) });
const start = (w: World, r: SopRequest, over: Partial<StartInput> = {}) => {
  const s = startWith(w.db, w.controller, r);
  return startRequest(w.db, w.controller, r.id, { title: s.title, department: s.department, owner: s.owner, retention: s.retention, authorId: s.authorId, forms: [], line: s.line, paper: null, ...over });
};
/** An SOP in use, whose text of its PDF is known. */
const inUse = (w: World, title: string, over: Parameters<typeof effectiveDocument>[1] = {}) => effectiveDocument(w, { title, ...over });
const work = (w: World, u: User, day = cairoDay()) => allWorkOf(w.db, w.fresh(u), day).map((i) => `${i.group} ${i.key.split(":")[0]} ${i.detail}`);
/** The same as the person reads it on Home, with the name of whoever has it (GEN-14). */
const reads = (w: World, u: User, key: string) => todoFor(w.db, w.fresh(u), cairoDay()).find((i) => i.key.startsWith(`${key}:`));
const says = (w: World, u: User, key: string, day = cairoDay()) => allWorkOf(w.db, w.fresh(u), day).find((i) => i.key.startsWith(`${key}:`));

describe("DC-44 asking for an SOP", () => {
  it("DC-44 whoever leads people asks in three questions, and it has a number, a day and a place in the audit trail", async () => {
    const w = await staffed();
    const r = ask(w.db, w.dm, input());
    expect(r).toMatchObject({ number: "REQ-2026-001", kind: "new", asker: "Laila Mansour", who: ["Sales"], due_on: addWorkingDays(TODAY, 5), decision: null, source: "person" });
    expect([stateOf(r), requestLabel(r)]).toEqual(["asked", "A new SOP: Receiving stock at night"]);
    expect(lastAudit(w.db)).toMatchObject({ action: "Request made (QAS001-F01)", entity_ref: "REQ-2026-001", actor_name: "Laila Mansour" });
    expect(ask(w.db, w.controller, input({ title: "Cleaning of the sample room" })).number).toBe("REQ-2026-002");
    clock("2027-01-04");
    expect(ask(w.db, w.dm, input({ title: "Parking of the vans" })).number).toBe("REQ-2027-001");
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("DC-44 a representative asks for a change to a document in use, never for a new one, and the Inspector asks for nothing", async () => {
    const w = await staffed();
    const { document } = inUse(w, "Keeping of samples");
    expect(() => ask(w.db, w.rep, input())).toThrow(/by whoever leads the people/);
    expect(() => ask(w.db, w.rep, input({ kind: "cancel", code: document.code }))).toThrow(/by whoever leads the people/);
    expect(() => ask(w.db, w.inspector, input({ kind: "change", code: document.code }))).toThrow(/reads only/);
    expect(ask(w.db, w.rep, input({ kind: "change", code: document.code, why: "Step 4 names a form we no longer have." }))).toMatchObject({ kind: "change", code: document.code, title: "Keeping of samples", who: [] });
  });

  it("DC-44 nothing is sent half: what is missing is said in words", async () => {
    const w = await staffed();
    for (const [over, says] of [[{ title: " " }, /title/], [{ why: "x" }, /what goes wrong today/], [{ who: [] }, /who will work by it/], [{ who: ["Nowhere"] }, /who will work by it/], [{ soon: "" }, /how soon/], [{ kind: "change", code: "QAS099" }, /no document with that code/]] as const) {
      expect(() => ask(w.db, w.dm, input(over)), JSON.stringify(over)).toThrow(says);
    }
    // A document that is still being written is not changed by a request, and the end of one is asked for once.
    const { document } = documentInReview(w, { title: "Keeping of samples" });
    expect(() => ask(w.db, w.controller, input({ kind: "change", code: document.code }))).toThrow(/not in use yet/);
    expect(listRequests(w.db, w.approver, true)).toEqual([]);
    const ends = input({ kind: "cancel", code: inUse(w, "Handling of complaints").document.code });
    ask(w.db, w.dm, ends);
    expect(() => ask(w.db, w.controller, ends)).toThrow(/already asked for/);
  });

  it("DC-44 the documents near a title are answered first, and only for the ones the person was shown", async () => {
    const w = await staffed();
    const { document } = inUse(w, "Receiving of returned products");
    inUse(w, "Handling of complaints");
    expect(nearTitles("Receiving stock at night", [document])).toEqual([document]);
    expect(nearTitles("The control of the general procedure", [document])).toEqual([]);
    // A word that stands in every second title brings nothing near.
    expect(nearTitles("General control of visitors", [{ code: "QAS009", title: "General control of samples" }])).toEqual([]);
    expect(() => ask(w.db, w.dm, input())).toThrow(`Near this one: ${document.code} Receiving of returned products.`);
    expect(() => ask(w.db, w.dm, input({ none: true, shown: ["QAS009"] }))).toThrow(/Near this one/);
    expect(() => ask(w.db, w.dm, input({ shown: [document.code] }))).toThrow(/Near this one/);
    expect(ask(w.db, w.dm, input({ none: true, shown: [document.code] })).number).toBe("REQ-2026-001");
    expect(() => ask(w.db, w.controller, input({ title: "receiving STOCK at night", none: true, shown: [document.code] }))).toThrow(/Laila Mansour already asked for it: REQ-2026-001/);
  });

  it("DC-44 what was asked for is never rewritten or deleted, only withdrawn by whoever asked or by Quality, before the writing starts", async () => {
    const w = await staffed();
    const r = ask(w.db, w.dm, input()), other = ask(w.db, w.dm, input({ title: "Parking of the vans" }));
    expect(() => w.db.prepare("UPDATE sop_requests SET why = 'Something else entirely.' WHERE id = ?").run(r.id)).toThrow(/never rewritten/);
    expect(() => w.db.prepare("DELETE FROM sop_requests WHERE id = ?").run(r.id)).toThrow(/never deleted/);
    expect(() => withdrawRequest(w.db, w.rep, r.id, "Not needed any more.")).toThrow(/not in your list/);
    expect(() => withdrawRequest(w.db, w.dm, r.id, "")).toThrow(/reason/);
    withdrawRequest(w.db, w.dm, r.id, "Not needed any more.");
    expect(stateOf(getRequest(w.db, r.id)!)).toBe("withdrawn");
    expect(() => agree(w, r.id)).toThrow(/withdrawn/);
    agree(w, other.id);
    start(w, getRequest(w.db, other.id)!);
    expect(() => withdrawRequest(w.db, w.dm, other.id, "Not needed any more.")).toThrow(/on its way/);
    expect(() => w.db.prepare("UPDATE sop_requests SET withdrawn_at = '2026-12-14', withdrawn_by = ?, withdrawn_why = 'Not needed' WHERE id = ?").run(w.dm.id, other.id)).toThrow(/before the writing starts/);
  });

  it("DC-44 AC-07 a request is read by whoever asked and by Quality, and the Inspector hears of it once it has ended", async () => {
    const w = await staffed();
    const r = ask(w.db, w.dm, input());
    const sees = (u: User) => listRequests(w.db, w.fresh(u), true).length;
    expect([w.dm, w.controller, w.approver, w.rep, w.reviewer, w.inspector].map(sees)).toEqual([1, 1, 1, 0, 0, 0]);
    decideRequest(w.db, w.approver, r.id, { yes: false, reason: "The driver was told to wait.", paper: paper(w) });
    expect([w.dm, w.rep, w.inspector].map(sees)).toEqual([1, 0, 1]);
  });
});

describe("DC-45 the decision", () => {
  it("DC-45 a Quality Approver decides on the signed form, whose scan is kept, and whoever asked reads the answer", async () => {
    const w = await staffed();
    const r = ask(w.db, w.dm, input());
    expect(says(w, w.approver, "req-decide")).toMatchObject({ group: "incoming", due: r.due_on });
    expect(reads(w, w.dm, "req-await")).toMatchObject({ group: "outgoing", detail: "With Youssef Kamal, to say whether it is needed" });
    const decide = (u: User, over = {}) => decideRequest(w.db, w.fresh(u), r.id, { yes: false, reason: "The driver was told to wait.", paper: paper(w), ...over });
    expect(() => decide(w.dm)).toThrow(/Name the Quality Approver/);
    expect(() => decide(w.approver, { paper: null })).toThrow(/scan of the signed request/);
    expect(() => decide(w.approver, { paper: paper(w, addDays(TODAY, 1)) })).toThrow(/day the request was signed/);
    expect(() => decide(w.approver, { paper: paper(w, addDays(TODAY, -1)) })).toThrow(/day the request was signed/);
    expect(() => decide(w.approver, { reason: "" })).toThrow(/why it is not needed/);
    decide(w.approver);
    expect(getRequest(w.db, r.id)).toMatchObject({ decision: "no", decider: "Youssef Kamal", recorder: "Youssef Kamal", signed_on: TODAY });
    expect(says(w, w.dm, "req-refused")).toMatchObject({ group: "notifications", detail: "Youssef Kamal says it is not needed: The driver was told to wait." });
    expect(() => decide(w.approver, { yes: true })).toThrow(/nothing to decide/);
  });

  it("DC-45 Document Control records it in the name of whoever signed, never in their own, and one scan is one request", async () => {
    const w = await staffed();
    const r = ask(w.db, w.dm, input()), second = ask(w.db, w.dm, input({ title: "Parking of the vans" })), scan = paper(w);
    const decide = (id: number, over = {}) => decideRequest(w.db, w.controller, id, { yes: true, reason: "", paper: scan, approverId: w.approver.id, ...over });
    for (const approverId of [undefined, w.controller.id, w.dm.id, w.admin.id]) expect(() => decide(r.id, { approverId })).toThrow(/Name the Quality Approver/);
    expect(decide(r.id)).toMatchObject({ decision: "yes", decider: "Youssef Kamal", recorder: "Mona Adel" });
    expect(() => decide(second.id)).toThrow(/signed form of REQ-2026-001/);
    // AC-08: a System Administrator decides nothing, whatever other role they hold.
    expect([decides(w.approver), decides({ ...w.approver, roles: [...w.approver.roles, "system_admin"] })]).toEqual([true, false]);
  });

  it("DC-45 the database refuses a decision by anybody else, one without its paper, and any change to it", async () => {
    const w = await staffed();
    const r = ask(w.db, w.dm, input()), scan = storePdf(w, "signed by hand");
    const set = (by: number, sha: string | null) => () => w.db.prepare("UPDATE sop_requests SET decision = 'yes', decided_by = ?, decided_at = '2026-12-14T09:00:00.000Z', recorded_by = ?, signed_on = ?, scan_sha256 = ? WHERE id = ?").run(by, by, sha ? TODAY : null, sha, r.id);
    expect(set(w.controller.id, scan)).toThrow(/by a Quality Approver/);
    expect(set(w.approver.id, null)).toThrow(/on the signed QAS001-F01/);
    agree(w, r.id);
    expect(() => w.db.prepare("UPDATE sop_requests SET decision = 'no', reason = 'Another answer' WHERE id = ?").run(r.id)).toThrow(/never changed/);
    expect(() => w.db.prepare("UPDATE sop_requests SET scan_sha256 = ? WHERE id = ?").run(scan, r.id)).toThrow(/never changed/);
    // One scan is the form of one request.
    const second = ask(w.db, w.dm, input({ title: "Parking of the vans" }));
    expect(() => w.db.prepare("UPDATE sop_requests SET signed_on = ?, scan_sha256 = (SELECT scan_sha256 FROM sop_requests WHERE id = ?) WHERE id = ?").run(TODAY, r.id, second.id)).toThrow(/UNIQUE/);
  });

  it("DC-45 AC-12 once Quality chose that it is signed in AEGIS, only the approver decides, and no paper is asked for", async () => {
    const w = await staffed();
    const r = ask(w.db, w.dm, input());
    setParam(w.db, w.approver, "P-11", "1", "Quality signs its requests in AEGIS.");
    expect(() => decideRequest(w.db, w.controller, r.id, { yes: true, reason: "", paper: null, approverId: w.approver.id })).toThrow(/A Quality Approver decides this/);
    expect(decideRequest(w.db, w.approver, r.id, { yes: true, reason: "", paper: null })).toMatchObject({ decision: "yes", scan_sha256: null });
    expect(start(w, getRequest(w.db, r.id)!).issue.status).toBe("draft");
  });
});

describe("DC-46 starting it", () => {
  it("DC-46 Document Control starts it with everything filled in: the code, the first issue, its forms and its author", async () => {
    const w = await staffed();
    const r = ask(w.db, w.dm, input());
    expect(() => start(w, r)).toThrow(/waiting for the decision/);
    expect(() => w.db.prepare("UPDATE sop_requests SET started_at = '2026-12-14', started_by = ?, issue_id = 1 WHERE id = ?").run(w.controller.id, r.id)).toThrow(/agreed/);
    expect(() => w.db.prepare("UPDATE sop_requests SET started_at = '2026-12-14', started_by = ?, issue_id = 1, signed_on = ?, scan_sha256 = ? WHERE id = ?").run(w.controller.id, TODAY, storePdf(w, "signed, and not agreed"), r.id)).toThrow(/agreed/);
    agree(w, r.id);
    expect(says(w, w.controller, "req-start")).toMatchObject({ group: "incoming", detail: "Agreed. Start it: the rest is filled in" });
    expect(reads(w, w.dm, "req-await")!.detail).toBe("Agreed. With Mona Adel, to start it");
    const s = startWith(w.db, w.controller, getRequest(w.db, r.id)!);
    expect(s).toMatchObject({ title: "Receiving stock at night", department: "SA", owner: "District Manager", authorId: w.dm.id, line: "First issue.", open: null });
    expect(() => startRequest(w.db, w.approver, r.id, { ...s, forms: [], paper: null })).toThrow(/role does not allow/);
    const { request, issue, added } = start(w, getRequest(w.db, r.id)!, { forms: ["Night receiving log"] });
    const doc = getDocumentById(w.db, issue.document_id)!;
    expect(added).toBe(false);
    expect(doc).toMatchObject({ type: "SOP", department: "SA", title: "Receiving stock at night", process_owner: "District Manager" });
    expect((lastAuditOf(w.db, "Document created") as { summary: string }).summary).toContain("(request REQ-2026-001, QAS001-F01 signed 14 Dec 2026)");
    expect([issue.issue_no, issue.status, issue.author_id]).toEqual([1, "draft", w.dm.id]);
    expect([request.issue_code, stateOf(request)]).toEqual([doc.code, "begun"]);
    expect(getDocument(w.db, `${doc.code}-F01`)).toMatchObject({ title: "Night receiving log" });
    expect(requestsOfIssue(w.db, issue.id).map((q) => q.number)).toEqual(["REQ-2026-001"]);
    expect(() => start(w, getRequest(w.db, r.id)!)).toThrow(/on its way/);
  });

  it("DC-46 the job titles of the people it was asked for are ready for its approval, as the staff list has them that day", async () => {
    const w = await staffed();
    const r = ask(w.db, w.dm, input());
    agree(w, r.id);
    const { issue } = start(w, getRequest(w.db, r.id)!);
    expect(titlesAskedFor(w.db, issue.id)).toEqual(["District Manager", "Medical Representative"]);
    w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(w.dm.id);
    expect(titlesAskedFor(w.db, issue.id)).toEqual(["Medical Representative"]);
    const all = ask(w.db, w.controller, input({ title: "Parking of the vans", who: ["*", "Sales"] }));
    expect(all.who).toEqual(["*"]);
  });

  it("DC-46 whoever decides on requests is never put forward to write, and two weeks with nothing written are said to the author", async () => {
    const w = await staffed();
    const r = ask(w.db, w.approver, input());
    agree(w, r.id);
    expect(startWith(w.db, w.controller, getRequest(w.db, r.id)!).authorId).toBe(w.controller.id);
    const { issue } = start(w, getRequest(w.db, r.id)!, { authorId: w.dm.id });
    expect(says(w, w.dm, "draft", addDays(TODAY, 13))!.detail).toBe("Your draft to finish");
    expect(says(w, w.dm, "draft", addDays(TODAY, 14))!.detail).toMatch(/Nothing is written after two weeks/);
    expect(issue.author_id).toBe(w.dm.id);
  });
});

describe("DC-47 a change to a document in use", () => {
  it("DC-47 it opens the next issue; a second reason goes to the issue on its way, and each issue says why it was opened", async () => {
    const w = await staffed();
    const { document, issue: first } = inUse(w, "Keeping of samples");
    const one = ask(w.db, w.rep, input({ kind: "change", code: document.code, why: "Step 4 names a form we no longer have." }));
    const two = ask(w.db, w.dm, input({ kind: "change", code: document.code, why: "The fridge has a new number." }));
    agree(w, one.id);
    agree(w, two.id);
    const opened = start(w, getRequest(w.db, one.id)!);
    expect(opened.issue).toMatchObject({ issue_no: 2, status: "draft", author_id: w.author.id, change_summary: "Step 4 names a form we no longer have." });
    expect(startWith(w.db, w.controller, getRequest(w.db, two.id)!).open!.id).toBe(opened.issue.id);
    const added = start(w, getRequest(w.db, two.id)!);
    expect([added.added, added.issue.id]).toEqual([true, opened.issue.id]);
    expect(issuesOf(w.db, document.id)).toHaveLength(2);
    expect(requestsOfIssue(w.db, opened.issue.id).map((q) => q.number)).toEqual([one.number, two.number]);
    expect(effectiveIssue(w.db, document.id)!.id).toBe(first.id);
    expect(lastAudit(w.db)).toMatchObject({ action: "Reason added", entity_ref: document.code });
  });

  it("DC-47 an issue that is signed and waits for its day takes no more reasons", async () => {
    const w = await staffed();
    const { document } = inUse(w, "Keeping of samples");
    const one = ask(w.db, w.rep, input({ kind: "change", code: document.code, why: "The fridge has a new number." }));
    agree(w, one.id);
    const s = start(w, getRequest(w.db, one.id)!);
    const two = ask(w.db, w.dm, input({ kind: "change", code: document.code, why: "Step 4 names a form we no longer have." }));
    agree(w, two.id);
    stripProtection(w.db);
    w.db.prepare("UPDATE issues SET status = 'approved' WHERE id = ?").run(s.issue.id);
    expect(() => start(w, getRequest(w.db, two.id)!)).toThrow(/waits for its day/);
  });
});

describe("DC-48 the periodic review", () => {
  /** An SOP of Sales in use, whose owner is the District Manager. */
  async function owned() {
    const w = await staffed();
    const { document, issue } = inUse(w, "Keeping of samples", { department: "SA" });
    w.db.prepare("UPDATE documents SET process_owner = 'District Manager' WHERE id = ?").run(document.id);
    const due = getIssue(w.db, issue.id)!.next_review_date!;
    return { w, document, issue: getIssue(w.db, issue.id)!, due };
  }

  it("DC-48 the owner of the work is asked first, sixty days before; thirty days before, it goes to the approver as it is", async () => {
    const { w, issue, due } = await owned();
    expect(says(w, w.dm, "periodic-owner", addDays(due, -61))).toBeUndefined();
    expect(says(w, w.dm, "periodic-owner", addDays(due, -60))).toMatchObject({ group: "incoming", due: addDays(due, -30) });
    expect(says(w, w.approver, "periodic-await", addDays(due, -60))!.detail).toBe("With Laila Mansour, to say whether the work is still done this way");
    expect(says(w, w.approver, "periodic", addDays(due, -30))).toMatchObject({ group: "incoming", detail: "Laila Mansour has not answered. Decide the review", due });
    expect(says(w, w.dm, "periodic-owner", addDays(due, -30))).toBeUndefined();
    clock(addDays(due, -50));
    expect(() => answerPeriodic(w.db, w.rep, issue.id, true, "Read it with the team.")).toThrow(/District Manager answers/);
    expect(() => answerPeriodic(w.db, w.dm, issue.id, true, "")).toThrow(/what you looked at/);
    expect(answerPeriodic(w.db, w.dm, issue.id, true, "Read it with the team: every step is still done.")).toBeNull();
    expect(() => answerPeriodic(w.db, w.dm, issue.id, true, "Read it with the team.")).toThrow(/already recorded/);
    expect(says(w, w.approver, "periodic")!.detail).toBe("Laila Mansour says the work is still done this way. Sign the review");
    recordPeriodicReview(w.db, w.approver, issue.id, "Its owner read it, and nothing changed.");
    expect(says(w, w.approver, "periodic")).toBeUndefined();
    expect(periodicAnswer(w.db, getIssue(w.db, issue.id)!)).toBeNull();
  });

  it("DC-48 an owner who says that something changed asks for the new issue by it, and the review is answered", async () => {
    const { w, document, issue, due } = await owned();
    clock(addDays(due, -50));
    const r = answerPeriodic(w.db, w.dm, issue.id, false, "We keep them in two fridges now.")!;
    expect(r).toMatchObject({ kind: "change", code: document.code, source: "periodic", why: "We keep them in two fridges now.", asker: "Laila Mansour" });
    expect(reviewStands(w.db, document, issue).request!.id).toBe(r.id);
    expect(work(w, w.approver).filter((x) => x.includes("periodic"))).toEqual([]);
    expect(() => askAtReview(w.db, w.approver, issue.id, "We keep them in two fridges.")).toThrow(/already asks/);
    // What the owner said is never changed, and nobody answers for an issue that is not in use.
    expect(() => w.db.prepare("UPDATE periodic_answers SET still = 1").run()).toThrow(/never changed/);
    expect(() => w.db.prepare("DELETE FROM periodic_answers").run()).toThrow(/never deleted/);
    expect(() => w.db.prepare("INSERT INTO periodic_answers (issue_id, review_on, still, note, by_id, at) VALUES (?, '2031-01-01', 1, 'Read it', ?, '2026-12-14')").run(issue.id, w.dm.id)).toThrow(/once for each review/);
    // Refused, it waits for the review again.
    decideRequest(w.db, w.approver, r.id, { yes: false, reason: "The second fridge is already in step 3.", paper: paper(w) });
    expect(says(w, w.approver, "periodic")!.group).toBe("incoming");
  });

  it("DC-48 no change is said once; at the review after it, the document is issued again", async () => {
    const { w, document, issue, due } = await owned();
    clock(due);
    recordPeriodicReview(w.db, w.approver, issue.id, "Nothing changed.");
    const again = getIssue(w.db, issue.id)!.next_review_date!;
    clock(again);
    expect(says(w, w.approver, "periodic")!.detail).toMatch(/At the second review it is issued again/);
    expect(() => recordPeriodicReview(w.db, w.approver, issue.id, "Nothing changed.")).toThrow(/asks for a new issue/);
    const r = askAtReview(w.db, w.approver, issue.id, "Its second review: a new number and date.");
    agree(w, r.id);
    start(w, getRequest(w.db, r.id)!);
    expect(openIssue(w.db, document.id)!.issue_no).toBe(2);
    expect(says(w, w.approver, "periodic")).toBeUndefined();
  });

  it("DC-48 the owner is the person or the job title the document names, else whoever leads its department; nobody is guessed", async () => {
    const w = await staffed();
    const of = (process_owner: string, department = "SA") => ownerOf(w.db, { process_owner, department } as DocumentRow)?.name ?? null;
    expect([of("Laila Mansour"), of("district manager"), of("The store keeper"), of("The store keeper", "HR"), of("The store keeper", "RA")]).toEqual(["Laila Mansour", "Laila Mansour", "Laila Mansour", "Dina Lotfy", null]);
    // Whoever only reads never owns a review.
    expect([of("Internal Auditor", "RA"), of(w.inspector.name)]).toEqual([null, "Laila Mansour"]);
  });
});

describe("DC-49 the end of a document", () => {
  /** An SOP with two forms, all in use. Another SOP names the first of them in its text. */
  async function withForms() {
    const w = await staffed();
    const { document } = inUse(w, "Keeping of samples");
    const f1 = effectiveDocument(w, { type: "Form", parentCode: document.code, title: "Fridge log" }).document, f2 = effectiveDocument(w, { type: "Form", parentCode: document.code, title: "Sample list" }).document;
    const other = inUse(w, "Handling of complaints");
    w.db.prepare("INSERT OR REPLACE INTO file_texts (sha256, content, made_at) VALUES (?, ?, '2026-12-14')").run(other.issue.file_sha256, `The reading is written on ${f1.code}, and ${f2.code}1 is another paper.`);
    return { w, document, f1, f2, other: other.document };
  }

  it("DC-49 its forms end with it, and one that another document names is asked about first", async () => {
    const { w, document, f1, f2, other } = await withForms();
    expect([worksWith(w.db, f1), worksWith(w.db, f2)]).toEqual([[other.code], []]);
    const r = ask(w.db, w.dm, input({ kind: "cancel", code: document.code, why: "The samples are kept by the supplier now." }));
    const decide = (forms?: Record<string, string>, by = w.approver) => decideRequest(w.db, by, r.id, { yes: true, reason: "", paper: paper(w), approverId: w.approver.id, forms });
    expect(() => decide({}, w.controller)).toThrow(/A Quality Approver decides this/);
    expect(() => decide()).toThrow(new RegExp(`${f1.code} is also named in ${other.code}`));
    expect(() => decide({ [f1.code]: f2.code })).toThrow(/Choose the SOP, policy or manual/);
    // Nothing of a refused decision is kept.
    expect([stateOf(getRequest(w.db, r.id)!), getDocument(w.db, document.code)!.cancelled]).toEqual(["asked", 0]);
    decide({ [f1.code]: other.code });
    expect([document, f1, f2].map((d) => getDocument(w.db, d.code)!.cancelled)).toEqual([1, 0, 1]);
    expect([effectiveIssue(w.db, document.id), effectiveIssue(w.db, f2.id)]).toEqual([null, null]);
    expect(effectiveIssue(w.db, f1.id)).not.toBeNull();
    expect(stateOf(getRequest(w.db, r.id)!)).toBe("done");
    expect(says(w, w.dm, "req-done")!.detail).toBe(`${document.code} is cancelled, as you asked`);
    expect(() => w.db.prepare("DELETE FROM forms_kept").run()).toThrow(/never deleted/);
  });

  it("DC-49 the training still open on the forms ends, and their printed copies are asked back", async () => {
    const { w, document, f1, f2 } = await withForms();
    addToMatrix(w.db, w.approver, "Medical Representative", f2.id, "Needed for the job.", TODAY);
    const copy = issueCopy(w.db, w.controller, effectiveIssue(w.db, f2.id)!.id, { department: "QA", place: "Van 4", holderId: w.rep.id });
    recordCopyPrint(w.db, w.controller, copy.id, "");
    const open = () => trainingOf(w.db, w.rep.id).filter((t) => t.status === "open").length;
    expect(open()).toBe(1);
    const r = ask(w.db, w.dm, input({ kind: "cancel", code: document.code, why: "The samples are kept by the supplier now." }));
    decideRequest(w.db, w.approver, r.id, { yes: true, reason: "", paper: paper(w), forms: { [f1.code]: "" } });
    expect(open()).toBe(0);
    expect(getDocument(w.db, f1.code)!.cancelled).toBe(1);
    expect(getCopy(w.db, copy.id)!.stand).toBe("to_collect");
    expect(work(w, w.rep).some((x) => /back to Document Control/.test(x))).toBe(true);
  });
});

// ── CAPA and change ──

const RECORD = { touches: "", department: "SA", site: "", ownRef: "", issueId: null, number: "" };
function capa(w: World, over: Partial<Parameters<typeof openCapa>[2]> = {}, today = cairoDay()) {
  return openCapa(w.db, w.controller, {
    ...RECORD, title: "Samples kept in a warm van", details: "Two vans read above 25 degrees.", ownerId: w.dm.id, source: "internal_audit", sourceRef: "Audit report 4 of 2026", foundOn: today, priority: "major", priorityReason: "Product quality may be touched.", psmfNote: false, different: true, ...over,
  }, today);
}
const act = (w: World, over = {}) => ({ kind: "corrective", text: "Say where samples stay in summer", proof: "The approved SOP", changeRef: "", ownerId: w.rep.id, dueOn: addDays(cairoDay(), 60), ...over });
const PLAN = { method: "Five whys", evidence: "The van log", cause: "No rule says where samples stay.", category: "procedure", whyPossible: "", elsewhere: "no", elsewhereWhere: "", pv: false, registration: false, maker: false, measure: "Readings above 25 degrees", effectiveWhen: "None in three months" } satisfies Omit<PlanInput, "checkerId">;
/** A CAPA with one action that changes an SOP, or needs a new one, whose plan is approved. */
function planned(w: World, sop: SopChoice, over: Partial<Parameters<typeof openCapa>[2]> = {}) {
  const id = capa(w, over);
  savePlan(w.db, w.dm, id, { ...PLAN, checkerId: w.reviewer.id });
  const a = saveSopAction(w.db, w.dm, "capa", id, null, act(w), "", sop);
  submitPlan(w.db, w.dm, id, cairoDay());
  return { id, a };
}
const approvePlanOf = (w: World, id: number, priority = "major") => approvePlan(w.db, w.approver, id, { priority, priorityReason: "Product quality may be touched.", consulted: "", longReason: "" }, cairoDay());

describe("CA-10 an action that changes an SOP", () => {
  it("CA-10 it names a document in use, and its request makes itself when the plan is approved, agreed with it", async () => {
    const w = await staffed();
    const { document } = inUse(w, "Keeping of samples");
    const id = capa(w);
    expect(() => saveSopAction(w.db, w.dm, "capa", id, null, act(w), "", { code: "QAS099", newTitle: "" })).toThrow(/Choose the SOP in use/);
    const { id: record, a } = planned(w, { code: document.code, newTitle: "" });
    expect(requestOfAction(w.db, a)).toBeNull();
    approvePlanOf(w, record);
    const r = requestOfAction(w.db, a)!;
    expect(r).toMatchObject({ kind: "change", code: document.code, decision: "yes", decider: "Youssef Kamal", asker: "Ahmed Samir", source: "action", action_no: 1, why: "Say where samples stay in summer" });
    // The paper stands until Quality says otherwise: nothing is opened without the signed form.
    expect(says(w, w.controller, "req-start")!.detail).toMatch(/Attach its signed form and start it/);
    expect(() => start(w, r)).toThrow(/scan of the signed request/);
    const { issue } = start(w, r, { paper: paper(w) });
    expect(issue.change_summary).toBe(`Say where samples stay in summer (${getRecord(w.db, record)!.number}/C1)`);
    expect(journalOfRecord(w.db, record)[0].comment).toBe(`${document.code} issue 02 opened`);
    expect(() => w.db.prepare("UPDATE action_documents SET new_title = 'Another one', document_id = NULL WHERE action_id = ?").run(a)).toThrow(/approved action is never changed/);
  });

  it("CA-10 AEGIS brings the proof when the issue is in use and everyone has signed; the owner reports nothing, and neither the owner nor the writer verifies it", async () => {
    const w = await staffed();
    const { id, a } = planned(w, { code: "", newTitle: "Samples in summer" });
    approvePlanOf(w, id);
    const r = requestOfAction(w.db, a)!;
    expect(r).toMatchObject({ kind: "new", title: "Samples in summer" });
    const { issue } = start(w, r, { authorId: w.controller.id, department: "SA", paper: paper(w) });
    const report = () => reportAction(w.db, w.rep, a, { report: "The SOP says it now.", document: { title: "The SOP", sha256: storePdf(w, "the sop") } }, cairoDay());
    expect(report).toThrow(/not in use yet/);
    expect(says(w, w.rep, "qa-through")!.detail).toMatch(/Waits for .* AEGIS reports it once that is in use and signed/);
    expect(proveActions(w.db)).toBe(0);
    // In use, with one of the three it is for still to sign.
    const document = getDocumentById(w.db, issue.document_id)!;
    for (const title of ["District Manager", "Medical Representative"]) addToMatrix(w.db, w.approver, title, document.id, "Needed for the job.", TODAY);
    attachDraftFile(w.db, w.controller, issue.id, storePdf(w, "summer"));
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    approve(w, issue.id, TODAY, TODAY);
    expect(getIssue(w.db, issue.id)!.status).toBe("effective");
    const sign = (u: User) => w.db.prepare("UPDATE training SET status = 'done', done_at = ? WHERE user_id = ? AND issue_id = ?").run(`${TODAY}T09:00:00.000Z`, u.id, issue.id);
    sign(w.dm);
    sign(w.rep);
    expect(proveActions(w.db)).toBe(0);
    expect(says(w, w.rep, "qa-through")!.detail).toMatch(/1 still to sign/);
    // DC-35: somebody still inside their first weeks holds nobody up.
    const joined = (day: string | null) => w.db.prepare("UPDATE users SET joined_on = ? WHERE id = ?").run(day, w.rep2.id);
    joined(TODAY);
    expect(sopOfAction(w.db, a, TODAY)!.left).toBe(0);
    joined(null);
    sign(w.rep2);
    // The night brings it, when nobody signed since the evening.
    expect(await nightSteps(w.db, w.dataDir, TODAY).find((s) => s.name === "Proof of actions")!.work()).toBe("1 ready to be looked at");
    expect(proveActions(w.db)).toBe(0);
    const done = actionsOfRecord(w.db, id).find((x) => x.id === a)!;
    expect(done).toMatchObject({ status: "reported", evidence: 1 });
    expect(done.report).toMatch(/3 people signed that they read it, the last on 14 Dec 2026/);
    expect(evidenceOf(w.db, id)[0]).toMatchObject({ added_by: "AEGIS (automatic)" });
    expect(() => verifyAction(w.db, w.rep, a, true, "", TODAY)).toThrow();
    expect(() => verifyAction(w.db, w.controller, a, true, "", TODAY)).toThrow(/You wrote/);
    verifyAction(w.db, w.approver, a, true, "", TODAY);
    expect(actionsOfRecord(w.db, id).find((x) => x.id === a)!.status).toBe("verified");
  });

  it("CA-10 the database takes no proof of another issue, and no verification by whoever wrote the SOP", async () => {
    const w = await staffed();
    const { document, issue: other } = inUse(w, "Keeping of samples");
    const { id, a } = planned(w, { code: document.code, newTitle: "" });
    approvePlanOf(w, id);
    const { issue } = start(w, requestOfAction(w.db, a)!, { paper: paper(w), authorId: w.author.id });
    const prove = (issueId: number) => () => w.db.prepare("UPDATE action_documents SET proof_issue_id = ?, proof_signed = 1, proof_at = '2026-12-14' WHERE action_id = ?").run(issueId, a);
    // One person has signed for each, so only what the issue is stands in the way.
    for (const i of [other, issue]) w.db.prepare("INSERT INTO training (user_id, document_id, issue_id, kind, title, assigned_at, due_on, status, done_at) VALUES (?, ?, ?, 'issue', 'Keeping of samples', '2026-12-14', '2026-12-20', 'done', '2026-12-14')").run(w.rep.id, document.id, i.id);
    expect(prove(other.id)).toThrow(/proven by the issue it asked for/);
    expect(prove(issue.id)).toThrow(/once that is in use/);
    w.db.prepare("UPDATE qa_actions SET status = 'reported', report = 'Done', reported_on = ? WHERE id = ?").run(TODAY, a);
    expect(() => w.db.prepare("UPDATE qa_actions SET status = 'verified', verified_on = ?, verified_by = ? WHERE id = ?").run(TODAY, w.author.id, a)).toThrow(/wrote the SOP/);
  });

  it("CA-10 an action that is withdrawn takes its request with it, and one added after the approval makes its own at once", async () => {
    const w = await staffed();
    const { document } = inUse(w, "Keeping of samples");
    const { id, a } = planned(w, { code: document.code, newTitle: "" });
    approvePlanOf(w, id);
    const second = saveSopAction(w.db, w.approver, "capa", id, null, act(w, { text: "Say who reads the van log" }), "It was forgotten.", { code: "", newTitle: "Reading of the van log" });
    expect(requestOfAction(w.db, second)).toMatchObject({ kind: "new", title: "Reading of the van log", decision: "yes" });
    expect(() => withdrawRequest(w.db, w.controller, requestOfAction(w.db, a)!.id, "Not needed.")).toThrow(/Withdraw that action/);
    withdrawAction(w.db, w.approver, a, "The vans are cooled now.", TODAY);
    expect(stateOf(requestOfAction(w.db, a)!)).toBe("withdrawn");
    expect(stateOf(requestOfAction(w.db, second)!)).toBe("agreed");
  });
});

describe("CA-11 did it work", () => {
  const typed = (iso: string) => cairoMinute(iso);
  /** A deviation of Purchasing with this kind of cause, found on this day. */
  function deviation(w: World, day: string, category = "equipment") {
    clock(day);
    const at = (hour: number) => `${day}T${String(hour).padStart(2, "0")}:00:00.000Z`;
    const id = openDeviation(w.db, w.rep, {
      ...RECORD, department: "PU", planned: false, title: `Warm store on ${day}`, details: "The logger read 29 °C.", ownerId: w.controller.id, origin: "internal", type: "procedure", foundAt: typed(at(8)), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The cooler was restarted.",
      registered: "no", maker: "", extRef: "", lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "", batches: [],
    }, at(8));
    classify(w.db, w.approver, id, { class: "minor", reason: "No product left the store.", impact: "None.", others: "Only this store.", falsified: false, safety: false, authority: false, leadId: w.rep2.id }, at(9));
    sendMinor(w.db, w.rep2, id, { cause: "The timer was reset.", category, why: category === "people" ? "The switch has no cover, and stands beside the light." : "", correction: "It was set again.", at: typed(at(10)), document: null, checked: false }, at(10));
    return getRecord(w.db, id)!.number;
  }
  /** A CAPA from the deviation of 10 March, its one action verified on 10 April, waiting for its check on 10 July. */
  async function done(category = "equipment") {
    const w = await staffed();
    const before = [deviation(w, "2027-01-05", category), deviation(w, "2027-02-01", category), deviation(w, "2027-02-10", "people" === category ? "equipment" : "people")];
    const source = deviation(w, "2027-03-10", category);
    const id = capa(w, { source: "deviation", sourceRef: source, department: "PU", foundOn: "2027-03-10" });
    savePlan(w.db, w.dm, id, { ...PLAN, checkerId: w.reviewer.id });
    const a = saveSopAction(w.db, w.dm, "capa", id, null, act(w), "", { code: "", newTitle: "" });
    submitPlan(w.db, w.dm, id, cairoDay());
    approvePlanOf(w, id);
    clock("2027-04-10");
    reportAction(w.db, w.rep, a, { report: "The timer is locked.", document: { title: "The photograph", sha256: storePdf(w, "photograph") } }, cairoDay());
    verifyAction(w.db, w.controller, a, true, "", cairoDay());
    return { w, id, source, before };
  }

  it("CA-11 the problem is counted over the same number of days before it was found and after its last action, and kept with the check", async () => {
    const { w, id, source, before } = await done();
    const later = deviation(w, "2027-05-20");
    const check = plansOf(w.db, id)[0].check_on!;
    clock(check);
    expect(check).toBe("2027-07-10");
    const c = countOfCapa(w.db, getRecord(w.db, id)!, check)!;
    // 91 days: from 10 April to 10 July, and so back from 10 March to 10 December. The deviation with another kind of cause is not one of them.
    expect([c.days, c.before.from, c.before.to, c.after.from, c.after.to]).toEqual([91, "2026-12-10", "2027-03-10", "2027-04-11", "2027-07-10"]);
    expect([c.before.numbers, c.after.numbers]).toEqual([[before[0], before[1], source], [later]]);
    expect(c.counted).toMatch(/^Deviations of .* whose cause is /);
    expect(keptCount(w.db, id, 1)).toBeNull();
    recordCheck(w.db, w.reviewer, id, { effective: true, result: "One in three months, after three.", document: null }, check);
    clock(addDays(check, 3));
    deviation(w, addDays(check, 3));
    expect(keptCount(w.db, id, 1)).toEqual(c);
    expect(journalOfRecord(w.db, id)[0].detail).toMatch(/AEGIS counted: 3 in the 91 days before it was found, 1 in the 91 days after its last action/);
    expect(() => w.db.prepare("UPDATE capa_counts SET days = 1").run()).toThrow(/never changed/);
  });

  it("CA-11 where there is nothing to count, AEGIS says nothing", async () => {
    const w = await staffed();
    const { id } = planned(w, { code: "", newTitle: "" });
    expect(countOfCapa(w.db, getRecord(w.db, id)!, addMonths(TODAY, 6))).toBeNull();
    expect(capaOf(w.db, id).source_ref).toBe("Audit report 4 of 2026");
  });

  it("CA-11 too little work to judge it by: the check is put off once, by one quarter, with why", async () => {
    const { w, id } = await done();
    const check = plansOf(w.db, id)[0].check_on!;
    clock(check);
    expect(() => putOffCheck(w.db, w.dm, id, "Only four deliveries came since.", check)).toThrow();
    expect(() => putOffCheck(w.db, w.reviewer, id, "", check)).toThrow(/reason/);
    expect(putOffCheck(w.db, w.reviewer, id, "Only four deliveries came since.", check)).toBe("2027-10-10");
    expect(waitOf(w.db, id, 1)).toMatchObject({ from_on: check, to_on: "2027-10-10", by_name: "Salma Hegazy" });
    expect(whyNotCheck(w.db, w.reviewer, getRecord(w.db, id)!, check)).toMatch(/10 Oct 2027/);
    clock("2027-10-10");
    expect(() => putOffCheck(w.db, w.reviewer, id, "Only four deliveries came since.", "2027-10-10")).toThrow(/already put off once/);
    expect(() => w.db.prepare("INSERT INTO capa_waits (record_id, rev, from_on, to_on, reason, by_id, at) VALUES (?, 1, '2027-10-10', '2028-01-10', 'Again and again', ?, '2027-10-10')").run(id, w.reviewer.id)).toThrow(/put off once/);
    recordCheck(w.db, w.reviewer, id, { effective: true, result: "None since.", document: null }, "2027-10-10");
    expect(capaLine(w.db, getRecord(w.db, id) as Parameters<typeof capaLine>[1], "2027-10-10").state).toBe("close");
  });
});

describe("CC-12, CC-13 a change", () => {
  const change = (w: World, over: Partial<ChangeInput> = {}) => proposeChange(w.db, w.dm, {
    ...RECORD, title: "Move the returns area to room 4", details: "Returns go to room 4, as STS001 says for the others.", ownerId: w.controller.id, type: "premises", todayIs: "Returns stand by the gate.", reason: "The gate is too warm in summer.", external: false, wantedOn: "", ...over,
  } as ChangeInput, cairoDay());

  it("CC-12 one that is a document only goes on as its request, in the name of whoever proposed it, and nothing is written twice", async () => {
    const w = await staffed();
    const { document } = inUse(w, "Keeping of samples");
    const id = change(w), number = getRecord(w.db, id)!.number;
    const screen = (about: { code: string; title: string } | null, note = "Only the form is reworded.") => screenChange(w.db, w.controller, id, "document", note, cairoDay(), about);
    expect(() => screen(null)).toThrow(/Choose the document it changes/);
    expect(() => screen({ code: "QAS099", title: "" })).toThrow(/Choose the document in use/);
    expect(() => screen({ code: document.code, title: "" }, "")).toThrow(/reason/);
    expect([getRecord(w.db, id)!.state, listRequests(w.db, w.approver, true)]).toEqual(["screen", []]);
    screen({ code: document.code, title: "" });
    const [r] = listRequests(w.db, w.approver, true);
    expect(r).toMatchObject({ kind: "change", code: document.code, asker: "Laila Mansour", source: "change", record_number: number, decision: null });
    expect(r.why).toBe("Returns go to room 4, as STS001 says for the others.\nThe gate is too warm in summer.");
    expect(getRecord(w.db, id)).toMatchObject({ state: "rejected", conclusion: `A document only: the request form of QAS001. It goes on as ${r.number}. Only the form is reworded.` });
    // Its decision is made on the request; the change that was no change is not touched again.
    agree(w, r.id);
    expect(start(w, getRequest(w.db, r.id)!).issue.issue_no).toBe(2);
  });

  it("CC-13 AEGIS puts a name beside each part with why, from the documents the request names and who works by them", async () => {
    const w = await staffed();
    const { document } = inUse(w, "Keeping of samples", { department: "SA" });
    w.db.prepare("UPDATE documents SET process_owner = 'District Manager' WHERE id = ?").run(document.id);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Needed for the job.", TODAY);
    const r = getRecord(w.db, change(w, { details: `Returns go to room 4, not as ${document.code.toLowerCase()} says.` }))!;
    const [s] = sopsTouched(w.db, r);
    expect(touchedSaid(s)).toBe(`${document.code} Keeping of samples: 2 people of Sales work by it`);
    const names = suggestedAssessors(w.db, r, "premises");
    expect(names.documents).toMatchObject({ person: { name: "Laila Mansour" }, why: `owns ${document.code}, which the request names` });
    expect(names.training).toMatchObject({ person: { name: "Laila Mansour" }, why: `leads Sales, whose people work by ${document.code}` });
    expect(names.store).toMatchObject({ person: { name: "Laila Mansour" }, why: "leads Sales, where the change is made" });
    expect(names.quality).toMatchObject({ person: { name: "Youssef Kamal" } });
    // A request that names no document has nobody guessed for it, and an Inspector is never put forward.
    const other = suggestedAssessors(w.db, getRecord(w.db, change(w))!, "premises");
    expect(other.documents).toMatchObject({ person: { name: "Mona Adel" }, why: "is of Document Control" });
    expect(Object.values(other).map((x) => x!.person.name)).not.toContain("Sherif Nabil");
    expect(sopsTouched(w.db, getRecord(w.db, change(w))!)).toEqual([]);
  });
});

describe("the older documents", () => {
  it("DC-13 DC-47 a document approved before is untouched, and its next issue is asked for like any other", async () => {
    const w = await staffed();
    const { issue } = documentInReview(w, { title: "Keeping of samples" });
    recordApproval(w.db, w.controller, issue.id, { approverId: w.approver.id, approvedOn: TODAY, scanHash: storePdf(w, "signed"), effectiveDate: addDays(TODAY, 14), jobTitles: ["Medical Representative"] }, TODAY);
    expect(requestsOfIssue(w.db, issue.id)).toEqual([]);
  });
});
