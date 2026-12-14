import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import qrcode from "qrcode-generator";
import { otpauthUri } from "@/lib/auth/totp";
import { enrolAction } from "@/server/auth-actions";
import { ENROL_COOKIE, pendingUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Gate } from "@/ui/gate";

export const metadata = { title: "Set up your authenticator" };

export default async function Enrol() {
  const user = await pendingUser();
  const secret = (await cookies()).get(ENROL_COOKIE)?.value;
  if (!user || !secret) redirect("/sign-in");
  const qr = qrcode(0, "M");
  qr.addData(otpauthUri(secret, user.hr_id));
  qr.make();
  const svg = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  return (
    <Gate>
      <p className="eyebrow">Once only</p>
      <h1>
        Set up your <em>second factor</em>
      </h1>
      <p className="lead">
        {user.name}, your role signs in with a code from an authenticator application (Microsoft Authenticator or Google Authenticator). Scan this with it, then enter the code it shows.
      </p>
      <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="small">
        Cannot scan? Type this key into the application: <span className="secret">{secret.replace(/(.{4})/g, "$1 ").trim()}</span>
      </p>
      <ActionForm action={enrolAction}>
        <label className="fld">
          <span>Six-digit code</span>
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required />
        </label>
        <button className="btn" type="submit">Finish set-up</button>
      </ActionForm>
    </Gate>
  );
}
