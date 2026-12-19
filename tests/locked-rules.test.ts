import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dvLine } from "../src/lib/deviation.ts";
import { classify, extendDue, openDeviation, type ClassInput, type DeviationInput } from "../src/lib/deviation-work.ts";
import { assessReport, openReport, saveStock, type ReportInput } from "../src/lib/nonconformance-work.ts";
import { ncLine } from "../src/lib/nonconformance.ts";
import { getRecord } from "../src/lib/quality-record.ts";
import { joinTeam, leaveTeam } from "../src/lib/quality-steps.ts";
import { openRecall, type RecallInput } from "../src/lib/recall-work.ts";
import { checkReceipt, openRelease, type ReleaseInput } from "../src/lib/release-work.ts";
import { RECEIPT_KEYS, releaseLine } from "../src/lib/release.ts";
import { openDb } from "../src/lib/store/db.ts";
import { DEVIATION_RULES } from "../src/lib/store/deviation-schema.ts";
import { RECALL_RULES } from "../src/lib/store/recall-schema.ts";
import { RELEASE_RULES } from "../src/lib/store/release-schema.ts";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION, TRAINING_SUPERSEDED_LOCKED } from "../src/lib/store/schema.ts";
import { addHours, cairoMinute } from "../src/lib/time.ts";
import { addToMatrix, completeByQuality, getTraining, supersedeOpenTraining, trainingOf } from "../src/lib/training.ts";
import { beforeSchema21, effectiveDocument, makeWorld, shapeOf, TODAY, type World } from "./helpers.ts";

/** 10:00 on Monday 14 December 2026 in Cairo. Every time below is so many hours after it. */
const T0 = "2026-12-14T08:00:00.000Z";
const h = (hours: number) => addHours(T0, hours);
const typed = (hours: number) => cairoMinute(h(hours));

const triggerOf = (rules: string, name: string) => {
  const m = new RegExp(`CREATE TRIGGER ${name}\\b[\\s\\S]*?END;`).exec(rules);
  if (!m) throw new Error(`No trigger ${name}.`);
  return m[0];
};
/** The receipt lock as it was before 19: it compared the answers only, not who checked them. */
const RECEIPT_LOCKED_18 = `CREATE TRIGGER br_releases_receipt_locked BEFORE UPDATE OF receipt ON br_releases
WHEN OLD.receipt_at IS NOT NULL AND NEW.receipt IS NOT OLD.receipt
BEGIN SELECT RAISE(ABORT, 'The receipt was checked, so its check is never rewritten.'); END;`;

/** The due date an extension starts from, as it was before 19: from the last class only. */
const DUE_FROM_19 = "CASE WHEN EXISTS (SELECT 1 FROM dv_classes c WHERE c.record_id = NEW.record_id AND c.class <> 'minor') THEN '+30 days' ELSE '+15 days' END";
const DUE_FROM_18 = "CASE (SELECT c.class FROM dv_classes c WHERE c.record_id = NEW.record_id ORDER BY c.no DESC LIMIT 1) WHEN 'minor' THEN '+15 days' ELSE '+30 days' END";

/** The schema as it was before 19: the locks of the minor findings were not there, or were looser. */
function beforeSchema19(sql: string): string {
  const out = beforeSchema21(sql)
    .replace(TRAINING_SUPERSEDED_LOCKED, "")
    .replace(triggerOf(RELEASE_RULES, "br_releases_receipt_locked"), () => RECEIPT_LOCKED_18)
    .replace(triggerOf(RELEASE_RULES, "nc_lines_assessed_locked"), "")
    .replace(triggerOf(RECALL_RULES, "rc_team_locked"), "")
    .replace(triggerOf(DEVIATION_RULES, "dv_extensions_before_due"), (t) => t.replace(DUE_FROM_19, DUE_FROM_18));
  if (["training_superseded_locked", "nc_lines_assessed_locked", "rc_team_locked", "receipt_by)", DUE_FROM_19].some((s) => out.includes(s))) throw new Error("beforeSchema19 left part of schema 19 behind.");
  return out;
}

// ── TR-10 ──

/** A Medical Representative's training on an Effective SOP, withdrawn because the issue was replaced. */
function supersededTraining(w: World) {
  const { document, issue } = effectiveDocument(w);
  addToMatrix(w.db, w.controller, w.rep.job_title, document.id, "Reps follow this SOP.", TODAY);
  const row = trainingOf(w.db, w.rep.id).find((t) => t.issue_id === issue.id)!;
  expect(row.status).toBe("open");
  supersedeOpenTraining(w.db, issue.id);
  expect(getTraining(w.db, row.id)!.status).toBe("superseded");
  return row.id;
}

describe("TR-10 a superseded training record is locked", () => {
  it("TR-10 a superseded training record is never set to done, nor changed in any other way, in the store", async () => {
    const w = await makeWorld();
    const id = supersededTraining(w);
    const was = getTraining(w.db, id);
    expect(() => completeByQuality(w.db, w.controller, id, TODAY, null, "Held.")).toThrow(/Only open training/);
    for (const sql of [
      "UPDATE training SET status = 'done', done_at = '2026-12-14T08:00:00.000Z', statement = 'I have read and understood it.' WHERE id = ?",
      "UPDATE training SET status = 'open' WHERE id = ?",
      "UPDATE training SET reason = 'Rewritten.' WHERE id = ?",
      "UPDATE training SET score = 100, passed = 1 WHERE id = ?",
    ]) expect(() => w.db.prepare(sql).run(id)).toThrow(/A superseded training record is never changed/);
    expect(getTraining(w.db, id)).toEqual(was);
  });
});

// ── RL-02 ──

const releaseInput = (w: World): ReleaseInput => ({
  product: "Satocal", strength: "500 mg", form: "Film-coated tablets", pack: "3 x 10", maker: "EGPI", batch: "2612A", quantity: "1200", unit: "packs", madeOn: "11/2026", expiry: "11/2028",
  arrivedAt: typed(0), deliveryRef: "DN 4471", ownerId: w.controller.id, number: "", ownRef: "",
});
const yes = () => Object.fromEntries(RECEIPT_KEYS.map((k) => [k, { answer: "yes", note: "" }]));

describe("RL-02 the receipt check is locked once it is made", () => {
  it("RL-02 once the receipt is checked, who checked it and when never change, in the store", async () => {
    const w = await makeWorld();
    const id = openRelease(w.db, w.rep, releaseInput(w), h(0));
    checkReceipt(w.db, w.rep, id, { answers: yes(), at: typed(1) }, h(1));
    const batch = () => releaseLine(w.db, getRecord(w.db, id)!, h(2)).batch;
    const was = batch();
    expect(was).toMatchObject({ receipt_by_id: w.rep.id, receipt_at: h(1) });
    expect(() => checkReceipt(w.db, w.rep, id, { answers: yes(), at: typed(2) }, h(2))).toThrow(/already checked/);
    // Whoever checked the receipt never decides on the batch (RL-05), so the name must hold.
    expect(() => w.db.prepare("UPDATE br_releases SET receipt_by = ? WHERE record_id = ?").run(w.rep2.id, id)).toThrow(/who made it and when, are never rewritten/);
    expect(() => w.db.prepare("UPDATE br_releases SET receipt = '{}' WHERE record_id = ?").run(id)).toThrow(/never rewritten/);
    expect(() => w.db.prepare("UPDATE br_releases SET receipt_at = ?, receipt_by = ? WHERE record_id = ?").run(h(2), w.rep2.id, id)).toThrow(/never rewritten|checked once/);
    expect(batch()).toEqual(was);
  });
});

// ── RC-04 ──

const recallInput = (w: World): RecallInput => ({
  title: "Tablets that do not dissolve", details: "Twelve-month stability: 61 per cent dissolved against a limit of 80.", touches: "", department: "QA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
  type: "voluntary", source: "stability", sourceRef: "Stability report 12 of 2026", foundOn: TODAY, product: "Satocal", strength: "500 mg", form: "Tablet", pack: "30 tablets", maker: "Delta Pharma", letterRef: "", letterAt: "", startedAt: "", number: "",
  class: "", level: "", tellHours: "", doneDays: "",
});
const member = (w: World, id: number) => w.db.prepare("SELECT * FROM rc_team WHERE record_id = ? ORDER BY id DESC LIMIT 1").get(id) as { id: number; removed_at: string | null };

describe("RC-04 a member of a team only leaves it", () => {
  it("RC-04 a member's person, part, record and joining time never change, and a member leaves once, in the store", async () => {
    const w = await makeWorld();
    const id = openRecall(w.db, w.controller, recallInput(w), T0);
    joinTeam(w.db, w.dm, id, "store", w.rep.id, T0);
    const m = member(w, id);
    const other = openRecall(w.db, w.controller, { ...recallInput(w), title: "Another recall" }, T0);
    const refused = /A member of the team only leaves it, and stays in sight/;
    // Each change is tried alone, and also hidden behind the member leaving at the same moment.
    for (const [column, value] of [["user_id", w.rep2.id], ["part", "pv"], ["record_id", other], ["added_at", h(5)], ["id", 999]] as const) {
      expect(() => w.db.prepare(`UPDATE rc_team SET ${column} = ? WHERE id = ?`).run(value, m.id), column).toThrow(refused);
      expect(() => w.db.prepare(`UPDATE rc_team SET ${column} = ?, removed_at = ? WHERE id = ?`).run(value, h(1), m.id), `${column} on leaving`).toThrow(refused);
    }
    expect(() => w.db.prepare("UPDATE rc_team SET removed_at = NULL WHERE id = ?").run(m.id)).toThrow(refused);
    // Leaving the team is the one change, through the screen, and it is made once.
    leaveTeam(w.db, w.dm, id, m.id, "On leave this week.", h(1));
    expect(member(w, id).removed_at).toBe(h(1));
    expect(() => leaveTeam(w.db, w.dm, id, m.id, "Again.", h(2))).toThrow(/not in the team/);
    expect(() => w.db.prepare("UPDATE rc_team SET removed_at = ? WHERE id = ?").run(h(2), m.id)).toThrow(refused);
    expect(() => w.db.prepare("UPDATE rc_team SET removed_at = NULL WHERE id = ?").run(m.id)).toThrow(refused);
    expect(member(w, id).removed_at).toBe(h(1));
  });

  it("RC-04 RL-09 the same lock holds for the team of a non-conformance report", async () => {
    const w = await makeWorld();
    const id = report(w);
    joinTeam(w.db, w.controller, id, "store", w.rep2.id, h(1));
    const m = member(w, id);
    expect(() => w.db.prepare("UPDATE rc_team SET user_id = ?, removed_at = ? WHERE id = ?").run(w.dm.id, h(1), m.id)).toThrow(/only leaves it/);
    leaveTeam(w.db, w.controller, id, m.id, "Moved to another store.", h(2));
    expect(member(w, id).removed_at).toBe(h(2));
  });
});

// ── RL-10 ──

const ncInput = (w: World): ReportInput => ({
  stage: "storage", product: "Satocal", strength: "500 mg", maker: "EGPI", failed: "Twelve packs were crushed by a fallen pallet.", against: "Packaging", placed: "damaged", releaseNumber: "", links: "",
  foundAt: typed(0), title: "Crushed packs in the store", ownerId: w.controller.id, number: "", ownRef: "", issueId: null, stock: [{ batch: "2612A", quantity: "12", unit: "packs", expiry: "11/2028" }],
});
const report = (w: World) => openReport(w.db, w.rep, ncInput(w), h(0));
const stock = (w: World, id: number, hours: number) => ncLine(w.db, getRecord(w.db, id)!, h(hours)).stock;
const assess = (w: World, id: number, hours: number) => assessReport(w.db, w.approver, id, { risk: "None to patients: the packs never left the store.", others: "None: one pallet.", othersHeld: "no", told: "The store and Toll Manufacturing." }, h(hours));

describe("RL-10 the stock a report was assessed on is fixed", () => {
  it("RL-10 after the assessment a line is never corrected, through the screen or in the store; stock found later is still added", async () => {
    const w = await makeWorld();
    const id = report(w);
    const first = stock(w, id, 0)[0];
    // Before the assessment a line is corrected, with a reason.
    saveStock(w.db, w.rep, id, first.id, { batch: "2612A", quantity: "14", unit: "packs", expiry: "11/2028" }, "Recounted.", h(1));
    expect(stock(w, id, 1).map((l) => [l.batch, l.quantity])).toEqual([["2612A", 14]]);
    assess(w, id, 2);
    expect(() => saveStock(w.db, w.rep, id, first.id, { batch: "2612A", quantity: "20", unit: "packs", expiry: "11/2028" }, "Recounted again.", h(3))).toThrow(/assessed on this stock, so its line is never corrected/);
    expect(() => w.db.prepare("UPDATE nc_lines SET quantity = 20 WHERE id = ?").run(first.id)).toThrow(/The report was assessed on this stock, so the line is never rewritten/);
    expect(() => w.db.prepare("UPDATE nc_lines SET batch = '2612Z', expiry = '' WHERE id = ?").run(first.id)).toThrow(/never rewritten/);
    // Newly found stock is a line of its own, and is then fixed like the others.
    saveStock(w.db, w.rep, id, null, { batch: "2612B", quantity: "3", unit: "packs", expiry: "11/2028" }, "", h(3));
    const later = stock(w, id, 3);
    expect(later.map((l) => [l.batch, l.quantity])).toEqual([["2612A", 14], ["2612B", 3]]);
    expect(() => saveStock(w.db, w.rep, id, later[1].id, { batch: "2612B", quantity: "4", unit: "packs", expiry: "11/2028" }, "Recounted.", h(4))).toThrow(/never corrected/);
    expect(() => w.db.prepare("UPDATE nc_lines SET quantity = 4 WHERE id = ?").run(later[1].id)).toThrow(/never rewritten/);
    expect(stock(w, id, 4).map((l) => [l.batch, l.quantity])).toEqual([["2612A", 14], ["2612B", 3]]);
  });
});

// ── DV-08 ──

const dvInput = (w: World): DeviationInput => ({
  planned: false, title: "Store temperature above 25 °C overnight", details: "The data logger in the store read up to 29 °C between 01:00 and 05:00.", department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
  origin: "internal", type: "procedure", foundAt: typed(0), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The air conditioner was restarted and the stock checked.", registered: "no", maker: "", extRef: "",
  lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "",
  batches: [{ product: "Satocal", batch: "2612A", quantity: "40 packs", expiry: "11/2028" }],
});
const classInput = (w: World, over: Partial<ClassInput> = {}): ClassInput => ({
  class: "minor", reason: "No product left the store.", impact: "None: the stability data cover 30 °C.", others: "Only this store.", falsified: false, safety: false, authority: false, leadId: w.rep2.id, ...over,
});

describe("DV-08 an extension starts from the due date the deviation has", () => {
  it("DV-08 a class lowered from major to minor keeps its 30 days, and its extension starts from them, through the screen and in the store", async () => {
    const w = await makeWorld();
    const id = openDeviation(w.db, w.rep, dvInput(w), h(0));
    classify(w.db, w.approver, id, classInput(w, { class: "major" }), h(2));
    classify(w.db, w.approver, id, classInput(w, { class: "minor", reason: "The stability data cover the excursion after all." }), h(3));
    expect(dvLine(w.db, getRecord(w.db, id)!, h(4))).toMatchObject({ class: { class: "minor" }, dueOn: "2027-01-13" });
    // The store refuses an extension counted from the 15 days of a minor deviation.
    expect(() => w.db.prepare("INSERT INTO dv_extensions (record_id, no, from_due, to_due, reason, on_day, at, by_id) VALUES (?, 1, '2026-12-29', '2027-01-31', 'The stability study is long.', ?, ?, ?)").run(id, TODAY, h(4), w.approver.id))
      .toThrow(/A due date is extended by a Quality Approver who does not own the deviation, in writing, before it passes/);
    extendDue(w.db, w.approver, id, { toDue: "2027-01-31", reason: "The stability study is long." }, h(4));
    expect(dvLine(w.db, getRecord(w.db, id)!, h(4))).toMatchObject({ dueOn: "2027-01-31", extensions: [{ from_due: "2027-01-13", to_due: "2027-01-31" }] });
  });
});

// ── The step from 18 to 19 ──

describe("TR-10 RL-02 RC-04 RL-10 DV-08 the step from schema 18 to 19", () => {
  it("TR-10 RL-02 RC-04 RL-10 DV-08 a store of schema 18 gains the five locks, keeps every record, and ends as a new one begins", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aegis-schema18-")), "aegis.db");
    const sqlite = process.getBuiltinModule("node:sqlite");
    const old = new sqlite.DatabaseSync(path);
    old.exec(beforeSchema19(SCHEMA));
    old.exec("PRAGMA user_version = 18");
    old.prepare("INSERT INTO departments (code, name, created_at) VALUES ('QA', 'Quality Assurance', ?)").run(TODAY);
    for (const [hr, name] of [["T-01", "Mona Adel"], ["T-02", "Rania Fathy"]]) old.prepare("INSERT INTO users (hr_id, name, job_title, status, created_at) VALUES (?, ?, 'Quality', 'active', ?)").run(hr, name, TODAY);
    old.prepare("INSERT INTO training (user_id, kind, title, assigned_at, due_on, status) VALUES (1, 'induction', 'Induction', ?, ?, 'superseded')").run(T0, TODAY);
    old.prepare("INSERT INTO qa_records (id, kind, number, title, details, department, state, owner_id, opened_by, opened_at, opened_on) VALUES (3, 'recall', 'RC-2026-001', 'A title', 'Some details', 'QA', 'hazard', 1, 1, ?, ?)").run(T0, TODAY);
    old.prepare("INSERT INTO rc_team (record_id, part, user_id, added_at) VALUES (3, 'store', 2, ?)").run(T0);
    const rows = (d: typeof old) => ["training", "qa_records", "rc_team"].map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
    const was = rows(old);
    old.close();
    expect(Object.keys(MIGRATIONS).map(Number).at(-1)).toBe(SCHEMA_VERSION);
    expect(Object.keys(MIGRATIONS).map(Number)).toContain(19);
    const db = openDb(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(rows(db)).toEqual(was);
    expect(shapeOf(db)).toEqual(shapeOf(openDb(":memory:")));
    expect(() => db.prepare("UPDATE training SET status = 'done', done_at = ? WHERE id = 1").run(T0)).toThrow(/superseded training record is never changed/);
    expect(() => db.prepare("UPDATE rc_team SET user_id = 1 WHERE id = 1").run()).toThrow(/only leaves it/);
    const sqlOf = (name: string) => (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name) as { sql: string }).sql;
    expect(sqlOf("br_releases_receipt_locked")).toContain("NEW.receipt_by IS NOT OLD.receipt_by");
    expect(sqlOf("nc_lines_assessed_locked")).toContain("assessed_at");
    expect(sqlOf("dv_extensions_before_due")).toContain(DUE_FROM_19);
    db.close();
  });
});
