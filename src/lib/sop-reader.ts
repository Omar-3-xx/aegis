import { AegisError } from "./audit.ts";
import { sha256 } from "./files.ts";
import { parseXml, saysNothing, wordAsText, wordNotRead, type Imported } from "./sop-import.ts";
import { normaliseSopText, type SopText, type WrittenKind } from "./sop-text.ts";
import { zipRead } from "./word.ts";

/**
 * DC-26: an SOP (or a form) is started from any document Quality already has: a PDF, a scan or a photograph of the
 * paper, an Excel or PowerPoint file, a text or web page, or a Word file not laid out in Quality's template. The owner
 * asked for it on 19 December 2026, after Phoenix's email composer, which builds an email out of an uploaded document.
 *
 * AEGIS reads what it can read itself: a Word file's paragraphs and tables, an Excel file's sheets, a PowerPoint
 * file's slides, a PDF's words, a CSV or web page. Claude (Anthropic) then puts the document into the sections of the
 * template, copying its words, never writing them; a PDF, a scan or a photograph goes to Claude whole, so the page
 * itself is read, its tables included.
 *
 * Three things learned from Phoenix are built in from the start:
 * - Tables stay tables. A Word or Excel table reaches Claude as rows and cells ("| a | b |"), never one cell a line;
 *   a PDF goes as the PDF, so its columns are seen, not guessed.
 * - Nothing is refused for what it contains. What Claude wrote is compared with the words AEGIS read from the file:
 *   a line not found word for word, a figure or a web address not in the file, is LISTED for the author to check.
 *   A scan or a photograph has no words to compare with, and the author is told so in one line.
 * - Any document: Word (.docx), PDF, Excel (.xlsx), PowerPoint (.pptx), pictures (JPEG, PNG, WebP, GIF; an iPhone
 *   photo is turned into a JPEG by the browser before it is sent), text, Markdown, CSV and web pages. An older
 *   Office file (.doc, .xls, .ppt) is asked for again in the newer format, in a plain sentence.
 *
 * Nothing is saved by reading: the text is put on the writing page, checked by the author and saved by them. The save
 * records the file's name, its fingerprint and that Claude placed it.
 */

export type FileKind =
  | { kind: "docx" | "xlsx" | "pptx" | "pdf" | "text" | "csv" | "html" }
  | { kind: "image"; media: "image/jpeg" | "image/png" | "image/gif" | "image/webp" };

/** Claude's model for reading documents. `AEGIS_READER_MODEL` changes it without a release. */
export const READER_MODEL = "claude-opus-5-5";
export const MAX_FILE = 15 * 1024 * 1024;
/** Claude reads a picture of at most 5 MB; the browser makes a photograph smaller than that before it is sent. */
const MAX_PICTURE = 5 * 1024 * 1024;
/** More words than this is not one SOP: it is said, never cut short in silence. */
const MAX_SOURCE_CHARS = 400_000;
/** Below this many letters and digits a PDF has no words of its own: it is a scan, read as a picture. */
const MIN_PDF_CHARS = 200;

const OLD_OFFICE = "That is an older Office file (.doc, .xls or .ppt). Open it, save it as a Word (.docx), Excel (.xlsx) or PowerPoint (.pptx) file, or as a PDF, and read that file.";
const HEIC = "That is an iPhone photo (HEIC), which this browser cannot turn into a JPEG. On the iPhone, share it as a JPEG (or choose Settings, Camera, Formats, Most Compatible), or take a screenshot of it, and read that.";
const UNKNOWN = "AEGIS cannot read that kind of file. Read a Word, PDF, Excel or PowerPoint file, a picture (JPEG or PNG), or a text, CSV or web page.";

const starts = (b: Uint8Array, ...bytes: number[]) => bytes.every((x, i) => b[i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** What the file is, by its own first bytes (and, for a zip, by what is inside it); the name decides only for text. */
export function fileKind(bytes: Uint8Array, name: string): FileKind {
  if (!bytes.length) throw new AegisError("That file is empty.");
  if (ascii(bytes, 0, 5) === "%PDF-") return { kind: "pdf" };
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) throw new AegisError(OLD_OFFICE);
  if (starts(bytes, 0xff, 0xd8, 0xff)) return { kind: "image", media: "image/jpeg" };
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47)) return { kind: "image", media: "image/png" };
  if (ascii(bytes, 0, 3) === "GIF") return { kind: "image", media: "image/gif" };
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return { kind: "image", media: "image/webp" };
  if (ascii(bytes, 4, 8) === "ftyp" && /^(heic|heix|hevc|mif1|msf1|heim|heis)$/.test(ascii(bytes, 8, 12))) throw new AegisError(HEIC);
  if (starts(bytes, 0x50, 0x4b, 0x03, 0x04)) {
    let names: string[];
    try {
      names = zipNames(bytes);
    } catch {
      throw new AegisError("That file is damaged. Open it, save it again, and read the new file.");
    }
    if (names.includes("word/document.xml")) return { kind: "docx" };
    if (names.includes("xl/workbook.xml")) return { kind: "xlsx" };
    if (names.includes("ppt/presentation.xml")) return { kind: "pptx" };
    throw new AegisError(UNKNOWN);
  }
  const lower = name.toLowerCase();
  if (bytes.subarray(0, 8000).includes(0)) throw new AegisError(UNKNOWN);
  if (/\.csv$/.test(lower)) return { kind: "csv" };
  if (/\.x?html?$/.test(lower)) return { kind: "html" };
  if (/\.(txt|md|markdown|text)$/.test(lower)) return { kind: "text" };
  throw new AegisError(UNKNOWN);
}

/** The names of the parts inside a zip (a Word, Excel or PowerPoint file), read without unpacking any of them. */
function zipNames(bytes: Uint8Array): string[] {
  const names: string[] = [];
  zipRead(bytes, { only: (n) => (names.push(n), false) });
  return names;
}

// ── Reading the words out of a file ──

type El = { name: string; attrs: Record<string, string>; kids: (El | string)[] };
const els = (el: El, name: string): El[] => el.kids.filter((k): k is El => typeof k !== "string" && k.name === name);
function all(el: El, name: string, out: El[] = []): El[] {
  for (const k of el.kids) {
    if (typeof k === "string") continue;
    if (k.name === name) out.push(k);
    else all(k, name, out);
  }
  return out;
}
/** Every piece of text under an element, in order (the <t> runs of a cell, a paragraph or a shared string). */
function words(el: El, tag: string): string {
  return all(el, tag).map((t) => t.kids.filter((k): k is string => typeof k === "string").join("")).join("");
}
const cell = (s: string) => s.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
const row = (cells: string[]) => `| ${cells.map(cell).join(" | ")} |`;

function parts(bytes: Uint8Array, wanted: (n: string) => boolean): Map<string, string> {
  try {
    return new Map(zipRead(bytes, { only: wanted, maxBytes: 40 * 1024 * 1024 }).map((e) => [e.name, e.data.toString("utf8")]));
  } catch {
    throw new AegisError("That file is damaged, or too large to unpack. Open it, save it again, and read the new file.");
  }
}

/** Column A is 0, B is 1 … AA is 26, from a cell's reference ("C12"). */
function column(ref: string | undefined, fallback: number): number {
  const letters = /^([A-Z]+)/.exec(ref ?? "")?.[1];
  if (!letters) return fallback;
  return [...letters].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;
}

/** An Excel file: each sheet under its name, as a table, its empty rows and columns left out. */
export function excelText(bytes: Uint8Array): string {
  const p = parts(bytes, (n) => n === "xl/workbook.xml" || n === "xl/sharedStrings.xml" || n === "xl/_rels/workbook.xml.rels" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const shared = all(parseXml(p.get("xl/sharedStrings.xml") ?? ""), "si").map((si) => words(si, "t"));
  const rels = new Map(all(parseXml(p.get("xl/_rels/workbook.xml.rels") ?? ""), "Relationship").map((r) => [r.attrs.Id, r.attrs.Target]));
  const sheets = all(parseXml(p.get("xl/workbook.xml") ?? ""), "sheet").map((s, i) => {
    const target = rels.get(s.attrs["r:id"]) ?? `worksheets/sheet${i + 1}.xml`;
    return { name: s.attrs.name ?? `Sheet ${i + 1}`, path: `xl/${target.replace(/^\/?xl\//, "").replace(/^\//, "")}` };
  });
  const out: string[] = [];
  for (const sheet of sheets) {
    const xml = p.get(sheet.path);
    if (!xml) continue;
    const grid: string[][] = [];
    for (const r of all(parseXml(xml), "row")) {
      const cells: string[] = [];
      els(r, "c").forEach((c, i) => {
        const v = els(c, "v")[0];
        const raw = v ? v.kids.filter((k): k is string => typeof k === "string").join("") : "";
        const value = c.attrs.t === "s" ? (shared[Number(raw)] ?? "") : c.attrs.t === "inlineStr" ? words(c, "t") : raw;
        cells[column(c.attrs.r, i)] = value;
      });
      if (cells.some((x) => x && x.trim())) grid.push(Array.from(cells, (x) => x ?? ""));
    }
    if (!grid.length) continue;
    const used = Array.from({ length: Math.max(...grid.map((g) => g.length)) }, (_, i) => grid.some((g) => (g[i] ?? "").trim()));
    out.push(`Sheet: ${sheet.name}`, ...grid.map((g) => row(used.map((u, i) => (u ? g[i] ?? "" : null)).filter((x): x is string => x !== null))), "");
  }
  return out.join("\n").trim();
}

/** A PowerPoint file: each slide in order, its paragraphs as lines and its tables as tables. */
export function slidesText(bytes: Uint8Array): string {
  const p = parts(bytes, (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  const order = [...p.keys()].sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  const out: string[] = [];
  order.forEach((path, i) => {
    const lines: string[] = [];
    const walk = (el: El) => {
      for (const k of el.kids) {
        if (typeof k === "string") continue;
        if (k.name === "a:tbl") {
          for (const tr of all(k, "a:tr")) lines.push(row(els(tr, "a:tc").map((tc) => all(tc, "a:p").map((ap) => words(ap, "a:t")).join(" "))));
          lines.push("");
        } else if (k.name === "a:p") {
          const t = words(k, "a:t").trim();
          if (t) lines.push(all(k, "a:buChar").length ? `- ${t}` : t);
        } else walk(k);
      }
    };
    walk(parseXml(p.get(path)!));
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length) out.push(`Slide ${i + 1}`, ...lines, "");
  });
  return out.join("\n").trim();
}

/** A CSV file as a table: commas between cells, quotes around a cell that holds a comma or a line break. */
export function csvText(raw: string): string {
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = "";
  let quoted = false;
  const s = raw.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') (field += '"'), i++;
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === ";") cur.push(field), (field = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      cur.push(field), rows.push(cur), (cur = []), (field = "");
    } else field += c;
  }
  if (field || cur.length) cur.push(field), rows.push(cur);
  return rows.filter((r) => r.some((x) => x.trim())).map(row).join("\n");
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** A web page's words: its tables as tables, its list items as bullets, nothing that runs. */
export function htmlText(raw: string): string {
  const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITY[e.toLowerCase()] ?? all;
  });
  let s = raw.replace(/<!--[\s\S]*?-->/g, " ");
  for (const tag of ["script", "style", "head", "template", "noscript", "svg"]) s = s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}\\s*>`, "gi"), " ");
  s = s
    // A row is a line of its own, with no blank line after it: a blank line would end the table there.
    .replace(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi, (_, inner: string) => `\n${row([...inner.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi)].map((m) => decode(m[1].replace(/<[^>]+>/g, " "))))}`)
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/table|\/ul|\/ol|\/section|\/article)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decode(s)
    .split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A PDF's own words (empty for a scan). */
export async function pdfWords(bytes: Uint8Array): Promise<string> {
  try {
    const { extractText } = await import("unpdf");
    return (await extractText(new Uint8Array(bytes), { mergePages: true })).text ?? "";
  } catch {
    return "";
  }
}

export type Source = {
  name: string;
  kind: FileKind;
  /** The words AEGIS read from the file itself; empty for a scan or a photograph. */
  words: string;
  /** What goes to Claude: the words, or the file itself (a PDF or a picture). */
  send: { type: "text"; text: string } | { type: "pdf"; data: string } | { type: "image"; media: string; data: string };
};

/** Reads a file into what Claude is sent and what its answer is checked against. */
export async function readSource(bytes: Uint8Array, name: string, minPdfChars = MIN_PDF_CHARS): Promise<Source> {
  if (bytes.length > MAX_FILE) throw new AegisError("That file is larger than 15 MB. Save it without its pictures, or as a PDF, and read it again.");
  const kind = fileKind(bytes, name);
  const text = (t: string): Source => {
    const words = t.replace(/\r\n?/g, "\n").replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "").trim();
    if (!words) throw new AegisError("There are no words in that file.");
    if (words.length > MAX_SOURCE_CHARS) throw new AegisError("That file is too long to read at once. Read the part you need, saved on its own.");
    return { name, kind, words, send: { type: "text", text: words } };
  };
  switch (kind.kind) {
    case "docx":
      return text(wordAsText(bytes));
    case "xlsx":
      return text(excelText(bytes));
    case "pptx":
      return text(slidesText(bytes));
    case "csv":
      return text(csvText(Buffer.from(bytes).toString("utf8")));
    case "html":
      return text(htmlText(Buffer.from(bytes).toString("utf8")));
    case "text":
      return text(Buffer.from(bytes).toString("utf8"));
    case "pdf": {
      const found = (await pdfWords(bytes)).trim();
      const readable = (found.match(/[\p{L}\p{N}]/gu) ?? []).length >= minPdfChars;
      return { name, kind, words: readable ? found : "", send: { type: "pdf", data: Buffer.from(bytes).toString("base64") } };
    }
    case "image":
      if (bytes.length > MAX_PICTURE) throw new AegisError("That picture is larger than 5 MB. Take it again at a smaller size, or save it as a PDF, and read that.");
      return { name, kind, words: "", send: { type: "image", media: kind.media, data: Buffer.from(bytes).toString("base64") } };
  }
}

// ── What Claude is asked, and what it answers ──

const pair = { type: "object", properties: { term: { type: "string" }, meaning: { type: "string" } }, required: ["term", "meaning"], additionalProperties: false };
/** The shape of the answer: the template's sections, the forms the document lists, and what it left out. */
export const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    is_document: { type: "boolean" },
    purpose: { type: "string" },
    scope: { type: "string" },
    abbreviations: { type: "array", items: pair },
    definitions: { type: "array", items: pair },
    responsibilities: { type: "array", items: { type: "object", properties: { role: { type: "string" }, duties: { type: "string" } }, required: ["role", "duties"], additionalProperties: false } },
    procedure: { type: "array", items: { type: "object", properties: { heading: { type: "string" }, text: { type: "string" } }, required: ["heading", "text"], additionalProperties: false } },
    references: { type: "array", items: { type: "string" } },
    appendices: { type: "array", items: { type: "object", properties: { title: { type: "string" }, text: { type: "string" } }, required: ["title", "text"], additionalProperties: false } },
    forms: { type: "array", items: { type: "object", properties: { code: { type: "string" }, title: { type: "string" } }, required: ["code", "title"], additionalProperties: false } },
    left_out: { type: "array", items: { type: "string" } },
    unreadable: { type: "array", items: { type: "string" } },
  },
  required: ["is_document", "purpose", "scope", "abbreviations", "definitions", "responsibilities", "procedure", "references", "appendices", "forms", "left_out", "unreadable"],
  additionalProperties: false,
} as const;

const COMMON = `You move a document into the template of Sato Pharma's quality management system, AEGIS. You COPY; you never write.

- Copy the document's own words exactly: the same wording, spelling, figures, units, codes, names and order. Never summarise, shorten, rephrase, correct, complete or translate anything, and add nothing of your own. Arabic stays Arabic; English stays English.
- A scan or a photograph: read every word as it is printed or written. A word you cannot read is written [unreadable] where it stands, and named in "unreadable" with where it is.
- A part of the template the document does not have stays empty ("" or []). Never fill a section in yourself.
- A numbered line starts with its number and a full stop: "1. ", "1.1. ". A bullet starts its line with "- ".
- A table stays a table: one line a row, its cells between "|", the heading row first, every row with the same number of cells, for example "| Element | Meaning | Example |". A "|" inside a cell becomes "/". Never turn a table into sentences, or sentences into a table.
- One sentence the page broke over two lines is one line.
- Leave out what AEGIS prints itself, and name each thing you left out in "left_out": the page header and footer, logos, the block with the code, issue and dates, the table of signatures (prepared, reviewed, approved), the table of contents, and the change or revision history.
- A picture, a chart, a flow chart or a drawing cannot be copied: name it in "left_out", with where it was, in a few words.
- If the file is not a document at all (a photograph of something else, an empty page), set "is_document" to false and leave everything else empty. Otherwise "is_document" is true.`;

const SOP_RULES = `${COMMON}

The template's sections, in the order of the paper:
- purpose, scope: their text.
- abbreviations, definitions: one row per term, with its meaning.
- responsibilities: one row per role (a job title or department), with its duties.
- procedure: one entry per main step of the procedure (7.1, 7.2 … in Sato's SOPs; the procedure is section 7 of the template). "heading" is the step's heading without its number; "text" is everything under it. Inside step N, numbered statements are written "7.N.1. ", "7.N.1.1. " at the start of their line, in the order they come.
- references: one entry per reference, as written.
- appendices: one entry per appendix; "title" without its label ("Appendix II: Template" gives "Template"); "text" is its content.
- forms: the forms the document lists (for example "QAS001-F01 Document Change Request"), each with its code and title. They are not copied into the text: each form is added to the SOP on its own.`;

const FORM_RULES = `${COMMON}

This document is a FORM: a paper people fill in. Use only two parts of the template, and leave every other part empty:
- purpose: the instructions printed for the person who fills it in, if the form has any.
- appendices: the form itself, one entry per part of it; "title" is the part's heading, "text" is what it asks for: a line to fill in is written as its label followed by a colon and a line, "Name: ________________________", a table as a table (an empty cell is left empty), a box to tick as "☐ " and its label.`;

/**
 * What Claude is asked: its rules, the file, and the shape of its answer (the SOP template unless another is given).
 * `task` says whether a file is read (the default), a text is checked or a text is drafted (GEN-10), so that a failure
 * is told in the right words.
 */
export type Ask = (request: { system: string; content: unknown[]; schema?: object; task?: "read" | "check" | "draft" }) => Promise<string>;

/** The model that reads and checks, unless the server names another. */
export const readerModel = () => process.env.AEGIS_READER_MODEL?.trim() || READER_MODEL;
/** Whether this server has Claude's key. Without it every screen works by hand, as before. */
export const hasClaude = () => !!process.env.ANTHROPIC_API_KEY?.trim();

const SAID = {
  read: {
    key: "Reading this kind of file needs Claude, and its key is not set on this server yet (ANTHROPIC_API_KEY). A Word file in Quality's template is read without it.",
    busy: "Claude is busy. Wait a minute and read the file again.",
    reach: "Claude could not be reached. Check the connection and read the file again.",
    bad: "Claude could not open that file. Save it again, or as a PDF, and read that.",
    other: "Claude could not read the file just now. Read it again in a minute.",
    refused: "Claude declined to read that file. Type its words in yourself instead.",
    long: "That file is too long to read in one go. Read the part you need, saved on its own.",
  },
  check: {
    key: "Claude's part of this check needs its key on this server (ANTHROPIC_API_KEY).",
    busy: "Claude is busy. Wait a minute and check again.",
    reach: "Claude could not be reached. Check the connection and check again.",
    bad: "Claude could not take this check. Check again in a minute.",
    other: "Claude could not answer just now. Check again in a minute.",
    refused: "Claude declined this check.",
    long: "Claude's answer was too long to use. Check again.",
  },
  draft: {
    key: "Drafting needs Claude's key on this server (ANTHROPIC_API_KEY). Write it yourself, as before.",
    busy: "Claude is busy. Wait a minute and draft again.",
    reach: "Claude could not be reached. Check the connection and draft again.",
    bad: "Claude could not take this draft. Draft again in a minute, or write it yourself.",
    other: "Claude could not draft just now. Draft again in a minute, or write it yourself.",
    refused: "Claude declined to draft this. Write it yourself.",
    long: "Claude's draft was too long to use. Draft again.",
  },
} as const;

/** The real Claude: streamed (a long SOP is a long answer), with the server-side fallback for a refused request. */
export const askClaude: Ask = async ({ system, content, schema = ANSWER_SCHEMA, task = "read" }) => {
  const said = SAID[task];
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new AegisError(said.key);
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey: key, timeout: 10 * 60_000, maxRetries: 2 });
  const params = {
    model: readerModel(),
    max_tokens: 64_000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    output_config: { effort: process.env.AEGIS_READER_EFFORT?.trim() || "medium", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content }],
  };
  let message: { stop_reason: string | null; content: { type: string; text?: string }[] };
  try {
    // Fields newer than this SDK's types (the fallback) are sent as they are.
    message = (await client.beta.messages.stream(params as never).finalMessage()) as never;
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      throw new AegisError("Claude refused AEGIS's key. A System Administrator checks ANTHROPIC_API_KEY on the server.");
    }
    if (error instanceof Anthropic.RateLimitError) throw new AegisError(said.busy);
    if (error instanceof Anthropic.APIConnectionError) throw new AegisError(said.reach);
    if (error instanceof Anthropic.BadRequestError) throw new AegisError(said.bad);
    if (error instanceof Anthropic.APIError) throw new AegisError(said.other);
    throw error;
  }
  if (message.stop_reason === "refusal") throw new AegisError(said.refused);
  if (message.stop_reason === "max_tokens") throw new AegisError(said.long);
  return message.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
};

/** The file as Claude is given it: its words, or the PDF or the picture itself. */
export function fileContent(source: Source): unknown[] {
  const said = `The file is "${source.name}".`;
  const content: unknown[] =
    source.send.type === "text"
      ? [{ type: "text", text: `${said} Here are its words as AEGIS read them from the file (its tables already as "|" rows):\n\n<document>\n${source.send.text}\n</document>` }]
      : source.send.type === "pdf"
        ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: source.send.data }, title: source.name }, { type: "text", text: `${said} It is attached as a PDF.` }]
        : [{ type: "image", source: { type: "base64", media_type: source.send.media, data: source.send.data } }, { type: "text", text: `${said} It is a picture of the document.` }];
  return content;
}

/**
 * DC-27: a policy, a manual, a report or an appendix keeps its OWN sections, in its own order, under its own headings:
 * there is no template of Quality's to move it into.
 */
const DOCUMENT_RULES = `${COMMON}

This document is NOT moved into the SOP template: it keeps its own sections, in its own order, under its own headings. Use only these parts, and leave every other part empty:
- purpose: any text that comes before the first heading of the document (an introduction or a statement without a heading), else "".
- A section that only holds what AEGIS prints itself (a "Document control" or "Control page" section with the code, the issue, the signatures or the change history) is left out WHOLE, its heading and any sentence about it included, and named in "left_out".
- procedure: one entry per main section of the document, in order. "heading" is the section's heading without its number; "text" is everything under it, sub-headings included as lines of their own. Numbered statements keep their own numbers at the start of their line.
- references: one entry per reference, if the document has a list of references; else [].
- appendices: one entry per appendix or annex; "title" without its label; "text" is its content.
- forms: the forms the document lists, each with its code and title.`;

function request(source: Source, kind: WrittenKind): { system: string; content: unknown[] } {
  return { system: kind === "Form" ? FORM_RULES : kind === "Document" ? DOCUMENT_RULES : SOP_RULES, content: fileContent(source) };
}

// ── Checking what Claude wrote against the file ──

/** Words only, for comparing: no case, no numbering, bullets or table bars, every run of punctuation one space. */
export function plain(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
    .replace(/^\s*(\d{1,2}(\.\d{1,2})*[.)]|[-•*]|☐)\s+/gm, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const FIGURE = /\d+(?:[.,:/]\d+)*/g;
const LINK = /\bhttps?:\/\/[^\s|)\]>"]+/gi;

/** The lines of a part to compare: each table cell on its own, each other line as it is. */
function units(text: string): string[] {
  return text.split("\n").flatMap((l) => (l.trim().startsWith("|") ? l.split("|") : [l])).map((u) => u.trim()).filter(Boolean);
}

/** The places of the text, with a name a person finds on the page ("Procedure, 7.2 Drafting"). */
function places(t: SopText, kind: WrittenKind): { where: string; text: string }[] {
  const out: { where: string; text: string }[] = [];
  const add = (where: string, text: string) => text.trim() && out.push({ where, text });
  add(kind === "Form" ? "How to fill it in" : kind === "Document" ? "Introduction" : "Purpose", t.purpose);
  add("Scope", t.scope);
  t.abbreviations.forEach((p) => add("Abbreviations", `${p.term}\n${p.meaning}`));
  t.definitions.forEach((p) => add("Definitions", `${p.term}\n${p.meaning}`));
  t.responsibilities.forEach((d) => add("Responsibilities", `${d.role}\n${d.duties}`));
  t.procedure.forEach((s, i) => add(kind === "Document" ? `Section ${i + 1}${s.heading ? ` ${s.heading}` : ""}` : `Procedure, 7.${i + 1}${s.heading ? ` ${s.heading}` : ""}`, `${s.heading}\n${s.text}`));
  t.references.forEach((r) => add("References", r));
  t.appendices.forEach((a, i) => add(kind === "Form" ? `Part ${i + 1}` : `Appendix ${i + 1}`, `${a.title}\n${a.text}`));
  return out;
}

const MAX_LISTED = 12;
const quote = (s: string) => {
  const one = s.replace(/^\s*(\d{1,2}(\.\d{1,2})*[.)]|[-•*])\s+/, "").replace(/\s+/g, " ").trim();
  if (one.length <= 70) return `“${one}”`;
  const cut = one.slice(0, 70);
  return `“${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40))} …”`;
};

/**
 * What the author must check, in plain sentences: never a refusal. A scan or a photograph cannot be compared with
 * anything, and says so once. Otherwise each line not found word for word in the file, each figure and each web
 * address not in the file, is named with where it is on the page.
 */
export function checksFor(t: SopText, kind: WrittenKind, source: Source): string[] {
  return checksAgainst(places(t, kind), source);
}

/** DC-26, DC-27: the same check for any text read from a file, each part named as the person finds it on the screen. */
export function checksAgainst(parts: { where: string; text: string }[], source: Source): string[] {
  if (!source.words) {
    return [`${source.name} was read as a picture (a scan or a photograph), so AEGIS could not compare the text with the file. Read every word and every figure against the paper before you save.`];
  }
  const whole = ` ${plain(source.words)} `;
  const figures = new Set(source.words.replace(/^\s*\d{1,2}(\.\d{1,2})*[.)]\s+/gm, " ").match(FIGURE) ?? []);
  const links = new Set((source.words.match(LINK) ?? []).map((l) => l.replace(/[.,;]+$/, "")));
  const notWord: string[] = [];
  const notFigure: string[] = [];
  const notLink: string[] = [];
  for (const p of parts) {
    for (const u of units(p.text)) {
      const w = plain(u);
      if (w.length >= 8 && !whole.includes(` ${w} `)) notWord.push(`${p.where}: ${quote(u)}`);
      const body = u.replace(/^\s*\d{1,2}(\.\d{1,2})*[.)]\s+/, "");
      for (const f of (body.replace(LINK, " ").match(FIGURE) ?? [])) if (!figures.has(f)) notFigure.push(`${p.where}: ${f}`);
      for (const l of (body.match(LINK) ?? []).map((x) => x.replace(/[.,;]+$/, ""))) if (!links.has(l)) notLink.push(`${p.where}: ${l}`);
    }
  }
  const out: string[] = [];
  const list = (head: string, items: string[]) => {
    const unique = [...new Set(items)];
    if (!unique.length) return;
    const shown = unique.slice(0, MAX_LISTED);
    out.push(`${head}${unique.length > shown.length ? ` (the first ${shown.length} of ${unique.length})` : ""}: ${shown.join("; ")}.`);
  };
  list("Not word for word in the file, so compare with it", notWord);
  list("Figures not in the file", notFigure);
  list("Web addresses not in the file", notLink);
  if (source.kind.kind === "pdf" && out.length) out.push(`${source.name} is a PDF: its words were compared as AEGIS read them, so a line broken by a page header may be listed above although it is right.`);
  return out;
}

/**
 * DC-26: reads any document into the template with Claude, checks what came back against the file, and gives it to
 * the writing page like a Word file in Quality's template: nothing is saved here.
 */
export async function readAnyDocument(bytes: Uint8Array, name: string, kind: WrittenKind, ask: Ask = askClaude): Promise<Imported> {
  const source = await readSource(bytes, name);
  let answer: Record<string, unknown>;
  try {
    answer = JSON.parse(await ask(request(source, kind))) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof AegisError) throw error;
    if (error instanceof SyntaxError) throw new AegisError("Claude's answer could not be read. Read the file again.");
    throw error;
  }
  if (answer.is_document === false) throw new AegisError(`${name} does not look like a document. Read the document's own file.`);
  const text = normaliseSopText(
    kind === "Form" ? { purpose: answer.purpose, appendices: answer.appendices }
      : kind === "Document" ? { purpose: answer.purpose, procedure: answer.procedure, references: answer.references, appendices: answer.appendices }
        : answer,
  );
  // As in a Word file AEGIS reads itself: a heading's closing colon is not printed, and "N/A" is an empty part.
  text.procedure = text.procedure.map((s) => ({ ...s, heading: s.heading.replace(/\s*:\s*$/, "") }));
  text.references = text.references.filter((r) => !saysNothing(r));
  text.appendices = text.appendices
    .map((a) => ({ ...a, title: a.title.replace(/\s*:\s*$/, "") }))
    .filter((a) => !(saysNothing(a.text) && !a.title.trim()) && !(saysNothing(a.title) && !a.text.trim()));
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim().slice(0, 300)) : []);
  const forms = kind === "Form" || !Array.isArray(answer.forms) ? [] : (answer.forms as { code?: unknown; title?: unknown }[])
    .map((f) => ({ code: String(f?.code ?? "").trim().slice(0, 40), title: String(f?.title ?? "").trim().slice(0, 300) }))
    .filter((f) => f.title && !saysNothing(f.title));
  const names: [keyof SopText, string][] = kind === "Form"
    ? [["purpose", "how to fill it in"], ["appendices", "the form"]]
    : kind === "Document"
      ? [["purpose", "Introduction"], ["procedure", "Sections"], ["references", "References"], ["appendices", "Appendices"]]
      : [["purpose", "Purpose"], ["scope", "Scope"], ["abbreviations", "Abbreviations"], ["definitions", "Definitions"], ["responsibilities", "Responsibilities"], ["procedure", "Procedure"], ["references", "References"], ["appendices", "Appendices"]];
  const filled = (k: keyof SopText) => (typeof text[k] === "string" ? !!(text[k] as string).trim() : (text[k] as unknown[]).length > 0);
  const found = names.filter(([k]) => filled(k)).map(([, n]) => n);
  if (!found.length) throw new AegisError(`Claude found nothing in ${name} to put in the ${kind === "Form" ? "form" : kind === "Document" ? "document's sections" : "SOP's sections"}. Read the document's own file, or write it on this page.`);
  const leftOut = strings(answer.left_out);
  const unreadable = strings(answer.unreadable);
  const checks = [
    ...(unreadable.length ? [`Could not be read, marked [unreadable] on the page: ${unreadable.join("; ")}.`] : []),
    ...(source.kind.kind === "docx" ? wordNotRead(bytes) : []),
    ...checksFor(text, kind, source),
    ...(leftOut.length ? [`Left out, as AEGIS prints it itself or it cannot be copied: ${leftOut.join("; ")}.`] : []),
  ];
  return {
    text,
    found,
    notFound: names.filter(([k]) => !filled(k)).map(([, n]) => n),
    forms,
    file: { file: name, sha256: sha256(bytes), with: "Claude" },
    checks,
  };
}

// ── How often one person may ask ──

const asking = new Set<number>();
const asked = new Map<number, number[]>();
const PER_HOUR = 20;

/**
 * One reading at a time for each person, and at most 20 an hour: each reading sends a whole document to Claude, and
 * an SOP is read once or twice, not twenty times. Returns what to call when the reading is over.
 */
export function startReading(userId: number, now = Date.now()): () => void {
  if (asking.has(userId)) throw new AegisError("A file is still being read. Wait for it to finish.");
  const recent = (asked.get(userId) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= PER_HOUR) throw new AegisError("That is 20 files read in the last hour. Read the next one later, or write on this page.");
  asked.set(userId, [...recent, now]);
  asking.add(userId);
  return () => asking.delete(userId);
}
