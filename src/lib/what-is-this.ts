import { AegisError } from "./audit.ts";
import { clip } from "./claude-advice.ts";
import { draftClip, draftJson, needClaude, noteDrafting } from "./claude-draft.ts";
import { harmSaid } from "./harm-words.ts";
import { startsFor } from "./home.ts";
import { knownNames, maskPeople } from "./name-match.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import type { User } from "./users.ts";

/**
 * GEN-12: "What is this?" on Home. A person says in their own words what happened, and Claude says which log it
 * belongs in, why, and a short title. AEGIS offers only the logs this person may start; a pick of Claude's that is not
 * one of them is dropped. Nothing is saved or reported: the person chooses, and the words go to that log's own form,
 * their words unchanged as its details and the title marked as Claude's until they change it. A side effect or harm to
 * a patient is said first, by AEGIS itself, whether or not Claude is there: it goes to Pharmacovigilance at once.
 */

export const LOGS = {
  deviation: { href: "/navigator/deviations/new", name: "a deviation", means: "something departed from an approved procedure, specification or condition in Sato's own work, or at a supplier" },
  complaint: { href: "/navigator/complaints/new", name: "a complaint", means: "a patient, doctor, pharmacy or distributor says a product is defective or not as it should be" },
  nonconformance: { href: "/navigator/nonconformance/new", name: "a non-conformance", means: "a product or a delivery received or held fails a requirement: damaged, mislabelled, outside its storage condition, short" },
  change: { href: "/navigator/change-control/new", name: "a change", means: "someone wants something done differently from now on: a process, a supplier, a system, a document, the premises" },
  issue: { href: "/navigator/issues/new", name: "a problem in the Issue Manager", means: "a finding or a problem that fits none of the logs above" },
} as const;
export type Log = keyof typeof LOGS;

/** Where it may go, the one that fits first; the title Claude gave it; the person's own words, to carry to the form. */
export type WhatItIs = { choices: { href: string; name: string }[]; why: string; title: string; details: string; safety: boolean };

const RULES = `You help a person at Sato Pharma, a pharmaceutical company, choose where to record something that happened, in AEGIS, its quality management system. You are given their own words and the logs they may use, each with what it is for.

- "log" is the key of the one log it belongs in, from those given. "why" says in one plain sentence why, in the person's own language.
- "others" are the keys of other logs it may also need (a complaint about a defect may need a deviation too), only when the words show it.
- "title" is a short title for the record, under 120 characters, in the person's own words where possible: what happened, to what. Never a person's name.
- "safety" is true when the words say or suggest that a patient had a side effect or was harmed.`;

/** GEN-12: which log a person's own words belong in, among those they may start. */
export async function whatIsThis(db: Db, user: User, words: string, ask: Ask | null): Promise<WhatItIs> {
  const text = draftClip(words, 4000);
  if (text.length < 15) throw new AegisError("Say in a sentence or two what happened: what, where, and to what.");
  const starts = startsFor(db, user);
  const may = new Set([...starts.report, ...starts.quality].map((s) => s.href));
  const logs = (Object.keys(LOGS) as Log[]).filter((k) => may.has(LOGS[k].href));
  if (!logs.length) throw new AegisError("You may not report into any log. Tell Quality what happened.");
  const safety = harmSaid(text);
  const a = needClaude(ask);
  noteDrafting(db, user, "home", user.hr_id, "where to record what they described, and its title");
  const answer = await draftJson<{ log?: string; why?: string; title?: string; others?: string[]; safety?: boolean }>(a, {
    system: RULES,
    schema: {
      type: "object",
      properties: { log: { type: "string", enum: logs }, why: { type: "string" }, title: { type: "string" }, others: { type: "array", items: { type: "string", enum: logs } }, safety: { type: "boolean" } },
      required: ["log", "why", "title", "others", "safety"],
      additionalProperties: false,
    },
    content: [{ type: "text", text: `<logs>\n${logs.map((k) => `- ${k}: ${LOGS[k].means}`).join("\n")}\n</logs>\n\n<what_happened>\n${maskPeople(text, knownNames(db))}\n</what_happened>` }],
  });
  const log = logs.includes(answer.log as Log) ? (answer.log as Log) : null;
  const others = (answer.others ?? []).filter((k): k is Log => logs.includes(k as Log) && k !== log).slice(0, 2);
  return {
    choices: (log ? [log, ...others] : []).map((k) => ({ href: LOGS[k].href, name: LOGS[k].name })),
    why: log ? clip(answer.why, 300) : "",
    title: clip(answer.title, 120),
    details: text,
    safety: safety || !!answer.safety,
  };
}
