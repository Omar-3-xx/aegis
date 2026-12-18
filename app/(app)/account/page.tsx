import { MIN_PASSWORD } from "@/lib/auth/password";
import { showTime } from "@/lib/time";
import { requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Facts, PageHead, Section } from "@/ui/ui";
import { changePasswordAction } from "./actions";

export const metadata = { title: "Your password" };

/** AC-03: the person's own account. Each person changes their own password here; nobody else ever sees it. */
export default async function Account() {
  const user = await requireUser();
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
          ["Last sign-in", user.last_sign_in_at ? showTime(user.last_sign_in_at) : "Not recorded"],
        ]}
      />
      <Section title="New password">
        <ActionForm action={changePasswordAction}>
          <label className="fld">
            <span>Present password</span>
            <input name="current" type="password" autoComplete="current-password" required autoFocus />
            <small>Five wrong passwords in a row lock the account until a System Administrator unlocks it.</small>
          </label>
          <label className="fld">
            <span>New password</span>
            <input name="password" type="password" autoComplete="new-password" minLength={MIN_PASSWORD} maxLength={200} required />
            <small>At least {MIN_PASSWORD} characters. AEGIS never shows, prints or sends it.</small>
          </label>
          <label className="fld">
            <span>New password, again</span>
            <input name="again" type="password" autoComplete="new-password" minLength={MIN_PASSWORD} maxLength={200} required />
          </label>
          <button className="btn" type="submit">
            Change password
          </button>
        </ActionForm>
      </Section>
    </>
  );
}
