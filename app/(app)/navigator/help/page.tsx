import { can } from "@/lib/users";
import { requireUser } from "@/server/context";
import { Section } from "@/ui/bar";
import { Facts } from "@/ui/ui";

export const metadata = { title: "Help" };

export default async function Help() {
  const user = await requireUser();
  return (
    <>
      <Section title="The Screen">
        <Facts
          items={[
            ["The sidebar", "The documents by department, then by kind. Press a folder to open it and a document to read it here. The button beside the module list hides or shows the sidebar."],
            ["The small arrow", "Point at a folder or a document in the sidebar and press the arrow beside it for its menu. The right mouse button opens the same menu."],
            ["The box at the top", "Finds a document from any screen of the Navigator, by its code or by words inside it."],
            ["Quick Links", "Folders you use often. Add one from the folder's menu."],
            ["Favourites", "Documents you use often. Press the star on the document, or use its menu."],
            ["Recently Viewed", "The last 20 documents you opened. Emptying the list does not touch the audit trail."],
            ["My Additional Modules", "The other screens of AEGIS that your role opens. CAPA, Change Control, Complaints, Recall, Internal Audit, Batch Release and Deviations open on their own, and are also under Quality in the main menu. The Issue Manager opens only from here."],
          ]}
        />
      </Section>
      <Section title="The Strip">
        <Facts
          items={[
            ["To Do", "What waits for you, what you sent and others still hold, what AEGIS tells you, and your own reminders. Work leaves the list when it is done."],
            ["Search", "By code, title and the words inside the documents. Every word you type must be found. Save a search to run it again."],
            ["Document Changes", "The documents that took effect, were reviewed or were withdrawn. It is not the audit trail, which has its own screen."],
            ["Reports", "Lists read from the records at that moment, to print or export."],
            ["Tools", "Reminders and backup, and Document Control's folders, batch upload and broadcasts."],
          ]}
        />
      </Section>
      <Section title="Printed Copies">
        <Facts
          items={[
            ["What it is", "A printed copy of the issue in use, with a number, a place and one person who keeps it. Its blue stamp and its number are on the front of every page. Any other print says For Information, and nobody works from it."],
            ["The code on the paper", "Scan it with a phone before you work from the paper. Green means that it is the issue in use. Red means: do not work from it, hand it to Document Control."],
            ["When you keep a copy", "Sign for it on your Home once the paper is in your hands. When a new issue starts, hand the old one back. Never photocopy it, and tell Document Control at once if you cannot find it."],
            ["A new issue", "Every copy of the old one is to be collected from that moment. Document Control gives each place its new copy, takes the old one back and destroys it."],
            ["The forms", "QAS001-F02 and QAS001-F04 are written from the register: who got each copy and signed for it, and what was destroyed, when and how."],
          ]}
        />
      </Section>
      <Section title="The Issue Manager">
        <Facts
          items={[
            ["New Issue", "Press Quality, then Report a problem: choose the type, say what happened, and it goes to the person who handles it."],
            ["Issues", "The issues you raised, handle, have an action in, or that are shared with your department. Quality sees every issue."],
            ["Journals List", "Everything that happened to an issue, with who, when and who it was passed to. An entry is never changed or deleted."],
            ["Workflow", "The actions of an issue, one step at a time. Yours comes to your To Do list with its due date."],
          ]}
        />
      </Section>
      <Section title="CAPA">
        <Facts
          items={[
            ["What it is", "A problem serious enough to find its root cause, correct it, and prove that it stays corrected. Quality opens it, from a deviation, a complaint, an audit or a trend."],
            ["Root Cause and Plan", "Its owner writes why it happened, what will be done and how we will know that it worked. A Quality Approver who does not own it approves the plan."],
            ["Actions", "Each has one person and one date. Yours is in your To Do list. Attach the evidence and report it done; Quality verifies it. Ask for more time before the date passes, not after."],
            ["Did It Work?", "Three months after the last action, somebody who did none of them checks. If the problem is still there, the same CAPA goes back to its root cause."],
          ]}
        />
      </Section>
      <Section title="Change Control">
        <Facts
          items={[
            ["Propose a Change", "Anyone proposes one: what is done today, what would be done, and why. Nothing is changed before it is approved."],
            ["Impact", "The people the change touches each say what it would do to their part of the work. Every effect they find needs an action."],
            ["Decision and Effect", "Approved by a Quality Approver, made when everything before it is done, then reviewed to see that it did what it was meant to."],
            ["An emergency", "When a patient, a product or a record has to be protected at once, a Quality Approver may let it be made first. Its papers follow within 5 working days."],
          ]}
        />
      </Section>
      <Section title="Complaints">
        <Facts
          items={[
            ["New Complaint", "Anybody who hears one writes it here the same day, in the words of the person who complains. It goes to Quality at once, and you follow it from there."],
            ["Somebody was harmed, or it did not work", "Say so in the complaint, and tell Pharmacovigilance the same day too."],
            ["The sample", "Ask for the pack and what is left in it. Keep it sealed in a bag with the date and the name of the person who gave it. Nobody opens it, tests it or throws it away."],
            ["What to tell them", "That it is received, its number, and when to expect an answer. Never a cause, a fault or a result before the investigation."],
            ["Clock", "Everything that is due, by when and with whom, from the minute it was received. If you are in its team, the steps of your part come to your To Do list."],
            ["How it ends", "A Quality Approver who does not own it decides it and closes it: answered, the stock decided, and a CAPA open for what went wrong."],
          ]}
        />
      </Section>
      <Section title="Recall">
        <Facts
          items={[
            ["What it is", "Taking a batch back from the market, or warning of a falsified product. Anybody who learns of a defect that may need it tells Quality at once, by phone, and then raises an issue."],
            ["Clock", "Everything that is due, by when and with whom, from the minute it was decided. Each step is written with the time it was really taken. A step written by mistake is struck out, never deleted."],
            ["Your part", "If you are in its team, its steps of your part come to your To Do list. Record a step when it is done, not before."],
            ["Quantities", "Every pack sent is recovered, still held, sold or used, or not known. Write the totals so far at each customer; the earlier counts are kept."],
            ["The mock recall", "Once a year one real batch is traced to everyone who received it, within 24 hours. The gaps it finds become a CAPA."],
          ]}
        />
      </Section>
      <Section title="Internal Audit">
        <Facts
          items={[
            ["What it is", "Somebody with no part in the work checks that a process does what its procedures say. Quality plans the year by risk; nobody audits their own work."],
            ["If your work is audited", "You are told ten working days before, with the records to have ready. Hear the findings at the closing meeting, and say there what you do not agree with."],
            ["Findings", "Critical, major, minor, or a recommendation. Answer each within thirty days of the report: why it happened, and what else it may affect. Quality opens its CAPA."],
            ["If you are an auditor", "Say first that you have no part in the work. Then prepare, hold the meetings, and write each finding with its evidence and the requirement it breaks."],
            ["How it ends", "A finding closes on evidence, checked by somebody who did not answer it. A critical one is checked by a follow-up audit."],
            ["An inspection by the Authority", "It is kept here too: what was asked, what was handed over and what is still owed, then its findings, followed like any other."],
          ]}
        />
      </Section>
      <Section title="Batch Release">
        <Facts
          items={[
            ["What it is", "Every batch a manufacturer delivers goes into quarantine on arrival. Nothing of it is sold until Quality releases it."],
            ["If you receive a delivery", "Enter it the same day, and check it on its receiving form: against the order and the delivery note, the packs and seals, and the transport temperatures."],
            ["The release", "Quality completes the nine checks of the checklist on the batch file. The QA Manager, or the QA delegate he names in writing, releases it, rejects it or holds it until what is missing arrives. There is no conditional release."],
            ["Into stock", "The store moves a released batch into saleable stock on the signed certificate. Released stock whose quality comes into doubt is put on hold at once."],
            ["If a product fails a requirement", "Whoever finds it, at receipt, in storage, on return or anywhere else, sets it apart and reports it the same working day. A Quality Approver assesses it; the stock is decided on within thirty days."],
            ["A pack that may be falsified", "It is locked away at once, its sale is suspended and the Authority is told the same day. It never returns to the market."],
          ]}
        />
      </Section>
      <Section title="The Rules Behind It">
        <ul className="sq">
          <li>You are shown the Effective issue only. A draft is open to its author, its reviewers and Quality.</li>
          <li>A print or saved copy says For Information, with your name and the time. During the paper period the signed paper original is the official record.</li>
          <li>Something unclear or wrong in a document? Open it and press the speech mark to tell Document Control. The answer comes to your To Do list.</li>
          <li>An adverse event is never reported through a document&apos;s feedback. Tell Pharmacovigilance the same working day.</li>
          {can(user, "manageDocuments") ? <li>A folder of your own holds links. The document stays in its department, kept once, and the link always opens the Effective issue.</li> : null}
        </ul>
      </Section>
    </>
  );
}
