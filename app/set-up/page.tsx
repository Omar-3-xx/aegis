import Link from "next/link";
import { MIN_PASSWORD } from "@/lib/auth/password";
import { setUpAction } from "@/server/auth-actions";
import { ActionForm } from "@/ui/client";
import { Gate } from "@/ui/gate";

export const metadata = { title: "Set your password" };

export default function SetUp() {
  return (
    <Gate>
      <p className="eyebrow">Your account</p>
      <h1>
        Set your <em>password</em>
      </h1>
      <p className="lead">Use the one-time set-up code a System Administrator gave you. It works once, for 72 hours.</p>
      <ActionForm action={setUpAction}>
        <label className="fld">
          <span>HR id</span>
          <input name="hrId" autoComplete="username" required />
        </label>
        <label className="fld">
          <span>Set-up code</span>
          <input name="code" autoComplete="off" required />
        </label>
        <label className="fld">
          <span>New password</span>
          <input name="password" type="password" autoComplete="new-password" minLength={MIN_PASSWORD} required />
          <small>At least {MIN_PASSWORD} characters. AEGIS never shows, prints or sends it.</small>
        </label>
        <label className="fld">
          <span>New password, again</span>
          <input name="again" type="password" autoComplete="new-password" minLength={MIN_PASSWORD} required />
        </label>
        <button className="btn" type="submit">Set password</button>
      </ActionForm>
      <p className="small">
        <Link href="/sign-in">Back to sign in</Link>
      </p>
    </Gate>
  );
}
