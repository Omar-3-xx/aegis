import { AegisError, audit, recordEvent, requireReason } from "./audit.ts";
import { tx, type Db } from "./store/db.ts";
import { addDays, cairoDay, isDay, nowIso } from "./time.ts";
import { heldOnAt } from "./training.ts";
import { actorOf, assertCan, confirmIdentity, getUser, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * TR-12: the Annual Training Plan, form QAS002-F08. It plans the year's general training (GMP, GVP, QMS, data
 * integrity, safety, soft skills); training on the company's own SOPs runs on the matrix instead (TR-01 to TR-05).
 *
 * Quality prepares one plan a year for the whole company or for one department. A Quality Approver who did not
 * prepare it approves it with their own password, and every item is then assigned to the people it covers, due
 * at the end of its planned month. When a session is held, Quality records the day and who attended: their
 * assignments close, and anyone absent stays open and turns overdue. A change after approval needs a reason and
 * raises the plan's revision number. At the end of the year an approver closes the plan, which fixes it for ever.
 */
export type PlanStatus = "draft" | "approved" | "closed";
export type Plan = {
  id: number;
  year: number;
  scope: string;
  status: PlanStatus;
  revision: number;
  revised_on: string | null;
  prepared_by: number;
  prepared_at: string;
  approved_by: number | null;
  approved_at: string | null;
  approval_statement: string | null;
  closed_by: number | null;
  closed_at: string | null;
  closing_note: string | null;
};
export type PlanItem = {
  id: number;
  plan_id: number;
  no: number;
  topic: string;
  target: string;
  trainer: string;
  method: number | null;
  planned_month: string | null;
  planned_on: string | null;
  held_on: string | null;
  held_note: string | null;
  held_file_sha256: string | null;
  recorded_by: number | null;
  cancelled: number;
  cancel_reason: string | null;
};
export type ItemInput = { topic: string; target: string; trainer: string; method: number | null; plannedMonth: string; plannedOn: string };

/** The methods of QAS002-F08, by number. */
export const METHODS: Record<number, string> = { 1: "Reading", 2: "On-the-job", 3: "Classroom", 4: "E-learning", 5: "External" };

/** Items 01 to 04 of every plan: the routine yearly training QAS002 names. */
export const ROUTINE_ITEMS = ["GMP and GVP refresher", "Data integrity · ALCOA+", "Good documentation practices", "Safety"] as const;

const pad2 = (n: number) => String(n).padStart(2, "0");

export function scopeName(scope: string): string {
  return scope ? `${scope} department` : "Company-wide";
}

export function planLabel(plan: Pick<Plan, "year" | "scope">): string {
  return `Annual Training Plan ${plan.year}, ${scopeName(plan.scope).toLowerCase()}`;
}

function isMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** The last day of a YYYY-MM month. */
export function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const first = `${m === 12 ? y + 1 : y}-${pad2(m === 12 ? 1 : m + 1)}-01`;
  return addDays(first, -1);
}

/** When an item's training is due: its fixed day, or else the end of its planned month. */
export function itemDue(item: Pick<PlanItem, "planned_on" | "planned_month">): string | null {
  return item.planned_on ?? (item.planned_month ? monthEnd(item.planned_month) : null);
}

// ── Reading ──

export function listPlans(db: Db): Plan[] {
  return db.prepare("SELECT * FROM training_plans ORDER BY year DESC, scope").all() as Plan[];
}

export function getPlan(db: Db, id: number): Plan | null {
  return (db.prepare("SELECT * FROM training_plans WHERE id = ?").get(id) as Plan | undefined) ?? null;
}

export function planItems(db: Db, planId: number): PlanItem[] {
  return db.prepare("SELECT * FROM plan_items WHERE plan_id = ? ORDER BY no").all(planId) as PlanItem[];
}

function getItem(db: Db, id: number): PlanItem | null {
  return (db.prepare("SELECT * FROM plan_items WHERE id = ?").get(id) as PlanItem | undefined) ?? null;
}

/** The departments a plan can be scoped to: those of the active people. */
export function planScopes(db: Db): string[] {
  return (db.prepare(
    "SELECT DISTINCT department FROM users WHERE status = 'active' AND department IS NOT NULL AND trim(department) <> '' ORDER BY 1",
  ).all() as { department: string }[]).map((r) => r.department);
}

/** The active people an item covers: everyone in the plan's scope, or only its target job title. */
export function peopleFor(db: Db, plan: Pick<Plan, "scope">, item: Pick<PlanItem, "target">): { id: number; name: string; hr_id: string; job_title: string }[] {
  return db.prepare(
    `SELECT id, name, hr_id, job_title FROM users WHERE status = 'active'
     AND (? = '' OR department = ? COLLATE NOCASE) AND (? = '' OR job_title = ? COLLATE NOCASE) ORDER BY name`,
  ).all(plan.scope, plan.scope, item.target, item.target) as { id: number; name: string; hr_id: string; job_title: string }[];
}

export type Attendance = { user_id: number; name: string; hr_id: string; job_title: string; status: "open" | "done" | "superseded"; done_at: string | null; due_on: string };

/** Who was assigned an item, and whether each has completed it. */
export function itemAttendance(db: Db, itemId: number): Attendance[] {
  return db.prepare(
    `SELECT t.user_id, u.name, u.hr_id, u.job_title, t.status, t.done_at, t.due_on FROM training t JOIN users u ON u.id = t.user_id
     WHERE t.plan_item_id = ? AND t.kind = 'plan' ORDER BY u.name`,
  ).all(itemId) as Attendance[];
}

// ── Preparing ──

function cleanItem(input: ItemInput, year: number): Omit<PlanItem, "id" | "plan_id" | "no" | "held_on" | "held_note" | "held_file_sha256" | "recorded_by" | "cancelled" | "cancel_reason"> {
  const topic = input.topic.trim();
  if (topic.length < 3) throw new AegisError("Please give the training topic.");
  const method = input.method ? Number(input.method) : null;
  if (method !== null && !METHODS[method]) throw new AegisError("Please choose the method.");
  const month = input.plannedMonth.trim();
  if (month && (!isMonth(month) || Number(month.slice(0, 4)) !== year)) throw new AegisError(`The planned month is a month of ${year}.`);
  const day = input.plannedOn.trim();
  if (day && (!isDay(day) || Number(day.slice(0, 4)) !== year)) throw new AegisError(`The planned date is a day of ${year}.`);
  if (day && month && day.slice(0, 7) !== month) throw new AegisError("The planned date is not in the planned month.");
  return { topic, target: input.target.trim(), trainer: input.trainer.trim(), method, planned_month: month || (day ? day.slice(0, 7) : null), planned_on: day || null };
}

function nextNo(db: Db, planId: number): number {
  return ((db.prepare("SELECT MAX(no) AS n FROM plan_items WHERE plan_id = ?").get(planId) as { n: number | null }).n ?? 0) + 1;
}

/** Quality starts a year's plan, company-wide or for one department, with the four routine items already in it. */
export function createPlan(db: Db, quality: User, year: number, scope: string, today = cairoDay()): Plan {
  assertCan(quality, "manageTraining");
  if (!Number.isInteger(year) || year < Number(today.slice(0, 4)) - 1 || year > Number(today.slice(0, 4)) + 1) {
    throw new AegisError("A plan is made for last year, this year or next year.");
  }
  const s = scope.trim();
  if (s && !planScopes(db).some((d) => d.toLowerCase() === s.toLowerCase())) throw new AegisError("No active person is in that department.");
  if (db.prepare("SELECT 1 FROM training_plans WHERE year = ? AND scope = ? COLLATE NOCASE").get(year, s)) {
    throw new AegisError(`There is already a ${year} plan for ${scopeName(s).toLowerCase()}.`);
  }
  const at = nowIso();
  return tx(db, () => {
    const { lastInsertRowid } = db.prepare(
      "INSERT INTO training_plans (year, scope, status, prepared_by, prepared_at) VALUES (?, ?, 'draft', ?, ?)",
    ).run(year, s, quality.id, at);
    const id = Number(lastInsertRowid);
    ROUTINE_ITEMS.forEach((topic, i) => db.prepare("INSERT INTO plan_items (plan_id, no, topic) VALUES (?, ?, ?)").run(id, i + 1, topic));
    const plan = getPlan(db, id)!;
    audit(db, actorOf(quality), { action: "Training plan prepared", entity: "training plan", ref: String(year), summary: `${planLabel(plan)} started as a draft, with the ${ROUTINE_ITEMS.length} routine items of QAS002.`, after: { year, scope: scopeName(s) } }, at);
    return plan;
  });
}

function editablePlan(db: Db, planId: number): Plan {
  const plan = getPlan(db, planId);
  if (!plan) throw new AegisError("Unknown training plan.");
  if (plan.status === "closed") throw new AegisError("This plan is closed and cannot be changed.");
  return plan;
}

/** After approval every change has a reason and raises the plan's revision (the "Revised on" box of the form). */
function revise(db: Db, plan: Plan, reason: string, today: string): { why: string | undefined; revision: number } {
  if (plan.status !== "approved") return { why: reason.trim() || undefined, revision: plan.revision };
  const why = requireReason(reason);
  db.prepare("UPDATE training_plans SET revision = revision + 1, revised_on = ? WHERE id = ?").run(today, plan.id);
  return { why, revision: plan.revision + 1 };
}

/** Assigns an item to every person it covers who does not already have it; returns how many were assigned. */
function assignItem(db: Db, plan: Plan, item: PlanItem, at: string): number {
  const due = itemDue(item);
  if (!due || item.cancelled || item.held_on) return 0;
  let count = 0;
  for (const p of peopleFor(db, plan, item)) {
    if (db.prepare("SELECT 1 FROM training WHERE user_id = ? AND plan_item_id = ? AND status IN ('open', 'done')").get(p.id, item.id)) continue;
    db.prepare(
      "INSERT INTO training (user_id, kind, title, assigned_at, due_on, status, plan_item_id) VALUES (?, 'plan', ?, ?, ?, 'open', ?)",
    ).run(p.id, `${plan.year} plan, item ${pad2(item.no)}: ${item.topic}`, at, due, item.id);
    count += 1;
  }
  return count;
}

export function addPlanItem(db: Db, quality: User, planId: number, input: ItemInput, reason = "", today = cairoDay()): PlanItem {
  assertCan(quality, "manageTraining");
  const plan = editablePlan(db, planId);
  const clean = cleanItem(input, plan.year);
  if (plan.status === "approved" && (!clean.trainer || !clean.method || !clean.planned_month)) {
    throw new AegisError("An item added to an approved plan needs its trainer, method and planned month.");
  }
  const at = nowIso();
  return tx(db, () => {
    const no = nextNo(db, plan.id);
    const { lastInsertRowid } = db.prepare(
      "INSERT INTO plan_items (plan_id, no, topic, target, trainer, method, planned_month, planned_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(plan.id, no, clean.topic, clean.target, clean.trainer, clean.method, clean.planned_month, clean.planned_on);
    const item = getItem(db, Number(lastInsertRowid))!;
    const { why, revision } = revise(db, plan, reason, today);
    const assigned = plan.status === "approved" ? assignItem(db, plan, item, at) : 0;
    audit(db, actorOf(quality), {
      action: "Training plan changed", entity: "training plan", ref: String(plan.year),
      summary: `Item ${pad2(no)} "${clean.topic}" added to the ${planLabel(plan)}${plan.status === "approved" ? `, revision ${revision}; ${countOf(assigned, "person", "people")} assigned` : ""}.`,
      after: { item: no, ...clean }, reason: why,
    }, at);
    return item;
  });
}

/**
 * Quality changes an item. Before approval anything may change. After it the topic and target group stay as
 * approved (cancel the item and add a new one instead); the trainer, method and dates may change with a reason,
 * and open assignments follow the new due date.
 */
export function updatePlanItem(db: Db, quality: User, itemId: number, input: ItemInput, reason = "", today = cairoDay()): PlanItem {
  assertCan(quality, "manageTraining");
  const item = getItem(db, itemId);
  if (!item) throw new AegisError("Unknown plan item.");
  const plan = editablePlan(db, item.plan_id);
  if (item.held_on || item.cancelled) throw new AegisError("This item is closed and cannot be changed.");
  const clean = cleanItem(input, plan.year);
  if (plan.status === "approved") {
    if (clean.topic !== item.topic || clean.target.toLowerCase() !== item.target.toLowerCase()) {
      throw new AegisError("The topic and target group stay as approved. Cancel this item and add a new one instead.");
    }
    if (!clean.trainer || !clean.method || !clean.planned_month) throw new AegisError("An approved item keeps its trainer, method and planned month.");
  }
  const before = { topic: item.topic, target: item.target, trainer: item.trainer, method: item.method, planned_month: item.planned_month, planned_on: item.planned_on };
  const changed = (Object.keys(before) as (keyof typeof before)[]).filter((k) => String(before[k] ?? "") !== String(clean[k] ?? ""));
  if (!changed.length) return item;
  const at = nowIso();
  return tx(db, () => {
    db.prepare("UPDATE plan_items SET topic = ?, target = ?, trainer = ?, method = ?, planned_month = ?, planned_on = ? WHERE id = ?")
      .run(clean.topic, clean.target, clean.trainer, clean.method, clean.planned_month, clean.planned_on, item.id);
    const { why, revision } = revise(db, plan, reason, today);
    const due = itemDue(clean);
    if (plan.status === "approved" && due) db.prepare("UPDATE training SET due_on = ? WHERE plan_item_id = ? AND status = 'open'").run(due, item.id);
    audit(db, actorOf(quality), {
      action: "Training plan changed", entity: "training plan", ref: String(plan.year),
      summary: `Item ${pad2(item.no)} "${clean.topic}" of the ${planLabel(plan)} changed (${changed.join(", ").replace(/_/g, " ")})${plan.status === "approved" ? `, revision ${revision}` : ""}.`,
      before, after: clean, reason: why,
    }, at);
    return getItem(db, item.id)!;
  });
}

/** An item that will not be held is cancelled with a reason; its open assignments are withdrawn, never deleted. */
export function cancelPlanItem(db: Db, quality: User, itemId: number, reason: string, today = cairoDay()) {
  assertCan(quality, "manageTraining");
  const why = requireReason(reason);
  const item = getItem(db, itemId);
  if (!item) throw new AegisError("Unknown plan item.");
  const plan = editablePlan(db, item.plan_id);
  if (item.held_on) throw new AegisError("This item was held. It cannot be cancelled.");
  if (item.cancelled) return;
  const at = nowIso();
  tx(db, () => {
    db.prepare("UPDATE plan_items SET cancelled = 1, cancel_reason = ? WHERE id = ?").run(why, item.id);
    const withdrawn = db.prepare("UPDATE training SET status = 'superseded', reason = ? WHERE plan_item_id = ? AND status = 'open'").run(`Plan item cancelled: ${why}`, item.id).changes;
    const { revision } = revise(db, plan, why, today);
    audit(db, actorOf(quality), {
      action: "Training plan changed", entity: "training plan", ref: String(plan.year),
      summary: `Item ${pad2(item.no)} "${item.topic}" of the ${planLabel(plan)} cancelled${plan.status === "approved" ? `, revision ${revision}; ${countOf(Number(withdrawn), "assignment")} withdrawn` : ""}.`,
      before: { topic: item.topic }, after: { cancelled: true }, reason: why,
    }, at);
  });
}

// ── Approving ──

/**
 * A Quality Approver who did not prepare the plan approves it by entering their own password again. Every item
 * needs its trainer, method and planned month first. On approval each item is assigned to the people it covers.
 */
export async function approvePlan(db: Db, approver: User, planId: number, password: string, now = Date.now()): Promise<{ plan: Plan; assigned: number }> {
  assertCan(approver, "approveQuality");
  const plan = getPlan(db, planId);
  if (!plan) throw new AegisError("Unknown training plan.");
  if (plan.status !== "draft") throw new AegisError("This plan is already approved.");
  if (plan.prepared_by === approver.id) throw new AegisError("A plan is approved by someone who did not prepare it.");
  const items = planItems(db, plan.id).filter((i) => !i.cancelled);
  if (!items.length) throw new AegisError("The plan has no items.");
  const missing = items.filter((i) => !i.trainer || !i.method || !i.planned_month);
  if (missing.length) throw new AegisError(`Give the trainer, method and planned month of item ${missing.map((i) => pad2(i.no)).join(", ")} first.`);
  if (!(await confirmIdentity(db, approver, password))) {
    recordEvent(db, actorOf(approver), { action: "Signature refused", entity: "user", ref: approver.name, summary: `${approver.name} entered a wrong password when approving the ${planLabel(plan)}.` }, nowIso(now));
    throw new AegisError("That password is not right. Nothing was signed.");
  }
  const at = nowIso(now);
  const statement = `I approve the ${planLabel(plan)}, revision ${plan.revision}.`;
  return tx(db, () => {
    db.prepare("UPDATE training_plans SET status = 'approved', approved_by = ?, approved_at = ?, approval_statement = ? WHERE id = ?").run(approver.id, at, statement, plan.id);
    const approved = getPlan(db, plan.id)!;
    let assigned = 0;
    for (const item of items) assigned += assignItem(db, approved, item, at);
    audit(db, actorOf(approver), {
      action: "Training plan approved (signature)", entity: "training plan", ref: String(plan.year),
      summary: `${approver.name} signed: "${statement}" Meaning: approval of the plan (QAS002-F08). ${countOf(items.length, "item")}, ${countOf(assigned, "assignment")} made.`,
      after: { statement, signedBy: approver.name, at, items: items.length, assigned },
    }, at);
    return { plan: approved, assigned };
  });
}

// ── Holding a session ──

export type HeldInput = { heldOn: string; attendeeIds: number[]; fileHash: string | null; note: string };

/**
 * Quality records that an item was held: the day, who attended and, if there is one, the scanned attendance
 * sheet (the Training Record, QAS002-F03). Each attendee's assignment is completed; someone who attended without
 * being assigned gets a completed entry too. Anyone assigned who was absent stays open and turns overdue.
 */
export function recordHeld(db: Db, quality: User, itemId: number, input: HeldInput, today = cairoDay()): { attended: number; absent: number } {
  assertCan(quality, "manageTraining");
  const item = getItem(db, itemId);
  if (!item) throw new AegisError("Unknown plan item.");
  const plan = getPlan(db, item.plan_id)!;
  if (plan.status !== "approved") throw new AegisError(plan.status === "draft" ? "The plan is approved before its sessions are recorded." : "This plan is closed.");
  if (item.cancelled) throw new AegisError("This item was cancelled.");
  if (item.held_on) throw new AegisError("This item is already recorded as held.");
  if (!isDay(input.heldOn)) throw new AegisError("Please give the day it was held.");
  if (input.heldOn > today) throw new AegisError("A session is recorded once it has been held.");
  if (Number(input.heldOn.slice(0, 4)) !== plan.year) throw new AegisError(`The session is a day of ${plan.year}.`);
  const ids = [...new Set(input.attendeeIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw new AegisError("Please tick who attended.");
  const people = ids.map((id) => getUser(db, id));
  if (people.some((p) => !p)) throw new AegisError("Unknown person.");
  // TR-11 and TR-12: no one records their own attendance.
  if (ids.includes(quality.id)) throw new AegisError("You attended this session. Another person in Quality records it.");
  const at = nowIso();
  const doneAt = heldOnAt(input.heldOn);
  const statement = `Attended "${item.topic}" on ${input.heldOn}${item.trainer ? `, trainer ${item.trainer}` : ""}${item.method ? ` (${METHODS[item.method].toLowerCase()})` : ""}.`;
  return tx(db, () => {
    for (const p of people as User[]) {
      const open = db.prepare("SELECT id FROM training WHERE user_id = ? AND plan_item_id = ? AND status = 'open'").get(p.id, item.id) as { id: number } | undefined;
      if (open) db.prepare("UPDATE training SET status = 'done', done_at = ?, statement = ?, file_sha256 = ? WHERE id = ?").run(doneAt, statement, input.fileHash, open.id);
      else if (!db.prepare("SELECT 1 FROM training WHERE user_id = ? AND plan_item_id = ? AND status = 'done'").get(p.id, item.id)) {
        db.prepare(
          "INSERT INTO training (user_id, kind, title, assigned_at, due_on, status, done_at, statement, file_sha256, plan_item_id) VALUES (?, 'plan', ?, ?, ?, 'done', ?, ?, ?, ?)",
        ).run(p.id, `${plan.year} plan, item ${pad2(item.no)}: ${item.topic}`, at, input.heldOn, doneAt, statement, input.fileHash, item.id);
      }
    }
    db.prepare("UPDATE plan_items SET held_on = ?, held_note = ?, held_file_sha256 = ?, recorded_by = ? WHERE id = ?").run(input.heldOn, input.note.trim() || null, input.fileHash, quality.id, item.id);
    const absent = (db.prepare("SELECT COUNT(*) AS n FROM training WHERE plan_item_id = ? AND status = 'open'").get(item.id) as { n: number }).n;
    audit(db, actorOf(quality), {
      action: "Training session recorded", entity: "training plan", ref: String(plan.year),
      summary: `Item ${pad2(item.no)} "${item.topic}" of the ${planLabel(plan)} held on ${input.heldOn}: ${countOf(ids.length, "person", "people")} attended, ${countOf(absent, "person", "people")} still to train.`,
      after: { heldOn: input.heldOn, attendees: (people as User[]).map((p) => p.name), file: input.fileHash, note: input.note.trim() || null },
    }, at);
    return { attended: ids.length, absent };
  });
}

// ── Closing the year ──

/**
 * The end of the year (the last two signatures of the form): an approver closes the plan with their password and
 * a note on its execution. The plan and its items are fixed for ever; assignments still open stay open.
 */
export async function closePlan(db: Db, approver: User, planId: number, password: string, note: string, now = Date.now()): Promise<Plan> {
  assertCan(approver, "approveQuality");
  const plan = getPlan(db, planId);
  if (!plan) throw new AegisError("Unknown training plan.");
  if (plan.status !== "approved") throw new AegisError(plan.status === "draft" ? "A draft plan is approved before it is closed." : "This plan is already closed.");
  if (note.trim().length < 3) throw new AegisError("Please write a note on how the plan was carried out.");
  if (!(await confirmIdentity(db, approver, password))) {
    recordEvent(db, actorOf(approver), { action: "Signature refused", entity: "user", ref: approver.name, summary: `${approver.name} entered a wrong password when closing the ${planLabel(plan)}.` }, nowIso(now));
    throw new AegisError("That password is not right. Nothing was signed.");
  }
  const items = planItems(db, plan.id);
  const held = items.filter((i) => i.held_on).length;
  const cancelled = items.filter((i) => i.cancelled).length;
  const notHeld = items.length - held - cancelled;
  const at = nowIso(now);
  return tx(db, () => {
    db.prepare("UPDATE training_plans SET status = 'closed', closed_by = ?, closed_at = ?, closing_note = ? WHERE id = ?").run(approver.id, at, note.trim(), plan.id);
    audit(db, actorOf(approver), {
      action: "Training plan closed (signature)", entity: "training plan", ref: String(plan.year),
      summary: `${approver.name} closed the ${planLabel(plan)}: ${held} of ${items.length - cancelled} items held, ${cancelled} cancelled, ${notHeld} not held. Meaning: execution of the plan verified.`,
      after: { held, cancelled, notHeld, note: note.trim() },
    }, at);
    return getPlan(db, plan.id)!;
  });
}
