import { AegisError } from "./audit.ts";
import { changesToMake, linesOf, nextReviewDue, openAccessReview, startDetail, waitingOn, whyNotClose as accessLeft } from "./access-review.ts";
import { codeWithVersion, getDocument, getIssue, myReviews, waits, type DocType } from "./documents.ts";
import { copyTasks } from "./copies.ts";
import { beforeTheDay, decidesEffect, signerGone } from "./effect-day.ts";
import { askedFor, stageOf, travelsWith } from "./pack.ts";
import { commentsTogether, unsentNotes } from "./review-notes.ts";
import { answeredBefore, canSettle, papersToMake, silentReviews } from "./review-round.ts";
import { sopOfAction } from "./request-links.ts";
import { periodicLines, requestLines, throughSop } from "./requests-todo.ts";
import { isBegun } from "./sop-writing.ts";
import { QUIET_DAYS, requestsOfIssue } from "./sop-requests.ts";
import { GAP_ORDER, GAPS, mendsGap, openGaps, type GapKind } from "./gaps.ts";
import { monthSaid } from "./month-days.ts";
import { pages, toGiveByHand } from "./month-pages.ts";
import { canGiveFeedback, myFeedback, waitingFeedback } from "./feedback.ts";
import { issueName, issueNumber, listIssues, missingToClear } from "./issue-manager.ts";
import { actionsOf, whyNotClose } from "./issue-workflow.ts";
import { capaLine } from "./capa.ts";
import { AREAS, changeLine, myAssessments, type ChangeLine } from "./change-control.ts";
import { APPROVER, isOpenAction, isQuality, KIND, listRecords, QUALITY, recordHref, stateName, weightOf, type Kind, type Next, type QaAction, type QaRecord } from "./quality-record.ts";
import { dutyWith as complaintWith, isMine as complaintMine, listComplaints, withPv } from "./complaint.ts";
import { programmeDuties } from "./audit-plan.ts";
import { canNow, dutyWith as ncWith, isMine as ncMine, listReports } from "./nonconformance.ts";
import { dutyWith as dvWith, isMine as dvMine, listDeviations } from "./deviation.ts";
import { dutyWith as releaseWith, holdsStanding, isMine as releaseMine, listReleases } from "./release.ts";
import { aboutAudit, isMine as auditMine, listAudits, noticeDue, STEPS as AUDIT_STEPS, stepOpen, wordWithNotice, type AuditDuty, type StepKind as AuditStep } from "./audit-record.ts";
import type { Duty } from "./quality-steps.ts";
import { dutyWith, isMine, lastMock, listRecalls } from "./recall.ts";
import { checkDue, checksDue } from "./recall-contacts.ts";
import { lineOf, notesOf, reportsBy, sortsOf, standingOf, waitingReports } from "./report.ts";
import { answerSaid, answersOf, callKey, pvPeople, pvSignsIn, questionKey, questionsToFinish, readsSafety, ceoToTell, toCall, waitingQuestions, waitsSince, wantsNumber, whoHasIt } from "./safety.ts";
import { yearToWrite } from "./holidays.ts";
import { openDesk, passedTo, type Hands, type Owner } from "./one-owner.ts";
import type { Db } from "./store/db.ts";
import { addDays, addWorkingDays, cairoDay, isDay, momentOf, nowIso, sameWorkingDay, showDate } from "./time.ts";
import { trainingOf, type TrainingRow } from "./training.ts";
import { CERT_WARN_DAYS, expiringCertificates, turnOf, waitingForDay, waitingRetraining } from "./training-attempts.ts";
import { issuesMissingTest, listTests, needFor, subjectName, whyNotApprove } from "./training-tests.ts";
import { can, getUser, has, isPv, type User } from "./users.ts";
import { countOf } from "./words.ts";

/**
 * NV-05: one list of what waits for a person, from every part of AEGIS. Incoming waits for them, Outgoing is what they
 * sent and others still hold, Notifications tell them something, Reminders are their own. The list is read from the
 * records each time: an item leaves Incoming or Outgoing only when the work is done, never because someone hid it.
 * GEN-14: what several people may do is Incoming for one of them, and Outgoing, with that person's name, for the others.
 */
export const TODO_GROUPS = ["incoming", "outgoing", "notifications", "reminders"] as const;
export type TodoGroup = (typeof TODO_GROUPS)[number];
export const TODO_LABELS: Record<TodoGroup, string> = { incoming: "Incoming", outgoing: "Outgoing", notifications: "Notifications", reminders: "Reminders" };

export const TODO_LABELS_AR: Record<TodoGroup, string> = { incoming: "المطلوب منك", outgoing: "عند غيرك", notifications: "جديد", reminders: "تذكيراتك" };
/** The part of AEGIS a line comes from, for whoever reads it in Arabic. */
export const MODULE_AR: Record<TodoItem["module"], string> = {
  Documents: "الوثائق", Training: "التدريب", "Staff link": "قائمة الموظفين", Access: "الحسابات", Issues: "المشاكل", CAPA: "CAPA", Changes: "التغييرات", Complaints: "الشكاوى", Recalls: "الاسترجاع", Audits: "التدقيق", Releases: "التشغيلات", "Non-conformance": "عدم المطابقة", Deviations: "الانحرافات", Reports: "البلاغات", Month: "الشهر", Safety: "اليقظة الدوائية", System: "النظام", Reminders: "تذكيراتك",
};

export type TodoItem = {
  key: string;
  group: TodoGroup;
  module: "Documents" | "Training" | "Staff link" | "Access" | "Issues" | "CAPA" | "Changes" | "Complaints" | "Recalls" | "Audits" | "Releases" | "Non-conformance" | "Deviations" | "Reports" | "Safety" | "Month" | "System" | "Reminders";
  title: string;
  detail: string;
  href: string;
  /** A Cairo calendar day, or null when nothing is due. */
  due: string | null;
  /** When it was given to the person. */
  since: string;
  urgent: boolean;
  /** A notification or a reminder can be cleared by the person; work cannot. */
  clearable: boolean;
  /** GEN-06: harm to a patient stands before everything, then a real recall. */
  first: 0 | 1 | 2;
  /** MS-03: a step that protects nobody by itself waits for the message of the morning; one that comes back on a new day under the same name is told on that day; what is missing in AEGIS itself is on Home and never told (GP-01). */
  tells?: "wait" | "day" | "never";
  /** MS-03: it is sent to the Authority, so its last day is told at once. */
  authority?: true;
  /** GEN-14: whose it may be, when it is not one person's alone. */
  hands?: Hands;
  /** GEN-15: who can give it to another person, when it is this person's alone. Without one, nobody else may do it. */
  sender?: Hands;
  /** The record it is about, as the audit trail names it. */
  on?: [entity: string, ref: string];
  /** Who has it, when it is not this person. */
  with?: Owner;
  /** Why it came to this person from another. */
  note?: string;
  /** GEN-15: where work that was sent back is given to the right person. */
  opens?: string;
  /** An outgoing line: the key it has with whoever has it, and what it says once that person is known. */
  asks?: { key: string; says: (who: string) => string };
};

const DAYS_NEW = 14;
/** The yearly mock recall comes into the list this many days before it is due. */
const MOCK_DAYS = 30;
/** The work on a planned audit comes into the list this many days before its notice is due, so a plan of a year does not fill a list in January. */
const AUDIT_DAYS = 30;

/** DC-32: a review this many days past its due day is shown to the Quality Approvers as well. */
const DAYS_BEFORE_QUALITY_SEES = 7;

type OpenIssue = { id: number; issue_no: number; status: "draft" | "in_review" | "approved"; author_id: number; author: string; created_at: string; code: string; title: string; type: DocType };

/** Document Control, in the lists: whoever prepares the document comes first, when they are of Document Control. */
const control = (code: string, ...first: (number | null)[]): Hands => ({ right: "manageDocuments", first, on: ["document", code] });
/** Who can give a person's own part of a record to another: the one who follows it, or Quality when they do so themselves. */
const follower = (user: User, r: { owner_id: number; kind: string; number: string }): Hands => ({ right: "manageIssues", people: [r.owner_id], first: [r.owner_id], when: (u) => u.id !== user.id, on: [r.kind, r.number] });

/**
 * Everything this person may do or is told, before AEGIS says whose it is (GEN-14). It is what the list was until 1.68, and
 * the tests hold the new list against it line by line: nothing may fall out. `now` is the moment it is read at: Pharmacovigilance
 * is given hours, not days (RP-05).
 */
export function allWorkOf(db: Db, user: User, today = cairoDay(), now = momentOf(today)): TodoItem[] {
  const out: TodoItem[] = [];
  const cleared = new Set((db.prepare("SELECT notice FROM cleared_notices WHERE user_id = ?").all(user.id) as { notice: string }[]).map((r) => r.notice));
  // RP-07: whoever reported something hears of it as their report, not of the record of Quality it became.
  const fromTheirs = new Set((db.prepare("SELECT 'qa-ended:' || r.id AS key FROM report_sorts s JOIN reports p ON p.id = s.report_id JOIN qa_records r ON r.id = s.record_id WHERE p.by_id = ? AND r.owner_id <> ?").all(user.id, user.id) as { key: string }[]).map((r) => r.key));
  const add: Add = (item) => {
    if ((item.clearable && cleared.has(item.key)) || fromTheirs.has(item.key)) return;
    out.push({ ...item, urgent: item.urgent ?? (item.due !== null && item.due < today), clearable: item.clearable ?? false, first: item.first ?? 2 });
  };

  for (const t of trainingOf(db, user.id)) {
    if (t.status === "open") add({ key: `training:${t.id}`, module: "Training", title: t.title, href: `/training#t${t.id}`, due: t.due_on, since: t.assigned_at, on: ["training", user.name], ...trainingStep(db, user, t) });
  }

  // TR-22: a certificate of their own that has expired, or expires within CERT_WARN_DAYS. Those of the others a line
  // manager, Quality or the Inspector may see are listed together on Home.
  for (const c of expiringCertificates(db, user, today).filter((x) => x.user_id === user.id)) {
    const until = c.valid_until!;
    add({
      key: `cert-${c.expired ? "expired" : "soon"}:${c.number}`, group: "notifications", module: "Training", title: `${subjectName(c)} ${c.title}`,
      detail: c.expired ? `Your certificate expired on ${showDate(until)}. Passing the yearly refresher gives a new one` : `Your certificate expires on ${showDate(until)}. Passing the yearly refresher gives a new one`,
      href: `/training/certificate/${c.number}`, due: null, since: `${c.expired ? until : addDays(until, -CERT_WARN_DAYS)}T00:00:00.000Z`, urgent: c.expired, clearable: true,
    });
  }

  for (const r of myReviews(db, user.id)) {
    const assigned = db.prepare(
      "SELECT r.assigned_at, EXISTS (SELECT 1 FROM reviews b WHERE b.issue_id = r.issue_id AND b.reviewer_id = r.reviewer_id AND b.responded_at IS NOT NULL) AS again FROM reviews r WHERE r.id = ?",
    ).get(r.id) as { assigned_at: string; again: number };
    const written = unsentNotes(db, r.issue_id, user.id).length;
    add({ key: `review:${r.id}`, group: "incoming", module: "Documents", title: `${codeWithVersion(r, r.issue_no)} ${r.title}`, detail: assigned.again ? "Changed since you answered. Read what changed and answer again" : written ? `You wrote ${countOf(written, "comment")}. Read on, then send your answer` : "Draft for your review", href: `/documents/${r.code}/review`, due: r.due_on, since: assigned.assigned_at, on: ["document", r.code], sender: control(r.code) });
  }

  const controller = can(user, "manageDocuments");
  const approver = can(user, "approveQuality");
  const open = db.prepare(
    `SELECT i.id, i.issue_no, i.status, i.author_id, u.name AS author, i.created_at, d.code, d.title, d.type
     FROM issues i JOIN documents d ON d.id = i.document_id JOIN users u ON u.id = i.author_id WHERE i.status IN ('draft', 'in_review') ORDER BY i.id`,
  ).all() as OpenIssue[];
  for (const i of open) {
    if (travelsWith(db, getDocument(db, i.code)!)) continue; // DC-21: a form on its way with its SOP is the SOP's work, not another task
    const base = { module: "Documents" as const, title: `${codeWithVersion(i, i.issue_no)} ${i.title}`, href: `/documents/${i.code}`, since: i.created_at, on: ["document", i.code] as [string, string] };
    const mine = i.author_id === user.id;
    const hands = control(i.code, i.author_id);
    const signs: Hands = { right: "approveQuality", when: (u) => u.id !== i.author_id && !can(u, "manageDocuments"), on: ["document", i.code] };
    if (i.status === "draft") {
      const ready = stageOf(db, getIssue(db, i.id)!) === "send";
      // DC-33: comments came back. They are its author's to answer, and the author sends it back.
      const asked = askedFor(db, i.id);
      if (asked.length) {
        const who = asked.filter((r) => r.outcome === "comments").map((r) => r.reviewer_name).join(", ");
        const since = asked.map((r) => r.responded_at ?? "").sort().at(-1)!, left = commentsTogether(db, i.id).reduce((n, x) => n + x.left.length, 0);
        if (canSettle(db, user, i.id)) add({ ...base, since, key: `settle:${i.id}`, group: "incoming", detail: "Two rounds of comments. Decide, or leave it with its author", due: null, hands: { right: "approveQuality", when: (u) => canSettle(db, u, i.id), on: base.on } });
        if (mine) add({ ...base, since, key: `comments:${i.id}`, group: "incoming", detail: `${who} asked for changes. ${left ? `${countOf(left, "comment")} to answer` : "Make them or answer"}, then send it back`, due: null, sender: hands });
        else if (controller) add({ ...base, since, key: `await-reply:${i.id}`, group: "outgoing", detail: `With ${i.author}, to answer the comments of ${who}`, due: null });
        continue;
      }
      // DC-46: two weeks after it was agreed, with nothing written: whoever asked for it may not need it any more.
      const quiet = mine && !ready && cairoDay(i.created_at) <= addDays(today, -QUIET_DAYS) && !isBegun(db, i.id) && requestsOfIssue(db, i.id).length > 0;
      if (mine && !ready) add({ ...base, key: `draft:${i.id}`, group: "incoming", detail: quiet ? "Nothing is written after two weeks. Write it, or delete the draft if nobody needs it" : "Your draft to finish", due: null, sender: hands });
      else if (controller && ready) add({ ...base, key: `send:${i.id}`, group: "incoming", detail: "Draft ready to send for review", due: null, hands });
      else if (controller) add({ ...base, key: `await-draft:${i.id}`, group: "outgoing", detail: `Draft being written by ${i.author}`, due: null });
      else if (mine) add({ ...base, key: `await-send:${i.id}`, group: "outgoing", due: null, hands, ...withWhom(`send:${i.id}`, "Document Control", "to send for review") });
      continue;
    }
    const waiting = db.prepare(
      `SELECT u.name, r.due_on FROM reviews r JOIN users u ON u.id = r.reviewer_id
       WHERE r.issue_id = ? AND ${waits("r")} AND r.round = (SELECT MAX(round) FROM reviews WHERE issue_id = ?) ORDER BY u.name`,
    ).all(i.id, i.id) as { name: string; due_on: string }[];
    // DC-31: nobody can answer or sign while a paper says what its document said before.
    const papers = papersToMake(db, i.id).map((p) => p.doc.code).join(", ");
    if (papers && (controller || mine)) add({ ...base, key: `paper:${i.id}`, group: "incoming", detail: `The paper of ${papers} is to be made again, then its reviewers can answer`, due: null, hands: { ...hands, people: [i.author_id] } });
    if (waiting.length) {
      if (controller || mine) add({ ...base, key: `await-review:${i.id}`, group: "outgoing", detail: `In review with ${waiting.map((w) => w.name).join(", ")}`, due: waiting.map((w) => w.due_on).sort()[0] });
    } else if (answeredBefore(db, i.id).length) {
      if (controller) add({ ...base, key: `review-again:${i.id}`, group: "incoming", detail: "It changed after its review. Open it and send it again", due: null, hands });
      else if (mine) add({ ...base, key: `await-again:${i.id}`, group: "outgoing", due: null, hands, ...withWhom(`review-again:${i.id}`, "Document Control", "to send it again: it changed after its review") });
    } else if (controller) add({ ...base, key: `approve:${i.id}`, group: "incoming", detail: "Reviewed. Record the signed approval or return it", due: null, hands });
    else if (approver && !mine) add({ ...base, key: `sign:${i.id}`, group: "incoming", detail: "Reviewed. The paper original is ready for your signature", due: null, hands: signs });
    else if (mine) add({ ...base, key: `await-approval:${i.id}`, group: "outgoing", detail: "Reviewed, waiting for approval", due: null });
  }

  // DC-32: a reviewer who has not answered in time, or cannot sign in. Document Control names another; a week on, Quality sees it too.
  if (controller || approver) {
    for (const r of silentReviews(db, today)) {
      const base = { module: "Documents" as const, title: `${r.code} ${r.title}`, href: `/documents/${r.code}`, due: r.due_on, since: r.assigned_at, urgent: true, hands: control(r.code) };
      // GEN-15: a review its reviewer gave back is one line already, with whoever has it back.
      if (controller) {
        if (!r.back) add({ ...base, key: `replace:${r.id}`, group: "incoming", detail: `${r.why} Name another reviewer` });
      } else if (addDays(r.due_on, DAYS_BEFORE_QUALITY_SEES) < today) {
        add({ ...base, key: `silent:${r.id}`, group: "outgoing", ...(r.back ? { detail: `${r.why} With ${r.back.name}, to name another reviewer`, hands: undefined } : withWhom(`replace:${r.id}`, "Document Control", "to name another reviewer", `${r.why} `)) });
      }
    }
  }
  // DC-35: approved, its day is close, and people have not signed yet.
  for (const w of controller || approver ? beforeTheDay(db, today) : []) {
    const base = { module: "Documents" as const, title: `${codeWithVersion(w.doc, w.issue.issue_no)} ${w.doc.title}`, href: `/documents/${w.doc.code}`, due: w.issue.effective_date, since: `${w.issue.approved_on}T10:00:00.000Z` };
    const waitsForThem = `${countOf(w.people.length, "person has", "people have")} not signed that they read it`;
    if (w.signature && user.id === w.issue.approver_id) add({ ...base, key: `signature:${w.issue.id}`, group: "incoming", detail: "Its author recorded your signed original. Confirm that the signature is yours" });
    else if (w.signature && signerGone(db, w.issue) && decidesEffect(db, user, w.issue.id)) add({ ...base, key: `signature:${w.issue.id}`, group: "incoming", detail: "Its author recorded the signed original, and whoever signed it can no longer confirm the signature. Confirm it", hands: { right: "approveQuality", when: (u) => decidesEffect(db, u, w.issue.id), on: ["document", w.doc.code] } });
    else if (w.people.length && decidesEffect(db, user, w.issue.id) && !w.decided) add({ ...base, key: `effect:${w.issue.id}`, group: "incoming", detail: `${waitsForThem}. Let it take effect, or wait for them`, hands: { right: "approveQuality", when: (u) => decidesEffect(db, u, w.issue.id), first: [w.issue.approver_id], on: ["document", w.doc.code] } });
    else if (w.people.length || w.signature) add({ ...base, key: `await-effect:${w.issue.id}`, group: "outgoing", detail: w.people.length ? `${waitsForThem}. It waits for them${w.decided ? "" : ", or for the Quality Approver's word"}` : "With the person who signed it, to confirm the signature" });
  }

  for (const l of [...requestLines(db, user, today), ...periodicLines(db, user, today)]) add({ ...l, module: "Documents" });
  if (controller) {
    for (const f of waitingFeedback(db)) add({ key: `feedback:${f.id}`, group: "incoming", module: "Documents", title: `${f.code} ${f.title}`, detail: `Feedback from ${f.from_name} to answer`, href: `/navigator/feedback?id=${f.id}`, due: f.due_on, since: f.given_at, hands: control(f.code) });
  }
  if (can(user, "runOperations")) {
    for (const r of db.prepare("SELECT id, at, detail FROM staff_reads WHERE result = 'held' ORDER BY id").all() as { id: number; at: string; detail: string }[]) {
      add({ key: `held:${r.id}`, group: "incoming", module: "Staff link", title: "A staff-list read is held", detail: r.detail || "Release it or discard it", href: "/staff-link", due: null, since: r.at, urgent: true, hands: { right: "runOperations" } });
    }
  }

  lockedToDo(db, user, add);
  const list = can(user, "runOperations") ? yearToWrite(db, today) : null;
  if (list) add({ key: `holidays:${list.year}`, group: "incoming", module: "System", title: `Official holidays of ${list.year}`, detail: "Write them, so a deadline never falls on one", href: "/system#holidays", due: list.due, since: `${list.since}T00:00:00.000Z`, hands: { right: "runOperations" } });

  for (const t of copyTasks(db, user, today)) add({ ...t, module: "Documents" });
  testsToDo(db, user, add);
  issuesToDo(db, user, today, add);
  for (const kind of ["capa", "change"] as const) recordsToDo(db, user, kind, today, add);
  reportsToDo(db, user, today, add);
  safetyToDo(db, user, now, add);
  complaintsToDo(db, user, today, add);
  recallsToDo(db, user, today, add);
  auditsToDo(db, user, today, add);
  releasesToDo(db, user, today, add);
  deviationsToDo(db, user, today, add);
  accessToDo(db, user, today, add);
  monthToDo(db, user, today, add);
  gapsToDo(db, user, add);

  if (canGiveFeedback(user)) {
    for (const f of myFeedback(db, user.id)) {
      const href = `/navigator/feedback?id=${f.id}`;
      if (!f.answered_at) add({ key: `my-feedback:${f.id}`, group: "outgoing", module: "Documents", title: `${f.code} ${f.title}`, href, due: f.due_on, since: f.given_at, hands: control(f.code), ...withWhom(`feedback:${f.id}`, "Document Control", "to answer your feedback") });
      else add({ key: `answer:${f.id}`, group: "notifications", module: "Documents", title: `${f.code} ${f.title}`, detail: `${f.answered_by_name} answered your feedback`, href, due: null, since: f.answered_at, clearable: true });
    }
  }

  // Told once about every issue that took effect for their job in the last two weeks; reading it is a training item of its own.
  for (const e of db.prepare(
    `SELECT i.id, i.issue_no, i.effective_date, d.code, d.title, d.type FROM issues i JOIN documents d ON d.id = i.document_id JOIN matrix m ON m.document_id = d.id
     WHERE i.status = 'effective' AND d.cancelled = 0 AND m.job_title = ? AND i.effective_date >= ? ORDER BY i.effective_date DESC`,
  ).all(user.job_title, addDays(today, -DAYS_NEW)) as { id: number; issue_no: number; effective_date: string; code: string; title: string; type: DocType }[]) {
    add({ key: `effective:${e.id}`, group: "notifications", module: "Documents", title: `${codeWithVersion(e, e.issue_no)} ${e.title}`, detail: e.issue_no === 1 ? "New document for your job, now Effective" : `Issue ${String(e.issue_no).padStart(2, "0")} is now Effective`, href: `/documents/${e.code}`, due: null, since: `${e.effective_date}T00:00:00.000Z`, clearable: true });
  }
  for (const n of db.prepare("SELECT id, subject, body, created_at FROM outbox WHERE to_user_id = ? ORDER BY id DESC LIMIT 100").all(user.id) as { id: number; subject: string; body: string; created_at: string }[]) {
    add({ key: `notice:${n.id}`, group: "notifications", module: noticeModule(n.subject), title: n.subject, detail: n.body, href: "/", due: null, since: n.created_at, clearable: true });
  }

  for (const r of db.prepare("SELECT id, title, note, due_on, created_at FROM reminders WHERE user_id = ? AND removed_at IS NULL ORDER BY due_on, id").all(user.id) as { id: number; title: string; note: string; due_on: string; created_at: string }[]) {
    add({ key: `reminder:${r.id}`, group: "reminders", module: "Reminders", title: r.title, detail: r.note, href: "", due: r.due_on, since: r.created_at, clearable: true });
  }
  return out;
}

/** Where a notice belongs, by how it begins. */
const noticeModule = (subject: string): TodoItem["module"] =>
  /password/i.test(subject) ? "Access" : /staff|phoenix/i.test(subject) ? "Staff link" : /train/i.test(subject) ? "Training" : "Documents";

type Add = (item: Omit<TodoItem, "urgent" | "clearable" | "first"> & { urgent?: boolean; clearable?: boolean; first?: 0 | 1 | 2 }) => void;

/** An outgoing line of a piece of work that one of several people has: AEGIS puts the name in the place of the office. */
function withWhom(key: string, office: string, to: string, before = ""): Pick<TodoItem, "detail" | "asks"> {
  const says = (who: string) => `${before}With ${who}, ${to}`;
  return { detail: says(office), asks: { key, says } };
}

/**
 * GEN-14: the person's own list. Of the people who may take a step one has it; the rest read who, and since when. What a
 * person said is not theirs waits with whoever gave it to them (GEN-15), and harm to a patient stays with both.
 */
export function todoFor(db: Db, user: User, today = cairoDay(), now = momentOf(today)): TodoItem[] {
  const desk = openDesk(db);
  /** The same line, read by someone who does not have it: the name of whoever has comes first. */
  const goesTo = (i: TodoItem, who: User, note?: string): TodoItem => ({ ...i, group: "outgoing", detail: `With ${who.name}: ${i.detail}`, with: { id: who.id, name: who.name }, ...(note ? { note } : {}) });
  const list = allWorkOf(db, user, today, now).map((i): TodoItem => {
    if (i.asks && i.hands) {
      const owner = desk.whose(i.asks.key, i.hands).owner;
      return owner ? { ...i, detail: i.asks.says(owner.name), with: { id: owner.id, name: owner.name } } : i;
    }
    if (i.group !== "incoming") return i;
    if (!i.hands) {
      const pass = desk.lastPass(i.key, user.id);
      if (!pass) return i;
      if (pass.to_id === user.id) return { ...i, note: `${pass.by_name} sent it back to you: ${pass.reason}` };
      const to = getUser(db, pass.to_id);
      // Whoever was asked can no longer act: it is this person's again, never nobody's.
      if (!to || !desk.takes(i.sender, to.id, user)) return i;
      return i.first === 0 ? { ...i, note: `With ${to.name} too, until one of you does it` } : goesTo(i, to, `You said it is not yours: ${pass.reason}`);
    }
    const { owner, able, pass } = desk.whose(i.key, i.hands);
    // A list never hides work: when the two readings of who may do it differ, it stays with the person who reads it.
    if (!owner || owner.id === user.id || !able.some((u) => u.id === user.id)) return pass && pass.to_id === user.id ? { ...i, note: `From ${pass.by_name}: ${pass.reason}` } : i;
    if (i.first === 0 && desk.passedBy(i.key, user.id)) return { ...i, note: `With ${owner.name} too, until one of you does it` };
    return goesTo(i, owner, pass?.by_id === user.id ? `You passed it on: ${pass.reason}` : undefined);
  });
  // What others say is not theirs, to give to the right person or send back.
  for (const p of passedTo(db, user.id)) {
    const holder = getUser(db, p.holder_id!);
    if (!holder) continue;
    const work = allWorkOf(db, holder, today, now).find((i) => i.key === p.item && i.group === "incoming" && !i.hands);
    if (!work || !desk.takes(work.sender, user.id, holder)) continue;
    list.push({ ...work, key: `back:${p.id}`, title: `${holder.name}: ${work.title}`, detail: `${holder.name} says it is not theirs. Give it to the right person, or send it back`, note: p.reason, href: `/not-mine?item=back:${p.id}`, opens: work.key.startsWith("training:") ? "/training/matrix" : work.href.replace(/\/review$/, ""), since: p.at, hands: undefined, sender: undefined });
  }
  return list;
}

/** MN-03, MN-04: the page of a month to read and sign, and the one the Chief Executive Officer cannot open for themselves. */
function monthToDo(db: Db, user: User, today: string, add: Add) {
  if (!isQuality(user)) return;
  for (const p of pages(db).filter((x) => !x.signed_at)) {
    const base = { module: "Month" as const, title: `The month: ${monthSaid(p.month)}`, href: `/month/${p.month}`, due: p.due_on, since: p.made_at, on: ["month", p.month] as [string, string], hands: { right: "approveQuality" } as Hands };
    const key = `month-sign:${p.month}`;
    if (can(user, "approveQuality")) add({ ...base, key, group: "incoming", detail: `Read what is late and what came back, and sign${p.passed_at ? ". It went on to the Chief Executive Officer unsigned" : ""}` });
    else if (p.due_on < today) add({ ...base, key: `month-wait:${p.month}`, group: "outgoing", ...withWhom(key, "the Quality Approver", "to read and sign it") });
  }
  for (const p of toGiveByHand(db)) {
    add({
      key: `month-give:${p.month}${p.signed_at ? "" : ":unsigned"}`, group: "incoming", module: "Month", title: `The month: ${monthSaid(p.month)}`, detail: "Print it, give it to the Chief Executive Officer, who cannot sign in, and write how", href: `/month/${p.month}#ceo`, due: null, since: (p.signed_at ?? p.passed_at)!,
      on: ["month", p.month], hands: { right: "manageIssues", first: [p.signed_by], on: ["month", p.month] },
    });
  }
}

const GAP_MODULE: Record<GapKind, TodoItem["module"]> = { sops: "Training", titles: "Training", passwords: "Access", roles: "Access", forms: "Documents" };
/** GP-01: what is missing, one line for each kind, with whoever can mend it. It stays until it is mended, and no message is sent. */
function gapsToDo(db: Db, user: User, add: Add) {
  if (!isQuality(user)) return;
  const open = openGaps(db);
  for (const kind of GAP_ORDER.filter((k) => mendsGap(user, k))) {
    const these = open.filter((g) => g.kind === kind), g = GAPS[kind];
    if (these.length) add({ key: `gaps:${kind}`, group: "incoming", module: GAP_MODULE[kind], title: g.title, detail: `${countOf(these.length, g.one, g.many)}. ${g.why}`, href: `/gaps#${kind}`, due: null, since: these[0].found_at, hands: { right: g.right }, tells: "never" });
  }
}

/** The access review comes into the System Administrators' list this many days before it is due. */
const ACCESS_REVIEW_DAYS = 14;

/** AC-13 to AC-15: starting the access review, confirming one's staff, the changes asked, and the close. */
function accessToDo(db: Db, user: User, today: string, add: Add) {
  const admin = can(user, "manageUsers");
  const r = openAccessReview(db);
  if (!r) {
    const due = nextReviewDue(db, today);
    if (admin && addDays(due, -ACCESS_REVIEW_DAYS) <= today) {
      add({ key: `access-start:${due}`, group: "incoming", module: "Access", title: "The access review", detail: startDetail(db), href: "/people/access-review", due, since: `${addDays(due, -ACCESS_REVIEW_DAYS)}T00:00:00.000Z`, hands: { right: "manageUsers" } });
    }
    return;
  }
  const href = `/people/access-review/${r.id}`;
  // AC-14: their own staff, and apart from them the people with no line manager, or whose line manager has left, whom one Quality Approver confirms (GEN-14).
  const confirm = (key: string, n: number, more: Partial<TodoItem>) => {
    if (n) add({ key: `${key}:${r.id}`, group: "incoming", module: "Access", title: `${r.number} The access review`, detail: `Confirm the access of ${countOf(n, "person", "people")}`, href, due: r.due_on, since: r.started_at, on: ["access review", r.number], ...more });
  };
  const mine = waitingOn(db, user, r.id);
  const alone = mine.filter((l) => l.confirmer_id !== user.id).length;
  confirm("access-confirm", mine.length - alone, { sender: { right: "manageUsers", when: (u) => u.id !== user.id } });
  confirm("access-quality", alone, { hands: { right: "approveQuality", when: (u) => waitingOn(db, u, r.id).some((l) => l.confirmer_id !== u.id), on: ["access review", r.number] } });
  const asked = changesToMake(linesOf(db, r.id));
  const changes = asked.filter((l) => l.user_id !== user.id);
  if (admin && changes.length) {
    add({ key: `access-changes:${r.id}`, group: "incoming", module: "Access", title: `${r.number} The access review`, detail: `Make the ${countOf(changes.length, "change")} asked, and record what was done`, href, due: r.due_on, since: r.started_at, hands: { right: "manageUsers", when: (u) => !asked.some((l) => l.user_id === u.id), on: ["access review", r.number] } });
  }
  if (has(user, "quality_approver") && !has(user, "system_admin") && !accessLeft(db, r.id).length) {
    add({ key: `access-close:${r.id}`, group: "incoming", module: "Access", title: `${r.number} The access review`, detail: "Everyone is confirmed: sign it closed", href, due: null, since: r.started_at, hands: { right: "approveQuality", when: (u) => !has(u, "system_admin"), on: ["access review", r.number] } });
  }
}

/**
 * AC-16: a locked account is somebody's work. Each System Administrator has it to unlock, once they have asked the person
 * who was trying; the person's line manager is told why they cannot sign in.
 */
function lockedToDo(db: Db, user: User, add: Add) {
  const admin = can(user, "manageUsers");
  const locked = db.prepare(
    `SELECT u.id, u.name, u.manager_hr_id,
       (SELECT MAX(e.at) FROM audit_events e WHERE e.action = 'Account locked' AND e.entity = 'user' AND e.entity_ref = u.name) AS since
     FROM users u WHERE u.locked = 1 AND u.status = 'active' AND u.id <> ? ORDER BY u.name`,
  ).all(user.id) as { id: number; name: string; manager_hr_id: string | null; since: string | null }[];
  for (const p of locked) {
    const since = p.since ?? nowIso();
    if (admin) add({ key: `unlock:${p.id}`, group: "incoming", module: "Access", title: `Unlock the account of ${p.name}`, detail: "Locked after wrong passwords or codes. Ask them first whether it was them", href: `/people/${p.id}`, due: null, since, urgent: true, hands: { right: "manageUsers", when: (u) => u.id !== p.id, on: ["user", p.name] } });
    else if (p.manager_hr_id && p.manager_hr_id.toLowerCase() === user.hr_id.toLowerCase()) add({ key: `locked-staff:${p.id}:${since}`, group: "notifications", module: "Access", title: `${p.name} cannot sign in`, detail: "The account is locked after wrong passwords or codes. A System Administrator unlocks it", href: "/", due: null, since, clearable: true });
  }
}

/** What an open training item waits for: the person, or Quality. */
function trainingStep(db: Db, user: User, t: TrainingRow): Pick<TodoItem, "group" | "detail" | "hands" | "sender" | "asks"> {
  const quality: Hands = { right: "manageTraining", when: (u) => u.id !== user.id };
  const need = needFor(db, t);
  if (need.state === "missing") return { group: "outgoing", hands: { right: "manageTraining" }, ...withWhom(`test-missing:${t.issue_id}`, "Quality", "to write the test of this issue") };
  if (need.state === "test" && t.passed !== 1) {
    const { turn, last } = turnOf(db, t);
    if (turn === "retraining") return { group: "outgoing", hands: quality, ...withWhom(`test-failed:${last!.id}`, "Quality", "to arrange your retraining", "Not passed. ") };
    return { group: "incoming", sender: quality, detail: turn === "resume" ? "Go on with its test" : t.issue_id ? "Read it, then take its test" : "Take its test" };
  }
  if (!t.issue_id) return need.state === "test" ? { group: "outgoing", hands: quality, ...withWhom(`held-day:${t.id}`, "Quality", "to record the day it was held", "Test passed. ") } : { group: "incoming", sender: quality, detail: "Training to complete" };
  return { group: "incoming", sender: quality, detail: t.passed === 1 ? "Test passed. Sign that you have read and understood it" : "Read it and confirm" };
}

/** TR-14 to TR-17: the tests to write, to approve and to follow up. */
function testsToDo(db: Db, user: User, add: Add) {
  if (!can(user, "manageTraining")) return;
  for (const x of listTests(db)) {
    if (x.status !== "draft" && x.status !== "ready") continue;
    const base = { module: "Training" as const, title: `Test of ${subjectName(x)}`, href: `/training/tests/${x.id}`, due: null, since: x.written_at };
    const approves: Hands = { right: "approveQuality", when: (u) => can(u, "manageTraining") && !whyNotApprove(db, u, x) };
    if (x.status === "draft") {
      if (x.written_by === user.id) add({ ...base, key: `test-write:${x.id}`, group: "incoming", detail: x.returned_note ? `Returned to change: ${x.returned_note}` : "Your draft to finish and send for approval" });
    } else if (!whyNotApprove(db, user, x)) add({ ...base, key: `test-approve:${x.id}`, group: "incoming", detail: `Written by ${x.writer}. Read it and sign, or return it`, hands: approves });
    else if (x.written_by === user.id) add({ ...base, key: `test-wait:${x.id}`, group: "outgoing", hands: approves, ...withWhom(`test-approve:${x.id}`, "a Quality Approver", "to approve it") });
  }
  for (const m of issuesMissingTest(db)) {
    add({ key: `test-missing:${m.id}`, group: "incoming", module: "Training", title: `${subjectName(m)} ${m.title}`, detail: `This issue needs its own test. ${countOf(m.waiting, "person waits", "people wait")} to sign`, href: "/training/tests", due: null, since: `${m.approved_on ?? cairoDay()}T00:00:00.000Z`, urgent: m.waiting > 0, hands: { right: "manageTraining" } });
  }
  for (const f of waitingForDay(db)) {
    if (f.user_id === user.id) continue;
    add({ key: `held-day:${f.training_id}`, group: "incoming", module: "Training", title: `${f.name}: ${f.title}`, detail: "Test passed. Record the day it was held", href: `/training/record/${f.hr_id}`, due: f.due_on, since: f.marked_at, hands: { right: "manageTraining", when: (u) => u.id !== f.user_id, on: ["training", f.name] } });
  }
  for (const f of waitingRetraining(db)) {
    if (f.user_id === user.id) continue;
    add({ key: `test-failed:${f.attempt_id}`, group: "incoming", module: "Training", title: `${f.name}: ${f.title}`, detail: `Test not passed, attempt ${f.no}. Arrange the retraining${f.no >= 2 ? ", and raise it to HR and the manager" : ""}`, href: `/training/tests#a${f.attempt_id}`, due: f.due_on, since: f.marked_at, hands: { right: "manageTraining", when: (u) => u.id !== f.user_id, on: ["training", f.name] } });
  }
}

/** IM-09: the actions given to this person, the issues they handle or may close, and what became of the ones they raised. */
function issuesToDo(db: Db, user: User, today: string, add: Add) {
  const quality = can(user, "manageIssues");
  const readsOnly = has(user, "inspector");
  for (const i of listIssues(db, user, { view: "all" }, today)) {
    const on: [string, string] = ["quality issue", issueNumber(db, i.id)];
    const base = { module: "Issues" as const, title: `${issueName(i)} ${i.subject}`, href: `/navigator/issues/${i.id}`, on };
    const handles: Hands = { right: "manageIssues", people: [i.handler_id], first: [i.handler_id], when: (u) => u.id !== user.id, on };
    const mine = i.handler_id === user.id;
    const raised = i.raised_by === user.id;
    if (i.state !== "open") {
      const closed = i.closed_at as string;
      if ((mine || raised) && i.closed_by !== user.id && cairoDay(closed) >= addDays(today, -DAYS_NEW)) {
        add({ ...base, key: `issue-closed:${i.id}:${closed}`, group: "notifications", detail: `${i.status} by ${i.closer ?? "AEGIS"}. ${i.conclusion ?? ""}`, due: null, since: closed, clearable: true });
      }
      continue;
    }
    if (readsOnly) continue;
    const actions = actionsOf(db, i.id);
    const issued = actions.filter((a) => a.status === "issued");
    const since = actions.map((a) => a.ended_at ?? "").sort().at(-1) || i.raised_at;
    for (const a of issued) {
      const work = `${base.href}?tab=workflow#a${a.id}`;
      if (a.owner_id === user.id) add({ ...base, href: work, key: `issue-action:${a.id}`, group: "incoming", detail: a.title, due: a.due_on, since: a.issued_at as string, sender: handles });
      else if (mine) add({ ...base, href: work, key: `await-action:${a.id}`, group: "outgoing", detail: `${a.title}, with ${a.owner}`, due: a.due_on, since: a.issued_at as string });
      if (quality && !a.owner_active) add({ ...base, href: work, key: `issue-left:${a.id}`, group: "incoming", detail: `${a.owner} has left. Give ${a.title} to another person`, due: a.due_on, since: a.issued_at as string, urgent: true, hands: { right: "manageIssues", first: [i.handler_id], on } });
    }
    const handler = db.prepare("SELECT status FROM users WHERE id = ?").get(i.handler_id) as { status: string };
    if (quality && handler.status !== "active") add({ ...base, key: `issue-handler:${i.id}`, group: "incoming", detail: `${i.handler}, its handler, has left. Pass it to another person`, due: i.target_on, since: i.raised_at, urgent: true, hands: { right: "manageIssues", on } });
    const ended = !issued.length && !actions.some((a) => a.status === "waiting") && actions.some((a) => a.status === "done");
    const missing = ended ? missingToClear(db, i) : [];
    const ready = ended && !missing.length;
    const clears: Hands = { right: "approveQuality", people: [i.handler_id], first: [i.handler_id], when: (u) => !whyNotClose(u, i) && (u.id === i.handler_id || i.clears === "approver"), on };
    if (ready && !whyNotClose(user, i) && (mine || i.clears === "approver")) add({ ...base, key: `issue-clear:${i.id}`, group: "incoming", detail: "Its actions are done. Read it and clear it", due: i.target_on, since, hands: clears });
    else if (mine && !issued.length) {
      const move = { ...base, key: `issue-move:${i.id}`, due: i.target_on, since };
      if (ready) add({ ...move, group: "outgoing", hands: clears, ...withWhom(`issue-clear:${i.id}`, "Quality", "to be cleared") });
      else add({ ...move, group: "incoming", detail: missing.length ? `Its actions are done. Still to answer: ${missing.join(", ")}` : "Raised, for you to handle", sender: { ...handles, people: [], first: [i.raised_by] } });
    }
    if (mine && issued.length && i.follow_up_on <= today) add({ ...base, key: `issue-follow:${i.id}:${i.follow_up_on}`, group: "notifications", detail: "Its follow-up day has come", due: i.follow_up_on, since: i.raised_at, urgent: false, clearable: true });
    if (raised && !mine) add({ ...base, key: `issue-raised:${i.id}`, group: "outgoing", detail: `You raised it. ${i.handler} handles it`, due: i.target_on, since: i.raised_at });
  }
}

/** Harm goes to whoever signs for Quality first; a Document Controller has it when nobody of them can. */
const qualityFirst = (db: Db) => (db.prepare("SELECT user_id AS id FROM user_roles WHERE role = 'quality_approver' ORDER BY user_id").all() as { id: number }[]).map((r) => r.id);

/** RP-04, RP-07: the reports Quality has to sort, the same working day; and what became of the ones this person sent. */
function reportsToDo(db: Db, user: User, today: string, add: Add) {
  if (has(user, "inspector")) return;
  const waiting = waitingReports(db);
  const hands = (number: string): Hands => ({ right: "manageIssues", first: qualityFirst(db), on: ["report", number] });
  const key = (id: number) => `report-sort:${id}:${sortsOf(db, id).length}`;
  if (can(user, "manageIssues")) {
    for (const p of waiting) {
      const last = sortsOf(db, p.id).at(-1);
      const note = notesOf(db, p.id).at(-1);
      const gone = last?.state === "withdrawn" || last?.state === "cancelled";
      const since = !last ? p.sent_at : gone ? (db.prepare("SELECT closed_at FROM qa_records WHERE id = ?").get(last.record_id) as { closed_at: string | null }).closed_at ?? last.at : note?.at ?? last.at;
      add({
        key: key(p.id), group: "incoming", module: "Reports", title: lineOf(p), href: `/report/${p.number}/sort`, due: sameWorkingDay(cairoDay(since)), since, on: ["report", p.number], hands: hands(p.number), first: p.harmed === "no" ? 2 : 0,
        detail: !last ? `From ${p.by}. Say what it is, how serious, and who follows it` : gone ? `${last.record} was withdrawn, so this report waits again` : last.record ? `${last.record} has ended, and ${note?.by ?? p.by} added to it since. Read it again` : `${note?.by ?? p.by} added to it after it was ${last.way === "answer" ? "answered" : "sorted"}. Read it again`,
      });
    }
  }
  // RP-03: what is added to a report is told to whoever follows its record, while that is open.
  const added = db.prepare(
    `SELECT n.id, n.harm, n.at, u.name AS by, p.number, p.words, r.number AS record FROM report_notes n JOIN users u ON u.id = n.by_id JOIN reports p ON p.id = n.report_id JOIN report_sorts s ON s.report_id = p.id JOIN qa_records r ON r.id = s.record_id
     WHERE r.owner_id = ? AND r.closed_at IS NULL AND n.at > s.at AND n.by_id <> ? AND n.at >= ? ORDER BY n.id`,
  ).all(user.id, user.id, `${addDays(today, -DAYS_NEW)}T`) as { id: number; harm: 0 | 1; at: string; by: string; number: string; words: string; record: string }[];
  for (const n of added) add({ key: `report-added:${n.id}`, group: "notifications", module: "Reports", title: lineOf(n), detail: `${n.by} added to it${n.harm ? ", and it tells of harm" : ""}. You follow ${n.record}`, href: `/report/${n.number}`, due: null, since: n.at, clearable: true });
  const still = new Set(waiting.map((p) => p.id));
  for (const p of reportsBy(db, user.id)) {
    const base = { module: "Reports" as const, title: lineOf(p), href: `/report/${p.number}`, on: ["report", p.number] as [string, string] };
    const s = standingOf(db, p);
    if (still.has(p.id)) {
      add({ ...base, key: `report-mine:${p.id}`, group: "outgoing", due: null, since: p.sent_at, hands: hands(p.number), ...withWhom(key(p.id), "Quality", "to read it") });
      continue;
    }
    const at = s.sort?.at ?? p.sent_at;
    if (s.record && !s.record.closed_at) add({ ...base, key: `report-mine:${p.id}`, group: "outgoing", detail: `With ${s.record.owner}, who follows it to its end`, due: null, since: at });
    const news = (at_: string, by: number | null, what: string, detail: string) => {
      if (by !== user.id && cairoDay(at_) >= addDays(today, -DAYS_NEW)) add({ ...base, key: `report-${what}`, group: "notifications", detail, due: null, since: at_, clearable: true });
    };
    if (s.record?.closed_at) news(s.record.closed_at, s.record.closed_by, `ended:${p.id}:${s.record.id}`, "Finished. Thank you for telling us");
    else if (s.sort && !s.waiting) {
      // One that is kept with an earlier report moves when that one does.
      const moved = s.with ? sortsOf(db, s.with.id).at(-1)! : s.sort;
      news([at, moved.at].sort()[1], moved.by_id, `sorted:${s.sort.id}${s.with ? `:${moved.id}` : ""}`, s.record ? `${s.record.owner} is looking into it` : "Quality answered it. Read the answer");
    }
  }
}

/**
 * RP-05, RP-06: the one question to Pharmacovigilance, with whoever has it now and nobody else; the call Quality makes when
 * nobody opened it in time; and what the answer still asks for.
 */
function safetyToDo(db: Db, user: User, now: string, add: Add) {
  if (has(user, "inspector")) return;
  const quality = can(user, "manageIssues");
  const admin = can(user, "manageUsers");
  const pv = isPv(user);
  if (!quality && !admin && !pv) return newsOfSafety(db, user, now, add);
  const people = pvPeople(db);
  const waiting = waitingQuestions(db);
  for (const q of waiting) {
    const base = { module: "Safety" as const, title: `${q.ref} Is this a safety case?`, href: `/safety/${q.id}`, due: cairoDay(waitsSince(q)), since: waitsSince(q), on: ["safety", q.ref] as [string, string], first: 0 as const, urgent: true };
    const has_ = whoHasIt(q, people, now);
    if (pv && has_.some((u) => u.id === user.id)) {
      add({ ...base, key: questionKey(q), group: "incoming", detail: q.again_id ? "It tells more of harm since your answer. Read it, and answer again" : q.opened_at ? `${q.opened_by === user.id ? "You" : q.opener} opened it. It still needs an answer` : "Somebody may have been hurt. Open it, and answer" });
    } else if (pv) add({ ...base, key: `safety-with:${q.id}`, group: "outgoing", detail: `With ${has_.map((u) => u.name).join(", ")}, to say whether it is a safety case` });
    if (quality && toCall(q, people, now)) {
      const names = [...new Set([...people.qppv, ...people.deputy].map((u) => u.name))];
      add({ ...base, title: `${q.ref} Call Pharmacovigilance`, key: callKey(q), group: "incoming", detail: names.length ? `${names.join(" and ")} ${names.length > 1 ? "have" : "has"} not opened it. Call them, and write whom you spoke to` : "Nobody has the role of QPPV, so nobody was asked. Call Pharmacovigilance, and write whom you spoke to", hands: { right: "manageIssues", first: qualityFirst(db), on: base.on } });
    }
  }
  if (admin && waiting.length && !pvSignsIn(people)) {
    add({ key: `safety-nobody:${waiting[0].id}`, group: "incoming", module: "Safety", title: "Nobody of Pharmacovigilance can sign in", detail: `${countOf(waiting.length, "question waits", "questions wait")} for them. Give the QPPV and the deputy their roles, and see that they can sign in`, href: "/people", due: null, since: waitsSince(waiting[0]), urgent: true, hands: { right: "manageUsers" } });
  }
  for (const q of questionsToFinish(db)) {
    const since = (q.by_hand ?? q.answered_at) as string;
    const base = { module: "Safety" as const, href: `/safety/${q.id}`, since, on: ["safety", q.ref] as [string, string] };
    if (ceoToTell(db, q) && can(user, "approveQuality")) add({ ...base, key: `safety-ceo:${q.id}`, group: "incoming", title: `${q.ref} Tell the Chief Executive Officer`, detail: `${q.by_hand ? "Pharmacovigilance" : q.answerer} says it is a safety case, and serious`, due: cairoDay(since), first: 0, urgent: true, hands: { right: "approveQuality", on: base.on } });
    if (pv && wantsNumber(q)) add({ ...base, key: `safety-case:${q.id}`, group: "incoming", title: `${q.ref} The number of the safety case`, detail: "Write its number in the safety database, when it has one", due: null, hands: { right: "answerSafety", first: [q.answered_by], on: base.on } });
  }
  newsOfSafety(db, user, now, add);
}

/** What Pharmacovigilance answered, told to whoever follows the record and to whoever sorted the report. */
function newsOfSafety(db: Db, user: User, now: string, add: Add) {
  const from = `${addDays(cairoDay(now), -DAYS_NEW)}T`;
  const rows = db.prepare(
    `SELECT DISTINCT a.question_id AS id FROM safety_answers a JOIN safety_questions q ON q.id = a.question_id LEFT JOIN report_sorts s ON s.report_id = q.report_id
     LEFT JOIN report_sorts j ON j.report_id = s.joined_id LEFT JOIN qa_records r ON r.id = COALESCE(q.record_id, s.record_id, j.record_id)
     WHERE a.at >= ? AND (r.owner_id = ? OR s.by_id = ?)`,
  ).all(from, user.id, user.id) as { id: number }[];
  for (const { id } of rows) {
    const a = answersOf(db, id).at(-1)!;
    if (a.by_id === user.id) continue;
    const about = db.prepare("SELECT p.number AS report, r.number AS record FROM safety_questions q LEFT JOIN reports p ON p.id = q.report_id LEFT JOIN qa_records r ON r.id = q.record_id WHERE q.id = ?").get(id) as { report: string | null; record: string | null };
    const ref = (about.report ?? about.record) as string;
    const href = readsSafety(user) ? `/safety/${id}` : about.report ? `/report/${ref}` : `${KIND.complaint.path}/${ref}`;
    add({ key: `safety-said:${a.id}`, group: "notifications", module: "Safety", title: `${ref} Pharmacovigilance answered`, detail: `${a.by}: ${answerSaid(a)}`, href, due: null, since: a.at, clearable: true });
  }
}

/** What became of a record, told to those who opened it or ran it, unless they ended it themselves. */
function tellEnded(user: User, r: QaRecord, base: Pick<TodoItem, "module" | "title" | "href">, today: string, add: Add) {
  if ((r.owner_id !== user.id && r.opened_by !== user.id) || r.closed_by === user.id || (r.closed_on as string) < addDays(today, -DAYS_NEW)) return;
  add({ ...base, key: `qa-ended:${r.id}`, group: "notifications", detail: `${stateName(r)} by ${r.closer}. ${r.conclusion ?? ""}`, due: null, since: r.closed_at as string, clearable: true });
}

/** What is sent to the Authority, by the names the records give their steps. */
const TO_AUTHORITY = new Set(["authority", "authority_final", "authority_answer", "final", "disposal_request"]);
/**
 * MS-03: of a critical complaint or deviation, and of a recall, the steps that protect no patient by themselves: a paper to
 * finish, an answer to give, a sample to send back. A phone that rings at night for these is soon not listened to. A step that
 * is not named here is told at once.
 */
const CAN_WAIT = {
  cp: ["ack", "history", "sample", "findings", "report", "delay", "authority_final", "capa", "replied", "shared", "sample_ended", "close"],
  dv: ["ra_consulted", "interim", "report", "maker_report", "carried_out", "corrected", "capa", "checked", "close"],
  rc: ["investigation", "reconciled", "final", "disposal_request", "disposal_answer", "destroyed", "appeal", "capa", "close"],
};

/** Everything a recall, a complaint or an audit waits for, in the list of the person whose part it is. */
function dutiesToDo<D extends Duty, L extends QaRecord & { duties: D[] }>(user: User, rows: L[], of: {
  module: "Recalls" | "Complaints" | "Audits" | "Releases" | "Non-conformance" | "Deviations"; key: string; owner: string; since: (r: L) => string; mine: (user: User, r: L, d: D) => boolean; who: (r: L, d: D) => { who: string; ids: number[] }; skip?: (d: D, due: string | null, r: L) => boolean; first?: (r: L) => 0 | 1 | 2;
  /** A step of the Quality Approver: they come before whoever may decide in their place. */
  signs: (d: D) => boolean;
  /** MS-03: how it is told in Phoenix, when not at once. */
  tells?: (d: D) => TodoItem["tells"];
}, today: string, add: Add) {
  const readsOnly = has(user, "inspector");
  for (const r of rows) {
    const on: [string, string] = [r.kind, r.number];
    const base = { module: of.module, title: `${r.number} ${r.title}`, href: recordHref(r), on };
    if (r.closed_at) {
      tellEnded(user, r, base, today, add);
      continue;
    }
    if (readsOnly) continue;
    const since = of.since(r);
    const first = of.first?.(r) ?? 2;
    for (const d of r.duties) {
      const due = d.due ? cairoDay(d.due) : null;
      if (d.done || of.skip?.(d, due, r)) continue;
      const tells = of.tells?.(d);
      const item = { ...base, href: recordHref(r, d.tab), due, since, first, urgent: d.late, ...(tells ? { tells } : {}), ...(TO_AUTHORITY.has(d.key) ? { authority: true as const } : {}) };
      const { who, ids } = of.who(r, d);
      const signs = of.signs(d);
      const hands: Hands = { ...(ids.length && !signs ? {} : { right: signs ? "approveQuality" : "manageIssues" }), people: ids, when: (u) => of.mine(u, r, d), ...(signs ? {} : { first: [r.owner_id], on }) };
      const key = `${of.key}:${r.id}:${d.key}`;
      const mine = of.mine(user, r, d);
      const said = `${d.what.charAt(0).toLowerCase()}${d.what.slice(1)}`;
      // From the day before the last one, a Quality Approver has it too: both are told on the day itself, of a holiday as well (MS-03).
      if (!mine && item.authority && due && due <= addDays(today, 1) && can(user, "approveQuality")) {
        add({ ...item, key: `to-authority:${of.key}:${r.id}:${d.key}`, group: "incoming", detail: `${due < today ? "Its last day at the Authority has passed" : due === today ? "Today is its last day at the Authority" : "Tomorrow is its last day at the Authority"}. With ${who}: ${said}`, hands: { right: "approveQuality", on } });
      }
      if (mine) add({ ...item, key, group: "incoming", detail: d.what, ...(ids.length === 1 && !signs ? { sender: follower(user, r) } : { hands }) });
      else if (r.owner_id === user.id) add({ ...item, key: `${of.key}-wait:${r.id}:${d.key}`, group: "outgoing", detail: `With ${who}: ${said}`, ...(ids.length === 1 && !signs ? {} : { hands, asks: { key, says: (name: string) => `With ${name}: ${said}` } }) });
    }
    if (isQuality(user) && !r.owner_active) add({ ...base, key: `${of.key}-owner:${r.id}`, group: "incoming", detail: `${r.owner}, ${of.owner}, has left. Pass it to another person`, due: null, since, urgent: true, first, hands: { right: "manageIssues", on } });
  }
}

/** CP-04, CP-08: what each complaint waits for; and Quality is told when the log is to be read. */
function complaintsToDo(db: Db, user: User, today: string, add: Add) {
  dutiesToDo(user, listComplaints(db, user, { view: "all" }, momentOf(today)), {
    module: "Complaints", key: "cp", owner: "its owner", since: (r) => r.complaint.received_at, mine: complaintMine, who: complaintWith, signs: (d) => d.part === "approver",
    // Someone may have come to harm: until Pharmacovigilance has answered, and as long as it is critical.
    first: (r) => ((r.complaint.safety !== "none" && !r.step("pv_answer")) || r.class?.class === "critical" ? 0 : 2),
    // RP-05: the question itself stands before Pharmacovigilance, and the call to them before Quality.
    skip: (d, _, r) => withPv(r, d),
    tells: (d) => (CAN_WAIT.cp.includes(d.key) ? "wait" : undefined),
  }, today, add);
}

/** RL-01 to RL-12: what each batch and each non-conformance report waits for; and Quality is told when the month's report is due. */
function releasesToDo(db: Db, user: User, today: string, add: Add) {
  const delegates = (db.prepare("SELECT user_id FROM br_delegates WHERE ended_at IS NULL").all() as { user_id: number }[]).map((r) => r.user_id);
  dutiesToDo(user, listReleases(db, user, { view: "all" }, momentOf(today)), {
    module: "Releases", key: "br", owner: "who follows it for Quality", since: (r) => r.batch.arrived_at, mine: (u, r, d) => releaseMine(u, { ...r, delegates }, d), signs: (d) => d.part === "approver",
    who: (r, d) => (d.part === "approver" ? { ...releaseWith(r, d), ids: delegates } : releaseWith(r, d)),
  }, today, add);
  dutiesToDo(user, listReports(db, user, { view: "all" }, momentOf(today)), {
    module: "Non-conformance", key: "nc", owner: "who follows it for Quality", since: (r) => r.report.found_at, mine: ncMine, who: ncWith, signs: (d) => d.part === "approver",
    // A decision that waits for the investigation is no work for today, until its last day is here.
    skip: (d, due, r) => !canNow(r, d) && (!due || due > addDays(today, 1)),
  }, today, add);
  // A batch on hold is never left waiting unseen, though its release is closed.
  if (can(user, "approveQuality")) {
    for (const h of holdsStanding(db)) {
      add({ key: `br-hold:${h.id}`, group: "incoming", module: "Releases", title: `${h.number} ${h.title}`, detail: `On hold since ${showDate(cairoDay(h.at))}: lift the hold, or report it on a non-conformance report`, href: `${KIND.release.path}/${h.number}?tab=stock`, due: null, since: h.at, urgent: true, hands: { right: "approveQuality", on: ["release", h.number] } });
    }
  }
}

/** DV-02 to DV-12: what each deviation waits for, in the list of the person whose part it is; and Quality is told when the log is to be read. */
function deviationsToDo(db: Db, user: User, today: string, add: Add) {
  dutiesToDo(user, listDeviations(db, user, { view: "all" }, momentOf(today)), {
    module: "Deviations", key: "dv", owner: "who follows it for Quality", since: (r) => r.dev.found_at, mine: dvMine, who: dvWith, signs: (d) => d.part === "approver", first: (r) => (r.class?.class === "critical" ? 0 : 2),
    tells: (d) => (CAN_WAIT.dv.includes(d.key) ? "wait" : undefined),
  }, today, add);
}

const EVERY_FEW_DAYS = new Set(["daily", "weekly"]);

/** RC-03, RC-09: what each recall waits for; and Quality is told when a contact or the yearly exercise is due. */
function recallsToDo(db: Db, user: User, today: string, add: Add) {
  const quality = isQuality(user) && !has(user, "inspector");
  const rows = listRecalls(db, user, { view: "all" }, momentOf(today));
  dutiesToDo(user, rows, {
    module: "Recalls", key: "rc", owner: "its coordinator", since: (r) => r.start ?? r.opened_at, mine: isMine, who: dutyWith, signs: (d) => d.part === "approver", first: (r) => (r.recall.type === "mock" ? 2 : 1),
    // The statement of every day and the report of every week come into the list on their day.
    skip: (d, due) => EVERY_FEW_DAYS.has(d.key) && due !== null && due > today,
    tells: (d) => (EVERY_FEW_DAYS.has(d.key) ? "day" : CAN_WAIT.rc.includes(d.key) ? "wait" : undefined),
  }, today, add);
  if (!quality) return;
  for (const c of checksDue(db, today)) {
    add({ key: `rc-contact:${c.id}`, group: "incoming", module: "Recalls", title: c.name, detail: `Call ${c.person} on ${c.phone}: its recall contact is checked once a year`, href: "/navigator/recall/contacts", due: checkDue(c), since: `${checkDue(c)}T00:00:00.000Z`, hands: { right: "manageIssues", on: ["recall contacts", c.name] } });
  }
  const mock = lastMock(db);
  if (mock && addDays(mock.due, -MOCK_DAYS) <= today && !rows.some((r) => r.recall.type === "mock" && !r.closed_at)) {
    add({ key: `rc-mock:${mock.due}`, group: "incoming", module: "Recalls", title: "The yearly mock recall", detail: `The last was ${mock.number}, on ${showDate(mock.on)}. Start the next one`, href: "/navigator/recall/new?type=mock", due: mock.due, since: `${addDays(mock.due, -MOCK_DAYS)}T00:00:00.000Z`, hands: { right: "manageIssues", on: ["recall", mock.number] } });
  }
}

/** AU-10: what each audit waits for, and what the programme of the year asks of Quality. */
function auditsToDo(db: Db, user: User, today: string, add: Add) {
  const rows = listAudits(db, user, { view: "all" }, momentOf(today));
  const early = (on: string | null) => on !== null && on > addDays(today, AUDIT_DAYS);
  dutiesToDo<AuditDuty, (typeof rows)[number]>(user, rows, {
    module: "Audits", key: "au", owner: "its owner", since: (r) => r.opened_at, mine: auditMine, who: (_, d) => ({ who: d.who, ids: d.role ? [] : d.ids }), signs: (d) => d.role === "approver",
    // The approval of the plan is one thing, told once below. A step that cannot be taken yet, and one of an audit months away, is no work for today.
    skip: (d, due, r) => {
      const kind = d.key.split(":")[0];
      if (d.key === "plan" || (Object.hasOwn(AUDIT_STEPS, kind) && !stepOpen(r, kind as AuditStep))) return true;
      return !r.step("opening") && early(noticeDue(r) ?? due);
    },
  }, today, add);
  // AU-14: what AEGIS gave this person and they have not opened yet: the notice, the report, or the plans.
  for (const r of rows) {
    for (const what of new Set(r.given.filter((g) => g.user_id === user.id && !g.opened_at).map((g) => g.what))) {
      const g = r.given.find((x) => x.what === what && x.user_id === user.id)!;
      const detail = what === "notice" ? "Your work is audited. Read what is asked for" : what === "report" ? "The report of the audit is approved. Read what was found" : "Every answer was accepted. Read the plans";
      add({ key: `au-given:${r.id}:${what}`, group: "notifications", module: "Audits", title: `${r.number} ${r.title}`, detail, href: recordHref(r, what === "notice" ? "prepare" : what === "report" ? "report" : "findings"), due: what === "notice" ? r.audit.starts_on : null, since: g.at, on: [r.kind, r.number] });
    }
  }
  if (has(user, "inspector")) return;
  for (const r of rows) {
    const mine = r.closed_at || r.state === "planned" || early(noticeDue(r)) ? undefined : r.team.find((t) => t.user_id === user.id && !t.confirmed_at && !(t.lead && wordWithNotice(r)));
    if (mine) add({ key: `au-word:${mine.id}`, group: "incoming", module: "Audits", title: `${r.number} ${r.title}`, detail: `You are in its team. Say that you have no part in the work: ${aboutAudit(r)}`, href: recordHref(r, "prepare"), due: r.audit.starts_on, since: r.opened_at, on: [r.kind, r.number], sender: follower(user, r) });
  }
  for (const d of programmeDuties(db, today)) {
    if (d.mine(user)) add({ key: `au-${d.key}`, group: "incoming", module: "Audits", title: d.what, detail: d.detail, href: d.href, due: d.due, since: `${addDays(d.due, -MOCK_DAYS)}T00:00:00.000Z`, hands: { right: "manageIssues", when: d.mine, on: ["audit-plan", d.key] } });
  }
}

/** CA-08, CC-09: the step each CAPA and change waits for, in the list of the person it waits for; and what became of the ones they opened. */
function recordsToDo(db: Db, user: User, kind: Kind, today: string, add: Add) {
  const readsOnly = has(user, "inspector");
  const approver = can(user, "approveQuality");
  const quality = isQuality(user);
  for (const r of listRecords(db, user, kind, { view: "all" })) {
    const base = { module: kind === "capa" ? ("CAPA" as const) : ("Changes" as const), title: `${r.number} ${r.title}`, href: recordHref(r), on: [r.kind, r.number] as [string, string] };
    const runsIt: Hands = { right: "manageIssues", first: [r.owner_id], on: base.on };
    const approves: Hands = { right: "approveQuality", when: (u) => u.id !== r.owner_id, on: base.on };
    if (r.closed_at) {
      tellEnded(user, r, base, today, add);
      continue;
    }
    if (readsOnly) continue;
    const change: ChangeLine | null = kind === "change" ? changeLine(db, r, today) : null;
    const line: QaRecord & { next: Next | null; actions: QaAction[] } = change ?? capaLine(db, r, today);
    const heavy = weightOf(db, r) !== "minor";
    const since = (db.prepare("SELECT MAX(at) AS at FROM qa_journal WHERE record_id = ?").get(r.id) as { at: string }).at;
    const work = { ...base, href: recordHref(r, "actions") };
    for (const a of line.actions.filter(isOpenAction)) {
      if (a.status === "reported") {
        // CA-10: whoever wrote the SOP of an action does not verify it, so it is never put to them.
        const writer = sopOfAction(db, a.id, today)?.author_id;
        if (quality && a.owner_id !== user.id && writer !== user.id) add({ ...work, key: `qa-verify:${a.id}`, group: "incoming", detail: `Verify the evidence of C${a.no}`, due: addWorkingDays(a.reported_on as string, 5), since, hands: { ...runsIt, when: (u) => u.id !== a.owner_id && u.id !== writer } });
        continue;
      }
      // CA-10: an action done through an SOP is reported by AEGIS once that is in use, so until then its owner only follows it.
      const waits = a.owner_id === user.id ? throughSop(db, a.id, today) : null;
      if (waits) add({ ...work, key: `qa-through:${a.id}`, group: "outgoing", detail: `C${a.no}: ${waits}`, due: a.due_on, since });
      else if (a.owner_id === user.id) add({ ...work, key: `qa-action:${a.id}`, group: "incoming", detail: `C${a.no}: ${a.text}`, due: a.due_on, since, sender: follower(user, r) });
      else if (r.owner_id === user.id) add({ ...work, key: `qa-await:${a.id}`, group: "outgoing", detail: `C${a.no}, with ${a.owner}: ${a.text}`, due: a.due_on, since });
      if (a.asked_id && approver && a.asked_by !== user.id) add({ ...work, key: `qa-time:${a.asked_id}`, group: "incoming", detail: `More time asked for C${a.no}, to ${showDate(a.asked_to)}`, due: a.due_on, since, hands: { right: "approveQuality", when: (u) => u.id !== a.asked_by, on: base.on } });
      if (quality && !a.owner_active) add({ ...work, key: `qa-left:${a.id}`, group: "incoming", detail: `${a.owner} has left. Give C${a.no} to another person`, due: a.due_on, since, urgent: true, hands: runsIt });
      if (quality && heavy && a.due_on < today) add({ ...work, key: `qa-late:${a.id}`, group: "incoming", detail: `C${a.no}, with ${a.owner}, is overdue. Tell the Chief Executive Officer in the monthly review`, due: a.due_on, since, urgent: true, hands: runsIt });
    }
    if (quality && !r.owner_active) add({ ...base, key: `qa-owner:${r.id}`, group: "incoming", detail: `${r.owner}, its owner, has left. Pass it to another person`, due: null, since, urgent: true, hands: runsIt });
    const next = line.next;
    // An action is told above, one by one.
    if (!next || line.actions.some((a) => isOpenAction(a) && (next.what.startsWith(`C${a.no}: `) || next.what === `Verify the evidence of C${a.no}`))) continue;
    const asked = change ? myAssessments(user, change) : [];
    if (asked.length) add({ ...base, href: recordHref(r, "impact"), key: `qa-assess:${r.id}`, group: "incoming", detail: `Assess it: ${asked.map((a) => AREAS[a.area]).join("; ")}`, due: next.due, since, sender: follower(user, r) });
    if (change && r.state === "assess" && change.areas.some((a) => !a.answered_on)) {
      if (r.owner_id === user.id && !asked.length) add({ ...base, key: `qa-wait:${r.id}`, group: "outgoing", detail: `Being assessed by ${next.who}`, due: next.due, since });
      continue;
    }
    // A check or a review three months away is not work yet: it comes into the list on its day. A minor CAPA may be checked before it.
    if (((r.state === "check" && heavy) || r.state === "effect") && next.due !== null && next.due > today) continue;
    const mine = next.whoId === user.id || (next.who === APPROVER && approver && r.owner_id !== user.id) || (next.who === QUALITY && quality && !(r.state === "effect" && r.owner_id === user.id));
    const key = `qa-next:${r.id}:${r.state}`;
    const said = `${next.what.charAt(0).toLowerCase()}${next.what.slice(1)}`;
    const hands = next.whoId ? null : next.who === APPROVER ? approves : next.who === QUALITY ? { ...runsIt, when: (u: User) => !(r.state === "effect" && r.owner_id === u.id) } : null;
    if (mine) add({ ...base, href: recordHref(r, next.tab), key, group: "incoming", detail: next.what, due: next.due, since, ...(hands ? { hands } : { sender: follower(user, r) }) });
    else if (r.owner_id === user.id) add({ ...base, key: `qa-wait:${r.id}`, group: "outgoing", detail: `With ${next.who}: ${said}`, due: next.due, since, ...(hands ? { hands, asks: { key, says: (name: string) => `With ${name}: ${said}` } } : {}) });
  }
}

/**
 * What waits for this person: the same count as Home's "N things to do", wherever AEGIS shows it. A notice is news, not
 * work, so it is listed under Notifications and never counted here (the ease-of-use audit of 19 December 2026 found
 * the Navigator saying 30 where Home said 28).
 */
export function waitingCount(items: TodoItem[], today = cairoDay()): number {
  return items.filter((i) => i.group === "incoming" || (i.group === "reminders" && i.due !== null && i.due <= today)).length;
}

export function addReminder(db: Db, user: User, title: string, note: string, dueOn: string, today = cairoDay()): number {
  const text = title.replace(/\s+/g, " ").trim();
  if (text.length < 2) throw new AegisError("Please say what to remind you of.");
  if (text.length > 150 || note.trim().length > 1000) throw new AegisError(`A reminder is at most ${countOf(150, "character")}, and its note 1,000.`);
  if (!isDay(dueOn)) throw new AegisError("Please give the day of the reminder.");
  if (dueOn < today) throw new AegisError("That day has already passed.");
  return Number(db.prepare("INSERT INTO reminders (user_id, title, note, due_on, created_at) VALUES (?, ?, ?, ?, ?)").run(user.id, text, note.trim(), dueOn, nowIso()).lastInsertRowid);
}

/** Clears notifications and reminders from this person's list. Work still to be done is refused, whatever the screen sends. */
export function clearItems(db: Db, user: User, keys: string[], today = cairoDay()): number {
  const items = new Map(todoFor(db, user, today).map((i) => [i.key, i]));
  let n = 0;
  for (const key of new Set(keys)) {
    const item = items.get(key);
    if (!item) continue;
    if (!item.clearable) throw new AegisError("Work that waits for you leaves the list when it is done. Only notifications and reminders can be removed.");
    if (item.group === "reminders") db.prepare("UPDATE reminders SET removed_at = ? WHERE id = ? AND user_id = ?").run(nowIso(), Number(key.split(":")[1]), user.id);
    else db.prepare("INSERT OR IGNORE INTO cleared_notices (user_id, notice, cleared_at) VALUES (?, ?, ?)").run(user.id, key, nowIso());
    n += 1;
  }
  return n;
}
