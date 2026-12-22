import type { ReactNode } from "react";
import { arabicOf, type Lang } from "@/lib/arabic";

const ARABIC = /[\u0600-\u06ff]/;

/**
 * GEN-16: what AEGIS says of a piece of work, in the reader's language. In Arabic a sentence with no Arabic yet is shown as
 * it is; in English what an employee wrote in Arabic stands apart from the words around it, or the two would be mixed.
 */
export function told(lang: Lang, said: string): ReactNode {
  if (lang === "ar") return arabicOf(said) ?? <bdi lang="en">{said}</bdi>;
  const at = said.search(ARABIC);
  if (at < 0) return said;
  return (
    <>
      {said.slice(0, at)}
      <bdi lang="ar">{said.slice(at)}</bdi>
    </>
  );
}
