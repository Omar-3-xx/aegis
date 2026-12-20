import { AegisError } from "./audit.ts";
import { figuresOf, planOf, summaryOf } from "./audit-plan.ts";
import { listAudits, reviewOf as auditReview } from "./audit-record.ts";
import { draftClip, draftJson, needClaude, noteDrafting, type Draft } from "./claude-draft.ts";
import { listComplaints, reviewOf as complaintReview } from "./complaint.ts";
import { listDeviations, trendOf } from "./deviation.ts";
import { knownNames, maskPeople } from "./name-match.ts";
import { listReports, monthOfReports } from "./nonconformance.ts";
import { listReleases, monthOfReleases } from "./release.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import { addMonths, cairoDay, nowIso } from "./time.ts";
import { can, type User } from "./users.ts";

/**
 * GEN-11 on the reviews: the note of the four monthly log reviews (deviations, complaints, audits, releases and
 * non-conformances) and the yearly summary of audits, drafted from the very figures the review keeps with it. Only the
 * figures are sent: counts, record numbers, departments and products, with any person's name taken out. The reviewer
 * reads, corrects and records the review, as before.
 */

export const REVIEWS = {
  deviation: "the Deviation Log",
  complaint: "the Complaint Log",
  audit: "the Audit Finding and CAPA Log",
  release: "the report of releases and non-conformances",
} as const;
export type Review = keyof typeof REVIEWS;

/** The figures the review keeps with it, as the review form shows them today. */
function figuresFor(db: Db, user: User, which: Review, now: string): unknown {
  const today = cairoDay(now);
  if (which === "deviation") {
    if (!can(user, "approveQuality")) throw new AegisError("The QA Manager reviews the Deviation Log.");
    return trendOf(listDeviations(db, user, { view: "all" }, now), addMonths(today, -1), today, today);
  }
  if (!can(user, "manageIssues")) throw new AegisError("Quality reviews the log.");
  if (which === "complaint") return complaintReview(listComplaints(db, user, { view: "all" }, now));
  if (which === "audit") return auditReview(db, listAudits(db, user, { view: "all" }, now), today);
  const month = today.slice(0, 7);
  return { releases: monthOfReleases(listReleases(db, user, { view: "all" }, now), month), nonconformance: monthOfReports(listReports(db, user, { view: "all" }), month) };
}

const REVIEW_RULES = `You draft the note of a monthly review of a log of Sato Pharma's quality management system, AEGIS, for the Quality person who reviews it. You are given the figures the review keeps with it, as JSON.

- "note" says, in three to seven plain sentences, what the figures show and what is to be done: what is open and late and needs chasing, any repeat or trend (one cause, department, product, batch or manufacturer that comes back) and that it is raised as a CAPA or with the manufacturer, and what is in order. Name records by their numbers as given.
- Never a person's name, and never a figure or fact you are not given. When a list is empty, say there is none. Write in English.`;

const NOTE_SCHEMA = { type: "object", properties: { note: { type: "string" } }, required: ["note"], additionalProperties: false } as const;

/** GEN-11: the note of a monthly review, from its figures. */
export async function draftReviewNote(db: Db, user: User, which: Review, ask: Ask | null, now = nowIso()): Promise<Draft> {
  if (!(which in REVIEWS)) throw new AegisError("Unknown review.");
  const figures = figuresFor(db, user, which, now);
  const a = needClaude(ask);
  noteDrafting(db, user, `${which}-log`, cairoDay(now), `the note of the review of ${REVIEWS[which]}`);
  const sent = maskPeople(JSON.stringify(figures), knownNames(db));
  const answer = await draftJson<{ note?: string }>(a, { system: REVIEW_RULES, schema: NOTE_SCHEMA, content: [{ type: "text", text: `<review of="${REVIEWS[which]}" on="${cairoDay(now)}">\n${sent}\n</review>` }] });
  const note = draftClip(answer.note, 4000);
  return { values: note ? { note } : {}, notes: ["Check each number against the figures above before you record the review: they are kept with it."] };
}

const YEAR_RULES = `You draft the yearly summary of the audit programme of Sato Pharma's quality management system, AEGIS, for Quality to give to the Chief Executive Officer. You are given the year's figures as JSON: planned and done audits, those not done, for-cause audits, follow-ups and inspections, findings by grade and how many closed, the figures by area, the CAPAs, what is overdue, and how many notices, reports and answers were in time.

- "text" covers, in plain paragraphs: what was done against the plan, and why any planned audit was not done when the figures show it; what was found, by grade and by area; what is still open or overdue; and how good the audits were (notices, reports and answers in time, feedback). End with what the next year's plan should weigh, drawn only from these figures.
- Never a person's name, and never a figure or fact you are not given. Write in English.`;

const YEAR_SCHEMA = { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false } as const;

/** GEN-11: the yearly summary of audits, from figuresOf, once the year has ended. */
export async function draftYearSummary(db: Db, user: User, year: number, ask: Ask | null, now = nowIso()): Promise<Draft> {
  if (!can(user, "manageIssues")) throw new AegisError("Quality writes the summary.");
  if (!planOf(db, year)?.approved_at) throw new AegisError(`There is no approved plan of ${year} to sum up.`);
  if (summaryOf(db, year)) throw new AegisError(`The summary of ${year} is already written. It is never rewritten.`);
  if (cairoDay(now) < `${year + 1}-01-01`) throw new AegisError(`${year} has not ended yet.`);
  const a = needClaude(ask);
  noteDrafting(db, user, "audit-plan", String(year), `the yearly summary of audits of ${year}`);
  const sent = maskPeople(JSON.stringify(figuresOf(db, year, now)), knownNames(db));
  const answer = await draftJson<{ text?: string }>(a, { system: YEAR_RULES, schema: YEAR_SCHEMA, content: [{ type: "text", text: `<year of="${year}">\n${sent}\n</year>` }] });
  const text = draftClip(answer.text, 10_000);
  return { values: text ? { text } : {}, notes: ["Check each number against the figures above: they are kept with the summary."] };
}
