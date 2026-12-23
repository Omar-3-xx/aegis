// Fills an EMPTY demonstration store with fictional people and sample documents, to show AEGIS working.
// It refuses any data folder whose name does not contain "demo", and any store that already has accounts, so it can
// never touch a real store. The demonstration passwords and authenticator keys are written to
// <data folder>/demo-accounts.txt (the data folder is never committed).
//
// Usage (PowerShell): $env:AEGIS_DATA_DIR = ".demo-data"; node scripts/seed-demo.ts
import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { confirmSignature, decideEffect, runEffectiveSwitch, signatureToConfirm, unsigned } from "../src/lib/effect-day.ts";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import pdfLib from "pdf-lib";
import { codeAt, newSecret } from "../src/lib/auth/totp.ts";
import { signed } from "../src/lib/signature.ts";
import {
  attachDraftFile, createDocument, getDocument, openRevision, recordApproval, recordPeriodicReview, recordReview, reviewsOf, sendForReview,
  type DocType, type Retention,
} from "../src/lib/documents.ts";
import { setBroadcast } from "../src/lib/broadcasts.ts";
import { destroyCopies, issueCopy, issueSamePlaces, loseCopy, receiveCopy, recordCopyPrint, returnCopies } from "../src/lib/copy-work.ts";
import { approvePlan, closeCapa, openCapa, recordCheck, savePlan, submitPlan, type CapaInput, type PlanInput } from "../src/lib/capa.ts";
import { assess, assessmentsOf, classifyChange, decideChange, proposeChange, screenChange, submitChange, type ChangeInput } from "../src/lib/change-control.ts";
import { readFileTexts } from "../src/lib/doc-search.ts";
import { answerFeedback, giveFeedback } from "../src/lib/feedback.ts";
import { filesDir, storeFile } from "../src/lib/files.ts";
import { clearIssue, completeAction, actionsOf, raiseIssue, returnAction } from "../src/lib/issue-workflow.ts";
import { editIssue, getQualityIssue, setAreas, writeEntry, type QualityIssue } from "../src/lib/issue-manager.ts";
import { classify, closeComplaint, decideComplaint, finishReport, openComplaint, recordStep as complaintStep, reviewLog, saveFindings, type ComplaintInput } from "../src/lib/complaint-work.ts";
import { FINDING_KEYS } from "../src/lib/complaint.ts";
import { addListItem, companies, fieldsOf, issueTypes, listItems, loadStart, saveCompany, saveContact } from "../src/lib/issue-setup.ts";
import {
  addAuditor, addProcesses, approvePlan as approveAuditPlan, areas as auditAreas, auditors, lastAuditOf, moveAudit, rateArea, saveArea, savePlanText, startPlan,
} from "../src/lib/audit-plan.ts";
import { auditLine, findingName } from "../src/lib/audit-record.ts";
import {
  addFinding, answerFinding, approveReport, closeAudit, closeFinding, confirmIndependent, finishReport as finishAuditReport, joinAudit, openAudit, recordStep as auditStep, reviewLog as reviewAudits, savePreparation, saveReport, type AuditInput,
} from "../src/lib/audit-work.ts";
import { answerWithPlan, approveAndGive } from "../src/lib/audit-path.ts";
import { actionsOfRecord, askExtension, getRecord, reportAction, saveAction, verifyAction, type Kind } from "../src/lib/quality-record.ts";
import { contacts, saveContact as saveRecallContact } from "../src/lib/recall-contacts.ts";
import { reportByNumber, sendReport, type SendInput } from "../src/lib/report.ts";
import { sortReport, type SortInput } from "../src/lib/report-sort.ts";
import { questionOnReport } from "../src/lib/safety.ts";
import { answerSafety, openSafety } from "../src/lib/safety-work.ts";
import { HAZARD_KEYS } from "../src/lib/recall.ts";
import { dvLine } from "../src/lib/deviation.ts";
import { joinTeam } from "../src/lib/quality-steps.ts";
import {
  addCustomers, closeRecall, decideRecall, openRecall, reconcile, recordStep, saveBatch, saveCount, saveHazard, type RecallInput, type StepInput,
} from "../src/lib/recall-work.ts";
import { assessReport, openReport, recordStep as ncStep, saveInvestigation, type ReportInput } from "../src/lib/nonconformance-work.ts";
import {
  classify as dvClassify, closeDeviation, decideBatch, finishInvestigation as dvFinish, holdBatch, openDeviation, recordStep as dvStep, saveInvestigation as dvInvestigate, type DeviationInput,
} from "../src/lib/deviation-work.ts";
import { CHECK_KEYS, RECEIPT_KEYS } from "../src/lib/release.ts";
import { checkReceipt, decideRelease, finishChecklist, intoStock, nameDelegate, openRelease, recordStep as releaseStep, saveChecklist, type ReleaseInput } from "../src/lib/release-work.ts";
import { createFolder, linkDocument, setFavourite, setPreset, visibleDocuments } from "../src/lib/navigator.ts";
import { nearTitles } from "../src/lib/near-titles.ts";
import { saveSopAction } from "../src/lib/action-links.ts";
import { ask, decideRequest, getRequest, startRequest, startWith } from "../src/lib/sop-requests.ts";
import { recordPackReview } from "../src/lib/pack.ts";
import { prepareStore } from "../src/lib/setup.ts";
import { dataDir, getDb } from "../src/lib/store/db.ts";
import { addCairoDays, addDays, addHours, cairoDay, cairoMinute, nowIso } from "../src/lib/time.ts";
import { printOf, settleMonths, signMonth } from "../src/lib/month.ts";
import { figuresOf } from "../src/lib/month-figures.ts";
import { madeOn, monthAfter, signBy } from "../src/lib/month-days.ts";
import { pageOf } from "../src/lib/month-pages.ts";
import { lookForGaps, openGaps, sayOfGap } from "../src/lib/gaps.ts";
import { dossierOf } from "../src/lib/dossier.ts";
import { giveFile, keepFile, nextFileNumber } from "../src/lib/inspection.ts";
import { addReminder } from "../src/lib/todo.ts";
import { prepareOverdueNotices } from "../src/lib/late-training.ts";
import { addToMatrix, confirmRead, trainingOf } from "../src/lib/training.ts";
import { markAttempt, recordRetraining, startAttempt } from "../src/lib/training-attempts.ts";
import { approveTest, questionsOf, saveQuestion, sendTest, writeTest } from "../src/lib/training-tests.ts";
import {
  actorOf, bootstrapAdmin, createUser, getUser, grantRole, issueSetupCode, PRIVILEGED, setPasswordWithCode, type Role, type User,
} from "../src/lib/users.ts";

const { PDFDocument, StandardFonts, rgb } = pdfLib;

const dir = dataDir();
if (!process.env.AEGIS_DATA_DIR || !/demo/i.test(basename(resolve(dir)))) {
  console.error('Refused: set AEGIS_DATA_DIR to a folder whose name contains "demo", for example .demo-data.');
  process.exit(2);
}
const db = getDb();
prepareStore(db);
if ((db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n > 0) {
  console.error("Refused: this store already has accounts. The demonstration is seeded into an empty store only.");
  process.exit(2);
}

const today = cairoDay();
const files = filesDir(dir);
const lines: string[] = ["AEGIS demonstration accounts. Fictional people; test values only. Never use these anywhere else.", ""];

// ── People ──
type Spec = { hrId: string; name: string; title: string; dept: string; roles: Role[]; manager?: string };
const SPECS: Spec[] = [
  { hrId: "DEMO-001", name: "Mariam Adel", title: "IT Manager", dept: "Information Technology", roles: ["system_admin"] },
  { hrId: "DEMO-002", name: "Karim Fathy", title: "IT Specialist", dept: "Information Technology", roles: ["system_admin"], manager: "DEMO-001" },
  { hrId: "DEMO-003", name: "Nadia Samir", title: "QA Specialist", dept: "Quality Assurance", roles: ["document_controller"], manager: "DEMO-004" },
  { hrId: "DEMO-004", name: "Hossam Ibrahim", title: "Quality Assurance Manager", dept: "Quality Assurance", roles: ["quality_approver"] },
  { hrId: "DEMO-005", name: "Laila Mansour", title: "Pharmacovigilance Officer", dept: "Pharmacovigilance", roles: ["reviewer", "qppv"] },
  { hrId: "DEMO-006", name: "Youssef Hamdy", title: "Regulatory Affairs Specialist", dept: "Registration and Regulatory Affairs", roles: ["reviewer", "qppv_deputy"] },
  { hrId: "DEMO-007", name: "Salma Nabil", title: "Medical Representative", dept: "Sales", roles: [], manager: "DEMO-009" },
  { hrId: "DEMO-008", name: "Tarek Zaki", title: "Medical Representative", dept: "Sales", roles: [], manager: "DEMO-009" },
  { hrId: "DEMO-009", name: "Rania Fouad", title: "District Manager", dept: "Sales", roles: [] },
  { hrId: "DEMO-010", name: "Ahmed Lotfy", title: "External Auditor", dept: "Quality Assurance", roles: ["inspector"] },
  { hrId: "DEMO-011", name: "Dina Hegazy", title: "HR Specialist", dept: "Human Resources", roles: [] },
  { hrId: "DEMO-013", name: "Farida Mansy", title: "Chief Executive Officer", dept: "Executive Office", roles: [] },
];

const first = SPECS[0];
const admin = bootstrapAdmin(db, { hrId: first.hrId, name: first.name, jobTitle: first.title, department: first.dept, joinedOn: "2024-02-04", email: "mariam.adel@demo.invalid" });
const people = new Map<string, User>([[first.hrId, admin]]);
for (const s of SPECS.slice(1)) {
  const u = createUser(db, actorOf(admin), {
    hrId: s.hrId, name: s.name, jobTitle: s.title, department: s.dept, managerHrId: s.manager ?? null, joinedOn: "2024-03-10",
    email: `${s.name.toLowerCase().replace(" ", ".")}@demo.invalid`,
  }, "Demonstration account.");
  people.set(s.hrId, u);
}
for (const s of SPECS) for (const r of s.roles) if (!(s.hrId === first.hrId && r === "system_admin")) grantRole(db, admin, people.get(s.hrId)!.id, r, "Demonstration role.");
const who = (hrId: string) => getUser(db, people.get(hrId)!.id)!;

const passwords = new Map<string, string>();
// AC-12: every approval, decision and closure below is signed with the person's own password, as on the screens.
const sign = <T>(u: User, work: () => T) => signed(db, u, passwords.get(u.hr_id)!, work);
for (const s of SPECS) {
  const user = who(s.hrId);
  const password = `Demo-${randomBytes(9).toString("base64url")}`;
  // A privileged role sets up its authenticator with its password, as on the set-password screen (AC-04).
  const secret = user.roles.some((r) => PRIVILEGED.includes(r)) ? newSecret() : "";
  const factor = secret ? { code: codeAt(secret, Math.floor(Date.now() / 1000) - 60), secret } : undefined;
  await setPasswordWithCode(db, s.hrId, issueSetupCode(db, admin, user.id), password, Date.now() - 60_000, factor);
  passwords.set(s.hrId, password);
  lines.push(`${s.name} (${s.title}) · sign in with ${s.hrId} · password ${password}${secret ? ` · authenticator key ${secret}` : ""} · roles: ${user.roles.join(", ")}`);
}

// ── Sample PDFs (fictional text, for the demonstration only) ──
async function pdf(code: string, issue: string, title: string, sections: [string, string][], signedBy?: string): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  const ink = rgb(0.08, 0.09, 0.11);
  page.drawText("SATO PHARMA", { x: 50, y: 790, size: 10, font: bold, color: ink });
  page.drawText(`${code} · Issue ${issue}`, { x: 400, y: 790, size: 10, font, color: ink });
  page.drawLine({ start: { x: 50, y: 780 }, end: { x: 545, y: 780 }, thickness: 0.7, color: ink });
  page.drawText(title, { x: 50, y: 748, size: 17, font: bold, color: ink });
  let y = 714;
  for (const [head, body] of sections) {
    page.drawText(head, { x: 50, y, size: 11, font: bold, color: ink });
    y -= 16;
    const words = body.split(" ");
    let line = "";
    for (const w of words) {
      if (font.widthOfTextAtSize(`${line} ${w}`, 10) > 490) {
        page.drawText(line.trim(), { x: 50, y, size: 10, font, color: ink });
        y -= 14;
        line = "";
      }
      line += ` ${w}`;
    }
    page.drawText(line.trim(), { x: 50, y, size: 10, font, color: ink });
    y -= 26;
  }
  page.drawText("Demonstration copy for the AEGIS walkthrough. Not a controlled document of Sato Pharma.", { x: 50, y: 60, size: 8, font, color: rgb(0.38, 0.4, 0.43) });
  if (signedBy) {
    page.drawText(`Approved: ${signedBy}, Quality Assurance Manager (wet-ink signature on the original)`, { x: 50, y: 110, size: 10, font: bold, color: rgb(0.1, 0.2, 0.55) });
    page.drawLine({ start: { x: 50, y: 104 }, end: { x: 300, y: 104 }, thickness: 0.5, color: rgb(0.1, 0.2, 0.55) });
  }
  const bytes = await doc.save();
  return storeFile(db, files, `${code} issue ${issue}${signedBy ? " signed" : ""}.pdf`, "application/pdf", bytes);
}

const body = (purpose: string, scope: string, steps: string): [string, string][] => [
  ["1. Purpose", purpose],
  ["2. Scope", scope],
  ["3. Responsibilities", "The process owner keeps this procedure current. Quality Assurance approves it. Every person named in the training matrix reads and confirms it before it takes effect."],
  ["4. Procedure", steps],
  ["5. Records", "Records made under this procedure are kept for the retention period of the SOP of SOPs and are never destroyed without a destruction record."],
];

const nadia = who("DEMO-003");
const hossam = who("DEMO-004");
const laila = who("DEMO-005");
const youssef = who("DEMO-006");

/** What Hossam decides on the way to the date: the signature Nadia recorded on her own SOP is his, and it does not wait for those still to sign. */
function onItsWay(issueId: number, day: string) {
  if (signatureToConfirm(db, issueId)) confirmSignature(db, hossam, issueId, day);
  if (unsigned(db, issueId, day).length) decideEffect(db, hossam, issueId, "go", "They were trained on it at the November meeting, and sign it in AEGIS this month.", day);
}

async function effective(spec: { type: DocType; dept: string; parent?: string; title: string; owner: string; retention: Retention; author: User; text: [string, string][] }, reviewers: User[], signedOn: string, effectiveOn: string, neededBy: string[]) {
  const { document, issue } = createDocument(db, nadia, {
    type: spec.type, department: spec.dept, parentCode: spec.parent, title: spec.title, processOwner: spec.owner, retention: spec.retention,
    authorId: spec.author.id, requestRef: `QAS001-F01 request ${randomBytes(2).toString("hex").toUpperCase()}`, changeSummary: "New document.",
  });
  attachDraftFile(db, nadia, issue.id, await pdf(document.code, "01", spec.title, spec.text));
  sendForReview(db, nadia, issue.id, reviewers.map((r) => r.id), addDays(signedOn, -10));
  for (const r of reviewsOf(db, issue.id)) recordReview(db, who(SPECS.find((s) => people.get(s.hrId)!.id === r.reviewer_id)!.hrId), r.id, "no_comments", "", whatIsReadTogether(db, issue.id));
  recordApproval(db, nadia, issue.id, { approverId: hossam.id, approvedOn: signedOn, effectiveDate: effectiveOn, scanHash: await pdf(document.code, "01", spec.title, spec.text, hossam.name), jobTitles: neededBy }, signedOn);
  onItsWay(issue.id, signedOn);
  return document.code;
}

const qas001 = await effective({
  type: "SOP", dept: "QA", title: "Preparation, Approval and Control of SOPs", owner: "Quality Assurance Manager", retention: "standard", author: nadia,
  text: body("To set how SOPs and forms are written, reviewed, approved, issued, reviewed again and withdrawn.", "Every controlled document of Sato Pharma.", "Document Control gives the code, names the reviewers and records the approval. The effective date is set at approval, within 31 days of it. Each SOP is reviewed at least every three years."),
}, [laila, youssef], "2026-11-12", "2026-11-19", ["Regulatory Affairs Specialist"]);
const qas002 = await effective({
  type: "SOP", dept: "QA", title: "Training of Personnel", owner: "Quality Assurance Manager", retention: "standard", author: nadia,
  text: body("To make sure every person is trained on the procedures their job needs, before they need them.", "All employees, from their first month.", "Quality keeps the training matrix by job title. A new issue is read and confirmed before its effective date. Every person repeats their matrix on 1 July each year."),
}, [youssef], "2026-11-12", "2026-11-19", ["HR Specialist"]);
const form01 = await effective({
  type: "Form", dept: "QA", parent: qas001, title: "Document Change Request", owner: "Quality Assurance Manager", retention: "standard", author: nadia,
  text: body("The request that opens a new document, a revision or a cancellation.", "Every controlled document.", "The requester describes the change and its reason. Document Control registers the request and gives its reference."),
}, [youssef], "2026-11-14", "2026-11-21", []);
const pvs001 = await effective({
  type: "SOP", dept: "PV", title: "Handling of Adverse Event Reports", owner: "Qualified Person for Pharmacovigilance", retention: "pv_document", author: laila,
  text: body("To make sure every adverse event reaching any employee is passed to Pharmacovigilance at once.", "Every employee, field force included.", "Any employee who hears of an adverse event reports it to Pharmacovigilance the same working day, with the four minimum criteria: a patient, a reporter, a product and an event."),
}, [youssef, nadia], "2026-11-16", "2026-11-23", ["Pharmacovigilance Officer"]);

// The approved issues reach their effective dates.
runEffectiveSwitch(db, today);

// The SOP of SOPs is being revised: issue 02 is in review, one reviewer has answered.
const issue2 = openRevision(db, nadia, qas001, nadia.id, "Adds the Warehouse, IT and Medical department codes and the five-working-day review period.");
attachDraftFile(db, nadia, issue2.id, await pdf(qas001, "02", "Preparation, Approval and Control of SOPs", body("To set how SOPs and forms are written, reviewed, approved, issued, reviewed again and withdrawn.", "Every controlled document of Sato Pharma.", "Reviewers return their comments within five working days. The department list now includes Warehouse, IT and Medical.")));
sendForReview(db, nadia, issue2.id, [laila.id, youssef.id], addDays(today, -3));
const lailaReview = reviewsOf(db, issue2.id).find((r) => r.reviewer_id === laila.id)!;
recordReview(db, laila, lailaReview.id, "comments", "Section 4: please say who keeps the request register when Document Control is on leave.", whatIsReadTogether(db, lailaReview.issue_id));

// A new HR SOP, still a draft.
const dina = who("DEMO-011");
const hr = createDocument(db, nadia, {
  type: "SOP", department: "HR", title: "Joiners, Movers and Leavers", processOwner: "HR Manager", retention: "standard", authorId: dina.id, requestRef: "QAS001-F01 request HR-01",
  changeSummary: "New SOP: notice to the QPPV of every joiner, mover and leaver.",
});
attachDraftFile(db, nadia, hr.issue.id, await pdf(hr.document.code, "01", "Joiners, Movers and Leavers", body("To make sure the QPPV and Quality know of every joiner, mover and leaver in time.", "All employees.", "HR tells the QPPV of a joiner before the first working day, and of a move or an exit on the day it is decided.")));

// ── Three SOPs on their way, one at each place where one used to stop with nobody told (DC-32, DC-33, DC-35) ──
async function sentForReview(spec: { dept: string; title: string; owner: string; author: User; text: [string, string][] }, reviewers: User[], sentOn: string) {
  const { document, issue } = createDocument(db, nadia, {
    type: "SOP", department: spec.dept, title: spec.title, processOwner: spec.owner, retention: "standard", authorId: spec.author.id, requestRef: `QAS001-F01 request ${randomBytes(2).toString("hex").toUpperCase()}`, changeSummary: "New document.",
  });
  const text = body(...(spec.text.map((t) => t[1]) as [string, string, string]));
  attachDraftFile(db, nadia, issue.id, await pdf(document.code, "01", spec.title, text));
  sendForReview(db, nadia, issue.id, reviewers.map((r) => r.id), sentOn);
  return { code: document.code, issueId: issue.id, text };
}
const reviewed = (by: User, issueId: number, comments = "") =>
  recordPackReview(db, by, reviewsOf(db, issueId).find((r) => r.reviewer_id === by.id)!.id, comments ? "comments" : "no_comments", comments, whatIsReadTogether(db, issueId));

// Youssef has not answered in time, and Document Control names another reviewer in his place.
await sentForReview({
  dept: "PV", title: "Weekly Search of the Medical Literature", owner: "Qualified Person for Pharmacovigilance", author: laila,
  text: [["", "To find reports of adverse events with Sato products in what is published."], ["", "The Safety desk."], ["", "Pharmacovigilance searches the agreed sources every week, writes the date, the words and the results, and enters every case found on the same working day."]],
}, [youssef], addDays(today, -10));
// Both answered and one asked for a change: it is back with Dina, who answers the comment and sends it on herself.
const files1 = await sentForReview({
  dept: "HR", title: "Personal Files of Employees", owner: "HR Manager", author: dina,
  text: [["", "To say what is kept in the file of each employee, and who opens it."], ["", "All employees."], ["", "HR keeps one file for each person. A line manager sees the training and the job description only."]],
}, [nadia, laila], addDays(today, -4));
reviewed(nadia, files1.issueId, "Section 4: please say how long the file is kept after the person leaves.");
reviewed(laila, files1.issueId);
// Approved and close to its date, with the two representatives still to sign: Hossam lets it take effect, or it waits.
const samples = await sentForReview({
  dept: "MT", title: "Storage of Medical Samples in the Field", owner: "Marketing Manager", author: youssef,
  text: [["", "To keep medical samples as their label says until they reach the physician."], ["", "Every medical representative."], ["", "Samples are kept below 25 degrees and away from the sun, are never left in a parked car, and their count is written every week."]],
}, [nadia, laila], addDays(today, -12));
reviewed(nadia, samples.issueId);
reviewed(laila, samples.issueId);
recordApproval(db, nadia, samples.issueId, { approverId: hossam.id, approvedOn: addDays(today, -6), effectiveDate: addDays(today, 1), scanHash: await pdf(samples.code, "01", "Storage of Medical Samples in the Field", samples.text, hossam.name), jobTitles: ["Medical Representative"] }, addDays(today, -6));

// ── The training matrix. Rows added once an issue is Effective assign it at once; the dates make some items late ──
runEffectiveSwitch(db, today);
for (const [title, code] of [["Medical Representative", pvs001], ["Medical Representative", qas002], ["District Manager", pvs001], ["District Manager", qas002], ["QA Specialist", qas001], ["QA Specialist", qas002], ["QA Specialist", form01], ["Quality Assurance Manager", qas001], ["Quality Assurance Manager", qas002], ["Pharmacovigilance Officer", qas001], ["HR Specialist", pvs001]] as const) {
  addToMatrix(db, hossam, title, getDocument(db, code)!.id, "Demonstration matrix.", "2026-10-20");
}

// ── Training tests: the safety SOP has one in use, the training SOP's waits for its approval ──
type Ask = [text: string, place: string, right: string[], wrong: string[]];
function writeDemoTest(code: string, questions: Ask[]): number {
  const issue = db.prepare("SELECT i.id FROM issues i JOIN documents d ON d.id = i.document_id WHERE d.code = ? AND i.status = 'effective'").get(code) as { id: number };
  const test = writeTest(db, nadia, issue.id);
  for (const [text, place, right, wrong] of questions) {
    const answers = [...right.map((t) => ({ text: t, right: true })), ...wrong.map((t) => ({ text: t, right: false }))];
    saveQuestion(db, nadia, test, null, { text, place, many: right.length > 1, answers });
  }
  sendTest(db, nadia, test, questions.length, "First version, from the approved text.");
  return test;
}
const safetyTest = writeDemoTest(pvs001, [
  ["A pharmacist tells you that a patient had a rash after taking a Sato product. When do you report it?", "Section 4", ["The same working day"], ["At the end of the week", "Only if the patient went to hospital", "Once you have the batch number"]],
  ["Which four facts make a report complete enough to send?", "Section 4", ["A patient", "A reporter", "A product", "An event"], ["A prescription", "A signature"]],
  ["Who in the company must report an adverse event they hear of?", "Section 2", ["Every employee"], ["Pharmacovigilance only", "Medical representatives only"]],
  ["Who receives the report?", "Section 4", ["Pharmacovigilance"], ["The district manager", "The pharmacy"]],
  ["You are not sure that the product caused the event. What do you do?", "Section 4", ["Report it anyway"], ["Wait until you are sure", "Ask the patient to call back"]],
  ["Who keeps this procedure current?", "Section 3", ["Its process owner"], ["Document Control", "The person who read it last"]],
]);
await approveTest(db, hossam, safetyTest, passwords.get("DEMO-004")!);
writeDemoTest(qas002, [
  ["Where does AEGIS find which documents your job needs?", "Section 4", ["The training matrix, by job title"], ["Your line manager's list", "The last refresher"]],
  ["When is a new issue read and confirmed?", "Section 4", ["Before its effective date"], ["Within a month after it takes effect", "On 1 July"]],
  ["When does everyone repeat the documents of their matrix?", "Section 4", ["On 1 July each year"], ["On their joining day", "Every three years"]],
  ["From when is a new employee trained?", "Section 2", ["From their first month"], ["After their probation"]],
  ["Who approves this procedure?", "Section 3", ["Quality Assurance"], ["The process owner", "Human Resources"]],
]);

/** Takes the test of a document once, with this many answers wrong. */
function sitTest(hrId: string, code: string, wrong: number) {
  const user = who(hrId);
  const item = trainingOf(db, user.id).find((t) => t.status === "open" && t.title.startsWith(code))!;
  const attempt = startAttempt(db, user, item.id);
  const all = new Map(questionsOf(db, attempt.test_id).map((q) => [q.id, q]));
  const ticks = new Map(attempt.paper.map((p, i) => {
    const want = i >= wrong;
    const places = p.order.flatMap((a, n) => (all.get(p.q)!.answers[a].right === want ? [n] : []));
    return [p.q, want ? places : places.slice(0, 1)] as const;
  }));
  return markAttempt(db, user, attempt.id, ticks);
}
sitTest("DEMO-007", pvs001, 0);
sitTest("DEMO-009", pvs001, 1);
const firstTry = sitTest("DEMO-005", pvs001, 3);
recordRetraining(db, hossam, firstTry.id, { givenOn: today, trainer: "Nadia Samir", covered: "Section 4 read together, with two reports of last month as examples.", raisedOn: "" });
sitTest("DEMO-005", pvs001, 0);
sitTest("DEMO-008", pvs001, 4);

// Some people have read and confirmed; Tarek has not (his items are overdue).
async function confirmAll(hrId: string, codes: string[]) {
  const user = who(hrId);
  for (const t of trainingOf(db, user.id)) if (t.status === "open" && codes.some((c) => t.title.startsWith(c))) await confirmRead(db, user, t.id, passwords.get(hrId)!);
}
await confirmAll("DEMO-007", [pvs001]);
await confirmAll("DEMO-009", [pvs001, qas002]);
await confirmAll("DEMO-003", [qas001, qas002, form01]);
await confirmAll("DEMO-005", [pvs001]);
await confirmAll("DEMO-004", [qas001]);
prepareOverdueNotices(db, today);

// ── The Navigator: folders that link, a quick link and a message for everyone, and feedback on both sides ──
const pack = createFolder(db, nadia, "dept:QA", "Inspection pack", { roles: [], jobTitles: [] }, "The papers an inspector asks for first.");
for (const code of [qas001, qas002, pvs001]) linkDocument(db, nadia, pack, code);
const pvDesk = createFolder(db, nadia, "dept:PV", "Safety desk", { roles: [], jobTitles: ["Pharmacovigilance Officer"] }, "Daily work of the safety desk only.");
linkDocument(db, nadia, pvDesk, pvs001);
setPreset(db, nadia, "dept:QA", true);
setFavourite(db, nadia, qas001, true);
setBroadcast(db, nadia, "AEGIS is on trial. The signed paper original is the official record.", today, addDays(today, 30));
const asked = giveFeedback(db, who("DEMO-009"), pvs001, "Please add the weekend telephone number of the safety desk to Section 3.");
answerFeedback(db, nadia, asked, "Agreed. It goes into issue 02, which opens in January.");
giveFeedback(db, who("DEMO-007"), qas002, "Section 3: does the one month start on the joining date or on the first field day?");
addReminder(db, nadia, "Ask HR for the new job titles", "For the training matrix.", addDays(today, 7));
await readFileTexts(db, files);

// ── The Issue Manager: the proposed start, two fictional companies and three issues at different points ──
loadStart(db, hossam, nadia.id);
for (const product of ["Demonstration product A", "Warehouse refrigerator 2"]) addListItem(db, hossam, "product", product, "Demonstration list.");
const pharmacy = saveCompany(db, nadia, null, { name: "Demo Pharmacy, Nasr City", address: "Nasr City, Cairo", phone: "", email: "orders@demo.invalid" }, "Demonstration company.");
const distributor = saveCompany(db, nadia, null, { name: "Demo Distribution", address: "6th of October City, Giza", phone: "", email: "quality@demo.invalid" }, "Demonstration company.");
saveContact(db, nadia, null, { companyId: pharmacy, name: "Mona Sherif", phone: "", email: "mona@demo.invalid" }, "Demonstration contact.");
const dispatcher = saveContact(db, nadia, null, { companyId: distributor, name: "Karim Fathy", phone: "", email: "karim@demo.invalid" }, "Demonstration contact.");
const typeNamed = (name: string) => issueTypes(db).find((t) => t.name === name)!;
const inList = (kind: "severity" | "category" | "product", title: string) => listItems(db, kind).find((l) => l.title === title)!.id;
/** The answers to the questions of a type, by the words of the question. */
const answers = (type: string, given: Record<string, string>) => Object.fromEntries(fieldsOf(db, typeNamed(type).id).map((f) => [f.id, given[f.label] ?? ""]));
const blank = { companyId: null, contactId: null, severityId: null, categoryId: null, productId: null };
const doNext = (id: number, hrId: string, result: string) => completeAction(db, who(hrId), actionsOf(db, id).find((a) => a.status === "issued")!.id, result);
const asRaised = (i: QualityIssue) => ({
  subject: i.subject, details: i.details, companyId: i.company_id, contactId: i.contact_id, priority: i.priority, severityId: i.severity_id, categoryId: i.category_id, productId: i.product_id,
  statusId: i.status_id, handlerId: i.handler_id, targetOn: i.target_on, followUpOn: i.follow_up_on,
});

const day = addDays(today, -24);
const cold = raiseIssue(db, who("DEMO-009"), {
  ...blank, typeId: typeNamed("Quality problem").id, subject: "Sample temperature log has no reading overnight", details: "The temperature log of the sample refrigerator of the district office has no reading after 18:00 the day before. The door was found open at 08:30.",
  severityId: inList("severity", "Major"), categoryId: inList("category", "Storage and transport"), productId: inList("product", "Warehouse refrigerator 2"), values: answers("Quality problem", { "Day it was found": day }),
}, day);
doNext(cold, "DEMO-003", "The samples were moved to the main store and held. A label says they are not to be used.");
doNext(cold, "DEMO-003", "The door seal is worn and does not close by itself.");
doNext(cold, "DEMO-003", "The seal is replaced this week. The last person to leave checks the door and signs the log.");
returnAction(db, hossam, actionsOf(db, cold).find((a) => a.status === "issued")!.id, 2, "The worn seal explains the open door. It does not explain why nobody read the log.");
writeEntry(db, who("DEMO-009"), cold, { comment: "The temperature log of the month", detail: "The log is read on weekdays only. Nobody is named for the weekend.", document: { title: "", code: qas001 } });
setAreas(db, nadia, cold, ["QA"], "Quality Assurance follows it together.");

const late = raiseIssue(db, who("DEMO-007"), {
  ...blank, typeId: typeNamed("Supplier or service problem").id, subject: "Cartons delivered with a torn seal", details: "The distributor delivered six cartons to a pharmacy. The outer seal of two of them was torn. The boxes inside were closed.", companyId: distributor, contactId: dispatcher,
  severityId: inList("severity", "Minor"), productId: inList("product", "Demonstration product A"), values: answers("Supplier or service problem", { "Order, contract or reference": "Delivery note DN-DEMO-24, Demonstration product A, batch DEMO-24" }),
}, addDays(today, -2));
writeEntry(db, nadia, late, { comment: "Called the distributor", detail: "The pharmacy keeps the two cartons apart until the distributor answers.", statusId: listItems(db, "status").find((s) => s.title === "Waiting for an Answer")!.id });

const done = raiseIssue(db, nadia, {
  ...blank, typeId: typeNamed("Quality problem").id, subject: "Training record signed one day late", details: "One reading confirmation was signed the day after its due date.", severityId: inList("severity", "Minor"), categoryId: inList("category", "Training"),
  values: answers("Quality problem", { "Day it was found": addDays(today, -40) }),
}, addDays(today, -39));
doNext(done, "DEMO-003", "The person read and confirmed the document the next morning.");
doNext(done, "DEMO-003", "The person was on leave on the due date and nobody covers that case.");
doNext(done, "DEMO-003", "The due date of a person on leave is now moved to the day they return.");
editIssue(db, nadia, done, { ...asRaised(getQualityIssue(db, done)!), values: answers("Quality problem", { "Day it was found": addDays(today, -40), "Root cause": "Leave is not taken into account when a due date is set.", "Is a product affected?": "No" }) }, "The answers found in the investigation.");
doNext(done, "DEMO-004", "The cause and the action are clear. No product is affected.");
clearIssue(db, hossam, done, "One late confirmation, with its cause found and corrected. Nothing else was late.");

// ── CAPA and change control: three of each, at different points ──
const district = who("DEMO-009");
const proof = { title: "", code: qas001 };
const act = (kind: Kind, record: number, by: User, a: { kind: string; area?: string; text: string; proof: string; owner: User; due: string }) =>
  saveAction(db, by, kind, record, null, { kind: a.kind, area: a.area, text: a.text, proof: a.proof, changeRef: "", ownerId: a.owner.id, dueOn: a.due });
const finish = (record: number, no: number, on: string, report: string) => {
  const a = actionsOfRecord(db, record).find((x) => x.no === no)!;
  reportAction(db, getUser(db, a.owner_id)!, a.id, { report, document: proof }, on);
  verifyAction(db, a.owner_id === nadia.id ? hossam : nadia, a.id, true, "", on);
};
const capaStart = { site: "", ownRef: "", issueId: null, number: "", psmfNote: false, different: false };
const planBlank = { method: "", evidence: "", whyPossible: "", elsewhere: "no" as const, elsewhereWhere: "", pv: false, registration: false, maker: false };

const trained = openCapa(db, nadia, {
  ...capaStart, title: "Reading confirmations signed after their due date", details: "Four reading confirmations of the spring were signed one to nine days late.", touches: "Training records", department: "QA", ownerId: nadia.id,
  source: "trend", sourceRef: "Training trend, second quarter", foundOn: addDays(today, -170), priority: "minor", priorityReason: "No product and no patient is affected.",
} satisfies CapaInput, addDays(today, -168));
act("capa", trained, nadia, { kind: "corrective", text: "Move the due date of a person on leave to the day they return", proof: "The setting, and one case", owner: nadia, due: addDays(today, -140) });
savePlan(db, nadia, trained, { ...planBlank, cause: "The due date counted the days a person was on leave.", category: "procedure", measure: "Confirmations signed late in the next quarter", effectiveWhen: "None because of leave", checkerId: laila.id } satisfies PlanInput);
submitPlan(db, nadia, trained, addDays(today, -160));
await sign(hossam, () => approvePlan(db, hossam, trained, { priority: "minor", priorityReason: "No product and no patient is affected.", consulted: "", longReason: "" }, addDays(today, -158)));
finish(trained, 1, addDays(today, -142), "The due date now moves to the day the person returns.");
recordCheck(db, laila, trained, { effective: true, result: "Of 31 confirmations, none was late because of leave.", document: null }, addDays(today, -60));
await sign(hossam, () => closeCapa(db, hossam, trained, "The due date follows the leave, and the next quarter shows that it works.", addDays(today, -58)));

const fridge = openCapa(db, nadia, {
  ...capaStart, title: "Nobody reads the sample temperature log at the weekend", details: "The sample refrigerator of the district office stood open overnight, and the log shows no reading for two days.", touches: "Sample refrigerators of the district offices", department: "QA",
  ownerId: district.id, issueId: cold, source: "other", sourceRef: getQualityIssue(db, cold)!.number, foundOn: addDays(today, -24), priority: "major", priorityReason: "Samples may have been outside 2 to 8 degrees.",
} satisfies CapaInput, addDays(today, -22));
act("capa", fridge, district, { kind: "correction", text: "Replace the worn door seal", proof: "The service report", owner: district, due: addDays(today, -6) });
act("capa", fridge, district, { kind: "corrective", text: "Name the person who reads the log on each day of the week, the weekend included", proof: "The signed duty list", owner: nadia, due: addDays(today, 3) });
act("capa", fridge, district, { kind: "preventive", text: "Do the same in the two other district offices", proof: "The two signed duty lists", owner: district, due: addDays(today, -1) });
savePlan(db, district, fridge, {
  ...planBlank, method: "Five whys, with the two people on duty.", evidence: "The log of the month and the duty list, which names nobody for Friday and Saturday.", cause: "The duty list names nobody for the weekend, so a reading can be missed and no one is asked.", category: "procedure",
  elsewhere: "yes", elsewhereWhere: "The sample refrigerators of the two other district offices.", measure: "Readings missing from the three logs", effectiveWhen: "No reading is missing in 3 months", checkerId: laila.id,
} satisfies PlanInput);
submitPlan(db, district, fridge, addDays(today, -18));
await sign(hossam, () => approvePlan(db, hossam, fridge, { priority: "major", priorityReason: "Samples may have been outside 2 to 8 degrees.", consulted: "", longReason: "" }, addDays(today, -16)));
finish(fridge, 1, addDays(today, -9), "The seal is replaced and the door closes by itself.");
askExtension(db, nadia, actionsOfRecord(db, fridge).find((a) => a.no === 2)!.id, addDays(today, 14), "The third office is choosing its person this week.", today);

openCapa(db, nadia, {
  ...capaStart, title: "Safety inbox not read on a public holiday", details: "A message to the safety desk was opened two days after it arrived, over a public holiday.", touches: "The safety inbox", department: "PV", ownerId: laila.id, psmfNote: true,
  source: "pv", sourceRef: "PV audit, finding 2", foundOn: addDays(today, -12), priority: "major", priorityReason: "A report may reach the Authority late.",
} satisfies CapaInput, addDays(today, -10));

const changeStart = { site: "", ownRef: "", issueId: null, number: "", external: false, wantedOn: "" };
const leaflet = proposeChange(db, youssef, {
  ...changeStart, title: "New store for the product samples", details: "Keep every sample in one controlled room of the main store, and send it to a district on request.", touches: "Product samples, the main store, the three district offices", department: "QA", ownerId: district.id,
  type: "premises", todayIs: "Each district office keeps its own samples in a refrigerator.", reason: "One room is easier to control than three refrigerators.", wantedOn: addDays(today, 90),
} satisfies ChangeInput, addDays(today, -9));
screenChange(db, nadia, leaflet, "", "It is permanent, and it touches the storage of samples.", addDays(today, -8));
classifyChange(db, hossam, leaflet, { class: "major", reason: "It changes where and how samples are stored.", asked: { quality: nadia.id, store: district.id, documents: laila.id } }, addDays(today, -7));
assess(db, nadia, assessmentsOf(db, leaflet).find((a) => a.area === "quality")!.id, { effect: "yes", answer: "Samples travel more often, so each journey needs a temperature record." }, addDays(today, -5));

const form = proposeChange(db, district, {
  ...changeStart, title: "Delivery note signed on a tablet", details: "The pharmacy signs the delivery note on a tablet. The signed copy is kept for the same time as the paper.", touches: "Delivery notes of samples", department: "QA", ownerId: nadia.id,
  type: "process", todayIs: "The pharmacy signs a paper note, and it comes back by post.", reason: "Paper notes come back late, and some are lost.",
} satisfies ChangeInput, addDays(today, -30));
screenChange(db, nadia, form, "", "", addDays(today, -29));
classifyChange(db, hossam, form, { class: "minor", reason: "It changes the form of a record, not what it says or how long it is kept.", asked: { quality: youssef.id, documents: nadia.id, training: nadia.id } }, addDays(today, -28));
for (const a of assessmentsOf(db, form)) assess(db, getUser(db, a.assessor_id)!, a.id, a.area === "training" ? { effect: "yes", answer: "The drivers have to be shown how to use it." } : { effect: "no", answer: "The same facts are signed, by the same person." }, addDays(today, -26));
act("change", form, nadia, { kind: "before", area: "training", text: "Show the drivers how the tablet is used", proof: "The signed attendance list", owner: district, due: addDays(today, 5) });
submitChange(db, nadia, form, addDays(today, -24));
await sign(hossam, () => decideChange(db, hossam, form, { decision: "approve", reason: "The record stays complete and comes back the same day.", conditions: "", takesEffect: "The first delivery after the drivers are trained", authority: "none" }, addDays(today, -23)));

proposeChange(db, who("DEMO-007"), {
  ...changeStart, title: "Order samples once a month instead of every week", details: "One order a month for each district, with a list by product.", touches: "Sample orders", department: "QA", ownerId: district.id,
  type: "process", todayIs: "Each representative orders samples every week.", reason: "Most weekly orders are for one or two boxes.",
} satisfies ChangeInput, addDays(today, -1));

// ── Recalls: one under way, one being assessed, one finished and last year's exercise ──
const clockNow = nowIso();
const daysAgo = (n: number) => addCairoDays(clockNow, -n);
for (const [name, kind, person, phone, ago] of [
  ["Demonstration Store", "store", "Adham Sami", "000 100 0001", 120], ["Nile Demonstration Distribution", "distributor", "Wael Hamed", "000 100 0002", 120], ["Delta Demonstration Distribution", "distributor", "Ghada Nour", "000 100 0003", 371],
  ["Demonstration Hospital", "hospital", "Dr Amal Reda", "000 100 0004", 120], ["Demonstration Pharmaceuticals", "maker", "Sherif Lotfy", "000 100 0005", 120], ["Sato Pharma", "sato", "Hossam Ibrahim", "000 100 0006", 120],
] as const) saveRecallContact(db, nadia, null, { name, kind, person, phone, email: "", note: "" }, "", daysAgo(ago));
const allFour = { contacts: contacts(db).filter((c) => c.kind !== "maker" && c.kind !== "sato").map((c) => c.id), name: "", kind: "" };
const recallStart = {
  site: "", ownRef: "", issueId: null, number: "", class: "", level: "", tellHours: "", doneDays: "", sourceRef: "", form: "film-coated tablets", pack: "20 tablets", maker: "Demonstration Pharmaceuticals", letterRef: "", letterAt: "", startedAt: "", touches: "", department: "QA", ownerId: nadia.id,
};
const stepOf = (record: number, by: User, kind: string, at: string, more: Partial<StepInput> = {}) =>
  recordStep(db, by, record, { kind, customers: [], at: cairoMinute(at), ref: "", detail: "", untilOn: "", document: null, ...more }, at);
/** Who received it: the store, the hospital, then the two distributors. */
const received = (record: number) => (db.prepare("SELECT id, name, kind FROM rc_customers WHERE record_id = ?").all(record) as { id: number; name: string; kind: string }[]).sort((a, b) => b.kind.localeCompare(a.kind) || a.id - b.id);
const batchOf = (record: number) => (db.prepare("SELECT id FROM rc_batches WHERE record_id = ?").get(record) as { id: number }).id;
const counted = (record: number, at: string, rows: [number, number, number, number, number][]) => rows.forEach(([i, sent, recovered, held, used]) =>
  saveCount(db, nadia, record, { customer: received(record)[i].id, batch: batchOf(record), sent: String(sent), sentOn: addDays(cairoDay(at), -60), recovered: String(recovered), held: String(held), used: String(used), note: "" }, at));
const teamOf = (record: number, at: string) => {
  for (const [part, person] of [["pv", laila], ["regulatory", youssef], ["store", district], ["sales", who("DEMO-007")]] as const) joinTeam(db, nadia, record, part, person.id, at);
};
const HAZARD_ANSWERS = [
  "Some tablets are paler than the standard. The strength was tested and is within its limits.", "Yes, when two packs are compared.", "It meets every test except the description.", "Two complaints from pharmacies. No report of harm.",
  "Sent three weeks ago to four customers. About half is still with them.", "The batches before and after it were checked, and are right.", "Another strength of the same product is on the market.",
];

const exerciseAt = addHours(daysAgo(340), -3);
const exercise = openRecall(db, nadia, { ...recallStart, type: "mock", source: "exercise", foundOn: cairoDay(exerciseAt), title: "Yearly mock recall", details: "Trace one batch from its release to everyone who received it, by phone.", product: "Demonstration product A", strength: "500 mg", startedAt: cairoMinute(exerciseAt) } satisfies RecallInput, exerciseAt);
saveBatch(db, nadia, exercise, null, { batch: "DEMO-11", expiry: "06/2028", madeOn: "", made: "5000", released: "4980" }, exerciseAt);
addCustomers(db, nadia, exercise, allFour, exerciseAt);
received(exercise).forEach((c, i) => stepOf(exercise, nadia, "reached", addHours(exerciseAt, i + 1), { customers: [c.id] }));
counted(exercise, addHours(exerciseAt, 5), [[0, 980, 0, 980, 0], [1, 300, 0, 40, 260], [2, 1500, 0, 120, 1380], [3, 2200, 0, 300, 1900]]);
stepOf(exercise, nadia, "mock_done", addHours(exerciseAt, 6));
await sign(hossam, () => closeRecall(db, hossam, exercise, "Every contact answered on the first call, and every pack was found within 6 hours.", addHours(exerciseAt, 30)));

const letterAt = addHours(daysAgo(100), -2);
const letter = openRecall(db, nadia, {
  ...recallStart, type: "statutory", source: "authority", foundOn: cairoDay(letterAt), title: "Carton printed with the wrong storage temperature", details: "The carton says to store below 30 degrees. The registered leaflet says below 25 degrees.", product: "Demonstration product B", strength: "250 mg",
  class: "III", letterRef: "Demonstration letter 118", letterAt: cairoMinute(letterAt),
} satisfies RecallInput, letterAt);
teamOf(letter, letterAt);
saveBatch(db, nadia, letter, null, { batch: "DEMO-17", expiry: "01/2027", madeOn: "", made: "2600", released: "2500" }, letterAt);
addCustomers(db, nadia, letter, allFour, letterAt);
const [two, five] = [addHours(letterAt, 2), addHours(letterAt, 5)];
stepOf(letter, district, "stopped", two, { customers: received(letter).filter((c) => c.kind === "store" || c.kind === "distributor").map((c) => c.id) });
stepOf(letter, nadia, "told", five, { customers: received(letter).map((c) => c.id) });
for (const kind of ["maker_told", "pv_told", "promotion"]) stepOf(letter, nadia, kind, five);
counted(letter, addCairoDays(letterAt, 12), [[0, 700, 700, 0, 0], [1, 200, 150, 0, 50], [2, 600, 420, 0, 180], [3, 1000, 610, 0, 390]]);
reconcile(db, hossam, letter, "", addCairoDays(letterAt, 13));
stepOf(letter, nadia, "investigation", addCairoDays(letterAt, 15), { detail: "An old drawing of the carton was sent to the printer. No other batch used it." });
stepOf(letter, youssef, "final", addCairoDays(letterAt, 16), { ref: "Demonstration report 41" });
stepOf(letter, district, "disposal_request", addCairoDays(letterAt, 17), { ref: "Demonstration request 12" });
stepOf(letter, youssef, "disposal_answer", addCairoDays(letterAt, 30), { detail: "Approved, before one auditor of the Authority." });
stepOf(letter, district, "destroyed", addCairoDays(letterAt, 41), { detail: "1,880 packs, burned at the demonstration site before the auditor.", document: proof });
openCapa(db, nadia, {
  ...capaStart, title: "Old carton drawing sent to the printer", details: "The printer was given a drawing that was no longer in force.", touches: "Cartons of Demonstration product B", department: "QA", ownerId: nadia.id, source: "recall", sourceRef: getRecord(db, letter)!.number, foundOn: addDays(today, -85), priority: "major", priorityReason: "A whole batch was recalled.",
} satisfies CapaInput, addDays(today, -84));
await sign(hossam, () => closeRecall(db, hossam, letter, "Every pack is accounted for, and the returned stock was destroyed. The drawing is now sent by Document Control only.", addCairoDays(letterAt, 45)));

// ── Complaints: one closed, one to be answered, and one being investigated with a recall ──
const complaintStart = {
  ownRef: "", issueId: null, ownerId: nadia.id, number: "", channel: "phone", fromKind: "pharmacy", fromName: "Demonstration Pharmacy", fromContact: "000 100 0010", strength: "500 mg", batch: "DEMO-24", expiry: "09/2028", maker: "Demonstration Pharmaceuticals", found: "On opening the pack, at the pharmacy", safety: "none",
  safetyDetail: "", sample: "here", urgent: false, receiverId: 0, passedAt: "",
};
const told = (record: number, by: User, kind: string, at: string, more: { ref?: string; detail?: string } = {}) =>
  complaintStep(db, by, record, { kind, at: cairoMinute(at), ref: "", detail: "", untilOn: "", document: null, ...more }, at);
const investigated = (record: number, at: string, answers: string[]) => {
  saveFindings(db, nadia, record, Object.fromEntries(FINDING_KEYS.map((k, i) => [k, answers[i]])), at);
  finishReport(db, nadia, record, { at: cairoMinute(at), document: null }, at);
};

const brokenAt = addHours(daysAgo(75), -2);
const broken = openComplaint(db, nadia, { ...complaintStart, title: "Broken tablets in the blister", details: "Four tablets of one blister were broken in half. The other blisters of the pack were sound.", product: "Demonstration product B", strength: "250 mg", batch: "DEMO-18", expiry: "03/2028", receivedAt: cairoMinute(brokenAt) } satisfies ComplaintInput, brokenAt);
joinTeam(db, nadia, broken, "regulatory", youssef.id, brokenAt);
told(broken, nadia, "ack", addHours(brokenAt, 1), { detail: "By phone. An answer was promised within the month." });
classify(db, hossam, broken, { defect: "broken", class: "moderate", reason: "A patient may take half of the dose.", hold: "no", authority: "yes", authorityWhy: "", at: cairoMinute(addHours(brokenAt, 3)) }, addHours(brokenAt, 3));
told(broken, nadia, "history", addHours(brokenAt, 4), { detail: "Released without a deviation. No earlier complaint." });
told(broken, nadia, "sample_received", addHours(brokenAt, 20), { detail: "One blister, sealed in a bag and kept in the retained samples room." });
told(broken, nadia, "maker_told", addHours(brokenAt, 21));
told(broken, youssef, "authority", addCairoDays(brokenAt, 4), { ref: "Demonstration report 43" });
investigated(broken, addCairoDays(brokenAt, 19), [
  "The blister, by the manufacturer's quality control.", "The retained sample has no broken tablet.", "The batch record, the hardness tests and the blister line log.", "No other batch was packed in that shift.", "None in the twelve months before.",
  "The feeder of the blister line was set too low for ten minutes. The line log shows it.", "Low: a broken tablet is seen before it is taken.", "It confirms the complaint.",
]);
told(broken, youssef, "authority_final", addCairoDays(brokenAt, 20), { ref: "Demonstration report 44" });
await sign(hossam, () => decideComplaint(db, hossam, broken, { justified: "yes", reason: "The line log shows the fault, and the sample shows its result.", stock: "none", recall: "not_needed", ceo: "", at: cairoMinute(addCairoDays(brokenAt, 21)) }, addCairoDays(brokenAt, 21)));
openCapa(db, nadia, {
  ...capaStart, title: "Feeder of the blister line set too low", details: "The feeder was set too low for ten minutes, and some tablets broke.", touches: "The blister line of the manufacturer", department: "QA", ownerId: nadia.id, source: "complaint", sourceRef: getRecord(db, broken)!.number, foundOn: addDays(today, -56), priority: "major", priorityReason: "Broken tablets reached the market.",
} satisfies CapaInput, addDays(today, -54));
told(broken, nadia, "replied", addCairoDays(brokenAt, 23), { detail: "By letter: the fault was found, and the line now stops by itself when the feeder is too low." });
told(broken, nadia, "shared", addCairoDays(brokenAt, 24), { detail: "With the manufacturer, by e-mail." });
told(broken, nadia, "sample_ended", addCairoDays(brokenAt, 25), { detail: "Returned to the manufacturer, with its receipt." });
await sign(hossam, () => closeComplaint(db, hossam, broken, "The fault was found and is being corrected at the manufacturer. The pharmacy was answered.", addCairoDays(brokenAt, 26)));
reviewLog(db, nadia, "One complaint, closed in time. Nothing came back.", daysAgo(35));

const warmAt = daysAgo(16);
const warm = openComplaint(db, nadia, { ...complaintStart, title: "Cartons delivered warm", details: "Three cartons arrived after a day on a truck that was not cooled. The pharmacy did not sell them.", product: "Demonstration product A", sample: "none", channel: "message", found: "On delivery, at the pharmacy", receivedAt: cairoMinute(warmAt) } satisfies ComplaintInput, warmAt);
joinTeam(db, nadia, warm, "store", district.id, warmAt);
told(warm, nadia, "ack", addHours(warmAt, 2), { detail: "By message. An answer was promised within the month." });
classify(db, hossam, warm, { defect: "storage", class: "moderate", reason: "The product was outside its storage conditions for a day.", hold: "yes", authority: "no", authorityWhy: "No pack was sold, and the three cartons are held.", at: cairoMinute(addHours(warmAt, 3)) }, addHours(warmAt, 3));
told(warm, district, "held", addHours(warmAt, 4), { detail: "Three cartons, 180 packs, in the quarantine area. The distributor was asked to stop the route." });
told(warm, nadia, "history", addHours(warmAt, 5), { detail: "Released without a deviation. The other deliveries of the batch were in their conditions." });
investigated(warm, daysAgo(3), [
  "The three cartons and the temperature log of the truck.", "None was taken: the packs are sound, and only the conditions are in question.", "The delivery note, the temperature log and the cleaning log of the truck.", "Two other deliveries of that truck carried nothing of ours.", "None about storage.",
  "The cooling of the truck was broken and it was sent all the same. The distributor has no check before loading.", "Low: nothing was sold.", "It confirms the complaint.",
]);
await sign(hossam, () => decideComplaint(db, hossam, warm, { justified: "yes", reason: "The log of the truck shows 31 degrees for nine hours.", stock: "destroy", recall: "considered", ceo: "Demonstration Chief Executive Officer", at: cairoMinute(daysAgo(2)) }, daysAgo(2)));

const openedAt = addHours(clockNow, -30);
const paleAt = addHours(openedAt, -2);
const palePacks = openComplaint(db, nadia, { ...complaintStart, title: "Tablets paler than usual", details: "Two pharmacies say that the tablets are paler than the ones they had before.", product: "Demonstration product A", receivedAt: cairoMinute(paleAt) } satisfies ComplaintInput, paleAt);
joinTeam(db, nadia, palePacks, "regulatory", youssef.id, paleAt);
classify(db, hossam, palePacks, { defect: "look", class: "moderate", reason: "The colour may hide a fault in the film coat.", hold: "yes", authority: "yes", authorityWhy: "", at: cairoMinute(addHours(paleAt, 1)) }, addHours(paleAt, 1));
told(palePacks, nadia, "held", addHours(paleAt, 2), { detail: "The stock of the store and of both distributors. The recall counts it." });
told(palePacks, nadia, "maker_told", addHours(paleAt, 3));
told(palePacks, nadia, "sample_received", addHours(paleAt, 5), { detail: "Two opened packs, sealed in a bag and kept in the retained samples room." });
saveFindings(db, nadia, palePacks, { examined: "Two opened packs, by Quality Assurance.", records: "The batch record and its tests: the strength is within its limits." }, addHours(paleAt, 6));

// ── The one door (RP-01 to RP-07): a question that was answered, a rash that became a complaint, the same rash told twice, and two of today ──
let sends = 0;
const report = (hrId: string, at: string, words: string, more: Partial<SendInput> = {}) => {
  const sent = sendReport(db, who(hrId), {
    draft: `demonstration-${++sends}`, words, harm: "no", sure: true, again: true, who: "", phone: "", product: "Demonstration product A", batch: "", noProduct: false, happenedOn: cairoDay(at), place: "", photo: null, ...more,
  }, at);
  if (sent.kind !== "sent") throw new Error(`The report was not sent: ${sent.kind}.`);
  return reportByNumber(db, sent.number)!;
};
const sortStart = {
  way: "answer", level: "", words: "", joined: "", seen: 0, title: "", ownerId: nadia.id, product: "", batch: "", fromKind: "pharmacy", sample: "none", safety: "none", against: "", department: "", registered: "", type: "", hold: "", holdNote: "", lasted: "", highest: "", lowest: "", condition: "",
  stage: "", placed: "", quantity: "", unit: "",
} satisfies SortInput;
const pvSays = (p: { id: number }, at: string, answer: { answer: string; serious: string; reason: string; caseNo: string }) => {
  const q = questionOnReport(db, p.id)!.id;
  openSafety(db, laila, q, addHours(at, -1));
  return sign(laila, () => answerSafety(db, laila, q, { ...answer, seen: 0 }, at));
};

const askedAt = daysAgo(20);
const expired = report("DEMO-008", askedAt, "A pharmacy asked me how to send back packs that are past their expiry date. Whom do they call?", { product: "", noProduct: true, place: "Nasr City" });
sortReport(db, nadia, expired.number, { ...sortStart, words: "They call the distributor that sold them the packs. It collects expired packs every month and gives them a receipt." }, addHours(askedAt, 2));

const rashAt = daysAgo(3);
const rash = report("DEMO-007", rashAt, "A pharmacist told me that a patient had a rash on both arms after the second tablet, and stopped taking them.", { harm: "yes", who: "A woman of about forty", phone: "000 100 0011", batch: "DEMO-24", place: "Nasr City" });
await pvSays(rash, addHours(rashAt, 2), { answer: "yes", serious: "no", reason: "", caseNo: "DEMO-PV-19" });
const rashRecord = sortReport(db, nadia, rash.number, { ...sortStart, way: "complaint", level: "major", words: "A patient was unwell after the tablets, and got better.", title: "A rash after the second tablet", product: rash.product, batch: rash.batch, safety: "harm" }, addHours(rashAt, 3)).record!.id;
told(rashRecord, nadia, "ack", addHours(rashAt, 4), { detail: "By phone. The pharmacy keeps the pack." });
classify(db, hossam, rashRecord, { defect: "quality_other", class: "moderate", reason: "One patient, not serious, and no fault seen in the pack.", hold: "no", authority: "no", authorityWhy: "Pharmacovigilance reports the case itself.", at: cairoMinute(addHours(rashAt, 5)) }, addHours(rashAt, 5));

const againAt = daysAgo(2);
const rashAgain = report("DEMO-009", againAt, "The doctor of the same street told me about a patient with a rash after our tablets.", { harm: "yes", who: "A woman of about forty", batch: "DEMO-24", place: "Nasr City" });
await pvSays(rashAgain, addHours(againAt, 2), { answer: "no", serious: "", reason: `The same patient as ${rash.number}. Her case is already there.`, caseNo: "" });
sortReport(db, nadia, rashAgain.number, { ...sortStart, way: "joined", joined: rash.number }, addHours(againAt, 3));

report("DEMO-008", addHours(clockNow, -3), "ثلاث عبوات في الصيدلية ملصقها باهت، وتاريخ الصلاحية لا يُقرأ. طلبت من الصيدلي ألا يبيعها.", { product: "Demonstration product B", batch: "DEMO-18", place: "مدينة نصر" });
report("DEMO-007", addHours(clockNow, -1), "A pharmacist told me that a patient took the tablets for five days and felt no change. He went back to his doctor.", { harm: "unsure", who: "A man of about sixty", place: "Heliopolis" });

const pale = openRecall(db, nadia, {
  ...recallStart, type: "voluntary", source: "complaint", sourceRef: getRecord(db, palePacks)!.number, foundOn: cairoDay(openedAt), title: "Paler tablets in one batch", details: "Two pharmacies reported tablets paler than usual in batch DEMO-24.", product: "Demonstration product A", strength: "500 mg",
} satisfies RecallInput, openedAt);
teamOf(pale, openedAt);
saveBatch(db, nadia, pale, null, { batch: "DEMO-24", expiry: "09/2028", madeOn: "", made: "6000", released: "5940" }, openedAt);
addCustomers(db, nadia, pale, allFour, openedAt);
saveHazard(db, laila, pale, Object.fromEntries(HAZARD_KEYS.map((k, i) => [k, HAZARD_ANSWERS[i]])), addHours(openedAt, 1));
const decidedAt = addHours(openedAt, 3);
await sign(hossam, () => decideRecall(db, hossam, pale, { recall: "yes", class: "II", level: "", reason: "The colour may hide a fault in the film coat, and patients can see it.", ceo: "Demonstration Chief Executive Officer", at: cairoMinute(decidedAt) }, decidedAt));
const [store, , , nile] = received(pale);
stepOf(pale, district, "stopped", addHours(decidedAt, 1), { customers: [store.id, nile.id] });
stepOf(pale, youssef, "authority", addHours(decidedAt, 1), { ref: "Demonstration request 19" });
stepOf(pale, nadia, "told", addHours(decidedAt, 4), { customers: [store.id, nile.id] });
stepOf(pale, nadia, "pv_told", addHours(decidedAt, 1));
stepOf(pale, nadia, "replied", addHours(decidedAt, 20), { customers: [nile.id], detail: "Holds 700 packs, kept apart." });
counted(pale, addHours(decidedAt, 21), [[0, 1900, 1900, 0, 0], [3, 2400, 0, 700, 1500]]);

openRecall(db, nadia, {
  ...recallStart, type: "voluntary", source: "other", sourceRef: getQualityIssue(db, late)!.number, issueId: late, foundOn: addDays(today, -2), title: "Torn seals on outer cartons", details: "Two of six cartons arrived with a torn outer seal. The boxes inside were closed.", product: "Demonstration product A", strength: "500 mg",
} satisfies RecallInput, addHours(clockNow, -1));

// ── Internal audits: the plan of the year, and an audit at each of its stages ──
const planAt = daysAgo(200);
const planYear = Number(cairoDay(planAt).slice(0, 4));
addProcesses(db, nadia, planAt);
const makerArea = saveArea(db, nadia, null, { name: "Demonstration Pharmaceuticals", kind: "third", department: "", pv: false }, "", planAt);
const areaNamed = (name: string) => auditAreas(db).find((a) => a.name === name)!.id;
for (const u of [nadia, laila, youssef]) addAuditor(db, nadia, { userId: u.id, name: "", firm: "", training: "QAS011 and audit technique, one day, with two audits beside a trained auditor." }, planAt);
addAuditor(db, nadia, { userId: 0, name: "Magdy Halim", firm: "Demonstration Audit House", training: "Lead auditor certificate, and twelve years of audits." }, planAt);
const auditorNamed = (name: string) => auditors(db).find((a) => a.name === name)!.id;
const monthOf = (at: string) => Number(cairoDay(at).slice(5, 7));
const auditStart = { year: 0, month: 0, followsId: 0, cause: "", ownerId: nadia.id, contact: "", startsOn: "", endsOn: "", number: "", ownRef: "", issueId: null, reason: "" };
const storeArea = areaNamed("Storage and distribution (the store)");

startPlan(db, nadia, planYear, planAt);
savePlanText(db, nadia, planYear, {
  strategy: "Pharmacovigilance and the store are audited every year. Every other process is audited once in three years, the ones with open findings first.", room: "Two weeks in each half of the year are kept free for follow-up and for-cause audits.", qppv: "The QPPV read the plan and asked that the safety inbox is looked at.",
}, planAt);
const highRisk: Record<string, string> = { Pharmacovigilance: "Patients depend on it, and the law asks for it.", "Storage and distribution (the store)": "Products that need the cold chain pass through it.", "Document control": "Every other process depends on it." };
for (const a of auditAreas(db)) rateArea(db, nadia, planYear, a.id, { level: highRisk[a.name] ? "high" : "low", why: highRisk[a.name] ?? "It is stable, and nothing in it changed since last year.", lastOn: "", openFindings: "", year: highRisk[a.name] ? planYear : planYear + 2 }, planAt);
/** In the plan while its month is in the plan's year, and for a cause when the demonstration is made early in a year. */
const planned = (at: string, input: Omit<AuditInput, keyof typeof auditStart | "type">): number => {
  const inYear = Number(cairoDay(at).slice(0, 4)) === planYear;
  return openAudit(db, nadia, { ...auditStart, ...input, ...(inYear ? { type: "planned", year: planYear, month: monthOf(at) } : { type: "for_cause", cause: "It was due last year." }) }, planAt);
};
const [pvAt, storeAt, paperAt] = [daysAgo(120), daysAgo(26), daysAgo(6)];
const pvAudit = planned(pvAt, { areaId: areaNamed("Pharmacovigilance"), objectives: "How safety information is received, recorded and passed on in time.", criteria: "The pharmacovigilance procedures, and the national guideline.", leadId: auditorNamed("Nadia Samir"), auditeeId: laila.id });
const storeAudit = planned(storeAt, { areaId: storeArea, objectives: "Receipt, storage and delivery of products that need the cold chain.", criteria: "The store procedures, and the guideline on good storage and distribution.", leadId: auditorNamed("Youssef Hamdy"), auditeeId: district.id });
const firstMonth = daysAgo(50);
const paperAudit = planned(Number(cairoDay(firstMonth).slice(0, 4)) === planYear ? firstMonth : paperAt, { areaId: areaNamed("Document control"), objectives: "How documents are written, approved, given out and taken back.", criteria: "QAS001 and its forms.", leadId: auditorNamed("Youssef Hamdy"), auditeeId: hossam.id });
await sign(hossam, () => approveAuditPlan(db, hossam, planYear, { ceo: "Demonstration Chief Executive Officer", ceoOn: cairoDay(planAt) }, addHours(planAt, 2)));
if (cairoDay(paperAt).slice(0, 4) === String(planYear) && monthOf(paperAt) !== monthOf(firstMonth)) moveAudit(db, hossam, paperAudit, monthOf(paperAt), "The new issue of QAS001 took effect in that month.", daysAgo(55));

const auditNo = (id: number) => getRecord(db, id)!.number;
const lineNow = (id: number) => auditLine(db, getRecord(db, id)!);
const did = (id: number, by: User, kind: string, at: string, detail = "", findingId = 0) => auditStep(db, by, id, { kind, at: cairoMinute(at), ref: "", detail, findingId, document: null }, at);
const ready = (id: number, by: User, first: string, at: string, days = 0) => {
  const a = lineNow(id).audit;
  savePreparation(db, by, id, {
    objectives: a.objectives, criteria: a.criteria, auditeeId: a.auditee_id ?? 0, contact: "The heads of the teams that are visited", startsOn: cairoDay(first), endsOn: addDays(cairoDay(first), days), risks: "Records written after the work, and steps that depend on one person.",
    sampling: "Ten records of the last six months, chosen at random, and the last change.", agenda: "09:30 Opening meeting\n10:00 Walk through the place of work\n11:00 Records\n14:00 The auditors write their findings\n15:00 Closing meeting",
    checklist: "Is the procedure in use the one in force?\nWas each record written when the work was done?\nIs each person trained in what they do?\nWere the findings of the last audit corrected?",
  }, "", at);
  for (const t of lineNow(id).team) confirmIndependent(db, t.user_id ? getUser(db, t.user_id)! : by, id, t.id, t.user_id ? "" : "Signed on paper, and kept with the contract.", t.user_id ? null : proof, at);
};
const found = (id: number, by: User, at: string, grade: string, text: string, evidence: string, requirement: string, disagreed = "") => addFinding(db, by, id, { grade, text, evidence, requirement, disagreed, at: cairoMinute(at) }, at);
const wrote = (id: number, by: User, at: string, sampled: string, outcome: string, ref = "", untilOn = "") => {
  saveReport(db, by, id, { sampled, outcome }, at);
  finishAuditReport(db, by, id, { at: cairoMinute(at), ref, untilOn, document: ref ? proof : null }, at);
};

// One in the plan, carried to its end.
ready(pvAudit, nadia, pvAt, addCairoDays(pvAt, -22));
did(pvAudit, nadia, "qppv_told", addCairoDays(pvAt, -21));
did(pvAudit, nadia, "notice", addCairoDays(pvAt, -20), "By e-mail. Asked for: the list of reports of the last year, and the training records.");
did(pvAudit, nadia, "opening", pvAt, "Laila Mansour and Nadia Samir");
const inbox = found(pvAudit, nadia, addHours(pvAt, 2), "minor", "Two reports of twelve have no note of the hour they were received.", "Reports 4 and 9 of the spring, read with Laila Mansour.", "The procedure on receiving reports, step 3");
const second = found(pvAudit, nadia, addHours(pvAt, 3), "recommendation", "A second person could read the inbox when the officer is on leave.", "The leave list of the summer.", "");
did(pvAudit, nadia, "closing", addHours(pvAt, 5), "Laila Mansour and Nadia Samir. Both findings were accepted.");
wrote(pvAudit, nadia, addCairoDays(pvAt, 4), "Twelve reports of the spring, the safety inbox of one month, and three training records.", "Safety information is received and passed on in time. One record is not complete.");
await sign(hossam, () => approveReport(db, hossam, pvAudit, { ceo: "" }, addCairoDays(pvAt, 5)));
for (const kind of ["sent", "qppv_report"]) did(pvAudit, nadia, kind, addCairoDays(pvAt, 6));
answerFinding(db, laila, pvAudit, inbox, { cause: "The form has no place for the hour.", impact: "Every report of the year was read again. Two more had no hour, and all were passed on in time.", at: cairoMinute(addCairoDays(pvAt, 12)) }, "", addCairoDays(pvAt, 12));
answerFinding(db, laila, pvAudit, second, { cause: "Nobody was named for a leave.", impact: "Only the two weeks of the summer leave.", at: cairoMinute(addCairoDays(pvAt, 12)) }, "", addCairoDays(pvAt, 12));
const pvDay = (n: number) => addDays(cairoDay(pvAt), n);
const hour = openCapa(db, nadia, {
  ...capaStart, title: "The form of a safety report has no place for the hour", details: "Two reports of twelve have no note of the hour they were received.", touches: "The form of a safety report", department: "PV", ownerId: laila.id, source: "internal_audit", sourceRef: findingName(auditNo(pvAudit), { no: 1 }), foundOn: pvDay(0), priority: "minor", priorityReason: "Every report was passed on in time.",
} satisfies CapaInput, pvDay(13));
act("capa", hour, laila, { kind: "corrective", text: "Add the hour to the form", proof: "The new form", owner: laila, due: pvDay(25) });
savePlan(db, laila, hour, { ...planBlank, cause: "The form has no place for the hour.", category: "procedure", measure: "Reports with no hour in the next six weeks", effectiveWhen: "None", checkerId: youssef.id } satisfies PlanInput);
submitPlan(db, laila, hour, pvDay(15));
await sign(hossam, () => approvePlan(db, hossam, hour, { priority: "minor", priorityReason: "Every report was passed on in time.", consulted: "", longReason: "" }, pvDay(16)));
finish(hour, 1, pvDay(22), "The form has the hour since this week, and the old forms were destroyed.");
recordCheck(db, youssef, hour, { effective: true, result: "All nine reports of the six weeks have their hour.", document: null }, pvDay(65));
await sign(hossam, () => closeCapa(db, hossam, hour, "The form asks for the hour, and every report has it.", pvDay(66)));
did(pvAudit, nadia, "qppv_plan", addCairoDays(pvAt, 17));
did(pvAudit, laila, "feedback", addCairoDays(pvAt, 17), "The notice came early, and the questions were clear. Half a day more would have helped.");
await sign(nadia, () => closeFinding(db, nadia, pvAudit, inbox, { note: "The new form, and the nine reports written on it.", document: null }, addCairoDays(pvAt, 67)));
await sign(nadia, () => closeFinding(db, nadia, pvAudit, second, { note: "Youssef Hamdy is named for every leave of the officer.", document: null }, addCairoDays(pvAt, 67)));
await sign(hossam, () => closeAudit(db, hossam, pvAudit, "Both findings are answered, and the form is corrected.", addCairoDays(pvAt, 68)));
reviewAudits(db, nadia, "One audit, closed in time. Nothing is late.", daysAgo(40));

// One with a critical finding: half answered, with a follow-up audit that is being prepared.
ready(storeAudit, youssef, storeAt, addCairoDays(storeAt, -20));
joinAudit(db, nadia, storeAudit, auditorNamed("Laila Mansour"), false, addCairoDays(storeAt, -19));
confirmIndependent(db, laila, storeAudit, lineNow(storeAudit).team.find((t) => !t.lead)!.id, "", null, addCairoDays(storeAt, -18));
did(storeAudit, youssef, "notice", addCairoDays(storeAt, -18), "By e-mail. Asked for: the temperature records of six months, and the delivery notes of one week.");
did(storeAudit, youssef, "opening", storeAt, "Rania Fouad, the storekeeper and the two auditors");
const doorOpen = found(storeAudit, youssef, addHours(storeAt, 1), "critical", "The temperature of the cold room was above 8 degrees for eleven hours, and the stock was sent out.", "The record of the cold room of 3 days, and delivery notes 118 to 121.", "The store procedure, step 6, and the guideline on good storage", "Rania Fouad says that the thermometer was at fault.");
did(storeAudit, youssef, "critical_told", addHours(storeAt, 2), "The rest of the stock is held, and a recall is considered.", doorOpen);
const weekend = found(storeAudit, youssef, addHours(storeAt, 3), "major", "Nobody is named to read the temperature at the weekend.", "The duty list of the last three months.", "The store procedure, step 4");
did(storeAudit, youssef, "closing", addHours(storeAt, 5), "Rania Fouad, the storekeeper and the two auditors. One finding was not agreed.");
wrote(storeAudit, youssef, addCairoDays(storeAt, 3), "Six months of temperature records, twenty delivery notes and the training records of the store.", "The store keeps its records, but the cold chain is not under control.");
await sign(hossam, () => approveAndGive(db, hossam, storeAudit, { ceo: "" }, addCairoDays(storeAt, 4)));
answerFinding(db, district, storeAudit, doorOpen, { cause: "The alarm of the cold room calls a telephone that is switched off at night.", impact: "Four deliveries. Every pharmacy was called, and the packs are kept apart.", at: cairoMinute(addCairoDays(storeAt, 10)) }, "", addCairoDays(storeAt, 10));
openCapa(db, nadia, {
  ...capaStart, title: "The alarm of the cold room reaches nobody at night", details: "The cold room was above 8 degrees for eleven hours, and the stock was sent out.", touches: "The cold room of the main store", department: "QA", ownerId: district.id, source: "internal_audit", sourceRef: findingName(auditNo(storeAudit), { no: 1 }), foundOn: cairoDay(storeAt), priority: "critical", priorityReason: "Products that were too warm reached the market.",
} satisfies CapaInput, addDays(cairoDay(storeAt), 11));
// AU-15: the second answer says what is done, and waits for its auditor.
answerWithPlan(db, district, storeAudit, weekend, {
  cause: "The duty list of the store names people for working days only.", impact: "The fridge of the samples store has the same list.", at: cairoMinute(addCairoDays(storeAt, 12)),
  offers: [{ text: "One person is named on the duty list for each day off, for the store and the samples store.", proof: "The duty list of next month, signed.", ownerId: district.id, dueOn: addDays(today, 20) }],
}, "", addCairoDays(storeAt, 12));
openAudit(db, nadia, { ...auditStart, type: "follow_up", areaId: storeArea, followsId: storeAudit, objectives: "Whether the alarm of the cold room reaches somebody at any hour.", criteria: "The CAPA of the first finding, and the store procedure.", leadId: auditorNamed("Youssef Hamdy"), auditeeId: district.id, startsOn: addDays(today, 24) }, daysAgo(3));

// One of Quality's own work, led by somebody from outside. Its report waits for approval and for the Chief Executive Officer.
joinAudit(db, nadia, paperAudit, auditorNamed("Magdy Halim"), true, addCairoDays(paperAt, -22));
ready(paperAudit, youssef, paperAt, addCairoDays(paperAt, -20), 1);
did(paperAudit, youssef, "notice", addCairoDays(paperAt, -19), "By e-mail. Asked for: the master list, and the register of printed copies.");
did(paperAudit, youssef, "opening", paperAt, "Hossam Ibrahim, Nadia Samir and the auditors");
found(paperAudit, youssef, addHours(paperAt, 2), "minor", "One old printed copy was still on a shelf of the samples store.", "The register of printed copies, and the shelf itself.", "QAS001, the part on taking copies back");
did(paperAudit, youssef, "closing", addCairoDays(paperAt, 1), "Hossam Ibrahim, Nadia Samir and the auditors");
wrote(paperAudit, youssef, addCairoDays(paperAt, 4), "Twelve documents, their reviews and approvals, and every printed copy of two of them.", "Documents are written, approved and given out as the procedure says. One old copy was not taken back.");

// One for a cause, of a third party. It began this morning.
const makerAt = addHours(clockNow, -4);
const makerAudit = openAudit(db, nadia, { ...auditStart, type: "for_cause", areaId: makerArea, cause: "Broken tablets and a wrong carton from the same maker in four months.", objectives: "The blister line, and how a printed carton is approved.", criteria: "The technical agreement, and good manufacturing practice.", leadId: auditorNamed("Nadia Samir"), auditeeId: district.id }, daysAgo(5));
ready(makerAudit, nadia, makerAt, daysAgo(4));
did(makerAudit, nadia, "notice", daysAgo(4), "By telephone and by e-mail. Asked for: the batch records of DEMO-17 and DEMO-18.");
did(makerAudit, nadia, "opening", makerAt, "The quality manager of the maker, and Nadia Samir");
found(makerAudit, nadia, addHours(makerAt, 2), "major", "The setting of the feeder is not written in the batch record.", "The batch record of DEMO-18, page 14.", "The technical agreement, annex 2");

// An inspection by the Authority, with the day its answer is due.
const visitAt = daysAgo(40);
const visit = openAudit(db, nadia, { ...auditStart, type: "inspection", areaId: areaNamed("Product lifecycle and regulatory status"), objectives: "The registration files of two products, and the promotional material.", criteria: "The registration licences, and the rules of the Authority.", leadId: 0, auditeeId: youssef.id, startsOn: cairoDay(visitAt) }, addCairoDays(visitAt, -2));
did(visit, nadia, "opening", visitAt, "Two inspectors, Youssef Hamdy and Nadia Samir");
did(visit, nadia, "asked", addHours(visitAt, 1), "They asked for the leaflet in force of Demonstration product B. A copy was given to the first inspector.");
did(visit, nadia, "day_end", addHours(visitAt, 5), "The licence of Demonstration product A, to be sent the next morning.");
did(visit, nadia, "closing", addHours(visitAt, 6), "Two inspectors, Youssef Hamdy and Nadia Samir");
const leafletOld = found(visit, nadia, addHours(visitAt, 6), "major", "The leaflet printed in two cartons is not the one that was approved last.", "Two cartons of Demonstration product B, opened by the inspectors.", "The licence of the product, condition 4");
wrote(visit, nadia, daysAgo(12), "Two registration files, eight cartons and the promotional material of one quarter.", "One finding, on the leaflet.", "Demonstration report 77", addDays(today, 5));
await sign(hossam, () => approveReport(db, hossam, visit, { ceo: "" }, daysAgo(11)));
did(visit, nadia, "sent", daysAgo(11));
answerFinding(db, youssef, visit, leafletOld, { cause: "The printer was told of the new leaflet by telephone only.", impact: "One batch. The batches after it have the right leaflet.", at: cairoMinute(daysAgo(6)) }, "", daysAgo(6));

// The plan of the year to come, half written.
const nextYear = Number(today.slice(0, 4)) + 1;
startPlan(db, nadia, nextYear, daysAgo(2));
for (const a of auditAreas(db).filter((x) => x.pv || x.id === storeArea)) rateArea(db, nadia, nextYear, a.id, { level: "high", why: highRisk[a.name], lastOn: lastAuditOf(db, a.id)?.on ?? cairoDay(a.pv ? pvAt : storeAt), openFindings: "", year: nextYear }, daysAgo(2));
openAudit(db, nadia, { ...auditStart, type: "planned", areaId: areaNamed("Pharmacovigilance"), year: nextYear, month: 3, objectives: "The safety inbox, and the reports of the year.", criteria: "The pharmacovigilance procedures, and the national guideline.", leadId: 0, auditeeId: laila.id }, daysAgo(1));

// ── Batch release: batches through quarantine, and the stock that failed ──
// Nobody of the store has an account yet, so Nadia Samir enters each batch and does the store's part (QAS012, step 2).
nameDelegate(db, hossam, nadia.id, "Letter QA-12 of the Quality Assurance Manager: Nadia Samir signs batch releases while he is on leave or travelling.", daysAgo(60));
const brStart = { form: "Film-coated tablets", pack: "3 x 10", maker: "Demonstration Pharmaceuticals", unit: "packs", ownerId: nadia.id, number: "", ownRef: "" };
const allYes = () => Object.fromEntries(RECEIPT_KEYS.map((k) => [k, { answer: "yes", note: "" }]));
const arrive = (batch: string, at: string, over: Partial<ReleaseInput> = {}) => {
  const id = openRelease(db, nadia, {
    ...brStart, product: "Demonstration product A", strength: "500 mg", batch, quantity: "2400", madeOn: "10/2026", expiry: "10/2028", arrivedAt: cairoMinute(at), deliveryRef: `DN ${batch.slice(-2)}71`, ...over,
  } satisfies ReleaseInput, at);
  joinTeam(db, nadia, id, "regulatory", youssef.id, at);
  return id;
};
const receivedAt = (id: number, at: string, answers: Record<string, { answer: string; note: string }> = allYes()) => checkReceipt(db, nadia, id, { answers, at: cairoMinute(at) }, at);
const brDid = (id: number, by: User, kind: string, at: string, detail: string, document: { title: string; sha256: string } | null = null) => releaseStep(db, by, id, { kind, at: cairoMinute(at), ref: "", detail, document }, at);
const fileIn = async (id: number, at: string) => {
  const batch = getRecord(db, id)!.title.split("batch ").pop()!;
  brDid(id, youssef, "registration", at, "The registration is in force until 2029, and the specification and artwork of the last variation apply.");
  const file = await pdf(`Batch ${batch}`, "1", `The batch file of ${batch}`, [
    ["Certificate of analysis", "Signed by the quality unit of Demonstration Pharmaceuticals. Every test of the registered specification is reported."],
    ["Manufacturer's release", "Released under the manufacturer's own quality system, as the quality agreement requires."],
    ["Deviations and changes", "None touched the batch."],
  ]);
  brDid(id, nadia, "file_complete", addHours(at, 2), "The certificate of analysis, the manufacturer's release, and no deviation or change touched the batch.", { title: `The batch file of ${batch}`, sha256: file });
};
const checkedAll = (id: number, at: string, no: Partial<Record<(typeof CHECK_KEYS)[number], string>> = {}) => {
  saveChecklist(db, nadia, id, Object.fromEntries(CHECK_KEYS.map((k) => [k, no[k] ? { answer: "no", evidence: "The certificate of analysis, page 2", note: no[k] } : { answer: "yes", evidence: k === "receipt" ? "The receiving record" : "The batch file, as listed", note: "" }])), at);
  finishChecklist(db, nadia, id, at);
};
const decided = async (id: number, decision: string, reason: string, at: string) => await sign(hossam, () => decideRelease(db, hossam, id, { decision, reason, waitingFor: "", at: cairoMinute(at) }, at));

// Released and moved into saleable stock: the release closed itself.
const firstAt = daysAgo(18);
const firstBatch = arrive("DEMO-31", firstAt);
receivedAt(firstBatch, addHours(firstAt, 2));
await fileIn(firstBatch, addCairoDays(firstAt, 1));
checkedAll(firstBatch, addCairoDays(firstAt, 2));
await decided(firstBatch, "released", "Every check is in order, and the certificate matches the packs.", addCairoDays(firstAt, 3));
intoStock(db, nadia, firstBatch, { quantity: "2400", ref: "Stock card 214", at: cairoMinute(addHours(addCairoDays(firstAt, 3), 2)) }, addHours(addCairoDays(firstAt, 3), 2));

// Rejected at release: its report was opened with the decision, and the manufacturer is investigating.
const failedAt = daysAgo(9);
const failedBatch = arrive("DEMO-29", failedAt);
receivedAt(failedBatch, addHours(failedAt, 1));
await fileIn(failedBatch, addCairoDays(failedAt, 1));
checkedAll(failedBatch, addCairoDays(failedAt, 2), { coa: "Dissolution at 30 minutes is 71 per cent, below its limit of 80 per cent." });
await decided(failedBatch, "rejected", "Dissolution at 30 minutes is 71 per cent, below its limit of 80 per cent. The batch cannot be sold.", addCairoDays(failedAt, 3));
const lastReport = () => (db.prepare("SELECT id FROM qa_records WHERE kind = 'nonconformance' ORDER BY id DESC LIMIT 1").get() as { id: number }).id;
const dissolution = lastReport();
assessReport(db, hossam, dissolution, { risk: "None to patients: the batch never left quarantine.", others: "The batch made before it on the same line, DEMO-28, was released in the autumn. Its retained samples are to be tested.", othersHeld: "no", told: "The manufacturer, and Regulatory Affairs." }, addHours(addCairoDays(failedAt, 3), 3));
ncStep(db, nadia, dissolution, { kind: "set_apart", at: cairoMinute(addHours(addCairoDays(failedAt, 3), 4)), ref: "", detail: "Labelled Not for sale, in the quarantine area, cage 3.", document: null }, addHours(addCairoDays(failedAt, 3), 4));
ncStep(db, nadia, dissolution, { kind: "maker_asked", at: cairoMinute(addCairoDays(failedAt, 4)), ref: "", detail: "By e-mail, with the certificate of analysis and twenty packs for testing.", document: null }, addCairoDays(failedAt, 4));

// The delivery whose receipt failed: a carton was crushed. The rest of the batch waits in review; its report is half investigated.
const crushedAt = daysAgo(5);
const crushedBatch = arrive("DEMO-33", crushedAt, { product: "Demonstration product B", strength: "250 mg/5 ml", form: "Powder for oral suspension", pack: "100 ml bottle", quantity: "1800", unit: "bottles", madeOn: "11/2026", expiry: "11/2028" });
receivedAt(crushedBatch, addHours(crushedAt, 1), { ...allYes(), packs: { answer: "no", note: "One carton of forty bottles was crushed, and six bottles are cracked." } });
const crushed = openReport(db, nadia, {
  stage: "receipt", product: "Demonstration product B", strength: "250 mg/5 ml", maker: "Demonstration Pharmaceuticals", failed: "One carton of forty bottles arrived crushed, and six of its bottles are cracked.", against: "Packaging, and the quality agreement on transport", placed: "damaged",
  releaseNumber: getRecord(db, crushedBatch)!.number, links: "", foundAt: cairoMinute(addHours(crushedAt, 1)), title: "A crushed carton in the delivery of DEMO-33", ownerId: nadia.id, number: "", ownRef: "", issueId: null,
  stock: [{ batch: "DEMO-33", quantity: "40", unit: "bottles", expiry: "11/2028" }],
} satisfies ReportInput, addHours(crushedAt, 2));
ncStep(db, nadia, crushed, { kind: "set_apart", at: cairoMinute(addHours(crushedAt, 2)), ref: "", detail: "Labelled Not for sale, in the area for damaged products, shelf 1.", document: null }, addHours(crushedAt, 2));
assessReport(db, hossam, crushed, { risk: "Low: the cracked bottles are easy to see, and none left the store.", others: "None: only this carton was crushed.", othersHeld: "no", told: "The transport company, and the manufacturer." }, addHours(crushedAt, 5));
saveInvestigation(db, nadia, crushed, { by: "The store, with the photographs of the driver.", evidence: "The delivery note signed with a remark, and eight photographs of the truck." }, addCairoDays(crushedAt, 1));
brDid(crushedBatch, youssef, "registration", addCairoDays(crushedAt, 1), "The registration is in force, and the leaflet of the last variation applies.");

// Waiting for its batch file: the certificate of analysis was chased.
const waitingAt = daysAgo(2);
const waitingBatch = arrive("DEMO-34", waitingAt);
receivedAt(waitingBatch, addHours(waitingAt, 1));
brDid(waitingBatch, youssef, "registration", addHours(waitingAt, 3), "The registration is in force until 2029.");
brDid(waitingBatch, nadia, "chased", addHours(waitingAt, 4), "The signed certificate of analysis is missing. Asked of the manufacturer's quality unit by e-mail.");

// ── Deviations: one closed, one under investigation on a batch in quarantine, one planned and waiting for approval ──
const rania = district;
const dvStart = {
  number: "", ownRef: "", issueId: null, registered: "no", maker: "", extRef: "", happenedOn: "", lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "",
} as const;
const dvDid = (id: number, by: User, kind: string, at: string, detail: string, ref = "") => dvStep(db, by, id, { kind, at: cairoMinute(at), ref, detail, document: null }, at);

// Closed: samples carried two days without their cooled bag. Minor, no CAPA needed, the samples destroyed.
const bagAt = daysAgo(24);
const bag = openDeviation(db, who("DEMO-007"), {
  ...dvStart, planned: false, title: "Samples carried two days without their cooled bag", details: "Twelve packs of samples that need the cold chain were carried in the car for two days in a plain bag.",
  department: "SA", ownerId: nadia.id, origin: "internal", type: "procedure", foundAt: cairoMinute(addHours(bagAt, 2)), finder: "Salma Nabil",
  against: "SAS001, Keeping of Samples by the Field Force", immediate: "The packs were taken out of use and brought back to the district office the same day.",
  batches: [{ product: "Demonstration product B", batch: "DEMO-21", quantity: "12 packs", expiry: "05/2028" }],
} satisfies DeviationInput, addHours(bagAt, 3));
dvClassify(db, hossam, bag, { class: "minor", reason: "Samples only, none given to a doctor.", impact: "The samples may be spoilt. No patient received any.", others: "Only this representative's samples.", falsified: false, safety: false, authority: false, leadId: rania.id }, addHours(bagAt, 6));
holdBatch(db, rania, bag, dvLine(db, getRecord(db, bag)!).batches[0].id, { hold: "held", note: "District office, the cupboard for samples out of use, 12 packs" }, addHours(bagAt, 7));
dvInvestigate(db, rania, bag, {
  cause: "The cooled bag of the car was broken, and no spare was kept at the district office.", category: "equipment", correction: "A new cooled bag was given, and two spares are kept at the district office.",
}, addCairoDays(bagAt, 3));
dvFinish(db, rania, bag, { at: cairoMinute(addCairoDays(bagAt, 3)), document: null }, addCairoDays(bagAt, 3));
dvDid(bag, rania, "corrected", addCairoDays(bagAt, 3), "A new cooled bag was given the same day; two spares are kept at the district office.");
dvDid(bag, hossam, "no_capa", addCairoDays(bagAt, 4), "A broken bag, replaced, with spares now kept. Nothing to prevent beyond the correction.");
await sign(hossam, () => decideBatch(db, hossam, bag, dvLine(db, getRecord(db, bag)!).batches[0].id, { decision: "destroy", reason: "Its storage for two days cannot be shown, so its quality cannot be shown.", at: cairoMinute(addCairoDays(bagAt, 4)) }, addCairoDays(bagAt, 4)));
dvDid(bag, nadia, "checked", addCairoDays(bagAt, 5), "The investigation, the correction and the destruction note are in order.");
await sign(hossam, () => closeDeviation(db, hossam, bag, "Corrected: the samples were destroyed, and spare cooled bags are kept at the district office.", addCairoDays(bagAt, 5)));

// Under investigation: the store ran warm overnight, with a batch in quarantine in it. Major, so the release waits for it.
const loggerAt = daysAgo(1);
const logger = openDeviation(db, nadia, {
  ...dvStart, planned: false, title: "Store temperature above 25 °C overnight", details: "The data logger of the main store read up to 28.4 °C between 01:10 and 04:50.",
  department: "QA", ownerId: nadia.id, origin: "internal", type: "excursion", foundAt: cairoMinute(addHours(loggerAt, -5)), finder: "Nadia Samir",
  against: "The labelled storage condition, and GSDP section 13", immediate: "The air conditioner was restarted, the store was back below 25 °C by 05:30, and the stock in it was checked.",
  lasted: "3 hours 40 minutes", highest: "28.4", lowest: "22.1", condition: "Store below 25 °C",
  batches: [{ product: "Demonstration product A", batch: "DEMO-34", quantity: "2400 packs", expiry: "10/2028" }],
} satisfies DeviationInput, addHours(loggerAt, -4));
dvClassify(db, hossam, logger, {
  class: "major", reason: "A batch was above its labelled condition for almost four hours.", impact: "Possible on the dissolution of the tablets, to be judged on the stability data.",
  others: "Every product in the main store that night. Only DEMO-34 was not yet released.", falsified: false, safety: false, authority: false, leadId: nadia.id,
}, addHours(loggerAt, -1));
holdBatch(db, nadia, logger, dvLine(db, getRecord(db, logger)!).batches[0].id, { hold: "held", note: "Quarantine shelf Q2, 2400 packs, labelled On hold" }, loggerAt);
dvInvestigate(db, nadia, logger, {
  method: "Five whys, with the data logger record and the electrician's report", cause: "The air conditioner's timer was reset by a power cut at 00:50, and its alarm goes only to the store's phone.", category: "equipment",
}, addHours(loggerAt, 2));

// Planned: the second store for one week while the main store is repainted. It waits for a Quality Approver.
openDeviation(db, nadia, {
  ...dvStart, planned: true, title: "Use the second store for one week", details: "The main store is repainted from next week, so its stock moves to the second store.",
  department: "QA", ownerId: nadia.id, origin: "internal", type: "procedure", foundAt: "", finder: "Nadia Samir", against: "The storage of finished products in the main store",
  immediate: "", reason: "The walls of the main store are repainted, which takes one week.", startsAt: cairoMinute(addCairoDays(clockNow, 5)), lasts: "One week",
  controls: "The second store was mapped in October. Its logger is read every hour during the day, and its alarm rings to the QA Specialist.", batches: [],
} satisfies DeviationInput, addHours(clockNow, -3));

// ── Numbered printed copies: an SOP whose new issue took effect three days ago, so its old copies are coming back ──
const keeping = ["Keeping of Samples by the Field Force", "To keep product samples safe and within their storage conditions from the store to the doctor.", "Every person who carries samples."] as const;
const sas001 = await effective({
  type: "SOP", dept: "SA", title: keeping[0], owner: "Sales Manager", retention: "standard", author: district,
  text: body(keeping[1], keeping[2], "Samples are kept in a closed bag, away from heat and sun. The representative counts them every week."),
}, [youssef], "2026-11-17", "2026-11-24", ["District Manager"]);
runEffectiveSwitch(db, "2026-11-24");
const issueInUse = (code: string) => (db.prepare("SELECT i.id FROM issues i JOIN documents d ON d.id = i.document_id WHERE d.code = ? AND i.status = 'effective'").get(code) as { id: number }).id;
const salma = who("DEMO-007");
const signFor = (copy: number, hrId: string, at: string) => receiveCopy(db, who(hrId), copy, passwords.get(hrId)!, at);
const givenAt = "2026-11-24T08:00:00.000Z";
const oldCopies = ([["QA", "Quality office, shelf 2", nadia], ["SA", "Field office, Nasr City", district], ["RA", "Registration office", youssef], ["SA", "Samples store", salma]] as const).map(([department, place, holder]) => {
  const c = issueCopy(db, nadia, issueInUse(sas001), { department, place, holderId: holder.id }, givenAt);
  recordCopyPrint(db, nadia, c.id, "", givenAt);
  return c.id;
});
for (const [i, hrId] of ["DEMO-003", "DEMO-009", "DEMO-006", "DEMO-007"].entries()) await signFor(oldCopies[i], hrId, addHours(givenAt, 3 + i));

const [newSigned, newFrom] = [addDays(today, -8), addDays(today, -3)];
const sas2 = openRevision(db, nadia, sas001, district.id, "Samples that need the cold chain are carried in a cooled bag.");
const cooled = body(keeping[1], keeping[2], "Samples are kept in a closed bag, away from heat and sun. Samples that need the cold chain are carried in a cooled bag with its thermometer. The representative counts them every week.");
attachDraftFile(db, nadia, sas2.id, await pdf(sas001, "02", keeping[0], cooled));
sendForReview(db, nadia, sas2.id, [youssef.id], addDays(newSigned, -10));
recordReview(db, youssef, reviewsOf(db, sas2.id)[0].id, "no_comments", "", whatIsReadTogether(db, sas2.id));
recordApproval(db, nadia, sas2.id, { approverId: hossam.id, approvedOn: newSigned, effectiveDate: newFrom, scanHash: await pdf(sas001, "02", keeping[0], cooled, hossam.name) }, newSigned);
onItsWay(sas2.id, newSigned);
runEffectiveSwitch(db, newFrom);
const changedAt = daysAgo(2);
const newCopies = issueSamePlaces(db, nadia, issueInUse(sas001), changedAt).given.map((c) => c.id);
for (const c of newCopies.slice(0, 3)) recordCopyPrint(db, nadia, c, "", addHours(changedAt, 1));
await signFor(newCopies[0], "DEMO-003", addHours(changedAt, 2));
await signFor(newCopies[2], "DEMO-006", addHours(changedAt, 4));
returnCopies(db, hossam, [oldCopies[0]], cairoDay(addHours(changedAt, 2)), "", addHours(changedAt, 2));
returnCopies(db, nadia, [oldCopies[2]], cairoDay(addHours(changedAt, 4)), "", addHours(changedAt, 4));
destroyCopies(db, nadia, [oldCopies[2]], cairoDay(addHours(changedAt, 5)), "Shredded", addHours(changedAt, 5));
loseCopy(db, nadia, oldCopies[3], cairoDay(addHours(changedAt, 6)), "Not in the samples store, and Salma has not seen it since the move.", addHours(changedAt, 6));
// Two copies of issues that have not changed: one reviewed since with no change, one still to print.
const trainingCopy = issueCopy(db, nadia, issueInUse(qas002), { department: "HR", place: "Training room", holderId: dina.id }, daysAgo(12));
recordCopyPrint(db, nadia, trainingCopy.id, "", daysAgo(12));
await signFor(trainingCopy.id, "DEMO-011", daysAgo(11));
recordPeriodicReview(db, hossam, issueInUse(qas002), "Read again after the first month of use. Nothing to change.", addDays(today, -1));
issueCopy(db, nadia, issueInUse(pvs001), { department: "PV", place: "Safety desk", holderId: laila.id }, addHours(clockNow, -2));

// ── What people asked for on QAS001-F01: one to decide, one to start, one being written and one that was not needed ──
const wants = (u: User, title: string, why: string, who: string[], soon = "normal") => {
  const shown = nearTitles(title, visibleDocuments(db, u).filter((d) => d.type !== "Form" && d.type !== "Appendix")).map((d) => d.code);
  return ask(db, u, { kind: "new", title, code: "", why, who, soon, none: shown.length > 0, shown }, today);
};
const signedForm = async (n: string) => ({ signedOn: today, scan: await pdf("QAS001-F01", n, `Request ${n}`, [["Decision", "Signed by hand."]], hossam.name) });
wants(district, "Return of samples from the field", "Each representative sends them back in their own way, and two boxes had no list with them.", ["Sales", "Quality Assurance"]);
const newStep = ask(db, who("DEMO-008"), { kind: "change", title: "", code: sas001, why: "The SOP names a paper list. We count the samples on the phone since October.", who: [], soon: "normal", none: false, shown: [] }, today);
decideRequest(db, hossam, newStep.id, { yes: true, reason: "", paper: await signedForm("A") }, today);
const handover = wants(district, "Handover of a territory", "When a representative moves, nobody knows which customers were promised a visit.", ["Sales"], "urgent");
decideRequest(db, hossam, handover.id, { yes: true, reason: "", paper: await signedForm("B") }, today);
const filledIn = startWith(db, nadia, getRequest(db, handover.id)!);
startRequest(db, nadia, handover.id, { ...filledIn, forms: ["Handover List"], paper: null }, today);
const cars = wants(nadia, "Parking of company cars", "People park where they like.", ["*"]);
decideRequest(db, hossam, cars.id, { yes: false, reason: "It is not quality work. Human Resources may write a notice.", paper: await signedForm("C") }, today);
// An action of a CAPA that is done through an SOP: its request made itself, and waits for its signed form (CA-10).
saveSopAction(db, hossam, "capa", fridge, null, {
  kind: "preventive", area: "", text: "Write into the SOP who reads the sample temperature log at the weekend", proof: "The new issue, in use and signed", changeRef: "", ownerId: nadia.id, dueOn: addDays(today, 40),
}, "The duty list of one office does not bind the others.", { code: sas001, newTitle: "" }, today);

// ── The pages of the two months before: one signed after its last day, one that still waits (MN-01 to MN-04) ──
const lastMonth = monthAfter(today.slice(0, 7), -1), monthBefore = monthAfter(lastMonth, -1);
for (const m of [monthBefore, lastMonth]) db.prepare("INSERT INTO month_pages (month, made_on, made_at, due_on) VALUES (?, ?, ?, ?)").run(m, madeOn(m), `${madeOn(m)}T04:00:00.000Z`, signBy(m));
settleMonths(db);
await sign(hossam, () => signMonth(db, hossam, monthBefore, {
  note: "The late CAPA has a new date. The tablets that came back are on the agenda of the meeting with their manufacturer.", shown: printOf(pageOf(db, monthBefore)!.figures ?? figuresOf(db, monthBefore)),
}));

// ── What is missing, one line of it intended (GP-01 to GP-03) ──
lookForGaps(db);
const alone = openGaps(db).find((g) => g.kind === "roles");
if (alone) sayOfGap(db, admin, alone.id, true, "One person is enough while AEGIS is on trial.");

// ── Two files for an inspection: one the Inspector has, one still with Quality (IN-01 to IN-04) ──
for (const [about, give] of [[{ document: getDocument(db, pvs001)!.id }, true], [{ person: district.id }, false]] as const) {
  const d = dossierOf(db, nadia, about, today)!, number = nextFileNumber(db, today);
  const paper = await pdf(number, "01", d.title, d.parts.map((p) => [p.title, p.says || "Missing"]));
  keepFile(db, nadia, number, { ...d, papers: [] }, { sha256: paper, pages: 1 });
  if (give) giveFile(db, nadia, number, true);
}

// ── A staff-list file of the Phoenix feed's shape: everyone above, plus one joiner and one mover ──
const feed = {
  generatedAt: new Date().toISOString(),
  employees: [
    ...SPECS.map((s) => ({
      hrId: s.hrId, fullName: s.name, workEmail: `${s.name.toLowerCase().replace(" ", ".")}@demo.invalid`, jobTitle: s.hrId === "DEMO-008" ? "Senior Medical Representative" : s.title,
      department: s.dept, managerHrId: s.manager ?? null, status: "active", joiningDate: "2024-03-10", leavingDate: null,
    })),
    { hrId: "DEMO-012", fullName: "Hana Gamal", workEmail: "hana.gamal@demo.invalid", jobTitle: "Medical Representative", department: "Sales", managerHrId: "DEMO-009", status: "active", joiningDate: today, leavingDate: null },
  ],
};
const feedPath = join(dir, "staff-feed.json");
writeFileSync(feedPath, JSON.stringify(feed, null, 2));

lines.push("", `Staff-list file for "Read the staff list now": ${feedPath} (set AEGIS_STAFF_FEED_FILE to it).`);
writeFileSync(join(dir, "demo-accounts.txt"), `${lines.join("\n")}\n`);
console.log(`Demonstration store ready in ${dir}: ${SPECS.length} people, 6 documents. Accounts: ${join(dir, "demo-accounts.txt")}`);
