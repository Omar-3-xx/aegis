"use server";

import { redirect } from "next/navigation";
import { AegisError, audit } from "@/lib/audit";
import { attachDocument, editIssue, issueName, seenIssue, setAreas, setFavouriteIssue, setPrivacy, writeEntry, type DocumentInput } from "@/lib/issue-manager";
import {
  addField, addListItem, addPath, addStep, fieldsOf, issueType, loadStart, removeStep, saveActionType, saveCompany, saveContact, saveIssueType, setRetired, type ListKind, type Retirable,
} from "@/lib/issue-setup";
import { addAction, cancelIssue, clearIssue, completeAction, raiseIssue, redirectAction, reopenIssue, returnAction, startWorkflow, withdrawAction } from "@/lib/issue-workflow";
import type { Db } from "@/lib/store/db";
import { actorOf } from "@/lib/users";
import { act, id, text, upload, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";
import { keepUpload } from "@/server/files";

const HERE = "/navigator/issues";
const ids = (form: FormData, name: string) => form.getAll(name).map(Number).filter((n) => Number.isInteger(n) && n > 0);

/** A file, a link or a controlled document, whichever was given; null when none was. Two at once is a mistake worth saying. */
async function documentOf(store: Db, form: FormData): Promise<DocumentInput | null> {
  const file = upload(form, "file");
  const url = text(form, "url").trim();
  const code = text(form, "code").trim();
  const given = [file, url, code].filter(Boolean).length;
  if (!given) return null;
  if (given > 1) throw new AegisError("Attach one thing at a time: a file, a link or a controlled document.");
  return { title: text(form, "title"), ...(file ? { sha256: await keepUpload(store, file, "any") } : url ? { url } : { code }) };
}

function issueInput(store: Db, form: FormData, typeId: number) {
  return {
    subject: text(form, "subject"), details: text(form, "details"), companyId: id(form, "company") || null, contactId: id(form, "contact") || null, priority: text(form, "priority"),
    severityId: id(form, "severity") || null, categoryId: id(form, "category") || null, productId: id(form, "product") || null,
    values: Object.fromEntries(fieldsOf(store, typeId).map((f) => [f.id, text(form, `field${f.id}`)])),
  };
}

// ── One issue ──

export async function raiseAction(typeId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    const no = raiseIssue(store, user, { ...issueInput(store, form, typeId), typeId, document: await documentOf(store, form) });
    redirect(`${HERE}/${no}`);
  });
}

export async function editAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const issue = seenIssue(store, user, no);
    if (!issue || !issueType(store, issue.type_id)) throw new AegisError("That issue is not in your Issue Manager.");
    editIssue(store, user, no, { ...issueInput(store, form, issue.type_id), statusId: id(form, "status") || null, handlerId: id(form, "handler"), targetOn: text(form, "target"), followUpOn: text(form, "follow") }, text(form, "reason"));
    redirect(`${HERE}/${no}`);
  });
}

export async function entryAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    writeEntry(store, user, no, {
      comment: text(form, "comment"), detail: text(form, "detail"), passTo: id(form, "passTo") || null, statusId: form.has("status") ? id(form, "status") || null : undefined, document: await documentOf(store, form),
    });
    redirect(seenIssue(store, user, no) ? `${HERE}/${no}?tab=journal` : HERE);
  });
}

export async function attachAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    const doc = await documentOf(store, form);
    if (!doc) throw new AegisError("Please choose a file, a link or a document.");
    attachDocument(store, user, no, doc);
    redirect(`${HERE}/${no}?tab=documents`);
  });
}

export async function areasAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    setAreas(store, user, no, form.getAll("area").map(String), text(form, "reason"));
    return "The Organisational Areas are saved.";
  });
}

export async function privacyAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    setPrivacy(store, user, no, text(form, "private") === "1", ids(form, "person"), text(form, "reason"));
    return "Who sees this issue is saved.";
  });
}

export async function favouriteIssueAction(no: number, on: boolean, _: ActState, _form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    setFavouriteIssue(store, user, no, on === true);
    return on ? "It is in your favourites." : "It was taken out of your favourites.";
  });
}

export async function recordIssuePrint(no: number) {
  const user = await currentUser();
  if (!user || !seenIssue(db(), user, no)) return;
  audit(db(), actorOf(user), { action: "Issue printed", entity: "quality issue", ref: issueName(no), summary: `${user.name} printed the summary of ${issueName(no)}.` });
}

// ── Its workflow and its end ──

export async function startAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    startWorkflow(store, user, no, id(form, "path"));
    return "The workflow has started. The first action is with its owner.";
  });
}

export async function addActionAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    addAction(store, user, no, { actionTypeId: id(form, "actionType"), ownerId: id(form, "owner"), seq: text(form, "seq") || null }, text(form, "reason"));
    return "The action was added.";
  });
}

export async function completeActionAction(actionId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    completeAction(store, user, actionId, text(form, "result"), await documentOf(store, form));
    return "Done. The next step is with its owner.";
  });
}

export async function returnActionAction(actionId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    returnAction(store, user, actionId, id(form, "to"), text(form, "reason"));
    return "It was sent back.";
  });
}

export async function redirectActionAction(actionId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    redirectAction(store, user, actionId, id(form, "owner"), text(form, "reason"));
    return "The action is with the other person.";
  });
}

export async function withdrawActionAction(actionId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    withdrawAction(store, user, actionId, text(form, "reason"));
    return "The action was withdrawn.";
  });
}

export async function clearAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    clearIssue(store, user, no, text(form, "conclusion"));
    return "The issue is cleared.";
  });
}

export async function cancelAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    cancelIssue(store, user, no, text(form, "reason"));
    return "The issue is cancelled. It stays in the list.";
  });
}

export async function reopenAction(no: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    reopenIssue(store, user, no, text(form, "again") === "1", text(form, "reason"));
    return "The issue is open again.";
  });
}

// ── What Quality sets up ──

export async function startSetAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    loadStart(store, user, id(form, "handler"));
    return "The proposed start is loaded. Read each type and workflow, and change what Quality decides otherwise.";
  });
}

export async function listItemAction(kind: ListKind, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    addListItem(store, user, kind, text(form, "title"), text(form, "reason"));
    return "It was added.";
  });
}

export async function retireAction(table: Retirable, entry: number, retired: boolean, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    setRetired(store, user, table, entry, retired === true, text(form, "reason"));
    return retired ? "It is out of use. Issues that carry it keep it." : "It is in use again.";
  });
}

export async function typeAction(typeId: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const saved = saveIssueType(store, user, typeId, {
      name: text(form, "name"), about: text(form, "about"), targetDays: text(form, "targetDays"), followDays: text(form, "followDays"), handlerId: id(form, "handler"), priority: text(form, "priority"), pathId: id(form, "path") || null,
      autoStart: form.has("autoStart"), company: text(form, "company"), raisedBy: text(form, "raisedBy"), clears: text(form, "clears"), lockCleared: form.has("lockCleared"),
    }, text(form, "reason"));
    if (!typeId) redirect(`${HERE}/types?id=${saved}`);
    return "The issue type is saved. Issues already raised keep their dates and their handler.";
  });
}

export async function fieldAction(typeId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    addField(store, user, typeId, { label: text(form, "label"), kind: text(form, "kind"), choices: text(form, "choices"), needed: text(form, "needed") }, text(form, "reason"));
    return "The field was added.";
  });
}

export async function actionTypeAction(typeId: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveActionType(store, user, typeId, {
      code: text(form, "code"), title: text(form, "title"), instructions: text(form, "instructions"), days: text(form, "days"), mayRedirect: form.has("mayRedirect"), mayReturn: form.has("mayReturn"),
    }, text(form, "reason"));
    if (typeId) redirect(`${HERE}/workflow`);
    return "The action type was added.";
  });
}

export async function pathAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const saved = addPath(store, user, { code: text(form, "code"), title: text(form, "title"), description: text(form, "description") }, text(form, "reason"));
    redirect(`${HERE}/workflow?id=${saved}`);
  });
}

export async function stepAction(pathId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const who = text(form, "owner");
    const person = /^person:(\d+)$/.exec(who);
    addStep(store, user, pathId, { seq: text(form, "seq"), actionTypeId: id(form, "actionType"), ownerKind: person ? "person" : who, ownerId: person ? Number(person[1]) : null }, text(form, "reason"));
    return "The step was added.";
  });
}

export async function removeStepAction(stepId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    removeStep(store, user, stepId, text(form, "reason"));
    return "The step was taken out.";
  });
}

export async function companyAction(companyId: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveCompany(store, user, companyId, { name: text(form, "name"), address: text(form, "address"), phone: text(form, "phone"), email: text(form, "email") }, text(form, "reason"));
    if (companyId) redirect(`${HERE}/contacts`);
    return "The company was added.";
  });
}

export async function contactAction(contactId: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveContact(store, user, contactId, { companyId: id(form, "company"), name: text(form, "name"), phone: text(form, "phone"), email: text(form, "email") }, text(form, "reason"));
    if (contactId) redirect(`${HERE}/contacts`);
    return "The contact was added.";
  });
}
