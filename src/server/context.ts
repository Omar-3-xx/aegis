import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { runEffectiveSwitch } from "@/lib/effect-day";
import { PASS_MINUTES } from "@/lib/phoenix-entry";
import { prepareStore } from "@/lib/setup";
import { getDb, type Db } from "@/lib/store/db";
import { cairoDay } from "@/lib/time";
import { can, CAN, sessionUser, type User } from "@/lib/users";

/**
 * The server side of every screen: the store, the person signed in, and the role checks. Each check here is the
 * security boundary; hiding a link in the menu is only a courtesy (AC-07).
 */
const state = globalThis as { __aegisPrepared?: boolean; __aegisSwitchedOn?: string };

export function db(): Db {
  const store = getDb();
  if (!state.__aegisPrepared) {
    prepareStore(store);
    state.__aegisPrepared = true;
  }
  // DC-08: the effective-date switch runs with no one's action. The nightly job runs it too; this covers the
  // first visit of each Cairo day.
  const today = cairoDay();
  if (state.__aegisSwitchedOn !== today) {
    runEffectiveSwitch(store, today);
    state.__aegisSwitchedOn = today;
  }
  return store;
}

export const SESSION_COOKIE = "aegis_session";
export const SETUP_COOKIE = "aegis_setup";
export const SETUP_PATH = "/set-up";
const SETUP_MINUTES = 15;

export function cookieBase() {
  return {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production" && process.env.AEGIS_INSECURE_COOKIES !== "1",
    path: "/",
  } as const;
}

/** The person signed in, or null. Read once per request. */
export const currentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? sessionUser(db(), token) : null;
});

/**
 * Setting a password happens on two screens. Between them the HR id, the set-up code (still unspent: the domain
 * checks it again before writing) and, for a first authenticator, its new key wait in an HttpOnly cookie sent only
 * to the set-up screens, for 15 minutes.
 */
export type SetUpStarted = { hrId: string; code: string; secret?: string };

export async function writeSetUp(started: SetUpStarted) {
  const value = Buffer.from(JSON.stringify(started)).toString("base64url");
  (await cookies()).set(SETUP_COOKIE, value, { ...cookieBase(), path: SETUP_PATH, maxAge: SETUP_MINUTES * 60 });
}

export async function readSetUp(): Promise<SetUpStarted | null> {
  const value = (await cookies()).get(SETUP_COOKIE)?.value;
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as SetUpStarted;
    return typeof parsed.hrId === "string" && typeof parsed.code === "string" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * AC-17: the pass of a person who came from Phoenix to choose a password, for fifteen minutes. It is sent only to the page
 * where the password is chosen, no script can read it, and it signs nobody in.
 */
export const PHOENIX_COOKIE = "aegis_from_phoenix";
export const PHOENIX_PATH = "/set-up/phoenix";
export async function writePass(pass: string) {
  (await cookies()).set(PHOENIX_COOKIE, pass, { ...cookieBase(), path: PHOENIX_PATH, maxAge: PASS_MINUTES * 60 });
}
export async function readPass(): Promise<string | null> {
  return (await cookies()).get(PHOENIX_COOKIE)?.value ?? null;
}

export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  return user;
}

/** A screen that needs a role: anyone else is sent home. The domain functions check the role again. */
export async function requireCan(what: keyof typeof CAN): Promise<User> {
  const user = await requireUser();
  if (!can(user, what)) redirect("/");
  return user;
}

export async function requireAny(...what: (keyof typeof CAN)[]): Promise<User> {
  const user = await requireUser();
  if (!what.some((w) => can(user, w))) redirect("/");
  return user;
}
