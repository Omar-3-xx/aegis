import { MIN_PASSWORD } from "@/lib/auth/password";
import { PasswordBox } from "@/ui/password-box";
import { showTime } from "@/lib/time";
import { signInsOf } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Facts, PageHead, Section } from "@/ui/ui";
import { changePasswordAction } from "./actions";

export const metadata = { title: "Your password" };

/** AC-03: the person's own account. Each person changes their own password here; nobody else ever sees it. */
export default async function Account() {
  const user = await requireUser();
  const signIns = signInsOf(db(), user.id);
  return (
    <>
      <PageHead
        eyebrow="Your account · AC-03"
        title={
          <>
            Change your <em>password.</em>
          </>
        }
        lead="Give the password you sign in with now, then the new one twice. Every other place you are signed in is signed out; this one stays signed in."
      />
      <Facts
        items={[
          ["Account", user.name],
          ["Job title", user.job_title],
          ["Latest sign-in", signIns[0] ? showTime(signIns[0]) : "Not recorded"],
          ["The ones before", signIns.length > 1 ? signIns.slice(1).map(showTime).join(" · ") : "None before it"],
        ]}
      />
      <p className="small">Not you at one of those times? Change your password below and tell a System Administrator.</p>
      <Section title="New password">
        <ActionForm action={changePasswordAction}>
          <label className="fld">
            <span>Present password</span>
            <PasswordBox name="current" autoComplete="current-password" required autoFocus />
            <small>Five wrong passwords in a row lock the account until a System Administrator unlocks it.</small>
          </label>
          <label className="fld">
            <span>New password</span>
            <PasswordBox name="password" autoComplete="new-password" minLength={MIN_PASSWORD} maxLength={200} required />
            <small>At least {MIN_PASSWORD} characters. AEGIS never shows, prints or sends it.</small>
          </label>
          <label className="fld">
            <span>New password, again</span>
            <PasswordBox name="again" autoComplete="new-password" minLength={MIN_PASSWORD} maxLength={200} required />
          </label>
          <button className="btn" type="submit">
            Change password
          </button>
        </ActionForm>
      </Section>
    </>
  );
}
