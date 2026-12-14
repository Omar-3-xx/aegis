import { redirect } from "next/navigation";
import { codeAction } from "@/server/auth-actions";
import { pendingUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Gate } from "@/ui/gate";

export const metadata = { title: "Authenticator code" };

export default async function Code() {
  const user = await pendingUser();
  if (!user) redirect("/sign-in");
  return (
    <Gate>
      <p className="eyebrow">Second step</p>
      <h1>
        Your <em>authenticator code</em>
      </h1>
      <p className="lead">{user.name}, your role signs in with a second factor. Enter the six-digit code your authenticator application shows now.</p>
      <ActionForm action={codeAction}>
        <label className="fld">
          <span>Six-digit code</span>
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required autoFocus />
        </label>
        <button className="btn" type="submit">Continue</button>
      </ActionForm>
    </Gate>
  );
}
