import type { Dossier } from "../lib/dossier.ts";
import { showTime } from "../lib/time.ts";
import { withStop } from "../lib/words.ts";
import { assets, esc } from "./paper.ts";

/**
 * IN-03: the inspection file on paper, in the AEGIS identity: its first page says what it is about, what is missing and on
 * which page each part and each paper stands; then each part as AEGIS shows it. The head, the scale and the foot of every page are drawn over
 * it afterwards (inspection-paper.ts), for they are the same on the scans that follow.
 */
const K = { ink: "#15181B", ink2: "#30353A", grey: "#61676D", hair: "#C3C8CD", sig: "#C23A1E" };
const SERIF = `"Source Serif 4", "Noto Serif", Georgia, "DejaVu Serif", serif`;
const TECH = `"Barlow Semi Condensed", "Noto Serif", "DejaVu Sans", sans-serif`;

export type FileFacts = { number: string; by: string; at: string };
/** Each part of the file and each paper behind it, with the page it starts on. Empty on the first drawing, which finds them. */
export type Contents = { parts: (number | null)[]; papers: { name: string; page: number | null; why: string }[] };

/** What stands at the head of a part, and what it is found by on the printed page. */
export const partMark = (n: number, of: number) => `Part ${n} of ${of}`;

const CSS = `@page { size: A4; margin: 30mm 14mm 22mm 24mm; }
* { box-sizing: border-box; } html { color: ${K.ink2}; font: 9.4pt/1.45 ${SERIF}; -webkit-print-color-adjust: exact; } body { margin: 0; }
.k { font: 600 6.6pt/1.3 ${TECH}; letter-spacing: 1.1pt; text-transform: uppercase; color: ${K.grey}; margin: 0; }
h1 { font: 400 25pt/1.1 ${SERIF}; color: ${K.ink}; margin: 2mm 0 1.5mm; } h1 em { color: ${K.sig}; } .lead { font-size: 11pt; margin: 0 0 4mm; }
.rule { border: 0; border-top: .7pt solid ${K.ink}; margin: 4mm 0; }
.miss { border-left: 1.4pt solid ${K.sig}; padding: 1mm 0 1mm 4mm; margin: 0 0 5mm; } .miss ul { margin: 1mm 0 0; padding: 0; list-style: none; } .miss li { margin: .6mm 0; }
.miss b, .says b { color: ${K.ink}; }
table { width: 100%; border-collapse: collapse; margin: 0; } thead { display: table-header-group; } tr { break-inside: avoid; }
th { text-align: left; vertical-align: bottom; font: 600 6.6pt/1.3 ${TECH}; letter-spacing: .8pt; text-transform: uppercase; color: ${K.grey}; padding: 1.2mm 2mm 1.2mm 0; border-bottom: .7pt solid ${K.ink}; }
td { vertical-align: top; padding: 1.4mm 2.4mm 1.4mm 0; border-bottom: .4pt solid ${K.hair}; font-size: 8.4pt; line-height: 1.38; overflow-wrap: anywhere; }
.toc td { font-size: 9.4pt; } .toc .n { width: 9mm; font: 300 13pt/1 ${TECH}; color: ${K.sig}; } .toc .p { width: 16mm; text-align: right; font: 600 9.4pt/1.4 ${TECH}; color: ${K.ink}; padding-right: 0; }
.toc b { color: ${K.ink}; } .toc .w { color: ${K.sig}; }
section { margin: 0 0 9mm; } section h2 { font: 400 15pt/1.2 ${SERIF}; color: ${K.ink}; margin: .6mm 0 1.4mm; } section .top { break-after: avoid; break-inside: avoid; }
.says { margin: 0 0 2.5mm; } .none { color: ${K.sig}; }
.first { break-after: page; } .trail td:nth-child(1) { width: 45mm; } .trail td:nth-child(2) { width: 31mm; }`;

export function filePaper(d: Dossier, f: FileFacts, at: Contents, root = process.cwd()): string {
  const page = (n: number | null) => (n === null ? "" : String(n));
  const missing = d.missing.length
    ? `<div class="miss"><p class="k">What is missing</p><ul>${d.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></div>`
    : `<div class="miss"><p class="k">What is missing</p><ul><li>Nothing. Every part below is complete.</li></ul></div>`;
  const toc = `<table class="toc"><thead><tr><th></th><th>What is in this file</th><th style="text-align:right">Page</th></tr></thead><tbody>${d.parts.map((p, i) =>
    `<tr><td class="n">${i + 1}</td><td><b>${esc(p.title)}</b>${p.missing.length ? ` <span class="w">Not complete</span>` : ""}</td><td class="p">${page(at.parts[i])}</td></tr>`).join("")}${at.papers.map((p) =>
    `<tr><td class="n"></td><td>${esc(p.name)}${p.why ? ` <span class="w">${esc(p.why)}</span>` : ""}</td><td class="p">${page(p.page)}</td></tr>`).join("")}</tbody></table>`;
  const parts = d.parts.map((p, i) => `<section class="${p.key === "trail" ? "trail" : ""}"><div class="top"><p class="k">${partMark(i + 1, d.parts.length)}</p><h2>${esc(p.title)}</h2>
${p.says ? `<p class="says">${esc(withStop(p.says))}</p>` : ""}${p.missing.map((m) => `<p class="says none"><b>Missing:</b> ${esc(m)}</p>`).join("")}</div>
${p.rows.length ? `<table><thead><tr>${p.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${p.rows.map((r) => `<tr>${r.map((c) => `<td dir="auto">${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>` : ""}</section>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(f.number)} ${esc(d.title)}</title><style>${assets(root).fonts}${CSS}</style></head>
<body><div class="first"><p class="k">Inspection file ${esc(f.number)}</p><h1>${esc(d.title)}<br><em>What the records show.</em></h1><p class="lead">${esc(withStop(d.under))}</p>
<p>Made by ${esc(f.by)} on ${esc(showTime(f.at))}. AEGIS gathered it from its records as they stood at that moment, and nobody wrote in it. It is a copy for an inspection, not a controlled copy.</p>
<hr class="rule">${missing}${toc}</div>
${parts}</body></html>`;
}
