"use server";

import { acceptAnswer, answerWithPlan, approveAndGive, endAudit, giveByHand, openGiven, recordDay, returnAnswer, sendNotice, sendReport } from "@/lib/audit-path";
import { signed } from "@/lib/signature";
import { nowIso } from "@/lib/time";
import { countOf } from "@/lib/words";
import { act, alike, id, text, type ActState } from "@/server/act";
import { documentOf } from "@/server/attach";
import { currentUser, db } from "@/server/context";

/** The forms of the short path of an audit (AU-14, AU-15). Each calls one rule, which checks the person, the stage and the time again. */
const HERE = ["/navigator/audits", "/navigator/capa"];

/** The boxes that are repeated carry their place after the name: the ones left empty are not read. */
function rows<K extends string>(form: FormData, names: readonly K[], most = 30): Record<K, string>[] {
  return Array.from({ length: most }, (_, n) => Object.fromEntries(names.map((name) => [name, text(form, `${name}_${n}`)])) as Record<K, string>).filter((r) => names.some((name) => r[name].trim()));
}

export async function noticeAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const { given } = sendNotice(store, user, record, { papers: text(form, "papers"), how: text(form, "how"), independent: text(form, "independent") === "1" });
    return given ? `The notice is sent: AEGIS gave it to ${given}.` : "The notice is recorded.";
  });
}

export async function dayAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const { findings, critical } = recordDay(store, user, record, {
      began: text(form, "began"), present: text(form, "present"), findings: rows(form, ["grade", "text", "evidence", "requirement", "disagreed"]), at: "", ended: text(form, "ended") === "1", endedAt: text(form, "endedAt"), said: text(form, "said"),
    });
    return `The day is written${findings ? `, with ${countOf(findings, "finding")}` : ""}.${critical ? " Tell the QA Manager and the Chief Executive Officer of the critical one today, then write it under Steps." : ""}`;
  });
}

export async function sendReportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    sendReport(store, user, record, { sampled: text(form, "sampled"), outcome: text(form, "outcome"), at: text(form, "at"), ref: text(form, "ref"), untilOn: text(form, "until"), document: await documentOf(store, form) });
    return "The report is sent and locked. A Quality Approver now reads it.";
  });
}

export async function approveReportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => signed(store, user, text(form, "password"), () => {
    const { given } = approveAndGive(store, user, record, { ceo: text(form, "ceo") });
    return given ? `It is approved, and AEGIS gave it to ${given}.` : "It is approved. The head of what was audited has no account in AEGIS, so send it to them and write the step.";
  }));
}

export async function byHandAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    giveByHand(store, user, record, { at: text(form, "at"), how: text(form, "how") });
    return "It is written, with its time.";
  });
}

export async function answerPlanAction(record: number, finding: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const offers = rows(form, ["do", "who", "by", "proof"]).map((o) => ({ text: o.do, ownerId: Number(o.who) || 0, dueOn: o.by, proof: o.proof }));
    answerWithPlan(store, user, record, finding, { cause: text(form, "cause"), impact: text(form, "impact"), at: text(form, "at"), offers }, text(form, "reason"));
    return "The answer is sent. Its auditor reads it now.";
  });
}

export async function acceptAnswerAction(record: number, finding: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => `The answer is accepted. ${acceptAnswer(store, user, record, finding, nowIso(), alike(form)).capa} is open, with its cause and its actions.`);
}

export async function returnAnswerAction(record: number, finding: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    returnAnswer(store, user, record, finding, text(form, "reason"));
    return "The answer is sent back, with what is missing in it.";
  });
}

export async function endAuditAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => signed(store, user, text(form, "password"), () => {
    const notes = Object.fromEntries([...form.keys()].filter((k) => /^note_\d+$/.test(k)).map((k) => [Number(k.slice(5)), text(form, k)]));
    endAudit(store, user, record, { notes, conclusion: text(form, "conclusion") });
    return "The evidence is checked, and the audit is closed.";
  }));
}

/** AU-14: said by the browser once the page is on the screen (src/ui/opens.tsx). */
export async function openGivenAction(record: number): Promise<void> {
  const user = await currentUser();
  if (user) openGiven(db(), user, record);
}
