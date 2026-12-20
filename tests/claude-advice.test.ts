import { describe, expect, it } from "vitest";
import { AegisError } from "../src/lib/audit.ts";
import { approvePlan, openCapa, savePlan, submitPlan, type CapaInput, type PlanInput } from "../src/lib/capa.ts";
import { checkCapaPlan } from "../src/lib/capa-check.ts";
import { CHECKS_PER_HOUR, startChecking, withClaude, type Point } from "../src/lib/claude-advice.ts";
import { openComplaint, type ComplaintInput } from "../src/lib/complaint-work.ts";
import { openDeviation, type DeviationInput } from "../src/lib/deviation-work.ts";
import { createDocument } from "../src/lib/documents.ts";
import { filesDir, storeFile } from "../src/lib/files.ts";
import { readIntoFields } from "../src/lib/form-reader.ts";
import { readyDocument } from "../src/lib/issue-manager.ts";
import { PICTURES_ONLY } from "../src/lib/law-151.ts";
import { evidenceOf, getRecord, journalOfRecord, keepReportedFrom, recordHref, saveAction, type ActionInput } from "../src/lib/quality-record.ts";
import { similarRecords } from "../src/lib/similar-records.ts";
import { checkMatrix, checkSop } from "../src/lib/sop-check.ts";
import { askClaude, type Ask } from "../src/lib/sop-reader.ts";
import { saveSopText, type SopText } from "../src/lib/sop-text.ts";
import { addHours, addDays, cairoMinute } from "../src/lib/time.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { actorOf, createUser, type User } from "../src/lib/users.ts";
import { effectiveDocument, lastAudit, makeWorld, TODAY, type World } from "./helpers.ts";

/** Claude, with a fixed answer: the evidence is the same every time it is run. */
function fakeClaude(answer: unknown) {
  const asked: Parameters<Ask>[0][] = [];
  const ask: Ask = async (r) => {
    asked.push(r);
    return JSON.stringify(answer);
  };
  return { ask, asked };
}
const said = (asked: Parameters<Ask>[0][]) => JSON.stringify(asked.map((a) => a.content));
const WHY = "Asked for by Quality.";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082", "hex");
const PDF = new TextEncoder().encode("%PDF-1.4\n% an e-mail from a patient\n%%EOF\n");
const FIELDS = [{ name: "title", label: "What happened", kind: "text" }, { name: "details", label: "The details", kind: "long" }];

// ── GEN-08 ──

const T0 = "2026-12-14T08:00:00.000Z";
const deviation = (w: World, over: Partial<DeviationInput> = {}, by: User = w.rep): number =>
  openDeviation(w.db, by, {
    planned: false, title: "Blister seal torn on Satocal packs", details: "Twelve packs of Satocal 2612A had their blister foil torn at the seal when received.", department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
    origin: "internal", type: "procedure", foundAt: cairoMinute(T0), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The packs were set apart.", registered: "no", maker: "", extRef: "",
    lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "",
    batches: [{ product: "Satocal", batch: "2612A", quantity: "12 packs", expiry: "11/2028" }], ...over,
  }, addHours(T0, 0));

describe("GEN-08 a report started from a file", () => {
  it("GEN-08 on a complaint only a photograph is read: any other file is refused before anything is sent to Claude", async () => {
    const { ask, asked } = fakeClaude({ is_document: true, f1: "Torn blister seal", f2: "", unreadable: [] });
    await expect(readIntoFields(PDF, "email.pdf", FIELDS, [], ask, "picture")).rejects.toThrow(PICTURES_ONLY);
    // A photograph whose name says otherwise is still a photograph; a PDF named .jpg is still refused.
    await expect(readIntoFields(PDF, "pack.jpg", FIELDS, [], ask, "picture")).rejects.toThrow(PICTURES_ONLY);
    expect(asked).toHaveLength(0);
    expect(PICTURES_ONLY).toContain("Law 151 of 2020");
    const read = await readIntoFields(PNG, "pack.png", FIELDS, [], ask, "picture");
    expect(read.values).toEqual({ title: "Torn blister seal" });
    expect(asked).toHaveLength(1);
    // Without the restriction, as on a deviation, any file is read.
    await readIntoFields(Buffer.from("Twelve packs of Satocal had the blister foil torn at the seal."), "note.txt", FIELDS, [], ask);
    expect(asked).toHaveLength(2);
  });

  it("GEN-08 the file is kept with the report, and its journal and audit trail say when Claude filled the form and who checked it", async () => {
    const w = await makeWorld();
    const id = deviation(w);
    const sha = storeFile(w.db, filesDir(w.dataDir), "pack.png", "image/png", PNG);
    keepReportedFrom(w.db, w.rep, id, readyDocument(w.db, w.rep, { title: "Reported from pack.png", sha256: sha }), "claude-opus-5-5");
    const entry = journalOfRecord(w.db, id)[0];
    expect(entry.comment).toBe("Reported from a file");
    expect(entry.detail).toBe("Reported from pack.png. Claude (claude-opus-5-5) filled the empty boxes of the form from it; Ahmed Samir checked them and reported it.");
    expect(entry.documents).toBe(1);
    expect(evidenceOf(w.db, id)).toEqual([expect.objectContaining({ title: "Reported from pack.png", sha256: sha, file_name: "pack.png" })]);
    const trail = lastAudit(w.db);
    expect(trail.action).toBe("Reported from a file");
    expect(JSON.parse(String(trail.after_json))).toEqual({ document: "Reported from pack.png", filled_with: "Claude (claude-opus-5-5)" });

    // Typed by the person with the file only attached: nothing says Claude.
    const typed = deviation(w, { title: "Label smudged on Satocal packs" });
    keepReportedFrom(w.db, w.rep, typed, readyDocument(w.db, w.rep, { title: "Reported from note.png", sha256: sha }), null);
    expect(journalOfRecord(w.db, typed)[0].detail).toBe("Reported from note.png.");
    expect(lastAudit(w.db).after_json).not.toContain("Claude");
  });
});

// ── DC-29 and TR-21 ──

const TEXT = (code: string, other: string): SopText => ({
  purpose: "This SOP sets out how a damaged delivery is handled.",
  scope: "It applies to the Store Keeper and to Quality Assurance.",
  abbreviations: [{ term: "QA", meaning: "Quality Assurance" }, { term: "CSV", meaning: "Computerised system validation" }],
  definitions: [{ term: "Quarantine", meaning: "Stock set apart until it is decided." }, { term: "Retained sample", meaning: "A pack kept from each batch." }],
  responsibilities: [{ role: "Quality Assurance", duties: "- Decides on the stock" }],
  procedure: [
    { heading: "Receiving", text: `1. The Store Keeper sets the packs in quarantine and fills the Delivery check form, ${code}-F01.\n2. The Store Keeper records it in the Damaged Goods Log.` },
    { heading: "Deciding", text: `QA (Quality Assurance) decides on the stock as ${other} sets out, and as QAS099 and ${code}-F02 say.` },
  ],
  references: [`${other} Preparation and control of SOPs`],
  appendices: [],
});

async function sopWorld() {
  const w = await makeWorld();
  const other = effectiveDocument(w).document.code; // an Effective SOP
  const { document, issue } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Handling of damaged deliveries", processOwner: "Quality Assurance", retention: "standard", authorId: w.author.id, requestRef: "QAS001-F01 request 2026-020" });
  createDocument(w.db, w.controller, { type: "Form", department: "QA", parentCode: document.code, title: "Delivery check form", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
  saveSopText(w.db, w.author, issue.id, TEXT(document.code, other));
  return { w, code: document.code, other, issueId: issue.id, docId: document.id };
}

describe("DC-29 an SOP checked before its review", () => {
  it("DC-29 AEGIS checks the codes against the register, and the abbreviations and definitions against the text, itself", async () => {
    const { w, code, issueId } = await sopWorld();
    const advice = await checkSop(w.db, w.author, issueId, null);
    expect(advice.points).toEqual([
      { where: "7.2 Deciding", text: "QAS099 is not in the register.", by: "AEGIS" },
      { where: "7.2 Deciding", text: `${code}-F02 is named, but this SOP has no such form.`, by: "AEGIS" },
      { where: "Abbreviations", text: "“CSV” is never used in the text.", by: "AEGIS" },
      { where: "Definitions", text: "“Retained sample” is defined but never used in the text.", by: "AEGIS" },
    ]);
    // Without the key, AEGIS's checks run and the screen says why Claude's part is missing.
    expect(advice.note).toMatch(/needs its key on this server \(ANTHROPIC_API_KEY\)/);
    // Nothing was asked of Claude, so nothing is in the audit trail as asked.
    expect(lastAudit(w.db).action).not.toBe("Checked with Claude");
  });

  it("DC-29 a code cancelled or not yet Effective is named; the SOP's own form, an Effective SOP and the SOP itself are not", async () => {
    const { w, code, other, issueId } = await sopWorld();
    const draft = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Draft on returns", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" }).document.code;
    saveSopText(w.db, w.author, issueId, { ...TEXT(code, other), references: [`${other} Preparation and control of SOPs`, `${draft} Returns`, `${code} itself`] });
    const points = (await checkSop(w.db, w.author, issueId, null)).points.map((p) => p.text);
    expect(points).toContain(`${draft} has no Effective issue yet.`);
    expect(points.join(" ")).not.toContain(`${other} `);
    expect(points.join(" ")).not.toContain(`${code}-F01`);
    expect(points.join(" ")).not.toContain(`${code} `);
  });

  it("DC-29 only the author or Document Control checks it, only an SOP, and only once its text is saved", async () => {
    const { w, issueId } = await sopWorld();
    await expect(checkSop(w.db, w.reviewer, issueId, null)).rejects.toThrow("Only Document Control or the author checks this SOP, while it is a draft or in review.");
    await expect(checkSop(w.db, w.controller, issueId, null)).resolves.toBeTruthy();
    const empty = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Nothing written yet", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    await expect(checkSop(w.db, w.author, empty.issue.id, null)).rejects.toThrow("Save the text first: the check reads what is saved.");
    const policy = createDocument(w.db, w.controller, { type: "Policy", department: "QA", title: "Quality policy", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "r" });
    await expect(checkSop(w.db, w.author, policy.issue.id, null)).rejects.toThrow("This check is for an SOP.");
  });

  it("DC-29 a point of Claude's is kept only where AEGIS finds its role or title in the text, and the request is in the audit trail", async () => {
    const { w, code, issueId } = await sopWorld();
    const { ask, asked } = fakeClaude({
      roles_without_duties: [{ role: "Store Keeper" }, { role: "Quality Assurance" }, { role: "Ghost Officer" }],
      forms_not_listed: [{ title: "Damaged Goods Log" }, { title: "Delivery check form" }, { title: "A form nobody wrote" }],
      roles: [],
    });
    const advice = await checkSop(w.db, w.author, issueId, ask);
    expect(advice.points.filter((p) => p.by === "Claude")).toEqual([
      { where: "7.1 Receiving", text: "A task is given to Store Keeper, who has no row in Responsibilities.", by: "Claude" },
      { where: "7.1 Receiving", text: "It names “Damaged Goods Log”, and no form of this SOP has that title.", by: "Claude" },
    ]);
    expect(advice.points.filter((p) => p.by === "AEGIS")).toHaveLength(4);
    expect(advice.note).toBe("");
    expect(asked[0].task).toBe("check");
    const sent = said(asked);
    expect(sent).toContain("Delivery check form");
    expect(sent).toContain("Medical Representative"); // the job titles of AEGIS
    expect(sent).not.toContain("Dina Lotfy"); // never a person's name
    const trail = lastAudit(w.db);
    expect([trail.action, trail.entity, trail.entity_ref]).toEqual(["Checked with Claude", "document", code]);
    expect(trail.summary).toBe(`Dina Lotfy asked Claude to check the saved text of ${code} issue 01. Nothing was saved or changed.`);
  });

  it("DC-29 when Claude cannot answer, AEGIS's own points still stand and the reason is said", async () => {
    const own: Point[] = [{ where: "Abbreviations", text: "x", by: "AEGIS" }];
    const { ask } = fakeClaude({});
    const busy = await withClaude(ask, own, async () => { throw new AegisError("Claude is busy. Wait a minute and check again."); });
    expect(busy).toEqual({ points: own, note: "Claude is busy. Wait a minute and check again. AEGIS's own checks are listed." });
    const kept = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      await expect(askClaude({ system: "", content: [], task: "check" })).rejects.toThrow("Claude's part of this check needs its key on this server (ANTHROPIC_API_KEY).");
    } finally {
      if (kept !== undefined) process.env.ANTHROPIC_API_KEY = kept;
    }
  });

  it("DC-29 one check at a time for each person, and thirty an hour", () => {
    const now = Date.parse(T0);
    const done = startChecking(9001, now);
    expect(() => startChecking(9001, now)).toThrow("A check is still running. Wait for it to finish.");
    done();
    for (let i = 1; i < CHECKS_PER_HOUR; i++) startChecking(9001, now + i)();
    expect(() => startChecking(9001, now + 100)).toThrow(`That is ${CHECKS_PER_HOUR} checks in the last hour. Check again later.`);
    expect(() => startChecking(9002, now + 100)()).not.toThrow();
    // An hour after the first two, there is room again.
    expect(() => startChecking(9001, now + 3_600_001)()).not.toThrow();
  });
});

describe("TR-21 the training matrix checked against the SOP", () => {
  it("TR-21 each job title that holds a role the text names, and does not have the SOP in the matrix, is listed", async () => {
    const { w, code, issueId, docId } = await sopWorld();
    addToMatrix(w.db, w.controller, "Quality Manager", docId, WHY);
    const { ask } = fakeClaude({
      roles_without_duties: [],
      forms_not_listed: [],
      roles: [
        { role: "Quality Assurance", job_titles: ["QA Specialist", "Quality Manager", "Made Up Title"] },
        { role: "Store Keeper", job_titles: ["qa specialist"] },
        { role: "A role not in the text", job_titles: ["IT Manager"] },
      ],
    });
    const points = (await checkSop(w.db, w.author, issueId, ask)).points.filter((p) => p.by === "Claude");
    expect(points).toEqual([
      { where: "Training matrix", text: `The text names Quality Assurance; the job title QA Specialist does not have ${code} in the training matrix.`, by: "Claude", href: "/training/matrix" },
    ]);
  });

  it("TR-21 on the matrix, a job title with no documents is paired only with an existing title that has documents", async () => {
    const w = await makeWorld();
    const sop = effectiveDocument(w).document;
    addToMatrix(w.db, w.controller, "Medical Representative", sop.id, WHY);
    createUser(w.db, actorOf(w.admin), { hrId: "T-11", name: "Omar Nabil", jobTitle: "Medical Rep.", managerHrId: "T-07", joinedOn: "2025-01-05" }, "Account for the test suite.");
    const { ask, asked } = fakeClaude({ pairs: [{ title: "Medical Rep.", same_as: "Medical Representative" }, { title: "Not a title", same_as: "Medical Representative" }, { title: "IT Manager", same_as: "Nobody" }] });
    await expect(checkMatrix(w.db, w.rep, ask)).rejects.toThrow();
    const advice = await checkMatrix(w.db, w.controller, ask);
    expect(advice.points).toEqual([{ where: "Medical Rep.", text: "Medical Rep. has no documents; Medical Representative has 1. If they are the same job, give Medical Rep. the same documents.", by: "Claude" }]);
    expect(said(asked)).not.toContain("Omar Nabil");
    expect(lastAudit(w.db).action).toBe("Checked with Claude");
  });
});

// ── CA-09 ──

const capa = (w: World, over: Partial<CapaInput> = {}) =>
  openCapa(w.db, w.controller, {
    title: "Cold samples stored above 8 degrees", details: "The sample fridge read 11 degrees for nine hours.", touches: "Insulin samples, batch 2611", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
    source: "internal_audit", sourceRef: "Audit report 4 of 2026", foundOn: TODAY, priority: "major", priorityReason: "Product quality may be touched.", number: "", psmfNote: false, different: false, ...over,
  }, TODAY);
const plan = (w: World, over: Partial<PlanInput> = {}): PlanInput => ({
  method: "Five whys with the team", evidence: "Temperature log, 12 December", cause: "Nobody is named to read the alarm at night.", category: "procedure", whyPossible: "", elsewhere: "no", elsewhereWhere: "", pv: false, registration: false, maker: false,
  measure: "Readings above 8 degrees in the log", effectiveWhen: "When the team is satisfied", checkerId: w.reviewer.id, ...over,
});
const action = (w: World, over: Partial<ActionInput> = {}): ActionInput => ({ kind: "corrective", text: "Name the person on call for the alarm", proof: "The signed rota", changeRef: "", ownerId: w.rep.id, dueOn: addDays(TODAY, 20), ...over });

describe("CA-09 a CAPA plan checked against its cause", () => {
  it("CA-09 AEGIS says when the result cannot be judged; Claude's point about an action the plan does not have is dropped; no name is sent", async () => {
    const w = await makeWorld();
    const id = capa(w);
    savePlan(w.db, w.dm, id, plan(w));
    saveAction(w.db, w.dm, "capa", id, null, action(w));
    const { ask, asked } = fakeClaude({ points: [{ action: 0, text: "The root cause names nobody to act, not why the alarm went unread." }, { action: 1, text: "C1 says who is named, not how the alarm reaches them." }, { action: 7, text: "Dropped." }] });
    const advice = await checkCapaPlan(w.db, w.dm, id, ask);
    const number = getRecord(w.db, id)!.number;
    expect(advice.points).toEqual([
      { where: "It worked when", text: "It has no number, period or date, so nobody could tell when it worked.", by: "AEGIS" },
      { where: "The plan", text: "The root cause names nobody to act, not why the alarm went unread.", by: "Claude" },
      { where: `${number}/C1`, text: "C1 says who is named, not how the alarm reaches them.", by: "Claude", href: recordHref({ kind: "capa", number }, "actions") },
    ]);
    const sent = said(asked);
    expect(sent).toContain("Nobody is named to read the alarm at night.");
    expect(sent).toContain("C1 (Corrective action): Name the person on call for the alarm");
    for (const name of ["Laila Mansour", "Ahmed Samir", "Salma Hegazy", "Mona Adel"]) expect(sent).not.toContain(name);
    expect(lastAudit(w.db).summary).toBe(`Laila Mansour asked Claude to check the plan of ${number}. Nothing was saved or changed.`);
  });

  it("CA-09 a result with a number or a period is not flagged; only its owner and Quality check it, and only while it is planned or waits for approval", async () => {
    const w = await makeWorld();
    const id = capa(w);
    await expect(checkCapaPlan(w.db, w.dm, id, null)).rejects.toThrow("Write the root cause first");
    savePlan(w.db, w.dm, id, plan(w, { effectiveWhen: "None in three months" }));
    expect((await checkCapaPlan(w.db, w.dm, id, null)).points).toEqual([]);
    // The one who checks that it worked sees the CAPA, and does not check its plan.
    await expect(checkCapaPlan(w.db, w.reviewer, id, null)).rejects.toThrow("Only the plan owner, or Quality, checks the plan.");
    savePlan(w.db, w.dm, id, plan(w, { effectiveWhen: "لا تكرار خلال ٣ أشهر" }));
    expect((await checkCapaPlan(w.db, w.dm, id, null)).points).toEqual([]);
    await expect(checkCapaPlan(w.db, w.rep2, id, null)).rejects.toThrow();
    await expect(checkCapaPlan(w.db, w.controller, id, null)).resolves.toBeTruthy();
    saveAction(w.db, w.dm, "capa", id, null, action(w));
    submitPlan(w.db, w.dm, id, TODAY);
    await expect(checkCapaPlan(w.db, w.approver, id, null)).resolves.toBeTruthy();
    approvePlan(w.db, w.approver, id, { priority: "major", priorityReason: "Product quality may be touched.", consulted: "", longReason: "" }, TODAY);
    await expect(checkCapaPlan(w.db, w.dm, id, null)).rejects.toThrow("is not being planned or approved");
  });
});

// ── GEN-09 ──

describe("GEN-09 records that describe the same problem", () => {
  it("GEN-09 only records the person may open are sent, never a name; a number Claude gives that AEGIS did not send is dropped", async () => {
    const w = await makeWorld();
    const target = capa(w, { title: "Blister foil torn at the seal", details: "Packs of Satocal arrived with the foil torn at the seal.", touches: "Satocal 2612A" });
    const alike = capa(w, { title: "Seal of blisters open on arrival", details: "Satocal blisters were found open along the edge.", touches: "Satocal 2611B", different: true });
    const other = capa(w, { title: "Wrong expiry date printed", details: "The carton shows 2027 where the batch record shows 2028.", touches: "Royafloxacin 2610C", different: true });
    const dev = deviation(w);
    const n = (id: number) => getRecord(w.db, id)!.number;
    const { ask, asked } = fakeClaude({ similar: [{ number: n(alike), why: "Both describe a blister seal opening on Satocal." }, { number: n(dev), why: "The same torn seal." }, { number: "CAPA-2026-999", why: "Not sent." }, { number: n(target), why: "Itself." }] });

    // Quality sees every record: the deviation is sent too.
    const quality = await similarRecords(w.db, w.controller, target, ask, TODAY);
    expect(quality.points.map((p) => [p.where.split(":")[0], p.by, p.href])).toEqual([
      [n(alike), "Claude", recordHref({ kind: "capa", number: n(alike) })],
      [n(dev), "Claude", recordHref({ kind: "deviation", number: n(dev) })],
    ]);
    const first = said(asked.slice(0, 1));
    expect(first).toContain(n(other));
    expect(first).toContain(n(dev));
    for (const name of ["Laila Mansour", "Ahmed Samir", "Mona Adel"]) expect(first).not.toContain(name);

    // The CAPA's owner, not in Quality, sees only the records that involve them: the deviation is never sent.
    const owner = await similarRecords(w.db, w.dm, target, ask, TODAY);
    expect(said(asked.slice(1))).not.toContain(n(dev));
    expect(owner.points.map((p) => p.where.split(":")[0])).toEqual([n(alike)]);
    expect(lastAudit(w.db).summary).toBe(`Laila Mansour asked Claude to check which records are like ${n(target)}. Nothing was saved or changed.`);
  });

  it("GEN-09 only its owner and Quality ask, only while it is open, and only records of the last 24 months are looked at", async () => {
    const w = await makeWorld();
    const target = capa(w);
    capa(w, { title: "Another fridge alarm missed", different: true });
    const { ask, asked } = fakeClaude({ similar: [] });
    await expect(similarRecords(w.db, w.rep, target, ask, TODAY)).rejects.toThrow("That record is not in your list.");
    const old = await similarRecords(w.db, w.controller, target, ask, addDays(TODAY, 800));
    expect(old).toEqual({ points: [], note: "No other record you can see was opened in the last 24 months." });
    expect(asked).toHaveLength(0);
    expect((await similarRecords(w.db, w.controller, target, ask, TODAY)).points).toEqual([]);
    expect(asked).toHaveLength(1);
    const dev = deviation(w);
    await expect(similarRecords(w.db, w.rep, dev, ask, TODAY)).rejects.toThrow("Only its owner, or Quality, looks for similar records.");
  });

  it("GEN-09 a complaint is sent by its title, product and maker, never by its description, which holds what the complainant said", async () => {
    const w = await makeWorld();
    const words = "Mrs Hoda's son had a rash after the second dose; she called from 0100 000 0000.";
    const input: ComplaintInput = {
      title: "Tablets broken in the blister", details: words, ownRef: "", ownerId: w.dm.id, issueId: null, channel: "phone", fromKind: "patient", fromName: "Hoda Kamel", fromContact: "0100 000 0000",
      product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "06/2028", maker: "Delta Pharma", found: "On opening the pack", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: cairoMinute(T0), receiverId: 0, passedAt: "", number: "",
    };
    const complaint = openComplaint(w.db, w.controller, input, T0);
    const target = capa(w, { title: "Tablets found broken in blisters", touches: "Satocal 2611A" });
    const { ask, asked } = fakeClaude({ similar: [] });
    await similarRecords(w.db, w.controller, target, ask, TODAY);
    await similarRecords(w.db, w.controller, complaint, ask, TODAY);
    const sent = said(asked);
    expect(sent).toContain(getRecord(w.db, complaint)!.number);
    expect(sent).toContain("Tablets broken in the blister");
    expect(sent).toContain("Product: Satocal");
    expect(sent).toContain("Maker: Delta Pharma");
    for (const leak of ["rash", "Hoda", "0100 000 0000"]) expect(sent).not.toContain(leak);
  });
});
