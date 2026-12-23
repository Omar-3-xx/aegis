import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFPage } from "pdf-lib";

/**
 * IN-03: a signature drawn on a tablet, a stamp or a filled box is not part of a page of a PDF: it lies over it, and is lost
 * when the page alone is put into another file. This draws each one into its page first, where it stands, as every reader
 * shows it (ISO 32000, 12.5.5). It gives back how many could not be drawn, which the file then says.
 */
const N = (name: string) => PDFName.of(name);
const HIDDEN = 2, NOT_SHOWN = 32;

const numbers = (a: PDFArray | undefined, count: number): number[] | null => (a && a.size() >= count ? Array.from({ length: count }, (_, i) => a.lookup(i, PDFNumber).asNumber()) : null);

/** A value of a form field may stand on the field above it. */
function inherited(mark: PDFDict, key: string): unknown {
  let at: PDFDict | undefined = mark;
  for (let depth = 0; at && depth < 12; depth++) {
    const value = at.lookup(N(key));
    if (value) return value;
    at = at.lookupMaybe(N("Parent"), PDFDict);
  }
  return undefined;
}

/** What a mark looks like now: its own picture, "nothing" when it shows none in the state it is in, or null when only a reader could make one. */
function pictureOf(mark: PDFDict): PDFRef | "nothing" | null {
  const looks = mark.lookupMaybe(N("AP"), PDFDict);
  const raw = looks?.get(N("N")), look = looks?.lookup(N("N"));
  const asRef = (r: unknown, s: PDFStream) => (r instanceof PDFRef ? r : mark.context.register(s));
  if (look instanceof PDFStream) return asRef(raw, look);
  if (look instanceof PDFDict) {
    const state = mark.lookupMaybe(N("AS"), PDFName);
    const shown = state ? look.lookup(state) : undefined;
    return state && shown instanceof PDFStream ? asRef(look.get(state), shown) : "nothing";
  }
  // A field nobody filled in, or a button, shows nothing. Anything else is there and has no picture of its own.
  const empty = mark.lookup(N("Subtype")) === N("Widget") && (!inherited(mark, "V") || inherited(mark, "FT") === N("Btn"));
  return empty ? "nothing" : null;
}

export function drawMarks(page: PDFPage): number {
  const { node } = page, { context } = node, marks = node.Annots();
  if (!marks?.size()) return 0;
  if (!node.normalizedEntries().Contents) node.set(N("Contents"), context.obj([]));
  let lost = 0;
  for (let i = 0; i < marks.size(); i++) {
    try {
      const mark = marks.lookupMaybe(i, PDFDict);
      if (!mark || [N("Popup"), N("Link")].includes(mark.lookup(N("Subtype")) as PDFName)) continue;
      const flags = mark.lookupMaybe(N("F"), PDFNumber)?.asNumber() ?? 0;
      if (flags & HIDDEN || flags & NOT_SHOWN) continue;
      const picture = pictureOf(mark);
      if (picture === "nothing") continue;
      const at = numbers(mark.lookupMaybe(N("Rect"), PDFArray), 4);
      const form = picture ? context.lookup(picture, PDFStream) : null;
      const box = form ? numbers(form.dict.lookupMaybe(N("BBox"), PDFArray), 4) : null;
      if (!picture || !form || !at || !box) throw new Error("It has no picture of its own.");
      const [a, b, c, d, e, f] = numbers(form.dict.lookupMaybe(N("Matrix"), PDFArray), 6) ?? [1, 0, 0, 1, 0, 0];
      const corners = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
      const [xs, ys] = [corners.map((p) => p[0]), corners.map((p) => p[1])];
      const [left, bottom, width, height] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
      const [x, y, w, h] = [Math.min(at[0], at[2]), Math.min(at[1], at[3]), Math.abs(at[2] - at[0]), Math.abs(at[3] - at[1])];
      if (!width || !height || !w || !h) throw new Error("It takes no room on the page.");
      const [sx, sy] = [w / width, h / height];
      form.dict.set(N("Type"), N("XObject"));
      form.dict.set(N("Subtype"), N("Form"));
      const name = node.newXObject("Mark", picture);
      node.addContentStream(context.register(context.flateStream(`q ${[sx, 0, 0, sy, x - left * sx, y - bottom * sy].map((n) => n.toFixed(5)).join(" ")} cm ${name.toString()} Do Q\n`)));
    } catch {
      lost += 1;
    }
  }
  return lost;
}
