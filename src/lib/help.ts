import { can, isPv, type User } from "./users.ts";

/**
 * GEN-06: how each part of AEGIS works, read under the tasks on the one help page, How to. The ease-of-use audit of
 * 19 December 2026 found two help places, How to and the Navigator's own help, that said different things; the
 * Navigator's help is now these parts, with the parts it left out (documents, training, deviations, non-conformance).
 * A word in «» is a word on a screen. A part or a line with `for` is shown only to those it is for.
 */
export type HelpLine = { term: string; text: string; for?: (user: User) => boolean };
export type HelpPart = { id: string; title: string; lines: HelpLine[]; for?: (user: User) => boolean };

const controller = (u: User) => can(u, "manageDocuments");

export const HELP: HelpPart[] = [
  {
    id: "home", title: "Home and your list",
    lines: [
      { term: "The first thing", text: "Home shows one thing to do first: harm to a patient, then a recall, then what is late and what is soonest. The others follow, one line each, with one button that goes straight to the work." },
      { term: "One person for each piece of work", text: "Work that several people may do is given to one of them. The others see it under «With others», with the name." },
      { term: "Not yours", text: "Press «Not mine» under it, and say why. Where several people may do it, you may choose one of them. Its due day does not change, and AEGIS keeps who said it and why. Harm to a patient stays with you too, until one of you does it." },
      { term: "What you reported", text: "Home shows who has it now, until a month after it ends. A report you sent is one line, whatever Quality opened from it." },
      { term: "The language", text: "An employee's own pages are in Arabic. Press English at the top to read them in English, and Arabic to go back. The records, and the pages of Quality, are in English." },
    ],
  },
  {
    id: "reports", title: "Reports",
    lines: [
      { term: "One door", text: "Whatever went wrong is reported with «Report it»: a complaint, bad stock, a mistake at work, a patient who was unwell. There are four short questions, in Arabic or in English, and nobody is asked what kind of problem it is." },
      { term: "Your words", text: "They stay exactly as you wrote them, with their number and the time. What you remember later is added under them with «I forgot something»." },
      { term: "When a line is cut", text: "What you write is kept on your own device until it is sent, and a report that is sent twice is one report. Who was hurt, a number to call and the photo are never kept on the device." },
      { term: "Somebody was unwell or hurt", text: "Say yes, or that you are not sure. Pharmacovigilance is asked the moment you send it, before Quality has read it. If the answer is no and your words name a sign of harm, AEGIS asks you once more." },
      { term: "Who reads it", text: "You, Quality, the Inspector, Pharmacovigilance when it was asked, and whoever works on the record it became. The person's number to call is read by you, Quality, the Inspector and Pharmacovigilance only." },
      { term: "Sorting it", text: "A person of Quality reads it the same working day and says three things: what it is, how serious, and who follows it. AEGIS opens the record with the words of the report in it and the photo as evidence. A report that is none of these is answered, and one that repeats an earlier one is kept with it.", for: (u) => can(u, "readEveryIssue") },
      { term: "Waiting again", text: "A report waits again when its record is withdrawn, or when somebody adds to it after it was answered or kept with another.", for: (u) => can(u, "readEveryIssue") },
    ],
  },
  {
    id: "safety-questions", title: "Safety questions", for: (u) => isPv(u) || can(u, "readEveryIssue"),
    lines: [
      { term: "What is asked", text: "One question: is this a safety case? AEGIS asks it when a report says that somebody was unwell or hurt, or may have been, and when Quality sorts one as critical." },
      { term: "Who has it", text: "The QPPV from the first minute. The deputy has it too from five in the afternoon, or four hours after it was sent, whichever is later, and at once when the QPPV cannot sign in." },
      { term: "Nobody opened it", text: "After two hours, or at once when nobody of Pharmacovigilance can sign in, Quality calls them and writes whom they spoke to." },
      { term: "The answer", text: "Only the QPPV or the deputy answers, and signs it. Quality does not wait for it to go on. A later answer is written under the earlier one, with why." },
      { term: "A serious case", text: "The Chief Executive Officer is told the same day, and a Quality Approver writes that it was done." },
      { term: "The safety database", text: "The case itself is worked there, as today. AEGIS keeps its number." },
    ],
  },
  {
    id: "documents", title: "Documents",
    lines: [
      { term: "The issue in use", text: "You are shown the Effective issue only. A draft is open to its author, its reviewers and Quality." },
      { term: "How an issue is made", text: "Document Control writes a draft and sends it for review. When the reviewers have answered, it is signed and approved, and it becomes Effective on its day. The issue before it then becomes Obsolete." },
      { term: "The paper period", text: "The signed paper original is the official record. Document Control scans it, and AEGIS keeps the scan exactly as it was signed." },
      { term: "What changed", text: "While a new issue is in progress, «see what changed» beside its status compares it with the issue in use: what was taken out is struck through, and what was put in is underlined in red. Quality compares any two issues from «With issue» in Every issue, on the document's page." },
      { term: "Its review", text: "Every document is reviewed at set intervals. Its page shows the date of the next review." },
      { term: "A print", text: "A print or a saved copy says For Information, with your name and the time. Only a numbered printed copy is worked from." },
      { term: "Something unclear or wrong", text: "Open the document and press «Give feedback» to tell Document Control. The answer comes to your To Do list." },
      { term: "An adverse event", text: "It is never reported through a document's feedback. Press «Report it» and say that somebody was unwell or hurt: Pharmacovigilance has it at once." },
      { term: "A folder of your own", text: "It holds links. The document stays in its department, kept once, and the link always opens the Effective issue.", for: controller },
    ],
  },
  {
    id: "printed-copies", title: "Printed Copies",
    lines: [
      { term: "What it is", text: "A printed copy of the issue in use, with a number, a place and one person who keeps it. Its blue stamp and its number are on the front of every page. Any other print says For Information, and nobody works from it." },
      { term: "The code on the paper", text: "Scan it with a phone before you work from the paper. Green means that it is the issue in use. Red means: do not work from it, hand it to Document Control." },
      { term: "When you keep a copy", text: "Sign for it on your Home once the paper is in your hands. When a new issue starts, hand the old one back. Never photocopy it, and tell Document Control at once if you cannot find it." },
      { term: "A new issue", text: "Every copy of the old one is to be collected from that moment. Document Control gives each place its new copy, takes the old one back and destroys it." },
      { term: "Scanning papers", text: "Quality can scan the square code in the blue stamp of each paper that came back, or of each paper going to the shredder, from Scan papers that came back on Printed Copies. AEGIS names each copy and says whether it may be recorded, records the whole pile at once, and lists the copies of the same issues that are still out." },
      { term: "The forms", text: "QAS001-F02 and QAS001-F04 are written from the register: who got each copy and signed for it, and what was destroyed, when and how." },
    ],
  },
  {
    id: "training", title: "Training",
    lines: [
      { term: "What you are given", text: "The documents your job title needs. A new issue comes to you before it takes effect. A new joiner has the induction in the first month, a new job title brings the documents it needs, and once a year everything is read again." },
      { term: "Read and sign", text: "Open the document, read it, and confirm with your own password that you have read and understood it. It is your signature: never sign for anybody else." },
      { term: "A test", text: "Some documents have a test, and you sign only after you pass it. AEGIS marks it at once. After a fail, the next attempt waits for your retraining." },
      { term: "Late training", text: "It waits on your Home until it is done. Once its day has passed, Quality and your line manager see it on the list of overdue training, and you cannot sign a decision or a closure under that SOP until it is done." },
      { term: "Your certificate", text: "Passing a test gives a certificate with its own number. It is valid until the annual refresher of that document falls due, and then shows Expired until you pass the refresher, which gives a new one. Home tells you 30 days before. A line manager sees their staff's on Home, and Quality everyone's. The induction does not expire." },
      { term: "Training outside AEGIS", text: "The induction, a session of the year's plan or a course elsewhere is recorded by Quality, with the day it was held. Nobody records their own." },
      { term: "Your record", text: "It is never changed or deleted. A wrong entry is corrected by a new one with its reason, and the first one stays in view." },
    ],
  },
  {
    id: "deviations", title: "Deviations",
    lines: [
      { term: "What it is", text: "A departure from an approved procedure or standard: found after it happened, or planned before it happens." },
      { term: "When you find one", text: "Make it safe first: stop the work, and hold and label any batch it touches. Press «Report it» the same working day; one found on a Friday or a Saturday by the end of Sunday." },
      { term: "Its class", text: "A Quality Approver classifies it by its risk within one working day: minor, major or critical. The Chief Executive Officer is told of a critical one within 24 hours." },
      { term: "The batches", text: "Every batch it touches is held at once, and stays held until it is decided on: released, kept on hold until more data come, returned or destroyed." },
      { term: "How it ends", text: "It is investigated to its root cause in proportion to its risk, corrected, its CAPA settled and every batch decided on. A minor one is written on one form and decided once. It closes within 15 calendar days if it is minor, 30 if it is major or critical." },
      { term: "A planned deviation", text: "Ask for it first: «Report it», then «Ask to do it differently once». A Quality Approver approves it with its class, or refuses it, on its page. Nothing of it is done before it is approved." },
    ],
  },
  {
    id: "nonconformance", title: "Non-conformance",
    lines: [
      { term: "What it is", text: "A product, a batch or a delivery that fails a requirement, found at receipt, in storage, on return or anywhere else." },
      { term: "When you find one", text: "Set it apart first, labelled Not for sale, in its area. Press «Report it» the same working day." },
      { term: "The risk", text: "A Quality Approver assesses it, and holds any other stock it may touch." },
      { term: "The stock", text: "Within thirty days of the report the QA Manager decides what happens to it. Damaged or expired stock is kept no more than a year." },
      { term: "How it ends", text: "The decision is carried out, and how many of each batch is written. AEGIS sets that against what was set apart, and a difference is explained before it is closed. Its CAPA is settled first." },
    ],
  },
  {
    id: "complaints", title: "Complaints",
    lines: [
      { term: "When you hear one", text: "Press «Report it» the same day, and write it in the words of the person who complains. Quality has it at once, and Home shows you who follows it, under «What you reported»." },
      { term: "Somebody was harmed, or it did not work", text: "Say so in the report. Pharmacovigilance is asked at once, and the complaint shows their answer." },
      { term: "The sample", text: "Ask for the pack and what is left in it. Keep it sealed in a bag with the date and the name of the person who gave it. Nobody opens it, tests it or throws it away." },
      { term: "What to tell them", text: "That it is received, its number, and when to expect an answer. Never a cause, a fault or a result before the investigation." },
      { term: "Clock", text: "Everything that is due, by when and with whom, from the minute it was received. If you are in its team, the steps of your part come to your To Do list." },
      { term: "How it ends", text: "A Quality Approver who does not own it decides it and closes it: answered, the stock decided, and a CAPA open for what went wrong." },
    ],
  },
  {
    id: "capa", title: "CAPA",
    lines: [
      { term: "What it is", text: "A problem serious enough to find its root cause, correct it, and prove that it stays corrected. Quality opens it, from a deviation, a complaint, an audit or a trend." },
      { term: "Root Cause and Plan", text: "Its owner writes why it happened, what will be done and how we will know that it worked. A Quality Approver who does not own it approves the plan." },
      { term: "Actions", text: "Each has one person and one date. Yours is in your To Do list. Attach the evidence and report it done; Quality verifies it. Ask for more time before the date passes, not after." },
      { term: "Did It Work?", text: "Three months after the last action, somebody who did none of them checks. If the problem is still there, the same CAPA goes back to its root cause." },
    ],
  },
  {
    id: "change-control", title: "Change Control",
    lines: [
      { term: "Propose a change", text: "Anyone proposes one: what is done today, what would be done, and why. Nothing is changed before it is approved." },
      { term: "Impact", text: "The people the change touches each say what it would do to their part of the work. Every effect they find needs an action." },
      { term: "Decision and Effect", text: "Approved by a Quality Approver, made when everything before it is done, then reviewed to see that it did what it was meant to." },
      { term: "An emergency", text: "When a patient, a product or a record has to be protected at once, a Quality Approver may let it be made first. Its papers follow within 5 working days." },
    ],
  },
  {
    id: "recall", title: "Recall",
    lines: [
      { term: "What it is", text: "Taking a batch back from the market, or warning of a falsified product. Anybody who learns of a defect that may need it tells Quality at once, by phone, and then reports it." },
      { term: "Clock", text: "Everything that is due, by when and with whom, from the minute it was decided. Each step is written with the time it was really taken. A step written by mistake is struck out, never deleted." },
      { term: "Your part", text: "If you are in its team, its steps of your part come to your To Do list. Record a step when it is done, not before." },
      { term: "Quantities", text: "Every pack sent is recovered, still held, sold or used, or not known. Write the totals so far at each customer; the earlier counts are kept." },
      { term: "The mock recall", text: "Once a year one real batch is traced to everyone who received it, within 24 hours. The gaps it finds become a CAPA." },
    ],
  },
  {
    id: "internal-audit", title: "Internal Audit",
    lines: [
      { term: "What it is", text: "Somebody with no part in the work checks that a process does what its procedures say. Quality plans the year by risk; nobody audits their own work." },
      { term: "If your work is audited", text: "You are told ten working days before, with the records to have ready. Hear the findings at the closing meeting, and say there what you do not agree with." },
      { term: "Findings", text: "Critical, major, minor, or a recommendation. Answer each within thirty days of the report: why it happened, what else it may affect, and what is done, by whom and by when. Once its auditor accepts your answer, it is the plan of the CAPA, and you do not write it again." },
      { term: "If you are an auditor", text: "Say first that you have no part in the work. The notice is ready with the records to ask for. Write the day on one page, each finding with its evidence and the requirement it breaks, then the conclusion of the report. Its approval sends it." },
      { term: "How it ends", text: "A finding closes on evidence, checked by somebody who did not answer it. A critical one is checked by a follow-up audit." },
      { term: "An inspection by the Authority", text: "It is kept here too: what was asked, what was handed over and what is still owed, then its findings, followed like any other." },
    ],
  },
  {
    id: "batch-release", title: "Batch Release",
    lines: [
      { term: "What it is", text: "Every batch a manufacturer delivers goes into quarantine on arrival. Nothing of it is sold until Quality releases it." },
      { term: "If you receive a delivery", text: "Enter it the same day, and check it on its receiving form: against the order and the delivery note, the packs and seals, and the transport temperatures." },
      { term: "The release", text: "Quality completes the nine checks of the checklist on the batch file. The QA Manager, or the QA delegate the QA Manager names in writing, releases it, rejects it or holds it until what is missing arrives. There is no conditional release." },
      { term: "Into stock", text: "The store moves a released batch into saleable stock on the signed certificate. Released stock whose quality comes into doubt is put on hold at once." },
      { term: "A pack that may be falsified", text: "It is locked away at once, its sale is suspended and the Authority is told the same day. It never returns to the market." },
    ],
  },
  {
    id: "issue-manager", title: "The Issue Manager",
    lines: [
      { term: "What it is for", text: "A problem with no log of its own: a quality problem, or a problem with a supplier or a service. A complaint, a deviation, a non-conformance and the rest each have their own log." },
      { term: "Raising one", text: "Press «New issue» in the Issue Manager, choose the kind and say what happened. It goes to the person who handles it. Anything that went wrong with a product, a procedure or a patient is reported with «Report it»." },
      { term: "Issues", text: "The issues you raised, handle, have an action in, or that are shared with your department. Quality sees every issue." },
      { term: "Journal", text: "Everything that happened to an issue, with who, when and who it was passed to. An entry is never changed or deleted." },
      { term: "Workflow", text: "The actions of an issue, one step at a time. Yours comes to your To Do list with its due date." },
    ],
  },
  {
    id: "access-review", title: "The Access Review",
    lines: [
      { term: "What it is", text: "Every six months each line manager confirms that their staff hold the right access in AEGIS: the roles each person has, for the job they do today." },
      { term: "If you manage people", text: "When a review starts, it comes to your To Do list with the people waiting on you. For each one choose right for the job, or «Something must change» and write what. Then sign with your own password: «Sign: confirm». You have ten working days." },
      { term: "Who confirms whom", text: "Each person's line manager in AEGIS. Quality confirms the people with no line manager in AEGIS. Nobody confirms their own access, and a confirmation is never changed." },
      { term: "System Administrators", text: "Start it from People, «Access reviews», «Start the access review», once the line managers can sign: Home and that page count who has not set a password yet. A person added by hand, such as a consultant, gets their line manager on their page, «Change the line manager», so that someone else confirms them. Make each change asked on the person's page, then «Record» what was done. Another System Administrator records a change to your own access.", for: (u) => can(u, "manageUsers") },
      { term: "The close", text: "Once everyone is confirmed and every change is answered, a Quality Approver signs the review closed. «Print the review» keeps a paper copy, and the print is recorded." },
    ],
  },
  {
    id: "navigator", title: "Documents by department",
    lines: [
      { term: "The list", text: "«Every document, by department» on Documents opens it: by department, then by kind. Press a folder to open it, and a document to open its page, where it is read. The folders you opened stay open." },
      { term: "The small arrow", text: "Point at a folder or a document in the list and press the arrow beside it for its menu. The right mouse button opens the same menu." },
      { term: "Quick Links", text: "Folders you use often. Add one from the folder's menu." },
      { term: "Favourites", text: "Documents you use often. Press Add to Favourites on its page, or use its menu." },
      { term: "Recently Viewed", text: "The last 20 documents you opened. Emptying the list does not touch the audit trail." },
      { term: "To Do", text: "What waits for you, what you sent and others still hold, what AEGIS tells you, and your own reminders. Work leaves the list when it is done." },
      { term: "Search", text: "By code, title and the words inside the documents. Every word you type must be found. Save a search to run it again." },
      { term: "Document Changes", text: "The documents that took effect, were reviewed or were withdrawn. It is not the audit trail, which has its own screen." },
      { term: "Reports", text: "Lists read from the records at that moment, to print or export." },
      { term: "Tools", for: controller, text: "Reminders, and Document Control's folders, batch upload and broadcasts. A backup is taken from Backup, on Administration." },
    ],
  },
];

/** The parts this person is shown, each with the lines that are for them. */
export function helpFor(user: User): HelpPart[] {
  return HELP.filter((p) => !p.for || p.for(user)).map((p) => ({ ...p, lines: p.lines.filter((l) => !l.for || l.for(user)) }));
}
