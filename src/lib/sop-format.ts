/**
 * DC-19: the little formatting an SOP's long text carries, read the same way by the writer and by the paper. A line
 * that starts with "1." (or "7.2.") is a numbered step, with "-" a bullet, with "|" a row of a table. Nothing else is
 * read as formatting, so what the author types is what the paper prints.
 */
export const BULLET = /^\s*[-•*]\s+/;
export const NUMBERED = /^\s*(\d{1,2}(?:\.\d{1,2})*)[.)]\s+/;
export const TABLE_ROW = /^\s*\|/;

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

/**
 * A table pasted from Word or Excel arrives as lines with a tab between the cells. Each such line becomes a table row;
 * a line with no tab stays as it is. Text with no tab at all is not a table: null, and the paste is left alone.
 */
export function tableFromPaste(text: string): string | null {
  if (!text.includes("\t")) return null;
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => (line.includes("\t") ? `| ${line.split("\t").map((c) => c.replace(/\|/g, "/").trim()).join(" | ")} |` : line))
    .join("\n")
    .replace(/\n+$/, "");
}

/** The number the next step takes: one more than the last numbered line above it ("7.2." gives "7.3"), else "1". */
export function nextNumber(before: string): string {
  const last = before.split("\n").reverse().map((l) => l.match(NUMBERED)?.[1]).find(Boolean);
  if (!last) return "1";
  const parts = last.split(".").map(Number);
  parts[parts.length - 1] += 1;
  return parts.join(".");
}

/** An empty table to fill in: a heading row and two rows. */
export const EMPTY_TABLE = "| Heading | Heading | Heading |\n|  |  |  |\n|  |  |  |";

/** A line a form leaves to be filled in by hand: its label, then the space to write in (DC-25). */
export const BLANK_LINE = "Label: ________________________________________";
