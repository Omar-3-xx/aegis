import Link from "next/link";
import { PasswordBox } from "@/ui/password-box";
import { redirect } from "next/navigation";
import qrcode from "qrcode-generator";
import { MIN_PASSWORD } from "@/lib/auth/password";
import { otpauthUri } from "@/lib/auth/totp";
import { checkSetupCode, type SecondFactorNeed, type User } from "@/lib/users";
import { setUpAction } from "@/server/auth-actions";
import { db, readSetUp, SETUP_PATH } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Gate } from "@/ui/gate";

export const metadata = { title: "Choose your password" };

/** Setting a password, second screen: the new password, and for a privileged role its authenticator code (AC-03, AC-04). */
export default async function ChoosePassword() {
  const started = await readSetUp();
  if (!started) redirect(`${SETUP_PATH}?again=1`);
  let found: { user: User; secondFactor: SecondFactorNeed };
  try {
    found = checkSetupCode(db(), started.hrId, started.code);
  } catch {
    redirect(`${SETUP_PATH}?again=1`);
  }
  const { user, secondFactor } = found;
  const enrol = secondFactor === "enrol" && started.secret ? started.secret : null;
  if (secondFactor === "enrol" && !enrol) redirect(`${SETUP_PATH}?again=1`);
  let qrSvg = "";
  if (enrol) {
    const qr = qrcode(0, "M");
    qr.addData(otpauthUri(enrol, user.hr_id));
    qr.make();
    qrSvg = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }
  return (
    <Gate>
      <p className="eyebrow">Your account</p>
      <h1>
        Choose your <em>password</em>
      </h1>
      {secondFactor === "none" ? <p className="lead">{user.name}, choose the password you will sign in with.</p> : null}
      {secondFactor === "enter" ? (
        <p className="lead">
          {user.name}, your role confirms a new password with a second factor. Enter the six-digit code your authenticator application shows now, then choose your password. Signing in afterwards asks for the password only.
        </p>
      ) : null}
      {enrol ? (
        <>
          <p className="lead">
            {user.name}, your role confirms a new password with a code from an authenticator application (Microsoft Authenticator or Google Authenticator). Scan this with it, enter the code it shows, then choose your password. Signing in afterwards asks for the password only.
          </p>
          <div className="qr" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          <p className="small">
            Cannot scan? Type this key into the application: <span className="secret">{enrol.replace(/(.{4})/g, "$1 ").trim()}</span>
          </p>
        </>
      ) : null}
      <ActionForm action={setUpAction}>
        {secondFactor !== "none" ? (
          <label className="fld">
            <span>Six-digit authenticator code</span>
            <input name="authCode" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required autoFocus />
          </label>
        ) : null}
        <label className="fld">
          <span>New password</span>
          <PasswordBox name="password" autoComplete="new-password" minLength={MIN_PASSWORD} required autoFocus={secondFactor === "none"} />
          <small>At least {MIN_PASSWORD} characters. AEGIS never shows, prints or sends it.</small>
        </label>
        <label className="fld">
          <span>New password, again</span>
          <PasswordBox name="again" autoComplete="new-password" minLength={MIN_PASSWORD} required />
        </label>
        <button className="btn" type="submit">Set password</button>
      </ActionForm>
      <p className="small">
        <Link href="/sign-in">Back to sign in</Link>
      </p>
    </Gate>
  );
}
