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

/** A list line's mark: its indent, then a number ("7.2" and "." or ")") or a bullet, then its space. */
const LIST_MARK = /^(\s*)(?:(\d{1,2}(?:\.\d{1,2})*)([.)])|([-•*]))(\s+)/;

/** One more at the last level: "3" gives "4", "7.2" gives "7.3". */
function bump(n: string): string {
  const parts = n.split(".").map(Number);
  parts[parts.length - 1] += 1;
  return parts.join(".");
}

/**
 * The items after a new one, numbered on so no number is printed twice: in the same list (up to an empty line or a
 * line of a higher level), every item from the new number up, and the items under it, take one more ("3." gives "4.",
 * "3.1" gives "4.1"). The first line is the rest of the line the new item was cut from, left as it is.
 */
function numberOn(after: string, added: string): string {
  const p = added.split(".").map(Number);
  const depth = p.length;
  const parent = p.slice(0, -1).join(".");
  const lines = after.split("\n");
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) break;
    const m = lines[i].match(NUMBERED);
    if (!m) continue;
    const q = m[1].split(".").map(Number);
    if (q.length < depth || q.slice(0, depth - 1).join(".") !== parent) break;
    if (q[depth - 1] < p[depth - 1]) continue;
    q[depth - 1] += 1;
    lines[i] = lines[i].replace(m[1], q.join("."));
  }
  return lines.join("\n");
}

/**
 * Enter in a numbered or bulleted line, as in Word (DC-19, Quality's brief of 19 December 2026): the new line starts
 * the next item ("3." gives "4.", "7.2." gives "7.3.", a bullet gives a bullet) and takes what was after the cursor;
 * the items after it are numbered on. Enter in an item left empty ends the list: its mark goes and the line stays.
 * Null when Enter is an ordinary new line (not in a list, or the cursor is inside the mark).
 */
export function continueList(value: string, at: number): { text: string; caret: number } | null {
  const start = value.lastIndexOf("\n", at - 1) + 1;
  const stop = value.indexOf("\n", at);
  const end = stop === -1 ? value.length : stop;
  const line = value.slice(start, end);
  const m = line.match(LIST_MARK);
  if (!m || at - start < m[0].length) return null;
  const [mark, indent, number, close, bullet, space] = m;
  if (!line.slice(mark.length).trim()) return { text: value.slice(0, start) + indent + value.slice(end), caret: start + indent.length };
  const added = number ? bump(number) : "";
  const next = `${indent}${number ? `${added}${close}` : bullet}${space}`;
  const after = number ? numberOn(value.slice(at), added) : value.slice(at);
  return { text: `${value.slice(0, at)}\n${next}${after}`, caret: at + 1 + next.length };
}

/**
 * Numbering or bullets pressed on several lines at once, as in Word: each line with words gets its mark, the numbers
 * going on from the last number above; a line already marked takes the new mark, an empty line and a table row are
 * left as they are. Returns the new text and the lines it marked, still selected.
 */
export function markLines(value: string, from: number, to: number, what: "number" | "bullet"): { text: string; from: number; to: number } {
  const start = value.lastIndexOf("\n", from - 1) + 1;
  const last = to > from && value[to - 1] === "\n" ? to - 1 : to;
  const stop = value.indexOf("\n", last);
  const end = stop === -1 ? value.length : stop;
  let n = nextNumber(value.slice(0, start));
  const marked = value
    .slice(start, end)
    .split("\n")
    .map((line) => {
      if (!line.trim() || TABLE_ROW.test(line)) return line;
      const indent = line.match(/^\s*/)![0];
      const words = line.replace(LIST_MARK, "").trimStart();
      if (what === "bullet") return `${indent}- ${words}`;
      const mark = `${indent}${n}. ${words}`;
      n = bump(n);
      return mark;
    })
    .join("\n");
  return { text: value.slice(0, start) + marked + value.slice(end), from: start, to: start + marked.length };
}
