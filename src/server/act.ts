import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { publicMessage } from "@/lib/errors";
import type { Db } from "@/lib/store/db";
import type { User } from "@/lib/users";
import { currentUser, db } from "./context";

/** What a form shows after its action: a plain sentence, good or bad (NF-05). */
export type ActState = { ok: boolean; message: string; at: number } | null;

/**
 * Runs one change for the person signed in. The domain function does the work and every check; a refusal comes
 * back as its own sentence, anything else as a sentence that reveals nothing.
 */
export async function act(paths: string | string[], work: (db: Db, user: User) => string | Promise<string>): Promise<ActState> {
  try {
    const user = await currentUser();
    if (!user) redirect("/sign-in");
    const message = await work(db(), user);
    for (const path of Array.isArray(paths) ? paths : [paths]) path.includes("[") ? revalidatePath(path, "page") : revalidatePath(path);
    // The Navigator around every screen counts what waits and lists the shortcuts: it is read again after any change.
    revalidatePath("/", "layout");
    return { ok: true, message, at: Date.now() };
  } catch (error) {
    revalidatePath("/", "layout"); // a change that moves on to another screen leaves through here
    unstable_rethrow(error);
    return { ok: false, message: publicMessage(error), at: Date.now() };
  }
}

export function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export function id(form: FormData, name: string): number {
  const value = Number(text(form, name));
  return Number.isInteger(value) && value > 0 ? value : 0;
}

export function upload(form: FormData, name: string): File | null {
  const value = form.get(name);
  return value instanceof File && value.size > 0 ? value : null;
}
