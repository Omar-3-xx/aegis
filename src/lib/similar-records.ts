import { AegisError } from "./audit.ts";
import { askJson, clip, fromClaude, noteAsked, withClaude, type Advice } from "./claude-advice.ts";
import { maskPeople, namesFor } from "./name-match.ts";
import { getRecord, isEnded, KIND, recordHref, runs, seenBy, seenRecord, type Kind } from "./quality-record.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import { addMonths, cairoDay } from "./time.ts";
import type { User } from "./users.ts";

/**
 * GEN-09: the deviations, complaints, non-conformance reports and CAPAs that describe the same problem, found by what
 * they mean rather than by the words they share. CA-02 and CP-08 already find a CAPA or a complaint that shares words
 * or a product and defect; a torn blister seal written once as "seal open" and once as "foil damaged" shares neither.
 *
 * The candidates are only records this person may see, opened in the last two years and not withdrawn, the newest 300,
 * each by its number, title, what it touches, its product and maker, and the start of its description; a complaint's
 * description is never sent, since it holds what the complainant said (Law 151 of 2020). Never a person's name. Claude names at most eight, each with why; AEGIS keeps only numbers it sent, and shows each as a link. Whether
 * two records are one problem stays the owner's call.
 */

export const SIMILAR_KINDS: readonly Kind[] = ["deviation", "complaint", "nonconformance", "capa"];
const CANDIDATES = 300;
const MAX_FOUND = 8;
const MONTHS = 24;

type Row = { id: number; kind: Kind; number: string; title: string; details: string; touches: string; product: string | null; maker: string | null; complainant: string | null };

// A complaint's description is what the complainant said, which may hold their health details (Law 151 of 2020): never sent.
const COLUMNS = `r.id, r.kind, r.number, r.title, CASE WHEN r.kind = 'complaint' THEN '' ELSE r.details END AS details, r.touches,
  COALESCE((SELECT x.product FROM cp_complaints x WHERE x.record_id = r.id), (SELECT x.product FROM nc_reports x WHERE x.record_id = r.id), (SELECT x.product FROM dv_batches x WHERE x.record_id = r.id ORDER BY x.id LIMIT 1)) AS product,
  NULLIF(COALESCE((SELECT x.maker FROM cp_complaints x WHERE x.record_id = r.id), (SELECT x.maker FROM nc_reports x WHERE x.record_id = r.id), (SELECT x.maker FROM dv_deviations x WHERE x.record_id = r.id)), '') AS maker,
  (SELECT x.from_name FROM cp_complaints x WHERE x.record_id = r.id) AS complainant`;

/** Every free text of a record, with the people AEGIS knows, its complainant, e-mail addresses and telephone numbers taken out. */
function masked(db: Db, r: Row): Row {
  const names = namesFor(db, r.complainant);
  const m = (t: string) => maskPeople(t, names);
  return { ...r, title: m(r.title), details: m(r.details), touches: m(r.touches), product: r.product && m(r.product), maker: r.maker && m(r.maker) };
}

const line = (r: Row, details: number) =>
  [`${r.number} (${KIND[r.kind].one})`, `Title: ${clip(r.title, 200)}`, r.product ? `Product: ${clip(r.product, 120)}` : "", r.maker ? `Maker: ${clip(r.maker, 120)}` : "", r.touches ? `Touches: ${clip(r.touches, 200)}` : "", r.details ? `Description: ${clip(r.details, details)}` : ""]
    .filter(Boolean)
    .join("\n");

const RULES = `You help Quality at Sato Pharma see whether a problem has happened before. You are given one record (a deviation, a complaint, a non-conformance report or a CAPA) and a list of earlier records. Name the earlier records that describe the same problem: the same failure in the same kind of product, pack, process or equipment, even in other words or another language. A record that only shares a product, a maker or a general topic is not the same problem. For each, say in one plain sentence what the two have in common. Name at most eight, the closest first. Say nothing you are not sure of: an empty list is a good answer.`;

const SCHEMA = {
  type: "object",
  properties: { similar: { type: "array", items: { type: "object", properties: { number: { type: "string" }, why: { type: "string" } }, required: ["number", "why"], additionalProperties: false } } },
  required: ["similar"],
  additionalProperties: false,
} as const;

/** GEN-09: for its owner and Quality, while the record is open. */
export async function similarRecords(db: Db, user: User, recordId: number, ask: Ask | null, today = cairoDay()): Promise<Advice> {
  const any = getRecord(db, recordId);
  const r = any && SIMILAR_KINDS.includes(any.kind) ? seenRecord(db, user, any.kind, recordId) : null;
  if (!r) throw new AegisError("That record is not in your list.");
  if (!runs(user, r)) throw new AegisError("Only its owner, or Quality, looks for similar records.");
  if (isEnded(r)) throw new AegisError(`${r.number} is ended, so nothing is looked for now.`);
  const seen = seenBy(user);
  const me = db.prepare(`SELECT ${COLUMNS} FROM qa_records r WHERE r.id = ?`).get(r.id) as Row;
  const rows = db.prepare(
    `SELECT ${COLUMNS} FROM qa_records r WHERE r.kind IN (${SIMILAR_KINDS.map(() => "?").join(", ")}) AND r.id <> ? AND r.state <> 'withdrawn' AND r.opened_on >= ? AND ${seen.sql}
     ORDER BY r.id DESC LIMIT ${CANDIDATES}`,
  ).all(...SIMILAR_KINDS, r.id, addMonths(today, -MONTHS), ...seen.args) as Row[];
  if (!rows.length) return { points: [], note: `No other record you can see was opened in the last ${MONTHS} months.` };
  return withClaude(ask, [], async (a) => {
    noteAsked(db, user, r.kind, r.number, `which records are like ${r.number}`);
    const answer = await askJson<{ similar?: { number?: string; why?: string }[] }>(a, {
      system: RULES,
      schema: SCHEMA,
      content: [
        { type: "text", text: `The record:\n<record>\n${line(masked(db, me), 2000)}\n</record>` },
        { type: "text", text: `The earlier records:\n<records>\n${rows.map((x) => line(masked(db, x), 400)).join("\n\n")}\n</records>` },
      ],
    });
    const byNumber = new Map(rows.map((x) => [x.number, x]));
    const found = new Set<string>();
    const points = [];
    for (const s of answer.similar ?? []) {
      const hit = byNumber.get(clip(s?.number, 30).toUpperCase());
      if (!hit || found.has(hit.number)) continue;
      found.add(hit.number);
      points.push(fromClaude(`${hit.number}: ${clip(hit.title, 80)}`, clip(s?.why, 300) || "Described as the same problem.", recordHref(hit)));
    }
    return points.slice(0, MAX_FOUND);
  });
}
