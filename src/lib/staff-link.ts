import { AegisError, audit, SYSTEM } from "./audit.ts";
import { alertAdmins } from "./notices.ts";
import { num } from "./settings.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, isDay, nowIso } from "./time.ts";
import { leavingOf, stillHas, tellOfStaff, type Done } from "./staff-notices.ts";
import { onJoiner, onMover } from "./training.ts";
import { actorOf, assertCan, createUser, disableUser, getUser, listUsers, userByHrId, wouldLeaveTooFewAdmins, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * The staff link (SL-01 to SL-07). AEGIS reads Phoenix's staff list one way, read-only, with its own token
 * (Phoenix route GET /api/integrations/aegis/staff, live since PR 1104). Each read is compared with the last
 * accepted one; every joiner, mover and leaver is written to the audit trail and drives accounts and training.
 * AEGIS never writes to Phoenix.
 */
export type FeedPerson = {
  hrId: string;
  fullName: string;
  workEmail: string | null;
  jobTitle: string;
  department: string | null;
  managerHrId: string | null;
  status: "active" | "left";
  joiningDate: string;
  leavingDate: string | null;
};

export type Feed = { generatedAt: string; employees: FeedPerson[] };

const FIELDS = ["hrId", "fullName", "workEmail", "jobTitle", "department", "managerHrId", "status", "joiningDate", "leavingDate"] as const;

/** Reads the feed strictly: the nine fields of the Phoenix contract and nothing else (SL-02). */
export function parseFeed(raw: unknown): Feed {
  if (!raw || typeof raw !== "object") throw new AegisError("The staff list is not in the expected form.");
  const { generatedAt, employees } = raw as { generatedAt?: unknown; employees?: unknown };
  if (typeof generatedAt !== "string" || !Array.isArray(employees)) throw new AegisError("The staff list is not in the expected form.");
  const seen = new Set<string>();
  const out: FeedPerson[] = [];
  for (const e of employees) {
    if (!e || typeof e !== "object") throw new AegisError("A staff record is not in the expected form.");
    const r = e as Record<string, unknown>;
    const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : null);
    const hrId = str("hrId");
    const fullName = str("fullName");
    const status = r.status;
    if (!hrId || !fullName || (status !== "active" && status !== "left")) throw new AegisError("A staff record is missing its HR id, name or status.");
    const key = hrId.toLowerCase();
    if (seen.has(key)) throw new AegisError("The staff list names one person twice.");
    seen.add(key);
    const joiningDate = str("joiningDate") ?? "";
    const leavingDate = str("leavingDate");
    out.push({
      hrId, fullName, status,
      workEmail: str("workEmail") || null,
      jobTitle: str("jobTitle") ?? "",
      department: str("department") || null,
      managerHrId: str("managerHrId") || null,
      joiningDate: isDay(joiningDate) ? joiningDate : "",
      leavingDate: leavingDate && isDay(leavingDate) ? leavingDate : null,
    });
  }
  return { generatedAt, employees: out };
}

export async function fetchFeed(url: string, token: string): Promise<Feed> {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
  if (!response.ok) throw new AegisError(`Phoenix answered ${response.status}.`);
  return parseFeed(await response.json());
}

/** `refused`: the work e-mail the list gave while another account held it. `workEmail` is then the one the account kept. */
type Kept = FeedPerson & { refused?: string };
type Snapshot = Map<string, Kept>;

function loadSnapshot(db: Db): Snapshot {
  const rows = db.prepare("SELECT hr_key, record FROM staff_snapshot").all() as { hr_key: string; record: string }[];
  return new Map(rows.map((r) => [r.hr_key, JSON.parse(r.record) as Kept]));
}

export type Change =
  | { kind: "joiner"; person: FeedPerson }
  | { kind: "mover"; person: FeedPerson; before: FeedPerson }
  | { kind: "rename"; person: FeedPerson; before: FeedPerson }
  | { kind: "details"; person: FeedPerson; before: FeedPerson }
  | { kind: "leaver"; hrId: string; name: string; leftOn: string | null }
  | { kind: "returner"; person: FeedPerson; name: string };

/**
 * SL-04: the differences between this read and the last. A leaver counts on their leaving date; someone still
 * serving notice stays active until then. Someone who disappears from the list is a leaver with no date.
 */
export function diff(db: Db, feed: Feed, today = cairoDay()): Change[] {
  const before = loadSnapshot(db);
  const changes: Change[] = [];
  const users = new Map(listUsers(db).map((u) => [u.hr_id.toLowerCase(), u]));
  for (const p of feed.employees) {
    const key = p.hrId.toLowerCase();
    const user = users.get(key);
    const old = before.get(key);
    const gone = p.status === "left" || (p.leavingDate !== null && p.leavingDate <= today);
    if (gone) {
      if (user && user.status === "active") changes.push({ kind: "leaver", hrId: p.hrId, name: user.name, leftOn: p.leavingDate });
      continue;
    }
    if (!user) {
      changes.push({ kind: "joiner", person: p });
      continue;
    }
    if (user.status !== "active") {
      // A returner is never re-enabled by the link: a System Administrator decides (AC-10).
      if (!old || old.status === "left" || (old.leavingDate !== null && old.leavingDate <= today)) changes.push({ kind: "returner", person: p, name: user.name });
      continue;
    }
    const was: FeedPerson = old ?? { hrId: user.hr_id, fullName: user.name, workEmail: user.email, jobTitle: user.job_title, department: user.department, managerHrId: user.manager_hr_id, status: "active", joiningDate: user.joined_on ?? "", leavingDate: null };
    const titleMoved = was.jobTitle.toLowerCase() !== p.jobTitle.toLowerCase();
    const lineMoved = (was.department ?? "") !== (p.department ?? "") || (was.managerHrId ?? "").toLowerCase() !== (p.managerHrId ?? "").toLowerCase();
    if (titleMoved || lineMoved) changes.push({ kind: "mover", person: p, before: was });
    else if (was.fullName !== p.fullName) changes.push({ kind: "rename", person: p, before: was });
    else if ((was.workEmail ?? "") !== (p.workEmail ?? "")) changes.push({ kind: "details", person: p, before: was });
  }
  const inFeed = new Set(feed.employees.map((p) => p.hrId.toLowerCase()));
  for (const [key, old] of before) {
    if (inFeed.has(key)) continue;
    const user = users.get(key);
    if (user && user.status === "active") changes.push({ kind: "leaver", hrId: old.hrId, name: user.name, leftOn: null });
  }
  return changes;
}

type Refused = { email: string; holder: string };

/**
 * SL-03: the work e-mails this read changes, all together, so that one handed from a person to another in the same read is
 * taken whoever comes first in the list. One e-mail belongs to one account: a person keeps the one they have while
 * an account that keeps its own holds the new one. Returns those, by account.
 */
function settleEmails(db: Db, changes: Change[]): Map<number, Refused> {
  const wants = new Map<number, string>();
  for (const c of changes) {
    if (c.kind !== "mover" && c.kind !== "rename" && c.kind !== "details") continue;
    const user = userByHrId(db, c.person.hrId)!;
    if (c.person.workEmail && c.person.workEmail !== user.email) wants.set(user.id, c.person.workEmail);
  }
  const refused = new Map<number, Refused>();
  const same = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();
  for (let before = -1; before !== refused.size; ) {
    before = refused.size;
    for (const [id, email] of wants) {
      const now = db.prepare("SELECT id, name FROM users WHERE email = ? AND id <> ?").get(email, id) as { id: number; name: string } | undefined;
      const first = [...wants].find(([, e]) => same(e, email))![0];
      const holder = now && (!wants.has(now.id) || same(wants.get(now.id), email)) ? now.name : first !== id && !now ? getUser(db, first)!.name : null;
      if (holder === null) continue;
      wants.delete(id);
      refused.set(id, { email, holder });
    }
  }
  for (const id of wants.keys()) db.prepare("UPDATE users SET email = NULL WHERE id = ?").run(id);
  for (const [id, email] of wants) db.prepare("UPDATE users SET email = ? WHERE id = ?").run(email, id);
  return refused;
}

export type ReadOutcome = { result: "applied" | "no_change" | "held" | "failed"; readId: number; joiners: number; movers: number; leavers: number; detail: string };

function recordRead(db: Db, source: string, result: ReadOutcome["result"], counts: { total: number; joiners: number; movers: number; leavers: number }, detail: string, payload: string | null): number {
  const r = db.prepare(
    "INSERT INTO staff_reads (at, source, result, total, joiners, movers, leavers, detail, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(nowIso(), source, result, counts.total, counts.joiners, counts.movers, counts.leavers, detail, payload);
  return Number(r.lastInsertRowid);
}

/** A failed read changes nothing and alerts the System Administrators (SL-05). */
export function recordFailedRead(db: Db, source: string, problem: string): ReadOutcome {
  return tx(db, () => {
    const id = recordRead(db, source, "failed", { total: 0, joiners: 0, movers: 0, leavers: 0 }, problem, null);
    audit(db, SYSTEM, { action: "Staff list read failed", entity: "staff-link", ref: `read ${id}`, summary: `The staff list could not be read: ${problem} Nothing was changed.` });
    alertAdmins(db, "AEGIS could not read the Phoenix staff list", `${problem} Nothing was changed. AEGIS keeps the last list and tries again tonight.`);
    return { result: "failed", readId: id, joiners: 0, movers: 0, leavers: 0, detail: problem };
  });
}

/**
 * AC-09, AC-10: a leaver the staff link may not disable alone. The read is applied, but this one account stays active,
 * held like a read over the P-08 share: a System Administrator releases it (and the account is disabled) once two
 * other System Administrators can act, or discards it. Its payload names the one account, never a whole list.
 */
type AdminHold = { hold: "last-admin"; hrId: string; name: string; leftOn: string | null; reason: string };

function waitingAdminHold(db: Db, hrId: string): boolean {
  const rows = db.prepare("SELECT payload FROM staff_reads WHERE result = 'held' AND payload LIKE '{\"hold\":\"last-admin\"%'").all() as { payload: string }[];
  return rows.some((r) => (JSON.parse(r.payload) as AdminHold).hrId.toLowerCase() === hrId.toLowerCase());
}

function holdAdminLeaver(db: Db, source: string, hold: AdminHold, at: string) {
  if (waitingAdminHold(db, hold.hrId)) return; // already waiting: told once, not every night
  const detail = `${hold.name} is a leaver in the staff list${hold.leftOn ? ` (left ${hold.leftOn})` : ""}, but is a System Administrator, and disabling the account would leave fewer than two System Administrators who can act. The account stays active. Give the System Administrator role to someone else, then release this to disable the account; or discard it.`;
  const id = recordRead(db, source, "held", { total: 1, joiners: 0, movers: 0, leavers: 1 }, detail, JSON.stringify(hold));
  audit(db, SYSTEM, { action: "Leaver held", entity: "user", ref: hold.name, summary: `Read ${id}: ${detail}`, reason: hold.reason }, at);
  // The leaver is not told: the decision on their own account is another System Administrator's.
  alertAdmins(db, `A leaver's account is waiting for you: ${hold.name}`, `${detail} It is under Staff link, "Waiting for your decision".`, hold.hrId);
}

/**
 * Applies one read (SL-03 to SL-05). An empty list changes nothing. A read that would disable more than the
 * P-08 share of active users is held until a System Administrator confirms it. A leaver who is one of the last two
 * System Administrators is held on their own (AC-09), and the rest of the read is applied.
 */
export function applyFeed(db: Db, feed: Feed, source: string, today = cairoDay(), confirmedBy?: User): ReadOutcome {
  if (!feed.employees.length) return recordFailedRead(db, source, "The staff list came back empty.");
  const changes = diff(db, feed, today);
  const counts = {
    total: feed.employees.length,
    joiners: changes.filter((c) => c.kind === "joiner").length,
    movers: changes.filter((c) => c.kind === "mover").length,
    leavers: changes.filter((c) => c.kind === "leaver").length,
  };
  const active = (db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").get() as { n: number }).n;
  const holdShare = num(db, "P-08");
  if (!confirmedBy && active > 0 && (counts.leavers * 100) / active > holdShare) {
    return tx(db, () => {
      const detail = `${counts.leavers} of ${active} active users would be disabled, more than ${holdShare}%. Held for a System Administrator.`;
      const id = recordRead(db, source, "held", counts, detail, JSON.stringify(feed));
      audit(db, SYSTEM, { action: "Staff list read held", entity: "staff-link", ref: `read ${id}`, summary: detail });
      alertAdmins(db, "A staff-list read is waiting for you", detail);
      return { result: "held" as const, readId: id, ...counts, detail };
    });
  }
  const leaving = leavingOf(loadSnapshot(db), feed.employees, today);
  return tx(db, () => {
    const at = nowIso();
    let held = 0;
    let waiting = 0;
    const refused = settleEmails(db, changes);
    /** SL-07: what is told of this read. */
    const done: Done[] = [];
    for (const c of changes) {
      if (c.kind === "joiner") {
        const p = c.person;
        const existing = db.prepare("SELECT 1 FROM users WHERE email = ?").get(p.workEmail ?? "");
        const user = createUser(db, SYSTEM, { hrId: p.hrId, name: p.fullName, email: existing ? null : p.workEmail, jobTitle: p.jobTitle, department: p.department, managerHrId: p.managerHrId, joinedOn: p.joiningDate || null }, "Joiner from the Phoenix staff list.", at);
        done.push({ change: c, given: onJoiner(db, user.id, today) });
      } else if (c.kind === "returner") {
        audit(db, SYSTEM, { action: "Returner in the staff list", entity: "user", ref: c.name, summary: `${c.name} is active in the Phoenix staff list again. The account stays disabled until a System Administrator enables it.` }, at);
        alertAdmins(db, `${c.name} is back in the staff list`, `${c.name} is active in Phoenix again. Their AEGIS account stays disabled until you enable it under People.`);
      } else if (c.kind === "leaver") {
        const user = db.prepare("SELECT id FROM users WHERE hr_id = ?").get(c.hrId) as { id: number };
        const reason = c.leftOn ? "Leaver from the Phoenix staff list." : "No longer in the Phoenix staff list (leaving date unknown).";
        if (wouldLeaveTooFewAdmins(db, user.id)) {
          holdAdminLeaver(db, source, { hold: "last-admin", hrId: c.hrId, name: c.name, leftOn: c.leftOn, reason }, at);
          held += 1;
        } else {
          done.push({ change: c, has: stillHas(db, getUser(db, user.id)!, today) });
          disableUser(db, SYSTEM, user.id, c.leftOn, reason, at);
        }
      } else {
        const p = c.person;
        const user = db.prepare("SELECT id FROM users WHERE hr_id = ?").get(p.hrId) as { id: number };
        // Told once, not every night; it is tried again at every read, and taken once no other account holds it.
        const no = refused.get(user.id);
        const told = !!no && (c.before as Kept).refused === no.email;
        if (told && c.kind === "details") {
          waiting += 1;
          continue;
        }
        const holder = no && !told ? no.holder : null;
        if (holder) alertAdmins(db, `The e-mail of ${p.fullName} was not changed`, `The staff list gives ${p.fullName} the work e-mail that the account of ${holder} already has. ${p.fullName} keeps the e-mail they had. Correct the staff list if it is wrong. AEGIS tries again at every read, and takes it once no other account has it.`);
        db.prepare("UPDATE users SET name = ?, job_title = ?, department = ?, manager_hr_id = ? WHERE id = ?")
          .run(p.fullName, p.jobTitle, p.department, p.managerHrId, user.id);
        const action = c.kind === "mover" ? "Mover from the staff list" : c.kind === "rename" ? "Name changed from the staff list" : "Details changed from the staff list";
        audit(db, SYSTEM, {
          action, entity: "user", ref: p.fullName,
          summary: (c.kind === "mover" ? `${p.fullName} moved: ${c.before.jobTitle} to ${p.jobTitle}.` : c.kind === "rename" ? `${c.before.fullName} is now named ${p.fullName}.` : `Contact details of ${p.fullName} updated.`) + (holder ? ` The work e-mail in the list belongs to the account of ${holder}, so it was not taken.` : ""),
          before: { name: c.before.fullName, jobTitle: c.before.jobTitle, department: c.before.department, manager: c.before.managerHrId },
          after: { name: p.fullName, jobTitle: p.jobTitle, department: p.department, manager: p.managerHrId },
        }, at);
        if (c.kind === "mover") done.push({ change: c, ...(c.before.jobTitle.toLowerCase() !== p.jobTitle.toLowerCase() ? onMover(db, user.id, today) : {}) });
      }
    }
    for (const l of leaving) {
      const user = userByHrId(db, l.person.hrId);
      if (user?.status === "active") done.push({ change: l, has: stillHas(db, user, today) });
    }
    tellOfStaff(db, done, today, at);
    db.exec("DELETE FROM staff_snapshot");
    const put = db.prepare("INSERT INTO staff_snapshot (hr_key, record) VALUES (?, ?)");
    for (const p of feed.employees) {
      const user = userByHrId(db, p.hrId);
      const no = user && refused.get(user.id);
      put.run(p.hrId.toLowerCase(), JSON.stringify(no ? { ...p, workEmail: user.email, refused: no.email } : p));
    }
    const result = changes.length > waiting ? "applied" : "no_change";
    const detail = `${countOf(counts.total, "person", "people")} read: ${countOf(counts.joiners, "joiner")}, ${countOf(counts.movers, "mover")}, ${countOf(counts.leavers, "leaver")}.${held ? ` ${countOf(held, "System Administrator")} kept active and held for your decision.` : ""}`;
    const id = recordRead(db, source, result, counts, detail, null);
    if (confirmedBy) db.prepare("UPDATE staff_reads SET decided_by = ? WHERE id = ?").run(confirmedBy.id, id);
    audit(db, confirmedBy ? actorOf(confirmedBy) : SYSTEM, { action: "Staff list read", entity: "staff-link", ref: `read ${id}`, summary: detail }, at);
    return { result, readId: id, ...counts, detail };
  });
}

/** SL-05: a System Administrator releases or discards a held read. */
export function decideHeldRead(db: Db, admin: User, readId: number, release: boolean, today = cairoDay()): ReadOutcome | null {
  assertCan(admin, "runOperations");
  const row = db.prepare("SELECT id, result, payload FROM staff_reads WHERE id = ?").get(readId) as { id: number; result: string; payload: string | null } | undefined;
  if (!row || row.result !== "held" || !row.payload) throw new AegisError("That read is not waiting for a decision.");
  const payload = JSON.parse(row.payload) as AdminHold | Feed;
  if ("hold" in payload && payload.hold === "last-admin") return decideAdminHold(db, admin, readId, payload, release);
  // SL-05: a list is applied only while it is the newest: whoever joined since is not in it. A release has a number of its
  // own, and its list is as old as the read it released.
  if (release && db.prepare("SELECT 1 FROM staff_reads WHERE id > ? AND result IN ('applied', 'no_change') AND (source NOT LIKE 'release of read %' OR CAST(substr(source, 17) AS INTEGER) > ?)").get(readId, readId)) {
    throw new AegisError(`A newer staff list was applied after read ${readId}. Discard this one, then read the staff list again.`);
  }
  const feed = parseFeed(payload);
  return tx(db, () => {
    db.prepare("UPDATE staff_reads SET result = ?, decided_by = ? WHERE id = ?").run(release ? "released" : "discarded", admin.id, readId);
    audit(db, actorOf(admin), { action: release ? "Held read released" : "Held read discarded", entity: "staff-link", ref: `read ${readId}`, summary: `${admin.name} ${release ? "released" : "discarded"} held staff-list read ${readId}.` });
    return release ? applyFeed(db, feed, `release of read ${readId}`, today, admin) : null;
  });
}

/**
 * AC-09, AC-10: releasing a held leaver disables the account, by the System Administrator who released it, and only
 * while two other System Administrators can act. Discarding keeps the account, by that administrator's recorded
 * decision: a leaver still marked as left in the staff list is held again at the next read, but one who simply
 * dropped out of the list is not raised again. No one decides the hold on their own account.
 */
function decideAdminHold(db: Db, admin: User, readId: number, hold: AdminHold, release: boolean): ReadOutcome | null {
  if (admin.hr_id.toLowerCase() === hold.hrId.toLowerCase()) throw new AegisError("This hold is on your own account. Another System Administrator decides it.");
  return tx(db, () => {
    db.prepare("UPDATE staff_reads SET result = ?, decided_by = ? WHERE id = ?").run(release ? "released" : "discarded", admin.id, readId);
    audit(db, actorOf(admin), {
      action: release ? "Held read released" : "Held read discarded", entity: "staff-link", ref: `read ${readId}`,
      summary: `${admin.name} ${release ? "released" : "discarded"} the held leaver ${hold.name} (read ${readId}).`,
    });
    if (!release) return null;
    const user = db.prepare("SELECT id FROM users WHERE hr_id = ?").get(hold.hrId) as { id: number } | undefined;
    if (user) disableUser(db, actorOf(admin), user.id, hold.leftOn, hold.reason);
    const detail = `The account of ${hold.name} was disabled.`;
    return { result: "applied" as const, readId, joiners: 0, movers: 0, leavers: 1, detail };
  });
}

export function staffReads(db: Db, limit = 30) {
  return db.prepare("SELECT s.*, u.name AS decided_by_name FROM staff_reads s LEFT JOIN users u ON u.id = s.decided_by ORDER BY s.id DESC LIMIT ?").all(limit) as {
    id: number; at: string; source: string; result: string; total: number; joiners: number; movers: number; leavers: number; detail: string; decided_by_name: string | null;
  }[];
}

/** Where the list comes from: the Phoenix route, or a file of the same shape until the token is set. */
export function feedSource(): { kind: "url"; url: string; token: string } | { kind: "file"; path: string } | null {
  const url = process.env.AEGIS_STAFF_FEED_URL?.trim();
  const token = process.env.AEGIS_STAFF_FEED_TOKEN?.trim();
  if (url && token) return { kind: "url", url, token };
  const path = process.env.AEGIS_STAFF_FEED_FILE?.trim();
  return path ? { kind: "file", path } : null;
}

export async function syncNow(db: Db, readFile: (path: string) => string, today = cairoDay()): Promise<ReadOutcome> {
  const source = feedSource();
  if (!source) return recordFailedRead(db, "not set", "No staff-list source is set (AEGIS_STAFF_FEED_URL and token, or a file).");
  try {
    const feed = source.kind === "url" ? await fetchFeed(source.url, source.token) : parseFeed(JSON.parse(readFile(source.path)));
    return applyFeed(db, feed, source.kind === "url" ? "Phoenix" : "file", today);
  } catch (error) {
    return recordFailedRead(db, source.kind === "url" ? "Phoenix" : "file", error instanceof AegisError ? error.message : "The staff list could not be read.");
  }
}

export function userFor(db: Db, id: number) {
  return getUser(db, id);
}
