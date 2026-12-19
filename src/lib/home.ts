import { issueTypes } from "./issue-setup.ts";
import { canRaise, canRaiseType } from "./issue-workflow.ts";
import { isQuality, listRecords } from "./quality-record.ts";
import type { Db } from "./store/db.ts";
import { cairoDay } from "./time.ts";
import { todoFor, type TodoItem } from "./todo.ts";
import { can, type User } from "./users.ts";

export type Start = { href: string; name: string; about: string };

/** A problem can be reported once Quality has set up a kind of problem this person may raise (IM-01). */
export const canReport = (db: Db, user: User): boolean => issueTypes(db).some((t) => canRaiseType(user, t));

/** GEN-06: what a person may start, on Home and on Quality. A button is offered only when it leads somewhere. */
export function startsFor(db: Db, user: User): { documents: Start[]; quality: Start[] } {
  // Setting up the Issue Manager is not everyday work: it stays in the Issue Manager's own Set up menu, never on Home.
  const report: Start[] = canReport(db, user) ? [{ href: "/navigator/issues/new", name: "Report a problem", about: "A finding, or a problem with no log of its own" }] : [];
  return {
    documents: can(user, "manageDocuments") ? [{ href: "/documents/new", name: "Write a new SOP", about: "Or a form, a policy or a manual" }] : [],
    quality: [
      ...report,
      ...(canRaise(user)
        ? [
            { href: "/navigator/complaints/new", name: "Report a complaint", about: "A patient, a doctor or a pharmacy is not satisfied" },
            { href: "/navigator/nonconformance/new", name: "Report a non-conformance", about: "A product or a delivery fails a requirement" },
            { href: "/navigator/deviations/new", name: "Report a deviation", about: "Something departed from an approved procedure" },
            { href: "/navigator/change-control/new", name: "Propose a change", about: "Before anything is done differently" },
          ]
        : []),
      ...(isQuality(user)
        ? [
            { href: "/navigator/capa/new", name: "Open a CAPA", about: "Find the cause and correct it" },
            { href: "/navigator/recall/new", name: "Start a recall", about: "Take a batch back from the market" },
            { href: "/navigator/release/new", name: "Receive a batch", about: "Into quarantine, until Quality releases it" },
          ]
        : []),
    ],
  };
}

/**
 * GEN-06: the logs of Quality on its one page, each with what is open in it. The Issue Manager is not one of them: every
 * kind of record Quality follows has a log of its own (IM-03).
 */
export function qualityLists(db: Db, user: User): { href: string; name: string; n: number }[] {
  const log = (href: string, name: string, kind: Parameters<typeof listRecords>[2]) => ({ href, name, n: listRecords(db, user, kind).length });
  return [
    log("/navigator/complaints", "Complaints", "complaint"),
    log("/navigator/deviations", "Deviations", "deviation"),
    log("/navigator/capa", "CAPA", "capa"),
    log("/navigator/change-control", "Changes", "change"),
    log("/navigator/recall", "Recalls", "recall"),
    log("/navigator/audits", "Audits", "audit"),
    log("/navigator/release", "Batch releases", "release"),
    log("/navigator/nonconformance", "Non-conformance", "nonconformance"),
  ];
}

/**
 * GEN-06: Home is the whole job on one screen. It reads the same list as the To Do of the Navigator (NV-05), so the
 * two can never disagree, and gives each item the one word that says what its button does.
 */
export type Task = TodoItem & { verb: string };
export type HomeLists = {
  /** What this person can do now, the late and the soonest first. */
  now: Task[];
  /** What they wait for from others. */
  waiting: TodoItem[];
  /** What AEGIS tells them, until they clear it. */
  news: TodoItem[];
};

const VERBS: Record<string, string> = {
  review: "Review", draft: "Write", send: "Send", approve: "Sign and scan", periodic: "Review", feedback: "Answer", held: "Decide",
  "test-write": "Write", "test-approve": "Read and sign", "qa-verify": "Verify", "qa-assess": "Assess", "qa-time": "Decide", "cp-review": "Review", "au-review": "Review", "au-summary": "Write", "au-word": "Confirm", "br-review": "Review", "br-hold": "Decide", "dv-review": "Review",
  "pc-sign": "Sign for it", "pc-print": "Print", "pc-new": "Print", "pc-collect": "Collect", "pc-destroy": "Record it", "pc-stamp": "Stamp",
};

/** What the button of an item says. A step with no word of its own is opened. */
export function verbOf(item: Pick<TodoItem, "key" | "detail">): string {
  const kind = item.key.split(":")[0];
  // The test is asked about first: "Read it, then take its test" starts with Read, but its button opens the test.
  if (kind === "training") return /^Go on/.test(item.detail) ? "Go on with the test" : /test$/.test(item.detail) ? "Take the test" : /^Read/.test(item.detail) ? "Read and sign" : /^Test passed/.test(item.detail) ? "Sign" : "Open";
  return VERBS[kind] ?? "Open";
}

export function homeFor(db: Db, user: User, today = cairoDay()): HomeLists {
  const all = todoFor(db, user, today);
  const soonest = (a: TodoItem, b: TodoItem) => Number(b.urgent) - Number(a.urgent) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.since.localeCompare(b.since);
  return {
    now: all.filter((i) => i.group === "incoming" || (i.group === "reminders" && i.due !== null && i.due <= today)).sort(soonest).map((i) => ({ ...i, verb: verbOf(i) })),
    waiting: all.filter((i) => i.group === "outgoing").sort(soonest),
    news: all.filter((i) => i.group === "notifications").sort((a, b) => b.since.localeCompare(a.since)),
  };
}
