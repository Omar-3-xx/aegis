import { AegisError } from "./audit.ts";
import { aegis, askJson, clip, fromClaude, noteAsked, withClaude, type Advice, type Point } from "./claude-advice.ts";
import { effectiveIssue, formsOf, getDocument, getDocumentById, getIssue, pad, wasDeleted } from "./documents.ts";
import { headingNo, partNo } from "./rich.ts";
import type { Ask } from "./sop-reader.ts";
import { canWriteSop, latestSopText, type SopText } from "./sop-text.ts";
import type { Db } from "./store/db.ts";
import { jobTitles, matrix, matrixGaps } from "./training.ts";
import { assertCan, type User } from "./users.ts";

/**
 * DC-29: an SOP checked before it goes for review. AEGIS checks the codes itself: a document named that is not in the
 * register, cancelled or not yet Effective, a form of this SOP that does not exist, and an abbreviation or a definition
 * the text never uses. Claude reads what a code cannot: a role given a task in the Procedure with no row in
 * Responsibilities, and a form named by its title that is not one of this SOP's forms.
 *
 * TR-21: the training matrix checked against the SOP. Claude names the job titles of AEGIS that hold each role the text
 * names; AEGIS says which of them do not have this SOP in the matrix. On the matrix itself, Claude pairs a job title
 * with no documents with the same job written another way.
 *
 * Nothing is changed: the author corrects the text, and Quality the matrix, as before.
 */

export const MATRIX_PAGE = "/training/matrix";

export type Part = { where: string; text: string; kind: "head" | "abbreviations" | "definitions" | "responsibilities" | "procedure" | "references" | "appendix" };

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX"];

/** The text part by part, each named as the paper numbers it (the Procedure is section 7, the appendices I, II …). */
export function partsOf(t: SopText): Part[] {
  const parts: Part[] = [
    { where: "Purpose", text: t.purpose, kind: "head" },
    { where: "Scope", text: t.scope, kind: "head" },
    { where: "Abbreviations", text: t.abbreviations.map((p) => `${p.term}: ${p.meaning}`).join("\n"), kind: "abbreviations" },
    { where: "Definitions", text: t.definitions.map((p) => `${p.term}: ${p.meaning}`).join("\n"), kind: "definitions" },
    { where: "Responsibilities", text: t.responsibilities.map((d) => `${d.role}: ${d.duties}`).join("\n"), kind: "responsibilities" },
    ...t.procedure.map((s, i): Part => ({ where: clip(s.heading ? `${headingNo(t, i)} ${s.heading}` : t.rich ? "Procedure" : `7.${i + 1} `, 120), text: `${s.heading}\n${s.text}`, kind: "procedure" })),
    { where: "References", text: t.references.join("\n"), kind: "references" },
    ...t.appendices.map((a, i): Part => ({ where: clip(t.rich?.attrs?.kind === "Form" ? (a.title ? `${partNo(t, i)} ${a.title}` : "The form") : `Appendix ${ROMAN[i] ?? i + 1}${a.title ? `: ${a.title}` : ""}`, 120), text: `${a.title}\n${a.text}`, kind: "appendix" })),
  ];
  return parts.filter((p) => p.text.trim());
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A word or phrase standing on its own, not inside another word. */
const alone = (phrase: string, flags = "u") => new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, flags);
/** A defined term, in any of its forms: "Batch" is used by "batches", "Quarantine" by "quarantined". */
function termUsed(term: string, text: string): boolean {
  const stems = term.replace(/\([^)]*\)/g, " ").toLowerCase().split(/\s+/).map((w) => w.replace(/(?:ies|es|s)$/u, "")).filter((w) => w.length > 1);
  if (!stems.length) return true;
  return new RegExp(`(?<![\\p{L}\\p{N}])${stems.map(esc).join("[\\p{L}\\p{N}]*[\\s-]+")}`, "iu").test(text);
}

const CODE = /(?<![A-Za-z0-9])([A-Z]{2,5}\d{3})(-(?:F\d{2}|A\d{1,2}))?(?![A-Za-z0-9])/g;

/** What AEGIS checks itself: the codes against the register, and the abbreviations and definitions against the text. */
export function ownChecks(db: Db, docId: number, t: SopText): Point[] {
  const doc = getDocumentById(db, docId)!;
  const parts = partsOf(t);
  const points: Point[] = [];
  const seen = new Set<string>();
  const forms = formsOf(db, doc.id).filter((f) => !f.cancelled).map((f) => f.code);
  for (const p of parts) {
    for (const m of p.text.matchAll(CODE)) {
      const code = `${m[1]}${m[2] ?? ""}`;
      if (code === doc.code || seen.has(code)) continue;
      seen.add(code);
      if (code.startsWith(`${doc.code}-A`)) continue; // its own appendices are written in its text
      if (code.startsWith(`${doc.code}-F`)) {
        if (!forms.includes(code)) points.push(aegis(p.where, `${code} is named, but this SOP has no such form.`));
        continue;
      }
      const named = getDocument(db, code);
      if (!named) points.push(aegis(p.where, `${code} is not in the register.`));
      else if (named.cancelled) points.push(aegis(p.where, wasDeleted(db, named) ? `${code} was a draft that was deleted; it was never in force.` : `${code} is cancelled, so it is no longer in force.`));
      else if (!effectiveIssue(db, named.id)) points.push(aegis(p.where, `${code} has no Effective issue yet.`));
    }
  }
  const outside = (kind: Part["kind"]) => parts.filter((p) => p.kind !== kind).map((p) => p.text).join("\n");
  const notAbbreviations = outside("abbreviations");
  for (const a of t.abbreviations) {
    const term = a.term.trim();
    if (term && !alone(esc(term)).test(notAbbreviations)) points.push(aegis("Abbreviations", `“${clip(term, 80)}” is never used in the text.`));
  }
  const notDefinitions = outside("definitions");
  for (const d of t.definitions) {
    const term = d.term.trim();
    if (term && !termUsed(term, notDefinitions)) points.push(aegis("Definitions", `“${clip(term, 80)}” is defined but never used in the text.`));
  }
  return points;
}

const SOP_RULES = `You check the text of an SOP of Sato Pharma's quality management system, AEGIS, before it goes for review. You never rewrite it and you never decide: you point at what a reviewer would ask about, and only at these three things.

1. roles_without_duties: a role (a job title, a department or a committee) that the Procedure or an Appendix gives a task to, and that has no row of its own in Responsibilities. "role" is the role in the text's own words, exactly as it is written there. A role that has a row, under the same or a plainly equal name, is not listed.
2. forms_not_listed: a form, log, register, record or checklist that the text names by its title, to be filled in or kept, and that is not one of this SOP's forms listed below. "title" is the title exactly as the text writes it. A document named by its code is not listed (AEGIS checks codes itself).
3. roles: each role that the Scope, the Responsibilities or the Procedure names, in the text's own words, with the job titles of AEGIS (listed below) that plainly hold that role. A role that matches no job title gets an empty list. Never invent a job title, and never stretch one: a Senior and a Junior post are different jobs, a Manager and a Specialist are different jobs.

Say nothing you are not sure of: an empty list is a good answer.`;

const SOP_SCHEMA = {
  type: "object",
  properties: {
    roles_without_duties: { type: "array", items: { type: "object", properties: { role: { type: "string" } }, required: ["role"], additionalProperties: false } },
    forms_not_listed: { type: "array", items: { type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false } },
    roles: { type: "array", items: { type: "object", properties: { role: { type: "string" }, job_titles: { type: "array", items: { type: "string" } } }, required: ["role", "job_titles"], additionalProperties: false } },
  },
  required: ["roles_without_duties", "forms_not_listed", "roles"],
  additionalProperties: false,
} as const;

type SopAnswer = { roles_without_duties?: { role?: string }[]; forms_not_listed?: { title?: string }[]; roles?: { role?: string; job_titles?: string[] }[] };

const lower = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const MAX_CLAUDE = 20;

/** Claude's part, kept only where AEGIS can see what each point is about in the text. */
export async function claudeChecks(db: Db, docId: number, t: SopText, ask: Ask): Promise<Point[]> {
  const doc = getDocumentById(db, docId)!;
  const parts = partsOf(t);
  const forms = formsOf(db, doc.id).filter((f) => !f.cancelled);
  const titles = jobTitles(db);
  const answer = await askJson<SopAnswer>(ask, {
    system: SOP_RULES,
    schema: SOP_SCHEMA,
    content: [
      { type: "text", text: `The SOP is ${doc.code} ${doc.title}. Its text, part by part:\n\n<sop>\n${parts.map((p) => `## ${p.where}\n${p.text}`).join("\n\n")}\n</sop>` },
      { type: "text", text: `This SOP's forms:\n${forms.length ? forms.map((f) => `- ${f.code} ${f.title}`).join("\n") : "(none)"}` },
      { type: "text", text: `The job titles of AEGIS:\n${titles.length ? titles.map((x) => `- ${x}`).join("\n") : "(none)"}` },
    ],
  });
  const firstIn = (phrase: string, kinds: Part["kind"][]) => parts.find((p) => kinds.includes(p.kind) && lower(p.text).includes(lower(phrase)));
  const points: Point[] = [];
  const said = new Set<string>();
  const once = (key: string) => (said.has(key) ? false : (said.add(key), true));
  const duties = t.responsibilities.map((d) => lower(d.role)).filter(Boolean);
  for (const r of answer.roles_without_duties ?? []) {
    const role = clip(r?.role, 120);
    if (!role || !once(`role:${lower(role)}`)) continue;
    if (duties.some((d) => d.includes(lower(role)) || lower(role).includes(d))) continue;
    const at = firstIn(role, ["procedure", "appendix"]);
    if (at) points.push(fromClaude(at.where, `A task is given to ${role}, who has no row in Responsibilities.`));
  }
  const own = forms.map((f) => lower(f.title));
  for (const f of answer.forms_not_listed ?? []) {
    const title = clip(f?.title, 160);
    if (!title || !once(`form:${lower(title)}`)) continue;
    if (own.some((o) => o.includes(lower(title)) || lower(title).includes(o))) continue;
    const at = firstIn(title, ["head", "procedure", "appendix", "responsibilities"]);
    if (at) points.push(fromClaude(at.where, `It names “${title}”, and no form of this SOP has that title.`));
  }
  // TR-21: each job title that holds a role the text names, and does not have this SOP in the matrix.
  const known = new Map(titles.map((x) => [lower(x), x]));
  const inMatrix = new Set(matrix(db).filter((m) => m.document_id === doc.id).map((m) => m.job_title));
  for (const r of answer.roles ?? []) {
    const role = clip(r?.role, 120);
    if (!role || !firstIn(role, ["head", "responsibilities", "procedure"])) continue;
    for (const raw of r?.job_titles ?? []) {
      const title = known.get(lower(String(raw ?? "")));
      if (!title || inMatrix.has(title) || !once(`title:${title}`)) continue;
      points.push(fromClaude("Training matrix", `The text names ${role}; the job title ${title} does not have ${doc.code} in the training matrix.`, MATRIX_PAGE));
    }
  }
  return points.slice(0, MAX_CLAUDE);
}

/** DC-29 and TR-21: the check of an SOP's saved text, for the people who may write it while it is a draft or in review. */
export async function checkSop(db: Db, user: User, issueId: number, ask: Ask | null): Promise<Advice> {
  const issue = getIssue(db, issueId);
  if (!issue || !canWriteSop(db, user, issueId)) throw new AegisError("Only Document Control or the author checks this SOP, while it is a draft or in review.");
  const doc = getDocumentById(db, issue.document_id)!;
  if (doc.type !== "SOP") throw new AegisError("This check is for an SOP.");
  const saved = latestSopText(db, issueId);
  if (!saved) throw new AegisError("Save the text first: the check reads what is saved.");
  const own = ownChecks(db, doc.id, saved.text);
  return withClaude(ask, own, (a) => {
    noteAsked(db, user, "document", doc.code, `the saved text of ${doc.code} issue ${pad(issue.issue_no, 2)}`);
    return claudeChecks(db, doc.id, saved.text, a);
  });
}

const MATRIX_RULES = `You check the training matrix of Sato Pharma's quality management system, AEGIS. Each job title in the first list has no documents to train on. For each one, give the job title of the second list that is plainly the same job written another way (an abbreviation, a different order, a spelling, English and Arabic), or "" when none is. Never pair two different jobs: a Senior and a Junior post are different jobs, a Manager and a Specialist are different jobs, two departments are different jobs. Say nothing you are not sure of: "" is a good answer.`;

const MATRIX_SCHEMA = {
  type: "object",
  properties: { pairs: { type: "array", items: { type: "object", properties: { title: { type: "string" }, same_as: { type: "string" } }, required: ["title", "same_as"], additionalProperties: false } } },
  required: ["pairs"],
  additionalProperties: false,
} as const;

/** TR-21 on the matrix: a job title with no documents, paired with the same job written another way that has some. */
export async function checkMatrix(db: Db, user: User, ask: Ask | null): Promise<Advice> {
  assertCan(user, "manageTraining");
  const empty = matrixGaps(db).titles;
  const count = new Map<string, number>();
  for (const m of matrix(db)) count.set(m.job_title, (count.get(m.job_title) ?? 0) + 1);
  if (!empty.length || !count.size) return { points: [], note: "" };
  return withClaude(ask, [], async (a) => {
    noteAsked(db, user, "matrix", "training matrix", "the job titles of the training matrix");
    const answer = await askJson<{ pairs?: { title?: string; same_as?: string }[] }>(a, {
      system: MATRIX_RULES,
      schema: MATRIX_SCHEMA,
      content: [{ type: "text", text: `Job titles with no documents:\n${empty.map((x) => `- ${x}`).join("\n")}\n\nJob titles with documents:\n${[...count.keys()].map((x) => `- ${x}`).join("\n")}` }],
    });
    const points: Point[] = [];
    const done = new Set<string>();
    for (const p of answer.pairs ?? []) {
      const title = empty.find((x) => lower(x) === lower(String(p?.title ?? "")));
      const same = [...count.keys()].find((x) => lower(x) === lower(String(p?.same_as ?? "")));
      if (!title || !same || done.has(title)) continue;
      done.add(title);
      const n = count.get(same)!;
      points.push(fromClaude(title, `${title} has no documents; ${same} has ${n === 1 ? "1" : n}. If they are the same job, give ${title} the same documents.`));
    }
    return points.slice(0, MAX_CLAUDE);
  });
}
