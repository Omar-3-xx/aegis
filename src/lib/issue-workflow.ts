import { AegisError, requireReason, SYSTEM, type Actor } from "./audit.ts";
import { draftedAfter, withDrafted } from "./claude-draft.ts";
import {
  canChange, checkIssue, getQualityIssue, issueFor, issueName, issueNumber, issueToChange, keepDocument, log, missingToClear, nextIssueNumber, note, readyDocument, saveValue, type DocumentInput, type IssueInput, type QualityIssue,
} from "./issue-manager.ts";
import { actionTypes, issueType, lines, ownLogOf, ownLogRefusal, paths, PRIORITIES, stepsOf, wholeNumber, worker, type IssueType, type PathStep } from "./issue-setup.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, addWorkingDays, cairoDay, nowIso, showDate } from "./time.ts";
import { actorOf, assertCan, can, getUser, has, listUsers, userByHrId, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * How an issue is raised, worked on and closed (IM-01, IM-05, IM-06). Raising it gives it to a handler with its dates.
 * Its workflow gives each person one action at a time, with a due date; when a step ends the next one is given. Closing
 * needs a conclusion and no action left open, and where its type says so, a Quality Approver who did not handle it.
 */
export type ActionStatus = "waiting" | "issued" | "done" | "returned" | "withdrawn";
export const ACTION_LABELS: Record<ActionStatus, string> = { waiting: "Waiting", issued: "Issued", done: "Done", returned: "Sent back", withdrawn: "Withdrawn" };
export type Action = {
  id: number; issue_id: number; seq: number; action_type_id: number; title: string; instructions: string; days: number; may_redirect: number; may_return: number; owner_id: number; owner: string; owner_active: number;
  status: ActionStatus; issued_at: string | null; due_on: string | null; ended_at: string | null; result: string | null;
};

const ACTION = `SELECT a.id, a.issue_id, a.seq, a.action_type_id, a.title, a.instructions, a.days, a.may_redirect, a.may_return, a.owner_id, u.name AS owner, u.status = 'active' AS owner_active, a.status, a.issued_at, a.due_on, a.ended_at, a.result
  FROM im_actions a JOIN users u ON u.id = a.owner_id`;

export function actionsOf(db: Db, issueId: number): Action[] {
  return db.prepare(`${ACTION} WHERE a.issue_id = ? ORDER BY a.seq, a.id`).all(issueId) as Action[];
}

export function getAction(db: Db, id: number): Action | null {
  return (db.prepare(`${ACTION} WHERE a.id = ?`).get(id) as Action | undefined) ?? null;
}

const isOpen = (a: Action) => a.status === "waiting" || a.status === "issued";

// ── Raising (IM-01) ──

export function canRaise(user: User): boolean {
  return user.status === "active" && !has(user, "inspector");
}

/** A type is raised while it is in use, by whom it says, and never when its name stands for a record with a log of its own. */
export function canRaiseType(user: User, type: Pick<IssueType, "name" | "raised_by" | "retired">): boolean {
  return canRaise(user) && !type.retired && !ownLogOf(type.name) && (type.raised_by === "everyone" || can(user, "manageIssues"));
}

/** A problem can always be reported: when the handler of a type has left, Document Control receives it, then any of Quality. */
function firstHandler(db: Db, type: IssueType): User {
  const usual = getUser(db, type.handler_id);
  if (usual && canRaise(usual)) return usual;
  const quality = listUsers(db).filter((u) => canRaise(u) && can(u, "manageIssues"));
  const found = quality.find((u) => has(u, "document_controller")) ?? quality[0];
  if (!found) throw new AegisError("Nobody in Quality has an active account to receive this issue. Tell a System Administrator.");
  return found;
}

/** `titleBy` is the model when the subject is the one Claude suggested on Home (GEN-12). */
export type RaiseInput = Omit<IssueInput, "priority"> & { typeId: number; priority?: string; document?: DocumentInput | null; titleBy?: string | null };

export function raiseIssue(db: Db, user: User, input: RaiseInput, today = cairoDay()): number {
  if (!canRaise(user)) throw new AegisError("The Inspector role reads only.");
  const type = issueType(db, input.typeId);
  const own = type ? ownLogOf(type.name) : null;
  if (own) throw new AegisError(ownLogRefusal(own));
  if (!type || !canRaiseType(user, type)) throw new AegisError("Please choose the type of the issue.");
  const { row, values } = checkIssue(db, type, { ...input, priority: input.priority || type.priority }, null);
  const doc = input.document ? readyDocument(db, user, input.document) : null;
  const handler = firstHandler(db, type);
  const target = addDays(today, type.target_days);
  return tx(db, () => {
    const at = nowIso();
    const id = Number(db.prepare(
      `INSERT INTO im_issues (number, type_id, subject, details, company_id, contact_id, priority, severity_id, category_id, product_id, raised_by, raised_at, handler_id, target_on, follow_up_on, path_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(nextIssueNumber(db, today), type.id, row.subject, row.details, row.company_id, row.contact_id, row.priority, row.severity_id, row.category_id, row.product_id, user.id, at, handler.id, target, addDays(today, type.follow_days), type.path_id).lastInsertRowid);
    for (const [field, value] of values) if (value) saveValue(db, id, field, value);
    const titleBy = input.titleBy ?? null;
    const entry = note(db, id, actorOf(user), "Issue raised", { detail: withDrafted(row.subject, titleBy, user, "the subject"), passedTo: handler.id }, at);
    if (doc) keepDocument(db, user, id, doc, entry, at);
    log(db, actorOf(user), id, "Issue raised", `${user.name} raised ${issueNumber(db, id)}, ${type.name}: ${row.subject}. It is handled by ${handler.name}.`, {
      after: { type: type.name, subject: row.subject, details: row.details, priority: PRIORITIES[row.priority], handler: handler.name, target, ...(doc ? { document: doc.title } : {}), ...draftedAfter(titleBy) },
    }, at);
    if (type.auto_start && type.path_id && stepsOf(db, type.path_id).length) start(db, SYSTEM, id, type.path_id, today, at);
    return id;
  });
}

// ── Its workflow (IM-05) ──

function ownerOf(db: Db, step: PathStep, issue: QualityIssue): number {
  const able = (u: User | null) => (u && canRaise(u) ? u.id : issue.handler_id);
  if (step.owner_kind === "person") return able(getUser(db, step.owner_id as number));
  if (step.owner_kind === "raiser") return able(getUser(db, issue.raised_by));
  if (step.owner_kind === "manager") {
    const manager = getUser(db, issue.raised_by)?.manager_hr_id;
    return able(manager ? userByHrId(db, manager) : null);
  }
  return issue.handler_id;
}

type NewAction = Pick<Action, "seq" | "action_type_id" | "title" | "instructions" | "days" | "may_redirect" | "may_return" | "owner_id">;

function addRow(db: Db, issueId: number, a: NewAction): number {
  return Number(db.prepare("INSERT INTO im_actions (issue_id, seq, action_type_id, title, instructions, days, may_redirect, may_return, owner_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    issueId, a.seq, a.action_type_id, a.title, a.instructions, a.days, a.may_redirect, a.may_return, a.owner_id,
  ).lastInsertRowid);
}

function end(db: Db, a: Action, status: "done" | "returned" | "withdrawn", result: string, at: string) {
  db.prepare("UPDATE im_actions SET status = ?, result = ?, ended_at = ? WHERE id = ?").run(status, result, at, a.id);
}

/** Gives out the lowest step that waits, once no action is out. Returns what it gave. */
function giveNext(db: Db, issueId: number, today: string, at: string): Action[] {
  const all = actionsOf(db, issueId);
  if (all.some((a) => a.status === "issued")) return [];
  const waiting = all.filter((a) => a.status === "waiting");
  if (!waiting.length) return [];
  const seq = Math.min(...waiting.map((a) => a.seq));
  const given = waiting.filter((a) => a.seq === seq);
  for (const a of given) db.prepare("UPDATE im_actions SET status = 'issued', issued_at = ?, due_on = ? WHERE id = ?").run(at, addWorkingDays(today, a.days), a.id);
  return given.map((a) => getAction(db, a.id) as Action);
}

const told = (given: Action[]) => given.map((a) => `${a.title}, ${a.owner}, due ${showDate(a.due_on)}`).join(". ");

/** Writes what happened, gives the next step, and clears the issue where its type leaves that to AEGIS. */
function moveOn(db: Db, issueId: number, by: Actor, comment: string, detail: string, today: string, at: string, mayClear = true): number {
  const given = giveNext(db, issueId, today, at);
  const entry = note(db, issueId, by, comment, { detail: [detail, given.length ? `Next: ${told(given)}.` : ""].filter(Boolean).join("\n"), passedTo: given[0]?.owner_id ?? null }, at);
  const issue = getQualityIssue(db, issueId) as QualityIssue;
  const all = actionsOf(db, issueId);
  if (mayClear && issue.clears === "auto" && all.some((a) => a.status === "done") && !all.some(isOpen) && !missingToClear(db, issue).length) close(db, SYSTEM, issue, "cleared", "Its last action is done.", at);
  return entry;
}

function start(db: Db, by: Actor, id: number, pathId: number, today: string, at: string) {
  const issue = getQualityIssue(db, id) as QualityIssue;
  const path = paths(db, true).find((p) => p.id === pathId);
  const steps = stepsOf(db, pathId);
  if (!path || !steps.length) throw new AegisError("That workflow has no steps yet.");
  const types = new Map(actionTypes(db, true).map((t) => [t.id, t]));
  const before = Math.max(0, ...actionsOf(db, id).map((a) => a.seq));
  db.prepare("UPDATE im_issues SET path_id = ?, started_at = ? WHERE id = ?").run(pathId, at, id);
  for (const s of steps) {
    const t = types.get(s.action_type_id);
    if (t) addRow(db, id, { seq: Math.min(99, before + s.seq), action_type_id: t.id, title: t.title, instructions: t.instructions, days: t.days, may_redirect: t.may_redirect, may_return: t.may_return, owner_id: ownerOf(db, s, issue) });
  }
  log(db, by, id, "Issue workflow started", `The workflow ${path.title} of ${issueNumber(db, id)} was started, ${countOf(steps.length, "action")}.`, { after: { workflow: path.title, actions: steps.map((s) => s.title) } }, at);
  moveOn(db, id, by, "Workflow started", path.title, today, at);
}

export function startWorkflow(db: Db, user: User, id: number, pathId: number, today = cairoDay()) {
  const issue = issueToChange(db, user, id);
  if (issue.started_at) throw new AegisError("The workflow of this issue has already started. Add an action to it instead.");
  if (!paths(db).some((p) => p.id === pathId)) throw new AegisError("Please choose a workflow that is in use.");
  tx(db, () => start(db, actorOf(user), id, pathId, today, nowIso()));
}

/** One action more, beside the step that is out now or after it. */
export function addAction(db: Db, user: User, id: number, input: { actionTypeId: number; ownerId: number; seq?: number | string | null }, reason: string, today = cairoDay()) {
  const issue = issueToChange(db, user, id);
  const why = requireReason(reason);
  const type = actionTypes(db).find((t) => t.id === input.actionTypeId);
  if (!type) throw new AegisError("Please choose an action type that is in use.");
  const owner = worker(db, input.ownerId, "who does it");
  const all = actionsOf(db, id);
  const now = all.find((a) => a.status === "issued")?.seq ?? null;
  const last = Math.max(0, ...all.map((a) => a.seq));
  const first = now ?? Math.max(1, ...all.filter((a) => !isOpen(a)).map((a) => a.seq));
  const seq = input.seq ? wholeNumber(input.seq, "The step", 1, 99) : Math.min(99, last + 1);
  if (seq < first) throw new AegisError(`That step is over. Choose step ${first} or a later one.`);
  tx(db, () => {
    const at = nowIso();
    const rowId = addRow(db, id, { seq, action_type_id: type.id, title: type.title, instructions: type.instructions, days: type.days, may_redirect: type.may_redirect, may_return: type.may_return, owner_id: owner.id });
    if (now === seq) db.prepare("UPDATE im_actions SET status = 'issued', issued_at = ?, due_on = ? WHERE id = ?").run(at, addWorkingDays(today, type.days), rowId);
    moveOn(db, id, actorOf(user), `Action added: ${type.title}`, `Step ${seq}, ${owner.name}. ${why}`, today, at);
    log(db, actorOf(user), id, "Issue action added", `${type.title} was added to ${issueNumber(db, id)} for ${owner.name}.`, { after: { action: type.title, step: seq, owner: owner.name, handler: issue.handler }, reason: why }, at);
  });
}

/** The action and its issue, when the person sees the issue and it is open. */
function openAction(db: Db, user: User, actionId: number): { action: Action; issue: QualityIssue } {
  const action = getAction(db, actionId);
  if (!action) throw new AegisError("That action is no longer there.");
  const issue = issueFor(db, user, action.issue_id);
  if (issue.state !== "open") throw new AegisError("A closed issue is locked. Open it again first, with a reason.");
  if (!isOpen(action)) throw new AegisError("This action has already ended.");
  return { action, issue };
}

function ownAction(db: Db, user: User, actionId: number) {
  const found = openAction(db, user, actionId);
  if (found.action.owner_id !== user.id || !canRaise(user)) throw new AegisError("Only the person this action was given to can do this.");
  if (found.action.status !== "issued") throw new AegisError("This action has not been issued yet.");
  return found;
}

export function completeAction(db: Db, user: User, actionId: number, result: string, document: DocumentInput | null = null, today = cairoDay()) {
  const { action, issue } = ownAction(db, user, actionId);
  const text = lines(result, "what was done", 5, 5000);
  const doc = document ? readyDocument(db, user, document) : null;
  tx(db, () => {
    const at = nowIso();
    end(db, action, "done", text, at);
    log(db, actorOf(user), issue.id, "Issue action completed", `${user.name} completed ${action.title} of ${issueName(issue)}.`, { after: { action: action.title, step: action.seq, result: text, ...(doc ? { document: doc.title } : {}) } }, at);
    const entry = moveOn(db, issue.id, actorOf(user), `Done: ${action.title}`, text, today, at);
    if (doc) keepDocument(db, user, issue.id, doc, entry, at);
  });
}

/** The steps a reviewer can send the issue back to: the earlier ones that were done. */
export function stepsBack(actions: Action[], from: Action): { seq: number; title: string }[] {
  const seen = new Map<number, string>();
  for (const a of actions) if (a.seq < from.seq && a.status === "done") seen.set(a.seq, a.title);
  return [...seen].map(([seq, title]) => ({ seq, title })).sort((a, b) => a.seq - b.seq);
}

/** The actions as they stand now: when the issue was sent back, a step that was given again replaces the one before it. */
export function currentRound(actions: Action[]): Action[] {
  return actions.filter((a) => !actions.some((r) => r.status === "returned" && r.id >= a.id && actions.some((b) => b.seq === a.seq && b.id > r.id)));
}

/** Sends the issue back to an earlier step: that step, and every one after it up to here, is done again as a new action. */
export function returnAction(db: Db, user: User, actionId: number, toSeq: number, reason: string, today = cairoDay()) {
  const { action, issue } = ownAction(db, user, actionId);
  if (!action.may_return) throw new AegisError("This action cannot send the issue back.");
  const why = requireReason(reason);
  const all = actionsOf(db, issue.id);
  const back = stepsBack(all, action).find((s) => s.seq === toSeq);
  if (!back) throw new AegisError("Please choose an earlier step.");
  tx(db, () => {
    const at = nowIso();
    const again = currentRound(all).filter((a) => a.seq >= toSeq && a.seq <= action.seq && a.status !== "withdrawn" && a.status !== "waiting");
    for (const a of all) if (a.status === "issued") end(db, a, a.id === action.id ? "returned" : "withdrawn", a.id === action.id ? why : `Sent back to ${back.title}.`, at);
    for (const a of again) addRow(db, issue.id, { ...a, owner_id: a.owner_active ? a.owner_id : issue.handler_id });
    moveOn(db, issue.id, actorOf(user), `Sent back to ${back.title}`, why, today, at);
    log(db, actorOf(user), issue.id, "Issue sent back", `${user.name} sent ${issueName(issue)} back from ${action.title} to ${back.title}.`, { after: { from: action.title, to: back.title }, reason: why }, at);
  });
}

/** Who may give an action to someone else: its owner where the action allows it, the handler, and Quality. */
export function canRedirect(user: User, action: Action, issue: QualityIssue): boolean {
  return issue.state === "open" && isOpen(action) && (canChange(user, issue) || (action.owner_id === user.id && action.status === "issued" && !!action.may_redirect && canRaise(user)));
}

export function redirectAction(db: Db, user: User, actionId: number, ownerId: number, reason: string) {
  const { action, issue } = openAction(db, user, actionId);
  if (!canRedirect(user, action, issue)) throw new AegisError("You cannot give this action to another person.");
  const why = requireReason(reason);
  const next = worker(db, ownerId, "who does it");
  if (next.id === action.owner_id) throw new AegisError("This action is already with that person.");
  tx(db, () => {
    const at = nowIso();
    db.prepare("UPDATE im_actions SET owner_id = ? WHERE id = ?").run(next.id, action.id);
    note(db, issue.id, actorOf(user), `Redirected: ${action.title}`, { detail: `From ${action.owner} to ${next.name}${action.due_on ? `, still due ${showDate(action.due_on)}` : ""}. ${why}`, passedTo: action.status === "issued" ? next.id : null }, at);
    log(db, actorOf(user), issue.id, "Issue action redirected", `${action.title} of ${issueName(issue)} was given to ${next.name}.`, { before: { owner: action.owner }, after: { owner: next.name }, reason: why }, at);
  });
}

export function withdrawAction(db: Db, user: User, actionId: number, reason: string, today = cairoDay()) {
  const { action, issue } = openAction(db, user, actionId);
  issueToChange(db, user, issue.id);
  const why = requireReason(reason);
  tx(db, () => {
    const at = nowIso();
    end(db, action, "withdrawn", why, at);
    moveOn(db, issue.id, actorOf(user), `Withdrawn: ${action.title}`, why, today, at);
    log(db, actorOf(user), issue.id, "Issue action withdrawn", `${action.title} of ${issueName(issue)} was withdrawn.`, { before: { action: action.title, owner: action.owner, status: ACTION_LABELS[action.status] }, reason: why }, at);
  });
}

// ── Closing it, and opening it again (IM-06) ──

/** Who may close this issue. Null when this person may; otherwise the reason, in words. */
export function whyNotClose(user: User, issue: Pick<QualityIssue, "state" | "handler_id" | "handlers" | "clears">): string | null {
  if (issue.state !== "open") return "This issue is already closed.";
  if (issue.clears !== "approver") return canChange(user, issue) ? null : "Only the handler of this issue, or Quality, closes it.";
  if (!can(user, "approveQuality")) return "This issue is closed by a Quality Approver.";
  if (issue.handler_id === user.id) return "You handle this issue, so another Quality Approver closes it.";
  return issue.handlers?.split(",").includes(String(user.id)) ? "You handled this issue before it was passed on, so another Quality Approver closes it." : null;
}

function close(db: Db, by: Actor, issue: QualityIssue, state: "cleared" | "cancelled", conclusion: string, at: string, drafted: string | null = null) {
  db.prepare("UPDATE im_issues SET state = ?, closed_at = ?, closed_by = ?, conclusion = ? WHERE id = ?").run(state, at, by.id, conclusion, issue.id);
  const done = state === "cleared" ? "cleared" : "cancelled";
  note(db, issue.id, by, `Issue ${done}`, { detail: withDrafted(conclusion, drafted, by, "the conclusion") }, at);
  log(db, by, issue.id, `Issue ${done}`, `${issueName(issue)}, ${issue.subject}, was ${done} by ${by.name}.`, { before: { status: issue.status }, after: { status: state === "cleared" ? "Cleared" : "Cancelled", conclusion, ...draftedAfter(drafted) } }, at);
}

/** `drafted` is the model when Claude drafted the conclusion (IM-12). */
export function clearIssue(db: Db, user: User, id: number, conclusion: string, drafted: string | null = null) {
  const issue = issueFor(db, user, id);
  const no = whyNotClose(user, issue);
  if (no) throw new AegisError(no);
  const left = actionsOf(db, id).filter(isOpen);
  if (left.length) throw new AegisError(`${countOf(left.length, "action is", "actions are")} still open: ${left.map((a) => a.title).join(", ")}.`);
  const missing = missingToClear(db, issue);
  if (missing.length) throw new AegisError(`Before it is cleared, please answer: ${missing.join(", ")}.`);
  const text = lines(conclusion, "the conclusion", 5, 2000);
  tx(db, () => close(db, actorOf(user), issue, "cleared", text, nowIso(), drafted));
}

/** An issue raised by mistake, or twice. It stays in the list as Cancelled, with the reason. */
export function cancelIssue(db: Db, user: User, id: number, reason: string) {
  const issue = issueFor(db, user, id);
  const no = whyNotClose(user, issue);
  if (no) throw new AegisError(no);
  const why = requireReason(reason);
  tx(db, () => {
    const at = nowIso();
    for (const a of actionsOf(db, id)) if (isOpen(a)) end(db, a, "withdrawn", `The issue was cancelled. ${why}`, at);
    close(db, actorOf(user), issue, "cancelled", why, at);
  });
}

export function reopenIssue(db: Db, quality: User, id: number, countAgain: boolean, reason: string, today = cairoDay()) {
  const issue = issueFor(db, quality, id);
  assertCan(quality, "manageIssues");
  if (issue.state === "open") throw new AegisError("This issue is already open.");
  const why = requireReason(reason);
  const type = issueType(db, issue.type_id) as IssueType;
  tx(db, () => {
    const at = nowIso();
    const target = countAgain ? addDays(today, type.target_days) : issue.target_on;
    const follow = countAgain ? addDays(today, type.follow_days) : issue.follow_up_on;
    const stopped = actionsOf(db, id).filter((a) => issue.state === "cancelled" && a.status === "withdrawn" && a.ended_at === issue.closed_at);
    db.prepare("UPDATE im_issues SET state = 'open', closed_at = NULL, closed_by = NULL, conclusion = NULL, target_on = ?, follow_up_on = ? WHERE id = ?").run(target, follow, id);
    for (const a of stopped) addRow(db, id, { ...a, owner_id: a.owner_active ? a.owner_id : issue.handler_id });
    moveOn(db, id, actorOf(quality), "Issue opened again", why, today, at, false);
    log(db, actorOf(quality), id, "Issue opened again", `${issueNumber(db, id)} was opened again by ${quality.name}.`, { before: { status: issue.status, conclusion: issue.conclusion, closedBy: issue.closer, target: issue.target_on }, after: { target }, reason: why }, at);
  });
}
