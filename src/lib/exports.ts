import { AegisError, audit, recordEvent, searchAudit, type AuditQuery } from "./audit.ts";
import { canSeeIssue, codeWithVersion, getDocumentById, getIssue, isReviewerOf, pad, registerFor, STATUS_LABELS } from "./documents.ts";
import { readFile } from "./files.ts";
import type { Db } from "./store/db.ts";
import { cairoDay, datesIn, nowIso, showDate, showTime } from "./time.ts";
import { canSeeRecordOf, showCompleted, trainingOf, type TrainingRow } from "./training.ts";
import { attemptsOf, certificateOf, retrainingAfter } from "./training-attempts.ts";
import { accessReport, actorOf, assertCan, userByHrId, type User } from "./users.ts";
import { markUncontrolled, tableDocx, type WordTable } from "./word.ts";

/**
 * DC-18: export as PDF or as Word. The PDF of a document is its stamped copy (DC-11, the files route); a list
 * or record prints or saves as PDF from its own page, and the print is recorded (AT-01). The Word copy is made
 * here: it says "Uncontrolled copy" and the issue on every page, it is never a controlled copy, and every one
 * is written to the audit trail with who, what, which issue and when. Only the roles holding the export right
 * (CAN.exportCopies, the Inspector among them) may take one.
 */
export type WordFile = { name: string; bytes: Buffer };

const fileName = (s: string) => `${s.replace(/[^\w .-]/g, "_")} uncontrolled copy.docx`;

/** The line on every page of a Word copy. */
export function wordBanner(user: Pick<User, "name">, what: string, at = nowIso()): string {
  return `Uncontrolled copy · ${what} · exported by ${user.name} on ${showTime(at)} · the controlled copy is in AEGIS`;
}

/** The Word copy of one issue of a policy, SOP, form or manual, made from its Word source. */
export function issueWordCopy(db: Db, filesDir: string, user: User, issueId: number, at = nowIso()): WordFile {
  assertCan(user, "exportCopies");
  const issue = getIssue(db, issueId);
  const doc = issue ? getDocumentById(db, issue.document_id) : null;
  if (!issue || !doc || !canSeeIssue(user, issue, isReviewerOf(db, user.id, issue.id))) throw new AegisError("Unknown issue.");
  if (!issue.word_sha256) throw new AegisError("This issue has no Word source yet. Document Control can attach it on the document's page.");
  const label = `${codeWithVersion(doc, issue.issue_no)} issue ${pad(issue.issue_no, 2)}`;
  const state = issue.status === "effective" ? "" : ` (${STATUS_LABELS[issue.status]}, not for use)`;
  const bytes = markUncontrolled(readFile(filesDir, issue.word_sha256), wordBanner(user, `${label}${state}`, at));
  recordEvent(db, actorOf(user), {
    action: "Exported as Word", entity: "document", ref: doc.code,
    summary: `${user.name} exported ${label} (${STATUS_LABELS[issue.status]}) as an uncontrolled Word copy.`,
    after: { issue: issue.issue_no, status: issue.status, source: issue.word_sha256 },
  }, at);
  return { name: fileName(`${codeWithVersion(doc, issue.issue_no)} issue ${pad(issue.issue_no, 2)}`), bytes };
}

export type WordList = { kind: "master-list" } | { kind: "access-report" } | { kind: "training-record"; hrId: string } | { kind: "audit-trail"; query: AuditQuery };

const TRAINING_STATUS: Record<string, string> = { open: "Open", done: "Done", superseded: "Superseded" };

/** The result of one training item: each attempt at its test with the retraining after it, or the score Quality recorded; then its certificate. */
function testLines(db: Db, r: TrainingRow): string[] {
  const attempts = attemptsOf(db, r.id).filter((a) => a.marked_at);
  const number = certificateOf(db, r.id);
  const lines = attempts.flatMap((a) => {
    const after = retrainingAfter(db, a.id);
    return [
      `Test, attempt ${a.no}, ${showDate(cairoDay(a.marked_at!))}: ${a.score}%, ${a.passed ? "passed" : "not passed"}`,
      ...(after ? [`Retrained by ${after.trainer} on ${showDate(after.given_on)}`, ...(after.raised_on ? [`Raised to HR and the department manager on ${showDate(after.raised_on)}`] : [])] : []),
    ];
  });
  if (!attempts.length && r.score !== null) lines.push(`Score ${r.score}${r.passed === null ? "" : r.passed ? ", passed" : ", not passed"}`);
  return number ? [...lines, `Certificate ${number}`] : lines;
}

/** The Word copy of a list or record: the master list, the access report, a training record or the audit trail. */
export function listWordCopy(db: Db, user: User, list: WordList, at = nowIso()): WordFile {
  assertCan(user, "exportCopies");
  const day = cairoDay(at);
  let table: Omit<WordTable, "banner">;
  let what: string;
  if (list.kind === "master-list") {
    const rows = registerFor(db, user);
    what = `master list of controlled documents, ${showDate(day)}`;
    table = {
      title: "Master list of controlled documents",
      lines: [`${rows.length} documents on ${showDate(day)}. The working issue of each is shown; the signed paper master list stays the official record.`],
      columns: [
        { label: "Code", width: 11 }, { label: "Title", width: 30 }, { label: "Kind", width: 8 }, { label: "Issue", width: 6 }, { label: "Issue date", width: 10 },
        { label: "Effective", width: 10 }, { label: "Next review", width: 10 }, { label: "Process owner", width: 14 }, { label: "Status", width: 11 },
      ],
      rows: rows.map((r) => [
        r.code, r.title, r.type, r.issue_no ? pad(r.issue_no, 2) : "", showDate(r.issue_date), showDate(r.effective_date), showDate(r.next_review_date), r.process_owner,
        [r.status ? STATUS_LABELS[r.status as keyof typeof STATUS_LABELS] : "No Effective issue", r.open_status ? `${STATUS_LABELS[r.open_status]} in progress` : ""].filter(Boolean).join("\n"),
      ]),
      landscape: true,
    };
  } else if (list.kind === "access-report") {
    const rows = accessReport(db);
    what = `user access report, ${showDate(day)}`;
    table = {
      title: "User access report",
      lines: [`Every user, role, status and last sign-in on ${showDate(day)}, for the periodic access review.`],
      columns: [{ label: "Name", width: 18 }, { label: "Job title", width: 18 }, { label: "Department", width: 14 }, { label: "Status", width: 9 }, { label: "Roles", width: 24 }, { label: "Last sign-in", width: 17 }],
      rows: rows.map((r) => [r.name, r.jobTitle, r.department ?? "", r.status, r.roles.join("\n"), r.lastSignIn ? showTime(r.lastSignIn) : "Never"]),
      landscape: true,
    };
  } else if (list.kind === "training-record") {
    const person = userByHrId(db, list.hrId);
    if (!person || !canSeeRecordOf(db, user, person)) throw new AegisError("Unknown person.");
    const rows = trainingOf(db, person.id);
    what = `training record of ${person.name}, ${showDate(day)}`;
    table = {
      title: `Training record · ${person.name}`,
      lines: [`${person.job_title}. Every document and issue with its due date, confirmation and status, on ${showDate(day)}.`],
      columns: [{ label: "Document or training", width: 34 }, { label: "Due", width: 12 }, { label: "Status", width: 11 }, { label: "Confirmed", width: 18 }, { label: "Result", width: 25 }],
      rows: rows.map((r) => [
        r.title, showDate(r.due_on), TRAINING_STATUS[r.status] ?? r.status, showCompleted(r),
        [...testLines(db, r), datesIn(r.statement ?? ""), r.reason ?? ""].filter(Boolean).join("\n"),
      ]),
    };
  } else {
    assertCan(user, "readAudit");
    const rows = searchAudit(db, { ...list.query, limit: 1_000_000 });
    const q = list.query;
    const filters = [q.person && `person "${q.person}"`, q.ref && `record "${q.ref}"`, q.action && `action "${q.action}"`, q.from && `from ${showDate(q.from)}`, q.to && `to ${showDate(q.to)}`].filter(Boolean);
    what = `audit trail, ${showDate(day)}`;
    table = {
      title: "Audit trail",
      lines: [`${rows.length} records${filters.length ? `, for ${filters.join(", ")}` : ""}. Times are Cairo time.`],
      columns: [{ label: "No.", width: 6 }, { label: "Time", width: 15 }, { label: "Person", width: 14 }, { label: "Action", width: 15 }, { label: "Record", width: 11 }, { label: "What happened", width: 30 }, { label: "Reason", width: 15 }],
      rows: rows.map((r) => [String(r.seq), showTime(r.at), r.actor_name, r.action, r.entity_ref, r.summary, r.reason ?? ""]),
      landscape: true,
    };
  }
  const bytes = tableDocx({ ...table, banner: wordBanner(user, what, at) });
  recordEvent(db, actorOf(user), {
    action: "Exported as Word", entity: "report", ref: list.kind,
    summary: `${user.name} exported the ${what} as an uncontrolled Word copy (${table.rows.length} rows).`,
    after: list.kind === "audit-trail" ? { ...list.query } : list.kind === "training-record" ? { person: list.hrId } : null,
  }, at);
  return { name: fileName(`AEGIS ${table.title} ${day}`), bytes };
}
