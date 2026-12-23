import { codeWithVersion, dueForReview, getDocument, getIssue } from "./documents.ts";
import type { Hands } from "./one-owner.ts";
import { sopOfAction } from "./request-links.ts";
import {
  addedLater, cameFromFor, decides, endOf, heldBy, listRequests, requestLabel, reviewStands, stateOf, wantsPaper, type SopRequest,
} from "./sop-requests.ts";
import type { Db } from "./store/db.ts";
import { addDays, cairoDay, showDate } from "./time.ts";
import type { TodoItem } from "./todo.ts";
import { can, listUsers, type User } from "./users.ts";

/** The lines of To Do that a request for an SOP and the review of a document make (DC-44 to DC-48). */
type Line = Pick<TodoItem, "key" | "group" | "title" | "detail" | "href" | "due" | "since"> & Partial<Pick<TodoItem, "urgent" | "clearable" | "hands" | "sender" | "asks" | "on">>;
/** What became of a request is news for this many days. */
const NEWS_DAYS = 30;

const approver = (on: [string, string]): Hands => ({ right: "approveQuality", when: decides, on });
export const requestHref = (r: Pick<SopRequest, "number">) => `/documents/requests/${r.number}`;

export function requestLines(db: Db, user: User, today: string): Line[] {
  const out: Line[] = [];
  const controller = can(user, "manageDocuments"), may = decides(user);
  const since = addDays(today, -NEWS_DAYS);
  for (const r of listRequests(db, user, true)) {
    const state = stateOf(r), mine = r.asked_by === user.id;
    const base = { title: `${r.number} ${requestLabel(r)}`, href: requestHref(r), on: ["request", r.number] as [string, string] };
    if (state === "asked") {
      const hands = approver(base.on), key = `req-decide:${r.id}`;
      if (may) out.push({ ...base, key, group: "incoming", detail: `${r.asker} asks. Say whether Sato needs it${r.soon === "urgent" ? ". Someone is waiting for it" : ""}`, due: r.due_on, since: r.asked_at, hands });
      else if (mine || controller) out.push({ ...base, key: `req-await:${r.id}`, group: "outgoing", detail: "With the Quality Approver, to say whether it is needed", due: r.due_on, since: r.asked_at, hands, asks: { key, says: (who) => `With ${who}, to say whether it is needed` } });
    }
    if (state === "agreed") {
      const hands: Hands = { right: "manageDocuments", first: [r.asked_by], on: base.on }, key = `req-start:${r.id}`;
      const from = cameFromFor(db, user, r), held = heldBy(db, r);
      // DC-47: nothing is added to an issue under review, so until it is a draft again, or in use, this only waits.
      if (controller && held) out.push({ ...base, key: `req-held:${r.id}`, group: "outgoing", detail: held.says, due: null, since: r.decided_at! });
      else if (controller) out.push({ ...base, key, group: "incoming", detail: `Agreed${from ? ` with ${from}` : ""}. ${wantsPaper(db, r) ? "Attach its signed form and start it" : "Start it"}: the rest is filled in`, due: null, since: r.decided_at!, hands });
      else if (mine) out.push({ ...base, key: `req-await:${r.id}`, group: "outgoing", detail: "Agreed. With Document Control, to start it", due: null, since: r.decided_at!, hands, asks: { key, says: (who) => `Agreed. With ${who}, to start it` } });
    }
    // DC-47: whoever writes the issue hears of one more reason for it.
    if (state === "begun" && r.author_id === user.id && addedLater(r) && cairoDay(r.started_at!) >= since) {
      out.push({ ...base, key: `req-added:${r.id}`, group: "notifications", title: `${r.issue_code} ${r.title}`, detail: `One more reason for the issue you write, from ${r.number}: ${r.why}`, href: `/documents/${r.issue_code}`, due: null, since: r.started_at!, clearable: true });
    }
    if (!mine) continue;
    const news = (detail: string, at: string) => { if (cairoDay(at) >= since) out.push({ ...base, key: `req-${state}:${r.id}`, group: "notifications", detail, due: null, since: at, clearable: true }); };
    if (state === "refused") news(`${r.decider} says it is not needed: ${r.reason}`, r.decided_at!);
    // Whoever writes it has the draft itself in the list.
    if (state === "begun" && r.author_id !== user.id && r.source === "person") news(`Agreed. ${r.author} writes it as ${r.issue_code}`, r.started_at!);
    if (state === "done" && r.kind === "cancel") news(`${r.code} is cancelled, as you asked`, r.started_at!);
    // What ended without the person who asked is told to them, with why. An action that is withdrawn tells its owner itself.
    if (state === "withdrawn" && r.withdrawn_by !== user.id && r.action_status !== "withdrawn") news(`Withdrawn by ${r.withdrawer}: ${r.withdrawn_why}`, r.withdrawn_at!);
    const end = state === "dropped" ? endOf(db, r) : null;
    if (end) news(`${r.issue_code} ended before this issue was in use. ${end.by}: ${end.why}`, end.at);
  }
  return out;
}

/** DC-48: the review of a document in use. Its owner is asked first; then a Quality Approver signs, or decides without an answer that did not come. */
export function periodicLines(db: Db, user: User, today: string): Line[] {
  const out: Line[] = [];
  const due = dueForReview(db, today);
  if (!due.length) return out;
  const users = listUsers(db), may = can(user, "approveQuality");
  for (const r of due) {
    const issue = getIssue(db, r.issue_id)!, doc = getDocument(db, r.code)!;
    const { owner, said, request, ownerUntil } = reviewStands(db, doc, issue, today, users);
    // Its new issue is asked for or on its way: that answers this review.
    if (request) continue;
    const on: [string, string] = ["document", r.code];
    const base = { title: `${codeWithVersion(r, r.issue_no)} ${r.title}`, href: `/documents/${r.code}#review`, on, since: `${addDays(r.next_review_date, -60)}T00:00:00.000Z` };
    if (ownerUntil) {
      if (owner!.id === user.id) out.push({ ...base, key: `periodic-owner:${r.issue_id}`, group: "incoming", detail: "Its review is near. Is the work still done this way?", due: ownerUntil });
      else if (may) out.push({ ...base, key: `periodic-await:${r.issue_id}`, group: "outgoing", detail: `With ${owner!.name}, to say whether the work is still done this way`, due: ownerUntil });
      continue;
    }
    if (!may) continue;
    const once = issue.last_reviewed_on;
    const detail = once ? `Reviewed with no change on ${showDate(once)}. At the second review it is issued again` : said ? `${said.by_name} says the work is still done this way. Sign the review` : owner && !decides(owner) ? `${owner.name} has not answered. Decide the review` : "Periodic review due";
    out.push({ ...base, key: `periodic:${r.issue_id}`, group: "incoming", detail, due: r.next_review_date, hands: approver(on) });
  }
  return out;
}

/** CA-10: what an owner reads of an action done through an SOP: it is not theirs to report while the SOP is on its way. */
export function throughSop(db: Db, actionId: number, today: string): string | null {
  const sop = sopOfAction(db, actionId, today);
  if (!sop || sop.over) return null;
  if (sop.status === "effective" && !sop.left) return null;
  return sop.status === "effective" ? `${sop.label} is in use. ${sop.left} still to sign that they read it` : `Waits for ${sop.label}. AEGIS reports it once that is in use and signed`;
}
