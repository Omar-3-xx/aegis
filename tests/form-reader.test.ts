import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { answerSchema, cleanFields, readIntoFields, type FieldSpec } from "../src/lib/form-reader.ts";
import type { Ask } from "../src/lib/sop-reader.ts";

async function pdfWith(lines: string[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  lines.forEach((l, i) => page.drawText(l, { x: 50, y: 790 - i * 16, size: 10, font }));
  return pdf.save();
}

function fakeClaude(answer: Record<string, unknown>) {
  const asked: Parameters<Ask>[0][] = [];
  const ask: Ask = async (r) => {
    asked.push(r);
    return JSON.stringify(answer);
  };
  return { ask, asked };
}

const NOTE = Buffer.from(
  "Observation Note\nDate of observation: 14 December 2026\nSubject: Temperature log not signed for two days\nThe temperature log of bay 3 had no entries signed for 12 and 13 December 2026.\nAttended: Nadia Samir, Karim Fathy",
);

const FIELDS: FieldSpec[] = [
  { name: "title", label: "Subject", kind: "text" },
  { name: "details", label: "What happened", kind: "long" },
  { name: "foundOn", label: "Day it was found", kind: "date" },
  { name: "priority", label: "Priority", kind: "choice", options: ["Low", "Medium", "High"] },
  { name: "attendee", label: "Who attended", kind: "choices", options: ["Nadia Samir · QA Specialist", "Karim Fathy · IT Specialist", "Laila Mansour · PV Officer"] },
  { name: "rootCause", label: "Root cause", kind: "long" },
];

describe("GEN-07 any form filled from any file", () => {
  it("GEN-07 asks Claude by label only, with the form's own choices as the only allowed answers", async () => {
    const { ask, asked } = fakeClaude({ is_document: true, f1: "", f2: "", f3: "", f4: "", f5: [], f6: "x", unreadable: [] });
    await readIntoFields(NOTE, "note.txt", FIELDS, ask);
    const r = asked[0];
    const text = JSON.stringify(r.content);
    expect(text).toContain("f1: Subject (short text)");
    expect(text).toContain("f5: Who attended (any of these choices)");
    expect(text).not.toContain("rootCause"); // a field's own name never reaches Claude
    expect(r.system).toContain("An empty field is always better than a wrong one");
    const schema = r.schema as { properties: Record<string, { enum?: string[]; items?: { enum: string[] } }>; required: string[] };
    expect(schema.properties.f4.enum).toEqual(["Low", "Medium", "High", ""]);
    expect(schema.properties.f5.items!.enum).toHaveLength(3);
    expect(schema.required).toEqual(["is_document", "f1", "f2", "f3", "f4", "f5", "f6", "unreadable"]);
  });

  it("GEN-07 keeps only answers the form can take, and lists for checking what is not word for word in the file", async () => {
    const { ask } = fakeClaude({
      is_document: true,
      f1: "Temperature log not signed for two days",
      f2: "The temperature log of bay 3 had no entries signed for 12 and 13 December 2026.\nThe storekeeper was careless on 15 December.",
      f3: "2026-12-14",
      f4: "Urgent", // not one of the choices: dropped
      f5: ["Nadia Samir · QA Specialist", "Karim Fathy · IT Specialist", "Somebody Else"],
      f6: "",
      unreadable: [],
    });
    const read = await readIntoFields(NOTE, "note.txt", FIELDS, ask);
    expect(read.values).toEqual({
      title: "Temperature log not signed for two days",
      details: "The temperature log of bay 3 had no entries signed for 12 and 13 December 2026.\nThe storekeeper was careless on 15 December.",
      foundOn: "2026-12-14",
      attendee: ["Nadia Samir · QA Specialist", "Karim Fathy · IT Specialist"],
    });
    expect(read.filled).toEqual(["Subject", "What happened", "Day it was found", "Who attended"]);
    const said = read.checks.join("\n");
    expect(said).toContain("Not word for word in the file, so compare with it: What happened: “The storekeeper was careless on 15 December.”");
    expect(said).toContain("Figures not in the file: What happened: 15");
    expect(said).toContain("Dates written as dates from the file's own wording: Day it was found");
    expect(said).toContain("Ticked from the names in the file: Who attended (2)");
    expect(read.file.file).toBe("note.txt");
    expect(read.file.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("GEN-07 leaves a date it cannot write as a date for the person, and refuses a file that is not a document", async () => {
    const { ask } = fakeClaude({ is_document: true, f1: "Temperature log not signed for two days", f2: "", f3: "mid December", f4: "", f5: [], f6: "", unreadable: [] });
    const read = await readIntoFields(NOTE, "note.txt", FIELDS, ask);
    expect(read.values.foundOn).toBeUndefined();
    expect(read.checks.join(" ")).toContain("Day it was found: the file's date could not be written as a date, so it was left for you.");
    await expect(readIntoFields(NOTE, "cat.txt", FIELDS, fakeClaude({ is_document: false }).ask)).rejects.toThrow("does not look like a document");
    await expect(readIntoFields(NOTE, "note.txt", FIELDS, fakeClaude({ is_document: true, f1: "", f2: "", f3: "", f4: "", f5: [], f6: "", unreadable: [] }).ask)).rejects.toThrow(
      "Claude found nothing in note.txt for this form's fields. Fill it in yourself.",
    );
  });

  it("GEN-07 compares a short one-page PDF with its own words instead of calling it a scan", async () => {
    const pdf = await pdfWith(["Certificate of Attendance", "Good Distribution Practice: Cold Chain Essentials", "held on 3 November 2026"]);
    const { ask } = fakeClaude({ is_document: true, f1: "Good Distribution Practice: Cold Chain Essentials", unreadable: [] });
    const read = await readIntoFields(pdf, "certificate.pdf", [{ name: "title", label: "What it was", kind: "text" }], ask);
    expect(read.values.title).toBe("Good Distribution Practice: Cold Chain Essentials");
    expect(read.checks.join(" ")).not.toContain("read as a picture");
  });

  it("GEN-07 cleans what the screen sends: no unknown kinds, no choice lists without choices, no repeated names", () => {
    const fields = cleanFields([
      { name: "a", label: "A", kind: "text" },
      { name: "a", label: "Again", kind: "text" },
      { name: "b", label: "B", kind: "script" },
      { name: "c", label: "C", kind: "choice", options: [] },
      { name: "d", label: "", kind: "date" },
    ]);
    expect(fields).toEqual([{ name: "a", label: "A", kind: "text" }, { name: "d", label: "d", kind: "date" }]);
    expect(() => cleanFields("nothing")).toThrow("This form has no fields to fill.");
    expect(() => cleanFields([{ name: "x", kind: "bad" }])).toThrow("This form has no fields to fill.");
    expect(answerSchema(fields)).toMatchObject({ additionalProperties: false });
  });
});
