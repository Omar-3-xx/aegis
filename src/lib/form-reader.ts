import { AegisError } from "./audit.ts";
import { sha256 } from "./files.ts";
import { PICTURES_ONLY } from "./law-151.ts";
import { matchNames, personIn, type NameRead } from "./name-match.ts";
import { askClaude, checksAgainst, fileContent, fileKind, readSource, type Ask } from "./sop-reader.ts";

/**
 * GEN-07: any form in AEGIS that takes a file can be filled from that file. The owner asked for it on 19 December
 * 2026, after DC-26 read any document into the SOP template: "not only SOPs, any document I upload".
 *
 * The screen sends the file and the fields of its own form (each with the label a person sees, and for a list, the
 * choices it offers). Claude copies into each field what the file says for it, in the file's own words; a field the
 * file does not answer stays empty. AEGIS then compares every copied text with the words it read from the file, and
 * lists what is not word for word in it, exactly as DC-26 does for an SOP.
 *
 * A list of people is never sent (Law 151 of 2020; the owner's "Match names in AEGIS", 20 December 2026): a choice
 * that shows a person AEGIS knows makes its field a field of people, asked for with no choices at all. Claude writes
 * the names the file gives for it, and AEGIS matches them to the form's own choices itself (name-match.ts).
 *
 * Nothing is saved by reading. The fields are filled on the screen, the person checks them against the file and
 * saves the form as they always do; the file itself stays in the form and is kept with the record when the form
 * keeps its file.
 */

export type FieldKind = "text" | "long" | "date" | "number" | "choice" | "choices";
export type FieldSpec = { name: string; label: string; kind: FieldKind; options?: string[] };
export type FieldValues = Record<string, string | string[]>;
export type FormRead = { values: FieldValues; filled: string[]; checks: string[]; file: { file: string; sha256: string } };

const MAX_FIELDS = 60;
const MAX_OPTIONS = 300;
const KINDS = new Set<FieldKind>(["text", "long", "date", "number", "choice", "choices"]);
const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** The fields as the screen sent them, kept to what can be asked: a name, a label, a kind and its choices. */
export function cleanFields(raw: unknown): FieldSpec[] {
  if (!Array.isArray(raw)) throw new AegisError("This form has no fields to fill.");
  const seen = new Set<string>();
  const out: FieldSpec[] = [];
  for (const f of raw.slice(0, MAX_FIELDS) as Partial<FieldSpec>[]) {
    const name = clip(f?.name, 80);
    const kind = f?.kind as FieldKind;
    if (!name || seen.has(name) || !KINDS.has(kind)) continue;
    const options = kind === "choice" || kind === "choices"
      ? [...new Set((Array.isArray(f.options) ? f.options : []).map((o) => clip(o, 200)).filter(Boolean))].slice(0, MAX_OPTIONS)
      : undefined;
    if (options && !options.length) continue;
    seen.add(name);
    out.push({ name, label: clip(f.label, 200) || name, kind, ...(options ? { options } : {}) });
  }
  if (!out.length) throw new AegisError("This form has no fields to fill.");
  return out;
}

/** Each field is asked for by its place (f1, f2 …): a field's own name never reaches Claude, only its label. */
const key = (i: number) => `f${i + 1}`;

const NAMES = {
  type: "array",
  items: { type: "object", properties: { written: { type: "string" }, latin: { type: "string" } }, required: ["written", "latin"], additionalProperties: false },
};

/** Which fields list people: a choice shows the whole name of someone AEGIS knows. Their choices never reach Claude. */
export function peopleFields(fields: FieldSpec[], known: readonly string[]): boolean[] {
  return fields.map((f) => !!f.options?.some((o) => personIn(o, known)));
}

export function answerSchema(fields: FieldSpec[], people: boolean[] = []): object {
  const properties: Record<string, object> = {};
  fields.forEach((f, i) => {
    properties[key(i)] =
      people[i] ? NAMES
      : f.kind === "choice" ? { type: "string", enum: [...f.options!, ""] }
        : f.kind === "choices" ? { type: "array", items: { type: "string", enum: f.options! } }
          : { type: "string" };
  });
  return {
    type: "object",
    properties: { is_document: { type: "boolean" }, ...properties, unreadable: { type: "array", items: { type: "string" } } },
    required: ["is_document", ...fields.map((_, i) => key(i)), "unreadable"],
    additionalProperties: false,
  };
}

const RULES = `You fill in a form of Sato Pharma's quality management system, AEGIS, from a document a person has just chosen. You COPY; you never write.

- Each field is named by its label. Put in each field what the document itself says for it, in the document's own words: the same wording, spelling, figures, units, codes and names. Never summarise, rephrase, correct, complete or translate, and add nothing of your own. Arabic stays Arabic; English stays English.
- A field the document does not answer stays empty (""). Never guess, never infer, never fill a field from general knowledge. An empty field is always better than a wrong one.
- A short field takes a short answer (a name, a title, a code, a number). A long field may take the whole passage that answers it, its lines kept; a table stays a table, one line a row, its cells between "|".
- One sentence the page broke over two lines is one line: a line ends only where the document starts a new paragraph, a new numbered line, a bullet or a table row.
- A date field takes the date the document gives for it, written YYYY-MM-DD; a date that is not complete stays empty.
- A number field takes the number only, as the document writes it.
- A field with choices takes only one of its choices, exactly as written there, or "" when the document does not clearly say which.
- A field with several choices takes every choice the document clearly names, and nothing else.
- A field of people has no choices: list each person the document names for it (for "the one person", only that one), every name in "written" exactly as the document writes it, Arabic as Arabic, and in "latin" the same name in English letters as it is usually spelt in Egypt (the same text when it is already in English letters). Leave out a title such as Dr or Eng. A name you cannot read is not listed. AEGIS matches the names to its people itself.
- A scan or a photograph: read every word as it is printed or written. A word you cannot read is written [unreadable] where it stands, and named in "unreadable" with the field it is in.
- If the file is not a document at all (a photograph of something else, an empty page), set "is_document" to false and leave every field empty. Otherwise "is_document" is true.`;

function describe(fields: FieldSpec[], people: boolean[]): string {
  return fields
    .map((f, i) => {
      if (people[i]) return `${key(i)}: ${f.label} (people: ${f.kind === "choices" ? "every person" : "the one person"} the document names for it)`;
      const what = { text: "short text", long: "long text", date: "date, YYYY-MM-DD", number: "number", choice: "one of these choices", choices: "any of these choices" }[f.kind];
      const choices = f.options ? `\n${f.options.map((o) => `   - ${o}`).join("\n")}` : "";
      return `${key(i)}: ${f.label} (${what})${choices}`;
    })
    .join("\n");
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A photograph by its own first bytes, whatever its name says. */
function isPicture(bytes: Uint8Array, name: string): boolean {
  try {
    return fileKind(bytes, name).kind === "image";
  } catch {
    return false;
  }
}
const SHORT_PDF_CHARS = 20;

/**
 * GEN-07: reads a file into the fields of a form. Nothing is saved; what came back is listed for the person to check.
 * GEN-08: `only: "picture"` (a complaint) reads a photograph and refuses any other file before anything is sent.
 * `known`: every person whose name AEGIS keeps (knownNames), so that a list of them is matched here, never sent.
 */
export async function readIntoFields(bytes: Uint8Array, name: string, rawFields: unknown, known: readonly string[], ask: Ask = askClaude, only?: "picture"): Promise<FormRead> {
  const fields = cleanFields(rawFields);
  const people = peopleFields(fields, known);
  if (only === "picture" && !isPicture(bytes, name)) throw new AegisError(PICTURES_ONLY);
  // A form's file is often one short page (a certificate, a note): a PDF with a few words of its own is not a scan.
  const source = await readSource(bytes, name, SHORT_PDF_CHARS);
  let answer: Record<string, unknown>;
  try {
    answer = JSON.parse(
      await ask({
        system: RULES,
        content: [...fileContent(source), { type: "text", text: `The fields of the form, each with its label:\n\n${describe(fields, people)}` }],
        schema: answerSchema(fields, people),
      }),
    ) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof AegisError) throw error;
    if (error instanceof SyntaxError) throw new AegisError("Claude's answer could not be read. Read the file again.");
    throw error;
  }
  if (answer.is_document === false) throw new AegisError(`${name} does not look like a document. Choose the document's own file.`);
  const values: FieldValues = {};
  const notes: string[] = [];
  const matched: string[] = [];
  fields.forEach((f, i) => {
    const v = answer[key(i)];
    if (people[i]) {
      const read = Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as NameRead[]).slice(0, 300) : [];
      if (!read.length) return;
      const m = matchNames(read, f.options!, known);
      if (f.kind === "choices" && m.picked.length) values[f.name] = m.picked;
      if (f.kind === "choice" && m.picked.length === 1 && read.length === 1) values[f.name] = m.picked[0];
      if (f.kind === "choice" && (m.picked.length !== 1 || read.length !== 1)) notes.push(`${f.label}: the file names ${read.map((r) => `“${String(r.written || r.latin).trim()}”`).join(", ")}, which AEGIS could not match to one person, so it was left for you.`);
      else {
        if (m.notFound.length) notes.push(`${f.label}: not ticked, as AEGIS found no one by these names among its choices: ${m.notFound.join(", ")}. Check them against the list yourself.`);
        if (m.unsure.length) notes.push(`${f.label}: not ticked, as each fits more than one person: ${m.unsure.join("; ")}. Tick the right one yourself.`);
      }
      if (values[f.name] !== undefined) matched.push(f.label);
      return;
    }
    if (f.kind === "choices") {
      const picked = Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && f.options!.includes(x)))] : [];
      if (picked.length) values[f.name] = picked;
      return;
    }
    const s = typeof v === "string" ? v.trim() : "";
    if (!s) return;
    if (f.kind === "choice" && !f.options!.includes(s)) return;
    if (f.kind === "date" && !DATE.test(s)) {
      notes.push(`${f.label}: the file's date could not be written as a date, so it was left for you.`);
      return;
    }
    if (f.kind === "number" && !/^-?\d+([.,]\d+)?$/.test(s)) return;
    values[f.name] = f.kind === "long" ? s.slice(0, 20_000) : s.replace(/\s+/g, " ").slice(0, 1_000);
  });
  const filled = fields.filter((f) => values[f.name] !== undefined).map((f) => f.label);
  if (!filled.length) throw new AegisError(`Claude found nothing in ${name} for this form's fields. Fill it in yourself.`);
  const unreadable = Array.isArray(answer.unreadable) ? answer.unreadable.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim().slice(0, 300)) : [];
  // Only free text is compared word for word: a date is rewritten as a date and a choice is the form's own wording.
  const copied = fields.filter((f) => (f.kind === "text" || f.kind === "long") && typeof values[f.name] === "string").map((f) => ({ where: f.label, text: values[f.name] as string }));
  const ticked = fields.filter((f) => f.kind === "choices" && values[f.name]);
  const dated = fields.filter((f) => f.kind === "date" && values[f.name]);
  const checks = [
    ...(unreadable.length ? [`Could not be read, marked [unreadable]: ${unreadable.join("; ")}.`] : []),
    ...(copied.length ? checksAgainst(copied, source) : []),
    ...(dated.length ? [`Dates written as dates from the file's own wording: ${dated.map((f) => f.label).join(", ")}. Check each against the file.`] : []),
    ...(ticked.length ? [`Ticked from the names in the file: ${ticked.map((f) => `${f.label} (${(values[f.name] as string[]).length})`).join(", ")}. Check every tick against the file.`] : []),
    ...(matched.length ? [`${matched.join(", ")}: Claude read the names in the file and AEGIS matched them to its own people. No list of people was sent to Claude.`] : []),
    ...notes,
  ];
  return { values, filled, checks, file: { file: name, sha256: sha256(bytes) } };
}
