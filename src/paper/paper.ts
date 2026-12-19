import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BULLET, NUMBERED, TABLE_ROW, tableOf } from "../lib/sop-format.ts";
import { SOP_SECTIONS, type SopFacts, type SopText } from "../lib/sop-text.ts";

/**
 * DC-19: the SOP as a controlled paper, in the AEGIS identity ("the controlled record"): a dark cover, the control
 * and signatures page, then the sections of the SOP template flowing page to page under the AEGIS head, the scale,
 * the spine and the title block. Pagination runs inside the page before it is printed.
 *
 * Every value the author wrote is escaped here. The fonts are the open pair shipped with AEGIS (Source Serif 4 and
 * Barlow Semi Condensed, SIL OFL), embedded in the page, so the paper is the same on every server. The images are
 * embedded too: the page needs nothing from outside.
 */
const K = { ink: "#15181B", ink2: "#30353A", grey: "#61676D", hair: "#C3C8CD", sig: "#C23A1E" };
const D = { ground: "#121518", line: "#2F353B", text: "#F2EFE9", soft: "#BCC1C6", muted: "#80878E", sig: "#E25A3C" };
const SERIF = `"Source Serif 4", Georgia, serif`;
const TECH = `"Barlow Semi Condensed", "Arial Narrow", sans-serif`;

export const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type Assets = { fonts: string; logo: string; logoReverse: string; arabicInk: string; arabicWhite: string; mark: string };
const cache = new Map<string, Assets>();

function assets(root: string): Assets {
  const hit = cache.get(root);
  if (hit) return hit;
  const data = (path: string, mime: string) => `data:${mime};base64,${readFileSync(path).toString("base64")}`;
  const paper = (f: string, mime: string) => data(join(root, "src", "paper", f), mime);
  const face = (family: string, pkg: string, weight: number, style: "normal" | "italic") =>
    `@font-face{font-family:"${family}";font-style:${style};font-weight:${weight};font-display:block;src:url(${data(join(root, "node_modules", "@fontsource", pkg, "files", `${pkg}-latin-${weight}-${style}.woff2`), "font/woff2")}) format("woff2");}`;
  const fonts = [
    face("Source Serif 4", "source-serif-4", 400, "normal"),
    face("Source Serif 4", "source-serif-4", 400, "italic"),
    face("Source Serif 4", "source-serif-4", 600, "normal"),
    face("Barlow Semi Condensed", "barlow-semi-condensed", 300, "normal"),
    face("Barlow Semi Condensed", "barlow-semi-condensed", 400, "normal"),
    face("Barlow Semi Condensed", "barlow-semi-condensed", 600, "normal"),
  ].join("\n");
  const made: Assets = {
    fonts,
    logo: paper("sato-logo-on-light.svg", "image/svg+xml"),
    logoReverse: paper("sato-logo-reverse.png", "image/png"),
    arabicInk: paper("sato-arabic-ink.png", "image/png"),
    arabicWhite: paper("sato-arabic-white.png", "image/png"),
    mark: paper("aegis-mark-small.svg", "image/svg+xml"),
  };
  cache.set(root, made);
  return made;
}

/** The AEGIS stamp: the system's mark, never a company seal and never an approval. */
function stamp(c: string) {
  const corner = (x: number, y: number) => `<rect x="${x - 0.9}" y="${y - 0.9}" width="1.8" height="1.8" fill="${c}"/>`;
  return `<svg class="stamp" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="1.6" y="1.6" width="96.8" height="96.8" fill="none" stroke="${c}" stroke-width="2.6"/>` +
    `<rect x="6" y="6" width="88" height="88" fill="none" stroke="${c}" stroke-width=".6"/>` +
    corner(10.5, 10.5) + corner(89.5, 10.5) + corner(10.5, 89.5) + corner(89.5, 89.5) +
    `<g fill="${c}" text-anchor="middle" style="font-family:'Barlow Semi Condensed';font-weight:600">` +
    `<text x="50" y="17.2" font-size="5.6" letter-spacing="2.2">SATO PHARMA</text>` +
    `<text x="50" y="73.4" font-size="4.3" letter-spacing="1.25">QUALITY MANAGEMENT SYSTEM</text>` +
    `<text x="50" y="87.4" font-size="3.6" letter-spacing="1.6">INSPECTION-READY</text></g>` +
    `<line x1="14" y1="22" x2="86" y2="22" stroke="${c}" stroke-width=".45"/>` +
    `<line x1="14" y1="64.5" x2="86" y2="64.5" stroke="${c}" stroke-width=".45"/>` +
    `<line x1="40" y1="79" x2="60" y2="79" stroke="${c}" stroke-width=".45"/>` +
    `<text x="50.6" y="52.5" text-anchor="middle" fill="${c}" font-size="21.5" letter-spacing="2" style="font-family:'Source Serif 4';font-weight:600">AEGIS</text>` +
    `</svg>`;
}

/**
 * Written text to blocks the paginator can place one by one. A blank line starts a new paragraph. Lines that start
 * with "-" are a list; lines that start with "1." are numbered steps; lines that start with "|" are the rows of a table,
 * the first its heading (src/lib/sop-format.ts). Nothing else is read as formatting, except on a form (DC-25), where a
 * one-row table with empty cells is a choice to tick, a line of "=====" is a rule, a line only of dots or underscores
 * is ruled lines to write on, and every line is its own row.
 * When any step number in the text is seven characters or longer ("7.15.10"), every step of that text gets the wider
 * number column, so the number never touches its words and the steps of one section stay aligned.
 */
export function prose(text: string, form = false): string[] {
  const out: string[] = [];
  const wide = text.split("\n").some((l) => (l.match(NUMBERED)?.[1].length ?? 0) >= 7);
  const np = wide ? "np w" : "np";
  for (const para of text.split(/\n\s*\n/)) {
    const lines = para.split("\n").filter((l) => l.trim());
    if (!lines.length) continue;
    let run: string[] = [];
    let rows: string[] = [];
    const flushRun = () => {
      if (run.length) out.push(`<p class="pp">${run.map((l) => esc(l.trim())).join("<br>")}</p>`);
      run = [];
    };
    const flushRows = () => {
      if (rows.length) {
        const t = tableOf(rows);
        out.push(form && t.length === 1 && t[0].some((c) => !c.trim()) ? choices(t[0]) : written(t));
      }
      rows = [];
    };
    for (const line of lines) {
      if (TABLE_ROW.test(line)) {
        flushRun();
        rows.push(line);
        continue;
      }
      flushRows();
      if (form && SEPARATOR.test(line)) {
        flushRun();
        out.push(`<hr class="fsep">`);
      } else if (form && WRITE_SPACE.test(line) && line.trim().length >= 10) {
        flushRun();
        for (let i = writingLines(line); i > 0; i--) out.push(`<div class="wl"></div>`);
      } else if (form && !BULLET.test(line) && !NUMBERED.test(line)) {
        // On a form each line is its own row, so the page can break between any two and nothing is pushed over whole.
        flushRun();
        out.push(`<p class="pp fl">${esc(line.trim())}</p>`);
      } else if (BULLET.test(line)) {
        flushRun();
        out.push(`<ul class="sq"><li>${esc(line.replace(BULLET, ""))}</li></ul>`);
      } else if (NUMBERED.test(line)) {
        flushRun();
        const [, n] = line.match(NUMBERED)!;
        out.push(`<div class="${np}"><span class="n">${esc(n)}</span><span>${esc(line.replace(NUMBERED, ""))}</span></div>`);
      } else run.push(line);
    }
    flushRun();
    flushRows();
  }
  return out;
}

/** On a form, a line that only separates ("=====", as Quality's F1 has before the QA decision) prints as a rule. */
const SEPARATOR = /^\s*[=~*#-]{5,}\s*$/;
/** On a form, a line that is only a space to write in ("......" or "______") prints as ruled lines to write on. */
const WRITE_SPACE = /^[\s.…_·]+$/;

/**
 * How many lines to write on a run of dots or underscores stands for: a line of the page holds about 170 dots or 85
 * underscores, as in Word, so a justification Quality gave six lines in Word keeps six.
 */
function writingLines(line: string): number {
  const units = [...line].reduce((n, c) => n + (c === "." || c === "·" ? 1 : c === "…" ? 3 : c === "_" ? 2 : 0), 0);
  return Math.max(1, Math.round(units / 170));
}

/**
 * On a form, a table of one row with empty cells is a choice to tick ("Creation ☐ Modification ☐ Cancellation ☐"):
 * each label gets one box, however many empty cells Word put after it.
 */
function choices(cells: string[]): string {
  const marks: { label: string; box: boolean }[] = [];
  for (const c of cells) {
    if (c.trim()) marks.push({ label: c.trim(), box: false });
    else if (!marks.length) marks.push({ label: "", box: true });
    else marks[marks.length - 1].box = true;
  }
  return `<div class="fx">${marks.map((m) => `<span class="fc">${esc(m.label)}${m.box ? `<i class="bx"></i>` : ""}</span>`).join("")}</div>`;
}

/** Written text inside a table cell: lines kept, list lines marked. */
function cell(text: string): string {
  return text.split("\n").filter((l) => l.trim()).map((l) => (BULLET.test(l) ? `<span class="li">${esc(l.replace(BULLET, ""))}</span>` : `<span class="ln">${esc(l.trim())}</span>`)).join("");
}

/** A table the author wrote: its first row is the heading, every cell is escaped. The paginator splits it by rows. */
function written(rows: string[][]): string {
  const [head, ...body] = rows;
  return `<table class="t wt"><colgroup>${head.map(() => "<col>").join("")}</colgroup><thead><tr class="tech">${head.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function table(cols: [string, number?][], rows: string[][], cls = ""): string {
  const colg = cols.map(([, w]) => `<col${w ? ` style="width:${w}mm"` : ""}>`).join("");
  const head = `<tr class="tech">${cols.map(([h]) => `<th>${esc(h)}</th>`).join("")}</tr>`;
  return `<table class="t ${cls}"><colgroup>${colg}</colgroup><thead>${head}</thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX"];

function section(no: number, name: string): string {
  const n = String(no).padStart(2, "0");
  return `<h2 class="s" data-sec="${n}" data-name="${esc(name)}"><span class="no">${n}</span><span>${esc(name)}</span></h2>`;
}

const none = (what: string) => `<p class="pp none">${esc(what)}</p>`;

/**
 * The sections of the SOP template, in order (QAS001, Appendix II; Abbreviations before Definitions, and the change
 * history at the end, Quality, 19 December 2026).
 */
function contentBlocks(f: SopFacts, t: SopText): string[] {
  const b: string[] = [];
  b.push(section(1, "Purpose"), ...prose(t.purpose));
  b.push(section(2, "Scope"), ...prose(t.scope));
  b.push(section(3, "Abbreviations"));
  b.push(t.abbreviations.length ? table([["Abbreviation", 30], ["Meaning"]], t.abbreviations.map((d) => [`<span class="id">${esc(d.term)}</span>`, cell(d.meaning)])) : none("This SOP uses no abbreviations."));
  b.push(section(4, "Definitions"));
  b.push(t.definitions.length ? table([["Term", 44], ["Meaning"]], t.definitions.map((d) => [`<b>${esc(d.term)}</b>`, cell(d.meaning)])) : none("No terms in this SOP need a definition."));
  b.push(section(5, "Responsibilities"));
  b.push(table([["Role", 44], ["Responsibilities"]], t.responsibilities.map((r) => [`<b>${esc(r.role)}</b>`, cell(r.duties)])));
  b.push(section(6, "Forms"));
  b.push(f.forms.length ? table([["Form code", 38], ["Title"]], f.forms.map((x) => [`<span class="id">${esc(x.code)}</span>`, esc(x.title)])) : none("This SOP has no forms."));
  b.push(section(7, "Procedure"));
  t.procedure.forEach((s, i) => {
    b.push(`<h3 class="sh2"><span class="no">7.${i + 1}</span><span>${esc(s.heading)}</span></h3>`, ...prose(s.text));
  });
  b.push(section(8, "References"));
  b.push(...(t.references.length ? t.references.map((r) => `<ul class="sq"><li>${esc(r)}</li></ul>`) : [none("None.")]));
  b.push(section(9, "Appendices"));
  if (!t.appendices.length) b.push(none("None."));
  t.appendices.forEach((a, i) => {
    b.push(`<h3 class="sh2"><span class="no">Appendix ${ROMAN[i] ?? i + 1}</span><span>${esc(a.title)}</span></h3>`, ...prose(a.text));
  });
  // The change history closes the SOP, as in Quality's template (QAS001, Appendix II). AEGIS fills it in: one line
  // per issue, from the change each issue was opened for.
  b.push(section(10, "Change history"));
  b.push(table([["Issue No.", 20], ["Issue date", 42], ["List of changes"]], f.history.map((h) => [`<span class="id">${esc(h.issue)}</span>`, esc(h.date), cell(h.change)])));
  return b;
}

/** The paper's name for the document: "Standard Operating Procedure", "Form", "Policy", "Manual", "Report", "Appendix". */
const typeName = (f: SopFacts) => (f.kind === "SOP" ? "Standard Operating Procedure" : f.kind === "Form" ? "Form" : f.type);
const typeWordOf = (f: SopFacts) => (f.kind === "SOP" ? "SOP" : f.type.toLowerCase());

/**
 * DC-27: a policy, a manual, a report or an appendix, written in AEGIS in its own sections: each numbered as it comes,
 * under its own heading, then its forms, references and appendices if it has them, and the change history at the end
 * as in an SOP.
 */
function documentParts(f: SopFacts, t: SopText): { name: string; blocks: string[] }[] {
  const parts: { name: string; blocks: string[] }[] = [];
  if (t.purpose) parts.push({ name: "Introduction", blocks: prose(t.purpose) });
  for (const s of t.procedure) parts.push({ name: s.heading || "Section", blocks: prose(s.text) });
  if (f.forms.length) parts.push({ name: "Forms", blocks: [table([["Form code", 38], ["Title"]], f.forms.map((x) => [`<span class="id">${esc(x.code)}</span>`, esc(x.title)]))] });
  if (t.references.length) parts.push({ name: "References", blocks: t.references.map((r) => `<ul class="sq"><li>${esc(r)}</li></ul>`) });
  if (t.appendices.length) {
    parts.push({ name: "Appendices", blocks: t.appendices.flatMap((a, i) => [`<h3 class="sh2"><span class="no">Appendix ${ROMAN[i] ?? i + 1}</span><span>${esc(a.title)}</span></h3>`, ...prose(a.text)]) });
  }
  parts.push({ name: "Change history", blocks: [table([["Issue No.", 20], ["Issue date", 42], ["List of changes"]], f.history.map((h) => [`<span class="id">${esc(h.issue)}</span>`, esc(h.date), cell(h.change)]))] });
  return parts;
}

function documentBlocks(f: SopFacts, t: SopText): string[] {
  return documentParts(f, t).flatMap((p, i) => [section(i + 1, p.name), ...p.blocks]);
}

function controlBlocks(f: SopFacts, savedOn: string, toc: string[] = [...SOP_SECTIONS]): string[] {
  const ctl = (items: [string, string, boolean?][]) =>
    `<div class="ctl">${items.map(([k, v, sm]) => `<div><span class="k tech">${esc(k)}</span><span class="v${sm ? " sm" : ""}">${esc(v)}</span></div>`).join("")}</div>`;
  const signRows = f.signatories.map((s) => [
    `<b>${esc(s.step)}</b>`,
    s.name ? `${esc(s.name)}<span class="cap2">${esc(s.title)}</span>` : `<span class="cap2 first">${esc(s.title)}</span>`,
    "",
    "",
  ]);
  return [
    `<h2 class="s" data-sec="00" data-name="Document control"><span class="no">00</span><span>Document <em>control</em></span></h2>`,
    `<p class="pp">This page carries the ${typeWordOf(f)}'s control details and the signatures that make it effective.</p>`,
    ctl([
      ["Document code", f.code], ["Issue", f.issueNo], ["Status", f.statusLabel],
      ["Document type", f.parent ? `${typeName(f)} of ${f.parent.code}` : typeName(f), true], ["Department", f.department, true], ["Process owner", f.processOwner, true],
      ["Issue date", f.issueDate, true], ["Effective date", f.effective, true], ["Next review", f.nextReview, true],
    ]),
    `<div class="sh tech"><i class="tie"></i>Signatures</div>`,
    table([["Step", 26], ["Name and title", 62], ["Signature"], ["Date", 26]], signRows, "sig"),
    f.copy === "effective"
      ? `<div class="note"><span class="k tech">Status of this copy</span><p>This is the <b>Effective copy</b> of issue ${esc(f.issueNo)}, made in AEGIS on ${esc(f.printedOn)} from the same text that was approved (saved on ${esc(savedOn)}). The approved draft and the scan of the signed original are kept in AEGIS; the wet-ink original is the official record. A printed copy is controlled only when it carries the controlled-copy stamp with the name of the department that received it.</p></div>`
      : `<div class="note"><span class="k tech">Status of this copy</span><p>This paper was made in AEGIS from the text saved on ${esc(savedOn)}. Until it is approved it is a <b>draft, not for use</b>. Once signed, the wet-ink original is the official record. A printed copy is controlled only when it carries the controlled-copy stamp with the name of the department that received it.</p></div>`,
    `<div class="sh tech"><i class="tie"></i>Contents</div>`,
    `<nav class="toc">${toc.map((name, i) => {
      const no = String(i + 1).padStart(2, "0");
      return `<a><span class="tn">${no}</span><span>${esc(name)}</span><span class="tp" data-for="${no}"></span></a>`;
    }).join("")}</nav>`,
    `<div class="br"></div>`,
  ];
}

/**
 * DC-25: a form written in AEGIS, as the paper people fill in. No cover and no signature page: a form is approved on
 * the signed original of its SOP (DC-21). Its head names the form, its SOP, its code and its issue; then how to fill it
 * in, then its parts, each a heading and its lines, tables and blanks to fill in.
 */
function formBlocks(f: SopFacts, t: SopText, savedOn: string): string[] {
  const ctl = (items: [string, string][]) =>
    `<div class="ctl">${items.map(([k, v]) => `<div><span class="k tech">${esc(k)}</span><span class="v">${esc(v)}</span></div>`).join("")}</div>`;
  const b: string[] = [
    `<h2 class="s fh" data-sec="00" data-name="Form"><span class="no">F</span><span>${esc(f.title)}</span></h2>`,
    `<p class="pp fof">Form of ${f.parent ? `<b>${esc(f.parent.code)}</b> ${esc(f.parent.title)}` : "its SOP"}.</p>`,
    ctl([["Form code", f.code], ["Issue", f.issueNo], ["Status", f.statusLabel], ["Department", f.department], ["Issue date", f.issueDate], ["Effective date", f.effective]]),
  ];
  if (t.purpose) b.push(`<div class="sh tech"><i class="tie"></i>How to fill it in</div>`, ...prose(t.purpose));
  // A form of one part named as the form (as a form read from Word is) prints its title once, at the head.
  const sole = t.appendices.length === 1 && t.appendices[0].title.trim().toLowerCase() === f.title.trim().toLowerCase();
  t.appendices.forEach((part, i) => b.push(...(sole ? [] : [section(i + 1, part.title)]), ...prose(part.text, true)));
  if (f.copy !== "effective") {
    b.push(`<div class="note"><span class="k tech">Status of this copy</span><p>This form was made in AEGIS from the text saved on ${esc(savedOn)}. Until it is approved with ${esc(f.parent?.code ?? "its SOP")} it is a <b>draft, not for use</b>.</p></div>`);
  }
  return b;
}

function css(a: Assets): string {
  return `${a.fonts}
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; border-radius: 0 !important; }
  :root, html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #fff; color: ${K.ink}; font-family: ${SERIF}; font-kerning: normal; text-rendering: geometricPrecision; text-wrap: pretty; }
  .screen-note { display: none; }
  @media screen { html { background: #e9e7e2; } body { padding: 8mm 0; background: #e9e7e2; } .page { margin: 0 auto 8mm; background: #fff; }
    .cover { background: ${D.ground}; } .screen-note { display: block; width: 210mm; margin: 0 auto 6mm; font: 600 9pt ${TECH}; letter-spacing: 1.2pt; text-transform: uppercase; color: ${K.grey}; } }
  .page { position: relative; width: 210mm; height: 297mm; overflow: hidden; page-break-after: always; break-after: page; }
  .page:last-child { page-break-after: auto; break-after: auto; }
  .chrome { position: absolute; inset: 0; width: 210mm; height: 297mm; z-index: 2; pointer-events: none; }
  .wm { position: absolute; right: 15mm; bottom: 33mm; width: 104mm; opacity: .045; }
  .tech { font-family: ${TECH}; font-weight: 600; text-transform: uppercase; letter-spacing: 1.3pt; }
  .hd { position: absolute; left: 12mm; right: 12mm; top: 11mm; height: 11mm; display: flex; align-items: center; justify-content: space-between; }
  .brand { display: flex; align-items: center; gap: 2.6mm; }
  .brand .mono { width: auto; height: 8.6mm; display: block; }
  .brand b { display: block; font-family: ${SERIF}; font-weight: 600; font-size: 14pt; letter-spacing: 3.4pt; line-height: 1; color: ${K.ink}; }
  .brand span { display: block; margin-top: 1.1mm; font-size: 5.6pt; color: ${K.grey}; letter-spacing: 1.5pt; }
  .hd .doc { text-align: right; }
  .hd .doc b { display: block; font-size: 6.8pt; color: ${K.ink}; letter-spacing: 1.5pt; }
  .hd .doc span { display: block; margin-top: 1.2mm; font-family: ${TECH}; font-size: 7.6pt; color: ${K.grey}; }
  .hd .doc em { font-style: normal; color: ${K.sig}; }
  .rail { position: absolute; left: 12mm; top: 33mm; width: 13mm; }
  .rail .cn { display: block; font-family: ${TECH}; font-weight: 300; font-size: 30pt; line-height: .8; color: ${K.ink}; letter-spacing: -.5pt; }
  .rail i { display: block; width: 6mm; margin: 2.6mm 0 4mm; border-top: 1.2pt solid ${K.sig}; }
  .rail .ct { display: block; writing-mode: vertical-rl; transform: rotate(180deg); font-size: 6.8pt; color: ${K.ink2}; letter-spacing: 1.7pt; white-space: nowrap; }
  .body { position: absolute; left: 34mm; right: 12mm; top: 33mm; height: 232mm; overflow: hidden; }
  .s { position: relative; display: flex; align-items: baseline; gap: 3.2mm; margin: 7mm 0 0; padding-bottom: 2.4mm; border-bottom: .7pt solid ${K.ink};
    font-family: ${SERIF}; font-weight: 400; font-size: 17pt; line-height: 1.1; color: ${K.ink}; break-inside: avoid; }
  .s .no { font-family: ${TECH}; font-weight: 300; font-size: 17pt; color: ${K.sig}; }
  .s em { font-style: italic; color: ${K.sig}; }
  .s::before { content: ""; position: absolute; left: -7.1mm; top: 2.4mm; width: 2.2mm; height: 2.2mm; background: ${K.sig}; }
  .body > .s:first-child, .body > .sh:first-child, .body > .sh2:first-child { margin-top: 0; }
  .sh { position: relative; display: flex; align-items: center; gap: 3mm; margin-top: 5mm; font-size: 6.8pt; color: ${K.ink}; }
  .sh::after { content: ""; flex: 1; border-top: .4pt solid ${K.hair}; }
  .sh::before { content: ""; position: absolute; left: -6.65mm; top: 50%; width: 1.3mm; height: 1.3mm; margin-top: -.65mm; background: ${K.sig}; }
  .sh .tie { position: absolute; left: -5.3mm; width: 4.2mm; top: 50%; border-top: .4pt solid ${K.hair}; }
  .sh2 { position: relative; display: flex; align-items: baseline; gap: 2.6mm; margin: 5mm 0 0; padding-bottom: 1.2mm; border-bottom: .4pt solid ${K.hair};
    font-family: ${SERIF}; font-weight: 600; font-size: 10.5pt; line-height: 1.25; color: ${K.ink}; }
  .sh2 .no { flex: none; font-family: ${TECH}; font-weight: 400; font-size: 10pt; color: ${K.sig}; letter-spacing: .3pt; }
  .sh2::before { content: ""; position: absolute; left: -6.65mm; top: 1.9mm; width: 1.3mm; height: 1.3mm; background: ${K.sig}; }
  .pp { margin: 2.4mm 0 0; font-size: 9.6pt; line-height: 1.5; color: ${K.ink2}; overflow-wrap: anywhere; }
  .pp b { color: ${K.ink}; font-weight: 600; }
  .pp.none { font-style: italic; color: ${K.grey}; }
  .np { display: grid; grid-template-columns: 8mm 1fr; margin: 1.6mm 0 0; font-size: 9.6pt; line-height: 1.5; color: ${K.ink2}; overflow-wrap: anywhere; }
  .np.w { grid-template-columns: 11mm 1fr; }
  .np .n { font-family: ${TECH}; font-weight: 600; font-size: 9pt; color: ${K.sig}; }
  ul.sq { list-style: none; margin: 1.2mm 0 0; padding: 0; }
  ul.sq li { position: relative; padding: .5mm 0 .5mm 4mm; font-size: 9.6pt; line-height: 1.5; color: ${K.ink2}; overflow-wrap: anywhere; }
  ul.sq li::before { content: ""; position: absolute; left: .2mm; top: 2.35mm; width: 1.1mm; height: 1.1mm; background: ${K.sig}; }
  .note { position: relative; margin-top: 4mm; padding-left: 4mm; border-left: 1.2pt solid ${K.sig}; break-inside: avoid; }
  .note .k { display: block; font-size: 6pt; color: ${K.sig}; }
  .note p { margin: 1mm 0 0; font-size: 9pt; line-height: 1.5; color: ${K.ink2}; }
  .note p b { color: ${K.ink}; font-weight: 600; }
  table.t { width: 100%; table-layout: fixed; border-collapse: collapse; margin-top: 2.6mm; border-top: .7pt solid ${K.ink}; }
  .t th { text-align: left; padding: 1.5mm 2.6mm 1.3mm 0; border-bottom: .4pt solid ${K.hair}; font-size: 6pt; color: ${K.grey}; font-weight: 600; vertical-align: bottom; }
  .t td { padding: 1.6mm 2.6mm 1.7mm 0; border-bottom: .4pt solid ${K.hair}; font-size: 9pt; line-height: 1.45; vertical-align: top; color: ${K.ink2}; overflow-wrap: anywhere; }
  .t td + td, .t th + th { padding-left: 2.6mm; border-left: .4pt solid ${K.hair}; }
  .t td b { color: ${K.ink}; font-weight: 600; }
  .t tr { break-inside: avoid; }
  .t .id { font-family: ${TECH}; font-weight: 400; font-size: 9.4pt; color: ${K.sig}; letter-spacing: .3pt; }
  .t .ln { display: block; }
  .t .li { display: block; position: relative; padding-left: 3.6mm; }
  .t .li::before { content: ""; position: absolute; left: .2mm; top: 2.05mm; width: 1.05mm; height: 1.05mm; background: ${K.sig}; }
  .t .cap2 { display: block; font-size: 7.6pt; color: ${K.grey}; margin-top: .4mm; }
  .t .cap2.first { margin-top: 0; font-style: italic; }
  .t.sig td { height: 11.5mm; vertical-align: middle; }
  .ctl { display: grid; grid-template-columns: repeat(3, 1fr); margin-top: 3mm; border-top: .7pt solid ${K.ink}; }
  .ctl div { padding: 2.2mm 3mm 2.4mm; border-left: .4pt solid ${K.hair}; border-bottom: .4pt solid ${K.hair}; min-width: 0; }
  .ctl div:nth-child(3n+1) { padding-left: 0; border-left: 0; }
  .ctl .k { display: block; font-size: 5.8pt; color: ${K.grey}; }
  .ctl .v { display: block; margin-top: 1mm; font-family: ${TECH}; font-weight: 600; font-size: 11.5pt; line-height: 1.1; color: ${K.ink}; overflow-wrap: anywhere; }
  .ctl .v.sm { font-family: ${SERIF}; font-weight: 400; font-size: 9pt; line-height: 1.3; }
  .toc { display: grid; grid-template-columns: 1fr 1fr; grid-auto-flow: column; grid-template-rows: repeat(5, auto); column-gap: 8mm; margin-top: 2.6mm; border-top: .7pt solid ${K.ink}; }
  .toc a { display: grid; grid-template-columns: 9mm 1fr 9mm; align-items: baseline; padding: 1.7mm 0 1.6mm; border-bottom: .4pt solid ${K.hair}; color: ${K.ink2}; text-decoration: none; font-size: 9.2pt; }
  .toc a.nil { border-bottom: 0; }
  .toc a .tn { font-family: ${TECH}; font-size: 9pt; color: ${K.sig}; }
  .toc a .tp { text-align: right; font-family: ${TECH}; font-size: 9pt; color: ${K.ink}; }
  .tb { position: absolute; left: 12mm; right: 12mm; bottom: 10mm; height: 15mm; display: grid; grid-template-columns: 31mm 1fr 34mm 42mm 19mm;
    border-top: .7pt solid ${K.ink}; border-bottom: .4pt solid ${K.hair}; background: #fff; }
  .tb > div { padding: 1.6mm 2.6mm 0; border-left: .4pt solid ${K.hair}; min-width: 0; overflow: hidden; }
  .tb > div:first-child { padding-left: 0; border-left: 0; display: flex; align-items: center; padding-top: 0; }
  .tb > div:last-child { padding-right: 0; }
  .tb img { display: block; width: 25mm; height: auto; }
  .tb .k { display: block; font-size: 5.2pt; color: ${K.grey}; letter-spacing: 1pt; }
  .tb .v { display: block; margin-top: .9mm; font-size: 7.4pt; line-height: 1.25; color: ${K.ink}; }
  .tb .v.long { font-size: 6.4pt; }
  .tb .v small { display: block; font-family: ${TECH}; font-size: 7pt; color: ${K.grey}; }
  .tb .pg { display: flex; align-items: baseline; gap: .8mm; margin-top: .2mm; font-family: ${TECH}; }
  .tb .pg b { font-weight: 300; font-size: 17pt; line-height: 1; color: ${K.ink}; }
  .tb .pg span { font-size: 7.6pt; color: ${K.grey}; }
  .cover { background: ${D.ground}; color: ${D.text}; }
  .cover .wm { right: auto; left: 30mm; bottom: 60mm; width: 150mm; opacity: .035; }
  .cv-top { position: absolute; left: 34mm; right: 12mm; top: 11mm; display: flex; justify-content: space-between; align-items: center; height: 11mm; }
  .cv-top img { width: 33mm; display: block; }
  .cv-top .st2 { display: flex; align-items: center; gap: 3mm; }
  .cv-top .tag { padding: 1.1mm 2.2mm 1mm; border: .7pt solid ${D.sig}; color: ${D.sig}; font-size: 6.6pt; }
  .cv-top .dt { font-size: 6.6pt; color: ${D.soft}; }
  .cv-mid { position: absolute; left: 34mm; right: 12mm; top: 47mm; }
  .cv-mid .kick { display: flex; align-items: center; gap: 3mm; font-size: 6.8pt; color: ${D.soft}; }
  .cv-mid .kick::before { content: ""; width: 2.2mm; height: 2.2mm; background: ${D.sig}; margin-left: -7.1mm; margin-right: 1.9mm; }
  .cv-code { margin: 9mm 0 0 -1mm; font-family: ${TECH}; font-weight: 300; font-size: 66pt; line-height: .85; letter-spacing: 1pt; color: ${D.text}; white-space: nowrap; }
  .cv-sub { margin-top: 4.5mm; font-size: 9pt; letter-spacing: 3.2pt; color: ${D.sig}; }
  .cv-rule { margin: 11mm 0 0; width: 100%; border-top: .5pt solid ${D.line}; }
  .cv-title { margin: 7mm 0 0; font-family: ${SERIF}; font-weight: 400; font-size: 30pt; line-height: 1.08; color: ${D.text}; max-width: 112mm; overflow-wrap: anywhere; }
  .cv-title.long { font-size: 23pt; }
  .cv-line { margin: 4mm 0 0; max-width: 100mm; font-family: ${SERIF}; font-style: italic; font-size: 10.5pt; line-height: 1.5; color: ${D.soft}; }
  .cover .stamp-wrap { position: absolute; right: 12mm; top: 147mm; width: 44mm; height: 44mm; }
  .cover .stamp-wrap svg { width: 100%; height: 100%; display: block; }
  .cv-tb { position: absolute; left: 34mm; right: 12mm; bottom: 14mm; display: grid; grid-template-columns: repeat(3, 1fr); border-top: .7pt solid ${D.soft}; }
  .cv-tb div { padding: 2.4mm 3mm 2.6mm; border-left: .4pt solid ${D.line}; border-bottom: .4pt solid ${D.line}; min-width: 0; }
  .cv-tb div:nth-child(3n+1) { padding-left: 0; border-left: 0; }
  .cv-tb .k { display: block; font-size: 5.6pt; color: ${D.muted}; letter-spacing: 1.2pt; }
  .cv-tb .v { display: block; margin-top: 1mm; font-size: 9pt; color: ${D.text}; line-height: 1.3; overflow-wrap: anywhere; }
  .cv-tb .v small { display: block; font-size: 7.4pt; color: ${D.soft}; }
  #flow { position: absolute; left: -9999mm; top: 0; width: 164mm; }
  .form-paper .t.wt td { height: 8.5mm; }
  .form-paper .s.fh { font-size: 19pt; }
  .form-paper .s.fh .no { font-size: 19pt; }
  .form-paper .pp.fof { margin-top: 1.6mm; font-size: 9pt; color: ${K.grey}; }
  .form-paper .ctl { grid-template-columns: repeat(6, 1fr); }
  .form-paper .ctl div:nth-child(3n+1) { padding-left: 3mm; border-left: .4pt solid ${K.hair}; }
  .form-paper .ctl div:first-child { padding-left: 0; border-left: 0; }
  .form-paper .ctl .v { font-size: 10pt; }
  .form-paper .pp.fl { margin-top: 1.4mm; line-height: 1.55; }
  .form-paper .wl { height: 6.2mm; border-bottom: .5pt dotted ${K.grey}; }
  .form-paper hr.fsep { margin: 4.2mm 0 1.4mm; border: 0; border-top: .7pt solid ${K.ink}; }
  .form-paper .fx { display: flex; flex-wrap: wrap; gap: 2mm 11mm; margin-top: 2.4mm; font-size: 9.6pt; line-height: 1.5; color: ${K.ink2}; }
  .form-paper .fx .fc { display: inline-flex; align-items: center; gap: 2.4mm; }
  .form-paper .fx .bx { display: inline-block; width: 4.2mm; height: 4.2mm; border: .7pt solid ${K.ink}; }
`;
}

/** The pagination and the page furniture, run in the page once its fonts are ready. */
function script(micro: string, cover: boolean): string {
  return `
const COVER = ${cover ? "true" : "false"};
const MICRO = ${JSON.stringify(micro).replace(/</g, "\\u003c")};
const K = ${JSON.stringify(K)}, D = ${JSON.stringify(D)};
const n = (v) => Number(v.toFixed(3));
function chrome(frac, dark) {
  const ink = dark ? D.muted : K.ink2, hair = dark ? D.line : K.hair, sig = dark ? D.sig : K.sig, micro = dark ? D.line : "#8F959B";
  const W = 210, H = 297, x0 = 12, x1 = 198, ry = 27.6, spine = 28;
  let ticks = "";
  for (let mm = 0; mm <= 186; mm += 2) { const h = mm % 50 === 0 ? 2.3 : mm % 10 === 0 ? 1.5 : 0.75; ticks += "M" + n(x0 + mm) + " " + ry + "V" + n(ry - h); }
  const prog = x0 + 186 * frac;
  const corner = (x, y, dx, dy) => "M" + (x + 5 * dx) + " " + y + "H" + x + "V" + (y + 5 * dy);
  const top = 29.5, bottom = dark ? 283 : 272, mLen = 140, mStart = bottom - 10;
  const reps = Math.round(mLen / (MICRO.length * 0.6 * 1.05)) + 1;
  return '<path d="' + corner(6, 6, 1, 1) + corner(W - 6, 6, -1, 1) + corner(6, H - 6, 1, -1) + corner(W - 6, H - 6, -1, -1) + '" fill="none" stroke="' + ink + '" stroke-width=".2"/>' +
    '<path d="M' + x0 + ' ' + ry + 'H' + x1 + '" stroke="' + hair + '" stroke-width=".18"/>' +
    '<path d="' + ticks + '" stroke="' + ink + '" stroke-width=".12"/>' +
    '<path d="M' + x0 + ' ' + ry + 'H' + n(prog) + '" stroke="' + sig + '" stroke-width=".45"/>' +
    '<rect x="' + n(prog - 0.8) + '" y="' + (ry - 0.8) + '" width="1.6" height="1.6" fill="' + sig + '"/>' +
    '<path d="M' + spine + ' ' + top + 'V' + bottom + '" stroke="' + hair + '" stroke-width=".2"/>' +
    '<text transform="translate(' + (spine - 1.15) + ' ' + mStart + ') rotate(-90)" fill="' + micro + '" font-size="1.05" textLength="' + mLen + '" lengthAdjust="spacing" style="font-family:\\'Barlow Semi Condensed\\';font-weight:600">' + MICRO.repeat(reps).slice(0, Math.round(mLen / (0.6 * 1.05))) + '</text>';
}
const tpl = document.getElementById("tpl").content;
const root = document.getElementById("pages");
const flow = document.getElementById("flow");
let sec = { no: "00", name: "" };
const heads = (el) => el && (el.classList.contains("sh") || el.classList.contains("s") || el.classList.contains("sh2"));
function newPage() { const pg = tpl.firstElementChild.cloneNode(true); root.appendChild(pg); pg._sec = null; return pg; }
const over = (pg) => { const b = pg.querySelector(".body"); return b.scrollHeight > b.clientHeight + 0.5; };
let cur = newPage();
const items = Array.from(flow.children);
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
const pages = Array.from(root.children);
const first = COVER ? 2 : 1;
const total = pages.length + first - 1;
pages.forEach((pg, i) => {
  const s = pg._sec || sec;
  pg.querySelector(".rail .cn").textContent = s.no;
  pg.querySelector(".rail .ct").textContent = s.name;
  pg.querySelector(".secname").textContent = s.name;
  pg.querySelector(".pn").textContent = String(i + first).padStart(2, "0");
  pg.querySelector(".pt").textContent = "/ " + total;
  pg.querySelector(".chrome").innerHTML = chrome((i + 1) / pages.length, false);
});
pages.forEach((pg, i) => pg.querySelectorAll(".s[data-sec]").forEach((h) => { const t = document.querySelector('.tp[data-for="' + h.dataset.sec + '"]'); if (t && !t.textContent) t.textContent = String(i + first).padStart(2, "0"); }));
const cv = document.querySelector(".cv-chrome");
if (cv) cv.innerHTML = chrome(0, true);
flow.remove();
document.body.dataset.pages = String(total);
`;
}

/** The whole paper as one HTML page, ready to show or to print. */
export function sopPaperHtml(f: SopFacts, t: SopText, savedOn: string, root = process.cwd(), screenNote?: string): string {
  const a = assets(root);
  const micro = `AEGIS · SATO QUALITY MANAGEMENT SYSTEM · ${f.code} · ISSUE ${f.issueNo} · CONTROLLED IN AEGIS · INDEPENDENT · TRACEABLE · SECURE · INSPECTION-READY · `;
  const form = f.kind === "Form";
  const flow = (
    form ? formBlocks(f, t, savedOn)
      : f.kind === "Document" ? [...controlBlocks(f, savedOn, documentParts(f, t).map((p) => p.name)), ...documentBlocks(f, t)]
        : [...controlBlocks(f, savedOn), ...contentBlocks(f, t)]
  ).join("\n");
  const docType = typeName(f);
  const reviewers = f.signatories.filter((s) => s.step === "Reviewed by");
  const approver = f.signatories.find((s) => s.step === "Approved by")!;
  const named = (list: typeof reviewers) => list.filter((s) => s.name).map((s) => esc(s.name)).join("<br>");
  const coverCells: [string, string, string][] = [
    ["Document code", esc(f.code), esc(docType)],
    ["Issue", esc(f.issueNo), `${esc(f.statusLabel)} · ${esc(f.printedOn)}`],
    ["Department", esc(f.department), "Sato Pharma"],
    ["Prepared by", esc(f.author.name), esc(f.author.title)],
    ["Reviewed by", named(reviewers) || "To be named", reviewers.some((r) => r.name) ? esc([...new Set(reviewers.map((r) => r.title))].join(" · ")) : "by Document Control"],
    ["Approved by", approver.name ? esc(approver.name) : "Quality Approver", approver.name ? esc(approver.title) : "Quality Assurance"],
  ];
  const head = `<header class="hd"><div class="brand"><img class="mono" src="${a.mark}" alt="AEGIS"><div><b>AEGIS</b><span class="tech">Sato Quality Management System</span></div></div>
  <div class="doc"><b class="tech">${docType}</b><span>${esc(f.code)} · Issue ${esc(f.issueNo)} · <em>${esc(f.statusLabel)}</em></span></div></header>`;
  const titleBlock = `<footer class="tb"><div><img src="${a.logo}" alt="Sato Pharma"></div>
  <div><span class="k tech">Document · Section</span><span class="v${f.title.length > 70 ? " long" : ""}">${esc(f.title)}<small class="secname"></small></span></div>
  <div><span class="k tech">Reference</span><span class="v">${esc(f.code)}<small>Issue ${esc(f.issueNo)} · ${esc(f.printedOn)}</small></span></div>
  <div><span class="k tech">Owner · approver</span><span class="v">${esc(f.processOwner)}<small>${esc(f.approverShort)}</small></span></div>
  <div><span class="k tech">Page</span><span class="pg"><b class="pn"></b><span class="pt"></span></span></div></footer>`;
  const cover = `<section class="page cover">
  <img class="wm" src="${a.arabicWhite}" alt="">
  <svg class="chrome cv-chrome" viewBox="0 0 210 297" xmlns="http://www.w3.org/2000/svg"></svg>
  <div class="cv-top"><img src="${a.logoReverse}" alt="Sato Pharma"><div class="st2"><span class="dt tech">${esc(f.printedOn)}</span><span class="tag tech">${esc(f.statusLabel)}</span></div></div>
  <div class="cv-mid">
    <div class="kick tech">AEGIS · ${esc(docType)}</div>
    <div class="cv-code">${esc(f.code)}</div>
    <div class="cv-sub tech">Sato Quality Management System</div>
    <div class="cv-rule"></div>
    <h1 class="cv-title${f.title.length > 60 ? " long" : ""}">${esc(f.title)}</h1>
    <p class="cv-line">${esc(f.department)} · Issue ${esc(f.issueNo)}. Independent. Traceable. Secure. Inspection-ready.</p>
  </div>
  <div class="stamp-wrap">${stamp(D.sig)}</div>
  <div class="cv-tb">${coverCells.map(([k, v, s]) => `<div><span class="k tech">${esc(k)}</span><span class="v">${v}<small>${s}</small></span></div>`).join("")}</div>
</section>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${esc(f.code)} ${esc(f.title)}</title><style>${css(a)}</style>${
    // DC-11: a preview is never a printed copy. Only the PDF, stamped with the reader's name, is printed.
    screenNote ? `<style>@media print { body > * { display: none !important; } body::before { content: "This preview is not for printing. Open the PDF in AEGIS: it carries your name and the time."; font: 12pt ${TECH}; } }</style>` : ""
  }</head>
<body${form ? ' class="form-paper"' : ""}>
${screenNote ? `<p class="screen-note">${esc(screenNote)}</p>` : ""}
${form ? "" : cover}
<div id="pages"></div>
<template id="tpl"><section class="page">
  <img class="wm" src="${a.arabicInk}" alt="">
  <svg class="chrome" viewBox="0 0 210 297" xmlns="http://www.w3.org/2000/svg"></svg>
  ${head}
  <aside class="rail"><span class="cn"></span><i></i><span class="ct tech"></span></aside>
  <main class="body"></main>
  ${titleBlock}
</section></template>
<div id="flow">${flow}</div>
<script>document.fonts.ready.then(() => {${script(micro, !form)}});</script>
</body></html>`;
}
