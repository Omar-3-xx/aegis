import { AegisError } from "./audit.ts";
import { clip, fromClaude, noteAsked, withClaude, askJson, type Advice } from "./claude-advice.ts";
import { draftClip, draftJson, needClaude, noteDrafting, type Draft } from "./claude-draft.ts";
import { issueFor, issueName, journalOfIssue, missingToClear, type QualityIssue } from "./issue-manager.ts";
import { actionsOf, whyNotClose } from "./issue-workflow.ts";
import { knownNames, maskPeople } from "./name-match.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import type { User } from "./users.ts";

/**
 * IM-12: an issue caught up in a few lines, for whoever opens it, and its conclusion drafted when it is cleared (wave 2,
 * GEN-10). Only what the issue says is sent: its subject, details, actions and journal, with no one's name in them
 * (maskPeople) and never who wrote an entry, who it was passed to, or its company and contact.
 */

const SENT = 40_000;

function issueText(db: Db, i: QualityIssue): string {
  const names = knownNames(db);
  const m = (t: string | null | undefined) => maskPeople(String(t ?? ""), names).replace(/\s+/g, " ").trim();
  const actions = actionsOf(db, i.id).filter((a) => a.status !== "withdrawn");
  const journal = journalOfIssue(db, i.id).slice().reverse().map((e) => `- ${e.at.slice(0, 10)} ${m(e.comment)}${e.detail ? `: ${m(e.detail)}` : ""}`).join("\n");
  return [
    `Type: ${i.type}. Status: ${i.status}. Priority: ${i.priority}.${i.product ? ` Product: ${i.product}.` : ""}`,
    `Subject: ${m(i.subject)}`,
    `Details: ${m(i.details)}`,
    actions.length ? `Its actions:\n${actions.map((a) => `- ${m(a.title)} (${a.status}${a.due_on ? `, due ${a.due_on}` : ""})${a.result ? `: ${m(a.result)}` : ""}`).join("\n")}` : "",
    `Its journal, oldest first:\n${journal}`,
  ].filter(Boolean).join("\n\n").slice(-SENT);
}

const CATCH_RULES = `You catch a person up on one issue of Sato Pharma's quality management system, AEGIS, before they work on it. You are given the issue, its actions and its journal.

- "points" are at most five, each one plain sentence, under these headings ("where"): "Where it stands" (what the issue is about and how far it has come), "What was found or decided", "What is waiting" (an open action, a question unanswered, a date passed), and "What comes next" when the record shows it.
- Use only what is given. Never a person's name, and never a fact the record does not show. Write in the issue's own language.`;

const CATCH_SCHEMA = {
  type: "object",
  properties: { points: { type: "array", items: { type: "object", properties: { where: { type: "string" }, text: { type: "string" } }, required: ["where", "text"], additionalProperties: false } } },
  required: ["points"],
  additionalProperties: false,
} as const;

/** IM-12: the issue in a few lines, for anyone who may read it. */
export async function catchUp(db: Db, user: User, id: number, ask: Ask | null): Promise<Advice> {
  const i = issueFor(db, user, id);
  return withClaude(ask, [], async (a) => {
    noteAsked(db, user, "issue", issueName(i), `a summary of ${issueName(i)}`);
    const answer = await askJson<{ points?: { where?: string; text?: string }[] }>(a, { system: CATCH_RULES, schema: CATCH_SCHEMA, content: [{ type: "text", text: `<issue number="${issueName(i)}">\n${issueText(db, i)}\n</issue>` }] });
    return (answer.points ?? []).filter((p) => clip(p?.text, 400)).slice(0, 5).map((p) => fromClaude(clip(p.where, 60) || "The issue", clip(p.text, 400)));
  });
}

const CLEAR_RULES = `You draft the conclusion of an issue of Sato Pharma's quality management system, AEGIS, for the person who clears it. You are given the issue, its actions and its journal.

- "conclusion" says, in two to six plain sentences, what was found and done, and why the issue can be closed. Use only what is given; never a person's name, a date or a fact the record does not show. Write in the issue's own language.`;

const CLEAR_SCHEMA = { type: "object", properties: { conclusion: { type: "string" } }, required: ["conclusion"], additionalProperties: false } as const;

/** IM-12: the conclusion of an issue that may be cleared now, for the person who clears it. */
export async function draftIssueConclusion(db: Db, user: User, id: number, ask: Ask | null): Promise<Draft> {
  const i = issueFor(db, user, id);
  const no = whyNotClose(user, i);
  if (no) throw new AegisError(no);
  if (actionsOf(db, id).some((a) => a.status === "waiting" || a.status === "issued")) throw new AegisError("Its actions are still open, so it is not cleared yet.");
  if (missingToClear(db, i).length) throw new AegisError("Answer what it still asks for first.");
  const a = needClaude(ask);
  noteDrafting(db, user, "issue", issueName(i), `the conclusion of ${issueName(i)}`);
  const answer = await draftJson<{ conclusion?: string }>(a, { system: CLEAR_RULES, schema: CLEAR_SCHEMA, content: [{ type: "text", text: `<issue number="${issueName(i)}">\n${issueText(db, i)}\n</issue>` }] });
  const conclusion = draftClip(answer.conclusion, 2000);
  return { values: conclusion ? { conclusion } : {}, notes: [] };
}
