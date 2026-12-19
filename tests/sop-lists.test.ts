import { describe, expect, it } from "vitest";
import { continueList, markLines } from "../src/lib/sop-format.ts";
import { prose } from "../src/paper/paper.ts";

/** Enter pressed where the cursor ("|") is: the text and the cursor after it, or null for an ordinary new line. */
function enter(withCursor: string): string | null {
  const at = withCursor.indexOf("|");
  const r = continueList(withCursor.replace("|", ""), at);
  return r ? `${r.text.slice(0, r.caret)}|${r.text.slice(r.caret)}` : null;
}

describe("lists written as in Word (Quality's brief, 19 December 2026)", () => {
  it("DC-19 Enter in a numbered line starts the next number", () => {
    expect(enter("1. Check the label|")).toBe("1. Check the label\n2. |");
    expect(enter("Intro\n7.2. Sign the request|")).toBe("Intro\n7.2. Sign the request\n7.3. |");
    expect(enter("1) Weigh|")).toBe("1) Weigh\n2) |");
    expect(enter("  3. Indented|")).toBe("  3. Indented\n  4. |");
  });

  it("DC-19 Enter in a bulleted line starts the next bullet", () => {
    expect(enter("- the batch|")).toBe("- the batch\n- |");
    expect(enter("• the batch|")).toBe("• the batch\n• |");
  });

  it("DC-19 Enter in an empty item ends the list", () => {
    expect(enter("1. first\n2. |")).toBe("1. first\n|");
    expect(enter("- first\n- |\nNext paragraph")).toBe("- first\n|\nNext paragraph");
  });

  it("DC-19 the words after the cursor go to the new item", () => {
    expect(enter("1. Check |the label")).toBe("1. Check \n2. |the label");
  });

  it("DC-19 the items after a new one are numbered on, so no number is printed twice", () => {
    expect(enter("1. first|\n2. second\n3. third")).toBe("1. first\n2. |\n3. second\n4. third");
    // The items under a later number follow it; the items under the current one keep theirs.
    expect(enter("1. first|\n1.1. under first\n2. second\n2.1. under second")).toBe("1. first\n2. |\n1.1. under first\n3. second\n3.1. under second");
    // A line of text inside the list does not stop it; an empty line, or a higher level, does.
    expect(enter("7.1. a|\nnote\n7.2. b\n8. other")).toBe("7.1. a\n7.2. |\nnote\n7.3. b\n8. other");
    expect(enter("1. a|\n2. b\n\n1. new list\n2. x")).toBe("1. a\n2. |\n3. b\n\n1. new list\n2. x");
  });

  it("DC-19 Enter outside a list, or inside its mark, is an ordinary new line", () => {
    expect(enter("Plain text|")).toBeNull();
    expect(enter("| a | b ||")).toBeNull();
    expect(enter("|1. first")).toBeNull();
    expect(enter("1.| first")).toBeNull();
  });

  it("DC-19 Numbering pressed on several lines numbers each, on from the last number above", () => {
    const text = "1. Receive\nCheck\n\nSign\n| Item | Limit |";
    const r = markLines(text, text.indexOf("Check"), text.length, "number");
    expect(r.text).toBe("1. Receive\n2. Check\n\n3. Sign\n| Item | Limit |");
    expect(r.text.slice(r.from, r.to)).toBe("2. Check\n\n3. Sign\n| Item | Limit |");
    // A line already marked takes the new mark and keeps its words.
    expect(markLines("- one\n- two", 0, 11, "number").text).toBe("1. one\n2. two");
    expect(markLines("1. one\n  two\n", 0, 13, "bullet").text).toBe("- one\n  - two\n");
  });

  it("DC-19 a list written this way prints with its numbers and bullets", () => {
    const step = enter("1. Receive|")!.replace("|", "Check");
    expect(prose(step)).toEqual([
      '<div class="np"><span class="n">1</span><span>Receive</span></div>',
      '<div class="np"><span class="n">2</span><span>Check</span></div>',
    ]);
  });
});
