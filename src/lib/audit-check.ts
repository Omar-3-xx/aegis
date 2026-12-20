import { AegisError } from "./audit.ts";
import { auditLine, GRADE_MEANS, GRADES, isInspection, mayApprove, mayAudit, mayFind, shortName } from "./audit-record.ts";
import { aegis, askJson, clip, fromClaude, noteAsked, withClaude, type Advice, type Point } from "./claude-advice.ts";
import { draftClip, draftJson, needClaude, noteDrafting, type Draft } from "./claude-draft.ts";
import { knownNames, maskPeople } from "./name-match.ts";
import { isEnded, isQuality, recordFor, recordHref } from "./quality-record.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import type { User } from "./users.ts";

/**
 * AU-13: an audit report checked before it is finished, and again on the approver's page; and an audit's checklist
 * drafted from its scope, criteria, risks and sampling (wave 2, GEN-10). AEGIS says when a finding that is not a
 * recommendation cites its requirement by no number (no procedure, clause or law to check it against), and when the
 * conclusion is not written yet. Claude reads what a rule cannot: evidence that does not show
 * the finding, a grade that does not fit what QAS011 says it means, a requirement too vague to check, and a conclusion
 * that does not fit the findings. Only the report and its findings are sent, with no one's name in them; the auditors
 * correct, and the approver decides, as before. An inspection carries the Authority's own words and grades, so it is
 * never checked.
 */

const mask = (db: Db) => {
  const names = knownNames(db);
  return (t: string | null | undefined) => maskPeople(String(t ?? ""), names);
};

const RULES = `You check the report of an internal or supplier audit of Sato Pharma's quality management system, AEGIS, as a careful QA reviewer would before it is approved. You never rewrite it and you never decide: you point at gaps, and only at these.

- The evidence of a finding does not show what the finding says.
- A finding's grade does not fit what the grades mean (given below), or two findings alike are graded apart.
- The requirement a finding cites is too vague to check (no procedure, clause or law), or is not one the audit was measured against.
- The conclusion does not fit the findings: it says all is well while a major or critical finding stands, or names a weakness no finding records.

Each point is one plain sentence in the report's own language. "finding" is the number of the finding it is about (1 for F01), or 0 when it is about the report as a whole. Never a person's name, and say nothing you are not sure of: a sound report gets an empty list.`;

const SCHEMA = {
  type: "object",
  properties: { points: { type: "array", items: { type: "object", properties: { finding: { type: "integer" }, text: { type: "string" } }, required: ["finding", "text"], additionalProperties: false } } },
  required: ["points"],
  additionalProperties: false,
} as const;

const MAX_POINTS = 12;

/** AU-13: the check of an audit report, for its auditors and Quality while it is written, and for its approver. */
export async function checkAuditReport(db: Db, user: User, recordId: number, ask: Ask | null): Promise<Advice> {
  const r = auditLine(db, recordFor(db, user, "audit", recordId));
  if (isInspection(r)) throw new AegisError("An inspection carries the Authority's own words and grades, so it is not checked.");
  if (isEnded(r) || !(mayFind(db, user, r) || mayApprove(user, r) || isQuality(user))) throw new AegisError("Its auditors, Quality and its approver check the report.");
  if (!r.step("opening")) throw new AegisError("The report is written once the audit has begun.");
  if (r.step("approved")) throw new AegisError("The report is approved, so it is not checked now.");
  const a = r.audit;
  if (!r.standing.length && !a.outcome.trim()) throw new AegisError("Write the findings, or the conclusion, first: the check reads the report as it is saved.");
  const href = recordHref(r, "findings");
  const own: Point[] = [];
  for (const f of r.standing) {
    if (f.grade !== "recommendation" && !/\d/.test(f.requirement)) own.push(aegis(shortName(f), "Its requirement names no procedure, clause or law by number, so nobody can check the finding against it.", href));
  }
  if (!a.outcome.trim()) own.push(aegis("The report", "The conclusion is not written yet.", recordHref(r, "report")));
  return withClaude(ask, own, async (ask) => {
    noteAsked(db, user, "audit", r.number, `the report of ${r.number}`);
    const m = mask(db);
    const text = [
      `What is audited: ${a.area}${a.area_kind === "third" ? ", a third party" : ""}`,
      `Scope and objectives: ${m(a.objectives)}`,
      `Measured against: ${m(a.criteria)}`,
      a.sampled ? `What was sampled: ${m(a.sampled)}` : "",
      `Conclusion: ${m(a.outcome) || "(not written yet)"}`,
      `What the grades mean:\n${(Object.keys(GRADES) as (keyof typeof GRADES)[]).map((g) => `- ${GRADES[g]}: ${GRADE_MEANS[g]}`).join("\n")}`,
      `The findings:\n${r.standing.map((f) => `F${String(f.no).padStart(2, "0")} (${GRADES[f.grade]}): ${m(f.text)}\nEvidence: ${m(f.evidence) || "(none)"}\nRequirement: ${m(f.requirement) || "(none)"}`).join("\n\n") || "(none)"}`,
    ].filter(Boolean).join("\n\n");
    const answer = await askJson<{ points?: { finding?: number; text?: string }[] }>(ask, { system: RULES, schema: SCHEMA, content: [{ type: "text", text: `<report number="${r.number}">\n${text}\n</report>` }] });
    const points: Point[] = [];
    for (const x of answer.points ?? []) {
      const said = clip(x?.text, 400);
      if (!said) continue;
      const no = Number(x?.finding ?? 0);
      if (no === 0) points.push(fromClaude("The report", said, recordHref(r, "report")));
      else {
        const f = r.standing.find((y) => y.no === no);
        if (f) points.push(fromClaude(shortName(f), said, href));
      }
    }
    return points.slice(0, MAX_POINTS);
  });
}

const LIST_RULES = `You draft the checklist of an internal or supplier audit of Sato Pharma's quality management system, AEGIS, for its auditors. You are given what is audited, its scope and objectives, what it is measured against, the risks of the area and what is sampled.

- "questions" are 12 to 30 questions an auditor asks or checks on the day, in the order of the work audited. Each is one line, can be answered from a record, an observation or an interview, and points at the requirement it checks in brackets when one is given, such as "(QAS006 7.2)" or "(GDP 5.4)".
- Cover every objective and every risk given; weigh most what the risks name. Never a person's name, and never a requirement you are not given. Write in the language of the scope.`;

const LIST_SCHEMA = { type: "object", properties: { questions: { type: "array", items: { type: "string" } } }, required: ["questions"], additionalProperties: false } as const;

/** AU-13: the checklist of an audit, from what its preparation says, while it is prepared and the box is empty. */
export async function draftChecklist(db: Db, user: User, recordId: number, ask: Ask | null): Promise<Draft> {
  const r = auditLine(db, recordFor(db, user, "audit", recordId));
  if (isEnded(r) || !mayAudit(user, r)) throw new AegisError("An audit is prepared by its auditors and Quality.");
  if (isInspection(r)) throw new AegisError("An inspection has no checklist of Sato's: what is made ready for it is written by hand.");
  if (r.step("opening")) throw new AegisError("It has begun, so its preparation is never rewritten.");
  const a = r.audit;
  if (!a.objectives.trim() || !a.criteria.trim()) throw new AegisError("Save its scope and objectives, and what it is measured against, first: the checklist is drafted from what is saved.");
  const go = needClaude(ask);
  noteDrafting(db, user, "audit", r.number, `the checklist of ${r.number}`);
  const m = mask(db);
  const text = [
    `What is audited: ${a.area}${a.area_kind === "third" ? ", a third party" : ""}${a.pv ? ". It is part of pharmacovigilance" : ""}`,
    a.cause ? `Why: ${m(a.cause)}` : "",
    `Scope and objectives: ${m(a.objectives)}`,
    `Measured against: ${m(a.criteria)}`,
    a.risks ? `The risks of the area: ${m(a.risks)}` : "",
    a.sampling ? `What is sampled: ${m(a.sampling)}` : "",
  ].filter(Boolean).join("\n\n");
  const answer = await draftJson<{ questions?: string[] }>(go, { system: LIST_RULES, schema: LIST_SCHEMA, content: [{ type: "text", text: `<audit number="${r.number}">\n${text}\n</audit>` }] });
  const questions = (answer.questions ?? []).map((q) => draftClip(q, 300).replace(/\s+/g, " ")).filter(Boolean).slice(0, 40);
  return {
    values: questions.length ? { checklist: questions.join("\n") } : {},
    notes: ["Drafted from the preparation as it is saved. Strike what does not apply and add what you know of the area."],
  };
}
