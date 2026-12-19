import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import {
  areasOf, attachDocument, documentsOf, editIssue, getQualityIssue, issueFor, issueName, issueNames, journalOfIssue, listIssues, openAttached, peopleOf, seenIssue, setAreas, setFavouriteIssue, setPrivacy, valuesOf, writeEntry,
  type EditInput, type View,
} from "../src/lib/issue-manager.ts";
import {
  actionTypes, addField, addListItem, addStep, canLoadStart, companies, contacts, fieldsOf, issueType, issueTypes, listItems, loadStart, paths, removeStep, saveActionType, saveCompany, saveContact, saveIssueType, setRetired, stepsOf,
  type IssueTypeInput,
} from "../src/lib/issue-setup.ts";
import {
  actionsOf, addAction, cancelIssue, canRaiseType, clearIssue, completeAction, currentRound, raiseIssue, redirectAction, reopenIssue, returnAction, startWorkflow, withdrawAction, type RaiseInput,
} from "../src/lib/issue-workflow.ts";
import { exportReport, reportsFor, runReport } from "../src/lib/reports.ts";
import { screensFor } from "../src/lib/screens.ts";
import { modulesFor } from "../src/server/modules.ts";
import { openDb } from "../src/lib/store/db.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "../src/lib/store/schema.ts";
import { addDays, cairoDay } from "../src/lib/time.ts";
import { todoFor, waitingCount } from "../src/lib/todo.ts";
import { actorOf, disableUser, getUser, grantRole, type User } from "../src/lib/users.ts";
import { beforeSchema21, beforeSchema8, effectiveDocument, lastAudit, makeWorld, shapeOf, storePdf, TODAY, type World } from "./helpers.ts";

const WHY = "Asked for by Quality.";
const NOT_YOURS = /not in your Issue Manager/;

/** A world with the proposed start: Document Control handles, the Quality Approver reviews and clears. */
async function quality() {
  const w = await makeWorld();
  loadStart(w.db, w.approver, w.controller.id);
  return w;
}

const typeOf = (w: World, name: string) => issueTypes(w.db, true).find((t) => t.name === name)!;
const field = (w: World, type: string, label: string) => fieldsOf(w.db, typeOf(w, type).id, true).find((f) => f.label === label)!.id;
const leaves = (w: World, u: User) => disableUser(w.db, actorOf(w.admin), u.id, null, "The person left the company.");
const blank = { companyId: null, contactId: null, severityId: null, categoryId: null, productId: null };

function raise(w: World, by: User = w.rep, over: Partial<RaiseInput> = {}) {
  return raiseIssue(w.db, by, {
    typeId: typeOf(w, "Quality problem").id, subject: "Sample fridge left open", details: "The fridge was found open at 08:30.", ...blank, values: { [field(w, "Quality problem", "Day it was found")]: TODAY }, ...over,
  }, TODAY);
}

/** What the edit screen sends when nothing on it was touched, with the changes asked for. */
function asItIs(w: World, id: number, over: Partial<EditInput> = {}): EditInput {
  const i = getQualityIssue(w.db, id)!;
  return {
    subject: i.subject, details: i.details, companyId: i.company_id, contactId: i.contact_id, priority: i.priority, severityId: i.severity_id, categoryId: i.category_id, productId: i.product_id,
    values: Object.fromEntries(valuesOf(w.db, i).map((v) => [v.id, v.value])), statusId: i.status_id, handlerId: i.handler_id, targetOn: i.target_on, followUpOn: i.follow_up_on, ...over,
  };
}

const answered = (w: World, id: number) => editIssue(w.db, w.controller, id, asItIs(w, id, {
  values: { [field(w, "Quality problem", "Day it was found")]: TODAY, [field(w, "Quality problem", "Root cause")]: "The seal is worn.", [field(w, "Quality problem", "Is a product affected?")]: "No" },
}), "The answers of the investigation.");

const out = (w: World, id: number) => actionsOf(w.db, id).filter((a) => a.status === "issued");
/** Does every action that is out, as its owner, until none is left. */
function workThrough(w: World, id: number) {
  for (let n = 0; n < 20 && out(w, id).length; n++) for (const a of out(w, id)) completeAction(w.db, getUser(w.db, a.owner_id)!, a.id, `Done: ${a.title}.`, null, TODAY);
}

function input(w: World, over: Partial<IssueTypeInput> = {}): IssueTypeInput {
  return { name: "Supplier fault", about: "", targetDays: 20, followDays: 5, handlerId: w.controller.id, priority: "low", pathId: null, autoStart: false, company: "no", raisedBy: "everyone", clears: "approver", lockCleared: true, ...over };
}

describe("IM-01 raising an issue", () => {
  it("IM-01 anyone raises an issue; its type gives it a number, a handler, its dates and its workflow", async () => {
    const w = await quality();
    const id = raise(w);
    expect(getQualityIssue(w.db, id)).toMatchObject({
      id: 1, number: "ISS-2026-001", type: "Quality problem", raiser: "Ahmed Samir", handler: "Mona Adel", status: "Raised", state: "open", priority: "medium", target_on: addDays(TODAY, 30), follow_up_on: addDays(TODAY, 10), path: "Investigate and correct",
    });
    expect(out(w, id)).toMatchObject([{ title: "Immediate correction", owner: "Mona Adel", due_on: "2026-12-15" }]);
    expect(raise(w, w.rep2)).toBe(2);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'Issue raised'").get()).toEqual({ n: 2 });
  });

  it("IM-03 an issue is numbered like every other record, the next of its year, and its number never changes", async () => {
    const w = await quality();
    const first = raise(w);
    const second = raise(w, w.rep2);
    const issue = getQualityIssue(w.db, first)!;
    expect([issue.number, getQualityIssue(w.db, second)!.number]).toEqual(["ISS-2026-001", "ISS-2026-002"]);
    expect(issueName(issue)).toBe("ISS-2026-001");
    // Its number is its name in the audit trail and the journal's records, never a bare id.
    expect(w.db.prepare("SELECT entity_ref, summary FROM audit_events WHERE action = 'Issue raised' ORDER BY seq").all()).toEqual([
      { entity_ref: "ISS-2026-001", summary: "Ahmed Samir raised ISS-2026-001, Quality problem: Sample fridge left open. It is handled by Mona Adel." },
      { entity_ref: "ISS-2026-002", summary: "Rania Fathy raised ISS-2026-002, Quality problem: Sample fridge left open. It is handled by Mona Adel." },
    ]);
    expect(todoFor(w.db, w.controller, TODAY).some((t) => t.title.startsWith("ISS-2026-001 "))).toBe(true);
    // The menu names the open issue by its number, never "Issue 1", from the issues its reader sees.
    const names = (u: User) => modulesFor(w.db, u, []).find((m) => m.name === "Issue Manager")!.record!.names;
    expect(names(w.controller)).toEqual({ [first]: "ISS-2026-001", [second]: "ISS-2026-002" });
    expect(names(w.rep)).toEqual({ [first]: "ISS-2026-001" });
    expect(issueNames(w.db, w.rep)).toEqual(names(w.rep));
    // A new year starts again at 001.
    const next = raiseIssue(w.db, w.rep, { typeId: typeOf(w, "Quality problem").id, subject: "Logger battery flat", details: "The data logger stopped on 1 January.", ...blank, values: { [field(w, "Quality problem", "Day it was found")]: "2027-01-02" } }, "2027-01-02");
    expect(getQualityIssue(w.db, next)!.number).toBe("ISS-2027-001");
    expect(() => w.db.prepare("UPDATE im_issues SET number = 'ISS-2026-009' WHERE id = ?").run(first)).toThrow(/never changes/);
    expect(() => w.db.prepare("UPDATE im_issues SET number = NULL WHERE id = ?").run(first)).toThrow(/never changes/);
    const row = "INSERT INTO im_issues (number, type_id, subject, details, priority, raised_by, raised_at, handler_id, target_on, follow_up_on) VALUES (?, 1, 'A subject', 'Some details', 'low', 1, ?, 1, ?, ?)";
    expect(() => w.db.prepare(row).run(null, "2026-12-14T08:00:00.000Z", TODAY, TODAY)).toThrow(/raised with its number/);
    expect(() => w.db.prepare(row).run("Issue 4", "2026-12-14T08:00:00.000Z", TODAY, TODAY)).toThrow(/raised with its number/);
    expect(() => w.db.prepare(row).run("iss-2026-001", "2026-12-14T08:00:00.000Z", TODAY, TODAY)).toThrow();
  });

  it("IM-02 a complaint, a deviation or any record with a log of its own is never an issue type, and is never raised here", async () => {
    const w = await quality();
    for (const [name, log] of [["Customer complaint", "the complaint log"], ["Deviation", "the deviation log"], ["CAPA", "the CAPA log"], ["Product recall", "the recall log"], ["Non-conformance", "the non-conformance log"], ["Change request", "change control"], ["Supplier audit", "the audit programme"], ["Batch release check", "the release register"]]) {
      expect(() => saveIssueType(w.db, w.approver, null, input(w, { name }), WHY), name).toThrow(new RegExp(`has a log of its own, ${log}\\.`));
    }
    const problem = typeOf(w, "Quality problem");
    expect(() => saveIssueType(w.db, w.approver, problem.id, input(w, { name: "Deviation" }), WHY)).toThrow(/another name/);
    // A store from before keeps the types it had: one named for a complaint is shown, never raised, and once out of use stays out.
    w.db.prepare("INSERT INTO im_types (name, about, target_days, follow_days, handler_id, priority, company, raised_by, clears, added_at) VALUES ('Complaint', '', 30, 10, ?, 'high', 'no', 'everyone', 'approver', ?)").run(w.controller.id, TODAY);
    const old = typeOf(w, "Complaint");
    expect(canRaiseType(w.rep, old)).toBe(false);
    expect(canRaiseType(w.rep, problem)).toBe(true);
    expect(() => raise(w, w.rep, { typeId: old.id, values: {} })).toThrow(/A complaint has a log of its own, the complaint log/);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM im_issues").get()).toEqual({ n: 0 });
    saveIssueType(w.db, w.approver, old.id, input(w, { name: "Complaint", about: "Out of use: complaints have their own log." }), WHY);
    setRetired(w.db, w.approver, "im_types", old.id, true, WHY);
    expect(() => setRetired(w.db, w.approver, "im_types", old.id, false, WHY)).toThrow(/log of its own.*stays out of use/);
    expect(typeOf(w, "Complaint").retired).toBe(1);
  });

  it("IM-01 what the type requires is asked for, and a refused issue leaves nothing behind", async () => {
    const w = await quality();
    expect(() => raise(w, w.rep, { values: {} })).toThrow(/Day it was found/);
    expect(() => raise(w, w.rep, { values: { [field(w, "Quality problem", "Day it was found")]: "yesterday" } })).toThrow(/needs a date/);
    expect(() => raise(w, w.rep, { subject: " " })).toThrow(/subject/);
    expect(() => raise(w, w.rep, { typeId: typeOf(w, "Supplier or service problem").id, values: {} })).toThrow(/choose the company/);
    expect(() => raise(w, w.rep, { document: { title: "", url: "javascript:alert(1)" } })).toThrow(/https/);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM im_issues").get()).toEqual({ n: 0 });
  });

  it("IM-01 an Inspector raises nothing, a person who left raises nothing, and a type of Quality's is raised by Quality only", async () => {
    const w = await quality();
    expect(() => raise(w, w.inspector)).toThrow(/reads only/);
    leaves(w, w.rep2);
    expect(() => raise(w, w.fresh(w.rep2))).toThrow(/reads only/);
    const finding = saveIssueType(w.db, w.approver, null, input(w, { name: "Inspection observation", raisedBy: "quality" }), WHY);
    expect(() => raise(w, w.rep, { typeId: finding, values: {} })).toThrow(/choose the type/);
    expect(raise(w, w.controller, { typeId: finding, values: {} })).toBeGreaterThan(0);
  });

  it("IM-01 when the usual handler has left, Document Control receives the issue", async () => {
    const w = await quality();
    grantRole(w.db, w.admin, w.author.id, "document_controller", WHY);
    leaves(w, w.controller);
    expect(getQualityIssue(w.db, raise(w))!.handler).toBe("Dina Lotfy");
  });
});

describe("IM-02 what Quality sets up", () => {
  it("IM-02 nothing is set up by itself; Quality loads the proposed start once and no one else can", async () => {
    const w = await makeWorld();
    expect(issueTypes(w.db)).toEqual([]);
    for (const u of [w.rep, w.admin, w.inspector, w.reviewer]) expect(() => loadStart(w.db, u, w.controller.id), u.name).toThrow(/role does not allow/);
    loadStart(w.db, w.controller, w.controller.id);
    expect(issueTypes(w.db).map((t) => t.name).sort()).toEqual(["Quality problem", "Supplier or service problem"]);
    expect(paths(w.db).map((p) => p.code)).toEqual(["INVESTIGATE"]);
    expect(actionTypes(w.db).map((t) => t.code).sort()).toEqual(["CAUSE", "CHECK", "CONTAIN", "PLAN"]);
    expect(canLoadStart(w.db)).toBe(false);
    expect(() => loadStart(w.db, w.controller, w.controller.id)).toThrow(/already has its own types/);
  });

  it("IM-02 only Quality changes the set-up, each time with a reason and an audit record", async () => {
    const w = await quality();
    for (const u of [w.rep, w.admin, w.inspector]) {
      expect(() => saveIssueType(w.db, u, null, input(w), WHY)).toThrow(/role does not allow/);
      expect(() => addListItem(w.db, u, "severity", "Serious", WHY)).toThrow(/role does not allow/);
      expect(() => setRetired(w.db, u, "im_types", 1, true, WHY)).toThrow(/role does not allow/);
      expect(() => saveActionType(w.db, u, null, { code: "X1", title: "Another", instructions: "Do this.", days: 1, mayRedirect: true, mayReturn: false }, WHY)).toThrow(/role does not allow/);
    }
    expect(() => saveIssueType(w.db, w.controller, null, input(w), " ")).toThrow(/reason/);
    saveIssueType(w.db, w.controller, null, input(w), WHY);
    expect(lastAudit(w.db)).toMatchObject({ action: "Issue type added", entity_ref: "Supplier fault", reason: WHY });
  });

  it("IM-02 a retired entry is no longer offered, and the issues that carry it keep it", async () => {
    const w = await quality();
    const major = listItems(w.db, "severity").find((s) => s.title === "Major")!.id;
    const id = raise(w, w.rep, { severityId: major });
    setRetired(w.db, w.controller, "im_lists", major, true, WHY);
    expect(listItems(w.db, "severity").map((s) => s.title)).toEqual(["Minor", "Critical"]);
    editIssue(w.db, w.controller, id, asItIs(w, id, { subject: "Sample fridge left open overnight" }), WHY);
    expect(getQualityIssue(w.db, id)!.severity).toBe("Major");
    expect(() => raise(w, w.rep, { severityId: major })).toThrow(/in use/);
    expect(() => w.db.prepare("UPDATE im_lists SET title = 'Other' WHERE id = ?").run(major)).toThrow(/never renamed/);
  });

  it("IM-02 a changed workflow does not change the issues already on it, and what is in use is not retired", async () => {
    const w = await quality();
    const id = raise(w);
    const path = paths(w.db).find((p) => p.code === "INVESTIGATE")!;
    removeStep(w.db, w.controller, stepsOf(w.db, path.id)[2].id, WHY);
    expect(stepsOf(w.db, path.id)).toHaveLength(3);
    expect(actionsOf(w.db, id)).toHaveLength(4);
    expect(() => setRetired(w.db, w.controller, "im_paths", path.id, true, WHY)).toThrow(/still starts with this workflow/);
    expect(() => setRetired(w.db, w.controller, "im_action_types", actionTypes(w.db).find((a) => a.code === "CAUSE")!.id, true, WHY)).toThrow(/still uses/);
  });

  it("IM-02 a question is never reworded under the issues that answered it", async () => {
    const w = await quality();
    const id = raise(w);
    const day = field(w, "Quality problem", "Day it was found");
    expect(() => w.db.prepare("UPDATE im_fields SET label = 'Day it was seen' WHERE id = ?").run(day)).toThrow(/never changed/);
    setRetired(w.db, w.controller, "im_fields", day, true, WHY);
    addField(w.db, w.controller, typeOf(w, "Quality problem").id, { label: "Place", kind: "text", choices: "", needed: "no" }, WHY);
    expect(valuesOf(w.db, getQualityIssue(w.db, id)!).filter((v) => v.value).map((v) => [v.label, v.value])).toEqual([["Day it was found", TODAY]]);
  });
});

describe("IM-03 the record of an issue", () => {
  it("IM-03 a change needs a reason, names what changed in the journal, and keeps the old value in the audit trail", async () => {
    const w = await quality();
    const id = raise(w);
    expect(() => editIssue(w.db, w.controller, id, asItIs(w, id, { priority: "high" }), "")).toThrow(/reason/);
    expect(() => editIssue(w.db, w.controller, id, asItIs(w, id), WHY)).toThrow(/Nothing was changed/);
    editIssue(w.db, w.controller, id, asItIs(w, id, { priority: "high", targetOn: addDays(TODAY, 20) }), WHY);
    expect(journalOfIssue(w.db, id)[0]).toMatchObject({ comment: "Changed: Priority, Target date", by_name: "Mona Adel", detail: WHY });
    expect(JSON.parse(String(lastAudit(w.db).before_json))).toEqual({ Priority: "Medium", "Target date": "13 Jan 2027" });
  });

  it("IM-03 an issue keeps its type, subject, details, answers, priority, status, handler and dates", async () => {
    const w = await quality();
    const id = raise(w);
    const raisedAt = getQualityIssue(w.db, id)!.raised_at;
    answered(w, id);
    const waiting = listItems(w.db, "status").find((s) => s.title === "Waiting for an Answer")!.id;
    editIssue(w.db, w.controller, id, asItIs(w, id, { priority: "high", statusId: waiting, handlerId: w.approver.id, targetOn: addDays(TODAY, 10), followUpOn: addDays(TODAY, 3) }), WHY);
    const issue = getQualityIssue(w.db, id)!;
    expect(issue).toMatchObject({
      type: "Quality problem", subject: "Sample fridge left open", details: "The fridge was found open at 08:30.", priority: "high", status: "Waiting for an Answer",
      handler: w.approver.name, raiser: w.rep.name, raised_at: raisedAt, target_on: addDays(TODAY, 10), follow_up_on: addDays(TODAY, 3),
    });
    expect(Object.fromEntries(valuesOf(w.db, issue).filter((v) => v.value).map((v) => [v.label, v.value]))).toEqual({
      "Day it was found": TODAY, "Root cause": "The seal is worn.", "Is a product affected?": "No",
    });
  });

  it("IM-03 only the handler and Quality change it, and who raised it, when and as what never changes", async () => {
    const w = await quality();
    const id = raise(w);
    for (const u of [w.rep, w.inspector, w.admin]) expect(() => editIssue(w.db, u, id, asItIs(w, id, { priority: "low" }), WHY), u.name).toThrow(/Only the handler/);
    for (const set of [`raised_by = ${w.rep2.id}`, "raised_at = '2020-01-01'", "type_id = 2"]) expect(() => w.db.exec(`UPDATE im_issues SET ${set} WHERE id = ${id}`), set).toThrow(/never changes/);
    expect(() => w.db.exec(`DELETE FROM im_issues WHERE id = ${id}`)).toThrow(/never deleted/);
  });

  it("IM-03 the lists show what is open, with me, raised by me, late, closed and my favourites, and find words and numbers", async () => {
    const w = await quality();
    const a = raise(w);
    const b = raise(w, w.rep2, { subject: "Cartons arrived torn 50%" });
    cancelIssue(w.db, w.approver, b, "Raised twice by mistake.");
    setFavouriteIssue(w.db, w.rep, a, true);
    const ids = (u: User, view: View, q = "", today = TODAY) => listIssues(w.db, u, { view, q }, today).map((i) => i.id);
    expect(ids(w.controller, "open")).toEqual([a]);
    expect(ids(w.controller, "closed")).toEqual([b]);
    expect(ids(w.controller, "all")).toEqual([b, a]);
    expect(ids(w.controller, "mine")).toEqual([a]);
    expect(ids(w.rep, "raised")).toEqual([a]);
    expect(ids(w.rep, "favourites")).toEqual([a]);
    expect(ids(w.controller, "favourites")).toEqual([]);
    expect(ids(w.controller, "late")).toEqual([]);
    expect(ids(w.controller, "late", "", "2026-12-16")).toEqual([a]);
    expect(ids(w.controller, "all", "0%")).toEqual([b]);
    expect(ids(w.controller, "all", getQualityIssue(w.db, a)!.number.toLowerCase())).toEqual([a]);
  });

  it("IM-03 a store of schema 7 gets the Issue Manager and keeps every record", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema7-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema8(SCHEMA));
    old.exec("PRAGMA user_version = 7");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number)).toContain(8);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.prepare("SELECT code FROM departments").all()).toEqual([{ code: "QA" }]);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    db.close();
  });

  it("IM-03 a store of schema 20 numbers each issue it has in the order it was raised in its year, keeps every row, and ends as a new one begins", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema20-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema21(SCHEMA));
    old.exec("PRAGMA user_version = 20");
    old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES ('T-01', 'Mona Adel', 'Quality', 'active', ?)").run(TODAY);
    old.prepare("INSERT INTO im_types (name, about, target_days, follow_days, handler_id, priority, company, raised_by, clears, added_at) VALUES ('Deviation', '', 30, 10, 1, 'medium', 'no', 'everyone', 'handler', ?)").run(TODAY);
    const issue = old.prepare("INSERT INTO im_issues (type_id, subject, details, priority, raised_by, raised_at, handler_id, target_on, follow_up_on) VALUES (1, ?, 'Some details', 'low', 1, ?, 1, ?, ?)");
    // 31 December at 23:30 in Cairo is still 2025 there, though it is 21:30 UTC; 1 January at 00:30 in Cairo is 2026, though it is 2025 in UTC.
    for (const [subject, at] of [["First of 2025", "2025-06-01T08:00:00.000Z"], ["Last of 2025", "2025-12-31T21:30:00.000Z"], ["First of 2026", "2025-12-31T22:30:00.000Z"], ["Second of 2026", "2026-03-01T08:00:00.000Z"]]) {
      issue.run(subject, at, TODAY, TODAY);
    }
    old.prepare("UPDATE im_issues SET state = 'cleared', closed_at = ?, closed_by = 1, conclusion = 'Cleared before the step.' WHERE id = 1").run(TODAY);
    const rows = (d: typeof old) => d.prepare("SELECT * FROM im_issues ORDER BY id").all().map((r) => ({ ...r, number: undefined }));
    const was = rows(old);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number).at(-1)).toBe(SCHEMA_VERSION);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(rows(db)).toEqual(was);
    expect(db.prepare("SELECT subject, number FROM im_issues ORDER BY id").all()).toEqual([
      { subject: "First of 2025", number: "ISS-2025-001" }, { subject: "Last of 2025", number: "ISS-2025-002" },
      { subject: "First of 2026", number: "ISS-2026-001" }, { subject: "Second of 2026", number: "ISS-2026-002" },
    ]);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    expect(() => db.prepare("UPDATE im_issues SET number = 'ISS-2026-009' WHERE id = 4").run()).toThrow(/never changes/);
    db.close();
  });
});

describe("IM-04 the journal", () => {
  it("IM-04 every step writes one numbered entry with who, to whom it passed and the status", async () => {
    const w = await quality();
    const id = raise(w);
    completeAction(w.db, w.controller, out(w, id)[0].id, "The samples were moved.", null, TODAY);
    expect(journalOfIssue(w.db, id).map((e) => [e.no, e.comment, e.by_name, e.passed_to, e.status])).toEqual([
      [3, "Done: Immediate correction", "Mona Adel", "Mona Adel", "Raised"],
      [2, "Workflow started", "AEGIS (automatic)", "Mona Adel", "Raised"],
      [1, "Issue raised", "Ahmed Samir", "Mona Adel", "Raised"],
    ]);
  });

  it("IM-04 everyone who sees the issue writes in it; only the handler and Quality pass it on or move its status", async () => {
    const w = await quality();
    const id = raise(w);
    const waiting = listItems(w.db, "status").find((s) => s.title === "Waiting for an Answer")!.id;
    writeEntry(w.db, w.rep, id, { comment: "The guard closed the door." });
    expect(() => writeEntry(w.db, w.rep, id, { comment: "Please take it", passTo: w.rep2.id })).toThrow(/Only the handler/);
    expect(() => writeEntry(w.db, w.rep, id, { comment: "It waits", statusId: waiting })).toThrow(/Only the handler/);
    expect(() => writeEntry(w.db, w.inspector, id, { comment: "I was here" })).toThrow(/reads only/);
    expect(() => writeEntry(w.db, w.rep2, id, { comment: "I was here" })).toThrow(NOT_YOURS);
    writeEntry(w.db, w.controller, id, { comment: "Over to the district", passTo: w.dm.id, statusId: waiting });
    expect(getQualityIssue(w.db, id)).toMatchObject({ handler: "Laila Mansour", status: "Waiting for an Answer" });
    expect(journalOfIssue(w.db, id)[0]).toMatchObject({ no: 4, passed_to: "Laila Mansour", status: "Waiting for an Answer" });
  });

  it("IM-04 an entry is never changed or deleted, not even in the database file", async () => {
    const w = await quality();
    const id = raise(w);
    expect(() => w.db.exec(`UPDATE im_journal SET comment = 'Nothing happened' WHERE issue_id = ${id}`)).toThrow(/never changed/);
    expect(() => w.db.exec(`DELETE FROM im_journal WHERE issue_id = ${id}`)).toThrow(/never deleted/);
    expect(verifyChain(w.db).ok).toBe(true);
  });
});

describe("IM-05 the workflow", () => {
  it("IM-05 each action is given in its turn, with its due date in working days, and only its owner completes it", async () => {
    const w = await quality();
    const id = raise(w);
    const [first, second] = actionsOf(w.db, id);
    expect(() => completeAction(w.db, w.approver, first.id, "I did it myself.", null, TODAY)).toThrow(/Only the person/);
    expect(() => completeAction(w.db, w.controller, second.id, "Out of turn.", null, TODAY)).toThrow(/not been issued/);
    expect(() => completeAction(w.db, w.controller, first.id, " ", null, TODAY)).toThrow(/what was done/);
    completeAction(w.db, w.controller, first.id, "The samples were moved.", null, TODAY);
    expect(out(w, id)).toMatchObject([{ title: "Root cause", due_on: "2026-12-28" }]);
    expect(() => completeAction(w.db, w.controller, first.id, "Once more.", null, TODAY)).toThrow(/already ended/);
  });

  it("IM-05 a reviewer sends it back with a reason: that step and those after it are done again, and the first answers stay", async () => {
    const w = await quality();
    const id = raise(w);
    for (let n = 0; n < 3; n++) completeAction(w.db, w.controller, out(w, id)[0].id, `Answer ${n + 1} of the handler.`, null, TODAY);
    const review = out(w, id)[0];
    expect(review.owner).toBe("Youssef Kamal");
    expect(() => returnAction(w.db, w.approver, review.id, 2, "", TODAY)).toThrow(/reason/);
    expect(() => returnAction(w.db, w.approver, review.id, 4, WHY, TODAY)).toThrow(/earlier step/);
    returnAction(w.db, w.approver, review.id, 2, "It does not say why nobody read the log.", TODAY);
    expect(actionsOf(w.db, id).map((a) => `${a.seq} ${a.status}`)).toEqual(["1 done", "2 done", "2 issued", "3 done", "3 waiting", "4 returned", "4 waiting"]);
    expect(currentRound(actionsOf(w.db, id)).map((a) => `${a.seq} ${a.status}`)).toEqual(["1 done", "2 issued", "3 waiting", "4 waiting"]);
    expect(actionsOf(w.db, id)[1].result).toBe("Answer 2 of the handler.");
    expect(() => returnAction(w.db, w.controller, out(w, id)[0].id, 1, WHY, TODAY)).toThrow(/cannot send/);
  });

  it("IM-05 an action is redirected, added and withdrawn only with a reason, and the next step follows", async () => {
    const w = await quality();
    const id = raise(w);
    const first = out(w, id)[0];
    expect(() => redirectAction(w.db, w.rep, first.id, w.rep2.id, WHY)).toThrow(/cannot give/);
    redirectAction(w.db, w.controller, first.id, w.dm.id, "The district knows the place.");
    expect(() => completeAction(w.db, w.controller, first.id, "Done by me.", null, TODAY)).toThrow(/Only the person/);
    expect(seenIssue(w.db, w.dm, id)).not.toBeNull();
    const reply = actionTypes(w.db).find((t) => t.code === "PLAN")!.id;
    expect(() => addAction(w.db, w.rep, id, { actionTypeId: reply, ownerId: w.rep.id }, WHY, TODAY)).toThrow(/Only the handler/);
    addAction(w.db, w.controller, id, { actionTypeId: reply, ownerId: w.rep.id, seq: 1 }, "Two people work on step 1.", TODAY);
    expect(out(w, id).map((a) => a.owner)).toEqual(["Laila Mansour", "Ahmed Samir"]);
    completeAction(w.db, w.dm, first.id, "The samples were moved.", null, TODAY);
    expect(out(w, id).map((a) => a.title)).toEqual(["Corrective and preventive action"]);
    expect(() => withdrawAction(w.db, w.controller, out(w, id)[0].id, "", TODAY)).toThrow(/reason/);
    withdrawAction(w.db, w.controller, out(w, id)[0].id, "It is not needed yet.", TODAY);
    expect(out(w, id).map((a) => a.title)).toEqual(["Root cause"]);
    expect(() => addAction(w.db, w.controller, id, { actionTypeId: reply, ownerId: w.rep.id, seq: 1 }, WHY, TODAY)).toThrow(/That step is over/);
  });

  it("IM-05 the person who raised it or their manager can own a step; the handler does when they have left", async () => {
    const w = await quality();
    const cause = actionTypes(w.db).find((t) => t.code === "CAUSE")!.id;
    const path = paths(w.db).find((p) => p.code === "INVESTIGATE")!.id;
    addStep(w.db, w.controller, path, { seq: 5, actionTypeId: cause, ownerKind: "raiser" }, WHY);
    addStep(w.db, w.controller, path, { seq: 6, actionTypeId: cause, ownerKind: "manager" }, WHY);
    const owners = (id: number) => actionsOf(w.db, id).slice(-2).map((a) => a.owner);
    expect(owners(raise(w))).toEqual(["Ahmed Samir", "Laila Mansour"]);
    leaves(w, w.dm);
    expect(owners(raise(w))).toEqual(["Ahmed Samir", "Mona Adel"]);
  });

  it("IM-05 a workflow that does not start by itself is started once, by the handler or Quality", async () => {
    const w = await quality();
    const path = paths(w.db)[0].id;
    const id = raise(w, w.rep, { typeId: saveIssueType(w.db, w.approver, null, input(w, { pathId: path }), WHY), values: {} });
    expect(actionsOf(w.db, id)).toEqual([]);
    expect(() => startWorkflow(w.db, w.rep, id, path, TODAY)).toThrow(/Only the handler/);
    startWorkflow(w.db, w.controller, id, path, TODAY);
    expect(() => startWorkflow(w.db, w.controller, id, path, TODAY)).toThrow(/already started/);
  });

  it("IM-05 a finished action is locked in the database", async () => {
    const w = await quality();
    const id = raise(w);
    const first = out(w, id)[0];
    expect(() => w.db.exec(`UPDATE im_actions SET status = 'done' WHERE id = ${first.id}`)).toThrow(/ends with its result/);
    completeAction(w.db, w.controller, first.id, "The samples were moved.", null, TODAY);
    expect(() => w.db.exec(`UPDATE im_actions SET result = 'Nothing' WHERE id = ${first.id}`)).toThrow(/never changed/);
    expect(() => w.db.exec(`DELETE FROM im_actions WHERE id = ${first.id}`)).toThrow(/never deleted/);
  });
});

describe("IM-06 closing an issue and opening it again", () => {
  it("IM-06 a Quality Approver clears it, with a conclusion, once its actions are done and its questions answered", async () => {
    const w = await quality();
    const id = raise(w);
    expect(() => clearIssue(w.db, w.approver, id, "Nothing to add.")).toThrow(/still open/);
    workThrough(w, id);
    expect(() => clearIssue(w.db, w.approver, id, "Nothing to add.")).toThrow(/Root cause, Is a product affected/);
    answered(w, id);
    for (const u of [w.controller, w.rep, w.admin, w.inspector]) expect(() => clearIssue(w.db, u, id, "The seal was replaced."), u.name).toThrow(/closed by a Quality Approver/);
    expect(() => clearIssue(w.db, w.approver, id, " ")).toThrow(/conclusion/);
    clearIssue(w.db, w.approver, id, "The seal was replaced.");
    expect(getQualityIssue(w.db, id)).toMatchObject({ state: "cleared", closer: "Youssef Kamal", conclusion: "The seal was replaced." });
  });

  it("IM-06 a Quality Approver who handled it never closes it, not even after passing it on", async () => {
    const w = await quality();
    const id = raise(w);
    writeEntry(w.db, w.controller, id, { comment: "To you", passTo: w.approver.id });
    expect(() => cancelIssue(w.db, w.approver, id, "Raised by mistake.")).toThrow(/You handle this issue/);
    writeEntry(w.db, w.approver, id, { comment: "Back to you", passTo: w.controller.id });
    expect(() => cancelIssue(w.db, w.approver, id, "Raised by mistake.")).toThrow(/You handled this issue/);
    w.db.exec(`UPDATE im_actions SET status = 'withdrawn', result = 'Stopped.', ended_at = '2026-12-14T10:00:00.000Z' WHERE issue_id = ${id}`);
    const force = (by: number) => w.db.exec(`UPDATE im_issues SET state = 'cancelled', closed_at = '2026-12-14T10:00:00.000Z', closed_by = ${by}, conclusion = 'Forced past the screen' WHERE id = ${id}`);
    for (const u of [w.approver, w.controller, w.rep]) expect(() => force(u.id), u.name).toThrow(/Quality Approver who did not handle it/);
    grantRole(w.db, w.admin, w.reviewer.id, "quality_approver", WHY);
    cancelIssue(w.db, w.fresh(w.reviewer), id, "Raised by mistake.");
    expect(getQualityIssue(w.db, id)!.state).toBe("cancelled");
  });

  it("IM-06 Document Control cannot take the Quality Approver's closing away from a type", async () => {
    const w = await quality();
    const t = typeOf(w, "Quality problem");
    const loosened = input(w, { name: t.name, pathId: t.path_id, clears: "handler" });
    expect(() => saveIssueType(w.db, w.controller, t.id, loosened, WHY)).toThrow(/Only a Quality Approver/);
    saveIssueType(w.db, w.approver, t.id, loosened, WHY);
    expect(issueType(w.db, t.id)!.clears).toBe("handler");
  });

  it("IM-06 a closed issue is locked, on the screen and in the database, until Quality opens it again with a reason", async () => {
    const w = await quality();
    const id = raise(w);
    workThrough(w, id);
    answered(w, id);
    clearIssue(w.db, w.approver, id, "The seal was replaced.");
    expect(() => editIssue(w.db, w.controller, id, asItIs(w, id, { priority: "high" }), WHY)).toThrow(/locked/);
    expect(() => writeEntry(w.db, w.controller, id, { comment: "One more thing" })).toThrow(/locked/);
    expect(() => attachDocument(w.db, w.controller, id, { title: "", url: "https://example.test/" })).toThrow(/locked/);
    for (const set of ["subject = 'Another'", "conclusion = 'Another one'", "closed_by = 1", "state = 'cancelled'", "target_on = '2030-01-01'"]) expect(() => w.db.exec(`UPDATE im_issues SET ${set} WHERE id = ${id}`), set).toThrow(/locked/);
    expect(() => w.db.exec(`UPDATE im_values SET value = 'Another' WHERE issue_id = ${id}`)).toThrow(/locked/);
    expect(() => reopenIssue(w.db, w.rep, id, false, WHY, TODAY)).toThrow(/role does not allow/);
    expect(() => reopenIssue(w.db, w.controller, id, false, "", TODAY)).toThrow(/reason/);
    reopenIssue(w.db, w.controller, id, true, "It happened again.", addDays(TODAY, 40));
    expect(getQualityIssue(w.db, id)).toMatchObject({ state: "open", closed_by: null, conclusion: null, target_on: addDays(TODAY, 70) });
    expect(JSON.parse(String(lastAudit(w.db).before_json))).toMatchObject({ conclusion: "The seal was replaced.", closedBy: "Youssef Kamal" });
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("IM-06 a cancelled issue stays in the list with its reason, and opened again it goes on where it stopped", async () => {
    const w = await quality();
    const id = raise(w);
    completeAction(w.db, w.controller, out(w, id)[0].id, "The samples were moved.", null, TODAY);
    cancelIssue(w.db, w.approver, id, "Raised twice by mistake.");
    expect(listIssues(w.db, w.rep, { view: "closed" }, TODAY)).toMatchObject([{ id, status: "Cancelled", conclusion: "Raised twice by mistake." }]);
    expect(out(w, id)).toEqual([]);
    reopenIssue(w.db, w.controller, id, false, "It was not a duplicate.", TODAY);
    expect(out(w, id).map((a) => a.title)).toEqual(["Root cause"]);
    expect(actionsOf(w.db, id).filter((a) => a.status !== "withdrawn").map((a) => `${a.seq} ${a.status}`)).toEqual(["1 done", "2 issued", "3 waiting", "4 waiting"]);
  });

  it("IM-06 a type that AEGIS clears is cleared with its last action, and not while a question is open", async () => {
    const w = await quality();
    const t = saveIssueType(w.db, w.approver, null, input(w, { pathId: paths(w.db)[0].id, autoStart: true, clears: "auto" }), WHY);
    const question = addField(w.db, w.controller, t, { label: "What was learned", kind: "text", choices: "", needed: "clear" }, WHY);
    const id = raise(w, w.rep, { typeId: t, values: {} });
    workThrough(w, id);
    expect(getQualityIssue(w.db, id)!.state).toBe("open");
    setRetired(w.db, w.controller, "im_fields", question, true, WHY);
    const next = raise(w, w.rep, { typeId: t, values: {} });
    workThrough(w, next);
    expect(getQualityIssue(w.db, next)).toMatchObject({ state: "cleared", closed_by: null });
  });
});

describe("IM-07 who sees an issue", () => {
  it("IM-07 the people it involves see it, and for anyone else it does not exist, in every list, search, report and file", async () => {
    const w = await quality();
    const id = raise(w, w.rep, { document: { title: "Log", sha256: storePdf(w, "log") } });
    const doc = documentsOf(w.db, id)[0].id;
    for (const u of [w.rep, w.controller, w.approver, w.admin, w.inspector]) expect(seenIssue(w.db, u, id)?.id, u.name).toBe(id);
    for (const u of [w.rep2, w.dm, w.reviewer, w.author]) {
      expect(seenIssue(w.db, u, id), u.name).toBeNull();
      expect(() => issueFor(w.db, u, id)).toThrow(NOT_YOURS);
      expect(listIssues(w.db, u, { view: "all", q: "fridge" }, TODAY)).toEqual([]);
      expect(openAttached(w.db, u, doc)).toBeNull();
      expect(runReport(w.db, u, "issues", "", TODAY)).toBeNull();
      expect(todoFor(w.db, u, TODAY).filter((t) => t.module === "Issues")).toEqual([]);
      expect(() => setFavouriteIssue(w.db, u, id, true)).toThrow(NOT_YOURS);
      expect(() => attachDocument(w.db, u, id, { title: "", url: "https://example.test/" })).toThrow(NOT_YOURS);
      expect(() => clearIssue(w.db, u, id, "Closed by a stranger.")).toThrow(NOT_YOURS);
    }
  });

  it("IM-07 its departments see it unless it is private, and the people named on it always do", async () => {
    const w = await quality();
    const id = raise(w);
    w.db.prepare("UPDATE users SET department = 'Sales' WHERE id IN (?, ?)").run(w.rep2.id, w.dm.id);
    const sales = (w.db.prepare("SELECT code FROM departments WHERE name = 'Sales'").get() as { code: string }).code;
    const sees = (u: User) => seenIssue(w.db, w.fresh(u), id) !== null;
    expect(() => setAreas(w.db, w.rep, id, [sales], WHY)).toThrow(/Only the handler/);
    setAreas(w.db, w.controller, id, [sales], WHY);
    expect(areasOf(w.db, id)).toEqual([{ code: sales, name: "Sales" }]);
    // The journal says it in the reader's words: departments, not the system's "Organisational Areas".
    expect(journalOfIssue(w.db, id).map((e) => e.comment)).toContain("Departments changed");
    const { analysisRows } = await import("../src/lib/issue-reports.ts");
    expect(analysisRows(w.db, w.controller, { from: "2026-01-01", to: "2027-12-31" }, TODAY).filter((r) => r.cells[1] === "Sales").map((r) => r.cells[0])).toEqual(["Department"]);
    expect([sees(w.rep2), sees(w.dm), sees(w.reviewer)]).toEqual([true, true, false]);
    expect(() => setPrivacy(w.db, w.fresh(w.rep2), id, true, [], WHY)).toThrow(/Only the handler/);
    setPrivacy(w.db, w.controller, id, true, [w.dm.id, w.reviewer.id], "It names a customer.");
    expect(peopleOf(w.db, id).map((p) => p.name)).toEqual(["Laila Mansour", "Salma Hegazy"]);
    expect([sees(w.rep2), sees(w.dm), sees(w.reviewer), sees(w.rep)]).toEqual([false, true, true, true]);
    leaves(w, w.dm);
    expect(sees(w.dm)).toBe(false);
  });

  it("IM-07 a person with no department is not let in by the departments of an issue", async () => {
    const w = await quality();
    const id = raise(w);
    setAreas(w.db, w.controller, id, (w.db.prepare("SELECT code FROM departments").all() as { code: string }[]).map((d) => d.code), WHY);
    expect(w.rep2.department).toBeNull();
    expect(seenIssue(w.db, w.rep2, id)).toBeNull();
  });

  it("IM-07 the Issue Manager lives inside the Navigator and adds no tab to AEGIS", async () => {
    const w = await quality();
    for (const u of [w.rep, w.controller, w.approver, w.admin]) expect(screensFor(u).filter((s) => /issue/i.test(`${s.label} ${s.href}`)), u.name).toEqual([]);
  });
});

describe("IM-08 the documents of an issue", () => {
  it("IM-08 a file, a link or a controlled document is attached, stands in the journal, and is never changed", async () => {
    const w = await quality();
    const { document } = effectiveDocument(w);
    const id = raise(w);
    attachDocument(w.db, w.rep, id, { title: "Temperature log", sha256: storePdf(w, "log") });
    attachDocument(w.db, w.controller, id, { title: "", url: "https://example.test/guide" });
    attachDocument(w.db, w.controller, id, { title: "", code: document.code.toLowerCase() });
    expect(documentsOf(w.db, id).map((d) => d.title)).toEqual([`${document.code} ${document.title}`, "example.test", "Temperature log"]);
    expect(journalOfIssue(w.db, id).slice(0, 3).map((e) => [e.comment, e.documents])).toEqual([["Document attached", 1], ["Document attached", 1], ["Document attached", 1]]);
    expect(() => w.db.exec("UPDATE im_documents SET title = 'Another'")).toThrow(/never changed/);
    expect(() => w.db.exec("DELETE FROM im_documents")).toThrow(/never deleted/);
  });

  it("IM-08 a link that is not a web page, and a document the person may not open, are refused", async () => {
    const w = await quality();
    const id = raise(w);
    for (const url of ["javascript:alert(1)", "file:///c:/x", "data:text/html,x", "https://me:secret@example.test/"]) expect(() => attachDocument(w.db, w.rep, id, { title: "Link", url }), url).toThrow(/https/);
    expect(() => attachDocument(w.db, w.rep, id, { title: "", code: "QAS999" })).toThrow(/no document with that code/);
    expect(() => attachDocument(w.db, w.rep, id, { title: "Nothing" })).toThrow(/choose a file/);
  });

  it("IM-08 opening an attached file is recorded", async () => {
    const w = await quality();
    const id = raise(w, w.rep, { document: { title: "Log", sha256: storePdf(w, "log") } });
    expect(openAttached(w.db, w.inspector, documentsOf(w.db, id)[0].id)).toMatchObject({ name: "log.pdf", mime: "application/pdf" });
    expect(lastAudit(w.db)).toMatchObject({ action: "Issue document opened", actor_name: "Sherif Nabil" });
  });
});

describe("IM-09 issues in To Do", () => {
  const mine = (w: World, u: User, today = TODAY) => todoFor(w.db, w.fresh(u), today).filter((t) => t.module === "Issues").map((t) => `${t.group}: ${t.detail}${t.urgent ? " (late)" : ""}`);

  it("IM-09 an action waits for its owner with its due date, turns late, and leaves the list when it is done", async () => {
    const w = await quality();
    const id = raise(w);
    expect(mine(w, w.controller)).toEqual(["incoming: Immediate correction"]);
    expect(mine(w, w.controller, "2026-12-16")).toEqual(["incoming: Immediate correction (late)"]);
    expect(mine(w, w.rep)).toEqual(["outgoing: You raised it. Mona Adel handles it"]);
    expect(mine(w, w.inspector)).toEqual([]);
    for (let n = 0; n < 3; n++) completeAction(w.db, w.controller, out(w, id)[0].id, "This step is done.", null, TODAY);
    expect(mine(w, w.controller)).toEqual(["outgoing: Quality review, with Youssef Kamal"]);
    expect(mine(w, w.approver)).toEqual(["incoming: Quality review"]);
    expect(waitingCount(todoFor(w.db, w.approver, TODAY).filter((t) => t.module === "Issues"), TODAY)).toBe(1);
  });

  it("IM-09 the handler is told what is missing, the Quality Approver what is ready, and the person who raised it how it ended", async () => {
    const w = await quality();
    const id = raise(w);
    workThrough(w, id);
    expect(mine(w, w.controller)).toEqual(["incoming: Its actions are done. Still to answer: Root cause, Is a product affected?"]);
    expect(mine(w, w.approver)).toEqual([]);
    answered(w, id);
    expect(mine(w, w.controller)).toEqual(["outgoing: With Quality, to be cleared"]);
    expect(mine(w, w.approver)).toEqual(["incoming: Its actions are done. Read it and clear it"]);
    clearIssue(w.db, w.approver, id, "The seal was replaced.");
    expect(mine(w, w.approver)).toEqual([]);
    expect(mine(w, w.rep, cairoDay())).toEqual(["notifications: Cleared by Youssef Kamal. The seal was replaced."]);
  });

  it("IM-09 when an owner or a handler has left, Quality is told to pass the work on", async () => {
    const w = await quality();
    const id = raise(w);
    writeEntry(w.db, w.controller, id, { comment: "To the district", passTo: w.dm.id });
    redirectAction(w.db, w.controller, out(w, id)[0].id, w.dm.id, WHY);
    leaves(w, w.dm);
    expect(mine(w, w.controller)).toEqual([
      "incoming: Laila Mansour has left. Give Immediate correction to another person (late)", "incoming: Laila Mansour, its handler, has left. Pass it to another person (late)",
    ]);
  });
});

describe("IM-10 companies and contacts", () => {
  it("IM-10 Quality keeps them with a reason; a contact belongs to its company; a retired one stays on its issues", async () => {
    const w = await quality();
    const one = { name: "Nile Distribution", address: "Giza", phone: "", email: "" };
    expect(() => saveCompany(w.db, w.rep, null, one, WHY)).toThrow(/role does not allow/);
    const nile = saveCompany(w.db, w.controller, null, one, WHY);
    const delta = saveCompany(w.db, w.controller, null, { ...one, name: "Delta Stores" }, WHY);
    expect(() => saveCompany(w.db, w.controller, null, { ...one, name: "nile distribution" }, WHY)).toThrow(/already/);
    const contact = saveContact(w.db, w.controller, null, { companyId: nile, name: "Sara Adly", phone: "", email: "sara@example.test" }, WHY);
    const complaint = { typeId: typeOf(w, "Supplier or service problem").id, values: {} };
    expect(() => raise(w, w.rep, { ...complaint, companyId: delta, contactId: contact })).toThrow(/does not belong/);
    const id = raise(w, w.rep, { ...complaint, companyId: nile, contactId: contact });
    setRetired(w.db, w.controller, "im_companies", nile, true, WHY);
    expect(companies(w.db).map((c) => c.name)).toEqual(["Delta Stores"]);
    expect(contacts(w.db)).toEqual([]);
    expect(getQualityIssue(w.db, id)).toMatchObject({ company: "Nile Distribution", contact: "Sara Adly" });
  });
});

describe("IM-11 the reports of issues", () => {
  it("IM-11 each report holds the issues its reader may see, for the days asked, and its export is recorded", async () => {
    const w = await quality();
    const id = raise(w);
    raise(w, w.rep2);
    const day = cairoDay(getQualityIssue(w.db, id)!.raised_at);
    const rows = (u: User, report: string, from = "", to = "") => runReport(w.db, u, report, "", TODAY, { from, to })?.rows.map((r) => r.cells[0]);
    expect(rows(w.controller, "issues")).toEqual(["ISS-2026-002", "ISS-2026-001"]);
    expect(rows(w.rep, "issues")).toEqual(["ISS-2026-001"]);
    expect(rows(w.controller, "issues", "", addDays(day, -1))).toEqual([]);
    expect(rows(w.controller, "issues", day, day)).toHaveLength(2);
    expect(rows(w.rep, "issue-actions")).toEqual(["ISS-2026-001"]);
    expect(rows(w.rep, "issue-analysis")).toBeUndefined();
    expect(reportsFor(w.db, w.inspector, "Issue Manager").map((r) => r.id)).toEqual(["issues", "issue-actions", "issue-analysis"]);
    const { csv } = exportReport(w.db, w.rep, "issues", "", TODAY);
    expect(csv).toContain("ISS-2026-001");
    expect(csv).not.toContain("ISS-2026-002");
    expect(lastAudit(w.db)).toMatchObject({ action: "Report exported", entity_ref: "Issues" });
  });

  it("IM-11 the analysis counts each group, what is late and the days to clear", async () => {
    const w = await quality();
    raise(w);
    cancelIssue(w.db, w.approver, raise(w, w.rep2), "Raised twice by mistake.");
    const report = runReport(w.db, w.approver, "issue-analysis", "", addDays(TODAY, 60))!;
    expect(report.rows[0].cells).toEqual(["All", "Every issue", "2", "1", "0", "1", "1", ""]);
    expect(report.rows.find((r) => r.cells[0] === "Issue type")!.cells.slice(1, 3)).toEqual(["Quality problem", "2"]);
  });
});
