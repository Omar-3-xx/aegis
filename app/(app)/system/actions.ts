"use server";

import { recordEvent } from "@/lib/audit";
import { backup, restoreTest } from "@/lib/backup";
import { addDepartment, setParam, type ParamId } from "@/lib/settings";
import { dataDir } from "@/lib/store/db";
import { actorOf, assertCan } from "@/lib/users";
import { countOf } from "@/lib/words";
import { act, text, type ActState } from "@/server/act";

export async function backupAction(_: ActState): Promise<ActState> {
  return act(["/system", "/backup"], (store, user) => {
    assertCan(user, "runOperations");
    recordEvent(store, actorOf(user), { action: "Backup requested", entity: "backup", ref: "now", summary: `${user.name} asked for a backup now.` });
    const m = backup(store, dataDir());
    return `Backup ${m.name} written: ${countOf(m.files.length, "file")}, ${countOf(Object.values(m.counts).reduce((a, b) => a + b, 0), "record")}.`;
  });
}

export async function restoreTestAction(_: ActState): Promise<ActState> {
  return act(["/system", "/backup"], (store, user) => {
    assertCan(user, "runOperations");
    recordEvent(store, actorOf(user), { action: "Restore test requested", entity: "backup", ref: "now", summary: `${user.name} asked for a restore test now.` });
    const r = restoreTest(store, dataDir());
    return r.passed ? `Restore test passed on ${r.backupName}: ${r.detail}` : `Restore test FAILED on ${r.backupName}: ${r.detail}`;
  });
}

export async function paramAction(id: ParamId, _: ActState, form: FormData): Promise<ActState> {
  return act("/system", (store, user) => {
    setParam(store, user, id, text(form, "value"), text(form, "reason"));
    return `${id} changed.`;
  });
}

export async function departmentAction(_: ActState, form: FormData): Promise<ActState> {
  return act(["/system", "/documents/new"], (store, user) => {
    addDepartment(store, user, text(form, "code"), text(form, "name"), text(form, "reason"));
    return "Department added. Its code can be used for new documents now.";
  });
}
