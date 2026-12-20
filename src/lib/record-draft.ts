import { AegisError } from "./audit.ts";
import { capaOf, CATEGORIES, plansOf } from "./capa.ts";
import { draftClip, draftJson, needClaude, noteDrafting, type Draft } from "./claude-draft.ts";
import { closeMissing, complaintLine, FINDINGS, FINDING_KEYS, RECALLING } from "./complaint.ts";
import { CAUSES, CLASSES, dvLine, INVESTIGATION, INVESTIGATION_KEYS, mayInvestigate, TYPES } from "./deviation.ts";
import { mayWrite } from "./issue-manager.ts";
import { maskPeople, namesFor } from "./name-match.ts";
import { ncLine } from "./nonconformance.ts";
import { actionsOfRecord, ACTION_KINDS, approverOf, isEnded, journalOfRecord, openRecordFor, recordFor, type Kind, type QaRecord } from "./quality-record.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import type { User } from "./users.ts";

/**
 * Wave 2 (GEN-10) on the quality records: DV-13, the structure of a root-cause analysis for a deviation's Part C; and
 * GEN-11, the conclusion of a deviation, complaint, nonconformance report or CAPA at its closure, and the answer to the
 * complainant. Claude drafts only from what the record already says, with every person AEGIS knows, and the
 * complainant, taken out first (maskPeople); a complaint's own words, its complainant and its safety detail are never
 * sent. The approver reads, corrects and signs, as before: the draft goes only into their own empty box.
 */

const SENT = 40_000;
const kept = (db: Db, complainant?: string | null) => {
  const names = namesFor(db, complainant);
  return (text: string | null | undefined) => maskPeople(String(text ?? ""), names);
};

/** What happened on a record, oldest first: each journal entry's comment and detail, people taken out. */
function journalText(db: Db, r: QaRecord, mask: (t: string) => string): string {
  return journalOfRecord(db, r.id)
    .slice()
    .reverse()
    .map((e) => `- ${e.comment}${e.detail ? `: ${mask(e.detail).replace(/\s+/g, " ").trim()}` : ""}`)
    .join("\n")
    .slice(-SENT);
}

// ── DV-13: the root-cause structure ──

const CAUSE_RULES = `You help the lead of a deviation investigation at Sato Pharma, a pharmaceutical company, to structure the search for the root cause. You are given what was reported (Part A) and how it was classified. You do NOT know the root cause and you never guess it: you write the questions the lead must answer from the evidence.

- "first_why" is the first question of a five-whys: "Why did …?", about the problem as reported, in one sentence.
- "branches" is a cause-and-effect (Ishikawa) diagram over the six categories AEGIS trends: people, procedure, product, equipment, environment, supplier. For each category that could bear on this deviation, give two or three short questions that point at evidence the lead can check (a record, a log, a training file, a reading, a person to ask by role). Leave out a category that cannot bear on it.
- Never an answer, a cause, a person's name, a date or a number you are not given. "Human error" is never a cause on its own: ask why the error was possible.
- Write in the report's own language.`;

const CAUSE_SCHEMA = {
  type: "object",
  properties: {
    first_why: { type: "string" },
    branches: { type: "array", items: { type: "object", properties: { category: { type: "string", enum: Object.keys(CAUSES) }, questions: { type: "array", items: { type: "string" } } }, required: ["category", "questions"], additionalProperties: false } },
  },
  required: ["first_why", "branches"],
  additionalProperties: false,
} as const;

/** DV-13: the questions of a five-whys and a cause-and-effect diagram, drafted into "How it was investigated". */
export async function draftRootCause(db: Db, user: User, id: number, ask: Ask | null): Promise<Draft> {
  const r = openRecordFor(db, user, "deviation", id);
  const line = dvLine(db, r);
  if (!mayInvestigate(user, line)) throw new AegisError("The investigation is written by its lead, its owner, Quality, Toll Manufacturing and pharmacovigilance.");
  if (line.dev.planned) throw new AegisError("A planned deviation is approved, not investigated.");
  if (!line.class) throw new AegisError("It is classified first, so that the investigation is in proportion to its risk.");
  if (line.step("report")) throw new AegisError("The investigation is finished, so it is locked.");
  const a = needClaude(ask);
  const mask = kept(db);
  const d = line.dev;
  const report = [
    `Title: ${mask(r.title)}`,
    `What happened: ${mask(r.details)}`,
    `Kind: ${TYPES[d.type]}`,
    d.against ? `What it departs from: ${mask(d.against)}` : "",
    d.immediate ? `What was done at once: ${mask(d.immediate)}` : "",
    d.condition ? `The condition: ${mask(d.condition)}` : "",
    `Class: ${CLASSES[line.class.class]}. ${mask(line.class.reason)}${line.class.impact ? ` Impact: ${mask(line.class.impact)}` : ""}`,
    line.batches.length ? `Batches: ${line.batches.map((b) => `${b.product} ${b.batch}`).join("; ")}` : "",
  ].filter(Boolean).join("\n");
  noteDrafting(db, user, "deviation", r.number, `the root-cause questions of ${r.number}`);
  const answer = await draftJson<{ first_why?: string; branches?: { category?: string; questions?: string[] }[] }>(a, { system: CAUSE_RULES, schema: CAUSE_SCHEMA, content: [{ type: "text", text: `<deviation number="${r.number}">\n${report}\n</deviation>` }] });
  const why = draftClip(answer.first_why, 300).replace(/\s+/g, " ");
  const branches = (answer.branches ?? [])
    .filter((b) => b?.category && b.category in CAUSES)
    .map((b) => ({ name: CAUSES[b.category as keyof typeof CAUSES], questions: (b.questions ?? []).map((q) => draftClip(q, 240).replace(/\s+/g, " ")).filter(Boolean).slice(0, 4) }))
    .filter((b) => b.questions.length);
  if (!why && !branches.length) return { values: {}, notes: ["Claude had nothing to draft from what is reported."] };
  const text = [
    why ? `Five whys, from: ${why}\nAsk why again of each answer, up to five times, until the answer is something a procedure, a form, a screen or training can change.` : "",
    branches.length ? `Cause and effect, by the categories AEGIS trends:\n${branches.map((b) => `- ${b.name}: ${b.questions.join(" ")}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  return {
    values: { i_method: text },
    notes: ["These are questions, not findings. Answer them from the evidence, then write here the tools you really used, and the root cause and its category in their own boxes."],
  };
}

// ── GEN-11: the conclusion at closure ──

const CLOSE_RULES = `You draft the conclusion of a record of Sato Pharma's quality management system, AEGIS, for the Quality Approver who closes it and signs. You are given the record as it stands.

- "conclusion" says, in three to eight plain sentences: what the problem was, the root cause found, what was done (the correction, the CAPA, the decision on any batch or stock), what shows that it worked or why nothing more is needed, and so why it can close. Use only what the record says.
- "gaps" lists, in one short sentence each, anything an approver would expect before closing that the record does not show (a cause with nothing acting on it, a decision with no reason, a result with no evidence). Empty when there is none.
- Never a person's name, and never a date, number or fact the record does not give. Never say it worked if the record does not show it. Write in the record's own language.`;

const CLOSE_SCHEMA = {
  type: "object",
  properties: { conclusion: { type: "string" }, gaps: { type: "array", items: { type: "string" } } },
  required: ["conclusion", "gaps"],
  additionalProperties: false,
} as const;

export const CLOSES: Partial<Record<Kind, { what: string; max: number }>> = {
  deviation: { what: "deviation", max: 4000 },
  complaint: { what: "complaint", max: 4000 },
  nonconformance: { what: "nonconformance report", max: 4000 },
  capa: { what: "CAPA", max: 2000 },
};

/** What the record says, for its conclusion: its own parts, then what happened on it. */
function recordText(db: Db, r: QaRecord): string {
  if (r.kind === "complaint") {
    const line = complaintLine(db, r);
    const c = line.complaint;
    const mask = kept(db, c.from_name);
    const f = c.findings;
    return [
      `A complaint about ${c.product}${c.batch ? `, batch ${c.batch}` : ""}. Title: ${mask(r.title)}`,
      line.class ? `Classified: ${line.class.class}. ${mask(line.class.reason)}` : "",
      FINDING_KEYS.filter((k) => f[k]?.trim()).map((k) => `${FINDINGS[k]}: ${mask(f[k])}`).join("\n"),
      line.decision ? `Decided: ${line.decision.justified ? "justified" : "not justified"}. ${mask(line.decision.reason)}` : "",
      `What happened on it:\n${journalText(db, r, mask)}`,
    ].filter(Boolean).join("\n\n");
  }
  const mask = kept(db);
  const parts = [`Title: ${mask(r.title)}`, r.details ? `What happened: ${mask(r.details)}` : ""];
  if (r.kind === "deviation") {
    const line = dvLine(db, r);
    if (line.class) parts.push(`Class: ${CLASSES[line.class.class]}. ${mask(line.class.reason)}`);
    const i = line.dev.investigation;
    parts.push(INVESTIGATION_KEYS.filter((k) => i[k]?.trim()).map((k) => `${INVESTIGATION[k].split(":")[0]}: ${k === "category" ? CAUSES[i[k] as keyof typeof CAUSES] ?? i[k] : mask(i[k])}`).join("\n"));
    const decided = line.batches.filter((b) => b.decision).map((b) => `${b.product} ${b.batch}: ${b.decision!.decision}. ${mask(b.decision!.reason)}`);
    if (decided.length) parts.push(`The batches:\n${decided.join("\n")}`);
    if (line.capas.length) parts.push(`Its CAPA: ${line.capas.join(", ")}`);
  }
  if (r.kind === "capa") {
    const c = capaOf(db, r.id);
    const p = plansOf(db, r.id)[0];
    if (p) parts.push([`The root cause: ${mask(p.cause)}`, p.category ? `Kind of cause: ${CATEGORIES[p.category]}` : "", `What was measured: ${mask(p.measure)}`, `It worked when: ${mask(p.effective_when)}`, p.result ? `The effectiveness check: ${p.effective ? "effective" : "not effective"}. ${mask(p.result)}` : ""].filter(Boolean).join("\n"));
    const actions = actionsOfRecord(db, r.id).filter((x) => x.rev === c.rev && x.status !== "withdrawn");
    if (actions.length) parts.push(`The actions:\n${actions.map((x) => `C${x.no} (${ACTION_KINDS[x.kind]}, ${x.status}): ${mask(x.text)}${x.report ? ` Done: ${mask(x.report)}` : ""}`).join("\n")}`);
  }
  parts.push(`What happened on it:\n${journalText(db, r, mask)}`);
  return parts.filter(Boolean).join("\n\n");
}

/** Ready to close as its own closing screen and its close itself judge it: by what is written, not the stage last saved. */
function readyToClose(db: Db, r: QaRecord): boolean {
  if (r.kind === "complaint") {
    const line = complaintLine(db, r);
    return !!line.decision && !closeMissing(line).length;
  }
  if (r.kind === "deviation") return dvLine(db, r).state === "close";
  if (r.kind === "nonconformance") return ncLine(db, r).state === "close";
  return r.state === "close";
}

/** GEN-11: the conclusion of a record ready to close, for the Quality Approver who closes it. */
export async function draftConclusion(db: Db, user: User, kind: Kind, id: number, ask: Ask | null): Promise<Draft> {
  const closes = CLOSES[kind];
  if (!closes) throw new AegisError("Its conclusion is written by hand.");
  const r = recordFor(db, user, kind, id);
  if (!mayWrite(user) || isEnded(r)) throw new AegisError(`${r.number} is not open for closing.`);
  approverOf(user, r, "closes it");
  if (!readyToClose(db, r)) throw new AegisError(`${r.number} is not ready to close yet: its conclusion is drafted when it is.`);
  const a = needClaude(ask);
  const text = recordText(db, r);
  noteDrafting(db, user, kind, r.number, `the conclusion of ${r.number}`);
  const answer = await draftJson<{ conclusion?: string; gaps?: string[] }>(a, { system: CLOSE_RULES, schema: CLOSE_SCHEMA, content: [{ type: "text", text: `<record number="${r.number}" kind="${closes.what}">\n${text}\n</record>` }] });
  const conclusion = draftClip(answer.conclusion, closes.max);
  return {
    values: conclusion ? { conclusion } : {},
    notes: (answer.gaps ?? []).map((g) => draftClip(g, 300).replace(/\s+/g, " ")).filter(Boolean).slice(0, 8).map((g) => `Before closing: ${g}`),
  };
}

// ── GEN-11: the answer to the complainant ──

const REPLY_RULES = `You draft, for Quality at Sato Pharma, a pharmaceutical company, what the answer to a complainant says: the outcome of their complaint, in plain, courteous words a pharmacist, a doctor or a patient understands. You are given the decision and the findings.

- "text" is the answer in four to eight sentences: thanks for the report, what was examined, what was found, the decision, and what Sato has done or will do. Say plainly when the complaint was not confirmed, without blaming anyone.
- Never a person's name or contact, an internal record number, a staff role, or a fact you are not given; never promise what the record does not show. No greeting line and no signature: Quality adds them and says how it was sent.
- Write in the language of the findings.`;

const REPLY_SCHEMA = { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false } as const;

/** GEN-11: what the answer to the complainant says, from the decision and the findings, never from who they are. */
export async function draftReply(db: Db, user: User, id: number, ask: Ask | null): Promise<Draft> {
  const r = openRecordFor(db, user, "complaint", id);
  const line = complaintLine(db, r);
  if (!line.decision) throw new AegisError("The complainant is answered once it is decided.");
  const a = needClaude(ask);
  const c = line.complaint;
  const mask = kept(db, c.from_name);
  const f = c.findings;
  const said = [
    `The product: ${c.product}${c.strength ? ` ${c.strength}` : ""}${c.batch ? `, batch ${c.batch}` : ""}`,
    `The complaint, in short: ${mask(r.title)}`,
    ...(["examined", "records", "cause", "result"] as const).filter((k) => f[k]?.trim()).map((k) => `${FINDINGS[k]}: ${mask(f[k])}`),
    `The decision: ${line.decision.justified ? "justified" : "not justified"}. ${mask(line.decision.reason)}`,
    line.decision.recall !== "not_needed" ? `A recall: ${RECALLING[line.decision.recall]}` : "",
  ].filter(Boolean).map((s) => (c.from_contact.trim() ? s.split(c.from_contact.trim()).join("[contact]") : s)).join("\n");
  noteDrafting(db, user, "complaint", r.number, `the answer to the complainant of ${r.number}`);
  const answer = await draftJson<{ text?: string }>(a, { system: REPLY_RULES, schema: REPLY_SCHEMA, content: [{ type: "text", text: `<complaint>\n${said}\n</complaint>` }] });
  const text = draftClip(answer.text, 3000);
  return {
    values: text ? { detail: `What it says: ${text}` } : {},
    notes: ["Add how the answer was sent (a call, a letter, an e-mail) and when. The complainant's name and contact are never sent to Claude."],
  };
}
