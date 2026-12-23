import { AegisError } from "./audit.ts";
import { aegis, askJson, clip, fromClaude, noteAsked, withClaude, type Advice, type Point } from "./claude-advice.ts";
import { capaOf, CATEGORIES, plansOf } from "./capa.ts";
import { knownNames, maskPeople } from "./name-match.ts";
import { actionName, actionsOfRecord, ACTION_KINDS, isQuality, recordFor, recordHref, runs } from "./quality-record.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import type { User } from "./users.ts";

/**
 * CA-09: a CAPA plan checked against its cause, before it is sent for approval and again on the approver's page. AEGIS
 * says when the result that counts as effective has no number or date in it, so nobody could tell when it worked. Claude
 * reads what a rule cannot: a root cause that only restates the problem, no action that acts on the cause, an action
 * nobody could verify, a measure that would not show the cause has gone, a place the cause could act with nothing
 * planned there.
 *
 * Only the plan is sent: its problem, cause, measure and actions, never a person's name. Claude names an action as C1,
 * C2 …; a point about an action the plan does not have is dropped. The owner corrects the plan, and the approver decides,
 * as before.
 */

const RULES = `You check the plan of a CAPA (a corrective and preventive action) of Sato Pharma's quality management system, AEGIS, as a careful reviewer would before it is approved. You never rewrite the plan and you never decide: you point at gaps, and only at these.

- The root cause only restates the problem, or says "human error" with nothing on why the error was possible.
- No corrective action acts on the root cause (a correction puts this one case right; it does not stop the cause).
- An action is too vague to be verified: nobody could say whether it was done.
- What will be measured would not show that the root cause has gone.
- "It worked when" cannot be judged: no number, no period, no date.
- The cause could act somewhere else, and no preventive action covers that place.

Each point is one plain sentence in the plan's own language. "action" is the number of the action it is about (1 for C1), or 0 when it is about the plan as a whole. Never suggest people or dates, and never write a new action. Say nothing you are not sure of: a sound plan gets an empty list.`;

const SCHEMA = {
  type: "object",
  properties: { points: { type: "array", items: { type: "object", properties: { action: { type: "integer" }, text: { type: "string" } }, required: ["action", "text"], additionalProperties: false } } },
  required: ["points"],
  additionalProperties: false,
} as const;

const MAX_POINTS = 10;
/** A result someone can judge: a figure, or a number or period in words, in English or Arabic. */
const COUNTED = /\p{Nd}|(?<!\p{L})(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|hundred|every|none|zero|day|week|month|quarter|year|يوم|أيام|أسبوع|أسابيع|شهر|أشهر|شهور|سنة|عام|ربع)/iu;

/** CA-09: the check of a CAPA's current plan, for its owner and Quality while it is written or waits for approval. */
export async function checkCapaPlan(db: Db, user: User, recordId: number, ask: Ask | null): Promise<Advice> {
  const r = recordFor(db, user, "capa", recordId);
  if (!(runs(user, r) || isQuality(user))) throw new AegisError("Only the plan owner, or Quality, checks the plan.");
  if (r.state !== "plan" && r.state !== "approval") throw new AegisError(`${r.number} is not being planned or approved, so its plan is not checked now.`);
  const c = capaOf(db, r.id);
  const p = plansOf(db, r.id)[0];
  const actions = actionsOfRecord(db, r.id).filter((a) => a.rev === c.rev && a.status !== "withdrawn");
  if (!p.cause.trim()) throw new AegisError("Write the root cause first: the check reads the plan as it is saved.");
  const own: Point[] = [];
  if (p.effective_when.trim() && !COUNTED.test(p.effective_when)) own.push(aegis("It worked when", "It has no number, period or date, so nobody could tell when it worked."));
  return withClaude(ask, own, async (a) => {
    noteAsked(db, user, "capa", r.number, `the plan of ${r.number}${c.rev > 1 ? `, revision ${c.rev}` : ""}`);
    const plan = maskPeople([
      `The problem: ${r.title}\n${r.details}`,
      r.touches ? `What it touches: ${r.touches}` : "",
      `The root cause: ${p.cause}`,
      p.category ? `Kind of cause: ${CATEGORIES[p.category]}` : "",
      p.why_possible ? `Why the error was possible: ${p.why_possible}` : "",
      p.elsewhere === null ? "" : `Could the same cause act somewhere else: ${p.elsewhere ? `Yes. ${p.elsewhere_where}` : "No"}`,
      `What will be measured: ${p.measure}`,
      `It worked when: ${p.effective_when}`,
      `The actions:\n${actions.length ? actions.map((x) => `C${x.no} (${ACTION_KINDS[x.kind]}): ${x.text}${x.proof ? ` Proof that it is done: ${x.proof}` : ""}`).join("\n") : "(none yet)"}`,
    ].filter(Boolean).join("\n\n"), knownNames(db));
    const answer = await askJson<{ points?: { action?: number; text?: string }[] }>(a, { system: RULES, schema: SCHEMA, content: [{ type: "text", text: `<plan>\n${plan}\n</plan>` }] });
    const points: Point[] = [];
    for (const x of answer.points ?? []) {
      const text = clip(x?.text, 400);
      if (!text) continue;
      const no = Number(x?.action ?? 0);
      if (no === 0) points.push(fromClaude("The plan", text));
      else {
        const action = actions.find((y) => y.no === no);
        if (action) points.push(fromClaude(actionName(r, action), text, recordHref(r, "actions")));
      }
    }
    return points.slice(0, MAX_POINTS);
  });
}
