import { LOST, ROW_MM } from "@/lib/rich";

/**
 * What Word puts on the clipboard, made into plain HTML in the shape of the template (DC-36):
 *   its lists arrive as ordinary paragraphs with a typed number ("mso-list"), its numbered lines often as headings,
 *   and its pictures as addresses on the author's own disk, with the picture itself in the RTF beside them.
 * A whole SOP is cut at its section titles, so each part can go to its own section. Words struck in Word are left out, and
 * the author is told which ones. Excel, a web page and an e-mail come the same way.
 */
export type Struck = { struck: string[]; added: number; comments: number };
export type Pasted = {
  /** What goes in where the cursor is; empty when the whole text was cut into its sections. */
  html: string;
  /** The parts of a whole text, by the key of their section. */
  parts: Record<string, HTMLElement> | null;
  /** The titles of the forms a whole SOP lists. AEGIS gives each one its code. */
  forms: string[];
  /** The number each marked line wore in Word, by the mark it carries in its `data-id`. */
  wore: Map<string, string>;
  tracked: Struck;
  /** How many pictures did not come. A line in bold says where each one was. */
  lost: number;
};
/** Keeps a picture in AEGIS and gives back what the text holds of it; null when it could not. */
export type KeepPicture = (picture: Blob) => Promise<{ sha: string; r: number; w: number } | null>;

const squash = (s: string) => s.replace(/[\s\u00a0]+/g, " ").trim();
const styleOf = (e: Element) => e.getAttribute?.("style") ?? "";
const all = (d: ParentNode, q = "*") => Array.from(d.querySelectorAll(q));

// ── Track Changes ──

const isStruck = (e: Element) => /^(del|s|strike)$/.test(e.localName) || e.classList.contains("msoDel") || /line-through/i.test(styleOf(e));
const inStruck = (e: Element): Element | null => {
  for (let x: Element | null = e; x && x.localName !== "body"; x = x.parentElement) if (isStruck(x)) return x;
  return null;
};
/** The outermost elements that are of this kind. */
const outer = (d: Document, is: (e: Element) => boolean) => all(d.body).filter((e) => {
  if (!is(e)) return false;
  for (let x = e.parentElement; x; x = x.parentElement) if (is(x)) return false;
  return true;
});
const LINE = "p,h1,h2,h3,h4,h5,h6,li,td,th", HEAD_OR_LINE = "p,h1,h2,h3,h4,h5,h6,li";
type Change = { text: string; at: number; line: Element | null };
/** The words of each change and where it stood; Word cuts one change into several pieces, and with nothing between them they are one. */
function changes(d: Document, list: Element[], order: Map<Element, number>): Change[] {
  const out: Change[] = [];
  let was: Element | null = null;
  for (const e of list) {
    const own = e.cloneNode(true) as Element;
    markOf(own)?.remove(); // the number of a line is not one of its words
    const text = squash(own.textContent!);
    if (!text) continue;
    if (was && was.closest(LINE) === e.closest(LINE)) {
      const between = d.createRange();
      between.setStartAfter(was);
      between.setEndBefore(e);
      if (!between.toString().trim()) {
        out[out.length - 1].text += ` ${text}`;
        was = e;
        continue;
      }
    }
    out.push({ text, at: order.get(e)!, line: e.closest(LINE) });
    was = e;
  }
  return out;
}
/** The text as it reads once every change is accepted: the struck words, lines and rows go, the added words stay, and the comments stay in Word. */
function settle(d: Document) {
  const inComment = (e: Element) => /mso-(element|special-character):\s*comment/i.test(styleOf(e)) || e.matches(".MsoCommentReference,.msocomanchor,.msocomoff");
  const comments = all(d.body).filter((e) => /mso-element:\s*comment\s*(;|$)/i.test(styleOf(e))).length;
  outer(d, inComment).forEach((e) => e.remove());
  // What the author hid in Word is not on the page there, so it does not come either.
  outer(d, (e) => /display:\s*none/i.test(styleOf(e))).forEach((e) => e.remove());

  const order = new Map(all(d.body).map((e, i) => [e, i]));
  const gone = outer(d, isStruck), struck = changes(d, gone, order);
  const added = changes(d, outer(d, (e) => (e.localName === "ins" || e.classList.contains("msoIns")) && !inStruck(e)), order);
  const lines = [...new Set(gone.map((e) => e.closest(HEAD_OR_LINE)).filter((e) => !!e))];
  // Word keeps the end of a line in "o:p": struck with the words, the line itself is struck.
  const ended = new Set(lines.filter((p) => {
    const ends = all(p).filter((e) => e.localName === "o:p");
    return ends.length > 0 && inStruck(ends[ends.length - 1]);
  }));
  gone.forEach((e) => e.remove());
  for (const p of lines) {
    if (!p.isConnected) continue;
    const mark = markOf(p), words = squash(p.textContent!).length - squash(mark?.textContent ?? "").length;
    if (words <= 0 && !p.querySelector("img")) {
      if (ended.has(p) || p.localName === "li") p.remove();
      continue;
    }
    // Only the end of the line was struck: what is left of it opens the next line.
    const next = p.nextElementSibling;
    if (ended.has(p) && next && /^(P|H[1-6])$/.test(next.tagName)) {
      mark?.remove();
      next.prepend(...p.childNodes);
      p.remove();
    }
  }
  all(d, "tr").filter((r) => /mso-table-deleted/i.test(styleOf(r))).forEach((r) => r.remove());
  all(d, "table,ul,ol").forEach((t) => {
    if (!squash(t.textContent!) && !t.querySelector("img,tr,li")) t.remove();
  });
  return { struck, added, comments, order };
}

// ── Pictures ──

type RtfPicture = { type: string; hex: string; crop: number[]; aspect: number };
/** The pictures of an RTF, in order. Word writes each one twice; only the png or jpeg one counts. */
export function rtfPictures(rtf: string): RtfPicture[] {
  const out: RtfPicture[] = [];
  for (let at = rtf.indexOf("{\\pict"); at >= 0; at = rtf.indexOf("{\\pict", at + 6)) {
    const next = rtf.indexOf("{\\pict", at + 6), end = next < 0 ? rtf.length : next;
    const said = /\\(?:pngblip|jpegblip|wmetafile|emfblip|dibitmap)/.exec(rtf.slice(at, Math.min(end, at + 6000)))?.[0] ?? "";
    const type = ({ "\\pngblip": "image/png", "\\jpegblip": "image/jpeg" } as Record<string, string>)[said];
    if (!type) continue;
    const hex = /[\da-fA-F\r\n]{200,}(?=\s*\})/.exec(rtf.slice(at, end));
    if (!hex) continue;
    const head = rtf.slice(at, at + hex.index);
    const num = (k: string, or: number) => Number(new RegExp(`\\\\${k}(-?\\d+)`).exec(head)?.[1] ?? or);
    const w = num("picwgoal", 0), h = num("pichgoal", 0);
    const crop = [num("piccropl", 0) / w, num("piccropt", 0) / h, num("piccropr", 0) / w, num("piccropb", 0) / h].map((x) => (x > 0 && x < 1 ? x : 0));
    const aspect = w && h ? (w * (1 - crop[0] - crop[2]) * num("picscalex", 100)) / (h * (1 - crop[1] - crop[3]) * num("picscaley", 100)) : 0;
    out.push({ type, hex: hex[0], crop, aspect });
  }
  return out;
}
function bytes(hex: string): ArrayBuffer {
  const s = hex.replace(/\s+/g, ""), out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out.buffer;
}
/** The picture as Word showed it: cut as the author cut it. */
async function shown(p: RtfPicture): Promise<Blob> {
  const blob = new Blob([bytes(p.hex)], { type: p.type });
  if (!p.crop.some((x) => x > 0.002)) return blob;
  const img = await createImageBitmap(blob), [l, t, r, b] = p.crop, c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * (1 - l - r)));
  c.height = Math.max(1, Math.round(img.height * (1 - t - b)));
  c.getContext("2d")!.drawImage(img, img.width * l, img.height * t, c.width, c.height, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((made) => (made ? ok(made) : no(new Error("no picture"))), p.type, 0.92));
}
/**
 * Word also describes a picture in its own drawing language (VML), and on some computers only there, with no "img" at all.
 * Each picture becomes the "img" it stands for; a drawing made of shapes becomes one too, so its place is said and never lost in silence.
 */
function drawings(d: Document) {
  const known = new Set(all(d, "img").flatMap((i) => (i.getAttribute("v:shapes") ?? "").split(/\s+/)));
  for (const e of outer(d, (x) => /^v:/.test(x.localName))) {
    if (!e.isConnected) continue;
    const group = e.localName === "v:group";
    const pic = all(e).find((x) => x.localName === "v:imagedata" && x.getAttribute("src"));
    const words = all(e).find((x) => x.localName === "v:textbox");
    if (known.has(e.getAttribute("id") ?? "") || !(pic || words || group)) {
      e.remove();
      continue;
    }
    // One box with words in it: the words are text, so they stay where the box stood.
    if (!pic && words && !group) {
      e.replaceWith(...words.childNodes);
      continue;
    }
    const size = (k: string) => {
      const m = new RegExp(`(?:^|;)\\s*${k}:\\s*([\\d.]+)(pt|in|cm|mm|px)`, "i").exec(styleOf(e));
      return m ? Math.round(Number(m[1]) * { pt: 96 / 72, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, px: 1 }[m[2].toLowerCase() as "pt"]) : 0;
    };
    const img = d.createElement("img"), w = size("width"), h = size("height");
    img.setAttribute("src", group ? "" : pic!.getAttribute("src")!);
    if (w && h) {
      img.setAttribute("width", String(w));
      img.setAttribute("height", String(h));
    }
    img.toggleAttribute("data-drawing", group);
    e.replaceWith(img);
  }
}
/** Puts a line where a picture was, so it is never lost in silence. */
export function lose(img: Element) {
  const d = img.ownerDocument, say = d.createElement("p"), p = img.closest("p,h1,h2,h3,h4,h5,h6");
  say.className = "lostpic";
  say.innerHTML = `<b>${LOST}</b>`;
  if (p) {
    p.after(say);
    img.remove();
  } else img.replaceWith(say);
}
/** Each picture of the text finds its own in the RTF, in order and by its shape: the RTF may hold others, such as a page head. */
async function pictures(d: Document, rtf: string, keep: KeepPicture) {
  const imgs = all(d, "img") as HTMLImageElement[], here = (i: Element) => /^data:image\//.test(i.getAttribute("src") ?? "");
  const pics = rtf && imgs.some((i) => !here(i)) ? rtfPictures(rtf) : [];
  let at = 0;
  for (const img of imgs) {
    const w = Number(img.getAttribute("width")), h = Number(img.getAttribute("height")), aspect = w && h ? w / h : 0;
    let blob: Blob | null = null;
    try {
      if (here(img)) blob = await (await fetch(img.getAttribute("src")!)).blob();
      else if (!img.hasAttribute("data-drawing")) {
        const k = pics.findIndex((p, i) => i >= at && (!aspect || !p.aspect || Math.abs(p.aspect / aspect - 1) < 0.04));
        if (k >= 0) {
          blob = await shown(pics[k]);
          at = k + 1;
        }
      }
    } catch {
      blob = null;
    }
    if (inStruck(img)) continue; // it goes with the words struck around it
    const got = blob && (await keep(blob));
    if (!got) {
      lose(img);
      continue;
    }
    for (const a of ["src", "alt", "style", "v:shapes"]) img.removeAttribute(a);
    img.setAttribute("data-sha", got.sha);
    img.setAttribute("data-r", String(got.r));
    img.setAttribute("data-w", String(w ? Math.max(8, Math.min(100, Math.round((w / 620) * 100))) : got.w));
    // A picture stands on its own line: taken out of the paragraph Word kept it in.
    img.closest("p,h1,h2,h3,h4,h5,h6")?.after(img);
  }
}

// ── Lists and headings ──

const markOf = (e: Element) => all(e, "span").find((s) => /mso-list:\s*Ignore/i.test(styleOf(s)));
const isOrdered = (mark: string) => /^[\s(]*(\d+(\.\d+)*[.)]?|[a-zA-Z][.)]|[ivxlcdm]+[.)])\s*$/i.test(mark.replace(/\u00a0/g, " ")) && !/^[\s\u00a0]*o[\s\u00a0]*$/.test(mark);
const listOf = (e: Element) => {
  const m = /mso-list:\s*(l\d+)\s+level(\d+)/i.exec(styleOf(e));
  return m && { id: m[1], level: Number(m[2]) };
};
const isHead = (e: Element) => /^H[1-6]$/.test(e.tagName);
const textsOf = (e: Element) => {
  const w = e.ownerDocument.createTreeWalker(e, NodeFilter.SHOW_TEXT), out: Text[] = [];
  while (w.nextNode()) out.push(w.currentNode as Text);
  return out;
};
/** Takes the first `n` characters of an element away, whatever they are wrapped in. */
function dropStart(e: Element, n: number) {
  for (const t of textsOf(e)) {
    if (n <= 0) return;
    const k = Math.min(n, t.data.length);
    t.data = t.data.slice(k);
    n -= k;
  }
}
/** The spaces Word leaves where its number stood. */
const trimmed = <T extends Element>(e: T): T => {
  const s = e.textContent!;
  dropStart(e, s.length - s.replace(/^[\s\u00a0]+/, "").length);
  return e;
};
/** Word's heading styles are bold by themselves: what stays bold when the line is not a heading is said in the text. */
function plainHead(e: Element, heavy: boolean): Element {
  if (!heavy) return e;
  for (const t of textsOf(e).filter((x) => squash(x.data))) {
    let light = false;
    for (let p = t.parentElement; p && p !== e; p = p.parentElement) {
      if (/^(B|STRONG)$/.test(p.tagName)) break;
      const m = /font-weight:\s*(\w+)/i.exec(styleOf(p));
      if (m) {
        light = !/^(bold|[6-9]00)/i.test(m[1]);
        break;
      }
    }
    if (light) continue;
    const b = e.ownerDocument.createElement("b");
    t.replaceWith(b);
    b.append(t);
  }
  return e;
}
const allBold = (e: Element) => {
  const words = e.textContent!.replace(/\s+/g, "");
  const b = all(e, "b,strong").filter((x) => !x.parentElement!.closest("b,strong")).map((x) => x.textContent).join("").replace(/\s+/g, "");
  return !!words && b === words;
};

/** The sections whose headings stand in the text, and how deep Word's level of a heading is there: 7.1 in an SOP, 1 in a manual or a form. */
const HEADED: Record<string, number> = { procedure: 2, appendices: 2, body: 1, form: 1 };
/** The one section whose headings are its author's own: it has no titles to be cut at. */
const isFree = (key: string) => key === "body" || key === "form";
type Marks = { wore: Map<string, string>; next: () => string };

/**
 * One run of blocks, for one section ("" for a table cell or a place without headings).
 * In the Procedure Word's 7.1 is the heading of a step and 7.1.1 a numbered line; elsewhere the levels are lines only.
 */
function shape(d: Document, blocks: Element[], key: string, own: string, heavy: boolean, marks: Marks): Element[] {
  const out: Element[] = [], deep = HEADED[key] ?? 0;
  const first = blocks.map((e) => (isHead(e) ? (listOf(e)?.level ?? 9) : 9)).reduce((a, b) => Math.min(a, b), 9);
  const numbered = first < 9, named = new Set<string>();
  // The open lists; the level of the numbered line whose text goes on; the first level of a list of its own.
  let stack: Element[] = [], under = 0, low = 1;
  const close = () => {
    stack = [];
    under = 0;
  };
  /** Remembers the number a line wore in Word, so a line that names it still points at it. */
  const wears = (e: Element, sign: string) => {
    const n = /^\d+(?:\.\d+)+(?=\.?$)/.exec(squash(sign))?.[0];
    if (!n || [...marks.wore.values()].includes(n)) return;
    const id = marks.next();
    marks.wore.set(id, n);
    e.setAttribute("data-id", id);
  };
  const li = (...kids: Element[]) => {
    const x = d.createElement("li");
    x.append(...kids);
    return x;
  };
  const para = (e: Element) => {
    const p = d.createElement("p"), a = e.getAttribute("align") || /text-align:\s*(center|right)/i.exec(styleOf(e))?.[1];
    if (a) p.setAttribute("align", a);
    if (e.className === "lostpic") p.className = "lostpic";
    p.append(...e.childNodes);
    return trimmed(p);
  };
  const line = (e: Element, at: number, tag: "ol" | "ul", sign = "") => {
    const level = Math.max(1, Math.min(5, at));
    while (stack.length > level) stack.pop();
    if (stack.length === level && stack[level - 1].localName !== tag) stack.pop();
    while (stack.length < level) {
      const list = d.createElement(tag), up = stack[stack.length - 1];
      if (!up) out.push(list);
      else {
        if (!up.lastElementChild) up.append(li(d.createElement("p")));
        up.lastElementChild!.append(list);
      }
      stack.push(list);
    }
    const item = li(para(e));
    if (tag === "ol") wears(item, sign);
    stack[level - 1].append(item);
  };
  const step = (e: Element, sign = "") => {
    close();
    const h = d.createElement("h3");
    h.append(squash(e.textContent!));
    wears(h, sign);
    out.push(h);
  };
  const short = (t: string) => t.length <= 110 && !/[;,]$/.test(t);

  for (let i = 0; i < blocks.length; i++) {
    const e = blocks[i], text = squash(e.textContent!), list = listOf(e);
    if (/^(P|DIV|H[1-6])$/.test(e.tagName)) {
      const mark = markOf(e), sign = mark ? mark.textContent! : "1.";
      mark?.remove();
      const words = squash(e.textContent!);
      // In the appendices "Appendix II: …" is a heading; AEGIS writes the number.
      const app = key === "appendices" && /^append(?:ix|ices)\s+([ivxlc\d]+)\b\s*[:.\u2013\u2014-]?\s*/i.exec(words);
      if (app && words.length <= 160 && !named.has(app[1].toLowerCase())) {
        named.add(app[1].toLowerCase());
        const h = d.createElement("p");
        h.append(words.slice(app[0].length));
        step(h);
        continue;
      }
      // Said, not a heading.
      if (deep && /^(n\/?a|none|not applicable)\.?$/i.test(words)) {
        close();
        out.push(para(e));
        continue;
      }
      if (isHead(e) && list) {
        if (!words) continue;
        if (deep && list.level <= deep && short(words)) {
          step(e, sign);
          continue;
        }
        const level = deep ? Math.max(1, list.level - deep) : list.level - first + 1;
        line(plainHead(e, heavy), level, "ol", sign);
        under = level;
        continue;
      }
      if (list) {
        // A list of its own under a numbered line belongs to that line.
        const free = (x: Element | undefined) => (x && !isHead(x) ? listOf(x) : null);
        if (!free(blocks[i - 1])) {
          low = list.level;
          for (let k = i + 1, l = free(blocks[k]); l; k += 1, l = free(blocks[k])) low = Math.min(low, l.level);
        }
        line(e, under + list.level - low + 1, isOrdered(sign) ? "ol" : "ul", sign);
        continue;
      }
      // Numbers typed by hand: 7.2 is a step, 7.2.1 a line; in a manual 2 is a section and 2.1 a line.
      const hand = (key === "procedure" || key === "body") && /^(\d+)((?:\.\d+){0,4})\.?\s+(?=\S)/.exec(words);
      const levels = hand ? hand[2].split(".").length : 0; // 1 for 7, 2 for 7.1, 3 for 7.1.1
      if (hand && (key === "body" ? levels > 1 || isHead(e) || allBold(e) : levels > 1 && (hand[1] === "7" || hand[1] === own))) {
        const raw = e.textContent!, typed = hand[1] + hand[2];
        dropStart(e, raw.length - raw.replace(/^[\s\u00a0]*[\d.]+[\s\u00a0]+/, "").length);
        if (levels === deep && short(words)) {
          step(e, typed);
          continue;
        }
        under = Math.max(1, levels - deep);
        line(isHead(e) ? plainHead(e, heavy) : e, under, "ol", typed);
        continue;
      }
      if (!text && !e.querySelector("img")) continue;
      if (isHead(e)) {
        const goesOn = /^[(\p{Ll}]/u.test(words) || !short(words);
        if (!numbered && deep && !goesOn) {
          step(e);
          continue;
        }
        plainHead(e, heavy);
      }
      // What Word wrote under a numbered line, without a number of its own, stays under that line.
      if (under && stack.length) {
        stack.length = Math.min(stack.length, under);
        stack[stack.length - 1].lastElementChild!.append(para(e));
        continue;
      }
      close();
      out.push(para(e));
      continue;
    }
    if (e.tagName === "IMG" && under && stack.length) {
      stack.length = Math.min(stack.length, under);
      stack[stack.length - 1].lastElementChild!.append(e);
      continue;
    }
    close();
    out.push(e);
  }
  return out;
}

// ── Tables ──

const plainAlign = (e: Element) => all(e, "[align]").forEach((x) => x.removeAttribute("align"));
/** On a form: the names of one row and the small empty cells beside them are a choice to tick, as Word's own request forms have it. */
function choice(d: Document, tb: HTMLTableElement, cells: HTMLTableCellElement[]): boolean {
  const words = cells.map((c) => squash(c.textContent!));
  if (tb.rows.length > 1 || words.every(Boolean) || !cells.some((c, i) => words[i] && /border[a-z-]*:\s*none/i.test(styleOf(c)))) return false;
  const p = d.createElement("p");
  p.append(words.map((w, i) => (w ? `${words.slice(0, i).some(Boolean) ? "        " : ""}${w}` : !i || words[i - 1] ? " ☐" : "")).join("").trim());
  if (tb.getAttribute("align") === "center" || tb.parentElement?.getAttribute("align") === "center") p.setAttribute("align", "center");
  tb.replaceWith(p);
  return true;
}
/** How tall most rows stand in Word, in millimetres. */
function rowHeight(rows: HTMLTableRowElement[]): number {
  const mm = rows.map((r) => Math.round((parseFloat(/(?:^|;)\s*height:\s*([\d.]+)pt/i.exec(styleOf(r))?.[1] ?? "") || 0) * 3.528) / 10);
  return mm.sort((a, b) => mm.filter((x) => x === b).length - mm.filter((x) => x === a).length || a - b)[0] ?? 0;
}
function tables(d: Document, heavy: boolean, marks: Marks, form: boolean) {
  for (const tb of all(d, "table") as HTMLTableElement[]) {
    const rows = Array.from(tb.rows);
    if (!rows.length) continue;
    const cellsOf = (r: HTMLTableRowElement) => Array.from(r.cells);
    for (const c of rows.flatMap(cellsOf)) c.replaceChildren(...shape(d, blocksOf(d, c), "", "", heavy, marks));
    if (form && choice(d, tb, cellsOf(rows[0]))) continue;
    const width = Math.max(...rows.map((r) => cellsOf(r).reduce((n, c) => n + c.colSpan, 0)));
    const whole = rows.find((r) => r.cells.length === width);
    if (whole) {
      const w = cellsOf(whole).map((c) => parseFloat(c.getAttribute("width") ?? "") || parseFloat(c.style.width) || 0);
      // A table Word sized by its text has no widths: each column gets room by its longest cell.
      if (!w.every((x) => x > 0)) {
        w.fill(0);
        for (const r of rows) if (r.cells.length === width) cellsOf(r).forEach((c, i) => (w[i] = Math.max(w[i], Math.min(60, 8 + squash(c.textContent!).length))));
      }
      const sum = w.reduce((a, b) => a + b, 0);
      if (sum) tb.setAttribute("data-cols", w.map((x) => ((x / sum) * 100).toFixed(2)).join(","));
    }
    const named = (r: HTMLTableRowElement, least: number) => {
      const filled = cellsOf(r).filter((c) => c.textContent!.trim());
      return filled.length >= least && (r.parentElement!.localName === "thead" || filled.every(allBold));
    };
    if (form) {
      const high = rowHeight(rows.slice(1));
      if (high) tb.setAttribute("data-high", String(Math.max(ROW_MM[0], Math.min(ROW_MM[1], high))));
    }
    if (rows.length < 2 || !named(rows[0], 2)) continue;
    // A form may name its columns in two rows, the second under a heading that is merged across.
    let heads = 1;
    while (form && heads < rows.length - 1 && cellsOf(rows[0]).some((c) => c.rowSpan > heads || c.colSpan > 1) && named(rows[heads], 1)) heads += 1;
    for (const c of rows.slice(0, heads).flatMap(cellsOf)) {
      const th = d.createElement("th");
      for (const a of ["colspan", "rowspan"]) if (c.hasAttribute(a)) th.setAttribute(a, c.getAttribute(a)!);
      th.append(...c.childNodes);
      plainAlign(th); // the paper writes every heading of a table the same way
      c.replaceWith(th);
    }
  }
}

/** The blocks of a page or a cell, out of the boxes Word and web pages wrap them in; loose text becomes a paragraph. */
const BLOCK = /^(P|DIV|H[1-6]|TABLE|UL|OL|IMG|HR|BLOCKQUOTE|SECTION|ARTICLE|MAIN|HEADER|FOOTER|CENTER|PRE|DL)$/;
function blocksOf(d: Document, root: Element): Element[] {
  const out: Element[] = [];
  let loose: Element | null = null;
  const walk = (e: Element) => {
    for (const n of Array.from(e.childNodes)) {
      if (n.nodeType === 1) {
        const x = n as Element;
        if (BLOCK.test(x.tagName)) {
          loose = null;
          const wraps = !/^(P|H[1-6]|TABLE|UL|OL|IMG|HR)$/.test(x.tagName) && all(x).some((k) => BLOCK.test(k.tagName));
          if (wraps) walk(x);
          else out.push(x);
          continue;
        }
        if (x.querySelector("p,div,h1,h2,h3,h4,h5,h6,table,ul,ol")) {
          loose = null;
          walk(x);
          loose = null;
          continue;
        }
      }
      if (!loose && !squash(n.textContent ?? "") && n.nodeName !== "BR") continue;
      if (!loose) out.push((loose = d.createElement("p")));
      loose.append(n);
    }
  };
  walk(root);
  return out;
}

// ── The sections of a whole SOP ──

const TITLES: [string, RegExp][] = [
  ["purpose", /^(purpose|objectives?|aim)$/], ["scope", /^scope( of application)?$/], ["abbreviations", /^(list of )?(abbreviations?|acronyms)( and acronyms)?$/],
  ["definitions", /^(terms and )?definitions?( and abbreviations)?$/], ["responsibilities", /^(roles and )?responsibilit(y|ies)$/], ["forms", /^(list of )?(related )?forms?( list)?$/],
  ["procedure", /^procedures?$/], ["references", /^references?( documents)?$/], ["appendices", /^(append(ix|ices)|attachments?|annex(es)?)$/], ["history", /^(change|revision|document) history$/],
];
const titleOf = (e: Element) => {
  if (!/^(P|H[1-6])$/.test(e.tagName)) return null;
  const m = /^(\d+)?[.)]?\s*(.*?)[\s:.]*$/.exec(squash(e.textContent!)), hit = m && TITLES.find(([, re]) => re.test(m[2].toLowerCase()));
  return hit ? { key: hit[0], own: m![1] ?? "" } : null;
};
/** The sections AEGIS writes by itself: what a file says there is not told as a change. */
const AEGIS_WRITES = new Set(["forms", "history"]);

/** `into` is the key of the section the cursor stands in, "" inside a table. `taken` are the names the text already uses. */
export async function readPaste(html: string, rtf: string, into: string, keep: KeepPicture, taken: Set<string> = new Set()): Promise<Pasted> {
  const d = new DOMParser().parseFromString(html, "text/html");
  const css = all(d, "style").map((s) => s.textContent).join("\n");
  const heavy = !/(^|[}\s])h1\s*\{[^}]*font-weight:\s*normal/i.test(css);
  const walk = d.createTreeWalker(d, NodeFilter.SHOW_COMMENT), notes: Node[] = [];
  while (walk.nextNode()) notes.push(walk.currentNode);
  notes.forEach((c) => (c as Comment).remove());
  // AEGIS makes its own pages: the page ends of Word stay in Word.
  all(d, "style,script,meta,link,title,xml,br[style*='page-break']").forEach((e) => e.remove());
  all(d, "[data-id]").forEach((e) => e.removeAttribute("data-id"));
  drawings(d);
  await pictures(d, rtf, keep);
  const t = settle(d);
  all(d.body).filter((e) => e.localName === "o:p").forEach((e) => e.replaceWith(...e.childNodes));

  let last = 0;
  const marks: Marks = { wore: new Map(), next: () => {
    do last += 1; while (taken.has(`w${last}`));
    return `w${last}`;
  } };
  tables(d, heavy, marks, into === "form");
  const blocks = blocksOf(d, d.body);
  const lostIn = (...parts: Element[]) => parts.reduce((n, x) => n + x.querySelectorAll(".lostpic").length, 0);
  const box = (list: Element[]) => {
    const x = d.createElement("div");
    x.append(...list);
    return x;
  };
  const told = (own: (x: Change) => boolean): Struck => ({ struck: t.struck.filter(own).map((x) => x.text), added: t.added.filter(own).length, comments: t.comments });

  const cuts = blocks.flatMap((e, i) => {
    const title = titleOf(e);
    return title ? [{ i, ...title }] : [];
  });
  if (into && !isFree(into) && new Set(cuts.map((c) => c.key)).size > 1) {
    const parts: Record<string, HTMLElement> = {};
    let forms: string[] = [];
    cuts.forEach((c, k) => {
      const mine = blocks.slice(c.i + 1, cuts[k + 1]?.i);
      if (c.key === "forms") forms = formsOf(mine);
      else if (c.key !== "history" && !parts[c.key]) {
        const part = (parts[c.key] = box(shape(d, mine, c.key, c.own, heavy, marks)));
        // The short forms, the terms and the roles: their first column stands on the left, as the paper has it.
        if (["abbreviations", "definitions", "responsibilities"].includes(c.key)) for (const r of all(part, "tr") as HTMLTableRowElement[]) if (r.cells[0]) plainAlign(r.cells[0]);
      }
    });
    // The cover, the forms, the change history and the titles are AEGIS's own, so their changes are not told.
    const own = (x: Change) => {
      const c = cuts.findLast((k) => t.order.get(blocks[k.i])! <= x.at);
      return !!c && !AEGIS_WRITES.has(c.key) && blocks[c.i] !== x.line;
    };
    return { html: "", parts, forms, wore: marks.wore, tracked: told(own), lost: lostIn(...Object.values(parts)) };
  }
  // One section with its title: the title is the template's own.
  const titled = !isFree(into) && blocks.length > 1 && cuts.length === 1 && !cuts[0].i;
  const whole = box(shape(d, titled ? blocks.slice(1) : blocks, into, titled ? cuts[0].own : "", heavy, marks));
  // A part of a text is put among lines that have numbers of their own, so what it wore in Word says nothing here.
  all(whole, "[data-id]").forEach((e) => e.removeAttribute("data-id"));
  return { html: whole.innerHTML, parts: null, forms: [], wore: new Map(), tracked: told(() => true), lost: lostIn(whole) };
}

/** The forms of the SOP: their titles; AEGIS gives each one its code. */
function formsOf(blocks: Element[]): string[] {
  const out: string[] = [];
  // A form named on a line of its own: "QAS003-F01/V01: Audit Trail Review Record".
  for (const e of blocks) {
    const m = e.tagName !== "TABLE" && /^\W*[A-Z]{2,4}\s?\d{2,3}\s?-\s?F\s?\d+(?:\s?\/\s?V\s?\d+)?\s*[:.\u2013\u2014-]?\s*(\S.{2,})$/i.exec(squash(e.textContent!));
    if (m) out.push(m[1]);
  }
  for (const tb of blocks.filter((e) => e.tagName === "TABLE") as HTMLTableElement[]) {
    for (const r of Array.from(tb.rows)) {
      const cells = Array.from(r.cells, (c) => squash(c.textContent!)), code = cells.findIndex((c) => /-?F\s*\d+/i.test(c) && c.length < 24);
      if (code < 0) continue;
      const title = cells.filter((_, i) => i !== code).sort((a, b) => b.length - a.length)[0];
      if (title) out.push(title);
    }
  }
  return out;
}
