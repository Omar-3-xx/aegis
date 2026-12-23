import { describe, expect, it, vi } from "vitest";
import { verifyChain } from "../src/lib/audit.ts";
import { editComplaint, withdrawComplaint } from "../src/lib/complaint-work.ts";
import { complaintLine, complaintOf, readsPerson } from "../src/lib/complaint.ts";
import { editDeviation, withdrawDeviation } from "../src/lib/deviation-work.ts";
import { deviationOf } from "../src/lib/deviation.ts";
import { filesDir, storeFile } from "../src/lib/files.ts";
import { harmWord } from "../src/lib/harm-words.ts";
import { reportedBy } from "../src/lib/home.ts";
import { editReport } from "../src/lib/nonconformance-work.ts";
import { evidenceOf, getRecord, journalOfRecord } from "../src/lib/quality-record.ts";
import { joinTeam } from "../src/lib/quality-steps.ts";
import { addToReport, allReports, harmSaid, mayAdd, notesOf, photoOf, readsContact, reportByNumber, seenReport, sendReport, sortsOf, standingOf, stateOf, titleOf, waitingReports, wordsOf, type Report, type SendInput } from "../src/lib/report.ts";
import { CLASS_OF, levelOf, notWith, recordsNear, reportsNear, reportsOfRecord, safetyFrom, sortReport, suggested, type SortInput } from "../src/lib/report-sort.ts";
import { questionOnReport } from "../src/lib/safety.ts";
import type { Db } from "../src/lib/store/db.ts";
import { addDays, addHours, cairoMinute } from "../src/lib/time.ts";
import { todoFor } from "../src/lib/todo.ts";
import { withStop } from "../src/lib/words.ts";
import { grantRole, type User } from "../src/lib/users.ts";
import { auditActions, makeWorld, stripProtection, TODAY, wrongHands, type World } from "./helpers.ts";

/** Who is signed in, and the store the photo is asked for from. */
const signedIn = vi.hoisted(() => ({ store: null as unknown as Db, user: null as User | null, dir: "" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../src/server/context.ts", async (original) => ({
  ...(await original<typeof import("../src/server/context.ts")>()),
  db: () => signedIn.store,
  currentUser: async () => signedIn.user,
}));
vi.mock("../src/lib/store/db.ts", async (original) => ({ ...(await original<typeof import("../src/lib/store/db.ts")>()), dataDir: () => signedIn.dir }));

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = `${TODAY}T08:00:00.000Z`;
const h = (hours: number) => addHours(T0, hours);
let drafts = 0;
const SAID = "The foil of one blister was open, and the pharmacist kept it for us.";
const INPUT = (over: Partial<SendInput> = {}): SendInput => ({
  draft: `draft-of-the-tests-${++drafts}`, words: SAID, harm: "no", sure: false, again: false, who: "", phone: "", product: "Satocal", batch: "2611A", noProduct: false, happenedOn: "", place: "A pharmacy in Giza", photo: null, ...over,
});
function send(w: World, user: User, over: Partial<SendInput> = {}, at = h(0)): Report {
  const sent = sendReport(w.db, user, INPUT(over), at);
  if (sent.kind !== "sent") throw new Error(`Not sent: ${sent.kind}`);
  return reportByNumber(w.db, sent.number)!;
}
const SORT = (w: World, over: Partial<SortInput> = {}): SortInput => ({
  way: "complaint", level: "major", words: "An open foil can let damp in.", joined: "", seen: 0, title: "Open foil of a blister", ownerId: w.controller.id, product: "Satocal", batch: "2611A", fromKind: "pharmacy", sample: "coming", safety: "none",
  against: "The approved pack", department: "SA", registered: "no", type: "procedure", hold: "", holdNote: "", lasted: "", highest: "", lowest: "", condition: "", stage: "storage", placed: "quarantine", quantity: "3", unit: "packs", ...over,
});
const sort = (w: World, p: Report, over: Partial<SortInput> = {}, at = h(2), user = w.controller) => sortReport(w.db, user, p.number, SORT(w, { seen: notesOf(w.db, p.id).length, ...over }), at).record;
const count = (w: World, table: string) => (w.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const photo = (w: World, name = "blister.jpg") => ({ sha256: storeFile(w.db, filesDir(w.dataDir), name, "image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, ...new TextEncoder().encode(`a picture called ${name}`)])) });
const todo = (w: World, u: User, day = TODAY, at = h(3)) => todoFor(w.db, w.fresh(u), day, at);

describe("the one door (RP-01)", () => {
  it("RP-01 a report has its number at once, keeps the words as they were written, and asks for no more than it needs", async () => {
    const w = await makeWorld();
    const said = "الصيدلي أراني شريطًا،\nولون قرص منه متغيّر.  The colour is brown.";
    const p = send(w, w.rep, { words: `  ${said}\n` });
    expect(p).toMatchObject({ number: "RPT-2026-001", words: said, harm: "no", harm_word: "", product: "Satocal", batch: "2611A", no_product: 0, happened_on: TODAY, place: "A pharmacy in Giza", by: "Ahmed Samir", sent_at: h(0) });
    expect(send(w, w.dm, { words: "The door of the store does not close.", product: "typed, then it was not about one", noProduct: true })).toMatchObject({ number: "RPT-2026-002", product: "", batch: "", no_product: 1 });
    // The numbers begin again with the year, in Cairo.
    expect(send(w, w.rep2, { words: "A carton came open." }, "2026-12-31T22:30:00.000Z").number).toBe("RPT-2027-001");
    // Whoever may have been hurt comes before the product: the words are enough.
    expect(send(w, w.rep, { words: "A patient was dizzy after a tablet.", harm: "unsure", product: "", batch: "" })).toMatchObject({ harm: "unsure", product: "", no_product: 0 });
    const refused = (over: Partial<SendInput>, user = w.rep) => () => sendReport(w.db, user, INPUT({ words: "Something else happened there.", ...over }), h(1));
    expect(refused({ words: "Hm." })).toThrow("Please write what you saw or heard.");
    expect(refused({ harm: "" })).toThrow("Please choose whether anybody was unwell or hurt.");
    expect(refused({ product: " " })).toThrow("Please name the product, or say that it is not about a product.");
    expect(refused({ happenedOn: addDays(TODAY, 1) })).toThrow("The day it happened has not come yet.");
    expect(refused({ happenedOn: "last week" })).toThrow("Please give the day it happened.");
    expect(refused({}, w.inspector)).toThrow("The Inspector role reads only.");
    expect(count(w, "reports")).toBe(4);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("RP-01 a report sent twice on a poor line is one report, and the same words again are asked about, never thrown away", async () => {
    const w = await makeWorld();
    const once = INPUT();
    expect(sendReport(w.db, w.rep, once, h(0))).toEqual({ kind: "sent", number: "RPT-2026-001" });
    expect(sendReport(w.db, w.rep, once, h(0.1))).toEqual({ kind: "sent", number: "RPT-2026-001" });
    expect(count(w, "reports")).toBe(1);
    expect(auditActions(w.db).filter((a) => a === "Report sent")).toHaveLength(1);
    expect(() => sendReport(w.db, w.rep, { ...once, draft: "short" }, h(0.1))).toThrow("Please open this page again, then send it.");
    // The line was cut before the number came back, and now they say that somebody was hurt: another report, and nothing of it is lost.
    const changed = { ...once, harm: "yes", who: "A woman of forty", phone: "0100 555 0199" };
    expect(sendReport(w.db, w.rep, changed, h(0.2))).toEqual({ kind: "sent", number: "RPT-2026-002" });
    expect(sendReport(w.db, w.rep, changed, h(0.3))).toEqual({ kind: "sent", number: "RPT-2026-002" });
    expect(questionOnReport(w.db, reportByNumber(w.db, "RPT-2026-002")!.id)).not.toBeNull();
    // The name of a page is the browser's own: another person's is never answered with somebody else's number.
    expect(sendReport(w.db, w.rep2, once, h(0.3))).toEqual({ kind: "sent", number: "RPT-2026-003" });

    // Written again, with other spaces and letters: asked whether it happened again.
    const again = { words: SAID.toUpperCase().replace(/ /g, "  ") };
    expect(sendReport(w.db, w.rep, INPUT(again), h(24))).toMatchObject({ kind: "same" });
    expect(sendReport(w.db, w.rep, INPUT({ ...again, again: true }), h(24))).toEqual({ kind: "sent", number: "RPT-2026-004" });
    // Another person who saw the same is a second report; and so is the same person after a month.
    expect(sendReport(w.db, w.dm, INPUT(), h(24)).kind).toBe("sent");
    expect(sendReport(w.db, w.rep, INPUT(), h(24 * 32)).kind).toBe("sent");
    // The same words, and now somebody was hurt: that is never held back by a question.
    expect(sendReport(w.db, w.dm, INPUT({ harm: "yes" }), h(25)).kind).toBe("sent");
  });

  it("RP-01 RP-03 RP-04 the database itself refuses to change or delete a report, what was added to it and how it was sorted", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep);
    addToReport(w.db, w.rep, p.number, { words: "It was two blisters.", harm: false, sure: false, photo: null }, h(1));
    sort(w, p, { way: "answer", words: "Thank you. The pack is collected tomorrow." });
    const run = (sql: string) => () => w.db.exec(sql);
    expect(run("UPDATE reports SET words = 'Nothing happened.'")).toThrow("What a person reported is never changed.");
    expect(run("UPDATE reports SET harm = 'yes'")).toThrow("What a person reported is never changed.");
    expect(run("DELETE FROM reports")).toThrow("What a person reported is never deleted.");
    expect(run("UPDATE report_notes SET words = 'Nothing.'")).toThrow("What was added to a report is never changed.");
    expect(run("DELETE FROM report_notes")).toThrow("What was added to a report is never deleted.");
    expect(run("UPDATE report_sorts SET words = 'Another answer.'")).toThrow("How a report was sorted is never changed.");
    expect(run("DELETE FROM report_sorts")).toThrow("How a report was sorted is never deleted.");
    const add = (over: Record<string, unknown>) => () => {
      const row = { number: "RPT-2026-900", draft: `raw-${++drafts}-of-the-tests`, words: "Some words of it.", harm: "no", harm_word: "", product: "Satocal", batch: "", no_product: 0, happened_on: TODAY, by_id: w.rep.id, sent_at: h(1), ...over };
      w.db.prepare(`INSERT INTO reports (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...(Object.values(row) as never[]));
    };
    for (const over of [{ number: "R-1" }, { words: "Hm." }, { harm: "maybe" }, { product: "" }, { no_product: 1 }, { harm: "yes", harm_word: "rash" }, { draft: "short" }]) expect(add(over), JSON.stringify(over)).toThrow(/CHECK constraint failed/);
    // Only Quality sorts, whatever code writes the line.
    const second = send(w, w.rep, { words: "Another blister was open." });
    const bySomeone = (id: number, over: Record<string, unknown> = {}) => () => {
      const row = { report_id: second.id, no: 1, way: "answer", record_id: null, joined_id: null, level: null, words: "It is answered.", by_id: id, at: h(3), ...over };
      w.db.prepare(`INSERT INTO report_sorts (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...(Object.values(row) as never[]));
    };
    expect(bySomeone(w.rep.id)).toThrow("Quality sorts what people report.");
    for (const over of [{ way: "complaint" }, { way: "joined" }, { way: "joined", joined_id: second.id }, { level: "minor" }]) expect(bySomeone(w.controller.id, over), JSON.stringify(over)).toThrow(/CHECK constraint failed/);
  });
});

describe("harm is asked of the person, and what they wrote is read by few (RP-02)", () => {
  it("RP-02 a word that can mean harm is asked about before anything is kept, and the answer stays with the report", async () => {
    const w = await makeWorld();
    const words = "She told me of a skin rash after our cream.";
    expect(sendReport(w.db, w.rep, INPUT({ words }), h(0))).toEqual({ kind: "ask", word: "rash" });
    expect(count(w, "reports")).toBe(0);
    const p = send(w, w.rep, { words, sure: true });
    expect(p).toMatchObject({ harm: "no", harm_word: "rash" });
    expect(questionOnReport(w.db, p.id)).toBeNull();
    // Whoever says yes, or is not sure, is asked nothing more.
    expect(send(w, w.rep2, { words, harm: "yes" }).harm_word).toBe("");
    expect(["The patient was allergic to it.", "They went to hospital.", "Side effects after one tablet", "عنده طفح جلدي", "دخل المستشفى أمس", "The label was smudged."].map(harmWord)).toEqual(["allergic", "hospital", "Side effects", "طفح", "مستشفى", ""]);
    // The words people say, and not the words they are part of: the filling of a pack is no person who was unwell.
    expect(["المريض تعب بعد الجرعة", "عندها دوخة وقيء", "She felt dizzy and vomited", "itching after it"].map(harmWord)).toEqual(["تعب", "دوخة", "dizzy", "itching"]);
    expect(["عيب في تعبئة الشريط", "تعبير غير واضح", "محكمة الغلق", "The kitchen switch is broken", "The print is faint"].map(harmWord)).toEqual(["", "", "", "", ""]);
    expect(["المريض مات أمس", "توفى بعد يومين", "دخل مستشفي قريبة", "عنده صداع شديد", "حس بألم في بطنه", "جاله ترجيع", "He was in pain", "She felt sick", "a swollen face", "The man is dead"].map(harmWord)).toEqual(["مات", "توفى", "مستشفي", "صداع", "بألم", "ترجيع", "pain", "sick", "swollen", "dead"]);
    expect(["معلومات غير واضحة", "ألمانيا مكتوبة على العلبة", "الكلمات باهتة", "The paint came off", "A deadline is printed on it", "We will spill the rest"].map(harmWord)).toEqual(["", "", "", "", "", ""]);
  });

  it("RP-02 the audit trail names the report and never what was said, who was hurt or whom to call", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep, { words: "A woman fainted at the counter.", harm: "yes", who: "A woman of forty", phone: "0100 555 0199" });
    addToReport(w.db, w.rep, p.number, { words: "She is at home now.", harm: true, sure: false, photo: null }, h(1));
    const trail = JSON.stringify(w.db.prepare("SELECT summary, before_json, after_json, reason FROM audit_events WHERE entity_ref = ?").all(p.number));
    expect(trail).toContain("Ahmed Samir sent RPT-2026-001. Somebody was unwell or hurt.");
    for (const secret of ["fainted", "forty", "0100", "at home"]) expect(trail).not.toContain(secret);
    // When nobody was hurt, a contact left in a hidden box was never said.
    expect(send(w, w.rep, { who: "A man", phone: "0100 555 0000" })).toMatchObject({ who: "", phone: "" });
  });

  it("RP-02 nor does it when the report becomes a record and that record is corrected: it says where the words are, and has in full what Quality wrote itself", async () => {
    const w = await makeWorld();
    const secrets = ["fainted", "at home", "forty", "0100"];
    const trail = () => JSON.stringify(w.db.prepare("SELECT summary, before_json, after_json, reason FROM audit_events").all());
    const quiet = (p: Report) => {
      for (const secret of secrets) expect(trail(), secret).not.toContain(secret);
      expect(trail()).toContain(`As ${p.number} says.`);
    };
    const told = () => {
      const p = send(w, w.rep, { words: "A woman fainted at the counter.", harm: "yes", who: "forty", phone: "0100 555 0199", again: true });
      addToReport(w.db, w.rep, p.number, { words: "She is at home now.", harm: true, sure: false, photo: null }, h(1));
      return p;
    };
    const [first, second, third] = [told(), told(), told()];
    const c = sort(w, first, { safety: "harm" })!;
    quiet(first);
    const kept = complaintOf(w.db, c.id);
    // It stands on the record in full, with the report it came from.
    expect([getRecord(w.db, c.id)!.details.includes("fainted"), kept.safety_detail, kept.from_contact]).toEqual([true, `forty (${first.number})`, "0100 555 0199"]);
    const facts = { title: c.title, details: c.details, ownRef: c.own_ref, ownerId: c.owner_id, channel: kept.channel, fromKind: kept.from_kind, fromName: "", fromContact: kept.from_contact, product: "Satocal", strength: "500 mg", batch: "2611A", expiry: "", maker: "", found: "", safety: "harm", safetyDetail: kept.safety_detail, sample: "none", urgent: false };
    editComplaint(w.db, w.controller, c.id, facts, "The strength was missing.", h(3));
    quiet(first);
    editComplaint(w.db, w.controller, c.id, { ...facts, safetyDetail: "She was dizzy for an hour." }, "She called us herself.", h(4));
    quiet(first);
    expect(trail()).toContain("She was dizzy for an hour.");

    const d = sort(w, second, { way: "deviation" })!;
    quiet(second);
    const line = deviationOf(w.db, d.id)!;
    expect(d.details).toContain("fainted");
    editDeviation(w.db, w.controller, d.id, {
      title: "Open foil at a pharmacy", details: d.details, department: d.department!, ownRef: d.own_ref, origin: line.origin, type: line.type, foundAt: cairoMinute(line.found_at), happenedOn: line.happened_on, finder: line.finder, against: line.against, immediate: line.immediate, registered: "no", maker: "", extRef: "",
      lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "",
    }, "The title said little.", h(5));
    quiet(second);

    const n = sort(w, third, { way: "nonconformance" })!;
    quiet(third);
    const stock = w.db.prepare("SELECT stage, failed, against, placed FROM nc_reports WHERE record_id = ?").get(n.id) as { stage: string; failed: string; against: string; placed: string };
    expect(stock.failed).toContain("fainted");
    editReport(w.db, w.controller, n.id, { ...stock, title: "Open foil at a pharmacy", ownRef: n.own_ref, foundAt: cairoMinute(h(0)), product: "Satocal", strength: "500 mg", maker: "", releaseNumber: "", links: "" }, "The strength was missing.", h(5));
    quiet(third);
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("RP-02 AC-07 whoever sent it, Quality and the Inspector read it, Pharmacovigilance when it was asked, and whoever follows the record it became", async () => {
    const w = await makeWorld();
    grantRole(w.db, w.admin, w.reviewer.id, "qppv", "The Qualified Person for Pharmacovigilance.");
    const pv = w.fresh(w.reviewer);
    const [plain, harmed] = [send(w, w.rep), send(w, w.rep, { words: "A patient was dizzy.", harm: "yes", phone: "0100 555 0199" })];
    const reads = (p: Report) => [w.rep, w.rep2, w.dm, w.author, pv, w.controller, w.approver, w.admin, w.inspector].filter((u) => seenReport(w.db, u, p.number)).map((u) => u.hr_id);
    expect(reads(plain)).toEqual(["T-08", "T-03", "T-04", "T-01", "T-10"]);
    expect(reads(harmed)).toEqual(["T-08", "T-05", "T-03", "T-04", "T-01", "T-10"]);
    // Somebody who is not in Quality follows the complaint it became: they read the report, and whom to call, for they answer that person.
    const c = sort(w, harmed, { ownerId: w.author.id, safety: "harm" })!;
    expect(reads(harmed)).toEqual(["T-08", "T-06", "T-05", "T-03", "T-04", "T-01", "T-10"]);
    expect([w.rep, pv, w.controller, w.inspector, w.author, w.dm].map((u) => readsContact(w.db, u, harmed))).toEqual([true, true, true, true, true, false]);
    // One of its team works on the product: they read the complaint, and neither whom to call nor what happened to the person.
    joinTeam(w.db, w.controller, c.id, "regulatory", w.rep2.id, h(2));
    expect(reads(harmed)).toContain("T-09");
    expect(readsContact(w.db, w.rep2, harmed)).toBe(false);
    const line = complaintLine(w.db, getRecord(w.db, c.id)!, h(2));
    expect([w.rep, pv, w.controller, w.inspector, w.author, w.rep2].map((u) => readsPerson(u, line))).toEqual([true, true, true, true, true, false]);
    joinTeam(w.db, w.controller, c.id, "pv", w.rep2.id, h(2));
    expect(readsPerson(w.rep2, complaintLine(w.db, getRecord(w.db, c.id)!, h(2)))).toBe(true);
    // Whoever left reads nothing.
    w.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(w.rep.id);
    expect(seenReport(w.db, w.fresh(w.rep), plain.number)).toBeNull();
    expect(() => addToReport(w.db, w.rep2, plain.number, { words: "I saw it too.", harm: false, sure: false, photo: null }, h(1))).toThrow("That report is not in your list.");
  });

  it("RP-02 RP-03 AC-07 a question to Pharmacovigilance says its number to whoever may read it only, and a session that ended keeps what the person wrote on the page", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep, { words: "A patient was dizzy.", harm: "yes" });
    const { generateMetadata } = await import("../app/(app)/safety/[id]/page.tsx");
    const title = async (user: User | null) => {
      Object.assign(signedIn, { store: w.db, user });
      return (await generateMetadata({ params: Promise.resolve({ id: String(questionOnReport(w.db, p.id)!.id) }) })).title;
    };
    expect([await title(w.controller), await title(w.rep2), await title(null)]).toEqual([`Safety question ${p.number}`, "Safety question", "Safety question"]);
    const { addToReportAction, sendReportAction } = await import("../app/(app)/report/actions.ts");
    signedIn.user = null;
    // An answer, never a move to the sign-in page: that would take the words with it.
    expect([await addToReportAction(p.number, new FormData()), await sendReportAction(new FormData())]).toEqual([{ kind: "signin" }, { kind: "signin" }]);
  });

  it("RP-02 AC-06 a photo opens only for a person who reads its report, and never as anything but a picture", async () => {
    const w = await makeWorld();
    const { GET } = await import("../app/files/report/[sha]/route.ts");
    const [first, later, other] = [photo(w), photo(w, "second.jpg"), photo(w, "of nothing.jpg")];
    const p = send(w, w.rep, { photo: first });
    addToReport(w.db, w.rep, p.number, { words: "Here is the second side.", harm: false, sure: false, photo: later }, h(1));
    Object.assign(signedIn, { store: w.db, dir: w.dataDir });
    const ask = async (u: User | null, sha: string) => {
      signedIn.user = u;
      return GET(new Request(`http://localhost/files/report/${sha}`), { params: Promise.resolve({ sha }) });
    };
    for (const sha of [first.sha256, later.sha256]) {
      for (const u of [w.rep, w.controller, w.inspector]) expect((await ask(u, sha)).status, u.name).toBe(200);
      for (const u of [w.rep2, w.dm]) expect((await ask(u, sha)).status, u.name).toBe(404);
    }
    const shown = await ask(w.rep, first.sha256);
    expect([shown.headers.get("Content-Type"), shown.headers.get("Cache-Control"), shown.headers.get("X-Content-Type-Options")]).toEqual(["image/jpeg", "no-store", "nosniff"]);
    // A file that no report holds, and a name that is not a fingerprint, are not there for anybody.
    for (const sha of [other.sha256, "../../secret", "%"]) expect((await ask(w.controller, sha)).status, sha).toBe(404);
    expect(photoOf(w.db, w.rep2, first.sha256)).toBeNull();
    expect((await ask(null, first.sha256)).status).toBe(303);
  });
});

describe("what a person remembers later (RP-03)", () => {
  it("RP-03 it stands under the report with its time, the report stays as it was, and a poor line adds it once", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep);
    const add = (over: Partial<Parameters<typeof addToReport>[3]> = {}, at = h(1), user = w.rep) => addToReport(w.db, user, p.number, { words: "It was two blisters.", harm: false, sure: false, photo: null, ...over }, at);
    expect(add()).toEqual({ kind: "added" });
    expect(add({}, h(1.1))).toEqual({ kind: "added" });
    expect(notesOf(w.db, p.id)).toMatchObject([{ no: 1, words: "It was two blisters.", harm: 0, by: "Ahmed Samir", at: h(1) }]);
    expect(reportByNumber(w.db, p.number)).toEqual(p);
    // The same words with a photo they did not have before is not the same addition.
    add({ photo: photo(w, "after.jpg") }, h(1.1));
    // Hours later it is another thing to say, though the words are the same.
    add({}, h(5));
    expect(notesOf(w.db, p.id).map((n) => !!n.photo_sha256)).toEqual([false, true, false]);
    // Quality adds what it hears; nobody else does.
    add({ words: "The pharmacist called: one more." }, h(6), w.controller);
    expect(notesOf(w.db, p.id).at(-1)).toMatchObject({ no: 4, by: "Mona Adel" });
    expect([w.rep, w.controller, w.approver, w.rep2, w.inspector].map((u) => mayAdd(u, p))).toEqual([true, true, true, false, false]);
    expect(() => add({}, h(7), w.inspector)).toThrow("Whoever sent the report adds to it, and Quality does.");
    expect(() => add({ words: " " }, h(7))).toThrow("Please write what you want to add.");
  });

  it("RP-03 RP-05 harm that is remembered later asks Pharmacovigilance in that moment, and tells whoever follows the record", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep);
    const record = sort(w, p)!;
    expect(questionOnReport(w.db, p.id)).toBeNull();
    const note = { words: "The patient had an allergic reaction.", harm: false, sure: false, photo: null };
    expect(addToReport(w.db, w.rep, p.number, note, h(5))).toEqual({ kind: "ask", word: "allergic" });
    expect(notesOf(w.db, p.id)).toEqual([]);
    expect(addToReport(w.db, w.rep, p.number, { ...note, harm: true }, h(5))).toEqual({ kind: "added" });
    expect(questionOnReport(w.db, p.id)).toMatchObject({ because: "note", asked_at: h(5), ref: p.number, complaint: record.number });
    expect(journalOfRecord(w.db, record.id)[0]).toMatchObject({ comment: `Ahmed Samir added to ${p.number}`, detail: "Somebody was unwell or hurt. Pharmacovigilance is asked. What they wrote is on the report." });
    // Whoever follows the record hears of each addition, and whoever wrote it does not.
    addToReport(w.db, w.controller, p.number, { words: "I called the pharmacy.", harm: false, sure: false, photo: null }, h(6));
    const heard = (u: User) => todo(w, u, TODAY, h(7)).filter((i) => i.key.startsWith("report-added")).map((i) => [i.group, i.detail, i.href]);
    expect(heard(w.controller)).toEqual([["notifications", `Ahmed Samir added to it, and it tells of harm. You follow ${record.number}`, `/report/${p.number}`]]);
    expect([heard(w.approver), heard(w.rep)]).toEqual([[], []]);
  });

  it("RP-04 what somebody adds while Quality reads the report is read before it is sorted", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep);
    addToReport(w.db, w.rep, p.number, { words: "One who took it is in hospital.", harm: true, sure: false, photo: null }, h(1));
    expect(() => sort(w, p, { way: "nonconformance", seen: 0 })).toThrow(`Somebody added to ${p.number} while you were reading it. It is on this page now. Read it, then sort it.`);
    expect([count(w, "qa_records"), count(w, "report_sorts")]).toEqual([0, 0]);
    expect(sort(w, p, { way: "nonconformance", seen: 1 })).not.toBeNull();
  });

  it("RP-03 RP-04 what is added after its record ended makes the report wait again, and it may become another record", async () => {
    const w = await makeWorld();
    const [p, other] = [send(w, w.rep), send(w, w.rep2)];
    const r = sort(w, p)!;
    sort(w, other, { way: "joined", joined: p.number, words: "" });
    const again = () => w.db.prepare("INSERT INTO report_sorts (report_id, no, way, words, by_id, at) VALUES (?, 2, 'answer', 'It is answered.', ?, ?)").run(p.id, w.controller.id, h(60));
    stripProtection(w.db, "qa_records");
    w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'It was one pack.' WHERE id = ?").run(h(48), addDays(TODAY, 2), w.approver.id, r.id);
    expect(waitingReports(w.db)).toEqual([]);
    expect(again).toThrow("This report already has its record.");
    // Nothing is kept with one that has ended: it would be told to nobody.
    const late = send(w, w.dm, {}, h(50));
    expect(notWith(w.db, late, reportByNumber(w.db, p.number)!)).toBe(`${r.number}, which ${p.number} became, has ended. Sort ${late.number} on its own.`);
    expect(() => sort(w, late, { way: "joined", joined: p.number, words: "" }, h(51))).toThrow("has ended");
    sort(w, late, { way: "answer", words: "It is one pack only." }, h(51));

    addToReport(w.db, w.rep, p.number, { words: "Two more packs are open.", harm: false, sure: false, photo: null }, h(52));
    // The one that is kept with it goes its way again.
    expect(waitingReports(w.db).map((x) => x.number)).toEqual([p.number]);
    expect(standingOf(w.db, other)).toMatchObject({ waiting: true, with: { number: p.number } });
    const day = addDays(TODAY, 2);
    expect([w.approver, w.controller].flatMap((u) => todo(w, u, day, h(53))).find((i) => i.key.startsWith("report-sort") && i.group === "incoming")).toMatchObject({ detail: `${r.number} has ended, and Ahmed Samir added to it since. Read it again`, since: h(52) });
    const n = sort(w, p, { way: "nonconformance" }, h(54))!;
    expect(sortsOf(w.db, p.id).map((s) => [s.no, s.record, s.state])).toEqual([[1, r.number, "closed"], [2, n.number, n.state]]);
    expect(() => sort(w, p, {}, h(55))).toThrow("is already sorted");
  });

  it("RP-03 RP-04 harm that an addition tells of counts as the first answer would have, and the first answer stays to be read", async () => {
    const w = await makeWorld();
    const [first, p] = [send(w, w.rep, { words: "The carton is torn." }), send(w, w.rep, { words: "The case of samples stood in the sun." }, h(0.5))];
    expect([p.harm, p.harmed, harmSaid(p).en]).toEqual(["no", "no", "Nobody was unwell or hurt"]);
    addToReport(w.db, w.rep, p.number, { words: "One who took it has a rash.", harm: true, sure: false, photo: null }, h(1));
    const now = reportByNumber(w.db, p.number)!;
    expect([now.harm, now.harmed]).toEqual(["no", "yes"]);
    expect([harmSaid(now).en, harmSaid(now).ar]).toEqual(["Somebody was unwell or hurt, as an addition tells. The first answer was no", "تعب أحد أو أصابه ضرر، كما ورد في إضافة. وكانت الإجابة الأولى: لا"]);
    // Before the rest, looking like a complaint, and never sorted as no harm.
    expect(waitingReports(w.db).map((r) => r.number)).toEqual([p.number, first.number]);
    expect(todo(w, w.approver).find((i) => i.key === `report-sort:${p.id}:0`)).toMatchObject({ first: 0 });
    expect([suggested(now), safetyFrom(now)]).toEqual([{ way: "complaint", why: "somebody may have been hurt" }, "harm"]);
    expect(() => sort(w, now)).toThrow("The report says somebody was unwell or hurt, so the complaint says what kind of harm.");
    // Nor is it kept under a report that Pharmacovigilance never heard of, where it could end as if nobody was hurt.
    const joined = { way: "joined", words: "" };
    expect(() => sort(w, now, { ...joined, joined: first.number })).toThrow(`${p.number} tells of harm, and Pharmacovigilance was never asked about ${first.number}. Sort ${p.number} on its own.`);
    addToReport(w.db, w.rep, first.number, { words: "The one who opened it cut a finger.", harm: true, sure: false, photo: null }, h(1.5));
    expect(sort(w, now, { ...joined, joined: first.number })).toBeNull();
    // Somebody who was not sure, and is now.
    const unsure = send(w, w.rep2, { words: "She felt strange.", harm: "unsure" });
    addToReport(w.db, w.rep2, unsure.number, { words: "She was sick all night.", harm: true, sure: false, photo: null }, h(1));
    expect(harmSaid(reportByNumber(w.db, unsure.number)!).en).toBe("Somebody was unwell or hurt, as an addition tells. The first answer was not sure");
  });
});

describe("Quality sorts it, and nothing is typed a second time (RP-04)", () => {
  it("RP-04 CP-01 a complaint opens itself with the words, the hour and the person of the report", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep, { photo: photo(w), happenedOn: addDays(TODAY, -1) });
    addToReport(w.db, w.rep, p.number, { words: "It was two blisters.", harm: false, sure: false, photo: photo(w, "two.jpg") }, h(1));
    const r = sort(w, p, {}, h(30))!;
    expect(r).toMatchObject({ kind: "complaint", number: "CMP-2026-001", state: "classify", title: "Open foil of a blister", opened_by: w.rep.id, opened_on: TODAY, owner_id: w.controller.id, own_ref: p.number });
    expect(r.details).toBe(`${SAID}\n\nAdded by Ahmed Samir, 14 Dec 2026, 11:00 Cairo time: It was two blisters.`);
    // The clocks of the complaint run from the moment it was sent, however long it waited to be sorted.
    expect(complaintOf(w.db, r.id)).toMatchObject({ received_at: h(0), passed_at: h(0), receiver: "Ahmed Samir", channel: "report", from_kind: "pharmacy", product: "Satocal", batch: "2611A", found: "13 Dec 2026, A pharmacy in Giza", safety: "none", sample: "coming", urgent: 0, logged_at: h(30) });
    // The photos are evidence of the record, each once, and the journal says who sorted it, and why.
    expect(evidenceOf(w.db, r.id).map((e) => e.title).sort()).toEqual([`${p.number}, photo 1`, `${p.number}, photo 2`]);
    expect(journalOfRecord(w.db, r.id).find((e) => e.comment === `Sorted from ${p.number}`)).toMatchObject({ by_name: "Mona Adel", detail: "Ahmed Samir reported it, 14 Dec 2026, 10:00 Cairo time. Major: An open foil can let damp in." });
    expect(sortsOf(w.db, p.id)).toMatchObject([{ no: 1, way: "complaint", level: "major", record: r.number, by: "Mona Adel", at: h(30) }]);
    expect(levelOf(w.db, r.id)).toEqual({ level: "major", words: "An open foil can let damp in.", report: p.number });
    expect(CLASS_OF[levelOf(w.db, r.id)!.level]).toEqual({ complaint: "moderate", deviation: "major" });
    expect(verifyChain(w.db).ok).toBe(true);
  });

  it("RP-04 DV-01 RL-09 a deviation and a non-conformance open the same way, and what nobody asked is written as not said", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep, { words: "The fridge stood open for an hour.", happenedOn: addDays(TODAY, -1) });
    const d = sort(w, p, { way: "deviation", title: "The fridge was left open", type: "excursion", lasted: "1 hour", highest: "12", lowest: "9", condition: "Store at 2 to 8 °C.", hold: "held", holdNote: "The quarantine area, 3 packs", against: "QAS015, step 4" })!;
    expect(d).toMatchObject({ kind: "deviation", number: "DEV-2026-001", state: "classify", opened_by: w.rep.id, owner_id: w.controller.id, details: "The fridge stood open for an hour." });
    const line = deviationOf(w.db, d.id)!;
    expect(line).toMatchObject({ planned: 0, found_at: h(0), happened_on: addDays(TODAY, -1), finder: "Ahmed Samir", immediate: "Not said in the report.", against: "QAS015, step 4", lasted: "1 hour" });
    expect(w.db.prepare("SELECT product, batch, hold, hold_note, hold_by FROM dv_batches WHERE record_id = ?").all(d.id)).toEqual([{ product: "Satocal", batch: "2611A", hold: "held", hold_note: "The quarantine area, 3 packs", hold_by: w.controller.id }]);
    const q = send(w, w.rep2, { words: "Three packs of the delivery are crushed." });
    const n = sort(w, q, { way: "nonconformance", title: "Three crushed packs", against: "No damaged pack is sold" })!;
    expect(n).toMatchObject({ kind: "nonconformance", number: "NCR-2026-001", opened_by: w.rep2.id });
    expect(w.db.prepare("SELECT batch, quantity, unit FROM nc_lines WHERE record_id = ?").all(n.id)).toEqual([{ batch: "2611A", quantity: 3, unit: "packs" }]);
    // Stock and a deviation are followed by a person of Quality; a complaint may be followed by anybody who can.
    const third = send(w, w.dm, { words: "Two cartons are wet." });
    expect(() => sort(w, third, { way: "nonconformance", ownerId: w.author.id })).toThrow("Dina Lotfy is not in Quality. A deviation and stock are followed by a person of Quality.");
    expect(waitingReports(w.db).map((r) => r.number)).toEqual([third.number]);
  });

  it("RP-04 AC-07 only Quality sorts, every answer is asked for, and a report is one record until that record is withdrawn", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep);
    for (const u of [w.rep, w.reviewer, w.dm, w.inspector]) expect(() => sort(w, p, {}, h(1), u), u.name).toThrow("Your role does not allow this.");
    expect(() => sort(w, p, { way: "capa" })).toThrow("Please choose what it is.");
    expect(() => sort(w, p, { level: "" })).toThrow("Please choose how serious it is.");
    expect(() => sort(w, p, { level: "minor", words: "" })).toThrow("Please write why, in one line. An inspector asks.");
    expect(() => sort(w, p, { title: "" })).toThrow("Please give a title.");
    // A refusal in the middle leaves nothing behind: no record, no number, no line.
    expect([count(w, "qa_records"), count(w, "report_sorts")]).toEqual([0, 0]);
    const r = sort(w, p)!;
    expect(() => sort(w, p)).toThrow(`${p.number} is already sorted.`);
    // The database holds the same rule for whatever code writes the line.
    expect(() => w.db.prepare("INSERT INTO report_sorts (report_id, no, way, words, by_id, at) VALUES (?, 2, 'answer', 'It is answered.', ?, ?)").run(p.id, w.controller.id, h(3))).toThrow("This report already has its record.");
    withdrawComplaint(w.db, w.approver, r.id, "It was a deviation of our own store.", h(4));
    expect(standingOf(w.db, p)).toMatchObject({ waiting: true, record: null });
    expect(todo(w, w.approver).concat(todo(w, w.controller)).find((i) => i.key.startsWith("report-sort"))).toMatchObject({ detail: `${r.number} was withdrawn, so this report waits again`, since: h(4) });
    const d = sort(w, p, { way: "deviation" }, h(5))!;
    expect(sortsOf(w.db, p.id).map((s) => [s.no, s.record, s.state])).toEqual([[1, r.number, "withdrawn"], [2, d.number, "classify"]]);
    withdrawDeviation(w.db, w.approver, d.id, "It was answered on the phone.", h(6));
    sort(w, p, { way: "answer", words: "The pack is collected tomorrow." }, h(7));
    expect(stateOf(standingOf(w.db, p))).toBe("answered");
  });

  it("RP-04 RP-05 harm is never sorted away, and what is critical asks Pharmacovigilance whatever it is", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep, { words: "A patient fell after a tablet.", harm: "yes", who: "A man of sixty", phone: "0100 555 0199" });
    expect(() => sort(w, p)).toThrow("The report says somebody was unwell or hurt, so the complaint says what kind of harm.");
    const r = sort(w, p, { safety: "harm", level: "critical" })!;
    expect(complaintOf(w.db, r.id)).toMatchObject({ safety: "harm", safety_detail: `A man of sixty (${p.number})`, from_contact: "0100 555 0199", urgent: 1 });
    // One that said nobody was hurt: a harm Quality reads in it is asked about, and so is anything critical.
    const [a, b, c] = ["The syrup did not work for her.", "The leaflet of another product is in the pack.", "A carton is torn."].map((words) => send(w, w.rep2, { words }));
    sort(w, a, { safety: "no_effect" });
    sort(w, b, { way: "nonconformance", level: "critical" });
    sort(w, c, { way: "nonconformance", level: "minor" });
    expect([a, b, c].map((x) => questionOnReport(w.db, x.id)?.because ?? null)).toEqual(["sorting", "sorting", null]);
    expect(count(w, "safety_questions")).toBe(3);
  });

  it("RP-04 RP-07 an answer ends it, a report on the same thing is kept with the earlier one and goes its way, and either waits again when somebody adds to it", async () => {
    const w = await makeWorld();
    const [first, second, third] = [w.rep, w.rep2, w.dm].map((u) => send(w, u, { photo: u === w.rep2 ? photo(w) : null }));
    const r = sort(w, first)!;
    const join = (p: Report, joined: string, at = h(3), words = "") => sort(w, p, { way: "joined", joined, words }, at);
    expect(() => join(second, "")).toThrow("Please choose the earlier report it is the same as.");
    expect(() => join(second, second.number)).toThrow("Please choose the earlier report it is the same as.");
    expect(() => join(second, third.number)).toThrow(`${third.number} came later. Keep that one with ${second.number}.`);
    expect(join(second, first.number)?.id).toBe(r.id);
    expect(() => join(third, second.number)).toThrow(`${second.number} is itself kept with an earlier report. Choose that one.`);
    expect(sortsOf(w.db, second.id)).toMatchObject([{ way: "joined", joined: first.number, words: `The same as ${first.number}.`, record: null }]);
    // Nothing new was opened; the record says that another person saw it, with their photo.
    expect(count(w, "qa_records")).toBe(1);
    expect(journalOfRecord(w.db, r.id)[0]).toMatchObject({ comment: `${second.number} is kept with it`, detail: "Rania Fathy reported the same, 14 Dec 2026, 10:00 Cairo time." });
    expect(evidenceOf(w.db, r.id).map((e) => e.title)).toEqual([`${second.number}, photo 1`]);
    expect(reportsOfRecord(w.db, r.id).map((p) => p.number)).toEqual([first.number, second.number]);
    // It goes the way of the earlier one: whoever sent it sees the record's state, and hears when it waits again.
    expect(standingOf(w.db, second)).toMatchObject({ waiting: false, record: { id: r.id }, with: { number: first.number } });
    // A report others are kept with is not itself kept with another.
    const [fourth, fifth] = [send(w, w.rep, { words: "One more blister." }, h(4)), send(w, w.rep2, { words: "One more blister." }, h(4))];
    sort(w, fourth, { way: "answer", words: "It is one pack only." }, h(5));
    join(fifth, fourth.number, h(5));
    addToReport(w.db, w.rep, fourth.number, { words: "There is another.", harm: false, sure: false, photo: null }, h(6));
    expect(() => join(fourth, first.number, h(7))).toThrow(`Other reports are kept with ${fourth.number}, so it is sorted on its own.`);
    // Answered, and somebody added to it: it is read again, and the lists say why.
    expect(waitingReports(w.db).map((p) => p.number)).toEqual([third.number, fourth.number]);
    expect([...todo(w, w.controller, TODAY, h(8)), ...todo(w, w.approver, TODAY, h(8))].find((i) => i.key === `report-sort:${fourth.id}:1` && i.group === "incoming")?.detail).toBe("Ahmed Samir added to it after it was answered. Read it again");
  });

  it("RP-04 RP-03 a record that is opened after a report was kept with its own says so, has its photo, and never says nobody was harmed when that one tells of harm", async () => {
    const w = await makeWorld();
    const first = send(w, w.rep, { harm: "unsure" });
    const second = send(w, w.rep2, { harm: "yes", words: "She was sick all night.", photo: photo(w) });
    sort(w, second, { way: "joined", joined: first.number, words: "" });
    expect(() => sort(w, first, { safety: "none" })).toThrow(`${second.number}, which is kept with it, says somebody was unwell or hurt, so the complaint says what kind of harm.`);
    const r = sort(w, first, { safety: "harm" })!;
    expect(journalOfRecord(w.db, r.id).some((x) => x.comment === `${second.number} is kept with it`)).toBe(true);
    expect(evidenceOf(w.db, r.id).map((e) => e.title)).toEqual([`${second.number}, photo 1`]);
  });

  it("RP-04 what stands near it is before whoever sorts: earlier reports on the batch and the product, the records that name them, and what it looks like", async () => {
    const w = await makeWorld();
    const old = send(w, w.rep, { words: "An old one.", batch: "2611A" }, h(-24 * 370));
    const [batch, product, other] = [send(w, w.rep, { words: "The foil is open.", product: "Another name" }, h(-48)), send(w, w.rep, { words: "The box is torn.", batch: "2610B" }, h(-24)), send(w, w.rep, { words: "Something else.", product: "Satodine", batch: "X1" }, h(-24))];
    const p = send(w, w.rep2, { batch: "2611a", product: "SATOCAL" });
    // The same batch before the same product, and nothing older than a year or on something else.
    expect(reportsNear(w.db, p, TODAY).map((r) => r.number)).toEqual([batch.number, product.number]);
    expect([old, other].map((r) => reportsNear(w.db, p, TODAY).some((x) => x.id === r.id))).toEqual([false, false]);
    expect(reportsNear(w.db, send(w, w.rep, { words: "The door of the store.", noProduct: true }), TODAY)).toEqual([]);
    const r = sort(w, batch, { batch: "2611A" }, h(1))!;
    expect(recordsNear(w.db, p)).toMatchObject([{ number: r.number, open: true, href: `/navigator/complaints/${r.number}` }]);
    const looks = (harm: Report["harm"], words: string, name = "Satocal") => suggested({ harmed: harm, words, product: name }).way;
    expect([looks("yes", "It fell."), looks("no", "A pharmacy called."), looks("no", "اتصل بي طبيب"), looks("no", "Two packs are crushed."), looks("no", "The door was left open.", "")]).toEqual(["complaint", "complaint", "complaint", "nonconformance", "deviation"]);
    // Everything they wrote goes into the record; what does not fit is said to be on the report, never cut in silence.
    expect(wordsOf(w.db, { ...p, words: "x".repeat(6000) })).toMatch(new RegExp(`x\\n\\nThe rest is on ${p.number}\\.$`));
    expect(wordsOf(w.db, { ...p, words: "x".repeat(6000) })).toHaveLength(5000);
    expect(["A strip was empty", "Is it safe?", "هل هو آمن؟", "A long one…"].map(withStop)).toEqual(["A strip was empty.", "Is it safe?", "هل هو آمن؟", "A long one…"]);
    expect([titleOf({ words: "One line.\nAnother." }), titleOf({ words: `${"word ".repeat(30)}` }).length <= 101]).toEqual(["One line.", true]);
  });

  it("RP-04 GEN-14 a report waits with one person of Quality until the end of the working day, harm before the rest", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep);
    const friday = send(w, w.rep2, { words: "The carton is torn." }, "2026-12-18T09:00:00.000Z");
    const line = (u: User, x: Report, day = TODAY) => todo(w, u, day).find((i) => i.key === `report-sort:${x.id}:0`);
    // Two may do it, and one has it: a Quality Approver first, and the other reads who.
    expect(line(w.approver, p)).toMatchObject({ group: "incoming", module: "Reports", due: TODAY, href: `/report/${p.number}/sort`, detail: "From Ahmed Samir. Say what it is, how serious, and who follows it", first: 2 });
    expect(line(w.controller, p)).toMatchObject({ group: "outgoing", with: { name: "Youssef Kamal" } });
    expect(line(w.approver, friday, "2026-12-18")!.due).toBe("2026-12-20");
    for (const u of [w.rep, w.inspector, w.reviewer]) expect(line(u, p), u.name).toBeUndefined();
    send(w, w.rep, { words: "A patient was dizzy.", harm: "unsure" }, h(1));
    expect(waitingReports(w.db).map((r) => r.number)).toEqual(["RPT-2026-003", "RPT-2026-001", "RPT-2026-002"]);
    expect(wrongHands(w.db, TODAY)).toEqual([]);
    expect(allReports(w.db, { view: "waiting" })).toHaveLength(3);
    expect(allReports(w.db, { view: "all", q: "torn" }).map((s) => s.report.number)).toEqual([friday.number]);
    expect(allReports(w.db, { view: "all", q: "%" })).toEqual([]);
  });
});

describe("whoever reported it reads what became of it (RP-07)", () => {
  it("RP-07 GEN-06 Home says who has it now, in one line by the report's own number, and tells them each time it moves", async () => {
    const w = await makeWorld();
    const p = send(w, w.rep);
    const mine = (day = TODAY) => reportedBy(w.db, w.fresh(w.rep), day);
    const news = (day = TODAY) => todo(w, w.rep, day).filter((i) => i.group === "notifications" && i.module === "Reports").map((i) => i.detail);
    expect(mine()).toMatchObject([{ number: p.number, title: SAID, open: true, state: "Quality is reading it", who: "Youssef Kamal", href: `/report/${p.number}` }]);
    expect(news()).toEqual([]);
    const r = sort(w, p)!;
    // The complaint is Quality's: it is not a second line of theirs, though they are the one who opened it.
    expect(getRecord(w.db, r.id)!.opened_by).toBe(w.rep.id);
    expect(mine()).toMatchObject([{ number: p.number, open: true, state: "Somebody is looking into it", who: "Mona Adel" }]);
    expect(news()).toEqual(["Mona Adel is looking into it"]);
    // How a complaint is closed is tested with complaints; here only that it was.
    stripProtection(w.db);
    w.db.prepare("UPDATE qa_records SET state = 'closed', closed_at = ?, closed_on = ?, closed_by = ?, conclusion = 'It was one pack.' WHERE id = ?").run(h(48), addDays(TODAY, 2), w.approver.id, r.id);
    expect(mine(addDays(TODAY, 2))).toMatchObject([{ number: p.number, open: false, state: "Finished", ended: addDays(TODAY, 2) }]);
    expect(news(addDays(TODAY, 2))).toEqual(["Finished. Thank you for telling us"]);
    expect(todo(w, w.rep, addDays(TODAY, 2)).filter((i) => i.key.startsWith("qa-ended:"))).toEqual([]);
    // A month on, it leaves Home; the report itself stays.
    expect(mine(addDays(TODAY, 40))).toEqual([]);
    expect(seenReport(w.db, w.rep, p.number)).not.toBeNull();
    // An answer is read on the report, and nobody is told of what they did themselves.
    const q = send(w, w.rep, { words: "Whom does a pharmacy call?", noProduct: true });
    sort(w, q, { way: "answer", words: "The distributor collects them every month." }, h(3));
    expect(mine().find((x) => x.number === q.number)).toMatchObject({ open: false, state: "Answered" });
    expect(news()).toContain("Quality answered it. Read the answer");
    const own = send(w, w.controller, { words: "I saw a wet carton." });
    sort(w, own, { way: "answer", words: "It is dry inside." });
    expect(todo(w, w.controller).filter((i) => i.key.startsWith("report-sorted"))).toEqual([]);
    // One that is kept with an earlier report hears each time that one goes somewhere: answered, and then a complaint.
    const early = send(w, w.dm, { words: "A strip was empty." });
    const twin = send(w, w.rep, { words: "A strip had no tablets." });
    sort(w, twin, { way: "joined", joined: early.number, words: "" }, h(3));
    const told = (at: string) => todo(w, w.rep, TODAY, at).filter((i) => i.key.startsWith("report-sorted") && i.href.endsWith(twin.number));
    expect(told(h(3.1))).toEqual([]);
    sort(w, early, { way: "answer", words: "It is one strip only." }, h(3.2));
    const first = told(h(3.3));
    expect(first.map((i) => i.detail)).toEqual(["Quality answered it. Read the answer"]);
    addToReport(w.db, w.dm, early.number, { words: "There is a second strip.", harm: false, sure: false, photo: null }, h(3.5));
    sort(w, early, {}, h(4));
    expect(told(h(5)).map((i) => [i.detail, i.key === first[0].key])).toEqual([["Mona Adel is looking into it", false]]);
    // Arabic words beside a number on an English page keep their own order, to their full stop.
    const said = send(w, w.rep, { words: "الكرتونة وصلت مفتوحة." });
    expect(todo(w, w.controller).find((i) => i.title.startsWith(said.number))?.title).toBe(`${said.number} \u2068الكرتونة وصلت مفتوحة.\u2069`);
  });
});
