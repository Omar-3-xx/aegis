import { cookies } from "next/headers";
import { sayIn, type Lang, type Say } from "@/lib/arabic";
import { hasArabic, type User } from "@/lib/users";

export const LANG_COOKIE = "aegis_lang";

/** GEN-16: an employee's own pages are in Arabic until they choose English; Quality, the administrators and the Inspector read English. */
export async function langOf(user: User): Promise<Lang> {
  if (!hasArabic(user)) return "en";
  return (await cookies()).get(LANG_COOKIE)?.value === "en" ? "en" : "ar";
}

/** The language of the person's pages, and the word that chooses between the two. */
export async function speakTo(user: User): Promise<{ lang: Lang; say: Say }> {
  const lang = await langOf(user);
  return { lang, say: sayIn(lang) };
}
