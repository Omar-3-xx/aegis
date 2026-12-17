import fontkit from "@pdf-lib/fontkit";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { degrees, EncryptedPDFError, PDFDocument, rgb, type PDFEmbeddedPage, type PDFFont, type PDFPage } from "pdf-lib";
import qrcode from "qrcode-generator";
import { AegisError } from "./audit.ts";
import { copyNo, type CopyRow } from "./copies.ts";
import { codeWithVersion, pad } from "./documents.ts";
import { showDate, showTime } from "./time.ts";

/**
 * PC-02: the paper of a numbered copy. Every page of the issue is set a little smaller, so the blue stamp stands beside
 * the words and never over them: "Controlled Copy", its number, the document and issue, its place and its person, and a
 * code that opens the copy in AEGIS, where anyone holding the paper sees whether it is still the issue in use.
 */
const EDGE = 15; // what an office printer leaves white
const HEAD = 35;
const FOOT = 11;
const GAP = 5;
const BLUE = rgb(0.1, 0.27, 0.6);

/** The letters the stamp has: the Latin face of the AEGIS labels (Barlow Semi Condensed, SIL OFL, src/fonts). */
const latin = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

/** Text no wider than its space: it is set smaller, never cut. */
function fitted(page: PDFPage, text: string, font: PDFFont, at: { x: number; y: number; size: number; width: number; right?: boolean }) {
  const words = latin(text);
  const size = Math.min(at.size, at.width / font.widthOfTextAtSize(words, 1));
  page.drawText(words, { x: at.right ? at.x + at.width - font.widthOfTextAtSize(words, size) : at.x, y: at.y, size, font, color: BLUE });
}

/** A square code, drawn as plain squares with its white margin left around it. */
function drawCode(page: PDFPage, value: string, x: number, y: number, side: number) {
  const qr = qrcode(0, "L");
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  const unit = side / n;
  for (let row = 0; row < n; row++) {
    for (let from = 0; from < n; from++) {
      if (!qr.isDark(row, from)) continue;
      let to = from;
      while (to + 1 < n && qr.isDark(row, to + 1)) to++;
      page.drawRectangle({ x: x + from * unit, y: y + side - (row + 1) * unit, width: (to - from + 1) * unit, height: unit, color: rgb(0, 0, 0) });
      from = to;
    }
  }
}

export type CopyPrint = { copy: CopyRow; print: number; by: string; at: string; link: string };

/** One paper with every copy asked for, one after another. They are all of the same issue, so its pages are read once. */
export async function stampCopies(bytes: Uint8Array, prints: CopyPrint[]): Promise<Uint8Array> {
  let source: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    source = await PDFDocument.load(bytes);
  } catch (error) {
    throw new AegisError(error instanceof EncryptedPDFError
      ? "This issue's PDF is locked with a password, so AEGIS cannot put the stamp on it. Nothing was recorded."
      : "This issue's PDF cannot be read, so AEGIS cannot put the stamp on it. Nothing was recorded.");
  }
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const face = (weight: number) => readFileSync(join(process.cwd(), "src", "fonts", `barlow-semi-condensed-latin-${weight}-normal.woff`));
  const font = await out.embedFont(face(400), { subset: true });
  const bold = await out.embedFont(face(600), { subset: true });
  const name = `${codeWithVersion(prints[0].copy, prints[0].copy.issue_no)} issue ${pad(prints[0].copy.issue_no, 2)}`;
  const pages: { box: ReturnType<PDFPage["getCropBox"]>; turn: number; paper: PDFEmbeddedPage | null }[] = [];
  for (const from of source.getPages()) {
    const box = from.getCropBox();
    const turn = ((from.getRotation().angle % 360) + 360) % 360;
    // An empty page has nothing to set, and is stamped all the same.
    const paper = from.node.Contents() ? await out.embedPage(from, { left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height }) : null;
    pages.push({ box, turn, paper });
  }

  for (const p of prints) for (const [n, { box, turn, paper }] of pages.entries()) {
    const c = p.copy;
    const [width, height] = turn % 180 ? [box.height, box.width] : [box.width, box.height];
    const page = out.addPage([width, height]);
    const top = EDGE + HEAD + GAP;
    const scale = (height - top - EDGE - FOOT - GAP) / height;

    if (paper) {
      const [w, h] = [box.width * scale, box.height * scale];
      const x = (width - width * scale) / 2;
      const y = EDGE + FOOT + GAP;
      const start = turn === 90 ? { x, y: y + w } : turn === 180 ? { x: x + w, y: y + h } : turn === 270 ? { x: x + h, y } : { x, y };
      page.drawPage(paper, { ...start, width: w, height: h, rotate: degrees(-turn) });
    }

    // The stamp: a double frame, the words and the number of the copy, then what it is a copy of and who keeps it where.
    const y = height - EDGE - HEAD;
    const right = width - EDGE - HEAD - 7;
    const frame = { x: EDGE, y, width: right - EDGE, height: HEAD, borderColor: BLUE };
    page.drawRectangle({ ...frame, borderWidth: 1.4 });
    page.drawRectangle({ x: frame.x + 2.4, y: y + 2.4, width: frame.width - 4.8, height: HEAD - 4.8, borderColor: BLUE, borderWidth: 0.4 });
    const words = Math.min(150, frame.width * 0.34);
    page.drawLine({ start: { x: frame.x + words, y: y + 2.4 }, end: { x: frame.x + words, y: y + HEAD - 2.4 }, thickness: 0.4, color: BLUE });
    fitted(page, "CONTROLLED COPY", bold, { x: frame.x + 8, y: y + 19, size: 13, width: words - 16 });
    fitted(page, `COPY No. ${copyNo(c)}`, bold, { x: frame.x + 8, y: y + 7, size: 10, width: words - 16 });
    const rest = { x: frame.x + words + 8, width: frame.width - words - 16 };
    fitted(page, `${name}   ${c.title}`, bold, { ...rest, y: y + 21, size: 9 });
    fitted(page, `${c.department_name}, ${c.place}. Kept by ${c.holder}`, font, { ...rest, y: y + 9, size: 8.5 });
    drawCode(page, p.link, width - EDGE - HEAD, y, HEAD);

    const foot = [`Printed by ${p.by} on ${showTime(p.at)}`, `print ${p.print}`, ...(c.last_reviewed_on ? [`REVIEWED on ${showDate(c.last_reviewed_on)}, no change`] : []), "scan the code before use: it says if this is still the issue in use"].join(" · ");
    const count = `Page ${n + 1} of ${pages.length}`;
    const counted = bold.widthOfTextAtSize(count, 7.5);
    fitted(page, foot, font, { x: EDGE, y: EDGE + 2, size: 7.5, width: width - 2 * EDGE - counted - 12 });
    fitted(page, count, bold, { x: width - EDGE - counted, y: EDGE + 2, size: 7.5, width: counted });
  }
  out.setTitle(`${prints.length > 1 ? "Controlled copies" : "Controlled copy"} ${prints.map((p) => copyNo(p.copy)).join(", ")} of ${name}`);
  return out.save();
}
