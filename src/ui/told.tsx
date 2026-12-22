import type { ReactNode } from "react";
import { arabicOf, type Lang } from "@/lib/arabic";
import type { TodoItem } from "@/lib/todo";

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

/** The name of a line of the list: what AEGIS tells is in the reader's language, and what a person called something stays as they wrote it. */
export const titleOf = (lang: Lang, item: Pick<TodoItem, "group" | "title">): ReactNode => (item.group === "notifications" ? told(lang, item.title) : <bdi>{item.title}</bdi>);
