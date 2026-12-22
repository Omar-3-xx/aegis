import Link from "next/link";
import { PasswordBox } from "@/ui/password-box";
import { signInAction } from "@/server/auth-actions";
import { ActionForm } from "@/ui/client";
import { phoenixAddress } from "@/server/phoenix";
import { returnPath } from "@/server/sign-in-first";
import { Gate } from "@/ui/gate";

export const metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ ready?: string; copy?: string; open?: string }> }) {
  const { ready, copy, open } = await searchParams;
  // AC-06: a file, a paper or a download opened after the session ended comes back here, and opens after sign-in.
  const back = copy ? null : returnPath(open);
  // MS-01: a message read in Phoenix. Nothing ended: the person signs in, and what it is about opens.
  const message = !!back && back.startsWith("/m/");
  const phoenix = phoenixAddress();
  return (
    <Gate>
      <p className="gate-word">AEGIS</p>
      <p className="gate-sub">Sato Quality Management System</p>
      {ready ? (
        <p className="msg">
          Your password is set. Sign in with it now. <span lang="ar" dir="rtl">كلمة مرورك جاهزة. سجّل الدخول بها الآن.</span>
        </p>
      ) : null}
      {copy ? <p className="msg" style={{ marginBottom: 18 }}>Sign in to see whether this printed copy is still in use.</p> : null}
      {message ? (
        <p className="msg" style={{ marginBottom: 18 }}>
          Sign in, and what waits for you opens. <span lang="ar" dir="rtl">سجّل الدخول، وسيفتح ما ينتظرك.</span>
        </p>
      ) : back ? <p className="msg" style={{ marginBottom: 18 }}>Your session ended, so this did not open. Sign in again and it opens.</p> : null}
      <ActionForm action={signInAction}>
        {copy ? <input type="hidden" name="copy" value={copy} /> : null}
        {back ? <input type="hidden" name="open" value={back} /> : null}
        <label className="fld">
          <span>HR id or work e-mail</span>
          <input name="login" autoComplete="username" required autoFocus />
        </label>
        <label className="fld">
          <span>Password</span>
          <PasswordBox name="password" autoComplete="current-password" required />
        </label>
        <button className="btn" type="submit">Sign in</button>
      </ActionForm>
      {phoenix ? (
        <>
          <p className="note small">
            First time, or forgot your password? <a href={phoenix}>Open AEGIS in Phoenix</a> and choose it there.
            <span lang="ar" dir="rtl" style={{ display: "block", marginTop: 4 }}>
              أول مرة، أو نسيت كلمة المرور؟ <a href={phoenix}>افتح AEGIS من Phoenix</a> واخترها من هناك.
            </span>
          </p>
          <p className="small">
            Quality and the administrators: <Link href="/set-up">set your password with a set-up code</Link>.
          </p>
        </>
      ) : (
        <p className="note small">
          First time, or forgot your password? Ask a System Administrator for a one-time set-up code, then <Link href="/set-up">set your password</Link>.
        </p>
      )}
    </Gate>
  );
}
