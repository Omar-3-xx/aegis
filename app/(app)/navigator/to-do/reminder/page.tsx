import { addDays, cairoDay } from "@/lib/time";
import { requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ActionForm } from "@/ui/client";
import { Section } from "@/ui/bar";
import { InLang } from "@/ui/ui";
import { reminderAction } from "../actions";

export const metadata = { title: "New reminder" };

export default async function NewReminder() {
  const { lang, say } = await speakTo(await requireUser());
  const today = cairoDay();
  return (
    <InLang lang={lang}>
    <Section title={say("New reminder", "تذكير جديد")}>
      <ActionForm action={reminderAction}>
        <label className="fld">
          <span>{say("Remind me of", "ذكّرني بـ")}</span>
          <input name="title" minLength={2} maxLength={150} required dir="auto" />
        </label>
        <label className="fld">
          <span>{say("Note", "ملاحظة")}</span>
          <textarea name="note" maxLength={1000} dir="auto" />
        </label>
        <label className="fld" style={{ maxWidth: 220 }}>
          <span>{say("On", "يوم")}</span>
          <input type="date" name="due" min={today} defaultValue={addDays(today, 7)} required />
        </label>
        <p className="small muted">{say("Only you see your reminders. They wait in your To Do list; AEGIS sends no e-mail.", "تذكيراتك لا يراها غيرك. تنتظرك في قائمتك، ولا يصلك بها بريد.")}</p>
        <button className="btn" type="submit">
          {say("Add the reminder", "إضافة التذكير")}
        </button>
      </ActionForm>
    </Section>
    </InLang>
  );
}
