import Link from "next/link";
import { setUpStartAction } from "@/server/auth-actions";
import { ActionForm } from "@/ui/client";
import { Gate } from "@/ui/gate";

export const metadata = { title: "Set your password" };

export default async function SetUp({ searchParams }: { searchParams: Promise<{ again?: string }> }) {
  const { again } = await searchParams;
  return (
    <Gate>
      <p className="eyebrow">Your account</p>
      <h1>
        Set your <em>password</em>
      </h1>
      <p className="lead">
        For your first password, or when you forgot it. Use the one-time set-up code a System Administrator gave you. It works once, for 72 hours.
      </p>
      {again ? <p className="msg err">The set-up took too long. Please enter your HR id and set-up code again.</p> : null}
      <ActionForm action={setUpStartAction}>
        <label className="fld">
          <span>HR id</span>
          <input name="hrId" autoComplete="username" required autoFocus />
        </label>
        <label className="fld">
          <span>Set-up code</span>
          <input name="code" autoComplete="off" required />
        </label>
        <button className="btn" type="submit">Continue</button>
      </ActionForm>
      <p className="small">
        <Link href="/sign-in">Back to sign in</Link>
      </p>
    </Gate>
  );
}
