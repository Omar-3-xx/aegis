"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { cookieBase, currentUser } from "./context";
import { LANG_COOKIE } from "./lang";

/** GEN-16: the one button that turns the person's pages into the other language, kept on this device for a year. */
export async function languageAction(form: FormData) {
  if (!(await currentUser())) return;
  (await cookies()).set(LANG_COOKIE, form.get("lang") === "en" ? "en" : "ar", { ...cookieBase(), maxAge: 31_536_000 });
  revalidatePath("/", "layout");
}
