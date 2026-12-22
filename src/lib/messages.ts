import { countAr, type Lang } from "./arabic.ts";
import { AegisError, audit, recordEvent, SYSTEM } from "./audit.ts";
import { dueWords, howMany, verbOf } from "./home.ts";
import { LATE_A_WEEK, LATE_IN_TEAM, notice, STAFF_CHANGES, told, wasTold } from "./notices.ts";
import { openDesk, signsIn } from "./one-owner.ts";
import { tx, type Db } from "./store/db.ts";
import type { MessageKind } from "./store/message-schema.ts";
import { addDays, cairoDay, cairoMinute, daysBetween, isWorkingDay, nowIso } from "./time.ts";
import { todoFor, type TodoItem } from "./todo.ts";
import { actorOf, assertCan, getUser, has, hasArabic, listUsers, PRIVILEGED, type User } from "./users.ts";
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
 * A message says how many and by when, never what about: no patient, product, document or person is named in it. What it
 * is about opens in AEGIS, after sign-in.
 */
export const MORNING = 9 * 60;
/** After this the morning message waits for the next working day. */
const EVENING = 20 * 60;
const SOON_DAYS = 3;
/** News older than this is on Home and is not told: a first run never tells the past. */
const NEWS_DAYS = 3;
/** Phoenix is given what was prepared in the last two days. Older than that, the next morning says it better. */
const KEPT_HOURS = 48;
/** Phoenix reads every five minutes. An hour without a read is told to the System Administrators. */
export const QUIET_MINUTES = 60;

export type Message = { id: number; user_id: number; kind: MessageKind; day: string; title: string; body: string; href: string; made_at: string; opened_at: string | null };
type Link = { goes_to: string; prepared_on: string | null; looked_on: string | null; looked_to: number; read_at: string | null };

const linkOf = (db: Db) => db.prepare("SELECT goes_to, prepared_on, looked_on, looked_to, read_at FROM phoenix_link WHERE id = 1").get() as Link;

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
 * administers AEGIS sets a password with a code and their authenticator, as before (AC-04).
 */
export function whyNotFromPhoenix(user: Pick<User, "hr_id" | "manager_hr_id" | "roles" | "status" | "locked">, to: string[]): string | null {
  if (has(user, ...PRIVILEGED)) return "Your role sets its password with a set-up code from a System Administrator and an authenticator, not from Phoenix.";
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

function write(db: Db, user: Pick<User, "id">, kind: MessageKind, text: { title: string; body: string }, href: string, at: string) {
  // A place inside AEGIS; the lists never give another, and the store refuses one.
  const place = href.startsWith("/") ? href : "/";
  db.prepare("INSERT INTO messages (user_id, kind, day, title, body, href, made_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(user.id, kind, cairoDay(at), text.title, text.body, place, at);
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
    const by = soonest ? dueWords(lang, { due: soonest.due, urgent: false }, today)!.says.replace(/^./, (c) => c.toLowerCase()) : null;
    says.push(!by ? `${what}.` : n === 1 ? `${what}${ar ? "،" : ","} ${by}.` : `${what}. ${ar ? "أقربها" : "The soonest"}: ${by}.`);
  }
  if (day.others) says.push(ar ? (day.others === 1 ? "عمل عند غيرك تأخر، ويمكنك أن تعطيه لشخص آخر." : `${countAr(day.others, "", "عملان", "أعمال", "عملًا")} عند غيرك تأخرت، ويمكنك أن تعطيها لأشخاص آخرين.`) : `${countOf(day.others, "piece")} of work with others ${day.others === 1 ? "is" : "are"} late, and you can give ${day.others === 1 ? "it" : "them"} to someone else.`);
  const about = (start: string) => day.news.some((i) => i.title.startsWith(start));
  if (about(LATE_IN_TEAM)) says.push(ar ? "في فريقك تدريب متأخر." : "Training is late in your team.");
  if (about(LATE_A_WEEK)) says.push(ar ? "تدريب تأخر أسبوعًا." : "Training is a week late.");
  if (about(STAFF_CHANGES)) says.push(ar ? "هناك تغيير في الموظفين." : "Somebody joined, moved or is leaving.");
  if (day.news.some((i) => ![LATE_IN_TEAM, LATE_A_WEEK, STAFF_CHANGES].some((s) => i.title.startsWith(s)))) says.push(ar ? "ولك خبر جديد في AEGIS." : "There is news for you in AEGIS.");
  return { title: "AEGIS", body: says.join(" ") };
}

const URGENT_KINDS: MessageKind[] = ["harm", "recall", "authority"];
const URGENT: Record<"harm" | "recall" | "authority", Record<Lang, { title: string; body: string }>> = {
  harm: { ar: { title: "AEGIS: عاجل", body: "بلاغ قد يكون فيه ضرر لمريض ينتظرك الآن." }, en: { title: "AEGIS: urgent", body: "A report that may tell of harm to a patient waits for you now." } },
  recall: { ar: { title: "AEGIS: عاجل", body: "استرجاع من السوق ينتظر خطوتك الآن." }, en: { title: "AEGIS: urgent", body: "A recall waits for your step now." } },
  authority: { ar: { title: "AEGIS: آخر يوم", body: "اليوم آخر موعد لما يُرسل إلى هيئة الدواء." }, en: { title: "AEGIS: last day", body: "Today is the last day for what goes to the Authority." } },
};

// ── The morning ──

/** What a person has to do: what waits for them, and their own reminders whose day has come. */
const toDo = (list: TodoItem[], today: string) => list.filter((i) => i.group === "incoming" || (i.group === "reminders" && i.due !== null && i.due <= today));
/** News that is worth a message by itself: what AEGIS told this person, and a certificate that ends. */
const newsOf = (list: TodoItem[], today: string) => list.filter((i) => i.group === "notifications" && /^(notice|cert-)/.test(i.key) && cairoDay(i.since) >= addDays(today, -NEWS_DAYS));

/** Lets the pages answer between one person and the next. */
const breathe = () => new Promise<void>((go) => setImmediate(go));

/** MS-01, MS-02: the message of the morning, for everyone who has something new to be told. Returns how many were written. */
export async function prepareMorning(db: Db, now = Date.now()): Promise<number> {
  const at = nowIso(now);
  const today = cairoDay(now);
  const to = goesTo(db);
  const people = listUsers(db).filter((u) => u.status === "active");
  const mine = new Map<number, TodoItem[]>();
  /** Work that is late, with whoever could give it to another (MS-02): the item, by the person to tell. */
  const late = new Map<number, string[]>();
  const desk = openDesk(db);
  for (const u of people) {
    const list = todoFor(db, u, today);
    mine.set(u.id, list);
    for (const i of toDo(list, today)) {
      const hands = i.sender ?? i.hands;
      if (!hands || !i.due || i.due >= today) continue;
      const other = desk.hands(hands).find((x) => x.id !== u.id);
      if (other) late.set(other.id, [...(late.get(other.id) ?? []), i.key]);
    }
    await breathe();
  }
  let written = 0;
  for (const u of people.filter((x) => reaches(x, to))) {
    const list = mine.get(u.id)!;
    const now_ = toDo(list, today);
    const news = newsOf(list, today);
    const fresh = (i: { key: string }) => !wasTold(db, u.id, i.key, "new");
    const soon = now_.filter((i) => i.due && daysBetween(today, i.due) <= SOON_DAYS && !wasTold(db, u.id, i.key, "soon"));
    const newsNow = news.filter(fresh);
    const others = (late.get(u.id) ?? []).filter((key) => !wasTold(db, u.id, key, "late"));
    if (!now_.some(fresh) && !soon.length && !newsNow.length && !others.length) continue;
    tx(db, () => {
      // Told once on the day it is prepared, however often this runs.
      if (db.prepare("SELECT 1 FROM messages WHERE user_id = ? AND day = ? AND kind = 'daily'").get(u.id, today)) return;
      const only = now_.length === 1 && !newsNow.length && !others.length ? now_[0].href : "/";
      write(db, u, "daily", morningText(languageOf(u), { now: now_, others: others.length, news: newsNow }, today), only, at);
      for (const i of [...now_, ...newsNow]) told(db, u.id, i.key, "new", at);
      for (const i of soon) told(db, u.id, i.key, "soon", at);
      for (const key of others) told(db, u.id, key, "late", at);
      written += 1;
    });
  }
  tx(db, () => {
    db.prepare("UPDATE phoenix_link SET prepared_on = ? WHERE id = 1").run(today);
    if (written) audit(db, SYSTEM, { action: "Messages prepared", entity: "phoenix-link", ref: today, summary: `${countOf(written, "person", "people")} will read in Phoenix what waits for them in AEGIS.` }, at);
  });
  return written;
}

// ── What never waits for the morning ──

/** The last day of something that goes to the Authority. */
const toAuthority = (i: TodoItem, today: string) => i.due === today && /\bto the Authority\b/.test(i.detail);
const urgentOf = (i: TodoItem, today: string, morning: boolean): "harm" | "recall" | "authority" | null =>
  i.group !== "incoming" ? null : i.first === 0 ? "harm" : i.first === 1 ? "recall" : morning && toAuthority(i, today) ? "authority" : null;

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
  // Harm and recalls stand in the first three, and what is owed to the Authority in all five: with none open, nothing can wait.
  if (!db.prepare("SELECT 1 FROM qa_records WHERE closed_at IS NULL AND kind IN ('complaint', 'deviation', 'recall', 'change', 'audit') LIMIT 1").get()) {
    seen();
    return 0;
  }
  const at = nowIso(now);
  let written = 0;
  for (const u of listUsers(db).filter((x) => x.status === "active")) {
    const found = todoFor(db, u, today).map((i) => ({ i, kind: urgentOf(i, today, morning) })).filter((x) => x.kind && !wasTold(db, u.id, x.i.key, "now"));
    for (const kind of ["harm", "recall", "authority"] as const) {
      const items = found.filter((x) => x.kind === kind).map((x) => x.i);
      if (!items.length) continue;
      tx(db, () => {
        write(db, u, kind, URGENT[kind][languageOf(u)], items.length === 1 ? items[0].href : "/", at);
        // The morning does not say it again.
        for (const i of items) for (const step of ["now", "new", "soon"] as const) told(db, u.id, i.key, step, at);
        audit(db, SYSTEM, { action: "Told at once", entity: "phoenix-link", ref: u.name, summary: `${u.name} will read in Phoenix, without waiting for the morning, that ${kind === "harm" ? "a report that may tell of harm to a patient" : kind === "recall" ? "a recall" : "the last day of something for the Authority"} waits for them.`, after: { work: items.map((i) => i.key) } }, at);
      });
      written += 1;
    }
    await breathe();
  }
  seen();
  return written;
}

const minutesOf = (now: number) => {
  const time = cairoMinute(nowIso(now)).split("T")[1];
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
};

/** One look, every minute (src/server/message-clock.ts): what cannot wait, and in the morning of a working day the rest. */
export async function lookOnce(db: Db, now = Date.now()): Promise<{ now: number; morning: number }> {
  const done = { now: 0, morning: 0 };
  if (!goesTo(db).length) return done;
  const today = cairoDay(now);
  const minutes = minutesOf(now);
  const link = linkOf(db);
  // A new line in one of these, or a person who can no longer act, is all that can bring such work before someone.
  const moved = !!db.prepare("SELECT 1 FROM audit_events WHERE seq > ? AND entity IN ('complaint', 'deviation', 'recall', 'user') LIMIT 1").get(link.looked_to);
  if (moved || (minutes >= MORNING && link.looked_on !== today)) done.now = await tellNow(db, now);
  if (minutes >= MORNING && minutes < EVENING && isWorkingDay(today) && link.prepared_on !== today) {
    tellQuiet(db, now);
    done.morning = await prepareMorning(db, now);
  }
  return done;
}

/** MS-05: Phoenix has not read the messages for an hour, so nobody reads them there. Told once a day, with the morning's. */
function tellQuiet(db: Db, now: number) {
  const { read_at } = linkOf(db);
  if (read_at && now - Date.parse(read_at) < QUIET_MINUTES * 60_000) return;
  const at = nowIso(now);
  tx(db, () => {
    const admins = listUsers(db).filter((u) => u.status === "active" && has(u, "system_admin"));
    for (const a of admins) {
      notice(
        db, a.id, "Phoenix does not read the messages of AEGIS",
        `${read_at ? "Phoenix read them last more than an hour ago." : "Phoenix has never read them."} People are told on their Home in AEGIS, and nothing reaches their phones until the link works again. It is under Staff link.`, at,
      );
    }
    recordEvent(db, SYSTEM, { action: "Messages not read by Phoenix", entity: "phoenix-link", ref: cairoDay(now), summary: read_at ? "Phoenix has not read the messages of AEGIS for over an hour." : "Phoenix has never read the messages of AEGIS." }, at);
  });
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
  write(db, manager, "password", theirs, "/", at);
}

// ── Reading and opening ──

/** MS-01: what Phoenix reads. Each line has its number, so one read twice is shown once. */
export function forPhoenix(db: Db, now = Date.now()) {
  const to = goesTo(db);
  const users = listUsers(db).filter((u) => u.status === "active");
  const byId = new Map(users.map((u) => [u.id, u]));
  db.prepare("UPDATE phoenix_link SET read_at = ? WHERE id = 1").run(nowIso(now));
  const rows = to.length
    ? db.prepare("SELECT id, user_id, kind, day, title, body, href, made_at, opened_at FROM messages WHERE made_at >= ? AND opened_at IS NULL ORDER BY id").all(nowIso(now - KEPT_HOURS * 3_600_000)) as Message[]
    : [];
  const messages = rows.flatMap((m) => {
    const u = byId.get(m.user_id);
    // The morning's is for whoever the messages go to now. What cannot wait goes to anyone.
    if (!u || (m.kind === "daily" && !reaches(u, to))) return [];
    return [{ id: m.id, hrId: u.hr_id, urgent: URGENT_KINDS.includes(m.kind), title: m.title, text: m.body, path: `/m/${m.id}`, at: m.made_at }];
  });
  const written = new Set(messages.map((m) => m.hrId));
  return {
    at: nowIso(now),
    /** Whoever AEGIS is open to in Phoenix: whether they can sign in, and whether they may choose a password from there (AC-17). */
    people: users.filter((u) => reaches(u, to) || written.has(u.hr_id)).map((u) => ({ hrId: u.hr_id, signsIn: signsIn(u), mayChoose: !whyNotFromPhoenix(u, to) })),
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

/** MS-04: how the messages are doing, for the System Administrators: how many went and were opened, and who has opened none. */
export function howTheyGo(db: Db, today = cairoDay()) {
  const from = addDays(today, -7);
  const days = db.prepare(
    "SELECT day, COUNT(*) AS sent, COUNT(opened_at) AS opened FROM messages WHERE day >= ? GROUP BY day ORDER BY day DESC",
  ).all(from) as { day: string; sent: number; opened: number }[];
  const silent = (db.prepare(
    `SELECT u.id, COUNT(*) AS sent FROM messages m JOIN users u ON u.id = m.user_id WHERE m.day >= ? AND u.status = 'active'
     GROUP BY u.id HAVING COUNT(m.opened_at) = 0 AND COUNT(*) >= 2 ORDER BY u.name`,
  ).all(from) as { id: number; sent: number }[]).map((r) => ({ user: getUser(db, r.id)!, sent: r.sent }));
  return { to: goesTo(db), readAt: linkOf(db).read_at, days, silent };
}
