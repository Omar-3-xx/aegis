import { AegisError, audit } from "./audit.ts";
import { openCapa } from "./capa.ts";
import { complaintLine, mayWriteStep, STEPS, stepOpen, type ComplaintLine } from "./complaint.ts";
import { classify, coverByCapa, decideComplaint, finishReport, recordStep, saveFindings, type ClassifyInput, type DecideInput, type StepInput } from "./complaint-work.ts";
import type { DocumentInput } from "./issue-manager.ts";
import { getRecord, KIND, openRecordFor, seenRecord } from "./quality-record.ts";
import { recordsLike } from "./record-knows.ts";
import { reportFor, standingOf, type Report } from "./report.ts";
import { signature } from "./signature.ts";
import { tx, type Db } from "./store/db.ts";
import { cairoDay, cairoMinute, nowIso } from "./time.ts";
import { actorOf, can, getUser, type User } from "./users.ts";

/**
 * The short path of a complaint (CP-10), step 7 of the design of 22 December 2026. As in small-path.ts, nothing here is a rule
 * of its own: each function takes the steps that were forms of their own and makes them in one change, through the functions
 * of the long way. A justified complaint always needs its CAPA, as before.
 */

/** What AEGIS found on the same batch and medicine, for whoever classifies it to read, correct and send with the class. */
export function historyFound(db: Db, user: User, line: ComplaintLine): string {
  const near = recordsLike(db, user, line, [{ product: line.complaint.product, batch: line.complaint.batch }]);
  const said = (on: "batch" | "product") => near.filter((n) => n.on === on).map((n) => `${n.number}, ${KIND[n.kind].one.toLowerCase()}, ${n.open ? "open" : "ended"}: ${n.title}`).join("\n");
  const [batch, product] = [said("batch"), said("product")];
  return [
    batch ? `On batch ${line.complaint.batch}:\n${batch}` : `No other record names batch ${line.complaint.batch}.`,
    product ? `On ${line.complaint.product}, in twelve months:\n${product}` : "",
    line.repeats.length ? `The same defect came back: ${line.repeats.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

/** The other complaints about the medicine, for whoever investigates to read, correct and send with the findings. Somebody who may not open them all is told nothing, never that there is none. */
export function earlierFound(db: Db, user: User, line: ComplaintLine): string {
  if (!can(user, "readEveryIssue")) return "";
  const near = recordsLike(db, user, line, [{ product: line.complaint.product, batch: line.complaint.batch }]).filter((n) => n.kind === "complaint");
  return near.map((n) => `${n.number}, ${n.on === "batch" ? "the same batch" : "another batch"}, ${n.open ? "open" : "ended"}: ${n.title}`).join("\n") || `No other complaint about ${line.complaint.product} in twelve months.`;
}

/** The class and the history of the batch, which is read to give it. */
export function classifyAndRead(db: Db, user: User, id: number, input: ClassifyInput & { history: string }, now = nowIso()) {
  tx(db, () => {
    classify(db, user, id, input, now);
    const line = complaintLine(db, getRecord(db, id)!, now);
    if (input.history.trim() && stepOpen(line, "history")) recordStep(db, user, id, plain("history", input.at, input.history), now);
  });
}
const plain = (kind: keyof typeof STEPS, at: string, detail: string): StepInput => ({ kind, at, ref: "", detail, untilOn: "", document: null });

/** Everything the investigation found, and its end, in one send. */
export function sendFindings(db: Db, user: User, id: number, answers: Record<string, string>, input: { at: string; document: DocumentInput | null }, now = nowIso()) {
  tx(db, () => {
    const { findings } = complaintLine(db, openRecordFor(db, user, "complaint", id), now).complaint;
    const trimmed = Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    if (Object.keys({ ...findings, ...trimmed }).some((k) => (trimmed[k] ?? "") !== (findings[k as keyof typeof findings] ?? ""))) saveFindings(db, user, id, answers, now);
    finishReport(db, user, id, { at: input.at || cairoMinute(now), document: input.document }, now);
  });
}

export const CAPA_HOW = { open: "Open it now", covered: "An open CAPA covers it", later: "Quality opens it afterwards" } as const;
export type CapaHow = {
  how: string; ownerId: number; priority: string; capa: string;
  /** The CAPAs that look like it, as they were shown before the decision (CA-02). */
  alike?: readonly string[];
};
/** What the CAPA of a complaint is called and what it touches: the ones that look like it are found by the same words before it is opened. */
export const capaWords = ({ title, complaint: c }: Pick<ComplaintLine, "title" | "complaint">) => ({ title, touches: [c.product, c.strength, `batch ${c.batch}`].filter(Boolean).join(", ") });
/** One decision and one signature: justified or not, the stock, a recall, and the CAPA it needs, with nothing typed twice. */
export function decideWithCapa(db: Db, user: User, id: number, input: DecideInput, capa: CapaHow, now = nowIso()): { said: string } {
  const sign = signature(db, user);
  return tx(db, () => {
    decideComplaint(db, user, id, input, now);
    const line = complaintLine(db, getRecord(db, id)!, now);
    if (!line.capaFor || line.capas.length || line.step("covered")) return { said: "The decision is recorded. The complainant is now answered." };
    if (!Object.hasOwn(CAPA_HOW, capa.how)) throw new AegisError(`It needs a CAPA, for ${line.capaFor}. Please say how.`);
    if (capa.how === "later") return { said: "The decision is recorded. Quality opens its CAPA, and the complainant is answered." };
    let number = capa.capa.trim().toUpperCase();
    if (capa.how === "covered") coverByCapa(db, user, id, capa.capa, input.reason, now);
    else {
      const { complaint: c } = line;
      const made = openCapa(db, user, {
        ...capaWords(line), details: [line.details, c.findings.cause ? `Root cause: ${c.findings.cause}` : ""].filter(Boolean).join("\n\n"), department: line.department, site: line.site, ownRef: "",
        ownerId: capa.ownerId, issueId: null, source: "complaint", sourceRef: line.number, foundOn: cairoDay(c.received_at), priority: capa.priority, priorityReason: input.reason, number: "", psmfNote: false, different: capa.alike ?? [],
      }, cairoDay(now));
      number = getRecord(db, made)!.number;
    }
    sign("complaint", line.number, `decision on the complaint ${line.number}, and its CAPA`);
    return { said: `The decision is recorded, and ${number} ${capa.how === "open" ? "is open" : "covers it"}. The complainant is now answered.` };
  });
}

/** The answer to the complainant, and with it the result for those who took part, when there is somebody to tell. */
export function replyAndShare(db: Db, user: User, id: number, input: StepInput, shared: string, now = nowIso()) {
  tx(db, () => {
    recordStep(db, user, id, { ...input, kind: "replied" }, now);
    if (shared.trim() && stepOpen(complaintLine(db, getRecord(db, id)!, now), "shared")) recordStep(db, user, id, plain("shared", input.at, shared), now);
  });
}

// ── The number given to whoever complained (CP-10) ──

export type Handed = { at: string; by_id: number };
export const handedOf = (db: Db, reportId: number) => (db.prepare("SELECT at, by_id FROM report_handed WHERE report_id = ?").get(reportId) as Handed | undefined) ?? null;

/** Whoever reported it gave the number to the person who complained, which is the acknowledgement of a complaint. Written once. */
export function handNumber(db: Db, user: User, number: string, now = nowIso()) {
  const p = reportFor(db, user, number);
  if (p.by_id !== user.id) throw new AegisError("Only whoever sent the report writes that.");
  if (handedOf(db, p.id)) return;
  tx(db, () => {
    db.prepare("INSERT INTO report_handed (report_id, at, by_id) VALUES (?, ?, ?)").run(p.id, now, user.id);
    audit(db, actorOf(user), { action: "Number given to the complainant", entity: "report", ref: p.number, summary: `${user.name} gave ${p.number} to whoever told them.` }, now);
    // A report that is kept with an earlier one is another person's: their number acknowledges nothing to the first one.
    const { record, with: earlier } = standingOf(db, p);
    if (record?.kind === "complaint" && !earlier) acknowledge(db, p, record.id, now);
  });
}

/** On a complaint that was opened from the report, it stands as the acknowledgement, by whoever gave the number. */
export function acknowledge(db: Db, p: Pick<Report, "id" | "number">, recordId: number, now = nowIso()) {
  const handed = handedOf(db, p.id);
  const by = handed ? getUser(db, handed.by_id) : null;
  const r = getRecord(db, recordId);
  if (!handed || !by || !r || !seenRecord(db, by, "complaint", recordId)) return;
  const line = complaintLine(db, r, now);
  // Whoever gave it may have left since, or it was acknowledged already: then nothing is written for them here.
  if (!stepOpen(line, "ack") || !mayWriteStep(by, line, "ack")) return;
  recordStep(db, by, recordId, plain("ack", cairoMinute(handed.at), `They were given the number ${p.number}.`), now);
}
