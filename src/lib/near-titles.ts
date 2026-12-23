/**
 * DC-44: the documents whose title is near what somebody asks for, so that nobody asks for an SOP Sato already has. It reads
 * titles only, with no store behind it, so the page shows them while the person types and the server reads them again.
 */
const COMMON = new Set([
  "the", "and", "for", "with", "from", "how", "our", "all", "new", "sop", "sops", "sato", "pharma", "company", "procedure", "process", "policy", "manual", "form", "management", "handling", "control", "general", "work", "use",
  "using", "make", "made",
]);
const root = (word: string) => word.replace(/(ies|y)$/, "i").replace(/(ing|ed|es|s|e)$/, "");
const wordsOf = (title: string) => new Set((title.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []).filter((w) => !COMMON.has(w)).map(root).filter((w) => w.length > 2));

export type Titled = { code: string; title: string };

/** The nearest first: those that share the most words with it. Three are enough to look at. */
export function nearTitles<T extends Titled>(title: string, documents: readonly T[], most = 3): T[] {
  const mine = wordsOf(title);
  if (!mine.size) return [];
  return documents
    .map((d) => ({ d, n: [...wordsOf(d.title)].filter((w) => mine.has(w)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.d.code.localeCompare(b.d.code))
    .slice(0, most)
    .map((x) => x.d);
}
