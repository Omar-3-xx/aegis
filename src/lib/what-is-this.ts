import { clip } from "./claude-advice.ts";
import { draftClip, draftJson, needClaude, noteDrafting } from "./claude-draft.ts";
import { AegisError } from "./audit.ts";
import { knownNames, maskPeople } from "./name-match.ts";
import { isWaiting, reportFor, wordsOf } from "./report.ts";
import { WAY_SAID } from "./report-sort.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import type { Way } from "./store/report-schema.ts";
import { assertCan, type User } from "./users.ts";

/**
 * GEN-12: "What is this?" on the page Quality sorts a report on. Claude reads what the person wrote and says what it looks
 * like, why, and a short title. Nothing is saved: Quality chooses, and the title stays marked as Claude's until they change
 * it. Whether somebody was hurt was asked of the person themself, before Claude, and never waits for it.
 */
const MEANS: Record<Exclude<Way, "joined">, string> = {
  complaint: "a patient, doctor, pharmacy or distributor says a product is defective or not as it should be, or harmed somebody",
  deviation: "something departed from an approved procedure, specification or condition in Sato's own work",
  nonconformance: "a product or a delivery received or held fails a requirement: damaged, mislabelled, outside its storage condition, short",
  answer: "none of these: a question, a wish, or something that needs only an answer",
};
type Guess = keyof typeof MEANS;
const WAYS = Object.keys(MEANS) as Guess[];

export type WhatItIs = { way: Guess | null; name: string; why: string; title: string; safety: boolean };

const RULES = `You help Quality at Sato Pharma, a pharmaceutical company, decide what a report from a member of staff is. You are given the person's own words, and the ways it can go, each with what it is for.

- "way" is the key of the one way that fits, from those given. "why" says in one plain English sentence why.
- "title" is a short English title for the record, under 120 characters: what happened, to what. Never a person's name.
- "safety" is true when the words say or suggest that a patient had a side effect or was harmed.`;

export async function whatIsThis(db: Db, user: User, number: string, ask: Ask | null): Promise<WhatItIs> {
  assertCan(user, "manageIssues");
  const p = reportFor(db, user, number);
  if (!isWaiting(db, p.id)) throw new AegisError(`${p.number} is already sorted.`);
  const text = draftClip(wordsOf(db, p), 4000);
  const a = needClaude(ask);
  noteDrafting(db, user, "report", p.number, "what it is, and its title");
  const answer = await draftJson<{ way?: string; why?: string; title?: string; safety?: boolean }>(a, {
    system: RULES,
    schema: {
      type: "object",
      properties: { way: { type: "string", enum: WAYS }, why: { type: "string" }, title: { type: "string" }, safety: { type: "boolean" } },
      required: ["way", "why", "title", "safety"],
      additionalProperties: false,
    },
    content: [{ type: "text", text: `<ways>\n${WAYS.map((k) => `- ${k}: ${MEANS[k]}`).join("\n")}\n</ways>\n\n<what_happened>\n${maskPeople(text, knownNames(db))}\n</what_happened>${p.product ? `\n\n<product>\n${clip(p.product, 200)}\n</product>` : ""}` }],
  });
  const way = WAYS.includes(answer.way as Guess) ? (answer.way as Guess) : null;
  return { way, name: way ? WAY_SAID[way].name : "", why: way ? clip(answer.why, 300) : "", title: clip(answer.title, 120), safety: !!answer.safety };
}
