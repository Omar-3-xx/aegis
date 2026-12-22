import { AegisError, audit } from "./audit.ts";
import { mayWrite } from "./issue-manager.ts";
import { GIVEN_BACK, openDesk, PASSED_ON, signsIn, type Desk, type Hands } from "./one-owner.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, nowIso } from "./time.ts";
import { todoFor, type TodoItem } from "./todo.ts";
import { actorOf, getUser, type User } from "./users.ts";

/**
 * GEN-15: "Not mine". A person who has work that is not theirs says so, with why or with a name. Work several people may
 * do goes to another of them. Work that is one person's own goes back to whoever gave it to them, who gives it to the right
 * person or sends it back. Its due day never moves by it, and nothing in the record itself changes: a training stays open,
 * and a review stays unanswered, until it is done or given to another there. Harm to a patient stays with both.
 */
export type Passing = {
  item: TodoItem;
  /** shared: another of the people who may do it. own: back to whoever gave it. back: sent back to the person whose it is. */
  way: "shared" | "own" | "back";
  /** Who may have it, the next one first. */
  people: User[];
};

/** Only the person who signed the paper says whose signature is on it, and only who approved an issue decides on its day. */
const NEVER = ["signature", "effect"];
const SHORTEST = 5;
const LONGEST = 500;

export function passing(db: Db, user: User, key: string, today = cairoDay()): Passing | null {
  const item = todoFor(db, user, today).find((i) => i.key === key && i.group === "incoming");
  return item ? passingOf(db, user, item) : null;
}

/** The same, for an item of a list already read; one desk serves the whole list. */
export function passingOf(db: Db, user: User, item: TodoItem, desk: Desk = openDesk(db)): Passing | null {
  const kind = item.key.split(":")[0];
  if (item.group !== "incoming" || NEVER.includes(kind) || !mayWrite(user)) return null;
  if (kind === "back") {
    const holder = getUser(db, holderOf(db, item.key));
    return holder ? { item, way: "back", people: [holder] } : null;
  }
  const from: Hands | undefined = item.hands ?? item.sender;
  if (!from) return null;
  const said = new Set((db.prepare("SELECT by_id FROM work_passes WHERE item = ?").all(item.key) as { by_id: number }[]).map((r) => r.by_id));
  const others = desk.hands(from).filter((u) => u.id !== user.id);
  // Nobody is offered who cannot sign in, while this person or another can. Whoever already said it is not theirs comes
  // last, so it goes round before it comes back.
  const people = others.filter((u) => signsIn(u) || ![user, ...others].some(signsIn)).sort((a, b) => Number(said.has(a.id)) - Number(said.has(b.id)));
  return people.length ? { item, way: item.hands ? "shared" : "own", people } : null;
}

const passIdOf = (key: string) => Number(key.split(":")[1]);
function holderOf(db: Db, key: string): number {
  return (db.prepare("SELECT holder_id FROM work_passes WHERE id = ?").get(passIdOf(key)) as { holder_id: number }).holder_id;
}

export function notMine(db: Db, user: User, input: { item: string; reason: string; personId?: number | null }, today = cairoDay()): { to: User; title: string } {
  const words = input.reason.replace(/\s+/g, " ").trim();
  return tx(db, () => {
    const p = passing(db, user, input.item, today);
    if (!p) throw new AegisError("This is no longer in your list, or nobody else can do it.");
    // Only shared work is given by name, to one of those who may do it: nobody is shown who else works in the company.
    const person = p.way === "shared" && input.personId ? getUser(db, input.personId) : null;
    if (p.way === "shared" && input.personId && (!person || person.status !== "active" || person.id === user.id)) throw new AegisError("Choose another person of AEGIS.");
    if (words.length < SHORTEST && !person) throw new AegisError(p.way === "back" ? "Say in a few words why it is theirs." : p.way === "own" ? "Say in a few words why it is not yours." : "Say in a few words why it is not yours, or choose who it is for.");
    if (words.length > LONGEST) throw new AegisError(`The reason is at most ${LONGEST} characters.`);
    if (person && !p.people.some((u) => u.id === person.id)) throw new AegisError(`${person.name} cannot do this work. Choose one of the names shown.`);
    const to = person ?? p.people[0];
    const reason = words || `This is for ${to.name}.`;
    const at = nowIso();
    const back = p.way === "back" ? (db.prepare("SELECT item, holder_id FROM work_passes WHERE id = ?").get(passIdOf(p.item.key)) as { item: string; holder_id: number }) : null;
    db.prepare("INSERT INTO work_passes (item, holder_id, by_id, to_id, reason, at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(back?.item ?? p.item.key, back?.holder_id ?? (p.way === "own" ? user.id : null), user.id, to.id, reason, at);
    const [entity, ref] = p.item.on ?? p.item.hands?.on ?? ["user", user.name];
    const what = `"${p.item.title}" (${p.item.detail.replace(/\.$/, "")})`;
    audit(db, actorOf(user), {
      action: p.way === "shared" ? PASSED_ON : GIVEN_BACK, entity, ref,
      summary: p.way === "shared" ? `${user.name} passed ${what} on to ${to.name}.` : p.way === "own" ? `${user.name} said ${what} is not theirs. It waits with ${to.name}, and its due day stands.` : `${user.name} sent ${what} back to ${to.name}.`,
      reason, after: { with: to.name, due: p.item.due },
    }, at);
    return { to, title: p.item.title };
  });
}
