import Link from "next/link";
import { signInAction } from "@/server/auth-actions";
import { ActionForm } from "@/ui/client";
import { Gate } from "@/ui/gate";

export const metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ ready?: string; copy?: string }> }) {
  const { ready, copy } = await searchParams;
  return (
    <Gate>
      <p className="gate-word">AEGIS</p>
      <p className="gate-sub">Sato Quality Management System</p>
      {ready ? <p className="msg">Your password is set. Sign in with it now.</p> : null}
      {copy ? <p className="msg" style={{ marginBottom: 18 }}>Sign in to see whether this printed copy is still in use.</p> : null}
      <ActionForm action={signInAction}>
        {copy ? <input type="hidden" name="copy" value={copy} /> : null}
        <label className="fld">
          <span>HR id or work e-mail</span>
          <input name="login" autoComplete="username" required autoFocus />
        </label>
        <label className="fld">
          <span>Password</span>
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <button className="btn" type="submit">Sign in</button>
      </ActionForm>
      <p className="note small">
        First time, or forgot your password? Ask a System Administrator for a one-time set-up code, then <Link href="/set-up">set your password</Link>.
      </p>
    </Gate>
  );
}
