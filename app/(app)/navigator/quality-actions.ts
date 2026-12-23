"use server";

import { signed } from "@/lib/signature";
import { redirect } from "next/navigation";
import { AegisError } from "@/lib/audit";
import { saveSopAction } from "@/lib/action-links";
import { approvePlan, cancelCapa, closeCapa, editCapa, openCapa, putOffCheck, recordCheck, returnPlan, savePlan, setPsmfNote, submitPlan } from "@/lib/capa";
import {
  approveEmergency, AREAS, askAssessment, assess, classifyChange, closeChange, confirmReady, decideChange, editChange, proposeChange, reclassify, recordAuthority, recordCeoTold, reviewChange, saveRisk, screenChange, submitChange,
  takeEffect, withdrawChange, type Area,
} from "@/lib/change-control";
import { answerExtension, askExtension, changeOwner, passAction, reportAction, verifyAction, withdrawAction, writeNote, type Kind } from "@/lib/quality-record";
import { joinTeam, leaveTeam } from "@/lib/quality-steps";
import { cairoDay, showDate } from "@/lib/time";
import { act, id, text, type ActState } from "@/server/act";
import { draftedWith } from "@/server/drafted";
import { documentOf } from "@/server/attach";
import { hrefOf, recordInput } from "@/server/record-form";

/** Every form of CAPA (CA-01 to CA-08) and of change control (CC-01 to CC-09). Each calls one rule, which checks the person again. */
const HERE = ["/navigator/capa", "/navigator/change-control", "/navigator/recall", "/navigator/complaints", "/navigator/audits", "/navigator/release", "/navigator/nonconformance", "/navigator/deviations"];

// ── What CAPAs, changes, recalls, complaints and audits share ──

export async function ownerAction(kind: Kind, record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    changeOwner(store, user, kind, record, id(form, "owner"), text(form, "reason"));
    return "It is with the new owner.";
  });
}

export async function noteAction(kind: Kind, record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    writeNote(store, user, kind, record, { comment: text(form, "comment"), detail: text(form, "detail"), document: await documentOf(store, form) });
    redirect(hrefOf(store, record, "journal"));
  });
}

export async function attachEvidenceAction(kind: Kind, record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    const document = await documentOf(store, form);
    if (!document) throw new AegisError("Please choose a file, a link or a controlled document.");
    writeNote(store, user, kind, record, { comment: "Document attached", detail: "", document });
    return "It is attached.";
  });
}

/** CA-10, CC-12: the document a form names: one in use, by its code, or a new one, by its title. */
const sopOf = (form: FormData) => {
  const code = text(form, "sop");
  if (code === "new" && !text(form, "newSop").trim()) throw new AegisError("Give the title of the new SOP.");
  return code === "new" ? { code: "", newTitle: text(form, "newSop") } : { code, newTitle: "" };
};

/** The team of a recall or of a complaint. */
export async function joinAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    joinTeam(store, user, record, text(form, "part"), id(form, "person"));
    return "The person is in the team, and finds it in To Do.";
  });
}

export async function leaveAction(record: number, member: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    leaveTeam(store, user, record, member, text(form, "reason"));
    return "The person is out of the team.";
  });
}

export async function planActionAction(kind: Kind, record: number, actionId: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveSopAction(store, user, kind, record, actionId, {
      kind: text(form, "kind"), area: text(form, "area"), text: text(form, "text"), proof: text(form, "proof"), changeRef: text(form, "changeRef"), ownerId: id(form, "owner"), dueOn: text(form, "due"),
    }, text(form, "reason"), sopOf(form));
    return actionId ? "The action is saved." : "The action was added.";
  });
}

export async function dropActionAction(actionId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    withdrawAction(store, user, actionId, text(form, "reason"), cairoDay());
    return "The action was withdrawn.";
  });
}

export async function reportActionAction(actionId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    reportAction(store, user, actionId, { report: text(form, "report"), document: await documentOf(store, form) }, cairoDay());
    return "Reported. Quality now verifies the evidence.";
  });
}

export async function verifyActionAction(actionId: number, passed: boolean, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    verifyAction(store, user, actionId, passed === true, text(form, "note"), cairoDay());
    return passed === true ? "The action is verified." : "It is back with its owner.";
  });
}

export async function passActionAction(actionId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    passAction(store, user, actionId, id(form, "owner"), text(form, "reason"));
    return "The action is with the other person.";
  });
}

export async function askTimeAction(actionId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    askExtension(store, user, actionId, text(form, "to"), text(form, "reason"), cairoDay());
    return "A Quality Approver answers. Until then the date stays as it is.";
  });
}

export async function answerTimeAction(actionId: number, grant: boolean, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    answerExtension(store, user, actionId, grant === true, text(form, "answer"), form.has("ceo"), cairoDay());
    return grant === true ? "The new date is set." : "The date stays as it was.";
  });
}

// ── CAPA ──

const capaInput = (form: FormData) => ({
  ...recordInput(form), source: text(form, "source"), sourceRef: text(form, "sourceRef"), foundOn: text(form, "foundOn"), priority: text(form, "priority"), priorityReason: text(form, "priorityReason"), number: text(form, "number"),
  psmfNote: form.has("psmf"), different: form.has("different"),
});

export async function openCapaAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    redirect(hrefOf(store, openCapa(store, user, capaInput(form), cairoDay())));
  });
}

export async function editCapaAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    editCapa(store, user, record, capaInput(form), text(form, "reason"), cairoDay());
    redirect(hrefOf(store, record));
  });
}

export async function savePlanAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const elsewhere = text(form, "elsewhere");
    savePlan(store, user, record, {
      method: text(form, "method"), evidence: text(form, "evidence"), cause: text(form, "cause"), category: text(form, "category"), whyPossible: text(form, "whyPossible"), elsewhere: elsewhere === "yes" || elsewhere === "no" ? elsewhere : "",
      elsewhereWhere: text(form, "elsewhereWhere"), pv: form.has("pv"), registration: form.has("registration"), maker: form.has("maker"), measure: text(form, "measure"), effectiveWhen: text(form, "effectiveWhen"), checkerId: id(form, "checker") || null,
    });
    return "The plan is saved.";
  });
}

export async function sendPlanAction(record: number, _: ActState, _form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    submitPlan(store, user, record, cairoDay());
    return "The plan is with the Quality Approver.";
  });
}

export async function approvePlanAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => approvePlan(store, user, record, { priority: text(form, "priority"), priorityReason: text(form, "priorityReason"), consulted: text(form, "consulted"), longReason: text(form, "longReason") }, cairoDay()));
    return "The plan is approved. Each action is with its owner.";
  });
}

export async function returnPlanAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    returnPlan(store, user, record, text(form, "reason"));
    return "The plan is back with its owner.";
  });
}

export async function checkAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    const worked = text(form, "worked");
    if (worked !== "yes" && worked !== "no") throw new AegisError("Please say whether it worked.");
    recordCheck(store, user, record, { effective: worked === "yes", result: text(form, "result"), document: await documentOf(store, form) }, cairoDay());
    return worked === "yes" ? "Recorded. A Quality Approver can now close it." : "Recorded. The CAPA goes back to its root cause, under the same number.";
  });
}

export async function closeCapaAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => closeCapa(store, user, record, text(form, "conclusion"), cairoDay(), draftedWith(form, "conclusion")));
    return "The CAPA is closed.";
  });
}

export async function cancelCapaAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    cancelCapa(store, user, record, text(form, "reason"), cairoDay());
    return "The CAPA is cancelled. It stays in the log.";
  });
}

export async function psmfAction(record: number, to: "open" | "removed", _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    setPsmfNote(store, user, record, to === "open" ? "open" : "removed", text(form, "reason"));
    return to === "open" ? "The note is recorded as in the PSMF." : "The note is recorded as removed.";
  });
}

/** CA-11: too little was done since to judge it. */
export async function putOffCheckAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => `Its check is put off to ${showDate(putOffCheck(store, user, record, text(form, "reason"), cairoDay()))}, once.`);
}

// ── Change control ──

const changeInput = (form: FormData) => ({ ...recordInput(form), type: text(form, "type"), todayIs: text(form, "todayIs"), reason: text(form, "why"), external: form.has("external"), wantedOn: text(form, "wantedOn"), number: text(form, "number") });

export async function proposeAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const made = proposeChange(store, user, changeInput(form), cairoDay());
    redirect(hrefOf(store, made));
  });
}

export async function editChangeAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    editChange(store, user, record, changeInput(form), text(form, "reason"), cairoDay());
    redirect(hrefOf(store, record));
  });
}

export async function screenAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const route = text(form, "route");
    if (!route) throw new AegisError("Please say whether it is a change.");
    const about = route === "document" ? sopOf(form) : null;
    screenChange(store, user, record, route === "change" ? "" : route, text(form, "note"), cairoDay(), about && { code: about.code, title: about.newTitle });
    return route === "change" ? "It is a change. A Quality Approver now classifies it." : route === "document" ? "It is ended here, and its request for the document is made. Nothing is written twice." : "It is ended, with where it belongs.";
  });
}

export async function classifyAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const asked = Object.fromEntries((Object.keys(AREAS) as Area[]).map((a) => [a, id(form, `ask_${a}`) || null]));
    classifyChange(store, user, record, { class: text(form, "class"), reason: text(form, "reason"), asked }, cairoDay());
    return "Classified. Each person asked finds it in To Do.";
  });
}

export async function reclassifyAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    reclassify(store, user, record, text(form, "class"), text(form, "reason"));
    return "The class is changed.";
  });
}

export async function askAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    askAssessment(store, user, record, text(form, "area"), id(form, "assessor"), text(form, "reason"), cairoDay());
    return "The person was asked.";
  });
}

export async function assessAction(assessment: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    assess(store, user, assessment, { effect: text(form, "effect"), answer: text(form, "answer") }, cairoDay());
    return "Your assessment is recorded.";
  });
}

export async function riskAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveRisk(store, user, record, text(form, "risk"));
    return "The risk assessment is saved.";
  });
}

export async function sendChangeAction(record: number, _: ActState, _form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    submitChange(store, user, record, cairoDay());
    return "The change is with the Quality Approver.";
  });
}

export async function decideAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => decideChange(store, user, record, { decision: text(form, "decision"), reason: text(form, "reason"), conditions: text(form, "conditions"), takesEffect: text(form, "takesEffect"), authority: text(form, "authority") }, cairoDay()));
    return "The decision is recorded.";
  });
}

export async function emergencyAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => approveEmergency(store, user, record, text(form, "reason"), form.has("noAuthority"), cairoDay()));
    return "Approved as an emergency. Its papers are due within five working days.";
  });
}

export async function authorityAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    recordAuthority(store, user, record, text(form, "ref"), text(form, "on"), cairoDay());
    return "The Authority's reference is recorded.";
  });
}

export async function ceoAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    recordCeoTold(store, user, record, text(form, "on"), cairoDay());
    return "Recorded.";
  });
}

export async function readyAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    confirmReady(store, user, record, text(form, "note"), cairoDay());
    return "The change may now be made.";
  });
}

export async function effectAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    takeEffect(store, user, record, { on: text(form, "on"), firstBatch: text(form, "first") }, cairoDay());
    return "The day it took effect is recorded.";
  });
}

export async function reviewAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    reviewChange(store, user, record, { worked: text(form, "worked"), review: text(form, "review"), followUp: text(form, "followUp") }, cairoDay());
    return "The review is recorded. A Quality Approver can now close it.";
  });
}

export async function closeChangeAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => closeChange(store, user, record, text(form, "conclusion"), cairoDay()));
    return "The change is closed.";
  });
}

export async function withdrawChangeAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    withdrawChange(store, user, record, text(form, "reason"), cairoDay());
    return "The change is withdrawn. It stays in the log.";
  });
}
