/**
 * DC-19: the little formatting an SOP's long text carries, read the same way by the writer and by the paper. A line
 * that starts with "1." (or "7.2.") is a numbered step, with "-" a bullet, with "|" a row of a table. Nothing else is
 * read as formatting, so what the author types is what the paper prints.
 */
export const BULLET = /^\s*[-•*]\s+/;
export const NUMBERED = /^\s*(\d{1,2}(?:\.\d{1,2})*)[.)]\s+/;
export const TABLE_ROW = /^\s*\|/;

/** On a form, a line that only separates ("=====", as Quality's F1 has before the QA decision) is a rule. */
export const SEPARATOR = /^\s*[=~*#-]{5,}\s*$/;
/** On a form, a line that is only a space to write in ("......" or "______") is ruled lines to write on. */
export const isWriteSpace = (line: string) => /^[\s.…_·]+$/.test(line) && line.trim().length >= 10;
/** How much of a line a run of dots or underscores takes: an underscore is as wide as two dots, "…" is three. */
export const dotUnits = (run: string) => [...run].reduce((n, c) => n + (c === "." || c === "·" ? 1 : c === "…" ? 3 : c === "_" ? 2 : 0), 0);
/** A line of a page of Word holds about 170 dots or 85 underscores. */
export const LINE_UNITS = 170;
/** How many lines to write on a run of dots stands for, so a justification given six lines in Word keeps six. */
export const writingLines = (line: string, room = LINE_UNITS) => Math.max(1, Math.round(dotUnits(line) / room));

/** The cells of one table row: "| a | b |" gives ["a", "b"]. */
export function tableCells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split("|").map((c) => c.trim());
}

/** A row of dashes under the heading ("| --- | --- |"), as a table copied from elsewhere may carry: it is left out. */
export function isRuleRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

/** The rows of a table, its rule rows left out and every row given the same number of cells. */
export function tableOf(lines: string[]): string[][] {
  const rows = lines.map(tableCells).filter((r) => !isRuleRow(r));
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array<string>(width - r.length).fill("")]);
}

