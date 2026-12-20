import { AegisError } from "./audit.ts";
import { AREAS, assessmentsOf, ASKED_FOR, CHANGE_TYPES, changeOf, type Area } from "./change-control.ts";
import { aegis, askJson, clip, fromClaude, noteAsked, withClaude, type Advice, type Point } from "./claude-advice.ts";
import { knownNames, maskPeople } from "./name-match.ts";
import { isQuality, recordFor, recordHref, runs } from "./quality-record.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import type { User } from "./users.ts";

/**
 * CC-10: what else a change could touch, while it is assessed. AEGIS lists a part its type always asks for that nobody
 * is assessing; Claude reads the change and the answers so far and names each other part of the nine that the change
 * could act on, with why. AEGIS keeps a point of Claude's only for a part nobody was asked about. Quality decides whom
 * to ask, as before; nothing is asked or changed. Only the change and the answers are sent, with no one's name in them.
 */

const RULES = `You help Quality at Sato Pharma, a pharmaceutical company, see what else a proposed change could act on before it is approved. You are given the change, the parts of its impact assessment already asked for and what was answered, and the parts nobody was asked about.

- For each part nobody was asked about that this change could plausibly act on, say in one plain sentence what it could do there. "area" is the part's key as given.
- Say nothing of a part that was asked about, and nothing you are not sure of: a change that touches only what was asked gets an empty list.
- Never a person's name. Write in the change's own language.`;

const SCHEMA = {
  type: "object",
  properties: { points: { type: "array", items: { type: "object", properties: { area: { type: "string", enum: Object.keys(AREAS) }, text: { type: "string" } }, required: ["area", "text"], additionalProperties: false } } },
  required: ["points"],
  additionalProperties: false,
} as const;

/** CC-10: the parts of the assessment nobody is asked about, that the change could act on. */
export async function checkChangeReach(db: Db, user: User, recordId: number, ask: Ask | null): Promise<Advice> {
  const r = recordFor(db, user, "change", recordId);
  if (!(runs(user, r) || isQuality(user))) throw new AegisError("Its owner, or Quality, checks what else the change touches.");
  if (r.state !== "assess") throw new AegisError(`${r.number} is not being assessed, so what it touches is not checked now.`);
  const c = changeOf(db, r.id);
  const asked = assessmentsOf(db, r.id);
  const askedAreas = new Set(asked.map((a) => a.area));
  const notAsked = (Object.keys(AREAS) as Area[]).filter((a) => !askedAreas.has(a));
  const href = recordHref(r, "impact");
  const own: Point[] = ASKED_FOR[c.type].filter((a) => !askedAreas.has(a)).map((a) => aegis(AREAS[a], `A ${CHANGE_TYPES[c.type].split(":")[0].toLowerCase()} change always has this part assessed, and nobody is asked.`, href));
  if (!notAsked.length) return { points: own, note: "Every part of the assessment is asked for, so there is nothing more for Claude to look for." };
  return withClaude(ask, own, async (a) => {
    noteAsked(db, user, "change", r.number, `what else ${r.number} could touch`);
    const mask = (t: string) => maskPeople(t, knownNames(db));
    const text = [
      `Kind of change: ${CHANGE_TYPES[c.type]}`,
      `Title: ${mask(r.title)}`,
      `The change: ${mask(r.details)}`,
      c.today_is ? `How it is today: ${mask(c.today_is)}` : "",
      c.reason ? `Why: ${mask(c.reason)}` : "",
      `Asked about:\n${asked.map((x) => `- ${x.area} (${AREAS[x.area]}): ${x.effect === null ? "not answered yet" : `${x.effect ? "an effect" : "no effect"}. ${mask(x.answer)}`}`).join("\n") || "(none)"}`,
      `Nobody asked about:\n${notAsked.map((x) => `- ${x} (${AREAS[x]})`).join("\n")}`,
    ].filter(Boolean).join("\n\n");
    const answer = await askJson<{ points?: { area?: string; text?: string }[] }>(a, { system: RULES, schema: SCHEMA, content: [{ type: "text", text: `<change number="${r.number}">\n${text}\n</change>` }] });
    const seen = new Set<string>();
    return (answer.points ?? [])
      .filter((x) => x?.area && notAsked.includes(x.area as Area) && clip(x.text, 400) && !seen.has(x.area) && seen.add(x.area))
      .map((x) => fromClaude(AREAS[x.area as Area], clip(x.text, 400), href));
  });
}
