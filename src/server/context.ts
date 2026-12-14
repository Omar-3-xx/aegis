import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { runEffectiveSwitch } from "@/lib/documents";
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
export const ENROL_COOKIE = "aegis_enrol";

export function cookieBase() {
  return {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production" && process.env.AEGIS_INSECURE_COOKIES !== "1",
    path: "/",
  } as const;
}

/** The person signed in through both steps, or null. Read once per request. */
export const currentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? sessionUser(db(), token) : null;
});

/** The person half-way through signing in (password given, second factor still to come). */
export async function pendingUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? sessionUser(db(), token, Date.now(), "password") : null;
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
