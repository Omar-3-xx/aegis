import fontkit from "@pdf-lib/fontkit";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { degrees, PDFDocument, rgb, type PDFEmbeddedPage, type PDFFont, type PDFImage } from "pdf-lib";
import { AegisError } from "./audit.ts";
import { fileInfo, filesDir, MAX_FILE_BYTES, readFile, storeFile } from "./files.ts";
import { dossierOf, lacks, makesFiles, type About, type Dossier, type Paper } from "./dossier.ts";
import { keepFile, nextFileNumber, type InspectionFile, type Kept } from "./inspection.ts";
import { drawMarks } from "./pdf-marks.ts";
import type { Db } from "./store/db.ts";
import { cairoDay, nowIso, showTime } from "./time.ts";
import type { User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * IN-03: the inspection file as one PDF. AEGIS prints what the records show, finds on which page each part begins, writes the
 * contents page from that, and puts the scans behind it: the signed original, the paper in use, the signed request. Every page
 * has the number of the file and its own number. A scan stands a little smaller, so nothing is drawn over it. A paper that
 * cannot be put in is named with the reason, never left out in silence, and counts as missing from the file.
 */
export type DrawFile = (d: Dossier, f: { number: string; by: string; at: string }, at: { parts: (number | null)[]; papers: { name: string; page: number | null; why: string }[] }) => string;
export type PrintPdf = (html: string) => Promise<Uint8Array>;

const A4: [number, number] = [595.28, 841.89];
const INK = rgb(0.082, 0.094, 0.106), GREY = rgb(0.38, 0.404, 0.427), HAIR = rgb(0.765, 0.784, 0.804), RED = rgb(0.761, 0.227, 0.118);
const HEAD = 62, FOOT = 46, SIDE = 40;
/** What a file may weigh: room is kept for the pages AEGIS prints itself. */
const MOST = MAX_FILE_BYTES - 3 * 1024 * 1024;
const latin = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
const bare = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** On which page each part begins, read back from the printed pages themselves. */
async function startsOf(bytes: Uint8Array, marks: string[]): Promise<(number | null)[]> {
  const { extractText } = await import("unpdf");
  const pages = ((await extractText(new Uint8Array(bytes), { mergePages: false })).text as string[]).map(bare);
  return marks.map((m) => {
    const at = pages.findIndex((p) => p.includes(bare(m)));
    return at < 0 ? null : at + 1;
  });
}

type Ready = { name: string; sha256: string; pages: { paper: PDFEmbeddedPage | PDFImage | null; w: number; h: number; turn: number }[]; why: string };
async function readyPaper(db: Db, dataDir: string, out: PDFDocument, p: Paper, room: number): Promise<Ready & { size: number }> {
  const not = (why: string) => ({ ...p, pages: [], why, size: 0 });
  const info = fileInfo(db, p.sha256);
  if (!info) return not("It is not in the store");
  if (info.size > room) return not("Too large for this file. It opens in AEGIS");
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFile(filesDir(dataDir), p.sha256));
  } catch {
    return not("It cannot be read. Tell the System Administrators");
  }
  try {
    if (info.mime.startsWith("image/")) {
      const image = info.mime === "image/png" ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      return { ...p, pages: [{ paper: image, w: image.width, h: image.height, turn: 0 }], why: "", size: info.size };
    }
    if (info.mime !== "application/pdf") return not("Not a paper that can be printed here. It opens in AEGIS");
    const from = await PDFDocument.load(bytes);
    const pages: Ready["pages"] = [];
    let lost = 0;
    for (const page of from.getPages()) {
      lost += drawMarks(page);
      const box = page.getCropBox();
      pages.push({
        paper: page.node.Contents() ? await out.embedPage(page, { left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height }) : null,
        w: box.width, h: box.height, turn: ((page.getRotation().angle % 360) + 360) % 360,
      });
    }
    return pages.length ? { ...p, pages, why: lost ? `${countOf(lost, "mark")} on it, such as a signature, could not be drawn here. The paper itself opens in AEGIS` : "", size: info.size } : not("It has no page");
  } catch {
    return not("Its PDF is locked or cannot be read. It opens in AEGIS");
  }
}

export type MadeFile = { bytes: Uint8Array; pages: number; holds: Kept };
/** IN-02: a paper that is not in the file, or not whole in it, is missing from the part that names it. */
function withLost(d: Dossier, papers: Ready[]): Dossier {
  const parts = d.parts.map((p) => ({
    ...p, missing: [...p.missing, ...p.papers.flatMap(({ name, sha256 }) => papers.filter((x) => x.sha256 === sha256 && x.why).map((x) => (x.pages.length ? `All of ${name}: ${x.why}` : `${name}, which is not in this file: ${x.why}`)))],
  }));
  return { ...d, parts, missing: lacks(parts) };
}

/** The paper, from what the records show. */
export async function filePdf(db: Db, dataDir: string, shown: Dossier, f: { number: string; by: string; at: string }, draw: DrawFile, print: PrintPdf, mark: (n: number, of: number) => string, root = process.cwd()): Promise<MadeFile> {
  const marks = shown.parts.map((_, i) => mark(i + 1, shown.parts.length));
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const papers: Ready[] = [];
  let room = MOST;
  // One scan is put in once, whoever names it.
  const wanted = shown.parts.flatMap((p) => p.papers).filter((p, i, all) => all.findIndex((x) => x.sha256 === p.sha256) === i);
  for (const p of wanted) {
    const { size, ...ready } = await readyPaper(db, dataDir, out, p, room);
    room -= size;
    papers.push(ready);
  }
  const d = withLost(shown, papers);
  // Drawn once to find where each part begins, and again with the numbers on the contents page, which stays as long as it was.
  const blank = { parts: d.parts.map(() => null), papers: papers.map((p) => ({ name: p.name, page: null, why: p.why })) };
  const once = await print(draw(d, f, blank));
  const starts = await startsOf(once, marks);
  if (starts.some((s) => s === null)) throw new AegisError("The pages of this file could not be counted. Please press the button again.");
  const own = (await PDFDocument.load(once)).getPageCount();
  let next = own + 1;
  const placed = papers.map((p) => {
    const page = p.pages.length ? next : null;
    next += p.pages.length;
    return { name: p.name, pages: p.pages.length, page, why: p.why };
  });
  const text = await PDFDocument.load(await print(draw(d, f, { parts: starts, papers: placed })));
  if (text.getPageCount() !== own) throw new AegisError("The pages of this file could not be counted. Please press the button again.");
  for (const page of await out.copyPages(text, text.getPageIndices())) out.addPage(page);
  const behind: string[] = [];
  for (const p of papers) for (const [i, { paper, w, h, turn }] of p.pages.entries()) {
    const page = out.addPage(A4);
    const [width, height] = turn % 180 ? [h, w] : [w, h];
    const scale = Math.min((A4[0] - 2 * SIDE) / width, (A4[1] - HEAD - FOOT - 24) / height);
    const [dw, dh] = [w * scale, h * scale], [tw, th] = [width * scale, height * scale];
    const x = (A4[0] - tw) / 2, y = FOOT + 12 + (A4[1] - HEAD - FOOT - 24 - th) / 2;
    if (paper) {
      if ("scaleToFit" in paper) page.drawImage(paper, { x, y, width: dw, height: dh });
      else {
        const start = turn === 90 ? { x, y: y + dw } : turn === 180 ? { x: x + dw, y: y + dh } : turn === 270 ? { x: x + dh, y } : { x, y };
        page.drawPage(paper, { ...start, width: dw, height: dh, rotate: degrees(-turn) });
      }
    }
    page.drawRectangle({ x: x - 1, y: y - 1, width: tw + 2, height: th + 2, borderColor: HAIR, borderWidth: 0.5 });
    behind.push(`${p.name}, page ${i + 1} of ${p.pages.length}`);
  }
  await dress(out, f, own, behind, root);
  out.setTitle(`${f.number} ${d.title}`);
  const bytes = await out.save();
  return { bytes, pages: out.getPageCount(), holds: { ...d, papers: placed } };
}

/** The head, the scale and the foot of every page: the scale is the measuring mark of AEGIS, and its red part how far the file has gone. */
async function dress(out: PDFDocument, f: { number: string; by: string; at: string }, own: number, behind: string[], root: string) {
  const face = (weight: number) => readFileSync(join(root, "src", "fonts", `barlow-semi-condensed-latin-${weight}-normal.woff`));
  const font = await out.embedFont(face(400), { subset: true }), bold = await out.embedFont(face(600), { subset: true });
  const all = out.getPages();
  const fit = (t: string, by: PDFFont, size: number, width: number) => Math.min(size, width / by.widthOfTextAtSize(t, 1));
  for (const [i, page] of all.entries()) {
    const { width, height } = page.getSize();
    const top = height - 34;
    page.drawText("AEGIS", { x: SIDE, y: top, size: 13, font: bold, color: INK });
    page.drawText("SATO QUALITY MANAGEMENT SYSTEM", { x: SIDE + 44, y: top + 0.6, size: 6.6, font: bold, color: GREY });
    const right = `INSPECTION FILE ${f.number}`;
    page.drawText(right, { x: width - SIDE - bold.widthOfTextAtSize(right, 8), y: top + 0.6, size: 8, font: bold, color: INK });
    const [from, to, line] = [SIDE, width - SIDE, height - 46];
    for (let n = 0; n <= 100; n++) page.drawLine({ start: { x: from + ((to - from) * n) / 100, y: line }, end: { x: from + ((to - from) * n) / 100, y: line - (n % 25 === 0 ? 7 : n % 5 === 0 ? 5 : 3) }, thickness: 0.35, color: HAIR });
    const done = from + ((to - from) * (i + 1)) / all.length;
    page.drawLine({ start: { x: from, y: line }, end: { x: done, y: line }, thickness: 1.2, color: RED });
    page.drawRectangle({ x: done - 2, y: line - 2, width: 4, height: 4, color: RED });
    page.drawLine({ start: { x: SIDE, y: 40 }, end: { x: width - SIDE, y: 40 }, thickness: 0.7, color: INK });
    const count = `Page ${i + 1} of ${all.length}`, counted = bold.widthOfTextAtSize(count, 8.5);
    page.drawText(count, { x: width - SIDE - counted, y: 27, size: 8.5, font: bold, color: INK });
    const said = latin(i < own ? `Made by ${f.by} on ${showTime(f.at)}. A copy for an inspection, not a controlled copy` : `${behind[i - own]}. A copy for an inspection, not a controlled copy`);
    page.drawText(said, { x: SIDE, y: 27, size: fit(said, font, 7.5, width - 2 * SIDE - counted - 14), font, color: GREY });
  }
}

/** Makes the file, keeps its paper by its fingerprint, and records who made it and what is in it. */
export async function makeFile(db: Db, dataDir: string, user: User, about: About, draw: DrawFile, print: PrintPdf, mark: (n: number, of: number) => string, now = nowIso()): Promise<InspectionFile> {
  if (!makesFiles(user)) throw new AegisError("Quality makes an inspection file.");
  const d = dossierOf(db, user, about, cairoDay(now));
  if (!d) throw new AegisError("Choose a document that is or was in use, or a person.");
  const number = nextFileNumber(db, cairoDay(now));
  const made = await filePdf(db, dataDir, d, { number, by: user.name, at: now }, draw, print, mark);
  const sha256 = storeFile(db, filesDir(dataDir), `${number}.pdf`, "application/pdf", made.bytes);
  return keepFile(db, user, number, made.holds, { sha256, pages: made.pages }, now);
}
