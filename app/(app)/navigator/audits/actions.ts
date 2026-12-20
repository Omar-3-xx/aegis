"use server";

import { signed } from "@/lib/signature";
import { redirect } from "next/navigation";
import { AegisError, recordEvent } from "@/lib/audit";
import { addAuditor, addProcesses, approvePlan, moveAudit, planOf, rateArea, removeAuditor, retireArea, saveArea, savePlanText, saveTraining, startPlan, writeSummary } from "@/lib/audit-plan";
import { PAPER, PLAN_PAPER, readsProgramme } from "@/lib/audit-record";
import {
  addFinding, answerFinding, approveReport, closeAudit, closeFinding, confirmIndependent, coverByCapa, editFinding, finishReport, joinAudit, leaveAudit, openAudit, recordStep, returnReport, reviewLog, savePreparation, saveReport, strikeFinding, strikeStep, withdrawAudit,
} from "@/lib/audit-work";
import { recordFor } from "@/lib/quality-record";
import { actorOf } from "@/lib/users";
import { act, id, text, type ActState } from "@/server/act";
import { draftedWith } from "@/server/drafted";
import { documentOf } from "@/server/attach";
import { currentUser, db } from "@/server/context";
import { hrefOf } from "@/server/record-form";

/** Every form of the internal audits (AU-01 to AU-12). Each calls one rule, which checks the person, the stage and the time again. */
const HERE = "/navigator/audits";

// ── One audit ──

const scope = (form: FormData) => ({ objectives: text(form, "objectives"), criteria: text(form, "criteria"), auditeeId: id(form, "auditee"), contact: text(form, "contact"), startsOn: text(form, "startsOn"), endsOn: text(form, "endsOn") });

export async function openAuditAction(type: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    redirect(hrefOf(store, openAudit(store, user, {
      type, ...scope(form), areaId: id(form, "area"), year: id(form, "year"), month: text(form, "month"), followsId: id(form, "follows"), cause: text(form, "cause"), leadId: id(form, "lead"), ownerId: id(form, "owner"), number: text(form, "number"), ownRef: text(form, "ownRef"), issueId: id(form, "issue") || null, reason: text(form, "reason"),
    }), "prepare"));
  });
}

export async function prepareAuditAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    savePreparation(store, user, record, { ...scope(form), risks: text(form, "risks"), sampling: text(form, "sampling"), agenda: text(form, "agenda"), checklist: text(form, "checklist") }, text(form, "reason"), undefined, draftedWith(form, "checklist"));
    return "The preparation is saved.";
  });
}

export async function joinAuditAction(record: number, lead: boolean, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    joinAudit(store, user, record, id(form, "auditor"), lead);
    return lead ? "They lead the audit." : "They are in the team.";
  });
}

export async function leaveAuditAction(record: number, member: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    leaveAudit(store, user, record, member, text(form, "reason"));
    return "They are out of the team. The journal keeps it.";
  });
}

export async function independentAction(record: number, member: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    confirmIndependent(store, user, record, member, text(form, "written"), await documentOf(store, form));
    return "It is written, with its time.";
  });
}

export async function auditStepAction(record: number, kind: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    recordStep(store, user, record, { kind, at: text(form, "at"), ref: text(form, "ref"), detail: text(form, "detail"), findingId: id(form, "finding"), document: await documentOf(store, form) });
    return "The step is recorded, with its time.";
  });
}

export async function strikeAuditStepAction(record: number, event: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    strikeStep(store, user, record, event, text(form, "reason"));
    return "The step is struck out. It stays in the record.";
  });
}

export async function findingAction(record: number, finding: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const input = { grade: text(form, "grade"), text: text(form, "text"), evidence: text(form, "evidence"), requirement: text(form, "requirement"), disagreed: text(form, "disagreed") };
    if (finding) {
      editFinding(store, user, record, finding, input, text(form, "reason"));
      return "The finding is corrected. The journal keeps what it said before.";
    }
    addFinding(store, user, record, { ...input, at: text(form, "at") });
    return input.grade === "critical" ? "The finding is written. Tell the QA Manager and the Chief Executive Officer today, then write it under Steps." : "The finding is written.";
  });
}

export async function strikeFindingAction(record: number, finding: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    strikeFinding(store, user, record, finding, text(form, "reason"));
    return "The finding is struck out. It keeps its number and stays in sight.";
  });
}

export async function reportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveReport(store, user, record, { sampled: text(form, "sampled"), outcome: text(form, "outcome") });
    return "The report is saved.";
  });
}

export async function finishAuditReportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    finishReport(store, user, record, { at: text(form, "at"), ref: text(form, "ref"), untilOn: text(form, "until"), document: await documentOf(store, form) });
    return "The report is finished and locked. A Quality Approver now reads it.";
  });
}

export async function returnReportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    returnReport(store, user, record, text(form, "reason"));
    return "The report is returned. Its auditors can correct it.";
  });
}

export async function approveReportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => approveReport(store, user, record, { ceo: text(form, "ceo") }));
    return "It is approved. It is now sent to those who answer it.";
  });
}

export async function answerAction(record: number, finding: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    answerFinding(store, user, record, finding, { cause: text(form, "cause"), impact: text(form, "impact"), at: text(form, "at") }, text(form, "reason"));
    return "The answer is sent.";
  });
}

export async function coverFindingAction(record: number, finding: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    coverByCapa(store, user, record, finding, text(form, "capa"), text(form, "why"));
    return "Recorded, in the audit and in the CAPA.";
  });
}

export async function closeFindingAction(record: number, finding: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    const document = await documentOf(store, form);
    await signed(store, user, text(form, "password"), () => closeFinding(store, user, record, finding, { note: text(form, "note"), document }));
    return "The finding is closed.";
  });
}

export async function closeAuditAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => closeAudit(store, user, record, text(form, "conclusion")));
    return "It is closed.";
  });
}

export async function withdrawAuditAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    withdrawAudit(store, user, record, text(form, "reason"));
    return "It is withdrawn, and stays in the log.";
  });
}

export async function moveAuditAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    moveAudit(store, user, record, text(form, "month"), text(form, "reason"));
    return "It is moved to its new month.";
  });
}

export async function reviewAuditLogAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    reviewLog(store, user, text(form, "note"), undefined, draftedWith(form, "note"));
    return "The review is recorded, with what the log showed today.";
  });
}

// ── The plan of a year ──

export async function startPlanAction(year: number): Promise<ActState> {
  return act(HERE, (store, user) => {
    startPlan(store, user, year);
    return `The plan of ${year} is started.`;
  });
}

export async function planTextAction(year: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    savePlanText(store, user, year, { strategy: text(form, "strategy"), room: text(form, "room"), qppv: text(form, "qppv") });
    return "The strategy is saved.";
  });
}

export async function rateAreaAction(year: number, area: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    rateArea(store, user, year, area, { level: text(form, "level"), why: text(form, "why"), lastOn: text(form, "lastOn"), openFindings: text(form, "openFindings"), year: id(form, "next") });
    return "Its risk is written.";
  });
}

export async function approvePlanAction(year: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => approvePlan(store, user, year, { ceo: text(form, "ceo"), ceoOn: text(form, "ceoOn") }));
    return `The plan of ${year} is approved. Its audits can be prepared.`;
  });
}

export async function summaryAction(year: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    writeSummary(store, user, year, { text: text(form, "text"), ceo: text(form, "ceo"), ceoOn: text(form, "ceoOn") }, undefined, draftedWith(form, "text"));
    return `The summary of ${year} is written, with its figures as they stand today.`;
  });
}

// ── The auditors, and what is audited ──

export async function auditorAction(outside: boolean, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const person = id(form, "person");
    if (!outside && !person) throw new AegisError("Please choose the person.");
    addAuditor(store, user, { userId: outside ? 0 : person, name: text(form, "name"), firm: text(form, "firm"), training: text(form, "training") });
    return "They are an approved auditor.";
  });
}

export async function trainingAction(auditor: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveTraining(store, user, auditor, text(form, "training"));
    return "Their training is written.";
  });
}

export async function removeAuditorAction(auditor: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    removeAuditor(store, user, auditor, text(form, "reason"));
    return "They no longer audit. They stay in the list, with the reason.";
  });
}

export async function processesAction(): Promise<ActState> {
  return act(HERE, (store, user) => `${addProcesses(store, user)} processes were added.`);
}

export async function areaAction(area: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveArea(store, user, area, { name: text(form, "name"), kind: text(form, "kind"), department: text(form, "department"), pv: form.has("pv") }, text(form, "reason"));
    return area ? "The change is saved." : "It is in the list.";
  });
}

export async function retireAreaAction(area: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    retireArea(store, user, area, text(form, "reason"));
    return "It is no longer audited. It stays in the list, with the reason.";
  });
}

// ── On paper ──

/** A form on paper leaves AEGIS, so each printing is recorded. */
export async function recordAuditPrint(record: number) {
  const user = await currentUser();
  if (!user) return;
  const r = recordFor(db(), user, "audit", record);
  recordEvent(db(), actorOf(user), { action: "Audit form printed", entity: "audit", ref: r.number, summary: `${user.name} printed the ${PAPER.name} of ${r.number}.` });
}

export async function recordPlanPrint(year: number) {
  const user = await currentUser();
  if (!user || !readsProgramme(user) || !planOf(db(), year)) return;
  recordEvent(db(), actorOf(user), { action: "Yearly Audit Plan printed", entity: "audit-plan", ref: String(year), summary: `${user.name} printed the ${PLAN_PAPER.name} of ${year}.` });
}
