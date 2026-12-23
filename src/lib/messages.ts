import { countAr, type Lang } from "./arabic.ts";
import { AegisError, audit, recordEvent, SYSTEM } from "./audit.ts";
import { dueWords, howMany, verbOf } from "./home.ts";
import { LATE_A_WEEK, LATE_IN_TEAM, notice, STAFF_CHANGES, told, wasTold } from "./notices.ts";
import { openDesk, signsIn } from "./one-owner.ts";
import { tx, type Db } from "./store/db.ts";
import { isDelegate } from "./release.ts";
import { waitingReports } from "./report.ts";
import { callKey, pvPeople, questionKey, questionsToFinish, toCall, waitingQuestions, whoHasIt } from "./safety.ts";
import type { MessageKind, MessageStep } from "./store/message-schema.ts";
import { addDays, addWorkingDays, cairoDay, cairoMinute, isWorkingDay, nowIso, showDate } from "./time.ts";
import { todoFor, type TodoItem } from "./todo.ts";
import { actorOf, assertCan, getUser, has, hasArabic, isPv, listUsers, PRIVILEGED, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * MS-01 to MS-05: what AEGIS tells a person inside Phoenix, where they already are. AEGIS prepares the lines and keeps
 * them; Phoenix reads them every few minutes and shows them. AEGIS never writes to Phoenix (SL-01).
 *
 * One message a day at most, in the morning of a working day, and only when something is new, is due soon, or is late with
 * someone whose work this person can give to another. Each of these is said once. Four things never wait for the morning:
 * harm to a patient, a recall, the last day at the Authority, and a password made for the person's account. That AEGIS
 * itself is down is told by Phoenix, which asks: what is down cannot say so.
 *
 * Told means that Phoenix took it. What it never took is said again the next morning, and an urgent message that nobody opens
 * for two hours is told to the System Administrators, so that somebody calls the person.
 *
 * A message says how many and by when, never what about: no patient, product, document or person is named in it. What it
 * is about opens in AEGIS, after sign-in.
 */
export const MORNING = 9 * 60;
/** After this the morning message waits for the next working day. */
const EVENING = 20 * 60;
const SOON_DAYS = 3;
/** News older than this is on Home and is not told: a first run never tells the past. After a silence, news is told back to its start, and never more than ten days. */
const NEWS_DAYS = 3;
const NEWS_MOST = 10;
/** Phoenix is given what was prepared in the last two days. Older than that, the next morning says it better. */
const KEPT_HOURS = 48;
/** What Phoenix never took and no morning says again is given for two weeks. */
const KEPT_DAYS = 14;
/** An urgent message given later than this after it was written is asked first whether its work still waits. */
const LATE_MINUTES = 15;
const UNOPENED_HOURS = 2;
/** When a look last ended is written this often: Phoenix calls fifteen minutes without one a fault. */
const LOOKED_MINUTES = 4;
/** The records whose work can be urgent, and beside them a report and the question to Pharmacovigilance, as the audit trail names them. */
const KINDS = ["complaint", "deviation", "recall", "change", "audit", "nonconformance"];
const quoted = (names: string[]) => names.map((k) => `'${k}'`).join(", ");
const RECORDS = quoted(KINDS);
const WATCHED = quoted([...KINDS, "report", "safety"]);
/** Phoenix reads every five minutes. An hour without a read is told to the System Administrators. */
export const QUIET_MINUTES = 60;

export type Message = { id: number; user_id: number; kind: MessageKind; day: string; title: string; body: string; href: string; work: string; made_at: string; handed_at: string | null; opened_at: string | null };
type Link = { goes_to: string; prepared_on: string | null; looked_on: string | null; looked_to: number; looked_at: string | null; read_at: string | null; quiet_on: string | null; failed_on: string | null };

const linkOf = (db: Db) => db.prepare("SELECT * FROM phoenix_link WHERE id = 1").get() as Link;

// ── Whom the messages go to ──

export const EVERYONE = "everyone";
export const QUALITY_TEAM = "quality";
export const teamOf = (hrId: string) => `team:${hrId.toLowerCase()}`;

/** MS-04: whom the messages go to: nobody until a System Administrator chooses, then team by team, then everyone. */
export const goesTo = (db: Db): string[] => JSON.parse(linkOf(db).goes_to) as string[];

export function reaches(user: Pick<User, "hr_id" | "manager_hr_id" | "roles" | "status">, to: string[]): boolean {
  if (user.status !== "active") return false;
  if (to.includes(EVERYONE)) return true;
  if (to.includes(QUALITY_TEAM) && user.roles.some((r) => r !== "employee")) return true;
  return to.includes(teamOf(user.hr_id)) || (!!user.manager_hr_id && to.includes(teamOf(user.manager_hr_id)));
}

/**
 * AC-17: why a person may not choose their password from Phoenix, or nothing. Whoever controls documents, approves, or
 * administers AEGIS sets a password with a code and their authenticator, as before (AC-04); so does, with a code, whoever
 * decides batches as the QA delegate, Pharmacovigilance, whose signed answer nobody else can give, and the Inspector, who
 * reads every record.
 */
export function whyNotFromPhoenix(db: Db, user: Pick<User, "id" | "hr_id" | "manager_hr_id" | "roles" | "status" | "locked">, to: string[]): string | null {
  if (has(user, ...PRIVILEGED)) return "Your role sets its password with a set-up code from a System Administrator and an authenticator, not from Phoenix.";
  if (has(user, "inspector") || isPv(user) || isDelegate(db, user.id)) return "Your role sets its password with a set-up code from a System Administrator, not from Phoenix.";
  if (!reaches(user, to)) return "AEGIS is not open to you from Phoenix yet.";
  return user.locked ? "Your account is locked after wrong passwords. A System Administrator unlocks it first." : null;
}

/** The line managers a team can be chosen by, with how many are in it. */
export function teams(db: Db): { key: string; name: string; people: number }[] {
  return (db.prepare(
    `SELECT m.hr_id, m.name, COUNT(*) AS people FROM users u JOIN users m ON m.hr_id = u.manager_hr_id COLLATE NOCASE AND m.status = 'active'
     WHERE u.status = 'active' GROUP BY m.id ORDER BY m.name`,
  ).all() as { hr_id: string; name: string; people: number }[]).map((r) => ({ key: teamOf(r.hr_id), name: r.name, people: r.people }));
}

/** How many people this choice reaches. */
export const reached = (db: Db, to: string[]): number => listUsers(db).filter((u) => reaches(u, to)).length;

/** Returns how many people are reached now. */
export function chooseWho(db: Db, admin: User, choice: string[]): number {
  assertCan(admin, "runOperations");
  const named = new Map(teams(db).map((t) => [t.key, `the team of ${t.name}`]));
  named.set(EVERYONE, "everyone").set(QUALITY_TEAM, "Quality and the administrators");
  const next = [...new Set(choice)].filter(Boolean).sort();
  if (next.some((k) => !named.has(k))) throw new AegisError("That team is not on the list any more. Choose again.");
  const before = goesTo(db);
  const people = reached(db, next);
  if (JSON.stringify(before) === JSON.stringify(next)) return people;
  const say = (list: string[]) => (list.includes(EVERYONE) ? "everyone" : list.map((k) => named.get(k) ?? k).join(", ") || "nobody");
  tx(db, () => {
    db.prepare("UPDATE phoenix_link SET goes_to = ? WHERE id = 1").run(JSON.stringify(next));
    audit(db, actorOf(admin), { action: "Messages in Phoenix", entity: "phoenix-link", ref: "who", summary: `The messages of AEGIS inside Phoenix now go to ${say(next)}. Before: ${say(before)}.`, before: { goesTo: before }, after: { goesTo: next, people } });
  });
  return people;
}

// ── Writing one ──

function write(db: Db, user: Pick<User, "id">, kind: MessageKind, text: { title: string; body: string }, href: string, at: string, work: string[] = []): number {
  // A place inside AEGIS; the lists never give another, and the store refuses one.
  const place = href.startsWith("/") ? href : "/";
  return Number(db.prepare("INSERT INTO messages (user_id, kind, day, title, body, href, work, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(user.id, kind, cairoDay(at), text.title, text.body, place, JSON.stringify(work), at).lastInsertRowid);
}

export const languageOf = (user: Pick<User, "roles" | "status">): Lang => (hasArabic(user) ? "ar" : "en");

/** What is counted in the message of the morning, and nothing else: numbers and a day, never a name or a title. */
type Day = { now: TodoItem[]; others: number; news: TodoItem[] };

export function morningText(lang: Lang, day: Day, today: string): { title: string; body: string } {
  const ar = lang === "ar";
  const n = day.now.length;
  const says: string[] = [];
  if (n) {
    // Every one of them a document to read and sign, which is all most people ever have.
    const read = day.now.every((i) => i.key.startsWith("training:") && verbOf(i) !== "Open");
    const what = read
      ? ar ? countAr(n, "وثيقة واحدة تنتظر قراءتك وتوقيعك", "وثيقتان تنتظران قراءتك وتوقيعك", "وثائق تنتظر قراءتك وتوقيعك", "وثيقة تنتظر قراءتك وتوقيعك") : `${countOf(n, "document")} to read and sign`
      : howMany(lang, n).replace(/\.$/, "");
    const soonest = day.now.filter((i) => i.due).sort((a, b) => a.due!.localeCompare(b.due!))[0];
    const day_ = soonest ? dueWords(lang, { due: soonest.due, urgent: false }, today)! : null;
    const by = day_?.says.replace(/^./, (c) => c.toLowerCase());
    // Of two or of many, and whatever they are: the words name the day, not the thing.
    const ofAll = !by ? "" : day_!.late ? (ar ? by.replace("متأخر", "أكثر تأخير:") : `The oldest is ${by}`) : ar ? `أقرب موعد: ${by.replace("آخر موعد ", "")}` : `The soonest: ${by}`;
    says.push(!by ? `${what}.` : n === 1 ? `${what}${ar ? "،" : ","} ${by.replace("متأخر", read ? "تأخرت" : "تأخر")}.` : `${what}. ${ofAll}.`);
  }
  if (day.others) says.push(ar ? (day.others === 1 ? "عمل عند غيرك تأخر، ويمكنك أن تعطيه لشخص آخر." : `${countAr(day.others, "", "عملان", "أعمال", "عملًا")} عند غيرك تأخرت، ويمكنك أن تعطيها لأشخاص آخرين.`) : `${countOf(day.others, "piece")} of work with others ${day.others === 1 ? "is" : "are"} late, and you can give ${day.others === 1 ? "it" : "them"} to someone else.`);
  const about = (start: string) => day.news.some((i) => i.title.startsWith(start));
  if (about(LATE_IN_TEAM)) says.push(ar ? "في فريقك تدريب متأخر." : "Training is late in your team.");
  if (about(LATE_A_WEEK)) says.push(ar ? "تدريب تأخر أسبوعًا." : "Training is a week late.");
  if (about(STAFF_CHANGES)) says.push(ar ? "هناك تغيير في الموظفين." : "Somebody joined, moved or is leaving.");
  if (day.news.some((i) => ![LATE_IN_TEAM, LATE_A_WEEK, STAFF_CHANGES].some((s) => i.title.startsWith(s)))) says.push(ar ? "ولك خبر جديد في AEGIS." : "There is news for you in AEGIS.");
  return { title: "AEGIS", body: says.join(" ") };
}

/** What a phone may ring for outside the working day: a patient, a recall, the Authority, a password nobody asked for, somebody not reached. */
const URGENT_KINDS: MessageKind[] = ["harm", "recall", "authority", "password", "admin"];
type AtOnce = "harm" | "recall" | "authority";
const URGENT: Record<AtOnce | "past", Record<Lang, { title: string; body: string }>> = {
  harm: { ar: { title: "AEGIS: عاجل", body: "بلاغ قد يكون فيه ضرر لمريض ينتظرك الآن." }, en: { title: "AEGIS: urgent", body: "A report that may tell of harm to a patient waits for you now." } },
  recall: { ar: { title: "AEGIS: عاجل", body: "استرجاع من السوق ينتظر خطوتك الآن." }, en: { title: "AEGIS: urgent", body: "A recall waits for your step now." } },
  authority: { ar: { title: "AEGIS: آخر يوم", body: "اليوم آخر موعد لما يُرسل إلى هيئة الدواء." }, en: { title: "AEGIS: last day", body: "Today is the last day for what goes to the Authority." } },
  past: { ar: { title: "AEGIS: عاجل", body: "فات موعد ما يُرسل إلى هيئة الدواء، ولم يُسجَّل إرساله." }, en: { title: "AEGIS: urgent", body: "The last day for what goes to the Authority has passed, and nothing says that it was sent." } },
};

// ── What was said already ──

/** A step that comes back on a new day under the same name, and any day that moved, is a new thing to say. */
const onDay = (i: Pick<TodoItem, "key" | "due">) => `${i.key}@${i.due ?? ""}`;
const nameOf = (i: Pick<TodoItem, "key" | "due" | "tells">) => (i.tells === "day" ? onDay(i) : i.key);

/** MS-02: said, and taken by Phoenix or opened. What never left AEGIS was told to nobody, so the next morning says it again. */
const reachedThem = (db: Db, userId: number, item: string, step: MessageStep): boolean =>
  !!db.prepare(
    `SELECT 1 FROM message_steps s WHERE s.user_id = ? AND s.item = ? AND s.step = ?
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.user_id = s.user_id AND m.made_at = s.at AND m.handed_at IS NULL AND m.opened_at IS NULL)`,
  ).get(userId, item, step);

/** The people whose list could not be read this time. One of them never keeps the others from being told. */
type Failed = User[];
async function forEach(people: User[], failed: Failed, act: (u: User) => void) {
  for (const u of people) {
    try {
      act(u);
    } catch (error) {
      failed.push(u);
      console.error(`The messages of account ${u.id} could not be prepared:`, error);
    }
    // Lets the pages answer between one person and the next.
    await new Promise<void>((go) => setImmediate(go));
  }
}
const active = (db: Db) => listUsers(db).filter((u) => u.status === "active");
const adminsOf = (db: Db) => active(db).filter((u) => has(u, "system_admin"));

/** What is due by this day is near: in three days, or by the next working day, so that a long holiday never swallows one. */
const nearDay = (today: string) => [addDays(today, SOON_DAYS), addWorkingDays(today, 1)].sort()[1];

// ── The morning ──

/** What a person has to do: what waits for them, and their own reminders whose day has come. What is missing in AEGIS itself is on Home, and is told to nobody (GP-01). */
const toDo = (list: TodoItem[], today: string) => list.filter((i) => i.tells !== "never").filter((i) => i.group === "incoming" || (i.group === "reminders" && i.due !== null && i.due <= today));
/** News that is worth a message by itself: what AEGIS told this person, a certificate that ends, and what became of their report. */
const newsOf = (list: TodoItem[], from: string) => list.filter((i) => i.group === "notifications" && /^(notice|cert-|report-)/.test(i.key) && cairoDay(i.since) >= from);

/** News is told since the last morning that was prepared and read, so a silence of a week loses none of it; never further back than ten days. */
function newsFrom(link: Link, today: string): string {
  const last = [link.prepared_on, link.read_at && cairoDay(link.read_at)].filter((d): d is string => !!d).sort()[0] ?? today;
  const [near, far] = [addDays(today, -NEWS_DAYS), addDays(today, -NEWS_MOST)];
  return last >= near ? near : last <= far ? far : last;
}

/** MS-01, MS-02: the message of the morning, for everyone who has something new to be told. Returns how many were written. */
export async function prepareMorning(db: Db, now = Date.now()): Promise<number> {
  const at = nowIso(now);
  const today = cairoDay(now);
  const to = goesTo(db);
  const from = newsFrom(linkOf(db), today);
  const near = nearDay(today);
  const people = active(db);
  const failed: Failed = [];
  const mine = new Map<number, TodoItem[]>();
  /** Work that is late, with whoever could give it to another (MS-02): the item, by the person to tell. */
  const late = new Map<number, string[]>();
  const desk = openDesk(db);
  await forEach(people, failed, (u) => {
    const list = todoFor(db, u, today, at);
    for (const i of toDo(list, today)) {
      const hands = i.sender ?? i.hands;
      if (!hands || !i.due || i.due >= today) continue;
      const other = desk.hands(hands).find((x) => x.id !== u.id);
      if (other) late.set(other.id, [...(late.get(other.id) ?? []), onDay(i)]);
    }
    mine.set(u.id, list);
  });
  let written = 0;
  await forEach(people.filter((x) => mine.has(x.id) && reaches(x, to)), failed, (u) => {
    const list = mine.get(u.id)!;
    const now_ = toDo(list, today);
    const news = newsOf(list, from);
    written += tx(db, () => {
      // Told once on the day it is prepared, however often this runs. All of it is asked here, inside the write.
      if (db.prepare("SELECT 1 FROM messages WHERE user_id = ? AND day = ? AND kind = 'daily'").get(u.id, today)) return 0;
      const fresh = now_.filter((i) => !reachedThem(db, u.id, nameOf(i), "new"));
      const soon = now_.filter((i) => i.due && i.due <= near && !reachedThem(db, u.id, onDay(i), "soon"));
      const newsNow = news.filter((i) => !reachedThem(db, u.id, i.key, "new"));
      const others = (late.get(u.id) ?? []).filter((item) => !reachedThem(db, u.id, item, "late"));
      if (!fresh.length && !soon.length && !newsNow.length && !others.length) return 0;
      const only = now_.length === 1 && !newsNow.length && !others.length ? now_[0].href : "/";
      write(db, u, "daily", morningText(languageOf(u), { now: now_, others: others.length, news: newsNow }, today), only, at);
      for (const i of fresh) told(db, u.id, nameOf(i), "new", at);
      for (const i of newsNow) told(db, u.id, i.key, "new", at);
      for (const i of soon) told(db, u.id, onDay(i), "soon", at);
      for (const item of others) told(db, u.id, item, "late", at);
      return 1;
    });
  });
  tx(db, () => {
    db.prepare("UPDATE phoenix_link SET prepared_on = ? WHERE id = 1").run(today);
    if (written) audit(db, SYSTEM, { action: "Messages prepared", entity: "phoenix-link", ref: today, summary: `${countOf(written, "person", "people")} will read in Phoenix what waits for them in AEGIS.` }, at);
  });
  tellFailed(db, failed, now);
  return written;
}

// ── What never waits for the morning ──

/**
 * MS-03: why this cannot wait, if it cannot. Harm and recalls are told in their minute, but for the steps that protect nobody by
 * themselves; what comes back every few days is told in the morning of its day. What goes to the Authority is told on the
 * morning of its last day, and still when that day has passed.
 */
function atOnce(i: TodoItem, today: string, morning: boolean): { kind: AtOnce; item: string; step: "now" | "last" }[] {
  if (i.group !== "incoming") return [];
  const out: { kind: AtOnce; item: string; step: "now" | "last" }[] = [];
  if (i.first !== 2 && i.tells !== "wait" && (morning || i.tells !== "day")) out.push({ kind: i.first === 0 ? "harm" : "recall", item: nameOf(i), step: "now" });
  if (i.authority && i.due && i.due <= today && morning) out.push({ kind: "authority", item: onDay(i), step: "last" });
  return out;
}

/**
 * MS-03: harm to a patient and a recall, in the minute they come before a person, whoever they are; and on the morning of
 * its last day, of a holiday too, what goes to the Authority. One message for each kind, however many steps came together.
 */
export async function tellNow(db: Db, now = Date.now()): Promise<number> {
  const today = cairoDay(now);
  const morning = minutesOf(now) >= MORNING;
  // Read before the lists: what is recorded meanwhile is looked at in the next minute.
  const seq = (db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_events").get() as { n: number }).n;
  const seen = () => db.prepare("UPDATE phoenix_link SET looked_to = ?, looked_on = CASE WHEN ? THEN ? ELSE looked_on END WHERE id = 1").run(seq, morning ? 1 : 0, today);
  // Harm and recalls stand in the first three, and what is owed to the Authority in all of them: with none open, and no report or question waiting, nothing can wait.
  if (!db.prepare(`SELECT 1 FROM qa_records WHERE closed_at IS NULL AND kind IN (${RECORDS}) LIMIT 1`).get() && !waitingReports(db).length && !waitingQuestions(db).length && !questionsToFinish(db).length) {
    seen();
    return 0;
  }
  const at = nowIso(now);
  const failed: Failed = [];
  let written = 0;
  await forEach(active(db), failed, (u) => {
    const found = todoFor(db, u, today, at).flatMap((i) => atOnce(i, today, morning).map((why) => ({ i, ...why })));
    for (const kind of ["harm", "recall", "authority"] as const) {
      if (!found.some((x) => x.kind === kind)) continue;
      written += tx(db, () => {
        const these = found.filter((x) => x.kind === kind && !wasTold(db, u.id, x.item, x.step));
        if (!these.length) return 0;
        const past = kind === "authority" && these.every((x) => x.i.due! < today);
        write(db, u, kind, URGENT[past ? "past" : kind][languageOf(u)], these.length === 1 ? these[0].i.href : "/", at, these.map((x) => x.i.key));
        for (const { i, item, step } of these) {
          told(db, u.id, item, step, at);
          // The morning does not say it again, and still says that its day is near when that day comes.
          told(db, u.id, nameOf(i), "new", at);
          if (i.due && i.due <= nearDay(today)) told(db, u.id, onDay(i), "soon", at);
        }
        audit(db, SYSTEM, { action: "Told at once", entity: "phoenix-link", ref: u.name, summary: `${u.name} will read in Phoenix, without waiting for the morning, that ${kind === "harm" ? "a report that may tell of harm to a patient" : kind === "recall" ? "a recall" : past ? "something for the Authority, whose last day has passed," : "the last day of something for the Authority"} waits for them.`, after: { work: these.map((x) => x.i.key) } }, at);
        return 1;
      });
    }
  });
  // Someone whose list could not be read is looked at again in the next minute, and nobody else is told twice.
  if (!failed.length) seen();
  tellFailed(db, failed, now);
  return written;
}

/**
 * RP-05: a question to Pharmacovigilance comes before the deputy, and its call before Quality, by the hour alone: no line is
 * written then. So it is asked each minute whether anyone who has it now was never told.
 */
function safetyMoved(db: Db, at: string): boolean {
  const waiting = waitingQuestions(db);
  if (!waiting.length) return false;
  const people = pvPeople(db);
  const told_ = (item: string) => !!db.prepare("SELECT 1 FROM message_steps WHERE item = ? AND step = 'now' LIMIT 1").get(item);
  const toQuality = () => openDesk(db).hands({ right: "manageIssues" }).length > 0;
  return waiting.some((q) => whoHasIt(q, people, at).some((u) => !wasTold(db, u.id, questionKey(q), "now")) || (toCall(q, people, at) && !told_(callKey(q)) && toQuality()));
}

const minutesOf = (now: number) => {
  const time = cairoMinute(nowIso(now)).split("T")[1];
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
};
const inTheDay = (now: number) => minutesOf(now) >= MORNING && minutesOf(now) < EVENING;

/** One look, every minute (src/server/message-clock.ts): what cannot wait, and in the morning of a working day the rest. */
export async function lookOnce(db: Db, now = Date.now()): Promise<{ now: number; morning: number }> {
  const done = { now: 0, morning: 0 };
  const link = linkOf(db);
  // MS-05: Phoenix is told when a look last ended, so it can say that AEGIS answers and looks at nothing.
  const often = !link.looked_at || Math.abs(now - Date.parse(link.looked_at)) >= LOOKED_MINUTES * 60_000;
  if (goesTo(db).length) {
    const today = cairoDay(now);
    // A new line in one of these, or a person who can no longer act, is all that can bring such work before someone.
    const moved = !!db.prepare(
      `SELECT 1 FROM audit_events WHERE seq > ? AND (entity IN (${WATCHED}) OR (entity = 'user' AND action NOT IN ('Failed sign-in', 'Set-up code refused', 'Way in from Phoenix refused'))) LIMIT 1`,
    ).get(link.looked_to);
    if (moved || (minutesOf(now) >= MORNING && link.looked_on !== today) || safetyMoved(db, nowIso(now))) done.now = await tellNow(db, now);
    if (inTheDay(now) && isWorkingDay(today) && link.prepared_on !== today) {
      tellQuiet(db, now);
      done.morning = await prepareMorning(db, now);
    }
    if (often) tellUnopened(db, now);
  }
  if (often) db.prepare("UPDATE phoenix_link SET looked_at = ? WHERE id = 1").run(nowIso(now));
  return done;
}

/** MS-05: Phoenix has not read the messages for an hour, so nobody reads them there. Told once a day, with the morning's. */
function tellQuiet(db: Db, now: number) {
  const { read_at, quiet_on } = linkOf(db);
  const today = cairoDay(now);
  if (quiet_on === today || (read_at && now - Date.parse(read_at) < QUIET_MINUTES * 60_000)) return;
  const at = nowIso(now);
  tx(db, () => {
    for (const a of adminsOf(db)) {
      notice(
        db, a.id, "Phoenix does not read the messages of AEGIS",
        `${read_at ? "Phoenix read them last more than an hour ago." : "Phoenix has never read them."} People are told on their Home in AEGIS, and nothing reaches their phones until the link works again. It is under Staff link.`, at,
      );
    }
    db.prepare("UPDATE phoenix_link SET quiet_on = ? WHERE id = 1").run(today);
    recordEvent(db, SYSTEM, { action: "Messages not read by Phoenix", entity: "phoenix-link", ref: today, summary: read_at ? "Phoenix has not read the messages of AEGIS for over an hour." : "Phoenix has never read the messages of AEGIS." }, at);
  });
}

/** MS-05: somebody's list could not be read, so they were told nothing. The administrators are told once a day, in the day. */
function tellFailed(db: Db, failed: Failed, now: number) {
  const today = cairoDay(now);
  if (!failed.length || !inTheDay(now) || linkOf(db).failed_on === today) return;
  const at = nowIso(now);
  const names = [...new Set(failed.map((u) => u.name))].join(", ");
  tx(db, () => {
    for (const a of adminsOf(db)) {
      notice(db, a.id, "AEGIS could not read somebody's list", `The work that waits for ${names} could not be read, so they were told nothing in Phoenix. Everyone else was told. Ask them to open AEGIS, and have the server's log read.`, at);
      write(db, a, "admin", { title: "AEGIS: for the administrators", body: "AEGIS could not read the list of somebody, so they were told nothing. The name is in AEGIS." }, "/", at);
    }
    db.prepare("UPDATE phoenix_link SET failed_on = ? WHERE id = 1").run(today);
    recordEvent(db, SYSTEM, { action: "List not read for the messages", entity: "phoenix-link", ref: today, summary: `The work that waits for ${names} could not be read, so nothing was prepared for them.` }, at);
  });
}

/** Whether any of the work an urgent message was about still waits for this person. */
const stillWaits = (db: Db, user: User, work: string[], now: number) => {
  const keys = new Set(todoFor(db, user, cairoDay(now), nowIso(now)).filter((i) => i.group === "incoming").map((i) => i.key));
  return work.some((k) => keys.has(k));
};

/**
 * MS-05: an urgent message that nobody opened for two hours, while its work still waits. The System Administrators are told
 * once, in the day, so that somebody calls the person. On the phone it names nobody; the name is in AEGIS.
 */
function tellUnopened(db: Db, now: number) {
  if (!inTheDay(now)) return;
  const at = nowIso(now);
  const rows = db.prepare(
    `SELECT m.id, m.user_id, m.kind, m.work, m.made_at FROM messages m WHERE m.kind IN ('harm', 'recall', 'authority') AND m.opened_at IS NULL AND m.made_at <= ? AND m.made_at >= ?
       AND NOT EXISTS (SELECT 1 FROM message_steps s WHERE s.user_id = m.user_id AND s.item = 'message:' || m.id AND s.step = 'unopened') ORDER BY m.id`,
  ).all(nowIso(now - UNOPENED_HOURS * 3_600_000), nowIso(now - KEPT_DAYS * 86_400_000)) as { id: number; user_id: number; kind: AtOnce; work: string; made_at: string }[];
  for (const m of rows) {
    const user = getUser(db, m.user_id);
    let waits = !!user && user.status === "active";
    try {
      waits = waits && stillWaits(db, user!, JSON.parse(m.work) as string[], now);
    } catch (error) {
      // Not known is told: silence here is the one thing this is for.
      console.error(`Whether the work of message ${m.id} still waits could not be read:`, error);
    }
    tx(db, () => {
      told(db, m.user_id, `message:${m.id}`, "unopened", at);
      if (!waits) return;
      const about = m.kind === "harm" ? "a report that may tell of harm to a patient" : m.kind === "recall" ? "a recall" : "something with a last day at the Authority";
      for (const a of adminsOf(db).filter((x) => x.id !== m.user_id)) {
        notice(db, a.id, `An urgent message was not opened: ${user!.name}`, `${user!.name} was told in Phoenix of ${about} at ${cairoMinute(m.made_at).split("T")[1]} on ${showDate(cairoDay(m.made_at))}, has not opened it, and the work still waits. Call them, or let somebody else take the step.`, at);
        write(db, a, "admin", { title: "AEGIS: for the administrators", body: "Somebody has not opened an urgent message for two hours, and the work still waits. The name is in AEGIS." }, "/", at);
      }
      audit(db, SYSTEM, { action: "Urgent message not opened", entity: "phoenix-link", ref: user!.name, summary: `${user!.name} has not opened an urgent message for ${UNOPENED_HOURS} hours, and the work still waits. The System Administrators were told.`, after: { message: m.id } }, at);
    });
  }
}

/** AC-17: a password was made for the person's account from Phoenix: they are told at once, and so is their line manager. */
export function tellOfPassword(db: Db, user: User, manager: User | null, at: string) {
  const time = cairoMinute(at).split("T")[1];
  const own = languageOf(user) === "ar"
    ? { title: "كلمة مرور AEGIS", body: `أُنشئت كلمة مرور لحسابك في AEGIS من Phoenix الساعة ${time}. إن لم تكن أنت من فعل ذلك، فأبلغ الجودة فورًا.` }
    : { title: "Your AEGIS password", body: `A password was made for your AEGIS account from Phoenix at ${time}. If it was not you, tell Quality at once.` };
  write(db, user, "password", own, "/account", at);
  if (!manager) return;
  const theirs = languageOf(manager) === "ar"
    ? { title: "كلمة مرور في فريقك", body: `أنشأ أحد أعضاء فريقك كلمة مرور لحسابه في AEGIS من Phoenix الساعة ${time}. الاسم في AEGIS. إن بدا لك ذلك غريبًا، فأبلغ الجودة فورًا.` }
    : { title: "A password in your team", body: `Somebody in your team made a password for their AEGIS account from Phoenix at ${time}. The name is in AEGIS. If it looks wrong to you, tell Quality at once.` };
  write(db, manager, "team", theirs, "/", at);
}

// ── Reading and opening ──

/**
 * What Phoenix is given: what was prepared in the last two days and nobody opened, and of the messages of the morning only
 * the newest. What Phoenix never took, because it or AEGIS was down, is given for two weeks, unless its work was done
 * meanwhile. News of a password is given even when it was opened: whoever chose it may have opened it to hide it.
 */
function toGive(db: Db, to: string[], byId: Map<number, User>, now: number): Message[] {
  const rows = db.prepare(
    `SELECT id, user_id, kind, day, title, body, href, work, made_at, handed_at, opened_at FROM messages
     WHERE made_at >= ? AND (opened_at IS NULL OR kind IN ('password', 'team')) AND (made_at >= ? OR (handed_at IS NULL AND kind <> 'daily')) ORDER BY id`,
  ).all(nowIso(now - KEPT_DAYS * 86_400_000), nowIso(now - KEPT_HOURS * 3_600_000)) as Message[];
  const newest = new Map(rows.filter((m) => m.kind === "daily").map((m) => [m.user_id, m.id]));
  return rows.filter((m) => {
    const u = byId.get(m.user_id);
    if (!u) return false;
    // The morning's is for whoever the messages go to now. What cannot wait goes to anyone.
    if (m.kind === "daily") return newest.get(u.id) === m.id && reaches(u, to);
    const work = JSON.parse(m.work) as string[];
    if (m.handed_at || !work.length || now - Date.parse(m.made_at) < LATE_MINUTES * 60_000) return true;
    try {
      return stillWaits(db, u, work, now);
    } catch {
      return true;
    }
  });
}

/** MS-01: what Phoenix reads. Each line has its number, so one read twice is shown once. */
export function forPhoenix(db: Db, now = Date.now()) {
  const at = nowIso(now);
  const to = goesTo(db);
  const users = active(db);
  const byId = new Map(users.map((u) => [u.id, u]));
  const given = to.length ? toGive(db, to, byId, now) : [];
  tx(db, () => {
    db.prepare("UPDATE phoenix_link SET read_at = ? WHERE id = 1").run(at);
    for (const m of given) if (!m.handed_at) db.prepare("UPDATE messages SET handed_at = ? WHERE id = ? AND handed_at IS NULL").run(at, m.id);
  });
  const messages = given.map((m) => ({ id: m.id, hrId: byId.get(m.user_id)!.hr_id, urgent: URGENT_KINDS.includes(m.kind), title: m.title, text: m.body, path: `/m/${m.id}`, at: m.made_at }));
  const written = new Set(messages.map((m) => m.hrId));
  return {
    at,
    /** When AEGIS last looked at the lists. Older than fifteen minutes, it answers and tells nobody anything (MS-05). */
    lookedAt: linkOf(db).looked_at,
    /** Whoever AEGIS is open to in Phoenix: whether they can sign in, and whether they may choose a password from there (AC-17). */
    people: users.filter((u) => reaches(u, to) || written.has(u.hr_id)).map((u) => ({ hrId: u.hr_id, signsIn: signsIn(u), mayChoose: !whyNotFromPhoenix(db, u, to) })),
    messages,
    /** Whom Phoenix tells when AEGIS does not answer: the first, and an hour later the others. */
    admins: users.filter((u) => has(u, "system_admin")).sort((a, b) => Number(signsIn(b)) - Number(signsIn(a)) || a.id - b.id).map((u) => u.hr_id),
  };
}

/** The person opened it: said once. Where it leads, or nothing when it is not theirs. */
export function openMessage(db: Db, user: User, id: number, now = Date.now()): string | null {
  const m = db.prepare("SELECT user_id, href FROM messages WHERE id = ?").get(id) as { user_id: number; href: string } | undefined;
  if (!m || m.user_id !== user.id) return null;
  db.prepare("UPDATE messages SET opened_at = ? WHERE id = ? AND opened_at IS NULL").run(nowIso(now), id);
  return m.href;
}

/** MS-04: how the messages are doing, for the System Administrators: how many Phoenix took, how many were opened, and who has opened none. */
export function howTheyGo(db: Db, today = cairoDay()) {
  const from = addDays(today, -7);
  const days = db.prepare(
    "SELECT day, COUNT(*) AS sent, COUNT(handed_at) AS handed, COUNT(opened_at) AS opened FROM messages WHERE day >= ? GROUP BY day ORDER BY day DESC",
  ).all(from) as { day: string; sent: number; handed: number; opened: number }[];
  const silent = (db.prepare(
    `SELECT u.id, COUNT(*) AS sent FROM messages m JOIN users u ON u.id = m.user_id WHERE m.day >= ? AND m.handed_at IS NOT NULL AND u.status = 'active'
     GROUP BY u.id HAVING COUNT(m.opened_at) = 0 AND COUNT(*) >= 2 ORDER BY u.name`,
  ).all(from) as { id: number; sent: number }[]).map((r) => ({ user: getUser(db, r.id)!, sent: r.sent }));
  return { to: goesTo(db), readAt: linkOf(db).read_at, days, silent };
}
