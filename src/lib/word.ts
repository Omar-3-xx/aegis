import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { AegisError } from "./audit.ts";

/**
 * DC-18: Word copies. A Word file (.docx) is a zip of XML parts, so AEGIS reads and writes it itself, with no
 * outside library: `markUncontrolled` puts the "Uncontrolled copy" line at the top of every page of an existing
 * Word file, and `tableDocx` writes a list or record as a new Word file with that line on every page.
 * A Word copy is never a controlled copy. The controlled file of an issue is always its approved PDF.
 */

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// ── The zip container ──

export type ZipEntry = { name: string; data: Buffer };

/**
 * Reads every file in a zip (stored or deflated, as Word writes them). `only` reads just the parts named; `maxBytes`
 * refuses parts that unpack to more than that together, so a crafted file cannot fill the server's memory.
 */
export function zipRead(bytes: Uint8Array, limits: { only?: (name: string) => boolean; maxBytes?: number } = {}): ZipEntry[] {
  const buf = Buffer.from(bytes);
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new AegisError("That file is not a Word (.docx) file.");
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  let unpacked = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new AegisError("That Word file is damaged.");
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/") || (limits.only && !limits.only(name))) continue;
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new AegisError("That Word file is damaged.");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new AegisError("That Word file uses a compression AEGIS cannot read.");
    const max = limits.maxBytes && Math.max(1, limits.maxBytes - unpacked);
    if (max && method === 0 && raw.length > max) throw new AegisError("That Word file is too large for AEGIS to read.");
    let data: Buffer;
    try {
      data = method === 0 ? Buffer.from(raw) : inflateRawSync(raw, max ? { maxOutputLength: max } : {});
    } catch {
      throw new AegisError(max ? "That Word file is too large for AEGIS to read, or it is damaged." : "That Word file is damaged.");
    }
    unpacked += data.length;
    entries.push({ name, data });
  }
  return entries;
}

/** Writes a zip. The date is fixed, so the same parts always give the same bytes. */
export function zipWrite(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10);
    head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBytes.length, 26);
    head.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(head, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

// ── Word XML ──

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const HEADER_TYPE = `${R}/header`;
const HEADER_CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml";
const RED = "C23A1E";
const HAIR = "C3C8CD";
const FONT = "Segoe UI";

export function xmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The red line every page of a Word copy carries. */
function bannerParagraph(banner: string): string {
  return `<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/><w:b/><w:color w:val="${RED}"/><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">${xmlText(banner)}</w:t></w:r></w:p>`;
}

function headerPart(banner: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W}" xmlns:r="${R}">${bannerParagraph(banner)}</w:hdr>`;
}

const PLACEHOLDER = "__aegis_uncontrolled_header__";

const on = (xml: string, tag: string) => {
  const m = xml.match(new RegExp(`<w:${tag}\\b([^>]*)/?>`));
  return !!m && !/w:val="(0|false|off)"/.test(m[1]);
};

/**
 * Puts the banner at the top of every page of a Word file. Each header the file already has gets the banner as
 * its first line, so the company's own header stays. Where a page would have no header at all, AEGIS adds one
 * that holds only the banner: the first section's missing default, first-page and even-page headers (a later
 * section with none of its own inherits them, as Word does).
 */
export function markUncontrolled(docx: Uint8Array, banner: string): Buffer {
  const entries = zipRead(docx);
  const part = (name: string) => entries.find((e) => e.name === name);
  const docPart = part("word/document.xml");
  if (!docPart) throw new AegisError("That file is not a Word (.docx) file.");
  const relsPart = part("word/_rels/document.xml.rels");
  const typesPart = part("[Content_Types].xml");
  if (!relsPart || !typesPart) throw new AegisError("That Word file is damaged.");

  // Every header the document uses, found through its own relationships, whatever the part is called.
  const rels = relsPart.data.toString("utf8");
  const headerParts = new Set(
    [...rels.matchAll(/<Relationship\b[^>]*>/g)]
      .map((m) => m[0])
      .filter((r) => r.includes(`Type="${HEADER_TYPE}"`))
      .map((r) => r.match(/Target="([^"]+)"/)?.[1] ?? "")
      .filter(Boolean)
      .map((t) => (t.startsWith("/") ? t.slice(1) : `word/${t}`)),
  );
  let marked = 0;
  for (const e of entries) {
    if (!headerParts.has(e.name)) continue;
    const xml = e.data.toString("utf8");
    const open = xml.match(/<w:hdr\b[^>]*>/);
    if (!open) continue;
    e.data = Buffer.from(xml.replace(open[0], open[0] + bannerParagraph(banner)), "utf8");
    marked++;
  }

  let doc = docPart.data.toString("utf8");
  const evenOdd = on(part("word/settings.xml")?.data.toString("utf8") ?? "", "evenAndOddHeaders");
  const seen = new Set<string>();
  let added = false;
  doc = doc.replace(/<w:sectPr\b([^>]*?)(\/>|>([\s\S]*?)<\/w:sectPr>)/g, (whole, attrs: string, _tail: string, body?: string) => {
    const inner = body ?? "";
    const types = new Set([...inner.matchAll(/<w:headerReference\b[^>]*w:type="(\w+)"/g)].map((m) => m[1]));
    const wanted = ["default", ...(on(inner, "titlePg") ? ["first"] : []), ...(evenOdd ? ["even"] : [])];
    const missing = wanted.filter((t) => !types.has(t) && !seen.has(t));
    for (const t of [...types, ...missing]) seen.add(t);
    if (!missing.length) return whole;
    added = true;
    const refs = missing.map((t) => `<w:headerReference w:type="${t}" r:id="${PLACEHOLDER}"/>`).join("");
    return `<w:sectPr${attrs}>${refs}${inner}</w:sectPr>`;
  });

  if (added) {
    // A file AEGIS marked before already holds its own header part: the new one takes the next free name.
    let n = 0;
    const suffix = () => (n ? String(n) : "");
    while (entries.some((e) => e.name === `word/headerAegisUncontrolled${suffix()}.xml`) || rels.includes(`Id="rIdAegisUncontrolled${suffix()}"`)) n++;
    const id = `rIdAegisUncontrolled${suffix()}`;
    const target = `headerAegisUncontrolled${suffix()}.xml`;
    doc = doc.replaceAll(PLACEHOLDER, id);
    if (!/<w:document\b[^>]*xmlns:r=/.test(doc)) doc = doc.replace(/<w:document\b/, `<w:document xmlns:r="${R}"`);
    docPart.data = Buffer.from(doc, "utf8");
    entries.push({ name: `word/${target}`, data: Buffer.from(headerPart(banner), "utf8") });
    relsPart.data = Buffer.from(rels.replace("</Relationships>", `<Relationship Id="${id}" Type="${HEADER_TYPE}" Target="${target}"/></Relationships>`), "utf8");
    typesPart.data = Buffer.from(
      typesPart.data.toString("utf8").replace("</Types>", `<Override PartName="/word/${target}" ContentType="${HEADER_CT}"/></Types>`),
      "utf8",
    );
  }
  if (!added && !marked) throw new AegisError("AEGIS could not mark this Word file. Attach the Word source again from Word.");
  return zipWrite(entries);
}

export type WordTable = {
  title: string;
  lines: string[];
  columns: { label: string; width: number }[];
  rows: string[][];
  banner: string;
  landscape?: boolean;
};

const cell = (text: string, width: number, head = false) =>
  `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>${String(text)
    .split("\n")
    .map(
      (line, i) =>
        `${i ? "<w:r><w:br/></w:r>" : ""}<w:r><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>${head ? `<w:b/><w:color w:val="61676D"/>` : ""}<w:sz w:val="${head ? 15 : 17}"/></w:rPr><w:t xml:space="preserve">${xmlText(line)}</w:t></w:r>`,
    )
    .join("")}</w:p></w:tc>`;

/** A list or record as a new Word file: its title, a few lines about it, then the table, with the banner on every page. */
export function tableDocx(t: WordTable): Buffer {
  const [pageW, pageH] = t.landscape ? [16838, 11906] : [11906, 16838];
  const margin = 1020;
  const usable = pageW - 2 * margin;
  const total = t.columns.reduce((s, c) => s + c.width, 0) || 1;
  const widths = t.columns.map((c) => Math.floor((c.width / total) * usable));
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${HAIR}"/>`;
  const table =
    `<w:tbl><w:tblPr><w:tblW w:w="${usable}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders>` +
    `<w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>` +
    `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${t.columns.map((c, i) => cell(c.label.toUpperCase(), widths[i], true)).join("")}</w:tr>` +
    t.rows.map((r) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${widths.map((w, i) => cell(r[i] ?? "", w)).join("")}</w:tr>`).join("") +
    `</w:tbl>`;
  const para = (text: string, size: number, color: string, bold = false, after = 80) =>
    `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>${bold ? "<w:b/>" : ""}<w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xmlText(text)}</w:t></w:r></w:p>`;
  const body =
    para("AEGIS · SATO QUALITY MANAGEMENT SYSTEM", 14, "61676D", true, 120) +
    para(t.title, 32, "15181B", false, 120) +
    t.lines.map((l) => para(l, 17, "30353A")).join("") +
    para("", 8, "30353A") +
    (t.rows.length ? table : para("Nothing to list.", 17, "61676D")) +
    para("", 8, "30353A") +
    `<w:sectPr><w:headerReference w:type="default" r:id="rIdAegisUncontrolled"/><w:pgSz w:w="${pageW}" w:h="${pageH}"${t.landscape ? ' w:orient="landscape"' : ""}/>` +
    `<w:pgMar w:top="1020" w:right="${margin}" w:bottom="1020" w:left="${margin}" w:header="510" w:footer="510" w:gutter="0"/></w:sectPr>`;
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}</w:body></w:document>`;
  const types =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/headerAegisUncontrolled.xml" ContentType="${HEADER_CT}"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS}">` +
    `<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS}"><Relationship Id="rIdAegisUncontrolled" Type="${HEADER_TYPE}" Target="headerAegisUncontrolled.xml"/></Relationships>`;
  const core =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
    `<dc:title>${xmlText(t.title)}</dc:title><dc:creator>AEGIS</dc:creator><dc:description>${xmlText(t.banner)}</dc:description></cp:coreProperties>`;
  const utf = (s: string) => Buffer.from(s, "utf8");
  return zipWrite([
    { name: "[Content_Types].xml", data: utf(types) },
    { name: "_rels/.rels", data: utf(rootRels) },
    { name: "docProps/core.xml", data: utf(core) },
    { name: "word/document.xml", data: utf(docXml) },
    { name: "word/_rels/document.xml.rels", data: utf(docRels) },
    { name: "word/headerAegisUncontrolled.xml", data: utf(headerPart(t.banner)) },
  ]);
}

/** True when the bytes are a Word file AEGIS can mark: a zip holding word/document.xml. */
export function isDocx(bytes: Uint8Array): boolean {
  try {
    return zipRead(bytes).some((e) => e.name === "word/document.xml");
  } catch {
    return false;
  }
}
