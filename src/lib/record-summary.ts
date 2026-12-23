import { GRADES, shortName, TYPES as AUDIT_TYPES, type AuditLine } from "./audit-record.ts";
import { CLASSES as COMPLAINT_CLASSES, COMPLAINERS, DEFECTS, reportDue, type ComplaintLine } from "./complaint.ts";
import { CLASSES as DEVIATION_CLASSES, DECISIONS, type DvLine } from "./deviation.ts";
import { DISPOSITIONS, stockSaid, type NcLine } from "./nonconformance.ts";
import { CLASSES as RECALL_CLASSES, type RecallLine } from "./recall.ts";
import { cairoDay, nowIso, showDate, showTime } from "./time.ts";
import { countOf } from "./words.ts";

/**
 * What a record says in a few lines, put together by AEGIS from what was written in it, so that nobody writes it again (QR-01):
 * the notice to the Authority, ready from the first day it is owed, and the summary a Quality Approver reads before closing.
 * Neither changes anything. What is sent, and whether it is closed, is decided by a person.
 */
type Row = [string, string];
type Clocked = DvLine | ComplaintLine | NcLine | RecallLine;
const kept = (rows: (Row | null)[]): Row[] => rows.filter((r): r is Row => !!r && !!r[1].trim());
const first = (n: number, word: string) => countOf(n, word);

/** The notice to the Authority, filled from the record. It names no patient and nobody who complained: only what kind of person told Sato. */
export function authorityNotice(line: Clocked): Row[] {
  if ("dev" in line) {
    const { dev: d, batches, class: c } = line;
    return kept([
      ["Our reference", line.number],
      ["What happened", line.details],
      ["Found on", showTime(d.found_at)],
      ["Medicines and batches", batches.map((b) => `${b.product}, batch ${b.batch}${b.expiry ? `, expiry ${b.expiry}` : ""}${b.quantity ? `, ${b.quantity}` : ""}${b.hold === "held" ? ". On hold" : ""}`).join("\n")],
      ["Manufacturer", d.maker],
      c ? ["Its class, and the risk", `${DEVIATION_CLASSES[c.class]}. ${c.reason}\n${c.impact}`] : null,
      ["Done at once", d.immediate],
      ["What is known of the cause", d.investigation.cause ?? "It is being investigated"],
    ]);
  }
  if ("complaint" in line) {
    const { complaint: c, class: k } = line;
    return kept([
      ["Our reference", line.number],
      ["Medicine", [c.product, c.strength, `batch ${c.batch}`, c.expiry ? `expiry ${c.expiry}` : ""].filter(Boolean).join(", ")],
      ["Manufacturer", c.maker],
      ["The defect", `${k ? `${DEFECTS[k.defect].label}. ` : ""}${c.found}`],
      ["Told by", `${COMPLAINERS[c.from_kind]}, ${showTime(c.received_at)}`],
      k ? ["Its class, and why", `${COMPLAINT_CLASSES[k.class]}. ${k.reason}`] : null,
      ["The stock", k?.hold ? "What is left of the batch is on hold" : "Not on hold"],
      ["What is known of the cause", c.findings.cause ?? "It is being investigated"],
    ]);
  }
  if ("report" in line) {
    const { report: n, disposition } = line;
    return kept([
      ["Our reference", line.number],
      ["Medicine", [n.product, n.strength].filter(Boolean).join(", ")],
      ["Manufacturer", n.maker],
      ["Batches", line.stock.map((s) => `${stockSaid([s])}${s.expiry ? `, expiry ${s.expiry}` : ""}`).join("\n")],
      ["Found", `${showTime(n.found_at)}. ${n.failed}`],
      ["The risk", n.risk],
      ["The stock", disposition ? DISPOSITIONS[disposition.disposition].label : "Set apart, and not for sale"],
      ["What is known of the cause", n.investigation.cause ?? "It is being investigated"],
    ]);
  }
  const { recall: c, decision: d } = line;
  return kept([
    ["Our reference", line.number],
    ["Medicine", [c.product, c.strength, c.form, c.pack].filter(Boolean).join(", ")],
    ["Manufacturer", c.maker],
    ["Batches", line.batches.map((b) => `Batch ${b.batch}, expiry ${b.expiry}${b.released !== null ? `, ${b.released} released` : ""}`).join("\n")],
    ["The hazard", Object.values(c.hazard).filter(Boolean).join("\n")],
    d?.class ? ["Its class, and why", `${RECALL_CLASSES[d.class]}. ${d.reason}`] : null,
    ["Decided", d ? `${showTime(d.at)}, by ${d.by}` : ""],
  ]);
}
/** What the manufacturer is told of a complaint, and asked (CP-10). It leaves out who complained, their contact, and what was told of harm. */
export function makerLetter(line: ComplaintLine): Row[] {
  const { complaint: c, class: k } = line;
  return kept([
    ["Our reference", line.number],
    ["Medicine", [c.product, c.strength, `batch ${c.batch}`, c.expiry ? `expiry ${c.expiry}` : ""].filter(Boolean).join(", ")],
    ["What was reported", line.details],
    ["Found", c.found],
    k ? ["Its class at Sato", `${DEFECTS[k.defect].label}. ${COMPLAINT_CLASSES[k.class]}`] : null,
    ["The sample", line.step("sample_received") ? "We have it, sealed, and can send it to you" : c.sample === "none" || line.step("sample_none") ? "None" : "It is being collected"],
    ["We ask you for", "The review of the batch record and its tests, your retained sample against this defect, other complaints about the batch, and the root cause with what you do about it"],
    ["By", showDate(cairoDay(reportDue(c)))],
  ]);
}
/** The same, as words to paste in a letter. */
export const asText = (rows: Row[]) => rows.map(([label, words]) => `${label}: ${words.includes("\n") ? `\n${words}` : words}`).join("\n");

const days = (from: string, now: string) => Math.max(1, Math.round((Date.parse(cairoDay(now)) - Date.parse(cairoDay(from))) / 86_400_000));
/** What whoever closes a record reads first: what happened, why, what was done, and how long it took. */
export function closingSummary(line: Clocked | AuditLine, now = nowIso()): Row[] {
  const late = line.duties.filter((d) => d.late && d.key !== "close").map((d) => d.what);
  const took: Row = ["How long it took", `${first(days(line.opened_at, now), "day")}, since ${showDate(line.opened_on)}${late.length ? `. Late: ${late.join("; ")}` : ". Nothing was late"}`];
  if ("audit" in line) {
    return kept([
      ["Audited", `${line.audit.area}: ${AUDIT_TYPES[line.audit.type].toLowerCase()}`],
      ["The conclusion of the report", line.audit.outcome],
      ["Its findings", line.standing.map((f) => `${shortName(f)}, ${GRADES[f.grade].toLowerCase()}: ${f.cause}${f.capas.length ? ` ${f.capas.map((c) => c.number).join(", ")}` : ""}`).join("\n") || "None"],
      took,
    ]);
  }
  const capas = "capas" in line && line.capas.length ? line.capas.join(", ") : "None";
  if ("dev" in line) {
    return kept([
      ["What happened", line.details],
      line.class ? ["Its class, and why", `${DEVIATION_CLASSES[line.class.class]}. ${line.class.reason}`] : null,
      ["The cause", line.dev.investigation.cause ?? ""],
      ["What was done about it", line.dev.investigation.correction ?? ""],
      ["Its batches", line.batches.map((b) => `${b.product}, batch ${b.batch}: ${b.decision ? DECISIONS[b.decision.decision].label : "Not decided"}`).join("\n")],
      ["Its CAPA", capas === "None" ? (line.step("covered")?.ref ?? line.step("no_capa")?.detail ?? "None") : capas],
      took,
    ]);
  }
  if ("complaint" in line) {
    return kept([
      ["What happened", line.details],
      line.class ? ["Its class, and why", `${COMPLAINT_CLASSES[line.class.class]}. ${line.class.reason}`] : null,
      ["The cause", line.complaint.findings.cause ?? ""],
      line.decision ? ["Decided", `${line.decision.justified ? "Justified" : "Not justified"}. ${line.decision.reason}`] : null,
      ["Its CAPA", capas],
      took,
    ]);
  }
  if ("report" in line) {
    return kept([
      ["What happened", line.details],
      ["The risk", line.report.risk],
      ["The cause", line.report.investigation.cause ?? ""],
      ["The stock", line.disposition ? `${DISPOSITIONS[line.disposition.disposition].label}. ${line.disposition.reason}` : ""],
      ["The quantities", line.stock.map((s) => `${stockSaid([s])} set apart${s.carried === null ? "" : `, ${s.carried} carried out`}`).join("\n")],
      ["Its CAPA", capas === "None" ? (line.step("no_capa")?.detail ?? "None") : capas],
      took,
    ]);
  }
  return kept([
    ["What happened", line.details],
    line.decision?.class ? ["Its class, and why", `${RECALL_CLASSES[line.decision.class]}. ${line.decision.reason}`] : null,
    ["Its CAPA", capas],
    took,
  ]);
}
