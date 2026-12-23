import { AegisError, requireReason } from "./audit.ts";
import { openCapa } from "./capa.ts";
import { classifyChange, closeChange, reviewChange, screenChange, type Asked } from "./change-control.ts";
import { CAUSES, dvLine, repeatsAsked, stepOpen, type DvLine } from "./deviation.ts";
import { classify, closeDeviation, coverByCapa, finishInvestigation, recordStep, saveInvestigation } from "./deviation-work.ts";
import type { DocumentInput } from "./issue-manager.ts";
import { lines, oneOf } from "./issue-setup.ts";
import { ncLine, type NcLine } from "./nonconformance.ts";
import * as nc from "./nonconformance-work.ts";
import { approverOf, getRecord, isEnded, isQuality, openRecordFor, tell } from "./quality-record.ts";
import { signature } from "./signature.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, cairoMinute, nowIso } from "./time.ts";
import { actorOf, type User } from "./users.ts";

/**
 * The small path (DV-14, RL-13, CC-11), step 7 of the design of 22 December 2026: what is small is written once and decided
 * once. Nothing here is a rule of its own. Each function takes the steps that were three or four forms and makes them in one
 * change, through the same functions as the long way, so every check, every record and every refusal of the long way stands:
 * who may do it, in what order, and that whoever checked a deviation never closes it.
 */

// ── A minor deviation ──

/** A minor deviation that happened, still open. A planned one is approved beforehand, and a higher class takes the long way. */
export const isSmall = (line: Pick<DvLine, "class" | "dev" | "state">) => line.class?.class === "minor" && !line.dev.planned && !isEnded(line);

export type MinorInput = { cause: string; category: string; why: string; correction: string; at: string; document: DocumentInput | null; checked: boolean };

/** Whoever leads it writes the cause and the correction, and sends it: the investigation, the correction and its end, at once. */
export function sendMinor(db: Db, user: User, id: number, input: MinorInput, now = nowIso()): { checked: boolean } {
  const line = dvLine(db, openRecordFor(db, user, "deviation", id), now);
  if (!isSmall(line)) throw new AegisError("Only a minor deviation is written on one form. This one is investigated in its own parts.");
  if (line.step("report")) throw new AegisError("It was sent already. It waits for a Quality Approver.");
  const answers = { ...line.dev.investigation, cause: input.cause, category: input.category, why: input.why, correction: input.correction };
  return tx(db, () => {
    if (JSON.stringify(trimmed(answers)) !== JSON.stringify(trimmed(line.dev.investigation))) saveInvestigation(db, user, id, answers, now);
    if (!line.step("corrected")) recordStep(db, user, id, { kind: "corrected", at: input.at, ref: "", detail: input.correction, document: null }, now);
    finishInvestigation(db, user, id, { at: cairoMinute(now), document: input.document }, now);
    // QAS006, step 8: a person of Quality checks that it is complete. When that person is the one who sends it, it goes with it.
    const checks = input.checked && isQuality(user) && stepOpen(dvLine(db, getRecord(db, id)!, now), "checked");
    if (checks) recordStep(db, user, id, { kind: "checked", at: cairoMinute(now), ref: "", detail: "Checked when it was sent: the report is complete and the correction is done.", document: null }, now);
    return { checked: checks };
  });
}
const trimmed = (o: Record<string, string | undefined>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v?.trim() ?? ""]).filter(([, v]) => v).sort());

export const OUTCOMES = { none: "Close it: no CAPA is needed", covered: "Close it: an open CAPA covers it", capa: "Close it, and open a CAPA", back: "Not yet: it goes back with a question" } as const;
export type Outcome = keyof typeof OUTCOMES;
export type DecisionInput = {
  outcome: string; reason: string;
  /** The open CAPA that covers it, or who owns the one that is opened. */
  capa: string; capaOwnerId: number;
  /** The CAPAs that look like it, as they were shown before the decision (CA-02). */
  alike?: readonly string[];
  /** What the approver answers on the earlier deviations AEGIS found: the same cause or not, and why. */
  same: string; sameWhy: string;
};

/** What still stands between a small deviation and its one decision; empty when a Quality Approver may take it now. */
export function decisionWaits(line: DvLine): string[] {
  if (!line.step("report")) return ["The cause and the correction"];
  return line.duties.filter((d) => !d.done && !["capa", "repeat", "close"].includes(d.key)).map((d) => d.what);
}

/**
 * One decision and one signature: whether it repeats an earlier one, whether it needs a CAPA, and its closure. The same cause
 * as an earlier one raises it to major instead (QAS006, step 3), and it goes on the long way.
 */
export function decideMinor(db: Db, user: User, id: number, input: DecisionInput, now = nowIso()): { said: string } {
  const sign = signature(db, user);
  const r = openRecordFor(db, user, "deviation", id);
  const line = dvLine(db, r, now);
  approverOf(user, r, "decides it");
  if (!isSmall(line)) throw new AegisError("Only a minor deviation is decided and closed at once.");
  const outcome = oneOf(input.outcome, OUTCOMES, "what you decide");
  if (outcome === "back") {
    sign("deviation", r.number, `return of ${r.number} with a question`);
    sendBack(db, user, id, input.reason, now);
    return { said: `${r.number} is back with ${line.dev.lead ?? line.owner}, with your question.` };
  }
  const waits = decisionWaits(line);
  if (waits.length) throw new AegisError(`Still missing: ${waits.join("; ")}.`);
  const earlier = repeatsAsked(line);
  if (earlier.length && input.same !== "yes" && input.same !== "no") throw new AegisError(`Please say whether it has the same cause as ${earlier.join(", ")}.`);
  return tx(db, () => {
    if (earlier.length) answerRepeat(db, user, id, input.same === "yes", input.sameWhy, now);
    if (earlier.length && input.same === "yes") {
      sign("deviation", r.number, `raising ${r.number} to major, as a repeat of ${earlier.join(", ")}`);
      return { said: `${r.number} is raised to major: it repeats ${earlier.join(", ")}. It is investigated in depth now.` };
    }
    const why = lines(input.reason, outcome === "none" ? "why no CAPA is needed" : outcome === "covered" ? "why that CAPA covers it" : "why it needs a CAPA", 5, 2000);
    let end = `No CAPA is needed: ${why}`;
    if (!line.capaSettled) {
      if (outcome === "none") recordStep(db, user, id, { kind: "no_capa", at: cairoMinute(now), ref: "", detail: why, document: null }, now);
      else if (outcome === "covered") coverByCapa(db, user, id, input.capa, why, now);
      else end = `${openCapaFor(db, user, line, input, why, now)} is opened for it: ${why}`;
    } else end = why;
    if (outcome === "covered") end = `${input.capa.trim().toUpperCase()} covers it: ${why}`;
    closeDeviation(db, user, id, end, now);
    sign("deviation", r.number, `decision on the CAPA of ${r.number}, and its closure`);
    return { said: `${r.number} is closed. ${end}` };
  });
}

/** Whoever opens a CAPA from a deviation types nothing twice: its problem, its cause and its day come from the deviation. */
function openCapaFor(db: Db, user: User, line: DvLine, input: DecisionInput, why: string, now: string): string {
  const i = line.dev.investigation;
  const made = openCapa(db, user, {
    title: line.title, details: [line.details, `Root cause: ${i.cause}`, `Category: ${CAUSES[i.category as keyof typeof CAUSES]}`].join("\n\n"), touches: line.touches, department: line.department, site: line.site, ownRef: "", ownerId: input.capaOwnerId,
    issueId: null, source: "deviation", sourceRef: line.number, foundOn: cairoDay(line.dev.found_at), priority: "minor", priorityReason: why, number: "", psmfNote: false, different: input.alike ?? [],
  }, cairoDay(now));
  return getRecord(db, made)!.number;
}

/** DV-14: a Quality Approver answers for the earlier deviations AEGIS found. The same cause raises a minor one to major. */
export function answerRepeat(db: Db, user: User, id: number, same: boolean, reason: string, now = nowIso()) {
  const r = openRecordFor(db, user, "deviation", id);
  const line = dvLine(db, r, now);
  approverOf(user, r, "says whether it repeats another");
  const earlier = repeatsAsked(line);
  if (!earlier.length) throw new AegisError("No earlier deviation waits for that answer.");
  const names = earlier.join(", ");
  const why = lines(reason, same ? "what is the same in them" : "how the cause differs", 5, 2000);
  tx(db, () => {
    db.prepare("INSERT INTO dv_repeats (record_id, earlier, same, reason, at, by_id) VALUES (?, ?, ?, ?, ?, ?)").run(id, names, same ? 1 : 0, why, now, user.id);
    tell(db, actorOf(user), id, same ? `It repeats ${names}` : `It does not repeat ${names}`, why, { after: { earlier: names, sameCause: same }, reason: why }, now);
    if (same && line.class?.class === "minor") {
      const c = line.class;
      classify(db, user, id, { class: "major", reason: `It repeats ${names}, and a repeat is raised one class. ${why}`, impact: c.impact, others: c.others, falsified: false, safety: !!c.safety, authority: !!c.authority, leadId: null }, now);
      if (!line.dev.investigation.repeat?.trim()) saveInvestigation(db, user, id, { ...line.dev.investigation, repeat: names }, now);
    }
  });
}

/** The approver read it, and it is not enough: it opens again for whoever wrote it, with the question. Nothing that was written is lost. */
export function sendBack(db: Db, user: User, id: number, question: string, now = nowIso()) {
  const r = openRecordFor(db, user, "deviation", id);
  const line = dvLine(db, r, now);
  approverOf(user, r, "sends it back");
  if (!line.step("report")) throw new AegisError("It is not sent yet, so there is nothing to send back.");
  if (line.batches.some((b) => b.decisions.length)) throw new AegisError("Its batches were decided on it, so it stays.");
  if (line.capaSettled) throw new AegisError("Its CAPA is settled on it. Strike that out first, or close it.");
  const why = requireReason(question);
  tx(db, () => {
    for (const e of [line.step("checked"), line.step("report")]) if (e) db.prepare("UPDATE dv_events SET struck_at = ?, struck_by = ?, struck_reason = ? WHERE id = ?").run(now, user.id, why, e.id);
    db.prepare("UPDATE qa_records SET state = 'investigate' WHERE id = ?").run(id);
    tell(db, actorOf(user), id, "Sent back with a question", why, { state: "investigate", reason: why }, now);
  });
}
/** The question it was sent back with, while it is not answered. */
export function askedBack(line: DvLine): { words: string; by: string; at: string } | null {
  if (line.step("report")) return null;
  const e = line.events.filter((x) => x.kind === "report" && x.struck_at).sort((a, b) => (a.struck_at as string).localeCompare(b.struck_at as string)).at(-1);
  return e ? { words: e.struck_reason ?? "", by: e.struck_by ?? "", at: e.struck_at as string } : null;
}

// ── A small quantity that is not for sale ──

/** Found on the way in, in the store or on return, and not assessed yet. What is falsified, recalled or fails at release takes the long way. */
export const isSmallStock = (line: Pick<NcLine, "report" | "state" | "stock">) => ["receipt", "storage", "return"].includes(line.report.stage) && !line.report.assessed_at && !isEnded(line) && line.stock.length > 0;

export type StockDecision = { risk: string; cause: string; evidence: string; disposition: string; reason: string; needs: string; capa: string; capaWhy: string };

/** One decision and one signature: the risk, the cause, what happens to the stock, and whether it needs a CAPA. It touches no other stock, and the approver signs that. */
export function decideStock(db: Db, user: User, id: number, input: StockDecision, now = nowIso()) {
  const sign = signature(db, user);
  const r = openRecordFor(db, user, "nonconformance", id);
  const line = ncLine(db, r, now);
  approverOf(user, r, "decides it");
  if (!isSmallStock(line)) throw new AegisError("This report is assessed, investigated and decided on in its own parts.");
  if (!["none", "covered", "later"].includes(input.needs)) throw new AegisError("Please say whether it needs a CAPA.");
  const at = cairoMinute(now);
  tx(db, () => {
    nc.assessReport(db, user, id, { risk: input.risk, others: "None: it touches only the stock listed here.", othersHeld: "no", told: "Nobody outside Quality and the store." }, now);
    nc.saveInvestigation(db, user, id, { by: `${user.name}, on what ${line.report.finder} reported`, evidence: input.evidence, cause: input.cause, impact: "None on other batches, runs or products." }, now);
    nc.finishInvestigation(db, user, id, { at, document: null }, now);
    if (input.needs === "none") nc.recordStep(db, user, id, { kind: "no_capa", at, ref: "", detail: input.capaWhy, document: null }, now);
    if (input.needs === "covered") nc.coverByCapa(db, user, id, input.capa, input.capaWhy, now);
    nc.dispose(db, user, id, { disposition: input.disposition, reason: input.reason, at }, now);
    sign("nonconformance", r.number, `assessment of ${r.number}, and the decision on its stock`);
  });
}

// ── A change ──

/** CC-11: a Quality Approver says at once that it is a change, its class, and who it touches. */
export function sortChange(db: Db, user: User, id: number, input: { class: string; reason: string; asked: Asked }, today = cairoDay()) {
  const r = openRecordFor(db, user, "change", id);
  approverOf(user, r, "classifies it");
  tx(db, () => {
    if (r.state === "screen") screenChange(db, user, id, "", "", today);
    classifyChange(db, user, id, input, today);
  });
}

/** CC-11: a minor change that did what it was meant to is reviewed and closed with one signature. One that did not work goes the long way. */
export function endChange(db: Db, user: User, id: number, review: string, today = cairoDay()) {
  const sign = signature(db, user);
  const r = openRecordFor(db, user, "change", id);
  approverOf(user, r, "reviews and closes it");
  const c = db.prepare("SELECT class FROM cc_changes WHERE record_id = ?").get(id) as { class: string | null };
  if (c.class !== "minor") throw new AegisError("Only a minor change is reviewed and closed at once.");
  tx(db, () => {
    reviewChange(db, user, id, { worked: "yes", review, followUp: "" }, today);
    closeChange(db, user, id, review, today);
    sign("change", r.number, `review of the effect of ${r.number}, and its closure`);
  });
}
