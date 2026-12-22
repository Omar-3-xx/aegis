"use server";

import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { arabicOf } from "@/lib/arabic";
import { AegisError } from "@/lib/audit";
import { publicMessage } from "@/lib/errors";
import { ENDED, enterFromPhoenix, holderOfPass, setPasswordFromPhoenix } from "@/lib/phoenix-entry";
import { checkSetupCode, createSession, endSession, setPasswordWithCode, signIn, startEnrolment } from "@/lib/users";
import type { ActState } from "./act";
import { text } from "./act";
import { afterSignIn } from "./sign-in-first";
import { cookieBase, db, PHOENIX_COOKIE, PHOENIX_PATH, readPass, readSetUp, SESSION_COOKIE, SETUP_COOKIE, SETUP_PATH, writePass, writeSetUp } from "./context";
import { langOf } from "./lang";

function refusal(error: unknown): ActState {
  unstable_rethrow(error);
  return { ok: false, message: publicMessage(error), at: Date.now() };
}

/**
 * AC-03 and AC-05: sign-in is the password, for every role. The authenticator code of a privileged role is asked
 * when a password is set (AC-04, owner's decision of 14 December 2026), never here.
 */
export async function signInAction(_: ActState, form: FormData): Promise<ActState> {
  try {
    const store = db();
    const result = await signIn(store, text(form, "login"), text(form, "password"));
    if (!result.ok) return { ok: false, message: result.message, at: Date.now() };
    (await cookies()).set(SESSION_COOKIE, createSession(store, result.user.id, "full"), cookieBase());
    // PC-04: a person who scanned a printed copy goes on to it; AC-06: one whose session ended on a file, back to it.
    redirect(afterSignIn(text(form, "copy"), text(form, "open")));
  } catch (error) {
    return refusal(error);
  }
}

/**
 * Setting a password, first half: the HR id and the one-time set-up code are checked (not spent) and kept in a
 * short-lived cookie for the second half. A privileged role with no authenticator yet is given a new key here.
 */
export async function setUpStartAction(_: ActState, form: FormData): Promise<ActState> {
  try {
    const hrId = text(form, "hrId").trim();
    const code = text(form, "code").trim();
    const { secondFactor } = checkSetupCode(db(), hrId, code);
    await writeSetUp({ hrId, code, secret: secondFactor === "enrol" ? startEnrolment() : undefined });
    redirect(`${SETUP_PATH}/password`);
  } catch (error) {
    return refusal(error);
  }
}

/** Setting a password, second half (AC-03, AC-04): the new password, and for a privileged role its authenticator code. */
export async function setUpAction(_: ActState, form: FormData): Promise<ActState> {
  try {
    const started = await readSetUp();
    if (!started) throw new AegisError("The set-up took too long. Please enter your HR id and set-up code again.");
    const password = text(form, "password");
    if (password !== text(form, "again")) throw new AegisError("The two passwords are not the same.");
    const authCode = text(form, "authCode").replace(/\s/g, "");
    await setPasswordWithCode(db(), started.hrId, started.code, password, Date.now(), authCode ? { code: authCode, secret: started.secret } : undefined);
    (await cookies()).delete({ name: SETUP_COOKIE, path: SETUP_PATH });
    redirect("/sign-in?ready=1");
  } catch (error) {
    return refusal(error);
  }
}

/** Why a page did not open, in both languages: nobody is signed in there, so nobody's own language is known. */
export type NotOpened = { message: string; ar: string };

/** AC-17: the ticket Phoenix signed is spent, and the page of the password opens. Nobody is signed in by it. */
export async function fromPhoenixAction(ticket: string): Promise<NotOpened> {
  try {
    const { pass } = enterFromPhoenix(db(), typeof ticket === "string" ? ticket : "");
    await writePass(pass);
    redirect(`${PHOENIX_PATH}/password`);
  } catch (error) {
    unstable_rethrow(error);
    const message = publicMessage(error);
    return { message, ar: arabicOf(message) ?? arabicOf(ENDED)! };
  }
}

/** AC-17: the password chosen from Phoenix. It signs nobody in: the person types it once at sign-in, and knows that it is theirs. */
export async function phoenixPasswordAction(_: ActState, form: FormData): Promise<ActState> {
  const pass = await readPass();
  const store = db();
  const holder = pass ? holderOfPass(store, pass) : null;
  const say = holder && (await langOf(holder.user)) === "ar" ? (said: string) => arabicOf(said) ?? said : (said: string) => said;
  try {
    if (!pass) throw new AegisError(ENDED);
    const password = text(form, "password");
    if (password !== text(form, "again")) throw new AegisError("The two passwords are not the same.");
    await setPasswordFromPhoenix(store, pass, password);
    const jar = await cookies();
    jar.delete({ name: PHOENIX_COOKIE, path: PHOENIX_PATH });
    // Whoever was signed in on this browser before is not mistaken for this person.
    jar.delete(SESSION_COOKIE);
    redirect("/sign-in?ready=1");
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false, message: say(publicMessage(error)), at: Date.now() };
  }
}

export async function signOutAction() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) endSession(db(), token);
  jar.delete(SESSION_COOKIE);
  redirect("/sign-in");
}
