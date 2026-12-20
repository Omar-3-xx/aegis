import { addDays, cairoDay } from "@/lib/time";
import { requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Section } from "@/ui/bar";
import { reminderAction } from "../actions";

export const metadata = { title: "New reminder" };

export default async function NewReminder() {
  await requireUser();
  const today = cairoDay();
  return (
    <Section title="New reminder">
      <ActionForm action={reminderAction}>
        <label className="fld">
          <span>Remind me of</span>
          <input name="title" minLength={2} maxLength={150} required />
        </label>
        <label className="fld">
          <span>Note</span>
          <textarea name="note" maxLength={1000} />
        </label>
        <label className="fld" style={{ maxWidth: 220 }}>
          <span>On</span>
          <input type="date" name="due" min={today} defaultValue={addDays(today, 7)} required />
        </label>
        <p className="small muted">Only you see your reminders. They wait in your To Do list; AEGIS sends no e-mail.</p>
        <button className="btn" type="submit">
          Add the reminder
        </button>
      </ActionForm>
    </Section>
  );
}
