import type { Node } from "prosemirror-model";
import { COLUMNS, isEmpty, NOTHING, numbersOf, hasTail, printed, richSchema, textOf, type Numbers } from "../lib/rich.ts";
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
/** The two sections AEGIS fills in from the record: the forms with their codes, and one line for each issue. */
export const autoHtml = (f: Pick<SopFacts, "forms" | "history">): { forms: string; history: string } => ({
  forms: f.forms.length ? filled([["Form code", 38], ["Title"]], f.forms.map((x) => [`<span class="id">${esc(x.code)}</span>`, esc(x.title)])) : none(NOTHING.forms),
  history: filled([["Issue No.", 20], ["Issue date", 42], ["List of changes"]], f.history.map((h) => [`<span class="id">${esc(h.issue)}</span>`, esc(h.date), cell(h.change)])),
});

const N = richSchema.nodes;
const MARK: Record<string, string> = { strong: "strong", em: "em", underline: "u", sup: "sup", sub: "sub" };

function inline(node: Node, n: Numbers): string {
  let out = "", last: Node | null = null;
  node.forEach((c) => {
    const s = c.isText ? esc(c.text!) : c.type === N.ref ? `<span class="ref">${esc(n.of.get(c.attrs.to) ?? "?")}</span>` : "<br>";
    out += c.marks.reduceRight((t, m) => `<${MARK[m.type.name]}>${t}</${MARK[m.type.name]}>`, s);
    last = c;
  });
  // An empty line, and a line that ends in a line end, keep their room as they do while they are written.
  return !last || (last as Node).type === N.hard_break ? `${out}<br>` : out;
}

/** The whole text as one page of HTML, its two filled sections with it. `src` gives a picture's bytes as an address. */
export function richHtml(doc: Node, f: Pick<SopFacts, "forms" | "history">, src: (sha: string) => string, n = numbersOf(doc, !!f.forms.length)): string {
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
        return `<div class="tw"><table class="t wt"><colgroup>${cols.map((w) => `<col style="width:${w}%">`).join("")}</colgroup><tbody>${rows}</tbody></table></div>`;
      }
      default: return "";
    }
  };
  let out = "";
  doc.forEach((sec, off) => {
    const key = sec.type === N.section ? String(sec.attrs.key) : sec.type.name, p = part.get(off);
    const head = p ? sectionHead(p.no, p.name) : "";
    let inside = "";
    if (sec.type !== N.section) {
      if (!p) return; // a policy or a manual without forms has no such section
      inside = auto[key as "forms" | "history"];
    } else if (isEmpty(sec) && NOTHING[key]) inside = none(NOTHING[key]);
    else sec.forEach((b, o, i) => { if (!(hasTail(sec) && i === sec.childCount - 1)) inside += block(b, off + 1 + o, !!COLUMNS[key]); });
    out += `<section class="sec" data-key="${key}">${head}<div class="in">${inside}</div></section>`;
  });
  return `<div class="wr ${doc.attrs.kind === "SOP" ? "sop" : "doc"}" id="rich">${out}</div>`;
}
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
`;
