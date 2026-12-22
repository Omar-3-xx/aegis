import { redirect } from "next/navigation";
import { MIN_PASSWORD } from "@/lib/auth/password";
import { holderOfPass } from "@/lib/phoenix-entry";
import { phoenixPasswordAction } from "@/server/auth-actions";
import { db, PHOENIX_PATH, readPass } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ActionForm } from "@/ui/client";
import { Gate } from "@/ui/gate";
import { PasswordBox } from "@/ui/password-box";
import { InLang } from "@/ui/ui";

export const metadata = { title: "Choose your password" };

/** AC-17: the page a pass from Phoenix opens, once: the person's name, and the password they choose. */
export default async function PasswordFromPhoenix() {
  const pass = await readPass();
  const holder = pass ? holderOfPass(db(), pass) : null;
  if (!holder) redirect(PHOENIX_PATH);
  const { user } = holder;
  const { lang, say } = await speakTo(user);
  return (
    <Gate>
      <InLang lang={lang}>
        <p className="eyebrow">
          <bdi>{user.name}</bdi>
        </p>
        <h1>
          {say("Choose your ", "اختر ")}
          <em>{say("password", "كلمة المرور")}</em>
        </h1>
        <p className="lead">
          {say(
            "It is for AEGIS alone, and it is your signature on what you read. Choose one you do not use anywhere else, Phoenix included.",
            "كلمة المرور هذه لـ AEGIS وحده، وهي توقيعك على ما تقرؤه. اختر واحدة لا تستخدمها في مكان آخر، ولا في Phoenix.",
          )}
        </p>
        <ActionForm action={phoenixPasswordAction}>
          <input type="hidden" name="username" autoComplete="username" value={user.hr_id} readOnly />
          <label className="fld">
            <span>{say("New password", "كلمة المرور الجديدة")}</span>
            <PasswordBox lang={lang} name="password" autoComplete="new-password" minLength={MIN_PASSWORD} required autoFocus />
            <small>{say(`At least ${MIN_PASSWORD} characters. AEGIS never shows, prints or sends it.`, `${MIN_PASSWORD} حرفًا على الأقل. لا يعرضها AEGIS ولا يطبعها ولا يرسلها.`)}</small>
          </label>
          <label className="fld">
            <span>{say("New password, again", "كلمة المرور الجديدة مرة أخرى")}</span>
            <PasswordBox lang={lang} name="again" autoComplete="new-password" minLength={MIN_PASSWORD} required />
          </label>
          <button className="btn" type="submit">
            {say("Save and open AEGIS", "حفظ وفتح AEGIS")}
          </button>
        </ActionForm>
      </InLang>
    </Gate>
  );
}
