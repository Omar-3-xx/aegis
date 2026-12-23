"use server";

import { AegisError, requireReason, recordEvent } from "@/lib/audit";
import {
  actorOf, assertCan, changeJobTitle, changeLineManager, createUser, disableUser, enableUser, getUser, grantRole, issueSetupCode, resetSecondFactor, revokeRole, unlockUser,
  type Role,
} from "@/lib/users";
import { act, text, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";

const pages = (userId?: number) => ["/people", ...(userId ? [`/people/${userId}`] : [])];

export async function createPersonAction(_: ActState, form: FormData): Promise<ActState> {
  return act(pages(), (store, user) => {
    assertCan(user, "manageUsers");
    const person = createUser(store, actorOf(user), {
      hrId: text(form, "hrId"),
      name: text(form, "name"),
      email: text(form, "email") || null,
      jobTitle: text(form, "jobTitle"),
      department: text(form, "department") || null,
      managerHrId: text(form, "manager") || null,
    }, text(form, "reason"));
    return `Account created for ${person.name}. Give them a set-up code from their page.`;
  });
}

export async function jobTitleAction(userId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(userId), (store, user) => {
    changeJobTitle(store, user, userId, text(form, "jobTitle"), text(form, "reason"));
    return "Job title changed.";
  });
}

export async function lineManagerAction(userId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(userId), (store, user) => {
    changeLineManager(store, user, userId, text(form, "manager"), text(form, "reason"));
    return "Line manager changed.";
  });
}

export async function grantAction(userId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(userId), (store, user) => {
    grantRole(store, user, userId, text(form, "role") as Role, text(form, "reason"));
    return getUser(store, userId)?.has_password ? "Role given." : "Role given. They have no password now: give them a set-up code in person.";
  });
}

export async function revokeAction(userId: number, role: Role, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(userId), (store, user) => {
    revokeRole(store, user, userId, role, text(form, "reason"));
    return "Role removed.";
  });
}

export async function setupCodeAction(userId: number, _: ActState): Promise<ActState> {
  return act(pages(userId), (store, user) => {
    const code = issueSetupCode(store, user, userId);
    const person = getUser(store, userId)!;
    return `Set-up code for ${person.name}: ${code}. Give it to them in person. It works once, within 72 hours, and is not shown again.`;
  });
}

export async function resetSecondFactorAction(userId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(userId), (store, user) => {
    resetSecondFactor(store, user, userId, text(form, "reason"));
    return "Ended. Another System Administrator gives them a set-up code in person: they set a new password and a new authenticator with it.";
  });
}

export async function unlockAction(userId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(userId), (store, user) => {
    unlockUser(store, user, userId, text(form, "reason"));
    return "Unlocked.";
  });
}

export async function disableAction(userId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(userId), (store, user) => {
    assertCan(user, "manageUsers");
    if (userId === user.id) throw new AegisError("You cannot disable your own account.");
    disableUser(store, actorOf(user), userId, null, requireReason(text(form, "reason")));
    return "Account disabled. Its records stay, attributed to the person.";
  });
}

export async function enableAction(userId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(pages(userId), (store, user) => {
    enableUser(store, user, userId, text(form, "reason"));
    return "Account enabled.";
  });
}

export async function recordAccessReportPrint() {
  const user = await currentUser();
  if (!user) return;
  recordEvent(db(), actorOf(user), { action: "List printed", entity: "report", ref: "user access report", summary: `${user.name} printed the user access report.` });
}

