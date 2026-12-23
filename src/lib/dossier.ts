import type { AuditRow } from "./audit.ts";
import { copyNo, distributionOf, STANDS } from "./copies.ts";
import { codeWithVersion, dueForReview, effectiveIssue, getDocumentById, homeOf, issuesOf, latestRound, needsParent, pad, reviewsOf, type DocumentRow, type IssueRow } from "./documents.ts";
import { isQuality } from "./quality-record.ts";
import { sentNotes } from "./review-notes.ts";
import { REQUEST_STATES, requestLabel, requestsOfDocument, requestsOfIssue, reviewStands, stateOf, type SopRequest } from "./sop-requests.ts";
import type { Db } from "./store/db.ts";
import { cairoDay, datesIn, showDate, showTime } from "./time.ts";
import { canSeeRecordOf, showCompleted, trainingOf, type TrainingRow } from "./training.ts";
import { attemptsOf, certificatesOf, certificateState, CERTIFICATE_STATE, type Attempt } from "./training-attempts.ts";
import { listTests, needFor, TEST_STATUS } from "./training-tests.ts";
import { can, getUser, listUsers, type User } from "./users.ts";
import { countOf, withStop } from "./words.ts";

/**
 * IN-01, IN-02: "show me that it was done". For a document that is or was in use, or for a person, AEGIS gathers the whole
 * journey from the records: what was asked for, who reviewed and signed it, who read it and passed its test, its printed
 * copies, its earlier issues, and every line of the audit trail. What is missing is said first and never left out: also who
 * left without reading it, who had not read it when it was withdrawn, and whose signature was corrected. Nobody writes
 * anything in it. An issue that is still being written is no part of it (CM-02), except for its lines in the audit trail,
 * which is never shortened.
 */

/** A scan or a paper that goes into the file behind what AEGIS says of it. */
export type Paper = { name: string; sha256: string };
export type FilePart = {
  key: string; title: string;
  /** What the records show. */
  says: string;
  /** What should be there and is not, each in a sentence of its own. */
  missing: string[];
  columns: string[]; rows: string[][];
  /** Where the same is read in AEGIS, when this reader may open it. */
  href: string | null;
  papers: Paper[];
};
export type About = { document: number } | { person: number };
export type Dossier = { about: "document" | "person"; id: number; issue: number | null; title: string; under: string; parts: FilePart[]; missing: string[] };

/** Whoever reads every issue in use and before it, and the audit trail: Quality and the Inspector. */
export const readsFiles = (user: User): boolean => can(user, "readAllIssues") && can(user, "readAudit");
/** Only Quality makes the paper and gives it (IN-03, IN-04). */
export const makesFiles = (user: User): boolean => readsFiles(user) && isQuality(user);
/** Whoever makes files makes them of everybody but themselves; the Inspector reads whose record they may read. */
const readsPerson = (db: Db, user: User, person: User): boolean => person.id !== user.id && (makesFiles(user) || canSeeRecordOf(db, user, person));

/** What a file can be about: every document that is or was in use, and every person whose record this one may read. */
export function fileChoices(db: Db, user: User): { documents: { id: number; label: string }[]; people: { id: number; label: string }[] } {
  if (!readsFiles(user)) return { documents: [], people: [] };
  const documents = db.prepare(
    "SELECT d.id, d.code || ' ' || d.title AS label FROM documents d WHERE EXISTS (SELECT 1 FROM issues i WHERE i.document_id = d.id AND i.status IN ('effective', 'obsolete')) ORDER BY d.code",
  ).all() as { id: number; label: string }[];
  const people = listUsers(db).filter((u) => readsPerson(db, user, u)).map((u) => ({ id: u.id, label: [u.name, u.job_title, u.status === "active" ? "" : "left"].filter(Boolean).join(", ") }));
  return { documents, people };
}

/** The file as the records stand now, or null when there is nothing of that name for this person. */
export function dossierOf(db: Db, user: User, about: About, today = cairoDay()): Dossier | null {
  if (!readsFiles(user)) return null;
  if ("document" in about) {
    const doc = getDocumentById(db, about.document);
    const issue = doc ? effectiveIssue(db, doc.id) ?? issuesOf(db, doc.id).find((i) => i.status === "obsolete") : null;
    return doc && issue ? documentFile(db, doc, issue, today) : null;
  }
  const person = getUser(db, about.person);
  return person && readsPerson(db, user, person) ? personFile(db, user, person, today) : null;
}

const part = (p: Pick<FilePart, "key" | "title" | "says"> & Partial<FilePart>): FilePart => ({ missing: [], papers: [], columns: [], rows: [], href: null, ...p });
/** What the parts lack is what the file lacks, each once. */
export const lacks = (parts: FilePart[]): string[] => [...new Set(parts.flatMap((p) => p.missing))];
const whole = (d: Omit<Dossier, "missing">): Dossier => ({ ...d, missing: lacks(d.parts) });
const day = (iso: string | null | undefined) => (iso ? showDate(cairoDay(iso)) : "");
const people = (n: number) => countOf(n, "person", "people");
const named = (list: { name: string }[]) => list.map((p) => p.name).join(", ");
const attemptSaid = (a: Attempt) => `${a.right_count} of ${a.asked}, ${a.passed ? "passed" : "not passed"} on ${day(a.marked_at)}`;
const testsSaid = (db: Db, ids: number[], none = "No test") => ids.flatMap((id) => attemptsOf(db, id)).filter((a) => a.marked_at).map(attemptSaid).join(". ") || none;

/** TR-10: what was written beside a training record to correct it, and beside that. The record itself never changes. */
function corrected(db: Db, id: number): string {
  const rows = db.prepare("SELECT id, statement, reason, done_at FROM training WHERE corrects_id = ? ORDER BY id").all(id) as Pick<TrainingRow, "id" | "statement" | "reason" | "done_at">[];
  return rows.map((c) => ` Corrected on ${showTime(c.done_at)}: ${withStop(c.statement ?? "")} Reason: ${withStop(c.reason ?? "")}${corrected(db, c.id)}`).join("");
}
const withCorrections = (n: number) => (n ? `. ${countOf(n, "record")} of it ${n === 1 ? "has" : "have"} a correction, which stands beside it` : "");

function trailPart(title: string, rows: AuditRow[], over: Partial<FilePart>): FilePart {
  return part({
    key: "trail", title, says: rows.length ? `${countOf(rows.length, "line")} of the audit trail, from ${day(rows[0].at)} to ${day(rows.at(-1)!.at)}` : "", columns: ["When", "Who", "What was done"],
    rows: rows.map((r) => [showTime(r.at), r.actor_name, datesIn(r.reason ? `${withStop(r.summary)} Reason: ${r.reason}` : r.summary)]), ...over,
  });
}

// ── A document ──

/** Every line of the audit trail on a document: under its code, or a version of it, those of its requests, and every line on training that names it. */
function documentTrail(db: Db, doc: DocumentRow): AuditRow[] {
  const names = new RegExp(`(?<![\\w-])${doc.code.replace(/[^\w-]/g, "\\$&")}(?![\\w-])`);
  const own = (r: AuditRow) => r.entity_ref === doc.code || r.entity_ref.startsWith(`${doc.code}/V`) || r.entity === "request" || names.test(r.summary);
  return (db.prepare(
    `SELECT * FROM audit_events WHERE entity_ref = ? OR entity_ref LIKE ? OR (entity = 'request' AND entity_ref IN (SELECT value FROM json_each(?))) OR (entity = 'training' AND instr(summary, ?) > 0) ORDER BY seq`,
  ).all(doc.code, `${doc.code}/V%`, JSON.stringify(requestsOfDocument(db, doc.id).map((r) => r.number)), doc.code) as AuditRow[]).filter(own);
}

/** What the audit trail says an issue 01 was opened for, from before requests were made in AEGIS. */
const firstRef = (db: Db, doc: DocumentRow): string =>
  (db.prepare("SELECT json_extract(after_json, '$.request') AS ref FROM audit_events WHERE entity = 'document' AND entity_ref = ? AND action = 'Document created' ORDER BY seq LIMIT 1").get(doc.code) as { ref: string | null } | undefined)?.ref ?? "";

/** Why an issue was opened. A form that came with its SOP was asked for with it. */
function askedFor(db: Db, doc: DocumentRow, issue: IssueRow, home: DocumentRow | null): { asked: SopRequest[]; with: string; first: string } {
  const own = requestsOfIssue(db, issue.id), first = issue.issue_no === 1 ? firstRef(db, doc) : "";
  if (own.length) return { asked: own, with: "", first };
  const pair = home ? issuesOf(db, home.id).find((i) => i.approved_on && i.approved_on === issue.approved_on && i.effective_date === issue.effective_date && i.approver_id === issue.approver_id) : null;
  const theirs = pair ? requestsOfIssue(db, pair.id) : [];
  return theirs.length ? { asked: theirs, with: home!.code, first } : { asked: [], with: "", first };
}
/** P-11: a request that was decided in AEGIS carries a password in place of a scan, and one that came from an action was agreed with its plan. */
const signedInAegis = (db: Db, r: SopRequest) => !!db.prepare("SELECT 1 FROM audit_events WHERE action = 'Electronic signature' AND entity = 'request' AND entity_ref = ?").get(r.number);
const wayAgreed = (db: Db, r: SopRequest) => (r.scan_sha256 ? "" : signedInAegis(db, r) ? ", signed in AEGIS with their own password" : r.source === "action" && r.started_at ? ", with the plan it came from" : null);

/** One person who was asked to read an issue, however many times, and what came of it. */
type Reader = { id: number; name: string; job: string; asked: string; row: TrainingRow; again: TrainingRow[]; ids: number[]; state: "read" | "waits" | "left" | "withdrawn" | "dropped"; left: string | null };
function readersOf(db: Db, issue: IssueRow): Reader[] {
  const rows = db.prepare(
    `SELECT t.*, u.name, u.job_title, u.status AS account, u.left_on FROM training t JOIN users u ON u.id = t.user_id WHERE t.issue_id = ? AND t.kind NOT IN ('correction', 'external') ORDER BY t.id`,
  ).all(issue.id) as (TrainingRow & { name: string; job_title: string; account: string; left_on: string | null })[];
  const of = new Map<number, typeof rows>();
  for (const r of rows) of.set(r.user_id, [...(of.get(r.user_id) ?? []), r]);
  const order = { read: 0, waits: 1, left: 2, withdrawn: 3, dropped: 4 };
  return [...of.values()].map((theirs): Reader => {
    const first = theirs.filter((r) => r.kind !== "refresher"), own = first.length ? first : theirs;
    const row = own.find((r) => r.status === "done") ?? theirs.find((r) => r.status === "done") ?? own.find((r) => r.status === "open") ?? own.at(-1)!;
    const state = row.status === "done" ? "read" : row.status === "open" ? (row.account === "active" ? "waits" : "left") : row.reason || issue.status === "effective" ? "dropped" : "withdrawn";
    return { id: row.user_id, name: row.name, job: row.job_title, asked: theirs[0].assigned_at, row, again: theirs.filter((r) => r.kind === "refresher" && r !== row && r.status !== "superseded"), ids: theirs.map((r) => r.id), state, left: row.left_on };
  }).sort((a, b) => order[a.state] - order[b.state] || (a.row.done_at ?? "").localeCompare(b.row.done_at ?? "") || a.name.localeCompare(b.name));
}
function readSaid(db: Db, r: Reader, issue: IssueRow): string {
  const own = {
    read: `${showCompleted(r.row)}.`, waits: `Not yet. Due ${showDate(r.row.due_on)}.`, left: `Not read. ${r.left ? `Left on ${showDate(r.left)}.` : "They left."}`,
    withdrawn: `Not read when it was withdrawn${issue.obsolete_on ? ` on ${showDate(issue.obsolete_on)}` : ""}.`, dropped: `Not read, and no longer asked of them.${r.row.reason ? ` ${withStop(r.row.reason)}` : ""}`,
  }[r.state];
  const again = r.again.map((a) => (a.status === "done" ? ` Read again: ${showCompleted(a)}.${corrected(db, a.id)}` : ` To read again by ${showDate(a.due_on)}.`)).join("");
  return `${own}${corrected(db, r.row.id)}${again}`;
}

function documentFile(db: Db, doc: DocumentRow, issue: IssueRow, today: string): Dossier {
  const name = codeWithVersion(doc, issue.issue_no), href = `/documents/${doc.code}`, inForce = issue.status === "effective";
  const home = needsParent(doc.type) ? homeOf(db, doc) : null;
  const { asked, with: together, first } = askedFor(db, doc, issue, home);
  const requests = part({
    key: "asked", title: "Asked for, and why", href: asked[0] ? `/documents/requests/${asked[0].number}` : null,
    says: asked.length ? `${together ? `It came with ${together}. ` : ""}${asked.map((r) => `${r.number}, asked by ${r.asker} on ${day(r.asked_at)}${r.decided_at ? ` and agreed by ${r.decider} on ${showDate(r.signed_on) || day(r.decided_at)}${wayAgreed(db, r) ?? ""}` : ""}`).join(". ")}`
      : [first ? `The request is written as: ${first}` : "", issue.change_summary ? `Why this issue: ${issue.change_summary}` : ""].filter(Boolean).join(". "),
    missing: asked.length ? asked.filter((r) => wayAgreed(db, r) === null).map((r) => `The scan of the signed request ${r.number}`) : [first ? "The scan of its signed request" : "The request, form QAS001-F01"],
    columns: ["Request", "What was asked", "Why", "Where it stands"], rows: asked.map((r) => [r.number, requestLabel(r), r.why, REQUEST_STATES[stateOf(r)].en]),
    papers: asked.flatMap((r) => (r.scan_sha256 ? [{ name: `The signed request ${r.number}`, sha256: r.scan_sha256 }] : [])),
  });

  const round = latestRound(db, issue.id), every = reviewsOf(db, issue.id).filter((r) => r.responded_at), notes = sentNotes(db, issue.id);
  const comments = every.reduce((n, r) => n + Math.max(notes.get(r.id)?.length ?? 0, r.outcome === "comments" && !notes.get(r.id)?.length ? 1 : 0), 0);
  const answered = round.filter((r) => r.responded_at);
  const reviews = part({
    key: "reviewed", title: "Reviewed by", href,
    says: answered.length ? `${people(answered.length)}: ${answered.map((r) => `${r.reviewer_name} on ${day(r.responded_at)}`).join(", ")}. ${comments ? `${countOf(comments, "comment")} on the way, and it was signed after ${comments === 1 ? "it" : "them"}` : "No comments"}` : "",
    missing: answered.length ? [] : ["Who reviewed it"],
    columns: ["Round", "Reviewer", "Answered", "What they said"], rows: every.map((r) => [String(r.round), r.reviewer_name, showTime(r.responded_at), r.outcome === "comments" ? countOf(Math.max(1, notes.get(r.id)?.length ?? 0), "comment") : "No comments"]),
  });

  const approver = issue.approver_id ? getUser(db, issue.approver_id)?.name : null;
  const signed = part({
    key: "signed", title: "Signed original", href: issue.scan_sha256 ? `/files/${issue.id}/scan` : null,
    says: approver ? `Signed by ${approver} on ${showDate(issue.approved_on)}${issue.scan_sha256 ? ". The scan of the signed paper is kept in AEGIS" : ""}` : "",
    missing: [...(approver ? [] : ["Who signed it"]), ...(issue.scan_sha256 ? [] : ["The scan of the signed paper"])],
    papers: issue.scan_sha256 ? [{ name: `${name}, the signed original`, sha256: issue.scan_sha256 }] : [],
  });

  const readers = readersOf(db, issue), counted = readers.filter((r) => r.state !== "dropped"), of = (s: Reader["state"]) => readers.filter((r) => r.state === s);
  // Before its first day: whoever was asked by then, and signed by then. Nobody who came later is counted against that day.
  const start = issue.effective_date, early = start ? counted.filter((r) => cairoDay(r.asked) < start) : [], ready = early.filter((r) => r.state === "read" && cairoDay(r.row.done_at!) < start!);
  const paper = issue.effective_sha256 ?? issue.file_sha256;
  const review = inForce && dueForReview(db, today, -1).some((d) => d.issue_id === issue.id) ? reviewStands(db, doc, issue, today) : null;
  const ended = doc.cancelled ? (db.prepare("SELECT actor_name AS by, at, reason FROM audit_events WHERE entity = 'document' AND entity_ref = ? AND action = 'Document cancelled' ORDER BY seq DESC LIMIT 1").get(doc.code) as { by: string; at: string; reason: string | null } | undefined) : undefined;
  const cancel = doc.cancelled ? requestsOfDocument(db, doc.id).find((r) => r.kind === "cancel" && r.started_at) : undefined;
  const inUse = part({
    key: "in-use", title: inForce ? "In use" : "Was in use", href: paper ? `/files/${issue.id}/file` : null,
    says: [
      inForce ? `Issue ${pad(issue.issue_no, 2)}, since ${showDate(start)}` : `Issue ${pad(issue.issue_no, 2)}, from ${showDate(start)} to ${showDate(issue.obsolete_on)}`,
      early.length ? `Before its first day ${ready.length} of the ${people(early.length)} asked by then had read and signed it` : "",
      ended ? `It was cancelled by ${ended.by} on ${day(ended.at)}${ended.reason ? `. The reason: ${ended.reason}` : ""}` : "",
      inForce && issue.next_review_date ? (!review ? `It is reviewed again by ${showDate(issue.next_review_date)}` : review.request ? `Its review was due on ${showDate(issue.next_review_date)}, and ${review.request.number} asks for its new issue` : "") : "",
    ].filter(Boolean).join(". "),
    missing: [...(paper ? [] : ["The paper of this issue"]), ...(review && !review.request ? [`Its periodic review, which was due on ${showDate(issue.next_review_date)}`] : []), ...(doc.cancelled && !ended ? ["Who cancelled it, and why"] : []), ...(cancel && wayAgreed(db, cancel) === null ? [`The scan of the signed request ${cancel.number}`] : [])],
    papers: [...(paper ? [{ name: `${name} ${doc.title}`, sha256: paper }] : []), ...(cancel?.scan_sha256 ? [{ name: `The signed request ${cancel.number}`, sha256: cancel.scan_sha256 }] : [])],
  });

  const again = counted.flatMap((r) => r.again), overdue = counted.filter((r) => r.state !== "left" && r.again.some((a) => a.status === "open" && a.due_on < today));
  const lacking = (list: Reader[], what: string) => (list.length ? [`The signature of ${people(list.length)} ${what}: ${named(list)}`] : []);
  const read = part({
    key: "read", title: "Who has read it", href: null,
    says: counted.length
      ? `${of("read").length} of ${people(counted.length)} read and signed it, each with the day and the hour${of("dropped").length ? `. ${people(of("dropped").length)} more had not read it when it was no longer asked of them` : ""}${again.length ? `. Of ${countOf(again.length, "yearly reading")} after that, ${again.filter((a) => a.status === "done").length} ${again.filter((a) => a.status === "done").length === 1 ? "is" : "are"} signed` : ""}${withCorrections(readers.filter((r) => corrected(db, r.row.id)).length)}`
      : home ? `It is read with ${home.code} ${home.title}, and who read it is in the file of ${home.code}` : "",
    missing: counted.length || home ? [
      ...lacking(of("waits"), "asked to read it"), ...lacking(of("left"), "who left before reading it"), ...lacking(of("withdrawn"), "who had not read it when it was withdrawn"),
      ...(overdue.length ? [`The yearly reading of ${people(overdue.length)}, which is overdue: ${named(overdue)}`] : []),
    ] : ["Anybody who was asked to read it"],
    columns: ["Person", "Job title", "Read and signed", "Test"], rows: readers.map((r) => [r.name, r.job, readSaid(db, r, issue), testsSaid(db, r.ids)]),
  });

  const tests = listTests(db).filter((t) => t.issue_id === issue.id && t.approved_at);
  const needs = counted.some((r) => needFor(db, r.row).state === "missing");
  const tried = readers.flatMap((r) => r.ids).flatMap((id) => attemptsOf(db, id).filter((a) => a.marked_at));
  const test = part({
    key: "test", title: "Its test", href: tests[0] ? `/training/tests/${tests[0].id}` : null,
    says: tests.length ? `Approved by ${tests[0].approver} on ${day(tests[0].approved_at)}. It was taken ${countOf(tried.length, "time")}, and passed ${countOf(tried.filter((a) => a.passed).length, "time")}` : needs ? "" : "No test is asked for this issue",
    missing: needs ? ["The test of this issue"] : [],
    columns: ["Version", "Written by", "Approved by", "Approved on", "Where it stands"], rows: tests.map((t) => [String(t.version), t.writer, t.approver ?? "", day(t.approved_at), TEST_STATUS[t.status]]),
  });

  const old = issuesOf(db, doc.id).filter((i) => i.issue_no < issue.issue_no && i.status === "obsolete");
  const copies = distributionOf(db, issue.id).map((c) => ({ ...c, no: issue.issue_no }));
  // What was withdrawn and is still on somebody's desk is what an inspector looks for first.
  const out = [...copies, ...old.flatMap((i) => distributionOf(db, i.id).map((c) => ({ ...c, no: i.issue_no })))].filter((c) => c.copy.stand === "to_collect");
  const listed = [...copies, ...out.filter((c) => c.no !== issue.issue_no)];
  const printed = part({
    key: "copies", title: "Printed copies", href: `${href}/copies`,
    says: [
      copies.length ? `${countOf(copies.length, "numbered copy", "numbered copies")}: ${[...new Set(copies.map((c) => STANDS[c.copy.stand]))].map((s) => `${copies.filter((c) => STANDS[c.copy.stand] === s).length} ${s.charAt(0).toLowerCase()}${s.slice(1)}`).join(", ")}` : "None of this issue was printed",
      listed.length > copies.length ? `${countOf(listed.length - copies.length, "copy", "copies")} of an earlier issue ${listed.length - copies.length === 1 ? "is" : "are"} still out` : "",
    ].filter(Boolean).join(". "),
    missing: [
      ...out.map((c) => `Copy ${copyNo(c.copy)} of issue ${pad(c.no, 2)}, which was withdrawn and not handed back. ${c.copy.holder} keeps it`),
      ...copies.filter((c) => !c.received && c.copy.stand === "to_sign").map((c) => `The signature of ${c.copy.holder} for copy ${copyNo(c.copy)}`),
    ],
    columns: ["Issue", "Copy", "Department", "Place", "Kept by", "Signed for", "Where it stands"],
    rows: listed.map((c) => [pad(c.no, 2), copyNo(c.copy), c.copy.department_name, c.copy.place, c.copy.holder, showDate(c.received?.on_day), STANDS[c.copy.stand]]),
  });

  const earlier = part({
    key: "earlier", title: "Earlier issues", href,
    says: old.length ? `${countOf(old.length, "earlier issue")}, withdrawn and kept` : issue.issue_no > 1 ? "" : "None. This is the first",
    missing: [...(issue.issue_no > 1 && !old.length ? [`The issues before ${pad(issue.issue_no, 2)}`] : []), ...old.filter((i) => !i.scan_sha256).map((i) => `The scan of the signed issue ${pad(i.issue_no, 2)}`)],
    columns: ["Issue", "In use from", "To", "Signed by", "Signed original"], rows: old.map((i) => [pad(i.issue_no, 2), showDate(i.effective_date), showDate(i.obsolete_on), i.approver_id ? getUser(db, i.approver_id)?.name ?? "" : "", i.scan_sha256 ? "Kept in AEGIS" : "Not in AEGIS"]),
  });

  const events = documentTrail(db, doc);
  return whole({
    about: "document", id: doc.id, issue: issue.id, title: `${name} ${doc.title}`, under: `Issue ${pad(issue.issue_no, 2)}, ${inForce ? "in use" : ended ? `cancelled on ${day(ended.at)}` : "no longer in use"}. Answered for by ${doc.process_owner}`,
    parts: [requests, reviews, signed, inUse, read, test, printed, earlier, trailPart("Its audit trail", events, { href: `/audit?ref=${encodeURIComponent(doc.code)}`, missing: events.length ? [] : ["Its audit trail"] })],
  });
}

// ── A person ──

/** Every name a person had in AEGIS, the one of today first: the staff list changes a name, and the audit trail keeps the old one. */
function everNamed(name: string, changes: { was: string; now: string }[]): string[] {
  const names = [name];
  for (const n of names) for (const c of changes) if (c.now === n && !names.includes(c.was)) names.push(c.was);
  return names;
}
const THEIR_OWN = ["Read and understood (signature)", "Training test opened", "Training test passed", "Training test not passed"];

/**
 * Every line on a person's training. What they did themselves is found by who did it; what was done for them is written under
 * their name, today's or an earlier one. A name somebody else has or had too proves nobody's training: those lines are counted
 * and said, never put in the file of one of the two.
 */
function personTrail(db: Db, person: User, certificates: string[]): { rows: AuditRow[]; doubtful: { name: string; lines: number }[] } {
  const changes = db.prepare(
    "SELECT DISTINCT json_extract(before_json, '$.name') AS was, json_extract(after_json, '$.name') AS now FROM audit_events WHERE entity = 'user' AND json_extract(before_json, '$.name') <> json_extract(after_json, '$.name')",
  ).all() as { was: string; now: string }[];
  const names = everNamed(person.name, changes), others = new Set(listUsers(db).filter((u) => u.id !== person.id).flatMap((u) => everNamed(u.name, changes)));
  const all = db.prepare(
    `SELECT * FROM audit_events WHERE (entity = 'training' AND actor_id = ? AND action IN (SELECT value FROM json_each(?))) OR (entity = 'certificate' AND entity_ref IN (SELECT value FROM json_each(?)))
       OR (entity_ref IN (SELECT value FROM json_each(?)) AND (entity = 'training' OR (entity = 'user' AND action = 'Training assigned'))) ORDER BY seq`,
  ).all(person.id, JSON.stringify(THEIR_OWN), JSON.stringify(certificates), JSON.stringify(names)) as AuditRow[];
  const sure = (r: AuditRow) => (THEIR_OWN.includes(r.action) ? r.actor_id === person.id : r.entity === "certificate" || !others.has(r.entity_ref));
  const doubtful = names.filter((n) => others.has(n)).map((name) => ({ name, lines: all.filter((r) => r.entity_ref === name && !THEIR_OWN.includes(r.action)).length })).filter((d) => d.lines > 0);
  return { rows: all.filter(sure), doubtful };
}

function personFile(db: Db, viewer: User, person: User, today: string): Dossier {
  const rows = trainingOf(db, person.id), href = canSeeRecordOf(db, viewer, person) ? `/training/record/${encodeURIComponent(person.hr_id)}` : null;
  const kept = rows.filter((r) => r.kind !== "correction"), counted = kept.filter((r) => r.status !== "superseded");
  const induction = counted.filter((r) => r.kind === "induction"), inducted = induction.find((r) => r.status === "done");
  const isRead = (r: TrainingRow) => r.kind !== "induction" && r.kind !== "external";
  const reads = counted.filter(isRead), done = reads.filter((r) => r.status === "done"), late = reads.filter((r) => r.status === "open" && r.due_on < today);
  // What was taken off before they read it: with a reason when they moved or its session was cancelled; without one, its issue was withdrawn.
  const gone = kept.filter((r) => isRead(r) && r.status === "superseded").map((r) => ({ ...r, ended: (db.prepare("SELECT obsolete_on FROM issues WHERE id = ?").get(r.issue_id) as { obsolete_on: string | null } | undefined)?.obsolete_on ?? null }));
  const neverRead = gone.filter((r) => !r.reason && r.ended && r.due_on < r.ended);
  const line = (r: TrainingRow) => [r.title, showDate(r.due_on), `${r.status === "done" ? `${showCompleted(r)}.` : r.due_on < today ? "Not yet, and late." : "Not yet."}${corrected(db, r.id)}`, testsSaid(db, [r.id])];
  const goneLine = (r: (typeof gone)[number]) => [r.title, showDate(r.due_on), r.reason ? `Never read, and no longer asked of them. ${withStop(r.reason)}` : r.ended ? `Never read. It was withdrawn on ${showDate(r.ended)}.` : "Never read, and no longer asked of them.", testsSaid(db, [r.id])];
  const scans = (list: TrainingRow[]): Paper[] => list.flatMap((r) => (r.file_sha256 ? [{ name: `The scan of ${r.title}`, sha256: r.file_sha256 }] : []));

  // What their job title is asked to read, and nobody gave them.
  const chosen = db.prepare(
    `SELECT d.code, d.title, i.id AS issue_id FROM matrix m JOIN documents d ON d.id = m.document_id AND d.cancelled = 0 LEFT JOIN issues i ON i.document_id = d.id AND i.status = 'effective' WHERE m.job_title = ? ORDER BY d.code`,
  ).all(person.job_title) as { code: string; title: string; issue_id: number | null }[];
  const never = person.status === "active" ? chosen.filter((c) => c.issue_id && !counted.some((r) => r.issue_id === c.issue_id)) : [];
  const certificates = certificatesOf(db, person.id);
  const stateOfCert = (c: (typeof certificates)[number]) => certificateState(c, today);
  const outside = counted.filter((r) => r.kind === "external");
  const { rows: events, doubtful } = personTrail(db, person, certificates.map((c) => c.number));

  return whole({
    about: "person", id: person.id, issue: null, title: person.name, under: [person.job_title, person.department, person.status === "active" ? "" : `Left on ${showDate(person.left_on) || "a day that is not written"}`].filter(Boolean).join(". "),
    parts: [
      part({ key: "joined", title: "Joined Sato", says: showDate(person.joined_on), missing: person.joined_on ? [] : ["The day they joined"] }),
      part({
        key: "induction", title: "Induction", href, says: inducted ? `Finished: ${showCompleted(inducted)}. ${testsSaid(db, [inducted.id], "It had no test")}.${corrected(db, inducted.id)}` : "",
        missing: inducted ? [] : [induction.length ? `The induction, which was due on ${showDate(induction[0].due_on)}` : "The induction"], papers: scans(induction),
      }),
      part({
        key: "read", title: "What they read and signed", href,
        says: reads.length || gone.length ? `${done.length} of ${reads.length}, each with the day and the hour${gone.length ? `. ${gone.length} more ${gone.length === 1 ? "was" : "were"} taken off before they read ${gone.length === 1 ? "it" : "them"}` : ""}${withCorrections(reads.filter((r) => corrected(db, r.id)).length)}` : "",
        missing: [
          ...(chosen.length || person.status !== "active" ? [] : ["Any document chosen for their job title"]), ...late.map((r) => `${r.title}, which was due on ${showDate(r.due_on)}`),
          ...neverRead.map((r) => `${r.title}, which was due on ${showDate(r.due_on)} and was never read. It was withdrawn on ${showDate(r.ended)}`),
          ...never.map((c) => `${c.code} ${c.title}, which their job title asks for`), ...(reads.length || never.length || !chosen.length ? [] : ["Anything they read"]),
        ],
        columns: ["Training", "Due", "Read and signed", "Test"], rows: [...reads.map(line), ...gone.map(goneLine)], papers: scans(reads),
      }),
      part({
        key: "certificates", title: "Certificates", says: certificates.length ? certificates.map((c) => `${c.number}, ${CERTIFICATE_STATE[stateOfCert(c)].toLowerCase()}`).join(". ") : "None. A certificate is given for a training with a test",
        missing: certificates.filter((c) => stateOfCert(c) === "expired" && !certificates.some((x) => x.code === c.code && stateOfCert(x) === "valid")).map((c) => `A valid certificate in place of ${c.number}, which expired on ${showDate(c.valid_until)}`),
        columns: ["Certificate", "Training", "Score", "Completed", "Valid until", "Where it stands"], rows: certificates.map((c) => [c.number, [c.code, c.title].filter(Boolean).join(" "), `${c.score}%`, showDate(c.completed_on), showDate(c.valid_until) || "Does not expire", CERTIFICATE_STATE[stateOfCert(c)]]),
      }),
      part({
        key: "outside", title: "Trained outside AEGIS", href, says: outside.length ? countOf(outside.length, "training") : "Nothing is written", columns: ["Training", "Held on", "Scan"],
        rows: outside.map((r) => [r.title, `${showCompleted(r)}.${corrected(db, r.id)}`, r.file_sha256 ? "Kept in AEGIS" : "Not in AEGIS"]), missing: outside.filter((r) => !r.file_sha256).map((r) => `The scan of ${r.title}`), papers: scans(outside),
      }),
      trailPart("The audit trail of their training", events, {
        href: `/audit?ref=${encodeURIComponent(person.name)}`, ...(events.length ? {} : { says: "No line yet" }),
        missing: doubtful.map((d) => `${countOf(d.lines, "line")} of the audit trail under the name ${d.name}, which somebody else has or had too. AEGIS cannot say from the name whose ${d.lines === 1 ? "it is" : "they are"}; Quality reads ${d.lines === 1 ? "it" : "them"} in the audit trail`),
      }),
    ],
  });
}
