"use server";

import { cookies } from "next/headers";
import { AegisError } from "@/lib/audit";
import { changeOwnPassword } from "@/lib/users";
import { act, text, type ActState } from "@/server/act";
import { SESSION_COOKIE } from "@/server/context";

/** AC-03: a person changes their own password. This session goes on; every other one of theirs ends. */
export async function changePasswordAction(_: ActState, form: FormData): Promise<ActState> {
  return act("/account", async (store, user) => {
    const next = text(form, "password");
    if (next !== text(form, "again")) throw new AegisError("The two new passwords are not the same.");
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    await changeOwnPassword(store, user, text(form, "current"), next, token);
    return "Your password was changed. Every other session of yours was ended; this one goes on.";
  });
}
