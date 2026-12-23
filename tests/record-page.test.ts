import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/lib/store/db.ts";
import type { User } from "../src/lib/users.ts";

/** QR-01: the one page of a record, rendered as the person who opens it. The mocks are those of screens.test.ts. */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as unknown as User }));
vi.mock("../src/server/context.ts", async (original) => ({ ...(await original<typeof import("../src/server/context.ts")>()), db: () => signedIn.store, requireUser: async () => signedIn.user }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../src/ui/refresh.tsx", () => ({ RefreshButton: () => null }));

const { makeWorld } = await import("./helpers.ts");
const { addHours, cairoMinute } = await import("../src/lib/time.ts");
const { getRecord } = await import("../src/lib/quality-record.ts");
const { classify, openDeviation, recordStep: deviationStep } = await import("../src/lib/deviation-work.ts");
const { sendMinor } = await import("../src/lib/small-path.ts");
const { assessReport, finishInvestigation: finishStockFindings, openReport, recordStep: stockStep, saveInvestigation: saveStockFindings } = await import("../src/lib/nonconformance-work.ts");
const { todoFor } = await import("../src/lib/todo.ts");
const { addAuditor, addProcesses, areas, auditors } = await import("../src/lib/audit-plan.ts");
const { openAudit, savePreparation } = await import("../src/lib/audit-work.ts");
const { acceptAnswer, answerWithPlan, approveAndGive, giveByHand, recordDay, returnAnswer, sendNotice, sendReport } = await import("../src/lib/audit-path.ts");
const { auditLine } = await import("../src/lib/audit-record.ts");
const { classifyAndRead, decideWithCapa, handNumber, sendFindings } = await import("../src/lib/complaint-path.ts");
const { openComplaint } = await import("../src/lib/complaint-work.ts");
const { FINDING_KEYS } = await import("../src/lib/complaint.ts");
const { sendReport: reportIt } = await import("../src/lib/report.ts");
type World = Awaited<ReturnType<typeof makeWorld>>;

const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const PAGES = {
  deviations: () => import("../app/(app)/navigator/deviations/[number]/page.tsx"),
  nonconformance: () => import("../app/(app)/navigator/nonconformance/[number]/page.tsx"),
  audits: () => import("../app/(app)/navigator/audits/[number]/page.tsx"),
  complaints: () => import("../app/(app)/navigator/complaints/[number]/page.tsx"),
};
async function open(w: World, user: User, kind: keyof typeof PAGES, id: number, tab?: string): Promise<string> {
  signedIn.store = w.db;
  signedIn.user = user;
  const { default: Page } = await PAGES[kind]();
  return renderToStaticMarkup((await Page({ params: Promise.resolve({ number: getRecord(w.db, id)!.number }), searchParams: Promise.resolve(tab ? { tab } : {}) })) as Parameters<typeof renderToStaticMarkup>[0]);
}
/** What stands open in the middle of the page as the turn of its reader. */
const turnOf = (html: string) => {
  const from = html.indexOf('<section class="first turn"');
  if (from < 0) return "";
  // A part of the page has sections of its own, so it ends where its own section does.
  let open = 0;
  for (const m of html.slice(from).matchAll(/<(\/?)section\b/g)) if ((open += m[1] ? -1 : 1) === 0) return html.slice(from, from + m.index);
  throw new Error("The section never ends.");
};
const at = (hours: number) => vi.setSystemTime(new Date(h(hours)));

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); at(0); });
afterEach(() => { vi.useRealTimers(); });

const deviation = (w: World, details = "The data logger in the store read up to 29 °C.") => {
  const id = openDeviation(w.db, w.rep, {
    planned: false, title: "Store temperature above 25 °C overnight", details, department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
    origin: "internal", type: "procedure", foundAt: typed(0), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The air conditioner was restarted.", registered: "no", maker: "", extRef: "",
    lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "", batches: [],
  }, h(0));
  classify(w.db, w.approver, id, { class: "minor", reason: "No product left the store.", impact: "None.", others: "Only this store.", falsified: false, safety: false, authority: false, leadId: w.rep2.id }, h(1));
  return id;
};

describe("QR-01 one page, and only the turn of its reader open on it", () => {
  it("QR-01 DV-14 the lead has one form, the approver one decision, and everybody else reads who has it", async () => {
    const w = await makeWorld();
    const id = deviation(w);
    at(2);
    const page = await open(w, w.rep2, "deviations", id);
    const lead = turnOf(page);
    // Its form stands on the page once, never folded underneath as well.
    expect(page.split("Send it to a Quality Approver</button>")).toHaveLength(2);
    expect(words(lead)).toContain("Send it to a Quality Approver");
    // One form is open; the longer parts of the long way stay folded under it.
    const [inTheOpen, folded] = lead.split("Write it in its separate parts");
    expect(inTheOpen!.match(/<form/g)).toHaveLength(1);
    // The same form carries the correction, so nobody is told that it comes after it.
    expect(words(lead)).not.toContain("Do the correction");
    expect(folded).toContain("<form");
    // Whoever reported it is asked nothing, and reads who has it.
    const reporter = await open(w, w.rep, "deviations", id);
    expect(turnOf(reporter)).toBe("");
    expect(words(reporter)).toMatch(/With Rania Fathy ?: /);
    expect(words(reporter)).toContain("Nothing is asked of you.");
    expect(words(reporter)).toContain("What Happened So Far");

    sendMinor(w.db, w.rep2, id, { cause: "The timer was reset by a power cut.", category: "equipment", why: "", correction: "The timer was locked.", at: typed(2), document: null, checked: false }, h(2));
    at(3);
    // Whoever checks it reads the cause and the correction, and has the one form open.
    const checking = turnOf(await open(w, w.controller, "deviations", id));
    for (const said of ["The timer was reset by a power cut.", "The timer was locked.", "Checked complete"]) expect(words(checking), said).toContain(said);
    expect(checking.match(/<form/g)).toHaveLength(1);
    expect(checking).not.toContain("<summary>Checked complete");
    deviationStep(w.db, w.controller, id, { kind: "checked", at: typed(3), ref: "", detail: "Complete.", document: null }, h(3));
    at(4);
    const approver = turnOf(await open(w, w.approver, "deviations", id));
    for (const said of ["Is this enough?", "Close it: no CAPA is needed", "Not yet: it goes back with a question"]) expect(words(approver), said).toContain(said);
    expect(approver.match(/type="password"/g)).toHaveLength(1);
    // One decision: no other way to a CAPA stands beside it.
    expect(words(approver)).not.toContain("Open a CAPA from it");
    // Whoever checked it is not asked to decide it.
    expect(turnOf(await open(w, w.controller, "deviations", id))).toBe("");
  });

  it("QR-01 RL-13 the same batch stands beside it for Quality, and is not named to somebody who may not open it", async () => {
    const w = await makeWorld();
    const stock = (title: string, by: User) => openReport(w.db, by, {
      stage: "storage", product: "Satocal", strength: "500 mg", maker: "EGPI", failed: "Twelve packs were crushed.", against: "Packaging", placed: "damaged", releaseNumber: "", links: "", foundAt: typed(0), title, ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
      stock: [{ batch: "2612A", quantity: "12", unit: "packs", expiry: "11/2028" }],
    }, h(0));
    const mine = stock("Crushed packs in the store", w.rep);
    const theirs = stock("Torn cartons on the second shelf", w.rep2);
    at(1);
    const quality = words(await open(w, w.controller, "nonconformance", mine));
    expect(quality).toContain(`The same batch: ${getRecord(w.db, theirs)!.number}`);
    const reporter = words(await open(w, w.rep, "nonconformance", mine));
    expect(reporter).not.toContain(getRecord(w.db, theirs)!.number);
    expect(reporter).not.toContain("Torn cartons");
    expect(words(turnOf(await open(w, w.approver, "nonconformance", mine)))).toContain("What caused it");
  });

  it("QR-01 RL-13 nobody is told that it is their turn to decide on stock before its investigation is finished", async () => {
    const w = await makeWorld();
    const id = openReport(w.db, w.rep, {
      stage: "storage", product: "Satocal", strength: "500 mg", maker: "EGPI", failed: "Twelve packs were crushed.", against: "Packaging", placed: "damaged", releaseNumber: "", links: "", foundAt: typed(0), title: "Crushed packs in the store", ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
      stock: [{ batch: "2612A", quantity: "12", unit: "packs", expiry: "11/2028" }],
    }, h(0));
    assessReport(w.db, w.approver, id, { risk: "None to patients.", others: "None.", othersHeld: "no", told: "The store." }, h(1));
    stockStep(w.db, w.rep, id, { kind: "set_apart", at: typed(1), ref: "", detail: "In the locked cage, labelled Not for sale.", document: null }, h(1));
    at(2);
    const early = await open(w, w.approver, "nonconformance", id);
    expect(turnOf(early)).toBe("");
    // The day the decision is due is the last one the investigation can have.
    expect(words(early)).toMatch(/With [^:]+: Finish the investigation, by 13 Jan 2027/);
    const todo = (day: string, hours: number) => todoFor(w.db, w.fresh(w.approver), day, h(hours)).filter((t) => t.detail === "Decide what happens to the stock").length;
    expect(todo("2026-12-14", 2)).toBe(0);
    expect(todo("2027-01-12", 29 * 24)).toBe(1);
    saveStockFindings(w.db, w.controller, id, { by: "The store", evidence: "The packs.", cause: "Stacked too high.", impact: "None." }, h(3));
    finishStockFindings(w.db, w.controller, id, { at: typed(3), document: null }, h(3));
    at(4);
    const deciding = turnOf(await open(w, w.approver, "nonconformance", id));
    expect(words(deciding)).toContain("What happens to the stock");
    expect(deciding).toContain("<form");
    expect(todo("2026-12-14", 4)).toBe(1);
  });

  it("QR-01 a long story is cut at a word under the title, and the rest is one press away", async () => {
    const w = await makeWorld();
    const id = deviation(w, `${"The logger was read again and again. ".repeat(30)}The end of it.`);
    const page = await open(w, w.controller, "deviations", id);
    const said = /<div class="what-it-is">([\s\S]*?)<\/div>/.exec(page)![1]!;
    expect(words(said)).toMatch(/again\. The \w+ …|\w+\.? … Read all of it$/);
    expect(words(said).length).toBeLessThan(640);
    expect(said).toContain('href="/navigator/deviations/DEV-2026-001?tab=report"');
    expect(words(page)).toContain("The end of it.");
  });

  it("QR-01 a link to a part of the page opens that part, and the others stay folded", async () => {
    const w = await makeWorld();
    const id = deviation(w);
    const html = await open(w, w.controller, "deviations", id, "journal");
    expect(html).toMatch(/<details id="part-journal" class="panel part" open="">/);
    expect(html.match(/class="panel part" open=""/g)).toHaveLength(1);
  });
});

describe("AU-14 AU-15 an audit, as each person meets it", () => {
  it("QR-01 AU-11 whoever is audited reads nothing of what is found before the closing meeting, whatever part of the page they open", async () => {
    const w = await makeWorld();
    addProcesses(w.db, w.controller, T0);
    addAuditor(w.db, w.controller, { userId: w.author.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    const id = openAudit(w.db, w.controller, {
      type: "for_cause", areaId: areas(w.db).find((a) => a.name === "Storage and distribution (the store)")!.id, year: 0, month: 0, followsId: 0, cause: "Two complaints about warm stock.", objectives: "To see whether the store keeps its temperature.", criteria: "GSDP 15.",
      leadId: auditors(w.db)[0].id, ownerId: 0, auditeeId: w.rep2.id, contact: "", startsOn: "2026-12-16", endsOn: "2026-12-17", number: "", ownRef: "", issueId: null, reason: "",
    }, T0);
    savePreparation(w.db, w.controller, id, { objectives: "To see whether the store keeps its temperature.", criteria: "GSDP 15.", auditeeId: w.rep2.id, contact: "", startsOn: "2026-12-16", endsOn: "2026-12-17", risks: "Records written late.", sampling: "Ten records.", agenda: "09:00 opening.", checklist: "Is each record complete?" }, "", h(1));
    sendNotice(w.db, w.author, id, { papers: "The temperature records", how: "", independent: true }, h(2));
    recordDay(w.db, w.author, id, { began: typed(47), present: "Rania Fathy", findings: [{ grade: "major", text: "Nobody reads the thermometer at weekends.", evidence: "Record 12.", requirement: "GSDP 15.2", disagreed: "" }], at: "", ended: false, endedAt: "", said: "" }, h(54));
    at(55);
    for (const tab of [undefined, "clock", "prepare", "steps", "findings", "report", "documents", "journal"]) {
      const html = words(await open(w, w.rep2, "audits", id, tab));
      expect(html, tab).not.toContain("thermometer");
      expect(html, tab).not.toContain("F01 found");
    }
    expect(words(await open(w, w.author, "audits", id))).toContain("F01 found: major");
  });

  it("AU-14 AU-15 the notice, the day, the report, the answer and its judgement each stand open for the one whose turn it is", async () => {
    const w = await makeWorld();
    addProcesses(w.db, w.controller, T0);
    addAuditor(w.db, w.controller, { userId: w.author.id, name: "", firm: "", training: "QAS011, 2 December 2026." }, T0);
    const id = openAudit(w.db, w.controller, {
      type: "for_cause", areaId: areas(w.db).find((a) => a.name === "Storage and distribution (the store)")!.id, year: 0, month: 0, followsId: 0, cause: "Two complaints about warm stock.", objectives: "To see whether the store keeps its temperature.", criteria: "GSDP 15.",
      leadId: auditors(w.db)[0].id, ownerId: 0, auditeeId: w.rep2.id, contact: "", startsOn: "2026-12-16", endsOn: "", number: "", ownRef: "", issueId: null, reason: "",
    }, T0);
    savePreparation(w.db, w.controller, id, { objectives: "To see whether the store keeps its temperature.", criteria: "GSDP 15.", auditeeId: w.rep2.id, contact: "", startsOn: "2026-12-16", endsOn: "", risks: "Records written late.", sampling: "Ten records.", agenda: "09:00 opening.", checklist: "Is each record complete?" }, "", h(1));
    at(2);
    const turn = async (u: User) => words(turnOf(await open(w, u, "audits", id)));
    const notice = await turn(w.author);
    for (const said of ["Send the notice", "The records asked for", "I have no part in the work that is audited", "Rania Fathy finds it in To Do."]) expect(notice, said).toContain(said);
    sendNotice(w.db, w.author, id, { papers: "The temperature records", how: "", independent: true }, h(2));

    at(48);
    const day = await turn(w.author);
    for (const said of ["The opening meeting", "Finding 1", "Add another finding", "The closing meeting was held today"]) expect(day, said).toContain(said);
    recordDay(w.db, w.author, id, { began: typed(47), present: "Rania Fathy", findings: [{ grade: "major", text: "A gap in the records.", evidence: "Record 12.", requirement: "GSDP 15.2", disagreed: "" }], at: "", ended: true, endedAt: typed(53), said: "" }, h(54));

    at(55);
    // AU-11: whoever is audited reads what was found once it was said to them, on this page as well.
    expect(words(await open(w, w.rep2, "audits", id))).toContain("F01 found: major");
    const report = await turn(w.author);
    for (const said of ["1 major (F01)", "To see whether the store keeps its temperature.", "Send it to a Quality Approver"]) expect(report, said).toContain(said);
    sendReport(w.db, w.author, id, { sampled: "Ten records.", outcome: "One gap.", at: "", ref: "", untilOn: "", document: null }, h(55));

    at(56);
    const approval = await turn(w.approver);
    expect(approval).toContain("Your approval sends it: AEGIS gives it to Rania Fathy (head of what was audited), Laila Mansour (the management responsible).");
    expect(approval).toContain("AEGIS has no account for the Chief Executive Officer");
    approveAndGive(w.db, w.approver, id, { ceo: "" }, h(56));
    expect(words(await open(w, w.approver, "audits", id, "report"))).toContain("Who Was Given It 0 of 3 opened");

    at(60);
    const asked = await turn(w.rep2);
    for (const said of ["A gap in the records.", "Why it happened: the root cause", "Action 1", "Add another action"]) expect(asked, said).toContain(said);
    // One finding is open in the middle; the others, and what was found with them, stay on the page.
    expect(await open(w, w.rep2, "audits", id)).toContain('id="part-findings"');
    const f = auditLine(w.db, getRecord(w.db, id)!, h(60)).standing[0].id;
    const answer = (hours: number) => answerWithPlan(w.db, w.rep2, id, f, { cause: "Nobody looked at weekends.", impact: "None.", at: "", offers: [{ text: "The logger sends an alarm.", proof: "The alarm test.", ownerId: w.rep.id, dueOn: "2027-01-10" }] }, "", h(hours));
    answer(60);
    // The Chief Executive Officer has no account here: whoever audited gives the report by hand first, and then reads the answer.
    const byHand = await turn(w.author);
    for (const said of ["Give the report to the Chief Executive Officer", "Read the answer to F01"]) expect(byHand, said).toContain(said);
    giveByHand(w.db, w.author, id, { at: typed(60), how: "Printed, and handed over." }, h(60));
    const judge = await turn(w.author);
    for (const said of ["Nobody looked at weekends.", "The logger sends an alarm.", "Accept the answer to F01", "It is not enough: send it back"]) expect(judge, said).toContain(said);
    returnAnswer(w.db, w.author, id, f, "Who looks at it on public holidays?", h(61));
    at(62);
    expect(await turn(w.rep2)).toContain("Who looks at it on public holidays?");
    answer(62);
    const { capa } = acceptAnswer(w.db, w.author, id, f, h(63));
    expect(words(await open(w, w.rep2, "audits", id, "findings"))).toContain(capa);
  });

  it("QR-01 CP-10 a complaint asks each person for one thing: the class with its history, the findings, the decision with its CAPA, and the letters filled", async () => {
    const w = await makeWorld();
    const make = (batch: string) => openComplaint(w.db, w.controller, {
      title: "Tablets broken in the blister", details: "Six of the thirty tablets were in pieces.", ownRef: "", ownerId: w.dm.id, issueId: null, channel: "phone", fromKind: "pharmacy", fromName: "El Nour Pharmacy", fromContact: "0100 000 0000",
      product: "Satocal", strength: "500 mg", batch, expiry: "06/2028", maker: "Delta Pharma", found: "In Giza", safety: "none", safetyDetail: "", sample: "none", urgent: false, receivedAt: typed(0), receiverId: 0, passedAt: "", number: "",
    }, h(0));
    const id = make("2611A");
    const turn = async (user: User) => words(turnOf(await open(w, user, "complaints", id)));
    at(1);
    // What was reported stands under the title, before anybody is asked for anything.
    const whole = words(await open(w, w.approver, "complaints", id));
    expect(whole.indexOf("Six of the thirty tablets were in pieces.")).toBeLessThan(whole.indexOf("Your turn"));
    expect(whole).toContain("Six of the thirty tablets were in pieces.");
    const classing = turnOf(await open(w, w.approver, "complaints", id));
    expect(words(classing)).toContain("The history of the batch");
    expect(classing).toContain("No other record names batch 2611A.</textarea>");
    expect(classing.match(/<form/g)).toHaveLength(1);
    const cls = { defect: "broken", class: "moderate", reason: "A wrong dose is possible.", hold: "no", authority: "no", authorityWhy: "One pack only.", at: typed(1), history: "Nothing else." };
    classifyAndRead(w.db, w.approver, id, cls, h(1));

    at(2);
    const steps = words(await open(w, w.controller, "complaints", id, "steps"));
    for (const said of ["The letter to the manufacturer, filled from this complaint", "Satocal, 500 mg, batch 2611A, expiry 06/2028", "Who complained and what was told of harm are left out"]) expect(steps, said).toContain(said);
    const finding = await open(w, w.dm, "complaints", id, "investigation");
    expect(words(finding)).toContain("It is finished: send it to a Quality Approver. What it says is locked after it.");
    expect(finding.match(/name="finding_cause"/g)).toHaveLength(1);
    sendFindings(w.db, w.dm, id, Object.fromEntries(FINDING_KEYS.map((k) => [k, "Looked at."])), { at: typed(2), document: null }, h(2));

    at(3);
    const deciding = turnOf(await open(w, w.approver, "complaints", id));
    for (const said of ["Is the complaint justified?", "A complaint that is justified needs a CAPA.", "Open it now", "An open CAPA covers it", "Quality opens it afterwards", "Your password, to sign"]) expect(words(deciding), said).toContain(said);
    // The findings stand above the decision, so nobody signs on what they did not read.
    for (const said of ["The root cause, and how it was found Looked at.", "The risk to patients Looked at."]) expect(words(deciding), said).toContain(said);
    // One that is not justified needs none: those questions fold away with that answer, and never when the defect came back.
    expect(deciding).toContain('class="unless-no"');
    expect(await turn(w.controller)).not.toContain("Its CAPA");
    decideWithCapa(w.db, w.approver, id, { justified: "yes", reason: "The machine broke them.", stock: "none", recall: "not_needed", ceo: "", at: typed(3) }, { how: "open", ownerId: w.dm.id, priority: "major", capa: "" }, h(3));
    at(4);
    expect(words(await open(w, w.controller, "complaints", id))).toContain("Who else was told of the result");

    expect(words(await open(w, w.controller, "complaints", id))).toContain("Its CAPA: CAPA-2026-001");
    const again = make("2611A");
    at(5);
    classifyAndRead(w.db, w.approver, again, { ...cls, at: typed(5) }, h(5));
    sendFindings(w.db, w.dm, again, Object.fromEntries(FINDING_KEYS.map((k) => [k, "Looked at."])), { at: typed(5), document: null }, h(5));
    const repeat = turnOf(await open(w, w.approver, "complaints", again));
    expect(words(repeat)).toContain("It came back: CMP-2026-001. It needs a CAPA, whatever is decided here.");
    expect(words(repeat)).toContain("AEGIS found a CAPA that looks like it. CAPA-2026-001 , open: Tablets broken in the blister");
    expect(repeat).toContain('name="alike" value="CAPA-2026-001"');
    expect(repeat).not.toContain("unless-no");
  });

  it("CP-10 whoever sent a report writes once that they gave its number, and nobody else is asked", async () => {
    const w = await makeWorld();
    const sent = reportIt(w.db, w.rep, { draft: "draft-of-the-number-page", words: "The foil of one blister was open.", harm: "no", sure: false, again: false, who: "", phone: "", product: "Satocal", batch: "2611A", noProduct: false, happenedOn: "", place: "Giza", photo: null }, h(0));
    if (sent.kind !== "sent") throw new Error("Not sent");
    const page = async (user: User, query = {}) => {
      signedIn.store = w.db;
      signedIn.user = user;
      const { default: Page } = await import("../app/(app)/report/[number]/page.tsx");
      return words(renderToStaticMarkup((await Page({ params: Promise.resolve({ number: sent.number }), searchParams: Promise.resolve(query) })) as Parameters<typeof renderToStaticMarkup>[0]));
    };
    expect((await page(w.rep, { sent: "1" })).match(/I gave them the number|أعطيتهم الرقم/g)).toHaveLength(1);
    expect((await page(w.rep)).match(/I gave them the number|أعطيتهم الرقم/g)).toHaveLength(1);
    expect(await page(w.controller)).not.toMatch(/gave them the number|أعطيتهم الرقم/);
    handNumber(w.db, w.rep, sent.number, h(1));
    expect(await page(w.rep)).toMatch(/You gave them the number, |أعطيتهم الرقم، /);
  });
});
