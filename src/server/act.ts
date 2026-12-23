import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { arabicOf } from "@/lib/arabic";
import { publicMessage } from "@/lib/errors";
import type { Db } from "@/lib/store/db";
import type { User } from "@/lib/users";
import { currentUser, db } from "./context";
import { langOf } from "./lang";

/** What a form shows after its action: a plain sentence, good or bad (NF-05). */
export type ActState = { ok: boolean; message: string; at: number } | null;

/**
 * Runs one change for the person signed in. The domain function does the work and every check; a refusal comes
 * back as its own sentence, anything else as a sentence that reveals nothing.
 */
export async function act(paths: string | string[], work: (db: Db, user: User) => string | Promise<string>): Promise<ActState> {
  // GEN-16: the answer comes in the language of the person's pages; a sentence with no Arabic is shown as it is.
  let say = (said: string) => said;
  try {
    const user = await currentUser();
    if (!user) redirect("/sign-in");
    if ((await langOf(user)) === "ar") say = (said) => arabicOf(said) ?? said;
    const message = await work(db(), user);
    for (const path of Array.isArray(paths) ? paths : [paths]) path.includes("[") ? revalidatePath(path, "page") : revalidatePath(path);
    // The frame of the Navigator counts what waits and lists the shortcuts: it is read again after any change.
    revalidatePath("/", "layout");
    return { ok: true, message: say(message), at: Date.now() };
  } catch (error) {
    revalidatePath("/", "layout"); // a change that moves on to another screen leaves through here
    unstable_rethrow(error);
    return { ok: false, message: say(publicMessage(error)), at: Date.now() };
  }
}

export function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

/** CA-02: the CAPAs that were shown as looking like the one a form may open. */
export const alike = (form: FormData) => text(form, "alike").split(" ").filter(Boolean);

export function id(form: FormData, name: string): number {
  const value = Number(text(form, name));
  return Number.isInteger(value) && value > 0 ? value : 0;
}

export function upload(form: FormData, name: string): File | null {
  const value = form.get(name);
  return value instanceof File && value.size > 0 ? value : null;
}
