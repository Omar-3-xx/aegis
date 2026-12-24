import { describe, expect, it, vi } from "vitest";
import { addAuditor, addProcesses, areas, auditors } from "../src/lib/audit-plan.ts";
import { auditTeam } from "../src/lib/audit-record.ts";
import { confirmIndependent, openAudit, recordStep, withdrawAudit } from "../src/lib/audit-work.ts";
import { approvePlan as approveCapaPlan, cancelCapa, openCapa, savePlan, submitPlan } from "../src/lib/capa.ts";
import { returnCopies, issueCopy, recordCopyPrint } from "../src/lib/copy-work.ts";
import { attachDraftFile, openRevision, recordReview, reviewsOf, sendForReview } from "../src/lib/documents.ts";
import { forHumanResources, leaversHold, qualityDays, workInNameOf } from "../src/lib/for-phoenix.ts";
import { reportAction, saveAction, verifyAction } from "../src/lib/quality-record.ts";
import { replaceReviewer, whatIsReadTogether } from "../src/lib/review-round.ts";
import { applyFeed, type FeedPerson } from "../src/lib/staff-link.ts";
import { addPlanItem, approvePlan, cancelPlanItem, createPlan, planItems, recordHeld, updatePlanItem, type ItemInput } from "../src/lib/training-plan.ts";
import { todoFor } from "../src/lib/todo.ts";
import { addDays, addHours, cairoMinute } from "../src/lib/time.ts";
import { listUsers, type User } from "../src/lib/users.ts";
import { effectiveDocument, givePassword, makeWorld, PASSWORD, storePdf, TODAY, type World } from "./helpers.ts";

const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const NOW = Date.parse(T0);

/** The staff list is read, with these people changed in it. */
function read(w: World, change: Record<string, Partial<FeedPerson>> = {}, today = TODAY) {
  const employees: FeedPerson[] = listUsers(w.db).map((u) => ({
    hrId: u.hr_id, fullName: u.name, workEmail: u.email, jobTitle: u.job_title, department: u.department, managerHrId: u.manager_hr_id,
    status: "active", joiningDate: u.joined_on ?? "2025-01-05", leavingDate: null, ...change[u.hr_id],
  }));
  applyFeed(w.db, { generatedAt: T0, employees }, "Phoenix", today);
}
const holds = (w: World, u: User) => leaversHold(w.db).find((l) => l.hrId === u.hr_id);
const opened = (w: World, title: string, owner: User) => openCapa(w.db, w.controller, {
  title, details: "The sample fridge read 11 degrees for nine hours.", touches: "", department: "SA", site: "", ownRef: "", ownerId: owner.id, issueId: null, source: "internal_audit", sourceRef: "Audit report 4 of 2026",
  foundOn: TODAY, priority: "minor", priorityReason: "No product was touched.", number: "", psmfNote: false, different: true,
}, TODAY);
/** A CAPA of the owner's with its plan approved, and one action given to somebody. */
function capa(w: World, title: string, owner: User, actor: User, dueOn: string) {
  const id = opened(w, title, owner);
  savePlan(w.db, owner, id, {
    method: "Five whys with the team", evidence: "Temperature log, 12 December", cause: "Nobody is named to read the alarm at night.", category: "procedure", whyPossible: "", elsewhere: "no", elsewhereWhere: "",
    pv: false, registration: false, maker: false, measure: "Readings above 8 degrees in the log", effectiveWhen: "None in three months", checkerId: w.reviewer.id,
  });
  const action = saveAction(w.db, owner, "capa", id, null, { kind: "corrective", text: "Name the person on call for the alarm", proof: "The signed rota", changeRef: "", ownerId: actor.id, dueOn });
  submitPlan(w.db, owner, id, TODAY);
  approveCapaPlan(w.db, w.approver, id, { priority: "minor", priorityReason: "No product was touched.", consulted: "", longReason: "" }, TODAY);
  return action;
}

describe("what a leaver still has (SL-08)", () => {
  it("SL-08 a leaver's printed copies are named with their document, number and place, until they are handed back", async () => {
    const w = await makeWorld();
    const { document, issue } = effectiveDocument(w);
    const copy = issueCopy(w.db, w.controller, issue.id, { department: "QA", place: "Van 4", holderId: w.rep2.id }, T0);
    recordCopyPrint(w.db, w.controller, copy.id, "", T0);
    read(w);
    // Nobody leaves, so nobody is in the answer, whatever they keep.
    expect(leaversHold(w.db)).toEqual([]);
    read(w, { "T-09": { leavingDate: "2026-12-31" } });
    const kept = { code: document.code, title: document.title, copy: "01", issue: "01", department: "Quality Assurance", place: "Van 4", since: TODAY };
    expect(holds(w, w.rep2)).toMatchObject({ hrId: "T-09", copies: [kept] });
    // The day comes, the account is closed, and the copy is still out.
    read(w, { "T-09": { leavingDate: "2026-12-31" } }, "2026-12-31");
    expect(w.fresh(w.rep2).status).toBe("disabled");
    expect(holds(w, w.rep2)).toEqual({ hrId: "T-09", copies: [kept], work: [] });
    returnCopies(w.db, w.controller, [copy.id], "2026-12-31", "Handed to Quality.", "2026-12-31T10:00:00.000Z");
    // Nothing is said of somebody who was looked at, by name and not by silence.
    expect(leaversHold(w.db)).toEqual([{ hrId: "T-09", copies: [], work: [] }]);
  });

  it("SL-08 what stands in their name is named, and still named after they have left", async () => {
    const w = await makeWorld();
    capa(w, "Cold samples stored above 8 degrees", w.rep2, w.rep2, "2027-01-10");
    capa(w, "Wrong leaflet in a carton", w.dm, w.rep2, "2026-12-20");
    // Done, or of a CAPA that was cancelled: neither waits for a new owner.
    const action = capa(w, "Visitor book without names", w.dm, w.rep2, "2026-12-18");
    const rota = { title: "Signed rota", sha256: storePdf(w, "the signed rota") };
    reportAction(w.db, w.rep2, action, { report: "The rota is signed and on the wall.", document: rota }, TODAY);
    verifyAction(w.db, w.controller, action, true, "", TODAY);
    cancelCapa(w.db, w.approver, opened(w, "Lamp of the cold room", w.rep2), "The lamp was changed.", TODAY);
    const named = [
      { what: "CAPA", ref: "CAPA-2026-001", due: null },
      { what: "Action to do", ref: "CAPA-2026-002", due: "2026-12-20" },
      { what: "Action to do", ref: "CAPA-2026-001", due: "2027-01-10" },
    ];
    expect(workInNameOf(w.db, w.rep2.id)).toEqual(named);
    read(w, { "T-09": { status: "left", leavingDate: TODAY } });
    // Their own list is empty from that day, so it is no answer.
    expect(todoFor(w.db, w.fresh(w.rep2), TODAY).filter((i) => i.group === "incoming")).toEqual([]);
    expect(holds(w, w.rep2)!.work).toEqual(named);
  });

  it("SL-08 a review that waits is in the reviewer's name, and one that was given or passed on is not", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    const next = openRevision(w.db, w.controller, document.code, w.author.id, "Adds a step.");
    attachDraftFile(w.db, w.controller, next.id, storePdf(w, "the next issue"));
    sendForReview(w.db, w.controller, next.id, [w.reviewer.id], TODAY);
    const [review] = reviewsOf(w.db, next.id);
    expect(workInNameOf(w.db, w.reviewer.id)).toEqual([{ what: "Document to review", ref: document.code, due: review.due_on }]);
    // Given to somebody else, it is theirs, and no longer stands in the name of whoever had it.
    replaceReviewer(w.db, w.controller, review.id, w.controller.id, addDays(review.due_on, 1));
    expect(workInNameOf(w.db, w.reviewer.id)).toEqual([]);
    expect(workInNameOf(w.db, w.controller.id)).toHaveLength(1);
    const passedOn = reviewsOf(w.db, next.id).find((r) => r.reviewer_id === w.controller.id)!;
    recordReview(w.db, w.controller, passedOn.id, "no_comments", "", whatIsReadTogether(w.db, next.id));
    expect(workInNameOf(w.db, w.controller.id)).toEqual([]);
    // Until it is approved, the draft is its writer's.
    expect(workInNameOf(w.db, w.author.id)).toEqual([{ what: "Document being written", ref: document.code, due: null }]);
  });
});

const item = (topic: string, plannedOn: string): ItemInput => ({ topic, target: "", trainer: "Quality", method: 3, plannedMonth: plannedOn.slice(0, 7), plannedOn });

/** An audit of the store, by Laila, of the work Rania heads. */
async function anAudit() {
  const w = await makeWorld();
  addProcesses(w.db, w.controller, T0);
  addAuditor(w.db, w.controller, { userId: w.dm.id, name: "", firm: "", training: "QAS011 and audit technique, 2 December 2026." }, T0);
  const id = openAudit(w.db, w.controller, {
    type: "for_cause", areaId: areas(w.db).find((a) => a.name === "Storage and distribution (the store)")!.id, year: 0, month: 0, followsId: 0, cause: "Two complaints about warm stock in one month.",
    objectives: "To see whether the store keeps its temperature.", criteria: "GSDP and QAS011.", leadId: auditors(w.db)[0].id, ownerId: 0, auditeeId: w.rep2.id, contact: "", startsOn: "2026-12-29", endsOn: "2026-12-30", number: "", ownRef: "", issueId: null, reason: "",
  }, T0);
  const notice = () => recordStep(w.db, w.controller, id, { kind: "notice", at: cairoMinute(h(2)), ref: "Letter 118", detail: "The temperature logs of November. By e-mail.", findingId: 0, document: null }, h(2));
  return { w, id, notice };
}

describe("the days of audits and training (SL-09)", () => {
  it("SL-09 an audit is given from its notice on, with who leads it and who is audited, and never once it is withdrawn", async () => {
    const { w, id, notice } = await anAudit();
    confirmIndependent(w.db, w.dm, id, auditTeam(w.db, id)[0].id, "", null, h(1));
    // Rania has not been told of it, so Phoenix does not tell her.
    expect(qualityDays(w.db, TODAY)).toEqual([]);
    notice();
    const day = { kind: "audit", what: "Audit", about: "Storage and distribution (the store)", from: "2026-12-29", to: "2026-12-30", people: ["T-09", "T-07"] };
    expect(qualityDays(w.db, TODAY)).toEqual([day]);
    // It is held for a cause, and that is not for a screen about leave.
    expect(JSON.stringify(qualityDays(w.db, TODAY))).not.toMatch(/cause/i);
    // Whoever has left is needed by no day.
    w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(w.dm.id);
    expect(qualityDays(w.db, TODAY)).toEqual([{ ...day, people: ["T-09"] }]);
    // Three months after its last day it is of no use to a request for leave.
    expect(qualityDays(w.db, "2027-04-01")).toHaveLength(1);
    expect(qualityDays(w.db, "2027-04-03")).toEqual([]);
    withdrawAudit(w.db, w.approver, id, "The store moves in January.", h(3));
    expect(qualityDays(w.db, TODAY)).toEqual([]);
  });

  it("SL-09 a day of the approved training plan is given with whom it is for; a draft, a cancelled item and an item with no day are not", async () => {
    const w = await makeWorld();
    await givePassword(w, w.approver);
    const plan = createPlan(w.db, w.controller, 2026, "", TODAY);
    for (const [n, it] of planItems(w.db, plan.id).entries()) updatePlanItem(w.db, w.controller, it.id, n ? { ...item(it.topic, "2026-12-31"), plannedOn: "" } : item(it.topic, "2026-12-28"), "", TODAY);
    const field = addPlanItem(w.db, w.controller, plan.id, { ...item("Field safety", "2026-12-20"), target: "Medical Representative" }, "", TODAY);
    const gone = addPlanItem(w.db, w.controller, plan.id, item("Soft skills", "2026-12-22"), "", TODAY);
    expect(qualityDays(w.db, TODAY)).toEqual([]);
    await approvePlan(w.db, w.approver, plan.id, PASSWORD, NOW);
    cancelPlanItem(w.db, w.controller, gone.id, "The trainer is not free.", TODAY);
    const days = qualityDays(w.db, TODAY);
    expect(days.map((d) => [d.kind, d.what, d.about, d.from, d.to])).toEqual([["training", "Training", "Field safety", "2026-12-20", "2026-12-20"], ["training", "Training", "GMP and GVP refresher", "2026-12-28", "2026-12-28"]]);
    expect(days[0].people.sort()).toEqual(["T-08", "T-09"]);
    expect(days[1].people.length).toBe(listUsers(w.db).filter((u) => u.status === "active").length);
    // Held on another day: that is the day.
    recordHeld(w.db, w.controller, field.id, { heldOn: "2026-12-13", attendeeIds: [w.rep.id], fileHash: null, note: "Held a week early, in the field." }, TODAY);
    expect(qualityDays(w.db, TODAY)[0]).toMatchObject({ about: "Field safety", from: "2026-12-13" });
  });
});

const host = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("../src/server/context.ts", () => ({ db: () => host.store }));

describe("only Phoenix reads it, and it changes nothing (SL-01, SL-08)", () => {
  it("SL-08 SL-01 it is given to Phoenix's own token only, says nothing of what a record is about, and writes nothing", async () => {
    const w = await makeWorld();
    capa(w, "Patient Mariam Adly was ill", w.rep2, w.rep2, "2026-12-20");
    read(w, { "T-09": { leavingDate: "2026-12-31" } });
    host.store = w.db;
    const { GET } = await import("../app/api/phoenix/hr/route.ts");
    const ask = (authorization?: string) => GET(new Request("http://localhost:3200/api/phoenix/hr", authorization ? { headers: { authorization } } : {}));
    const token = "a-token-of-the-tests-0123456789-abcdef";
    vi.stubEnv("AEGIS_MESSAGES_TOKEN", "");
    expect(ask(`Bearer ${token}`).status).toBe(401);
    vi.stubEnv("AEGIS_MESSAGES_TOKEN", token);
    for (const wrong of [undefined, token, `Bearer ${token}x`, "Bearer "]) expect(ask(wrong).status, wrong).toBe(401);
    const changes = () => (w.db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
    const before = changes();
    const answer = ask(`Bearer ${token}`);
    expect([answer.status, answer.headers.get("cache-control")]).toEqual([200, "no-store"]);
    const said = (await answer.json()) as ReturnType<typeof forHumanResources>;
    expect(changes()).toBe(before);
    expect(said.leavers).toEqual([{ hrId: "T-09", copies: [], work: [{ what: "CAPA", ref: "CAPA-2026-001", due: null }, { what: "Action to do", ref: "CAPA-2026-001", due: "2026-12-20" }] }]);
    expect(JSON.stringify(said)).not.toMatch(/Mariam|fridge|alarm|Rania/);
    vi.unstubAllEnvs();
  });
});
