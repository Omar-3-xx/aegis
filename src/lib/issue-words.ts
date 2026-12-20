import type { IssueRow } from "./documents.ts";
import { draftSource } from "./pack.ts";
import { partsOf, type Part } from "./sop-check.ts";
import { approvedPaperText, latestSopText } from "./sop-text.ts";
import type { Db } from "./store/db.ts";

/**
 * The words of one issue, as wave 2 gives them to Claude (TR-23, TR-24, DC-30): its text part by part when it is written
 * in AEGIS, each part named as the paper numbers it (7.2, Appendix I); else the words of its PDF, as the search keeps
 * them (NV-06); else nothing, for a scan whose words are not read yet.
 */
export type IssueWords = { parts: Part[]; plain: null } | { parts: null; plain: string };

/** At most this much of a PDF's words is sent: a long manual is cut, and the screen says so. */
export const MAX_WORDS = 150_000;

function fileWords(db: Db, sha256: string | null): string | null {
  if (!sha256) return null;
  const row = db.prepare("SELECT content FROM file_texts WHERE sha256 = ?").get(sha256) as { content: string } | undefined;
  return row?.content.trim() ? row.content.slice(0, MAX_WORDS) : null;
}

export function issueWords(db: Db, issue: IssueRow): IssueWords | null {
  const final = issue.status === "approved" || issue.status === "effective" || issue.status === "obsolete";
  // An approved issue is read as the text its paper was made from, or else as its paper.
  const saved = final ? approvedPaperText(db, issue) : draftSource(db, issue) === "text" ? latestSopText(db, issue.id) : null;
  if (saved) {
    const parts = partsOf(saved.text);
    if (parts.length) return { parts, plain: null };
  }
  const plain = fileWords(db, final ? (issue.effective_sha256 ?? issue.file_sha256) : issue.file_sha256);
  return plain ? { parts: null, plain } : null;
}

/** The sections of the SOP template by the number the paper gives them (SOP_SECTIONS): the Procedure is 7. */
const NUMBERED: Record<string, string> = { Purpose: "1", Scope: "2", Abbreviations: "3", Definitions: "4", Responsibilities: "5", References: "8" };

/** A part's name as the paper prints it: "5 Responsibilities", "7.2 Receiving", "Appendix I: Checklist". */
export const printedName = (p: Part) => (NUMBERED[p.where] ? `${NUMBERED[p.where]} ${p.where}` : p.where);

/** The words as one text for Claude, each part under the name the paper prints. */
export function wordsText(w: IssueWords): string {
  return w.parts ? w.parts.map((p) => `## ${printedName(p)}\n${p.text}`).join("\n\n") : w.plain;
}

const norm = (s: string) => s.toLowerCase().replace(/^\s*(?:section|sections|part|step|القسم|البند)\s*/u, "").replace(/\s+/g, " ").trim();

/**
 * Whether "where the answer is" names a part the text has: a section number the paper gives (5, 7.2, or 7.2.3 inside
 * 7.2), or a part by its name (Purpose, Definitions, Appendix II). With the words of a PDF only, a number must be in
 * the words. Null when the text cannot tell (a PDF's words and no number to look for).
 */
export function placeIn(place: string, w: IssueWords): boolean | null {
  const p = norm(place);
  if (!p) return false;
  const number = p.match(/^(\d+(?:\.\d+)*)/)?.[1];
  if (!w.parts) {
    if (!number) return null;
    return new RegExp(`(?<![\\d.])${number.replace(/\./g, "\\.")}(?![\\d])`).test(w.plain);
  }
  return w.parts.some((part) => {
    const name = norm(printedName(part));
    const own = name.match(/^(\d+(?:\.\d+)*)/)?.[1];
    if (number) return !!own && (number === own || number.startsWith(`${own}.`) || (own.includes(".") && own.startsWith(`${number}.`)));
    const head = (own ? name.slice(own.length) : name).split(":")[0].trim();
    return !!head && (p === head || p.startsWith(`${head} `) || p.startsWith(`${head}:`) || p.startsWith(`${head},`) || p.startsWith(`${head}.`));
  });
}
