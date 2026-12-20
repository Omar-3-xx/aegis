import { AegisError } from "./audit.ts";
import { clip } from "./claude-advice.ts";
import { draftClip, draftJson, needClaude, noteDrafting, type Draft } from "./claude-draft.ts";
import { effectiveIssue, getDocumentById, getIssue, pad } from "./documents.ts";
import { issueWords, printedName, wordsText, type IssueWords } from "./issue-words.ts";
import type { Part } from "./sop-check.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import { can, type User } from "./users.ts";

/**
 * DC-30: the change summary drafted from the differences. AEGIS compares this issue's text with the Effective issue's,
 * part by part, and lists what was added, taken out or changed; Claude words one line for the change history from those
 * parts only, and says which changed parts the summary as saved leaves out. When either issue is a PDF and not written in
 * AEGIS, Claude compares their words itself and the screen says so. Nothing is saved: the author, or Document Control,
 * puts the line in their own box and corrects it with a reason as before (DC-20), and the audit trail says Claude drafted it.
 */

export type PartChange = { where: string; how: "added" | "taken out" | "changed"; before: string; after: string };

/** A part's place in the paper, so a renamed step is one change and not two: 7.2, Appendix II, or its name. */
const keyOf = (p: Part) => {
  const name = printedName(p);
  return name.match(/^(\d+(?:\.\d+)*)\s/)?.[1] ?? name.match(/^(Appendix [IVXL\d]+)/)?.[1] ?? name;
};
const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** What changed between two texts, part by part, in the order of the new text and then what was taken out. */
export function changesBetween(before: Part[], after: Part[]): PartChange[] {
  const old = new Map(before.map((p) => [keyOf(p), p]));
  const out: PartChange[] = [];
  const seen = new Set<string>();
  for (const p of after) {
    const k = keyOf(p);
    seen.add(k);
    const was = old.get(k);
    if (!was) out.push({ where: printedName(p), how: "added", before: "", after: p.text });
    else if (!same(was.text, p.text)) out.push({ where: printedName(p), how: "changed", before: was.text, after: p.text });
  }
  for (const p of before) if (!seen.has(keyOf(p))) out.push({ where: printedName(p), how: "taken out", before: p.text, after: "" });
  return out;
}

const RULES = `You write the change summary of a new issue of a controlled document of Sato Pharma's quality management system, AEGIS: its one line in the document's change history, as "Adds …; changes …; removes …". You are given what changed since the issue in force.

- "line" says, in under 300 characters, what this issue changes for the person who follows the document: name each changed section by its number or name and what changed in it. Never "minor changes", "updated", "general review" or "editorial" alone; never reasons, people or dates you are not given.
- "left_out" lists each changed section that the summary as saved does not mention, by its name as given, with one short sentence on what changed there. When there is no summary yet, or it mentions everything, it is empty.
- Write in the document's own language. Say only what the changes show.`;

const SCHEMA = {
  type: "object",
  properties: {
    line: { type: "string" },
    left_out: { type: "array", items: { type: "object", properties: { part: { type: "string" }, text: { type: "string" } }, required: ["part", "text"], additionalProperties: false } },
  },
  required: ["line", "left_out"],
  additionalProperties: false,
} as const;

const PART_CHARS = 6000;

/** DC-30: Claude's line for the change history of an issue being written, and what the saved line leaves out. */
export async function draftSummary(db: Db, user: User, issueId: number, ask: Ask | null): Promise<Draft> {
  const issue = getIssue(db, issueId);
  if (!issue) throw new AegisError("Unknown issue.");
  if (!(can(user, "manageDocuments") || user.id === issue.author_id)) throw new AegisError("Only Document Control or the author drafts the change summary.");
  if (issue.status !== "draft" && issue.status !== "in_review") throw new AegisError("An approved issue is locked. Any correction needs a new issue.");
  const doc = getDocumentById(db, issue.document_id)!;
  const current = effectiveIssue(db, doc.id);
  // Only a draft or an issue in review gets here, so it is never the Effective issue itself.
  if (!current) throw new AegisError(`${doc.code} has no Effective issue to compare with, so its line is the first issue's.`);
  const now = issueWords(db, issue);
  if (!now) throw new AegisError("Save the text, or attach the PDF, first: the draft is made from what is saved.");
  const then = issueWords(db, current);
  if (!then) throw new AegisError(`AEGIS does not have the words of issue ${pad(current.issue_no, 2)}: its PDF is a scan. Write the line yourself.`);
  const byParts = !!(now.parts && then.parts);
  const changes = byParts ? changesBetween(then.parts!, now.parts!) : [];
  if (byParts && !changes.length) return { values: {}, notes: [`The text of issue ${pad(issue.issue_no, 2)} is the same as issue ${pad(current.issue_no, 2)}, part by part: there is no change to summarise.`] };
  const a = needClaude(ask);
  noteDrafting(db, user, "document", doc.code, `the change summary of ${doc.code} issue ${pad(issue.issue_no, 2)}`);
  const what = byParts
    ? changes.map((c) => `<change section="${c.where}" how="${c.how}">\n${c.before ? `<before>\n${c.before.slice(0, PART_CHARS)}\n</before>\n` : ""}${c.after ? `<after>\n${c.after.slice(0, PART_CHARS)}\n</after>\n` : ""}</change>`).join("\n")
    : `<in_force issue="${pad(current.issue_no, 2)}">\n${wordsText(then as IssueWords)}\n</in_force>\n<new issue="${pad(issue.issue_no, 2)}">\n${wordsText(now)}\n</new>\nFind what changed between them yourself.`;
  const answer = await draftJson<{ line?: string; left_out?: { part?: string; text?: string }[] }>(a, {
    system: RULES,
    schema: SCHEMA,
    content: [{ type: "text", text: `<document code="${doc.code}" title="${doc.title}">\n${what}\n</document>\n\n<summary_as_saved>\n${issue.change_summary}\n</summary_as_saved>` }],
  });
  const line = draftClip(answer.line, 500).replace(/\s+/g, " ");
  const names = new Set(changes.map((c) => c.where.toLowerCase()));
  const leftOut = (answer.left_out ?? [])
    .map((x) => ({ part: clip(x?.part, 120), text: clip(x?.text, 300) }))
    .filter((x) => x.part && x.text && (!byParts || names.has(x.part.toLowerCase())))
    .slice(0, 12);
  return {
    values: line ? { summary: line } : {},
    notes: [
      byParts
        ? `AEGIS compared issue ${pad(issue.issue_no, 2)} with issue ${pad(current.issue_no, 2)}, part by part: ${changes.map((c) => `${c.where} ${c.how}`).join("; ")}.`
        : `Issue ${pad(issue.issue_no, 2)} or issue ${pad(current.issue_no, 2)} is a PDF, not written in AEGIS, so Claude compared their words itself: check the line against both.`,
      ...leftOut.map((x) => `The summary as saved leaves out ${x.part}: ${x.text}`),
    ],
  };
}
