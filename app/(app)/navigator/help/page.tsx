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
            ["My Additional Modules", "The Issue Manager, and the other tabs of AEGIS your role opens, such as Training."],
          ]}
        />
      </Section>
      <Section title="The Strip">
        <Facts
          items={[
            ["To Do", "What waits for you, what you sent and others still hold, what AEGIS tells you, and your own reminders. Work leaves the list when it is done."],
            ["Search", "By code, title and the words inside the documents. Every word you type must be found. Save a search to run it again."],
            ["Document Changes", "The documents that took effect, were reviewed or were withdrawn. It is not the audit trail, which has its own tab."],
            ["Reports", "Lists read from the records at that moment, to print or export."],
            ["Tools", "Reminders and backup, and Document Control's folders, batch upload and broadcasts."],
          ]}
        />
      </Section>
      <Section title="The Issue Manager">
        <Facts
          items={[
            ["New Issue", "Report something that went wrong: choose the type, say what happened, and it goes to the person who handles it."],
            ["Issues", "The issues you raised, handle, have an action in, or that are shared with your department. Quality sees every issue."],
            ["Journals List", "Everything that happened to an issue, with who, when and who it was passed to. An entry is never changed or deleted."],
            ["Workflow", "The actions of an issue, one step at a time. Yours comes to your To Do list with its due date."],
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
