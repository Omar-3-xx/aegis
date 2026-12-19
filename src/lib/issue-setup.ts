import { AegisError, audit, requireReason } from "./audit.ts";
import { tx, type Db } from "./store/db.ts";
import { isDay, nowIso } from "./time.ts";
import type { Kind } from "./quality-record.ts";
import { actorOf, assertCan, can, getUser, has, listUsers, type User } from "./users.ts";

/**
 * IM-02 and IM-10: what the Issue Manager works with, set by Quality and by no one else: the issue types with their own
 * fields, the lists, the action types, the workflows, and the companies and contacts. Every change carries a reason
 * and an audit record. Nothing is deleted: an entry is retired, and the issues that used it keep it.
 */
export type Priority = "high" | "medium" | "low";
export const PRIORITIES: Record<Priority, string> = { high: "High", medium: "Medium", low: "Low" };

export const LIST_KINDS = ["category", "severity", "product", "status"] as const;
export type ListKind = (typeof LIST_KINDS)[number];
export const LIST_LABELS: Record<ListKind, { one: string; many: string; about: string }> = {
  category: { one: "Issue category", many: "Issue Categories", about: "Another way to group issues, whatever their type." },
  severity: { one: "Severity", many: "Severities", about: "How serious an issue is, from the least to the most serious." },
  product: { one: "Product or asset", many: "Products and Assets", about: "What an issue is about: a product, a room, a piece of equipment." },
  status: { one: "Status", many: "Statuses", about: "The steps of an open issue. Raised, Cleared and Cancelled are always there." },
};

export type ListItem = { id: number; kind: ListKind; title: string; retired: number };
export type ActionType = { id: number; code: string; title: string; instructions: string; days: number; may_redirect: number; may_return: number; retired: number };
export type Path = { id: number; code: string; title: string; description: string; retired: number };
export const OWNER_KINDS = { handler: "The issue handler", raiser: "The person who raised it", manager: "The manager of the person who raised it", person: "One person" } as const;
export type OwnerKind = keyof typeof OWNER_KINDS;
export type PathStep = { id: number; path_id: number; seq: number; action_type_id: number; code: string; title: string; days: number; owner_kind: OwnerKind; owner_id: number | null; owner_name: string | null };
export const COMPANY_RULES = { no: "Not asked", optional: "Asked, may be left empty", required: "Required" } as const;
export const RAISED_BY = { everyone: "Everyone, except an Inspector", quality: "Quality only" } as const;
export const CLEARS = { approver: "A Quality Approver who did not handle it", handler: "Its handler, or Quality", auto: "AEGIS, when its last action is done" } as const;
export type IssueType = {
  id: number; name: string; about: string; target_days: number; follow_days: number; handler_id: number; handler_name: string; priority: Priority; path_id: number | null; path_title: string | null;
  auto_start: number; company: keyof typeof COMPANY_RULES; raised_by: keyof typeof RAISED_BY; clears: keyof typeof CLEARS; lock_cleared: number; retired: number;
};
export const FIELD_KINDS = { text: "One line", long: "Several lines", date: "A date", yes_no: "Yes or No", choice: "A choice from a list" } as const;
export const FIELD_NEEDED = { raise: "When it is raised", clear: "Before it is cleared", no: "Never required" } as const;
export type Field = { id: number; type_id: number; label: string; kind: keyof typeof FIELD_KINDS; choices: string; needed: keyof typeof FIELD_NEEDED; retired: number };
export type Company = { id: number; name: string; address: string; phone: string; email: string; retired: number };
export type Contact = { id: number; company_id: number; company: string; name: string; phone: string; email: string; retired: number };

const ENTITY = "issue manager";

/**
 * The records that have a log of their own. The Issue Manager is for a problem that has none, so an issue type never stands
 * for one of them: none is added or brought back under such a name, and none is raised (the ease-of-use audit of 19 December
 * 2026, which found Complaint and Deviation offered in both places).
 */
export const OWN_LOGS: { kind: Kind; what: string; log: string; words: RegExp }[] = [
  { kind: "complaint", what: "A complaint", log: "the complaint log", words: /complain/i },
  { kind: "deviation", what: "A deviation", log: "the deviation log", words: /deviat/i },
  { kind: "capa", what: "A CAPA", log: "the CAPA log", words: /\bcapa\b|corrective (?:and|or) preventive/i },
  { kind: "recall", what: "A recall", log: "the recall log", words: /\brecall/i },
  { kind: "nonconformance", what: "A non-conformance", log: "the non-conformance log", words: /non[- ]?conform/i },
  { kind: "change", what: "A change", log: "change control", words: /change control|change request/i },
  { kind: "audit", what: "An audit", log: "the audit programme", words: /\baudit/i },
  { kind: "release", what: "A batch release", log: "the release register", words: /batch release/i },
];

/** The log of its own that an issue type's name stands for, or null when it has none. */
export const ownLogOf = (name: string) => OWN_LOGS.find((l) => l.words.test(name)) ?? null;

export const ownLogRefusal = (l: (typeof OWN_LOGS)[number]) => `${l.what} has a log of its own, ${l.log}. The Issue Manager is for a problem that has none.`;

export function words(value: string, what: string, min: number, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length < min) throw new AegisError(`Please give ${what}.`);
  if (text.length > max) throw new AegisError(`${what[0].toUpperCase()}${what.slice(1)} is at most ${max.toLocaleString("en")} characters.`);
  return text;
}

/** Several lines, kept as they were typed. */
export function lines(value: string, what: string, min: number, max: number): string {
  const text = value.replace(/\r\n/g, "\n").trim();
  if (text.length < min) throw new AegisError(`Please write ${what}.`);
  if (text.length > max) throw new AegisError(`${what[0].toUpperCase()}${what.slice(1)} is at most ${max.toLocaleString("en")} characters.`);
  return text;
}

export function wholeNumber(value: number | string, what: string, min: number, max: number): number {
  const n = Number(value);
  if (String(value).trim() === "" || !Number.isInteger(n) || n < min || n > max) throw new AegisError(`${what} must be a whole number from ${min} to ${max}.`);
  return n;
}

export function oneOf<T extends object>(value: string, of: T, what: string): keyof T & string {
  if (!Object.hasOwn(of, value)) throw new AegisError(`Please choose ${what}.`);
  return value as keyof T & string;
}

function unique(db: Db, sql: string, args: (string | number)[], message: string) {
  if (db.prepare(sql).get(...args)) throw new AegisError(message);
}

/** Who an issue or an action can be given to: anyone with an active account who is not a read-only Inspector. */
export function workers(db: Db): User[] {
  return listUsers(db).filter((u) => u.status === "active" && !has(u, "inspector"));
}

export function worker(db: Db, id: number | null | undefined, what: string): User {
  const user = id ? getUser(db, id) : null;
  if (!user || user.status !== "active" || has(user, "inspector")) throw new AegisError(`Please choose ${what}: a person with an active account who is not an Inspector.`);
  return user;
}

// ── Lists ──

export function listItems(db: Db, kind: ListKind, withRetired = false): ListItem[] {
  return db.prepare(`SELECT id, kind, title, retired FROM im_lists WHERE kind = ? ${withRetired ? "" : "AND retired = 0"} ORDER BY retired, id`).all(kind) as ListItem[];
}

export function addListItem(db: Db, quality: User, kind: ListKind, title: string, reason: string): number {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  if (!LIST_KINDS.includes(kind)) throw new AegisError("Unknown list.");
  const label = LIST_LABELS[kind];
  const text = words(title, "its name", 2, 80);
  if (kind === "status" && /^(raised|cleared|cancelled)$/i.test(text)) throw new AegisError("Raised, Cleared and Cancelled are always there.");
  unique(db, "SELECT 1 FROM im_lists WHERE kind = ? AND title = ?", [kind, text], `${text} is already in this list. If it is retired, bring it back.`);
  return tx(db, () => {
    const at = nowIso();
    const id = Number(db.prepare("INSERT INTO im_lists (kind, title, added_at) VALUES (?, ?, ?)").run(kind, text, at).lastInsertRowid);
    audit(db, actorOf(quality), { action: `${label.one} added`, entity: ENTITY, ref: text, summary: `${label.one} "${text}" added to the Issue Manager.`, after: { title: text }, reason: why }, at);
    return id;
  });
}

const RETIRABLE = {
  im_lists: { name: "title", label: "The list entry" },
  im_fields: { name: "label", label: "The field" },
  im_action_types: { name: "title", label: "The action type" },
  im_paths: { name: "title", label: "The workflow" },
  im_types: { name: "name", label: "The issue type" },
  im_companies: { name: "name", label: "The company" },
  im_contacts: { name: "name", label: "The contact" },
} as const;
export type Retirable = keyof typeof RETIRABLE;

/** Takes an entry out of use, or brings it back. The issues that already carry it are not touched. */
export function setRetired(db: Db, quality: User, table: Retirable, id: number, retired: boolean, reason: string) {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  if (!Object.hasOwn(RETIRABLE, table)) throw new AegisError("Unknown entry.");
  const { name, label } = RETIRABLE[table];
  const row = db.prepare(`SELECT ${name} AS name, retired FROM ${table} WHERE id = ?`).get(id) as { name: string; retired: number } | undefined;
  if (!row) throw new AegisError("Unknown entry.");
  if (!!row.retired === retired) return;
  const own = !retired && table === "im_types" ? ownLogOf(row.name) : null;
  if (own) throw new AegisError(`${ownLogRefusal(own)} This type stays out of use.`);
  if (retired && table === "im_paths") unique(db, "SELECT 1 FROM im_types WHERE path_id = ? AND retired = 0", [id], "An issue type still starts with this workflow. Give that type another one first.");
  if (retired && table === "im_action_types") unique(db, "SELECT 1 FROM im_path_steps s JOIN im_paths p ON p.id = s.path_id WHERE s.action_type_id = ? AND s.removed = 0 AND p.retired = 0", [id], "A workflow still uses this action type. Take it out of the workflow first.");
  tx(db, () => {
    db.prepare(`UPDATE ${table} SET retired = ? WHERE id = ?`).run(retired ? 1 : 0, id);
    audit(db, actorOf(quality), {
      action: retired ? "Issue Manager entry retired" : "Issue Manager entry brought back", entity: ENTITY, ref: row.name,
      summary: `${label} "${row.name}" ${retired ? "was taken out of use. Issues that carry it keep it" : "is in use again"}.`, before: { retired: !!row.retired }, after: { retired }, reason: why,
    });
  });
}

// ── Action types and workflows ──

export function actionTypes(db: Db, withRetired = false): ActionType[] {
  return db.prepare(`SELECT id, code, title, instructions, days, may_redirect, may_return, retired FROM im_action_types ${withRetired ? "" : "WHERE retired = 0"} ORDER BY retired, code`).all() as ActionType[];
}

export type ActionTypeInput = { code: string; title: string; instructions: string; days: number | string; mayRedirect: boolean; mayReturn: boolean };

const CODE = /^[A-Z0-9][A-Z0-9-]{1,11}$/;
function code(value: string): string {
  const c = value.trim().toUpperCase();
  if (!CODE.test(c)) throw new AegisError("A code is 2 to 12 capital letters, digits or dashes, for example CAUSE.");
  return c;
}

export function saveActionType(db: Db, quality: User, id: number | null, input: ActionTypeInput, reason: string): number {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  const row = {
    code: code(input.code), title: words(input.title, "its title", 2, 100), instructions: lines(input.instructions, "what the person has to do", 5, 2000),
    days: wholeNumber(input.days, "The working days", 1, 365), may_redirect: input.mayRedirect ? 1 : 0, may_return: input.mayReturn ? 1 : 0,
  };
  unique(db, "SELECT 1 FROM im_action_types WHERE code = ? AND id IS NOT ?", [row.code, id ?? 0], `The code ${row.code} is already used.`);
  const before = id ? (db.prepare("SELECT code, title, instructions, days, may_redirect, may_return FROM im_action_types WHERE id = ?").get(id) as typeof row | undefined) : undefined;
  if (id && !before) throw new AegisError("Unknown action type.");
  return tx(db, () => {
    const at = nowIso();
    const values = [row.code, row.title, row.instructions, row.days, row.may_redirect, row.may_return];
    if (id) db.prepare("UPDATE im_action_types SET code = ?, title = ?, instructions = ?, days = ?, may_redirect = ?, may_return = ? WHERE id = ?").run(...values, id);
    const saved = id ?? Number(db.prepare("INSERT INTO im_action_types (code, title, instructions, days, may_redirect, may_return, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(...values, at).lastInsertRowid);
    audit(db, actorOf(quality), { action: id ? "Action type changed" : "Action type added", entity: ENTITY, ref: row.code, summary: `Action type ${row.code} ${row.title} ${id ? "changed. Actions already given keep the words they were given with" : "added"}.`, before, after: row, reason: why }, at);
    return saved;
  });
}

export function paths(db: Db, withRetired = false): Path[] {
  return db.prepare(`SELECT id, code, title, description, retired FROM im_paths ${withRetired ? "" : "WHERE retired = 0"} ORDER BY retired, code`).all() as Path[];
}

export function stepsOf(db: Db, pathId: number): PathStep[] {
  return db.prepare(
    `SELECT s.id, s.path_id, s.seq, s.action_type_id, a.code, a.title, a.days, s.owner_kind, s.owner_id, u.name AS owner_name
     FROM im_path_steps s JOIN im_action_types a ON a.id = s.action_type_id LEFT JOIN users u ON u.id = s.owner_id WHERE s.path_id = ? AND s.removed = 0 ORDER BY s.seq, s.id`,
  ).all(pathId) as PathStep[];
}

export function addPath(db: Db, quality: User, input: { code: string; title: string; description: string }, reason: string): number {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  const row = { code: code(input.code), title: words(input.title, "its title", 2, 100), description: input.description.trim().slice(0, 1000) };
  unique(db, "SELECT 1 FROM im_paths WHERE code = ?", [row.code], `The code ${row.code} is already used.`);
  return tx(db, () => {
    const at = nowIso();
    const id = Number(db.prepare("INSERT INTO im_paths (code, title, description, added_at) VALUES (?, ?, ?, ?)").run(row.code, row.title, row.description, at).lastInsertRowid);
    audit(db, actorOf(quality), { action: "Workflow added", entity: ENTITY, ref: row.code, summary: `Workflow ${row.code} ${row.title} added.`, after: row, reason: why }, at);
    return id;
  });
}

export type StepInput = { seq: number | string; actionTypeId: number; ownerKind: string; ownerId?: number | null };

export function addStep(db: Db, quality: User, pathId: number, input: StepInput, reason: string): number {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  const path = paths(db).find((p) => p.id === pathId);
  if (!path) throw new AegisError("Please choose a workflow that is in use.");
  const type = actionTypes(db).find((a) => a.id === input.actionTypeId);
  if (!type) throw new AegisError("Please choose an action type that is in use.");
  const seq = wholeNumber(input.seq, "The step", 1, 99);
  const kind = oneOf(input.ownerKind, OWNER_KINDS, "who does it");
  const person = kind === "person" ? worker(db, input.ownerId, "who does it") : null;
  return tx(db, () => {
    const id = Number(db.prepare("INSERT INTO im_path_steps (path_id, seq, action_type_id, owner_kind, owner_id) VALUES (?, ?, ?, ?, ?)").run(pathId, seq, type.id, kind, person?.id ?? null).lastInsertRowid);
    audit(db, actorOf(quality), {
      action: "Workflow step added", entity: ENTITY, ref: path.code, summary: `Step ${seq}, ${type.title}, added to ${path.code}. Issues already on it are not changed.`,
      after: { step: seq, action: type.title, owner: person?.name ?? OWNER_KINDS[kind] }, reason: why,
    });
    return id;
  });
}

export function removeStep(db: Db, quality: User, stepId: number, reason: string) {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  const row = db.prepare("SELECT s.seq, a.title, p.code FROM im_path_steps s JOIN im_action_types a ON a.id = s.action_type_id JOIN im_paths p ON p.id = s.path_id WHERE s.id = ? AND s.removed = 0").get(stepId) as { seq: number; title: string; code: string } | undefined;
  if (!row) throw new AegisError("That step is no longer there.");
  tx(db, () => {
    db.prepare("UPDATE im_path_steps SET removed = 1 WHERE id = ?").run(stepId);
    audit(db, actorOf(quality), { action: "Workflow step removed", entity: ENTITY, ref: row.code, summary: `Step ${row.seq}, ${row.title}, taken out of ${row.code}. Issues already on it are not changed.`, before: { step: row.seq, action: row.title }, reason: why });
  });
}

// ── Issue types and their fields ──

const TYPE = `SELECT t.id, t.name, t.about, t.target_days, t.follow_days, t.handler_id, u.name AS handler_name, t.priority, t.path_id, p.title AS path_title, t.auto_start, t.company, t.raised_by, t.clears, t.lock_cleared, t.retired
  FROM im_types t JOIN users u ON u.id = t.handler_id LEFT JOIN im_paths p ON p.id = t.path_id`;

export function issueTypes(db: Db, withRetired = false): IssueType[] {
  return db.prepare(`${TYPE} ${withRetired ? "" : "WHERE t.retired = 0"} ORDER BY t.retired, t.name`).all() as IssueType[];
}

export function issueType(db: Db, id: number): IssueType | null {
  return (db.prepare(`${TYPE} WHERE t.id = ?`).get(id) as IssueType | undefined) ?? null;
}

export type IssueTypeInput = {
  name: string; about: string; targetDays: number | string; followDays: number | string; handlerId: number; priority: string; pathId: number | null; autoStart: boolean; company: string; raisedBy: string; clears: string; lockCleared: boolean;
};

export function saveIssueType(db: Db, quality: User, id: number | null, input: IssueTypeInput, reason: string): number {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  const handler = worker(db, input.handlerId, "who handles it");
  const path = input.pathId ? (paths(db).find((p) => p.id === input.pathId) ?? null) : null;
  if (input.pathId && !path) throw new AegisError("Please choose a workflow that is in use.");
  if (input.autoStart && !path) throw new AegisError("Choose the workflow that starts by itself.");
  const row = {
    name: words(input.name, "its name", 2, 60), about: input.about.trim().slice(0, 500), target_days: wholeNumber(input.targetDays, "The target days", 1, 730), follow_days: wholeNumber(input.followDays, "The follow-up days", 1, 730),
    priority: oneOf(input.priority, PRIORITIES, "its priority"), auto_start: input.autoStart ? 1 : 0, company: oneOf(input.company, COMPANY_RULES, "whether a company is asked for"), raised_by: oneOf(input.raisedBy, RAISED_BY, "who may raise it"),
    clears: oneOf(input.clears, CLEARS, "who clears it"), lock_cleared: input.lockCleared ? 1 : 0,
  };
  if (row.follow_days > row.target_days) throw new AegisError("The follow-up comes before the target, or on the same day.");
  if (row.clears === "auto" && !path) throw new AegisError("AEGIS clears an issue when its last action is done, so this type needs a workflow.");
  unique(db, "SELECT 1 FROM im_types WHERE name = ? AND id IS NOT ?", [row.name, id ?? 0], `There is already an issue type named ${row.name}.`);
  const old = id ? issueType(db, id) : null;
  if (id && !old) throw new AegisError("Unknown issue type.");
  const own = ownLogOf(row.name);
  if (own && old?.name.toLowerCase() !== row.name.toLowerCase()) throw new AegisError(`${ownLogRefusal(own)} Please give this type another name.`);
  if (old?.clears === "approver" && row.clears !== "approver" && !can(quality, "approveQuality")) throw new AegisError("Only a Quality Approver changes who closes this type.");
  const before = old
    ? {
        name: old.name, about: old.about, target_days: old.target_days, follow_days: old.follow_days, priority: old.priority, auto_start: old.auto_start, company: old.company, raised_by: old.raised_by, clears: old.clears, lock_cleared: old.lock_cleared,
        handler: old.handler_name, workflow: old.path_title ?? "None",
      }
    : undefined;
  return tx(db, () => {
    const at = nowIso();
    const values = [row.name, row.about, row.target_days, row.follow_days, handler.id, row.priority, path?.id ?? null, row.auto_start, row.company, row.raised_by, row.clears, row.lock_cleared];
    if (id) db.prepare("UPDATE im_types SET name = ?, about = ?, target_days = ?, follow_days = ?, handler_id = ?, priority = ?, path_id = ?, auto_start = ?, company = ?, raised_by = ?, clears = ?, lock_cleared = ? WHERE id = ?").run(...values, id);
    const saved = id ?? Number(db.prepare(
      "INSERT INTO im_types (name, about, target_days, follow_days, handler_id, priority, path_id, auto_start, company, raised_by, clears, lock_cleared, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(...values, at).lastInsertRowid);
    audit(db, actorOf(quality), {
      action: id ? "Issue type changed" : "Issue type added", entity: ENTITY, ref: row.name, summary: `Issue type ${row.name} ${id ? "changed" : "added"}. It is handled by ${handler.name}, within ${row.target_days} days.`,
      before, after: { ...row, handler: handler.name, workflow: path?.title ?? "None" }, reason: why,
    }, at);
    return saved;
  });
}

export function fieldsOf(db: Db, typeId: number, withRetired = false): Field[] {
  return db.prepare(`SELECT id, type_id, label, kind, choices, needed, retired FROM im_fields WHERE type_id = ? ${withRetired ? "" : "AND retired = 0"} ORDER BY retired, id`).all(typeId) as Field[];
}

export const choicesOf = (f: Pick<Field, "choices">) => f.choices.split("\n").map((c) => c.trim()).filter(Boolean);

export function addField(db: Db, quality: User, typeId: number, input: { label: string; kind: string; choices: string; needed: string }, reason: string): number {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  const type = issueType(db, typeId);
  if (!type) throw new AegisError("Unknown issue type.");
  const label = words(input.label, "the question it asks", 2, 120);
  const kind = oneOf(input.kind, FIELD_KINDS, "the kind of answer");
  const needed = oneOf(input.needed, FIELD_NEEDED, "when it is required");
  const choices = kind === "choice" ? [...new Set(choicesOf({ choices: input.choices.replace(/\r/g, "") }))] : [];
  if (kind === "choice" && (choices.length < 2 || choices.some((c) => c.length > 100))) throw new AegisError("Write at least two choices, one on each line, of 100 characters at most.");
  unique(db, "SELECT 1 FROM im_fields WHERE type_id = ? AND label = ?", [typeId, label], `${type.name} already has a field "${label}". If it is retired, bring it back or ask it in other words.`);
  return tx(db, () => {
    const at = nowIso();
    const id = Number(db.prepare("INSERT INTO im_fields (type_id, label, kind, choices, needed, added_at) VALUES (?, ?, ?, ?, ?, ?)").run(typeId, label, kind, choices.join("\n"), needed, at).lastInsertRowid);
    audit(db, actorOf(quality), { action: "Issue field added", entity: ENTITY, ref: type.name, summary: `The field "${label}" was added to ${type.name}.`, after: { label, kind: FIELD_KINDS[kind], choices, required: FIELD_NEEDED[needed] }, reason: why }, at);
    return id;
  });
}

/** An answer as it is kept, checked against its field; empty when nothing was given. */
export function answerTo(field: Field, raw: string): string {
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) return "";
  if (field.kind === "date" && !isDay(text)) throw new AegisError(`"${field.label}" needs a date.`);
  if (field.kind === "yes_no" && text !== "Yes" && text !== "No") throw new AegisError(`"${field.label}" is answered Yes or No.`);
  if (field.kind === "choice" && !choicesOf(field).includes(text)) throw new AegisError(`Please choose an answer of the list for "${field.label}".`);
  if (text.length > (field.kind === "long" ? 5000 : 300)) throw new AegisError(`The answer to "${field.label}" is too long.`);
  return text;
}

// ── Companies and contacts (IM-10) ──

export function companies(db: Db, withRetired = false): Company[] {
  return db.prepare(`SELECT id, name, address, phone, email, retired FROM im_companies ${withRetired ? "" : "WHERE retired = 0"} ORDER BY retired, name COLLATE NOCASE`).all() as Company[];
}

export function contacts(db: Db, withRetired = false): Contact[] {
  return db.prepare(
    `SELECT c.id, c.company_id, o.name AS company, c.name, c.phone, c.email, c.retired FROM im_contacts c JOIN im_companies o ON o.id = c.company_id
     ${withRetired ? "" : "WHERE c.retired = 0 AND o.retired = 0"} ORDER BY c.retired, o.name COLLATE NOCASE, c.name COLLATE NOCASE`,
  ).all() as Contact[];
}

function reach(input: { phone: string; email: string }) {
  const phone = input.phone.trim();
  const email = input.email.trim();
  if (phone.length > 60) throw new AegisError("That telephone number is too long.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AegisError("That e-mail address is not complete.");
  return { phone, email };
}

export function saveCompany(db: Db, quality: User, id: number | null, input: { name: string; address: string; phone: string; email: string }, reason: string): number {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  const row = { name: words(input.name, "the company's name", 2, 150), address: input.address.trim().slice(0, 500), ...reach(input) };
  unique(db, "SELECT 1 FROM im_companies WHERE name = ? AND id IS NOT ?", [row.name, id ?? 0], `${row.name} is already in the list.`);
  const before = id ? (db.prepare("SELECT name, address, phone, email FROM im_companies WHERE id = ?").get(id) as typeof row | undefined) : undefined;
  if (id && !before) throw new AegisError("Unknown company.");
  return tx(db, () => {
    const at = nowIso();
    if (id) db.prepare("UPDATE im_companies SET name = ?, address = ?, phone = ?, email = ? WHERE id = ?").run(row.name, row.address, row.phone, row.email, id);
    const saved = id ?? Number(db.prepare("INSERT INTO im_companies (name, address, phone, email, added_at) VALUES (?, ?, ?, ?, ?)").run(row.name, row.address, row.phone, row.email, at).lastInsertRowid);
    audit(db, actorOf(quality), { action: id ? "Company changed" : "Company added", entity: ENTITY, ref: row.name, summary: `The company ${row.name} was ${id ? "changed" : "added"}.`, before, after: row, reason: why }, at);
    return saved;
  });
}

export function saveContact(db: Db, quality: User, id: number | null, input: { companyId: number; name: string; phone: string; email: string }, reason: string): number {
  assertCan(quality, "manageIssues");
  const why = requireReason(reason);
  const company = companies(db).find((c) => c.id === input.companyId);
  if (!company) throw new AegisError("Please choose the contact's company.");
  const row = { name: words(input.name, "the contact's name", 2, 120), ...reach(input) };
  const before = id ? contacts(db, true).find((c) => c.id === id) : undefined;
  if (id && !before) throw new AegisError("Unknown contact.");
  return tx(db, () => {
    const at = nowIso();
    if (id) db.prepare("UPDATE im_contacts SET company_id = ?, name = ?, phone = ?, email = ? WHERE id = ?").run(company.id, row.name, row.phone, row.email, id);
    const saved = id ?? Number(db.prepare("INSERT INTO im_contacts (company_id, name, phone, email, added_at) VALUES (?, ?, ?, ?, ?)").run(company.id, row.name, row.phone, row.email, at).lastInsertRowid);
    audit(db, actorOf(quality), {
      action: id ? "Contact changed" : "Contact added", entity: ENTITY, ref: row.name, summary: `${row.name} of ${company.name} was ${id ? "changed" : "added"} as a contact.`,
      before: before ? { company: before.company, name: before.name, phone: before.phone, email: before.email } : undefined, after: { company: company.name, ...row }, reason: why,
    }, at);
    return saved;
  });
}

// ── The proposed start ──

export function canLoadStart(db: Db): boolean {
  return !db.prepare("SELECT 1 FROM im_types UNION SELECT 1 FROM im_paths UNION SELECT 1 FROM im_action_types").get();
}

/**
 * A proposal for the first day, loaded by Quality and by no one else: severities, statuses, four action types, one
 * workflow and two issue types, for the problems that have no log of their own. A complaint, a deviation and a CAPA are
 * not among them: each has its own log (CP-01, DV-01, CA-01). QAS006 and QAS009 are still to be written; until they are
 * Effective every number here is a proposal, which Quality changes on the screen.
 */
export function loadStart(db: Db, quality: User, handlerId: number) {
  assertCan(quality, "manageIssues");
  if (!canLoadStart(db)) throw new AegisError("The Issue Manager already has its own types. Nothing was loaded over them.");
  const handler = worker(db, handlerId, "who handles the first issues");
  const why = "Proposed start, until QAS006 and QAS009 are Effective.";
  tx(db, () => {
    const start: [ListKind, string[]][] = [
      ["severity", ["Minor", "Major", "Critical"]],
      ["status", ["In Progress", "Waiting for an Answer"]],
      ["category", ["Documentation", "Training", "Process", "Storage and transport", "Computerised system"]],
    ];
    for (const [kind, titles] of start) {
      for (const t of titles) if (!db.prepare("SELECT 1 FROM im_lists WHERE kind = ? AND title = ?").get(kind, t)) addListItem(db, quality, kind, t, why);
    }
    const action = (c: string, title: string, instructions: string, days: number, mayReturn = false) => saveActionType(db, quality, null, { code: c, title, instructions, days, mayRedirect: true, mayReturn }, why);
    const contain = action("CONTAIN", "Immediate correction", "Say what was done at once to contain the problem, when, and by whom.", 1);
    const cause = action("CAUSE", "Root cause", "Find the cause behind the problem, not only what happened. Say how you found it and what shows it.", 10);
    const plan = action("PLAN", "Corrective and preventive action", "Write each action, who does it and by when, so that the cause does not return.", 5);
    const check = action("CHECK", "Quality review", "Read the cause and the actions against the evidence. Send it back if something is missing.", 5, true);
    const road = (c: string, title: string, description: string, steps: number[]) => {
      const id = addPath(db, quality, { code: c, title, description }, why);
      steps.forEach((a, i) => addStep(db, quality, id, { seq: i + 1, actionTypeId: a, ownerKind: i === steps.length - 1 ? "person" : "handler", ownerId: i === steps.length - 1 ? quality.id : null }, why));
      return id;
    };
    const investigate = road("INVESTIGATE", "Investigate and correct", "Contain it, find its cause, correct it, then Quality reviews it.", [contain, cause, plan, check]);
    const type = (name: string, about: string, days: number, pathId: number, company: string, priority = "medium") => saveIssueType(db, quality, null, {
      name, about, targetDays: days, followDays: Math.round(days / 3), handlerId: handler.id, priority, pathId, autoStart: true, company, raisedBy: "everyone", clears: "approver", lockCleared: true,
    }, why);
    const field = (typeId: number, label: string, kind: string, needed: string, choices = "") => addField(db, quality, typeId, { label, kind, choices, needed }, why);
    const problem = type("Quality problem", "A problem with quality that has no log of its own: a mistake in a record, a document or a computerised system, or an observation to follow up. Something not done as its procedure says is a deviation: report it in the deviation log.", 30, investigate, "no");
    field(problem, "Day it was found", "date", "raise");
    field(problem, "Root cause", "long", "clear");
    field(problem, "Is a product affected?", "yes_no", "clear");
    const supplier = type("Supplier or service problem", "A supplier, a distributor or a service provider did not deliver what was agreed: late, wrong or incomplete. A complaint about a product goes to the complaint log.", 30, investigate, "required");
    field(supplier, "Order, contract or reference", "text", "no");
    field(supplier, "Was the company told?", "yes_no", "clear");
  });
}
