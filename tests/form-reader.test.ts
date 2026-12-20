import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { answerSchema, cleanFields, peopleFields, readIntoFields, type FieldSpec } from "../src/lib/form-reader.ts";
import { knownNames, matchNames, sameName } from "../src/lib/name-match.ts";
import type { Ask } from "../src/lib/sop-reader.ts";
import { makeWorld } from "./helpers.ts";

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
/** The people AEGIS keeps, as knownNames gives them. */
const KNOWN = ["Nadia Samir", "Karim Fathy", "Laila Mansour"];
const names = (...n: string[]) => n.map((x) => ({ written: x, latin: x }));

describe("GEN-07 any form filled from any file", () => {
  it("GEN-07 asks Claude by label only, with the form's own choices as the only allowed answers", async () => {
    const { ask, asked } = fakeClaude({ is_document: true, f1: "", f2: "", f3: "", f4: "", f5: [], f6: "x", unreadable: [] });
    await readIntoFields(NOTE, "note.txt", FIELDS, KNOWN, ask);
    const r = asked[0];
    const text = JSON.stringify(r.content);
    expect(text).toContain("f1: Subject (short text)");
    expect(text).toContain("f5: Who attended (people: every person the document names for it)");
    expect(text).not.toContain("rootCause"); // a field's own name never reaches Claude
    expect(r.system).toContain("An empty field is always better than a wrong one");
    const schema = r.schema as { properties: Record<string, { enum?: string[]; items?: { enum?: string[]; type?: string } }>; required: string[] };
    expect(schema.properties.f4.enum).toEqual(["Low", "Medium", "High", ""]);
    expect(schema.properties.f5.items).toMatchObject({ type: "object" });
    expect(schema.properties.f5.items!.enum).toBeUndefined();
    expect(schema.required).toEqual(["is_document", "f1", "f2", "f3", "f4", "f5", "f6", "unreadable"]);
  });

  it("GEN-07 keeps only answers the form can take, and lists for checking what is not word for word in the file", async () => {
    const { ask } = fakeClaude({
      is_document: true,
      f1: "Temperature log not signed for two days",
      f2: "The temperature log of bay 3 had no entries signed for 12 and 13 December 2026.\nThe storekeeper was careless on 15 December.",
      f3: "2026-12-14",
      f4: "Urgent", // not one of the choices: dropped
      f5: names("Nadia Samir", "Karim Fathy", "Somebody Else"),
      f6: "",
      unreadable: [],
    });
    const read = await readIntoFields(NOTE, "note.txt", FIELDS, KNOWN, ask);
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
    const read = await readIntoFields(NOTE, "note.txt", FIELDS, KNOWN, ask);
    expect(read.values.foundOn).toBeUndefined();
    expect(read.checks.join(" ")).toContain("Day it was found: the file's date could not be written as a date, so it was left for you.");
    await expect(readIntoFields(NOTE, "cat.txt", FIELDS, KNOWN, fakeClaude({ is_document: false }).ask)).rejects.toThrow("does not look like a document");
    await expect(readIntoFields(NOTE, "note.txt", FIELDS, KNOWN, fakeClaude({ is_document: true, f1: "", f2: "", f3: "", f4: "", f5: [], f6: "", unreadable: [] }).ask)).rejects.toThrow(
      "Claude found nothing in note.txt for this form's fields. Fill it in yourself.",
    );
  });

  it("GEN-07 compares a short one-page PDF with its own words instead of calling it a scan", async () => {
    const pdf = await pdfWith(["Certificate of Attendance", "Good Distribution Practice: Cold Chain Essentials", "held on 3 November 2026"]);
    const { ask } = fakeClaude({ is_document: true, f1: "Good Distribution Practice: Cold Chain Essentials", unreadable: [] });
    const read = await readIntoFields(pdf, "certificate.pdf", [{ name: "title", label: "What it was", kind: "text" }], KNOWN, ask);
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

describe("GEN-07 names matched in AEGIS, never a list of people sent (Law 151 of 2020)", () => {
  it("GEN-07 never sends a list of people: a choice showing a person AEGIS knows is asked for with no choices", async () => {
    const fields: FieldSpec[] = [
      { name: "priority", label: "Priority", kind: "choice", options: ["Low", "Medium", "High"] },
      { name: "attendee", label: "Who attended", kind: "choices", options: ["Nadia Samir · QA Specialist", "Laila Mansour · PV Officer", "Hesham Adel · Driver"] },
      { name: "approver", label: "Approved by", kind: "choice", options: ["Laila Mansour", "Hesham Adel"] },
      { name: "company", label: "Company", kind: "choice", options: ["Nile Distribution", "Delta Stores"] },
    ];
    const known = ["Nadia Samir", "Laila Mansour", "Hesham Adel"];
    expect(peopleFields(fields, known)).toEqual([false, true, true, false]);
    const { ask, asked } = fakeClaude({ is_document: true, f1: "High", f2: [], f3: [], f4: "", unreadable: [] });
    await readIntoFields(Buffer.from("Priority: High"), "note.txt", fields, known, ask);
    const sent = JSON.stringify(asked[0]);
    for (const word of ["Nadia", "Laila", "Hesham", "Samir", "Mansour", "Adel", "QA Specialist", "Driver"]) expect(sent).not.toContain(word);
    expect(sent).toContain("Nile Distribution"); // a list that names no person is still offered
    expect(asked[0].system).toContain("AEGIS matches the names to its people itself");
    const text = JSON.stringify(asked[0].content);
    expect(text).toContain("f2: Who attended (people: every person the document names for it)");
    expect(text).toContain("f3: Approved by (people: the one person the document names for it)");
  });

  it("GEN-07 ticks a name only when it fits one person, and lists the names it could not tick", async () => {
    const fields: FieldSpec[] = [{ name: "attendee", label: "Who attended", kind: "choices", options: ["Mohamed Ali Hassan · Storekeeper", "Mohamed Ahmed Ali · Driver", "Nadia Samir · QA Specialist", "Abdelrahman Fathi · Pharmacist"] }];
    const known = ["Mohamed Ali Hassan", "Mohamed Ahmed Ali", "Nadia Samir", "Abdelrahman Fathi"];
    const { ask } = fakeClaude({
      is_document: true,
      f1: [{ written: "نادية سمير", latin: "Nadia Samir" }, { written: "Abd El-Rahman Fathy", latin: "Abd El-Rahman Fathy" }, { written: "Mohamed Ali", latin: "Mohamed Ali" }, { written: "هالة فؤاد", latin: "Hala Fouad" }],
      unreadable: [],
    });
    const read = await readIntoFields(Buffer.from("Attendance sheet"), "sheet.txt", fields, known, ask);
    expect(read.values).toEqual({ attendee: ["Nadia Samir · QA Specialist", "Abdelrahman Fathi · Pharmacist"] });
    const said = read.checks.join("\n");
    expect(said).toContain("Who attended: not ticked, as each fits more than one person: “Mohamed Ali” (Mohamed Ali Hassan or Mohamed Ahmed Ali)");
    expect(said).toContain("Who attended: not ticked, as AEGIS found no one by these names among its choices: “هالة فؤاد”");
    expect(said).toContain("Ticked from the names in the file: Who attended (2)");
    expect(said).toContain("No list of people was sent to Claude");
  });

  it("GEN-07 fills a list of one person only when the file names one person who fits one choice", async () => {
    const fields: FieldSpec[] = [{ name: "approver", label: "Approved by", kind: "choice", options: ["Laila Mansour", "Hesham Adel"] }];
    const known = ["Laila Mansour", "Hesham Adel"];
    const one = await readIntoFields(Buffer.from("Approved: Dr Laila Mansour"), "scan.txt", fields, known, fakeClaude({ is_document: true, f1: names("Dr. Laila Mansour"), unreadable: [] }).ask);
    expect(one.values).toEqual({ approver: "Laila Mansour" });
    await expect(readIntoFields(Buffer.from("Approved: Laila and Hesham"), "scan.txt", fields, known, fakeClaude({ is_document: true, f1: names("Laila Mansour", "Hesham Adel"), unreadable: [] }).ask)).rejects.toThrow(
      "Claude found nothing in scan.txt",
    );
  });

  it("GEN-07 knows the names of the staff, the contacts of issues and recalls, and the auditors", async () => {
    const w = await makeWorld();
    const at = "2026-12-20T10:00:00.000Z";
    const company = Number(w.db.prepare("INSERT INTO im_companies (name, added_at) VALUES ('Nile Distribution', ?)").run(at).lastInsertRowid);
    w.db.prepare("INSERT INTO im_contacts (company_id, name, added_at) VALUES (?, 'Mervat Saleh', ?)").run(company, at);
    w.db.prepare("INSERT INTO au_auditors (name, firm, training, added_at, added_by) VALUES ('Dalia Fouad', 'Pharma Audit Co', 'Trained in ISO 19011.', ?, ?)").run(at, w.controller.id);
    w.db.prepare("INSERT INTO rc_contacts (name, kind, person, phone, added_at) VALUES ('El Ezaby Pharmacy', 'pharmacy', 'Sherif Lotfy', '0225550000', ?)").run(at);
    const known = knownNames(w.db);
    for (const n of ["Hana Mostafa", w.controller.name, "Mervat Saleh", "Dalia Fouad", "Sherif Lotfy"]) expect(known).toContain(n);
    expect(known).not.toContain("El Ezaby Pharmacy"); // a place, not a person
    expect(known).not.toContain("Nile Distribution");
  });

  it("GEN-07 takes the usual spellings of one name as the same person, and never a different name", () => {
    for (const [a, b] of [
      ["Omar Gawish", "Omar Anwar Gawish"], ["Muhammad Aly Hassan", "Mohamed Ali Hassan"], ["Abdulrahman Fathy", "Abdelrahman Fathi"],
      ["Dr. Nour El-Din Ahmed", "Nour Eldin Ahmed"], ["Youssef Kamal", "Yousef Kamal"], ["Eslam Gaber", "Islam Gaber"], ["El Sayed Mahmoud", "Elsayed Mahmud"],
      ["Gamal Zaki", "Jamal Zaky"], ["Tarek Sherif", "Tareq Cherif"], ["Amro Adel", "Amr Adel"], ["د. عبد الرحمن فتحي", "عبدالرحمن فتحى"],
    ]) expect(sameName(a, b), `${a} = ${b}`).toBe(true);
    for (const [a, b] of [["Amr Gawish", "Omar Gawish"], ["Omar", "Omar Anwar Gawish"], ["Samir Nadia", "Nadia Samir"], ["Omar Gawish Anwar", "Omar Anwar Gawish"], ["Karim Fathy", "Nadia Samir"]]) expect(sameName(a, b), `${a} ≠ ${b}`).toBe(false);
    expect(matchNames(names("Omar"), ["Omar Anwar Gawish · HR Manager"], ["Omar Anwar Gawish"])).toEqual({ picked: [], notFound: ["“Omar”"], unsure: [] });
  });
});
