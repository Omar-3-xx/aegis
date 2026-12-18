"use server";

import { AegisError, recordAuditReview, verifyChain, recordEvent } from "@/lib/audit";
import { isDay } from "@/lib/time";
import { actorOf, assertCan } from "@/lib/users";
import { countOf } from "@/lib/words";
import { act, text, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";

/** AT-03: anyone who reads the audit trail can check its chain, end to end. */
export async function verifyAction(_: ActState): Promise<ActState> {
  return act("/audit", (store, user) => {
    assertCan(user, "readAudit");
    const result = verifyChain(store);
    recordEvent(store, actorOf(user), {
      action: "Audit chain checked", entity: "audit", ref: "chain",
      summary: result.ok ? `${user.name} checked the audit chain: ${countOf(result.count, "record")}, unbroken.` : `${user.name} checked the audit chain: broken at record ${result.brokenAt}.`,
    });
    if (!result.ok) throw new AegisError(`The chain is BROKEN at record ${result.brokenAt}: ${result.problem} Tell Quality and the System Administrators now. This check is itself recorded.`);
    return `The chain is unbroken: ${countOf(result.count, "record")}, each linked to the one before.`;
  });
}

export async function reviewAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/audit", (store, user) => {
    assertCan(user, "reviewAudit");
    const from = text(form, "from");
    const to = text(form, "to");
    if (!isDay(from) || !isDay(to) || from > to) throw new AegisError("Please give the period reviewed: a start date on or before the end date.");
    recordAuditReview(store, actorOf(user), from, to, text(form, "outcome"));
    return "Your review of the audit trail is recorded.";
  });
}

export async function recordAuditPrint() {
  const user = await currentUser();
  if (!user) return;
  recordEvent(db(), actorOf(user), { action: "Audit trail printed", entity: "audit", ref: "print", summary: `${user.name} printed the audit trail.` });
}
