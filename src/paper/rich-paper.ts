import type { Node } from "prosemirror-model";
import { COLUMNS, endsLine, isEmpty, NOTHING, numbersOf, hasTail, printed, richSchema, textOf, type Numbers } from "../lib/rich.ts";
import { BULLET } from "../lib/sop-format.ts";
import type { SopFacts } from "../lib/sop-text.ts";

/**
 * DC-36: a text written on its pages, as the page the paper prints. The writing page builds the same elements with the same
 * names (src/ui/writing/), and both wear the rules below, so what an author sees is what is printed (pages.mjs cuts both).
 * Every value the author wrote is escaped here; a picture is embedded, so the paper needs nothing from outside.
 */
export const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The heading of a section, as every paper of AEGIS prints it. */
export const sectionHead = (no: string, name: string) => `<h2 class="s" data-sec="${no}" data-name="${esc(name)}"><span class="no">${no}</span><span>${esc(name)}</span></h2>`;

/** Written text inside a table cell AEGIS fills in: lines kept, list lines marked. */
export function cell(text: string): string {
  return text.split("\n").filter((l) => l.trim()).map((l) => (BULLET.test(l) ? `<span class="li">${esc(l.replace(BULLET, ""))}</span>` : `<span class="ln">${esc(l.trim())}</span>`)).join("");
}

const none = (what: string) => `<p class="pp none">${esc(what)}</p>`;
function filled(cols: [string, number?][], rows: string[][]): string {
  return `<div class="tw"><table class="t"><colgroup>${cols.map(([, w]) => `<col${w ? ` style="width:${w}mm"` : ""}>`).join("")}</colgroup><tbody><tr class="tech">${cols.map(([h]) => `<th>${esc(h)}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
/**
 * The head of a form (DC-43), instead of a cover and a control page: a form is approved on the signed original of its SOP
 * (DC-21). What changes when it is approved keeps the same room, so the draft and the copy in use end their pages alike.
 */
function formHead(f: SopFacts): string {
  const cells: [string, string][] = [["Form code", f.code], ["Issue", f.issueNo], ["Status", f.statusLabel], ["Department", f.department], ["Issue date", f.issueDate], ["Effective date", f.effective]];
  return `<h2 class="s fh${f.title.length > 44 ? " long" : ""}" data-sec="00" data-name="Form"><span class="no">F</span><span>${esc(f.title)}</span></h2><div class="in">` +
    `<p class="pp fof"><span>Form of ${f.parent ? `<b>${esc(f.parent.code)}</b><span class="of"> ${esc(f.parent.title)}</span>` : "its SOP"}</span><span class="fst${f.copy === "effective" ? "" : " no"}">${f.copy === "effective" ? "Effective copy" : "Draft, not for use"}</span></p>` +
    `<div class="ctl">${cells.map(([k, v]) => `<div><span class="k tech">${esc(k)}</span><span class="v">${esc(v)}</span></div>`).join("")}</div></div>`;
}
/** What AEGIS fills in from the record: the head of a form, the forms of a document with their codes, one line for each issue. */
export type Auto = { head: string; forms: string; history: string };
export const autoHtml = (f: SopFacts): Auto => ({
  head: f.kind === "Form" ? formHead(f) : "",
  forms: f.forms.length ? filled([["Form code", 38], ["Title"]], f.forms.map((x) => [`<span class="id">${esc(x.code)}</span>`, esc(x.title)])) : none(NOTHING.forms),
  history: filled([["Issue No.", 20], ["Issue date", 42], ["List of changes"]], f.history.map((h) => [`<span class="id">${esc(h.issue)}</span>`, esc(h.date), cell(h.change)])),
});

const N = richSchema.nodes;
const MARK: Record<string, string> = { strong: "strong", em: "em", underline: "u", sup: "sup", sub: "sub" };

function inline(node: Node, n: Numbers): string {
  let out = "", last: Node | null = null;
  node.forEach((c, _, i) => {
    const s = c.isText ? esc(c.text!) : c.type === N.ref ? `<span class="ref">${esc(n.of.get(c.attrs.to) ?? "?")}</span>`
      : c.type === N.box ? `<span class="bx"></span>`
        : c.type === N.blank ? (c.attrs.w ? `<span class="bk" style="width:${c.attrs.w}%"></span>` : `<span class="bk ${endsLine(node, i) ? "end" : "mid"}"></span>`) : "<br>";
    out += c.marks.reduceRight((t, m) => `<${MARK[m.type.name]}>${t}</${MARK[m.type.name]}>`, s);
    last = c;
  });
  // An empty line, and a line that ends in a line end, keep their room as they do while they are written.
  return !last || (last as Node).type === N.hard_break ? `${out}<br>` : out;
}

/** The whole text as one page of HTML, with what AEGIS fills in. `src` gives a picture's bytes as an address. */
export function richHtml(doc: Node, f: SopFacts, src: (sha: string) => string, n = numbersOf(doc, !!f.forms.length)): string {
  const auto = autoHtml(f), part = new Map(n.parts.map((p) => [p.pos, p]));
  const at = (pos: number) => n.at.get(pos) ?? "";
  const block = (b: Node, pos: number, pair: boolean): string => {
    const kids = () => {
      let out = "";
      b.forEach((c, o) => (out += block(c, pos + 1 + o, false)));
      return out;
    };
    switch (b.type) {
      case N.paragraph: return `<p class="pp"${b.attrs.align ? ` style="text-align:${b.attrs.align}"` : ""}>${inline(b, n)}</p>`;
      case N.step: {
        const p = part.get(pos);
        return `<h3 class="st" data-n="${esc(at(pos))}"${p ? ` data-sec="${p.no}" data-name="${esc(p.name)}"` : ""}>${inline(b, n)}</h3>`;
      }
      case N.ordered_list: return `<ol class="nl" style="--nw:${n.room.get(pos)}">${kids()}</ol>`;
      case N.bullet_list: return `<ul class="bl">${kids()}</ul>`;
      case N.list_item: return `<li${n.at.has(pos) ? ` data-n="${esc(printed(at(pos)))}"` : ""}>${kids()}</li>`;
      case N.note: return `<div class="nt">${kids()}</div>`;
      case N.image: return `<figure class="im" data-align="${b.attrs.align}"><span class="imb" style="width:${b.attrs.w}%"><img src="${esc(src(b.attrs.sha))}" alt="" style="aspect-ratio:${b.attrs.r}"></span></figure>`;
      case N.page_break: return `<hr class="pb">`;
      case N.rule: return `<hr class="ru">`;
      case N.lines: return `<div class="wls">${"<i></i>".repeat(b.attrs.n)}</div>`;
      case N.table: {
        const width = widthOf(b), cols = b.attrs.cols?.length === width ? (b.attrs.cols as number[]) : Array<number>(width).fill(100 / width);
        let rows = "";
        const first = firstColumn(b);
        b.forEach((row, ro) => {
          rows += "<tr>";
          row.forEach((c, co) => {
            const where = pos + 1 + ro + 1 + co, tag = c.type === N.table_header ? "th" : "td";
            let inside = "";
            c.forEach((x, o) => (inside += block(x, where + 1 + o, false)));
            rows += `<${tag}${c.attrs.colspan > 1 ? ` colspan="${c.attrs.colspan}"` : ""}${c.attrs.rowspan > 1 ? ` rowspan="${c.attrs.rowspan}"` : ""}${pair && tag === "td" && first.has(c) ? ` class="c0"` : ""}>${inside}</${tag}>`;
          });
          rows += "</tr>";
        });
        return `<div class="tw"><table class="t wt${b.attrs.bare ? " bare" : ""}"${b.attrs.high ? ` style="--rh:${b.attrs.high}mm"` : ""}><colgroup>${cols.map((w) => `<col style="width:${w}%">`).join("")}</colgroup><tbody>${rows}</tbody></table></div>`;
      }
      default: return "";
    }
  };
  let out = "";
  doc.forEach((sec, off) => {
    const key = sec.type === N.section ? String(sec.attrs.key) : sec.type.name, p = part.get(off);
    const head = p ? sectionHead(p.no, p.name) : "";
    let inside = "";
    if (key === "head") return void (out += `<section class="sec auto" data-key="head">${auto.head}</section>`);
    if (sec.type !== N.section) {
      if (!p) return; // a policy or a manual without forms has no such section
      inside = auto[key as "forms" | "history"];
    } else if (isEmpty(sec) && NOTHING[key]) inside = none(NOTHING[key]);
    else sec.forEach((b, o, i) => { if (!(hasTail(sec) && i === sec.childCount - 1)) inside += block(b, off + 1 + o, !!COLUMNS[key]); });
    out += `<section class="sec" data-key="${key}">${head}<div class="in">${inside}</div></section>`;
  });
  return `<div class="wr ${sheetClass(doc)}" id="rich">${out}</div>`;
}
/** What the text wears on the paper and on the writing page: the kind of its template, and whether its sheet lies on its side. */
export const sheetClass = (doc: Node): string => `${doc.attrs.kind === "SOP" ? "sop" : doc.attrs.kind === "Form" ? "form" : "doc"}${doc.attrs.wide ? " wide" : ""}`;
const widthOf = (table: Node) => {
  let w = 0;
  table.firstChild!.forEach((c) => (w += c.attrs.colspan));
  return w;
};
/** The cells that stand in the first column, each merged one once. */
function firstColumn(table: Node): Set<Node> {
  const out = new Set<Node>();
  let free = 0;
  table.forEach((row, _, r) => {
    if (r < free || !row.firstChild) return;
    out.add(row.firstChild);
    free = r + row.firstChild.attrs.rowspan;
  });
  return out;
}

/** The contents of the control page: each section with its number, and an empty place for the page it begins on. */
export function contentsHtml(names: readonly string[]): string {
  const half = Math.max(5, Math.ceil(names.length / 2));
  return `<nav class="toc"${half > 5 ? ` style="grid-template-rows:repeat(${half},auto)"` : ""}>${names.map((name, i) => {
    const no = String(i + 1).padStart(2, "0");
    return `<a><span class="tn">${no}</span><span>${esc(name)}</span><span class="tp" data-for="${no}"></span></a>`;
  }).join("")}</nav>`;
}

/** The rules every written page wears, on the paper and on the writing page. Measures are the paper's own. */
export const RICH_CSS = `
  .wr { width: 164mm; font-size: 9.6pt; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; text-wrap: wrap; font-variant-ligatures: none; color: #30353A; }
  .wr > .sec:first-child > .s { margin-top: 0; }
  .wr .s span { white-space: nowrap; }
  .wr .s, .wr .t:not(.wt) { white-space: normal; }
  .wr p, .wr h3, .wr ol, .wr ul, .wr figure { font-size: inherit; }
  .wr .pp { position: relative; font-size: 9.6pt; line-height: 1.5; }
  .wr strong { font-weight: 600; color: #15181B; }
  .wr sup, .wr sub { line-height: 0; font-size: .72em; }
  .wr .ref { white-space: nowrap; }
  .wr .st { position: relative; margin: 5mm 0 0; padding-bottom: 1.2mm; border-bottom: .4pt solid #C3C8CD; font-family: "Source Serif 4", Georgia, serif; font-weight: 600; font-size: 10.5pt; line-height: 1.25; color: #15181B; }
  .wr .st::before { content: attr(data-n); margin-right: 2.6mm; font-family: "Barlow Semi Condensed", "Arial Narrow", sans-serif; font-weight: 400; font-size: 10pt; color: #C23A1E; letter-spacing: .3pt; }
  .wr .st::after { content: ""; position: absolute; left: -6.65mm; top: 1.9mm; width: 1.3mm; height: 1.3mm; background: #C23A1E; }
  .wr.doc .st { margin-top: 7mm; padding-bottom: 2.4mm; border-bottom: .7pt solid #15181B; font-weight: 400; font-size: 17pt; line-height: 1.1; }
  .wr.doc .st::before { margin-right: 3.2mm; font-weight: 300; font-size: 17pt; letter-spacing: 0; }
  .wr.doc .st::after { left: -7.1mm; top: 2.4mm; width: 2.2mm; height: 2.2mm; }
  .wr.doc > .sec:first-child > .in > :first-child { margin-top: 0; }
  .wr .nl, .wr .bl { list-style: none; margin: 0; padding: 0; }
  .wr li { position: relative; margin-top: 1.6mm; }
  .wr .nl > li { padding-left: var(--nw, 8mm); }
  .wr .bl > li { padding-left: 4mm; }
  .wr li > .pp:first-child { margin-top: 0; }
  .wr li > .pp + .pp { margin-top: 1.2mm; }
  .wr .nl > li::before { content: attr(data-n); position: absolute; left: 0; top: 0; font-family: "Barlow Semi Condensed", "Arial Narrow", sans-serif; font-weight: 600; font-size: 9pt; line-height: 14.4pt; color: #C23A1E; white-space: nowrap; }
  .wr .bl > li::before { content: ""; position: absolute; left: .2mm; top: 1.95mm; width: 1.1mm; height: 1.1mm; background: #C23A1E; }
  .wr li.on::before { content: none; }
  .wr .nt { margin-top: 4mm; padding-left: 4mm; border-left: 1.2pt solid #C23A1E; }
  .wr .nt .pp { margin-top: 1mm; font-size: 9pt; }
  .wr .nt .pp:first-child { margin-top: 0; }
  .wr .tw { margin: 0; }
  .wr .wt td > *, .wr .wt th > * { margin-top: 0; }
  .wr .wt td > * + *, .wr .wt td li + li { margin-top: .6mm; }
  .wr .wt td li { margin-top: 0; }
  .wr .wt td .pp { font-size: 9pt; line-height: 1.45; }
  .wr .wt td .nl > li::before { font-size: 8.4pt; line-height: 13.05pt; }
  .wr .wt td .nl > li { padding-left: 5.4mm; }
  .wr .wt td .bl > li { padding-left: 3.6mm; }
  .wr .wt td .bl > li::before { top: 1.75mm; width: 1.05mm; height: 1.05mm; }
  .wr .wt th .pp { font-family: "Barlow Semi Condensed", "Arial Narrow", sans-serif; font-weight: 600; font-size: 6pt; line-height: 1.5; text-transform: uppercase; letter-spacing: 1.3pt; color: #61676D; }
  .wr .wt .c0 .pp { color: #15181B; font-weight: 600; }
  .wr [data-key="abbreviations"] .wt .c0 .pp { font-family: "Barlow Semi Condensed", "Arial Narrow", sans-serif; font-weight: 400; font-size: 9.4pt; line-height: 13.05pt; color: #C23A1E; letter-spacing: .3pt; }
  .wr .im { margin: 3mm 0 0; line-height: 0; }
  .wr .imb { position: relative; display: block; }
  .wr .im[data-align="center"] .imb { margin: 0 auto; }
  .wr .im[data-align="right"] .imb { margin-left: auto; }
  .wr .im img { display: block; width: 100%; height: auto; max-height: 222mm; object-fit: contain; }
  .wr .pb { margin: 2.4mm 0 0; border: 0; border-top: 1px dashed #61676D; height: 0; overflow: visible; }
  .wr .tail { margin-top: 0; margin-bottom: -14.4pt; }
  .wr.wide { width: 251mm; }
  .wr.wide .im img { max-height: 135mm; }
  .wr .bx { display: inline-block; width: 3.5mm; height: 3.5mm; margin: 0 .3mm; border: .7pt solid #15181B; vertical-align: -.55mm; }
  .wr .bk { display: inline-block; height: .9em; border-bottom: .6pt dotted #30353A; vertical-align: baseline; }
  .wr .bk.mid, .wr:not(.form) .bk.end { width: 30%; }
  .wr.form .bk.end { width: 100%; margin-right: -100%; }
  .wr.form .pp:has(.bk.end) { text-align: left !important; }
  .wr .wls { margin-top: 1mm; line-height: 0; }
  .wr .wls i { display: block; height: 6.4mm; border-bottom: .6pt dotted #30353A; }
  .wr .ru { height: 0; margin: 4.2mm 0 1.4mm; border: 0; border-top: .7pt solid #15181B; }
  .wr .s.fh, .wr .s.fh .no { font-size: 19pt; }
  .wr .s.fh.long, .wr .s.fh.long .no { font-size: 15pt; }
  .wr .s.fh span:last-child { white-space: normal; }
  .wr .fof { display: flex; justify-content: space-between; gap: 6mm; margin-top: 1.6mm; white-space: normal; font-size: 9pt; color: #61676D; }
  .wr .fof b { font-weight: 600; color: #15181B; }
  .wr .fst { flex: none; width: 46mm; text-align: right; font-family: "Barlow Semi Condensed", "Arial Narrow", sans-serif; font-weight: 600; font-size: 9pt; color: #15181B; }
  .wr .fst.no { color: #C23A1E; }
  /* On its side a page is short, so what is above the form takes two lines in place of three. */
  .wr.wide .sec.auto { position: relative; }
  .wr.wide .s.fh { padding: 0 82mm .8mm 0; }
  .wr.wide .fof { position: absolute; right: 0; top: 1.6mm; margin: 0 !important; }
  .wr.wide .fof .of { display: none; }
  .wr.wide .ctl { margin-top: 0; border-top: 0; }
  .wr.wide .ctl div { padding-top: 1.1mm; padding-bottom: 1.1mm; }
  .wr .ctl { grid-template-columns: 27fr 14fr 27fr 40fr 28fr 28fr; white-space: normal; }
  .wr .ctl div:nth-child(3n+1) { padding-left: 3mm; border-left: .4pt solid #C3C8CD; }
  .wr .ctl div:first-child { padding-left: 0; border-left: 0; }
  .wr .ctl .v { font-size: 10pt; }
  .wr .ctl .k { white-space: nowrap; }
  .wr.form .pp { overflow-x: clip; }
  .wr.form .in > .pp, .wr.form .in li > .pp { line-height: 1.6; }
  .wr.form .in > .pp { margin-top: 2mm; }
  .wr.form .in > .fof { margin-top: 1.6mm; }
  .wr.form .st { margin-top: 6mm; padding-bottom: 1.6mm; border-bottom: .6pt solid #15181B; font-size: 12.5pt; font-weight: 400; }
  .wr.form .st::before { font-weight: 300; font-size: 12.5pt; }
  .wr.form .st::after { top: 1.9mm; width: 1.6mm; height: 1.6mm; left: -6.8mm; }
  .wr.form .tw { margin-top: 2.8mm; }
  .wr.form .wt { margin-top: 0; border-top: 0; }
  .wr.form .wt td, .wr.form .wt th { padding: .85mm 1.8mm; border: .5pt solid #61676D; vertical-align: middle; }
  .wr.form .wt td { height: var(--rh, 8.5mm); }
  .wr.form .wt th .pp { font-size: 7.4pt; line-height: 1.35; letter-spacing: .7pt; color: #30353A; }
  .wr.form .tw:has(> .bare) { margin-top: 1.8mm; }
  .wr.form .wt.bare { --rh: 7.1mm; }
  .wr.form.wide .in > .pp { margin-top: 1.4mm; line-height: 1.45; }
  .wr.form.wide .tw { margin-top: 2mm; }
  .wr.form.wide .tw:has(> .bare) { margin-top: 1.4mm; }
  .wr.form.wide .wt.bare { --rh: 5.8mm; }
  .wr.form .wt.bare td, .wr.form .wt.bare th { border-color: transparent; }
  .wr.form .wt.bare td:first-child, .wr.form .wt.bare th:first-child { padding-left: 0; }
`;
