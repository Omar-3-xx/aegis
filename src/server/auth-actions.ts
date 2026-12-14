"use server";

import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { AegisError } from "@/lib/audit";
import { publicMessage } from "@/lib/errors";
import {
  checkSecondFactor, completeSignIn, createSession, endSession, finishEnrolment, setPasswordWithCode, signIn, startEnrolment, upgradeSession,
} from "@/lib/users";
import type { ActState } from "./act";
import { text } from "./act";
import { cookieBase, db, ENROL_COOKIE, pendingUser, SESSION_COOKIE } from "./context";

function refusal(error: unknown): ActState {
  unstable_rethrow(error);
  return { ok: false, message: publicMessage(error), at: Date.now() };
}

/** AC-03 to AC-05: the password step. A privileged role goes on to its authenticator code. */
export async function signInAction(_: ActState, form: FormData): Promise<ActState> {
  try {
    const store = db();
    const result = await signIn(store, text(form, "login"), text(form, "password"));
    if (!result.ok) return { ok: false, message: result.message, at: Date.now() };
    const jar = await cookies();
    const stage = result.secondFactor === "none" ? "full" : "password";
    jar.set(SESSION_COOKIE, createSession(store, result.user.id, stage), cookieBase());
    if (result.secondFactor === "none") redirect("/");
    if (result.secondFactor === "enrol") {
      jar.set(ENROL_COOKIE, startEnrolment(), { ...cookieBase(), path: "/sign-in", maxAge: 15 * 60 });
      redirect("/sign-in/enrol");
    }
    redirect("/sign-in/code");
  } catch (error) {
    return refusal(error);
  }
}

export async function codeAction(_: ActState, form: FormData): Promise<ActState> {
  try {
    const user = await pendingUser();
    if (!user) redirect("/sign-in");
    const store = db();
    if (!checkSecondFactor(store, user, text(form, "code").replace(/\s/g, ""))) throw new AegisError("That code is not right, or it was already used. Wait for the next code.");
    const token = (await cookies()).get(SESSION_COOKIE)!.value;
    upgradeSession(store, token);
    completeSignIn(store, user);
    redirect("/");
  } catch (error) {
    return refusal(error);
  }
}

export async function enrolAction(_: ActState, form: FormData): Promise<ActState> {
  try {
    const user = await pendingUser();
    if (!user) redirect("/sign-in");
    const jar = await cookies();
    const secret = jar.get(ENROL_COOKIE)?.value;
    if (!secret) throw new AegisError("The set-up took too long. Please sign in again.");
    const store = db();
    if (!finishEnrolment(store, user, secret, text(form, "code").replace(/\s/g, ""))) throw new AegisError("That code is not right. Check the time on your phone and try the next code.");
    upgradeSession(store, jar.get(SESSION_COOKIE)!.value);
    completeSignIn(store, user);
    jar.delete({ name: ENROL_COOKIE, path: "/sign-in" });
    redirect("/");
  } catch (error) {
    return refusal(error);
  }
}

/** AC-03: a new password, chosen by the person with the one-time set-up code an administrator gave them. */
export async function setUpAction(_: ActState, form: FormData): Promise<ActState> {
  try {
    const password = text(form, "password");
    if (password !== text(form, "again")) throw new AegisError("The two passwords are not the same.");
    await setPasswordWithCode(db(), text(form, "hrId"), text(form, "code").trim(), password);
    redirect("/sign-in?ready=1");
  } catch (error) {
    return refusal(error);
  }
}

export async function signOutAction() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) endSession(db(), token);
  jar.delete(SESSION_COOKIE);
  redirect("/sign-in");
}
