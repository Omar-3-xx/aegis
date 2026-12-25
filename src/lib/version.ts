import { audit, SYSTEM } from "./audit.ts";
import { tx, type Db } from "./store/db.ts";
import { nowIso } from "./time.ts";

/**
 * CM-03: AEGIS shows its version, and every release is listed with its date and its change control reference.
 * A new release is one more line at the top of RELEASES and the same version in package.json (a test holds the
 * two together). From the code freeze, which the owner calls, the change control reference is the approved change request (NF-03).
 */
/**
 * NF-03: the release frozen for validation (AEGIS-VP-001), set at the code freeze the owner calls. Until then it is
 * null. Every release after it must name its approved change request, CC-YYYY-NNN, and CI refuses one that does not.
 */
export const FROZEN_AT: string | null = null;

const versionParts = (v: string) => v.split(".").map(Number);
/** Whether release a comes after release b, by its numbers: 1.10.0 comes after 1.9.0. */
export function laterThan(a: string, b: string): boolean {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** What is wrong with the change control references of the releases after the freeze: nothing before it. */
export function changeRefProblems(list: readonly { version: string; changeRef: string }[], frozenAt: string | null): string[] {
  if (!frozenAt) return [];
  if (!list.some((r) => r.version === frozenAt)) return [`The frozen release ${frozenAt} is not in the list of releases.`];
  return list
    .filter((r) => laterThan(r.version, frozenAt) && !/^CC-\d{4}-\d{3}$/.test(r.changeRef.trim()))
    .map((r) => `AEGIS ${r.version} came after the freeze at ${frozenAt} and names no approved change request (CC-YYYY-NNN): "${r.changeRef}".`);
}

export const RELEASES = [
  {
    version: "1.80.0",
    releasedOn: "2026-12-25",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Everyone finds the guide of their own work on their Home (GEN-06), right under the greeting: one line for each role they hold, with Open, which reads it in AEGIS, and Download, which keeps it as a PDF. There are nine guides: Employee, Line manager, Reviewer, Document Controller, Quality Approver, QPPV, Deputy QPPV, System Administrator and Inspector. Each shows, in plain words, one line of steps for each situation: a red box is the reader and a grey box is somebody else, with what happens when it does not go straight and how many days there are, and at its end fourteen words of AEGIS in plain language. Whoever holds several roles has the guide of each, a line manager is known by the staff list, and nobody is given the guide of a role that is not theirs. An employee, a line manager and a reviewer read theirs in Arabic, from right to left, until they choose English (GEN-16); a phone reads the steps downwards. The PDFs were printed from the very words the pages show, and a test finds one that was printed before its words changed, a button that is on no screen, and a number of days AEGIS does not count. A guide is no record: nothing is written when it is opened. No schema change.",
  },
  {
    version: "1.79.0",
    releasedOn: "2026-12-24",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Human Resources reads two things of AEGIS on their own screens in Phoenix. Beside the papers a leaver signs to be cleared stands what is still in that person's name: the printed copies to collect, each with its document, number and place, and the open records, actions, issues, documents being written and reviews that wait for a new owner, by number and due day (SL-08). A To Do list is empty from the day a person leaves, so this is read from the records themselves. A leaver with nothing is named as well, so that nothing is said only of somebody AEGIS looked at. And the fixed days of audits, inspections and the approved training plan are given with the people each needs, so that whoever decides a request for leave sees that it falls on one (SL-09); an audit is given only from its notice on, because before that the people audited do not know the day, and why it is held is not said. Phoenix asks with the token it reads the messages with, when somebody opens the screen, and keeps no copy. What a record is about is not in the answer, and nothing in AEGIS is written by it (SL-01). No schema change.",
  },
  {
    version: "1.78.1",
    releasedOn: "2026-12-24",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Every link a person is shown opens for them, and the head of a screen holds on a tablet: faults found by opening AEGIS screen by screen as each role. A System Administrator who chose a person in Training was told there is nothing of that name: the training record and the certificates of everybody now open to them, as to Quality, which is what their role already said (AC-07, TR-18). The pages of printed copies offered a System Administrator to take copies back, report them lost, scan and destroy them, and then refused: only Quality is offered it now, and an administrator still reads every copy; the copies of a document open to whoever may open the document, and the training matrix lists for each reader the documents they may open (PC-05, PC-10, DC-09). The register of non-conformances showed everybody a link to the statement of stock, which opens only to those who read every record: it is shown to them alone (RL-12). On a tablet held upright the five places of Quality broke the name of AEGIS into a column of letters over a third of the screen: up to 900 pixels the places now stand at the foot, as on a phone, and above that the mark keeps its room and a long name is cut short (GEN-05). From now on a test opens every link each role is shown, and fails on one that leads to nothing. Nothing in the store changed.",
  },
  {
    version: "1.78.0",
    releasedOn: "2026-12-23",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Two things that can still be done to a draft stand in plain view on its page. Correct the title and Delete this draft are now side by side right under the next step, and no section is opened to find them: until now both were inside Details and history, where Quality looked and did not find them. Each is shown to the same people as before and asks for the same reason: the title until the document is approved for the first time, the deletion while it is a draft that was never approved. The writing page is as it was (DC-22, DC-24).",
  },
  {
    version: "1.77.0",
    releasedOn: "2026-12-23",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Step 11 of the approved design: eight pages that nobody used are closed. No folder of Document Control's own, no link into one, no quick link for everyone, no message for everyone and no reminder is written any more; not one had ever been written. What a store holds from before is still shown, and the store itself is not changed: no table, row or rule was touched. Each old address opens the place its work went to, so no bookmark breaks: the tools open the batch upload, which stays; the reports of the Issue Manager open in the Reports, where they always were as well; the others open the Documents page, Home or the To Do list. Nothing on any screen leads to a closed page. The three pages where Quality sets up the Issue Manager stay open (NV-02, NV-04, NV-05, NV-10, IM-11).",
  },
  {
    version: "1.76.0",
    releasedOn: "2026-12-23",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The page of the month, what is missing, and the inspection file. On the first working day of each month AEGIS makes one page of the month before by itself: what may hurt a patient or did in that month, what is late and with whom, what came back, and what waits for a decision (MN-01). Every figure is counted by the rule of its own log and opens the list it was counted from, and what is late takes in training, documents, questions about harm and the lists of Quality (MN-02). A Quality Approver signs it with their own password, and that is the monthly review of the logs of complaints, deviations, audits and releases, which leave their lists; nothing on the page changes after it (MN-03). It then reaches the Chief Executive Officer, on their Home or by hand; what nobody signed in five working days goes on as it stands, and says so (MN-04, MN-05). Every Sunday AEGIS looks for what is missing in itself, such as a job title with no training or a role with no stand-in: one line for each kind, with one person who can mend it, and no message (GP-01, GP-02). A line that is intended is said so once, with a reason (GP-03). For a document or a person, everything that proves it was done is on one page, with what is missing first and the signature of every reader in its audit trail (IN-01, IN-02). One button makes it into one PDF with a contents page and the signed papers behind it, kept as it was made (IN-03), and Quality alone decides whether the Inspector is given it, and who held that role then is kept with it (IN-04). Schema 33: the pages of the months, what was found missing, and the inspection files. No record is changed by the update. Step 10 of the approved design.",
  },
  {
    version: "1.75.0",
    releasedOn: "2026-12-23",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "From the cause to the SOP to the training. Whoever leads people asks for a new SOP in three questions, and everybody asks for a change to one they work by; AEGIS fills in form QAS001-F01, shows the documents near it before the request goes, and prints it for signature (DC-44). A Quality Approver decides on the signed form, whose scan is kept, and whoever asked reads the answer; Quality may choose later that it is signed in AEGIS (DC-45, P-11). Document Control starts what was agreed with one button and everything filled in (DC-46), a second reason goes to the draft already on its way and never to an issue under review, and every issue says why it was opened (DC-47). The owner of the work is asked first at a periodic review, and no change is said once (DC-48). A document ends with its forms, and one that another SOP names is asked about (DC-49). An action of a CAPA or a change names the SOP it changes: its request makes itself, AEGIS brings the proof once the new issue is in use and everyone has signed, and the action goes back to its owner when that SOP will not come any more (CA-10). At the check of a CAPA AEGIS counts the same problem before and after, with those that have no cause yet beside it, and the check may be put off once (CA-11). A change that is a document only goes on as its request (CC-12), and a name stands beside each part a change is assessed for, with why (CC-13); whoever sorts a change has its request on the same page again, and can say there that it is no change. Schema 32: what is asked for, and what an action, a review and a check keep of it. No record is changed by the update. Step 8 of the approved design.",
  },
  {
    version: "1.74.0",
    releasedOn: "2026-12-23",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Rules made clearer. A new authenticator takes two System Administrators: one ends the old one, another gives the set-up code, and Quality is told (AC-04). Quality confirms the access of people whose line manager's account is closed (AC-14). The work e-mails of one staff list are settled together, one that another account has is tried again at every read, and held lists are released in their order (SL-03, SL-05). A decided change is made once it is ready; an emergency made before its decision is recorded with its own day (CC-07). A training test keeps the names of everyone who wrote it (TR-14, TR-15). What Claude is given keeps its days and record numbers, and holds no name AEGIS knows, no complainant and no telephone number (CA-09, GEN-09). Seals, holds and approvals follow the same rules on every path. Schema 31: the writers of a training test, and who confirms access.",
  },
  {
    version: "1.73.0",
    releasedOn: "2026-12-23",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "One page for each record, and a small path for what is small. A deviation, a complaint, a non-conformance report, a CAPA, a change, an audit, a recall and a batch release each open on one page: what it is about, how far it has come, what waits for the person reading it with its form open, what happened so far, and what AEGIS knows, with everything else kept folded under it; when nothing waits for them, it says who has it (QR-01). Other records of the same batch, or of the same medicine within twelve months, stand beside it, only for people who may open them. A minor deviation is written on one form and decided in one act with one signature, or goes back with a question (DV-14). AEGIS finds earlier deviations with the same kind of cause by itself, and a Quality Approver says whether the cause is the same; a repeat is raised to major. A small quantity found on the way in, in the store or on return is decided in one act, and the quantities carried out are counted against those set apart: equal ones are reconciled with the closure, and a difference stops it until it is explained (RL-13). A change is sorted in one act, and a minor one that worked is reviewed and closed in one (CC-11). The notice of an audit is ready with the records to ask for; a day of an audit is one page; its report is put together from what was recorded, and its approval gives it to the head of the area, the management responsible, the Chief Executive Officer and the QPPV, with when each one opened it (AU-14). An answer to a finding says what is done, by whom and by when; once the auditor accepts it, it is the plan of its CAPA, and nobody writes it twice (AU-15). A complaint is short too: the number its reporter gives to whoever told them is its acknowledgement; the history of the batch, which AEGIS writes, goes with the class; the findings and their end are one send; one decision with one signature settles the complaint and opens its CAPA with the problem and the cause in it; and the answer to the complainant carries the result for the others (CP-10). The letter to the manufacturer and the notice to the Authority are filled from the record, and a Quality Approver has it too from the day before its last day. Whoever closes a record reads a summary of it first, and whoever decides reads what was found above the decision. When a decision opens a CAPA, those that look like it are shown before it is signed (CA-02). A decision that waits for an investigation is nobody's turn until it is finished. Who may do each thing, what must come before it and what is signed are unchanged: whoever checked, answered or owns a record still never closes it. Step 7 of the approved design. Schema 30 adds six tables; no record, text or signature is changed by the update, and an older release still opens the store.",
  },
  {
    version: "1.72.0",
    releasedOn: "2026-12-23",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Comments on the line itself, and forms on their own pages. A reviewer reads the text on the pages that will be printed and presses a line, or drags over its words, to write beside it; the forms that go with it are read the same way, and one answer goes for all of it (DC-40). A comment is its writer's own until the review is sent, and from then on it is never changed or deleted. When the text changes meanwhile the comment follows its line, and no comment is lost when a review is asked again. The author reads each comment beside its line and answers it there, changed or not changed and why; nobody answers their own comment, and the document does not go back while one has no answer, which the database refuses as well; the answers are in the audit trail (DC-41). A reply in words is asked for only when somebody wrote on the document as a whole. Whoever is asked again reads first what became of each of their comments, with the line as it was and as it is now (DC-42). A form is written on the pages it is printed on, with boxes to tick, spaces and lines to write on, taller rows, tables with no lines, and a paper that may lie on its side (DC-43). A form in Word is read as it stands on its own paper, with its merged cells, its two rows of headings and the line for its signatures, and AEGIS tells what it left out. The signs Word keeps in its picture fonts, such as at most, degrees and micro, are read in a form and in an SOP; one that is not known is marked [?] in its place and told, and so is a footnote, where until now both were left out without a word (DC-23). A form written in the boxes of before opens on its pages with every word it has, and what was saved stays as it was saved. Step 9 of the approved design. Schema 29 adds the comments and the answers to them; no record, text or signature is changed. Not in this release: ready-made changes inside a comment, and writing a document back out to Word.",
  },
  {
    version: "1.71.0",
    releasedOn: "2026-12-23",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "One door for whatever went wrong, and Pharmacovigilance asked in the same moment. Whoever sees or hears something presses \"Report it\", writes it in their own words, in Arabic or in English, and answers four short questions; nobody but Quality chooses a log any more (RP-01). A report has its number at once, RPT-YYYY-NNN, may carry a photo, is kept once when a poor line sends it twice, and is never changed: what is remembered later is added under it (RP-01 to RP-03). It is not sent before the person says whether anybody was unwell or hurt, and a word that can mean harm is asked about once more; who was hurt and whom to call are read by few, also on the complaint and on its printed page, and never written in the audit trail (RP-02). Quality sorts it the same working day with three answers, after reading everything that was added, and AEGIS opens the complaint, the deviation or the non-conformance itself, with the words, the photos and the clock of the report (RP-04). When somebody may have been hurt, the QPPV has the question before Quality has read the report, the deputy as well later that day, and Quality calls them when nobody opened it for two hours (RP-05). Only the QPPV or the deputy answers whether it is a safety case, signed with their own password; two roles are new for them, and nobody is given one when this release is installed (RP-06, AC-07). A Quality Approver tells the Chief Executive Officer of a serious one the same day. Harm that is told later counts as harm told at first: the report is never sorted as harmless or kept under a harmless one, and a complaint waits for their answer before it ends or is withdrawn (RP-03, RP-04, RP-06). What was added while a page was open is shown before anything is decided or signed on it. Whoever reported something reads on Home who has it now and what became of it (RP-07). Step 6 of the approved design. Schema 28 adds the reports, what is added to them, how each was sorted, the questions and the answers, and lets the two roles be given; no record is changed.",
  },
  {
    version: "1.70.0",
    releasedOn: "2026-12-22",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "People are told in Phoenix what waits for them in AEGIS, and an employee chooses their AEGIS password from there. AEGIS prepares one message at most each working morning, only when something is new, near or late, and at once for harm to a patient, a recall and the last day at the Authority (MS-01 to MS-03); a message says how many and by when, never about whom or what, and AEGIS still writes nothing to Phoenix, which reads the messages with its own token. A System Administrator chooses whom AEGIS is open to there, team by team, on the Staff link screen, and nobody is chosen when this release is installed (MS-04); they are told when Phoenix stops reading, when somebody's list cannot be read, and when nobody opens an urgent message for two hours (MS-03, MS-05). An employee confirms who they are in Phoenix and chooses a password on a page of AEGIS, with no code sent or handed over; it is refused for Quality and the administrators, who keep the set-up code and the authenticator, and the person and their line manager are told at once (AC-17, AC-03). The first role that approves, controls documents or administers AEGIS now ends a password chosen without an authenticator (AC-04), and an account with no password yet is never locked by wrong sign-ins (AC-05). Human Resources, Pharmacovigilance and the line managers are told of every joiner, mover and leaver, and of a leaving day when it is written (SL-07). A person who moves is given the documents of the new job and loses the open training only the old job asked for (TR-04). A line manager is told once that a training is late, not every night, and Quality a week later (TR-09), and says when a person on leave is back, so that what was due meanwhile is due that day (TR-25). Notices to line managers are now read in Arabic. Schema 27 adds five tables; no record, text or signature is changed by the update.",
  },
  {
    version: "1.69.0",
    releasedOn: "2026-12-22",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "A new Home, and one person for each piece of work. Home is one page (GEN-06): the first thing to do alone at the top with one button, the others one line each, harm to a patient first, then a recall, then the late and the soonest; then what a person waits for and who has it, and what became of what they reported. It shows no figures. Whatever a person may report is behind one button, Report it. Work that several people may do now stands before one of them, and the others read who has it (GEN-14); it goes to the next person when its owner leaves, has no password or is locked out, and nobody lost a right by it. Not mine passes work on, or gives it back to whoever gave it, with why; its due day stands, harm to a patient stays with everyone who passed it on, nobody who cannot sign in is given work while another can, and each passing on is in the audit trail and is never changed or deleted (GEN-15). The bar shows each person only the places they use: Home, Documents, and for Quality Records, Training and Administration (GEN-16). The pages every employee works on are in Arabic, with a button for English; the texts of documents, the statement a person signs and the names of records stay as they were approved, and Quality, the administrators and the Inspector read English. The documents by department are now one page for everyone (NV-01). Every screen keeps its address. Schema 26 adds one table, for work passed on; no record, text or signature is changed by the update.",
  },
  {
    version: "1.68.1",
    releasedOn: "2026-12-22",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The writing page opens again (DC-36). Under 1.68.0 it showed an error instead of the page for any SOP, policy, manual, report or appendix whose text had not yet been saved from the new page, which was every one of them: the text was handed to the browser as an object the browser part refuses. It is now handed over as plain data. No text, version, signature or record was touched by the error or by this release. The test that opens every screen as every person now also checks that each screen hands the browser nothing but plain data; it fails on 1.68.0. A reviewer whose comments send a first issue back to its author is now taken to Home and told that the review is recorded, instead of being shown that the document is not theirs (DC-33).",
  },
  {
    version: "1.68.0",
    releasedOn: "2026-12-22",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The writing page (step 3 of the approved design). An SOP, a policy, a manual, a report or an appendix is written on the pages that will be printed, instead of in boxes: the same sheet, faces, numbers and page ends as its paper, worked out by one piece of code for both (DC-38). No word is lost (DC-36): what is typed is kept in the browser within a second and in AEGIS within 15 seconds without pressing Save, and is there again after a lost connection, a sign-in that ran out, a closed page or a computer that stopped. One person writes at a time, in one window; whoever else may write it reads it with the writer's name, and may take it over after ten quiet minutes, which the audit trail records. Save stays the author's own act and makes a version; any version can be read and brought back as a new one. AEGIS writes every number (DC-37): adding, moving, copying or taking out a step moves the numbers after it and every line that names it. Word can be pasted with its headings, lists, tables and pictures; words struck by Track Changes are left out and listed. To finish lists what is not complete and where it is, and a document does not go for review while something that stops it stands, or while its last words are not saved; the database refuses that too (DC-39). The Read a file, Check the SOP, forms, title and delete tools of before are beside the text. A form is still written in its parts, on its own page. A text written before opens on the pages with every word it has, and what was saved stays as it was saved. Not in this release: comments on a line, and a sideways page.",
  },
  {
    version: "1.67.0",
    releasedOn: "2026-12-22",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "What was reviewed is what is approved (step 2 of the approved design). Before, a document could be changed after its reviewers had answered and be approved on answers to a text nobody had read. Now each answer keeps the fingerprint of what the reviewer opened, and a change under review ends the answers given on it and asks the same reviewers again, shown what changed since they answered (DC-31); the database refuses an approval while a review stands unanswered, or by someone who reviewed it. Only a person who can answer is asked: AEGIS suggests who reviews it, says who cannot and why, and a reviewer who is late or cannot sign in is replaced without the document going back to Draft (DC-32). The last answer moves the document on by itself; comments are answered in writing by the author, and after two rounds of them a Quality Approver may settle it with a reason (DC-33). An SOP is approved only with the job titles that need it, and its people get it at once (DC-34). It does not take effect while people given it have not signed, unless a Quality Approver lets it with a reason; while it waits, the issue in use stays in use (DC-35). When the author records the scan of their own document, the person who signed confirms the signature (AC-08). The night makes any Effective copy that is missing (DC-19). Every answer, decision and reason of before is kept as it was.",
  },
  {
    version: "1.66.0",
    releasedOn: "2026-12-22",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The safety net, before anything else changes (step 1 of the approved design). Official holidays (GEN-13): a System Administrator writes them on System, a deadline in working days skips them, a deadline already given never moves, and a deadline at the Authority never waits for one; from 1 December the list of the next year is in their To Do. The night (BR-07): the nightly run says that it finished as its last act; one that stops in the middle is started once more before the working day, and if that one stops too every System Administrator is told. Before, the day was marked done as the run started, so a run that stopped was never repeated and nobody knew. An update is rehearsed first (BR-08): the host takes a backup, the update opens a copy of it, and one changed or lost row, or work that moves in a person's To Do without being meant, stops it; going back to an earlier release is one command, rehearsed the same way. A locked account is in the To Do of every System Administrator, and the line manager is told (AC-16). A record, a file or the audit chain changed outside AEGIS is told to the System Administrators and the Quality Approvers together (AT-08). The copy kept on the laptop is now the backup of that same night, not the one of the night before. Every screen is now opened in the tests as nine different people, and the nine processes are walked from their first step to their last.",
  },
  {
    version: "1.65.0",
    releasedOn: "2026-12-21",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The System Administrator holds every right except approving (AC-07, owner's decision of 21 December 2026). A System Administrator now writes, creates and runs documents as Document Control does, the SOP writing page and reading any file into the template (DC-26) included; runs training and the training matrix; runs the Issue Manager and the quality records Quality handles; and sees the overdue lists. A System Administrator still never approves, never reviews the audit trail and never changes Quality's settings (AC-08), and still never holds the Quality Approver role. Printed copies stay with Document Control (and their return, loss and destruction with Quality), because the database itself asks for that role of the person who records them; no database guard was changed.",
  },
  {
    version: "1.64.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Printed copies recorded by scanning their paper (PC-10). On Printed Copies, Scan papers that came back: Quality scans the square code in the blue stamp of each paper that came back, or of each paper going to the shredder, with a scanner that types the code. Each paper joins a pile and AEGIS names its copy, its document and the person who kept it, and says whether it may be recorded and why not, with the rules of handing back and destroying (PC-05): a copy of the issue in use or one reported lost comes back only with a reason, a person never records their own copy, and only a copy that came back is destroyed. A code that is not a copy of AEGIS, or a paper scanned twice, is refused. The pile is recorded at once, or none of it, and beside it AEGIS lists the copies of the same issues still out, or that came back and are not in the pile.",
  },
  {
    version: "1.63.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Certificates expire (TR-22). A certificate of a document is valid until the annual refresher of that document falls due: the first refresher date (P-06) after the day it was completed, with the days given to do the training (P-05). The certificate shows the day it is valid until, and after it says Expired, with the refresher that gives a new one; the list of certificates has a Valid until column and an Expired status. The day is worked out each time from the two settings, so a new refresher date set by Quality moves it. The induction, held once, does not expire. A withdrawn certificate, or one of an earlier issue, says so before it says expired. From 30 days before, Home tells the person of their own certificate, and lists for a line manager their staff's, and for Quality and the Inspector everyone's, under \"Certificates that expire\"; a newer certificate from the refresher takes the old one's place, and a withdrawn certificate or one of a person who has left is not listed.",
  },
  {
    version: "1.62.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Claude drafts, and the person writes: the second wave of AEGIS - Where Claude can help, the owner's \"Build wave 2\" of 20 December 2026 (GEN-10). A draft goes only into the person's own box, marked until they change it; nothing is kept until they press the form's own button, and the record then says Claude drafted the words, with the model. Every person AEGIS knows, e-mail addresses and telephone numbers are taken out of what is sent (Law 151 of 2020). TR-23: the questions of a draft training test from the text of its issue, only those that pass AEGIS's own checks of a question, whose place the text has and that the test does not ask yet. TR-24: a test checked against its final text and against how people answer it, a question where more people chose one wrong answer than the right one named. DC-30: the change summary of a new issue drafted from what changed, part by part. DV-13: the questions of a five-whys and a cause-and-effect diagram for a deviation's investigation, never its cause. GEN-11: the conclusion of a deviation, complaint, non-conformance report or CAPA ready to close, the answer to a complainant once it is decided, and the notes of the monthly log reviews and the yearly summary of audits. CC-10: what else a change could touch, while it is assessed. AU-13: an audit report checked before it is finished, and its checklist drafted from its preparation. RC-11: the Authority's recall letter kept as evidence and read into its form. GEN-12: \"What is this?\" on Home says which log a problem belongs in, and AEGIS itself says first when a patient may have been harmed. IM-12: an issue caught up in five lines, and its conclusion drafted. NV-11: each night up to twenty scanned documents read for the search alone, the scan itself unchanged. Without the key every box is typed by hand, as before.",
  },
  {
    version: "1.59.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Two issues of a document compared (DC-28), from the comparison with AmpleLogic's document product. A new issue under review links to what changed from the issue in use, and Quality compares any two issues from Every issue on the document's page. Each changed paragraph shows, word by word, what was taken out (struck through) and what was put in (underlined in red), under the section it sits in; the whole text can be shown with its changes. Each issue is read from the text written in AEGIS, its Word file or the words of its PDF, and the screen says which. Only issues the person may read are offered, and nothing is stored.",
  },
  {
    version: "1.58.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Training out of date blocks a signature (TR-20), from the comparison with AmpleLogic's training product. Nobody signs an approval, a decision or a closure of a quality record while their training on the SOP it is done under is overdue: deviations QAS006, CAPA QAS007, changes QAS008, complaints QAS009, recalls QAS010, audits and the Yearly Audit Plan QAS011, batch release and non-conformance QAS012. The record's screen names the training and the day it was due above the password, and the step refuses with nothing kept. Training not yet due stops nothing, so a new issue does not hold up work before its day.",
  },
  {
    version: "1.57.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "No list of people is sent to Claude, the owner's \"Match names in AEGIS\" of 20 December 2026 (Law 151 of 2020). When a form is filled from its file (GEN-07), a list whose choices show a person AEGIS knows, its staff, the contacts of issues and recalls or its auditors, goes to Claude with no choices at all: Claude writes the names the file gives, as written and in English letters, and AEGIS matches them to the form's own choices itself. A name is ticked only when it fits one person by its words: the same first name, and each further word one of the person's own names, in order, the usual English spellings of one Arabic name taken as the same and a title left out. A name of one word, a name that fits more than one person and a name that fits no one are listed for the person to tick by hand. Who attended a training session and who approved a document are filled this way; a list that names no person, such as a priority or a company, is offered to Claude as before.",
  },
  {
    version: "1.53.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The access review, as the AEGIS computer-systems SOP drafted in Stage 1 sets it: every six months (P-10, a new setting) a System Administrator starts it from People, Access reviews, and AEGIS keeps every active account as it stands that day. Each line manager confirms, with their own password, that each of their staff holds the right access, or writes what must change; a Quality Approver confirms the people with no line manager in AEGIS. Nobody confirms their own access, and a confirmation never changes. A System Administrator records what was done for each change asked, never about their own access, and a Quality Approver signs the review closed once nothing is left. A person added by hand, such as an external consultant, has their line manager set on their page, with a reason, so that someone other than themselves confirms them. Each step is in To Do and in How to, the review prints, and the database refuses a changed confirmation, a confirmation by anyone else and a close before everything is answered (AC-13, AC-14, AC-15).",
  },
  {
    version: "1.52.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Claude beside the person, saving nothing: the first wave of AEGIS - Where Claude can help (20 December 2026). GEN-08: a new deviation, complaint or non-conformance report starts from a file the person already has, a photograph of the pack, the label or a log, a delivery note or an e-mail saved as a PDF; Claude fills the empty boxes in the file's own words, the person checks each and reports, and the file is kept with the record, whose journal names Claude, the model and the person who checked. A complaint reads a photograph only and never fills the complainant's details (Law 151 of 2020). DC-29: an SOP is checked before its review: AEGIS lists the codes not in the register, cancelled or not Effective, the forms the SOP does not have, and the abbreviations and definitions never used; Claude adds a role given a task with no row in Responsibilities and a form named by its title that the SOP does not have. TR-21: the job titles that hold a role the SOP names and do not have it in the training matrix; on the matrix, a job title with no documents paired with the same job written another way. CA-09: a CAPA plan checked against its cause, at Send for approval and on the approver's page. GEN-09: on a deviation, a complaint, a non-conformance report or a CAPA, the records of the last two years that describe the same problem in other words, among those the person may open. Each check is advice only: nothing is saved or changed, each request to Claude is in the audit trail and carries no person's name, and without the key AEGIS's own checks still run.",
  },
  {
    version: "1.48.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Starting an SOP from a file (DC-23, DC-26), from the owner's check of 20 December 2026 with Quality's own files. A Word file is read by AEGIS itself only when it is in Quality's template: every heading at the level of its sections must be one of the template's. A Word file laid out another way (\"Field of Application\", \"Method of Work\") now goes to Claude, which places each part where it belongs; before, AEGIS read it and each unknown heading was swallowed by the section before it, so a whole procedure could land inside Definitions with Scope and Procedure left empty. Quality's \"Appendices List\" heading is known and left out, and \"N/A\" under an empty section is never read as a form, a row, a reference or an appendix: QAS004 offered \"Appendices List\" and \"N/A\" as two forms to register, and QAS003 offered \"N/A\" as a form and an appendix. What Claude places loses a heading's closing colon, as a Word file does.",
  },
  {
    version: "1.47.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The last two items of the ease-of-use audit of 19 December 2026 still at 5 or under. Quality opened its logs on screens with another look: each log (complaints, deviations, CAPA, changes, recalls, audits, batches received, non-conformance reports) now opens under the AEGIS head, with what it holds and what to do on it, and every menu of Quality says what it does in plain words (New complaint, Report a deviation, Receive a batch); a log keeps the name of its paper. On a phone the head of every screen took about 45% of the first screen: the mark, the name and Sign out now share one line, the person and Your password the next, and the menu one more, about a fifth of the screen at 270 pixels; the name of a printed copy breaks between the copy and its issue there rather than push the page sideways (GEN-05, GEN-06).",
  },
  {
    version: "1.46.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "From the ease-of-use audit of 19 December 2026: an issue's tabs are named in the reader's words. Journals List is now Journal, as on every other record, and Organisational Areas is now Departments, which is what it lists (Departments that see it, Save the departments). The journal of a new change says Departments changed, and the issue analysis groups by Department. Entries written before keep their words (IM-07, GEN-06).",
  },
  {
    version: "1.45.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "A policy, a manual, a report or an appendix is written in AEGIS as an SOP is, the owner's request of 19 December 2026 (\"not only SOPs, in everything\"). It keeps its own sections, in its own order and under its own headings, never the SOP template: an introduction, its sections, its forms if it has any, its references and appendices, and the change history. Start the policy (or the manual, the report, the appendix) from a file reads any file with Claude, which copies its sections, and AEGIS lists what is not word for word in the file. The paper names the document's own type on the cover, the control page and the head of every page, numbers its sections as they come and carries the same signatures as an SOP. It may still be attached as a PDF instead (DC-27).",
  },
  {
    version: "1.44.0",
    releasedOn: "2026-12-20",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Any form that takes a file is filled from that file, the owner's request of 19 December 2026 (\"not only SOPs, any document I upload\"). Beside every file box (an issue, a CAPA check, a change, a complaint, a deviation, a nonconformance, an audit, a recall or a release step, the attendance sheet of a training session, a certificate of outside training, the signed approval of a document) the button Fill this form from the file reads the file with Claude and fills the empty fields of the form in the file's own words: a subject, what happened, the dates, a choice from the form's own list, the people whose names are on an attendance sheet. Nothing is saved: each filled field is marked until it is changed, every text is compared with the file and what is not word for word in it is listed, and the person saves the form as always. A field already written in is never written over, a password or a reason never filled (GEN-07). A short PDF is compared with its own words, and the PDF note shows only when something is listed (DC-26).",
  },
  {
    version: "1.43.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The quick fixes of the ease-of-use audit of 19 December 2026. Recording a retraining says which attempt is now open and for whom, and the tests page keeps saying so until it is taken. Every password box has Show. The account page lists the latest sign-ins and says what to do if one was not you. Disabling an account is folded, says what it does and asks once more. The backups of the host, Back up now and the restore test are on the Backup screen only, for the System Administrators. A person whose next step is the test sees Take the test on Home. A paper address with no year or form asks which paper, listing them. In How to, Go there opens the draft that waits for the person, or the SOP that waits for its signature (GEN-06, TR-17, AC-03, BR-06).",
  },
  {
    version: "1.42.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The tenth fix of the ease-of-use audit of 19 December 2026: the training matrix is one grid, job titles across and documents down, with a box at each crossing. It was a list per job title, each row with its own reason box and Remove, more than 30 boxes on one page. Now Quality ticks and clears boxes and saves them together with one reason; each change is recorded with it, all or none, and the message names each one. Only the job titles the grid showed are touched. A job title not in the list is written only after choosing A job title not listed, so it is never unclear which one counts. Those who may only read the matrix see the same grid, marked (TR-01, GEN-06).",
  },
  {
    version: "1.41.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The ninth fix of the ease-of-use audit of 19 December 2026: AEGIS has one help, How to. The Navigator had a help of its own that said different things, had no contents list and left out documents, training, deviations and non-conformance. How to now opens with a contents list over the steps of your role and how each part of AEGIS works; a line of the list opens its part. The parts the Navigator help left out are written, two of its lines are corrected (a document's feedback is its Give feedback button; a problem is reported from Home), and how the Navigator's own screen works is shown to Document Control only. The Navigator's help, and its strip, lead to How to (GEN-06).",
  },
  {
    version: "1.40.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The eighth fix of the ease-of-use audit of 19 December 2026: a planned deviation is decided in one place. Its approval was on a tab named Class and its refusal folded on the Clock, so the approver had to know where to look for each half of one decision. Now the tab is named Approval and holds both, Approve it and then Or refuse it, and the Clock sends the approver there; its owner reads who approves or refuses it. The table of what each class means is folded under the class form, open with one click (DV-04, GEN-06).",
  },
  {
    version: "1.39.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The seventh fix of the ease-of-use audit of 19 December 2026: a list of people offers those whose role may hold the step. Name a QA delegate offered medical representatives and IT staff; now it offers only Quality, and says so when every other person of Quality is a delegate already. Give it to another owner offered everybody for a deviation, a non-conformance report and a batch release, which only Quality follows; now it offers only Quality. Both rules hold without the screen too: AEGIS refuses a QA delegate, or a new owner of those records, who is not in Quality. A complaint, a CAPA, a change, a recall and an audit may be followed by anybody who works here, and anybody may have received a complaint, so those lists still offer everybody; every list of people now shows each person under their department, the departments in the order of their names. The QA delegates page says when the QA Manager is back, no longer when he is back (GEN-06, RL-06).",
  },
  {
    version: "1.38.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The sixth fix of the ease-of-use audit of 19 December 2026: a new report asks first for what it needs. A new deviation showed 32 boxes, a non-conformance report 27 and a complaint up to 21; now 15, 12 and 13: the boxes it cannot be saved without, the batch it holds and who follows it. What it can be saved without is in one fold, More details, if you have them, which names what it holds; the deviation had two folds of the same name. What happened to the person is asked with a yes to Was anybody harmed, the excursion's readings with an excursion, and the supplier's name and reference when it happened at a supplier; each is shown with its answer, never lost. The batches it touches are added one at a time with Add another batch, up to four, as before. The answers on a registered detail read on their own: No, it touches no registered detail; Yes, it touches a registered detail. The facts can still be corrected on the record afterwards (GEN-06).",
  },
  {
    version: "1.37.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The fifth fix of the ease-of-use audit of 19 December 2026: a document has one page. It lived on three: its page under Documents, a preview in the Navigator, and a second record of it in the Navigator with its own tabs, each leading to the others. Now its page under Documents is the only one. It is read there (Read it here shows the issue in use, or the one in progress for those who may see it, inside the page), it is added to Favourites there, and it says who sees it, the part found before only on the Navigator's Access tab; for Quality it also names the job titles that need it and the folders that link to it. The Navigator's preview, its record, search, the Navigator's lists and folders, the reports, To Do, feedback and the records that point to a document all lead to that page, and the old addresses still open it. A document read inside its page is recorded in the audit trail as read on its page, no longer as printed or downloaded; a saved copy, or one opened in its own window, is still recorded as a print or download (DC-11).",
  },
  {
    version: "1.36.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Lists are written as in Word, from the check of Quality's brief on 19 December 2026. Enter in a numbered line starts the next number (3. gives 4., 7.2. gives 7.3.) and in a bulleted line the next bullet, taking the words after the cursor with it; the items after a new one are numbered on, with the items under them, so the paper, which prints the numbers as written, never shows a number twice. Enter in an empty item ends the list, and Shift+Enter is still a plain new line. Numbering or Bullets pressed on several selected lines marks each of them, the numbers going on from the last one above; a line already marked takes the new mark, and empty lines and table rows are left as they are (DC-19).",
  },
  {
    version: "1.35.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "An SOP or a form is started from any document it already exists in (DC-26): a PDF, a scan or a photograph of the paper, an Excel or PowerPoint file, a text, CSV or web page, or a Word file not in Quality's template. A Word file in the template is still read by AEGIS itself, word for word (DC-23). Any other file is placed in the template's sections by Claude (Anthropic), which copies its words, numbering and tables; tables reach it as rows and cells, and a PDF or a picture is sent whole, so its columns are seen. AEGIS then compares the text with the words it read from the file and lists every line not found word for word, and every figure or web address not in the file, for the author to check before saving: nothing is refused for what it contains. A scan or a photograph says it could not be compared. An iPhone photo is turned into a JPEG by the browser where it can be. The save records the file, its fingerprint and that Claude placed it. The panel closes once a file is read, so the sections it filled are what the author sees.",
  },
  {
    version: "1.34.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Quality's brief on the first SOP, 19 December 2026. An SOP or a form already written in Word is read into AEGIS: Read the SOP from a Word file finds each section by its heading, keeps its numbering, bullets and tables, fills the rows of Abbreviations, Definitions and Responsibilities, numbers the Procedure's statements 7.1.1, 7.1.2, and lists the forms the file names for Document Control to add; the header and the change history are left to AEGIS. Nothing is saved until Save, and the save records the Word file's name and fingerprint (DC-23, new). A form is written in AEGIS like its SOP: how to fill it in, then its parts, with tables whose empty rows print tall enough to write in and lines to fill in; its paper is the form itself, with no cover or signature page, made with the SOP's when the pack is sent and made again as its Effective copy on approval; a form may still be attached as a PDF (DC-25, new). A draft never approved is deleted, not cancelled: its author, Document Control or the Quality Approver deletes it with a reason, its forms go with it, it leaves the master list and every To Do, its record stays in the audit trail and its code is never given again; an approved document is still cancelled under DC-14 (DC-24, new). The change history is the SOP's last section, after the Appendices, as in QAS001's template. Numbering, bullets and tables can be written in Purpose, Scope and Responsibilities too. The date of the signed request is typed, day first, with today filled in, never picked from a list of past dates (DC-21). A form read from Word prints as the form: a row of choices gets one box per label, a line of dots becomes ruled lines to write on, as many as Word gave it, a line of ===== becomes a rule, and a form title read from the file loses Word's closing full stop.",
  },
  {
    version: "1.33.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "What Quality met on 19 December 2026. A file, a paper or a download opened after the session ended (15 minutes without activity, or 12 hours) goes to the sign-in page, which says the session ended; once signed in, the browser opens it, once, so its opening is recorded once. It used to answer a bare 401 page with no way on (AC-06). A title pasted from a Word list keeps its words only: the list's bullet, number and tab are left out, and a tab, a line break or a non-breaking space inside it becomes one space, when a document is created and when its title is corrected. A new document's title, like a corrected one, is at most 200 characters (DC-01, DC-22).",
  },
  {
    version: "1.31.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The fourth fix of the ease-of-use audit of 19 December 2026: a printed copy is named with its issue. Each issue numbers its copies from 01 (PC-01), so once a new issue started, \"Copy 01\" named two different papers on the same page. Every screen now names a copy \"Copy 01, issue 02\": the copies of a document and of all documents, a document's page, the papers to print, collect, stamp and destroy, and the messages. The To Do says \"Hand printed copy 01, issue 01, back\" and \"Sign that you have printed copy 01, issue 02\", and a lost copy's notice names its issue too. The number on the paper itself is unchanged.",
  },
  {
    version: "1.30.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The third fix of the ease-of-use audit of 19 December 2026: the Issue Manager is for the problems that have no log of their own. Its first-day set-up now offers a Quality problem, and a Supplier or service problem, instead of Complaint and Deviation, which have their own logs. No issue type may be added, renamed or brought back under the name of a record that has a log of its own (a complaint, a deviation, a CAPA, a recall, an audit, a non-conformance, a change or a batch release), and none is raised: the type is shown as having a log of its own. Report a problem points to the complaint log and to the deviation log. Every issue has a number like every other record, ISS-2026-001, the next of its year in Cairo, given when it is raised and locked by the store; it names the issue on its screen and in the menu beside it, in the To Do, the reports and the audit trail, and an issue is found by it. Schema 21 numbers the issues already in a store in the order they were raised in their year. Contacts/Companies is now Companies and Contacts.",
  },
  {
    version: "1.29.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Quality's first SOP written in AEGIS, 19 December 2026. Writing that was not saved is no longer lost when a session ends: typing counts as activity, so the 15 idle minutes start again while the author types, and what is typed is kept in the browser until it is saved and offered back when the page opens again (AC-06, DC-19). The Finish writing button is gone: Save, and Back to the SOP, whose page shows the next step. Abbreviations now come before Definitions, on the screen, on the paper and in its contents (DC-19). In the Procedure and the Appendices, buttons write a numbered step that follows the one above, a bullet, or a table, and a table pasted from Word or Excel stays a table; the paper prints it as a table, split by rows across pages (DC-19). The writing page opens on section 00, Document control: the code, the issue, the department, the process owner and the change history, with this issue's line open to correction. The title of a document never approved can be corrected by Document Control or its author, with a reason, on the writing page and on the document page; the old title stays in the audit trail (DC-22, new). Cancelling a document never approved is labelled Cancel this draft, and the date of the signed request says it is today or a day before.",
  },
  {
    version: "1.28.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The second fix of the ease-of-use audit of 19 December 2026: one application, not two. The Document Navigator, with its own home, strip, side panel and list of modules, is now Document Control's tool only. Everyone else meets its parts (To Do, search, document changes, reports, tools, a folder, a document's record) as AEGIS screens with a short menu, as the parts of Quality already were; the Navigator's home sends them to Documents, a document opens on its own page, search results lead there, and feedback is given from the document's page. The To Do count is Home's count everywhere: a notice is news, listed under Notifications and no longer counted (the Navigator said 30 where Home said 28). Counts in the menus read (3), not [3].",
  },
  {
    version: "1.27.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The first fix of the ease-of-use audit of 19 December 2026. The audit trail printed up to 300 records on one page, about 160 screens on a phone, with the form to record a review under the last of them. It now shows 50 records at a time, the newest first, says which ones and how many there are (\"1 to 50 of 344\"), and moves to newer and older records with the search kept; the export and the Word copy still carry every record the search finds. The reviews of the audit trail and the form to record one are now at the top of the page (AT-06).",
  },
  {
    version: "1.26.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Two findings of the ease-of-use audit of 19 December 2026. A deviation found between midnight and 2 a.m. Cairo time (3 a.m. in summer time) was refused with a raw database message, because the store compared the Cairo day it happened with the UTC date it was found; the store now reads that moment on the Cairo calendar (DV-01, schema 20: the table of Part A is rebuilt, every row and rule kept). A date that has passed is now called Late in words beside its red date, in every log, on the review lines of the logs, on the Issue Manager and on a document waiting for its reviewers, so it reads on paper and without colour; a document's review date was not marked at all before.",
  },
  {
    version: "1.25.1",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The tests read a Word copy one way. Three test files each read a part out of a Word copy with their own line of code; they now share one helper, so a missing part fails the test with a plain message. No screen, paper or record changes.",
  },
  {
    version: "1.25.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "A date written inside a stored training statement reads as a date (GEN-03). Training held outside AEGIS is kept with the sentence 'Held outside AEGIS on 2026-07-15.', and the training screen, the training record and its Word copy showed that date as written. They now show 'Held outside AEGIS on 15 Jul 2026.', as the audit trail already shows the dates in its sentences. The record itself is unchanged: only the way it is shown.",
  },
  {
    version: "1.24.0",
    releasedOn: "2026-12-19",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The tests now run screens as well as the functions behind them. A screen is rendered as the person who opens it, with the store and the person signed in given by the test, and the test reads what the page shows. The first screens checked: the In Progress link in the Documents menu, shown only to the roles that read issues in progress (NV-01, AC-07), and the training screen and the training record, which show a day held as a date, never a time or the day before (GEN-03, TR-11). Each was broken on purpose and its test failed. Nothing a person sees changes in this release.",
  },
  {
    version: "1.23.0",
    releasedOn: "2026-12-18",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "A low disk fails the nightly run (BR-01). Below 15% or 2 GB free, whichever comes first, the night is still recorded as 'Disk space low' and every System Administrator is told, and now the step fails too, so the nightly run ends in failure every night until there is room again, as a changed stored file or a broken seal does. Before, the run still reported success while the disk filled. The backup after it is still attempted. BR-01 now says so.",
  },
  {
    version: "1.22.0",
    releasedOn: "2026-12-18",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "A form or an appendix still in preparation is named only to those who may open it (DC-09, AC-07). The page of a document listed every one of its forms and appendices, drafts included, to everyone who could open the document, and the report of Document Control's folders named the codes of documents in preparation to the Inspector. Both now show only the documents the person may open: one with an Effective issue, one whose issue in progress they may see, or, for the roles that read every issue, one with an issue they may see. The document page decides whether it opens by the same rule.",
  },
  {
    version: "1.21.0",
    releasedOn: "2026-12-18",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The minor findings of the audit of AEGIS of 18 December 2026 are fixed. Accounts: a locked System Administrator no longer counts towards the two that must remain; a wrong password never learns whether an account is disabled or locked; five wrong set-up codes lock the account, which then takes no code until it is unlocked; a session ends after 12 hours however active it is; a disabled account loses every role but Employee; each person can change their own password, which ends their other sessions; a leaver who would leave fewer than two System Administrators who can act is held for another System Administrator to confirm, never by the leaver, and every other System Administrator is told; passwords are hashed at a higher cost, no more than two at once, and an older hash is made again at the next good sign-in, which still succeeds if that fails (AC-03, AC-05, AC-06, AC-09, AC-10). The Inspector reads Effective and Obsolete issues only (AC-07). Quality records: a deviation's due date never comes earlier when its class is lowered, it is reported by the same working day, and its batches are owed their hold from the moment they are named; a number typed in from a paper log no longer pushes up the numbers AEGIS gives; the owner of a CAPA never sends its plan back; a printed copy handed on while its keeper signs is not signed for (DV-01, DV-02, DV-08, CA-01, CA-04, PC-03). Training: a day held is kept as that day in Cairo and shown as a date, and no one in Quality records, marks or corrects their own training (GEN-03, TR-07, TR-10, TR-11, TR-12). The database now also locks a superseded training record, who checked a batch's receipt and when, a recall team's members, and a non-conformance report's stock lines once it is assessed (TR-10, RL-02, RC-04, RL-10). Backups: every stored file is checked against its fingerprint each night, the System Administrators are warned before the disk fills, the restore test also restores the copy kept away from the host, and a backup whose database does not match its checksum fails (BR-01, BR-03, BR-04). Uploaded images and Word files must be what they claim to be, and browsers are told to use HTTPS only (NF-01, NF-05). Every requirement is tied to a risk or says why it has none; after the freeze, every release must name its approved change request (NF-03, CM-01, CM-03); and each protection added is broken on purpose and its test seen to fail, with the record kept in validation/protections.json. The demonstration store builds again.",
  },
  {
    version: "1.20.0",
    releasedOn: "2026-12-18",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The test evidence is held to the code it proves, where the audit of AEGIS of 18 December 2026 found gaps (CM-01). The compliance matrix credits a test to a requirement only by the test's own name, never by the heading of its group, so a requirement no longer shows tests that do not prove it. The saved test results name the release, the commit and the code they were run on, and the compliance matrix shows them, with a warning when they are not of the running release. Every change is checked by CI against the saved results: they must be of the running release, list exactly the tests that run and hold no failure. At the freeze they must also have been run on exactly the frozen code, and Quality approves the URS and the traceability before the IQ.",
  },
  {
    version: "1.19.0",
    releasedOn: "2026-12-18",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Signatures and the administrator's limits are tightened where the audit of AEGIS of 18 December 2026 found gaps (AC-03, AC-04, AC-05, AC-08, AC-09, and the new AC-12). Every approval, decision and closure of a quality record is now an electronic signature: the person enters their own password again, and the change is kept in one step with a signature record that names them, the time and what the signature means. This covers the batch release decision, CAPA plans and closure, change decisions, emergency changes and closure, deviation batch decisions and closure, complaint, recall and non-conformance decisions and closure, the Yearly Audit Plan, and audit reports, findings and closure. A wrong password signs nothing and counts with wrong passwords at sign-in: the fifth in a row locks the account and signs the person out. A locked System Administrator can be unlocked on the host, with a reason, when no administrator can sign in. Nobody gives a role to themselves, and while the builder rule is on, any role the builder holds other than Inspector has no effect. A password set with a set-up code signs out every other session of that person and tells them, on their home screen, whose code it was; the audit trail screen lists every set-up code, password, role, lock and unlock of the last 90 days for Quality's review. The authenticator keys stay on the host and are no longer in any backup.",
  },
  {
    version: "1.18.0",
    releasedOn: "2026-12-18",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The audit trail and the records are guarded where the audit of AEGIS of 18 December 2026 found gaps (AT-01, AT-03, AT-04, DC-06, Part 11 11.10(e)). Every change is now saved in one step with its audit record, and the audit trail refuses a record written outside that step, so a change can no longer stay while its record is lost: a changed setting, a new department, an account created or disabled, an audit-trail review and a released staff list among them. The nightly check of the audit chain now runs before the backup and must reach the last record of every backup kept, so records cut off its end are found. Before each copy is taken away from the host, AEGIS checks that its chain still reaches the copy kept there, so a chain rebuilt on the host is found. Every record locked for good, such as an approved CAPA plan, a release decision or a closed record, is sealed with a fingerprint each night and compared with it every night after, so a record changed in the database file is found, recorded and told to the System Administrators. An answered review is locked by the database. A correction to a recall batch now asks for the reason.",
  },
  {
    version: "1.17.0",
    releasedOn: "2026-12-18",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Batch release, deviations, CAPA and audits are tightened where the audit of AEGIS of 18 December 2026 found gaps (RL-05, RL-08, RL-11, DV-04, DV-05, DV-07, DV-09, CA-04, AU-04, AU-06, AU-07, AC-08). A batch stays out of saleable stock while a deviation touches it, even one found after the release, until the QA Manager decides to release it; and while a non-conformance report keeps it set apart, which the release now shows as Set apart. A batch the QA Manager rejected is never released through its non-conformance report. A deviation does not close while one of its batches is kept on hold, and a batch it decided to destroy or return stays out for good. A critical deviation's interim report can be written until it closes. Raising a minor deviation's class opens its investigation again, and its “No CAPA needed” no longer counts. AEGIS now keeps everyone who ever owned a record, led its investigation, audited it or wrote its CAPA plan, and none of them approves, decides or closes it. On an audit of Quality's own work, only the auditors of the team write and strike out what was found and write the report. The database refuses the same, whatever a screen sends.",
  },
  {
    version: "1.16.5",
    releasedOn: "2026-12-18",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The nightly run now looks for set-up codes that expired without being used (AC-03). Each one is recorded once in the audit trail as \"Set-up code expired unused\", and every System Administrator finds a notice on their home screen naming the person, their job title, when the code expired, and whether they can still sign in with an old password or have never set one. A new code that also expires unused is reported again. Nothing is e-mailed.",
  },
  {
    version: "1.16.4",
    releasedOn: "2026-12-18",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Every refused set-up code is now in the audit trail as \"Set-up code refused\", with the person's name and why: no account has that HR id, the account is disabled, the code was already used or withdrawn, the code had expired, or it is not the latest code issued, since a new code replaces the one before it (AC-03). The person is still told only that the HR id and code do not match. Until now only wrong passwords and wrong authenticator codes were recorded, so an administrator could not see where someone got stuck setting their password.",
  },
  {
    version: "1.16.3",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The Issue Manager is no longer under My Additional Modules in the Navigator (NV-01, IM-03): every kind of record Quality follows has a log of its own. Its screens still open from To Do and from a record that came from an issue. Deviations, which was missing from My Additional Modules, is listed with the other logs of Quality. Proposing a change now sends a one-time departure to Report a deviation, no longer to the Issue Manager.",
  },
  {
    version: "1.16.2",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The Quality page no longer lists Problems reported (GEN-06, IM-03). It lists the eight logs of Quality (complaints, deviations, CAPA, changes, recalls, audits, batch releases and non-conformance), each of which has its own log. The Issue Manager opens from the Navigator, under My Additional Modules, and the Quality tab no longer lights up on its screens.",
  },
  {
    version: "1.16.1",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Home no longer offers Set up problem reports (GEN-06). Setting up the Issue Manager is not everyday work: Quality finds it under the Issue Manager's own Set up menu. Report a problem now reads \"A finding, or a problem with no log of its own\", since deviations, complaints and CAPA each have their own log.",
  },
  {
    version: "1.16.0",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Deviation handling is a module of the Navigator (DV-01 to DV-12, SOP QAS006). Whoever finds a deviation reports it the same working day, with what was done at once and the batches it touches, and it is numbered at once; a deviation at a manufacturer or in pharmacovigilance carries the other party's reference, and an excursion its readings. A planned deviation is asked for, and approved or refused by a Quality Approver before it starts. A Quality Approver who does not own it classifies it critical, major or minor within one working day and names the investigation lead; a record that may have been falsified is critical, and the Chief Executive Officer, the QPPV, Regulatory Affairs and the Authority are told when the class or the facts call for it. Every batch it touches is held at once and is never released while the deviation is open, until a Quality Approver decides on it. The investigation is in proportion to the class, human error never stands alone, and earlier deviations of the same department and cause are shown so a repeat is raised a class. It closes in 15 or 30 days, or the day a Quality Approver extended it to, once its CAPA is opened or covered, or, for a minor one, said not to be needed, every batch is decided and Quality has checked it complete. The Deviation Log and its quarterly figures are in Reports, the report prints on QAS006-F01, the QA Manager reviews the log every month with its trends, and Home, To Do, CAPA and batch release include it.",
  },
  {
    version: "1.15.0",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Batch release and non-conformance reports are a module of the Navigator (RL-01 to RL-12, SOP QAS012). Every batch that arrives is entered and numbered at once and stays in quarantine. The store checks the delivery the same day, Regulatory Affairs confirms what it is checked against, and the batch file is chased until it is complete. Quality completes the nine checks of the Batch Release Checklist, and the QA Manager, or the QA delegate named in writing, releases it, rejects it or holds it until named information arrives; there is no conditional release, and the person who checked the receipt never decides. A released batch goes into saleable stock on the signed certificate, and a delegate's release is reviewed by the QA Manager. Anybody can put released stock on hold at once, and the QA Manager is shown every hold until it is lifted or reported. Whoever finds stock that fails a requirement sets it apart and reports it the same working day; a rejected batch gets its report by itself. Each report is assessed, investigated in proportion to its risk, given its disposition within thirty days, carried out with its evidence, reconciled and closed, with a CAPA where the cause needs one. The register, the statement of non-conforming stock and the monthly figures are in Reports, the two forms print, and Home and To Do include both.",
  },
  {
    version: "1.14.0",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Internal audit is a module of the Navigator (AU-01 to AU-12, SOP QAS011). Quality keeps the approved auditors and what is audited, gives each area its risk, and writes the Yearly Audit Plan, which a Quality Approver approves with the signature of the Chief Executive Officer. An audit goes from its preparation and notice to the opening meeting, the findings, the report, the answers, the CAPA of each finding and the close, every step measured against its time. Nobody audits their own work, and a critical finding is told the same day. An inspection by the Authority is kept in the same log, with each question asked and document handed over. Quality reviews the log every month and writes the summary of each year, and the three forms print. To Do and Reports include audits. The timelines of issues, documents, CAPA, changes and complaints no longer draw an empty box around a step.",
  },
  {
    version: "1.13.0",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Numbered printed copies (PC-01 to PC-09, SOP QAS001, 7.3). Document Control gives a copy of the issue in use its number, its place and the person who keeps it, and prints it with the blue Controlled Copy stamp and a code on every page. The person signs for it with their own password. When a new issue starts, every place gets its new copy with one button, and the old copies are collected within the time Quality sets (P-09), then destroyed. Scanning the code on a copy says whether it is still the issue in use. A copy that is lost, changes hands or is reviewed with no change is recorded. The Distribution and Withdrawal List (QAS001-F02) prints for any issue, and two reports show where every copy stands and which were destroyed (QAS001-F04).",
  },
  {
    version: "1.12.0",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "AEGIS is easier to use (GEN-06). Home is one list of what waits for a person, each with one button, then a search and the work they start most. The main menu is Home, Documents, Training and Quality, with every other screen under More. Issues, complaints, CAPA, changes and recalls open from one Quality page, without the Navigator around them, and their forms fold what is optional. A How to page gives short steps in English and Arabic. Creating an SOP is shorter. One screen asks for its title, its department, the date of the signed request and the titles of its forms; AEGIS fills in the rest. The document page shows four steps (Write, Review, Sign, Effective) and the one thing to do now, with everything else under Details and history. AEGIS makes the SOP's PDF by itself when it is sent for review, with the reviewers' names on it, and again when the text is corrected during the review. An SOP and its new forms are sent, reviewed, signed and approved together, on one signed original (DC-21).",
  },
  {
    version: "1.11.0",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Complaints is a module of the Navigator (CP-01 to CP-09, SOP QAS009). Anyone passes on a complaint they heard and follows it; Quality logs it, and a Quality Approver who does not own it classifies it, decides it and closes it. Every step is measured from the receipt, the Authority, the manufacturer, Pharmacovigilance and the Chief Executive Officer are told in their time, and a defect that comes back within twelve months needs a CAPA. Quality reviews the log every month, and both forms print. A CAPA and a recall can start from a complaint, and To Do and Reports include complaints.",
  },
  {
    version: "1.10.0",
    releasedOn: "2026-12-17",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Recall is a module of the Navigator (RC-01 to RC-10, SOP QAS010). A voluntary or statutory recall, a falsified product alert and the yearly mock recall go from the hazard assessment and the decision to the last pack and the close. Every step is measured against its time limit, the quantities are counted for each customer and batch, stock is destroyed only after the Authority answers, and the four forms print. AEGIS keeps one list of recall contacts, checked once a year. To Do and Reports include recalls.",
  },
  {
    version: "1.9.1",
    releasedOn: "2026-12-16",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "AEGIS records a release the moment it starts (CM-03). Until now it did so at the first visit of a signed-in person, so the time in the audit trail could be later than the installation: 1.8.0 was installed at about 07:32 Cairo time on 16 December 2026 and recorded at 08:15, together with 1.9.0. No screen changes.",
  },
  {
    version: "1.9.0",
    releasedOn: "2026-12-16",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Training tests and certificates (TR-14 to TR-19), as QAS002 and its form F05 describe them. Quality writes a test for one issue of a document, or for the induction, and a Quality Approver who wrote none of it signs it. From then on that training is signed only after its test is passed. AEGIS marks the test against the pass mark in the settings. After a fail the person sees where to read again, and the next attempt opens once Quality records the retraining; from the second fail it is raised to HR and the manager. A passed and completed training gives a numbered certificate that prints on one page and is never changed, only withdrawn with a reason. Quality sees who passed the first time and which questions people miss. A document without a test is signed as before.",
  },
  {
    version: "1.8.0",
    releasedOn: "2026-12-16",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Two modules in the Navigator, under My Additional Modules. CAPA (CA-01 to CA-08), as QAS007 describes it: Quality opens one from a deviation, a complaint, an audit or a trend; its owner writes the root cause and the plan; a Quality Approver who does not own it approves; each action is reported with evidence and verified by someone else; and three months later somebody who did none of the work checks that the problem has stopped. Change control (CC-01 to CC-09), as QAS008 describes it: anyone proposes a change, the people it touches assess it, a Quality Approver decides, it is made only when everything before it is done, and its effect is reviewed. An issue can start either one. Each step waits in To Do, and five reports read them. The plan's calendar dates are gone. No tab of AEGIS changes.",
  },
  {
    version: "1.7.0",
    releasedOn: "2026-12-15",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The Issue Manager (IM-01 to IM-11), inside the Navigator under My Additional Modules. Anyone raises an issue, for example a deviation or a complaint; its type says what is asked, who handles it and by when. Each issue has its details, its journal, its documents, its workflow, its Organisational Areas and its privacy. A workflow gives one action at a time to its owner, who finds it in To Do, and a reviewer can send it back. Quality sets up the types, the workflows, the lists and the companies, and a Quality Approver who did not handle the issue clears it. Until Quality sets it up the module is empty. No tab of AEGIS changes.",
  },
  {
    version: "1.6.0",
    releasedOn: "2026-12-15",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "A new tab, Navigator (NV-01 to NV-10). Every document a person may open in one tree of departments, kinds and Document Control's own folders, with the Effective issue read inside the page. Inside the tab: To Do, Search (the words inside the files too), Document Changes, Reports, Tools and Help, with each person's favourites, quick links and last opened documents, the journal of each document, feedback to Document Control, batch upload of drafts and a message to everyone. Every other tab keeps its name, its place and its look.",
  },
  {
    version: "1.5.5",
    releasedOn: "2026-12-15",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The compliance matrix (CM-01) recognises the requirements of a new module, whatever its prefix (CA-01 for CAPA, for example), and matches them to the tests named for them. Before, only the ten prefixes of release 1 were recognised. Nothing else changes.",
  },
  {
    version: "1.5.4",
    releasedOn: "2026-12-15",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The compliance matrix (CM-01) shows the test evidence of 15 December 2026. DC-18, DC-19, DC-20, TR-12, TR-13 and BR-06 had passing tests but showed Not run, because the evidence file was last written before they were added. Nothing else changes.",
  },
  {
    version: "1.5.3",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "A person's job title (AC-02): a System Administrator corrects it on the person's page, with a reason, and the change is recorded in the audit trail. For a person added by hand; a person in the Phoenix staff list keeps the job title Phoenix holds.",
  },
  {
    version: "1.5.2",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The Effective copy of an SOP written in AEGIS (DC-19): once the issue is approved, AEGIS makes its paper again from the same approved text, so the copy people open says Effective on its cover and control page instead of Draft. The approved draft and the signed original stay exactly as signed, and the approved draft remains open to Quality and the inspector. An SOP approved before this release gets its copy from a button on its page. A paper that was uploaded rather than written in AEGIS gets its Effective copy from Document Control, who uploads it once after approval.",
  },
  {
    version: "1.5.1",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The SOP paper (DC-19): a long step number such as 7.15.10 no longer touches its text; the steps of that section get a wider number column.",
  },
  {
    version: "1.5.0",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The Annual Training Plan (QAS002-F08, TR-12): a plan a year, company-wide or for a department, approved by signature, assigned to the people each item covers, with each session and its attendance recorded. Training compliance (TR-13): done over due and on time, by kind, department, job title, document and person.",
  },
  {
    version: "1.4.0",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "A Backup screen for everyone, with three buttons: back up to Google Drive, to a folder on this computer, or to an external disk. A System Administrator copies the whole system; everyone else copies their own record; every copy is in the audit trail. The daily copy away from the host is recorded once checked, and AEGIS alerts the System Administrators when a week passes without one (BR-06, BR-01).",
  },
  {
    version: "1.3.0",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Signing in asks for the password only, every role alike. A Document Controller, Quality Approver or System Administrator gives their authenticator code when they set a new password with a set-up code (their first password, or a forgotten one), and sets up the authenticator on that screen the first time (AC-04).",
  },
  {
    version: "1.2.3",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Document Control or the author can correct an issue's change summary, its line in the change history, while the issue is Draft or In Review, giving a reason; the old wording stays in the audit trail (DC-20).",
  },
  {
    version: "1.2.2",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "The release list fills every gap since the first release the store lists, not only the releases after the newest one: a store that listed 1.0.0 and 1.2.0 now lists 1.1.0 too (CM-03).",
  },
  {
    version: "1.2.1",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Every release is listed, even one that reached the host together with a later one: a deploy that jumps from 1.0.0 to 1.2.0 now records 1.1.0 as well, so the release list has no gaps (CM-03).",
  },
  {
    version: "1.2.0",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Two more kinds of controlled document: a Report, coded with category R (QAR001), and an Appendix of a manual, SOP or policy, numbered after it (QAM001-A1). A document's page lists its appendices apart from its forms (DC-02).",
  },
  {
    version: "1.1.0",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "An SOP is written in AEGIS: the author fills in the sections of the SOP template, AEGIS fills in the control details and lays it out as the controlled paper, and its PDF becomes the draft that is reviewed, signed in ink and read (DC-19).",
  },
  {
    version: "1.0.0",
    releasedOn: "2026-12-14",
    changeRef: "None yet: built before validation (AEGIS-VP-001)",
    notes: "Release 1: document control, training, the staff link from Phoenix, the audit trail, backup and the weekly restore test, the compliance matrix.",
  },
] as const;

export const APP_VERSION: string = RELEASES[0].version;

/**
 * Records the running release once, when it first starts on a store, and every release since the first one the
 * store lists that it does not list yet, oldest first: a deploy can carry several releases at once, and each is
 * still listed, wherever the gap is. A new store lists only the release it starts on; the ones before it were never
 * installed there.
 */
export function recordRelease(db: Db) {
  const listed = new Set((db.prepare("SELECT version FROM releases").all() as { version: string }[]).map((r) => r.version));
  const oldestListed = RELEASES.findLastIndex((r) => listed.has(r.version));
  const since = oldestListed === -1 ? RELEASES.slice(0, 1) : RELEASES.slice(0, oldestListed);
  const missing = since.filter((r) => !listed.has(r.version)).reverse();
  if (!missing.length) return;
  const running = RELEASES[0].version;
  tx(db, () => {
    const at = nowIso();
    for (const r of missing) {
      db.prepare("INSERT INTO releases (version, released_on, change_ref, notes) VALUES (?, ?, ?, ?)").run(r.version, r.releasedOn, r.changeRef, r.notes);
      const together = r.version === running ? "" : ", together with a later release";
      audit(db, SYSTEM, { action: "Release installed", entity: "release", ref: r.version, summary: `AEGIS ${r.version} installed${together} (change control: ${r.changeRef}).`, after: r }, at);
    }
  });
}

export function releases(db: Db) {
  return db.prepare("SELECT version, released_on, change_ref, notes FROM releases ORDER BY released_on DESC, version DESC").all() as {
    version: string; released_on: string; change_ref: string; notes: string;
  }[];
}
