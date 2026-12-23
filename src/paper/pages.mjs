/**
 * DC-38: where each page of a document ends, and what stands on every page around its text. The paper runs this file
 * before it is printed and the writing page runs the same file while its author types, so a line on the screen stands on
 * the page it is printed on. It reads and moves only what the browser has laid out, and needs nothing from AEGIS.
 */
/** One millimetre in the browser's own unit. */
export const MM = 96 / 25.4;
/** The space between two sheets on the screen, in millimetres. */
export const GAP_MM = 8;
/**
 * A sheet, and the text on it (.body in paper.ts), in millimetres: an A4 that stands, or one that lies on its side, as a form
 * with many columns may (DC-43). What lies on its side wears the class `wide`.
 */
export const sheetOf = (wide) => (wide ? { w: 297, h: 210, text: 251, body: 150 } : { w: 210, h: 297, text: 164, body: 232 });
const isWide = (el) => el.classList.contains("wide");

// ── The sheet around the text ──

/** The scale, the spine and the corner marks of one page. `look` holds the colours and the small print beside the spine. */
export function chrome(look, frac, dark, wide = false) {
  const { K, D, micro: words } = look, n = (v) => Number(v.toFixed(3));
  const ink = dark ? D.muted : K.ink2, hair = dark ? D.line : K.hair, sig = dark ? D.sig : K.sig, micro = dark ? D.line : "#8F959B";
  const { w: W, h: H } = sheetOf(wide), x0 = 12, x1 = W - 12, ry = 27.6, spine = 28;
  let ticks = "";
  for (let mm = 0; mm <= x1 - x0; mm += 2) { const h = mm % 50 === 0 ? 2.3 : mm % 10 === 0 ? 1.5 : 0.75; ticks += "M" + n(x0 + mm) + " " + ry + "V" + n(ry - h); }
  const prog = x0 + (x1 - x0) * frac;
  const corner = (x, y, dx, dy) => "M" + (x + 5 * dx) + " " + y + "H" + x + "V" + (y + 5 * dy);
  const top = 29.5, bottom = H - (dark ? 14 : 25), mLen = 140, mStart = bottom - 10;
  const reps = Math.round(mLen / (words.length * 0.6 * 1.05)) + 1;
  return '<path d="' + corner(6, 6, 1, 1) + corner(W - 6, 6, -1, 1) + corner(6, H - 6, 1, -1) + corner(W - 6, H - 6, -1, -1) + '" fill="none" stroke="' + ink + '" stroke-width=".2"/>' +
    '<path d="M' + x0 + " " + ry + "H" + x1 + '" stroke="' + hair + '" stroke-width=".18"/>' +
    '<path d="' + ticks + '" stroke="' + ink + '" stroke-width=".12"/>' +
    '<path d="M' + x0 + " " + ry + "H" + n(prog) + '" stroke="' + sig + '" stroke-width=".45"/>' +
    '<rect x="' + n(prog - 0.8) + '" y="' + (ry - 0.8) + '" width="1.6" height="1.6" fill="' + sig + '"/>' +
    '<path d="M' + spine + " " + top + "V" + bottom + '" stroke="' + hair + '" stroke-width=".2"/>' +
    '<text transform="translate(' + (spine - 1.15) + " " + mStart + ') rotate(-90)" fill="' + micro + '" font-size="1.05" textLength="' + mLen + '" lengthAdjust="spacing" style="font-family:\'Barlow Semi Condensed\';font-weight:600">' + words.repeat(reps).slice(0, Math.round(mLen / (0.6 * 1.05))) + "</text>";
}

/** What one page says about itself: its section on the rail and in the title block, its number and its place on the scale. */
export function furnish(pg, look, { no, name, page, total, frac }) {
  pg.querySelector(".rail .cn").textContent = no;
  pg.querySelector(".rail .ct").textContent = name;
  pg.querySelector(".secname").textContent = name;
  pg.querySelector(".pn").textContent = String(page).padStart(2, "0");
  pg.querySelector(".pt").textContent = "/ " + total;
  const drawn = pg.querySelector(".chrome"), wide = isWide(pg), s = sheetOf(wide);
  drawn.setAttribute("viewBox", "0 0 " + s.w + " " + s.h);
  drawn.innerHTML = chrome(look, frac, false, wide);
}

// ── Blocks placed one after the other: the control page, a form, and a text written in the boxes of before ──

const heads = (el) => el && (el.classList.contains("sh") || el.classList.contains("s") || el.classList.contains("sh2"));
const over = (pg) => { const b = pg.querySelector(".body"); return b.scrollHeight > b.clientHeight + 0.5; };

/**
 * Puts each block on the page, and starts a new one when it does not fit: a table by its rows, under its heading again,
 * and a title never alone at the foot. `blank` gives an empty sheet that already stands in the page. Each page it returns
 * carries its section in `_sec`.
 */
export function flowPages(items, blank) {
  const pages = [];
  const newPage = () => { const pg = blank(); pg._sec = null; pages.push(pg); return pg; };
  let sec = { no: "00", name: "" };
  let cur = newPage();
  for (const el of items) {
    // The break after the control page starts a new page only when the page is mostly used, so a control page
    // that spilled never leaves the contents alone on a page of their own.
    if (el.classList.contains("br")) { const b = cur.querySelector(".body"), last = b.lastElementChild; if (last && last.offsetTop + last.offsetHeight > b.clientHeight * 0.55) cur = newPage(); continue; }
    if (el.dataset.sec) sec = { no: el.dataset.sec, name: el.dataset.name };
    const body = cur.querySelector(".body");
    if (!cur._sec) cur._sec = sec;
    if (el.tagName === "TABLE") {
      let t = el.cloneNode(false); t.appendChild(el.querySelector("colgroup").cloneNode(true)); t.appendChild(el.tHead.cloneNode(true));
      let tb = document.createElement("tbody"); t.appendChild(tb); body.appendChild(t);
      for (const r of Array.from(el.tBodies[0].rows)) {
        tb.appendChild(r);
        if (over(cur)) {
          tb.removeChild(r);
          if (!tb.rows.length) t.remove();
          const carry = [];
          let last = cur.querySelector(".body").lastElementChild;
          while (!tb.rows.length && heads(last)) { carry.unshift(last); last.remove(); last = cur.querySelector(".body").lastElementChild; }
          cur = newPage(); cur._sec = sec;
          const b2 = cur.querySelector(".body");
          carry.forEach((c) => b2.appendChild(c));
          t = el.cloneNode(false); t.appendChild(el.querySelector("colgroup").cloneNode(true)); t.appendChild(el.tHead.cloneNode(true));
          tb = document.createElement("tbody"); t.appendChild(tb); b2.appendChild(t); tb.appendChild(r);
        }
      }
      continue;
    }
    body.appendChild(el);
    if (over(cur)) {
      body.removeChild(el);
      const carry = [];
      let last = body.lastElementChild;
      while (heads(last)) { carry.unshift(last); last.remove(); last = body.lastElementChild; }
      cur = newPage();
      const first = carry.find((c) => c.dataset.sec);
      cur._sec = first ? { no: first.dataset.sec, name: first.dataset.name } : sec;
      const b2 = cur.querySelector(".body");
      carry.forEach((c) => b2.appendChild(c)); b2.appendChild(el);
    }
  }
  for (const pg of pages) pg._sec ??= sec;
  return pages;
}

// ── A text written on its pages (rich-paper.ts makes the same page for the paper) ──

/** What stands in the text only while it is being written. */
const ASIDE = ".gap,.noprint,.ProseMirror-widget,.ProseMirror-separator,.ProseMirror-gapcursor,br";
const kids = (el) => Array.from(el.children).filter((c) => !c.matches(ASIDE));
const after = (el) => { let e = el.nextElementSibling; while (e?.matches(ASIDE)) e = e.nextElementSibling; return e; };

/**
 * Measures the text as the browser has laid it out and says where each page ends. A space already put at a page end is
 * left out of the count, so the answer is the same with or without it.
 *   breaks   before which element, or at which letter of a line, the next page begins, and the space to leave there
 *   starts   the section each page opens in; pageOf, the page each section begins on
 *   tall     what is taller than a page by itself, so its end would be cut
 */
export function measure(root, zoom = 1) {
  const sheet = sheetOf(isWide(root)), BODY = sheet.body * MM, PITCH = (sheet.h + GAP_MM) * MM;
  const base = root.getBoundingClientRect().top;
  const gaps = Array.from(root.querySelectorAll(".gap"), (e) => { const r = e.getBoundingClientRect(); return { t: (r.top - base) / zoom, h: r.height / zoom }; });
  // Where something would stand if the paper had no page ends at all.
  const nat = (y) => { let s = 0; for (const g of gaps) { if (g.t + g.h / 2 < y) s += g.h; else break; } return y - s; };
  const at = (y) => nat((y - base) / zoom);
  const units = [], sections = [];
  const add = (el, u) => {
    const r = el.getBoundingClientRect(), top = at(r.top), tail = el.classList.contains("tail");
    if (el.dataset.sec) sections.push({ no: el.dataset.sec, name: el.dataset.name, u: units.length });
    units.push({ el, before: el, kind: "block", top, bottom: tail ? top : at(r.bottom), tail, ...u });
  };
  // The first block of a list, of its first line or of a table begins the whole of it.
  const block = (el, before) => {
    if (el.tagName === "OL" || el.tagName === "UL") return kids(el).forEach((li, i) => kids(li).forEach((c, j) => block(c, j ? c : i ? li : before)));
    if (el.classList.contains("tw")) {
      const rows = kids(el.querySelector("tbody"));
      // The heading of a table is every row of headings it begins with. It is said again on the next page, unless a merged
      // cell runs out of it into the rows below, or it takes half the page.
      let top = 0;
      while (top < rows.length && rows[top].cells.length && Array.from(rows[top].cells).every((c) => c.tagName === "TH")) top++;
      const lead = top < rows.length && rows.slice(0, top).every((tr, r) => Array.from(tr.cells).every((c) => r + c.rowSpan <= top)) ? rows.slice(0, top) : [];
      const headH = lead.reduce((h, tr) => { const b = tr.getBoundingClientRect(); return h + at(b.bottom) - at(b.top); }, 0);
      const head = headH < BODY / 2 ? lead.map((tr) => tr.innerHTML) : [];
      let deep = 0;
      rows.forEach((tr, r) => {
        // A row a merged cell runs through stays with the row above it.
        const stay = r > 0 && r < deep, again = r >= lead.length ? head : [];
        for (const c of tr.cells) deep = Math.max(deep, r + c.rowSpan);
        add(tr, { before: r ? tr : before, kind: r ? "row" : "block", keep: r < lead.length, stay, head: again, headH: again.length ? headH : 0 });
      });
      return;
    }
    if (el.classList.contains("st")) return add(el, { before, keep: true });
    if (el.classList.contains("pb")) return add(el, { before, force: true });
    // The words over lines to write on stay with them.
    add(el, { before, para: el.tagName === "P", keep: !!after(el)?.matches(".wls") });
  };
  for (const sec of kids(root)) {
    const title = sec.querySelector(":scope > .s");
    if (title) add(title, { before: sec, keep: true });
    const inside = sec.querySelector(":scope > .in");
    if (inside) kids(inside).forEach((c, i) => block(c, i || title ? c : sec));
  }

  /** The heights of the lines of a paragraph, at their middle. */
  const linesOf = (el) => {
    const range = document.createRange(), mids = [];
    range.selectNodeContents(el);
    for (const r of range.getClientRects()) {
      if (!r.height || r.height / zoom > 40) continue; // the space at a page end is not a line
      const mid = at((r.top + r.bottom) / 2);
      if (!mids.length || mid - mids[mids.length - 1] > 6) mids.push(mid);
    }
    return mids;
  };
  /** The first letter of a paragraph that stands at or under this height. */
  const letterAt = (el, y) => {
    const texts = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
    let n = 0;
    while (walk.nextNode()) if (!walk.currentNode.parentElement.closest(".gap")) { texts.push({ t: walk.currentNode, from: n }); n += walk.currentNode.data.length; }
    const place = (k) => { const x = texts.findLast((e) => e.from <= k && k < e.from + e.t.data.length); return { text: x.t, offset: k - x.from }; };
    let lo = 0, hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1, p = place(mid);
      range.setStart(p.text, p.offset);
      range.setEnd(p.text, p.offset + 1);
      const all = range.getClientRects(), r = all[all.length - 1];
      if (!r || at((r.top + r.bottom) / 2) < y) lo = mid + 1; else hi = mid;
    }
    return lo < n ? place(lo) : null;
  };

  const breaks = [], first = [0], tall = [];
  let start = units[0]?.top ?? 0, from = 0, force = false;
  const cut = (place, kind, top, u) => {
    breaks.push({ ...place, kind, h: PITCH - (top - start), head: u?.head ?? [] });
    start = top - (u?.headH ?? 0);
  };
  const next = (i, u = units[i]) => { cut({ before: u.before }, u.kind, u.top, u); from = i; first.push(i); };
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.tail) continue;
    // A page begun by hand opens with whatever comes next, a table with its rows without the heading said twice.
    if (force && i > from) { force = false; next(i, { ...u, head: [], headH: 0 }); i--; continue; }
    if (u.force) { force = true; continue; }
    if (u.bottom - start > BODY + 0.75) {
      if (u.para) {
        // A long paragraph goes on over the page, with at least two lines on each side, as in Word.
        const lines = linesOf(u.el), lh = lines.length > 1 ? lines[1] - lines[0] : 19;
        const gone = lines.filter((m) => m <= start).length;
        const here = lines.filter((m) => m > start && m + lh / 2 - start <= BODY + 0.75).length;
        const left = lines.length - gone - here, fit = left === 1 ? here - 1 : here;
        const y = fit >= 2 && left >= 1 ? lines[gone + fit] - lh / 2 : 0, place = y && letterAt(u.el, y);
        if (place) { cut(place, "line", y); from = i; first.push(i); i--; continue; }
      }
      if (i === from) { tall.push(u.el); continue; }
      let j = i;
      while (j > from && (units[j].stay || units[j - 1].keep)) j--;
      if (j === from) j = i;
      next(j);
      i = j - 1;
    }
  }
  const none = { no: "", name: "" };
  return {
    breaks, tall, pages: first.length,
    starts: first.map((u) => sections.findLast((s) => s.u <= u) ?? none).map(({ no, name }) => ({ no, name })),
    pageOf: new Map(sections.map((s) => [s.no, first.findLastIndex((u) => u <= s.u)])),
  };
}

/** The space at a page end, as the writing page shows it: a row in a table, a line in a paragraph, else a block. */
export function space(kind, h) {
  const el = document.createElement(kind === "row" ? "tr" : kind === "line" ? "span" : "div");
  el.className = "gap";
  el.contentEditable = "false";
  if (kind === "row") { const td = el.insertCell(); td.colSpan = 100; td.style.height = h + "px"; } else el.style.height = h + "px";
  return el;
}
/** One row of the heading of a table that goes on, said again at the head of the next page. */
export function headAgain(html) {
  const tr = document.createElement("tr");
  tr.className = "gap rep";
  tr.contentEditable = "false";
  tr.innerHTML = html;
  return tr;
}
/** Puts the spaces of these page ends into the text itself, the last one first so none moves another. */
export function open(breaks) {
  for (const b of [...breaks].reverse()) {
    const gap = space(b.kind, b.h);
    if (b.text) { const r = document.createRange(); r.setStart(b.text, b.offset); r.insertNode(gap); } else b.before.before(gap);
    gap.after(...b.head.map(headAgain));
  }
}

/** The text cut at its page ends, one piece for each sheet. */
export function cutPages(root) {
  const pieces = [];
  const wrap = (part) => {
    const d = root.cloneNode(false);
    d.removeAttribute("id");
    d.append(part);
    // What opens a page stands at its head, whatever space it keeps above itself elsewhere.
    for (let e = d.firstElementChild; e; e = e.firstElementChild) e.style.marginTop = "0";
    return d;
  };
  for (const m of root.querySelectorAll(".gap:not(.rep)")) {
    const range = document.createRange();
    range.setStart(root, 0);
    range.setEndBefore(m);
    const columns = m.closest("table")?.querySelector("colgroup")?.cloneNode(true);
    pieces.push(wrap(range.extractContents()));
    // What goes on from the page before never shows its number or its bullet twice.
    for (let e = m.parentElement; e && e !== root; e = e.parentElement) {
      if (e.tagName === "LI") e.classList.add("on");
      if (e.tagName === "TABLE" && columns) e.prepend(columns);
    }
    m.remove();
  }
  const rest = document.createDocumentFragment();
  rest.append(...root.childNodes);
  pieces.push(wrap(rest));
  return pieces;
}

/** Lays the whole paper out, in the page it is printed from. */
export function layPaper(look, cover) {
  const root = document.getElementById("pages"), flow = document.getElementById("flow"), text = document.getElementById("rich");
  const blank = () => root.appendChild(document.getElementById("tpl").content.firstElementChild.cloneNode(true));
  // A form written on its pages has nothing before its text.
  const pages = flow.children.length ? flowPages(Array.from(flow.children), blank) : [];
  if (text) {
    const m = measure(text);
    open(m.breaks);
    cutPages(text).forEach((piece, i) => { const pg = blank(); pg._sec = m.starts[i]; pg.querySelector(".body").append(piece); pages.push(pg); });
    text.remove();
  }
  const first = cover ? 2 : 1, total = pages.length + first - 1;
  pages.forEach((pg, i) => furnish(pg, look, { ...pg._sec, page: i + first, total, frac: (i + 1) / pages.length }));
  pages.forEach((pg, i) => pg.querySelectorAll(".body [data-sec]").forEach((h) => { const t = document.querySelector('.tp[data-for="' + h.dataset.sec + '"]'); if (t && !t.textContent) t.textContent = String(i + first).padStart(2, "0"); }));
  const cv = document.querySelector(".cv-chrome");
  if (cv) cv.innerHTML = chrome(look, 0, true);
  flow.remove();
  document.body.dataset.pages = String(total);
}
